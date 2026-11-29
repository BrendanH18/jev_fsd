// The map pack as the browser uses it: edges, lanes, a spatial grid for nearest-lane queries,
// adjacency, and traffic-control lookups. Coordinates: x east, y north, meters. Headings are
// radians counter-clockwise from +x.

import { advanceStyle, timingPlan } from "../sim/signals.js";
import { zoneAt, zoneSpans } from "../sim/speed-zones.js";
import { calmingSpans } from "../sim/traffic-calming.js";
import { requireMapGraph } from "./pack-issues.js";

export { inspectMapPack } from "./pack-issues.js";

const CELL = 50;
const JUNCTION_LINK_M = 20; // an edge this short after a junction is a link inside it (a junction mapped as several nodes)
// As where jev/osm/controls.py puts a stop sign's line: just short of the widest crossing road's
// curb, leaving room for a crosswalk, and at least 4 m before the junction.
const STOP_LINE_SETBACK_M = 4.0;
const CURB_CLEARANCE_M = 3.4;
// A stop sign mapped further than this short of the junction its street leads to stands at a crossing
// the street graph does not have (a greenway, say): jev/osm/controls.py takes a sign without a
// direction as the junction's only within this distance, and puts one with a direction where it stands.
const STOP_AHEAD_M = 30;
// Road classes by importance, for junctions without a sign or signal: a road of a lower class gives
// way to one of a higher class (primary and secondary roads, then tertiary, then everything else).
const CLASS_RANK = { primary: 3, primary_link: 3, secondary: 3, secondary_link: 3, tertiary: 2, tertiary_link: 2 };
export const roadRank = (e) => (Object.hasOwn(CLASS_RANK, e.cls) ? CLASS_RANK[e.cls] : 1);
// A right turn on a red light, after a full stop, is legal across Canada except on the island of
// Montréal. A coarse outline of the island (lon, lat), good to a few hundred metres at the shore.
const MONTREAL_ISLAND = [
  [-73.985, 45.43],
  [-73.95, 45.4],
  [-73.86, 45.42],
  [-73.74, 45.43],
  [-73.68, 45.43],
  [-73.62, 45.42],
  [-73.56, 45.45],
  [-73.555, 45.5],
  [-73.535, 45.53],
  [-73.525, 45.56],
  [-73.5, 45.6],
  [-73.48, 45.65],
  [-73.47, 45.7],
  [-73.53, 45.69],
  [-73.65, 45.59],
  [-73.76, 45.52],
  [-73.88, 45.5],
  [-73.97, 45.47],
];

