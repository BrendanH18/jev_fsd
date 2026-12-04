// A small kit for writing your own driver (docs/agents.md, "The driver kit"). Everything here is a
// plain function over what `decide(snap, eligible, request, signal)` receives, and the file imports
// nothing, so a driver that uses it can be copied outside the checkout together with this one file.
//
// A candidate is `{ id, flagged?, reject?, sim: { progress_m, end_speed, min_gap_m, lane_err_end, ... } }`;
// the harness has already removed the unsafe ones. Nothing here changes a candidate or the snapshot.

export const MOTIONS = ["drive", "stop", "reverse"];
export const BRAKE_ID = "hard_brake";
const METRICS = ["latency_ms", "input_tokens", "output_tokens", "cost_usd"];
const DRIVER_ID = /^[a-z][a-z0-9_-]{0,39}$/;

const list = (eligible) => (Array.isArray(eligible) ? eligible.filter((c) => c && typeof c.id === "string") : []);
const sim = (candidate, field) => {
  const value = candidate?.sim?.[field];
  return Number.isFinite(value) ? value : null;
};

// The manoeuvres that passed every road-rule check. On the guarded track that is all of them.
export const unflagged = (eligible) => list(eligible).filter((c) => !c.flagged);

// The open track's flagged manoeuvres with the check each one failed.
export const flaggedChecks = (eligible) =>
  list(eligible)
    .filter((c) => c.flagged)
    .map((c) => ({ id: c.id, check: typeof c.reject === "string" ? c.reject : null }));

export const byId = (eligible, id) => list(eligible).find((c) => c.id === id) ?? null;

// The emergency stop, when it is on offer.
export const brakeCandidate = (eligible) => byId(eligible, BRAKE_ID);

// The best candidate by `value` (higher wins, the first of equals, non-finite values never).
function best(eligible, value) {
  let winner = null;
  let top = -Infinity;
  for (const candidate of list(eligible)) {
    const v = value(candidate);
    if (Number.isFinite(v) && v > top) {
      winner = candidate;
      top = v;
    }
  }
  return winner;
}

export const mostProgress = (eligible) => best(eligible, (c) => sim(c, "progress_m") ?? NaN);
export const widestGap = (eligible) => best(eligible, (c) => sim(c, "min_gap_m") ?? NaN);
export const nearestSpeed = (eligible, target) =>
  Number.isFinite(target) ? best(eligible, (c) => -Math.abs((sim(c, "end_speed") ?? NaN) - target)) : null;
// The least braking and cornering over the prediction.
export const gentlest = (eligible) =>
  best(eligible, (c) => {
    const decel = sim(c, "max_decel");
    const lateral = sim(c, "max_lateral_accel");
    return decel === null && lateral === null ? NaN : -Math.max(Math.abs(decel ?? 0), Math.abs(lateral ?? 0));
  });

// Candidates whose prediction keeps the stated margins. A field the prediction lacks never excludes.
export function safeOnly(eligible, { minGap = 0, onRoad = true, inLane = false } = {}) {
  return list(eligible).filter((c) => {
    const gap = sim(c, "min_gap_m");
    if (gap !== null && gap < minGap) return false;
    if (onRoad && c.sim?.stays_on_road === false) return false;
    if (inLane && c.sim?.stays_in_lane === false) return false;
    return true;
  });
}

// Every candidate with its cost, cheapest first. Equal costs keep the offered order, and a cost that
// is not a finite number sorts last.
export function rank(eligible, cost) {
  if (typeof cost !== "function") throw new TypeError("rank needs a cost function (candidate) => number.");
  return list(eligible)
    .map((candidate, index) => {
      const value = cost(candidate);
      return { candidate, cost: Number.isFinite(value) ? value : Infinity, index };
    })
    .sort((a, b) => (a.cost === b.cost ? a.index - b.index : a.cost < b.cost ? -1 : 1))
    .map(({ candidate, cost: value }) => ({ candidate, cost: value }));
}

export const COST_TERMS = ["speed_error", "lane_error", "clearance", "progress"];

