// Read-only reports on a built route (map/route.js): what it asks of a driver, where its curves and
// limits are, how it reads as directions and where two routes part. Every projection here passes a hint
// or reads the polyline directly, so none of them moves the route's tracking hint (`route.hint`), and none
// is called during a drive.
//
//   const r = await import(new URL("js/map/route-report.js", document.baseURI));
//   r.routeDirections(window.__jev.world.route)

import { dist } from "./mapdata.js";

const round = (value, places = 1) => {
  const scale = 10 ** places;
  return Number.isFinite(value) ? Math.round(value * scale) / scale : null;
};
const kmh = (mps) => (Number.isFinite(mps) ? Math.round(mps * 3.6) : null);
const TURN_WORDS = {
  left: "Turn left",
  right: "Turn right",
  uturn: "Turn round",
  straight: "Go straight on",
  roundabout: "Take the roundabout",
};

function requireRoute(route, what) {
  if (
    !route ||
    typeof route !== "object" ||
    !Array.isArray(route.pts) ||
    !Array.isArray(route.cum) ||
    !Array.isArray(route.edges) ||
    !route.map
  )
    throw new TypeError(`${what} requires a built route (map/route.js)`);
}
function requireStation(s, what) {
  if (!Number.isFinite(s)) throw new RangeError(`${what} requires a finite distance along the route`);
}
const edgeOf = (route, i) => route.map.edges.get(route.edges[i]);
const count = (table, key) => {
  table[key] = (table[key] ?? 0) + 1;
};

// The limit in effect `s` metres along the route: the first edge's, then each mark's from where it starts.
function limitAt(route, s) {
  let limit = edgeOf(route, 0)?.limit ?? null;
  for (const mark of route.limitMarks) {
    if (mark.at > s) break;
    limit = mark.limit;
  }
  return limit;
}

// One row per route edge: the street, where the edge starts on the route, its length, lanes, the lane
// the route follows there (0 is the leftmost) and its limit.
export function routeEdgeTable(route) {
  requireRoute(route, "routeEdgeTable");
  const starts = route.laneEdgeStarts();
  return route.edges.map((id, i) => {
    const e = edgeOf(route, i),
      info = route.laneInfo(i);
    return {
      index: i,
      edge: id,
      name: e?.name || "",
      from_m: round(starts[i], 1),
      length_m: round(starts[i + 1] - starts[i], 1),
      lanes: info.lanes,
      lane: info.idx,
      limit_kmh: kmh(e?.limit),
    };
  });
}

// The route as runs of one street: each street's name, where the run starts and ends and its length.
export function routeStreets(route) {
  const out = [];
  for (const row of routeEdgeTable(route)) {
    const last = out.at(-1);
    if (last && last.name === row.name) {
      last.to_m = round(row.from_m + row.length_m, 1);
      last.length_m = round(last.to_m - last.from_m, 1);
      last.edges++;
    } else
      out.push({
        name: row.name,
        from_m: row.from_m,
        to_m: round(row.from_m + row.length_m, 1),
        length_m: row.length_m,
        edges: 1,
      });
  }
  return out;
}

// One row per control on the route, nearest the start first, for console.table: where its line is, what
// it is, the turn the route makes there, and where the junction's centre and the look-out point are.
export function routeControlsTable(route) {
  requireRoute(route, "routeControlsTable");
  return route.controls.map((c) => ({
    at_m: round(c.sRoute, 1),
    type: c.control.type,
    id: c.control.id ?? null,
    rule: c.control.rule ?? (c.control.all_way ? "all_way" : null),
    turn: c.turn,
    edge: c.edge,
    name: route.map.edges.get(c.edge)?.name || "",
    junction_m: round(c.sJunction, 1),
    peek_m: round(c.sPeek, 1),
  }));
}

// Where the route moves to another lane of the same street, in words a person can check against the map:
// where, on which street, between which lanes (0 is the leftmost) and how far to the side.
export function routeLaneMoves(route) {
  requireRoute(route, "routeLaneMoves");
  return route.laneShifts().map((sh) => ({
    at_m: round(sh.at, 1),
    edge: route.edges[sh.i],
    name: edgeOf(route, sh.i)?.name || "",
    from_lane: sh.from,
    to_lane: sh.to,
    direction: sh.by > 0 ? "right" : "left",
    by_m: round(Math.abs(sh.by), 2),
    over_m: sh.ramp.length - 1,
  }));
}

