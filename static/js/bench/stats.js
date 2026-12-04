// Statistics for reading saved runs: how far a number spreads over repeats, how sure a pass rate is,
// and whether two drivers differ by more than their own spread (ROADMAP 7.5, 7.6 and the Phase 9
// exit). Pure functions of plain numbers: nothing here runs during a drive or enters a saved result.
// Every random draw comes from `seededRandom`, so a report built twice from the same runs is the
// same report.

const finite = (values) => values.filter((value) => typeof value === "number" && Number.isFinite(value));
const round = (x, d = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// The value at quantile `q` (0 to 1) of `values`, interpolating linearly between neighbours, or null
// when there is no finite value.
export function quantile(values, q) {
  if (!(q >= 0 && q <= 1)) throw new Error("A quantile lies from 0 to 1.");
  const xs = finite(values).sort((a, b) => a - b);
  if (!xs.length) return null;
  const at = q * (xs.length - 1);
  const low = Math.floor(at);
  const high = Math.ceil(at);
  return xs[low] + (xs[high] - xs[low]) * (at - low);
}

// How a set of numbers spreads: count, smallest, largest, mean, median, range and the sample
// standard deviation (null with fewer than two values). Values that are not finite numbers are left
// out; with none left the result is null.
export function summaryStats(values) {
  const xs = finite(values);
  if (!xs.length) return null;
  const mean = xs.reduce((a, x) => a + x, 0) / xs.length;
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const sd = xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1)) : null;
  return {
    n: xs.length,
    min,
    max,
    mean: round(mean),
    median: round(quantile(xs, 0.5)),
    range: round(max - min),
    sd: round(sd),
  };
}

// The five-number summary of a set of numbers, with the interquartile range, or null.
export function fiveNumber(values) {
  const xs = finite(values);
  if (!xs.length) return null;
  const q1 = quantile(xs, 0.25);
  const q3 = quantile(xs, 0.75);
  return {
    min: Math.min(...xs),
    q1: round(q1),
    median: round(quantile(xs, 0.5)),
    q3: round(q3),
    max: Math.max(...xs),
    iqr: round(q3 - q1),
  };
}

