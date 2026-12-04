// Read-only reports on a loaded map (MapData): what it holds, how its streets connect and where a point
// is on it. Nothing here changes the map, draws a random number or is called during a drive.
//
//   const m = await import(new URL("js/map/map-report.js", document.baseURI)); m.mapSummary(window.__jev.world.map)
//
// The sharp-turn limit is the routers' (jev/routing.py SHARP_TURN, sim/npc.js, demo/routing.js): a turn
// of more than 130 degrees is refused and exactly 130 degrees is allowed.

import { dist, wrapAngle } from "./mapdata.js";

export const SHARP_TURN_RAD = (130 * Math.PI) / 180;

const round = (value, places = 1) => {
  const scale = 10 ** places;
  return Number.isFinite(value) ? Math.round(value * scale) / scale : null;
};
const degrees = (radians) => round((radians * 180) / Math.PI, 1);
const kmh = (mps) => (Number.isFinite(mps) ? Math.round(mps * 3.6) : null);

function requireMap(map, what) {
  if (!map || typeof map !== "object" || !(map.edges instanceof Map) || !(map.lanes instanceof Map))
    throw new TypeError(`${what} requires a loaded map (MapData)`);
}
function requireEdge(map, edgeId, what) {
  requireMap(map, what);
  const edge = map.edges.get(edgeId);
  if (!edge) throw new RangeError(`${what}: the map has no road ${String(edgeId)}`);
  return edge;
}

// What the map holds, in counts and kilometres.
export function mapSummary(map) {
  requireMap(map, "mapSummary");
  let roadM = 0,
    laneM = 0,
    oneway = 0,
    named = 0;
  for (const e of map.edges.values()) {
    roadM += e.length || 0;
    if (e.oneway) oneway++;
    if (e.name) named++;
  }
  for (const lane of map.laneList) laneM += lane.length || 0;
  const [x0, y0, x1, y1] = Array.isArray(map.extent) && map.extent.length === 4 ? map.extent : [NaN, NaN, NaN, NaN];
  return {
    name: map.pack?.name ?? null,
    pack_version: map.pack?.pack_version ?? null,
    nodes: map.nodes.size,
    edges: map.edges.size,
    lanes: map.laneList.length,
    oneway_edges: oneway,
    named_edges: named,
    road_km: round(roadM / 1000, 2),
    lane_km: round(laneM / 1000, 2),
    signals: map.intersections.size,
    stop_signs: map.stops.size,
    yield_signs: map.yields.size,
    roundabouts: map.roundabouts.size,
    width_m: round(x1 - x0, 0),
    height_m: round(y1 - y0, 0),
  };
}

// The streets by road class, the busiest class first: how many edges, their length and their lanes.
export function roadClassCensus(map) {
  requireMap(map, "roadClassCensus");
  const table = new Map();
  for (const e of map.edges.values()) {
    const cls = typeof e.cls === "string" && e.cls ? e.cls : "unclassified";
    const row = table.get(cls) ?? { cls, edges: 0, length_m: 0, lanes: 0 };
    row.edges++;
    row.length_m += e.length || 0;
    row.lanes += e.lanes || 1;
    table.set(cls, row);
  }
  return [...table.values()]
    .map((row) => ({ ...row, length_m: round(row.length_m, 0) }))
    .sort((a, b) => b.length_m - a.length_m || a.cls.localeCompare(b.cls));
}

// The posted limits, the lowest first: how many edges carry each and over what length.
export function speedLimitCensus(map) {
  requireMap(map, "speedLimitCensus");
  const table = new Map();
  for (const e of map.edges.values()) {
    const limit = kmh(e.limit);
    const row = table.get(limit) ?? { limit_kmh: limit, edges: 0, length_m: 0 };
    row.edges++;
    row.length_m += e.length || 0;
    table.set(limit, row);
  }
  return [...table.values()]
    .map((row) => ({ ...row, length_m: round(row.length_m, 0) }))
    .sort((a, b) => (a.limit_kmh ?? Infinity) - (b.limit_kmh ?? Infinity));
}

// How each edge ends: at a signal, a stop sign (all-way or not), a yield line, a junction without a sign
// where it gives way ("minor"), gives way to the right ("equal") or has the right of way ("major"), or at
// nothing a driver must act on ("none").
export function controlCensus(map) {
  requireMap(map, "controlCensus");
  const out = { signal: 0, all_way_stop: 0, stop: 0, yield: 0, minor: 0, equal: 0, major: 0, none: 0 };
  for (const e of map.edges.values()) out[edgeEnding(map, e)]++;
  return out;
}
function edgeEnding(map, e) {
  const c = e.control;
  if (c) {
    if (c.type === "signal") return "signal";
    if (c.type === "stop") return c.all_way ? "all_way_stop" : "stop";
    if (c.type === "yield") return "yield";
  }
  const rule = map.priorityOf(e.id)?.rule;
  return rule === "minor" || rule === "equal" || rule === "major" ? rule : "none";
}

