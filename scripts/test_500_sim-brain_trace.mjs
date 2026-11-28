// Node 22: node --experimental-default-type=module scripts/test_500_sim-brain_trace.mjs
// The decision trace's explanations, switch points, export, filters and override counts; the
// autopilot's trace and driver accessors; the agent registry's errors.
import assert from "node:assert/strict";
import { Autopilot } from "../static/js/brain/brain.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { registerAgent, removeAgent, setAgentAvailability, updateAgent } from "../static/js/brain/registry.js";
import { Route } from "../static/js/map/route.js";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";

const points = [
  [0, 0],
  [90, 0],
  [180, 0],
];
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [0, -5, 180, 5],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 180, y: 0 },
  ],
  edges: [
    {
      id: "in",
      from: "a",
      to: "b",
      pts: points,
      length: 180,
      lanes: 1,
      lane_width: 3.5,
      width: 3.5,
      lane_offsets: [0],
      asphalt: [-1.75, 1.75],
      cls: "residential",
      limit: 13.9,
      oneway: true,
    },
  ],
  lanes: [{ edge: "in", idx: 0, pts: points }],
  intersections: [],
  stops: [],
  buildings: [],
});
const route = { polyline: points, edges: ["in"], lanes: [0], turns: [] };
const make = (driver, decide) => {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.route = new Route(route, map);
  world.ego.x = 20;
  world.ego.v = 4;
  const autopilot = new Autopilot(world);
  if (decide) autopilot.brains[driver] = { decide };
  autopilot.setBrain(driver);
  return autopilot;
};
const fire = (pilot, simMs) => pilot.fire(buildSnapshot(pilot.world), simMs, ["test"]);

// 1. The autopilot exposes the running capture and says whether a driver switch took.
{
  const pilot = make("rules");
  assert.equal(pilot.decisionTrace, null);
  const trace = pilot.startDecisionTrace(4);
  assert.equal(pilot.decisionTrace, trace);
  assert.equal(trace.capacity, 4);
  assert.equal(trace.size, 0);
  assert.equal(pilot.setBrain("no_such_driver"), false);
  assert.equal(pilot.brainName, "rules");
  const epoch = pilot.epoch;
  assert.equal(pilot.setBrain("cautious"), true);
  assert.equal(pilot.epoch, epoch + 1);
  pilot.stopDecisionTrace();
  assert.equal(pilot.decisionTrace, null);
  console.log("✓ the running trace and driver switches are visible");
}

