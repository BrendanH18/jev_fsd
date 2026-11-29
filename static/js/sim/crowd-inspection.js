// Opt-in diagnostics for the people on foot (sim/pedestrians.js), beside sim/world-inspection.js: their
// poses, speeds, ids, paths and waits. Read-only: nothing is stepped and no random number is drawn.
// `window.__jev.world.inspect().crowd` on a paused drive, or `inspectCrowd(world.crowd)` from a test.
//
// Each issue is { code, message, ...where }. An empty `issues` list means every check passed.

import { PED } from "./pedestrians.js";

export const CROWD_ISSUES = Object.freeze({
  crowd_list: "The crowd has no list of people.",
  crowd_duplicate: "The same person is listed twice.",
  crowd_id: "A person without an id, or two people sharing one.",
  crowd_pose: "A person's position, heading or speed is not finite.",
  crowd_speed: "A person moves backwards, or walks at a pace that is not a positive number.",
  crowd_footprint: "A person lost the pedestrian footprint collisions and sight lines use.",
  crowd_path: "A person's path is not a list of waypoints at finite points.",
  crowd_wait: "A person's waiting time is negative or not finite.",
});

const finite = (...numbers) => numbers.every(Number.isFinite);
// (a waypoint is { p: [x, y], cross?, round? })
const pointOk = (w) => Array.isArray(w?.p) && w.p.length >= 2 && finite(w.p[0], w.p[1]);

export function inspectCrowd(crowd) {
  const issues = [];
  const add = (code, where = {}) => issues.push({ code, message: CROWD_ISSUES[code], ...where });
  const list = crowd?.list;
  if (!Array.isArray(list)) {
    add("crowd_list");
    return { people: 0, walking: 0, crossing: 0, children: 0, issues };
  }
  if (new Set(list).size !== list.length) add("crowd_duplicate");
  const ids = new Set();
  let walking = 0,
    crossing = 0,
    children = 0;
  for (const p of list) {
    const id = p?.id ?? null;
    if (id == null || ids.has(id)) add("crowd_id", { id });
    else ids.add(id);
    if (!p) continue;
    if (!finite(p.x, p.y, p.psi, p.v)) add("crowd_pose", { id });
    else if (p.v < 0 || !(p.speed > 0) || !Number.isFinite(p.speed)) add("crowd_speed", { id, v: p.v, speed: p.speed });
    if (p.spec !== PED || p.kind !== "pedestrian") add("crowd_footprint", { id });
    if (!Array.isArray(p.path) || !p.path.every(pointOk)) add("crowd_path", { id });
    // (someone put down by a feature, off a bus say, starts without a wait)
    if (p.waiting !== undefined && (!Number.isFinite(p.waiting) || p.waiting < 0))
      add("crowd_wait", { id, waiting: p.waiting });
    if (p.v > 0.05) walking++;
    if (p.crossing) crossing++;
    if (p.child) children++;
  }
  return { people: list.length, walking, crossing, children, issues };
}
