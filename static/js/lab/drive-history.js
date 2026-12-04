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
  lowest: "Lowest score",
  events: "Most events",
  distance: "Longest distance",
  quickest: "Shortest time",
  title: "Drive name",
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
    const hay = norm(
      `${r.title} ${r.map} ${r.driver} ${r.status} ${r.config?.challenge ?? ""} ${r.config?.challenge?.replaceAll("-", " ") ?? ""} ${r.qualified && r.grade ? `grade ${r.grade}` : ""}`,
    );
    return terms.every((t) => hay.includes(t));
  });
}

// Missing values sort last; ties keep the saved (newest-first) order.
export function sortHistory(history, sort = "newest") {
  const key = {
    oldest: (r) => startedAt(r),
    score: (r) => (r.qualified && Number.isFinite(r.score) ? -r.score : null),
    lowest: (r) => (r.qualified && Number.isFinite(r.score) ? r.score : null),
    events: (r) => (Array.isArray(r.incidents) ? -r.incidents.length : null),
    distance: (r) => (Number.isFinite(r.distance_m) ? -r.distance_m : null),
    quickest: (r) => (Number.isFinite(r.elapsed_s) ? r.elapsed_s : null),
  }[sort];
  // (by name, then newest first within a drive, so repeats of one drive sit together)
  if (sort === "title")
    return history
      .map((r, i) => [r, i])
      .sort(([a, i], [b, j]) => String(a.title ?? "").localeCompare(String(b.title ?? "")) || i - j)
      .map(([r]) => r);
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
  "Verdict",
];

// `verdictOf` (historyVerdict with the challenge audit) fills the last column; without it, it is empty.
export function historyCsvRows(history, byId = () => null, verdictOf = () => null) {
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
    ((v) => (v ? (v.pass ? "pass" : `fail: ${v.failures.join("; ")}`) : null))(verdictOf(r)),
  ]);
}

// "A", "A and B", "A, B and C".
export function listWords(items) {
  const list = items.filter(Boolean);
  if (list.length < 3) return list.join(" and ");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

// The headline above the same-drive comparison: your verdict and how many published drivers passed.
export function comparisonHeadline(yours, theirs) {
  const measured = theirs.filter((t) => typeof t.pass === "boolean");
  const passed = measured.filter((t) => t.pass).length;
  const you = yours === null ? "Your verdict is unavailable" : yours ? "You passed" : "You did not pass";
  if (!measured.length) return `${you}. No published driver has this drive yet.`;
  const beat = yours === true ? measured.filter((t) => !t.pass).map((t) => t.label) : [];
  return `${you}. ${passed} of ${measured.length} published driver${measured.length === 1 ? "" : "s"} passed${beat.length ? `; you passed where ${listWords(beat)} did not` : ""}.`;
}

// ---- Second-thousand batch (lab-arena): verdicts, personal bests, last tries, day groups and trends ----

// The verdict of a saved challenge drive from the challenge's own audit (lab/practice.js
// challengeFailures, passed in): "pass", "fail" or null for a free drive or an older report.
export function historyVerdict(report, byId, failuresOf) {
  const challenge = report?.config?.challenge ? byId(report.config.challenge) : null;
  if (!challenge) return null;
  const failed = failuresOf(challenge, report);
  if (!Array.isArray(failed)) return null;
  return failed.length ? { pass: false, failures: failed } : { pass: true, failures: [] };
}
export const verdictText = (v) => (!v ? null : v.pass ? "Passed" : `Failed: ${v.failures.join(", ")}`);

// The drive history narrowed by verdict ("pass" or "fail"), after filterHistory.
export function filterByVerdict(history, verdict, verdictOf) {
  if (!verdict) return history;
  return history.filter((r) => {
    const v = verdictOf(r);
    return v && (verdict === "pass" ? v.pass : !v.pass);
  });
}

// Which drive a report repeats: the same challenge, or for a free drive the same map and title.
const driveOf = (r) => (r?.config?.challenge ? `challenge:${r.config.challenge}` : `free:${r?.map}|${r?.title}`);

// The best qualified score of each drive, as the set of reports holding it (the earliest on a tie).
export function personalBests(saved) {
  const best = new Map();
  // (a replay takeover or a modified setup cannot hold the best of the drive as authored)
  const history = saved.filter((r) => !r.branched && !r.modified);
  for (const r of history) {
    if (!r.qualified || !Number.isFinite(r.score)) continue;
    const key = driveOf(r),
      held = best.get(key);
    const earlier = held && Date.parse(r.started_at) < Date.parse(held.started_at);
    if (!held || r.score > held.score || (r.score === held.score && earlier)) best.set(key, r);
  }
  // (a personal best needs something to beat: a drive saved only once is not marked)
  const counts = new Map();
  for (const r of history) counts.set(driveOf(r), (counts.get(driveOf(r)) ?? 0) + 1);
  return new Set([...best].filter(([key]) => counts.get(key) > 1).map(([, r]) => r));
}

// The latest earlier attempt at the same drive by the same driver, and the changes since it.
export function previousAttempt(history, report) {
  const at = Date.parse(report?.started_at);
  if (!Number.isFinite(at)) return null;
  const key = driveOf(report);
  // (a replay takeover or a modified setup is a different drive: like is compared with like)
  const like = (r) => !!r.branched === !!report.branched && !!r.modified === !!report.modified;
  const earlier = history
    .filter((r) => r !== report && driveOf(r) === key && r.driver === report.driver && like(r))
    .filter((r) => Date.parse(r.started_at) < at)
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))[0];
  if (!earlier) return null;
  const both = (k) => Number.isFinite(report[k]) && Number.isFinite(earlier[k]);
  return {
    report: earlier,
    score: report.qualified && earlier.qualified && both("score") ? report.score - earlier.score : null,
    elapsed_s: both("elapsed_s") ? report.elapsed_s - earlier.elapsed_s : null,
    incidents:
      Array.isArray(report.incidents) && Array.isArray(earlier.incidents)
        ? report.incidents.length - earlier.incidents.length
        : null,
  };
}
export function previousAttemptText(change) {
  if (!change) return null;
  const parts = [];
  if (change.score != null)
    parts.push(
      change.score === 0
        ? "the same score"
        : `${Math.abs(change.score)} point${Math.abs(change.score) === 1 ? "" : "s"} ${change.score > 0 ? "higher" : "lower"}`,
    );
  if (change.elapsed_s != null && Math.abs(change.elapsed_s) >= 0.1)
    parts.push(`${Math.abs(change.elapsed_s).toFixed(1)} s ${change.elapsed_s < 0 ? "quicker" : "slower"}`);
  if (change.incidents != null && change.incidents !== 0)
    parts.push(
      `${Math.abs(change.incidents)} ${change.incidents < 0 ? "fewer" : "more"} event${Math.abs(change.incidents) === 1 ? "" : "s"}`,
    );
  const when = new Date(change.report.started_at).toLocaleDateString();
  return parts.length ? `Since your last try (${when}): ${parts.join(", ")}.` : `Much as your last try (${when}).`;
}