// A cost function from named weights, in the terms the cautious starter uses: the speed error against
// `target` (m/s), the lane error at the end (m), the shortfall of the smallest gap below `gap` (m) and
// the progress (m, which lowers the cost).
export function weightedCost({ target, gap = 5, weights = {} } = {}) {
  for (const key of Object.keys(weights))
    if (!COST_TERMS.includes(key)) throw new RangeError(`Unknown cost term "${key}": use ${COST_TERMS.join(", ")}.`);
  for (const [key, value] of Object.entries(weights))
    if (!Number.isFinite(value)) throw new RangeError(`The weight for ${key} must be a finite number.`);
  const w = { speed_error: 2, lane_error: 3, clearance: 6, progress: 0.3, ...weights };
  return (candidate) => {
    const endSpeed = sim(candidate, "end_speed") ?? 0;
    const speedError = Number.isFinite(target) ? Math.abs(endSpeed - target) : 0;
    const laneError = Math.abs(sim(candidate, "lane_err_end") ?? 0);
    const clearance = Math.max(0, gap - (sim(candidate, "min_gap_m") ?? gap));
    const progress = sim(candidate, "progress_m") ?? 0;
    return w.speed_error * speedError + w.lane_error * laneError + w.clearance * clearance - w.progress * progress;
  };
}

// The measured fields a result reports, each a finite number of at least 0. A bad value is a mistake
// in the driver, so it throws here rather than becoming a silent 0 in a report.
export function meta(fields = {}) {
  const out = { source: fields.source ?? fields.model ?? "agent", model: fields.model ?? fields.source ?? "agent" };
  for (const key of METRICS) {
    const value = fields[key] ?? 0;
    if (!Number.isFinite(value) || value < 0)
      throw new RangeError(`meta.${key} must be a finite number of at least 0, not ${String(value)}.`);
    out[key] = value;
  }
  if (fields.live_call !== undefined) {
    if (typeof fields.live_call !== "boolean") throw new TypeError("meta.live_call must be true or false.");
    out.live_call = fields.live_call;
  }
  return out;
}

// A decision for one candidate. The motion is "stop" for the emergency stop and "drive" otherwise,
// unless you name one. Returns null for no candidate, which lets the harness fall back to Rules.
export function choice(candidate, { motion, meta: fields } = {}) {
  if (!candidate) return null;
  if (typeof candidate.id !== "string") throw new TypeError("choice needs one of the offered candidates.");
  const chosen = motion ?? (candidate.id === BRAKE_ID ? "stop" : "drive");
  if (!MOTIONS.includes(chosen))
    throw new RangeError(`Unknown motion ${JSON.stringify(chosen)}: use ${MOTIONS.join(", ")}.`);
  return { motion: chosen, candidateId: candidate.id, ...(fields ? { meta: meta(fields) } : {}) };
}

// Stop now: the emergency stop when it is offered, else null (the harness then asks Rules).
export const stopChoice = (eligible, options) => choice(brakeCandidate(eligible), { ...options, motion: "stop" });

