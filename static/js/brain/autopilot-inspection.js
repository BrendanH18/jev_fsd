// Opt-in diagnostics for the autopilot (brain/brain.js), beside sim/world-inspection.js: its driver,
// epoch, track, counters, the manoeuvre it is carrying out and its decision clock. Read-only: it starts no
// decision, aborts no request and reads no wall clock. `inspectAutopilot(window.__jev.autopilot)`.
//
// Each issue is { code, message, ...where }. An empty `issues` list means every check passed.

import { TRACKS } from "./tracks.js";

export const AUTOPILOT_ISSUES = Object.freeze({
  autopilot_brain: "The selected driver is not among the loaded drivers, so nothing would decide.",
  autopilot_epoch: "The epoch is not a whole, nonnegative count.",
  autopilot_track: "The track is neither guarded nor open.",
  autopilot_decided_by:
    "A decided-by count is not a whole, nonnegative number, or more partial decisions than model ones.",
  autopilot_totals: "A spend or decision total is negative or not finite.",
  autopilot_flagged: "A flagged-choice count is not a whole, positive number.",
  autopilot_executing: "The manoeuvre being carried out has no candidate, no law kind or a start that is not finite.",
  autopilot_in_flight: "A decision request is in flight while the autopilot is off.",
  autopilot_clock:
    "The last decision started after the World's sim time: a wall-clock time reached the decision clock, which replays cannot repeat.",
  autopilot_world: "The autopilot drives a World other than the one inspected.",
  autopilot_snapshot:
    "The autopilot's latest snapshot is from later than the World it drives: it was taken in another World.",
  autopilot_deadlock: "The deadlock detector's standing time is negative or not finite, so it can never call a creep.",
});

const count = (n) => Number.isSafeInteger(n) && n >= 0;

export function inspectAutopilot(autopilot, world = autopilot?.world) {
  const issues = [];
  const add = (code, where = {}) => issues.push({ code, message: AUTOPILOT_ISSUES[code], ...where });
  if (!autopilot || typeof autopilot !== "object") throw new TypeError("inspectAutopilot requires an autopilot");
  const brains = autopilot.brains ?? {};
  if (!Object.hasOwn(brains, autopilot.brainName) || !brains[autopilot.brainName])
    add("autopilot_brain", { driver: autopilot.brainName ?? null });
  if (!count(autopilot.epoch)) add("autopilot_epoch", { epoch: autopilot.epoch ?? null });
  if (!TRACKS.includes(autopilot.track)) add("autopilot_track", { track: autopilot.track ?? null });
  const by = autopilot.decidedBy ?? {};
  for (const key of ["model", "partial", "local", "fallback"])
    if (!count(by[key])) add("autopilot_decided_by", { key, value: by[key] ?? null });
  if (count(by.partial) && count(by.model) && by.partial > by.model)
    add("autopilot_decided_by", { key: "partial", value: by.partial, model: by.model });
  const totals = autopilot.totals ?? {};
  for (const key of ["tokens", "cost", "decisions", "calls"])
    if (!Number.isFinite(totals[key]) || totals[key] < 0) add("autopilot_totals", { key, value: totals[key] ?? null });
  for (const [check, n] of Object.entries(autopilot.flaggedChoices ?? {}))
    if (!Number.isSafeInteger(n) || n < 1) add("autopilot_flagged", { check, value: n });
  const ex = autopilot.executing;
  if (ex) {
    const kind = ex.law?.kind;
    if (!ex.candidate || typeof ex.candidate.id !== "string" || typeof kind !== "string" || !Number.isFinite(ex.s0))
      add("autopilot_executing", { candidate: ex.candidate?.id ?? null, kind: kind ?? null, s0: ex.s0 ?? null });
  }
  if (autopilot.inFlight && !autopilot.enabled) add("autopilot_in_flight");
  // (sim time in ms; a step's `now` is world.t * 1000, so the last start is never later than that)
  if (world && Number.isFinite(autopilot.lastStart) && autopilot.lastStart > world.t * 1000 + 1e-6)
    add("autopilot_clock", { lastStart: autopilot.lastStart, simMs: world.t * 1000 });
  if (world && autopilot.world !== world) add("autopilot_world");
  const snap = autopilot.snap;
  if (world && snap && (snap.tick > world.tick || snap.t > world.t))
    add("autopilot_snapshot", { tick: snap.tick ?? null, worldTick: world.tick });
  const stopped = autopilot.deadlock?.stoppedFor;
  if (autopilot.deadlock && (!Number.isFinite(stopped) || stopped < 0))
    add("autopilot_deadlock", { stoppedFor: stopped ?? null });
  return {
    driver: autopilot.brainName ?? null,
    enabled: !!autopilot.enabled,
    epoch: autopilot.epoch ?? null,
    track: autopilot.track ?? null,
    executing: ex?.candidate?.id ?? null,
    override: !!ex?.override,
    waiting: !!autopilot.inFlight,
    decisions: totals.decisions ?? null,
    issues,
  };
}
