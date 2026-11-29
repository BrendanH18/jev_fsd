// Node 22: node --experimental-default-type=module scripts/test_500_sim-brain_step.mjs
// stepWorld's argument checks, the stage and feature it tags a thrown error with, and the feature keys
// the hook lists carry.
import assert from "node:assert/strict";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { stepWorld, stepErrorContext } = await import("../static/js/sim/step.js");
const { FEATURES, SLOTS, hooks, hookOwners } = await import("../static/js/sim/features/index.js");
const { hookEntries, slotOf } = await import("../static/js/sim/feature-schema.js");

const pts = [
  [0, 0],
  [120, 0],
];
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [-10, -10, 130, 10],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 120, y: 0 },
  ],
  edges: [
    {
      id: "road",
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
  lanes: [{ edge: "road", idx: 0, pts }],
  intersections: [],
  stops: [],
  buildings: [],
});
const make = () => {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.placeOnLane(map.lane("road", 0), 20);
  return { world, fleet: { step() {} }, autopilot: { enabled: false } };
};
const DT = 1 / 60;

// 1. Missing parts fail with a TypeError that names the part, before anything moves.
{
  const ctx = make();
  assert.throws(() => stepWorld(undefined, DT, 0), /requires a world with an ego car/);
  assert.throws(() => stepWorld({ ...ctx, world: null }, DT, 0), /requires a world with an ego car/);
  assert.throws(() => stepWorld({ ...ctx, fleet: {} }, DT, 0), /requires a traffic fleet/);
  assert.throws(() => stepWorld({ ...ctx, autopilot: null }, DT, 0), /requires an autopilot/);
  assert.throws(() => stepWorld({ ...ctx, autopilot: { enabled: true } }, DT, 0), /enabled autopilot that can step/);
  assert.throws(() => stepWorld({ ...ctx, world: { ego: {} } }, DT, 0), /parked cars and a crowd/);
  assert.equal(ctx.world.tick, 0);
  // (a disabled autopilot needs no step function, as the authored tests use it)
  stepWorld(ctx, DT, 0);
  assert.equal(ctx.world.tick, 1);
  console.log("✓ stepWorld names the missing part");
}

// 2. A thrown error keeps its identity and message and carries where it came from.
const stageOf = (mutate, input = {}) => {
  const ctx = make();
  stepWorld(ctx, DT, 0);
  mutate(ctx);
  const tick = ctx.world.tick,
    t = ctx.world.t;
  let caught = null;
  try {
    stepWorld({ ...ctx, input }, DT, t * 1000);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, "the step should have thrown");
  const context = stepErrorContext(caught);
  assert.equal(context.tick, tick);
  assert.equal(context.t, t);
  assert.equal(Object.keys(caught).includes("stepContext"), false, "the tag stays out of enumerable fields");
  return { error: caught, context };
};
{
  const injected = new Error("Injected parked failure");
  const parked = stageOf(({ world }) => {
    world.parked.step = () => {
      throw injected;
    };
  });
  assert.equal(parked.error, injected);
  assert.equal(parked.error.message, "Injected parked failure");
  assert.equal(parked.context.stage, "parked");
  assert.equal(parked.context.feature, null);
  assert.equal(
    stageOf(({ fleet }) => {
      fleet.step = () => {
        throw new Error("traffic");
      };
    }).context.stage,
    "traffic",
  );
  assert.equal(
    stageOf(({ world }) => {
      world.crowd.step = () => {
        throw new Error("crowd");
      };
    }).context.stage,
    "crowd",
  );
  assert.equal(
    stageOf(({ world }) => {
      world.audit = () => {
        throw new Error("audit");
      };
    }).context.stage,
    "audit",
  );
  const pose = stageOf(({ world }) => {
    world.ego.v = Number.NaN;
  }, null);
  assert.match(pose.error.message, /^Invalid ego pose after driver step$/);
  assert.equal(pose.context.stage, "manual");
  // a registered feature's hook that throws is named by its record's key
  const feature = stageOf(({ world }) => {
    Object.defineProperty(world, "ice", {
      get() {
        throw new Error("ice state lost");
      },
    });
  });
  assert.equal(feature.context.stage, "first");
  assert.equal(feature.context.feature, "ice");
  // a decision that failed while waiting fails the next step as "decision", and keeps its first tag
  const decided = make();
  const failure = new Error("decision failed");
  decided.autopilot.stepFailure = { error: failure };
  assert.throws(
    () => stepWorld(decided, DT, 0),
    (e) => e === failure,
  );
  assert.equal(stepErrorContext(failure).stage, "decision");
  decided.world.tick = 5;
  assert.throws(
    () => stepWorld(decided, DT, 0),
    (e) => e === failure,
  );
  assert.equal(stepErrorContext(failure).tick, 0, "a rethrown error keeps the step it first failed at");
  // frozen errors and thrown strings pass through untagged
  const frozen = Object.freeze(new Error("frozen"));
  const strings = make();
  strings.fleet.step = () => {
    throw "plain string";
  };
  assert.throws(
    () => stepWorld(strings, DT, 0),
    (e) => e === "plain string",
  );
  const frozenCtx = make();
  frozenCtx.fleet.step = () => {
    throw frozen;
  };
  assert.throws(
    () => stepWorld(frozenCtx, DT, 0),
    (e) => e === frozen,
  );
  assert.equal(stepErrorContext(frozen), null);
  assert.equal(stepErrorContext("plain string"), null);
  console.log("✓ a thrown step error says which stage and feature threw it");
}

// 3. Every hook carries its record's key, and hookOwners lists them in registration order.
{
  const keys = new Set(FEATURES.map((f) => f.key));
  let hooksSeen = 0;
  for (const [name, slots] of Object.entries(SLOTS))
    for (const slot of slots) {
      if (name === "metric" || name === "prompt" || name === "notice") continue;
      // (only hook pipelines: a record field that is data or a table of its own is not one)
      const runnable = (hook) => typeof hook === "function" || typeof hook?.run === "function";
      if (FEATURES.some((f) => hookEntries(f[name]).some((hook) => !runnable(hook)))) continue;
      const expected = FEATURES.flatMap((f) =>
        hookEntries(f[name])
          .filter((hook) => slotOf(hook) === slot)
          .map(() => f.key),
      );
      assert.deepEqual(hookOwners(name, slot), expected, `${name}/${slot}`);
      for (const hook of hooks(name, slot)) {
        hooksSeen++;
        assert.equal(keys.has(hook.feature), true, `${name}/${slot}`);
      }
    }
  assert.ok(hooksSeen > 100);
  assert.deepEqual(hookOwners("stepBeforeTraffic", "first").includes("ice"), true);
  console.log(`✓ ${hooksSeen} hooks name their feature`);
}
