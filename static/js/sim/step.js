// One fixed physics step of the whole world. The interactive app and the benchmark runner both
// call this, so a benchmark measures exactly what you watch.

import { stepChallenge } from "../lab/challenges.js";
import { hooks } from "./features/index.js";
import { MAX_PHYSICS_STEP_S } from "./vehicle.js";

// The registered features' steps (sim/features/index.js): first of all, before the traffic moves, and
// after it, before the people on foot.
const FIRST = hooks("stepBeforeTraffic", "first");
const AFTER_PARKED = hooks("stepBeforeTraffic", "afterParked");
const AFTER_MERGE = hooks("stepBeforeTraffic", "afterMerge");
const AFTER_OUTAGES = hooks("stepBeforeTraffic", "afterOutages");
const STEP_OUTS = hooks("stepBeforeTraffic", "stepOuts");
const BEFORE_TRAFFIC = hooks("stepBeforeTraffic");
const AFTER_TRAFFIC = hooks("stepAfterTraffic");

// Where in the step an error was thrown, for whoever catches it: the stage, the registered feature
// whose hook threw (or null), and the tick and time the step started at. A non-enumerable property, so
// a saved result's fields and the error's message stay exactly as they were.
export const stepErrorContext = (error) =>
  error && typeof error === "object" ? (Object.getOwnPropertyDescriptor(error, "stepContext")?.value ?? null) : null;

// A failed step in one line for a person: where it failed, at which tick and time, whose hook it was and
// the error's own message; null for an error that did not come from a step.
export function describeStepError(error) {
  const context = stepErrorContext(error);
  if (!context) return null;
  const at = Number.isFinite(context.t) ? `${context.t.toFixed(2)} s` : "an unknown time";
  const whose = context.feature ? ` (the ${context.feature} feature's hook)` : "";
  const message = typeof error.message === "string" && error.message ? error.message : String(error);
  return `Step ${context.tick} at ${at} failed in the ${context.stage} stage${whose}: ${message}`;
}

// What one step runs and in what order, as a list a person can read: each stage of stepWorld below, and
// for a stage that runs registered features' hooks, one entry per hook with its feature, in the order they
// run. A stage whose hooks no feature fills is left out. Reads the hook lists and nothing else.
export function stepPlan() {
  const out = [];
  const core = (stage, what) => out.push({ stage, feature: null, what });
  const features = (stage, list) => {
    for (const step of list) out.push({ stage, feature: step.feature ?? null, what: "feature step" });
  };
  features("first", FIRST);
  core("challenge", "the challenge's scripted actors");
  core("driver", "the autopilot's step, or the manual controls");
  core("parked", "parked cars and their doors");
  features("afterParked", AFTER_PARKED);
  features("afterMerge", AFTER_MERGE);
  features("afterOutages", AFTER_OUTAGES);
  features("stepOuts", STEP_OUTS);
  features("beforeTraffic", BEFORE_TRAFFIC);
  core("traffic", "the traffic fleet");
  features("afterTraffic", AFTER_TRAFFIC);
  core("crowd", "people on foot");
  core("audit", "the World's audit of the step");
  return out;
}

function tagStepError(error, stage, feature, tick, t) {
  if (!error || typeof error !== "object" || !Object.isExtensible(error) || Object.hasOwn(error, "stepContext")) return;
  Object.defineProperty(error, "stepContext", { value: Object.freeze({ stage, feature, tick, t }) });
}

function requireStepParts(world, fleet, autopilot) {
  if (!world || typeof world !== "object" || !world.ego)
    throw new TypeError("stepWorld requires a world with an ego car");
  if (!fleet || typeof fleet.step !== "function") throw new TypeError("stepWorld requires a traffic fleet to step");
  if (!autopilot || typeof autopilot !== "object") throw new TypeError("stepWorld requires an autopilot");
  if (autopilot.enabled && typeof autopilot.step !== "function")
    throw new TypeError("stepWorld requires an enabled autopilot that can step");
  if (!world.parked || !world.crowd) throw new TypeError("stepWorld requires a world with parked cars and a crowd");
}

