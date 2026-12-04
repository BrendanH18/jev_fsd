// Node 22: node --experimental-default-type=module scripts/test_k3_sim-brain_map.mjs
// The map and route reports (static/js/map/map-report.js, static/js/map/route-report.js) on Kitsilano and
// on a routed drive there: each report's numbers against the map and route they read, the errors for a
// bad argument, and that reading every report leaves the route's tracking hint where it was.
import { performance } from "node:perf_hooks";
import assert from "./safe_assert.mjs";
const { drive, map, started } = await import("./k2_sim_brain_fixture.mjs");
const m = await import("../static/js/map/map-report.js");
const r = await import("../static/js/map/route-report.js");
const { signalTimetable } = await import("../static/js/sim/signal-timetable.js");
const { explainSight } = await import("../static/js/sim/sight-report.js");
const { approachPhase } = await import("../static/js/sim/signals.js");
const { Route } = await import("../static/js/map/route.js");
const { browserRoute } = await import("../static/js/demo/routing.js");

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};
const sum = (rows, field) => rows.reduce((n, row) => n + row[field], 0);

const { world } = drive();
const route = world.route;
const hintBefore = route.hint;
const firstEdge = route.edges[0];

test("mapSummary counts what the map holds", () => {
  const s = m.mapSummary(map);
  assert.equal(s.edges, map.edges.size);
  assert.equal(s.lanes, map.laneList.length);
  assert.equal(s.nodes, map.nodes.size);
  assert.equal(s.signals, map.intersections.size);
  assert.equal(s.stop_signs, map.stops.size);
  assert.equal(s.yield_signs, map.yields.size);
  assert.ok(s.lane_km >= s.road_km && s.road_km > 5, `${s.road_km} km of road, ${s.lane_km} km of lane`);
  assert.ok(s.width_m > 500 && s.height_m > 500);
  assert.ok(s.oneway_edges <= s.edges && s.named_edges <= s.edges);
  assert.throws(() => m.mapSummary({}), /mapSummary requires a loaded map/);
  console.log(`  ${JSON.stringify(s)}`);
});

test("roadClassCensus and speedLimitCensus cover every edge once", () => {
  const classes = m.roadClassCensus(map);
  assert.equal(sum(classes, "edges"), map.edges.size);
  for (let i = 1; i < classes.length; i++) assert.ok(classes[i - 1].length_m >= classes[i].length_m);
  assert.ok(classes.every((row) => row.lanes >= row.edges));
  const limits = m.speedLimitCensus(map);
  assert.equal(sum(limits, "edges"), map.edges.size);
  for (let i = 1; i < limits.length; i++) assert.ok(limits[i - 1].limit_kmh < limits[i].limit_kmh);
  assert.ok(
    limits.some((row) => row.limit_kmh === 50 || row.limit_kmh === 30),
    JSON.stringify(limits),
  );
});

test("controlCensus files every edge under how it ends", () => {
  const c = m.controlCensus(map);
  assert.deepEqual(Object.keys(c), ["signal", "all_way_stop", "stop", "yield", "minor", "equal", "major", "none"]);
  assert.equal(
    Object.values(c).reduce((a, b) => a + b, 0),
    map.edges.size,
  );
  const signalEdges = [...map.edges.values()].filter((e) => e.control?.type === "signal").length;
  assert.equal(c.signal, signalEdges);
  assert.ok(c.stop + c.all_way_stop > 0 && c.signal > 0);
  console.log(`  ${JSON.stringify(c)}`);
});

test("turnOptions gives the ways on with the routers' verdict on each", () => {
  const ways = m.turnOptions(map, firstEdge);
  assert.equal(ways.length, map.successors(firstEdge).length);
  if (route.edges.length > 1) {
    const taken = ways.find((w) => w.edge === route.edges[1]);
    assert.ok(taken?.drivable, "the route's own next edge is drivable");
  }
  for (const w of ways) {
    assert.ok(Math.abs(w.angle_deg) <= 180);
    assert.equal(w.drivable, Math.abs(w.angle_deg) <= 130);
    assert.ok(["straight", "left", "right", "uturn"].includes(w.turn));
  }
  assert.throws(() => m.turnOptions(map, "no-such-edge"), /the map has no road no-such-edge/);
});

