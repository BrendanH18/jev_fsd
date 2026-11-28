// The drive report's history list (ui/drive-report.js): which kind of drive each saved report is, how
// the list filters and sorts, and its CSV export. Pure functions of the saved reports, checked in Node.
const norm = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

// "road-test", "challenge" or "free". `byId` finds an authored drive (lab/challenges.js challengeById).
export function driveKind(report, byId) {
  const id = report?.config?.challenge;
  if (!id) return "free";
  return byId(id)?.roadTest ? "road-test" : "challenge";
}

export const HISTORY_SORTS = {
  newest: "Newest first",
  oldest: "Oldest first",
  score: "Best score",
  distance: "Longest distance",
};

const startedAt = (r) => {
  const t = Date.parse(r?.started_at);
  return Number.isFinite(t) ? t : null;
};

export function filterHistory(history, { query = "", type = "", city = "", driver = "" } = {}, byId = () => null) {
  const terms = norm(query).trim().split(/\s+/).filter(Boolean);
  return history.filter((r) => {
    const kind = driveKind(r, byId);
    // (road tests are challenges too: the "challenge" filter keeps both, "road-test" only them)
    if (type === "challenge" && kind === "free") return false;
    if (type === "road-test" && kind !== "road-test") return false;
    if (type === "free" && kind !== "free") return false;
    if (city && r.map !== city) return false;
    if (driver && r.driver !== driver) return false;
    if (!terms.length) return true;
    const hay = norm(`${r.title} ${r.map} ${r.driver} ${r.status}`);
    return terms.every((t) => hay.includes(t));
  });
}

// Missing values sort last; ties keep the saved (newest-first) order.
export function sortHistory(history, sort = "newest") {
  const key = {
    oldest: (r) => startedAt(r),
    score: (r) => (r.qualified && Number.isFinite(r.score) ? -r.score : null),
    distance: (r) => (Number.isFinite(r.distance_m) ? -r.distance_m : null),
  }[sort];
  if (!key) return [...history];
  return history
    .map((r, i) => [r, key(r), i])
    .sort(([, a, i], [, b, j]) => {
      if (a == null || b == null) return Number(a == null) - Number(b == null) || i - j;
      return a - b || i - j;
    })
    .map(([r]) => r);
}

export const HISTORY_CSV_HEADERS = [
  "Started",
  "Title",
  "Type",
  "Challenge ID",
  "Map",
  "Driver",
  "Status",
  "Score",
  "Grade",
  "Distance km",
  "Duration s",
  "Peak km/h",
  "Incidents",
  "Modified",
  "Replay branch",
];

export function historyCsvRows(history, byId = () => null) {
  return history.map((r) => [
    r.started_at ?? null,
    r.title ?? null,
    driveKind(r, byId),
    r.config?.challenge ?? null,
    r.map ?? null,
    r.driver ?? null,
    r.status ?? null,
    r.qualified && Number.isFinite(r.score) ? r.score : null,
    r.qualified ? (r.grade ?? null) : null,
    Number.isFinite(r.distance_m) ? (r.distance_m / 1000).toFixed(2) : null,
    Number.isFinite(r.elapsed_s) ? r.elapsed_s.toFixed(1) : null,
    Number.isFinite(r.max_kmh) ? r.max_kmh : null,
    Array.isArray(r.incidents) ? r.incidents.length : null,
    r.modified ? "yes" : "no",
    r.branched ? "yes" : "no",
  ]);
}

// The headline above the same-drive comparison: your verdict and how many published drivers passed.
export function comparisonHeadline(yours, theirs) {
  const measured = theirs.filter((t) => typeof t.pass === "boolean");
  const passed = measured.filter((t) => t.pass).length;
  const you = yours === null ? "Your verdict is unavailable" : yours ? "You passed" : "You did not pass";
  if (!measured.length) return `${you}. No published driver has this drive yet.`;
  const beat = yours === true ? measured.filter((t) => !t.pass).map((t) => t.label) : [];
  return `${you}. ${passed} of ${measured.length} published driver${measured.length === 1 ? "" : "s"} passed${beat.length ? `; you passed where ${beat.join(" and ")} did not` : ""}.`;
}
