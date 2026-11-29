// The Kitsilano drive the k2 sim-brain checks share (scripts/test_k2_sim-brain_*.mjs): a seeded Rules drive
// to a goal some 400 m off, with the city's features (`city: true`) or none, as the 500 batch's inspection
// check builds it. Not a test itself.
import { performance } from "node:perf_hooks";
globalThis.document ??= { querySelector: () => null };
const { load } = await import("./drive_lab_maps.mjs");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { browserRoute } = await import("../static/js/demo/routing.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { stepWorld } = await import("../static/js/sim/step.js");

export const map = load("kitsilano");
export const started = performance.now();
const free = freeDriveOptions();

export function drive({ seed = 1, city = true, brain = "rules", npcs = 16, weather = "dry" } = {}) {
  const world = new World(map, { seed, weather, ...(city ? free.world : {}) });
  const fleet = new NpcFleet(world, { count: npcs, seed, ...(city ? free.fleet : {}) });
  const autopilot = new Autopilot(world);
  autopilot.setBrain(brain);
  const { x, y, psi } = world.ego;
  for (const lane of map.lanes.values()) {
    const [gx, gy] = lane.pts.at(-1);
    const d = Math.hypot(gx - x, gy - y);
    if (d > 350 && d < 450) {
      const goal = { x: gx, y: gy };
      const data = browserRoute(map, { x, y, heading: psi }, goal);
      if (data) {
        world.route = new Route(data, map, world.ego.spec);
        // (a point as [x, y], as the benchmark and the app give it: sim/road-closures.js reads it so)
        world.destination = [gx, gy];
        break;
      }
    }
  }
  if (!world.route) throw new Error("the fixture found no route");
  autopilot.setEnabled(true);
  return { world, fleet, autopilot };
}

// Step a drive `seconds` at 60 Hz in lockstep, awaiting each decision; `each(k)` after every step.
export async function run(ctx, seconds, each = null, extra = {}) {
  const DT = 1 / 60;
  for (let k = 1; k <= Math.round(seconds * 60); k++) {
    stepWorld({ ...ctx, ...extra }, DT, ctx.world.t * 1000);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    if (each) await each(k);
  }
  return ctx;
}

// The fields of a drive two runs must agree on, as primitives (never a sim object: AGENTS.md).
export const state = ({ world, autopilot }) =>
  JSON.stringify({
    t: world.t,
    tick: world.tick,
    ego: [world.ego.x, world.ego.y, world.ego.psi, world.ego.v, world.ego.delta],
    npcs: world.npcs.map((n) => [n.id, n.x, n.y, n.psi, n.v]),
    peds: world.crowd.list.map((p) => [p.id, p.x, p.y, p.v]),
    parked: world.parked.list.length,
    violations: world.violations,
    decidedBy: autopilot.decidedBy,
    executing: autopilot.executing?.candidate?.id ?? null,
  });
