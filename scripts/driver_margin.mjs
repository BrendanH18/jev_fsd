// Whether two drivers differ by more than their own spread, and why (the ROADMAP Phase 9 exit: "differ
// by a stated margin over repeated runs, for reasons the report names"). Offline: it reads saved
// bench_node.mjs or arena_node.mjs --json reports and drives nothing.
//
//   node --experimental-default-type=module scripts/driver_margin.mjs rules-*.json jev-*.json
//   node --experimental-default-type=module scripts/driver_margin.mjs --drivers jev,llm:claude-haiku-5-5 --markdown runs/
//   node --experimental-default-type=module scripts/driver_margin.mjs --all-pairs --check-margin 2 runs/
//
// The reports are grouped by driver; each driver's reports are its repeats. Only the drives every
// report holds are compared. Two drivers are "separated" when the pass counts of their repeats do
// not overlap; the margin is the gap between the two ranges. With one run each there is no spread,
// and the report says so instead of naming a margin.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { partMeans } from "../static/js/bench/score-display.js";
import {
  drivesNeeded,
  effectSize,
  pairedDifference,
  rangeGap,
  spearman,
  summaryStats,
  verdictDiscordance,
} from "../static/js/bench/stats.js";
import { commaList, isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  DRIVER_CONDITIONS,
  decisionShares,
  differingConditions,
  driveScore,
  groupByDriver,
  loadReports,
  matchedDrives,
  rangeText,
  recordedTotal,
  requireWholeHeldout,
  savedScores,
  splitCli,
  writeJsonReport,
} from "./run_groups.mjs";

export const MARGIN_FORMAT = "jev-driver-margin/1";
const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

// What the dearer driver's extra cost bought: how much more a run of it costs, how many more drives it
// passed and so the price of each one (null when it passed no more). Null when the two cost the same
// or a driver did not record its cost.
function extraPassCost(a, b) {
  if (!Number.isFinite(a.cost - b.cost) || a.cost === b.cost) return null;
  const [dearer, cheaper] = a.cost > b.cost ? [a, b] : [b, a];
  const passes = dearer.passed.mean - cheaper.passed.mean;
  return {
    driver: dearer.driver,
    over: cheaper.driver,
    extra_cost_usd: round(dearer.cost - cheaper.cost, 4),
    extra_passes: round(passes, 2),
    usd_per_extra_pass: passes > 0 ? round((dearer.cost - cheaper.cost) / passes, 4) : null,
  };
}

// One driver's repeats over the matched drives: passes and score per repeat, each drive's verdicts
// and mean score, the failure reasons and the measurements behind comfort and margin.
function driverSide(driver, entries, ids) {
  const key = driveKey(entries[0].kind);
  const wanted = new Set(ids);
  const perRepeat = entries.map((entry) => entry.report.results.filter((result) => wanted.has(key(result))));
  const byId = perRepeat.map((results) => new Map(results.map((result) => [key(result), result])));
  const all = perRepeat.flat();
  return {
    driver,
    repeats: entries.length,
    reports: entries.map((entry) => entry.name),
    passed: summaryStats(perRepeat.map((results) => results.filter((result) => result.pass).length)),
    score: summaryStats(perRepeat.map((results) => savedScores(results)?.score)),
    repeat_scores: perRepeat.map((results) => savedScores(results)?.score ?? null),
    ...decisionShares(all),
    // (the mean cost of one run)
    cost: mean(perRepeat.map((results) => recordedTotal(results, "cost_usd") ?? NaN)),
    parts: partMeans(all),
    drives: new Map(
      ids.map((id) => {
        const results = byId.map((map) => map.get(id));
        const passes = results.filter((result) => result.pass).length;
        const reasons = {};
        for (const result of results)
          for (const reason of new Set(result.failures || [])) reasons[reason] = (reasons[reason] || 0) + 1;
        return [
          id,
          {
            verdict: passes === results.length ? true : passes === 0 ? false : null,
            score: round(mean(results.map(driveScore).filter(Number.isFinite))),
            reasons,
          },
        ];
      }),
    ),
  };
}

const addReasons = (into, reasons) => {
  for (const [reason, n] of Object.entries(reasons)) into[reason] = (into[reason] || 0) + n;
};
const sortedReasons = (reasons) =>
  Object.entries(reasons)
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .map(([reason, count]) => ({ reason, count }));

