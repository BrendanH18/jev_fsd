// Markdown summaries of a finished benchmark or arena run, shared by the Node runners' --summary
// (scripts/run_summary.mjs, for a CI job summary or a pull request comment) and the /bench page's
// Markdown export. Display only: nothing here enters a saved report.
import { FEATURE_METRICS } from "../sim/features/index.js";
import { isHeldoutRun } from "./heldout.js";
import { decidedByText, decidedByTotals } from "./metrics.js";
import { partMeans, scoreDistribution } from "./score-display.js";
import { driverScores, driveScores } from "./scores.js";

// The rows a summary lists before pointing at the job log for the rest.
export const SUMMARY_ROWS = 50;
// The longest simulation error a table cell shows (a thrown step's message can be a stack trace).
export const ERROR_CHARS = 200;
// The passing drives the "lowest scores" table lists, and the passes a run needs before it has one.
export const LOWEST_ROWS = 5;
const LOWEST_MIN_PASSES = 3;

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

// A Markdown table: `headers` and rows of cells (null shows as a dash), `numeric` naming the columns
// to right-align.
export function markdownTable(headers, rows, { numeric = [] } = {}) {
  const cell = (value) => (value === null || value === undefined || value === "" ? "—" : markdownCell(value));
  return `${[
    `| ${headers.map(markdownCell).join(" | ")} |`,
    `|${headers.map((name) => (numeric.includes(name) ? "---:" : "---")).join("|")}|`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n")}\n`;
}

