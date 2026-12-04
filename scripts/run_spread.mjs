// How much one driver's results spread over repeated saved runs (ROADMAP 7.5), offline: nothing is
// driven or replayed. Give it two or more reports of the same driver under the same conditions
// (bench_node.mjs or arena_node.mjs --json, plain or gzipped, or a directory of them):
//
//   node --experimental-default-type=module scripts/run_spread.mjs rep-1.json rep-2.json rep-3.json
//   node --experimental-default-type=module scripts/run_spread.mjs --by-driver --markdown repeats/
//   node --experimental-default-type=module scripts/run_spread.mjs --check a.json b.json
//
// It reports the passes and the score with their range, the pass rate with its interval, repeats that
// played out identically, and the drives whose verdict varied (the ones a single run cannot be trusted
// on) or that failed every time. `inspect_run.py --repeat` reads benchmark repeats measure by measure,
// and compare_repeats.mjs does the planned model comparison from recordings.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { summaryStats, wilsonInterval } from "../static/js/bench/stats.js";
import { isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  differingConditions,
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

export const SPREAD_FORMAT = "jev-run-spread/1";

// One repeat's own numbers, over `ids` (the drives every repeat holds).
function repeatRow(entry, ids) {
  const key = driveKey(entry.kind);
  const wanted = new Set(ids);
  const results = entry.report.results.filter((result) => wanted.has(key(result)));
  return {
    name: entry.name,
    drives: results.length,
    passed: results.filter((result) => result.pass).length,
    score: savedScores(results)?.score ?? null,
    cost_usd: recordedTotal(results, "cost_usd"),
  };
}

// The spread of one driver's repeats. `entries` are described reports (run_groups.mjs
// `describeReport`); they must share a kind, a driver and, unless `anyConditions`, their conditions,
// and none may have stopped early. `top` limits the per-drive lists. A held-out set is reported in
// aggregate only: its per-drive lists stay empty (docs/rules-baseline.md).
export function repeatSpread(entries, { anyConditions = false, top = 10 } = {}) {
  if (!entries.length) throw new Error("Name at least one saved report.");
  const [first] = entries;
  if (entries.some((entry) => entry.kind !== first.kind))
    throw new Error("Benchmark and arena reports cannot be repeats of each other.");
  const drivers = [...new Set(entries.map((entry) => entry.driver))];
  if (drivers.length > 1)
    throw new Error(
      `Repeats are runs of one driver, not of ${drivers.join(", ")}: use driver_margin.mjs between drivers.`,
    );
  const stopped = entries.filter((entry) => entry.stopped);
  if (stopped.length)
    throw new Error(`${stopped.map((entry) => entry.name).join(", ")} stopped early: a repeat needs a complete run.`);
  requireWholeHeldout(entries);
  const differ = differingConditions(entries);
  if (differ.length && !anyConditions)
    throw new Error(
      `The reports were made under other conditions (${differ.join(", ")}): pass --any-conditions to read them together anyway.`,
    );
  const key = driveKey(first.kind);
  const ids = matchedDrives(entries);
  if (!ids.length) throw new Error("The reports share no drive.");
  const all = new Set(entries.flatMap((entry) => entry.report.results.map(key)));
  const runs = entries.map((entry) => repeatRow(entry, ids));
  const heldout = entries.some((entry) => entry.heldout);
  const byId = entries.map((entry) => new Map(entry.report.results.map((result) => [key(result), result])));

  const drives = ids.map((id) => {
    const results = byId.map((map) => map.get(id));
    const failures = {};
    for (const result of results)
      for (const reason of new Set(result.failures || [])) failures[reason] = (failures[reason] || 0) + 1;
    return { id, passed: results.filter((result) => result.pass).length, of: results.length, failures };
  });
  const varied = drives.filter((drive) => drive.passed > 0 && drive.passed < drive.of);
  const alwaysFailed = drives.filter((drive) => drive.passed === 0);

  // Reports whose drives played out identically: expected of a deterministic driver, a sign of a
  // copied file for a model driver.
  const identical = [];
  for (let i = 0; i < entries.length; i++)
    for (let j = i + 1; j < entries.length; j++)
      if (entries[i].content === entries[j].content) identical.push([entries[i].name, entries[j].name]);

  const stat = (field) => summaryStats(runs.map((run) => run[field]));
  const perDrive = (rows) => (heldout ? [] : rows.slice(0, top));
  return {
    format: SPREAD_FORMAT,
    kind: first.kind,
    driver: first.driver,
    conditions: first.heading,
    differing_conditions: differ,
    heldout,
    repeats: runs.length,
    drives: {
      matched: ids.length,
      unmatched: all.size - ids.length,
      always_passed: drives.filter((drive) => drive.passed === drive.of).length,
      always_failed: alwaysFailed.length,
      varied: varied.length,
    },
    passed: stat("passed"),
    score: stat("score"),
    // (the sample is the drives, however often each was repeated: a repeat of a route says nothing about
    // another route, so three identical repeats leave the interval as wide as one run does)
    pass_rate: wilsonInterval(runs.reduce((total, run) => total + run.passed, 0) / runs.length, ids.length),
    cost_usd: stat("cost_usd"),
    identical_repeats: identical,
    all_identical: runs.length > 1 && identical.length === (runs.length * (runs.length - 1)) / 2,
    runs,
    varied: perDrive(varied),
    always_failed: perDrive(alwaysFailed),
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const reasonsText = (failures) =>
  Object.entries(failures)
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .map(([reason, n]) => `${reason} (${n})`)
    .join(", ");

// The headline of a spread, one fact per line.
export function spreadLines(s) {
  const unit = s.kind === "arena" ? "drive" : "route";
  const pct = (x) => `${Math.round(x * 100)}%`;
  const lines = [
    `${s.driver}: ${plural(s.repeats, "repeat")} of ${plural(s.drives.matched, unit)}${s.heldout ? " (held out: aggregate only)" : ""}`,
    `passed ${rangeText(s.passed)} of ${s.drives.matched} · score ${rangeText(s.score, 1)}`,
    `pass rate ${pct(s.pass_rate.rate)} (95% interval ${pct(s.pass_rate.low)} to ${pct(s.pass_rate.high)} from ${plural(s.drives.matched, unit)})`,
    `${s.drives.always_passed} always passed · ${s.drives.always_failed} always failed · ${s.drives.varied} varied`,
  ];
  if (s.cost_usd?.max > 0) lines.push(`cost per repeat $${rangeText(s.cost_usd, 2)}`);
  if (s.drives.unmatched)
    lines.push(
      `${plural(s.drives.unmatched, unit)} not in every repeat ${s.drives.unmatched === 1 ? "is" : "are"} left out`,
    );
  if (s.differing_conditions.length) lines.push(`conditions differ: ${s.differing_conditions.join(", ")}`);
  if (s.repeats < 2) lines.push("one run has no spread: add repeats before trusting a difference");
  else if (s.all_identical) lines.push("every repeat played out identically");
  else if (s.identical_repeats.length)
    lines.push(`identical repeats: ${s.identical_repeats.map((pair) => pair.join(" = ")).join(", ")}`);
  return lines;
}

export function spreadText(s) {
  const lines = spreadLines(s);
  for (const drive of s.varied)
    lines.push(`  varied ${drive.id}: passed ${drive.passed} of ${drive.of} · ${reasonsText(drive.failures)}`);
  for (const drive of s.always_failed) lines.push(`  always failed ${drive.id}: ${reasonsText(drive.failures)}`);
  return `${lines.join("\n")}\n`;
}

// The spread as Markdown, for a validation record or a job summary.
export function spreadMarkdown(s) {
  const unit = s.kind === "arena" ? "Drive" : "Route";
  const out = [`## Repeat spread: ${markdownCell(s.driver)}`, ""];
  if (s.conditions.length) out.push(s.conditions.map(markdownCell).join(" · "), "");
  for (const line of spreadLines(s).slice(1)) out.push(`${markdownCell(line)}.`, "");
  out.push(
    markdownTable(
      ["Repeat", "Passed", "Score", "Cost"],
      s.runs.map((run) => [
        run.name,
        `${run.passed}/${run.drives}`,
        run.score,
        run.cost_usd > 0 ? `$${run.cost_usd.toFixed(2)}` : null,
      ]),
      { numeric: ["Passed", "Score", "Cost"] },
    ),
  );
  if (s.varied.length)
    out.push(
      "Verdict varied between repeats:",
      "",
      markdownTable(
        [unit, "Passed", "Failures"],
        s.varied.map((drive) => [drive.id, `${drive.passed} of ${drive.of}`, reasonsText(drive.failures)]),
        { numeric: ["Passed"] },
      ),
    );
  if (s.always_failed.length)
    out.push(
      "Failed every repeat:",
      "",
      markdownTable(
        [unit, "Failures"],
        s.always_failed.map((drive) => [drive.id, reasonsText(drive.failures)]),
      ),
    );
  return `${out.join("\n")}\n`;
}

// What --check and --max-score-range find wrong with a spread (an empty list passes). One run varies
// from nothing, so a check of it fails instead of passing by measuring nothing.
export function spreadIssues(s, { check = false, maxScoreRange = null } = {}) {
  const issues = [];
  if ((check || maxScoreRange !== null) && s.repeats < 2) issues.push("one run has no spread to check");
  if (check && s.drives.varied) issues.push(`${plural(s.drives.varied, "verdict")} varied between repeats`);
  if (maxScoreRange !== null && !s.score) issues.push("the reports record no scores");
  else if (maxScoreRange !== null && s.score.range > maxScoreRange)
    issues.push(`the score ranges over ${s.score.range} points: at most ${maxScoreRange} allowed`);
  return issues;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_spread.mjs [options] REPORT [REPORT...]",
  "  REPORT                 saved bench_node.mjs or arena_node.mjs --json reports of one driver (.json or",
  "                         .json.gz), a directory of them, or - for stdin",
  "  --markdown             print Markdown instead of plain lines",
  "  --json <path|->        save the spread as jev-run-spread/1 (- for stdout, .gz to compress)",
  "  --summary <path>       append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --by-driver            report every driver among the reports, one after another",
  "  --top <N>              list at most N drives per section (default: 10)",
  "  --check                exit 1 when any drive's verdict varied between repeats",
  "  --max-score-range <N>  exit 1 when the repeats' mean scores range over more than N points",
  "  --any-conditions       read reports made under other conditions together anyway",
  "  --help, -h             show this help",
].join("\n");
const VALUED = ["json", "summary", "top", "max-score-range"];

export function main(argv) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["markdown", "check", "any-conditions", "by-driver"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (!paths.length) throw new Error("Name at least one saved report. Use --help for usage.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  const top = wholeNumber("top", args.top, 10, { min: 1 });
  let maxScoreRange = null;
  if (args["max-score-range"] !== undefined) {
    maxScoreRange = Number(args["max-score-range"]);
    if (!/^\d+(?:\.\d+)?$/.test(args["max-score-range"]))
      throw new Error("--max-score-range needs a number of points.");
  }
  const entries = loadReports(paths);
  const groups = args["by-driver"] ? [...groupByDriver(entries).values()] : [entries];
  const spreads = groups.map((group) => repeatSpread(group, { anyConditions: Boolean(args["any-conditions"]), top }));
  if (args.json)
    writeJsonReport(args.json, args["by-driver"] ? { format: SPREAD_FORMAT, drivers: spreads } : spreads[0]);
  const markdown = spreads.map(spreadMarkdown).join("\n");
  if (args.summary) appendText(args.summary, markdown);
  if (args.json !== "-") process.stdout.write(args.markdown ? markdown : spreads.map(spreadText).join("\n"));
  const issues = spreads.flatMap((spread) => spreadIssues(spread, { check: Boolean(args.check), maxScoreRange }));
  for (const issue of issues) console.error(`run_spread: ${issue}.`);
  return issues.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