// `profiler` (optional, sim/step-profile.js): times each stage and each registered feature's hook. It reads a
// clock and nothing else, so a profiled step does exactly what an unprofiled one does.
export function stepWorld({ world, fleet, autopilot, input = null, profiler = null } = {}, dt, now) {
  requireStepParts(world, fleet, autopilot);
  if (profiler !== null && (typeof profiler.now !== "function" || typeof profiler.add !== "function"))
    throw new TypeError("stepWorld profiler must have now() and add() (sim/step-profile.js)");
  if (profiler) return profiledStep(world, fleet, autopilot, input, profiler, dt, now);
  if (!Number.isFinite(dt) || dt <= 0 || dt > MAX_PHYSICS_STEP_S)
    throw new RangeError("Invalid simulation step duration");
  if (!Number.isFinite(world.t + dt) || !Number.isFinite(now)) throw new RangeError("Invalid simulation clock");
  const tick = world.tick,
    t = world.t;
  let stage = "first",
    feature = null;
  const run = (list, name) => {
    stage = name;
    for (const step of list) {
      feature = step.feature ?? null;
      step(world, fleet, dt);
    }
    feature = null;
  };
  try {
    // (a decision that failed while it was waiting fails the drive here, at the next step)
    if (autopilot.stepFailure) {
      stage = "decision";
      throw autopilot.stepFailure.error;
    }
    // (what a registered feature sets up before anything moves: black ice's grip hook, say)
    run(FIRST, "first");
    stage = "challenge";
    stepChallenge(world, fleet);
    stage = autopilot.enabled ? "autopilot" : "manual";
    if (autopilot.enabled) autopilot.step(dt, now);
    else if (input) world.stepManual(dt, input);
    const ego = world.ego;
    if (!Number.isFinite(ego.x) || !Number.isFinite(ego.y) || !Number.isFinite(ego.psi) || !Number.isFinite(ego.v))
      throw new RangeError("Invalid ego pose after driver step");
    stage = "parked";
    world.parked.step(dt, world);
    run(AFTER_PARKED, "afterParked");
    run(AFTER_MERGE, "afterMerge");
    run(AFTER_OUTAGES, "afterOutages");
    run(STEP_OUTS, "stepOuts");
    run(BEFORE_TRAFFIC, "beforeTraffic");
    stage = "traffic";
    fleet.step(dt);
    run(AFTER_TRAFFIC, "afterTraffic");
    stage = "crowd";
    world.crowd.step(dt);
    world.t += dt;
    world.tick++;
    stage = "audit";
    const road = world.roadInfo();
    world.audit(dt, road);
    world._road = road;
    return road;
  } catch (error) {
    tagStepError(error, stage, feature, tick, t);
    throw error;
  }
}

// The same step as stepWorld's, with each stage timed: kept apart so the unprofiled step has no clock reads
// and no extra branches. Any change to the stages above must be made here too
// (scripts/test_k2_sim-brain_profile.mjs drives the two side by side and compares them).
function profiledStep(world, fleet, autopilot, input, profiler, dt, now) {
  if (!Number.isFinite(dt) || dt <= 0 || dt > MAX_PHYSICS_STEP_S)
    throw new RangeError("Invalid simulation step duration");
  if (!Number.isFinite(world.t + dt) || !Number.isFinite(now)) throw new RangeError("Invalid simulation clock");
  const tick = world.tick,
    t = world.t;
  const started = profiler.now();
  let stage = "first",
    feature = null,
    at = started;
  const lap = (name) => {
    const time = profiler.now();
    profiler.add(name, null, time - at);
    at = time;
  };
  const run = (list, name) => {
    stage = name;
    for (const step of list) {
      feature = step.feature ?? null;
      step(world, fleet, dt);
      const time = profiler.now();
      profiler.add(name, feature, time - at);
      at = time;
    }
    feature = null;
  };
  try {
    if (autopilot.stepFailure) {
      stage = "decision";
      throw autopilot.stepFailure.error;
    }
    run(FIRST, "first");
    stage = "challenge";
    stepChallenge(world, fleet);
    lap("challenge");
    stage = autopilot.enabled ? "autopilot" : "manual";
    if (autopilot.enabled) autopilot.step(dt, now);
    else if (input) world.stepManual(dt, input);
    lap(stage);
    const ego = world.ego;
    if (!Number.isFinite(ego.x) || !Number.isFinite(ego.y) || !Number.isFinite(ego.psi) || !Number.isFinite(ego.v))
      throw new RangeError("Invalid ego pose after driver step");
    stage = "parked";
    world.parked.step(dt, world);
    lap("parked");
    run(AFTER_PARKED, "afterParked");
    run(AFTER_MERGE, "afterMerge");
    run(AFTER_OUTAGES, "afterOutages");
    run(STEP_OUTS, "stepOuts");
    run(BEFORE_TRAFFIC, "beforeTraffic");
    stage = "traffic";
    fleet.step(dt);
    lap("traffic");
    run(AFTER_TRAFFIC, "afterTraffic");
    stage = "crowd";
    world.crowd.step(dt);
    lap("crowd");
    world.t += dt;
    world.tick++;
    stage = "audit";
    const road = world.roadInfo();
    world.audit(dt, road);
    world._road = road;
    lap("audit");
    profiler.endStep?.(at - started);
    return road;
  } catch (error) {
    tagStepError(error, stage, feature, tick, t);
    throw error;
  }
}
