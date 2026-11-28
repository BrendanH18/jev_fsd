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

export function stepWorld({ world, fleet, autopilot, input = null } = {}, dt, now) {
  requireStepParts(world, fleet, autopilot);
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
