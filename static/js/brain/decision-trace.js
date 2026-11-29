// Opt-in, local diagnostics for window.__jev.autopilot. Keep provider messages, answers,
// route geometry and live vehicle objects out of this history.
const contexts = new WeakMap();
export const decisionContext = (request) => (request ? contexts.get(request) : undefined);

export function startDecisionTrace(request, trace, driver, simMs, clear, pathHazard) {
  const context = {
    trace,
    driver,
    simMs,
    clear: clear?.map((candidate) => candidate.id),
    pathHazard,
    policy: {},
  };
  contexts.set(request, context);
  return context;
}

const measured = (number) => (Number.isFinite(number) ? number : null);
const count = (table, key) => table.set(key, (table.get(key) ?? 0) + 1);
const addCount = (table, key) => {
  if (key != null) count(table, key);
};

function predictionSummary(c) {
  const { law, sim } = c;
  return {
    id: c.id,
    kind: law.kind,
    eligible: c.eligible === true,
    flagged: c.flagged === true,
    rejectedBy: c.reject ?? null,
    speedCeilingMps: measured(law.vTarget),
    stopAtRouteM: measured(law.stopAtRoute),
    lateralTargetM: measured(law.offset),
    laneChange: c.change ? { offer: c.change.offer, direction: c.change.dir } : null,
    detour: Boolean(law.detour),
    speedRestrictions: law.slowTo?.length ?? 0,
    progressM: measured(sim?.progress_m),
    endSpeedMps: measured(sim?.end_speed),
    minGapM: measured(sim?.min_gap_m),
    clearanceM: measured(sim?.min_clearance_m),
    peakBrakeMps2: measured(sim?.max_decel),
    peakLateralMps2: measured(sim?.max_lateral_accel),
    offRoad: sim ? !sim.stays_on_road : null,
    leftLane: sim ? !sim.stays_in_lane : null,
    crossedStopLine: sim?.crosses_stop_line ?? null,
    collision: sim?.collision ? { id: sim.collision.id, atS: sim.collision.t, kind: sim.collision.kind } : null,
    staticCollision: sim?.static_collision?.id ?? null,
  };
}

// Summarize only scores that were actually used. Offer order is the tie-break.
function scoreStanding(policy, selected) {
  if (!policy || policy.candidateId !== selected) return null;
  const winner = policy.scores.find((score) => score.id === selected);
  if (!winner || !Number.isFinite(winner.cost)) return null;
  let runnerUp = null;
  for (const score of policy.scores)
    if (score !== winner && Number.isFinite(score.cost) && (!runnerUp || score.cost < runnerUp.cost)) runnerUp = score;
  return {
    score: winner.cost,
    runnerUp: runnerUp?.id ?? null,
    margin: runnerUp ? runnerUp.cost - winner.cost : null,
    tied: runnerUp?.cost === winner.cost,
  };
}

// A prediction in words: how far it got, how fast it ended, its closest gap and its hardest braking.
function predictionWords(p) {
  const parts = [];
  if (p.progressM !== null) parts.push(`${p.progressM.toFixed(1)} m on`);
  if (p.endSpeedMps !== null) parts.push(`ending at ${p.endSpeedMps.toFixed(1)} m/s`);
  if (p.minGapM !== null) parts.push(`closest gap ahead ${p.minGapM.toFixed(1)} m`);
  if (p.clearanceM !== null) parts.push(`side clearance ${p.clearanceM.toFixed(1)} m`);
  if (p.peakBrakeMps2 !== null && p.peakBrakeMps2 > 0.05)
    parts.push(`braking up to ${p.peakBrakeMps2.toFixed(1)} m/s²`);
  if (p.collision) parts.push(`a ${p.collision.kind ?? "collision"} with ${p.collision.id} at ${p.collision.atS} s`);
  return parts.length ? parts.join(", ") : "no prediction kept";
}

const ROUTE_WORDS = {
  pending: "new routes were on offer",
  selected: "the driver chose one of the routes on offer",
  first_option: "the first route on offer was taken",
  kept_current: "the current route was kept",
};