// What the route asks of a driver, in counts: its length, how direct it is, its turns by direction, its
// controls by kind, its lane moves, limit changes, zones and traffic-calming devices.
export function routeSummary(route) {
  requireRoute(route, "routeSummary");
  const turns = {},
    controls = {};
  for (const t of route.turns) count(turns, t.dir);
  for (const c of route.controls) count(controls, c.control.type);
  const crow = route.pts.length > 1 ? dist(route.pts[0], route.endPoint()) : 0;
  return {
    id: route.id ?? null,
    length_m: round(route.length, 1),
    edges: route.edges.length,
    streets: routeStreets(route).length,
    straight_line_m: round(crow, 1),
    directness: crow > 0 ? round(route.length / crow, 2) : null,
    turns,
    turn_count: route.turns.length,
    controls,
    control_count: route.controls.length,
    lane_moves: route.laneShifts().length,
    limit_changes: route.limitMarks.length,
    zones: route.zoneMarks.length,
    calming_devices: route.calmingMarks.length,
  };
}

// The route's bends, sampled every `step` metres: the heading change over `window` metres centred on
// each sample, as a radius in metres (Infinity where it runs straight) and its side.
export function routeCurvature(route, { step = 5, window = 12 } = {}) {
  requireRoute(route, "routeCurvature");
  if (!Number.isFinite(step) || step <= 0) throw new RangeError("routeCurvature step must be metres above 0");
  if (!Number.isFinite(window) || window <= 0) throw new RangeError("routeCurvature window must be metres above 0");
  const out = [];
  for (let s = 0; s <= route.length; s += step) {
    const a = Math.max(0, s - window / 2),
      b = Math.min(route.length, s + window / 2);
    const turn = Math.atan2(
      Math.sin(route.headingAt(b) - route.headingAt(a)),
      Math.cos(route.headingAt(b) - route.headingAt(a)),
    );
    const bend = Math.abs(turn);
    out.push({
      s_m: round(s, 1),
      radius_m: bend < 1e-3 || b <= a ? Infinity : round((b - a) / bend, 1),
      side: bend < 1e-3 ? "straight" : turn > 0 ? "left" : "right",
    });
  }
  return out;
}

// The tightest bend on the route: where it is, its radius and which way it goes; null on a straight route.
export function tightestCurve(route, options) {
  let best = null;
  for (const sample of routeCurvature(route, options))
    if (Number.isFinite(sample.radius_m) && (!best || sample.radius_m < best.radius_m)) best = sample;
  return best;
}

// A speed plan for an empty road: every `step` metres, the limit in effect, the comfortable speed for the
// bend ahead (Route.curveSpeedAt) and the lower of the two.
export function routeSpeedPlan(route, { step = 10, lookahead = 0 } = {}) {
  requireRoute(route, "routeSpeedPlan");
  if (!Number.isFinite(step) || step <= 0) throw new RangeError("routeSpeedPlan step must be metres above 0");
  const out = [];
  for (let s = 0; s <= route.length; s += step) {
    const limit = limitAt(route, s),
      curve = route.curveSpeedAt(s, lookahead);
    const speed = Math.min(limit ?? Infinity, curve);
    out.push({
      s_m: round(s, 1),
      limit_mps: limit,
      curve_mps: Number.isFinite(curve) ? round(curve, 2) : null,
      speed_mps: Number.isFinite(speed) ? round(speed, 2) : null,
      governed_by: curve < (limit ?? Infinity) ? "curve" : "limit",
    });
  }
  return out;
}

// The least time the route can take: driven at the speed plan throughout, with no traffic, no stops and
// no time to speed up or slow down. A drive that beats it was speeding.
export function freeFlowTime(route, { step = 5 } = {}) {
  const plan = routeSpeedPlan(route, { step });
  let seconds = 0,
    covered = 0;
  for (let i = 0; i < plan.length; i++) {
    const length = Math.min(step, route.length - plan[i].s_m);
    if (length <= 0 || !(plan[i].speed_mps > 0)) continue;
    seconds += length / plan[i].speed_mps;
    covered += length;
  }
  return {
    seconds: round(seconds, 1),
    covered_m: round(covered, 1),
    mean_kmh: seconds > 0 ? round((covered / seconds) * 3.6, 1) : null,
  };
}

