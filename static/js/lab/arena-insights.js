// Readings of an arena evaluation beyond the table's filters (lab/arena-view.js): outcome counts, a
// drives-by-agents matrix, what a decision trace mostly chose and where two agents first chose
// differently, an attempt against its baseline, time estimates, a shareable setup, and exports.
// Pure functions of saved results; the arena page (lab/arena.js) draws them.
import { rng } from "../common.js";
import { arenaOutcome } from "./arena-view.js";

// How many attempts ended each way, for the chips above the table.
export function outcomeCounts(results) {
  const counts = { pass: 0, fail: 0, stopped: 0, error: 0 };
  for (const r of results) counts[arenaOutcome(r)]++;
  return counts;
}

// One row per drive and track, one cell per agent (its latest attempt, or null), in first-seen
// order. `split` marks a drive on which one agent passed and another, not stopped, did not.
export function resultMatrix(results) {
  const agents = [...new Set(results.map((r) => r.brain))];
  const rows = new Map();
  for (const r of results) {
    const track = r.track ?? "guarded",
      key = `${r.challenge}|${track}`;
    if (!rows.has(key)) rows.set(key, { challenge: r.challenge, track, cells: new Map() });
    rows.get(key).cells.set(r.brain, r);
  }
  return {
    agents,
    rows: [...rows.values()].map((row) => {
      const verdicts = [...row.cells.values()].filter((r) => !r.stopped).map((r) => r.pass);
      return {
        ...row,
        cells: agents.map((id) => row.cells.get(id) ?? null),
        split: verdicts.includes(true) && verdicts.includes(false),
      };
    }),
  };
}

// The table columns a person has hidden (by index; the first column always stays).
export const ARENA_COLUMNS_KEY = "jev-fsd-arena-columns-v1";
export function readHiddenColumns(columns, storage) {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(ARENA_COLUMNS_KEY) || "[]");
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.filter((index) => Number.isInteger(index) && index > 0 && index < columns));
  } catch {
    return new Set();
  }
}
export function writeHiddenColumns(hidden, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(ARENA_COLUMNS_KEY, JSON.stringify([...hidden].sort((a, b) => a - b)));
    return true;
  } catch {
    return false;
  }
}

// The notification shown when an evaluation ends while its tab is in the background.
export const ARENA_NOTIFY_KEY = "jev-fsd-arena-notify-v1";
export function finishNotice(run) {
  const total = run.plan?.attempts?.length ?? run.results.length;
  const title = { complete: "Evaluation complete", error: "Evaluation failed" }[run.status] ?? "Evaluation stopped";
  const done = run.results.length < total ? ` · ${run.results.length} of ${total} attempts driven` : "";
  return { title, body: `${run.results.filter((r) => r.pass).length}/${run.results.length} passes${done}` };
}

// The rows shown as a Markdown table, for an issue or a pull request.
export function arenaMarkdown(headers, rows) {
  const cell = (value) =>
    value == null
      ? "—"
      : String(value)
          .replaceAll("\\", "\\\\")
          .replaceAll("|", "\\|")
          .replace(/\s*\n\s*/g, " ");
  return `${[headers, headers.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n")}\n`;
}

// One attempt in the page address (`attempt`), so a link opens its run details.
// (encodeURIComponent leaves "~" alone, and an agent ID may hold one)
export const attemptParam = (r) =>
  [r.brain, r.challenge, r.track ?? "guarded"].map((part) => encodeURIComponent(part).replaceAll("~", "%7E")).join("~");
export function findAttempt(results, value) {
  if (!value) return null;
  const parts = String(value)
    .split("~")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return null;
      }
    });
  if (parts.length !== 3 || parts.includes(null)) return null;
  const [brain, challenge, track] = parts;
  return (
    results.find((r) => r.brain === brain && r.challenge === challenge && (r.track ?? "guarded") === track) ?? null
  );
}

