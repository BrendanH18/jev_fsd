// Your practice set beside the published drivers, offline: reads a progress backup exported from the
// challenge library (Export JSON, format jev-practice-backup/1) and the published results, and prints
// one row per challenge with your status and each driver's guarded verdict, then your head-to-head
// with each driver and the challenges nobody has passed.
//
//   node --experimental-default-type=module scripts/practice_versus.mjs BACKUP.json
//       [--results data/results.json] [--driver ID]... [--only tried|untried|ahead|behind]
//       [--json | --csv | --markdown]
//
// Yours counts clean manual completions under the authored conditions (lab/practice.js); theirs is the
// guarded challenge run of the leaderboard's suite (lab/versus-set.js). Nothing is written.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CHALLENGES } from "../static/js/lab/challenges.js";
import { importPracticeBackup } from "../static/js/lab/practice.js";
import { checkResults } from "../static/js/lab/results.js";
import {
  headToHead,
  headToHeadText,
  publishedVerdicts,
  unbeaten,
  versusSetCsv,
  versusSetDrivers,
  versusSetRows,
} from "../static/js/lab/versus-set.js";
import { csvText } from "../static/js/ui/export.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ONLY = ["tried", "untried", "ahead", "behind"];
const USAGE =
  "usage: practice_versus.mjs BACKUP.json [--results FILE] [--driver ID]... [--only tried|untried|ahead|behind] [--json | --csv | --markdown]";

class UsageError extends Error {}

export function parseArgs(argv) {
  const options = {
    backup: null,
    results: resolve(ROOT, "data/results.json"),
    drivers: [],
    only: null,
    format: "text",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new UsageError(`${arg} needs a value`);
      return argv[++i];
    };
    if (arg === "--results") options.results = resolve(value());
    else if (arg === "--driver") options.drivers.push(value());
    else if (arg === "--only") {
      options.only = value();
      if (!ONLY.includes(options.only)) throw new UsageError(`--only takes one of ${ONLY.join(", ")}`);
    } else if (["--json", "--csv", "--markdown"].includes(arg)) {
      if (options.format !== "text") throw new UsageError("choose one of --json, --csv and --markdown");
      options.format = arg.slice(2);
    } else if (arg.startsWith("--")) throw new UsageError(`unknown option ${arg}`);
    else if (options.backup) throw new UsageError("give one backup file");
    else options.backup = resolve(arg);
  }
  if (!options.backup) throw new UsageError("give the practice backup exported from the challenge library");
  return options;
}

function readJson(path, what) {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new UsageError(`cannot read the ${what} ${path}: ${error.code ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new UsageError(`the ${what} ${path} is not JSON`);
  }
}

// The backup's records through the app's own validation, in a store that exists only here.
function backupRecords(data) {
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
  try {
    return importPracticeBackup(data, storage, () => true).practice;
  } catch (error) {
    throw new UsageError(error.message);
  }
}

// The comparison as plain data: the rows shown, the drivers in column order, head-to-head and the
// challenges nobody has passed.
export function versusReport(backup, results, { drivers = [], only = null } = {}) {
  const records = backupRecords(backup);
  let data;
  try {
    data = checkResults(results);
  } catch (error) {
    throw new UsageError(`the results file cannot be used: ${error.message}`);
  }
  let verdicts = publishedVerdicts(data);
  const known = versusSetDrivers(verdicts);
  const unknown = drivers.filter((id) => !known.some((driver) => driver.id === id));
  if (unknown.length)
    throw new UsageError(
      `no published guarded challenge run by ${unknown.join(", ")}; the drivers are ${known.map((d) => d.id).join(", ")}`,
    );
  if (drivers.length)
    verdicts = new Map([...verdicts].map(([id, cells]) => [id, cells.filter((cell) => drivers.includes(cell.id))]));
  const columns = known.filter((driver) => !drivers.length || drivers.includes(driver.id));
  const passedByAny = (row) => Object.values(row.drivers).some(Boolean);
  const keep = {
    tried: (row) => row.you !== "untried",
    untried: (row) => row.you === "untried",
    ahead: (row) => row.you === "completed" && Object.values(row.drivers).some((pass) => pass === false),
    behind: (row) => row.you !== "completed" && passedByAny(row),
  }[only];
  const all = versusSetRows(CHALLENGES, records, verdicts);
  return {
    drivers: columns,
    rows: all.filter((row) => !keep || keep(row)),
    head_to_head: headToHead(CHALLENGES, records, verdicts),
    unbeaten: unbeaten(CHALLENGES, records, verdicts).map((c) => ({ id: c.id, title: c.title })),
    completed: all.filter((row) => row.you === "completed").length,
    challenges: CHALLENGES.length,
  };
}

const YOU = { untried: "untried", attempted: "attempted", completed: "clean" };
const cell = (pass) => (pass === true ? "pass" : pass === false ? "fail" : "");

export function versusCsv(report) {
  const { headers, rows } = versusSetCsv(report.rows, report.drivers);
  return csvText(headers, rows);
}

const tableHeader = (report) => ["Challenge", "You", ...report.drivers.map((d) => d.label)];
const tableLines = (report) =>
  report.rows.map((row) => [
    row.title,
    row.attempts ? `${YOU[row.you]} (${row.attempts})` : YOU[row.you],
    ...report.drivers.map((d) => cell(row.drivers[d.id]) || "-"),
  ]);
const closingLines = (report) => [
  `${report.rows.length} of ${report.challenges} challenges shown; you have completed ${report.completed} cleanly.`,
  ...report.head_to_head.map(headToHeadText),
  report.unbeaten.length
    ? `No published driver passed, and you have not completed: ${report.unbeaten.map((c) => c.title).join(", ")}.`
    : "Every challenge has been passed by you or a published driver.",
];

// The same table and summary in Markdown, to paste into an issue, a pull request or notes.
export function versusMarkdown(report) {
  const row = (cells) => `| ${cells.map((text) => text.replaceAll("|", "\\|")).join(" | ")} |`;
  const header = tableHeader(report);
  return [
    row(header),
    row(header.map(() => "---")),
    ...tableLines(report).map(row),
    "",
    ...closingLines(report).map((line) => `- ${line}`),
  ].join("\n");
}

export function versusTable(report) {
  const header = tableHeader(report);
  const lines = tableLines(report);
  const widths = header.map((name, i) => Math.max(name.length, ...lines.map((line) => line[i].length)));
  const format = (line) =>
    line
      .map((text, i) => text.padEnd(widths[i]))
      .join("  ")
      .trimEnd();
  return [
    format(header),
    format(widths.map((w) => "-".repeat(w))),
    ...lines.map(format),
    "",
    ...closingLines(report),
  ].join("\n");
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return;
  }
  const options = parseArgs(argv);
  const report = versusReport(readJson(options.backup, "backup"), readJson(options.results, "results file"), {
    drivers: options.drivers,
    only: options.only,
  });
  if (options.format === "json") process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (options.format === "csv") process.stdout.write(versusCsv(report));
  else if (options.format === "markdown") process.stdout.write(`${versusMarkdown(report)}\n`);
  else process.stdout.write(`${versusTable(report)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
    process.exit(0);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`practice_versus: ${error.message}\n${USAGE}\n`);
    process.exit(2);
  }
}
