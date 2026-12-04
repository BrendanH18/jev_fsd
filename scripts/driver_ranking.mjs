// Which driver is best, and how firmly, over the drives they all drove. Offline: it reads saved
// bench_node.mjs or arena_node.mjs --json reports and drives nothing.
//
//   node --experimental-default-type=module scripts/driver_ranking.mjs data/runs/20261203-233248-jev.json RULES.json
//
// Drivers rank by drives passed, then by score. The drives are resampled to see how often each driver
// would still come first on another draw of drives like these. driver_margin.mjs compares two drivers
// in detail.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { driveScores } from "../static/js/bench/scores.js";
import { seededRandom } from "../static/js/bench/stats.js";
import { isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  DRIVER_CONDITIONS,
  differingConditions,
  filterReports,
  groupByDriver,
  loadReports,
  matchedDrives,
  recordedTotal,
  requireScores,
  requireWholeHeldout,
  splitCli,
  writeJsonReport,
} from "./run_groups.mjs";

export const RANKING_FORMAT = "jev-driver-ranking/1";
const RESAMPLES = 2000;
const PARTS = ["pace", "comfort", "margin"];
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const total = (values) => values.reduce((a, b) => a + b, 0);
const mean = (values) => total(values) / values.length;

// One driver over `ids`: its mean passes and score parts on each drive, and the mean cost of one run.
function driverRow(driver, entries, ids) {
  const key = driveKey(entries[0].kind);
  const runs = entries.map((entry) => {
    const byId = new Map(entry.report.results.map((result) => [key(result), result]));
    return ids.map((id) => byId.get(id));
  });
  const costs = runs.map((results) => recordedTotal(results, "cost_usd"));
  const drives = ids.map((_, at) => {
    const scores = runs.map((results) => driveScores(results[at]));
    return {
      passed: mean(runs.map((results) => Number(Boolean(results[at].pass)))),
      ...Object.fromEntries(["score", "progress", ...PARTS].map((part) => [part, mean(scores.map((s) => s[part]))])),
    };
  });
  return {
    driver,
    runs: runs.length,
    passed: total(drives.map((drive) => drive.passed)),
    score: mean(drives.map((drive) => drive.score)),
    cost: costs.includes(null) ? null : mean(costs),
    drives,
  };
}

const best = (a, b) => b.passed - a.passed || b.score - a.score;

// How often each driver comes first when the drives are drawn again, with replacement.
function firstShares(rows, seed) {
  const random = seededRandom(seed);
  const firsts = rows.map(() => 0);
  const n = rows[0].drives.length;
  for (let i = 0; i < RESAMPLES; i++) {
    const drawn = Array.from({ length: n }, () => Math.floor(random() * n));
    const sums = rows.map(({ drives }) => ({
      passed: total(drawn.map((at) => drives[at].passed)),
      score: total(drawn.map((at) => drives[at].score)),
    }));
    const [top] = [...sums].sort(best);
    const tied = sums.flatMap((sum, at) => (best(top, sum) === 0 ? [at] : []));
    for (const at of tied) firsts[at] += 1 / tied.length;
  }
  return firsts.map((count) => round(count / RESAMPLES, 3));
}

// The drivers by mean score when `part` counts twice as much as each of the other two.
function scoreOrder(rows, part) {
  const weight = (name) => (name === part ? 2 : 1);
  const score = (drive) => drive.progress * total(PARTS.map((name) => weight(name) * drive[name]));
  return rows
    .map(({ driver, drives }) => ({ driver, score: mean(drives.map(score)) }))
    .sort((a, b) => b.score - a.score || a.driver.localeCompare(b.driver))
    .map((row) => row.driver);
}

// The cheapest driver that costs less than `row` and passes and scores at least as well: `row`'s extra
// cost buys nothing on these drives. Null without one, or without recorded costs.
function beatenBy(row, rows) {
  const cheaper = rows.filter(
    (other) =>
      row.cost !== null &&
      other.cost !== null &&
      other.cost < row.cost &&
      other.passed >= row.passed &&
      other.score >= row.score,
  );
  return cheaper.sort((a, b) => a.cost - b.cost)[0]?.driver ?? null;
}

