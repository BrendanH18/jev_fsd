// More for the drive report and its history list (ui/drive-report.js), beside lab/drive-history.js:
// values that never print as NaN, your record on one drive, this attempt against your best, category
// changes, an event tally and CSV, verdict counts, an eligibility filter, importing exported reports
// and the list's keys. Pure functions of the saved reports, checked in Node.
const finite = (value) => Number.isFinite(value) && value >= 0;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const startedAt = (r) => {
  const t = Date.parse(r?.started_at);
  return Number.isFinite(t) ? t : null;
};
// Which drive a report repeats: the same challenge, or for a free drive the same map and title.
const driveOf = (r) => (r?.config?.challenge ? `challenge:${r.config.challenge}` : `free:${r?.map}|${r?.title}`);
// A report that stands for the drive as authored: not a replay takeover, not a modified setup.
const plain = (r) => !r?.branched && !r?.modified;

// A distance, a duration and a speed as the report shows them, with a dash for a missing value.
export const kmText = (metres) => (finite(metres) ? `${(metres / 1000).toFixed(2)} km` : "— km");
export const clockText = (seconds) =>
  finite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}` : "—";
export const peakText = (kmh) => (finite(kmh) ? `${kmh} km/h peak` : "— km/h peak");
// " · parked, 24 cm from the kerb", " · stuck partway in", or "" before any parking result.
export function parkingText(parking) {
  if (!parking || typeof parking.result !== "string" || parking.result === "not yet") return "";
  const kerb =
    parking.result === "parked" && finite(parking.kerb_m)
      ? `, ${Math.round(parking.kerb_m * 100)} cm from the kerb`
      : "";
  return ` · ${parking.result}${kerb}`;
}

// Whether two reports are of one drive: the saved copy of a report is a different object.
const sameReport = (a, b) =>
  a === b || (startedAt(a) !== null && startedAt(a) === startedAt(b) && a.title === b.title && a.driver === b.driver);
// The other saved attempts at the same drive by the same driver, as authored.
const sameDrive = (history, report) =>
  history.filter(
    (r) => !sameReport(r, report) && driveOf(r) === driveOf(report) && r.driver === report.driver && plain(r),
  );

// Your saved record on the drive of `report`: tries, passes (`verdictOf` is the challenge audit) and
// the best qualified score, counting this report. Null when it is the only saved try.
export function driveRecord(history, report, verdictOf = () => null) {
  const others = sameDrive(history, report);
  if (!others.length) return null;
  const all = [report, ...others];
  const scores = all.filter((r) => r.qualified && Number.isFinite(r.score)).map((r) => r.score);
  const judged = all.map(verdictOf).filter(Boolean);
  return {
    tries: all.length,
    passed: judged.length ? judged.filter((v) => v.pass).length : null,
    best: scores.length ? Math.max(...scores) : null,
  };
}
export function driveRecordText(record) {
  if (!record) return null;
  return [
    `Your saved drives of this one: ${record.tries}`,
    record.passed === null ? null : `${record.passed} passed`,
    record.best === null ? null : `best score ${record.best}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// This attempt against the best qualified score among your other saved attempts at the drive.
export function bestAttemptChange(history, report) {
  if (!report?.qualified || !Number.isFinite(report.score)) return null;
  const others = sameDrive(history, report).filter((r) => r.qualified && Number.isFinite(r.score));
  if (!others.length) return null;
  const best = others.reduce((a, b) => (b.score > a.score ? b : a));
  return { best, diff: report.score - best.score };
}
export function bestAttemptText(change) {
  if (!change) return null;
  if (change.diff > 0)
    return `Your best score of this drive so far, ${plural(change.diff, "point")} above your earlier best of ${change.best.score}.`;
  if (change.diff === 0) return `Level with your best score of this drive (${change.best.score}).`;
  return `${plural(-change.diff, "point")} off your best score of this drive (${change.best.score}).`;
}

