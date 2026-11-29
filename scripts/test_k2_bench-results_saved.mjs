// Guards over the committed artifacts: every saved benchmark run (data/runs/) and published arena
// report (data/results/) is understood by the offline tools; the newest runs' saved verdicts and
// summaries are what failures() and aggregate() give for their saved drives today, so a change to the
// pass rules or the summary shows here first; display scores stay finite and in range on every saved
// drive; and no tuned run carries a held-out route.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { aggregate, failures } from "../static/js/bench/metrics.js";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { savedRunMarkdown } from "../static/js/bench/report.js";
import { driveScores } from "../static/js/bench/scores.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { readJson } from "./cli_tools.mjs";
import { compareReports, reportKind } from "./compare_runs.mjs";
import { runTable } from "./run_table.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const tracked = (dir) =>
  execFileSync("git", ["ls-files", "-z", "--", dir], { cwd: root, encoding: "utf8" })
    .split("\0")
    .filter((path) => path.endsWith(".json"));
const runs = tracked("data/runs");
const published = tracked("data/results");
assert.ok(runs.length >= 50, `committed runs: ${runs.length}`);
assert.ok(published.length >= 10, `published arena reports: ${published.length}`);

const heldoutPrefixes = HELDOUT_SEEDS.map((seed) => `s${seed}-`);
let checkedVerdicts = 0;
for (const path of [...runs, ...published]) {
  const report = readJson(`${root}/${path}`);
  const kind = reportKind(report);
  assert.equal(kind, path.startsWith("data/runs/") ? "bench" : "arena", path);
  // The offline tools read every one: its summary, its table, and a comparison with itself.
  assert.match(savedRunMarkdown(report), /^## (Held-out benchmark|Benchmark|Arena): /, path);
  assert.equal(runTable(report).rows.length, report.results.length, path);
  const self = compareReports(report, report);
  assert.equal(self.identical, true, path);
  assert.equal(self.same, report.results.length, path);
  for (const result of report.results) {
    const scores = driveScores(result);
    for (const key of ["score", "pace", "comfort", "margin"])
      assert.ok(Number.isFinite(scores[key]) && scores[key] >= 0 && scores[key] <= 100, `${path} ${key}`);
    assert.ok(scores.progress >= 0 && scores.progress <= 1, `${path} progress`);
  }
  if (kind !== "bench") continue;
  // A tuned run never carries a held-out route (bench/heldout.js; never debug or tune against them).
  if (!report.config.heldout)
    for (const { id } of report.results)
      assert.ok(!heldoutPrefixes.some((prefix) => id.startsWith(prefix)), `${path} has held-out route ${id}`);
  // The newest runs, made with today's pass rules and summary: both recompute from the saved drives.
  if (!/\/20261127-/.test(path)) continue;
  for (const result of report.results) {
    assert.deepEqual(failures(result), result.failures, `${path} ${result.id} failures`);
    assert.equal(result.failures.length === 0, result.pass, `${path} ${result.id} pass`);
  }
  assert.equal(canonicalJson(aggregate(report.results)), canonicalJson(report.summary), `${path} summary`);
  checkedVerdicts++;
}
assert.ok(checkedVerdicts >= 10, `recomputed runs: ${checkedVerdicts}`);
console.log(
  `k2 bench-results saved: ${runs.length} runs and ${published.length} arena reports; ${checkedVerdicts} recomputed`,
);
