// Reviewing a drive's decisions after the fact (ROADMAP 9.2): who decided, where the driver stalled or
// braked without a reason on record, what it chose just before each audit counted something, and what
// the calls cost. These read a decision trace's entries (`trace.entries()`, or a saved export's `entries`)
// and change nothing; an incident list comes from sim/drive-log.js (`log.counterTimeline()`, `log.eventLog()`).
//
//   const r = await import(new URL("js/brain/decision-review.js", document.baseURI));
//   console.log(r.reviewMarkdown(trace.entries(), log.counterTimeline()))

// A Jev decision is kept under this many input tokens (AGENTS.md, docs/model-results.md).
export const INPUT_TOKEN_BUDGET = 5500;

const finite = Number.isFinite;
const round = (value, places = 3) => {
  const scale = 10 ** places;
  return finite(value) ? Math.round(value * scale) / scale : null;
};
const tally = (table, key) => {
  table[key] = (table[key] ?? 0) + 1;
};

function requireEntries(entries, what) {
  if (!Array.isArray(entries))
    throw new TypeError(`${what} takes a decision trace's entries (trace.entries(), or a saved export's entries)`);
  for (const [i, entry] of entries.entries())
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.predictions) || !Array.isArray(entry.offered))
      throw new TypeError(`${what}: entry ${i} is not a decision trace entry (it has no predictions or offer)`);
  return entries;
}
const executedPrediction = (entry) => entry.predictions.find((p) => p.id === entry.executedId) ?? null;

// The runs of consecutive entries for which `test` holds: from which decision to which, when, how many and
// how long (to the decision after the run, where there is one).
function runs(entries, test) {
  const out = [];
  let open = null;
  entries.forEach((entry, i) => {
    if (!test(entry)) {
      if (open) open.toMs = finite(entry.simMs) ? entry.simMs : open.toMs;
      open = null;
      return;
    }
    if (!open) {
      open = {
        fromSequence: entry.sequence,
        toSequence: entry.sequence,
        fromMs: entry.simMs,
        toMs: entry.simMs,
        decisions: 0,
        entries: [],
      };
      out.push(open);
    }
    open.toSequence = entry.sequence;
    open.toMs = entry.simMs;
    open.decisions++;
    open.entries.push(i);
  });
  for (const run of out) run.ms = finite(run.fromMs) && finite(run.toMs) ? run.toMs - run.fromMs : null;
  return out;
}

// Who decided, in counts and shares: the model, the car itself (`local`) or Rules after a timeout or a bad
// answer (`fallback`); how many model answers were partial; and the reasons given, by count.
export function decidedByShare(entries) {
  requireEntries(entries, "decidedByShare");
  const by = {},
    reasons = {};
  let partial = 0;
  for (const entry of entries) {
    tally(by, String(entry.decidedBy));
    if (entry.reason) tally(reasons, entry.reason);
    if (entry.partial) partial++;
  }
  const share = {};
  for (const [who, n] of Object.entries(by)) share[who] = round(n / entries.length);
  return { decisions: entries.length, by, share, partial, reasons };
}

// The runs of consecutive decisions Rules made in the driver's place, with the reasons given: a model
// that timed out once reads differently from one that was down for ten seconds.
export function fallbackRuns(entries) {
  requireEntries(entries, "fallbackRuns");
  return runs(entries, (entry) => entry.decidedBy === "fallback").map(({ entries: at, ...run }) => {
    const reasons = {};
    for (const i of at) tally(reasons, entries[i].reason ?? "unknown");
    return { ...run, reasons };
  });
}

// The time between one decision and the next: the shortest, the median and the longest, and the gaps of
// `lateMs` or more (a model that answered slowly leaves the car on its last manoeuvre that long).
export function decisionCadence(entries, { lateMs = 1000 } = {}) {
  requireEntries(entries, "decisionCadence");
  if (!finite(lateMs) || lateMs <= 0) throw new RangeError("decisionCadence lateMs must be milliseconds above 0");
  const gaps = [];
  for (let i = 1; i < entries.length; i++)
    if (finite(entries[i].simMs) && finite(entries[i - 1].simMs))
      gaps.push({ sequence: entries[i].sequence, gapMs: entries[i].simMs - entries[i - 1].simMs });
  const sorted = gaps.map((g) => g.gapMs).sort((a, b) => a - b);
  return {
    gaps: gaps.length,
    minMs: sorted.length ? sorted[0] : null,
    medianMs: sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null,
    maxMs: sorted.length ? sorted.at(-1) : null,
    late: gaps.filter((g) => g.gapMs >= lateMs),
  };
}

