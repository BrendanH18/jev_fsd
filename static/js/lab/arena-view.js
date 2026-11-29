// Filters and selectors used by the Arena controls and its CSV export.
const normalize = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

export const arenaOutcome = (r) => (r.stopped ? "stopped" : r.simulation_error ? "error" : r.pass ? "pass" : "fail");

export function arenaDrives(challenges, roadTests, { subset, includeRoadTests, selected }) {
  if (subset === "road-tests") return [...roadTests];
  if (subset === "custom") return [...challenges, ...roadTests].filter((drive) => selected.has(drive.id));
  const pool = includeRoadTests ? [...challenges, ...roadTests] : challenges;
  return pool.filter((drive) => !subset || drive.map === subset);
}

export function filterArenaResults(results, { query, agent, verdict, track }, labels) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean);
  return results.filter((r) => {
    if (
      (agent && agent !== r.brain) ||
      (verdict && verdict !== arenaOutcome(r)) ||
      (track && track !== (r.track ?? "guarded"))
    )
      return false;
    if (!terms.length) return true;
    const search = normalize(
      [r.brain, labels.agent(r.brain), r.challenge, labels.challenge(r.challenge), r.map].join(" "),
    );
    return terms.every((term) => search.includes(term));
  });
}

export function filterTimeline(events, type) {
  return type ? events.filter((event) => event.type === type) : events;
}

export function timelineTypes(events) {
  return [...new Set(events.map((event) => event.type))].sort();
}

// The table's filters and sort in the page address, so a filtered view can be shared or reloaded.
// Unknown values fall back to the unfiltered table; the search text is bounded.
export const ARENA_VIEW_KEYS = ["q", "agent", "outcome", "track", "sort", "dir"];
const OUTCOMES = new Set(["pass", "fail", "stopped", "error"]);
const TRACKS = new Set(["guarded", "open"]);

export function readArenaView(params, columns) {
  const sort = Number(params.get("sort"));
  return {
    query: (params.get("q") ?? "").slice(0, 160),
    agent: (params.get("agent") ?? "").slice(0, 200),
    verdict: OUTCOMES.has(params.get("outcome")) ? params.get("outcome") : "",
    track: TRACKS.has(params.get("track")) ? params.get("track") : "",
    sort: params.has("sort") && Number.isInteger(sort) && sort >= 0 && sort < columns ? sort : null,
    direction: params.get("dir") === "desc" ? -1 : 1,
  };
}

export function writeArenaView(params, { query, agent, verdict, track, sort, direction }) {
  const values = {
    q: query,
    agent,
    outcome: verdict,
    track,
    sort: sort == null ? "" : String(sort),
    dir: sort != null && direction === -1 ? "desc" : "",
  };
  for (const key of ARENA_VIEW_KEYS) {
    if (values[key]) params.set(key, values[key]);
    else params.delete(key);
  }
  return params;
}

// Sort the table by one column's values: missing values last in both directions, text in natural
// order (so "Drive 2" precedes "Drive 10"), ties in their recorded order.
export function sortArenaRows(rows, value, direction = 1) {
  return rows
    .map((row, index) => [row, value(row), index])
    .sort(([, a, i], [, b, j]) => {
      if (a == null || b == null) return Number(a == null) - Number(b == null) || i - j;
      const order =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b), undefined, { numeric: true });
      return direction * order || i - j;
    })
    .map(([row]) => row);
}

// The CSV keeps the table's columns first, then the identifiers needed to rerun or join an attempt.
export const ARENA_CSV_EXTRA = [
  ["Agent ID", (r) => r.brain],
  ["Challenge ID", (r) => r.challenge],
  ["Map", (r) => r.map ?? null],
  ["Seed", (r) => r.seed ?? null],
  ["Weather", (r) => r.weather ?? null],
  ["Time of day", (r) => r.time ?? null],
  ["Decision clock", (r) => r.mode ?? null],
  ["Failures", (r) => (Array.isArray(r.failures) ? r.failures.join("; ") : null)],
];

export function arenaCsv(rows, columns) {
  const all = [...columns, ...ARENA_CSV_EXTRA];
  return { headers: all.map(([label]) => label), rows: rows.map((r) => all.map(([, value]) => value(r))) };
}

// Elapsed time and a remaining-time estimate from the attempts finished so far (null until one has).
export function evaluationEta(done, total, elapsedMs) {
  if (!(done > 0) || !(total >= done) || !(elapsedMs >= 0)) return null;
  return { elapsed_s: elapsedMs / 1000, remaining_s: ((total - done) * elapsedMs) / done / 1000 };
}

export function durationText(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
}

// The median duration of the attempts that arrived cleanly, or null when none did.
export function medianPassTime(results) {
  const times = results
    .filter((r) => r.pass && !r.stopped && Number.isFinite(r.time_s))
    .map((r) => r.time_s)
    .sort((a, b) => a - b);
  if (!times.length) return null;
  const mid = times.length >> 1;
  return times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
}

// The attempt before or after `current` in the table's order, wrapping at the ends.
export function neighbourAttempt(rows, current, step) {
  const index = rows.indexOf(current);
  if (index < 0 || rows.length < 2) return null;
  return rows[(index + step + rows.length) % rows.length];
}

// A label for a map-wide subset: the place, not the map's file key.
export function subsetLabel(map, challenges, place) {
  const drive = challenges.find((c) => c.map === map);
  return drive ? place(drive) : map.replaceAll("-", " ");
}

// The saved choice of agents and clock, read back only where it still names a valid option.
export const ARENA_PREFS_KEY = "jev-fsd-arena-prefs-v1";
export function readArenaPrefs(storage) {
  let raw;
  try {
    raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(ARENA_PREFS_KEY) || "null");
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    agents: Array.isArray(raw.agents) ? raw.agents.filter((id) => typeof id === "string").slice(0, 50) : [],
    mode: raw.mode === "realtime" ? "realtime" : "lockstep",
    track: raw.track === "open" ? "open" : "guarded",
    roadTests: raw.roadTests === true,
  };
}
export function writeArenaPrefs(prefs, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(ARENA_PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
