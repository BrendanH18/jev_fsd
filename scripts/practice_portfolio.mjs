// Make a shareable portfolio or rebuild private browser progress from a native drive export.
import { challengeById } from "../static/js/lab/challenges.js";
import { examine } from "../static/js/lab/examiner.js";
import {
  challengeFailures,
  exportPracticeBackup,
  practiceEligible,
  savePractice,
  saveRoadTest,
} from "../static/js/lab/practice.js";
import { SCORE_VERSION } from "../static/js/sim/drive-score.js";
import { checkFiles, commaList, isMain, parseOptions, readJson, wholeNumber, writeArtifact } from "./cli_tools.mjs";

const FORMAT = "jev-practice-portfolio/1";
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const GOAL_NAMES = {
  attempts: "Eligible attempts",
  days: "Practice days",
  clean: "Clean challenges",
  passed: "Passed road tests",
};

function knownDrive(id) {
  const drive = challengeById(id);
  if (!drive) throw new Error(`Unknown authored drive: ${id}.`);
  return drive;
}

function parseDay(option, value) {
  if (value === undefined) return null;
  const midnight = Date.parse(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== value
  )
    throw new Error(`--${option} must be a calendar day in YYYY-MM-DD form.`);
  return value;
}

export function parseGoals(value) {
  const seen = new Set();
  return (commaList("goal", value) ?? []).map((token) => {
    const [id, measure, count, extra] = token.split(":");
    if (!id || !Object.hasOwn(GOAL_NAMES, measure) || extra !== undefined)
      throw new Error(
        `Invalid goal "${token}". Use DRIVE:attempts|days|clean|passed[:COUNT] (or all instead of DRIVE).`,
      );
    const drive = id === "all" ? null : knownDrive(id);
    if (drive?.roadTest && measure === "clean") throw new Error(`Use "passed" to set a pass goal for ${drive.id}.`);
    if (drive && !drive.roadTest && measure === "passed")
      throw new Error(`Use "clean" to set a clean-drive goal for ${drive.id}.`);
    const key = `${id}:${measure}`;
    if (seen.has(key)) throw new Error(`Set only one target for ${key}.`);
    seen.add(key);
    return { drive: drive?.id ?? null, measure, target: wholeNumber("goal count", count, 1, { min: 1 }) };
  });
}

function selectedAttempts(data, { drives, since, until }) {
  const history = Array.isArray(data) ? data : [data];
  const attempts = [];
  const dedup = new Set();
  for (const [index, report] of history.entries()) {
    if (!report || report.model_version !== SCORE_VERSION || typeof report.status !== "string")
      throw new Error(`Entry ${index + 1} is not a Drive Report (coaching format ${SCORE_VERSION}).`);
    const drive = challengeById(report.config?.challenge);
    if (
      !drive ||
      (drives && !drives.includes(drive.id)) ||
      report.map !== drive.map ||
      !practiceEligible(drive, report)
    )
      continue;
    const time = Date.parse(report.started_at);
    const calendar = new Date(time).toISOString().slice(0, 10);
    if ((since && calendar < since) || (until && calendar > until)) continue;
    // The browser's saved progress counts one attempt per authored drive and start time.
    const key = `${drive.id}:${time}`;
    if (dedup.has(key)) continue;
    dedup.add(key);
    const examiner = drive.roadTest ? examine(drive, report) : null;
    const outcome = examiner
      ? examiner.pass
        ? "passed"
        : "attempted"
      : challengeFailures(drive, report).length
        ? "attempted"
        : "clean";
    attempts.push({ drive, report, time, calendar, examiner, outcome });
  }
  return attempts.sort((a, b) => a.time - b.time);
}

function buildBackup(attempts) {
  const stored = new Map();
  const storage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
  for (const { drive, report, examiner } of attempts) {
    if (examiner) saveRoadTest(drive, report, examiner, storage);
    else savePractice(drive, report, storage);
  }
  return exportPracticeBackup(storage);
}

function goalStatus({ drive, measure, target }, attempts) {
  const matching = drive === null ? attempts : attempts.filter((attempt) => attempt.drive.id === drive);
  let evidence = matching;
  if (measure === "days")
    evidence = [...Map.groupBy(matching, (attempt) => attempt.calendar).values()].map(([first]) => first);
  else if (measure !== "attempts") evidence = matching.filter((attempt) => attempt.outcome === measure);
  return {
    drive,
    measure,
    target,
    observed: evidence.length,
    remaining: Math.max(0, target - evidence.length),
    reached_on: evidence[target - 1]?.number ?? null,
  };
}

const publicKind = (drive) => (drive.roadTest ? "road-test" : drive.compound ? "compound" : "challenge");

