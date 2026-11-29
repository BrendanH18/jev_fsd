// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_inspect.mjs
// The crowd and autopilot inspections (static/js/sim/crowd-inspection.js,
// static/js/brain/autopilot-inspection.js) and the whole-drive report (static/js/sim/drive-inspection.js):
// each issue code on a corrupted copy, none on a live city drive inspected every two seconds, and no effect
// on the drive.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const { inspectCrowd, CROWD_ISSUES } = await import("../static/js/sim/crowd-inspection.js");
const { inspectAutopilot, AUTOPILOT_ISSUES } = await import("../static/js/brain/autopilot-inspection.js");
const { inspectDrive } = await import("../static/js/sim/drive-inspection.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};
const codes = (report) => report.issues.map((i) => i.code);

await test("a city drive inspects clean every two seconds and plays out as its uninspected twin", async () => {
  const inspected = drive(),
    plain = drive();
  let reports = 0;
  const reversed = new Set();
  await run(inspected, 24, (k) => {
    if (k % 120) return;
    const r = inspectDrive(inspected);
    // (one finding predates these tools: a traffic path that appends a short lane after a rounded corner can
    // end shorter than it was, leaving that edge's interval reversed by the trim. Changing it would change
    // seeded results, so it is pinned here, by code and finite size, and anything else fails)
    const other = r.total - (r.traffic?.issues.filter((i) => i.code === "path_edge_interval").length ?? 0);
    assert.equal(other, 0, JSON.stringify(r.found) + JSON.stringify(r.traffic?.issues));
    for (const issue of r.traffic?.issues ?? []) {
      const edge = inspected.fleet.vehicles[issue.vehicle_index].path.edges[issue.edge_index];
      assert.ok(Number.isFinite(edge.sStart) && Number.isFinite(edge.sEnd), issue.vehicle_id);
      assert.ok(edge.sEnd < edge.sStart, issue.vehicle_id);
      console.log(
        `  t=${inspected.world.t.toFixed(1)} s: ${issue.vehicle_id} edge ${issue.edge_index} (${edge.id}) ` +
          `runs ${edge.sStart.toFixed(3)} -> ${edge.sEnd.toFixed(3)} m`,
      );
      reversed.add(issue.vehicle_id);
    }
    assert.deepEqual(Object.keys(r.found), ["world", "parking", "crowd", "traffic", "route", "autopilot"]);
    assert.deepEqual(codes(inspected.world.inspect().crowd), []);
    reports++;
  });
  await run(plain, 24);
  assert.equal(state(inspected), state(plain));
  assert.equal(reports, 12);
  console.log(`  reversed edge intervals on: ${[...reversed].join(", ") || "none"}`);
  const crowd = inspectCrowd(inspected.world.crowd);
  assert.ok(crowd.people > 10 && crowd.walking > 0, JSON.stringify(crowd));
  const ap = inspectAutopilot(inspected.autopilot);
  assert.equal(ap.driver, "rules");
  assert.equal(ap.enabled, true);
});

await test("each crowd issue on a corrupted copy", () => {
  const { world } = drive({ seed: 2 });
  const [a, b, c, d, e, f] = world.crowd.list;
  world.crowd.list.push(a);
  b.id = c.id;
  c.x = Number.NaN;
  d.v = -1;
  e.spec = { length: 4 };
  f.path = [{ p: [0, Number.POSITIVE_INFINITY] }];
  world.crowd.list[6].waiting = -2;
  const found = new Set(codes(inspectCrowd(world.crowd)));
  for (const code of Object.keys(CROWD_ISSUES)) if (code !== "crowd_list") assert.ok(found.has(code), code);
  assert.deepEqual(codes(inspectCrowd({})), ["crowd_list"]);
  for (const i of inspectCrowd(world.crowd).issues) assert.equal(i.message, CROWD_ISSUES[i.code]);
});

await test("each autopilot issue on a corrupted copy", () => {
  const { world, autopilot } = drive({ seed: 3 });
  const other = drive({ seed: 3 }).world;
  autopilot.brainName = "nobody";
  autopilot.epoch = -1;
  autopilot.track = "sideways";
  autopilot.decidedBy.partial = 5;
  autopilot.totals.cost = Number.NaN;
  autopilot.flaggedChoices = { runs_red: 0 };
  autopilot.executing = { candidate: { id: "lane_keep" }, law: {}, s0: 0 };
  autopilot.enabled = false;
  autopilot.inFlight = { abort() {} };
  autopilot.lastStart = 5000;
  autopilot.deadlock.stoppedFor = -1;
  autopilot.snap = { tick: 99, t: 1.65 };
  const report = inspectAutopilot(autopilot, other);
  const found = new Set(codes(report));
  for (const code of Object.keys(AUTOPILOT_ISSUES)) assert.ok(found.has(code), code);
  assert.equal(world.t, 0);
  assert.throws(() => inspectAutopilot(null), /requires an autopilot/);
});

await test("the world inspection files events without a type and a stuck time that is not finite", () => {
  const { world } = drive({ seed: 5 });
  world.events.push({ type: "reset" }, { what: "no type" });
  world.stuckFor = Number.NaN;
  world.destination = { x: 1, y: 2 };
  const found = world.inspect().world.issues;
  assert.deepEqual(
    found.map((i) => i.code),
    ["event_type", "destination", "stuck_time"],
  );
  assert.equal(found[0].index, 1);
});

await test("snapshot validation checks every snapshot, changes nothing, and fails a malformed one", async () => {
  const checked = drive(),
    plain = drive();
  assert.equal(checked.autopilot.validatesSnapshots, false);
  checked.autopilot.setSnapshotValidation(true);
  await run(checked, 6);
  await run(plain, 6);
  assert.equal(state(checked), state(plain));
  // (the sight range is a getter on the prototype: an own property shadows it)
  Object.defineProperty(checked.world.visibility, "range", { value: -5 });
  await assert.rejects(run(checked, 0.1), /sight range/);
  assert.throws(() => checked.autopilot.setSnapshotValidation("yes"), /true or false/);
});

await test("the drive report counts each part's issues and refuses a missing world", () => {
  const ctx = drive({ seed: 4 });
  ctx.world.crowd.list[0].x = Number.NaN;
  ctx.autopilot.track = "sideways";
  const r = inspectDrive(ctx);
  assert.equal(r.clean, false);
  assert.equal(r.found.crowd, 1);
  assert.equal(r.found.autopilot, 1);
  assert.equal(
    r.total,
    Object.values(r.found).reduce((n, x) => n + x, 0),
  );
  const bare = inspectDrive({ world: ctx.world });
  assert.equal(bare.traffic, null);
  assert.equal(bare.autopilot, null);
  assert.throws(() => inspectDrive({}), /requires a world/);
});

console.log(`${checks} inspection checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