// Compare two drivers' repeats. `a` and `b` are lists of described reports (run_groups.mjs), one
// list per driver. The conditions other than the driver must match unless `anyConditions`.
export function driverMargin(a, b, { anyConditions = false, seed = 1 } = {}) {
  if (!a.length || !b.length) throw new Error("Each driver needs at least one saved report.");
  const entries = [...a, ...b];
  if (entries.some((entry) => entry.kind !== entries[0].kind))
    throw new Error("Benchmark and arena reports cannot be compared with each other.");
  const stopped = entries.filter((entry) => entry.stopped);
  if (stopped.length)
    throw new Error(`${stopped.map((entry) => entry.name).join(", ")} stopped early: a margin needs complete runs.`);
  requireWholeHeldout(entries);
  const differ = differingConditions(entries, DRIVER_CONDITIONS);
  if (differ.length && !anyConditions)
    throw new Error(
      `The drivers were run under other conditions (${differ.join(", ")}): pass --any-conditions to compare them anyway.`,
    );
  const ids = matchedDrives(entries);
  if (!ids.length) throw new Error("The reports share no drive.");
  const heldout = entries.some((entry) => entry.heldout);
  const left = driverSide(a[0].driver, a, ids);
  const right = driverSide(b[0].driver, b, ids);

  const passGap = rangeGap(left.passed, right.passed);
  // (older arena reports record no scores: the drivers are then told apart by their passes alone)
  const scored = Boolean(left.score && right.score);
  const scoreGap = scored ? rangeGap(left.score, right.score) : { overlap: true, higher: null, gap: null };
  const repeated = left.repeats > 1 && right.repeats > 1;
  const higher = (gap) => (gap.higher === "a" ? left.driver : gap.higher === "b" ? right.driver : null);

  // The drives each driver was consistent on tell them apart cleanly; a drive either varied on is
  // counted as unsettled, not as a win.
  const pairs = [];
  const onlyA = [];
  const onlyB = [];
  const reasonsA = {};
  const reasonsB = {};
  let unsettled = 0;
  for (const id of ids) {
    const x = left.drives.get(id);
    const y = right.drives.get(id);
    if (x.verdict === null || y.verdict === null) {
      unsettled++;
      continue;
    }
    pairs.push([x.verdict, y.verdict]);
    if (x.verdict && !y.verdict) {
      onlyA.push(id);
      addReasons(reasonsB, y.reasons);
    } else if (!x.verdict && y.verdict) {
      onlyB.push(id);
      addReasons(reasonsA, x.reasons);
    }
  }
  const verdicts = verdictDiscordance(pairs);
  const scoresA = ids.map((id) => left.drives.get(id).score);
  const scoresB = ids.map((id) => right.drives.get(id).score);

  // The measurements behind comfort and margin, by how far the two drivers' means are apart.
  const partsB = new Map(right.parts.map((row) => [row.part, row.mean]));
  const parts = left.parts
    .filter((row) => partsB.has(row.part))
    .map((row) => ({
      part: row.part,
      label: row.label,
      a: row.mean,
      b: partsB.get(row.part),
      difference: round(row.mean - partsB.get(row.part), 3),
    }))
    .filter((row) => row.difference !== 0)
    .sort((x, y) => Math.abs(y.difference) - Math.abs(x.difference) || x.part.localeCompare(y.part));

  const passDifference = round(left.passed.mean - right.passed.mean, 2);
  let verdict;
  if (!repeated)
    verdict = `one run ${left.repeats > 1 || right.repeats > 1 ? "of one driver" : "each"}: no spread to judge a margin by (${left.driver} passed ${rangeText(left.passed)}, ${right.driver} ${rangeText(right.passed)} of ${ids.length})`;
  else if (passGap.overlap)
    verdict = `not separated: ${left.driver} passed ${rangeText(left.passed)} and ${right.driver} ${rangeText(right.passed)} of ${ids.length}, which overlap`;
  else
    verdict = `separated: ${higher(passGap)} passed at least ${passGap.gap} more of ${ids.length} drives in every pairing of repeats`;
  const pick = (side) => ({
    driver: side.driver,
    repeats: side.repeats,
    reports: side.reports,
    passed: side.passed,
    score: side.score,
    model_share: side.model_share,
    fallback_share: side.fallback_share,
  });
  return {
    format: MARGIN_FORMAT,
    kind: entries[0].kind,
    conditions: a[0].heading.filter((part) => b[0].heading.includes(part)),
    differing_conditions: differ,
    heldout,
    drives: ids.length,
    a: pick(left),
    b: pick(right),
    repeated,
    separated: repeated && !passGap.overlap,
    verdict,
    passes: {
      difference: passDifference,
      overlap: passGap.overlap,
      margin: repeated ? passGap.gap : null,
      higher: higher(passGap),
    },
    score: {
      difference: scored ? round(left.score.mean - right.score.mean) : null,
      overlap: scoreGap.overlap,
      margin: repeated ? scoreGap.gap : null,
      higher: higher(scoreGap),
      effect_size: effectSize(left.repeat_scores, right.repeat_scores),
      paired: pairedDifference(scoresA, scoresB, { seed }),
      rank_correlation: spearman(scoresA, scoresB),
    },
    verdicts: { ...verdicts, unsettled },
    // (held-out drives are never named: docs/rules-baseline.md)
    only_a: heldout ? [] : onlyA,
    only_b: heldout ? [] : onlyB,
    reasons: { a: sortedReasons(reasonsA), b: sortedReasons(reasonsB) },
    parts,
    extra_pass_cost: extraPassCost(left, right),
    // (how many drives of each driver it would take to tell their pass rates apart, when they were not)
    drives_needed:
      repeated && !passGap.overlap ? null : drivesNeeded(left.passed.mean / ids.length, right.passed.mean / ids.length),
    per_drive: heldout
      ? []
      : ids.map((id) => ({ id, a: driveCell(left.drives.get(id)), b: driveCell(right.drives.get(id)) })),
  };
}

