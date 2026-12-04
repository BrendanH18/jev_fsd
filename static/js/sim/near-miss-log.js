// How close the car came to everyone else: a log of the smallest gap to each road user and roadside object
// during a drive, with the time, the speeds and the side it was on, so a drive that hit nothing can still be
// read for the passes that were too close. It reads the World after a step and never writes to it.
//
//   const { NearMissLog } = await import(new URL("js/sim/near-miss-log.js", document.baseURI));
//   const misses = new NearMissLog(); // then, after every stepWorld: misses.note(world)
//   console.table(misses.report({ underM: 1 }))

import { boxGap } from "./collision.js";

const finite = Number.isFinite;
const round = (value, places = 2) => (finite(value) ? Number(value.toFixed(places)) : null);

// Where a point is from the car: "ahead", "behind", "left" or "right".
function sideOf(ego, x, y) {
  const bearing = Math.atan2(y - ego.y, x - ego.x) - ego.psi;
  const a = Math.atan2(Math.sin(bearing), Math.cos(bearing));
  if (Math.abs(a) < Math.PI / 4) return "ahead";
  if (Math.abs(a) > (3 * Math.PI) / 4) return "behind";
  return a > 0 ? "left" : "right";
}

export class NearMissLog {
  #closest = new Map(); // the object itself -> its closest approach (never handed out)
  #reach;

  // `reachM`: objects further off than this are not measured.
  constructor({ reachM = 8 } = {}) {
    if (!finite(reachM) || reachM <= 0 || reachM > 50)
      throw new RangeError("NearMissLog reachM must be metres above 0, up to 50");
    this.#reach = reachM;
  }

  get size() {
    return this.#closest.size;
  }

  // Measure the gaps as the World stands after a step. Returns how many objects were in reach.
  note(world) {
    const ego = world?.ego;
    if (typeof ego?.obb !== "function" || typeof world.obstaclesNear !== "function")
      throw new TypeError("NearMissLog.note takes a World with a car in it");
    const box = ego.obb();
    const [cx, cy] = box.center;
    const reach = this.#reach + box.halfLength;
    let near = 0;
    for (const other of world.obstaclesNear(cx, cy, reach)) {
      if (typeof other?.obb !== "function") continue;
      const theirs = other.obb();
      const gap = boxGap(box, theirs);
      if (!(gap <= this.#reach)) continue;
      near++;
      const best = this.#closest.get(other);
      if (best && best.gap_m <= gap) continue;
      this.#closest.set(other, {
        t: world.t,
        kind: other.kind ?? "vehicle",
        id: other.id ?? null,
        gap_m: gap,
        side: sideOf({ x: cx, y: cy, psi: ego.psi }, ...theirs.center),
        car_kmh: Math.abs(ego.v) * 3.6,
        other_kmh: Math.abs(other.v ?? 0) * 3.6,
      });
    }
    return near;
  }

  // The closest approach to each one, the closest first. `movingKmh` leaves out those passed more slowly
  // than that (a queue at a light), and `kind` keeps one kind ("pedestrian").
  report({ underM = Infinity, movingKmh = 5, kind = null, top = Infinity } = {}) {
    return [...this.#closest.values()]
      .filter((row) => row.gap_m < underM && row.car_kmh >= movingKmh && (kind === null || row.kind === kind))
      .sort((a, b) => a.gap_m - b.gap_m || a.t - b.t)
      .slice(0, top)
      .map((row) => ({
        ...row,
        t: round(row.t),
        gap_m: round(row.gap_m),
        car_kmh: round(row.car_kmh, 1),
        other_kmh: round(row.other_kmh, 1),
      }));
  }

  clear() {
    this.#closest.clear();
  }
}
