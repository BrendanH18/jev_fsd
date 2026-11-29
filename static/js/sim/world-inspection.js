// Opt-in diagnostics for a World as a whole: its clock, weather and grip, the driven car, the ids of
// everything on the road, the route's tracking hint, the counters and each registered feature's
// state slots. Read-only, like sim/traffic-inspection.js and sim/parking-inspection.js: nothing is
// stepped, pruned or drawn from a random stream. Call `window.__jev.world.inspect()` on a paused
// drive, or `inspectWorld(world)` from a test.
//
// Each issue is { code, message, ...where }. An empty `issues` list means every check passed.

import { FEATURES } from "./features/index.js";
import { ROAD } from "./vehicle.js";
import { WEATHER } from "./weather.js";

export const WORLD_ISSUES = Object.freeze({
  world_clock: "A simulation time that is negative or not finite, or a tick that is not a whole count.",
  world_weather: "A weather name that is not one of the presets.",
  weather_grip: "The global road grip differs from this World's weather: another World set its own since.",
  ego_pose: "The driven car's position, heading or speed is not finite.",
  ego_id: "The driven car has an id; traffic code tells it from the rest by having none.",
  ego_in_traffic: "The driven car is listed among the traffic.",
  traffic_duplicate: "The same vehicle listed twice among the traffic.",
  vehicle_duplicate_id:
    "Two road users (traffic or parked cars) share an id, which replays and the renderer would confuse.",
  route_hint: "The route's tracking hint is not a segment of its polyline, so the ego's route position is lost.",
  violation_counter: "A violation counter that is negative or not finite.",
  feature_calls: "A registered feature's calls are not a Map.",
  feature_seen: "A registered feature's seen flag is not true or false.",
  events: "The per-step events are not an array.",
  event_type: "A per-step event without a type, which the HUD, the trace and the metrics cannot file.",
  stuck_time: "The time the car has stood stuck is negative or not finite, so the creep never starts.",
  destination:
    "The destination is not an [x, y] point of finite metres; features that plan round a closed road read it so.",
});

const finite = (...numbers) => numbers.every(Number.isFinite);
function issue(out, code, where = {}) {
  out.push({ code, message: WORLD_ISSUES[code], ...where });
}

export function inspectWorld(world) {
  const issues = [];
  if (!(world?.t >= 0) || !Number.isFinite(world.t) || !Number.isSafeInteger(world?.tick) || world.tick < 0)
    issue(issues, "world_clock", { t: world?.t ?? null, tick: world?.tick ?? null });
  const preset = Object.hasOwn(WEATHER, world?.weather) ? WEATHER[world.weather] : null;
  if (!preset) issue(issues, "world_weather", { weather: world?.weather ?? null });
  else if (ROAD.mu !== preset.mu)
    issue(issues, "weather_grip", { weather: world.weather, mu: ROAD.mu, expected: preset.mu });

  const ego = world?.ego;
  if (!ego || !finite(ego.x, ego.y, ego.psi, ego.v)) issue(issues, "ego_pose");
  if (ego && ego.id != null) issue(issues, "ego_id", { id: ego.id });
  const npcs = Array.isArray(world?.npcs) ? world.npcs : [];
  if (ego && npcs.includes(ego)) issue(issues, "ego_in_traffic");
  if (new Set(npcs).size !== npcs.length) issue(issues, "traffic_duplicate");
  const seen = new Set();
  for (const v of [...npcs, ...(world?.parked?.list ?? [])]) {
    const id = v?.id;
    if (id == null) continue;
    if (seen.has(id)) issue(issues, "vehicle_duplicate_id", { id });
    seen.add(id);
  }

  const route = world?.route;
  if (route) {
    const segments = Array.isArray(route.pts) ? route.pts.length - 1 : 0;
    // (a one-point route has no segment: its hint stays 0)
    if (!Number.isInteger(route.hint) || route.hint < 0 || route.hint > Math.max(0, segments - 1))
      issue(issues, "route_hint", { hint: route.hint ?? null, segments });
  }

  for (const [name, value] of Object.entries(world?.violations ?? {}))
    if (!Number.isFinite(value) || value < 0) issue(issues, "violation_counter", { counter: name, value });

  for (const f of FEATURES) {
    if (f.calls && !(world?.[f.calls] instanceof Map))
      issue(issues, "feature_calls", { feature: f.key, slot: f.calls });
    if (f.seen && typeof world?.[f.seen] !== "boolean") issue(issues, "feature_seen", { feature: f.key, slot: f.seen });
  }
  if (!Array.isArray(world?.events)) issue(issues, "events");
  else
    world.events.forEach((event, index) => {
      if (typeof event?.type !== "string" || !event.type) issue(issues, "event_type", { index });
    });
  const goal = world?.destination;
  if (goal != null && !(Array.isArray(goal) && goal.length >= 2 && finite(goal[0], goal[1])))
    issue(issues, "destination", { destination: Array.isArray(goal) ? goal.slice(0, 2) : typeof goal });
  if (world?.stuckFor !== undefined && (!Number.isFinite(world.stuckFor) || world.stuckFor < 0))
    issue(issues, "stuck_time", { stuckFor: world.stuckFor });
  return {
    t: world?.t ?? null,
    tick: world?.tick ?? null,
    weather: world?.weather ?? null,
    traffic: npcs.length,
    issues,
  };
}
