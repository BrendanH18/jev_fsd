// Checks for static/js/bench/stats.js, bench/scores.js (unroundedScores), and bench/score-display.js.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PART_LABELS,
  meanScoreDelta,
  meanScoreDeltaText,
  paceParts,
  pacePartsText,
  partMeans,
  routeKinds,
  scoreDeltaParts,
  scoreDeltaText,
  scoreDistribution,
  scoreLoss,
  scoreLossText,
  scoreOutliers,
  scoreSpread,
  weakestPart,
  weakestPartText,
} from "../static/js/bench/score-display.js";
import { driveScores, SCORES_VERSION, unroundedScores } from "../static/js/bench/scores.js";
import {
  bootstrapMeanInterval,
  drivesNeeded,
  effectSize,
  fisherExact,
  fiveNumber,
  histogram,
  pairedDifference,
  passRateText,
  quantile,
  rangeGap,
  seededRandom,
  signTest,
  sparkBar,
  spearman,
  summaryStats,
  verdictDiscordance,
  wilsonInterval,
} from "../static/js/bench/stats.js";
import { describeReport } from "./run_groups.mjs";
import assert from "./safe_assert.mjs";
import {
  closeCalls,
  main as scoreReportMain,
  planCost,
  planSampleSize,
  planSizeText,
  SCORE_REPORT_FORMAT,
  scoreReport,
  scoreReportMarkdown,
  scoreReportText,
} from "./score_report.mjs";

// 1. quantile
assert.equal(quantile([], 0.5), null);
assert.equal(quantile([NaN, null, Infinity], 0.5), null);
assert.equal(quantile([10, 20, 30, 40], 0), 10);
assert.equal(quantile([40, 10, 30, 20], 0.5), 25);
assert.equal(quantile([10, 20, 30, 40], 0.25), 17.5);
assert.equal(quantile([10, 20, 30, 40], 1), 40);
assert.throws(() => quantile([1, 2], -0.1), /0 to 1/);
assert.throws(() => quantile([1, 2], 1.1), /0 to 1/);

// 2. summaryStats
assert.equal(summaryStats([]), null);
assert.deepEqual(summaryStats([5, NaN]), { n: 1, min: 5, max: 5, mean: 5, median: 5, range: 0, sd: null });
assert.deepEqual(summaryStats([2, 4, 4, 4, 5, 5, 7, 9]), {
  n: 8,
  min: 2,
  max: 9,
  mean: 5,
  median: 4.5,
  range: 7,
  sd: 2.138,
});

// 3. fiveNumber
assert.equal(fiveNumber([]), null);
assert.deepEqual(fiveNumber([1, 2, 3, 4, 5]), { min: 1, q1: 2, median: 3, q3: 4, max: 5, iqr: 2 });

// 4-5. wilsonInterval & passRateText
assert.deepEqual(wilsonInterval(0, 0), { passed: 0, n: 0, rate: null, low: null, high: null });
const wAll = wilsonInterval(12, 12);
assert.equal(wAll.rate, 1);
assert.equal(wAll.high, 1);
assert.ok(wAll.low > 0.7 && wAll.low < 1);
const wZero = wilsonInterval(0, 12);
assert.equal(wZero.rate, 0);
assert.equal(wZero.low, 0);
assert.ok(wZero.high > 0 && wZero.high < 0.3);
const wMid = wilsonInterval(9, 12);
assert.equal(wMid.rate, 0.75);
assert.ok(wMid.low > 0.45 && wMid.low < 0.5 && wMid.high > 0.9 && wMid.high < 0.93);
assert.throws(() => wilsonInterval(13, 12), /exceed/);
assert.throws(() => wilsonInterval(-1, 12), /whole number/);
assert.equal(passRateText(0, 0), "no drives");
assert.equal(passRateText(9, 12), "9 of 12 passed (75%, 95% interval 47% to 91%)");