// Where a drive lost its time: its samples (a drive log's `rows()`, or anything with t, x and y in order)
// laid along the route in stretches of `stretch` metres, each with the time taken, the time the speed plan
// allows, the difference and how long the car stood still, the most lost first. Samples more than `offM`
// from the route (a car parked, or on a detour) count nowhere.
export function timeLost(route, rows, { stretch = 100, offM = 12, top = Infinity } = {}) {
  requireRoute(route, "timeLost");
  if (!Array.isArray(rows)) throw new TypeError("timeLost takes a drive's samples: [{ t, x, y }]");
  if (!Number.isFinite(stretch) || stretch <= 0) throw new RangeError("timeLost stretch must be metres above 0");
  const plan = routeSpeedPlan(route, { step: 5 });
  const spent = new Map();
  let before = null,
    hint = 0;
  for (const { t, x, y } of rows) {
    const p = route.project(x, y, hint);
    const on = !!p && p.distance <= offM;
    if (on) hint = p.index;
    const dt = on && before ? t - before.t : 0;
    if (dt > 0 && dt <= 1) {
      const at = Math.floor(Math.min(before.s, route.length - 1e-6) / stretch);
      const cell = spent.get(at) ?? { taken: 0, free: 0, stood: 0 };
      const speed = plan[Math.min(plan.length - 1, Math.floor(before.s / 5))].speed_mps;
      cell.taken += dt;
      if (speed > 0) cell.free += Math.max(0, p.s - before.s) / speed;
      if (Math.hypot(x - before.x, y - before.y) / dt < 0.3) cell.stood += dt;
      spent.set(at, cell);
    }
    before = on ? { t, x, y, s: p.s } : null;
  }
  const out = [];
  for (const [at, { taken, free, stood }] of spent) {
    const from = at * stretch,
      to = Math.min(route.length, from + stretch);
    out.push({
      from_m: round(from, 0),
      to_m: round(to, 0),
      name: edgeOf(route, route.laneEdgeAt((from + to) / 2))?.name || "",
      taken_s: round(taken, 1),
      free_s: round(free, 1),
      lost_s: round(taken - free, 1),
      stood_s: round(stood, 1),
    });
  }
  return out.sort((a, b) => b.lost_s - a.lost_s || a.from_m - b.from_m).slice(0, top);
}

// The route as directions: a first line for the street it starts on, one line per turn with the distance
// to it and the street it turns onto, and a last line for the destination.
export function routeDirections(route) {
  requireRoute(route, "routeDirections");
  const starts = route.laneEdgeStarts();
  const streetAt = (s) => edgeOf(route, route.laneEdgeAt(Math.min(route.length, Math.max(0, s))))?.name || "";
  const named = (name) => name || "an unnamed street";
  const out = [];
  let from = 0;
  out.push({ at_m: 0, dir: "start", onto: streetAt(0), text: `Start on ${named(streetAt(0))}.` });
  for (const turn of route.turns) {
    // (the street after the turn: the first edge that starts at or past it)
    let i = route.laneEdgeAt(Math.max(0, turn.at_m));
    if (i + 1 < route.edges.length && starts[i + 1] - turn.at_m < 30) i++;
    const onto = edgeOf(route, i)?.name || "";
    const lead = Math.max(0, turn.at_m - from);
    const what = TURN_WORDS[turn.dir] ?? `Turn (${turn.dir})`;
    out.push({
      at_m: round(turn.at_m, 1),
      dir: turn.dir,
      onto,
      text: `In ${Math.round(lead)} m: ${what}${turn.dir === "uturn" ? "" : ` onto ${named(onto)}`}.`,
    });
    from = turn.at_m;
  }
  out.push({
    at_m: round(route.length, 1),
    dir: "arrive",
    onto: streetAt(route.length),
    text: `In ${Math.round(Math.max(0, route.length - from))} m: arrive on ${named(streetAt(route.length))}.`,
  });
  return out;
}

// How far along a drive is at `s` metres: the share done, what is left, the street it is on, and how far
// the next turn, control and limit change are.
export function routeProgress(route, s) {
  requireRoute(route, "routeProgress");
  requireStation(s, "routeProgress");
  const at = Math.min(route.length, Math.max(0, s));
  const turn = route.turns.find((t) => t.at_m > at) ?? null;
  const control = route.controls.find((c) => c.sRoute > at) ?? null;
  const mark = route.limitMarks.find((m) => m.at > at) ?? null;
  const i = route.laneEdgeAt(at);
  return {
    s_m: round(at, 1),
    share: route.length > 0 ? round(at / route.length, 3) : 1,
    remaining_m: round(route.remaining(at), 1),
    edge: route.edges[i] ?? null,
    name: edgeOf(route, i)?.name || "",
    limit_kmh: kmh(limitAt(route, at)),
    next_turn: turn ? { dir: turn.dir, in_m: round(turn.at_m - at, 1) } : null,
    next_control: control ? { type: control.control.type, in_m: round(control.sRoute - at, 1) } : null,
    next_limit: mark ? { limit_kmh: kmh(mark.limit), in_m: round(mark.at - at, 1) } : null,
  };
}