const wholeCount = (name, value) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${name} must be a whole number of at least 0.`);
};

// The Wilson score interval of a pass rate: `passed` of `n` drives, at `z` standard deviations (1.96
// for 95%). Unlike passed/n plus or minus an error, it stays inside 0 to 1 and is not zero-width at
// 0 of n or n of n, which matters at twelve routes. `passed` is fractional when repeated drives passed
// only some of their repeats. Null rate and bounds with no drives.
export function wilsonInterval(passed, n, z = 1.96) {
  if (!Number.isFinite(passed) || passed < 0) throw new Error("passed must be a number of at least 0.");
  wholeCount("n", n);
  if (passed > n) throw new Error("passed cannot exceed n.");
  if (!n) return { passed, n, rate: null, low: null, high: null };
  const p = passed / n;
  const z2 = z * z;
  const centre = (p + z2 / (2 * n)) / (1 + z2 / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return {
    passed,
    n,
    rate: round(p),
    // (the bounds are exact at the ends: 0 of n has no lower room, n of n no upper room)
    low: passed === 0 ? 0 : round(Math.max(0, centre - half)),
    high: passed === n ? 1 : round(Math.min(1, centre + half)),
  };
}

const percent = (x) => `${Math.round(x * 100)}%`;

// "9 of 12 passed (75%, 95% interval 47% to 91%)", or "no drives".
export function passRateText(passed, n) {
  const { rate, low, high } = wilsonInterval(passed, n);
  if (rate === null) return "no drives";
  return `${passed} of ${n} passed (${percent(rate)}, 95% interval ${percent(low)} to ${percent(high)})`;
}

// A small seeded generator (mulberry32) returning numbers in [0, 1): the same seed gives the same
// sequence in every JavaScript engine, so resampled intervals are reproducible.
export function seededRandom(seed = 1) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A percentile bootstrap interval for the mean of `values`: resample them with replacement
// `resamples` times from a seeded generator and take the central `level` of the resampled means.
// Null with no finite value; a single value gives an interval of zero width.
export function bootstrapMeanInterval(values, { seed = 1, resamples = 2000, level = 0.95 } = {}) {
  const xs = finite(values);
  if (!xs.length) return null;
  if (!(level > 0 && level < 1)) throw new Error("level lies between 0 and 1.");
  if (!Number.isSafeInteger(resamples) || resamples < 1) throw new Error("resamples must be a whole number above 0.");
  const random = seededRandom(seed);
  const means = [];
  for (let i = 0; i < resamples; i++) {
    let sum = 0;
    for (let j = 0; j < xs.length; j++) sum += xs[Math.floor(random() * xs.length)];
    means.push(sum / xs.length);
  }
  return {
    n: xs.length,
    mean: round(xs.reduce((a, x) => a + x, 0) / xs.length),
    low: round(quantile(means, (1 - level) / 2)),
    high: round(quantile(means, 1 - (1 - level) / 2)),
    level,
  };
}

// ln(n!) by summation, cached: exact enough for the few thousand drives a study holds.
const LOG_FACTORIAL = [0];
function logFactorial(n) {
  for (let i = LOG_FACTORIAL.length; i <= n; i++) LOG_FACTORIAL.push(LOG_FACTORIAL[i - 1] + Math.log(i));
  return LOG_FACTORIAL[n];
}
const logChoose = (n, k) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);

// The exact two-sided sign test: the chance of a split at least as uneven as `wins` to `losses` when
// either is as likely as the other. Ties are left out by the caller. 1 with nothing to test.
export function signTest(wins, losses) {
  wholeCount("wins", wins);
  wholeCount("losses", losses);
  const n = wins + losses;
  if (!n) return 1;
  const k = Math.min(wins, losses);
  let tail = 0;
  for (let i = 0; i <= k; i++) tail += Math.exp(logChoose(n, i) - n * Math.LN2);
  return round(Math.min(1, 2 * tail), 4);
}

// Paired differences between two lists of numbers, position by position (`a[i] - b[i]`): how many
// pairs, the mean difference with a seeded bootstrap interval, how often each side was higher, and
// the sign test on those wins. Pairs with a missing number are left out.
export function pairedDifference(a, b, { seed = 1, resamples = 2000 } = {}) {
  if (a.length !== b.length) throw new Error("Paired lists need the same length.");
  const diffs = [];
  for (let i = 0; i < a.length; i++)
    if (Number.isFinite(a[i]) && Number.isFinite(b[i]) && typeof a[i] === "number" && typeof b[i] === "number")
      diffs.push(a[i] - b[i]);
  if (!diffs.length) return null;
  const interval = bootstrapMeanInterval(diffs, { seed, resamples });
  const wins = diffs.filter((d) => d > 0).length;
  const losses = diffs.filter((d) => d < 0).length;
  return {
    n: diffs.length,
    mean: interval.mean,
    low: interval.low,
    high: interval.high,
    a_higher: wins,
    b_higher: losses,
    ties: diffs.length - wins - losses,
    p: signTest(wins, losses),
  };
}

// Two drivers' verdicts on the same drives, as pairs of booleans [a passed, b passed]: how many both
// passed, both failed, only one passed, and the exact sign test on the drives that tell them apart
// (McNemar's exact test).
export function verdictDiscordance(pairs) {
  const counts = { both_pass: 0, both_fail: 0, only_a: 0, only_b: 0 };
  for (const [a, b] of pairs) {
    if (typeof a !== "boolean" || typeof b !== "boolean") throw new Error("A verdict pair holds two booleans.");
    counts[a ? (b ? "both_pass" : "only_a") : b ? "only_b" : "both_fail"]++;
  }
  return { n: pairs.length, ...counts, p: signTest(counts.only_a, counts.only_b) };
}

// The exact 95% interval (Garwood) of a count of rare events, such as the violations of a run: the
// smallest and largest expected counts that `count` is not surprising under. 0 events still leave an
// upper bound of 3.69.
export function countInterval(count, level = 0.95) {
  wholeCount("count", count);
  if (!(level > 0 && level < 1)) throw new Error("level lies between 0 and 1.");
  const tail = (1 - level) / 2;
  // The chance of at most `n` events when `expected` are expected, and the expectation that gives `chance`.
  const atMost = (n, expected) => {
    let total = 0;
    for (let i = 0; i <= n; i++) total += Math.exp(i * Math.log(expected) - expected - logFactorial(i));
    return total;
  };
  const expectation = (n, chance) => {
    let low = 0;
    let high = n + 10 * Math.sqrt(n + 1) + 10;
    for (let i = 0; i < 60; i++) {
      const middle = (low + high) / 2;
      if (atMost(n, middle) > chance) low = middle;
      else high = middle;
    }
    return round(low, 2);
  };
  return { low: count ? expectation(count - 1, 1 - tail) : 0, high: expectation(count, tail) };
}

// Fisher's exact test, two sided, for two unpaired pass counts (`aPass` of `aTotal` against `bPass`
// of `bTotal`): the chance of a table at least as unlikely as this one if both share a pass rate.
// For a tuned suite against a held-out one, which share no routes.
export function fisherExact(aPass, aTotal, bPass, bTotal) {
  for (const [name, value] of Object.entries({ aPass, aTotal, bPass, bTotal })) wholeCount(name, value);
  if (aPass > aTotal || bPass > bTotal) throw new Error("A pass count cannot exceed its total.");
  const passes = aPass + bPass;
  const total = aTotal + bTotal;
  if (!aTotal || !bTotal) return 1;
  const logP = (x) => logChoose(aTotal, x) + logChoose(bTotal, passes - x) - logChoose(total, passes);
  const observed = logP(aPass);
  let p = 0;
  for (let x = Math.max(0, passes - bTotal); x <= Math.min(aTotal, passes); x++)
    if (logP(x) <= observed + 1e-9) p += Math.exp(logP(x));
  return round(Math.min(1, p), 4);
}

// The standardised mean difference between two sets of numbers (Cohen's d with the pooled standard
// deviation): positive when `a` is higher. Null when either set has fewer than two values or neither
// varies.
export function effectSize(a, b) {
  const x = summaryStats(a);
  const y = summaryStats(b);
  if (!x || !y || x.n < 2 || y.n < 2) return null;
  const pooled = Math.sqrt(((x.n - 1) * x.sd ** 2 + (y.n - 1) * y.sd ** 2) / (x.n + y.n - 2));
  return pooled > 0 ? round((x.mean - y.mean) / pooled, 2) : null;
}

// Whether two ranges ({ min, max }) overlap, and when they do not, which is higher and the gap
// between them: the margin by which two drivers' repeats are separated.
export function rangeGap(a, b) {
  if (![a, b].every((r) => Number.isFinite(r?.min) && Number.isFinite(r?.max) && r.min <= r.max))
    throw new Error("A range needs a finite min and max, in order.");
  if (a.min > b.max) return { overlap: false, higher: "a", gap: round(a.min - b.max) };
  if (b.min > a.max) return { overlap: false, higher: "b", gap: round(b.min - a.max) };
  return { overlap: true, higher: null, gap: 0 };
}

// Counts of `values` in `bins` equal bins from `min` to `max` (values outside are clamped into the
// first or last bin, so a score of exactly 100 lands in the top one).
export function histogram(values, { min = 0, max = 100, bins = 10 } = {}) {
  if (!Number.isSafeInteger(bins) || bins < 1) throw new Error("bins must be a whole number above 0.");
  if (!(max > min)) throw new Error("max must exceed min.");
  const width = (max - min) / bins;
  const counts = new Array(bins).fill(0);
  for (const value of finite(values)) counts[Math.max(0, Math.min(bins - 1, Math.floor((value - min) / width)))]++;
  return counts.map((count, i) => ({ from: round(min + i * width), to: round(min + (i + 1) * width), count }));
}

const BARS = "▁▂▃▄▅▆▇█";
// One character per count, taller for more ("▁▁▃█▅"), for a terminal or a table cell; an empty bin
// is a middle dot so that it is not read as a small count.
export function sparkBar(counts) {
  const top = Math.max(0, ...counts);
  return counts
    .map((count) => (count > 0 ? BARS[Math.min(BARS.length - 1, Math.ceil((count / top) * BARS.length) - 1)] : "·"))
    .join("");
}

// Average ranks, ties sharing the mean of their places.
function ranks(values) {
  const order = values.map((value, i) => ({ value, i })).sort((a, b) => a.value - b.value);
  const out = new Array(values.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].value === order[i].value) j++;
    for (let k = i; k <= j; k++) out[order[k].i] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return out;
}

// Spearman's rank correlation between two paired lists (do two drivers find the same routes hard?):
// 1 for the same order, -1 for the reverse. Null with fewer than three complete pairs or when a side
// does not vary.
export function spearman(x, y) {
  if (x.length !== y.length) throw new Error("Paired lists need the same length.");
  const pairs = x.map((value, i) => [value, y[i]]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
  if (pairs.length < 3) return null;
  const rx = ranks(pairs.map(([a]) => a));
  const ry = ranks(pairs.map(([, b]) => b));
  const mean = (pairs.length + 1) / 2;
  let top = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < pairs.length; i++) {
    top += (rx[i] - mean) * (ry[i] - mean);
    sx += (rx[i] - mean) ** 2;
    sy += (ry[i] - mean) ** 2;
  }
  return sx > 0 && sy > 0 ? round(top / Math.sqrt(sx * sy)) : null;
}

// The pass rates that `drives` drives of each driver can tell apart from `rate`: the highest lower one
// and the lowest higher one, in whole percent, or null where not even 0% or 100% is far enough.
export function detectableRates(rate, drives) {
  wholeCount("drives", drives);
  const reach = (step) => {
    for (let at = Math.round(rate * 100) + step; at >= 0 && at <= 100; at += step)
      if (drivesNeeded(rate, at / 100) <= drives) return at / 100;
    return null;
  };
  return { lower: reach(-1), higher: reach(1) };
}

// How many drives each driver needs before pass rates `p1` and `p2` can be told apart (two-sided 5%
// test, 80% power, the usual normal approximation for two proportions). For declaring the drives and
// repeats before a comparison is run; null when the rates are equal.
export function drivesNeeded(p1, p2, { zAlpha = 1.96, zPower = 0.84 } = {}) {
  for (const p of [p1, p2]) if (!(p >= 0 && p <= 1)) throw new Error("A pass rate lies from 0 to 1.");
  if (p1 === p2) return null;
  const mean = (p1 + p2) / 2;
  const top = zAlpha * Math.sqrt(2 * mean * (1 - mean)) + zPower * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil(top ** 2 / (p1 - p2) ** 2);
}