test("sharpTurns lists only joins over 130 degrees, the sharpest first", () => {
  const sharp = m.sharpTurns(map);
  assert.ok(sharp.length > 0);
  for (const [i, t] of sharp.entries()) {
    assert.ok(Math.abs(t.angle_deg) > 130);
    if (i) assert.ok(Math.abs(sharp[i - 1].angle_deg) >= Math.abs(t.angle_deg));
  }
  assert.ok(
    sharp.some((t) => t.back),
    "a two-way street's way back is one of them",
  );
  assert.equal(m.SHARP_TURN_RAD, (130 * Math.PI) / 180);
});

test("deadEnds, reachableFrom and connectivity agree on how the streets connect", () => {
  const dead = m.deadEnds(map);
  for (const id of dead.ends)
    assert.equal(
      m.turnOptions(map, id).some((w) => w.drivable),
      false,
    );
  const reach = m.reachableFrom(map, firstEdge);
  assert.equal(reach.reachable + reach.unreachable.length, map.edges.size);
  for (const id of route.edges) assert.equal(reach.unreachable.includes(id), false, `route edge ${id}`);
  assert.ok(reach.share > 0.5 && reach.share <= 1);
  const net = m.connectivity(map);
  assert.equal(net.edges, map.edges.size);
  assert.equal(net.largest + net.outside.length, net.edges);
  assert.equal(net.connected, net.groups === 1);
  assert.ok(net.largest >= 0.75 * net.edges, JSON.stringify({ ...net, outside: net.outside.length }));
  // (an edge that cannot be left is in no group with another, so it is outside the largest or is the map)
  for (const id of dead.ends) assert.ok(net.outside.includes(id) || net.edges === 1);
  // (from inside the largest group, everything in it is reachable)
  assert.ok(reach.reachable >= net.largest || net.outside.includes(firstEdge));
  assert.throws(() => m.reachableFrom(map, "nope"), /no road nope/);
  console.log(
    `  ${net.groups} groups, largest ${net.largest} of ${net.edges}; ${dead.ends.length} dead ends, ${dead.starts.length} unreachable starts`,
  );
});

test("layerCensus counts each layer loaded beside the pack", () => {
  const layers = m.layerCensus(map);
  assert.equal(Object.keys(layers).length, 17);
  assert.equal(layers.crosswalks, map.crosswalks.length);
  assert.equal(layers.driveways, map.driveways.length);
  assert.equal(layers.calming_devices, map.calming.length);
  assert.ok(Object.values(layers).every((n) => Number.isInteger(n) && n >= 0));
  assert.ok(layers.crosswalks + layers.zones + layers.transit_stops > 0, JSON.stringify(layers));
});