// (a compact record stands for `repeats` decisions with the same choice: lab/trace.js)
const weight = (d) => Math.max(1, d.repeats || 0);
const tally = (trace, keyOf) => {
  const counts = new Map();
  let total = 0;
  for (const d of trace) {
    counts.set(keyOf(d), (counts.get(keyOf(d)) ?? 0) + weight(d));
    total += weight(d);
  }
  return [...counts]
    .sort(([a, m], [b, n]) => n - m || String(a).localeCompare(String(b)))
    .map(([key, n]) => ({ key, count: n, share: total ? n / total : 0 }));
};

// What an attempt's decisions chose, most frequent first: the manoeuvre, or the motion when a
// decision had no manoeuvre.
export const choiceHistogram = (trace) => tally(trace, (d) => d.chosen_id || d.motion);
// Who answered: the driver, a local answer, a Rules fallback.
export const sourceCounts = (trace) => tally(trace, (d) => d.source);
export const tallyText = (entries, limit = 4) =>
  entries
    .slice(0, limit)
    .map(({ key, count, share }) => `${String(key).replaceAll("_", " ")} ${Math.round(share * 100)}% (${count})`)
    .join(" · ") + (entries.length > limit ? ` · ${entries.length - limit} more` : "");

// The decision trace and the event timeline as spreadsheet rows.
export function decisionsCsv(trace) {
  return {
    headers: ["Decision", "Time s", "Until s", "Repeats", "Source", "Motion", "Manoeuvre", "Flags", "Error"],
    rows: trace.map((d) => [
      d.id,
      d.at_s,
      d.until_s ?? null,
      weight(d),
      d.source,
      d.motion,
      d.chosen_id,
      (d.flags ?? []).join("; ") || null,
      d.error || null,
    ]),
  };
}
export function eventsCsv(events) {
  return {
    headers: ["Time s", "Type", "Message", "Count", "Decision", "Decision age s"],
    rows: events.map((e) => [e.at_s, e.type, e.message, e.count ?? 1, e.decision_id ?? null, e.decision_age_s ?? null]),
  };
}

// Where each event sits along the drive, as a percentage of its duration, for the timeline strip.
export function timelineMarks(events, duration) {
  const end = Math.max(duration || 0, ...events.map((e) => e.at_s), 0);
  return events.map((e, index) => ({
    index,
    type: e.type,
    at_s: e.at_s,
    left: end > 0 ? Math.max(0, Math.min(100, (e.at_s / end) * 100)) : 0,
    label: `${e.at_s} s · ${e.message}${e.count > 1 ? ` ×${e.count}` : ""}`,
  }));
}

// An attempt against its matched baseline attempt: each measurement with both values and the
// change, and the failures that came or went.
const DIFF_FIELDS = [
  ["Time", "time_s", "s"],
  ["Hard brakes", "hard_brakes", ""],
  ["Collisions", "collisions", ""],
  ["Red lights", "red_lights", ""],
  ["Missed stops", "stop_signs", ""],
  ["Failed yields", "failed_to_yield", ""],
  ["Off road", "off_road_s", "s"],
  ["Flagged choices", "flagged_choices", ""],
  ["Decisions", "decisions", ""],
  ["Cost", "cost_usd", "USD"],
];
export function attemptDiff(r, before) {
  const rows = DIFF_FIELDS.filter(([, key]) => Number.isFinite(r[key]) && Number.isFinite(before[key])).map(
    ([label, key, unit]) => ({
      label,
      unit,
      before: before[key],
      after: r[key],
      delta: Number((r[key] - before[key]).toFixed(6)),
    }),
  );
  const was = new Set(before.failures ?? []),
    now = new Set(r.failures ?? []);
  return {
    outcome: { before: arenaOutcome(before), after: arenaOutcome(r) },
    rows,
    changed: rows.filter((row) => row.delta !== 0).length,
    added: [...now].filter((failure) => !was.has(failure)),
    removed: [...was].filter((failure) => !now.has(failure)),
  };
}

