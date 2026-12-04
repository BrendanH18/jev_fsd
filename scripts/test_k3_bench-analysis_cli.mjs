// Checks for enhanced offline report tools (run_table, run_summary, report, compare_runs, bench_baseline)
// and benchmark selection/runner/view options.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLUMN_HELP, COLUMN_VIEWS, COLUMNS } from "../static/js/bench/columns.js";
import { costEstimateText, earlierRunsText } from "../static/js/bench/panels.js";
import { savedRunMarkdown, scoreDistributionLine, weakestHabitLine } from "../static/js/bench/report.js";
import { routeKinds } from "../static/js/bench/score-display.js";
import {
  benchmarkDownloadName,
  matchingRuns,
  routeMatches,
  settingsFromConfig,
} from "../static/js/bench/view-options.js";
import { baselinesMarkdown, listBaselines, main as baselineMain } from "./bench_baseline.mjs";
import { archiveMarkdown, historyMarkdown } from "./bench_history.mjs";
import { failureStop, ROUTE_ORDERS, routeSelectionSummary, selectBenchRoutes } from "./bench_selection.mjs";
import { compareReports, comparisonMarkdown, comparisonText } from "./compare_runs.mjs";
import { formatTable, runTable, SCORE_PART_COLUMNS, statsMarkdown, tableStats } from "./run_table.mjs";
import assert from "./safe_assert.mjs";

const COMPARE_RUNS = fileURLToPath(new URL("./compare_runs.mjs", import.meta.url));
const RUN_TABLE = fileURLToPath(new URL("./run_table.mjs", import.meta.url));
const BENCH_NODE = fileURLToPath(new URL("./bench_node.mjs", import.meta.url));

const clean = {
  id: "s1-1",
  pass: true,
  arrived: true,
  progress: 1,
  distance_m: 1000,
  time_s: 72,
  stopped_s: 0,
  rms_jerk: 0.8,
  hard_brakes: 0,
  max_lat_accel: 1.0,
  collisions: 0,
  at_fault: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  min_ttc_s: 5,
  min_headway_s: 3,
  safety_brakes: 0,
  decisions: 100,
  fallbacks: 0,
  wall_ms: 1000,
  tags: { length_m: 1000, signals: 2, stops: 1, lefts: 1, rights: 1 },
  failures: [],
};
const rough = {
  ...clean,
  id: "s1-2",
  time_s: 144,
  stopped_s: 54,
  rms_jerk: 5.0,
  hard_brakes: 2,
  max_lat_accel: 3.0,
};
const report = {
  suite_version: "v2",
  config: {
    brain: "rules",
    map: "kitsilano",
    count: 2,
    seed: 1,
    npcs: 40,
    mode: "lockstep",
    weather: "dry",
    features: "city",
    pack: 3,
    engine: "node v22.23.5",
  },
  summary: { pass_rate: 1 },
  results: [clean, rough],
};

// 61. run_table.mjs --with-score-parts & score-part columns/sorting
assert.deepEqual(SCORE_PART_COLUMNS, ["weakest_part", "score_loss", "stopped_share", "moving_kmh"]);
const plainTable = runTable(report);
assert.ok(!plainTable.headers.includes("weakest_part"));
const richTable = runTable(report, { withScoreParts: true, sort: "score_loss:desc" });
for (const col of SCORE_PART_COLUMNS) assert.ok(richTable.headers.includes(col));
assert.equal(richTable.rows[0][0], "s1-2");
const pickedParts = runTable(report, {
  columns: ["id", "weakest_part", "score_loss", "stopped_share", "moving_kmh"],
  sort: "moving_kmh:asc",
});
assert.equal(pickedParts.rows[0][0], "s1-2");
assert.equal(pickedParts.rows[0][1], "pace");
assert.equal(pickedParts.rows[0][4], 40);
assert.ok(formatTable(pickedParts, "markdown").includes("40.0"));
const stats = tableStats(runTable(report, { columns: ["id", "score", "time_s"] }));
assert.deepEqual(
  stats.map((row) => row.column),
  ["score", "time_s"],
);
assert.equal(stats[1].min, 72);
assert.equal(stats[1].median, 108);
assert.match(statsMarkdown(stats), /time.+\| 72/);