// How often each failure reason occurs over `results`, most frequent first, then by name.
export function failureCounts(results) {
  const counts = new Map();
  for (const result of results)
    for (const reason of new Set(result.failures || [])) counts.set(reason, (counts.get(reason) || 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || (a < b ? -1 : a > b ? 1 : 0));
}

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function routeVerdict(result, drifted) {
  const parts = [];
  if (!result.pass) parts.push((result.failures || []).join(", ") || "failed");
  if (result.simulation_error) parts.push(`error: ${clip(String(result.simulation_error), ERROR_CHARS)}`);
  if (drifted) parts.push("did not replay as recorded");
  return parts.join("; ");
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const sum = (results, key) => results.reduce((total, result) => total + (Number(result[key]) || 0), 0);

// "Scores: progress 100% · pace 41.5 · comfort 58.0 · margin 71.3 · lost 48.2 s/km", or null.
export function scoresLine(results) {
  const s = driverScores(results);
  if (!s.drives || s.score === null) return null;
  const pct = s.progress === null ? "–" : `${Math.round(s.progress * 100)}%`;
  return `Scores: progress ${pct} · pace ${s.pace} · comfort ${s.comfort} · margin ${s.margin} · lost ${s.time_lost_s_per_km ?? "–"} s/km`;
}

// One-line score distribution sparkbar and quartiles, or null when no drive is scored.
export function scoreDistributionLine(results) {
  const dist = scoreDistribution(results);
  return dist.quartiles ? `Score spread: ${dist.text}` : null;
}

// The lowest-scoring comfort or margin habit across a run, or null when unmeasured.
export function weakestHabitLine(results) {
  const [weakest] = partMeans(results);
  return weakest ? `Costliest habit: ${weakest.label} (${Math.round(weakest.mean * 100)}%)` : null;
}

// "Driven: 4.21 km · 1 collision (1 at fault) · 0.48 violations per km", from the drives' own fields.
export function totalsLine(results) {
  if (!results.length) return null;
  const km = sum(results, "distance_m") / 1000;
  const collisions = sum(results, "collisions");
  const violations =
    collisions + sum(results, "red_lights") + sum(results, "stop_signs") + sum(results, "failed_to_yield");
  return [
    `Driven: ${km.toFixed(2)} km`,
    `${plural(collisions, "collision")} (${sum(results, "at_fault")} at fault)`,
    km > 0 ? `${(violations / km).toFixed(2)} violations per km` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Who decided (model drivers only) and what the run cost, or nothing for Rules.
export function decisionLines(results) {
  const lines = [];
  const shares = decidedByText(decidedByTotals(results));
  if (shares) lines.push(`Decisions: ${sum(results, "decisions")} (${shares})`);
  const cost = sum(results, "cost_usd");
  if (cost > 0)
    lines.push(
      `Cost: $${cost.toFixed(4)} over ${plural(sum(results, "calls"), "call")} and ${sum(results, "tokens").toLocaleString("en-US")} tokens`,
    );
  return lines;
}

// "Feature counters: hump_hits 3 (2 routes), pothole_hits 1 (1 route)": the registered features' audit
// counters that are above zero over the run, with how many drives they came from (a feature that never
// met the car reports nothing, sim/features/index.js), or null.
export function featureCountersLine(results) {
  const parts = [];
  for (const name of [...new Set(FEATURE_METRICS.map((metric) => metric.name))].sort()) {
    // (counters only: a verdict such as `parked` is a boolean, not a count)
    const counted = results.filter((result) => typeof result[name] === "number" && result[name] > 0);
    if (!counted.length) continue;
    const total = Math.round(counted.reduce((a, result) => a + result[name], 0) * 10) / 10;
    parts.push(`${name} ${total} (${plural(counted.length, results[0]?.challenge !== undefined ? "drive" : "route")})`);
  }
  return parts.length ? `Feature counters: ${parts.join(", ")}` : null;
}

// "Flagged by check: red_light 3, rolled_stop 1": the open track's flagged choices by road-rule check
// over the run (brain/tracks.js), or null on the guarded track.
export function flaggedLine(results) {
  const by = new Map();
  for (const result of results)
    for (const [check, n] of Object.entries(result.flagged_by_check || {})) by.set(check, (by.get(check) || 0) + n);
  const parts = [...by].filter(([, n]) => n > 0).sort(([a, m], [b, n]) => n - m || a.localeCompare(b));
  return parts.length ? `Flagged by check: ${parts.map(([check, n]) => `${check} ${n}`).join(", ")}` : null;
}

// "Parking: 10 parked, 1 with no space, 1 not parked" for a run that parks at the destination.
export function parkingLine(results) {
  const parked = results.filter((result) => result.parked === true).length;
  const noSpace = results.filter((result) => result.no_space).length;
  const missed = results.filter((result) => result.parked === false && !result.no_space).length;
  if (!parked && !noSpace && !missed) return null;
  return `Parking: ${parked} parked, ${noSpace} with no space, ${missed} not parked`;
}

// "By map: kitsilano 20/20, toronto 5/6" when the drives span more than one map (arena runs).
export function mapsLine(results) {
  const maps = new Map();
  for (const result of results) {
    if (typeof result.map !== "string") return null;
    const [passed, total] = maps.get(result.map) || [0, 0];
    maps.set(result.map, [passed + (result.pass ? 1 : 0), total + 1]);
  }
  if (maps.size < 2) return null;
  return `By map: ${[...maps]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([map, [passed, total]]) => `${map} ${passed}/${total}`)
    .join(", ")}`;
}

// The passing drives with the lowest scores, the first place to look for a regression that has not
// yet failed a check (null with too few passes for a ranking to mean anything).
export function lowestScores(results, { idOf = (result) => result.id, limit = LOWEST_ROWS } = {}) {
  const passing = results.filter((result) => result.pass && !result.stopped);
  if (passing.length < LOWEST_MIN_PASSES) return null;
  return passing
    .map((result) => ({ id: idOf(result), ...driveScores(result) }))
    .filter((row) => row.score !== null)
    .sort((a, b) => a.score - b.score || String(a.id).localeCompare(String(b.id)))
    .slice(0, limit);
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
  const finished = results.filter((result) => !result.stopped);
  const scores = driverScores(finished);
  const late = new Set(drifted);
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
  for (const line of [
    scoresLine(finished),
    totalsLine(finished),
    featureCountersLine(finished),
    flaggedLine(finished),
    parkingLine(finished),
    mapsLine(finished),
    ...decisionLines(finished),
  ])
    if (line) lines.push(`${markdownCell(line)}.`, "");
  if (stopped) lines.push(`Stopped early: ${markdownCell(stopped)}.`, "");
  for (const note of notes) lines.push(`${markdownCell(note)}.`, "");
  if (reasons.length)
    lines.push(`Failures: ${reasons.map(([reason, n]) => `${markdownCell(reason)} (${n})`).join(", ")}.`, "");
  const label = kind[0].toUpperCase() + kind.slice(1);
  if (flagged.length) {
    lines.push(`| ${label} | Time | Verdict |`, "|---|---:|---|");
    for (const result of flagged.slice(0, limit))
      lines.push(
        `| ${markdownCell(idOf(result))} | ${Number.isFinite(result.time_s) ? `${result.time_s} s` : "—"} | ${markdownCell(routeVerdict(result, late.has(idOf(result))))} |`,
      );
    if (flagged.length > limit) lines.push("", `${flagged.length - limit} more are listed in the job log.`);
    lines.push("");
  }
  const lowest = lowestScores(results, { idOf });
  if (lowest?.length) {
    lines.push(
      `Lowest-scoring passes:`,
      "",
      `| ${label} | Score | Pace | Comfort | Margin |`,
      "|---|---:|---:|---:|---:|",
    );
    for (const row of lowest)
      lines.push(`| ${markdownCell(row.id)} | ${row.score} | ${row.pace} | ${row.comfort} | ${row.margin} |`);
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
    ...(config.npcs !== undefined && config.npcs !== 40 ? [`${config.npcs} traffic cars`] : []),
    ...(config.mode === "realtime" ? ["realtime clock"] : []),
  ].map(String);
}

// The title and conditions a saved report's summary opens with, for a report read back from disk:
// a benchmark run by its config, an arena run by its summary.
export function savedRunHeading(report) {
  if (report?.config && Array.isArray(report.results) && report.results.every((r) => typeof r?.id === "string")) {
    const config = report.config;
    return {
      title: `${config.heldout ? "Held-out benchmark" : "Benchmark"}: ${config.brain ?? "unknown driver"}`,
      conditions: benchConditions(config),
      kind: "route",
      idOf: (result) => result.id,
      notes: config.heldout
        ? ["Held-out routes: report them apart and never debug against them (docs/rules-baseline.md)"]
        : [],
    };
  }
  const summary = report?.summary;
  if (summary && Array.isArray(report.results) && report.results.every((r) => typeof r?.challenge === "string"))
    return {
      title: `Arena: ${summary.brain ?? "unknown driver"}`,
      conditions: [summary.set ?? "challenges", `${summary.track ?? "guarded"} track`],
      kind: "drive",
      idOf: (result) => result.challenge,
      notes: [],
    };
  return null;
}

// The Markdown summary of a saved report, as its runner would have written it.
// `notes` are added after the heading's own (the page adds its comparison with another run). A held-out
// run never gets the score breakdown (docs/rules-baseline.md).
export function savedRunMarkdown(report, { notes = [], scoreBreakdown = false } = {}) {
  const heading = savedRunHeading(report);
  if (!heading) throw new Error("Not a saved benchmark or arena report.");
  const finished = report.results.filter((result) => !result.stopped);
  const extra =
    scoreBreakdown && !isHeldoutRun(report)
      ? [scoreDistributionLine(finished), weakestHabitLine(finished)].filter(Boolean)
      : [];
  return runSummaryMarkdown({
    ...heading,
    notes: [...heading.notes, ...extra, ...notes],
    results: report.results,
    stopped:
      typeof report.stopped === "string" ? report.stopped : report.config?.stopped ? "stopped from the page" : null,
    suiteVersion: report.suite_version,
  });
}
