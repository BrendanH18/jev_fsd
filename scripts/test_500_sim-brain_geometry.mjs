// Node 22: node --experimental-default-type=module scripts/test_500_sim-brain_geometry.mjs
// Roundabout yield explanations, route lookups and consistency checks, junction turns, following,
// the world clock and moving a parked car: the guards and explainers added for them.
import assert from "node:assert/strict";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { Route, routeIssues } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { ringBlocker, ringBusy, ringJoiner, ringJoining, ringLookPoint } = await import(
  "../static/js/sim/roundabout.js"
);
const { behindInLane, followingPolicy } = await import("../static/js/sim/following.js");
const { rng } = await import("../static/js/common.js");

// 1. ringBlocker and ringJoiner agree with ringBusy and ringJoining everywhere, and say why.
{
  const rb = { x: 0, y: 0, outer_r: 14, island_r: 6, lane_r: 10, ccw: true };
  const node = { x: 14, y: 0 };
  const random = rng(500);
  let busy = 0,
    joining = 0;
  for (let k = 0; k < 4000; k++) {
    const a = random() * 2 * Math.PI,
      r = 4 + random() * 26;
    const o = new Vehicle(Math.cos(a) * r, Math.sin(a) * r, random() * 2 * Math.PI, random() * 12);
    o.id = `v${k}`;
    o.ax = random() * 4 - 3;
    const extra = random() * 4;
    for (const ring of [rb, { ...rb, ccw: false }]) {
      const blocker = ringBlocker(ring, node, [o], null, extra);
      assert.equal(blocker !== null, ringBusy(ring, node, [o], null, extra));
      const joiner = ringJoiner(ring, node, [o], extra);
      assert.equal(joiner !== null, ringJoining(ring, node, [o], extra));
      if (blocker) {
        busy++;
        assert.equal(blocker.id, o.id);
        assert.equal(blocker.vehicle === o, true);
        assert.ok(blocker.reason === "passing" || blocker.reason === "due");
        assert.ok(blocker.arc_m >= 0 && Number.isFinite(blocker.eta_s));
      }
      if (joiner) {
        joining++;
        assert.ok(joiner.out_m > 1 && joiner.arc_m >= 0 && joiner.eta_s >= 0);
      }
    }
  }
  assert.ok(busy > 100 && joining > 10, `${busy} busy, ${joining} joining`);
  // the vehicle itself never blocks its own entry, and an empty ring holds nothing
  const self = new Vehicle(14, 1, Math.PI / 2, 5);
  assert.equal(ringBlocker(rb, node, [self], self), null);
  assert.equal(ringBlocker(rb, node, []), null);
  assert.equal(ringBlocker(null, node, [self]), null);
  const passing = ringBlocker(rb, node, [new Vehicle(13.5, 0.5, Math.PI / 2, 0)]);
  assert.equal(passing.reason, "passing");
  assert.throws(() => ringBusy(rb, node, [self], null, Number.NaN), /yield window extension must be finite/);
  assert.throws(() => ringJoining(rb, node, [self], Infinity), /yield window extension must be finite/);
  assert.throws(() => ringLookPoint(rb, node, Number.NaN), /speed must be finite/);
  assert.throws(() => ringLookPoint(rb, node, -1), /speed must be finite/);
  assert.throws(() => ringLookPoint(null, node, 5), /requires a roundabout/);
  assert.throws(() => ringLookPoint({ ...rb, lane_r: 0 }, node, 5), /positive ring lane radius/);
  assert.equal(ringLookPoint(rb, node, 0).every(Number.isFinite), true);
  console.log(`✓ ring blockers explain ${busy} held entries and ${joining} joins`);
}

