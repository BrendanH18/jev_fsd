// Reviewing a road test after it is marked (ui/road-test.js draws these on the examiner's sheet): the
// category to work on first and advice for it, the marks in the order they happened, repeats the
// sheet no longer marks, the sheet as CSV, your saved attempts at the test and what recurs in them,
// and how much of the route is left while it is driven. Pure functions of a sheet from
// lab/examiner.js `examine`; the verdict is only ever the examiner's (sheet.pass).
import { MAX_REPEAT, MINOR_TYPES } from "./examiner.js";

const finite = (value) => Number.isFinite(value) && value >= 0;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// The category with the most to fix: fails first, then demerits, in the sheet's own order on a tie.
// Null for a sheet with no mark.
export function weakestCategory(sheet) {
  if (!sheet?.available) return null;
  let worst = null;
  for (const c of sheet.categories) {
    if (!c.fails && !c.demerits) continue;
    if (!worst || c.fails > worst.fails || (c.fails === worst.fails && c.demerits > worst.demerits)) worst = c;
  }
  return worst;
}
export function weakestCategoryText(category) {
  if (!category) return null;
  const marks = [
    category.fails ? plural(category.fails, "fail") : null,
    category.demerits ? plural(category.demerits, "demerit") : null,
  ].filter(Boolean);
  return `Work on first: ${category.label} (${marks.join(", ")})`;
}

// One line of advice for each category of the examiner's sheet (lab/examiner-categories.js).
const ADVICE = {
  observation: "Check mirrors and the blind spot before you move sideways, and move off when the way is clear.",
  speed: "Read each limit sign and zone early, and brake gently before the turn rather than in it.",
  space: "Keep a two-second gap, more in the wet, and close in on nobody.",
  steering: "Hold the centre of your lane and follow the turn's line without swinging wide or cutting in.",
  right_of_way: "Signal every turn and lane change in good time, stop behind every line, and yield before you go.",
  parking: "Creep in slowly, straighten up, and finish close to the kerb without touching it.",
  other: "Keep the drive moving to the end of the route.",
};
export const categoryAdvice = (key) => (Object.hasOwn(ADVICE, key) ? ADVICE[key] : null);

// The marks that have a recorded moment, in the order they happened.
export function remarkTimeline(sheet) {
  if (!sheet?.available) return [];
  return sheet.categories
    .flatMap((c) =>
      c.remarks
        .filter((r) => finite(r.incident?.at_s))
        .map((r) => ({
          at_s: r.incident.at_s,
          at_m: finite(r.incident.at_m) ? r.incident.at_m : null,
          kind: r.kind,
          points: r.kind === "minor" ? r.points : null,
          remark: r.remark,
          category: c.label,
        })),
    )
    .sort((a, b) => a.at_s - b.at_s);
}
export const timelineLine = (entry) =>
  `${clock(entry.at_s)}${entry.at_m === null ? "" : ` · ${Math.round(entry.at_m)} m`} · ${
    entry.kind === "fail" ? "FAIL" : `−${entry.points}`
  } · ${entry.remark}`;

// Minor errors repeated more often than the sheet marks (lab/examiner.js MAX_REPEAT): how many more
// times each happened, from the report's recorded events.
export function unmarkedRepeats(sheet, report) {
  if (!sheet?.available || !Array.isArray(report?.incidents)) return [];
  const marked = new Map();
  for (const m of sheet.minors) if (!marked.has(m.key)) marked.set(m.key, m.remark);
  const counts = new Map();
  for (const i of report.incidents) {
    if (typeof i?.type !== "string" || !MINOR_TYPES.includes(i.type) || !marked.has(i.type)) continue;
    counts.set(i.type, (counts.get(i.type) ?? 0) + 1);
  }
  return [...counts]
    .filter(([, count]) => count > MAX_REPEAT)
    .map(([key, count]) => ({ key, remark: marked.get(key), extra: count - MAX_REPEAT }));
}
export function unmarkedRepeatsText(repeats) {
  if (!repeats.length) return null;
  const total = repeats.reduce((sum, r) => sum + r.extra, 0);
  return `${plural(total, "further repeat")} not marked (each error is marked at most ${MAX_REPEAT} times): ${repeats
    .map((r) => `${r.key.replaceAll("_", " ")} ×${r.extra}`)
    .join(", ")}.`;
}

