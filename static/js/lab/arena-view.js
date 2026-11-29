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

export function arenaCsv(rows, columns, after = []) {
  const all = [...columns, ...ARENA_CSV_EXTRA, ...after];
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
    // (the drive subset and the individually chosen drives; arena.js keeps only options that still exist)
    subset: typeof raw.subset === "string" ? raw.subset.slice(0, 100) : "",
    drives: Array.isArray(raw.drives) ? raw.drives.filter((id) => typeof id === "string").slice(0, 200) : [],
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

// ---- Second-thousand batch (lab-arena): table facets, evaluation planning, summaries and exports ----

// A drive's key across agents in one evaluation: the same authored drive on the same track.
const driveKey = (r) => `${r.challenge}|${r.track ?? "guarded"}`;

// Drives on which the agents of one evaluation disagree: at least one passed and one, not stopped,
// did not. Stopped attempts carry no verdict.
export function splitDrives(results) {
  const seen = new Map();
  for (const r of results) {
    if (r.stopped) continue;
    const key = driveKey(r),
      entry = seen.get(key) ?? { pass: false, fail: false };
    if (r.pass) entry.pass = true;
    else entry.fail = true;
    seen.set(key, entry);
  }
  return new Set([...seen].filter(([, e]) => e.pass && e.fail).map(([key]) => key));
}
export const isSplit = (split, r) => !r.stopped && split.has(driveKey(r));

// Every failure named in the results, most frequent first, then by name.
export function failureBreakdown(results) {
  const counts = new Map();
  for (const r of results)
    if (!r.stopped && Array.isArray(r.failures))
      for (const failure of new Set(r.failures)) counts.set(failure, (counts.get(failure) ?? 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b));
}
export const failureBreakdownText = (results) =>
  failureBreakdown(results)
    .map(([failure, n]) => (n > 1 ? `${failure} ×${n}` : failure))
    .join(" · ");

// The maps of the attempts shown, in first-seen order.
export const resultMaps = (results) => [...new Set(results.map((r) => r.map).filter(Boolean))];

// The extra facets of the table (map, failure, changed against the baseline), applied after
// filterArenaResults. `changed` is the set of attempts whose outcome differs from their baseline match.
export function filterArenaFacets(
  results,
  { map = "", failure = "", split = false, changed = null } = {},
  all = results,
) {
  const splitSet = split ? splitDrives(all) : null;
  return results.filter(
    (r) =>
      (!map || r.map === map) &&
      (!failure || (!r.stopped && Array.isArray(r.failures) && r.failures.includes(failure))) &&
      (!splitSet || isSplit(splitSet, r)) &&
      (!changed || changed.has(r)),
  );
}

// The extra facets in the page address beside readArenaView's keys.
export const ARENA_FACET_KEYS = ["map", "failure", "split", "changed"];
export function readArenaFacets(params) {
  return {
    map: (params.get("map") ?? "").slice(0, 100),
    failure: (params.get("failure") ?? "").slice(0, 80),
    split: params.get("split") === "1",
    changed: params.get("changed") === "1",
  };
}
export function writeArenaFacets(params, { map, failure, split, changed }) {
  const values = { map, failure, split: split ? "1" : "", changed: changed ? "1" : "" };
  for (const key of ARENA_FACET_KEYS) {
    if (values[key]) params.set(key, values[key]);
    else params.delete(key);
  }
  return params;
}

// Head to head on the drives both agents finished: how many each passed that the other failed.
export function headToHead(results, a, b) {
  const latest = (id) => {
    const byDrive = new Map();
    for (const r of results) if (r.brain === id && !r.stopped) byDrive.set(driveKey(r), r);
    return byDrive;
  };
  const mine = latest(a),
    theirs = latest(b);
  let won = 0,
    lost = 0,
    shared = 0;
  for (const [key, r] of mine) {
    const other = theirs.get(key);
    if (!other) continue;
    shared++;
    if (r.pass && !other.pass) won++;
    else if (!r.pass && other.pass) lost++;
  }
  return { shared, won, lost };
}
export function headToHeadText(results, id, others, label) {
  return others
    .filter((other) => other !== id)
    .map((other) => ({ other, ...headToHead(results, id, other) }))
    .filter((h) => h.shared)
    .map(({ other, won, lost, shared }) =>
      won || lost
        ? `vs ${label(other)}: passed ${won} it failed, failed ${lost} it passed`
        : `vs ${label(other)}: same verdict on all ${shared}`,
    );
}

// Passes on challenges and on road tests, separately.
export function passSplit(results, isRoadTest) {
  const part = (rows) => ({ passed: rows.filter((r) => r.pass && !r.stopped).length, total: rows.length });
  return {
    challenges: part(results.filter((r) => !isRoadTest(r.challenge))),
    roadTests: part(results.filter((r) => isRoadTest(r.challenge))),
  };
}

// What pressing Run evaluation will do: drives × agents, and how many attempts call a model.
export function evaluationPlan(drives, agents, paid = () => false) {
  const attempts = drives * agents.length,
    paidAgents = agents.filter(paid).length;
  return { drives, agents: agents.length, attempts, paid: drives * paidAgents };
}
export function evaluationPlanText(plan) {
  if (!plan.agents) return "Select at least one agent.";
  if (!plan.drives) return "Choose at least one drive.";
  const s = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${s(plan.drives, "drive")} × ${s(plan.agents, "agent")} = ${s(plan.attempts, "attempt")}${plan.paid ? ` · ${s(plan.paid, "attempt")} call a model and use your API budget` : " · no model calls"}`;
}

// The setup of a saved evaluation, to run it again: its agents, decision clock, track and drives, in
// the order they were first run.
export function runSetup(run) {
  const results = run?.results ?? [];
  const most = (values, fallback) => {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
    return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? fallback;
  };
  return {
    agents: [...new Set(results.map((r) => r.brain))],
    mode: most(
      results.map((r) => r.mode),
      "lockstep",
    ),
    track: most(
      results.map((r) => r.track ?? "guarded"),
      "guarded",
    ),
    drives: [...new Set(results.map((r) => r.challenge))],
  };
}

// The drives any agent failed (or stopped on, or hit a simulation error) in an evaluation, in run order.
export const failedDrives = (run) => [...new Set((run?.results ?? []).filter((r) => !r.pass).map((r) => r.challenge))];

// The pass tally of each agent, for the finished evaluation's status line.
export function agentTallies(results, label) {
  const ids = [...new Set(results.map((r) => r.brain))];
  return ids
    .map((id) => {
      const rows = results.filter((r) => r.brain === id);
      return `${label(id)} ${rows.filter((r) => r.pass).length}/${rows.length}`;
    })
    .join(" · ");
}

// Event types with their counts, for the run details' event filter.
export function timelineTypeCounts(events) {
  const counts = new Map();
  for (const e of events) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => String(a).localeCompare(String(b)));
}

// A plain-text summary of one attempt, for an issue report or a note.
export function attemptSummary(r, { agent = (id) => id, challenge = (id) => id } = {}) {
  const outcome = r.stopped
    ? "stopped"
    : r.simulation_error
      ? `simulation error (${r.simulation_error})`
      : r.pass
        ? "pass"
        : `fail: ${(r.failures ?? []).join(", ")}`;
  return [
    `${agent(r.brain)} on ${challenge(r.challenge)} (${r.brain} / ${r.challenge})`,
    `Outcome: ${outcome}`,
    `Time: ${Number.isFinite(r.time_s) ? `${r.time_s} s` : "—"} · incidents: ${(r.collisions ?? 0) + (r.red_lights ?? 0) + (r.stop_signs ?? 0) + (r.failed_to_yield ?? 0)} · hard brakes: ${r.hard_brakes ?? "—"}`,
    `Conditions: ${[r.map, r.seed == null ? null : `seed ${r.seed}`, r.weather, r.time, r.car].filter((v) => v != null && v !== "").join(" · ")}`,
    `Clock: ${r.mode ?? "—"} · track: ${r.track ?? "guarded"}${r.flagged_choices != null ? ` · ${r.flagged_choices} flagged choices` : ""}`,
    `Versions: challenge v${r.version ?? "?"} · map pack ${r.pack ?? "?"} · engine ${r.engine_version ?? "?"}${r.suite_version ? ` · suite ${r.suite_version}` : ""}`,
  ].join("\n");
}

// Totals of the rows shown, for the table's footer.
export function tableTotals(rows, incidents) {
  const finished = rows.filter((r) => !r.stopped);
  const times = rows.map((r) => r.time_s).filter(Number.isFinite);
  return {
    attempts: rows.length,
    passed: rows.filter((r) => r.pass && !r.stopped).length,
    finished: finished.length,
    incidents: rows.reduce((n, r) => n + incidents(r), 0),
    hard_brakes: rows.reduce((n, r) => n + (Number.isFinite(r.hard_brakes) ? r.hard_brakes : 0), 0),
    mean_time_s: times.length ? times.reduce((a, b) => a + b, 0) / times.length : null,
    cost_usd: rows.reduce((n, r) => n + (Number.isFinite(r.cost_usd) ? r.cost_usd : 0), 0),
  };
}

// The CSV columns added when a baseline is chosen: the matched baseline attempt's outcome and deltas.
export function baselineCsvColumns(beforeOf, incidents) {
  const before = (r) => beforeOf(r) ?? null;
  const diff = (r, value) => {
    const b = before(r);
    const x = value(r),
      y = b ? value(b) : null;
    return Number.isFinite(x) && Number.isFinite(y) ? Number((x - y).toFixed(3)) : null;
  };
  return [
    ["Baseline outcome", (r) => (before(r) ? arenaOutcome(before(r)) : null)],
    ["Baseline time s", (r) => before(r)?.time_s ?? null],
    ["Time delta s", (r) => diff(r, (x) => x.time_s)],
    ["Incident delta", (r) => diff(r, incidents)],
  ];
}

// One row per agent for the summary export: attempts, passes, incidents, hard brakes, median clean
// arrival, cost and the failure breakdown.
export const SUMMARY_CSV_HEADERS = [
  "Agent",
  "Agent ID",
  "Attempts",
  "Passes",
  "Pass rate",
  "Incidents",
  "Hard brakes",
  "Median clean arrival s",
  "Cost USD",
  "Failures",
];
export function summaryCsvRows(results, label, incidents) {
  return [...new Set(results.map((r) => r.brain))].map((id) => {
    const rows = results.filter((r) => r.brain === id);
    const passes = rows.filter((r) => r.pass).length;
    const median = medianPassTime(rows);
    return [
      label(id),
      id,
      rows.length,
      passes,
      rows.length ? Number((passes / rows.length).toFixed(3)) : null,
      rows.reduce((n, r) => n + incidents(r), 0),
      rows.reduce((n, r) => n + (Number.isFinite(r.hard_brakes) ? r.hard_brakes : 0), 0),
      median == null ? null : Number(median.toFixed(1)),
      Number(rows.reduce((n, r) => n + (Number.isFinite(r.cost_usd) ? r.cost_usd : 0), 0).toFixed(6)),
      failureBreakdownText(rows) || null,
    ];
  });
}

// One line describing the evaluation shown: when, how many agents and drives, clock and track.
export function runDescription(run, label = (id) => id) {
  if (!run?.results?.length) return "";
  const setup = runSetup(run);
  const made = Date.parse(run.created_at);
  const s = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return [
    Number.isFinite(made) ? `Evaluated ${new Date(made).toLocaleString()}` : "Evaluation",
    `${s(setup.agents.length, "agent")} (${setup.agents.map(label).join(", ")})`,
    s(setup.drives.length, "drive"),
    `${setup.mode} clock`,
    `${setup.track} track`,
    run.status && run.status !== "complete" ? run.status : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

// The open track's flagged choices of one attempt by road-rule check, most frequent first.
export function flaggedByCheck(r) {
  const by = r?.flagged_by_check;
  if (!by || typeof by !== "object") return [];
  return Object.entries(by)
    .filter(([, n]) => Number.isFinite(n) && n > 0)
    .sort(([a, m], [b, n]) => n - m || a.localeCompare(b));
}

// The decisions of an attempt's trace to list: all, only fallbacks or errors, or only flagged choices.
export function filterDecisions(trace, kind) {
  if (kind === "fallback") return trace.filter((d) => d.error || d.source === "rules_fallback");
  if (kind === "flagged")
    return trace.filter((d) => (d.candidates ?? []).some((c) => c.id === d.chosen_id && c.eligible && c.reject));
  return trace;
}

// How outcomes moved against the baseline: attempts that now pass, now fail, or kept their outcome.
export function baselineChanges(pairs) {
  let improved = 0,
    regressed = 0,
    same = 0;
  for (const { r, before } of pairs) {
    if (!before || r.stopped || before.stopped) continue;
    if (r.pass && !before.pass) improved++;
    else if (!r.pass && before.pass) regressed++;
    else same++;
  }
  return { improved, regressed, same };
}
export function baselineChangesText({ improved, regressed, same }) {
  if (!improved && !regressed && !same) return "";
  return `${improved} now pass${improved === 1 ? "es" : ""}, ${regressed} now fail${regressed === 1 ? "s" : ""}, ${same} unchanged.`;
}

// The drives a saved run shares with the one shown, for labelling the baseline choices.
export function sharedDrives(run, other) {
  const mine = new Set((run?.results ?? []).map((r) => r.challenge));
  return new Set((other?.results ?? []).map((r) => r.challenge).filter((id) => mine.has(id))).size;
}

// The drives a stopped (or failed) evaluation did not finish for every one of its agents.
export function unfinishedDrives(run, drives) {
  const setup = runSetup(run);
  const done = new Set((run?.results ?? []).filter((r) => !r.stopped).map((r) => `${r.brain}|${r.challenge}`));
  return drives.filter((id) => setup.agents.some((agent) => !done.has(`${agent}|${id}`)));
}

// The results of other drivers on one challenge, for your manual attempts: "Rules passed · Cautious failed".
export function agentsOnDrive(results, challenge, label = (id) => id) {
  const latest = new Map();
  for (const r of results) if (r.challenge === challenge && !r.stopped) latest.set(r.brain, r);
  return [...latest].map(([id, r]) => `${label(id)} ${r.pass ? "passed" : "failed"}`).join(" · ");
}