// The ways on from the end of an edge, as the routers see them: the turn in degrees (left is positive),
// its class, and whether the routers take it (a turn sharper than 130 degrees is refused).
export function turnOptions(map, edgeId) {
  requireEdge(map, edgeId, "turnOptions");
  return map.successors(edgeId).map((id) => {
    const angle = map.turnAngle(edgeId, id);
    const next = map.edges.get(id);
    return {
      edge: id,
      name: next?.name || "",
      angle_deg: degrees(angle),
      turn: map.classifyTurn(angle),
      drivable: Number.isFinite(angle) && Math.abs(angle) <= SHARP_TURN_RAD,
    };
  });
}

// Every pair of edges the map joins that the routers refuse as too sharp, the sharpest first.
export function sharpTurns(map) {
  requireMap(map, "sharpTurns");
  const out = [];
  for (const e of map.edges.values())
    for (const id of map.successors(e.id)) {
      const angle = map.turnAngle(e.id, id);
      if (Number.isFinite(angle) && Math.abs(angle) > SHARP_TURN_RAD)
        out.push({ from: e.id, to: id, angle_deg: degrees(angle), back: map.edges.get(id)?.to === e.from });
    }
  return out.sort((a, b) => Math.abs(b.angle_deg) - Math.abs(a.angle_deg) || a.from.localeCompare(b.from));
}

// Edges a drive can never leave (`ends`: no way on that the routers take) and never reach (`starts`:
// nothing leads into them).
export function deadEnds(map) {
  requireMap(map, "deadEnds");
  const ends = [],
    starts = [];
  for (const e of map.edges.values()) {
    const on = map.successors(e.id).some((id) => Math.abs(map.turnAngle(e.id, id)) <= SHARP_TURN_RAD);
    if (!on) ends.push(e.id);
    const into = (map.inn.get(e.from) || []).some((id) => Math.abs(map.turnAngle(id, e.id)) <= SHARP_TURN_RAD);
    if (!into) starts.push(e.id);
  }
  return { ends, starts };
}

