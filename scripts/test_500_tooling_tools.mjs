// Offline tools: replay readiness from a manifest, several reports in canonical_suite.mjs, the
// parity side's case filter, the hard city slice's failure line and the Node check summary.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hardCityMarkdown } from "./hard_city_report.mjs";
import { replayReadiness } from "./run_manifest.mjs";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const repo = fileURLToPath(new URL("../", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-500-tools-"));
const node = (script, ...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", join(scripts, script), ...args], {
    encoding: "utf8",
    timeout: 30_000,
    cwd: repo,
  });
const v2 = join(repo, "data/runs/20261127-090849-rules.json");
const v2b = join(repo, "data/runs/20261127-091927-rules.json");
const custom = join(repo, "data/runs/20261127-090902-rules.json");

try {
  // Replay readiness lists exactly what differs.
  const commit = "a".repeat(40);
  const manifest = {
    source_commit: commit,
    source_dirty: false,
    engine: "node v22.23.4",
    engine_version: "12.4.254.21-node.33",
    driver: "jev",
    model: "jev-1",
    track: "open",
    suite_version: "v2",
    suite: { kind: "arena" },
    maps: { toronto: {}, kitsilano: {} },
    cost_usd: 1.5,
  };
  const here = {
    source_commit: commit,
    source_dirty: false,
    engine: "node v22.23.4",
    engine_version: "12.4.254.21-node.33",
  };
  const ready = replayReadiness({ header: { manifest } }, here);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.issues, []);
  assert.deepEqual(ready.maps, ["kitsilano", "toronto"]);
  assert.equal(ready.suite, "arena");
  assert.equal(ready.cost_usd, 1.5);
  const elsewhere = replayReadiness(
    { manifest },
    { source_commit: "b".repeat(40), source_dirty: true, engine: "node v22.23.5", engine_version: "x" },
  );
  assert.equal(elsewhere.ready, false);
  assert.deepEqual(elsewhere.issues, [
    `Check out ${commit} (this checkout is at ${"b".repeat(40)}).`,
    "Commit or stash the uncommitted changes in this checkout.",
    "Use Node v22.23.4 (running Node v22.23.5).",
  ]);
  assert.match(
    replayReadiness({ manifest: { ...manifest, engine_version: "other" } }, here).issues[0],
    /Use the V8 build other/,
  );
  assert.match(
    replayReadiness({ manifest: { ...manifest, source_dirty: true } }, here).issues[0],
    /uncommitted changes, so no checkout reproduces it/,
  );
  assert.match(
    replayReadiness({ manifest: { ...manifest, source_commit: "abc" } }, here).issues[0],
    /no full source commit/,
  );
  assert.throws(() => replayReadiness({ results: [] }, here), /with a run manifest/);
  // The CLI reads a committed run; this checkout is not its commit, so --check fails and says why.
  const cli = node("run_manifest.mjs", "--check", v2);
  const printed = JSON.parse(cli.stdout);
  assert.equal(printed.source_commit, "f58d3adaf2eda730275ac020e2fa7c9c74499d54");
  assert.equal(printed.suite_version, "v2");
  assert.equal(cli.status, printed.ready ? 0 : 1);
  assert.equal(node("run_manifest.mjs").status, 1);

  // canonical_suite.mjs explains several reports at once.
  const one = node("canonical_suite.mjs", "--check", v2);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(JSON.parse(one.stdout).eligible, "v2");
  const two = node("canonical_suite.mjs", "--check", v2, v2b);
  assert.equal(two.status, 0, two.stderr);
  assert.deepEqual(Object.keys(JSON.parse(two.stdout)), [v2, v2b]);
  const mixed = node("canonical_suite.mjs", "--check", v2, custom);
  assert.equal(mixed.status, 1);
  assert.equal(JSON.parse(mixed.stdout)[custom].declared, "custom");
  const missing = join(temp, "missing.json");
  const unreadable = node("canonical_suite.mjs", v2, missing);
  assert.equal(unreadable.status, 0);
  assert.match(JSON.parse(unreadable.stdout)[missing].error, /Cannot read/);
  assert.equal(node("canonical_suite.mjs", "--check", v2, missing).status, 1);
  assert.match(node("canonical_suite.mjs", v2, v2).stderr, /Name each report once/);

  // The parity side documents --match and refuses a filter that selects nothing.
  assert.match(node("parity_js.mjs", "--help").stdout, /--match TEXT/);
  const listed = JSON.parse(node("parity_js.mjs", "--list", "--kind", "joins", "--match", "short outgoing").stdout);
  assert.ok(listed.joins.length >= 2);
  assert.deepEqual(listed.turns, []);
  const none = node("parity_js.mjs", "--list", "--kind", "turns", "--match", "short outgoing");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /No turns parity case name contains "short outgoing"/);

  // The hard city table opens with the failure reasons and the legs that gave no verdict.
  const legs = [
    { id: "a", weather: "dry", hour: 1, park: false, expected_routes: ["s1-1"], status: "fail" },
    { id: "b", weather: "fog", hour: 2, park: false, expected_routes: ["s1-2"], status: "missing" },
  ];
  legs[0].routes = [{ id: "s1-1", pass: false, failures: ["red light", "red light", "collision"] }];
  const table = hardCityMarkdown({
    slice: "hard-city-v1",
    map: "kitsilano",
    seed: 1,
    counts: { pass: 0, fail: 1, error: 0, skipped: 0, missing: 1 },
    legs,
    shards_received: [0],
    shards_expected: 1,
    passed: false,
  });
  assert.match(table, /\nFailures: collision \(1\), red light \(1\)\.\n/);
  assert.match(table, /\nWithout a verdict: 1 missing\.\n/);

  // The Node check summary names the slowest checks and the ones the timing table lacks.
  const listedCheck = join(temp, "test_listed.mjs");
  const newCheck = join(temp, "test_new.mjs");
  writeFileSync(listedCheck, "");
  writeFileSync(newCheck, "");
  const times = join(temp, "times.json");
  writeFileSync(times, JSON.stringify({ seconds: { [basename(listedCheck)]: 1 } }));
  const summary = join(temp, "summary.md");
  const run = spawnSync(
    process.execPath,
    [join(scripts, "node_checks.mjs"), "--jobs", "1", "--times", times, "--summary", summary, listedCheck, newCheck],
    { encoding: "utf8", timeout: 30_000 },
  );
  assert.equal(run.status, 0, run.stderr);
  const markdown = readFileSync(summary, "utf8");
  assert.match(
    markdown,
    /\nSlowest: \S*test_(listed|new)\.mjs \([\d.]+ s\), \S*test_(listed|new)\.mjs \([\d.]+ s\)\.\n/,
  );
  assert.match(markdown, /\nNot in the timing table, so planned at the median: \S*test_new\.mjs \([\d.]+ s\)\.\n/);
  const quiet = join(temp, "quiet.md");
  spawnSync(
    process.execPath,
    [join(scripts, "node_checks.mjs"), "--slowest", "0", "--times", times, "--summary", quiet, listedCheck],
    { encoding: "utf8", timeout: 30_000 },
  );
  const quietText = readFileSync(quiet, "utf8");
  assert.ok(!quietText.includes("Slowest:"));
  assert.ok(!quietText.includes("Not in the timing table"));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("500 tooling tools: ok");
