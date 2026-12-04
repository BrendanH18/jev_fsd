// Checks for enhanced offline report tools (run_table, run_summary, report, compare_runs, bench_baseline)
// and benchmark selection/runner/view options.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { savedRunMarkdown, scoreDistributionLine, weakestHabitLine } from "../static/js/bench/report.js";
import { baselinesMarkdown, listBaselines, main as baselineMain } from "./bench_baseline.mjs";
import { compareReports, comparisonMarkdown, comparisonText } from "./compare_runs.mjs";
import { formatTable, runTable, SCORE_PART_COLUMNS } from "./run_table.mjs";
import assert from "./safe_assert.mjs";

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
assert.ok(comparisonText(deltaCmp).includes("score: +"));
assert.ok(comparisonMarkdown([{ name: "city.json", comparison: deltaCmp }]).includes("score +"));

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

console.log("test_k3_bench-analysis_cli: ok");
