// Checks for static/js/bench/stats.js, bench/score-display.js and scripts/score_report.mjs (on committed runs).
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
  countInterval,
  detectableRates,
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
import { asHeldout, printed, savedEntry, savedPath, savedRun } from "./bench_analysis_fixtures.mjs";
import { describeReport } from "./run_groups.mjs";
import assert from "./safe_assert.mjs";
import {
  main as scoreReportMain,
  planCost,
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
assert.throws(() => wilsonInterval(-1, 12), /at least 0/);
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

// The exact interval of a count (Garwood's tabulated values) and the pass rates a number of drives can tell apart.
assert.deepEqual(countInterval(0), { low: 0, high: 3.69 });
assert.deepEqual(countInterval(4), { low: 1.09, high: 10.24 });
assert.throws(() => countInterval(-1), /whole number/);
const reach = detectableRates(0.9, 12);
assert.deepEqual(reach, { lower: 0.37, higher: null });
assert.ok(drivesNeeded(0.9, 0.37) <= 12 && drivesNeeded(0.9, 0.38) > 12);
assert.ok(detectableRates(0.5, 100).higher > 0.6);

// score_report.mjs on Jev's 7 of 12 in the dry city.
const JEV = "20261203-233248-jev";
const jev = scoreReport(savedEntry(JEV), { top: 3 });
assert.deepEqual([jev.distribution.quartiles.min, jev.distribution.quartiles.max], [15.9, 57.6]);
const lost = Object.values(jev.mean_loss).reduce((sum, part) => sum + part, 0);
assert.ok(Math.abs(lost + jev.scores.score - 100) < 0.3, `${lost} lost and ${jev.scores.score} kept`);
assert.deepEqual(
  jev.habits.slice(0, 2).map((habit) => habit.part),
  ["jerk", "lateral"],
);
assert.deepEqual(
  jev.close_calls.map((row) => row.id),
  ["s1-8", "s1-6", "s1-12"],
);
assert.equal(jev.route_kinds.find((row) => row.group === "with signals").passed, 6);
assert.equal(jev.top_losses.length, 3);
// Its violations per kilometre, as the exact interval leaves them, and whether it answers in time.
assert.deepEqual(jev.violations, { count: 4, km: 12.16, per_km: 0.33, low: 0.09, high: 0.84 });
const jevText = scoreReportText(jev);
assert.match(jevText, /4 violations in 12\.16 km: 0\.33 per km \(95% interval 0\.09 to 0\.84\)/);
assert.match(jevText, /answers take 0\.15 s against a decision every 0\.26 s: fast enough for real time/);
const haiku = scoreReport(savedEntry("20261204-002204-llmclaudehaiku55"));
assert.equal(haiku.answers.keeps_up, false);
const RULES = "20261127-090850-rules";
assert.equal(scoreReport(savedEntry(RULES)).answers, null);
for (const heading of [/## Score attribution: jev/, /Component \| Mean points lost/, /Passed, but close/])
  assert.match(scoreReportMarkdown(jev), heading);
const oneDrive = scoreReport(savedEntry(JEV), { only: ["s1-1"] });
assert.equal(oneDrive.drives, 1);
assert.throws(() => scoreReport(savedEntry(JEV), { only: ["s1-99"] }), /Unknown drive ID/);
// A newer arena report records no stopped time (nothing is said of it); an older one records no scores at all.
const arena = scoreReport(savedEntry("2026-11-21/rules-arena"));
assert.ok(arena.drives === 62 && !scoreReportText(arena).includes("stopped"));
assert.ok(arena.outliers.drives.length > 0);
assert.match(scoreReportText(arena), /unusual scores \(outside [\d.]+ to [\d.]+\): [a-z-]+ [\d.]+/);
assert.throws(() => scoreReport(savedEntry("2026-11-20/claude-haiku-arena")), /records no scores/);

// --compare: what moved each score, between runs of the same drives under the same conditions.
const [before, after] = ["20261112-190003-rules", "20261114-210003-rules"];
const moved = scoreReport(savedEntry(after), { compare: savedEntry(before) }).comparison;
assert.equal(moved.matched, 12);
assert.match(`${moved.top_gains[0]?.text} ${moved.top_drops[0]?.text}`, /(pace|comfort|margin) [+-]/);
assert.throws(() => scoreReport(savedEntry(after), { compare: savedEntry(RULES) }), /differ in their weather/);
const two = savedRun(after);
two.results = two.results.slice(0, 2);
const few = describeReport(two, "few");
assert.throws(() => scoreReport(savedEntry(before), { compare: few }), /differ in their drives/);
assert.equal(scoreReport(savedEntry(before), { compare: few, anyConditions: true }).comparison.matched, 2);

// Held-out runs are read whole and in aggregate: no route, no kind of route.
const held = scoreReport(describeReport(asHeldout(savedRun(JEV)), "heldout.json"));
assert.deepEqual([held.top_losses, held.close_calls, held.route_kinds, held.outliers], [[], [], [], null]);
assert.ok(!/s10[123]-/.test(scoreReportText(held) + scoreReportMarkdown(held)));
assert.throws(() => scoreReport(describeReport(asHeldout(savedRun(JEV)), "h"), { only: ["s101-1"] }), /aggregate only/);
const part = asHeldout(savedRun(JEV));
part.results = part.results.slice(0, 1);
assert.throws(() => scoreReport(describeReport(part, "part")), /only some of the held-out routes/);

// Planning a comparison: the drives it takes, what they cost and what fewer can show.
const plan = printed(scoreReportMain, ["--plan-size", "0.9,0.7", "--cost-from", savedPath(JEV)]).text;
assert.match(plan, /different drives needed per driver: 62/);
assert.match(plan, /12-route suites per driver, each with its own seed: 6/);
assert.match(plan, /at jev's saved rate: \$9\.91 and 4\.3 hours per driver/);
const uncosted = savedRun(JEV);
uncosted.results = uncosted.results.map(({ cost_usd: _cost, ...result }) => result);
assert.equal(planCost({ drives_per_driver: 62 }, describeReport(uncosted, "uncosted")).cost_usd, null);
assert.match(printed(scoreReportMain, ["--plan-size", "0.8,0.8"]).text, /no sample size/);
assert.equal(
  printed(scoreReportMain, ["--detect", "0.9,12"]).text,
  "12 drives of each driver tell 90% apart from 37% or lower.\n",
);
assert.throws(() => scoreReportMain(["--detect", "90,12"]), /0 to 1/);

console.log("test_k3_bench-analysis_stats: ok");
