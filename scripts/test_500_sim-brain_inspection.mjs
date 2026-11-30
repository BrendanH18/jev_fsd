// Node 22: node --experimental-default-type=module scripts/test_500_sim-brain_inspection.mjs
// The read-only parking and world inspections: each issue code on a corrupted copy, none on a live
// city drive, and no effect on the drive (an inspected twin stays identical to an uninspected one).
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
globalThis.document = { querySelector: () => null };
const start = performance.now();
const { load } = await import("./drive_lab_maps.mjs");
const { Route } = await import("../static/js/map/route.js");
const { routeIssues } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle, ROAD } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { reserveSlot } = await import("../static/js/sim/parking.js");
const { inspectParking, PARKING_ISSUES } = await import("../static/js/sim/parking-inspection.js");
const { inspectWorld, WORLD_ISSUES } = await import("../static/js/sim/world-inspection.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { browserRoute } = await import("../static/js/demo/routing.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { stepWorld } = await import("../static/js/sim/step.js");

const map = load("kitsilano");
const free = freeDriveOptions();
function drive(seed = 1) {
  const world = new World(map, { seed, weather: "dry", ...free.world });
  const fleet = new NpcFleet(world, { count: 16, seed, ...free.fleet });
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  const { x, y, psi } = world.ego;
  // (a goal some 400 m off, the first such lane end in the pack's order)
  let goal = null;
  for (const lane of map.lanes.values()) {
    const [gx, gy] = lane.pts.at(-1);
    const d = Math.hypot(gx - x, gy - y);
    if (d > 350 && d < 450) {
      goal = { x: gx, y: gy };
      const data = browserRoute(map, { x, y, heading: psi }, goal);
      if (data) {
        world.route = new Route(data, map, world.ego.spec);
        world.destination = [gx, gy]; // (the app's shape: main.js, the bench runner and the arena)
        break;
      }
    }
  }
  assert.ok(world.route, "the fixture finds a route");
  autopilot.setEnabled(true);
  return { world, fleet, autopilot };
}
const codes = (report) => report.issues.map((i) => i.code);

// 1. A live city drive inspects clean, and inspecting it changes nothing.
const inspected = drive();
const plain = drive();
const DT = 1 / 60;
let checks = 0;
for (let k = 1; k <= 60 * 25; k++) {
  stepWorld(inspected, DT, inspected.world.t * 1000);
  if (inspected.autopilot.firing) await inspected.autopilot.firing;
  stepWorld(plain, DT, plain.world.t * 1000);
  if (plain.autopilot.firing) await plain.autopilot.firing;
  if (k % 60 === 0) {
    const report = inspected.world.inspect();
    assert.deepEqual(codes(report.world), [], `world issues at ${inspected.world.t.toFixed(1)} s`);
    assert.deepEqual(codes(report.parking), [], `parking issues at ${inspected.world.t.toFixed(1)} s`);
    assert.deepEqual(routeIssues(inspected.world.route), []);
    checks++;
  }
}
const pose = (ctx) => [
  ctx.world.ego.x,
  ctx.world.ego.y,
  ctx.world.ego.v,
  ctx.world.parked.list.length,
  ctx.world.npcs.length,
];
assert.deepEqual(pose(inspected), pose(plain), "an inspected drive matches an uninspected one");
assert.deepEqual(inspected.world.violations, plain.world.violations);
const live = inspected.world.inspect().parking;
assert.ok(live.cars > 20 && live.slots >= live.cars && live.occupied > 0, JSON.stringify(live));
console.log(`✓ ${checks} inspections of a city drive found nothing and changed nothing`);

// 2. Each parking issue on a corrupted copy of the live state.
{
  const { world } = drive(2);
  const parked = world.parked;
  const [a, b, c] = parked.list.filter((car) => car.slot);
  const free = parked.slots.find((slot) => !slot.occupant && !slot.reserved);
  // reservations of the wrong shape, and one both reserved and occupied
  free.reserved = { owner: null, sFrom: 1, sTo: 2 };
  a.slot.reserved = reserveSlot(map, { ...a.slot }, {});
  // an occupant that does not point back, and one car in two bays
  const other = parked.slots.find((slot) => slot !== free && !slot.occupant && !slot.reserved);
  other.occupant = b;
  // a car moved without its grid cell, a car missing from the grid, a stray in it
  c.x += 400;
  const lone = parked.list.find((car) => car !== a && car !== b && car !== c && car.slot);
  for (const cell of parked.grid.values()) {
    const i = cell.indexOf(lone);
    if (i >= 0) cell.splice(i, 1);
  }
  parked.grid.get(parked.grid.keys().next().value).push(new Vehicle(1, 1, 0, 0));
  parked.grid.set("broken-cell", null); // a cell that is not a list is reported, not thrown on
  // a car listed twice, a duplicate id, a lost parked flag, a moving car, a bad pose
  parked.list.push(a);
  const twin = parked.list.find((car) => car !== a && car !== b && car !== c && car !== lone);
  twin.id = b.id;
  b.parked = false;
  b.v = 2;
  const bad = parked.list.find((car) => ![a, b, c, lone, twin].includes(car));
  bad.psi = Number.NaN;
  // a door whose car lost it, and an overgrown change log
  const door = parked.openDoor(lone);
  assert.ok(door);
  lone.door = null;
  door.t = Number.NaN;
  parked.removed.push(...Array.from({ length: 300 }, () => a));
  // and a bay on an edge the map does not have, with no position
  parked.slots.push({ edge: "no_such_edge", x: Number.NaN, y: 0, psi: 0, occupant: null, reserved: null });
  const report = inspectParking(parked, map);
  const found = new Set(codes(report));
  for (const code of Object.keys(PARKING_ISSUES)) if (code !== "parked_list") assert.equal(found.has(code), true, code);
  assert.equal(
    report.issues.every((i) => i.message === PARKING_ISSUES[i.code]),
    true,
  );
  assert.equal(codes(inspectParking(null)).join(), "parked_list");
  assert.equal(codes(inspectParking({ list: [], slots: {} })).join(), "parked_list");
  console.log(`✓ ${found.size} parking issue codes found on a corrupted copy`);
}

// 3. Each world issue on a corrupted world.
{
  const { world } = drive(3);
  assert.deepEqual(codes(inspectWorld(world)), []);
  setWeather("snow");
  assert.equal(codes(inspectWorld(world)).join(), "weather_grip", "another World's weather");
  setWeather(world.weather);
  assert.equal(ROAD.mu > 0.5, true);
  world.t = -1;
  world.ego.id = "ego";
  world.npcs.push(world.ego, world.npcs[0]);
  world.parked.list[0].id = world.npcs[0].id;
  world.route.hint = 1e9;
  world.violations.collisions = Number.NaN;
  world.events = null;
  world.weather = "hail";
  const first = Object.keys(world).find(
    (key) => world[key] instanceof Map && key.endsWith("Calls") && key !== "crosswalkCalls",
  );
  const seenKey = Object.keys(world).find((key) => key.endsWith("Seen") && typeof world[key] === "boolean");
  if (first) world[first] = {};
  if (seenKey) world[seenKey] = 1;
  const found = new Set(codes(inspectWorld(world)));
  for (const code of [
    "world_clock",
    "world_weather",
    "ego_id",
    "ego_in_traffic",
    "traffic_duplicate",
    "vehicle_duplicate_id",
    "route_hint",
    "violation_counter",
    "events",
    ...(first ? ["feature_calls"] : []),
    ...(seenKey ? ["feature_seen"] : []),
  ])
    assert.equal(found.has(code), true, code);
  world.ego.x = Infinity;
  assert.equal(codes(inspectWorld(world)).includes("ego_pose"), true);
  assert.equal(
    inspectWorld(world).issues.every((i) => i.message === WORLD_ISSUES[i.code]),
    true,
  );
  console.log(`✓ ${found.size + 1} world issue codes found on a corrupted world`);
}
const seconds = (performance.now() - start) / 1000;
console.log(`(${seconds.toFixed(1)} s)`);
process.exit(0);
