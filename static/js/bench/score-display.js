// Explanations of a display score (bench/scores.js): where a drive's points went, which part cost
// most, how the scores of a run spread and what moved a score between two runs. Display only, like
// the scores themselves: computed from a saved result when shown, never written into one, and the
// formulas (SCORES_VERSION) are untouched.
import { comfortParts, driverScores, driveScores, marginParts, unroundedScores } from "./scores.js";
import { fiveNumber, histogram, pairedDifference, sparkBar, summaryStats, wilsonInterval } from "./stats.js";

const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// The weights of the parts of comfort and of margin, as in bench/scores.js.
const COMFORT_WEIGHTS = { jerk: 0.4, hard_brakes: 0.3, lateral: 0.3 };
const MARGIN_WEIGHTS = { ttc: 0.4, headway: 0.3, safety_brakes: 0.3 };
export const PART_LABELS = Object.freeze({
  jerk: "jerk",
  hard_brakes: "hard brakes",
  lateral: "lateral acceleration",
  ttc: "time to collision",
  headway: "headway",
  safety_brakes: "safety brakes",
  collision: "collision",
});

// Where the points a drive did not score went. The score is progress * (pace + comfort + margin) / 3,
// so the 100 - score lost splits exactly into the route not covered (`progress`) and a third each of
// what pace, comfort and margin gave up over the part that was covered. `parts` splits comfort and
// margin further by their own weights (a collision takes the whole margin).
export function scoreLoss(result) {
  const s = unroundedScores(result);
  const share = s.progress / 3;
  const comfort = comfortParts(result);
  const margin = marginParts(result);
  const parts = {};
  for (const [key, weight] of Object.entries(COMFORT_WEIGHTS)) parts[key] = 100 * weight * (1 - comfort[key]) * share;
  if (result.collisions > 0) parts.collision = 100 * share;
  else
    for (const [key, weight] of Object.entries(MARGIN_WEIGHTS)) parts[key] = 100 * weight * (1 - margin[key]) * share;
  return {
    score: round(s.score),
    lost: round(100 - s.score),
    progress: round((1 - s.progress) * 100),
    pace: round((100 - s.pace) * share),
    comfort: round((100 - s.comfort) * share),
    margin: round((100 - s.margin) * share),
    parts: Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, round(value)])),
  };
}

const LOSS_KEYS = ["progress", "pace", "comfort", "margin"];

// "lost 36.8: pace 19.5, comfort 14.0, margin 3.3" (the parts that lost nothing are left out), or
// "lost nothing".
export function scoreLossText(result) {
  const loss = scoreLoss(result);
  const parts = LOSS_KEYS.filter((key) => loss[key] > 0)
    .sort((a, b) => loss[b] - loss[a] || LOSS_KEYS.indexOf(a) - LOSS_KEYS.indexOf(b))
    .map((key) => `${key} ${loss[key].toFixed(1)}`);
  return parts.length ? `lost ${loss.lost.toFixed(1)}: ${parts.join(", ")}` : "lost nothing";
}

// The part that cost a drive most points (progress, pace, comfort or margin), with, for comfort and
// margin, the measurement behind it: { part: "comfort", detail: "jerk", lost: 14 }. Null for a drive
// that lost nothing.
export function weakestPart(result) {
  const loss = scoreLoss(result);
  const [part] = LOSS_KEYS.filter((key) => loss[key] > 0).sort(
    (a, b) => loss[b] - loss[a] || LOSS_KEYS.indexOf(a) - LOSS_KEYS.indexOf(b),
  );
  if (!part) return null;
  const within =
    part === "comfort" ? Object.keys(COMFORT_WEIGHTS) : part === "margin" ? Object.keys(MARGIN_WEIGHTS) : [];
  const candidates = part === "margin" && loss.parts.collision !== undefined ? ["collision"] : within;
  const [detail = null] = candidates.filter((key) => loss.parts[key] > 0).sort((a, b) => loss.parts[b] - loss.parts[a]);
  return { part, detail, lost: loss[part] };
}

// "comfort (jerk)", "pace" or "" for a drive that lost nothing: the weakest part as a table cell.
export function weakestPartText(result) {
  const weakest = weakestPart(result);
  if (!weakest) return "";
  return weakest.detail ? `${weakest.part} (${PART_LABELS[weakest.detail]})` : weakest.part;
}