test("streetIndex and findStreet find a street by part of its name", () => {
  const streets = m.streetIndex(map);
  assert.ok(streets.length > 20);
  for (let i = 1; i < streets.length; i++) assert.ok(streets[i - 1].length_m >= streets[i].length_m);
  assert.equal(sum(streets, "length_m") > 0, true);
  const found = m.findStreet(map, "4TH");
  assert.ok(found.length > 0 && found.every((row) => row.name.toLowerCase().includes("4th")));
  assert.equal(m.findStreet(map, "no street has this name").length, 0);
  assert.throws(() => m.findStreet(map, "  "), /part of a street's name/);
});

test("shortEdges lists the junction links, the shortest first", () => {
  const short = m.shortEdges(map, 8);
  assert.ok(short.every((row) => row.length_m < 8));
  for (let i = 1; i < short.length; i++) assert.ok(short[i - 1].length_m <= short[i].length_m);
  assert.ok(m.shortEdges(map, 1000).length >= short.length);
  assert.throws(() => m.shortEdges(map, 0), /above 0/);
});

test("describeEdge and describeJunction say one street and one junction as data", () => {
  const e = m.describeEdge(map, firstEdge);
  const raw = map.edges.get(firstEdge);
  assert.equal(e.edge, firstEdge);
  assert.equal(e.lanes, raw.lanes || 1);
  assert.equal(e.limit_kmh, Math.round(raw.limit * 3.6));
  assert.equal(e.ways_on.length, map.successors(firstEdge).length);
  assert.ok(["signal", "all_way_stop", "stop", "yield", "minor", "equal", "major", "none"].includes(e.ending));
  assert.equal(e.control === null, !raw.control);
  assert.throws(() => m.describeEdge(map, 42), /no road 42/);
  const j = m.describeJunction(map, raw.to);
  assert.ok(j.incoming.some((row) => row.edge === firstEdge));
  assert.equal(j.outgoing.length, (map.out.get(raw.to) || []).length);
  assert.ok(j.streets.length >= 1);
  assert.throws(() => m.describeJunction(map, "n-nowhere"), /no node n-nowhere/);
  const signal = map.intersections.values().next().value;
  const vertex = [...map.junctionNodes(signal)][0];
  assert.equal(m.describeJunction(map, vertex).signal, signal.id);
});

test("locate and locateWords say where the car is", () => {
  const { x, y, psi } = world.ego;
  const at = m.locate(map, x, y, psi);
  const road = world.roadInfo();
  assert.equal(at.on_road, true);
  assert.equal(at.edge, road.lane.edge);
  assert.equal(at.lane, road.lane.idx);
  assert.ok(Math.abs(at.lateral_m) < 0.5 && Math.abs(at.heading_error_deg) < 5);
  assert.ok(at.junction.distance_m >= 0);
  const words = m.locateWords(map, x, y, psi);
  assert.match(words, /^on .+ \(e\d+, lane \d of \d\), \d+\.\d m along/);
  assert.equal(m.locate(map, 1e6, 1e6).edge, null);
  assert.match(m.locateWords(map, 1e6, 1e6), /^no lane within 60 m/);
  assert.throws(() => m.locate(map, NaN, 0), /finite metres/);
  assert.throws(() => m.locate(map, 0, 0, "north"), /heading in radians/);
  console.log(`  ${words}`);
});

test("routeEdgeTable and routeStreets lay the route out edge by edge and street by street", () => {
  const rows = r.routeEdgeTable(route);
  assert.equal(rows.length, route.edges.length);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i].from_m >= rows[i - 1].from_m);
  assert.ok(Math.abs(sum(rows, "length_m") - route.length) < 1);
  assert.ok(rows.every((row) => row.lane >= 0 && row.lane < row.lanes));
  const streets = r.routeStreets(route);
  assert.equal(sum(streets, "edges"), route.edges.length);
  for (let i = 1; i < streets.length; i++) assert.notEqual(streets[i].name, streets[i - 1].name);
  assert.ok(Math.abs(streets.at(-1).to_m - route.length) < 1);
  assert.throws(() => r.routeEdgeTable({}), /requires a built route/);
});

test("routeControlsTable and routeLaneMoves list the controls and lane moves in order", () => {
  const controls = r.routeControlsTable(route);
  assert.equal(controls.length, route.controls.length);
  for (let i = 1; i < controls.length; i++) assert.ok(controls[i].at_m >= controls[i - 1].at_m);
  assert.ok(controls.every((c) => ["signal", "stop", "yield", "uncontrolled"].includes(c.type)));
  const moves = r.routeLaneMoves(route);
  assert.equal(moves.length, route.laneShifts().length);
  for (const move of moves) {
    assert.equal(move.direction, move.to_lane > move.from_lane ? "right" : "left");
    assert.ok(move.by_m >= 0.5);
  }
});