// The filters entries(), summarize() and the rest take, by name: a misspelt one throws instead of
// silently matching every decision.
export const TRACE_FILTERS = Object.freeze([
  "driver",
  "decidedBy",
  "reason",
  "candidate",
  "hazard",
  "rejectedBy",
  "question",
  "motion",
  "sinceMs",
  "untilMs",
  "executed",
  "partial",
  "track",
  "epoch",
]);

function checkFilters(filters) {
  if (filters === undefined || filters === null) return {};
  if (typeof filters !== "object" || Array.isArray(filters))
    throw new TypeError("Decision trace filters must be an object of names to values");
  for (const name of Object.keys(filters))
    if (!TRACE_FILTERS.includes(name))
      throw new TypeError(`Decision trace has no filter "${name}"; filters: ${TRACE_FILTERS.join(", ")}`);
  for (const name of ["sinceMs", "untilMs"])
    if (filters[name] !== undefined && !Number.isFinite(filters[name]))
      throw new TypeError(`Decision trace filter ${name} must be a finite time in milliseconds`);
  if (filters.sinceMs !== undefined && filters.untilMs !== undefined && filters.sinceMs > filters.untilMs)
    throw new RangeError("Decision trace filter sinceMs is after untilMs");
  return filters;
}

const csvCell = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const TRACE_CSV_COLUMNS = Object.freeze([
  "sequence",
  "simMs",
  "driver",
  "track",
  "decidedBy",
  "reason",
  "requestedId",
  "selectedId",
  "executedId",
  "motion",
  "partial",
  "offered",
  "asked",
  "hazards",
  "rejected",
]);

const seconds = (ms) => (ms === null ? "an unknown time" : `${(ms / 1000).toFixed(2)} s`);
const listed = (items) => (items.length ? items.join(", ") : "none");

function explainEntry(entry) {
  const lines = [
    `Decision ${entry.sequence} at ${seconds(entry.simMs)}: ${entry.driver} on the ${entry.track} track, decided ${entry.decidedBy}${entry.reason ? ` (${entry.reason})` : ""}.`,
    `Offered ${entry.offered.length} of ${entry.predictions.length} manoeuvres: ${listed(entry.offered)}. Asked: ${listed(entry.asked)}.`,
  ];
  if (entry.requestedId !== null && entry.requestedId !== entry.selectedId)
    lines.push(`The driver asked for ${entry.requestedId}; ${entry.selectedId ?? "nothing"} was taken instead.`);
  lines.push(
    entry.selectedId !== null && entry.executedId !== entry.selectedId
      ? `Executed ${entry.executedId} (${entry.motion}) in place of the chosen ${entry.selectedId}.`
      : `Executed ${entry.executedId} (${entry.motion}).`,
  );
  // (how the executed manoeuvre was predicted to go, when the trace kept its prediction)
  const ran = entry.predictions.find((prediction) => prediction.id === entry.executedId);
  if (ran) lines.push(`Predicted: ${predictionWords(ran)}.`);
  const standing = entry.policy?.standing;
  if (standing)
    lines.push(
      standing.runnerUp === null
        ? `It scored ${standing.score.toFixed(2)}, the only manoeuvre scored.`
        : standing.tied
          ? `It scored ${standing.score.toFixed(2)}, tied with ${standing.runnerUp} and taken first in offer order.`
          : `It scored ${standing.score.toFixed(2)}, ${standing.margin.toFixed(2)} better than ${standing.runnerUp}.`,
    );
  // (what the policy itself said about its pick, where it says: brain/rules.js, agents/cautious.js)
  const said = ["selection", "targetReason", "motionReason"]
    .map((key) => [key, entry.policy?.[key]])
    .filter(([, value]) => typeof value === "string" && value);
  if (said.length) lines.push(`Policy: ${said.map(([key, value]) => `${key} ${value}`).join(", ")}.`);
  const rejected = new Map();
  for (const prediction of entry.predictions)
    if (prediction.rejectedBy) count(rejected, `${prediction.rejectedBy}${prediction.flagged ? " (flagged)" : ""}`);
  if (rejected.size)
    lines.push(`Ruled out: ${[...rejected].map(([why, n]) => (n > 1 ? `${why} x${n}` : why)).join(", ")}.`);
  if (entry.hazards.length) lines.push(`Hazards: ${entry.hazards.join(", ")}.`);
  if (entry.pathHazard)
    lines.push(
      `The manoeuvre it was carrying out was predicted to meet ${entry.pathHazard.id ?? "something"}${Number.isFinite(entry.pathHazard.in_s) ? ` in ${entry.pathHazard.in_s} s` : ""}${entry.pathHazard.kind ? ` (${entry.pathHazard.kind})` : ""}.`,
    );
  if (entry.resolvedLocally?.length) lines.push(`Answered locally: ${entry.resolvedLocally.join(", ")}.`);
  const route = entry.route;
  if (route?.disposition && route.disposition !== "none")
    lines.push(
      `Route: ${ROUTE_WORDS[route.disposition] ?? route.disposition}${route.requested ? ` (asked for ${route.requested})` : ""}${route.installed ? `, installed ${route.installed}` : ""}.`,
    );
  const beams = entry.headlights;
  if (beams)
    lines.push(
      `Headlights: ${beams.applied ?? "unchanged"}${beams.defaulted ? " (left to the default)" : beams.requested ? ` as asked (${beams.requested})` : ""}.`,
    );
  if (entry.mustStop) lines.push("It had to stop.");
  if (entry.partial) lines.push("The model left a question to its default (partial).");
  return lines.join("\n");
}

