// Your drive beside the published drivers' (ROADMAP Phase 8.1): what the drive report's comparison
// adds to its table (ui/versus.js draws it). Pure functions of the published results
// (data/results.json through lab/results.js) and one saved manual report. Verdicts are read from the
// published rows and from `challengeFailures`; nothing here re-derives one.
import { CUSTOM_SUITE, suiteVersion } from "../bench/suite-version.js";
import { driveScores } from "../bench/scores.js";
import { listWords } from "./drive-history.js";
import { driverDisplayName } from "./results.js";

export { listWords };

// The three drivers the comparison table always lists, in its order.
export const HEADLINE_DRIVERS = ["rules", "jev", "llm:claude-haiku-5-5"];

const finite = (value) => Number.isFinite(value);

// "1st", "2nd", "3rd", "4th", "11th".
export function ordinal(n) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

// The newest published drive of `config`'s challenge by `driver` on one track, with its run: the same
// match as lab/results.js `compatibleChallengeDrive` (authored version, pack and map fingerprint).
// `suite` is "challenges" (the guarded track) or "open".
export function publishedDrive(data, driver, config, suite = "challenges") {
  if (!config?.map_sha) return null;
  const track = suite === "open" ? "open" : "guarded";
  for (const run of data.rows) {
    if (
      run.suite !== suite ||
      run.driver !== driver ||
      (run.track ?? "guarded") !== track ||
      suiteVersion(run) === CUSTOM_SUITE ||
      !Array.isArray(run.drives)
    )
      continue;
    const drive = run.drives.find(
      (d) =>
        d.id === config.challenge &&
        d.map === config.map &&
        d.version === config.version &&
        d.pack === config.pack &&
        d.map_sha === config.map_sha,
    );
    if (drive) return { run, drive, failures: run.failed?.find((f) => f.id === drive.id)?.failures ?? [] };
  }
  return null;
}

// Every published driver with a matching guarded drive that the table does not already list, in the
// results' own driver order.
export function otherDrivers(data, config, listed = HEADLINE_DRIVERS) {
  return Object.keys(data.drivers ?? {})
    .filter((id) => !listed.includes(id))
    .map((id) => ({ id, label: driverDisplayName(data, id), match: publishedDrive(data, id, config) }))
    .filter((entry) => entry.match);
}
export function otherDriverText({ label, match }) {
  const time = finite(match.drive.time_s) ? ` in ${match.drive.time_s.toFixed(1)} s` : "";
  return match.drive.pass
    ? `${label} passed${time}`
    : `${label} failed${match.failures.length ? ` (${match.failures.join(", ")})` : ""}`;
}

// How a driver did on the same drive on the open track, where road-rule failures are flagged, not removed.
export function openTrackText(label, match) {
  if (!match) return null;
  const flagged = match.drive.flagged_choices;
  const flags =
    Number.isSafeInteger(flagged) && flagged > 0 ? ` with ${flagged} flagged choice${flagged === 1 ? "" : "s"}` : "";
  return match.drive.pass
    ? `${label} passed${flags}`
    : `${label} failed${match.failures.length ? ` (${match.failures.join(", ")})` : ""}${flags}`;
}

// When a published row was run and with which model version: "jev-1.14.0 · published 2026-11-11".
export function runNote(data, id, match) {
  if (!match) return null;
  const model = Object.hasOwn(data.drivers ?? {}, id) ? data.drivers[id]?.model : null;
  return [model, match.run.date ? `published ${match.run.date}` : null].filter(Boolean).join(" · ") || null;
}

// A difference in words: "3.2 s quicker than Jev", "4.0 points lower than Rules". `diff` is yours minus
// theirs; null for a difference that is not a number.
export function deltaWords(diff, kind, label) {
  if (!finite(diff)) return null;
  if (Math.abs(diff) < 0.05) return `level with ${label}`;
  const size = Math.abs(diff).toFixed(1);
  return kind === "time"
    ? `${size} s ${diff < 0 ? "quicker" : "slower"} than ${label}`
    : `${size} point${size === "1.0" ? "" : "s"} ${diff > 0 ? "higher" : "lower"} than ${label}`;
}

