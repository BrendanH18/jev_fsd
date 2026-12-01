import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import assert from "./safe_assert.mjs";

const script = fileURLToPath(new URL("./soak_history.mjs", import.meta.url));
const city = "city/kitsilano/seed-1";
const alternate = "city/toronto/seed-2";
const covering = "pairwise-v1-1-4/kitsilano/seed-1";
const config = {
  brain: "rules",
  mode: "lockstep",
  map: "kitsilano",
  seed: 1,
  count: 2,
  npcs: 40,
  features: "city",
  weather: "dry",
  engine: "node v22.23.5",
  pack: 1,
  bbox: [1, 2, 3, 4],
};
const fingerprint = { map: "123456789012abcd", routes: "123456789012cdef" };
const tags = { length_m: 400, signals: 1, stops: 0, lefts: 2, rights: 0 };
const route = (slot, options = {}) => ({
  id: `s1-${slot}`,
  arrived: true,
  pass: !options.failures?.length,
  collisions: 0,
  deadlocks: 0,
  tags,
  failures: [],
  ...options,
});
const collision = route(1, { collisions: 2, failures: ["collision", "red light", "red light"] });
const timeout = route(2, { arrived: false, deadlocks: 1, failures: ["timeout"] });
const crashed = route(1, { arrived: false, simulation_error: "test throw", failures: ["simulation error"] });
const run = (results, details = {}) => ({
  id: city,
  config,
  fingerprints: fingerprint,
  suite_version: "custom",
  results,
  ...details,
});
const shard = (runs, details = {}) => ({ schema: 1, shard: 0, shards: 8, runs, ...details });

function cli(...args) {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  return result;
}

function report(input, args = [], code = 0) {
  const result = cli("--weeks", input, "--config", city, "--json", ...args);
  assert.equal(result.status, code, result.stderr);
  return JSON.parse(result.stdout);
}