export function createPracticePortfolio(
  data,
  { drives = null, since = null, until = null, goals = [], months = false, scores = false, backup = false } = {},
) {
  const attempts = selectedAttempts(data, { drives, since, until });
  if (backup) return buildBackup(attempts);
  const evidence = attempts.map((attempt, i) => ({ ...attempt, number: i + 1 }));
  const perDrive = Map.groupBy(evidence, (attempt) => attempt.drive.id);
  const progress = Array.from(perDrive, ([id, rows]) => ({
    drive: id,
    title: rows[0].drive.title,
    kind: publicKind(rows[0].drive),
    attempts: rows.length,
    days: new Set(rows.map((row) => row.calendar)).size,
    successful: rows.filter(({ outcome }) => outcome !== "attempted").length,
    first_success: rows.find(({ outcome }) => outcome !== "attempted")?.number ?? null,
  }));
  const timeline = Array.from(
    Map.groupBy(evidence, (attempt) => attempt.calendar),
    ([date, rows], i) => ({
      day: i + 1,
      ...(months && { month: date.slice(0, 7) }),
      attempts: rows.map(({ drive, report, number, examiner, outcome }) => ({
        number,
        drive: drive.id,
        kind: publicKind(drive),
        outcome,
        ...(scores && {
          coaching_score:
            report.qualified === true && Number.isFinite(report.score) && report.score >= 0 && report.score <= 100
              ? Math.round(report.score)
              : null,
          examiner_demerits: examiner?.demerits ?? null,
        }),
      })),
    }),
  );
  return {
    format: FORMAT,
    attempts: attempts.length,
    days: timeline.length,
    drives: progress,
    goals: goals.map((goal) => goalStatus(goal, evidence)),
    timeline,
  };
}

const OUTCOME = { attempted: "Attempted", clean: "Clean completion", passed: "Passed road test" };

export function portfolioMarkdown(portfolio) {
  const lines = [
    "# Driving practice portfolio",
    "",
    `${portfolio.attempts} eligible attempts on ${portfolio.days} practice days.`,
    "",
  ];
  if (portfolio.goals.length) {
    lines.push("## Goals", "");
    for (const goal of portfolio.goals) {
      const title = goal.drive === null ? "All selected drives" : knownDrive(goal.drive).title;
      const milestone =
        goal.reached_on === null ? `${goal.remaining} remaining` : `reached on attempt ${goal.reached_on}`;
      lines.push(`- ${title} · ${GOAL_NAMES[goal.measure]} · ${goal.observed}/${goal.target} · ${milestone}`);
    }
    lines.push("");
  }
  if (portfolio.timeline.length) {
    lines.push("## Timeline", "");
    const labels = new Map(portfolio.drives.map(({ drive, title }) => [drive, title]));
    for (const { day, month, attempts } of portfolio.timeline) {
      lines.push(`### Practice day ${day}${month ? ` · ${month}` : ""}`, "");
      for (const attempt of attempts) {
        const values = [
          `${attempt.number}. ${labels.get(attempt.drive)}`,
          OUTCOME[attempt.outcome],
          ...(attempt.coaching_score == null ? [] : [`Coaching score ${attempt.coaching_score}/100`]),
          ...(attempt.examiner_demerits == null ? [] : [`${attempt.examiner_demerits} examiner demerits`]),
        ];
        lines.push(values.join(" · "));
      }
      lines.push("");
    }
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

const USAGE = `Usage: node --experimental-default-type=module scripts/practice_portfolio.mjs --history FILE [options]

  --history FILE    Browser Drive Report or Drive History export (.json or .json.gz)
  --drive IDS       Keep only these authored drives, separated by commas
  --since DAY       Keep attempts on or after this UTC calendar day (YYYY-MM-DD)
  --until DAY       Keep attempts on or before this UTC calendar day (YYYY-MM-DD)
  --goal GOALS      Comma-separated DRIVE:attempts|days|clean|passed[:COUNT] goals
                    Use all in place of DRIVE for the selected history
  --months          Include calendar months in a shareable portfolio
  --scores          Include coaching scores and road-test demerits
  --format FORMAT   markdown (default), json, or private backup
  --output FILE     Save the report atomically, or print to standard output

The portfolio defaults to ordinal practice days. Backup mode preserves dates in
the app's import format and rebuilds its progress from the selected history.
`;

if (isMain(import.meta.url)) {
  try {
    const { args, help } = parseOptions(
      process.argv.slice(2),
      ["history", "drive", "since", "until", "goal", "format", "output"],
      ["months", "scores"],
    );
    if (help) console.log(USAGE.trimEnd());
    else {
      if (!args.history) throw new Error("--history needs a Drive Report or Drive History export.");
      const format = args.format ?? "markdown";
      if (!["markdown", "json", "backup"].includes(format)) throw new Error("Choose markdown, json, or backup format.");
      const backup = format === "backup";
      if (backup && (args.goal !== undefined || args.months || args.scores))
        throw new Error("--goal, --months and --scores only apply to a shareable portfolio.");
      const since = parseDay("since", args.since);
      const until = parseDay("until", args.until);
      if (since && until && since > until) throw new Error("--since must be on or before --until.");
      const drives = commaList("drive", args.drive);
      for (const id of drives ?? []) knownDrive(id);
      const goals = parseGoals(args.goal);
      checkFiles({ history: args.history }, { output: args.output });
      const result = createPracticePortfolio(readJson(args.history, { maxBytes: MAX_INPUT_BYTES }), {
        drives,
        since,
        until,
        goals,
        months: args.months,
        scores: args.scores,
        backup,
      });
      const output = format === "markdown" ? portfolioMarkdown(result) : `${JSON.stringify(result, null, 2)}\n`;
      if (args.output) writeArtifact(args.output, output, { gzip: args.output.endsWith(".gz") });
      else process.stdout.write(output);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