// 2. A small map for routes, turns and the world.
const edge = (id, from, to, pts) => ({
  id,
  from,
  to,
  pts,
  length: Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]),
  lanes: 1,
  lane_offsets: [0],
  asphalt: [-4, 4],
  parking: [0, 2],
  cls: "residential",
  limit: 11.2,
  oneway: true,
});
const edges = [
  edge("west", "a", "b", [
    [0, 0],
    [100, 0],
  ]),
  edge("north", "b", "c", [
    [100, 0],
    [100, 100],
  ]),
];
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [-10, -10, 110, 110],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 0 },
    { id: "c", x: 100, y: 100 },
  ],
  edges,
  lanes: edges.map((e) => ({ edge: e.id, idx: 0, pts: e.pts })),
  intersections: [],
  stops: [],
  buildings: [],
});
const polyline = [];
for (let x = 0; x <= 100; x++) polyline.push([x, 0]);
for (let y = 1; y <= 100; y++) polyline.push([100, y]);
const route = new Route(
  { polyline, edges: ["west", "north"], lanes: [0, 0], turns: [{ dir: "left", at_m: 100 }] },
  map,
);

// 3. Route lookups refuse distances that are not numbers instead of answering for the start.
function routeLookups() {
  assert.throws(() => route.limitsAhead(Number.NaN), /Speed limit lookup requires a finite route distance/);
  assert.throws(() => route.limitsAhead(10, -1), /lookahead must be finite and nonnegative/);
  assert.throws(() => route.zonesAhead(Infinity), /Speed zone lookup requires a finite route distance/);
  assert.throws(() => route.zonesAhead(0, Number.NaN), /lookahead must be finite/);
  assert.deepEqual(route.limitsAhead(10), []);
  assert.throws(() => route.edgeIndexAt(Number.NaN), /edge lookup requires a distance/);
  assert.throws(() => route.laneEdgeAt(Number.NaN), /lane lookup requires a distance/);
  assert.equal(route.edgeIndexAt(150), 1);
  assert.equal(route.edgeIndexAt(Infinity), 1, "beyond the end is still the last edge");
  assert.throws(() => route.curveSpeedAt(Number.NaN), /finite route distance and lookahead/);
  assert.throws(() => route.curveSpeedAt(10, Infinity), /finite route distance and lookahead/);
  assert.ok(route.curveSpeedAt(90) < Infinity, "the corner is a curve");
  console.log("✓ route lookups refuse distances that are not numbers");
}
routeLookups();

// 4. Route.project: a hint leaves the ego's position alone, none tracks it, and a hint that is not a
// whole segment index is refused rather than silently dropped.
{
  assert.equal(route.hint, 0);
  route.project(100, 50);
  const tracked = route.hint;
  assert.ok(tracked > 100);
  route.project(5, 0, 0);
  route.project(100, 90, 0);
  assert.equal(route.hint, tracked, "projecting with a hint must not move the ego's hint");
  route.project(100, 50, null);
  assert.equal(route.hint, tracked);
  for (const bad of [Number.NaN, 2.5, -1, "3", Infinity])
    assert.throws(() => route.project(1, 1, bad), /hint must be a whole segment index/);
  assert.equal(route.hint, tracked);
  // (past the end is still a whole index: the projection searches the whole route, as before)
  assert.equal(route.project(100, 90, 10_000).index > 150, true);
  assert.equal(route.hint, tracked);
  assert.deepEqual(routeIssues(route), []);
  console.log("✓ projection keeps the ego's hint and refuses a hint that is not an index");
}

// 5. routeIssues reports what the planner and audit rely on.
{
  const broken = Object.create(Route.prototype);
  Object.assign(broken, route, {
    hint: 500,
    controls: [
      { sRoute: 50, edge: "north" },
      { sRoute: 10, edge: "west" },
      { sRoute: Number.NaN, edge: "west" },
    ],
    turns: [{ dir: "left", at_m: 900 }],
    calmingMarks: [{ at: 20 }, { at: 10 }],
    edgeStarts: [0, 100, 90],
    _laneEdgeStarts: [0, 300, 200],
  });
  const codes = routeIssues(broken).map((i) => i.code);
  for (const code of [
    "route_hint",
    "edge_starts",
    "lane_edge_starts",
    "controls_order",
    "control_position",
    "turn_position",
    "marks_order",
  ])
    assert.equal(codes.includes(code), true, code);
  assert.equal(
    routeIssues(broken).every((i) => typeof i.message === "string" && i.message.length > 10),
    true,
  );
  console.log("✓ route consistency issues are reported by code");
}