test("routeSummary counts what the route asks of a driver", () => {
  const s = r.routeSummary(route);
  assert.ok(Math.abs(s.length_m - route.length) < 0.1);
  assert.equal(s.turn_count, route.turns.length);
  assert.equal(s.control_count, route.controls.length);
  assert.equal(
    Object.values(s.turns).reduce((a, b) => a + b, 0),
    route.turns.length,
  );
  assert.ok(s.directness >= 1, `directness ${s.directness}`);
  assert.equal(s.edges, route.edges.length);
  console.log(`  ${JSON.stringify(s)}`);
});

test("routeCurvature and tightestCurve find the bends", () => {
  const samples = r.routeCurvature(route, { step: 5 });
  assert.equal(samples.length, Math.floor(route.length / 5) + 1);
  assert.ok(samples.every((x) => x.radius_m > 0 && ["left", "right", "straight"].includes(x.side)));
  const tight = r.tightestCurve(route);
  if (route.turns.some((t) => t.dir === "left" || t.dir === "right")) {
    assert.ok(tight && tight.radius_m < 60, JSON.stringify(tight));
    assert.ok(samples.every((x) => x.radius_m >= tight.radius_m));
  }
  assert.throws(() => r.routeCurvature(route, { step: 0 }), /step must be metres above 0/);
  assert.throws(() => r.routeCurvature(route, { window: -1 }), /window must be metres above 0/);
});

test("routeSpeedPlan and freeFlowTime bound how fast the route can be driven", () => {
  const plan = r.routeSpeedPlan(route, { step: 10 });
  assert.equal(plan.length, Math.floor(route.length / 10) + 1);
  for (const p of plan) {
    assert.ok(p.speed_mps <= p.limit_mps + 1e-9);
    assert.equal(p.governed_by, p.curve_mps !== null && p.curve_mps < p.limit_mps ? "curve" : "limit");
  }
  const free = r.freeFlowTime(route);
  const top = Math.max(...plan.map((p) => p.limit_mps));
  assert.ok(free.seconds >= route.length / top - 1, `${free.seconds} s for ${route.length} m`);
  assert.ok(Math.abs(free.covered_m - route.length) < 5);
  assert.ok(free.mean_kmh <= top * 3.6 + 0.1);
  assert.throws(() => r.routeSpeedPlan(route, { step: NaN }), /step must be metres above 0/);
});

test("timeLost says on which stretch of the route a drive lost its time", () => {
  // Driven at the speed plan, but for 20 s stood still 250 m along.
  const rows = [];
  let t = 0,
    s = 0,
    stood = 0;
  while (s < Math.min(390, route.length - 1)) {
    const [x, y] = route.pointAt(s);
    rows.push({ t, x, y });
    t += 0.1;
    if (s >= 250 && stood < 20) stood += 0.1;
    else s += 0.1 * r.routeSpeedPlan(route, { step: 5 })[Math.floor(s / 5)].speed_mps;
  }
  const lost = r.timeLost(route, rows);
  assert.equal(lost[0].from_m, 200);
  assert.ok(Math.abs(lost[0].lost_s - 20) < 1.5, `lost ${lost[0].lost_s} s`);
  assert.ok(Math.abs(lost[0].stood_s - 20) < 0.5);
  for (const row of lost.slice(1)) assert.ok(Math.abs(row.lost_s) < 1.5, `${row.from_m} m: ${row.lost_s} s`);
  assert.equal(r.timeLost(route, rows, { top: 1 }).length, 1);
  const away = rows.map((row) => ({ ...row, x: row.x + 5000 }));
  assert.equal(r.timeLost(route, away).length, 0);
  assert.throws(() => r.timeLost(route, rows, { stretch: 0 }), /stretch must be metres above 0/);
  assert.throws(() => r.timeLost(route, null), TypeError);
});

