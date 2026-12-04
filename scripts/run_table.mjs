// Print a saved run's per-route table offline, with the /bench page's columns (static/js/bench/columns.js):
// the route, its verdict and tags, the display scores and every measurement the page shows.
//
//   node --experimental-default-type=module scripts/run_table.mjs data/runs/20261127-091927-rules.json
//   node --experimental-default-type=module scripts/run_table.mjs --format csv --failures RUN.json > failed.csv
//   node --experimental-default-type=module scripts/run_table.mjs --columns score,min_ttc_s --sort score RUN.json
//
// Arena reports work too (one row per challenge, without route tags). Scores are computed when the
// table is printed, as on the page (bench/scores.js); the report is only read.
import { COLUMN_VIEWS, COLUMNS, CSV_EXTRA, CSV_FIXED, csvTable, fmt, ROUTE_TAGS } from "../static/js/bench/columns.js";
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import { paceParts, scoreLoss, weakestPartText } from "../static/js/bench/score-display.js";
import { driveScores } from "../static/js/bench/scores.js";
import { fiveNumber, summaryStats } from "../static/js/bench/stats.js";
import { routeChanges, routeMatches } from "../static/js/bench/view-options.js";
import { csvText } from "../static/js/ui/export.js";
import { commaList, isMain, parseOptions, readJson, wholeNumber } from "./cli_tools.mjs";
import { markdownCell } from "./run_summary.mjs";

export const FORMATS = ["markdown", "csv", "tsv", "json"];
export const SCORE_PART_COLUMNS = Object.freeze(["weakest_part", "score_loss", "stopped_share", "moving_kmh"]);
const FORMAT_OF = Object.fromEntries([
  ...COLUMNS.map(([key, , format]) => [key, format]),
  ["progress", "pct"],
  ["pace", 1],
  ["score_delta", 1],
  ["score_loss", 1],
  ["stopped_share", "pct"],
  ["moving_kmh", 1],
]);

// The table of `report` as { headers, rows }, limited to `columns` (any of the CSV export's headers),
// filtered by a /bench search query and sorted by one column (`key` or `key:desc`).
// `compare` (another saved report of the same kind) adds each drive's verdict there and its score
// change, as the page's comparison column does; `top` keeps the first rows after sorting.
export function runTable(
  report,
  {
    columns = null,
    sort = null,
    failures = false,
    query = "",
    compare = null,
    top = null,
    withScoreParts = false,
  } = {},
) {
  if (!report || !Array.isArray(report.results)) throw new Error("Not a saved benchmark or arena report.");
  if (compare && !Array.isArray(compare.results)) throw new Error("The compared report has no results.");
  const results = report.results.filter(
    (result) =>
      (!failures || result.pass === false) &&
      routeMatches(query, { id: result.id ?? result.challenge, tags: result.tags || {} }, result),
  );
  const table = csvTable(results);
  const wantsScoreParts =
    withScoreParts ||
    Boolean(columns?.some((name) => SCORE_PART_COLUMNS.includes(name))) ||
    Boolean(sort && SCORE_PART_COLUMNS.includes(sort.split(":")[0]));
  if (wantsScoreParts) {
    if (isHeldoutRun(report))
      throw new Error("Held-out routes are never diagnosed (docs/rules-baseline.md): leave out the score parts.");
    table.headers.push(...SCORE_PART_COLUMNS);
    table.rows.forEach((row, i) => {
      const result = results[i];
      const loss = scoreLoss(result);
      const pace = paceParts(result);
      row.push(weakestPartText(result) || null, loss.lost, pace.stopped_share, pace.moving_kmh);
    });
  }
  if (compare) {
    const keyOf = (result) => result.id ?? result.challenge;
    const changes = routeChanges(
      results.map((result) => ({ ...result, id: keyOf(result) })),
      compare.results.map((result) => ({ id: keyOf(result), pass: result.pass, score: driveScores(result).score })),
    );
    table.headers.push("compared_verdict", "score_delta");
    table.rows.forEach((row, i) => {
      const change = changes.get(keyOf(results[i]));
      row.push(change?.was ?? null, change?.score_delta ?? null);
    });
  }
  const wanted = columns ?? table.headers;
  const unknown = wanted.filter((name) => !table.headers.includes(name));
  if (unknown.length) throw new Error(`Unknown column ${unknown.join(", ")}: use ${table.headers.join(", ")}.`);
  const index = wanted.map((name) => table.headers.indexOf(name));
  let rows = table.rows.map((row) => index.map((i) => row[i]));
  if (sort) {
    const [key, order = "asc"] = sort.split(":");
    const at = table.headers.indexOf(key);
    if (at < 0) throw new Error(`Unknown sort column "${key}".`);
    if (!["asc", "desc"].includes(order)) throw new Error(`Sort order "${order}" must be asc or desc.`);
    const direction = order === "desc" ? -1 : 1;
    const order0 = table.rows.map((row, i) => ({ row, i }));
    order0.sort((a, b) => {
      const x = a.row[at];
      const y = b.row[at];
      if (x == null || y == null) return Number(x == null) - Number(y == null) || a.i - b.i;
      const d = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return direction * d || a.i - b.i;
    });
    rows = order0.map(({ row }) => index.map((i) => row[i]));
  }
  return { headers: wanted, rows: top ? rows.slice(0, top) : rows };
}