// Rank the drivers of `entries` (described reports) over the drives every report holds.
export function driverRanking(entries, { anyConditions = false, seed = 1 } = {}) {
  const groups = groupByDriver(entries);
  if (groups.size < 2) throw new Error(`A ranking needs two drivers: these are ${[...groups.keys()].join(", ")}.`);
  if (entries.some((entry) => entry.kind !== entries[0].kind))
    throw new Error("Benchmark and arena reports cannot be ranked together.");
  const stopped = entries.filter((entry) => entry.stopped);
  if (stopped.length) throw new Error(`${stopped.map((entry) => entry.name).join(", ")} stopped early.`);
  requireWholeHeldout(entries);
  requireScores(entries);
  const differ = differingConditions(entries, DRIVER_CONDITIONS);
  if (differ.length && !anyConditions)
    throw new Error(
      `The drivers were run under other conditions (${differ.join(", ")}): pass --any-conditions to rank them anyway.`,
    );
  const ids = matchedDrives(entries);
  if (!ids.length) throw new Error("The reports share no drive.");
  const rows = [...groups].map(([driver, own]) => driverRow(driver, own, ids));
  const firsts = firstShares(rows, seed);
  const scoreOrders = [null, ...PARTS].map((part) => ({ part, order: scoreOrder(rows, part) }));
  const [published, ...reweighted] = scoreOrders;
  return {
    format: RANKING_FORMAT,
    drives: ids.length,
    drivers: rows
      .map((row, i) => ({
        driver: row.driver,
        runs: row.runs,
        passed: round(row.passed, 2),
        score: round(row.score),
        cost_usd: row.cost === null ? null : round(row.cost, 4),
        first_share: firsts[i],
        beaten_by: beatenBy(row, rows),
      }))
      .sort((a, b) => best(a, b) || a.driver.localeCompare(b.driver)),
    score_order: published.order,
    // (the parts of the score that would change that order if they counted twice)
    reordered_by: reweighted.filter(({ order }) => order.join("\n") !== published.order.join("\n")),
  };
}

export function rankingMarkdown(ranking) {
  const numeric = ["Runs", "Passed", "Score", "Cost per run", "First on other drives like these"];
  const lines = [
    `## Drivers over ${ranking.drives} drives`,
    "",
    markdownTable(
      ["Driver", ...numeric],
      ranking.drivers.map((row) => [
        row.driver,
        row.runs,
        row.passed,
        row.score,
        row.cost_usd === null ? null : `$${row.cost_usd.toFixed(2)}`,
        `${Math.round(row.first_share * 100)}%`,
      ]),
      { numeric },
    ),
  ];
  for (const row of ranking.drivers)
    if (row.beaten_by)
      lines.push(`${markdownCell(row.driver)} costs more than ${markdownCell(row.beaten_by)} and does no better.`, "");
  for (const { part, order } of ranking.reordered_by)
    lines.push(`By score the order is ${order.map(markdownCell).join(", ")} if ${part} counts twice.`, "");
  if (!ranking.reordered_by.length)
    lines.push("The order by score stays the same if pace, comfort or margin counts twice.", "");
  return `${lines.join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/driver_ranking.mjs [options] REPORT [REPORT...]",
  "  REPORT              saved reports of two or more drivers (.json or .json.gz) or directories of them",
  "  --map, --weather, --features, --track, --suite <value>  keep only these reports",
  "  --seed <N>          seed of the resampling (default: 1)",
  "  --any-conditions    rank drivers run under other conditions anyway",
  "  --json <path|->     save the ranking as jev-driver-ranking/1 (- for stdout, .gz to compress)",
  "  --summary <path>    append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h          show this help",
].join("\n");
const VALUED = ["map", "weather", "features", "track", "suite", "seed", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const { help, args } = parseOptions(options, VALUED, ["any-conditions"]);
  if (help) {
    out(`${USAGE}\n`);
    return 0;
  }
  if (!paths.length) throw new Error("Name the saved reports of at least two drivers. Use --help for usage.");
  const ranking = driverRanking(filterReports(loadReports(paths), args), {
    anyConditions: Boolean(args["any-conditions"]),
    seed: wholeNumber("seed", args.seed, 1),
  });
  if (args.json) writeJsonReport(args.json, ranking);
  if (args.summary) appendText(args.summary, rankingMarkdown(ranking));
  if (args.json !== "-") out(rankingMarkdown(ranking));
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
