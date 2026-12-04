// Markdown summaries of a finished Node benchmark or arena run, for a CI job summary
// (GITHUB_STEP_SUMMARY) or a pull request comment. Display only: nothing here enters a saved report.
// The text itself is built in static/js/bench/report.js, which the /bench page's Markdown export
// shares. Run on its own, it summarises saved reports without driving anything:
//
//   node --experimental-default-type=module scripts/run_summary.mjs data/runs/20261127-091927-rules.json
//   node --experimental-default-type=module scripts/run_summary.mjs --output summary.md a.json b.json.gz
//
// Several reports get an overview table first (driver, conditions, passes, score and suite per
// report), then each report's own summary.
import { appendFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { driverScores } from "../static/js/bench/scores.js";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";

export {
  benchConditions,
  failureCounts,
  lowestScores,
  markdownCell,
  runSummaryMarkdown,
  savedRunHeading,
  savedRunMarkdown,
  scoreDistributionLine,
  SUMMARY_ROWS,
  weakestHabitLine,
} from "../static/js/bench/report.js";
import { markdownCell, savedRunHeading, savedRunMarkdown } from "../static/js/bench/report.js";

export function appendSummary(file, text) {
  try {
    appendFileSync(file, text);
  } catch (error) {
    throw new Error(`Cannot append the run summary to ${file}: ${error.message}`, { cause: error });
  }
}

// One row per saved report: its file, driver, conditions, passes, mean score and suite label.
export function overviewMarkdown(entries) {
  const lines = [
    "## Saved runs",
    "",
    "| Report | Driver | Conditions | Passed | Score | Suite |",
    "|---|---|---|---:|---:|---|",
  ];
  for (const { name, report, error } of entries) {
    if (error) {
      lines.push(`| ${markdownCell(name)} | — | ${markdownCell(error)} | — | — | — |`);
      continue;
    }
    const heading = savedRunHeading(report);
    const driver = report.config?.brain ?? report.summary?.brain ?? "unknown";
    const scores = driverScores(report.results.filter((result) => !result.stopped));
    lines.push(
      `| ${markdownCell(name)} | ${markdownCell(driver)} | ${markdownCell(heading.conditions.join(" · "))} | ${report.results.filter((result) => result.pass).length}/${report.results.length} | ${scores.score ?? "—"} | ${markdownCell(report.suite_version ?? "legacy")} |`,
    );
  }
  return `${lines.join("\n")}\n\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_summary.mjs [--output FILE] [--score-breakdown] REPORT [REPORT...]",
  "  REPORT            a saved bench_node.mjs or arena_node.mjs --json report (.json or .json.gz), or a directory of them",
  "  --output <path>   append the Markdown to this file (for example GITHUB_STEP_SUMMARY) instead of printing it",
  "  --score-breakdown include the score distribution sparkbar and costliest driving habit",
  "  --help, -h        show this help",
].join("\n");

function main(argv) {
  const options = [];
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--output") options.push(argv[i], argv[++i]);
    else if (argv[i].startsWith("--") || argv[i] === "-h") options.push(argv[i]);
    else paths.push(argv[i]);
  }
  let parsed;
  try {
    parsed = parseOptions(
      options.filter((value) => value !== undefined),
      ["output"],
      ["score-breakdown"],
    );
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (!paths.length) {
    console.error("Name at least one saved report. Use --help for usage.");
    return 2;
  }
  // (a directory stands for the reports in it, by file name: a before or after tree's outputs)
  const files = paths.flatMap((path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory()
      ? readdirSync(path)
          .filter((name) => /\.json(?:\.gz)?$/.test(name))
          .sort()
          .map((name) => join(path, name))
      : [path],
  );
  const entries = files.map((path) => {
    try {
      const report = readJson(path);
      if (!savedRunHeading(report)) throw new Error("not a saved benchmark or arena report");
      return { name: basename(path), report };
    } catch (error) {
      return { name: basename(path), error: error.message };
    }
  });
  const scoreBreakdown = Boolean(parsed.args["score-breakdown"]);
  const text =
    (entries.length > 1 ? overviewMarkdown(entries) : "") +
    entries.map((entry) => (entry.report ? savedRunMarkdown(entry.report, { scoreBreakdown }) : "")).join("\n");
  if (parsed.args.output) appendSummary(parsed.args.output, text);
  else process.stdout.write(text);
  const broken = entries.filter((entry) => entry.error);
  for (const entry of broken) console.error(`${entry.name}: ${entry.error}`);
  return broken.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
