// Offline run comparisons: compare_runs.mjs (two saved reports or two directories of them), the
// baseline finder's nearest-run explanation, verdict flips and offline CLI, and --only-failed's
// selection (rerun_selection.mjs). Nothing here drives a car or needs a server.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { canonicalJson, comparableResult } from "../static/js/brain/recording.js";
import { baselineComparison, findBaseline, nearestBaseline } from "./bench_baseline.mjs";
import {
  comparableDrive,
  compareReports,
  comparisonMarkdown,
  comparisonText,
  pairReports,
  reportKind,
  runConditions,
  splitArguments,
  wallSeconds,
} from "./compare_runs.mjs";
import { arenaConditions, failedIds, rerunSelection } from "./rerun_selection.mjs";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-k2-compare-"));
const node = (script, ...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", join(scripts, script), ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });

const config = {
  brain: "rules",
  count: 3,
  seed: 1,
  npcs: 40,
  mode: "lockstep",
  weather: "dry",
  map: "kitsilano",
  bbox: [1, 2, 3, 4],
  pack: "6",
  engine: "node v22.23.5",
};
const route = (id, extra = {}) => ({
  id,
  pass: true,
  arrived: true,
  failures: [],
  time_s: 30,
  distance_m: 400,
  collisions: 0,
  tags: { length_m: 400, signals: 1, stops: 0, lefts: 0, rights: 1 },
  wall_ms: 1000,
  ...extra,
});
const bench = (results, extra = {}) => ({
  suite_version: "v2",
  config,
  summary: { scenarios: results.length },
  results,
  ...extra,
});
const arena = (results, extra = {}) => ({
  suite_version: "v2",
  summary: {
    brain: "rules",
    set: "all",
    drives: results.length,
    passed: results.length,
    cost_usd: 0,
    engine: "node v22.23.5",
  },
  results,
  ...extra,
});

try {
  // Kinds: a benchmark report by its config and route IDs, an arena report by its summary and challenges.
  assert.equal(reportKind(bench([route("s1-1")])), "bench");
  assert.equal(reportKind(arena([{ challenge: "flagger", pass: true }])), "arena");
  assert.equal(reportKind({ results: [] }), null);
  assert.equal(reportKind(null), null);

  // Timings and provenance are left out; everything measured is compared.
  const drive = comparableDrive(route("s1-1", { latency_p50_ms: 5, latency_p95_ms: 9, suite_version: "v2" }));
  for (const key of ["wall_ms", "latency_p50_ms", "latency_p95_ms", "suite_version"]) assert.ok(!(key in drive), key);
  assert.equal(drive.time_s, 30);
  assert.deepEqual(Object.keys(comparableDrive(route("s1-1"), [], ["pass", "failures"])).sort(), ["failures", "pass"]);
  const conditions = runConditions(bench([route("s1-1")], { config: { ...config, started_at: "x", completed: 3 } }));
  assert.ok(!("engine" in conditions) && !("started_at" in conditions) && !("completed" in conditions));
  assert.equal(conditions.runtime, "node");

  // Identical runs, even with other wall times, engine versions and saved names.
  const a = bench([route("s1-1"), route("s1-2"), route("s1-3")]);
  const b = bench([route("s1-1", { wall_ms: 5 }), route("s1-2"), route("s1-3")], {
    config: { ...config, engine: "node v22.24.0" },
    name: "other",
    manifest: { source_commit: "abc" },
  });
  const same = compareReports(a, b);
  assert.equal(same.identical, true);
  assert.deepEqual([same.same, same.changed, same.only_before, same.only_after], [3, 0, 0, 0]);
  assert.deepEqual(same.engines, { before: "node v22.23.5", after: "node v22.24.0" });
  assert.deepEqual(same.wall_s, { before: 3, after: 2 });
  assert.equal(wallSeconds(bench([route("s1-1", { wall_ms: undefined })])), null);
  assert.match(comparisonText(same), /bench runs identical/);
  assert.match(comparisonText(same), /wall time \(not compared\): 3 s → 2 s/);

  // A changed drive, a verdict flip, and drives on one side only.
  const c = bench([
    route("s1-1", { time_s: 31 }),
    route("s1-2", { pass: false, failures: ["timeout"], arrived: false }),
    route("s1-4"),
  ]);
  const moved = compareReports(a, c);
  assert.equal(moved.identical, false);
  assert.deepEqual([moved.same, moved.changed, moved.only_before, moved.only_after], [0, 2, 1, 1]);
  assert.deepEqual(moved.newly_failing, ["s1-2"]);
  assert.deepEqual(moved.newly_passing, []);
  assert.match(moved.drives.find((d) => d.id === "s1-1").differences[0], /^time_s: expected 30, actual 31$/);
  assert.equal(moved.drives.find((d) => d.id === "s1-3").status, "before");
  assert.equal(moved.drives.find((d) => d.id === "s1-4").status, "after");
  assert.deepEqual(compareReports(c, a).newly_passing, ["s1-2"]);
  // --ignore drops a field, --fields keeps only some, --only narrows the drives.
  assert.equal(
    compareReports(a, bench([route("s1-1", { time_s: 31 }), route("s1-2"), route("s1-3")]), { ignore: ["time_s"] })
      .identical,
    true,
  );
  assert.equal(
    compareReports(a, c, { fields: ["pass", "failures"] }).drives.find((d) => d.id === "s1-1").status,
    "same",
  );
  const narrowed = compareReports(a, c, { only: ["s1-1"] });
  assert.deepEqual(
    narrowed.drives.map((d) => d.id),
    ["s1-1"],
  );
  assert.equal(narrowed.summary.length, 0);
  assert.equal(compareReports(a, c, { limit: 1 }).drives.find((d) => d.id === "s1-2").differences.length, 1);

  // Summary fields and conditions are compared too; arena reports by challenge; kinds never mix.
  const summed = compareReports(a, bench(a.results, { summary: { scenarios: 4 } }));
  assert.deepEqual(summed.summary, [{ field: "scenarios", before: 3, after: 4 }]);
  assert.deepEqual(compareReports(a, bench(a.results, { config: { ...config, weather: "fog" } })).conditions, [
    "weather",
  ]);
  const held = compareReports(a, bench(a.results, { config: { ...config, heldout: true } }));
  assert.deepEqual(held.conditions, ["heldout"]);
  assert.match(comparisonText(held), /held-out routes: report these apart/);
  const ar = compareReports(
    arena([{ challenge: "flagger", pass: true, time_s: 30 }]),
    arena([{ challenge: "flagger", pass: false, failures: ["collision"], time_s: 30 }], {
      summary: { brain: "rules", set: "all", drives: 1, passed: 0, cost_usd: 0, engine: "node v22.24.0" },
    }),
  );
  assert.equal(ar.kind, "arena");
  assert.deepEqual(ar.newly_failing, ["flagger"]);
  assert.deepEqual(ar.conditions, []);
  assert.deepEqual(
    compareReports(arena([]), arena([], { summary: { brain: "cautious", set: "all", engine: "node v22" } })).conditions,
    ["brain"],
  );
  assert.throws(() => compareReports(a, arena([])), /Cannot compare a bench report with an arena report/);
  assert.throws(() => compareReports({}, a), /Not a saved benchmark or arena report: the first/);
  assert.equal(compareReports(a, bench(a.results, { suite_version: "custom" })).suite_versions.after, "custom");

  // The Markdown table: a row per pair, then each changed pair's drives.
  const markdown = comparisonMarkdown(
    [
      { name: "bare.json", comparison: same },
      { name: "city.json", comparison: moved },
      { name: "broken.json", error: "Cannot read broken.json" },
    ],
    { unpaired: ["fog.json (before)"] },
  );
  assert.match(markdown, /^\| Run \| Kind \| Driven \| Identical \| Passed before → after \| Result \|/);
  assert.match(markdown, /\| bare\.json \| bench \| 3 \| 3 \| 3 → 3 \| identical \|/);
  assert.match(markdown, /\| city\.json \| bench \| 4 \| 0 \| 3 → 2 \| 2 changed; 1 only before; 1 only after \|/);
  assert.match(markdown, /\| broken\.json \| — \| — \| — \| — \| Cannot read broken\.json \|/);
  assert.match(markdown, /\| fog\.json \(before\) \| — \| — \| — \| — \| on one side only \|/);
  assert.match(markdown, /- Newly failing: s1-2/);
  assert.match(markdown, /- s1-1 \(changed\): time\\_s: expected 30, actual 31/);
  assert.deepEqual(splitArguments(["--ignore", "tokens", "a.json", "--check", "b.json"]), {
    options: ["--ignore", "tokens", "--check"],
    paths: ["a.json", "b.json"],
  });

  // The CLI: files (plain or gzipped), directories paired by name, --check, --json and the refusals.
  const before = join(temp, "before");
  const after = join(temp, "after");
  mkdirSync(before);
  mkdirSync(after);
  writeFileSync(join(before, "bare.json"), JSON.stringify(a));
  writeFileSync(join(after, "bare.json"), JSON.stringify(b));
  writeFileSync(join(before, "city.json.gz"), gzipSync(JSON.stringify(a)));
  writeFileSync(join(after, "city.json.gz"), gzipSync(JSON.stringify(c)));
  writeFileSync(join(before, "fog.json"), JSON.stringify(a));
  let run = node("compare_runs.mjs", join(before, "bare.json"), join(after, "bare.json"), "--check");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /bare\.json: bench runs identical/);
  run = node("compare_runs.mjs", "--markdown", before, after, "--json", join(temp, "cmp.json"));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /\| city\.json\.gz \| bench \| 4 \| 0 \| 3 → 2 \|/);
  assert.match(run.stdout, /\| fog\.json \(before\) \|/);
  const saved = JSON.parse(readFileSync(join(temp, "cmp.json"), "utf8"));
  assert.equal(saved.format, "jev-run-comparison/1");
  assert.deepEqual(
    saved.pairs.map((p) => p.name),
    ["bare.json", "city.json.gz"],
  );
  assert.equal(node("compare_runs.mjs", "--check", before, after).status, 1);
  assert.equal(
    node("compare_runs.mjs", "--check", "--only", "s1-3", join(before, "bare.json"), join(after, "bare.json")).status,
    0,
  );
  writeFileSync(join(temp, "fog.json"), JSON.stringify(bench(a.results, { config: { ...config, weather: "fog" } })));
  run = node("compare_runs.mjs", join(before, "bare.json"), join(temp, "fog.json"));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /--any-conditions/);
  assert.equal(
    node("compare_runs.mjs", "--any-conditions", join(before, "bare.json"), join(temp, "fog.json")).status,
    0,
  );
  assert.equal(node("compare_runs.mjs", join(before, "bare.json")).status, 2);
  assert.equal(node("compare_runs.mjs", join(before, "bare.json"), after).status, 2);
  assert.equal(node("compare_runs.mjs", "--limit", "0", join(before, "bare.json"), join(after, "bare.json")).status, 2);
  assert.match(node("compare_runs.mjs", "--help").stdout, /--any-conditions/);
  assert.deepEqual(pairReports(before, after).only_before, ["fog.json"]);

  // The baseline finder names the nearest committed run when none matches, and counts verdict flips.
  const runs = join(temp, "runs");
  mkdirSync(runs);
  writeFileSync(join(runs, "20261101-000000-rules.json"), JSON.stringify(bench(a.results)));
  writeFileSync(
    join(runs, "20261102-000000-rules.json"),
    JSON.stringify(bench(a.results, { config: { ...config, weather: "fog", npcs: 0 } })),
  );
  const near = nearestBaseline({ ...config, weather: "rain" }, { directory: runs, committed: false });
  assert.match(near.path, /20261101-000000-rules\.json$/);
  assert.deepEqual(near.differ, ["weather"]);
  assert.equal(nearestBaseline(config, { directory: join(temp, "absent") }), null);
  const found = findBaseline(config, { directory: runs, committed: false });
  const flips = baselineComparison(found, c.results, { comparable: comparableResult, canonicalJson });
  assert.deepEqual(flips.newly_failing, ["s1-2"]);
  assert.deepEqual(flips.newly_passing, []);
  // Its CLI compares a saved report with the newest committed run; this temporary report has none.
  run = node("bench_baseline.mjs", join(temp, "fog.json"));
  assert.equal(run.status, 2);
  assert.match(run.stderr, /No complete committed run/);
  assert.equal(node("bench_baseline.mjs").status, 2);
  assert.equal(node("bench_baseline.mjs", "--help").status, 0);

  // --only-failed's selection: the failed IDs, refused for another kind or other conditions.
  assert.deepEqual(failedIds(c, "bench"), ["s1-2"]);
  assert.deepEqual(
    failedIds(
      arena([
        { challenge: "x", pass: false },
        { challenge: "y", pass: true },
      ]),
      "arena",
    ),
    ["x"],
  );
  assert.throws(() => failedIds(c, "arena"), /not a saved arena report/);
  writeFileSync(join(temp, "c.json"), JSON.stringify(c));
  assert.deepEqual(
    rerunSelection(join(temp, "c.json"), "bench", () => []),
    ["s1-2"],
  );
  assert.throws(() => rerunSelection(join(temp, "c.json"), "bench", () => ["weather"]), /other conditions \(weather\)/);
  assert.throws(() => rerunSelection(join(temp, "missing.json"), "bench", () => []), /--only-failed: Cannot read/);
  // an arena report by another driver, a local agent included, is not this run's to rerun
  const arenaRun = { set: "all", track: "guarded", brain: "my-agent" };
  assert.deepEqual(arenaConditions({ summary: { set: "all", brain: "my-agent" } }, arenaRun), []);
  assert.deepEqual(arenaConditions({ summary: { set: "all", brain: "rules" } }, arenaRun), ["driver"]);
  assert.deepEqual(arenaConditions({ summary: { set: "challenges", track: "open", brain: "rules" } }, arenaRun), [
    "set",
    "track",
    "driver",
  ]);
  console.log("k2 bench-results compare: ok");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
