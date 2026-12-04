// The data a debug overlay draws, as plain, JSON-ready values in sim coordinates (x east, y north, metres):
// each manoeuvre's predicted path coloured by what became of it, the lines the car is to stop at along its
// route, the vehicle it follows and the road users it sees. Nothing here draws, projects onto the ego's
// route hint or changes what it is handed, so a renderer, a test or the console can read a paused drive:
//
//   const url = new URL("js/brain/overlay-data.js", document.baseURI);
//   const o = await import(url);
//   const frame = o.overlayFrame(window.__jev.autopilot)

import { candidateStatus } from "./introspect.js";

const r2 = (x) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : null);
const point = (p) => (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [r2(p[0]), r2(p[1])] : null);

// Each simulated manoeuvre's predicted path (its forward-sim trace, every 0.1 s), with its status and,
// where its prediction met something, the point it did.
export function candidatePaths(candidates, executedId = null) {
  if (!Array.isArray(candidates)) throw new TypeError("Pass the list of sampled manoeuvres (candidates)");
  return candidates
    .filter((c) => Array.isArray(c?.trace) && c.trace.length > 1)
    .map((c) => {
      const points = c.trace.map(point).filter(Boolean);
      const hit = c.sim?.collision;
      // (the trace has a point every 0.1 s from the start: the one nearest the predicted contact)
      const at = hit && Number.isFinite(hit.t) ? points[Math.min(points.length - 1, Math.round(hit.t / 0.1))] : null;
      return {
        id: c.id,
        status: candidateStatus(c, executedId),
        rejectedBy: c.reject ?? null,
        points,
        end: points.at(-1),
        contact: at ? { at, with: hit.id, kind: hit.kind ?? null } : null,
      };
    });
}

// Where along its route the car is to stop or look, ahead of it: the control line, a give-way hold, a stop
// short of a crosswalk or a pedestrian, a junction it has no room past, and the destination.
export function stopMarks(snap) {
  if (!snap?.ego) throw new TypeError("Pass a sensing snapshot");
  const route = snap.route;
  if (!route || typeof route.pointAt !== "function" || !snap.routeProj) return [];
  const marks = [];
  const add = (kind, s, label) => {
    if (!Number.isFinite(s)) return;
    const p = route.pointAt(s);
    marks.push({ kind, s: r2(s), aheadM: r2(s - snap.routeProj.s), at: point(p), label });
  };
  const i = snap.intersection;
  if (i) {
    add("control_line", i.s_line_route, i.control === "signal" ? `${i.signal ?? "signal"} light` : i.control);
    if (i.give_way?.hold_s_route != null && i.give_way.hold_s_route !== i.s_line_route)
      add("give_way", i.give_way.hold_s_route, i.give_way.wait_for ? "give way" : "look");
  }
  if (snap.crosswalk_stop) add("crosswalk_stop", snap.crosswalk_stop.stop_s_route, "vehicle stopped at a crosswalk");
  if (snap.junction_box) add("junction_box", snap.junction_box.stop_s_route, "no room past the junction");
  if (snap.pedestrian) add("pedestrian", snap.pedestrian.s_route, "pedestrian crossing");
  if (snap.nav && Number.isFinite(snap.nav.remaining_m))
    add("destination", snap.routeProj.s + snap.nav.remaining_m, "destination");
  return marks.sort((a, b) => a.s - b.s);
}

// The line from the car to the vehicle it follows, with the gap sensing measured, or null.
export function leaderLink(snap) {
  if (!snap?.ego) throw new TypeError("Pass a sensing snapshot");
  const f = snap.following;
  const v = f?.vehicle;
  if (!f || !v || !Number.isFinite(v.x) || !Number.isFinite(v.y)) return null;
  return {
    id: f.id ?? null,
    kind: f.kind ?? null,
    from: point([snap.ego.x, snap.ego.y]),
    to: point([v.x, v.y]),
    gapM: r2(f.gap_m),
    closingMps: r2(f.closing_mps),
  };
}

// The road users sensing saw this cycle, each with its pose and kind.
export function observedMarks(snap) {
  if (!snap?.ego) throw new TypeError("Pass a sensing snapshot");
  return (snap.observed ?? [])
    .filter((o) => o && Number.isFinite(o.x) && Number.isFinite(o.y))
    .map((o) => ({
      id: o.id ?? null,
      kind: o.kind ?? (o.spec ? "car" : null),
      at: point([o.x, o.y]),
      heading: r2(o.psi),
      speedMps: r2(o.v),
    }));
}

// Everything above for the autopilot's latest snapshot and decision, as one JSON-ready frame (null
// before its first snapshot).
export function overlayFrame(autopilot) {
  if (!autopilot || typeof autopilot !== "object") throw new TypeError("Pass the autopilot");
  const snap = autopilot.snap;
  if (!snap) return null;
  const decision = autopilot.lastDecision;
  return {
    t: r2(snap.t),
    tick: snap.tick,
    ego: { at: point([snap.ego.x, snap.ego.y]), heading: r2(snap.ego.psi), speedMps: r2(snap.ego.v) },
    executing: autopilot.executing?.candidate?.id ?? null,
    paths: decision ? candidatePaths(decision.candidates ?? [], decision.chosenId) : [],
    stops: stopMarks(snap),
    leader: leaderLink(snap),
    observed: observedMarks(snap),
  };
}
