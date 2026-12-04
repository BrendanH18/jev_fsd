// Why the car can or cannot see something: the answer the simulation gives (World.sees), with what decided
// it. For "why did it not brake for that pedestrian?", and for placing a hidden hazard.
//
//   const { explainSight } = await import(new URL("js/sim/sight-report.js", document.baseURI));
//   const w = window.__jev.world; w.npcs.map((n) => explainSight(w, n).text)

import { DAYLIGHT_RANGE_M, Visibility } from "./visibility.js";
import { current as weather } from "./weather.js";

const round = (value) => Math.round(value * 10) / 10;

// What sets the range when something is too far off: the sun's glare, the dark, the weather or plain distance.
function limitedBy(visibility, observer, x, y) {
  const lit = visibility.lightRangeAt(observer, x, y);
  if (visibility.glare && visibility.glare(observer, x, y) < lit) return "sun glare";
  if (lit < Math.min(weather.visibility, DAYLIGHT_RANGE_M)) return "darkness";
  return weather.visibility < DAYLIGHT_RANGE_M ? "the weather" : "distance";
}

// `target` is a road user or object of the World (anything with a body), or a bare point { x, y }. Returns
// { seen, reason, distance_m, range_m, text }: `reason` is "clear", "range", "building" or "hidden" (a
// vehicle, a snowbank or another thing a feature puts in the way), with `limited_by` for a range and
// `building` (its place in the map's list and its height) for a building.
export function explainSight(world, target, observer = world?.ego) {
  if (!world?.visibility || !observer) throw new TypeError("explainSight takes a World and something in it");
  const body = typeof target?.obb === "function";
  const [x, y] = body ? target.obb().center : [target?.x, target?.y];
  if (!Number.isFinite(x) || !Number.isFinite(y))
    throw new TypeError("explainSight takes an object of the World, or a point { x, y }");
  const { visibility } = world;
  const distance = Math.hypot(x - observer.x, y - observer.y),
    range = visibility.rangeAt(observer, x, y);
  const seen = body ? world.sees(observer, target) : visibility.canSee(observer, x, y);
  const out = { seen, reason: "clear", distance_m: round(distance), range_m: round(range) };
  const what = `${round(distance)} m away`;
  if (seen) return { ...out, text: `Seen, ${what}.` };
  if (distance > range) {
    const by = limitedBy(visibility, observer, x, y);
    return {
      ...out,
      reason: "range",
      limited_by: by,
      text: `Not seen, ${what}: ${by} limits sight to ${round(range)} m.`,
    };
  }
  const from = [observer.x, observer.y];
  if (visibility.occluded(from, [x, y])) {
    const list = world.map.pack?.buildings ?? [];
    const index = list.findIndex((b) => new Visibility({ pack: { buildings: [b] } }).occluded(from, [x, y]));
    const building = index < 0 ? null : { index, height_m: round(list[index].h) };
    return {
      ...out,
      reason: "building",
      building,
      text: `Not seen, ${what}: a building ${building ? `${building.height_m} m high ` : ""}is in the way.`,
    };
  }
  return { ...out, reason: "hidden", text: `Not seen, ${what}: a vehicle or something at the roadside is in the way.` };
}
