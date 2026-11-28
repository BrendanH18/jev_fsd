// Markdown summaries of a finished Node benchmark or arena run, for a CI job summary
// (GITHUB_STEP_SUMMARY) or a pull request comment. Display only: nothing here enters a saved report.
import { appendFileSync } from "node:fs";
import { driverScores } from "../static/js/bench/scores.js";

// The rows a summary lists before pointing at the job log for the rest.
export const SUMMARY_ROWS = 50;

// One table cell or inline phrase: a single line, with HTML and Markdown table syntax escaped.
export function markdownCell(value) {
  return String(value)
    .replace(/[\r\n]+/g, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("|", "&#124;")
    .replace(/[`*_[\]\\]/g, (c) => `\\${c}`);
}

// How often each failure reason occurs over `results`, most frequent first, then by name.
export function failureCounts(results) {
  const counts = new Map();
  for (const result of results)
    for (const reason of new Set(result.failures || [])) counts.set(reason, (counts.get(reason) || 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : a > b ? 1 : 0));
}

function routeVerdict(result, drifted) {
  const parts = [];
  if (!result.pass) parts.push((result.failures || []).join(", ") || "failed");
  if (result.simulation_error) parts.push(`error: ${result.simulation_error}`);
  if (drifted) parts.push("did not replay as recorded");
  return parts.join("; ");
}

// `kind` names the unit (route or drive); `idOf` reads a result's ID; `drifted` lists replayed IDs that
// did not play out as recorded; `stopped` is a budget stop message.
export function runSummaryMarkdown({
  title,
  conditions = [],
  results,
  kind = "route",
  idOf = (result) => result.id,
  drifted = [],
  stopped,
  suiteVersion,
  notes = [],
  limit = SUMMARY_ROWS,
}) {
  if (!Array.isArray(results)) throw new Error("A run summary needs a results array.");
  const passed = results.filter((result) => result.pass).length;
  const scores = driverScores(results.filter((result) => !result.stopped));
  const late = new Set(drifted);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const headline = [
    `${passed} of ${plural(results.length, kind)} passed`,
    ...(scores.score === null || scores.score === undefined ? [] : [`score ${scores.score}`]),
    ...(suiteVersion ? [`suite ${suiteVersion}`] : []),
    ...(late.size ? [`${plural(late.size, kind)} did not replay as recorded`] : []),
  ].join(" · ");
  const flagged = results.filter((result) => !result.pass || result.simulation_error || late.has(idOf(result)));
  const reasons = failureCounts(results);
  const lines = [
    `## ${markdownCell(title)}`,
    "",
    ...(conditions.length ? [conditions.map(markdownCell).join(" · "), ""] : []),
    `${headline}.`,
    "",
  ];
  if (stopped) lines.push(`Stopped early: ${markdownCell(stopped)}.`, "");
  for (const note of notes) lines.push(`${markdownCell(note)}.`, "");
  if (reasons.length)
    lines.push(`Failures: ${reasons.map(([reason, n]) => `${markdownCell(reason)} (${n})`).join(", ")}.`, "");
  if (flagged.length) {
    const label = kind[0].toUpperCase() + kind.slice(1);
    lines.push(`| ${label} | Time | Verdict |`, "|---|---:|---|");
    for (const result of flagged.slice(0, limit))
      lines.push(
        `| ${markdownCell(idOf(result))} | ${Number.isFinite(result.time_s) ? `${result.time_s} s` : "—"} | ${markdownCell(routeVerdict(result, late.has(idOf(result))))} |`,
      );
    if (flagged.length > limit) lines.push("", `${flagged.length - limit} more are listed in the job log.`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

// The conditions line of a benchmark config: map, preset, weather and the nondefault options.
export function benchConditions(config) {
  return [
    config.map,
    config.features || "bare",
    config.weather || "dry",
    ...(config.heldout ? [`held-out seeds ${config.seeds.join(", ")}`] : [`seed ${config.seed}`]),
    ...(config.hour !== undefined ? [`hour ${config.hour}`] : []),
    ...(config.park ? ["parking"] : []),
    ...(config.without?.length ? [`without ${config.without.join(", ")}`] : []),
    ...(config.cover !== undefined ? [`covering row ${config.cover}`] : []),
    ...(config.track ? [`${config.track} track`] : []),
  ].map(String);
}

export function appendSummary(file, text) {
  try {
    appendFileSync(file, text);
  } catch (error) {
    throw new Error(`Cannot append the run summary to ${file}: ${error.message}`, { cause: error });
  }
}