// Whether a map whose bounding box is [W, S, E, N] permits right turns on red (judged at its centre).
export function rightOnRedAllowed(bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return true;
  const x = (bbox[0] + bbox[2]) / 2,
    y = (bbox[1] + bbox[3]) / 2;
  let inside = false;
  for (let i = 0, j = MONTREAL_ISLAND.length - 1; i < MONTREAL_ISLAND.length; j = i++) {
    const [ax, ay] = MONTREAL_ISLAND[i],
      [bx, by] = MONTREAL_ISLAND[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return !inside;
}

export function dist(a, b) {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
export function wrapAngle(a) {
  if (!Number.isFinite(a)) return NaN;
  if (Math.abs(a) > 32 * Math.PI) a %= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  while (a > Math.PI) a -= 2 * Math.PI;
  return a;
}
export function headingOf(a, b) {
  return Math.atan2(b[1] - a[1], b[0] - a[0]);
}

export function cumulative(pts) {
  const out = [0];
  for (let i = 0; i < pts.length - 1; i++) out.push(out[i] + dist(pts[i], pts[i + 1]));
  return out;
}

function segIndex(cum, s) {
  let lo = 0,
    hi = cum.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function appendLanes(cell, out, seen) {
  if (!cell) return;
  for (const lane of cell) {
    if (seen.has(lane)) continue;
    seen.add(lane);
    out.push(lane);
  }
}

export function pointAt(pts, cum, s) {
  if (!pts.length || Number.isNaN(s)) return undefined;
  if (cum.length !== pts.length) return undefined;
  if (pts.length === 1) return pts[0];
  if (s <= 0) return pts[0];
  if (s >= cum[cum.length - 1]) return pts[pts.length - 1];
  const i = segIndex(cum, s);
  const seg = cum[i + 1] - cum[i];
  const t = seg > 0 ? (s - cum[i]) / seg : 0;
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
}

export function headingAt(pts, cum, s) {
  if (!pts.length || Number.isNaN(s)) return NaN;
  if (cum.length !== pts.length) return NaN;
  if (pts.length === 1) return 0;
  const i = Math.min(segIndex(cum, Math.max(0, Math.min(s, cum[cum.length - 1]))), pts.length - 2);
  return headingOf(pts[i], pts[i + 1]);
}

// Closest point on a polyline. lateral > 0 means right of travel.
export function projectPoint(pts, cum, p, hint = null) {
  if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !pts.length) return null;
  if (cum.length !== pts.length) return null;
  if (pts.length === 1) {
    const point = pts[0];
    return { distance: dist(p, point), s: cum[0], lateral: 0, index: 0, point, heading: 0 };
  }
  if (!Number.isInteger(hint) || hint < 0 || hint >= pts.length - 1) hint = null;
  let best = null;
  const lo = hint === null ? 0 : Math.max(0, hint - 5);
  const hi = hint === null ? pts.length - 1 : Math.min(pts.length - 1, hint + 25);
  for (let pass = 0; pass < 2; pass++) {
    const a0 = pass === 0 ? lo : 0,
      a1 = pass === 0 ? hi : pts.length - 1;
    for (let i = a0; i < a1; i++) {
      const a = pts[i],
        b = pts[i + 1];
      const dx = b[0] - a[0],
        dy = b[1] - a[1];
      const seg2 = dx * dx + dy * dy;
      const t = seg2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / seg2));
      const qx = a[0] + dx * t,
        qy = a[1] + dy * t;
      const dxPoint = p[0] - qx;
      const dyPoint = p[1] - qy;
      // Either component alone rules out a point this far from the current best.
      if (best && (Math.abs(dxPoint) > best.distance * 2 || Math.abs(dyPoint) > best.distance * 2)) continue;
      const d = Math.hypot(dxPoint, dyPoint);
      if (best === null || d < best.distance) {
        const segLen = Math.sqrt(seg2);
        const lateral = segLen > 0 ? ((p[0] - qx) * dy - (p[1] - qy) * dx) / segLen : 0;
        best = { distance: d, s: cum[i] + t * segLen, lateral, index: i, point: [qx, qy], heading: Math.atan2(dy, dx) };
      }
    }
    // a hit on the edge of the hinted window may just be the nearest point inside it: search it all
    const atEdge = best && ((best.index === lo && lo > 0) || (best.index === hi - 1 && hi < pts.length - 1));
    if (hint === null || (best && best.distance < 6 && !atEdge)) break;
  }
  return best;
}

// Join two lane polylines where one street meets the next (mirrors build_route, _round_corner and
// _blend in jev/routing.py; tests/test_parity.py holds the two to the same answers). Lanes sit
// right of each street's centerline, so at a turn the incoming lane runs past the real corner and
// the outgoing one starts before it; chaining them end to start makes a path that backs up or
// swings across the road. Turns (>= 20 deg): round the corner where the two lane lines meet,
// however short either piece is. Near-straight joins whose ends do not meet: spread the shift over
// a few meters.
// `turn` is the turn angle between the two edges (MapData.turnAngle, radians), which is what the
// router decides the 20 degrees on; callers that join lanes of consecutive edges pass it. Without
// it (lines that are not a pair of edges) the lane lines' own directions over 3 m decide.
export function joinLanes(before, after, { radius = 6, blend = 4, turn = null } = {}) {
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError("Lane join radius must be finite and nonnegative");
  if (!Number.isFinite(blend) || blend < 0) throw new RangeError("Lane join blend must be finite and nonnegative");
  if (turn != null && !Number.isFinite(turn)) throw new RangeError("Lane join turn angle must be finite");
  if (!before.length) return after.slice();
  if (!after.length) return before.slice();
  const ca = cumulative(after);
  const La = ca[ca.length - 1];
  if (after.length < 2 || before.length < 2)
    return before.concat(after.slice(dist(before[before.length - 1], after[0]) < 0.05 ? 1 : 0));
  const cb = cumulative(before);
  const Lb = cb[cb.length - 1];
  const e = before[before.length - 1],
    s0 = after[0];
  const unit = (a, b) => {
    const d = dist(a, b);
    return d < 1e-6 ? null : [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  };
  const din = unit(pointAt(before, cb, Math.max(0, Lb - 3)), e),
    dout = unit(s0, pointAt(after, ca, Math.min(La, 3)));
  const angle =
    turn != null
      ? Math.abs(turn)
      : din && dout
        ? Math.abs(wrapAngle(Math.atan2(dout[1], dout[0]) - Math.atan2(din[1], din[0])))
        : 0;
  if (din && dout && angle >= (20 * Math.PI) / 180) {
    const denom = din[0] * dout[1] - din[1] * dout[0];
    const w = [s0[0] - e[0], s0[1] - e[1]];
    const t = (w[0] * dout[1] - w[1] * dout[0]) / denom,
      u = (w[0] * din[1] - w[1] * din[0]) / denom;
    if (Math.abs(denom) >= 0.15 && Math.abs(t) <= 15 && Math.abs(u) <= 15) {
      const corner = [e[0] + din[0] * t, e[1] + din[1] * t];
      const sb = Lb + t,
        sa = u;
      const r = Math.min(radius, Math.max(0.5, sb / 2), Math.max(0.5, (La - sa) / 2));
      const keep = Math.max(0, sb - r),
        skip = Math.max(0, sa + r);
      const head = before.filter((_, i) => cb[i] < keep - 0.05);
      head.push(keep <= Lb ? pointAt(before, cb, keep) : [e[0] + din[0] * (keep - Lb), e[1] + din[1] * (keep - Lb)]);
      const p0 = head[head.length - 1];
      const p2 = skip <= La ? pointAt(after, ca, skip) : [corner[0] + dout[0] * r, corner[1] + dout[1] * r];
      for (let k = 1; k <= 8; k++) {
        const q = k / 8,
          m = 1 - q;
        head.push([
          m * m * p0[0] + 2 * m * q * corner[0] + q * q * p2[0],
          m * m * p0[1] + 2 * m * q * corner[1] + q * q * p2[1],
        ]);
      }
      return head.concat(after.filter((_, i) => ca[i] > skip + 0.05));
    }
  }
  if (dist(e, s0) <= 0.05) return before.concat(after.slice(1));
  const keep = Math.max(0, Lb - Math.min(blend, Lb / 2)),
    skip = Math.min(blend, La / 2);
  return before
    .filter((_, i) => cb[i] < keep - 0.05)
    .concat(
      [pointAt(before, cb, keep), pointAt(after, ca, skip)],
      after.filter((_, i) => ca[i] > skip + 0.05),
    );
}

export class MapData {
  constructor(pack) {
    requireMapGraph(pack);
    this.pack = pack;
    this.restrictions = pack.restrictions?.restrictions || [];
    this.redTurns = pack.restrictions?.red_turns || [];
    this.bbox = pack.bbox;
    this.routingBbox = pack.routing_bbox || pack.bbox;
    this.rightOnRed = rightOnRedAllowed(this.routingBbox);
    // how an advance green shows here: a flashing green ball or a green left arrow (sim/signals.js)
    this.advanceStyle = advanceStyle(this.routingBbox);
    this.extent = pack.extent;
    this.edges = new Map(pack.edges.map((e) => [e.id, { ...e, cum: cumulative(e.pts) }]));
    this.lanes = new Map();
    this.out = new Map();
    this.inn = new Map();
    for (const e of pack.edges) {
      if (!this.out.has(e.from)) this.out.set(e.from, []);
      if (!this.inn.has(e.to)) this.inn.set(e.to, []);
      this.out.get(e.from).push(e.id);
      this.inn.get(e.to).push(e.id);
    }
    this.laneList = [];
    for (const l of pack.lanes) {
      const lane = { ...l, cum: cumulative(l.pts), edgeRef: this.edges.get(l.edge) };
      lane.length = lane.cum[lane.cum.length - 1];
      lane.offset = lane.edgeRef.lane_offsets[l.idx];
      this.lanes.set(`${l.edge}:${l.idx}`, lane);
      this.laneList.push(lane);
    }
    // signal timing is worked out here from the streets meeting at each junction (see signals.js)
    this.intersections = new Map(pack.intersections.map((i) => [i.id, { ...i }]));
    for (const inter of this.intersections.values()) inter.plan = timingPlan(inter, this);
    // and, at scramble crossings (jev/osm/scrambles.py), with an all-walk phase as well, for worlds that
    // run them (sim/signals.js setScrambles)
    this.scrambles = new Set(
      (pack.scrambles?.scrambles || []).map((x) => x.signal).filter((id) => this.intersections.has(id)),
    );
    for (const id of this.scrambles) {
      const inter = this.intersections.get(id);
      inter.scramblePlan = timingPlan(inter, this, { scramble: true });
    }
    this.stops = new Map(pack.stops.map((s) => [s.id, s]));
    this.yields = new Map((pack.yields || []).map((y) => [y.id, y]));
    this.roundabouts = new Map((pack.roundabouts || []).map((r) => [r.id, r]));
    // bus routes and their stops (jev/osm/transit.py), when the map has them
    this.transit = pack.transit || null;
    // marked crosswalks between junctions (jev/osm/crossings.py), when the map has them
    this.crosswalks = [];
    this.pxos = [];
    for (const crossing of pack.crossings?.crossings || []) {
      if (!crossing || !this.edges.has(crossing.edge)) continue;
      (crossing.pxo ? this.pxos : this.crosswalks).push(crossing);
    }
    // railway tracks and their level crossings with the streets (jev/osm/rail.py; sim/rail.js)
    this.rail = pack.rail || null;
    // school and playground zones (jev/osm/zones.py), each edge's stretches of them in order
    this.buslanes = pack.buslanes?.lanes || [];
    // one-way streets cyclists may ride both ways (jev/osm/contraflow.py; sim/contraflow.js), by edge:
    // { edge, kind: "lane" | "track" | "shared", side }
    this.contraflow = new Map();
    for (const entry of pack.contraflow?.edges || []) {
      if (this.edges.get(entry?.edge)?.oneway) this.contraflow.set(entry.edge, entry);
    }
    // driveways cars back out of (jev/osm/driveways.py; sim/driveway-reversers.js): { id, edge, s, side,
    // x, y, heading, length }
    this.driveways = (pack.driveways?.driveways || []).filter((d) => d && this.edges.has(d.edge));
    // the parks and water geese live by, and the street spans beside them where a gaggle may cross
    // (jev/osm/parks.py; sim/geese.js): { id, kind, name, rings, closed, lines } and { edge, from, to,
    // left, right, water }
    this.parks = pack.parks?.areas || [];
    this.parkSpans = (pack.parks?.spans || []).filter((sp) => sp && this.edges.has(sp.edge));
    // the stretches of street on bridges and overpasses, where black ice forms first (jev/osm/bridges.py;
    // sim/black-ice.js): { edge, from, to, name, kind }
    this.bridges = (pack.bridges?.spans || []).filter((sp) => sp && this.edges.has(sp.edge));
    this.zones = pack.zones?.zones || [];
    this.zoneSpans = zoneSpans(this.zones, this.edges);
    // speed humps, tables, cushions and bumps (jev/osm/calming.py; sim/traffic-calming.js), each edge's in
    // order, and by 20 m cell for the renderer's ride over them: { device, h (the street's heading),
    // w (half the asphalt's width) }
    this.calming = [];
    for (const device of pack.calming?.devices || []) {
      if (!Array.isArray(device?.at)) continue;
      const at = device.at.filter(Boolean);
      if (at.some((a) => this.edges.has(a.edge)))
        this.calming.push(at.length === device.at.length ? device : { ...device, at });
    }
    this.calmingSpans = calmingSpans(this.calming, this.edges);
    this.calmingGrid = new Map();
    for (const device of this.calming) {
      const a = device.at.find((x) => x && this.edges.has(x.edge)),
        e = this.edges.get(a.edge);
      const item = {
        device,
        h: headingAt(e.pts, e.cum, (a.s * e.cum[e.cum.length - 1]) / Math.max(1e-6, e.length)),
        w: Math.max(-e.asphalt[0], e.asphalt[1]) + 0.3,
      };
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const key = `${Math.floor(device.x / 20) + i},${Math.floor(device.y / 20) + j}`;
          if (!this.calmingGrid.has(key)) this.calmingGrid.set(key, []);
          this.calmingGrid.get(key).push(item);
        }
    }
    // the city's offset from UTC in hours (daylight time), when the server knows it
    this.utcOffset = Number.isFinite(pack.utc_offset) ? pack.utc_offset : null;
    this.grid = new Map();
    for (const lane of this.laneList) {
      for (const key of cellsOf(lane.pts)) {
        if (!this.grid.has(key)) this.grid.set(key, []);
        this.grid.get(key).push(lane);
      }
    }
    this.nodes = new Map(pack.nodes.map((n) => [n.id, n]));
  }

  lane(edgeId, idx) {
    return this.lanes.get(`${edgeId}:${idx}`);
  }
  // The school or playground zone in effect `s` metres along a lane (as the lane measures it), at a
  // clock (sim/speed-zones.js), or null.
  zoneOnLane(lane, s, clock) {
    if (!clock || !lane || !this.zoneSpans.has(lane.edge)) return null;
    const e = lane.edgeRef;
    return zoneAt(this.zoneSpans, lane.edge, (s * e.length) / Math.max(1e-6, lane.length), clock);
  }
  successors(edgeId) {
    return this.out.get(this.edges.get(edgeId)?.to) || [];
  }
  headingIn(edgeId) {
    const p = this.edges.get(edgeId)?.pts;
    if (!p?.length) return NaN;
    if (p.length === 1) return 0;
    return headingOf(p[p.length - 2], p[p.length - 1]);
  }
  headingOut(edgeId) {
    const p = this.edges.get(edgeId)?.pts;
    if (!p?.length) return NaN;
    if (p.length === 1) return 0;
    return headingOf(p[0], p[1]);
  }
  turnAngle(a, b) {
    return wrapAngle(this.headingOut(b) - this.headingIn(a));
  }
  // A signal's junction: its vertices, and where its approaches start (a junction drawn as two
  // nodes may list only one).
  junctionNodes(inter) {
    const nodes = new Set(inter?.vertices || []);
    for (const approach of inter?.approaches || []) {
      const edge = this.edges.get(approach.edge);
      if (edge) nodes.add(edge.from);
    }
    return nodes;
  }
  // The turn from edge ids[k] at the junction it leads into, carried on across short links that go
  // straight inside that junction (`nodes`), never on to the next junction: { turn, at }, where
  // ids[at] is the edge it turns onto.
  turnThrough(ids, k, nodes) {
    if (!Array.isArray(ids) || !Number.isInteger(k) || k < 0 || k >= ids.length)
      throw new RangeError("A turn through a junction needs an edge list and the index of an edge in it");
    for (let i = k; i < ids.length && i <= k + 1; i++)
      if (!this.edges.has(ids[i]))
        throw new RangeError(`A turn through a junction names unknown road ${String(ids[i])}`);
    let j = k + 1,
      turn = j < ids.length ? this.classifyTurn(this.turnAngle(ids[k], ids[j])) : "straight";
    while (
      turn === "straight" &&
      j + 1 < ids.length &&
      this.edges.get(ids[j]).length < JUNCTION_LINK_M &&
      nodes.has(this.edges.get(ids[j]).to)
    ) {
      if (!this.edges.has(ids[j + 1]))
        throw new RangeError(`A turn through a junction names unknown road ${String(ids[j + 1])}`);
      j++;
      turn = this.classifyTurn(this.turnAngle(ids[k], ids[j]));
    }
    return { turn, at: j };
  }
  classifyTurn(angle) {
    if (!Number.isFinite(angle)) return null;
    const deg = (Math.abs(angle) * 180) / Math.PI;
    if (deg < 25) return "straight";
    if (deg > 150) return "uturn";
    return angle > 0 ? "left" : "right";
  }

  lanesNear(x, y, radius = 60) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(radius) || radius < 0) return [];
    const cx = Math.floor(x / CELL),
      cy = Math.floor(y / CELL),
      r = Math.ceil(radius / CELL);
    const seen = new Set();
    const out = [];
    // The ordinary 3×3 road query is cheap even on a small challenge map.
    if (
      (2 * r + 1) ** 2 <= Math.max(9, this.grid.size) &&
      Number.isSafeInteger(Math.abs(cx) + r) &&
      Number.isSafeInteger(Math.abs(cy) + r)
    ) {
      for (let i = cx - r; i <= cx + r; i++)
        for (let j = cy - r; j <= cy + r; j++) appendLanes(this.grid.get(`${i},${j}`), out, seen);
    } else {
      // Iterate populated cells for sparse or enormous windows. Sort the same way as the normal
      // traversal so nearest-lane ties keep their original winner.
      const cells = [];
      for (const [key, lanes] of this.grid) {
        const [i, j] = key.split(",").map(Number);
        if (Math.abs(i - cx) <= r && Math.abs(j - cy) <= r) cells.push({ i, j, lanes });
      }
      cells.sort((a, b) => a.i - b.i || a.j - b.j);
      for (const cell of cells) appendLanes(cell.lanes, out, seen);
    }
    return out;
  }

  // Nearest lane point. With a heading, lanes pointing the other way are skipped first.
  nearestLane(x, y, heading = null, radius = 60, tolerance = Math.PI / 3) {
    if (heading !== null && !Number.isFinite(heading)) return null;
    if (!Number.isFinite(tolerance) || tolerance < 0) return null;
    const lanes = this.lanesNear(x, y, radius);
    let best = null,
      fallback = null;
    for (const lane of lanes) {
      const proj = projectPoint(lane.pts, lane.cum, [x, y]);
      if (!proj || proj.distance > radius) continue;
      if (!fallback || proj.distance < fallback.distance) fallback = { ...proj, lane };
      if (
        heading !== null &&
        (!best || proj.distance < best.distance) &&
        Math.abs(wrapAngle(proj.heading - heading)) <= tolerance
      ) {
        best = { ...proj, lane };
      }
    }
    return best ?? fallback;
  }

  // Meters outside the asphalt (0 when on the road) plus the edge it measured against.
  roadDistance(x, y) {
    const near = this.nearestLane(x, y, null, 40);
    if (!near) return { distance: Infinity, edge: null, lateral: 0 };
    const edge = near.lane.edgeRef;
    const lateralFromCenter = near.lateral + near.lane.offset;
    const [lo, hi] = edge.asphalt;
    let d = 0;
    if (lateralFromCenter < lo) d = lo - lateralFromCenter;
    else if (lateralFromCenter > hi) d = lateralFromCenter - hi;
    // beyond the ends of the edge polyline
    const overshoot = Math.max(0, near.distance - Math.abs(near.lateral));
    return {
      distance: Math.max(d, overshoot > 0.5 ? overshoot : 0),
      edge,
      lateral: lateralFromCenter,
      lane: near.lane,
      s: near.s,
    };
  }

  controlOf(edgeId) {
    return this.edges.get(edgeId)?.control || null;
  }

  // Half the asphalt width of the widest other road meeting this edge's end (as in
  // jev/osm/controls.py).
  crossingHalfWidth(edgeId) {
    const e = this.edges.get(edgeId);
    if (!e) return 0;
    let widest = 0;
    for (const id of [...(this.inn.get(e.to) || []), ...(this.out.get(e.to) || [])]) {
      const o = this.edges.get(id);
      if ((o.from === e.from && o.to === e.to) || (o.from === e.to && o.to === e.from)) continue;
      widest = Math.max(widest, Math.abs(o.asphalt[0]), Math.abs(o.asphalt[1]));
    }
    return widest;
  }

  // Right of way where an edge without a sign or signal meets a junction (three or more streets,
  // not a signal's junction or a roundabout), or null. `rule` is "minor" when it gives way to a
  // street of a higher class without a sign; "equal" when a street of the same class without a sign
  // crosses it, or every street there is of the same class and nobody has a sign, so traffic gives
  // way to the right; otherwise "major": it has the right of way over the junction's other streets,
  // which have stop signs (a two-way stop's through road) or are of a lower class. `s_line` is where a stop line would be. An edge too short for one is a link inside a
  // junction mapped as several nodes, and has none.
  priorityOf(edgeId) {
    if (!this._priority) this._priority = new Map();
    if (!this._priority.has(edgeId)) this._priority.set(edgeId, this.priorityRule(edgeId));
    return this._priority.get(edgeId);
  }

  // The junction beyond a stop sign that stands more than STOP_AHEAD_M short of it, or null: the car
  // stops at the sign, then still gives way at the junction (as `priorityOf`, `rule` "minor": a street
  // with a stop sign gives way whatever its class, sim/priority.js), rather than crossing it as if the
  // stop there had been made.
  junctionPastStop(edgeId) {
    if (!this._pastStop) this._pastStop = new Map();
    if (!this._pastStop.has(edgeId)) {
      const c = this.edges.get(edgeId)?.control;
      const far = c && c.type === "stop" && !c.all_way && this.edges.get(edgeId).length - c.s_line > STOP_AHEAD_M;
      const rule = far ? this.priorityRule(edgeId, true) : null;
      this._pastStop.set(edgeId, rule && { ...rule, rule: "minor" });
    }
    return this._pastStop.get(edgeId);
  }

  priorityRule(edgeId, pastStop = false) {
    const e = this.edges.get(edgeId);
    if (!e || (e.control && !pastStop) || e.ring) return null;
    const node = e.to;
    if (!this._junctionSkip) {
      this._junctionSkip = new Set();
      // a signal's own vertices, and where an approach short enough to be a link inside its
      // junction starts (a junction drawn as several nodes), but not where a longer approach
      // starts: that is another junction
      for (const inter of this.intersections.values()) {
        for (const v of inter.vertices || []) this._junctionSkip.add(v);
        for (const a of inter.approaches || []) {
          const e = this.edges.get(a.edge);
          if (e?.to) this._junctionSkip.add(e.to);
          if (e && e.length < JUNCTION_LINK_M) this._junctionSkip.add(e.from);
        }
      }
      for (const rb of this.roundabouts.values()) for (const v of rb.vertices || []) this._junctionSkip.add(v);
    }
    if (this._junctionSkip.has(node)) return null;
    const inn = (this.inn.get(node) || []).map((id) => this.edges.get(id));
    const neighbours = new Set([
      ...inn.map((o) => o.from),
      ...(this.out.get(node) || []).map((id) => this.edges.get(id).to),
    ]);
    if (neighbours.size < 3 || inn.some((o) => o.ring)) return null;
    const setback = Math.max(STOP_LINE_SETBACK_M, this.crossingHalfWidth(edgeId) + CURB_CLEARANCE_M);
    if (e.length < setback + 2) return null;
    // (streets with a stop sign give way whatever their class; one of the same class without a sign
    // crossing this one makes them give way to each other from the right)
    const rank = roadRank(e),
      others = inn.filter((o) => o !== e),
      free = others.filter((o) => !o.control);
    const crossing = (o) => {
      const d = Math.abs(wrapAngle(this.headingIn(o.id) - this.headingIn(edgeId)));
      return d >= Math.PI / 6 && d <= (Math.PI * 5) / 6;
    };
    const rule = free.some((o) => roadRank(o) > rank)
      ? "minor"
      : free.some((o) => roadRank(o) === rank && crossing(o)) ||
          (free.length === others.length && !free.some((o) => roadRank(o) < rank))
        ? "equal"
        : "major";
    return {
      type: "uncontrolled",
      id: `junction:${node}`,
      s_line: Math.round((e.length - setback) * 100) / 100,
      rule,
      junction: node,
    };
  }
}

