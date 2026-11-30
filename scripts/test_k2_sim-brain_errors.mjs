// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_errors.mjs
// Clear errors for bad inputs to the World and the decision cycle, raised before anything moves: placing
// the car on a missing lane or at a distance that is not finite, a map with nowhere to start, an unknown
// intersection's phase, and sensing, sampling, the decision state and the questions without what they need.
import assert from "node:assert/strict";
const { drive, map } = await import("./k2_sim_brain_fixture.mjs");
const { World } = await import("../static/js/sim/world.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions } = await import("../static/js/brain/state.js");

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};

test("placeOnLane refuses a missing lane or a distance that is not finite, leaving the car where it was", () => {
  const { world } = drive({ city: false });
  const before = [world.ego.x, world.ego.y, world.ego.psi];
  assert.throws(() => world.placeOnLane(undefined, 5), /requires a lane with a polyline/);
  assert.throws(() => world.placeOnLane({ pts: [[0, 0]], cum: [0] }, 5), /requires a lane with a polyline/);
  const lane = [...map.lanes.values()][0];
  assert.throws(() => world.placeOnLane(lane, Number.NaN), /finite distance along the lane/);
  assert.throws(() => world.placeOnLane(lane, undefined), /finite distance along the lane/);
  assert.deepEqual([world.ego.x, world.ego.y, world.ego.psi], before);
  world.placeOnLane(lane, 1);
  assert.ok(Number.isFinite(world.ego.x));
});

test("a map with no road inside its extent says so instead of failing on a missing edge", () => {
  const pts = [
    [100, 100],
    [220, 100],
  ];
  const empty = new MapData({
    bbox: [0, 0, 1, 1],
    // (the extent the car starts in holds none of the map's one road)
    extent: [0, 0, 10, 10],
    nodes: [
      { id: "a", x: 100, y: 100 },
      { id: "b", x: 220, y: 100 },
    ],
    edges: [
      {
        id: "far",
        from: "a",
        to: "b",
        pts,
        length: 120,
        lanes: 1,
        lane_offsets: [0],
        asphalt: [-4, 4],
        parking: [0, 0],
        cls: "residential",
        limit: 11.2,
        oneway: true,
      },
    ],
    lanes: [{ edge: "far", idx: 0, pts }],
    intersections: [],
    stops: [],
    buildings: [],
  });
  assert.throws(() => new World(empty, { seed: 1, parked: 0, pedestrians: 0 }), /no road inside its extent/);
});

test("the phase of an unknown intersection names it", () => {
  const { world } = drive({ city: false });
  assert.throws(() => world.phase("no-such-junction"), /no intersection "no-such-junction"/);
  const id = [...map.intersections.keys()][0];
  assert.ok(world.phase(id).A);
});

test("sensing, sampling, the state and the questions say what they are missing", () => {
  const { world } = drive({ city: false });
  assert.throws(() => buildSnapshot({}), /Snapshot needs a World with a driven car/);
  assert.throws(() => buildSnapshot(null), /Snapshot needs a World with a driven car/);
  const snap = buildSnapshot(world);
  assert.throws(() => sampleCandidates(null, world), /needs a sensing snapshot/);
  assert.throws(() => sampleCandidates(snap, {}), /needs the World the snapshot was taken in/);
  const candidates = sampleCandidates(snap, world);
  const { eligible } = simulateAll(candidates, snap, world);
  assert.throws(() => toJevState(snap, null), /list of simulated manoeuvres/);
  assert.throws(() => toJevState(undefined, candidates), /needs a sensing snapshot/);
  assert.throws(() => buildQuestions(snap, "lane_keep"), /list of eligible manoeuvres/);
  assert.throws(() => buildQuestions({}, eligible), /needs a sensing snapshot/);
  assert.ok(toJevState(snap, candidates).car);
  assert.ok(buildQuestions(snap, eligible).questions);
});

console.log(`${checks} error checks passed`);
process.exit(0);