// Why the pace is what it is: the share of the drive spent stopped and the speed while moving, from
// the saved `stopped_s`, `time_s` and `distance_m`. Null fields when the result does not record them
// (arena results keep no `stopped_s`).
export function paceParts(result) {
  const time = Number.isFinite(result.time_s) ? result.time_s : null;
  const stopped = Number.isFinite(result.stopped_s) ? result.stopped_s : null;
  const distance = Number.isFinite(result.distance_m) ? result.distance_m : null;
  const moving = time !== null && stopped !== null ? time - stopped : null;
  return {
    stopped_share: time > 0 && stopped !== null ? round(Math.min(1, stopped / time), 3) : null,
    moving_kmh: moving > 0 && distance !== null ? round((distance / moving) * 3.6) : null,
  };
}

// "stopped 38% of the time, 27.4 km/h while moving", or "" when the result records neither.
export function pacePartsText(result) {
  const { stopped_share: stopped, moving_kmh: moving } = paceParts(result);
  return [
    stopped === null ? null : `stopped ${Math.round(stopped * 100)}% of the time`,
    moving === null ? null : `${moving.toFixed(1)} km/h while moving`,
  ]
    .filter(Boolean)
    .join(", ");
}

const SCORE_KEYS = ["score", "pace", "comfort", "margin"];

// How the drives of one run spread on each display score: count, smallest, largest, mean, median,
// range and standard deviation of score, pace, comfort and margin (stopped drives left out).
export function scoreSpread(results) {
  const scored = results.filter((result) => !result.stopped).map(driveScores);
  return Object.fromEntries(SCORE_KEYS.map((key) => [key, summaryStats(scored.map((s) => s[key]))]));
}

// The scores of a run in ten bins of ten points with a one-line picture of them and the quartiles:
// { bins, bar: "··▁▃█▅▂···", quartiles, text }.
export function scoreDistribution(results, { bins = 10 } = {}) {
  const scores = results.filter((result) => !result.stopped).map((result) => driveScores(result).score);
  const counted = histogram(scores, { min: 0, max: 100, bins });
  const quartiles = fiveNumber(scores);
  const bar = sparkBar(counted.map((bin) => bin.count));
  return {
    bins: counted,
    bar,
    quartiles,
    text: quartiles
      ? `scores 0 to 100: ${bar} · lowest ${quartiles.min}, median ${quartiles.median}, highest ${quartiles.max}`
      : "no scored drives",
  };
}

// The mean of each measurement behind comfort and margin over a run, 0 to 1 (1 is best), lowest
// first: which habit costs this driver most. Collided drives count for the collision alone.
export function partMeans(results) {
  const driven = results.filter((result) => !result.stopped);
  if (!driven.length) return [];
  const sums = new Map();
  const add = (key, value) => sums.set(key, (sums.get(key) || 0) + value);
  for (const result of driven) {
    for (const [key, value] of Object.entries(comfortParts(result))) add(key, value);
    if (!(result.collisions > 0)) for (const [key, value] of Object.entries(marginParts(result))) add(key, value);
  }
  const clean = driven.filter((result) => !(result.collisions > 0)).length;
  return [...sums]
    .map(([key, total]) => ({
      part: key,
      label: PART_LABELS[key],
      mean: round(total / (key in MARGIN_WEIGHTS ? clean : driven.length), 3),
    }))
    .filter((row) => row.mean !== null)
    .sort((a, b) => a.mean - b.mean || a.part.localeCompare(b.part));
}

// What moved a drive's score between two results of the same drive: the change in score and how
// much of it came from progress, pace, comfort and margin (positive is a gain). The four add up to
// the score change, to rounding.
export function scoreDeltaParts(before, after) {
  const a = scoreLoss(before);
  const b = scoreLoss(after);
  const raw = unroundedScores(after).score - unroundedScores(before).score;
  const parts = Object.fromEntries(LOSS_KEYS.map((key) => [key, round(a[key] - b[key])]));
  const [largest] = LOSS_KEYS.filter((key) => parts[key] !== 0).sort(
    (x, y) => Math.abs(parts[y]) - Math.abs(parts[x]) || LOSS_KEYS.indexOf(x) - LOSS_KEYS.indexOf(y),
  );
  return { score: round(raw), ...parts, largest: largest ?? null };
}

// "+6.2: margin +4.0, pace +2.2" or "unchanged".
export function scoreDeltaText(before, after) {
  const delta = scoreDeltaParts(before, after);
  const signed = (x) => `${x > 0 ? "+" : ""}${x.toFixed(1)}`;
  const parts = LOSS_KEYS.filter((key) => delta[key] !== 0)
    .sort((x, y) => Math.abs(delta[y]) - Math.abs(delta[x]))
    .map((key) => `${key} ${signed(delta[key])}`);
  return parts.length ? `${signed(delta.score)}: ${parts.join(", ")}` : "unchanged";
}