// Stalls: runs of `minMs` or more in which the car was told to stop although it did not have to
// (`mustStop` false) and a manoeuvre that passed every check and went somewhere was on offer. Each run
// says who decided and what the furthest-going clear manoeuvre was at its start.
export function stallSpans(entries, { minMs = 3000, progressM = 1 } = {}) {
  requireEntries(entries, "stallSpans");
  if (!finite(minMs) || minMs < 0) throw new RangeError("stallSpans minMs must be milliseconds of 0 or more");
  const wayOn = (entry) =>
    entry.predictions
      .filter((p) => p.eligible && !p.flagged && entry.offered.includes(p.id) && p.progressM > progressM)
      .sort((a, b) => b.progressM - a.progressM)[0] ?? null;
  const stalled = (entry) => entry.motion === "stop" && entry.mustStop !== true && wayOn(entry) !== null;
  return runs(entries, stalled)
    .filter((run) => run.ms !== null && run.ms >= minMs)
    .map(({ entries: at, ...run }) => {
      const by = {};
      for (const i of at) tally(by, String(entries[i].decidedBy));
      const first = wayOn(entries[at[0]]);
      return { ...run, by, wayOn: { id: first.id, progressM: first.progressM }, hazards: [...entries[at[0]].hazards] };
    });
}

// The decisions that braked hard: a stop answer, or a manoeuvre predicted to brake at `decel` m/s^2 or
// more. `unprompted` marks those with no hazard on record and no duty to stop, the brake checks.
export function hardBrakeChoices(entries, { decel = 3 } = {}) {
  requireEntries(entries, "hardBrakeChoices");
  if (!finite(decel) || decel <= 0) throw new RangeError("hardBrakeChoices decel must be above 0 m/s^2");
  const out = [];
  for (const entry of entries) {
    const ran = executedPrediction(entry);
    const braking = entry.executedId === "hard_brake" || (ran?.peakBrakeMps2 ?? 0) >= decel;
    if (!braking) continue;
    out.push({
      sequence: entry.sequence,
      simMs: entry.simMs,
      decidedBy: entry.decidedBy,
      reason: entry.reason,
      executedId: entry.executedId,
      motion: entry.motion,
      peakBrakeMps2: ran?.peakBrakeMps2 ?? null,
      hazards: [...entry.hazards],
      unprompted: entry.hazards.length === 0 && entry.mustStop !== true && !entry.pathHazard,
    });
  }
  return out;
}

// The decisions round a moment (sim milliseconds): those from `beforeMs` before it to `afterMs` after,
// and the sequence number of the one in effect at it.
export function reviewWindow(entries, simMs, { beforeMs = 5000, afterMs = 2000 } = {}) {
  requireEntries(entries, "reviewWindow");
  if (!finite(simMs)) throw new TypeError("reviewWindow takes a sim time in milliseconds");
  if (!finite(beforeMs) || beforeMs < 0 || !finite(afterMs) || afterMs < 0)
    throw new RangeError("reviewWindow beforeMs and afterMs must be milliseconds of 0 or more");
  let inEffect = null;
  for (const entry of entries) if (finite(entry.simMs) && entry.simMs <= simMs) inEffect = entry.sequence;
  return {
    simMs,
    inEffect,
    entries: entries.filter((e) => finite(e.simMs) && e.simMs >= simMs - beforeMs && e.simMs <= simMs + afterMs),
  };
}

// Where what ran was not what was asked for: the driver's request replaced (an invalid or ineligible
// choice, `replaced_request`), or the choice replaced by another manoeuvre (a stop answer's brake, the
// emergency brake: `replaced_choice`).
export function overrides(entries) {
  requireEntries(entries, "overrides");
  const out = [];
  for (const entry of entries) {
    const kind =
      entry.requestedId !== null && entry.requestedId !== entry.selectedId
        ? "replaced_request"
        : entry.selectedId !== null && entry.selectedId !== entry.executedId
          ? "replaced_choice"
          : null;
    if (kind)
      out.push({
        sequence: entry.sequence,
        simMs: entry.simMs,
        kind,
        requestedId: entry.requestedId,
        selectedId: entry.selectedId,
        executedId: entry.executedId,
        decidedBy: entry.decidedBy,
        reason: entry.reason,
      });
  }
  return out;
}

