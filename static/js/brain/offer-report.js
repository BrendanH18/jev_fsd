// Read-only views of what one decision put before the driver: how the offer changed since the last
// decision, how much room it left to do well or badly, a manoeuvre's law in words, and where the decision
// state's bytes go. brain/introspect.js explains one manoeuvre and one snapshot; these compare and
// measure. Nothing here changes a candidate, a snapshot or a request.
//
//   const o = await import(new URL("js/brain/offer-report.js", document.baseURI));
//   const d = window.__jev.autopilot.lastDecision; o.offerLatitude(d.candidates); o.stateBudget(d.state)

import { MAX_STATE_BYTES } from "./model-contract.js";

const finite = Number.isFinite;
const round = (value, places = 2) => {
  const scale = 10 ** places;
  return finite(value) ? Math.round(value * scale) / scale : null;
};

function requireCandidates(candidates, what) {
  if (!Array.isArray(candidates))
    throw new TypeError(`${what} takes a decision's candidates (autopilot.lastDecision.candidates)`);
  for (const [i, c] of candidates.entries())
    if (!c || typeof c !== "object" || typeof c.id !== "string" || !c.law)
      throw new TypeError(`${what}: candidate ${i} has no id or law`);
  return candidates;
}
const standing = (c) => (c.eligible === true ? (c.flagged ? "flagged" : "eligible") : "rejected");

// A manoeuvre's law in words: what it steers by, its speed ceiling, where it stops and how far to the side
// it goes. `explainCandidate` (brain/introspect.js) says how the manoeuvre fared; this says what it is.
export function lawWords(law) {
  if (!law || typeof law !== "object") throw new TypeError("lawWords takes a manoeuvre's law (candidate.law)");
  const parts = [`${typeof law.kind === "string" ? law.kind : "unknown"} law`];
  if (finite(law.vTarget)) parts.push(`up to ${law.vTarget.toFixed(1)} m/s (${Math.round(law.vTarget * 3.6)} km/h)`);
  if (finite(law.stopAtRoute)) parts.push(`stopping ${law.stopAtRoute.toFixed(1)} m along the route`);
  else if (finite(law.stopAt)) parts.push(`stopping in ${law.stopAt.toFixed(1)} m`);
  if (finite(law.offset) && Math.abs(law.offset) >= 0.05)
    parts.push(`${Math.abs(law.offset).toFixed(1)} m ${law.offset > 0 ? "right" : "left"} of the route`);
  if (law.detour) parts.push("on a detour line");
  if (Array.isArray(law.slowTo) && law.slowTo.length)
    parts.push(`${law.slowTo.length} speed restriction${law.slowTo.length > 1 ? "s" : ""} on the way`);
  if (law.steerAtStop) parts.push("finishing its sideways move as it stops");
  return parts.join(", ");
}

// What changed in the offer from one decision's candidates to the next: the manoeuvres that appeared and
// went, and those whose standing changed (eligible, flagged or rejected, with the check).
export function candidateDiff(before, after) {
  requireCandidates(before, "candidateDiff");
  requireCandidates(after, "candidateDiff");
  const was = new Map(before.map((c) => [c.id, c])),
    now = new Map(after.map((c) => [c.id, c]));
  const changed = [];
  for (const [id, c] of now) {
    const old = was.get(id);
    if (!old) continue;
    if (standing(old) !== standing(c) || (old.reject ?? null) !== (c.reject ?? null))
      changed.push({
        id,
        from: standing(old),
        to: standing(c),
        wasRejectedBy: old.reject ?? null,
        rejectedBy: c.reject ?? null,
      });
  }
  return {
    added: [...now.keys()].filter((id) => !was.has(id)),
    removed: [...was.keys()].filter((id) => !now.has(id)),
    changed,
    same: changed.length === 0 && was.size === now.size && [...now.keys()].every((id) => was.has(id)),
  };
}

// How much the offer left to the driver (ROADMAP 4.1's latitude, for one decision): how many manoeuvres
// passed every check, the spread of their predicted progress and end speed, and the closest any of them
// was predicted to come to something. `choice` is false when one manoeuvre or none is left, or when every
// one left ends up in the same place (within `sameM` metres and `sameMps`).
export function offerLatitude(candidates, { sameM = 1, sameMps = 0.5 } = {}) {
  requireCandidates(candidates, "offerLatitude");
  const clear = candidates.filter((c) => c.eligible === true && !c.flagged && c.sim);
  const range = (field) => {
    const values = clear.map((c) => c.sim[field]).filter(finite);
    return values.length ? { min: round(Math.min(...values)), max: round(Math.max(...values)) } : null;
  };
  const progress = range("progress_m"),
    endSpeed = range("end_speed");
  const gaps = clear.flatMap((c) => [c.sim.min_gap_m, c.sim.min_clearance_m]).filter(finite);
  const spread = progress ? progress.max - progress.min : 0,
    speedSpread = endSpeed ? endSpeed.max - endSpeed.min : 0;
  return {
    offered: candidates.length,
    clear: clear.length,
    flagged: candidates.filter((c) => c.eligible === true && c.flagged).length,
    rejected: candidates.filter((c) => c.eligible !== true).length,
    progress_m: progress,
    end_speed_mps: endSpeed,
    tightest_m: gaps.length ? round(Math.min(...gaps)) : null,
    choice: clear.length > 1 && (spread > sameM || speedSpread > sameMps),
  };
}

const bytes = (value) => new TextEncoder().encode(JSON.stringify(value) ?? "").length;

// Where a decision state's bytes go: each top-level field's size as JSON, the largest first, the total
// and how much of the server's limit (MAX_STATE_BYTES, brain/model-contract.js) it takes. For keeping a
// decision's input small: the field that grew is the one to trim.
export function stateBudget(state) {
  if (!state || typeof state !== "object" || Array.isArray(state))
    throw new TypeError("stateBudget takes a decision state (autopilot.lastDecision.state)");
  const fields = Object.entries(state)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => ({ field: name, bytes: bytes(value), items: Array.isArray(value) ? value.length : null }))
    .sort((a, b) => b.bytes - a.bytes || a.field.localeCompare(b.field));
  const total = bytes(state);
  return {
    bytes: total,
    limit: MAX_STATE_BYTES,
    share: round(total / MAX_STATE_BYTES, 3),
    over: total > MAX_STATE_BYTES,
    fields: fields.map((f) => ({ ...f, share: total ? round(f.bytes / total, 3) : 0 })),
  };
}
