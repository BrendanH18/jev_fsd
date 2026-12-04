// How a driver's results moved from run to run, offline, from saved reports in the order they were made:
//
//   node --experimental-default-type=module scripts/run_trend.mjs data/runs/
//   node --experimental-default-type=module scripts/run_trend.mjs --driver rules --weather fog --drive s1-4 data/runs/
//
// Runs of one driver under the same conditions (the engine and map build aside) form one trend, so a
// directory of mixed runs gives several. --drive says since which run a drive has had its present
// verdict. bench_history.mjs matches a whole report by its route and map fingerprints instead.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { driverScores } from "../static/js/bench/scores.js";
import { sparkBar } from "../static/js/bench/stats.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import { appendText, filterReports, loadReports, splitCli, writeJsonReport } from "./run_groups.mjs";

export const TREND_FORMAT = "jev-run-trend/1";
// What a newer engine or map build changes between two runs of one trend.
const PROVENANCE = ["engine", "pack", "bbox"];

// When a report was made: its saved time, else the time in its name (20261121-075044-rules.json).
export function runTime(entry) {
  const saved = Date.parse(entry.report.saved_at ?? entry.report.config?.started_at ?? "");
  if (Number.isFinite(saved)) return new Date(saved).toISOString().slice(0, 16).replace("T", " ");
  const stamp = entry.name.match(/(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d/);
  return stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]} ${stamp[4]}:${stamp[5]}` : null;
}

// The trends among `entries` (described reports), each with its runs oldest first. Stopped runs and
// reports without a date are left out.
export function runTrends(entries, { last = 10 } = {}) {
  const groups = new Map();
  for (const entry of entries) {
    const time = runTime(entry);
    if (entry.stopped || !time) continue;
    const conditions = Object.fromEntries(
      Object.entries(entry.conditions).filter(([name]) => !PROVENANCE.includes(name)),
    );
    const key = canonicalJson([entry.driver, entry.kind, entry.report.results.length, conditions]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ entry, time });
  }
  return [...groups.values()].map((group) => {
    const runs = group
      .sort((a, b) => a.time.localeCompare(b.time) || a.entry.name.localeCompare(b.entry.name))
      .slice(-last)
      .map(({ entry, time }) => ({
        entry,
        time,
        name: entry.name,
        commit: entry.report.manifest?.source_commit?.slice(0, 8) ?? null,
        passed: entry.report.results.filter((result) => result.pass).length,
        score: driverScores(entry.report.results).score,
      }));
    const { entry } = runs.at(-1);
    return {
      driver: entry.driver,
      conditions: entry.heading,
      heldout: entry.heldout,
      drives: entry.report.results.length,
      runs: runs.map((run, i) => ({
        ...run,
        change: i ? run.passed - runs[i - 1].passed : null,
        score_change: i ? Math.round((run.score - runs[i - 1].score) * 10) / 10 : null,
      })),
    };
  });
}

// Since which run `id` has had its present verdict, and the verdict in every run of the trend.
export function driveSince(trend, id) {
  if (trend.heldout) return null;
  const verdicts = trend.runs.flatMap((run) => {
    const result = run.entry.report.results.find((row) => driveKey(run.entry.kind)(row) === id);
    return result ? [{ run, pass: Boolean(result.pass), failures: result.failures ?? [] }] : [];
  });
  if (!verdicts.length) return null;
  const now = verdicts.at(-1);
  const turned = verdicts.findLastIndex((verdict) => verdict.pass !== now.pass);
  return {
    id,
    pass: now.pass,
    failures: now.failures,
    since: verdicts[turned + 1].run.name,
    commit: verdicts[turned + 1].run.commit,
    always: turned < 0,
    verdicts: verdicts.map((verdict) => (verdict.pass ? "P" : "F")).join(""),
  };
}

// The drives whose verdict changed most often over the trend, most changes first: what to look at when a
// total hardly moves but the failures do. Empty for held-out runs.
export function changingDrives(trend, top = 5) {
  if (trend.heldout || trend.runs.length < 2) return [];
  const { entry } = trend.runs.at(-1);
  return entry.report.results
    .map((result) => driveSince(trend, driveKey(entry.kind)(result)))
    .map(({ id, verdicts }) => ({ id, verdicts, changes: verdicts.replace(/(.)\1*/g, "$1").length - 1 }))
    .filter((drive) => drive.changes > 0)
    .sort((a, b) => b.changes - a.changes || a.id.localeCompare(b.id))
    .slice(0, top);
}

const signed = (x) => (x === null ? null : x > 0 ? `+${x}` : String(x));
export const sinceText = (d) =>
  `${d.id} ${d.pass ? "has passed" : `has failed (${d.failures.join(", ")})`} ${d.always ? "in every run" : `since ${d.since}${d.commit ? ` (${d.commit})` : ""}`}: ${d.verdicts}`;

export function trendMarkdown(trend, { drive = null } = {}) {
  const since = drive && driveSince(trend, drive);
  const changing = changingDrives(trend);
  return `${[
    `## ${markdownCell(trend.driver)}: ${trend.conditions.map(markdownCell).join(" · ")}`,
    "",
    `Passes over ${trend.runs.length} runs, oldest first: ${sparkBar(trend.runs.map((run) => run.passed))}`,
    "",
    ...(since ? [`${markdownCell(sinceText(since))}`, ""] : []),
    ...(changing.length
      ? [`Verdicts that changed: ${changing.map((d) => `${markdownCell(d.id)} ${d.verdicts}`).join(", ")}`, ""]
      : []),
    markdownTable(
      ["Run", "Made", "Commit", "Passed", "Change", "Score", "Score change"],
      trend.runs.map((run) => [
        run.name,
        run.time,
        run.commit,
        `${run.passed}/${trend.drives}`,
        signed(run.change),
        run.score,
        signed(run.score_change),
      ]),
      { numeric: ["Passed", "Change", "Score", "Score change"] },
    ),
  ].join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_trend.mjs [options] REPORT [REPORT...]",
  "  REPORT                  saved bench_node.mjs or arena_node.mjs --json reports, or a directory of them",
  "  --driver, --map, --weather, --features, --track, --suite <value>  keep only these reports",
  "  --drive <id>            say since which run this route or challenge has passed or failed",
  "  --last <N>              show at most the newest N runs of each trend (default: 10)",
  "  --all                   show the conditions with a single run too",
  "  --check                 exit 1 when the newest run of a trend passed fewer drives than the one before",
  "  --json <path|->         save the trends as jev-run-trend/1 (- for stdout, .gz to compress)",
  "  --summary <path>        append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h              show this help",
].join("\n");
const FILTERS = ["driver", "map", "weather", "features", "track", "suite"];
const VALUED = [...FILTERS, "drive", "last", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const { help, args } = parseOptions(options, VALUED, ["all", "check"]);
  if (help) {
    out(`${USAGE}\n`);
    return 0;
  }
  if (!paths.length) throw new Error("Name saved reports or a directory of them. Use --help for usage.");
  const entries = filterReports(loadReports(paths), args);
  const trends = runTrends(entries, { last: wholeNumber("last", args.last, 10, { min: 1 }) }).filter(
    (trend) => (args.all || trend.runs.length > 1) && (!args.drive || driveSince(trend, args.drive)),
  );
  if (!trends.length) throw new Error("No two of these reports are runs of one driver under the same conditions.");
  const markdown = trends.map((trend) => trendMarkdown(trend, { drive: args.drive })).join("\n");
  if (args.json)
    writeJsonReport(args.json, {
      format: TREND_FORMAT,
      trends: trends.map((trend) => ({
        ...trend,
        changing: changingDrives(trend),
        runs: trend.runs.map(({ entry: _entry, ...run }) => run),
        ...(args.drive ? { drive: driveSince(trend, args.drive) } : {}),
      })),
    });
  if (args.summary) appendText(args.summary, markdown);
  if (args.json !== "-") out(markdown);
  const worse = args.check ? trends.filter((trend) => trend.runs.at(-1).change < 0) : [];
  for (const trend of worse)
    console.error(
      `run_trend: ${trend.runs.at(-1).name} passed ${-trend.runs.at(-1).change} fewer drives than the run before.`,
    );
  return worse.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