// 6-7. seededRandom & bootstrapMeanInterval
const rngA = seededRandom(42);
const rngB = seededRandom(42);
const drawsA = Array.from({ length: 10 }, () => rngA());
const drawsB = Array.from({ length: 10 }, () => rngB());
assert.deepEqual(drawsA, drawsB);
assert.ok(drawsA.every((x) => x >= 0 && x < 1));

assert.equal(bootstrapMeanInterval([]), null);
const boot1 = bootstrapMeanInterval([50], { seed: 7, resamples: 200 });
assert.deepEqual(boot1, { n: 1, mean: 50, low: 50, high: 50, level: 0.95 });
const bootA = bootstrapMeanInterval([10, 20, 30, 40, 50], { seed: 9, resamples: 500 });
const bootB = bootstrapMeanInterval([10, 20, 30, 40, 50], { seed: 9, resamples: 500 });
assert.deepEqual(bootA, bootB);
assert.equal(bootA.mean, 30);
assert.ok(bootA.low < 30 && bootA.high > 30);
assert.throws(() => bootstrapMeanInterval([1, 2], { level: 1 }), /between 0 and 1/);
assert.throws(() => bootstrapMeanInterval([1, 2], { resamples: 0 }), /above 0/);

// 8-10. signTest, pairedDifference, verdictDiscordance
assert.equal(signTest(0, 0), 1);
assert.equal(signTest(5, 5), 1);
assert.equal(signTest(10, 0), 0.002);
assert.equal(signTest(0, 10), 0.002);
assert.throws(() => signTest(-1, 2), /whole number/);

assert.equal(pairedDifference([null], [1]), null);
assert.throws(() => pairedDifference([1], [1, 2]), /same length/);
const pd = pairedDifference([80, 75, 90, 85, 70, 88], [70, 65, 80, 85, 60, 78], { seed: 3, resamples: 500 });
assert.equal(pd.n, 6);
assert.equal(pd.a_higher, 5);
assert.equal(pd.b_higher, 0);
assert.equal(pd.ties, 1);
assert.ok(pd.mean > 8 && pd.low > 0 && pd.p < 0.07);

const vd = verdictDiscordance([
  [true, true],
  [true, false],
  [true, false],
  [false, false],
]);
assert.deepEqual(vd, { n: 4, both_pass: 1, both_fail: 1, only_a: 2, only_b: 0, p: 0.5 });
assert.throws(() => verdictDiscordance([[1, true]]), /two booleans/);

// 11. fisherExact
assert.equal(fisherExact(0, 0, 5, 5), 1);
assert.equal(fisherExact(12, 12, 12, 12), 1);
assert.ok(fisherExact(12, 12, 2, 12) < 0.001);
assert.throws(() => fisherExact(5, 4, 1, 2), /exceed/);

// 12-13. effectSize & rangeGap
assert.equal(effectSize([1], [1, 2]), null);
assert.equal(effectSize([5, 5], [5, 5]), null);
const d = effectSize([10, 12, 14], [4, 6, 8]);
assert.equal(d, 3);
assert.deepEqual(rangeGap({ min: 10, max: 12 }, { min: 6, max: 8 }), { overlap: false, higher: "a", gap: 2 });
assert.deepEqual(rangeGap({ min: 4, max: 6 }, { min: 9, max: 11 }), { overlap: false, higher: "b", gap: 3 });
assert.deepEqual(rangeGap({ min: 5, max: 9 }, { min: 8, max: 12 }), { overlap: true, higher: null, gap: 0 });
assert.throws(() => rangeGap({ min: 5, max: 3 }, { min: 1, max: 2 }), /in order/);

// 14-15. histogram & sparkBar
const hist = histogram([0, 5, 100, 120, -5], { min: 0, max: 100, bins: 5 });
assert.equal(hist.length, 5);
assert.equal(hist[0].count, 3);
assert.equal(hist[4].count, 2);
assert.equal(sparkBar([0, 1, 4, 8, 0]), "·▁▄█·");
assert.equal(sparkBar([0, 0, 0]), "···");
assert.throws(() => histogram([1], { min: 10, max: 10 }), /exceed/);