// The history split under day headings: "Today", "Yesterday", or the date, in list order.
export function dayGroups(history, now = Date.now()) {
  const day = (t) => {
    const d = new Date(t);
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
  };
  const today = day(now);
  const groups = [];
  for (const r of history) {
    const t = Date.parse(r.started_at);
    const label = !Number.isFinite(t)
      ? "Undated"
      : day(t) === today
        ? "Today"
        : day(t) === today - 1
          ? "Yesterday"
          : new Date(t).toLocaleDateString([], { dateStyle: "medium" });
    if (groups.at(-1)?.label !== label) groups.push({ label, drives: [] });
    groups.at(-1).drives.push(r);
  }
  return groups;
}

// The polyline of qualified scores, oldest first, scaled into a w × h box (0 at the bottom, 100 at
// the top). Null with fewer than two scores.
export function scoreTrend(history, w = 120, h = 28) {
  const scores = history
    .filter((r) => r.qualified && Number.isFinite(r.score) && Number.isFinite(Date.parse(r.started_at)))
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
    .map((r) => Math.max(0, Math.min(100, r.score)));
  if (scores.length < 2) return null;
  const step = w / (scores.length - 1);
  return {
    scores,
    points: scores.map((s, i) => `${(i * step).toFixed(1)},${(h - (s / 100) * h).toFixed(1)}`).join(" "),
  };
}

// Drives with no recorded events.
export const incidentFree = (history) =>
  history.filter((r) => Array.isArray(r.incidents) && r.incidents.length === 0).length;

// A plain-text summary of a drive report, to paste into a note or message.
export function reportSummary(report, verdict = null) {
  const time = Number.isFinite(report.elapsed_s)
    ? `${Math.floor(report.elapsed_s / 60)}:${String(Math.floor(report.elapsed_s % 60)).padStart(2, "0")}`
    : "—";
  return [
    `${report.title} · ${report.map} · ${report.driver}`,
    `Status: ${report.status}${verdict ? ` · ${verdictText(verdict)}` : ""}`,
    `Score: ${report.qualified ? `${report.score}/100 (grade ${report.grade})` : "practice, not graded"}`,
    `Distance ${Number.isFinite(report.distance_m) ? (report.distance_m / 1000).toFixed(2) : "—"} km · time ${time} · peak ${report.max_kmh ?? "—"} km/h · ${Array.isArray(report.incidents) ? report.incidents.length : 0} recorded events`,
    ...(Array.isArray(report.tips) && report.tips.length ? [`Tip: ${report.tips[0]}`] : []),
  ].join("\n");
}

// The drive history narrowed to drives started today, in the last 7 days or in the last 30 days.
export const HISTORY_WHEN = { today: "Today", week: "Last 7 days", month: "Last 30 days" };
export function filterByWhen(history, when, now = Date.now()) {
  const days = { today: 0, week: 7, month: 30 }[when];
  if (days === undefined) return history;
  const d = new Date(now);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const from = days === 0 ? midnight : now - days * 86_400_000;
  return history.filter((r) => {
    const t = Date.parse(r.started_at);
    return Number.isFinite(t) && t >= from && t <= now + 60_000;
  });
}

// The drives before and after `report` in the list shown, for the report's own navigation.
export function historyNeighbours(list, report) {
  const index = list.indexOf(report);
  if (index < 0) return { previous: null, next: null, position: null };
  return { previous: list[index - 1] ?? null, next: list[index + 1] ?? null, position: index + 1 };
}

// The badges of a saved drive besides its verdict: a replay takeover, a modified setup.
export const historyFlags = (r) =>
  [r?.branched ? "Replay branch" : null, r?.modified ? "Modified setup" : null].filter(Boolean);