// 62. report.js scoreDistributionLine, weakestHabitLine, savedRunMarkdown({ scoreBreakdown })
assert.ok(scoreDistributionLine(report.results).startsWith("Score spread: scores 0 to 100:"));
assert.ok(weakestHabitLine(report.results).startsWith("Costliest habit:"));
assert.equal(scoreDistributionLine([]), null);
assert.equal(weakestHabitLine([]), null);
const defaultMd = savedRunMarkdown(report);
assert.ok(!defaultMd.includes("Score spread:"));
const breakdownMd = savedRunMarkdown(report, { scoreBreakdown: true });
assert.ok(breakdownMd.includes("Score spread:"));
assert.ok(breakdownMd.includes("Costliest habit:"));

// 63. compare_runs.mjs --score-deltas
const reportAfter = { ...report, results: [clean, { ...rough, time_s: 90, stopped_s: 10 }] };
const plainCmp = compareReports(report, reportAfter);
assert.equal(plainCmp.drives[1].score_delta, undefined);
const deltaCmp = compareReports(report, reportAfter, { scoreDeltas: true });
assert.ok(deltaCmp.drives[1].score_delta.score > 0);
assert.equal(deltaCmp.score_change.drives, 2);
assert.equal(deltaCmp.score_change.largest, "pace");
assert.equal(deltaCmp.score_change.max_drop, 0);
assert.ok(comparisonText(deltaCmp).includes("mean score +"));
assert.ok(comparisonText(deltaCmp).includes("score: +"));
assert.ok(comparisonMarkdown([{ name: "city.json", comparison: deltaCmp }]).includes("score +"));

// run_table.mjs --view and --stats
const tableDir = mkdtempSync(join(tmpdir(), "jev-k3-table-"));
try {
  const path = join(tableDir, "run.json");
  writeFileSync(path, JSON.stringify(report));
  const table = (...argv) =>
    spawnSync(process.execPath, ["--experimental-default-type=module", RUN_TABLE, ...argv, path], { encoding: "utf8" });
  const header = table("--view", "safety", "--format", "csv").stdout.split("\n")[0];
  assert.equal(header.trim(), ["id", "pass", ...COLUMN_VIEWS.safety].join(","));
  assert.equal(JSON.parse(table("--stats", "--format", "json").stdout).find((row) => row.column === "time_s").max, 144);
  assert.notEqual(table("--view", "nothing").status, 0);
} finally {
  rmSync(tableDir, { recursive: true, force: true });
}