// The routes of a run by what they ask for, from the tags the suite gives each route: its length,
// whether it has signals, stop signs and left turns.
const ROUTE_KINDS = [
  [
    "length",
    ["under 500 m", "500 to 899 m", "900 m or more"],
    (tags) => (Number.isFinite(tags.length_m) ? (tags.length_m < 500 ? 0 : tags.length_m < 900 ? 1 : 2) : null),
    ["length<500", "length>=500 length<900", "length>=900"],
  ],
  ...[
    ["signals", "signals"],
    ["stops", "stop signs"],
    ["lefts", "left turns"],
  ].map(([tag, name]) => [
    name,
    [`no ${name}`, `with ${name}`],
    (tags) => (Number.isInteger(tags[tag]) ? Number(tags[tag] > 0) : null),
    [`${tag}<1`, `${tag}>0`],
  ]),
];

// The pass rate (with its interval) and mean score of a run's finished drives for each kind of route, with
// the route search that finds them (bench/view-options.js routeMatches): where a driver is weak, not only how often it fails. Drives without route tags (arena reports) are
// in no group, so the list is then empty.
export function routeKinds(results) {
  const tagged = results.filter((result) => !result.stopped && result.tags);
  return ROUTE_KINDS.flatMap(([kind, groups, groupOf, finds]) =>
    groups.flatMap((group, index) => {
      const drives = tagged.filter((result) => groupOf(result.tags) === index);
      if (!drives.length) return [];
      const interval = wilsonInterval(drives.filter((result) => result.pass).length, drives.length);
      return [{ kind, group, find: finds[index], ...interval, score: driverScores(drives).score }];
    }),
  );
}

// The drives whose display score lies far from the rest of its run: more than one and a half times
// the interquartile range beyond the quartiles (Tukey's fences), lowest first. Null with fewer than
// four scored drives, too few to say what is usual.
export function scoreOutliers(results, idOf = (result) => result.id ?? result.challenge) {
  const scored = results
    .filter((result) => !result.stopped)
    .map((result) => ({ id: idOf(result), score: driveScores(result).score }))
    .filter((row) => Number.isFinite(row.score));
  if (scored.length < 4) return null;
  const { q1, q3, iqr } = fiveNumber(scored.map((row) => row.score));
  const low = round(q1 - 1.5 * iqr);
  const high = round(q3 + 1.5 * iqr);
  return {
    low,
    high,
    drives: scored
      .filter((row) => row.score < low || row.score > high)
      .sort((a, b) => a.score - b.score || String(a.id).localeCompare(String(b.id))),
  };
}

// The mean score change over pairs of results of the same drive ([before, after]), what it came from
// and its resampled 95% interval, with the largest drop of a single drive. Null without pairs.
export function meanScoreDelta(pairs, { seed = 1 } = {}) {
  if (!pairs.length) return null;
  const deltas = pairs.map(([before, after]) => scoreDeltaParts(before, after));
  const average = (key) => round(deltas.reduce((sum, delta) => sum + delta[key], 0) / deltas.length);
  const parts = Object.fromEntries(LOSS_KEYS.map((key) => [key, average(key)]));
  const [largest] = LOSS_KEYS.filter((key) => parts[key] !== 0).sort((a, b) => Math.abs(parts[b]) - Math.abs(parts[a]));
  const { mean, low, high } = pairedDifference(
    deltas.map((delta) => delta.score),
    deltas.map(() => 0),
    { seed },
  );
  return {
    drives: pairs.length,
    mean: round(mean),
    low: round(low),
    high: round(high),
    parts,
    largest: largest ?? null,
    max_drop: Math.max(0, ...deltas.map((delta) => -delta.score)),
    // The same drop before rounding to the displayed tenth, for gates that compare against a limit.
    exact_max_drop: Math.max(
      0,
      ...pairs.map(([before, after]) => unroundedScores(before).score - unroundedScores(after).score),
    ),
  };
}

// "mean score +1.2 (95% interval -0.4 to +2.9), mostly pace +0.9"
export function meanScoreDeltaText(delta) {
  const signed = (x) => `${x > 0 ? "+" : ""}${x.toFixed(1)}`;
  return `mean score ${signed(delta.mean)} (95% interval ${signed(delta.low)} to ${signed(delta.high)})${
    delta.largest ? `, mostly ${delta.largest} ${signed(delta.parts[delta.largest])}` : ""
  }`;
}