// A cell as the page shows it: formatted numbers, PASS or FAIL, a dash for nothing.
function shown(name, value) {
  if (name === "pass") return value === true ? "PASS" : value === false ? "FAIL" : "–";
  if (value === null || value === undefined || value === "") return "–";
  if (Object.hasOwn(FORMAT_OF, name) && typeof value === "number") return fmt(value, FORMAT_OF[name]);
  return String(value);
}

// The smallest, median, mean and largest value of each numeric column, and the interquartile range.
export function tableStats({ headers, rows }) {
  return headers.flatMap((name, i) => {
    const values = rows.map((row) => row[i]);
    const stats = Object.hasOwn(FORMAT_OF, name) || ROUTE_TAGS.includes(name) ? summaryStats(values) : null;
    if (!stats) return [];
    const { n, min, median, mean, max } = stats;
    return [{ column: name, n, min, median, mean, max, iqr: fiveNumber(values).iqr }];
  });
}

export function statsMarkdown(rows) {
  const keys = ["min", "median", "mean", "max", "iqr"];
  return `${[
    "| Column | Drives | Lowest | Median | Mean | Highest | Middle half spans |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...rows.map(
      (row) =>
        `| ${[row.column, row.n, ...keys.map((key) => shown(row.column, row[key]))].map(markdownCell).join(" | ")} |`,
    ),
  ].join("\n")}\n`;
}

export function formatTable({ headers, rows }, format) {
  // (one object per row, keyed by column, for a script to read)
  if (format === "json")
    return `${JSON.stringify(rows.map((row) => Object.fromEntries(headers.map((name, i) => [name, row[i] ?? null]))))}\n`;
  if (format === "csv") return csvText(headers, rows).replace(/^﻿/, "");
  if (format === "tsv")
    return `${[headers, ...rows].map((row) => row.map((v) => (v == null ? "" : String(v).replace(/[\t\r\n]+/g, " "))).join("\t")).join("\n")}\n`;
  const numeric = (name) => Object.hasOwn(FORMAT_OF, name) || ROUTE_TAGS.includes(name);
  return `${[
    `| ${headers.map(markdownCell).join(" | ")} |`,
    `|${headers.map((name) => (numeric(name) ? "---:" : "---")).join("|")}|`,
    ...rows.map((row) => `| ${row.map((value, i) => markdownCell(shown(headers[i], value))).join(" | ")} |`),
  ].join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_table.mjs [options] REPORT",
  `  --format <${FORMATS.join("|")}>  output format (default: markdown)`,
  `  --columns <a,b>            columns to print (default: all of ${[...CSV_FIXED, ...ROUTE_TAGS, ...CSV_EXTRA].join(", ")} and the page's)`,
  "  --sort <column[:desc]>     sort by one column (default: suite order)",
  "  --failures                 only the failed routes or drives",
  "  --with-score-parts         add weakest_part, score_loss, stopped_share and moving_kmh columns",
  `  --view <${Object.keys(COLUMN_VIEWS).join("|")}>  the page's named column sets, with the ID and verdict`,
  "  --stats                    print each numeric column's lowest, median, mean, highest and spread instead of the rows",
  "  --compare <report>         add each route's verdict in another saved report and the score change",
  "  --top <N>                  only the first N rows (after --sort)",
  '  --find <query>             a /bench search: words, -word, or comparisons such as "score<50 signals>=2"',
  "  --help, -h                 show this help",
].join("\n");

function main(argv) {
  const valued = ["format", "columns", "view", "sort", "find", "compare", "top"];
  const options = [];
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token.startsWith("--")) {
      options.push(token);
      if (valued.includes(token.slice(2)) && i + 1 < argv.length) options.push(argv[++i]);
    } else paths.push(token);
  }
  let parsed;
  try {
    parsed = parseOptions(options, valued, ["failures", "with-score-parts", "stats"]);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (paths.length !== 1) {
    console.error("Name one saved report. Use --help for usage.");
    return 2;
  }
  const format = args.format ?? "markdown";
  if (!FORMATS.includes(format)) {
    console.error(`Unknown format "${format}": use ${FORMATS.join(", ")}.`);
    return 2;
  }
  try {
    if (args.view && args.columns) throw new Error("Choose either --view or --columns.");
    if (args.view && !Object.hasOwn(COLUMN_VIEWS, args.view))
      throw new Error(`Unknown view "${args.view}": use ${Object.keys(COLUMN_VIEWS).join(", ")}.`);
    if (args.stats && !["markdown", "json"].includes(format)) throw new Error("--stats prints markdown or json.");
    const table = runTable(readJson(paths[0]), {
      columns: args.view ? ["id", "pass", ...COLUMN_VIEWS[args.view]] : commaList("columns", args.columns),
      sort: args.sort ?? null,
      failures: Boolean(args.failures),
      query: args.find ?? "",
      compare: args.compare ? readJson(args.compare) : null,
      top: args.top === undefined ? null : wholeNumber("top", args.top, 0, { min: 1 }),
      withScoreParts: Boolean(args["with-score-parts"]),
    });
    if (args.stats) {
      const stats = tableStats(table);
      process.stdout.write(format === "json" ? `${JSON.stringify(stats)}\n` : statsMarkdown(stats));
    } else process.stdout.write(formatTable(table, format));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