// 2. Switch points, explanations, export, the new filters and the override counts.
{
  let pick = 0;
  // (alternate the first and the last unflagged manoeuvre on offer)
  const alternate = (_snap, eligible) => ({
    motion: "drive",
    candidateId: eligible[pick++ % 2 ? eligible.length - 1 : 0].id,
  });
  const pilot = make("custom", alternate);
  const trace = pilot.startDecisionTrace(3);
  for (const ms of [100, 200, 300, 400]) await fire(pilot, ms);
  assert.equal(trace.size, 3, "the oldest decision is dropped at capacity");
  const kept = trace.entries();
  assert.equal(kept[0].sequence, 2);
  const executed = kept.map((e) => e.executedId);
  assert.notEqual(executed[0], executed[1], "the fixture offers two different manoeuvres");
  const switches = trace.switches();
  assert.equal(switches.length, 2);
  assert.equal(switches[0].sequence, 3);
  assert.equal(switches[0].from, executed[0]);
  assert.equal(switches[0].to, executed[1]);
  assert.equal(switches[0].simMs, 300);
  assert.equal(switches[0].decidedBy, "model");
  assert.equal(trace.switches({ sinceMs: 400 }).length, 0, "one decision has nothing to switch from");
  assert.equal(trace.entries({ executed: executed[1] }).length, 1);
  assert.equal(trace.entries({ executed: "missing" }).length, 0);
  assert.equal(trace.entries({ partial: false }).length, 3);
  assert.equal(trace.entries({ partial: true }).length, 0);
  assert.throws(() => trace.entries({ partial: "yes" }), /partial must be true or false/);
  assert.equal(trace.entries({ track: "guarded" }).length, 3);
  assert.equal(trace.entries({ track: "open" }).length, 0);
  assert.equal(trace.entries({ epoch: pilot.epoch }).length, 3);
  assert.equal(trace.entries({ epoch: pilot.epoch + 1 }).length, 0);

  const text = trace.explain();
  assert.match(text, /^Decision 4 at 0\.40 s: custom on the guarded track, decided model \(driver_choice\)\./);
  assert.match(text, new RegExp(`Executed ${trace.latest.executedId} \\(drive\\)\\.`));
  assert.match(text, /Offered \d+ of \d+ manoeuvres: /);
  assert.match(text, /Hazards: test\./);
  assert.match(trace.explain(2), /^Decision 2 at 0\.20 s/);
  assert.equal(trace.explain(1), null, "a dropped decision cannot be explained");
  assert.throws(() => trace.explain(1.5), /whole number/);

  const saved = trace.export({ sinceMs: 300 });
  assert.equal(saved.format, "jev-decision-trace");
  assert.equal(saved.version, 1);
  assert.equal(saved.capacity, 3);
  assert.equal(saved.entries.length, 2);
  assert.equal(JSON.parse(JSON.stringify(saved)).entries[1].sequence, 4, "the export is plain data");
  saved.entries[0].executedId = "changed";
  assert.notEqual(trace.entries()[1].executedId, "changed", "the export is a copy");
  const summary = trace.summarize();
  assert.equal(summary.overridden, 0);
  assert.equal(summary.substituted, 0);
  console.log("✓ switches, explanations and exports read the kept decisions");
}

// 3. A driver's pick the harness replaced counts as substituted and is explained.
{
  const pilot = make("custom", () => ({ motion: "drive", candidateId: "unknown_pick" }));
  const trace = pilot.startDecisionTrace();
  await fire(pilot, 125);
  const entry = trace.latest;
  assert.equal(entry.requestedId, "unknown_pick");
  assert.equal(trace.summarize().substituted, 1);
  assert.match(
    trace.explain(),
    new RegExp(`The driver asked for unknown_pick; ${entry.selectedId} was taken instead\\.`),
  );
  // Rules' scores are explained by their standing
  const rules = make("rules");
  const rulesTrace = rules.startDecisionTrace();
  await fire(rules, 50);
  assert.match(rulesTrace.explain(), /It scored -?\d+\.\d\d, (tied with|-?\d+\.\d\d better than|the only)/);
  console.log("✓ a replaced pick is counted and explained");
}

// 4. The agent registry says what is wrong with an agent, and reports unknown ids.
{
  const create = () => ({ decide() {} });
  assert.throws(
    () => registerAgent({ id: "Bad Id", label: "x", create }),
    /^Error: Agent needs a unique id, a label and a create\(\) factory: its id "Bad Id"/,
  );
  assert.throws(() => registerAgent({ id: "fine_id", label: "x", create: 1 }), /create is not a function/);
  assert.throws(() => registerAgent({ id: "fine_id", label: "", create }), /it has no label/);
  assert.throws(() => registerAgent({ id: "rules", label: "Rules again", create }), /rules is already registered/);
  registerAgent({ id: "trace_test_agent", label: "Trace test", create });
  assert.equal(setAgentAvailability("trace_test_agent", false, "off"), true);
  assert.equal(setAgentAvailability("not_registered", true), false);
  assert.equal(updateAgent("trace_test_agent", { label: "Renamed", field: "llm", endpoint: null }), true);
  assert.equal(updateAgent("not_registered", { label: "x", field: "decision", endpoint: null }), false);
  assert.throws(
    () => updateAgent("trace_test_agent", { label: "x", field: "label", endpoint: {} }),
    /must be "llm" or "decision"/,
  );
  assert.equal(removeAgent("trace_test_agent"), true);
  console.log("✓ the agent registry names the problem");
}
process.exit(0);