test("routeDirections reads as directions from start to arrival", () => {
  const lines = r.routeDirections(route);
  assert.equal(lines.length, route.turns.length + 2);
  assert.equal(lines[0].dir, "start");
  assert.match(lines[0].text, /^Start on /);
  assert.equal(lines.at(-1).dir, "arrive");
  assert.match(lines.at(-1).text, /^In \d+ m: arrive on /);
  for (const line of lines.slice(1, -1)) assert.match(line.text, /^In \d+ m: (Turn|Go|Take) /);
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i].at_m >= lines[i - 1].at_m);
  for (const line of lines) console.log(`  ${line.text}`);
});

test("routeProgress says how far along a drive is", () => {
  const start = r.routeProgress(route, 0);
  assert.equal(start.share, 0);
  assert.ok(Math.abs(start.remaining_m - route.length) < 0.1);
  assert.equal(start.edge, firstEdge);
  if (route.controls.length) assert.equal(start.next_control.type, route.controls[0].control.type);
  const end = r.routeProgress(route, route.length + 50);
  assert.equal(end.share, 1);
  assert.equal(end.remaining_m, 0);
  assert.equal(end.next_turn, null);
  const mid = r.routeProgress(route, route.length / 2);
  assert.ok(mid.share > 0.49 && mid.share < 0.51);
  assert.throws(() => r.routeProgress(route, NaN), /finite distance along the route/);
});

test("routeDivergence says where two routes part, and routeRevisits what a route passes twice", () => {
  const same = r.routeDivergence(route, route);
  assert.equal(same.same, true);
  assert.equal(same.only_first.length + same.only_second.length, 0);
  // (a second route from the same start to another goal)
  const { x, y, psi } = world.ego;
  let other = null;
  for (const lane of map.lanes.values()) {
    const [gx, gy] = lane.pts.at(-1);
    const d = Math.hypot(gx - x, gy - y);
    if (d < 200 || d > 320) continue;
    const data = browserRoute(map, { x, y, heading: psi }, { x: gx, y: gy });
    if (data && data.edges.join() !== route.edges.join()) {
      other = new Route(data, map, world.ego.spec);
      break;
    }
  }
  assert.ok(other, "a second route");
  const d = r.routeDivergence(route, other);
  assert.equal(d.same, false);
  assert.equal(d.shared_from_start + d.only_first.length + d.shared_to_end, route.edges.length);
  assert.equal(d.shared_from_start + d.only_second.length + d.shared_to_end, other.edges.length);
  assert.ok(Math.abs(d.length_change_m - (other.length - route.length)) < 0.1);
  assert.ok(d.parts_at_m >= 0 && d.parts_at_m <= route.length + 0.1);
  const visits = r.routeRevisits(route);
  assert.equal(visits.revisits, visits.edges.length + visits.junctions.length > 0);
  // (a route that drives its first edge twice is reported)
  const looped = { pts: route.pts, cum: route.cum, map, edges: [firstEdge, ...route.edges.slice(1, 3), firstEdge] };
  const twice = r.routeRevisits(looped);
  assert.equal(twice.revisits, true);
  assert.equal(twice.edges[0].edge, firstEdge);
  assert.deepEqual(twice.edges[0].at_edges, [0, looped.edges.length - 1]);
});

test("routeGeoJSON gives the line, the controls and the turns", () => {
  const g = r.routeGeoJSON(route);
  assert.equal(g.type, "FeatureCollection");
  assert.equal(g.crs, "local metres");
  const line = g.features[0];
  assert.equal(line.geometry.type, "LineString");
  assert.equal(line.geometry.coordinates.length, Math.ceil(route.length / 5) + 1);
  assert.equal(g.features.filter((f) => f.properties.kind === "control").length, route.controls.length);
  assert.equal(g.features.filter((f) => f.properties.kind === "turn").length, route.turns.length);
  const origin = map.pack.origin;
  const ll = r.routeGeoJSON(route, { lonLat: true, everyM: 20 });
  for (const [lon, lat] of ll.features[0].geometry.coordinates) {
    assert.ok(Math.abs(lon - origin.lon) < 0.05 && Math.abs(lat - origin.lat) < 0.05);
  }
  assert.equal(JSON.parse(JSON.stringify(g)).features.length, g.features.length);
  assert.throws(() => r.routeGeoJSON(route, { everyM: 0 }), /everyM must be metres above 0/);
});