// What the calls cost: tokens in and out, dollars where known, the largest request, and the decisions
// whose request went over the input-token budget.
export function spendSummary(entries, { inputTokenBudget = INPUT_TOKEN_BUDGET } = {}) {
  requireEntries(entries, "spendSummary");
  if (!finite(inputTokenBudget) || inputTokenBudget <= 0)
    throw new RangeError("spendSummary inputTokenBudget must be a token count above 0");
  let calls = 0,
    input = 0,
    output = 0,
    cost = 0,
    costKnown = 0,
    largest = null;
  const over = [];
  for (const entry of entries) {
    const s = entry.spend;
    // (a decision made in the car carries a spend of zeros: no request went out, so it is no call)
    if (!s || !(s.inputTokens > 0 || s.outputTokens > 0 || s.costUsd > 0)) continue;
    calls++;
    input += s.inputTokens ?? 0;
    output += s.outputTokens ?? 0;
    if (s.costKnown && finite(s.costUsd)) {
      cost += s.costUsd;
      costKnown++;
    }
    if (finite(s.inputTokens)) {
      if (!largest || s.inputTokens > largest.inputTokens)
        largest = { sequence: entry.sequence, inputTokens: s.inputTokens };
      if (s.inputTokens > inputTokenBudget) over.push({ sequence: entry.sequence, inputTokens: s.inputTokens });
    }
  }
  return {
    decisions: entries.length,
    calls,
    inputTokens: input,
    outputTokens: output,
    meanInputTokens: calls ? Math.round(input / calls) : null,
    costUsd: costKnown ? round(cost, 6) : null,
    costKnownCalls: costKnown,
    largest,
    inputTokenBudget,
    overBudget: over,
  };
}

// For each incident ({ t } in sim seconds, as sim/drive-log.js gives a counter change or an event), the
// decision in effect when it happened: how old it was, who made it, what it ran and what it knew of.
export function incidentReview(entries, incidents) {
  requireEntries(entries, "incidentReview");
  if (!Array.isArray(incidents)) throw new TypeError("incidentReview takes a list of incidents with their sim time");
  return incidents.map((incident, i) => {
    if (!incident || !finite(incident.t)) throw new TypeError(`incidentReview: incident ${i} has no sim time \`t\``);
    const atMs = incident.t * 1000;
    let entry = null;
    for (const e of entries) if (finite(e.simMs) && e.simMs <= atMs) entry = e;
    const ran = entry ? executedPrediction(entry) : null;
    return {
      t: incident.t,
      what: incident.counter ?? incident.type ?? "incident",
      decision: entry
        ? {
            sequence: entry.sequence,
            ageMs: round(atMs - entry.simMs, 1),
            decidedBy: entry.decidedBy,
            reason: entry.reason,
            executedId: entry.executedId,
            motion: entry.motion,
            flagged: ran?.flagged === true,
            check: ran?.flagged ? ran.rejectedBy : null,
            hazards: [...entry.hazards],
          }
        : null,
    };
  });
}

// Changes of mind: the car left manoeuvre A for B and was back on A within `windowMs`. Many of them in a
// drive is a driver that cannot settle.
export function choiceChurn(entries, { windowMs = 2000 } = {}) {
  requireEntries(entries, "choiceChurn");
  if (!finite(windowMs) || windowMs <= 0) throw new RangeError("choiceChurn windowMs must be milliseconds above 0");
  // (the drive as holds of one manoeuvre each)
  const holds = [];
  for (const entry of entries) {
    const last = holds.at(-1);
    if (last && last.id === entry.executedId) continue;
    holds.push({ id: entry.executedId, sequence: entry.sequence, simMs: entry.simMs });
  }
  const flips = [];
  for (let i = 2; i < holds.length; i++)
    if (
      holds[i].id === holds[i - 2].id &&
      finite(holds[i].simMs) &&
      finite(holds[i - 1].simMs) &&
      holds[i].simMs - holds[i - 1].simMs <= windowMs
    )
      flips.push({
        sequence: holds[i].sequence,
        simMs: holds[i].simMs,
        from: holds[i - 1].id,
        backTo: holds[i].id,
        awayMs: holds[i].simMs - holds[i - 1].simMs,
      });
  return { switches: Math.max(0, holds.length - 1), flips: flips.length, list: flips };
}