// 6. A turn through a junction names an unknown road instead of failing on a missing record.
function junctionTurns() {
  assert.equal(map.turnThrough(["west", "north"], 0, new Set()).turn, "left");
  assert.equal(map.turnThrough(["west", "north"], 1, new Set()).turn, "straight");
  assert.throws(() => map.turnThrough(["west", "nowhere"], 0, new Set()), /unknown road nowhere/);
  assert.throws(() => map.turnThrough(["gone", "north"], 0, new Set()), /unknown road gone/);
  assert.throws(() => map.turnThrough(["west"], 3, new Set()), /index of an edge in it/);
  assert.throws(() => map.turnThrough("west", 0, new Set()), /index of an edge in it/);
  console.log("✓ junction turns name unknown roads");
}
junctionTurns();

// 7. Following refuses a lead it cannot measure, and the behind-in-lane check a lookback.
{
  const car = new Vehicle(0, 0, 0, 10);
  const policy = followingPolicy(car, { gap_m: 30, speed: 8 });
  assert.ok(policy.safe_speed_mps > 0 && Number.isFinite(policy.target_gap_m));
  assert.throws(() => followingPolicy(car, { gap_m: Number.NaN, speed: 8 }), /finite gap and speed/);
  assert.throws(() => followingPolicy(car, { gap_m: 30 }), /finite gap and speed/);
  assert.throws(() => followingPolicy(car, null), /finite gap and speed/);
  assert.throws(() => followingPolicy({ v: Number.NaN }, { gap_m: 1, speed: 1 }), /vehicle with a finite speed/);
  assert.throws(() => followingPolicy(car, { gap_m: 30, speed: 8 }, { scale: 0 }), /scale must be finite and positive/);
  assert.throws(() => followingPolicy(car, { gap_m: 30, speed: 8 }, { scale: Infinity }), /scale must be finite/);
  const behind = new Vehicle(-10, 0, 0, 10);
  assert.ok(behindInLane(car, behind, 20) > 0);
  assert.throws(() => behindInLane(car, behind, Number.NaN), /lookback must be a nonnegative distance/);
  assert.throws(() => behindInLane(car, behind, -1), /lookback must be a nonnegative distance/);
  console.log("✓ following inputs are checked");
}

// 8. The world clock refuses hours and days that would silently disable time-of-day rules.
{
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.setClock({ hour: 15.5, weekday: 0 });
  assert.equal(world.clock.hour, 15.5);
  assert.equal(world.clock.sun_deg, undefined);
  world.setClock({ hour: 24, sun_deg: -10 });
  world.setClock(null);
  assert.equal(world.clock, null);
  assert.throws(() => world.setClock({ hour: Number.NaN }), /hour must be a finite hour from 0 to 24/);
  assert.throws(() => world.setClock({ hour: 25 }), /hour must be a finite hour/);
  assert.throws(() => world.setClock({ hour: -1 }), /hour must be a finite hour/);
  assert.throws(() => world.setClock({ hour: "15" }), /hour must be a finite hour/);
  assert.throws(() => world.setClock({ hour: 12, weekday: 7 }), /weekday must be a whole day/);
  assert.throws(() => world.setClock({ hour: 12, weekday: 1.5 }), /weekday must be a whole day/);
  assert.throws(() => world.setClock({ hour: 12, sun_deg: Number.NaN }), /sun elevation must be finite/);
  assert.throws(() => world.setClock("noon"), /object or null/);
  assert.equal(world.clock, null, "a refused clock leaves the old one");
  console.log("✓ the world clock is checked");
}

// 9. Moving a parked car says whether it moved.
{
  const world = new World(map, { parked: 1, pedestrians: 0 });
  const car = world.parked.list[0];
  assert.ok(car, "the fixture parks a car");
  assert.equal(world.parked.move(car, car.x + 0.2, car.y), true);
  assert.equal(world.parked.move(car, car.x + 60, car.y), true, "into another grid cell");
  assert.equal(world.parked.near(car.center[0], car.center[1], 1).includes(car), true);
  const stray = new Vehicle(5, 5, 0, 0);
  assert.equal(world.parked.move(stray, 6, 6), false);
  assert.equal(stray.x, 5, "a car the grid does not hold stays put");
  assert.deepEqual(world.inspectParking().issues, []);
  console.log("✓ ParkedCars.move reports whether it moved");
}