function cellsOf(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i],
      [x1, y1] = pts[i + 1];
    const n = Math.max(1, Math.ceil(dist(pts[i], pts[i + 1]) / (CELL / 2)));
    if (!Number.isSafeInteger(n)) throw new RangeError("Lane segment is too long to index");
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      cells.add(`${Math.floor((x0 + (x1 - x0) * t) / CELL)},${Math.floor((y0 + (y1 - y0) * t) / CELL)}`);
    }
  }
  return cells;
}

// Vehicle `n` on the street of edge `e`: { s (its reference point along `e`), lateral (right of the
// centre line), same (heading the way of `e`), opposite (heading against it) }, or null when it is
// not on the street. (One just past its far end, coming into it from the junction there, is on it,
// at its end.)
export function onStreet(e, n) {
  if (!Number.isFinite(n.psi)) return null;
  const p = projectPoint(e.pts, e.cum, [n.x, n.y], null);
  if (
    !p ||
    p.s < 0.5 ||
    p.distance > Math.abs(p.lateral) + 6 ||
    p.lateral < e.asphalt[0] - 1 ||
    p.lateral > e.asphalt[1] + 1
  )
    return null;
  const difference = n.psi - p.heading;
  const d = Math.atan2(Math.sin(difference), Math.cos(difference));
  const sameWay = Math.PI / 4;
  return { s: p.s, lateral: p.lateral, same: Math.abs(d) < sameWay, opposite: Math.abs(d) > Math.PI - sameWay };
}
