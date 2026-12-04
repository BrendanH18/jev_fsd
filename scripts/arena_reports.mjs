// Selection, report and summary helpers for scripts/arena_node.mjs: everything here is a pure
// function of drive definitions or finished results, so it is checked without a server
// (scripts/test_k3_arena-replay_cli.mjs). Nothing here enters a drive or its saved result.
import { rng } from "../static/js/common.js";
import { csvText } from "../static/js/ui/export.js";
import { CUSTOM_SUITE } from "../static/js/bench/suite-version.js";
import { EVALUATION_SCHEMA, HISTORY_ENGINE_VERSION } from "../static/js/lab/history.js";
import { makeArenaPlan } from "../static/js/lab/arena-plan.js";

// "2/4": the second of four shards. Shards are 1-based and at most 64.
export function parseShard(text) {
  const match = /^([1-9]\d?)\/([1-9]\d?)$/.exec(String(text ?? ""));
  const index = Number(match?.[1]),
    count = Number(match?.[2]);
  if (!match || index > count || count > 64)
    throw new Error("--shard needs INDEX/COUNT, such as 2/4, with the index from 1 to the count (at most 64).");
  return { index, count };
}

// Every COUNT-th drive of the selection, starting at the INDEX-th, so the shards of one selection
// are disjoint, cover it, and each keeps the set's order.
export function shardSelection(drives, { index, count }) {
  return drives.filter((_, position) => position % count === index - 1);
}