// Where two routes part and come together again: how many edges they share from the start and to the
// end, the edges only one of them drives, and the difference in length. For a route re-planned round a
// road closure against the one it replaced.
export function routeDivergence(a, b) {
  requireRoute(a, "routeDivergence");
  requireRoute(b, "routeDivergence");
  let head = 0;
  while (head < a.edges.length && head < b.edges.length && a.edges[head] === b.edges[head]) head++;
  let tail = 0;
  while (
    tail < a.edges.length - head &&
    tail < b.edges.length - head &&
    a.edges[a.edges.length - 1 - tail] === b.edges[b.edges.length - 1 - tail]
  )
    tail++;
  const same = head === a.edges.length && head === b.edges.length;
  return {
    same,
    shared_from_start: head,
    shared_to_end: tail,
    parts_at_m: same ? null : round(a.laneEdgeStarts()[Math.min(head, a.edges.length)], 1),
    only_first: a.edges.slice(head, a.edges.length - tail),
    only_second: b.edges.slice(head, b.edges.length - tail),
    length_change_m: round(b.length - a.length, 1),
  };
}

// The edges and junctions a route passes more than once (a loop round the block, or out and back): the
// routes on which a projection without a hint can land on the wrong visit.
export function routeRevisits(route) {
  requireRoute(route, "routeRevisits");
  const edgeVisits = new Map(),
    nodeVisits = new Map();
  route.edges.forEach((id, i) => {
    edgeVisits.set(id, [...(edgeVisits.get(id) ?? []), i]);
    const node = edgeOf(route, i)?.to;
    if (node !== undefined && i < route.edges.length - 1) nodeVisits.set(node, [...(nodeVisits.get(node) ?? []), i]);
  });
  const repeated = (table, key) =>
    [...table].filter(([, at]) => at.length > 1).map(([id, at]) => ({ [key]: id, at_edges: at }));
  const edges = repeated(edgeVisits, "edge"),
    junctions = repeated(nodeVisits, "node");
  return { edges, junctions, revisits: edges.length > 0 || junctions.length > 0 };
}

// The route as GeoJSON in the map's own metres (x east, y north): its line, thinned to a point every
// `everyM` metres, and a point for each control and turn. With the pack's origin the coordinates are
// longitude and latitude instead (`lonLat: true`), for a web map.
export function routeGeoJSON(route, { everyM = 5, lonLat = false } = {}) {
  requireRoute(route, "routeGeoJSON");
  if (!Number.isFinite(everyM) || everyM <= 0) throw new RangeError("routeGeoJSON everyM must be metres above 0");
  const origin = route.map.pack?.origin;
  if (lonLat && !(Number.isFinite(origin?.lat) && Number.isFinite(origin?.lon)))
    throw new RangeError("routeGeoJSON needs the map pack's origin for longitude and latitude");
  const place = ([x, y]) => {
    if (!lonLat) return [round(x, 2), round(y, 2)];
    const perDegLat = 111320,
      perDegLon = 111320 * Math.cos((origin.lat * Math.PI) / 180);
    return [round(origin.lon + x / perDegLon, 7), round(origin.lat + y / perDegLat, 7)];
  };
  const line = [];
  for (let s = 0; s < route.length; s += everyM) line.push(place(route.pointAt(s)));
  line.push(place(route.endPoint()));
  const features = [
    {
      type: "Feature",
      properties: { kind: "route", id: route.id ?? null, length_m: round(route.length, 1) },
      geometry: { type: "LineString", coordinates: line },
    },
  ];
  for (const c of route.controls)
    features.push({
      type: "Feature",
      properties: { kind: "control", type: c.control.type, id: c.control.id ?? null, at_m: round(c.sRoute, 1) },
      geometry: { type: "Point", coordinates: place(route.pointAt(Math.min(route.length, c.sRoute))) },
    });
  for (const t of route.turns)
    features.push({
      type: "Feature",
      properties: { kind: "turn", dir: t.dir, at_m: round(t.at_m, 1) },
      geometry: { type: "Point", coordinates: place(route.pointAt(Math.min(route.length, Math.max(0, t.at_m)))) },
    });
  return { type: "FeatureCollection", crs: lonLat ? "lon/lat" : "local metres", features };
}
