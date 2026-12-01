import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, linkSync, openSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { compareReports, pairReports, reportKind } from "./compare_runs.mjs";

const cli = fileURLToPath(new URL("./compare_runs.mjs", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-saved-comparison-"));
const config = { brain: "rules", map: "kitsilano", weather: "dry", seed: 1 };
const route = (id, attributes = {}) => ({ id, pass: true, time_s: 30, ...attributes });
const bench = (results, extra = {}) => ({ config, results, ...extra });
const arena = (result) => ({ summary: { brain: "rules", set: "all" }, results: [result] });
const save = (path, report) => writeFileSync(join(temp, path), JSON.stringify(report));
const run = (args, input) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", cli, ...args], {
    cwd: temp,
    input,
    encoding: "utf8",
    timeout: 20_000,
  });
const compare = (...options) => run(["base.json", "next.json", ...options]);
const expectStatus = (result, status) => assert.equal(result.status, status, JSON.stringify(result));

try {
  const base = bench([route("s1-1", { fuel: 1, ticks: 2, bytes: 3 }), route("s1-2", { pass: false }), route("s1-3")]);
  const next = bench([
    route("s1-1", { pass: false, fuel: 2, ticks: 3, bytes: 4, time_s: 31 }),
    route("s1-2"),
    route("s1-3"),
  ]);
  save("base.json", base);
  save("next.json", next);
  // IDs and conditions must give each drive one unambiguous counterpart.
  assert.throws(() => compareReports(bench([route(" ")]), next), /before report contains a blank drive ID/);
  assert.throws(
    () => compareReports(base, bench([route("s1-1"), route("s1-1")])),
    /after report contains duplicate drive ID "s1-1"/,
  );
  assert.equal(reportKind({ config: [], results: [] }), null);
  assert.equal(reportKind({ summary: [], results: [] }), null);
  assert.equal(compareReports(base, { ...base, config: { ...config, track: "guarded" } }).identical, true);
  save("rain.json", { ...next, config: { ...config, weather: "rain" } });
  const weather = run(["base.json", "rain.json", "--json", "-"]);
  expectStatus(weather, 2);
  assert.deepEqual(JSON.parse(weather.stdout).pairs[0].comparison.condition_values, [
    { field: "weather", before: "dry", after: "rain" },
  ]);
  const firstArena = arena({ challenge: "cones", map: "kitsilano", seed: 20, pass: true });
  const nextArena = arena({ challenge: "cones", map: "kitsilano", seed: 21, pass: true });
  save("arena-base.json", firstArena);
  save("arena-next.json", nextArena);
  const arenaChanged = run(["arena-base.json", "arena-next.json"]);
  expectStatus(arenaChanged, 2);
  assert.match(arenaChanged.stdout, /conditions for cones: seed: 20 → 21/);
  expectStatus(run(["arena-base.json", "arena-next.json", "--any-conditions"]), 0);

  save("arena-unknown.json", arena({ challenge: "cones", map: "kitsilano", pass: true }));
  const missingSeed = run(["arena-base.json", "arena-unknown.json", "--json", "-"]);
  expectStatus(missingSeed, 2);
  assert.deepEqual(JSON.parse(missingSeed.stdout).pairs[0].comparison.drive_conditions[0].values, [
    { field: "seed", before: 20, after: null },
  ]);

  // Pipelines can consume and emit reports without temporary files.
  expectStatus(run(["-", "next.json", "--check-regressions"], JSON.stringify(base)), 1);
  expectStatus(run(["base.json", "-", "--check-regressions"], gzipSync(JSON.stringify(next))), 1);
  expectStatus(run(["-", "-"]), 2);
  const json = compare("--json", "-");
  expectStatus(json, 0);
  const payload = JSON.parse(json.stdout);
  assert.equal(payload.pairs[0].comparison.changed, 2);
  expectStatus(compare("--json", "diff.json.gz"), 0);
  assert.deepEqual(JSON.parse(gunzipSync(readFileSync(join(temp, "diff.json.gz")))), payload);
  const infinite = '{"config":{},"results":[{"id":"x","time_s":1e999}]}';
  writeFileSync(join(temp, "overflow.json"), infinite);
  assert.match(run(["base.json", "overflow.json"]).stdout, /JSON number is out of range/);
  assert.match(run(["base.json", "-"], infinite).stdout, /Cannot read stdin: JSON number is out of range/);
  save("--old.json", base);
  expectStatus(run(["--check", "--", "--old.json", "base.json"]), 0);

  // Protect every report and every output from aliasing.
  linkSync(join(temp, "base.json"), join(temp, "same-input.json"));
  const collision = compare("--json", "same-input.json");
  expectStatus(collision, 2);
  assert.match(collision.stderr, /--json and --input need different files/);
  assert.deepEqual(JSON.parse(readFileSync(join(temp, "base.json"), "utf8")), base);
  const stdin = openSync(join(temp, "base.json"), "r");
  try {
    for (const option of ["--json", "--summary"]) {
      const result = spawnSync(process.execPath, [cli, "-", "next.json", option, "same-input.json"], {
        cwd: temp,
        stdio: [stdin, "pipe", "pipe"],
        encoding: "utf8",
      });
      expectStatus(result, 2);
      assert.match(result.stderr, /and stdin need different files/);
    }
  } finally {
    closeSync(stdin);
  }
  assert.deepEqual(JSON.parse(readFileSync(join(temp, "base.json"), "utf8")), base);
  const short = bench([route("s1-1")], { manifest: { suite: { ids: ["s1-1", "s1-2"] } } });
  save("short.json", short);
  expectStatus(run(["short.json", "short.json", "--check-regressions"]), 2);
  expectStatus(run(["short.json", "short.json", "--check-regressions", "--only", "s1-1"]), 0);
  save("short-arena.json", { ...firstArena, manifest: { suite: { drives: { cones: {}, other: {} } } } });
  expectStatus(run(["short-arena.json", "short-arena.json", "--check-regressions"]), 2);
  const sameOutput = compare("--json", "note.json", "--summary", "./note.json");
  expectStatus(sameOutput, 2);
  assert.match(sameOutput.stderr, /--summary and --json need different files/);

  // Glob and exclusion selectors narrow a report while retaining the paired verdict.
  const selection = compare("--match", "s1-[12]", "--exclude", "s1-1", "--json", "-");
  expectStatus(selection, 0);
  assert.deepEqual(
    JSON.parse(selection.stdout).pairs[0].comparison.drives.map((drive) => drive.id),
    ["s1-2"],
  );
  const absent = compare("--only", "s1-2,s1-99");
  expectStatus(absent, 2);
  assert.match(absent.stderr, /Selected IDs absent.*s1-99/);
  const empty = compare("--exclude", "s1-1,s1-2,s1-3");
  expectStatus(empty, 2);
  assert.match(empty.stderr, /No drives match the selection/);
  const beforeDir = join(temp, "before");
  const afterDir = join(temp, "after");
  mkdirSync(beforeDir);
  mkdirSync(afterDir);
  save("before/dry.json", base);
  writeFileSync(join(afterDir, "dry.json.gz"), gzipSync(JSON.stringify(next)));
  assert.deepEqual(pairReports(beforeDir, afterDir).pairs, [
    {
      name: "dry.json",
      before: join(beforeDir, "dry.json"),
      after: join(afterDir, "dry.json.gz"),
    },
  ]);
  save("after/dry.json", base);
  assert.deepEqual(pairReports(beforeDir, afterDir).only_after, ["dry.json.gz"]);
  expectStatus(run(["before", "after", "--check-regressions"]), 2);
  expectStatus(run(["before", "after", "--json", "after/dry.json.gz"]), 2);

  // Exit 1 reflects actual lost passes even when gains mask them in the aggregate.
  expectStatus(compare("--check-regressions"), 1);
  save("next.json", bench(base.results.map((result) => ({ ...result, time_s: 50 }))));
  expectStatus(compare("--check-regressions"), 0);
  expectStatus(compare("--check"), 1);
  const unknownVerdict = bench([route("s1-1", { pass: undefined }), ...base.results.slice(1)]);
  const known = compareReports(unknownVerdict, next);
  assert.deepEqual(known.newly_failing, []);
  assert.equal(known.verdict_pairs, 2);
  assert.deepEqual(known.drives[0].verdict, { before: null, after: false });
  save("next.json", unknownVerdict);
  expectStatus(compare("--check-regressions"), 2);
  save("next.json", bench(base.results.slice(1)));
  expectStatus(compare("--check-regressions"), 2);
  save("next.json", { ...base, stopped: "intermediate checkpoint" });
  const stopped = compare("--check-regressions");
  expectStatus(stopped, 2);
  assert.match(stopped.stdout, /Stopped \(after\): intermediate checkpoint/);

  // Held-out comparisons expose aggregate outcomes only, even for legacy reports.
  const heldBefore = bench([route("s101-1")]);
  const heldAfter = bench([route("s101-1", { pass: false })]);
  save("held-before.json", heldBefore);
  save("held-after.json", { ...heldAfter, config: { ...config, only: ["s101-1"] } });
  const held = compareReports(heldBefore, heldAfter);
  assert.equal(held.heldout, true);
  assert.equal(held.changed, 1);
  assert.deepEqual(held.drives, []);
  assert.doesNotMatch(run(["held-before.json", "held-after.json", "--json", "-"]).stdout, /s101-1/);
  assert.match(run(["held-before.json", "held-after.json", "--only", "s101-1"]).stdout, /whole-run comparison/);
  assert.equal(compareReports(bench([], { config: { ...config, seeds: [102] } }), bench([])).heldout, true);

  // Markdown and compact mode preserve the aggregate while controlling drive detail.
  save("next.json", next);
  const full = compare("--markdown", "--limit", "5");
  assert.match(full.stdout, /time\\_s: expected 30, actual 31/);
  const compact = compare("--markdown", "--summary-only", "--summary", "summary.md");
  assert.match(compact.stdout, /2 changed/);
  assert.doesNotMatch(compact.stdout, /s1-1/);
  assert.doesNotMatch(readFileSync(join(temp, "summary.md"), "utf8"), /s1-1/);
  assert.doesNotMatch(compare("--summary-only").stdout, /s1-1/);
  console.log("Saved-run comparison CLI checks passed.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