// The first moment two attempts at the same drive had different choices in force: the time, and
// each one's choice then. Null when the traces agree for as long as both run (or either is empty).
export function firstDivergence(mine, theirs) {
  if (!mine?.length || !theirs?.length) return null;
  const at = (trace, time) => trace.findLast((d) => d.at_s <= time) ?? null;
  const end = Math.min(mine.at(-1).until_s ?? mine.at(-1).at_s, theirs.at(-1).until_s ?? theirs.at(-1).at_s);
  const times = [...new Set([...mine, ...theirs].map((d) => d.at_s))].filter((t) => t <= end).sort((a, b) => a - b);
  for (const time of times) {
    const a = at(mine, time),
      b = at(theirs, time);
    if (!a || !b) continue;
    if (a.chosen_id !== b.chosen_id || a.motion !== b.motion)
      return {
        at_s: time,
        mine: { chosen_id: a.chosen_id, motion: a.motion },
        theirs: { chosen_id: b.chosen_id, motion: b.motion },
      };
  }
  return null;
}
export const choiceText = (choice) => `${(choice.chosen_id || "no manoeuvre").replaceAll("_", " ")} (${choice.motion})`;

// What an agent's passes cost: dollars per clean arrival, or null when it paid nothing or passed none.
export function costPerPass(rows) {
  const passes = rows.filter((r) => r.pass && !r.stopped).length;
  const cost = rows.reduce((sum, r) => sum + (Number.isFinite(r.cost_usd) ? r.cost_usd : 0), 0);
  return passes && cost > 0 ? cost / passes : null;
}

// An agent's slowest clean arrival and its attempt with the most incidents (null when it had none).
export function agentExtremes(rows, incidents) {
  const clean = rows.filter((r) => r.pass && !r.stopped && Number.isFinite(r.time_s));
  const slowest = clean.reduce((worst, r) => (!worst || r.time_s > worst.time_s ? r : worst), null);
  const most = rows.reduce((worst, r) => (incidents(r) > (worst ? incidents(worst) : 0) ? r : worst), null);
  return { slowest, most };
}

// The drives no agent passed, and those every agent passed (each counted once per track, among
// the attempts that finished).
export function driveDifficulty(results) {
  const { rows } = resultMatrix(results);
  const finished = (row) => row.cells.filter((r) => r && !r.stopped);
  const judged = rows.filter((row) => finished(row).length);
  return {
    drives: judged.length,
    none: judged.filter((row) => finished(row).every((r) => !r.pass)).map((row) => row.challenge),
    all: judged.filter((row) => finished(row).every((r) => r.pass)).map((row) => row.challenge),
  };
}

// How long a planned evaluation should take to compute, from the wall time of the latest saved
// attempt by the same agent at the same drive on the same clock. Attempts never run before take the
// mean of those that were. Null when none was.
export function estimatePlanSeconds(plan, saved) {
  const latest = new Map();
  for (const run of [...saved].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)))
    for (const r of run.results)
      if (!r.stopped && r.mode === plan.mode && Number.isFinite(r.wall_ms))
        latest.set(JSON.stringify([r.challenge, r.brain]), r.wall_ms);
  const known = plan.attempts.map((pair) => latest.get(JSON.stringify(pair))).filter(Number.isFinite);
  if (!known.length) return null;
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  return {
    seconds: (known.reduce((a, b) => a + b, 0) + mean * (plan.attempts.length - known.length)) / 1000,
    known: known.length,
    total: plan.attempts.length,
  };
}

// How fast an attempt was computed: wall seconds, and simulated seconds per wall second.
export function simRate(r) {
  if (!Number.isFinite(r?.wall_ms) || r.wall_ms <= 0 || !Number.isFinite(r.time_s)) return null;
  return { wall_s: r.wall_ms / 1000, rate: (r.time_s * 1000) / r.wall_ms };
}

const fold = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
// The drives whose title, ID, map, place, hazard, difficulty or weather has every search word.
export function matchDrives(drives, query, place = () => "") {
  const terms = fold(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...drives];
  return drives.filter((drive) => {
    const text = fold(
      [drive.title, drive.id, drive.map, place(drive), drive.hazard, drive.difficulty, drive.weather, drive.time].join(
        " ",
      ),
    );
    return terms.every((term) => text.includes(term));
  });
}