function nearest(word, words) {
  let bestWord = null;
  let bestDistance = Infinity;
  for (const other of words) {
    const d = editDistance(word, other);
    if (d < bestDistance) {
      bestWord = other;
      bestDistance = d;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(word.length / 3)) ? bestWord : null;
}

function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// Why the harness would refuse this result and fall back to Rules, in one sentence, or null when it
// would accept it. The test is the harness's own (`validAgentChoice` in brain/registry.js).
export function checkChoice(result, eligible) {
  const offered = list(eligible).map((c) => c.id);
  if (result === null || result === undefined) return "The driver returned nothing, so Rules decides.";
  if (typeof result !== "object") return `The driver returned ${typeof result}, not a decision object.`;
  if (!MOTIONS.includes(result.motion))
    return `The motion ${JSON.stringify(result.motion)} is not one of ${MOTIONS.join(", ")}.`;
  if (typeof result.candidateId !== "string")
    return `candidateId is ${JSON.stringify(result.candidateId ?? null)}, not the id of an offered manoeuvre.`;
  if (!offered.includes(result.candidateId)) {
    const near = nearest(result.candidateId, offered);
    return `The manoeuvre "${result.candidateId}" was not offered${near ? ` (did you mean "${near}"?)` : ""}.`;
  }
  return null;
}

// The first policy that returns a candidate decides: fallThrough(preferClear, mostProgress).
export function fallThrough(...policies) {
  for (const policy of policies)
    if (typeof policy !== "function") throw new TypeError("fallThrough takes policy functions.");
  return (eligible, snap, request) => {
    for (const policy of policies) {
      const candidate = policy(eligible, snap, request);
      if (candidate) return candidate;
    }
    return null;
  };
}

// Keep the previous choice while it is still offered and costs at most `margin` more than the best,
// so a driver does not flip between two near-equal manoeuvres. Each call makes a policy with its own
// memory: make one per driver instance.
export function sticky(cost, { margin = 0.5 } = {}) {
  if (typeof cost !== "function") throw new TypeError("sticky needs a cost function (candidate) => number.");
  if (!Number.isFinite(margin) || margin < 0) throw new RangeError("sticky margin must be a number of at least 0.");
  let previous = null;
  return (eligible) => {
    const ranked = rank(eligible, cost);
    if (!ranked.length) {
      previous = null;
      return null;
    }
    const kept = previous === null ? null : ranked.find(({ candidate }) => candidate.id === previous);
    const chosen = kept && kept.cost <= ranked[0].cost + margin ? kept.candidate : ranked[0].candidate;
    previous = chosen.id;
    return chosen;
  };
}

// Wrap a decide function so its result reports the time it took as meta.latency_ms. Pass `now`
// to use your own clock (milliseconds).
export function timed(decide, now = () => performance.now()) {
  if (typeof decide !== "function") throw new TypeError("timed wraps a decide function.");
  return async function timedDecide(...args) {
    const started = now();
    const result = await decide.apply(this, args);
    if (!result || typeof result !== "object") return result;
    const elapsed = Math.max(0, now() - started);
    return { ...result, meta: { ...result.meta, latency_ms: elapsed } };
  };
}

function abortError() {
  const error = new Error("Decision cancelled");
  error.name = "AbortError";
  return error;
}

// Give up on a slow promise when the harness cancels the decision. The harness already enforces its
// deadline; this lets your own code stop waiting (and stop a request) at the same moment.
export function abortable(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

const round = (value, places = 1) => (Number.isFinite(value) ? Number(value.toFixed(places)) : null);

// One candidate as a line of text, for logs.
export function describeCandidate(candidate) {
  if (!candidate || typeof candidate.id !== "string") return "(no candidate)";
  const parts = [];
  const progress = sim(candidate, "progress_m");
  const speed = sim(candidate, "end_speed");
  const gap = sim(candidate, "min_gap_m");
  if (progress !== null) parts.push(`${round(progress)} m`);
  if (speed !== null) parts.push(`ends at ${round(speed)} m/s`);
  if (gap !== null) parts.push(`gap ${round(gap)} m`);
  if (candidate.flagged) parts.push(`flagged: ${candidate.reject ?? "road rule"}`);
  return `${candidate.id}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

// The whole offer as rows of plain values, for console.table.
export const offerTable = (eligible) =>
  list(eligible).map((c) => ({
    id: c.id,
    progress_m: round(sim(c, "progress_m")),
    end_speed: round(sim(c, "end_speed")),
    min_gap_m: round(sim(c, "min_gap_m")),
    lane_err_end: round(sim(c, "lane_err_end"), 2),
    flagged: c.flagged ? (c.reject ?? true) : false,
  }));

// The few numbers most drivers read from the snapshot, with a missing field as null.
export function situation(snap) {
  const number = (value) => (Number.isFinite(value) ? value : null);
  const limit = number(snap?.limit);
  const target = number(snap?.target?.v);
  return {
    speed: number(snap?.ego?.v),
    limit,
    target: target ?? limit,
    on_route: snap?.onRoute === true,
    control_line_m: number(snap?.control_line_m),
    at_intersection: snap?.intersection != null,
    following: snap?.following != null,
  };
}

// How far a candidate's predicted end speed is above the sensing target (positive: over it).
export function overTarget(candidate, snap) {
  const end = sim(candidate, "end_speed");
  const { target } = situation(snap);
  return end === null || target === null ? null : end - target;
}

// What a question-driven driver is being asked: each question's name and the options offered.
export function questionOptions(request) {
  const questions = request?.questions;
  if (!questions || typeof questions !== "object") return [];
  return Object.entries(questions).map(([name, question]) => ({
    name,
    options: Array.isArray(question?.options)
      ? question.options.map((option) => (typeof option === "string" ? option : (option?.id ?? option?.value ?? null)))
      : [],
  }));
}

// A repeatable random number source (mulberry32), so a driver that explores gives the same drive
// twice. Math.random would make two runs of one driver differ.
export function seededRandom(seed = 1) {
  if (!Number.isFinite(seed)) throw new RangeError("seededRandom needs a number as its seed.");
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Keep the last `limit` decisions of a decide function (what was offered, what was chosen and why it
// would be refused), on `decide.log`. For debugging a drive; the harness records its own trace.
export function withLog(decide, { limit = 50 } = {}) {
  if (typeof decide !== "function") throw new TypeError("withLog wraps a decide function.");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("withLog limit must be a whole number above 0.");
  const log = [];
  async function loggedDecide(snap, eligible, request, signal) {
    const entry = { offered: list(eligible).map((c) => c.id), chosen: null, motion: null, problem: null, error: null };
    try {
      const result = await decide.call(this, snap, eligible, request, signal);
      entry.chosen = result?.candidateId ?? null;
      entry.motion = result?.motion ?? null;
      entry.problem = checkChoice(result, eligible);
      return result;
    } catch (error) {
      entry.error = String(error?.message ?? error);
      throw error;
    } finally {
      log.push(entry);
      if (log.length > limit) log.shift();
    }
  }
  loggedDecide.log = log;
  return loggedDecide;
}

// A driver definition from a decide function. `create()` gives each run a fresh instance, with its
// own `state` from `setup()`, as the harness expects.
//   export default defineDriver({ id: "my-driver", label: "My driver",
//     decide: (snap, eligible) => choice(mostProgress(unflagged(eligible))) });
export function defineDriver({ id, label, decide, setup, timeoutMs, questionDriven, description } = {}) {
  if (typeof id !== "string" || !DRIVER_ID.test(id))
    throw new Error(
      `A driver id needs 1 to 40 lowercase letters, digits, hyphens or underscores, starting with a letter; got ${JSON.stringify(id ?? null)}.`,
    );
  if (typeof label !== "string" || !label.trim()) throw new Error(`Driver ${id} needs a label to show in pickers.`);
  if (typeof decide !== "function") throw new Error(`Driver ${id} needs a decide(snap, eligible, request, signal).`);
  if (setup !== undefined && typeof setup !== "function") throw new Error(`Driver ${id}: setup must be a function.`);
  if (timeoutMs !== undefined && !(Number.isFinite(timeoutMs) && timeoutMs > 0))
    throw new Error(`Driver ${id}: timeoutMs must be a number of milliseconds above 0.`);
  if (questionDriven !== undefined && typeof questionDriven !== "boolean")
    throw new Error(`Driver ${id}: questionDriven must be true or false.`);
  return {
    id,
    label,
    ...(description ? { description } : {}),
    create: () => {
      const instance = {
        state: setup ? setup() : {},
        async decide(snap, eligible, request, signal) {
          return decide.call(instance, snap, eligible, request, signal);
        },
      };
      if (timeoutMs !== undefined) instance.timeoutMs = timeoutMs;
      if (questionDriven !== undefined) instance.questionDriven = questionDriven;
      return instance;
    },
  };
}
