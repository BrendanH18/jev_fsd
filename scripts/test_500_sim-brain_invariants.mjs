// Node 22: node --experimental-default-type=module scripts/test_500_sim-brain_invariants.mjs
// Regression coverage for behaviour the simulation already has: roundabout yielding, the following
// policy, the parking reservation life cycle, open doors as obstacles, bus pull-out yielding, the
// emergency drive-on latch and the weather's grip.
import assert from "node:assert/strict";
globalThis.document = { querySelector: () => null };
await import("../static/js/sim/features/index.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { BUS, CAR, ROAD, Vehicle } = await import("../static/js/sim/vehicle.js");
const { WEATHER, setWeather } = await import("../static/js/sim/weather.js");
const { ringBusy } = await import("../static/js/sim/roundabout.js");
const { FOLLOWING_STANDSTILL_M, followingPolicy } = await import("../static/js/sim/following.js");
const { releaseSlot, reserveSlot } = await import("../static/js/sim/parking.js");
const { BUS_YIELD_DECEL, BUS_YIELD_GAP_M, busYield, canStopFor } = await import("../static/js/sim/bus.js");
const { emergencyLead } = await import("../static/js/sim/emergency.js");

// 1. Roundabouts: a circulating vehicle due at the entry within 3.5 s holds it, the approach's extra
// seconds widen the window, the ring's direction counts, and traffic outside the ring does not.
{
  const rb = { x: 0, y: 0, outer_r: 14, island_r: 6, lane_r: 10, ccw: true };
  const entry = { x: 14, y: 0 };
  // a quarter turn before the entry (ccw), 15.7 m of arc
  const at = (deg, v, ring = rb) => {
    const a = (deg * Math.PI) / 180;
    return new Vehicle(ring.x + Math.cos(a) * ring.lane_r, ring.y + Math.sin(a) * ring.lane_r, a + Math.PI / 2, v);
  };
  const arc = (Math.PI / 2) * rb.lane_r;
  assert.equal(ringBusy(rb, entry, [at(-90, arc / 3.4)]), true);
  assert.equal(ringBusy(rb, entry, [at(-90, arc / 3.6)]), false);
  assert.equal(ringBusy(rb, entry, [at(-90, arc / 5)], null, 1.6), true, "the approach widens the window");
  // the same vehicle a quarter turn *past* the entry is three quarters of the ring away from it
  assert.equal(ringBusy(rb, entry, [at(90, arc / 3.4)]), false);
  assert.equal(ringBusy({ ...rb, ccw: false }, entry, [at(90, arc / 3.4)]), true, "a clockwise ring");
  // anything at the entry itself holds it, moving or not
  assert.equal(ringBusy(rb, entry, [at(10, 0)]), true);
  // outside the ring or on the island: not circulating
  assert.equal(ringBusy(rb, entry, [new Vehicle(0, -16, 0, 8)]), false);
  assert.equal(ringBusy(rb, entry, [new Vehicle(0, -4, 0, 8)]), false);
  console.log("✓ roundabout entries are held by circulating traffic only");
}

// 2. The following policy: a standstill gap at rest, more room with speed and less grip, twice the
// speed-dependent room when tailgated, and no speed at all inside the standstill gap.
{
  setWeather("dry");
  const at = (v) => new Vehicle(0, 0, 0, v);
  const rest = followingPolicy(at(0), { gap_m: 10, speed: 0 });
  assert.equal(rest.target_gap_m, FOLLOWING_STANDSTILL_M);
  const slow = followingPolicy(at(8), { gap_m: 40, speed: 8 });
  const fast = followingPolicy(at(16), { gap_m: 40, speed: 16 });
  assert.ok(fast.target_gap_m > slow.target_gap_m);
  const doubled = followingPolicy(at(16), { gap_m: 40, speed: 16 }, { scale: 2 });
  assert.ok(
    Math.abs(doubled.target_gap_m - FOLLOWING_STANDSTILL_M - 2 * (fast.target_gap_m - FOLLOWING_STANDSTILL_M)) < 1e-9,
  );
  assert.equal(followingPolicy(at(10), { gap_m: FOLLOWING_STANDSTILL_M, speed: 0 }).safe_speed_mps, 0);
  setWeather("snow");
  const snowy = followingPolicy(at(16), { gap_m: 40, speed: 16 });
  setWeather("dry");
  assert.ok(snowy.headway_s > fast.headway_s && snowy.target_gap_m > fast.target_gap_m);
  console.log("✓ the following gap grows with speed, low grip and a tailgater");
}

// A street with a parking lane for the parking and door checks.
const pts = [
  [0, 0],
  [200, 0],
];
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [-10, -10, 210, 10],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 200, y: 0 },
  ],
  edges: [
    {
      id: "road",
      from: "a",
      to: "b",
      pts,
      length: 200,
      lanes: 1,
      lane_offsets: [0],
      asphalt: [-2, 4.5],
      parking: [0, 2.5],
      cls: "residential",
      limit: 11.2,
      oneway: true,
    },
  ],
  lanes: [{ edge: "road", idx: 0, pts }],
  intersections: [],
  stops: [],
  buildings: [],
});

