// How much one driver's results spread over repeated saved runs (ROADMAP 7.5), offline: nothing is
// driven or replayed. Give it two or more reports of the same driver under the same conditions
// (bench_node.mjs or arena_node.mjs --json, plain or gzipped, or a directory of them):
//
//   node --experimental-default-type=module scripts/run_spread.mjs rep-1.json rep-2.json rep-3.json
//   node --experimental-default-type=module scripts/run_spread.mjs --markdown --min-repeats 3 repeats/
//   node --experimental-default-type=module scripts/run_spread.mjs --check a.json b.json
//
// It reports the passes and the score with their range, the pooled pass rate with its interval, the
// drives whose verdict varied between repeats (the ones a single run cannot be trusted on), the
// drives that failed every time, the failure reasons that recur, and, as separate numbers, the
// flagged choices per decision, audited violations, emergency brakes and fallbacks of each repeat.
// compare_repeats.mjs does the planned model comparison from recordings; this reads any reports.
import { decidedByTotals } from "../static/js/bench/metrics.js";
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { driverScores, driveScores } from "../static/js/bench/scores.js";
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
  splitCli,
  writeJsonReport,
} from "./run_groups.mjs";

export const SPREAD_FORMAT = "jev-run-spread/1";
// The audited violations a pass forbids, as the run summaries count them.
const VIOLATIONS = ["collisions", "red_lights", "stop_signs", "failed_to_yield"];
const sum = (results, field) => results.reduce((total, result) => total + (Number(result[field]) || 0), 0);
const round = (x, d = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// One repeat's own numbers, over `ids` (the drives every repeat holds).
function repeatRow(entry, ids) {
  const key = driveKey(entry.kind);
  const wanted = new Set(ids);
  const results = entry.report.results.filter((result) => wanted.has(key(result)));
  const decisions = sum(results, "decisions");
  const open = results.some((result) => result.flagged_choices !== undefined);
  const flagged = open ? sum(results, "flagged_choices") : null;
  const reasons = {};
  for (const result of results)
    for (const reason of new Set(result.failures || [])) reasons[reason] = (reasons[reason] || 0) + 1;
  const shares = decidedByTotals(results);
  return {
    name: entry.name,
    drives: results.length,
    passed: results.filter((result) => result.pass).length,
    score: driverScores(results).score,
    audited_violations: VIOLATIONS.reduce((total, field) => total + sum(results, field), 0),
    safety_brakes: sum(results, "safety_brakes"),
    fallbacks: sum(results, "fallbacks"),
    decisions,
    flagged_choices: flagged,
    flags_per_decision: flagged !== null && decisions ? round(flagged / decisions) : null,
    model_share: shares?.model_share ?? null,
    fallback_share: shares?.fallback_share ?? null,
    cost_usd: results.some((result) => result.cost_usd > 0) ? round(sum(results, "cost_usd"), 6) : null,
    tokens: results.some((result) => result.tokens > 0) ? sum(results, "tokens") : null,
    wall_s: entry.wall_s,
    failures: reasons,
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
    const scores = results.map((result) => driveScores(result).score);
    const reasons = {};
    for (const result of results)
      for (const reason of new Set(result.failures || [])) reasons[reason] = (reasons[reason] || 0) + 1;
    return {
      id,
      passed: results.filter((result) => result.pass).length,
      of: results.length,
      score: summaryStats(scores),
      failures: reasons,
    };
  });
  const varied = drives.filter((drive) => drive.passed > 0 && drive.passed < drive.of);
  const alwaysFailed = drives.filter((drive) => drive.passed === 0);

  // Failure reasons by how many repeats they occurred in: one that recurs in every repeat is a
  // finding, one seen once may be noise.
  const reasonRuns = new Map();
  for (const run of runs)
    for (const [reason, count] of Object.entries(run.failures)) {
      const row = reasonRuns.get(reason) ?? { reason, repeats: 0, drives: 0 };
      row.repeats++;
      row.drives += count;
      reasonRuns.set(reason, row);
    }
  const reasons = [...reasonRuns.values()]
    .map((row) => ({ ...row, every_repeat: row.repeats === runs.length }))
    .sort((a, b) => b.repeats - a.repeats || b.drives - a.drives || a.reason.localeCompare(b.reason));

  // Reports whose drives played out identically: expected of a deterministic driver, a sign of a
  // copied file for a model driver.
  const identical = [];
  for (let i = 0; i < entries.length; i++)
    for (let j = i + 1; j < entries.length; j++)
      if (entries[i].content === entries[j].content) identical.push([entries[i].name, entries[j].name]);

  const stat = (field) => summaryStats(runs.map((run) => run[field]));
  const widest = drives
    .filter((drive) => drive.score && drive.score.range > 0)
    .sort((a, b) => b.score.range - a.score.range || a.id.localeCompare(b.id))
    .slice(0, top)
    .map((drive) => ({ id: drive.id, min: drive.score.min, max: drive.score.max, range: drive.score.range }));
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
    pass_rate: wilsonInterval(
      runs.reduce((total, run) => total + run.passed, 0),
      runs.length * ids.length,
    ),
    // (ROADMAP 7.5: reported apart, never folded into one number)
    separate: {
      flags_per_decision: stat("flags_per_decision"),
      audited_violations: stat("audited_violations"),
      safety_brakes: stat("safety_brakes"),
      fallbacks: stat("fallbacks"),
    },
    cost_usd: stat("cost_usd"),
    tokens: stat("tokens"),
    wall_s: stat("wall_s"),
    identical_repeats: identical,
    all_identical: runs.length > 1 && identical.length === (runs.length * (runs.length - 1)) / 2,
    runs,
    varied: perDrive(
      varied
        .map(({ id, passed, of, failures }) => ({ id, passed, of, failures }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ),
    always_failed: perDrive(alwaysFailed.map(({ id, failures }) => ({ id, failures }))),
    widest_scores: heldout ? [] : widest,
    reasons,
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
  const lines = [
    `${s.driver}: ${plural(s.repeats, "repeat")} of ${plural(s.drives.matched, unit)}${s.heldout ? " (held out: aggregate only)" : ""}`,
    `passed ${rangeText(s.passed)} of ${s.drives.matched} · score ${rangeText(s.score, 1)}`,
    `pooled pass rate ${Math.round(s.pass_rate.rate * 100)}% (95% interval ${Math.round(s.pass_rate.low * 100)}% to ${Math.round(s.pass_rate.high * 100)}%)`,
    `${s.drives.always_passed} always passed · ${s.drives.always_failed} always failed · ${s.drives.varied} varied`,
    `audited violations ${rangeText(s.separate.audited_violations)} · emergency brakes ${rangeText(s.separate.safety_brakes)} · fallbacks ${rangeText(s.separate.fallbacks)}${
      s.separate.flags_per_decision
        ? ` · flagged choices per decision ${rangeText(s.separate.flags_per_decision, 4)}`
        : ""
    }`,
  ];
  if (s.cost_usd) lines.push(`cost per repeat $${rangeText(s.cost_usd, 2)}`);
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
    lines.push(
      `  varied ${drive.id}: passed ${drive.passed} of ${drive.of}${drive.failures ? ` · ${reasonsText(drive.failures)}` : ""}`,
    );
  for (const drive of s.always_failed) lines.push(`  always failed ${drive.id}: ${reasonsText(drive.failures)}`);
  for (const drive of s.widest_scores) lines.push(`  score range ${drive.id}: ${drive.min} to ${drive.max}`);
  for (const row of s.reasons)
    lines.push(
      `  reason ${row.reason}: ${plural(row.repeats, "repeat")} of ${s.repeats}, ${plural(row.drives, "drive")}`,
    );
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
      ["Repeat", "Passed", "Score", "Violations", "Emergency brakes", "Fallbacks", "Flags per decision", "Cost"],
      s.runs.map((run) => [
        run.name,
        `${run.passed}/${run.drives}`,
        run.score,
        run.audited_violations,
        run.safety_brakes,
        run.fallbacks,
        run.flags_per_decision,
        run.cost_usd === null ? null : `$${run.cost_usd.toFixed(2)}`,
      ]),
      { numeric: ["Passed", "Score", "Violations", "Emergency brakes", "Fallbacks", "Flags per decision", "Cost"] },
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
  if (s.widest_scores.length)
    out.push(
      "Widest score ranges:",
      "",
      markdownTable(
        [unit, "Lowest", "Highest", "Range"],
        s.widest_scores.map((drive) => [drive.id, drive.min, drive.max, drive.range]),
        { numeric: ["Lowest", "Highest", "Range"] },
      ),
    );
  if (s.reasons.length)
    out.push(
      "Failure reasons:",
      "",
      markdownTable(
        ["Reason", "Repeats", "Drives", "Recurs"],
        s.reasons.map((row) => [
          row.reason,
          `${row.repeats} of ${s.repeats}`,
          row.drives,
          row.every_repeat ? "every repeat" : "some",
        ]),
        { numeric: ["Drives"] },
      ),
    );
  return `${out.join("\n")}\n`;
}

// What each repeat did on one drive: its verdict, score, time and failures. Refused for held-out runs,
// whose routes are never looked at one by one (docs/rules-baseline.md).
export function driveHistory(entries, id) {
  if (entries.some((entry) => entry.heldout)) throw new Error("Held-out reports are aggregate only: drop --drive.");
  return entries.map((entry) => {
    const result = entry.report.results.find((row) => driveKey(entry.kind)(row) === id);
    if (!result) throw new Error(`${entry.name} has no drive ${id}.`);
    return {
      name: entry.name,
      pass: Boolean(result.pass),
      score: driveScores(result).score,
      time_s: result.time_s ?? null,
      failures: result.failures ?? [],
    };
  });
}

export function driveHistoryMarkdown(id, rows) {
  return `## ${markdownCell(id)} in each repeat\n\n${markdownTable(
    ["Repeat", "Result", "Score", "Time s", "Failures"],
    rows.map((row) => [row.name, row.pass ? "PASS" : "FAIL", row.score, row.time_s, row.failures.join(", ") || null]),
    { numeric: ["Score", "Time s"] },
  )}`;
}

// What --check and --max-score-range find wrong with a spread (an empty list passes).
export function spreadIssues(s, { check = false, maxScoreRange = null } = {}) {
  const issues = [];
  if (check && s.drives.varied) issues.push(`${plural(s.drives.varied, "verdict")} varied between repeats`);
  if (maxScoreRange !== null && s.score && s.score.range > maxScoreRange)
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
  "  --drive <id>           print what each repeat did on this route or challenge instead",
  "  --top <N>              list at most N drives per section (default: 10)",
  "  --min-repeats <N>      exit 2 unless at least N repeats were given (the count declared beforehand)",
  "  --check                exit 1 when any drive's verdict varied between repeats",
  "  --max-score-range <N>  exit 1 when the repeats' mean scores range over more than N points",
  "  --any-conditions       read reports made under other conditions together anyway",
  "  --help, -h             show this help",
].join("\n");
const VALUED = ["json", "summary", "top", "drive", "min-repeats", "max-score-range"];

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
  const minRepeats =
    args["min-repeats"] === undefined ? null : wholeNumber("min-repeats", args["min-repeats"], 0, { min: 1 });
  let maxScoreRange = null;
  if (args["max-score-range"] !== undefined) {
    maxScoreRange = Number(args["max-score-range"]);
    if (!/^\d+(?:\.\d+)?$/.test(args["max-score-range"]))
      throw new Error("--max-score-range needs a number of points.");
  }
  const entries = loadReports(paths);
  if (args.drive) {
    process.stdout.write(driveHistoryMarkdown(args.drive, driveHistory(entries, args.drive)));
    return 0;
  }
  const groups = args["by-driver"] ? [...groupByDriver(entries).values()] : [entries];
  const spreads = groups.map((group) => repeatSpread(group, { anyConditions: Boolean(args["any-conditions"]), top }));
  for (const spread of spreads)
    if (minRepeats !== null && spread.repeats < minRepeats)
      throw new Error(`${plural(spread.repeats, "repeat")} of ${spread.driver} given: ${minRepeats} were declared.`);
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
