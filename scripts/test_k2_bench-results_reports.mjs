// Run summaries and tables: the shared Markdown summary (static/js/bench/report.js) with its scores,
// totals, decisions, cost, feature counters, lowest-scoring passes and bounded errors; the offline
// summary CLI (run_summary.mjs) and the per-route table (run_table.mjs). No server is needed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  benchConditions,
  decisionLines,
  ERROR_CHARS,
  featureCountersLine,
  flaggedLine,
  lowestScores,
  mapsLine,
  parkingLine,
  markdownTable,
  runSummaryMarkdown,
  savedRunHeading,
  savedRunMarkdown,
  scoresLine,
  totalsLine,
} from "../static/js/bench/report.js";
import { explanationsMarkdown } from "./canonical_suite.mjs";
import { hardCityMarkdown } from "./hard_city_report.mjs";
import { formatTable, runTable } from "./run_table.mjs";
import { overviewMarkdown } from "./run_summary.mjs";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-k2-reports-"));
const node = (script, ...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", join(scripts, script), ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });

const drive = (id, extra = {}) => ({
  id,
  pass: true,
  arrived: true,
  failures: [],
  time_s: 60,
  distance_m: 600,
  progress: 1,
  collisions: 0,
  at_fault: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  rms_jerk: 1.5,
  max_lat_accel: 2.5,
  min_ttc_s: 3,
  tags: { length_m: 600, signals: 2, stops: 1, lefts: 1, rights: 0 },
  ...extra,
});
const results = [
  drive("s1-1"),
  drive("s1-2", { time_s: 200, rms_jerk: 4 }),
  drive("s1-3", { time_s: 90 }),
  drive("s1-4", { pass: false, failures: ["collision"], collisions: 1, at_fault: 1, hump_hits: 2 }),
  drive("s1-5", { pass: false, failures: ["simulation error"], simulation_error: "x".repeat(500), hump_hits: 1 }),
];
const config = { brain: "rules", map: "kitsilano", features: "city", weather: "dry", seed: 1, count: 5, npcs: 40 };

try {
  // The summary's extra lines: scores, totals, feature counters, lowest-scoring passes, bounded errors.
  assert.match(
    scoresLine(results),
    /^Scores: progress 100% · pace [\d.]+ · comfort [\d.]+ · margin [\d.]+ · lost [\d.]+ s\/km$/,
  );
  assert.equal(scoresLine([]), null);
  assert.equal(totalsLine(results), "Driven: 3.00 km · 1 collision (1 at fault) · 0.33 violations per km");
  assert.equal(totalsLine([]), null);
  assert.equal(featureCountersLine(results), "Feature counters: hump_hits 3 (2 routes)");
  assert.equal(featureCountersLine([drive("s1-1")]), null);
  assert.deepEqual(decisionLines(results), []);
  const model = [
    drive("a", {
      decisions: 10,
      model_decisions: 8,
      local_decisions: 1,
      fallback_decisions: 1,
      partial_decisions: 0,
      cost_usd: 0.012,
      calls: 8,
      tokens: 4200,
    }),
  ];
  assert.deepEqual(decisionLines(model), [
    "Decisions: 10 (80% model · 10% local · 10% fallback)",
    "Cost: $0.0120 over 8 calls and 4,200 tokens",
  ]);
  const lowest = lowestScores(results);
  assert.deepEqual(
    lowest.map((row) => row.id),
    ["s1-2", "s1-3", "s1-1"],
  );
  assert.equal(lowestScores(results.slice(0, 2)), null);
  const text = runSummaryMarkdown({
    title: "Benchmark: rules",
    conditions: benchConditions(config),
    results,
    suiteVersion: "v2",
  });
  assert.match(text, /^## Benchmark: rules\n\nkitsilano · city · dry · seed 1\n\n3 of 5 routes passed/);
  assert.match(text, /\nScores: progress 100%/);
  assert.match(text, /\nDriven: 3\.00 km · 1 collision \(1 at fault\) · 0\.33 violations per km\.\n/);
  assert.match(text, /\nFeature counters: hump\\_hits 3 \(2 routes\)\.\n/);
  assert.match(
    text,
    /Lowest-scoring passes:\n\n\| Route \| Score \| Pace \| Comfort \| Margin \|\n\|---\|---:\|---:\|---:\|---:\|\n\| s1-2 \|/,
  );
  const errorRow = text.split("\n").find((line) => line.startsWith("| s1-5 |"));
  assert.ok(errorRow.length < ERROR_CHARS + 80, errorRow.length);
  assert.ok(errorRow.includes("…"));
  // Non-default traffic and the realtime clock are named among the conditions.
  assert.deepEqual(benchConditions({ ...config, npcs: 0, mode: "realtime" }).slice(-2), [
    "0 traffic cars",
    "realtime clock",
  ]);
  assert.equal(
    markdownTable(
      ["A", "N"],
      [
        ["x|y", 2],
        [null, 3],
      ],
      { numeric: ["N"] },
    ),
    "| A | N |\n|---|---:|\n| x&#124;y | 2 |\n| — | 3 |\n",
  );

  // A saved report read back: benchmark by config (held-out noted), arena by summary.
  assert.equal(savedRunHeading({ config, results }).title, "Benchmark: rules");
  const heldout = savedRunMarkdown({
    config: { ...config, heldout: true, seeds: [101, 102] },
    results,
    suite_version: "v2",
  });
  assert.match(heldout, /^## Held-out benchmark: rules\n\nkitsilano · city · dry · held-out seeds 101, 102/);
  assert.match(heldout, /Held-out routes: report them apart and never debug against them/);
  const arena = {
    suite_version: "v2",
    summary: { brain: "cautious", set: "all", track: "open" },
    results: [{ challenge: "flagger", pass: false, failures: ["red light"], time_s: 40 }],
  };
  assert.match(
    savedRunMarkdown(arena),
    /^## Arena: cautious\n\nall · open track\n\n0 of 1 drive passed · score [\d.]+ · suite v2\./,
  );
  assert.match(savedRunMarkdown(arena), /\| flagger \| 40 s \| red light \|/);
  assert.match(
    savedRunMarkdown({ ...arena, stopped: "stopped after flagger failed (--fail-fast)" }),
    /Stopped early: stopped after flagger failed/,
  );
  assert.throws(() => savedRunMarkdown({ results: [] }), /Not a saved benchmark or arena report/);
  assert.match(
    overviewMarkdown([
      { name: "a.json", report: { config, results, suite_version: "v2" } },
      { name: "b.json", error: "bad" },
    ]),
    /\| a\.json \| rules \| kitsilano · city · dry · seed 1 \| 3\/5 \| [\d.]+ \| v2 \|\n\| b\.json \| — \| bad \|/,
  );

  // The summary CLI: one report, several (with an overview), --output appends, unreadable ones fail.
  const report = join(temp, "run.json");
  writeFileSync(report, JSON.stringify({ suite_version: "v2", config, results }));
  writeFileSync(join(temp, "arena.json"), JSON.stringify(arena));
  let run = node("run_summary.mjs", report);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^## Benchmark: rules/);
  run = node("run_summary.mjs", report, join(temp, "arena.json"));
  assert.match(run.stdout, /^## Saved runs\n/);
  assert.match(run.stdout, /## Arena: cautious/);
  writeFileSync(join(temp, "summary.md"), "# Job\n");
  assert.equal(node("run_summary.mjs", "--output", join(temp, "summary.md"), report).status, 0);
  assert.match(readFileSync(join(temp, "summary.md"), "utf8"), /^# Job\n## Benchmark: rules/);
  writeFileSync(join(temp, "bad.json"), "{}");
  run = node("run_summary.mjs", report, join(temp, "bad.json"));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /bad\.json: not a saved benchmark or arena report/);
  assert.equal(node("run_summary.mjs").status, 2);

  // The per-route table: every column by default, chosen columns, sorting, failures, a search.
  const full = runTable({ config, results });
  assert.deepEqual(full.headers.slice(0, 11), [
    "id",
    "pass",
    "failures",
    "simulation_error",
    "length_m",
    "signals",
    "stops",
    "lefts",
    "rights",
    "progress",
    "pace",
  ]);
  assert.equal(full.rows.length, 5);
  const picked = runTable({ config, results }, { columns: ["id", "time_s"], sort: "time_s:desc" });
  assert.deepEqual(
    picked.rows.map((row) => row[0]),
    ["s1-2", "s1-3", "s1-1", "s1-4", "s1-5"],
  );
  assert.deepEqual(runTable({ config, results }, { columns: ["id"], failures: true }).rows, [["s1-4"], ["s1-5"]]);
  assert.deepEqual(runTable({ config, results }, { columns: ["id"], query: "time>80 -s1-2" }).rows, [["s1-3"]]);
  assert.throws(() => runTable({ config, results }, { columns: ["nope"] }), /Unknown column nope/);
  assert.throws(() => runTable({ config, results }, { sort: "time_s:up" }), /must be asc or desc/);
  const md = formatTable(runTable({ config, results }, { columns: ["id", "pass", "score", "progress"] }), "markdown");
  assert.match(
    md,
    /^\| id \| pass \| score \| progress \|\n\|---\|---\|---:\|---:\|\n\| s1-1 \| PASS \| [\d.]+ \| 100% \|/,
  );
  assert.match(
    formatTable(runTable({ config, results }, { columns: ["id", "failures"], failures: true }), "csv"),
    /^id,failures\r\ns1-4,collision\r\n/,
  );
  assert.match(formatTable({ headers: ["a", "b"], rows: [["x\ty", null]] }, "tsv"), /^a\tb\nx y\t\n$/);
  run = node("run_table.mjs", "--format", "tsv", "--columns", "id,pass", "--failures", report);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "id\tpass\ns1-4\tfalse\ns1-5\tfalse\n");
  assert.equal(node("run_table.mjs", "--format", "xml", report).status, 2);
  assert.equal(node("run_table.mjs", "--columns", "nope", report).status, 1);
  run = node("run_table.mjs", join(temp, "arena.json"), "--columns", "id,pass");
  assert.equal(run.stdout, "| id | pass |\n|---|---|\n| flagger | FAIL |\n");
  // Open-track checks, parking outcomes and per-map passes.
  assert.equal(
    flaggedLine([{ flagged_by_check: { red_light: 2, rolled_stop: 1 } }, { flagged_by_check: { red_light: 1, x: 0 } }]),
    "Flagged by check: red_light 3, rolled_stop 1",
  );
  assert.equal(flaggedLine(results), null);
  assert.equal(
    parkingLine([{ parked: true }, { parked: true }, { parked: null, no_space: true }, { parked: false }]),
    "Parking: 2 parked, 1 with no space, 1 not parked",
  );
  assert.equal(parkingLine(results), null);
  const mapped = [
    { challenge: "a", map: "toronto", pass: true },
    { challenge: "b", map: "kitsilano", pass: false },
    { challenge: "c", map: "kitsilano", pass: true },
  ];
  assert.equal(mapsLine(mapped), "By map: kitsilano 1/2, toronto 1/1");
  assert.equal(mapsLine(mapped.slice(1)), null);
  assert.equal(mapsLine(results), null);
  assert.match(
    runSummaryMarkdown({ title: "Arena", results: mapped, kind: "drive", idOf: (r) => r.challenge }),
    /\nBy map: kitsilano 1\/2, toronto 1\/1\.\n/,
  );
  assert.match(
    savedRunMarkdown({ config, results }, { notes: ["Compared with x: s1-4 newly failing"] }),
    /\nCompared with x: s1-4 newly failing\.\n/,
  );

  // The hard city table escapes Markdown and cuts long errors.
  const hard = hardCityMarkdown({
    slice: "hard-city-v1",
    map: "kitsilano",
    seed: 1,
    counts: { pass: 0, fail: 1, error: 0, skipped: 0, missing: 0 },
    legs: [
      {
        id: "s1_4",
        weather: "dry",
        hour: 23.5,
        park: false,
        expected_routes: ["s1-4"],
        status: "fail",
        routes: [{ id: "s1-4", pass: false, failures: ["simulation error"], simulation_error: `*${"e".repeat(400)}` }],
      },
    ],
    shards_received: [0],
    shards_expected: 1,
    passed: false,
  });
  const hardRow = hard.split("\n").find((line) => line.startsWith("| s1\\_4 |"));
  assert.ok(hardRow, hard);
  assert.ok(hardRow.includes("\\*eee") && hardRow.includes("…") && hardRow.length < 320, hardRow);

  // run_table --compare and --top; canonical_suite --markdown; compare_runs --summary.
  const before = { config, results: results.map((r) => (r.id === "s1-4" ? { ...r, pass: true, failures: [] } : r)) };
  const compared = runTable(
    { config, results },
    { columns: ["id", "compared_verdict", "score_delta"], compare: before, sort: "id", top: 4 },
  );
  assert.equal(compared.rows.length, 4);
  assert.deepEqual(compared.rows[3].slice(0, 2), ["s1-4", "PASS"]);
  assert.deepEqual(compared.rows[0], ["s1-1", "PASS", 0]);
  const table = explanationsMarkdown([
    ["a.json", { declared: "v2", eligible: "v2", issues: [] }],
    [
      "b.json",
      { declared: "custom", eligible: "custom", issues: Array.from({ length: 7 }, (_, i) => ({ path: `p${i}` })) },
    ],
    ["c.json", { error: "Cannot read c.json" }],
  ]);
  assert.match(table, /^\| Report \| Declared \| Eligible \| Qualifies \| Issues \|\n/);
  assert.match(table, /\| a\.json \| v2 \| v2 \| yes \| — \|/);
  assert.match(table, /\| b\.json \| custom \| custom \| no \| p0, p1, p2, p3, p4 and 2 more \|/);
  assert.match(table, /\| c\.json \| — \| — \| no \| Cannot read c\.json \|/);
  const v2 = fileURLToPath(new URL("../data/runs/20261127-090850-rules.json", import.meta.url));
  run = node("canonical_suite.mjs", "--markdown", v2, join(temp, "missing.json"));
  assert.match(run.stdout, /\| .*20261127-090850-rules\.json \| v2 \| v2 \| yes \| — \|/);
  assert.match(run.stdout, /missing\.json \| — \| — \| no \|/);
  writeFileSync(join(temp, "after.json"), JSON.stringify({ suite_version: "v2", config, results: results.slice(1) }));
  writeFileSync(join(temp, "job.md"), "");
  run = node("compare_runs.mjs", "--summary", join(temp, "job.md"), report, join(temp, "after.json"));
  assert.equal(run.status, 0, run.stderr);
  assert.match(readFileSync(join(temp, "job.md"), "utf8"), /^## Run comparison\n\n\| Run \|/);
  run = node(
    "run_table.mjs",
    report,
    "--compare",
    join(temp, "after.json"),
    "--columns",
    "id,compared_verdict",
    "--top",
    "2",
    "--format",
    "tsv",
  );
  assert.equal(run.stdout, "id\tcompared_verdict\ns1-1\t\ns1-2\tPASS\n");
  run = node("run_table.mjs", report, "--columns", "id,pass", "--top", "2", "--format", "json");
  assert.deepEqual(JSON.parse(run.stdout), [
    { id: "s1-1", pass: true },
    { id: "s1-2", pass: true },
  ]);

  // run_summary takes a directory for its reports; run_manifest checks several artifacts at once.
  const dir = join(temp, "dir");
  mkdirSync(dir);
  writeFileSync(join(dir, "b.json"), JSON.stringify(arena));
  writeFileSync(join(dir, "a.json"), JSON.stringify({ suite_version: "v2", config, results }));
  writeFileSync(join(dir, "notes.txt"), "not a report");
  run = node("run_summary.mjs", dir);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^## Saved runs\n\n\| Report \|[^\n]*\n\|[^\n]*\n\| a\.json \|[^\n]*\n\| b\.json \|/);
  run = node("run_manifest.mjs", "--markdown", v2, join(temp, "missing.json"));
  assert.match(run.stdout, /^\| Artifact \| Driver \| Suite \| Commit \| Engine \| Replays here \| To change \|\n/);
  assert.match(
    run.stdout,
    /20261127-090850-rules\.json \| rules \| v2 \| [0-9a-f]{12} \| node v22\.23\.5 \| (yes|no) \|/,
  );
  assert.match(run.stdout, /missing\.json \| — \| — \| — \| — \| no \| Cannot read/);
  run = node("run_manifest.mjs", v2, v2.replace("090850", "090849"));
  assert.deepEqual(Object.keys(JSON.parse(run.stdout)).length, 2);
  console.log("k2 bench-results reports: ok");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