const driveCell = ({ verdict, score }) => ({
  result: verdict === null ? "varied" : verdict ? "PASS" : "FAIL",
  score,
});

// Both drivers' result and mean score on every drive (--per-drive).
export function perDriveMarkdown(m) {
  return markdownTable(
    ["Drive", m.a.driver, `${m.a.driver} score`, m.b.driver, `${m.b.driver} score`],
    m.per_drive.map((row) => [row.id, row.a.result, row.a.score, row.b.result, row.b.score]),
    { numeric: [`${m.a.driver} score`, `${m.b.driver} score`] },
  );
}

// Every pair of `groups` (a Map of driver to described reports), in the order given.
export function allMargins(groups, options) {
  const drivers = [...groups.keys()];
  const margins = [];
  for (let i = 0; i < drivers.length; i++)
    for (let j = i + 1; j < drivers.length; j++)
      margins.push(driverMargin(groups.get(drivers[i]), groups.get(drivers[j]), options));
  return margins;
}

const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");
const reasonList = (rows) => rows.map((row) => `${row.reason} (${row.count})`).join(", ");

// The reasons a margin report names, most telling first, as sentences.
export function marginReasons(m) {
  const out = [];
  const drives = (n) => `${n} drive${n === 1 ? "" : "s"}`;
  if (m.verdicts.only_a)
    out.push(
      `${m.a.driver} alone passed ${drives(m.verdicts.only_a)}, which ${m.b.driver} failed with ${reasonList(m.reasons.b) || "no recorded reason"}`,
    );
  if (m.verdicts.only_b)
    out.push(
      `${m.b.driver} alone passed ${drives(m.verdicts.only_b)}, which ${m.a.driver} failed with ${reasonList(m.reasons.a) || "no recorded reason"}`,
    );
  if (m.verdicts.unsettled)
    out.push(`${drives(m.verdicts.unsettled)} varied between a driver's own repeats and settle nothing`);
  if (m.verdicts.only_a + m.verdicts.only_b)
    out.push(
      `a split of ${m.verdicts.only_a} to ${m.verdicts.only_b} on the drives that tell them apart has a sign-test p of ${m.verdicts.p}`,
    );
  const [part] = m.parts;
  if (part) {
    const better = part.difference > 0 ? m.a.driver : m.b.driver;
    out.push(
      `the widest gap in driving measures is ${part.label}, which ${better} kept better (${pct(part.a)} against ${pct(part.b)})`,
    );
  }
  if (m.drives_needed !== null)
    out.push(
      // (other routes, not more repeats of these: a repeat says nothing about another route)
      `telling their pass rates apart takes about ${m.drives_needed} different drives of each driver: this set has ${m.drives}`,
    );
  const extra = m.extra_pass_cost;
  if (extra)
    out.push(
      extra.usd_per_extra_pass === null
        ? `${extra.driver} costs $${extra.extra_cost_usd.toFixed(2)} more a run than ${extra.over} and passed no more drives`
        : `each drive ${extra.driver} passed beyond ${extra.over}'s costs $${extra.usd_per_extra_pass.toFixed(2)}`,
    );
  for (const side of [m.a, m.b])
    if (Number.isFinite(side.fallback_share) && side.fallback_share >= 0.1)
      out.push(
        `Rules decided ${pct(side.fallback_share)} of ${side.driver}'s decisions as fallbacks, so its result is partly Rules' own`,
      );
  return out;
}