// 16-17. spearman & drivesNeeded
assert.equal(spearman([1, 2], [1, 2]), null);
assert.equal(spearman([5, 5, 5], [1, 2, 3]), null);
assert.equal(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1);
assert.equal(spearman([1, 2, 3, 4], [40, 30, 20, 10]), -1);
assert.equal(spearman([1, 2, 2, 4], [10, 20, 20, 40]), 1);
assert.throws(() => spearman([1, 2, 3], [1, 2]), /same length/);

assert.equal(drivesNeeded(0.8, 0.8), null);
const nNeeded = drivesNeeded(0.9, 0.7);
assert.ok(Number.isInteger(nNeeded) && nNeeded >= 50 && nNeeded <= 70);
assert.throws(() => drivesNeeded(-0.1, 0.5), /0 to 1/);

// 18. unroundedScores (scores.js unchanged formula version)
assert.equal(SCORES_VERSION, 1);
const cleanDrive = {
  arrived: true,
  progress: 1,
  distance_m: 1000,
  tags: { length_m: 1000 },
  time_s: 72,
  stopped_s: 0,
  rms_jerk: 0.5,
  hard_brakes: 0,
  max_lat_accel: 1.0,
  collisions: 0,
  min_ttc_s: 5.0,
  min_headway_s: 3.0,
  safety_brakes: 0,
};
const rawClean = unroundedScores(cleanDrive);
assert.equal(rawClean.score, 100);
assert.equal(driveScores(cleanDrive).score, 100);

// 19-21. scoreLoss, scoreLossText, weakestPart, weakestPartText
const lossClean = scoreLoss(cleanDrive);
assert.equal(lossClean.lost, 0);
assert.equal(scoreLossText(cleanDrive), "lost nothing");
assert.equal(weakestPart(cleanDrive), null);
assert.equal(weakestPartText(cleanDrive), "");

const roughDrive = {
  arrived: true,
  progress: 1,
  distance_m: 1000,
  tags: { length_m: 1000 },
  time_s: 144,
  stopped_s: 54,
  rms_jerk: 5.0,
  hard_brakes: 2,
  max_lat_accel: 3.0,
  collisions: 0,
  min_ttc_s: 2.5,
  min_headway_s: 1.5,
  safety_brakes: 1,
};
const lossRough = scoreLoss(roughDrive);
assert.ok(
  Math.abs(lossRough.score + lossRough.progress + lossRough.pace + lossRough.comfort + lossRough.margin - 100) <= 0.2,
);
assert.ok(lossRough.pace > 15 && lossRough.comfort > 10);
assert.ok(scoreLossText(roughDrive).startsWith(`lost ${lossRough.lost.toFixed(1)}: `));
const weakRough = weakestPart(roughDrive);
assert.equal(weakRough.part, "pace");
assert.equal(weakestPartText(roughDrive), "pace");

const collidedDrive = { ...cleanDrive, collisions: 1, arrived: false, progress: 0.6 };
const lossColl = scoreLoss(collidedDrive);
assert.equal(lossColl.progress, 40);
assert.equal(lossColl.margin, 20);
assert.equal(lossColl.parts.collision, 20);
assert.equal(weakestPart(collidedDrive).part, "progress");

const collidedArrived = { ...cleanDrive, collisions: 1 };
assert.equal(weakestPart(collidedArrived).part, "margin");
assert.equal(weakestPart(collidedArrived).detail, "collision");
assert.equal(weakestPartText(collidedArrived), "margin (collision)");
assert.equal(PART_LABELS.collision, "collision");

// 22. paceParts & pacePartsText
assert.deepEqual(paceParts(roughDrive), { stopped_share: 0.375, moving_kmh: 40 });
assert.equal(pacePartsText(roughDrive), "stopped 38% of the time, 40.0 km/h while moving");
assert.deepEqual(paceParts({ time_s: 100, distance_m: 500 }), { stopped_share: null, moving_kmh: null });
assert.equal(pacePartsText({ time_s: 100, distance_m: 500 }), "");