// 3. The reservation life cycle: one owner at a time, released only by its holder, cleared when a car
// parks in the bay, and the bay freed when the car pulls out.
{
  const world = new World(map, { parked: 0.5, pedestrians: 0 });
  const parked = world.parked;
  const empty = parked.slots.find((slot) => !slot.occupant);
  const owner = {},
    rival = {};
  reserveSlot(map, empty, owner);
  assert.equal(releaseSlot(empty, rival), false);
  assert.equal(empty.reserved.owner === owner, true);
  const car = new Vehicle(empty.x, empty.y, empty.psi, 0);
  car.id = "arrival";
  car.slot = empty;
  parked.add(car);
  assert.equal(empty.reserved, null, "parking clears the reservation");
  assert.equal(empty.occupant === car, true);
  assert.equal(releaseSlot(empty, owner), false, "a released reservation cannot be released twice");
  assert.equal(parked.remove(car), true);
  assert.equal(empty.occupant, null);
  assert.equal(parked.removed.at(-1) === car, true);
  assert.equal(parked.remove(car), false);
  assert.deepEqual(world.inspectParking().issues, []);
  console.log("✓ a bay's reservation and occupant change hands in order");
}

// 4. An open door is an obstacle while it swings, closes after its time, and a car with an open door
// cannot pull out.
{
  const world = new World(map, { parked: 1, pedestrians: 0 });
  const car = world.parked.list[3];
  const door = world.parked.openDoor(car, { duration: 2 });
  assert.equal(world.parked.remove(car), false, "no pulling out with a door open");
  world.parked.step(1, world);
  const near = world.obstaclesNear(door.x, door.y, 3);
  assert.equal(near.includes(door), true);
  assert.equal(world.parked.openDoor(car), null, "one door at a time");
  world.parked.step(1.01, world);
  assert.equal(car.door, null);
  assert.equal(world.obstaclesNear(door.x, door.y, 3).includes(door), false);
  assert.equal(world.parked.activeDoors.length, 0);
  console.log("✓ open doors are obstacles until they close");
}

// 5. Buses pulling out: only a signalling bus on a street of 60 km/h or less, only traffic behind it in
// the lane it pulls into, and canStopFor's boundary is the exact braking distance.
{
  const bus = new Vehicle(50, 0, 0, 0, BUS);
  bus.kind = "bus";
  bus.transit = { phase: "leaving", limit: 13.9, shift: 0, laneWidth: 3.5 };
  const car = new Vehicle(20, 0, 0, 10);
  const owed = busYield(car, bus);
  assert.ok(owed?.inLane && !owed.beside);
  assert.ok(Math.abs(owed.stop_m - (owed.behind_m - BUS_YIELD_GAP_M)) < 1e-12);
  bus.transit.limit = 70 / 3.6;
  assert.equal(busYield(car, bus), null, "above 60 km/h the bus waits for a gap");
  bus.transit = { phase: "dwell", limit: 13.9 };
  assert.equal(busYield(car, bus), null, "not signalling");
  bus.transit = { phase: "leaving", limit: 13.9, shift: 0, laneWidth: 3.5 };
  assert.equal(busYield(new Vehicle(20, 5, 0, 10), bus), null, "another lane");
  assert.equal(busYield(new Vehicle(48, 0.2, 0, 3), bus), null, "already beside it");
  const v = 12,
    room = (v * v) / (2 * BUS_YIELD_DECEL);
  assert.equal(canStopFor(v, room), true);
  assert.equal(canStopFor(v, room - 1e-9), false);
  assert.equal(canStopFor(-3, 0), true, "reversing needs no room");
  assert.equal(canStopFor(Number.NaN, 100), false);
  console.log("✓ bus pull-out yielding keeps its conditions");
}

// 6. The emergency drive-on latch: granted only with `ready` while the vehicle is held up behind the
// car, then kept without it (and after the siren stops) until the call record goes.
{
  const ego = new Vehicle(0, 0, 0, 0);
  const world = { ego, evCalls: new Map() };
  const ev = new Vehicle(-12, 0, 0, 0);
  Object.assign(ev, { id: "ev1", siren: true, blockedBy: [ego], blockedFor: 4 });
  assert.equal(emergencyLead(world, ev, true), false, "no call record, no latch");
  world.evCalls.set("ev1", { since: 0, v0: 0, lead: false, ahead: null });
  assert.equal(emergencyLead(world, ev, false), false, "sensing alone cannot grant it");
  ev.blockedFor = 2;
  assert.equal(emergencyLead(world, ev, true), false, "not held up long enough");
  ev.blockedFor = 4;
  ev.psi = Math.PI / 2;
  assert.equal(emergencyLead(world, ev, true), false, "not going the car's way");
  ev.psi = 0;
  assert.equal(emergencyLead(world, ev, true), true);
  ev.blockedBy = [];
  ev.psi = Math.PI;
  assert.equal(emergencyLead(world, ev, false), true, "the latch holds once granted");
  ev.siren = false;
  assert.equal(emergencyLead(world, ev), true);
  world.evCalls.delete("ev1");
  assert.equal(emergencyLead(world, ev, true), false);
  console.log("✓ the drive-on latch is granted once and kept");
}

// 7. Weather presets set the shared grip; an unknown name is dry, and a World sets its own.
{
  for (const [name, preset] of Object.entries(WEATHER)) {
    assert.equal(setWeather(name).name, name);
    assert.equal(ROAD.mu, preset.mu);
  }
  assert.equal(setWeather(" Rain ").name, "rain");
  assert.equal(setWeather("hail").name, "dry");
  assert.equal(ROAD.mu, WEATHER.dry.mu);
  const snowy = new World(map, { parked: 0, pedestrians: 0, weather: "snow" });
  assert.equal(ROAD.mu, WEATHER.snow.mu);
  assert.equal(snowy.inspect().world.issues.length, 0);
  new World(map, { parked: 0, pedestrians: 0 });
  assert.equal(snowy.inspect().world.issues[0].code, "weather_grip", "the newer World's weather wins");
  assert.equal(CAR.length > 0, true);
  setWeather("dry");
  console.log("✓ weather presets set the shared grip");
}