// The sheet as CSV rows: one per fail or demerit, then the verdict.
export const SHEET_CSV_HEADERS = ["Category", "Mark", "Points", "Remark", "At s", "At m"];
export function sheetCsvRows(sheet) {
  if (!sheet?.available) return [];
  const rows = sheet.categories.flatMap((c) =>
    c.remarks.map((r) => [
      c.label,
      r.kind === "fail" ? "fail" : "demerit",
      r.kind === "fail" ? null : r.points,
      r.remark,
      finite(r.incident?.at_s) ? r.incident.at_s : null,
      finite(r.incident?.at_m) ? r.incident.at_m : null,
    ]),
  );
  rows.push([
    "Result",
    sheet.pass ? "pass" : "fail",
    sheet.demerits,
    `${sheet.max_demerits} demerits allowed`,
    null,
    null,
  ]);
  return rows;
}

// Your saved manual attempts at one test among the saved drive reports, newest first, each marked by
// `examine` (lab/examiner.js). Replay takeovers and modified setups are left out.
export function sheetHistory(test, reports, examine) {
  return reports
    .filter(
      (r) =>
        r?.driver === "manual" &&
        r.config?.challenge === test.id &&
        r.branched !== true &&
        r.modified !== true &&
        Number.isFinite(Date.parse(r.started_at)),
    )
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .map((report) => ({ report, sheet: examine(test, report) }))
    .filter((entry) => entry.sheet.available);
}
export function sheetHistoryText(history) {
  if (history.length < 2) return null;
  const shown = history.slice(0, 5);
  const trend = shown[0].sheet.demerits - shown.at(-1).sheet.demerits;
  return `Your last ${shown.length} saved attempts, newest first: ${shown
    .map(({ sheet }) => `${sheet.pass ? "Pass" : "Fail"} (${sheet.demerits})`)
    .join(", ")}${
    trend < 0
      ? `. ${plural(-trend, "demerit")} fewer than ${shown.length === 2 ? "the attempt before" : `${shown.length - 1} attempts ago`}`
      : ""
  }.`;
}

// The marks made on at least `min` of the given sheets: a minor error by its kind, a fail by its reason.
export function recurringRemarks(sheets, min = 2) {
  const seen = new Map();
  for (const sheet of sheets) {
    if (!sheet?.available) continue;
    const once = new Map();
    for (const f of sheet.fails) if (f.reason !== "demerits") once.set(`fail:${f.reason}`, f.remark);
    for (const m of sheet.minors) if (!once.has(`minor:${m.key}`)) once.set(`minor:${m.key}`, m.remark);
    for (const [key, remark] of once) {
      const entry = seen.get(key) ?? { key, remark, count: 0 };
      entry.count++;
      seen.set(key, entry);
    }
  }
  return [...seen.values()].filter((entry) => entry.count >= min).sort((a, b) => b.count - a.count);
}
export function recurringRemarksText(recurring, attempts) {
  if (!recurring.length) return null;
  return `Marked on more than one of your last ${attempts} saved attempts: ${recurring
    .slice(0, 4)
    .map((r) => `${r.remark} (${r.count})`)
    .join(" · ")}.`;
}

// How much of the test route is left, for the banner: "1.2 km to go", "350 m to go", rounded to 50 m
// under a kilometre; null within 50 m of the end or off the route.
export function routeRemainingText(length, s) {
  if (!finite(length) || !finite(s)) return null;
  const left = length - s;
  if (left < 50) return null;
  return left >= 1000 ? `${(left / 1000).toFixed(1)} km to go` : `${Math.round(left / 50) * 50} m to go`;
}