test("signalTimetable lists what each light of a junction shows and every change after it", () => {
  const [id, junction] = [...map.intersections].find(([, i]) => i.approaches?.length > 1 && i.plan?.cycle);
  const rows = signalTimetable(map, id, { from: 5, seconds: 2 * junction.plan.cycle });
  const edges = junction.approaches.map((a) => a.edge);
  for (const edge of edges) {
    const own = rows.filter((row) => row.approach === edge);
    assert.equal(own[0].in_s, 0);
    assert.equal(own[0].t, 5);
    assert.ok(
      ["green", "yellow", "red"].every((shows) => own.some((row) => row.shows === shows)),
      `${edge}`,
    );
    for (let i = 1; i < own.length; i++) assert.notEqual(own[i].shows, own[i - 1].shows);
    // Each change is there in the simulation's own phases, and not a tenth of a second sooner.
    for (const row of own.slice(1)) {
      assert.equal(approachPhase(junction, edge, row.t), row.shows);
      assert.notEqual(approachPhase(junction, edge, row.t - 0.1), row.shows);
    }
  }
  assert.ok(rows.some((row) => row.approach.startsWith("walk") && row.shows === "walk"));
  assert.ok(rows.every((row, i) => !i || rows[i - 1].t <= row.t));
  assert.throws(() => signalTimetable(map, "nowhere"), /no signalled junction nowhere/);
  assert.throws(() => signalTimetable(map, id, { seconds: 0 }), RangeError);
});

test("explainSight says why a point or a road user cannot be seen", () => {
  const w = drive({ city: false, npcs: 0 }).world;
  const at = (metres, angle = 0) => ({
    x: w.ego.x + Math.cos(w.ego.psi + angle) * metres,
    y: w.ego.y + Math.sin(w.ego.psi + angle) * metres,
  });
  assert.equal(explainSight(w, at(12)).reason, "clear");
  const far = explainSight(w, at(300));
  assert.equal(far.reason, "range");
  assert.equal(far.limited_by, "distance");
  assert.equal(far.range_m, 80);
  w.visibility.setNight(1);
  assert.equal(explainSight(w, at(60, Math.PI)).limited_by, "darkness");
  w.visibility.glare = () => 15;
  assert.equal(explainSight(w, at(20)).limited_by, "sun glare");
  w.visibility.glare = null;
  w.visibility.setNight(0);
  // Some direction within sight has a building in it.
  const behind = [...Array(72).keys()].map((k) => explainSight(w, at(60, (k * Math.PI) / 36)));
  const building = behind.find((row) => row.reason === "building");
  assert.ok(building && building.building.height_m >= 1.5, "a building hides something at 60 m");
  assert.match(building.text, /^Not seen, 60 m away: a building [\d.]+ m high is in the way\.$/);
  const car = { kind: "car", obb: () => ({ center: [at(12).x, at(12).y], halfLength: 2, halfWidth: 1 }) };
  w.sees = () => false;
  assert.equal(explainSight(w, car).reason, "hidden");
  assert.throws(() => explainSight(w, {}), /takes an object of the World, or a point/);
});

test("reading every report leaves the route's tracking hint and the map as they were", () => {
  assert.equal(route.hint, hintBefore);
  assert.equal(map.edges.size, m.mapSummary(map).edges);
});

console.log(`${checks} checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