// Your quickest passing attempt at the drive among the saved reports, this one included.
export function quickestClean(history, report, verdictOf = () => null) {
  const clean = [report, ...sameDrive(history, report)].filter(
    (r) => verdictOf(r)?.pass === true && finite(r.elapsed_s),
  );
  if (clean.length < 2) return null;
  const quickest = clean.reduce((a, b) => (b.elapsed_s < a.elapsed_s ? b : a));
  return { report: quickest, current: quickest === report, elapsed_s: quickest.elapsed_s };
}
export function quickestCleanText(quickest) {
  if (!quickest) return null;
  return quickest.current
    ? `Your quickest clean arrival of this drive (${clockText(quickest.elapsed_s)}).`
    : `Your quickest clean arrival of this drive is ${clockText(quickest.elapsed_s)}.`;
}

// How each coaching category moved since an earlier report: "Safety +12, Road rules −5".
const CATEGORY_NAMES = { safety: "Safety", legality: "Road rules", comfort: "Smoothness", control: "Control" };
export function categoryChanges(report, earlier) {
  if (!report?.categories || !earlier?.categories) return [];
  return Object.keys(CATEGORY_NAMES)
    .filter((key) => Number.isFinite(report.categories[key]) && Number.isFinite(earlier.categories[key]))
    .map((key) => ({ key, label: CATEGORY_NAMES[key], diff: report.categories[key] - earlier.categories[key] }))
    .filter((change) => change.diff !== 0);
}
export function categoryChangesText(changes) {
  if (!changes.length) return null;
  return `By category since your last try: ${changes
    .map((c) => `${c.label} ${c.diff > 0 ? "+" : "−"}${Math.abs(c.diff)}`)
    .join(", ")}.`;
}