// "effect size of the repeats' scores 1.4 · they find the same drives hard (rank correlation 0.61)"
function scoreStatistics(m) {
  const { effect_size: effect, rank_correlation: rank } = m.score;
  return [
    effect === null ? null : `effect size of the repeats' scores ${effect}`,
    rank === null
      ? null
      : `they find ${rank >= 0.5 ? "the same" : rank > 0.2 ? "some of the same" : "different"} drives hard (rank correlation ${rank})`,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function marginText(m) {
  const paired = m.score.paired;
  const lines = [
    `${m.a.driver} against ${m.b.driver} on ${m.drives} matched ${m.kind === "arena" ? "drives" : "routes"}${m.heldout ? " (held out: aggregate only)" : ""}`,
    `  ${m.verdict}`,
    `  passes: ${m.a.driver} ${rangeText(m.a.passed)} over ${m.a.repeats}, ${m.b.driver} ${rangeText(m.b.passed)} over ${m.b.repeats}`,
    `  score: ${m.a.driver} ${rangeText(m.a.score, 1)}, ${m.b.driver} ${rangeText(m.b.score, 1)}${
      paired ? ` · per-drive difference ${paired.mean} (95% interval ${paired.low} to ${paired.high})` : ""
    }`,
  ];
  const statistics = scoreStatistics(m);
  if (statistics) lines.push(`  ${statistics}`);
  for (const reason of marginReasons(m)) lines.push(`  reason: ${reason}`);
  if (m.only_a.length) lines.push(`  only ${m.a.driver} passed: ${m.only_a.join(", ")}`);
  if (m.only_b.length) lines.push(`  only ${m.b.driver} passed: ${m.only_b.join(", ")}`);
  if (m.differing_conditions.length) lines.push(`  conditions differ: ${m.differing_conditions.join(", ")}`);
  return `${lines.join("\n")}\n`;
}

export function marginMarkdown(m) {
  const paired = m.score.paired;
  const out = [`## ${markdownCell(m.a.driver)} against ${markdownCell(m.b.driver)}`, ""];
  if (m.conditions.length) out.push(m.conditions.map(markdownCell).join(" · "), "");
  out.push(`${markdownCell(m.verdict[0].toUpperCase() + m.verdict.slice(1))}.`, "");
  out.push(
    markdownTable(
      ["Driver", "Repeats", "Passed", "Score", "Decided by the model", "Fell back to Rules"],
      [m.a, m.b].map((side) => [
        side.driver,
        side.repeats,
        `${rangeText(side.passed)} of ${m.drives}`,
        rangeText(side.score, 1),
        Number.isFinite(side.model_share) ? pct(side.model_share) : null,
        Number.isFinite(side.fallback_share) ? pct(side.fallback_share) : null,
      ]),
      { numeric: ["Repeats", "Passed", "Score", "Decided by the model", "Fell back to Rules"] },
    ),
  );
  if (paired)
    out.push(
      `Per-drive score difference: ${paired.mean} (95% interval ${paired.low} to ${paired.high}); ${markdownCell(m.a.driver)} higher on ${paired.a_higher}, ${markdownCell(m.b.driver)} on ${paired.b_higher}, ${paired.ties} tied.`,
      "",
    );
  const statistics = scoreStatistics(m);
  if (statistics) out.push(`${statistics[0].toUpperCase()}${statistics.slice(1)}.`, "");
  const reasons = marginReasons(m);
  if (reasons.length) out.push("Reasons:", "", ...reasons.map((reason) => `- ${markdownCell(reason)}.`), "");
  if (m.only_a.length || m.only_b.length)
    out.push(
      markdownTable(
        ["Passed by", "Drives"],
        [
          ...(m.only_a.length ? [[`only ${m.a.driver}`, m.only_a.join(", ")]] : []),
          ...(m.only_b.length ? [[`only ${m.b.driver}`, m.only_b.join(", ")]] : []),
        ],
      ),
    );
  return `${out.join("\n")}\n`;
}

// One row per pair, for more than two drivers.
export function pairsMarkdown(margins) {
  return `## Driver margins\n\n${markdownTable(
    ["Pair", "Drives", "Separated", "Pass margin", "Score difference", "Sign-test p"],
    margins.map((m) => [
      `${m.a.driver} against ${m.b.driver}`,
      m.drives,
      m.repeated ? (m.separated ? `yes, ${m.passes.higher} ahead` : "no") : "no spread",
      m.passes.margin,
      m.score.difference,
      m.verdicts.p,
    ]),
    { numeric: ["Drives", "Pass margin", "Score difference", "Sign-test p"] },
  )}`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/driver_margin.mjs [options] REPORT [REPORT...]",
  "  REPORT              saved reports of two or more drivers (.json or .json.gz) or directories of them;",
  "                      each driver's reports are its repeats",
  "  --drivers <a,b>     the two drivers to compare, when the reports hold more",
  "  --all-pairs         compare every pair of drivers",
  "  --per-drive         add each driver's result and mean score on every drive",
  "  --markdown          print Markdown instead of plain lines",
  "  --json <path|->     save the margins as jev-driver-margin/1 (- for stdout, .gz to compress)",
  "  --summary <path>    append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --check-margin <N>       exit 1 unless every compared pair is separated by at least N passes",
  "  --check-score-margin <N> exit 1 unless every compared pair's scores are separated by at least N points",
  "  --seed <N>               seed of the resampled score interval (default: 1)",
  "  --any-conditions    compare drivers run under other conditions anyway",
  "  --help, -h          show this help",
].join("\n");
const VALUED = ["drivers", "json", "summary", "check-margin", "check-score-margin", "seed"];

export function main(argv) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["all-pairs", "markdown", "any-conditions", "per-drive"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (!paths.length) throw new Error("Name the saved reports of at least two drivers. Use --help for usage.");
  if (args.drivers && args["all-pairs"]) throw new Error("Choose either --drivers or --all-pairs.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  const wanted = commaList("drivers", args.drivers);
  if (wanted && wanted.length !== 2) throw new Error("--drivers names exactly two drivers.");
  const minMargin =
    args["check-margin"] === undefined ? null : wholeNumber("check-margin", args["check-margin"], 0, { min: 1 });
  let minScoreMargin = null;
  if (args["check-score-margin"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["check-score-margin"]) || Number(args["check-score-margin"]) <= 0)
      throw new Error("--check-score-margin needs a positive number of points.");
    minScoreMargin = Number(args["check-score-margin"]);
  }
  const seed = wholeNumber("seed", args.seed, 1);
  let groups = groupByDriver(loadReports(paths));
  if (wanted) {
    const missing = wanted.filter((driver) => !groups.has(driver));
    if (missing.length)
      throw new Error(`No report of ${missing.join(", ")}: the reports hold ${[...groups.keys()].join(", ")}.`);
    groups = new Map(wanted.map((driver) => [driver, groups.get(driver)]));
  }
  if (groups.size < 2)
    throw new Error(`A margin needs two drivers: the reports hold only ${[...groups.keys()].join(", ")}.`);
  if (groups.size > 2 && !args["all-pairs"])
    throw new Error(`The reports hold ${[...groups.keys()].join(", ")}: name two with --drivers or pass --all-pairs.`);
  const margins = allMargins(groups, { anyConditions: Boolean(args["any-conditions"]), seed });
  const table = (m) => (args["per-drive"] && m.per_drive.length ? `\n${perDriveMarkdown(m)}` : "");
  const overview = margins.length > 1 ? `${pairsMarkdown(margins)}\n` : "";
  const markdown = overview + margins.map((m) => marginMarkdown(m) + table(m)).join("\n");
  if (args.json)
    writeJsonReport(args.json, margins.length === 1 ? margins[0] : { format: MARGIN_FORMAT, pairs: margins });
  if (args.summary) appendText(args.summary, markdown);
  if (args.json !== "-")
    process.stdout.write(args.markdown ? markdown : overview + margins.map((m) => marginText(m) + table(m)).join("\n"));
  if (minMargin === null && minScoreMargin === null) return 0;
  let failed = false;
  if (minMargin !== null) {
    for (const m of margins.filter((m) => !m.separated || m.passes.margin < minMargin)) {
      console.error(
        `driver_margin: ${m.a.driver} and ${m.b.driver} are not separated by ${minMargin} passes (${m.verdict}).`,
      );
      failed = true;
    }
  }
  if (minScoreMargin !== null) {
    for (const m of margins.filter((m) => !m.repeated || m.score.overlap || m.score.margin < minScoreMargin)) {
      const detail = !m.repeated
        ? "one run has no spread"
        : m.score.overlap
          ? "score ranges overlap"
          : `score margin is ${m.score.margin} points`;
      console.error(
        `driver_margin: ${m.a.driver} and ${m.b.driver} are not separated by ${minScoreMargin} score points (${detail}).`,
      );
      failed = true;
    }
  }
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