// How often each question was put to the driver and how often the car answered it itself, as counts and
// as a share of all decisions.
export function questionShare(entries) {
  requireEntries(entries, "questionShare");
  const table = new Map();
  const row = (id) => {
    if (!table.has(id)) table.set(id, { question: id, asked: 0, local: 0, askedShare: 0 });
    return table.get(id);
  };
  for (const entry of entries) {
    for (const id of entry.asked ?? []) row(id).asked++;
    for (const id of entry.resolvedLocally ?? []) row(id).local++;
  }
  return [...table.values()]
    .map((r) => ({ ...r, askedShare: entries.length ? round(r.asked / entries.length) : 0 }))
    .sort((a, b) => b.asked - a.asked || a.question.localeCompare(b.question));
}

const seconds = (ms) => (finite(ms) ? `${(ms / 1000).toFixed(2)} s` : "an unknown time");

// The review of one drive as Markdown: who decided, the stalls, the unprompted hard braking, the changes
// of mind, the spend, and for each incident the decision in effect.
export function reviewMarkdown(entries, incidents = []) {
  const who = decidedByShare(entries);
  const lines = ["## Decisions", ""];
  lines.push(
    `${who.decisions} decisions: ${
      Object.entries(who.by)
        .map(([name, n]) => `${n} ${name}`)
        .join(", ") || "none"
    }${who.partial ? `, ${who.partial} partial` : ""}.`,
  );
  const cadence = decisionCadence(entries);
  if (cadence.gaps)
    lines.push(
      `Time between decisions: median ${seconds(cadence.medianMs)}, longest ${seconds(cadence.maxMs)}, ${cadence.late.length} of a second or more.`,
    );
  const fallbacks = fallbackRuns(entries);
  if (fallbacks.length)
    lines.push(
      `Rules stood in ${fallbacks.length} time${fallbacks.length > 1 ? "s" : ""}, the longest for ${Math.max(...fallbacks.map((f) => f.decisions))} decisions.`,
    );
  const stalls = stallSpans(entries);
  lines.push("", "## Stalls", "");
  if (!stalls.length) lines.push("None.");
  for (const s of stalls)
    lines.push(
      `- From ${seconds(s.fromMs)} for ${seconds(s.ms)}: stopped with \`${s.wayOn.id}\` on offer (${s.wayOn.progressM.toFixed(1)} m on).`,
    );
  const brakes = hardBrakeChoices(entries).filter((b) => b.unprompted);
  lines.push("", "## Hard braking with no hazard on record", "");
  if (!brakes.length) lines.push("None.");
  for (const b of brakes) lines.push(`- ${seconds(b.simMs)}: \`${b.executedId}\`, decided ${b.decidedBy}.`);
  const churn = choiceChurn(entries);
  lines.push("", "## Changes of mind", "", `${churn.flips} in ${churn.switches} switches.`);
  const spend = spendSummary(entries);
  if (spend.calls)
    lines.push(
      "",
      "## Spend",
      "",
      `${spend.calls} calls, ${spend.inputTokens} tokens in and ${spend.outputTokens} out${spend.costUsd === null ? "" : `, $${spend.costUsd.toFixed(4)}`}; ${spend.overBudget.length} over ${spend.inputTokenBudget} input tokens.`,
    );
  if (incidents.length) {
    lines.push("", "## Incidents", "");
    for (const item of incidentReview(entries, incidents))
      lines.push(
        item.decision
          ? `- ${item.t.toFixed(2)} s, ${item.what}: decision ${item.decision.sequence} (${item.decision.decidedBy}, ${Math.round(item.decision.ageMs)} ms earlier) was running \`${item.decision.executedId}\`${item.decision.flagged ? `, flagged by ${item.decision.check}` : ""}.`
          : `- ${item.t.toFixed(2)} s, ${item.what}: before the first decision on record.`,
      );
  }
  return `${lines.join("\n")}\n`;
}