// --fail-on-score-drop fails on one drive's drop, though both drives still pass.
const dropDir = mkdtempSync(join(tmpdir(), "jev-k3-drop-"));
try {
  const [before, after] = [join(dropDir, "before.json"), join(dropDir, "after.json")];
  writeFileSync(before, JSON.stringify(reportAfter));
  writeFileSync(after, JSON.stringify(report));
  const drop = (limit) =>
    spawnSync(
      process.execPath,
      ["--experimental-default-type=module", COMPARE_RUNS, "--fail-on-score-drop", limit, before, after],
      { encoding: "utf8" },
    );
  assert.match(drop("1").stderr, /a drive's score fell by/);
  assert.equal(drop("1").status, 1);
  assert.equal(drop("60").status, 0);
} finally {
  rmSync(dropDir, { recursive: true, force: true });
}

// 64. bench_baseline.mjs listBaselines, baselinesMarkdown, --list
const dir = mkdtempSync(join(tmpdir(), "jev-k3-baselines-"));
try {
  writeFileSync(join(dir, "20261127-091927-rules.json"), JSON.stringify(report));
  const listed = listBaselines({ directory: dir, committed: false });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].file, "20261127-091927-rules.json");
  assert.equal(listed[0].passed, 2);
  assert.ok(listed[0].score > 70);
  const md = baselinesMarkdown(listed);
  assert.ok(md.includes("| File | Map | Driver |"));
  assert.ok(md.includes("20261127-091927-rules.json"));
  assert.equal(await baselineMain(["--list", "--markdown"]), 0);
  assert.equal(await baselineMain(["--list", "--json"]), 0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// 65-67. bench_selection.mjs: --match, --order (longest/shortest), routeSelectionSummary
const suite = [
  { id: "s1-1", tags: { length_m: 600, signals: 1, stops: 1, lefts: 0, rights: 1 } },
  { id: "s1-2", tags: { length_m: 1200, signals: 3, stops: 0, lefts: 2, rights: 1 } },
  { id: "s1-3", tags: { length_m: 900, signals: 2, stops: 2, lefts: 1, rights: 0 } },
];
assert.deepEqual(ROUTE_ORDERS, ["suite", "longest", "shortest"]);
assert.deepEqual(
  selectBenchRoutes(suite, { match: ["s1-[13]"] }).map((sc) => sc.id),
  ["s1-1", "s1-3"],
);
assert.throws(() => selectBenchRoutes(suite, { only: ["s1-1"], match: ["s1-*"] }), /either --only or --match/);
assert.deepEqual(
  selectBenchRoutes(suite, { order: "longest", limit: 2 }).map((sc) => sc.id),
  ["s1-2", "s1-3"],
);
assert.deepEqual(
  selectBenchRoutes(suite, { order: "shortest", limit: 2 }).map((sc) => sc.id),
  ["s1-1", "s1-3"],
);
assert.throws(() => selectBenchRoutes(suite, { order: "random" }), /Unknown route order/);
assert.deepEqual(routeSelectionSummary(suite), {
  routes: 3,
  total_km: 2.7,
  min_length_m: 600,
  mean_length_m: 900,
  max_length_m: 1200,
  signals: 6,
  stops: 3,
  lefts: 3,
  rights: 2,
});

const ran = [
  { id: "a", pass: false },
  { id: "b", pass: true },
  { id: "c", pass: false },
];
assert.equal(failureStop(ran.slice(0, 1), 4, { maxFailures: 2 }), null);
assert.equal(failureStop(ran, 4, { maxFailures: 2 }), "stopped after 2 failed routes (--max-failures)");
assert.equal(failureStop(ran, 3, { maxFailures: 2 }), null);
assert.equal(failureStop(ran.slice(0, 1), 4, { failFast: true }), "stopped after a failed (--fail-fast)");

// 68-70 & 76. bench_node.mjs CLI option parsing and early validation (no server needed)
const runNode = (...argv) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", BENCH_NODE, ...argv], { encoding: "utf8" });
const helpRes = runNode("--help");
assert.equal(helpRes.status, 0);
for (const flag of ["--match", "--order", "--min-score", "--score-breakdown", "json|markdown|csv"])
  assert.ok(helpRes.stdout.includes(flag), `missing ${flag} in bench_node --help`);
assert.equal(runNode("--order", "invalid").status, 1);
assert.match(runNode("--order", "invalid").stderr, /Unknown --order/);
assert.equal(runNode("--only", "s1-1", "--match", "s1-*").status, 1);
assert.match(runNode("--only", "s1-1", "--match", "s1-*").stderr, /either --only or --match/);
assert.equal(runNode("--min-score", "150").status, 1);
assert.match(runNode("--min-score", "150").stderr, /0 to 100/);
assert.equal(runNode("--list", "--list-format", "xml").status, 1);
assert.match(runNode("--list", "--list-format", "xml").stderr, /json or markdown or csv/);
assert.equal(runNode("--list", "--min-score", "50").status, 1);
assert.match(runNode("--list", "--min-score", "50").stderr, /Drop --min-score/);
assert.equal(runNode("--list", "--score-breakdown").status, 1);
assert.match(runNode("--fail-fast", "--max-failures", "2").stderr, /either --fail-fast or --max-failures/);
assert.match(runNode("--list", "--max-minutes", "5").stderr, /need a suite to drive/);

// 71. bench_history.mjs archiveMarkdown & historyMarkdown
const archMd = archiveMarkdown({
  archive_commit: "abcdef1234567890",
  held_out_files: 2,
  excluded: [{ path: "x.json" }],
  cohorts: [
    {
      conditions: { map: "kitsilano", brain: "rules", features: "city", weather: "dry", suite_version: "v2" },
      drive_ids: ["s1-1", "s1-2"],
      reports: [{ path: "data/runs/20261127-090850-rules.json" }],
    },
  ],
});
assert.ok(archMd.includes("## Benchmark archive (abcdef12)"));
assert.ok(archMd.includes("kitsilano"));
const histMd = historyMarkdown({
  reference: { path: "ref.json" },
  archive_commit: "abcdef1234567890",
  coverage: { archived_files: 10, held_out_files: 1, matched_files: 3, drives: 1 },
  latest_match: "data/runs/20261127-090850-rules.json",
  drives: [
    {
      id: "s1-1",
      reference: { pass: true },
      archived_passes: 2,
      archived_failures: 1,
      verdict_change: "recovered",
      failure_frequency: { failed_to_yield: 1 },
    },
  ],
});
assert.ok(histMd.includes("## Benchmark history: ref.json"));
assert.ok(histMd.includes("recovered"));

// 72-75. view-options.js & options.js: routeMatches score_loss/weakest/pace, comparisonDeltaSummary, describeBenchmarkConfig, benchmarkDownloadName partial
assert.equal(routeMatches("weakest:pace", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("weakest:comfort", { id: "s1-2", tags: rough.tags }, rough), false);
assert.equal(routeMatches("score_loss>20", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("moving_kmh<=40 stopped_share>0.3", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("score_loss>1", { id: "s1-1", tags: clean.tags }, clean), false);

// The page's column sets name real columns, and its form takes a saved run's settings.
for (const view of Object.values(COLUMN_VIEWS))
  for (const key of view) assert.ok(COLUMNS.some(([column]) => column === key));
for (const key of Object.keys(COLUMN_HELP)) assert.ok(COLUMNS.some(([column]) => column === key));
const settings = settingsFromConfig({ ...report.config, without: ["ice", "geese"], park: true });
assert.equal(settings.without, "ice,geese");
assert.equal(settings.park, true);
assert.equal(settings.track, "guarded");

// Earlier runs: the saved runs of the same conditions only, oldest first in the line.
const saved = (name, passRate, config = {}) => ({
  name,
  suite_version: "v2",
  config: { ...report.config, ...config },
  summary: { pass_rate: passRate },
});
const matching = matchingRuns(report, [saved("new", 1), saved("rain", 0, { weather: "rain" }), saved("old", 0.5)]);
assert.deepEqual(
  matching.map((run) => run.name),
  ["new", "old"],
);
assert.ok(earlierRunsText(matching, "rules").endsWith("pass rate 50% to 100%"));
assert.equal(earlierRunsText(matching.slice(1), "rules"), "");

// The cost of a run to come, from the driver's newest saved run that recorded one
const paidRun = { name: "paid", config: { brain: "jev" }, summary: { cost_usd: 1.2, scenarios: 12 } };
assert.match(costEstimateText([...matching, paidRun], "jev", 5), /^About \$0\.50* for 5 routes \(paid cost/);
assert.equal(costEstimateText([...matching, paidRun], "rules", 5), "");

// Each kind of route names the search that finds its routes
for (const row of routeKinds([clean, rough]))
  assert.ok([clean, rough].some((result) => routeMatches(row.find, { id: result.id, tags: result.tags }, result)));

assert.equal(
  benchmarkDownloadName(report.config, "json", { stopped: true, driven: 3 }),
  "jev-benchmark-kitsilano-rules-city-dry-s1-first-3.json",
);
assert.equal(benchmarkDownloadName(report.config, "json"), "jev-benchmark-kitsilano-rules-city-dry-s1.json");

console.log("test_k3_bench-analysis_cli: ok");
