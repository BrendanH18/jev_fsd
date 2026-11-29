// Offline tools: replay readiness from a manifest, several reports in canonical_suite.mjs, the
// parity side's case filter, the hard city slice's failure line and the Node check summary.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineComparison, conditionDifferences, findBaseline, readBaseline } from "./bench_baseline.mjs";
import { repeatMarkdown } from "./compare_repeats.mjs";
import { canonicalJson, comparableResult } from "../static/js/brain/recording.js";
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

  // The repeat comparison's Markdown names the drives a single run cannot be trusted on.
  const spread = (min, mean, max) => ({ min, mean, max });
  const repeats = repeatMarkdown({
    suite_version: "v2",
    track: "open",
    source_commit: commit,
    engine: "node v22.23.4",
    drives_per_repeat: 3,
    scores_version: 1,
    drivers: [
      {
        driver: "jev",
        repeats: 3,
        passed: spread(1, 1.667, 2),
        score: spread(50, 55.5, 61),
        flags_per_decision: spread(0.01, 0.02, 0.03),
        fallbacks: spread(0, 0, 0),
        cost_usd: spread(1, 1.1, 1.2),
        by_drive: {
          flagger: { verdicts: { passed: 2, failed: 1 }, failure_reasons: { timeout: 1 } },
          "on-your-bumper": { verdicts: { passed: 0, failed: 3 }, failure_reasons: { "red light": 3 } },
          zipper: { verdicts: { passed: 3, failed: 0 }, failure_reasons: {} },
        },
      },
    ],
  });
  assert.match(repeats, /^## Repeated runs: suite v2, open track\n/);
  assert.match(
    repeats,
    /\| jev \| 3 \| 1 \/ 1\.7 \/ 2 \| 50\.0 \/ 55\.5 \/ 61\.0 \| 0\.010 \/ 0\.020 \/ 0\.030 \| 0 \| 1\.00 \/ 1\.10 \/ 1\.20 \|/,
  );
  assert.match(
    repeats,
    /### Verdicts that changed between repeats\n\n\| Driver[^\n]*\n[^\n]*\n\| jev \| flagger \| 2 of 3 \| timeout \(1\) \|/,
  );
  assert.match(
    repeats,
    /### Failed in every repeat\n\n\| Driver[^\n]*\n[^\n]*\n\| jev \| on-your-bumper \| red light \(3\) \|/,
  );
  assert.ok(!repeats.includes("zipper"));
  const steady = repeatMarkdown({
    suite_version: "v2",
    track: "guarded",
    source_commit: commit,
    engine: "node v22.23.4",
    drives_per_repeat: 1,
    scores_version: 1,
    drivers: [
      {
        driver: "rules",
        repeats: 2,
        passed: spread(1, 1, 1),
        score: spread(70, 70, 70),
        flags_per_decision: null,
        fallbacks: spread(0, 0, 0),
        cost_usd: spread(0, 0, 0),
        by_drive: { zipper: { verdicts: { passed: 2, failed: 0 }, failure_reasons: {} } },
      },
    ],
  });
  assert.match(steady, /\| rules \| 2 \| 1 \| 70 \| — \| 0 \| 0 \|/);
  assert.match(steady, /None: every drive had the same verdict in every repeat\./);
  assert.match(steady, /### Failed in every repeat\n\nNone\./);
  const showPlan = node("compare_repeats.mjs", "--plan", "x.json", "--show-plan", "--markdown");
  assert.equal(showPlan.status, 1);
  assert.match(showPlan.stderr, /--show-plan requires only --plan FILE/);

  // An arena checkpoint is a drive output, not a listing.
  const listCheckpoint = node("arena_node.mjs", "--list", "--checkpoint", join(temp, "partial.json"));
  assert.equal(listCheckpoint.status, 1);
  assert.match(listCheckpoint.stderr, /--list only lists drives/);

  // A benchmark baseline is the newest complete saved run under the same conditions.
  const config = { brain: "rules", count: 2, seed: 1, weather: "dry", map: "k", engine: "node v22.23.5" };
  assert.deepEqual(conditionDifferences(config, { ...config, engine: "node v22.23.4" }), []);
  assert.deepEqual(conditionDifferences(config, { ...config, engine: "bun 1.4.5" }), ["engine"]);
  assert.deepEqual(conditionDifferences(config, { ...config, weather: "fog", park: true }), ["park", "weather"]);
  const runs = join(temp, "runs");
  const route = (id, extra = {}) => ({ id, pass: true, time_s: 30, wall_ms: 5, failures: [], ...extra });
  const save = (name, run) => {
    writeFileSync(join(runs, name), JSON.stringify(run));
    return join(runs, name);
  };
  mkdirSync(runs);
  assert.equal(findBaseline(config, { directory: runs }), null);
  const older = save("20261101-000000-rules.json", { config, results: [route("s1-1"), route("s1-2")] });
  save("20261102-000000-rules.json", { config: { ...config, weather: "fog" }, results: [route("s1-1")] });
  save("20261103-000000-rules.json", { config, stopped: "budget", results: [route("s1-1")] });
  save("20261104-000000-rules.json", { config, results: [] });
  writeFileSync(join(runs, "20261105-000000-rules.json"), "{");
  save("notes.json", { config, results: [route("s1-1")] });
  save("20261106-000000-rules.json", { config, manifest: { suite: { only: true } }, results: [route("s1-1")] });
  assert.equal(findBaseline(config, { directory: runs }).path, older, "a partial run is not picked as the newest");
  assert.equal(findBaseline(config, { directory: join(temp, "absent") }), null);
  assert.throws(() => readBaseline(join(runs, "20261102-000000-rules.json"), config), /other conditions \(weather\)/);
  assert.throws(() => readBaseline(join(runs, "20261103-000000-rules.json"), config), /not a complete saved/);
  const found = readBaseline(older, config);
  const comparison = baselineComparison(
    found,
    [route("s1-1", { wall_ms: 99, suite_version: "v2" }), route("s1-2", { time_s: 31 }), route("s1-3")],
    { comparable: comparableResult, canonicalJson },
  );
  assert.equal(comparison.baseline, "20261101-000000-rules.json");
  assert.deepEqual([comparison.same, comparison.changed, comparison.new], [1, 1, 1]);
  assert.deepEqual(
    comparison.routes.map((r) => r.status),
    ["same", "changed", "new"],
  );
  assert.match(comparison.routes[1].differences[0], /time_s/);
  // A baseline route the run left out is missing in a full run, and in a partial run only when selected.
  const short = baselineComparison(found, [route("s1-1")], { comparable: comparableResult, canonicalJson });
  assert.deepEqual([short.same, short.missing], [1, 1]);
  assert.deepEqual(
    short.routes.map((r) => `${r.id}:${r.status}`),
    ["s1-1:same", "s1-2:missing"],
  );
  const subset = baselineComparison(found, [route("s1-1")], {
    comparable: comparableResult,
    canonicalJson,
    expected: ["s1-1"],
  });
  assert.equal(subset.missing, 0);
  for (const [args, message] of [
    [["--check", "baseline"], /--check baseline requires --baseline/],
    [["--baseline", "newest", "--trace", join(temp, "t.json")], /--baseline compares a fresh drive/],
    [["--list", "--baseline", "newest"], /--list only plans the suite/],
    [["--baseline", older, "--json", older], /need different files/],
  ]) {
    const run = node("bench_node.mjs", ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }
  for (const [args, message] of [
    [["--check", "baseline"], /--check baseline requires --baseline/],
    [["--list", "--baseline", older], /--list only lists drives/],
  ]) {
    const run = node("arena_node.mjs", ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("500 tooling tools: ok");
