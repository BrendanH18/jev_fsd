// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_profile.mjs
// The step and decision profiler (static/js/sim/step-profile.js, stepWorld's `profiler` part and
// Autopilot.setProfiler): a profiled city drive stays identical to an unprofiled one step for step, every
// stage and every feature hook is timed, and the report adds up.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const { StepProfiler } = await import("../static/js/sim/step-profile.js");
const { hooks } = await import("../static/js/sim/features/index.js");
const { stepWorld, stepErrorContext, describeStepError } = await import("../static/js/sim/step.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

const profiler = new StepProfiler();
await test("a profiled city drive matches an unprofiled one at every step", async () => {
  const plain = drive(),
    profiled = drive();
  profiled.autopilot.setProfiler(profiler);
  assert.equal(profiled.autopilot.profiler, profiler);
  const DT = 1 / 60;
  for (let k = 1; k <= 60 * 12; k++) {
    stepWorld(plain, DT, plain.world.t * 1000);
    if (plain.autopilot.firing) await plain.autopilot.firing;
    stepWorld({ ...profiled, profiler }, DT, profiled.world.t * 1000);
    if (profiled.autopilot.firing) await profiled.autopilot.firing;
    if (k % 30 === 0) assert.equal(state(profiled), state(plain), `step ${k}`);
  }
  assert.equal(state(profiled), state(plain));
  assert.ok(plain.autopilot.totals.decisions > 10 || plain.autopilot.decidedBy.local > 10);
});

await test("every stage, every decision phase and the feature hooks are timed", () => {
  const report = profiler.report();
  assert.equal(report.steps, 720);
  const stages = new Set(report.stages.map((s) => s.stage));
  for (const stage of [
    "first",
    "challenge",
    "autopilot",
    "parked",
    "beforeTraffic",
    "traffic",
    "crowd",
    "audit",
    "decision",
  ])
    assert.ok(stages.has(stage), `stage ${stage}`);
  const phases = new Set(report.features.filter((f) => f.stage === "decision").map((f) => f.feature));
  for (const phase of ["sense", "sample", "simulate", "state", "choose"])
    assert.ok(phases.has(phase), `phase ${phase}`);
  // (each hook the step runs before the traffic is timed under its own feature)
  const timed = new Set(report.features.filter((f) => f.stage === "beforeTraffic").map((f) => f.feature));
  for (const hook of hooks("stepBeforeTraffic")) assert.ok(timed.has(hook.feature), hook.feature);
  assert.ok(report.totalMs > 0 && report.meanStepMs > 0 && report.maxStepMs >= report.meanStepMs);
  // (the costliest first, shares of the whole step adding up to no more than it)
  for (let i = 1; i < report.stages.length; i++) assert.ok(report.stages[i - 1].ms >= report.stages[i].ms);
  const physical = report.stages.filter((s) => s.stage !== "decision").reduce((n, s) => n + s.share, 0);
  assert.ok(physical > 0.9 && physical < 1.01, `physical stages' share ${physical}`);
  assert.equal(profiler.report({ top: 2 }).stages.length, 2);
  console.log(
    `  ${report.meanStepMs} ms a step: ${report.stages
      .slice(0, 4)
      .map((s) => `${s.stage} ${Math.round(s.share * 100)}%`)
      .join(", ")}`,
  );
});

await test("a reset starts the count again, and a bad clock or profiler is refused", async () => {
  profiler.reset();
  assert.equal(profiler.steps, 0);
  assert.deepEqual(profiler.report().stages, []);
  assert.throws(() => new StepProfiler({ now: 5 }), /clock must be a function/);
  const broken = new StepProfiler({ now: () => Number.NaN });
  assert.throws(() => broken.now(), /not finite/);
  assert.throws(() => profiler.add("", null, 1), /stage must be a name/);
  const ctx = drive();
  assert.throws(() => stepWorld({ ...ctx, profiler: {} }, 1 / 60, 0), /profiler must have now\(\) and add\(\)/);
  assert.throws(() => ctx.autopilot.setProfiler({ now() {} }), /now\(\) and lap\(\)/);
  ctx.autopilot.setProfiler(null);
  assert.equal(ctx.autopilot.profiler, null);
});

await test("a profiled step that throws keeps its stage and feature tag", () => {
  const ctx = drive();
  const error = new Error("parked step failed");
  ctx.world.parked.step = () => {
    throw error;
  };
  const p = new StepProfiler();
  assert.throws(() => stepWorld({ ...ctx, profiler: p }, 1 / 60, 0), /parked step failed/);
  assert.equal(stepErrorContext(error).stage, "parked");
  assert.equal(describeStepError(error), "Step 0 at 0.00 s failed in the parked stage: parked step failed");
  assert.equal(describeStepError(new Error("elsewhere")), null);
  assert.equal(describeStepError(null), null);
  assert.throws(() => stepWorld({ ...ctx, profiler: p }, 0, 0), /Invalid simulation step duration/);
  assert.equal(p.steps, 0);
});

await test("a failed feature hook is described with its feature, profiled or not", () => {
  for (const profiled of [false, true]) {
    const ctx = drive();
    // (black ice's step hook, the first of all, reads its World state)
    Object.defineProperty(ctx.world, "ice", {
      get() {
        throw new Error("ice state lost");
      },
    });
    let error = null;
    try {
      stepWorld(profiled ? { ...ctx, profiler: new StepProfiler() } : ctx, 1 / 60, 0);
    } catch (thrown) {
      error = thrown;
    }
    assert.equal(
      describeStepError(error),
      "Step 0 at 0.00 s failed in the first stage (the ice feature's hook): ice state lost",
    );
  }
});

await test("a drive profiled for a while and then not stays in step with its twin", async () => {
  const a = drive(),
    b = drive();
  const p = new StepProfiler();
  await run(a, 2, null, { profiler: p });
  await run(b, 2);
  await run(a, 2);
  await run(b, 2);
  assert.equal(state(a), state(b));
  assert.equal(p.steps, 120);
});

console.log(`${checks} profiler checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