// 23-25. scoreSpread, scoreDistribution, partMeans
const runResults = [cleanDrive, roughDrive, collidedArrived, { ...cleanDrive, stopped: true }];
const spread = scoreSpread(runResults);
assert.equal(spread.score.n, 3);
assert.equal(spread.score.max, 100);
assert.ok(spread.score.min < 70);

const dist = scoreDistribution(runResults, { bins: 10 });
assert.equal(dist.bins.length, 10);
assert.equal(dist.bar.length, 10);
assert.equal(dist.quartiles.max, 100);
assert.ok(dist.text.includes("scores 0 to 100:"));
assert.equal(scoreDistribution([]).text, "no scored drives");

const habits = partMeans(runResults);
assert.ok(habits.length === 6);
assert.ok(habits[0].mean <= habits[habits.length - 1].mean);
assert.deepEqual(partMeans([]), []);

// 26. scoreDeltaParts & scoreDeltaText
const delta = scoreDeltaParts(roughDrive, cleanDrive);
assert.ok(delta.score > 30);
assert.equal(delta.largest, "pace");
assert.ok(Math.abs(delta.progress + delta.pace + delta.comfort + delta.margin - delta.score) <= 0.2);
assert.ok(scoreDeltaText(roughDrive, cleanDrive).startsWith(`+${delta.score.toFixed(1)}: `));
assert.equal(scoreDeltaText(cleanDrive, cleanDrive), "unchanged");

// The mean change over pairs, route kinds and unusual scores
const change = meanScoreDelta([
  [roughDrive, cleanDrive],
  [cleanDrive, cleanDrive],
]);
assert.equal(change.mean, Math.round(delta.score * 5) / 10);
assert.equal(change.largest, "pace");
assert.equal(change.max_drop, 0);
assert.ok(meanScoreDeltaText(change).startsWith("mean score +"));
assert.equal(meanScoreDelta([]), null);

const kinds = routeKinds([
  { ...cleanDrive, pass: true, tags: { length_m: 400, signals: 0, stops: 1, lefts: 0 } },
  { ...roughDrive, pass: false, tags: { length_m: 950, signals: 2, stops: 1, lefts: 0 } },
]);
assert.deepEqual(
  kinds.map((row) => `${row.group} ${row.passed}/${row.n}`),
  [
    "under 500 m 1/1",
    "900 m or more 0/1",
    "no signals 1/1",
    "with signals 0/1",
    "with stop signs 1/2",
    "no left turns 1/2",
  ],
);
assert.equal(scoreOutliers([cleanDrive, roughDrive]), null);
const usual = [1, 2, 3, 4, 5].map((i) => ({ ...cleanDrive, id: `s1-${i}`, time_s: 72 + i }));
assert.deepEqual(
  scoreOutliers([...usual, { ...roughDrive, id: "s1-9" }]).drives.map((row) => row.id),
  ["s1-9"],
);

// 53-60. score_report.mjs: distribution, habits, top_losses, --compare, --only, --plan-size, held-out aggregate-only
const plan = planSampleSize(0.9, 0.7);
assert.equal(plan.difference_points, 20);
assert.equal(plan.drives_per_driver, nNeeded);
assert.equal(plan.city_12_repeats, Math.ceil(nNeeded / 12));
assert.equal(plan.arena_62_repeats, Math.ceil(nNeeded / 62));
assert.ok(planSizeText(plan).includes("12-route city suites per driver"));
assert.ok(planSizeText(planSampleSize(0.8, 0.8)).includes("no sample size"));

// (a plan priced from a saved run: its mean cost and time per drive)
const priced = planCost(plan, {
  driver: "jev",
  wall_s: 120,
  report: { results: [{ cost_usd: 0.1 }, { cost_usd: 0.3 }] },
});
assert.equal(priced.cost_usd, Math.round(plan.drives_per_driver * 20) / 100);
assert.equal(priced.wall_hours, Math.round((plan.drives_per_driver / 60) * 10) / 10);