// The recorded events counted by kind, the most frequent first.
export function incidentTally(report) {
  const counts = new Map();
  for (const i of Array.isArray(report?.incidents) ? report.incidents : []) {
    const type = typeof i?.type === "string" && i.type ? i.type : "other";
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts]
    .map(([type, count]) => ({ type, label: type.replaceAll("_", " "), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}
export const incidentTallyText = (tally) =>
  tally.length ? tally.map((t) => (t.count > 1 ? `${t.label} ×${t.count}` : t.label)).join(" · ") : null;

// The recorded events of one report as CSV rows.
export const INCIDENT_CSV_HEADERS = ["At s", "At m", "Type", "Message"];
export const incidentCsvRows = (report) =>
  (Array.isArray(report?.incidents) ? report.incidents : []).map((i) => [
    finite(i?.at_s) ? i.at_s : null,
    finite(i?.at_m) ? i.at_m : null,
    i?.type ?? null,
    i?.message ?? null,
  ]);

// The other saved drives of the same one, by any driver, newest first, and how a picker names them.
export const otherAttempts = (history, report) =>
  history
    .filter((r) => !sameReport(r, report) && driveOf(r) === driveOf(report))
    .sort((a, b) => (startedAt(b) ?? -Infinity) - (startedAt(a) ?? -Infinity));
export function attemptLabel(r) {
  const when = startedAt(r);
  return [
    when === null ? "Undated" : new Date(when).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }),
    r.driver === "manual" ? "you" : r.driver,
    r.branched ? "replay branch" : null,
    r.modified ? "modified" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Two reports of one drive, measurement by measurement. `change` is the first minus the second.
export function attemptRows(report, other, verdictOf = () => null) {
  const score = (r) => (r.qualified && Number.isFinite(r.score) ? r.score : null);
  const verdict = (r) => ((v) => (v ? (v.pass ? "Passed" : "Failed") : "—"))(verdictOf(r));
  const row = (label, value, show = String, digits = 0) => {
    const [mine, theirs] = [value(report), value(other)].map((v) => (Number.isFinite(v) ? v : null));
    const diff = mine === null || theirs === null ? null : Number((mine - theirs).toFixed(digits));
    return {
      label,
      mine: mine === null ? "—" : show(mine),
      theirs: theirs === null ? "—" : show(theirs),
      change: diff === null ? "" : diff === 0 ? "same" : `${diff > 0 ? "+" : "−"}${Math.abs(diff).toFixed(digits)}`,
    };
  };
  return [
    { label: "Challenge", mine: verdict(report), theirs: verdict(other), change: "" },
    row("Score", score),
    row(
      "Time (s)",
      (r) => r.elapsed_s,
      (v) => v.toFixed(1),
      1,
    ),
    row("Peak speed (km/h)", (r) => r.max_kmh),
    row("Events", (r) => (Array.isArray(r.incidents) ? r.incidents.length : null)),
    ...Object.entries(CATEGORY_NAMES).map(([key, label]) => row(label, (r) => r.categories?.[key])),
  ];
}

// How far and how long the drives shown went: "12.3 km in 1 h 2 min".
export function drivenText(history) {
  const total = (key) => history.reduce((sum, r) => sum + (finite(r[key]) ? r[key] : 0), 0);
  const minutes = Math.round(total("elapsed_s") / 60);
  const time = minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return history.length ? `${(total("distance_m") / 1000).toFixed(1)} km in ${time}` : "—";
}

// How many of the challenge drives shown passed and failed the challenge's own audit.
export function verdictCounts(history, verdictOf) {
  const counts = { pass: 0, fail: 0 };
  for (const r of history) {
    const v = verdictOf(r);
    if (v) counts[v.pass ? "pass" : "fail"]++;
  }
  return counts;
}
export const verdictCountsText = (counts) =>
  counts.pass + counts.fail ? `${counts.pass} passed, ${counts.fail} failed` : "—";

// The drives that count as your practice: `eligibleOf(report)` is `practiceEligible` with the
// report's challenge (false for a free drive).
export const filterByPractice = (history, practice, eligibleOf) =>
  !practice ? history : history.filter((r) => eligibleOf(r) === (practice === "counts"));

// How full the saved history is: it keeps the newest `limit` drives.
export function capacityText(count, limit) {
  if (count < limit) return `Your last ${limit} drives are kept on this device (${count} saved).`;
  return `All ${limit} places are in use: your next drive replaces the oldest. Export what you want to keep.`;
}

// Exported reports merged into the saved ones: those not already saved (by start time and title),
// newest first, cut to `limit`. `valid` keeps the reports this version can read.
export function mergeHistory(existing, imported, valid, limit) {
  const key = (r) => `${r.started_at}|${r.title}`;
  const seen = new Set(existing.map(key));
  const accepted = [];
  let duplicates = 0,
    unreadable = 0;
  for (const r of Array.isArray(imported) ? imported : []) {
    if (!r || typeof r !== "object" || startedAt(r) === null || !valid(r)) unreadable++;
    else if (seen.has(key(r))) duplicates++;
    else {
      seen.add(key(r));
      accepted.push(r);
    }
  }
  const merged = [...existing, ...accepted].sort((a, b) => (startedAt(b) ?? -Infinity) - (startedAt(a) ?? -Infinity));
  const kept = merged.slice(0, limit);
  const added = accepted.filter((r) => kept.includes(r)).length;
  return { reports: kept, added, duplicates, unreadable, dropped: merged.length - kept.length };
}
export function mergeHistoryText(result) {
  return [
    `Imported ${plural(result.added, "drive")}`,
    result.duplicates ? `${result.duplicates} already saved` : null,
    result.unreadable ? `${result.unreadable} could not be read` : null,
    result.dropped ? `${result.dropped} older than the saved limit left out` : null,
  ]
    .filter(Boolean)
    .join(" · ")
    .concat(". Practice progress is unchanged.");
}

// "Started 3 Dec 2026, 14:02" in the viewer's own format; null for a report without a readable start.
export function startedText(startedAtValue) {
  const t = Date.parse(startedAtValue);
  if (!Number.isFinite(t)) return null;
  return `Started ${new Date(t).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
}

// How many of the history list's filters are in use (the sort order is not one).
export const HISTORY_FILTER_KEYS = ["query", "type", "city", "driver", "verdict", "when", "practice"];
export const activeHistoryFilters = (state) => HISTORY_FILTER_KEYS.filter((key) => state?.[key]).length;

// The step an arrow key asks for in a report opened from the list: -1, 1 or 0. Keys typed in a
// field, or with a modifier, are left alone.
export function neighbourStep(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return 0;
  const target = event.target;
  if (target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName)) return 0;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
}

// The direction of the scores shown, oldest first, for the trend's accessible name: the mean of the
// later half against the earlier half.
export function trendWords(scores) {
  if (!Array.isArray(scores) || scores.length < 2) return null;
  const half = Math.floor(scores.length / 2);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  const change = mean(scores.slice(scores.length - half)) - mean(scores.slice(0, half));
  return change >= 2 ? "rising" : change <= -2 ? "falling" : "steady";
}