// The edges a drive starting on `fromEdge` can reach, following only turns the routers take, and those it
// cannot.
export function reachableFrom(map, fromEdge) {
  requireEdge(map, fromEdge, "reachableFrom");
  const seen = new Set([fromEdge]);
  const queue = [fromEdge];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head];
    for (const next of map.successors(id)) {
      if (seen.has(next) || !(Math.abs(map.turnAngle(id, next)) <= SHARP_TURN_RAD)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  const unreachable = [];
  for (const id of map.edges.keys()) if (!seen.has(id)) unreachable.push(id);
  return { from: fromEdge, reachable: seen.size, unreachable, share: seen.size / Math.max(1, map.edges.size) };
}

// How the street network hangs together under the routers' turns: the number of groups of edges that can
// all reach each other (strongly connected components), the size of the largest and the edges outside it.
// One group holding every edge means any drive can be routed between any two streets.
export function connectivity(map) {
  requireMap(map, "connectivity");
  const ids = [...map.edges.keys()];
  const index = new Map(),
    low = new Map(),
    onStack = new Set(),
    stack = [],
    groups = [];
  let counter = 0;
  const next = (id) => map.successors(id).filter((to) => Math.abs(map.turnAngle(id, to)) <= SHARP_TURN_RAD);
  // (Tarjan's algorithm with its own stack of frames: a city map is deeper than the call stack allows)
  for (const root of ids) {
    if (index.has(root)) continue;
    const frames = [{ id: root, out: next(root), i: 0 }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (frames.length) {
      const frame = frames.at(-1);
      if (frame.i < frame.out.length) {
        const to = frame.out[frame.i++];
        if (!index.has(to)) {
          index.set(to, counter);
          low.set(to, counter++);
          stack.push(to);
          onStack.add(to);
          frames.push({ id: to, out: next(to), i: 0 });
        } else if (onStack.has(to)) low.set(frame.id, Math.min(low.get(frame.id), index.get(to)));
      } else {
        frames.pop();
        if (frames.length) {
          const parent = frames.at(-1).id;
          low.set(parent, Math.min(low.get(parent), low.get(frame.id)));
        }
        if (low.get(frame.id) === index.get(frame.id)) {
          const group = [];
          let id;
          do {
            id = stack.pop();
            onStack.delete(id);
            group.push(id);
          } while (id !== frame.id);
          groups.push(group);
        }
      }
    }
  }
  groups.sort((a, b) => b.length - a.length);
  const largest = groups[0] ?? [];
  return {
    edges: ids.length,
    groups: groups.length,
    largest: largest.length,
    outside: groups.slice(1).flat().sort(),
    connected: groups.length <= 1,
  };
}

// The layers loaded beside the street pack, by how much each holds on this map.
export function layerCensus(map) {
  requireMap(map, "layerCensus");
  return {
    crosswalks: map.crosswalks?.length ?? 0,
    pedestrian_crossovers: map.pxos?.length ?? 0,
    zones: map.zones?.length ?? 0,
    calming_devices: map.calming?.length ?? 0,
    bus_lanes: map.buslanes?.length ?? 0,
    contraflow_edges: map.contraflow?.size ?? 0,
    driveways: map.driveways?.length ?? 0,
    parks: map.parks?.length ?? 0,
    park_spans: map.parkSpans?.length ?? 0,
    bridge_spans: map.bridges?.length ?? 0,
    scrambles: map.scrambles?.size ?? 0,
    turn_restrictions: map.restrictions?.length ?? 0,
    red_turn_signs: map.redTurns?.length ?? 0,
    transit_routes: map.transit?.routes?.length ?? 0,
    transit_stops: map.transit?.stops?.length ?? 0,
    rail_tracks: map.rail?.tracks?.length ?? 0,
    rail_crossings: map.rail?.crossings?.length ?? 0,
  };
}

// The streets by name, the longest first: each one's edges and length. Unnamed edges are left out.
export function streetIndex(map) {
  requireMap(map, "streetIndex");
  const table = new Map();
  for (const e of map.edges.values()) {
    if (!e.name) continue;
    const row = table.get(e.name) ?? { name: e.name, edges: [], length_m: 0 };
    row.edges.push(e.id);
    row.length_m += e.length || 0;
    table.set(e.name, row);
  }
  return [...table.values()]
    .map((row) => ({ ...row, length_m: round(row.length_m, 0) }))
    .sort((a, b) => b.length_m - a.length_m || a.name.localeCompare(b.name));
}

// The streets whose name contains `text`, whatever its case: `findStreet(map, "4th")`.
export function findStreet(map, text) {
  if (typeof text !== "string" || !text.trim()) throw new TypeError("findStreet takes part of a street's name");
  const wanted = text.trim().toLowerCase();
  return streetIndex(map).filter((row) => row.name.toLowerCase().includes(wanted));
}

// Edges shorter than `underM` (the links inside a junction mapped as several nodes, mostly), the
// shortest first.
export function shortEdges(map, underM = 8) {
  requireMap(map, "shortEdges");
  if (!Number.isFinite(underM) || underM <= 0) throw new RangeError("shortEdges takes a length in metres above 0");
  return [...map.edges.values()]
    .filter((e) => e.length < underM)
    .map((e) => ({ edge: e.id, name: e.name || "", length_m: round(e.length, 2), control: e.control?.type ?? null }))
    .sort((a, b) => a.length_m - b.length_m || a.edge.localeCompare(b.edge));
}

// One edge as plain data: the street, its lanes and limit, what stands at its end, who it gives way to
// there, the ways on and what the layers put on it.
export function describeEdge(map, edgeId) {
  const e = requireEdge(map, edgeId, "describeEdge");
  const control = e.control
    ? {
        type: e.control.type,
        id: e.control.id ?? null,
        s_line_m: round(e.control.s_line, 2),
        all_way: !!e.control.all_way,
      }
    : null;
  const priority = map.priorityOf(e.id);
  return {
    edge: e.id,
    name: e.name || "",
    cls: e.cls ?? null,
    length_m: round(e.length, 1),
    lanes: e.lanes || 1,
    oneway: !!e.oneway,
    limit_kmh: kmh(e.limit),
    from: e.from,
    to: e.to,
    ring: !!e.ring,
    parking: Array.isArray(e.parking) ? e.parking.some((w) => w > 0) : false,
    control,
    priority: priority ? { rule: priority.rule, s_line_m: priority.s_line } : null,
    ending: edgeEnding(map, e),
    ways_on: turnOptions(map, e.id),
    ways_in: (map.inn.get(e.from) || []).length,
    zones: (map.zoneSpans?.get(e.id) || []).length,
    calming: (map.calmingSpans?.get(e.id) || []).length,
    bridges: (map.bridges || []).filter((span) => span.edge === e.id).length,
    driveways: (map.driveways || []).filter((d) => d.edge === e.id).length,
    contraflow: map.contraflow?.get(e.id)?.kind ?? null,
  };
}

// One junction (a node): the edges into and out of it, how each one coming in ends, and whether it
// belongs to a signal or a roundabout.
export function describeJunction(map, nodeId) {
  requireMap(map, "describeJunction");
  const node = map.nodes.get(nodeId);
  if (!node) throw new RangeError(`describeJunction: the map has no node ${String(nodeId)}`);
  const signal = [...map.intersections.values()].find((inter) => map.junctionNodes(inter).has(nodeId));
  const roundabout = [...map.roundabouts.values()].find((rb) => (rb.vertices || []).includes(nodeId));
  const incoming = (map.inn.get(nodeId) || []).map((id) => {
    const e = map.edges.get(id);
    return { edge: id, name: e.name || "", cls: e.cls ?? null, ending: edgeEnding(map, e) };
  });
  const names = new Set();
  for (const id of [...(map.inn.get(nodeId) || []), ...(map.out.get(nodeId) || [])]) {
    const name = map.edges.get(id)?.name;
    if (name) names.add(name);
  }
  return {
    node: nodeId,
    x: node.x,
    y: node.y,
    streets: [...names].sort(),
    incoming,
    outgoing: [...(map.out.get(nodeId) || [])],
    signal: signal?.id ?? null,
    roundabout: roundabout?.id ?? null,
  };
}

// Where a point is on the map: the nearest lane (preferring one going `heading`'s way), how far along
// and to the side of it, whether it is on the road surface, and the nearest junction.
export function locate(map, x, y, heading = null) {
  requireMap(map, "locate");
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("locate takes a point in finite metres");
  if (heading !== null && !Number.isFinite(heading)) throw new TypeError("locate takes a heading in radians, or none");
  const near = map.nearestLane(x, y, heading, 60);
  const road = map.roadDistance(x, y);
  let junction = null;
  for (const node of map.nodes.values()) {
    const d = dist([x, y], [node.x, node.y]);
    if (!junction || d < junction.distance_m) junction = { node: node.id, distance_m: d };
  }
  if (junction) junction.distance_m = round(junction.distance_m, 1);
  return {
    x,
    y,
    on_road: road.distance < 1,
    distance_to_road_m: Number.isFinite(road.distance) ? round(road.distance, 2) : null,
    edge: near?.lane.edge ?? null,
    lane: near ? near.lane.idx : null,
    name: near?.lane.edgeRef?.name || "",
    s_m: near ? round(near.s, 1) : null,
    lateral_m: near ? round(near.lateral, 2) : null,
    lane_distance_m: near ? round(near.distance, 2) : null,
    heading_error_deg: near && heading !== null ? degrees(wrapAngle(heading - near.heading)) : null,
    junction,
  };
}

// `locate` in a sentence: "on West 4th Avenue (e12, lane 1 of 2), 41.0 m along, 0.20 m right of the
// lane's centre, 12.0 m from junction n5".
export function locateWords(map, x, y, heading = null) {
  const at = locate(map, x, y, heading);
  if (at.edge === null) return `no lane within 60 m of (${round(x, 1)}, ${round(y, 1)})`;
  const lanes = map.edges.get(at.edge)?.lanes || 1;
  const side =
    Math.abs(at.lateral_m) < 0.005
      ? "on the lane's centre"
      : `${Math.abs(at.lateral_m).toFixed(2)} m ${at.lateral_m > 0 ? "right" : "left"} of the lane's centre`;
  const parts = [
    `${at.on_road ? "on" : `${at.distance_to_road_m} m off`} ${at.name || "an unnamed street"} (${at.edge}, lane ${at.lane + 1} of ${lanes})`,
    `${at.s_m.toFixed(1)} m along`,
    side,
  ];
  if (at.heading_error_deg !== null && Math.abs(at.heading_error_deg) >= 1)
    parts.push(
      `heading ${Math.abs(at.heading_error_deg)} degrees ${at.heading_error_deg > 0 ? "left" : "right"} of it`,
    );
  if (at.junction) parts.push(`${at.junction.distance_m.toFixed(1)} m from junction ${at.junction.node}`);
  return parts.join(", ");
}