// The run order: the set's own, reversed, or shuffled by a seed (the same seed, the same order).
export function orderDrives(drives, order = "set") {
  if (order === "set") return [...drives];
  if (order === "reverse") return [...drives].reverse();
  const match = /^shuffle:(\d{1,9})$/.exec(order);
  if (!match) throw new Error("--order needs set, reverse or shuffle:SEED (a whole number).");
  const random = rng(Number(match[1]));
  const out = [...drives];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// How many of the selected drives have each value of one field, most first, then by name.
export function groupCounts(drives, field) {
  const counts = new Map();
  for (const drive of drives) {
    const value = field(drive) ?? "(none)";
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([a, m], [b, n]) => n - m || String(a).localeCompare(String(b)));
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

// The known drive IDs closest to a mistyped one: those that contain it or it contains, then those
// within a third of its length in edits. At most three, nearest first.
export function suggestIds(unknown, ids) {
  const wanted = String(unknown).toLowerCase();
  return ids
    .map((id) => {
      const distance = editDistance(wanted, id.toLowerCase());
      const contained = wanted.length >= 4 && (id.includes(wanted) || wanted.includes(id));
      return { id, distance: contained ? Math.min(distance, 1) : distance };
    })
    .filter(({ distance }) => distance <= Math.max(2, Math.floor(wanted.length / 3)))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
    .slice(0, 3)
    .map(({ id }) => id);
}

export function unknownDriveMessage(unknown, ids, set) {
  const hints = unknown.map((id) => [id, suggestIds(id, ids)]).filter(([, near]) => near.length);
  return `No drive ${unknown.join(", ")} in ${set}.${hints.map(([id, near]) => ` Did you mean ${near.join(" or ")} for ${id}?`).join("")}`;
}

// One authored drive, as lines for a terminal: what it is, where, its conditions and the options
// that are on. `region` and `place` come from the caller (lab/practice.js), `flags` are the
// boolean options the definition sets to true.
export function explainDrive(drive, { region = null, place = null } = {}) {
  const flags = Object.keys(drive)
    .filter((key) => drive[key] === true)
    .sort();
  return [
    `${drive.id}: ${drive.title}`,
    drive.description ? `  ${drive.description}` : null,
    drive.lesson ? `  Lesson: ${drive.lesson}` : null,
    `  Map: ${drive.map}${place ? ` (${place}${region ? `, ${region}` : ""})` : ""}`,
    `  Conditions: ${drive.weather} · ${drive.time} · seed ${drive.seed} · version ${drive.version || 1} · limit ${drive.limit_s ?? 180} s`,
    `  Hazard: ${drive.hazard ?? "none"} · difficulty: ${drive.difficulty ?? "unrated"}${drive.roadTest ? " · road test" : ""}${drive.compound ? " · compound drive" : ""}`,
    flags.length ? `  Options on: ${flags.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// The sets --set accepts with their drive counts and maps.
export function setsOverview(sets) {
  return Object.entries(sets).map(([name, drives]) => ({
    set: name,
    drives: drives.length,
    maps: new Set(drives.map((drive) => drive.map)).size,
    parking: drives.filter((drive) => drive.park).length,
  }));
}

const LIST_HEADERS = ["id", "title", "map", "region", "weather", "hazard", "difficulty", "park"];
// --list as CSV, with the same columns as the JSON list (no byte-order mark: it is read by tools).
export function listCsv(rows) {
  return csvText(
    LIST_HEADERS,
    rows.map((row) => LIST_HEADERS.map((key) => (key === "park" ? (row.park ? "yes" : "no") : row[key]))),
  ).slice(1);
}

const verdict = (r) => (r.stopped ? "stopped" : r.simulation_error ? "error" : r.pass ? "pass" : "fail");

// One row per finished drive, for a spreadsheet: the verdict, what failed and the main measurements.
export const DRIVE_CSV_HEADERS = [
  "Drive",
  "Map",
  "Verdict",
  "Failures",
  "Arrived",
  "Time s",
  "Decisions",
  "Hard brakes",
  "Collisions",
  "Flagged choices",
  "Cost USD",
  "Score",
  "Replayed exactly",
];
export function driveCsv(results, scoreOf = () => null) {
  return csvText(
    DRIVE_CSV_HEADERS,
    results.map((r) => [
      r.challenge,
      r.map,
      verdict(r),
      (r.failures ?? []).join("; "),
      r.arrived ? "yes" : "no",
      r.time_s,
      r.decisions,
      r.hard_brakes,
      r.collisions,
      r.flagged_choices ?? null,
      r.cost_usd ?? 0,
      scoreOf(r),
      r.model_recording?.mode === "replay"
        ? r.model_recording.exact && r.model_recording.same_result !== false
          ? "yes"
          : "no"
        : null,
    ]),
  );
}

// (XML 1.0 forbids most control characters: they are dropped, then the markup characters escaped)
const xmlChar = (ch) => {
  const code = ch.codePointAt(0);
  return code === 9 || code === 10 || code === 13 || (code >= 32 && code !== 0xfffe && code !== 0xffff);
};
const xml = (value) =>
  Array.from(String(value ?? ""))
    .filter(xmlChar)
    .join("")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// A JUnit report: one test case per drive, failed when the drive failed or its replay drifted,
// skipped when it was stopped. CI systems read this format without a plugin of ours.
export function junitXml({ name, results, drifted = [] }) {
  const drift = new Set(drifted);
  const failed = results.filter((r) => !r.stopped && (!r.pass || drift.has(r.challenge))).length;
  const skipped = results.filter((r) => r.stopped).length;
  const seconds = (r) => ((Number.isFinite(r.wall_ms) ? r.wall_ms : 0) / 1000).toFixed(3);
  const cases = results.map((r) => {
    const open = `    <testcase classname="${xml(name)}" name="${xml(r.challenge)}" time="${seconds(r)}"`;
    if (r.stopped) return `${open}><skipped message="stopped before it finished"/></testcase>`;
    const reasons = [
      ...(r.pass ? [] : (r.failures ?? ["failed"])),
      ...(drift.has(r.challenge) ? ["did not replay as recorded"] : []),
    ];
    if (!reasons.length) return `${open}/>`;
    const detail = `arrived=${r.arrived} time_s=${r.time_s} decisions=${r.decisions}${r.simulation_error ? ` error=${r.simulation_error}` : ""}`;
    return `${open}><failure message="${xml(reasons.join(", "))}">${xml(detail)}</failure></testcase>`;
  });
  const total = results.reduce((sum, r) => sum + (Number.isFinite(r.wall_ms) ? r.wall_ms : 0), 0) / 1000;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<testsuites>",
    `  <testsuite name="${xml(name)}" tests="${results.length}" failures="${failed}" skipped="${skipped}" errors="0" time="${total.toFixed(3)}">`,
    ...cases,
    "  </testsuite>",
    "</testsuites>",
    "",
  ].join("\n");
}

// GitHub Actions workflow commands: an error for each failed drive, a warning for each replay that
// drifted. Property and message text is escaped as the runner requires.
export function annotationLines(results, drifted = [], title = "Arena") {
  const data = (text) => String(text).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  const property = (text) => data(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
  const lines = [];
  for (const r of results)
    if (!r.stopped && !r.pass)
      lines.push(
        `::error title=${property(`${title}: ${r.challenge} failed`)}::${data(`${(r.failures ?? []).join(", ") || "failed"} (arrived=${r.arrived}, t=${r.time_s} s)`)}`,
      );
  for (const id of drifted)
    lines.push(
      `::warning title=${property(`${title}: ${id} drifted`)}::${data("The replay differs from the recording.")}`,
    );
  return lines;
}

// "collision ×2 · red light": what failed across the run, most frequent first.
export function failureLine(results) {
  const counts = new Map();
  for (const r of results)
    if (!r.stopped && !r.pass)
      for (const failure of new Set(r.failures ?? [])) counts.set(failure, (counts.get(failure) ?? 0) + 1);
  return [...counts]
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
    .map(([failure, n]) => (n > 1 ? `${failure} ×${n}` : failure))
    .join(" · ");
}

// The drives that took the longest to compute, slowest first (wall time: never part of a result).
export function slowestDrives(results, count) {
  return results
    .filter((r) => Number.isFinite(r.wall_ms))
    .sort((a, b) => b.wall_ms - a.wall_ms)
    .slice(0, count)
    .map((r) => ({
      challenge: r.challenge,
      wall_s: Math.round(r.wall_ms) / 1000,
      sim_s: r.time_s,
      rate: r.wall_ms > 0 && Number.isFinite(r.time_s) ? Math.round((r.time_s * 10000) / r.wall_ms) / 10 : null,
    }));
}

// A browser Arena export (lab/history.js) of a Node run, so the arena page can import it, show its
// decision traces and compare it with evaluations run there. Results keep every field the evaluator
// returned; the engine label is the one the arena saves under, the suite label is "custom".
export function evaluationExport(results, { createdAt = new Date().toISOString(), planned = null, status } = {}) {
  if (!results.length) throw new Error("An evaluation export needs at least one finished drive.");
  const { mode, brain } = results[0],
    track = results[0].track ?? "guarded";
  const stopped = results.some((r) => r.stopped);
  const ids = planned ?? results.map((r) => r.challenge);
  return {
    schema: EVALUATION_SCHEMA,
    suite_version: CUSTOM_SUITE,
    challenge_version: Math.max(1, ...results.map((r) => r.version || 1)),
    created_at: createdAt,
    status: status ?? (stopped || ids.length !== results.length ? "stopped" : "complete"),
    plan: makeArenaPlan(ids, [brain], mode, track),
    results: results.map((r) => ({ ...r, engine_version: HISTORY_ENGINE_VERSION, suite_version: CUSTOM_SUITE })),
  };
}

// What a recording holds for each drive, without replaying it: its verdict and its answers.
export function tapeDriveRows(tape) {
  return Object.entries(tape.results).map(([id, result]) => {
    const queues = Object.values(tape.drives[id] ?? {});
    const answers = queues.flat();
    return {
      challenge: id,
      pass: result.pass,
      failures: result.failures ?? [],
      time_s: result.time_s ?? null,
      requests: queues.length,
      answers: answers.length,
      timeouts: answers.filter((a) => a.timeout).length,
      errors: answers.filter((a) => a.error && !a.timeout && !a.cancelled).length,
      cost_usd: result.cost_usd ?? 0,
    };
  });
}

// A --checkpoint file to resume from: the drives it finished and the drive to start at. Refuses a
// file that is not a checkpoint, one by another driver, set or track, and one with nothing left.
export function resumeState(checkpoint, { brain, set, track }) {
  const summary = checkpoint?.summary;
  if (!summary || !Array.isArray(checkpoint.results) || checkpoint.stopped !== "intermediate checkpoint")
    throw new Error("--resume needs a file written by --checkpoint.");
  const saved = { brain: summary.brain, set: summary.set, track: summary.track ?? "guarded" };
  const differs = Object.entries({ brain, set, track }).filter(([key, value]) => saved[key] !== value);
  if (differs.length)
    throw new Error(
      `The checkpoint was made by ${saved.brain} on ${saved.set} (${saved.track} track); this run differs in ${differs.map(([key]) => key).join(", ")}.`,
    );
  if (typeof summary.next !== "string" || !summary.next)
    throw new Error("The checkpoint finished its last drive: there is nothing to resume.");
  if (checkpoint.results.some((drive) => typeof drive?.challenge !== "string" || typeof drive.pass !== "boolean"))
    throw new Error("The checkpoint has a drive without an ID or a verdict.");
  return { next: summary.next, remaining: summary.remaining ?? null, carried: checkpoint.results };
}

// Why a run should start no further drive: too many failures, the wall-time limit or the cost cap.
// Null to go on. `elapsedS` is wall time since the first drive started.
export function stopReason(results, next, { maxFailures = null, wallLimit = null, maxCost = null, elapsedS = 0 }) {
  const failed = results.filter((r) => !r.pass).length;
  if (maxFailures !== null && failed >= maxFailures)
    return `stopped before ${next}: ${failed} drive${failed === 1 ? "" : "s"} failed (--max-failures ${maxFailures})`;
  // (the wall limit never stops a run before its first drive)
  if (wallLimit !== null && results.length && elapsedS >= wallLimit)
    return `stopped before ${next}: ${Math.round(elapsedS)} s of wall time used (--wall-limit ${wallLimit})`;
  const cost = results.reduce((sum, r) => sum + (r.cost_usd || 0), 0);
  if (maxCost !== null && cost >= maxCost)
    return `stopped before ${next}: $${cost.toFixed(4)} spent (--max-cost ${maxCost})`;
  return null;
}

// A positive number of dollars or seconds from the command line.
export function positiveNumber(name, value) {
  if (value === undefined) return null;
  const n = Number(value);
  if (!/^\d+(\.\d+)?$/.test(String(value)) || !(n > 0)) throw new Error(`--${name} needs a positive number.`);
  return n;
}