export class DecisionTrace {
  #entries = [];
  #sequence = 0;
  #capacity;

  constructor(capacity = 60) {
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500)
      throw new RangeError("Decision trace capacity must be an integer from 1 to 500");
    this.#capacity = capacity;
  }

  record(decision, context, request, details) {
    const policy = context.policy.driver ? context.policy : null;
    const entry = {
      sequence: ++this.#sequence,
      epoch: request.epoch ?? null,
      simMs: measured(context.simMs),
      driver: context.driver,
      track: request.track ?? "guarded",
      decidedBy: decision.decidedBy,
      source: decision.meta?.source ?? null,
      reason: context.reason ?? null,
      partial: !!details.partial,
      requestedId: typeof details.requestedId === "string" ? details.requestedId : null,
      selectedId: details.selectedId ?? null,
      executedId: decision.chosenId,
      motion: decision.motion,
      route: details.route,
      headlights: details.headlights,
      mustStop: request.mustStop ?? null,
      hazards: [...(request.flags ?? [])],
      pathHazard: context.pathHazard ? { ...context.pathHazard } : null,
      asked: Object.keys(request.questions ?? {}),
      resolvedLocally: Object.keys(request.local ?? {}),
      offered: (request.eligible ?? []).map((candidate) => candidate.id),
      unflagged: context.clear ?? null,
      predictions: decision.candidates.map(predictionSummary),
      policy: policy ? { ...policy, standing: scoreStanding(policy, details.selectedId) } : null,
      spend: {
        inputTokens: measured(decision.meta?.input_tokens),
        outputTokens: measured(decision.meta?.output_tokens),
        costUsd: measured(decision.meta?.cost_usd),
        costKnown: decision.meta?.cost_known === true,
        callCounted: !!context.callCounted,
      },
    };
    this.#entries.push(entry);
    if (this.#entries.length > this.#capacity) this.#entries.shift();
  }

  get latest() {
    return this.#entries.length ? structuredClone(this.#entries.at(-1)) : null;
  }

  // How many decisions the trace keeps, and how many it holds now.
  get capacity() {
    return this.#capacity;
  }
  get size() {
    return this.#entries.length;
  }

  clear() {
    this.#entries.length = 0;
  }

  #matching(filters) {
    return this.#filter(checkFilters(filters));
  }

  #filter({
    driver,
    decidedBy,
    reason,
    candidate,
    hazard,
    rejectedBy,
    question,
    motion,
    sinceMs,
    untilMs,
    executed,
    partial,
    track,
    epoch,
  } = {}) {
    if (partial !== undefined && typeof partial !== "boolean")
      throw new TypeError("Decision trace filter partial must be true or false");
    return this.#entries.filter(
      (entry) =>
        (driver === undefined || entry.driver === driver) &&
        (executed === undefined || entry.executedId === executed) &&
        (partial === undefined || entry.partial === partial) &&
        (track === undefined || entry.track === track) &&
        (epoch === undefined || entry.epoch === epoch) &&
        (decidedBy === undefined || entry.decidedBy === decidedBy) &&
        (reason === undefined || entry.reason === reason) &&
        (candidate === undefined || entry.predictions.some((prediction) => prediction.id === candidate)) &&
        (hazard === undefined || entry.hazards.includes(hazard)) &&
        (rejectedBy === undefined || entry.predictions.some((prediction) => prediction.rejectedBy === rejectedBy)) &&
        (question === undefined || entry.asked.includes(question)) &&
        (motion === undefined || entry.motion === motion) &&
        (sinceMs === undefined || (entry.simMs !== null && entry.simMs >= sinceMs)) &&
        (untilMs === undefined || (entry.simMs !== null && entry.simMs <= untilMs)),
    );
  }

  entries(filters) {
    return structuredClone(this.#matching(filters));
  }

  // Where the executed manoeuvre changed from one matching decision to the next: the moments a drive
  // switched what it was doing, with who decided and why.
  switches(filters) {
    const out = [];
    let previous = null;
    for (const entry of this.#matching(filters)) {
      if (previous && previous.executedId !== entry.executedId)
        out.push({
          sequence: entry.sequence,
          simMs: entry.simMs,
          from: previous.executedId,
          to: entry.executedId,
          motion: entry.motion,
          decidedBy: entry.decidedBy,
          reason: entry.reason,
        });
      previous = entry;
    }
    return out;
  }

  // One decision in plain words (the latest without a sequence number), or null when the trace no
  // longer holds it.
  explain(sequence) {
    if (sequence !== undefined && !Number.isSafeInteger(sequence))
      throw new TypeError("Decision trace sequence must be a whole number");
    const entry =
      sequence === undefined ? this.#entries.at(-1) : this.#entries.find((item) => item.sequence === sequence);
    return entry ? explainEntry(entry) : null;
  }

  // The whole trace as plain data to save or share: no live objects, versioned so a reader can refuse a
  // format it does not know.
  export(filters) {
    return {
      format: "jev-decision-trace",
      version: 1,
      capacity: this.#capacity,
      entries: this.entries(filters),
    };
  }

  // Load a trace saved with export(): the same entries, read with the same methods. Refuses another format,
  // a version it does not know and entries out of order.
  static fromExport(data) {
    if (!data || typeof data !== "object" || data.format !== "jev-decision-trace")
      throw new TypeError("Not a decision trace export (format jev-decision-trace)");
    if (data.version !== 1) throw new RangeError(`Decision trace export version ${data.version} is not supported`);
    if (!Array.isArray(data.entries)) throw new TypeError("Decision trace export entries must be an array");
    const trace = new DecisionTrace(data.capacity);
    if (data.entries.length > trace.#capacity)
      throw new RangeError("Decision trace export holds more entries than its capacity");
    let last = 0;
    for (const [i, entry] of data.entries.entries()) {
      if (!entry || typeof entry !== "object" || !Number.isSafeInteger(entry.sequence) || entry.sequence <= last)
        throw new TypeError(`Decision trace export entry ${i} has no sequence after the one before it`);
      for (const field of ["predictions", "offered", "asked", "hazards"])
        if (!Array.isArray(entry[field]))
          throw new TypeError(`Decision trace export entry ${i} (decision ${entry.sequence}) has no ${field} list`);
      last = entry.sequence;
    }
    trace.#entries = structuredClone(data.entries);
    trace.#sequence = last;
    return trace;
  }

  // Where this trace and `other` (another DecisionTrace, or an export) first disagree, decision by decision
  // in order: the position, both sequence numbers and the first field that differs (when, who decided,
  // what ran and how, what was offered, asked or ruled out, the hazards). Null when every decision they both
  // hold agrees; `lengths` says when one simply holds more. For a replay against its original drive.
  compare(other) {
    const theirs = other instanceof DecisionTrace ? other.#entries : DecisionTrace.fromExport(other).#entries;
    const mine = this.#entries;
    const fields = [
      ["simMs", (e) => e.simMs],
      ["driver", (e) => e.driver],
      ["decidedBy", (e) => e.decidedBy],
      ["executedId", (e) => e.executedId],
      ["motion", (e) => e.motion],
      ["offered", (e) => e.offered.join(",")],
      ["asked", (e) => e.asked.join(",")],
      ["rejections", (e) => e.predictions.map((p) => `${p.id}:${p.rejectedBy ?? ""}`).join(",")],
      ["hazards", (e) => e.hazards.join(",")],
    ];
    for (let i = 0; i < Math.min(mine.length, theirs.length); i++)
      for (const [field, read] of fields) {
        const a = read(mine[i]),
          b = read(theirs[i]);
        if (a !== b)
          return { index: i, sequence: mine[i].sequence, otherSequence: theirs[i].sequence, field, mine: a, theirs: b };
      }
    return mine.length === theirs.length
      ? null
      : { index: Math.min(mine.length, theirs.length), lengths: [mine.length, theirs.length] };
  }

  // One line per matching decision: when, who, what ran and why, and the hazards.
  timeline(filters) {
    return this.#matching(filters).map((entry) => {
      const by = entry.reason ? `${entry.decidedBy}, ${entry.reason}` : entry.decidedBy;
      const hazards = entry.hazards.length ? ` [${entry.hazards.join(", ")}]` : "";
      return `#${entry.sequence} ${seconds(entry.simMs)} ${entry.driver}: ${entry.executedId} (${entry.motion}; ${by}; ${entry.offered.length} offered)${hazards}`;
    });
  }

  // What changed from decision `a` to decision `b` (sequence numbers): the manoeuvre and motion, what was
  // offered and asked, the hazards and each manoeuvre's rejection. Null when the trace holds neither.
  diff(a, b) {
    for (const sequence of [a, b])
      if (!Number.isSafeInteger(sequence)) throw new TypeError("Decision trace sequence must be a whole number");
    const from = this.#entries.find((entry) => entry.sequence === a);
    const to = this.#entries.find((entry) => entry.sequence === b);
    if (!from || !to) return null;
    const delta = (before, after) => ({
      added: after.filter((x) => !before.includes(x)),
      removed: before.filter((x) => !after.includes(x)),
    });
    const rejectedBy = (entry) => new Map(entry.predictions.map((p) => [p.id, p.rejectedBy]));
    const before = rejectedBy(from),
      after = rejectedBy(to);
    const rejections = {};
    for (const id of new Set([...before.keys(), ...after.keys()]))
      if ((before.get(id) ?? null) !== (after.get(id) ?? null))
        rejections[id] = {
          from: before.has(id) ? before.get(id) : "not offered",
          to: after.has(id) ? after.get(id) : "not offered",
        };
    return {
      from: a,
      to: b,
      elapsedMs: from.simMs !== null && to.simMs !== null ? to.simMs - from.simMs : null,
      executed: from.executedId === to.executedId ? null : { from: from.executedId, to: to.executedId },
      motion: from.motion === to.motion ? null : { from: from.motion, to: to.motion },
      driver: from.driver === to.driver ? null : { from: from.driver, to: to.driver },
      offered: delta(from.offered, to.offered),
      asked: delta(from.asked, to.asked),
      hazards: delta(from.hazards, to.hazards),
      rejections,
    };
  }

  // Runs of matching decisions that kept the same executed manoeuvre: what the car did, from when to
  // when, over how many decisions.
  holds(filters) {
    const out = [];
    for (const entry of this.#matching(filters)) {
      const last = out.at(-1);
      if (last && last.executedId === entry.executedId) {
        last.to = entry.sequence;
        last.endMs = entry.simMs;
        last.decisions++;
      } else
        out.push({
          executedId: entry.executedId,
          motion: entry.motion,
          from: entry.sequence,
          to: entry.sequence,
          startMs: entry.simMs,
          endMs: entry.simMs,
          decisions: 1,
        });
    }
    return out;
  }

  // The decision in effect at sim time `simMs`: the last one made at or before it, or null.
  at(simMs) {
    if (!Number.isFinite(simMs)) throw new TypeError("Decision trace time must be a finite number of milliseconds");
    let found = null;
    for (const entry of this.#entries) if (entry.simMs !== null && entry.simMs <= simMs) found = entry;
    return found ? structuredClone(found) : null;
  }

  // Why a manoeuvre was not taken: in how many matching decisions it was predicted, eligible and executed,
  // what ruled it out how often, and when it was last eligible and last ruled out.
  whyNot(candidateId, filters) {
    if (typeof candidateId !== "string" || !candidateId) throw new TypeError("whyNot needs a manoeuvre id");
    const out = {
      candidate: candidateId,
      predicted: 0,
      eligible: 0,
      executed: 0,
      rejectedBy: {},
      lastEligible: null,
      lastRejected: null,
    };
    for (const entry of this.#matching(filters)) {
      const prediction = entry.predictions.find((p) => p.id === candidateId);
      if (!prediction) continue;
      out.predicted++;
      if (entry.executedId === candidateId) out.executed++;
      if (prediction.eligible) {
        out.eligible++;
        out.lastEligible = entry.sequence;
      }
      if (prediction.rejectedBy) {
        out.rejectedBy[prediction.rejectedBy] = (out.rejectedBy[prediction.rejectedBy] ?? 0) + 1;
        out.lastRejected = { sequence: entry.sequence, by: prediction.rejectedBy, flagged: prediction.flagged };
      }
    }
    return out;
  }

  // When each hazard flag was raised: the runs of matching decisions that carried it.
  hazardSpans(filters) {
    const out = [];
    const open = new Map();
    for (const entry of this.#matching(filters)) {
      for (const [hazard, span] of open)
        if (!entry.hazards.includes(hazard)) {
          out.push(span);
          open.delete(hazard);
        }
      for (const hazard of entry.hazards) {
        const span = open.get(hazard);
        if (span) {
          span.to = entry.sequence;
          span.endMs = entry.simMs;
          span.decisions++;
        } else
          open.set(hazard, {
            hazard,
            from: entry.sequence,
            to: entry.sequence,
            startMs: entry.simMs,
            endMs: entry.simMs,
            decisions: 1,
          });
      }
    }
    out.push(...open.values());
    return out.sort((x, y) => x.from - y.from || (x.hazard < y.hazard ? -1 : 1));
  }

  // Decisions whose executed manoeuvre was predicted to come within `gapM` of what was ahead, or within
  // `clearanceM` of something alongside.
  closeCalls({ gapM = 2, clearanceM = 0.5, ...filters } = {}) {
    if (!Number.isFinite(gapM) || !Number.isFinite(clearanceM))
      throw new TypeError("closeCalls gapM and clearanceM must be finite distances");
    const out = [];
    for (const entry of this.#matching(filters)) {
      const ran = entry.predictions.find((p) => p.id === entry.executedId);
      if (!ran) continue;
      const gap = ran.minGapM !== null && ran.minGapM < gapM;
      const side = ran.clearanceM !== null && ran.clearanceM < clearanceM;
      if (gap || side)
        out.push({
          sequence: entry.sequence,
          simMs: entry.simMs,
          executedId: entry.executedId,
          minGapM: ran.minGapM,
          clearanceM: ran.clearanceM,
          why: gap && side ? "gap and clearance" : gap ? "gap" : "clearance",
        });
    }
    return out;
  }

  // Decisions the policy all but tied: its pick scored within `margin` of the runner-up.
  narrowMargins({ margin = 0.1, ...filters } = {}) {
    if (!Number.isFinite(margin) || margin < 0)
      throw new RangeError("narrowMargins margin must be a nonnegative number");
    const out = [];
    for (const entry of this.#matching(filters)) {
      const standing = entry.policy?.standing;
      if (standing?.margin === null || standing?.margin === undefined || standing.margin > margin) continue;
      out.push({
        sequence: entry.sequence,
        simMs: entry.simMs,
        executedId: entry.executedId,
        runnerUp: standing.runnerUp,
        margin: standing.margin,
        tied: standing.tied,
      });
    }
    return out;
  }

  // The matching decisions as CSV (TRACE_CSV_COLUMNS), one row each, for a spreadsheet.
  toCSV(filters) {
    const rows = [TRACE_CSV_COLUMNS.join(",")];
    for (const entry of this.#matching(filters)) {
      const rejected = entry.predictions.filter((p) => p.rejectedBy).map((p) => `${p.id}:${p.rejectedBy}`);
      rows.push(
        [
          entry.sequence,
          entry.simMs,
          entry.driver,
          entry.track,
          entry.decidedBy,
          entry.reason,
          entry.requestedId,
          entry.selectedId,
          entry.executedId,
          entry.motion,
          entry.partial,
          entry.offered.join(";"),
          entry.asked.join(";"),
          entry.hazards.join(";"),
          rejected.join(";"),
        ]
          .map(csvCell)
          .join(","),
      );
    }
    return `${rows.join("\n")}\n`;
  }

  summarize(filters) {
    const entries = this.#matching(filters);
    const drivers = new Map();
    const dispositions = new Map();
    const reasons = new Map();
    const motions = new Map();
    const applied = new Map();
    const rejections = new Map();
    const questionCounts = new Map();
    const hazards = new Map();
    let ties = 0;
    let partial = 0;
    let overridden = 0;
    let substituted = 0;
    let calls = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let unknownCosts = 0;
    for (const entry of entries) {
      count(drivers, entry.driver);
      count(dispositions, entry.decidedBy);
      addCount(reasons, entry.reason);
      count(motions, entry.motion);
      addCount(applied, entry.executedId);
      for (const prediction of entry.predictions) addCount(rejections, prediction.rejectedBy);
      for (const question of entry.asked) count(questionCounts, question);
      for (const hazard of entry.hazards) count(hazards, hazard);
      if (entry.policy?.standing?.tied) ties++;
      if (entry.partial) partial++;
      // (the harness ran something other than the policy's pick, or replaced the manoeuvre a driver asked for)
      if (entry.selectedId !== null && entry.executedId !== entry.selectedId) overridden++;
      if (entry.requestedId !== null && entry.requestedId !== entry.selectedId) substituted++;
      if (entry.spend.callCounted) {
        calls++;
        if (!entry.spend.costKnown) unknownCosts++;
      }
      inputTokens += entry.spend.inputTokens ?? 0;
      outputTokens += entry.spend.outputTokens ?? 0;
      costUsd += entry.spend.costUsd ?? 0;
    }
    return {
      decisions: entries.length,
      drivers: Object.fromEntries(drivers),
      dispositions: Object.fromEntries(dispositions),
      reasons: Object.fromEntries(reasons),
      motions: Object.fromEntries(motions),
      applied: Object.fromEntries(applied),
      rejections: Object.fromEntries(rejections),
      questionCounts: Object.fromEntries(questionCounts),
      hazards: Object.fromEntries(hazards),
      ties,
      partial,
      overridden,
      substituted,
      spend: { calls, inputTokens, outputTokens, costUsd, unknownCosts },
    };
  }
}