const baseBench = {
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
  results: [
    { id: "s1-1", pass: true, failures: [], ...cleanDrive },
    { id: "s1-2", pass: true, failures: [], ...roughDrive },
  ],
};
const afterBench = {
  ...baseBench,
  results: [
    { id: "s1-1", pass: true, failures: [], ...roughDrive },
    { id: "s1-2", pass: true, failures: [], ...cleanDrive },
  ],
};
const repBefore = describeReport(baseBench, "before.json");
const repAfter = describeReport(afterBench, "after.json");
const sr = scoreReport(repAfter, { top: 2, compare: repBefore });
assert.equal(sr.format, SCORE_REPORT_FORMAT);
assert.equal(sr.top_losses.length, 2);
assert.equal(sr.top_losses[0].id, "s1-1");
assert.equal(sr.comparison.matched, 2);
assert.equal(sr.comparison.top_gains[0].id, "s1-2");
assert.equal(sr.comparison.top_drops[0].id, "s1-1");
assert.ok(scoreReportText(sr).includes("habits (lowest first):"));
assert.ok(scoreReportText(sr).includes("gain s1-2:"));
assert.ok(scoreReportMarkdown(sr).includes("## Score attribution: rules (after.json)"));

assert.ok(scoreReportText(sr).includes("stopped 25% of the time, 44.4 km/h while moving"));
assert.deepEqual(
  closeCalls(
    [
      { id: "a", pass: true, min_ttc_s: 1.2 },
      { id: "b", pass: true, min_ttc_s: 4 },
      { id: "c", pass: true, min_ttc_s: 0.8, safety_brakes: 2 },
      { id: "d", pass: false, min_ttc_s: 0.1 },
    ],
    (result) => result.id,
  ).map((row) => row.id),
  ["c", "a"],
);
const srOnly = scoreReport(repAfter, { only: ["s1-1"] });
assert.equal(srOnly.drives, 1);
assert.throws(() => scoreReport(repAfter, { only: ["s1-99"] }), /Unknown drive ID/);

// Held-out aggregate-only enforcement
const heldBench = describeReport(
  {
    ...baseBench,
    config: { ...baseBench.config, heldout: true, seed: 101, seeds: [101, 102, 103] },
    results: [{ id: "s101-1", pass: true, failures: [], ...roughDrive }],
  },
  "heldout.json",
);
const srHeld = scoreReport(heldBench);
assert.equal(srHeld.heldout, true);
assert.deepEqual(srHeld.top_losses, []);
assert.ok(!scoreReportText(srHeld).includes("s101-1"));
assert.ok(!scoreReportMarkdown(srHeld).includes("s101-1"));
assert.throws(() => scoreReport(heldBench, { only: ["s101-1"] }), /aggregate only/);

const srDir = mkdtempSync(join(tmpdir(), "jev-k3-score-report-"));
try {
  const fBefore = join(srDir, "before.json");
  const fAfter = join(srDir, "after.json");
  const fOut = join(srDir, "sr.json");
  const fSum = join(srDir, "sr.md");
  writeFileSync(fBefore, JSON.stringify(baseBench));
  writeFileSync(fAfter, JSON.stringify(afterBench));
  const outBuf = [];
  assert.equal(scoreReportMain(["--plan-size", "0.9,0.7"], { out: (t) => outBuf.push(t) }), 0);
  assert.ok(outBuf.join("").includes("drives needed per driver"));
  assert.equal(
    scoreReportMain(["--compare", fBefore, "--json", fOut, "--summary", fSum, fAfter], { out: () => {} }),
    0,
  );
  assert.equal(JSON.parse(readFileSync(fOut, "utf8")).format, SCORE_REPORT_FORMAT);
  assert.ok(readFileSync(fSum, "utf8").includes("## Score attribution:"));
} finally {
  rmSync(srDir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_stats: ok");