const dir = mkdtempSync(join(tmpdir(), "jev-soak-history-test-"));
const save = (path, value) => {
  const bytes = JSON.stringify(value);
  writeFileSync(path, path.endsWith(".gz") ? gzipSync(bytes) : bytes);
};
try {
  const catalog = cli("--catalog", "--json");
  assert.equal(catalog.status, 0, catalog.stderr);
  const entries = JSON.parse(catalog.stdout);
  const inventory = new Map();
  for (const { id, view, description } of entries) {
    assert.ok(description.length > 10);
    const views = inventory.get(id) ?? new Set();
    views.add(view);
    inventory.set(id, views);
  }
  const expected = ["kitsilano", "toronto", "calgary", "victoria"].flatMap((map) =>
    [1, 2, 3].map((seed) => `city/${map}/seed-${seed}`),
  );
  expected.push(...Array.from({ length: 13 }, (_, i) => `pairwise-v1-1-${i}/kitsilano/seed-1`));
  assert.deepEqual([...inventory.keys()].sort(), expected.sort());
  assert.ok([...inventory.values()].every(({ size }) => size === 10));
  assert.equal(entries.length, 250);

  const a = join(dir, "week-a.json");
  const b = join(dir, "week-b");
  const c = join(dir, "week-c.json.gz");
  mkdirSync(join(b, "soak-0"), { recursive: true });
  mkdirSync(join(b, "soak-4"), { recursive: true });
  save(a, shard([run([collision, route(2)])]));
  save(join(b, "soak-0", "soak.json.gz"), shard([run([collision, timeout])]));
  writeFileSync(join(b, "soak-4", "soak.json"), "not JSON");
  save(
    c,
    shard([
      run([crashed, route(2, { tags: { ...tags, length_m: 430 } })]),
      {
        id: covering,
        harness_error: "expected test harness error",
      },
    ]),
  );

  const input = `2026-11-19=${b},2026-11-12=${a},2026-11-26=${c}`;
  const history = report(input);
  assert.equal(history.format, "jev-soak-history/1");
  assert.deepEqual(history.weeks, ["2026-11-12", "2026-11-19", "2026-11-26"]);
  const [sample] = history.configurations;
  const { views } = sample;
  assert.equal(sample.latest_complete, true);
  assert.equal(sample.latest_with_issues, 1);
  assert.deepEqual(views["drive-verdicts"][0].passed, ["s1-2"]);
  assert.deepEqual(views.collisions[0].drives, [{ id: "s1-1", count: 2 }]);
  assert.deepEqual(views["simulation-errors"].at(-1).drives, ["s1-1"]);
  assert.deepEqual(views["deadlocks-and-timeouts"][1].drives, [{ id: "s1-2", deadlocks: 1, arrived: false }]);
  assert.deepEqual(views["rule-audits"][0].drives, [{ id: "s1-1", failures: ["red light"] }]);
  const recurring = views["recurring-failures"];
  assert.equal(recurring.length, 2);
  assert.equal(recurring[0].match, "fingerprint");
  assert.deepEqual(recurring[0].observed_weeks, history.weeks);
  assert.deepEqual(recurring[0].failed_weeks, ["2026-11-12", "2026-11-19"]);
  assert.deepEqual(views["latest-changes"].unmatched, []);
  assert.deepEqual(views["latest-changes"].recovered, ["s1-2"]);
  assert.deepEqual(views["latest-changes"].reason_changes, [
    { id: "s1-1", added: ["simulation error"], removed: ["collision", "red light"] },
    { id: "s1-2", added: [], removed: ["timeout"] },
  ]);
  assert.equal(report(input, ["--check", "coverage"]).configurations[0].latest_complete, true);
  assert.equal(report(input, ["--check", "clean"], 1).configurations[0].latest_with_issues, 1);

  const override = join(dir, "week-override.json");
  save(override, shard([run([route(1, { deadlocks: 1 }), route(2, { deadlocks: 1 })])]));
  const afterOverride = report(`2026-11-12=${a},2026-11-19=${override}`).configurations[0].views;
  assert.deepEqual(afterOverride["latest-changes"].newly_failing, []);
  assert.deepEqual(afterOverride["latest-changes"].recovered, ["s1-1"]);
  assert.deepEqual(afterOverride["latest-changes"].reason_changes.at(-1), {
    id: "s1-2",
    added: ["deadlock override"],
    removed: [],
  });

  const status = cli(
    "--weeks",
    input,
    "--config",
    [alternate, covering].join(","),
    "--view",
    "artifact-coverage,harness-errors",
    "--json",
  );
  assert.equal(status.status, 0, status.stderr);
  const [unreadable, harness] = JSON.parse(status.stdout).configurations;
  assert.deepEqual(
    unreadable.views["artifact-coverage"].map(({ status }) => status),
    ["missing_artifact", "unreadable_artifact", "missing_artifact"],
  );
  assert.deepEqual(harness.views["harness-errors"], [{ date: "2026-11-26", stopped: false }]);

  const d = join(dir, "week-d.json");
  save(d, shard([run([route(1)], { fingerprints: { ...fingerprint, routes: "0000000000000000" } })]));
  const changed = report(`2026-11-26=${c},2026-12-03=${d}`, ["--check", "coverage"], 1).configurations[0].views;
  assert.deepEqual(changed["route-coverage"].at(-1).missing, ["s1-2"]);
  assert.equal(changed["latest-changes"].status, "changed_conditions");
  assert.deepEqual(changed["latest-changes"].differences, ["routes"]);

  save(d, shard([run([route(1), route(2)], { config: { ...config, weather: "rain" } })]));
  const incompatible = report(`2026-11-26=${c},2026-12-03=${d}`).configurations[0].views;
  assert.deepEqual(incompatible["artifact-coverage"].at(-1), {
    date: "2026-12-03",
    status: "incompatible",
    differences: ["weather"],
  });
  assert.equal(incompatible["latest-changes"].status, "coverage_gap");

  save(a, shard([run([collision, route(2)], { fingerprints: undefined })]));
  save(d, shard([run([route(1), timeout], { fingerprints: undefined })]));
  const legacy = report(`2026-11-12=${a},2026-12-03=${d}`).configurations[0].views["latest-changes"];
  assert.equal(legacy.match, "route-tags");
  assert.deepEqual(legacy.recovered, ["s1-1"]);
  assert.deepEqual(legacy.newly_failing, ["s1-2"]);

  save(d, shard([run([route(2, { tags: { ...tags, length_m: 430 } })], { fingerprints: undefined })]));
  const unmatched = report(`2026-11-12=${a},2026-12-03=${d}`).configurations[0].views["latest-changes"];
  assert.equal(unmatched.status, "no_comparable_routes");
  assert.deepEqual(unmatched.unmatched, [
    { id: "s1-1", reason: "missing_in_current" },
    { id: "s1-2", reason: "changed_route_tags" },
  ]);
  save(d, shard([], { heldout: true }));
  assert.equal(cli("--weeks", `2026-12-03=${d}`).status, 2);
  assert.equal(cli("--weeks", `2026-02-29=${a}`).status, 2);
  assert.equal(cli("--weeks", `2026-11-12=${a},2026-11-19=${a}`).status, 2);
  assert.equal(cli("--catalog", "--view", "not-a-view").status, 2);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Weekly soak history catalog, coverage, outcomes, and compatible changes passed.");