// Where your value stands among the measured ones, ties sharing the better place: `{ rank, of }`.
// `lowerBetter` for times. Null when you have no value or nobody else has one.
export function standing(yours, theirs, lowerBetter = false) {
  const values = theirs.filter(finite);
  if (!finite(yours) || !values.length) return null;
  const ahead = values.filter((v) => (lowerBetter ? v < yours - 1e-9 : v > yours + 1e-9)).length;
  return { rank: ahead + 1, of: values.length + 1 };
}
export function standingText(place, what) {
  if (!place) return null;
  return place.rank === 1
    ? `${what.best} of the ${place.of} ${what.among}`
    : `${ordinal(place.rank)} ${what.better} of the ${place.of} ${what.among}`;
}

// The published drivers that failed with a reason you also failed with.
export function sharedFailures(yourReasons, rows) {
  const mine = new Set(yourReasons ?? []);
  return rows
    .map((row) => ({ label: row.label, reasons: (row.failures ?? []).filter((reason) => mine.has(reason)) }))
    .filter((entry) => entry.reasons.length);
}
export const sharedFailureText = (shared) =>
  shared.length
    ? `Failed the same way: ${shared.map((s) => `${s.label} (${s.reasons.join(", ")})`).join(" · ")}.`
    : null;

// What the published verdicts say about the drive itself.
export function difficultyText(rows) {
  const measured = rows.filter((row) => typeof row.pass === "boolean");
  if (measured.length < 2) return null;
  const passed = measured.filter((row) => row.pass);
  if (passed.length === measured.length) return "Every published driver listed passed this drive.";
  if (!passed.length) return "No published driver listed passed this drive.";
  return `${listWords(passed.map((row) => row.label))} passed this drive; ${listWords(
    measured.filter((row) => !row.pass).map((row) => row.label),
  )} did not.`;
}

// Each measured duration as a share of the longest, for a row of bars.
export function durationBars(rows) {
  const timed = rows.filter((row) => finite(row.time_s) && row.time_s >= 0);
  const longest = Math.max(0, ...timed.map((row) => row.time_s));
  if (timed.length < 2 || !(longest > 0)) return [];
  return timed.map((row) => ({ label: row.label, time_s: row.time_s, share: row.time_s / longest, pass: row.pass }));
}

// The parts of the benchmark score (bench/scores.js): pace, comfort and margin out of 100, and progress.
export const SCORE_PARTS = { progress: "Progress", pace: "Pace", comfort: "Comfort", margin: "Margin" };
export function scoreParts(inputs) {
  if (!inputs) return null;
  const scores = driveScores(inputs);
  return {
    progress: Math.round(scores.progress * 100),
    pace: scores.pace,
    comfort: scores.comfort,
    margin: scores.margin,
  };
}

// The whole comparison as plain data. `you` is `{ pass, time_s, score, inputs, reasons, incidents }`
// from the report (pass null when the verdict is unavailable); `method` is the score method both
// sides must share for a score to be compared.
export function versusModel(data, config, you, method = null) {
  const row = (id) => {
    const match = publishedDrive(data, id, config);
    const inputs =
      match && method && match.drive.comparison_score_inputs?.method === method
        ? match.drive.comparison_score_inputs
        : null;
    return {
      id,
      label: driverDisplayName(data, id),
      matched: !!match,
      pass: match ? match.drive.pass : null,
      time_s: match && finite(match.drive.time_s) ? match.drive.time_s : null,
      score: inputs ? driveScores(inputs).score : null,
      parts: scoreParts(inputs),
      failures: match?.failures ?? [],
      note: runNote(data, id, match),
      open: publishedDrive(data, id, config, "open"),
    };
  };
  const rows = HEADLINE_DRIVERS.map(row);
  const others = otherDrivers(data, config);
  const yours = {
    id: "you",
    label: "You",
    matched: true,
    pass: you.pass,
    time_s: finite(you.time_s) ? you.time_s : null,
    score: finite(you.score) ? you.score : null,
    parts: you.inputs && method ? scoreParts(you.inputs) : null,
    failures: you.reasons ?? [],
  };
  const cleanTimes = rows.filter((r) => r.pass === true).map((r) => r.time_s);
  return {
    you: yours,
    rows,
    others,
    open: rows.filter((r) => r.open).map((r) => ({ id: r.id, label: r.label, text: openTrackText(r.label, r.open) })),
    timeStanding: yours.pass === true ? standing(yours.time_s, cleanTimes, true) : null,
    scoreStanding: standing(
      yours.score,
      rows.map((r) => r.score),
    ),
    shared: sharedFailures(yours.failures, rows),
    difficulty: difficultyText(rows),
    bars: durationBars([yours, ...rows]),
  };
}