// A whole setup in a link: the agents, the decision clock, the track and the drives.
export const ARENA_SETUP_KEYS = ["setup_agents", "setup_clock", "setup_track", "setup_drives"];
const idList = (value, limit) =>
  [
    ...new Set(
      String(value ?? "")
        .split(",")
        .map((id) => id.trim()),
    ),
  ]
    .filter((id) => id && id.length <= 200)
    .slice(0, limit);
export function writeArenaSetup(params, { agents, mode, track, drives }) {
  params.set("setup_agents", agents.join(","));
  params.set("setup_clock", mode);
  params.set("setup_track", track);
  params.set("setup_drives", drives.join(","));
  return params;
}
export function readArenaSetup(params) {
  if (!params.has("setup_agents") || !params.has("setup_drives")) return null;
  const agents = idList(params.get("setup_agents"), 50),
    drives = idList(params.get("setup_drives"), 300);
  if (!agents.length || !drives.length) return null;
  return {
    agents,
    drives,
    mode: params.get("setup_clock") === "realtime" ? "realtime" : "lockstep",
    track: params.get("setup_track") === "open" ? "open" : "guarded",
  };
}

// An evaluation with this many paid attempts starts only on a second press.
export const PAID_CONFIRMATION_ATTEMPTS = 20;
export const needsPaidConfirmation = (paidAttempts, threshold = PAID_CONFIRMATION_ATTEMPTS) =>
  Number.isFinite(paidAttempts) && paidAttempts >= threshold;

// What each of the core failures means, for the outcome cell's tooltip. A failure a registered
// feature words gets the general line.
const FAILURE_HELP = {
  timeout: "The time limit ran out before the car arrived.",
  stuck: "The car stopped making progress, deadlock recovery did not free it, and the time limit ran out.",
  collision: "The car touched a vehicle, a person or an object.",
  "red light": "The car crossed a stop line on red.",
  "stop sign": "The car passed a stop line without stopping.",
  "failed to yield": "The car went when another road user had the right of way.",
  "off road": "The car spent a second or more off the road surface.",
  "simulation error": "A simulation step threw an error, which fails the drive.",
};
export const failureHelp = (failure) =>
  FAILURE_HELP[failure] ?? "A road-rule audit that applies to this drive counted a violation.";
export const failuresHelp = (failures) => (failures ?? []).map((f) => `${f}: ${failureHelp(f)}`).join("\n");

// A sample of drive IDs, the same for the same seed, in the order the list gives them.
export function sampleDrives(ids, count, seed) {
  const random = rng(seed);
  const pool = ids.map((id, index) => ({ id, index }));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool
    .slice(0, Math.max(0, Math.min(count, pool.length)))
    .sort((a, b) => a.index - b.index)
    .map(({ id }) => id);
}

// The footer's extra totals: flagged choices and the mean ranking score of the rows shown.
export function tableTotalsExtra(rows, scoreOf) {
  const scores = rows.map(scoreOf).filter(Number.isFinite);
  return {
    flagged: rows.some((r) => r.flagged_choices != null)
      ? rows.reduce((n, r) => n + (Number.isFinite(r.flagged_choices) ? r.flagged_choices : 0), 0)
      : null,
    mean_score: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
  };
}

// The plan's attempts that have a saved baseline attempt to be compared with afterwards: the same
// agent at the same drive on the same clock and track.
export function comparableAttempts(plan, baseline) {
  if (!baseline?.results?.length) return 0;
  const saved = new Set(
    baseline.results
      .filter((r) => !r.stopped && r.mode === plan.mode && (r.track ?? "guarded") === plan.track)
      .map((r) => JSON.stringify([r.challenge, r.brain])),
  );
  return plan.attempts.filter((pair) => saved.has(JSON.stringify(pair))).length;
}