export const timeStandingText = (place) =>
  standingText(place, { best: "Quickest", better: "quickest", among: "clean arrivals" });
export const scoreStandingText = (place) =>
  standingText(place, { best: "Highest benchmark score", better: "highest benchmark score", among: "measured" });

const verdictWord = (pass) => (pass === null ? "unavailable" : pass ? "pass" : "fail");
const cell = (value, digits = 1) => (finite(value) ? value.toFixed(digits) : "");

// The comparison as text, to paste into a note or message.
export function versusText(title, model) {
  const line = (r) =>
    `${r.label}: ${r.matched ? verdictWord(r.pass) : "no matching published drive"}${
      finite(r.time_s) ? `, ${r.time_s.toFixed(1)} s` : ""
    }${finite(r.score) ? `, score ${r.score.toFixed(1)}` : ""}${r.failures.length ? ` (${r.failures.join(", ")})` : ""}`;
  return [
    `${title}: your drive beside the published drivers`,
    line(model.you),
    ...model.rows.map(line),
    ...model.others.map((o) => `${otherDriverText(o)} (also published)`),
    ...(model.open.length ? [`Open track: ${model.open.map((o) => o.text).join(" · ")}`] : []),
    ...[timeStandingText(model.timeStanding), scoreStandingText(model.scoreStanding), model.difficulty]
      .filter(Boolean)
      .map((text) => (/[.]$/.test(text) ? text : `${text}.`)),
  ].join("\n");
}

// The comparison as CSV rows (ui/export.js downloadCsv).
export const VERSUS_CSV_HEADERS = [
  "Driver",
  "Track",
  "Verdict",
  "Duration s",
  "Benchmark score",
  "Failures",
  "Flagged choices",
  "Model",
  "Published",
];
export function versusCsvRows(data, model) {
  const modelOf = (id) => (Object.hasOwn(data.drivers ?? {}, id) ? (data.drivers[id]?.model ?? null) : null);
  const out = [
    [
      "You",
      "manual",
      verdictWord(model.you.pass),
      cell(model.you.time_s),
      cell(model.you.score),
      model.you.failures.join("; "),
      null,
      null,
      null,
    ],
  ];
  for (const r of model.rows) {
    if (!r.matched) {
      out.push([r.label, "guarded", "no matching published drive", null, null, null, null, modelOf(r.id), null]);
      continue;
    }
    const date = r.note?.match(/published (\S+)/)?.[1] ?? null;
    out.push([
      r.label,
      "guarded",
      verdictWord(r.pass),
      cell(r.time_s),
      cell(r.score),
      r.failures.join("; "),
      null,
      modelOf(r.id),
      date,
    ]);
    if (r.open)
      out.push([
        r.label,
        "open",
        verdictWord(r.open.drive.pass),
        cell(r.open.drive.time_s),
        null,
        r.open.failures.join("; "),
        Number.isSafeInteger(r.open.drive.flagged_choices) ? r.open.drive.flagged_choices : null,
        modelOf(r.id),
        r.open.run.date ?? null,
      ]);
  }
  for (const o of model.others)
    out.push([
      o.label,
      "guarded",
      verdictWord(o.match.drive.pass),
      cell(o.match.drive.time_s),
      null,
      o.match.failures.join("; "),
      null,
      modelOf(o.id),
      o.match.run.date ?? null,
    ]);
  return out;
}
