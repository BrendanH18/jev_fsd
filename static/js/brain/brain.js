// The autopilot: executes the current maneuver every physics tick, fires a decision on a
// schedule, and applies the brain's answer. One request in flight at a time; stale answers
// (older epoch) are discarded; timeouts fall back to the rules brain for that tick. A brain may set
// `timeoutMs` (endpoints use their configured timeout) and `questionDriven` (decision models and LLM
// endpoints: when nothing needs asking, decide locally without a call). Decision models answer the
// questions with probabilities and go through the same checks as Jev. `now` is the
// simulation clock in ms, so decision cadence follows sim time (pausing stops decisions and a
// benchmark replays the same schedule).

import { applyLaw, lateralAt, lookahead, purePursuit } from "../sim/controller.js";
import { endLeg, linedUp } from "../sim/turnaround.js";
import { ParkPlanner, leftSpace, parkedPose } from "../sim/parallel-park.js";
import { STOP_ZONE_M } from "../sim/signals.js";
import { clearingLimits, featureRouteOptions, hooks } from "../sim/features/index.js";
import { buildSnapshot, hazardFlags } from "./sensors.js";
import { sampleCandidates, simulateAll, pathHazard } from "./candidates.js";
import { toJevState, buildQuestions, DEFAULT_STYLE } from "./state.js";
import { safetyBrake, DeadlockDetector, DESTINATION_ZONE_M } from "./safety.js";
import { api } from "../common.js";
import { officerStopLaw } from "../sim/traffic-officer.js";
import { Route } from "../map/route.js";
import { browserRoute } from "../demo/routing.js";
import { createAgents, validAgentChoice, isDecisionAgent } from "./registry.js";
import { DecisionTrace, decisionContext, startDecisionTrace } from "./decision-trace.js";
import { DEFAULT_TRACK, openTrack, unflagged } from "./tracks.js";

const INTERVAL_HAZARD_MS = 250;
const INTERVAL_CLEAR_MS = 650;
const TIMEOUT_MS = 1500;
const GOAL_LATERAL_M = 1.5; // a blocked destination counts only this close to the route lane's centre
const TURN_ROUND_AWAY_M = 25;
const REROUTE_BEFORE = hooks("requestReroute", "beforeOffRoute");
const REROUTE_AFTER = hooks("requestReroute", "afterOffRoute");
const SPEND_KEYS = [
  "model",
  "endpoint",
  "latency_ms",
  "input_tokens",
  "output_tokens",
  "cost_usd",
  "cost_known",
  "live_call",
];
const MOTIONS = new Set(["drive", "stop", "reverse"]);
const NONNEGATIVE_META = ["latency_ms", "input_tokens", "cost_usd"];
function cleanMetrics(meta) {
  for (const key of NONNEGATIVE_META) if (!Number.isFinite(meta[key]) || meta[key] < 0) meta[key] = 0;
  if (meta.output_tokens !== undefined && (!Number.isFinite(meta.output_tokens) || meta.output_tokens < 0))
    meta.output_tokens = 0;
}

// A deadlock creep's law `law` (with its s0) where a police officer directing traffic at the junction ahead
// holds the car, or no longer does (sim/traffic-officer.js): stopping at the line, braking gently and
// allowing for the pedals' lag so as not to roll over it, while held; as it was once waved on.
function creepForOfficer(law, snap, world) {
  const i = snap.intersection;
  const hold =
    i?.officer?.direction === "stop" && !i.entered
      ? i.s_line_route - (world.ego.spec.length - world.ego.spec.rearOverhang) - 0.5
      : null;
  if (law.kind !== "lane" || (law.officerStop ?? null) === hold) return law;
  const { officerStop, stopAtRoute, stopAt, stopDecel, stopReaction, ...rest } = law;
  return hold === null
    ? rest
    : { ...rest, ...officerStopLaw(world.ego.spec), officerStop: hold, stopAtRoute: hold, stopAt: hold - law.s0 };
}

// Answers `local` without the vector (the guarded track never has one where nothing is eligible).
const withoutVector = ({ vector: _vector, ...rest }) => rest;
// The drivers that keep to the unflagged manoeuvres on the open track, and so drive it as the guarded one.
const REFERENCE_DRIVERS = new Set(["rules", "cautious"]);

export class Autopilot {
  #decisionTrace = null;
  #profiler = null;
  #validateSnapshots = false;

  constructor(world, { onDecision = () => {}, onEvent = () => {} } = {}) {
    // (without one, the first step would fail deep in sensing on a missing car)
    if (!world || typeof world !== "object") throw new TypeError("Autopilot requires the World it drives in");
    this.world = world;
    this.brains = createAgents();
    this.brainName = "jev";
    this.enabled = false;
    this.epoch = 0;
    this.executing = null; // { candidate, law, s0, decidedAt (sim ms), hazard }
    this.inFlight = null;
    this.lastStart = -Infinity;
    this.lastDecision = null;
    this.style = DEFAULT_STYLE;
    this.onDecision = onDecision;
    this.onEvent = onEvent;
    this.deadlock = new DeadlockDetector();
    this.creepBlockedAt = -Infinity;
    this.creepCheckedAt = -Infinity;
    this.totals = { tokens: 0, cost: 0, decisions: 0, calls: 0 };
    // Who made each decision (bench/metrics.js reports the shares for every driver but Rules): the
    // driver itself (`model`; `partial` counts those of them that left a route or headlight question
    // it was asked to the default), answered locally with no call (`local`), or Rules after a timeout,
    // an error, an unusable answer or an invalid vector (`fallback`).
    this.decidedBy = { model: 0, partial: 0, local: 0, fallback: 0 };
    // The guarded or the open track (brain/tracks.js), and on the open one the flagged manoeuvres the
    // car went on with, by the check each failed.
    this.track = DEFAULT_TRACK;
    this.flaggedChoices = {};
    this.snap = null;
    this.offRouteFor = 0;
    this.rerouting = false;
    this.pendingRoutes = null;
    this.goalBlockedBy = null;
    this.turnaroundRoute = null; // the route world.turnaround was planned on
    this.pausedTurnaround = null; // one set aside while autopilot is off
    this.parker = new ParkPlanner(); // parking at the destination (sim/parallel-park.js)
  }

  // Use window.__jev.autopilot.startDecisionTrace() while driving, then trace.latest,
  // trace.entries({ reason: "invalid_vector" }), or trace.summarize(). Starting again or
  // stopping discards pending observations from the previous capture.
  startDecisionTrace(capacity) {
    this.#decisionTrace = new DecisionTrace(capacity);
    return this.#decisionTrace;
  }

  stopDecisionTrace() {
    this.#decisionTrace = null;
  }

  // The capture running now (null when none), to read without starting a new one.
  get decisionTrace() {
    return this.#decisionTrace;
  }

  // Time the decision cycle's phases (sense, sample, simulate, state, choose) with a StepProfiler
  // (sim/step-profile.js), or stop with null. It only reads a clock: decisions stay exactly as they were.
  setProfiler(profiler) {
    if (profiler !== null && (typeof profiler?.now !== "function" || typeof profiler?.lap !== "function"))
      throw new TypeError("Autopilot profiler must have now() and lap() (sim/step-profile.js), or be null");
    this.#profiler = profiler;
  }
  get profiler() {
    return this.#profiler;
  }

  // Check every snapshot the autopilot builds (brain/snapshot-validation.js) and fail the step at the first
  // malformed one, naming the fields: a debugging switch, off by default. Validation only reads the snapshot.
  setSnapshotValidation(on) {
    if (typeof on !== "boolean") throw new TypeError("Snapshot validation is switched with true or false");
    this.#validateSnapshots = on;
  }
  get validatesSnapshots() {
    return this.#validateSnapshots;
  }

  get brain() {
    return this.brains[this.brainName];
  }
  // The drivers `setBrain` can switch to now: the loaded ones, by name, in the order they were registered.
  get brainNames() {
    return Object.keys(this.brains).filter((name) => !!this.brains[name]);
  }
  // Whether it switched: an unknown or unloaded driver leaves the current one driving.
  setBrain(name) {
    if (Object.hasOwn(this.brains, name) && this.brains[name]) {
      this.brainName = name;
      this.bumpEpoch();
      return true;
    }
    return false;
  }
  bumpEpoch() {
    this.epoch++;
    if (this.inFlight) {
      this.inFlight.abort();
      this.inFlight = null;
    }
    // A stale route response cannot finish the new epoch's rerouting lifecycle.
    this.rerouting = false;
    this.goalBlockedBy = null;
  }

  setEnabled(on) {
    this.enabled = on;
    this.world.ego.signal = null;
    this.bumpEpoch();
    this.executing = null;
    this.lastStart = -Infinity;
    // A turnaround is set aside while the driver drives (the oncoming-traffic audit skips the car
    // during one), and taken up again on the same route: it still ends once the car is well away.
    // (parking is given up while the driver drives; parked, the space stays the car's)
    if (!on && (this.world.park || this.world.parking)) this.parker.clear(this.world);
    if (!on) {
      this.world.stuckFor = 0;
      // (the driver takes over on low beams: nothing chooses the beam while they drive, sim/high-beams.js)
      if (this.world.highBeams) this.world.ego.highBeam = false;
      // (switched off twice, the one set aside is kept)
      if (this.world.turnaround) this.pausedTurnaround = this.world.turnaround;
      this.world.turnaround = null;
    } else if (this.pausedTurnaround && this.world.route === this.turnaroundRoute)
      this.world.turnaround = this.pausedTurnaround;
    if (on) this.pausedTurnaround = null;
  }

  // Called every physics step, before world.audit.
  step(dt, now) {
    const world = this.world;
    if (!this.enabled || !world.route) return;
    world._road = world.roadInfo();
    // A turnaround hands back once the car faces the way out and the route's projection finds it
    // beyond the U-turn, in the lane there and facing along it (which runs right beside the lane it came in
    // on, so the projection looks only from the U-turn on); the next decision comes at once, so
    // the junction ahead is planned for as usual. It also ends when the route changes, or once
    // the car is well away from the U-turn (driven off by hand, say).
    const turn = world.turnaround;
    // (a destination just beyond the U-turn: the drive ends there, once the car is in the lane)
    let arrivedOut = false;
    if (turn?.phase === "out" && world.route === this.turnaroundRoute) {
      if (!turn.rehinted) {
        world.route.hint = turn.outLo;
        turn.rehinted = true;
      }
      const p = linedUp(world.ego, world.route, turn);
      if (p?.atEnd) arrivedOut = true;
      else if (p) {
        turn.done = true;
        world.route.hint = p.index;
      }
    }
    const at = turn ? world.route.pointAt(turn.sTurn) : null;
    const away = at && Math.hypot(at[0] - world.ego.x, at[1] - world.ego.y) > TURN_ROUND_AWAY_M;
    if (turn && (turn.done || away || world.route !== this.turnaroundRoute)) {
      world.turnaround = null;
      this.lastStart = -Infinity;
    }
    // Parking at the destination, and pulling out of the space the car is parked in (sim/parallel-park.js).
    // Out of the space, the lane law takes over and the next decision comes at once.
    if (world.parking?.mode === "out" && world.parking.phase === "done") {
      world.parking = null;
      world.park = null;
      if (world.parkedIn) {
        world.parkedIn.at = [Infinity, Infinity];
        leftSpace(world);
      }
      this.lastStart = -Infinity;
    }
    const plan =
      world.parkAtGoal || world.parkedIn || world.parking
        ? this.parker.update(world, world.route.project(world.ego.x, world.ego.y).s, dt)
        : null;
    const profiler = this.#profiler;
    const sensing = profiler ? profiler.now() : 0;
    const snap = (this.snap = this.#validateSnapshots
      ? buildSnapshot(world, this.executing, { validate: true })
      : buildSnapshot(world, this.executing));
    if (profiler) profiler.lap("decision", "sense", sensing);
    const intersection = snap.intersection;
    const crawl = world.roundaboutCrawl;
    // Latch on a driving step. Rendering may read the same snapshot while the car is in manual mode.
    if (
      intersection?.roundabout?.approach_speed_mps !== undefined &&
      !intersection.entered &&
      intersection.bumper_to_line_m <= STOP_ZONE_M &&
      (crawl?.route !== world.route || crawl.lineS !== intersection.s_line_route)
    )
      world.roundaboutCrawl = { route: world.route, lineS: intersection.s_line_route };
    // Apply clearing limits to the current law while a new decision is pending.
    const currentLaw = this.executing?.law;
    if (currentLaw?.vTarget != null)
      for (const { speed } of clearingLimits(snap)) currentLaw.vTarget = Math.min(currentLaw.vTarget, speed);
    const nav = snap.nav;
    // (a U-turn signals left, the way it turns, and so does turning round)
    world.ego.signal = snap.turnaround
      ? "left"
      : nav &&
          nav.turn_in_m < 40 &&
          (nav.next_turn === "left" || nav.next_turn === "right" || nav.next_turn === "uturn")
        ? nav.next_turn === "uturn"
          ? "left"
          : nav.next_turn
        : null;
    // A lane change signals toward the new lane until the car is across.
    const shift = snap.lane?.shift && this.executing?.law;
    if (shift)
      world.ego.signal =
        lateralAt(shift, snap.routeProj.s, world.route) >
        lateralAt({ ...shift, shift: null }, snap.routeProj.s, world.route)
          ? "left"
          : "right";
    // (parking signals right from 40 m short of where it stops to reverse in, and pulling out, left)
    const parkPending = !!plan && plan.mode === "in" && plan.status !== "none";
    if (parkPending)
      world.ego.signal =
        plan.status === "parked"
          ? null
          : plan.status === "approach" && snap.parking?.stop_in_m > 40
            ? world.ego.signal
            : "right";
    if (plan?.mode === "out") world.ego.signal = "left";
    this.deadlock.update(world, snap, dt);
    let blockedBy = atGoal(snap) && world.ego.v < 0.3 && !snap.nav.arrived && !parkPending ? this.goalBlockedBy : null;
    if (blockedBy) {
      // Found at the last decision: check it is still in the way (a parked car can pull out) before
      // ending the drive.
      const candidates = sampleCandidates(snap, world);
      simulateAll(candidates, snap, world);
      blockedBy = this.goalBlockedBy = goalBlocker(candidates, world);
    }
    // (not partway through turning round, standing between legs in the lane coming in; nor while there
    // is a space to park in: then it has arrived once parked, or stuck partway in)
    const law = world.parking;
    const parkedNow =
      law?.mode === "in" && (law.phase === "parked" || law.phase === "stuck") && Math.abs(world.ego.v) < 0.05;
    if (
      snap.nav &&
      ((snap.nav.arrived && !world.turnaround && !parkPending) || arrivedOut || blockedBy || parkedNow) &&
      world.ego.v < 0.3
    ) {
      const ev = blockedBy ? { type: "arrived", blocked_by: blockedBy } : { type: "arrived" };
      if (world.parkAtGoal) {
        ev.parked = parkedNow && law.phase === "parked";
        if (parkedNow)
          Object.assign(ev, {
            space: law.id,
            legs: law.legs + 1,
            ...parkedPose(world.ego, law),
            ...(law.phase === "stuck" ? { stuck: true } : {}),
          });
        if (ev.parked) world.ego.signal = null;
        this.parker.park(world, ev.parked);
      }
      this.setEnabled(false);
      world.route = null;
      world.destination = null;
      this.onEvent(ev);
      return;
    }
    // off route for a while: ask the server for fresh routes from here (turning round, the car
    // faces away from its route for a while on purpose)
    if (!snap.onRoute && !snap.turnaround) this.offRouteFor += dt;
    else this.offRouteFor = 0;
    if (!this.rerouting && (REROUTE_BEFORE.some((request) => request(this, snap)) || this.offRouteFor > 3))
      this.reroute();
    if (!this.rerouting && REROUTE_AFTER.some((request) => request(this, snap))) {
      const request = this.reroute().finally(() => {
        if (this.detourRouting === request) this.detourRouting = null;
      });
      this.detourRouting = request;
    }

    const s = snap.routeProj ? snap.routeProj.s : 0;
    const brake = safetyBrake(world, snap, this.executing);
    // (braking while reversing pushes forward)
    const brakeSign = world.ego.v < 0 ? -1 : 1;
    // Stopped by the safety brake partway along a turnaround's leg: that leg is over. One held
    // before its leg has moved is waiting, and counts as standing still.
    const turning = brake && world.turnaround && this.executing?.law === world.turnaround ? world.turnaround : null;
    if (turning && Math.abs(world.ego.v) < 0.05) {
      if (turning.travelled >= 0.2) endLeg(turning);
      else turning.idle = (turning.idle || 0) + dt;
    }
    if (brake?.hold) {
      world.ego.step(dt, { steer: world.ego.delta, accel: -3 * brakeSign });
      this.safetyActive = false;
    } else if (brake) {
      // Brake hard, still steering along the manoeuvre's path, as `hard_brake` does: holding the
      // wheel where it is would carry the car on round a bend, or a lane's jog, toward what it is
      // braking for.
      const law = this.executing?.law;
      const steer =
        law && (law.kind === "lane" || law.kind === "hard_brake") && snap.onRoute
          ? purePursuit(world.ego, world.route, s, lateralAt(law, s + lookahead(world.ego.v), world.route))
          : world.ego.delta;
      world.ego.step(dt, { steer, accel: -8 * brakeSign });
      if (!this.safetyActive) {
        world.violations.safety_brakes++;
        this.onEvent({ type: "safety", brake });
      }
      this.safetyActive = true;
    } else {
      this.safetyActive = false;
      if (currentLaw && (snap.onRoute || currentLaw.kind !== "lane")) {
        // A lane law chosen before the approach can still be active while a model reply is pending.
        const ringSpeed = snap.intersection?.roundabout?.approach_speed_mps;
        const law =
          currentLaw.kind === "lane" && ringSpeed !== undefined && currentLaw.vTarget > ringSpeed
            ? { ...currentLaw, vTarget: ringSpeed }
            : currentLaw;
        applyLaw(world.ego, law, world.route, s, dt, world);
      } else {
        world.ego.step(dt, { steer: 0, accel: world.ego.v > 0 ? -3 : 0 });
      }
    }
    if (world.stuckFor > 12 && !this.executing?.override && now - this.creepBlockedAt >= 1000) {
      // Creep along the route's lane, easing back to it from another lane. Never into static
      // scenery: a creep cannot push a post or a wall aside, so it would only add a collision.
      const l = snap.lane,
        center = l ? l.route_center : 0;
      const back = l && l.delta !== 0 ? { shift: { from: snap.routeProj.lateral, start: s, len: 18 } } : {};
      const law = creepForOfficer(
        {
          kind: "lane",
          offset: center,
          center,
          lane: 0,
          ...(l ? { laneIdx: l.route_index, chain: l.chain } : {}),
          vTarget: 2,
          ...back,
          s0: s,
        },
        snap,
        world,
      );
      const creep = { id: "creep", law };
      simulateAll([creep], snap, world);
      if (creep.sim.static_collision)
        this.creepBlockedAt = now; // look again in a second
      else {
        this.creepCheckedAt = now;
        this.executing = { candidate: creep, law: { ...law, s0: s }, s0: s, override: true };
        world.violations.deadlock_overrides++;
        this.onEvent({ type: "deadlock", ...stallContext(snap, this.lastDecision, world.stuckFor) });
      }
    }
    // (a creep stops at the line while a police officer directing traffic holds the car, every step)
    if (this.executing?.override) {
      const law = creepForOfficer(this.executing.law, snap, world);
      if (law !== this.executing.law)
        this.executing = { ...this.executing, law, candidate: { ...this.executing.candidate, law } };
    }
    if (this.executing?.override && now - this.creepCheckedAt >= 1000) {
      // A creep runs until the next decision, which a slow model answer can delay past the 3 s it
      // was checked for: look ahead again each second, and stop short of static scenery. The stop
      // keeps steering along the creep's path, which may be curving around something nearer.
      this.creepCheckedAt = now;
      const creep = { id: "creep", law: this.executing.law };
      simulateAll([creep], snap, world);
      if (creep.sim.static_collision) {
        const law = { ...this.executing.law, kind: "hard_brake" };
        this.executing = { ...this.executing, candidate: { id: "creep_stop", law }, law };
        this.creepBlockedAt = now;
      }
    }
    const flags = hazardFlags(snap);
    const interval = flags.length ? INTERVAL_HAZARD_MS : INTERVAL_CLEAR_MS;
    if (!this.inFlight && now - this.lastStart >= interval) {
      // A failure before any request (sampling, Rules or a local decision) throws here, in this step.
      // A failure after the request is latched for the next step, since the live loop has no await,
      // and `firing` stays rejectable for lockstep.
      this.firing = Promise.resolve(this.fire(snap, now, flags));
      this.firing.catch((error) => {
        this.stepFailure ??= { error };
      });
    }
  }

  // The synchronous part of a decision: it returns the request's promise when a driver must be asked.
  fire(snap, now, flags) {
    const world = this.world;
    this.lastStart = now;
    const epoch = this.epoch;
    const profiler = this.#profiler;
    let at = profiler ? profiler.now() : 0;
    const candidates = sampleCandidates(snap, world);
    if (profiler) at = profiler.lap("decision", "sample", at);
    const sim = simulateAll(candidates, snap, world);
    if (profiler) at = profiler.lap("decision", "simulate", at);
    const { eligible, rejected, mustStop } = this.track === "open" ? openTrack(candidates, sim) : sim;
    // (what Rules and the built-in agents choose among: on the guarded track, every eligible manoeuvre)
    const clear = this.track === "open" ? unflagged(eligible) : eligible;
    this.goalBlockedBy = atGoal(snap) ? goalBlocker(candidates, world) : null;
    if (this.executing?.candidate) {
      this.executing.hazard = pathHazard(this.executing, snap, world);
      if (this.executing.hazard) snap.current_path_hazard = this.executing.hazard;
    }
    const routeOptions = this.pendingRoutes;
    const track = this.track;
    const state = toJevState(snap, candidates, { rejected, routeOptions, track }, this.style);
    const { questions, local } = buildQuestions(snap, eligible, { routeOptions, track });
    if (profiler) at = profiler.lap("decision", "state", at);
    const request = {
      epoch,
      state,
      questions,
      local,
      candidates,
      eligible,
      flags,
      mustStop,
      // (the open track only: a guarded request is as before)
      ...(track === "open" ? { track } : {}),
    };
    const context = this.#decisionTrace
      ? startDecisionTrace(request, this.#decisionTrace, this.brainName, now, clear, this.executing?.hazard)
      : null;
    // (on the open track, a choice among flagged manoeuvres alone is the driver's: Rules and the cautious agent,
    // the reference drivers, brake there as on the guarded track, where nothing would be left)
    if (!eligible.length || (!clear.length && (eligible.length < 2 || REFERENCE_DRIVERS.has(this.brainName)))) {
      if (context) context.reason = eligible.length ? "flagged_only" : "no_eligible";
      this.apply(
        {
          motion: "stop",
          candidateId: "hard_brake",
          meta: { source: "local", latency_ms: 0, input_tokens: 0, cost_usd: 0, model: "none" },
          // (no vector: on the open track a lone flagged manoeuvre answers it locally, and the car brakes instead)
          answers: withoutVector(local),
        },
        snap,
        candidates,
        request,
        "local",
      );
      if (profiler) profiler.lap("decision", "choose", at);
      return;
    }
    if ((!Object.keys(questions).length && this.brain?.questionDriven) || this.brainName === "rules") {
      const r = this.rulesDecide(snap, clear, context);
      if (context) context.reason = this.brainName === "rules" ? "rules" : "questions_resolved";
      if (this.brainName !== "rules") {
        r.meta.source = "local";
        r.answers = { ...local };
      } else
        r.answers = {
          ...local,
          motion: { type: "choice", choice: r.motion, probabilities: { [r.motion]: 1 }, confidence: 1 },
          vector: { type: "choice", choice: r.candidateId, probabilities: { [r.candidateId]: 1 }, confidence: 1 },
        };
      // (Rules, like a question nothing needed asking, decides here with no call: local, so a later
      // driver's cumulative counts never credit Rules' decisions to its model)
      this.apply(r, snap, candidates, request, "local");
      if (profiler) profiler.lap("decision", "choose", at);
      return;
    }
    if (profiler) profiler.lap("decision", "ask", at);
    return this.ask(snap, epoch, eligible, request, clear, local, candidates);
  }

  async ask(snap, epoch, eligible, request, clear, local, candidates) {
    const controller = new AbortController();
    this.inFlight = controller;
    const brain = this.brain;
    const driver = this.brainName;
    const context = decisionContext(request);
    const timeoutMs = Number.isFinite(brain.timeoutMs) && brain.timeoutMs > 0 ? brain.timeoutMs : TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let result;
    let by;
    let abort;
    try {
      const cancelled = new Promise((_, reject) => {
        abort = () => reject(new DOMException("Decision timed out", "AbortError"));
        controller.signal.addEventListener("abort", abort, { once: true });
      });
      result = await Promise.race([
        (async () => brain.decide(snap, eligible, request, controller.signal))(),
        cancelled,
      ]);
      if (epoch !== this.epoch) return;
      const decisionModel = isDecisionAgent(driver);
      const validMotion = MOTIONS.has(result?.motion);
      if (!validMotion || ((!decisionModel || result?.candidateId !== null) && !validAgentChoice(result, eligible))) {
        const message = validMotion
          ? "Agent returned a manoeuvre outside the eligible candidate set"
          : "Agent returned an invalid motion";
        if (context) context.reason = validMotion ? "ineligible_candidate" : "invalid_motion";
        throw Object.assign(new Error(message), { meta: result?.meta, trace: result?.trace });
      }
      if (context) context.requestedId = result.candidateId;
      result = { ...result, meta: { ...result.meta } };
      result.meta.source ||= driver;
      cleanMetrics(result.meta);
      if (result.candidateId === null && eligible.length) {
        const r = this.rulesDecide(snap, clear, context);
        result.candidateId = r.candidateId;
        if (context) context.reason = "invalid_vector";
        // (on the open track with nothing unflagged, the fallback is a stop: its motion too)
        if (!clear.length) result.motion = r.motion;
        result.meta.fallback = "invalid vector";
        this.world.violations.fallbacks++;
      }
      if (decisionModel || result.meta.live_call) {
        this.totals.calls++;
        if (context) context.callCounted = true;
      }
      by = result.meta.fallback ? "fallback" : "model";
      if (context) context.reason ??= by === "fallback" ? "driver_reported_fallback" : "driver_choice";
    } catch (err) {
      if (epoch !== this.epoch) return;
      const r = this.rulesDecide(snap, clear, context);
      if (context) {
        context.requestedId = result?.candidateId ?? null;
        context.reason ??= err?.name === "AbortError" ? "timeout" : err?.meta?.live_call ? "unusable_reply" : "error";
      }
      // A call that happened but returned an unusable answer still counts its tokens, cost and latency.
      if (err?.meta?.live_call) {
        for (const key of SPEND_KEYS) if (err.meta[key] !== undefined) r.meta[key] = err.meta[key];
        cleanMetrics(r.meta);
        r.trace = err.trace;
        this.totals.calls++;
        if (context) context.callCounted = true;
      }
      r.meta.source = "rules_fallback";
      r.meta.error = err?.name === "AbortError" ? `timeout after ${timeoutMs} ms` : err?.message || String(err);
      r.answers = { ...local };
      this.world.violations.fallbacks++;
      this.onEvent({ type: "fallback", error: r.meta.error, status: err?.status });
      result = r;
      by = "fallback";
    } finally {
      clearTimeout(timer);
      if (abort) controller.signal.removeEventListener("abort", abort);
      if (this.inFlight === controller) this.inFlight = null;
    }
    if (epoch === this.epoch) this.apply(result, snap, candidates, request, by);
  }

  // Rules' choice among `clear` (the unflagged manoeuvres). With none, only on the open track (a model
  // was offered flagged manoeuvres alone), it brakes, as the guarded track does with nothing eligible.
  rulesDecide(snap, clear, context) {
    if (clear.length) {
      const policy = context?.policy;
      const result = this.brains.rules.decideSync(snap, clear, policy);
      if (policy) Object.assign(policy, { candidateId: result.candidateId, motion: result.motion });
      return result;
    }
    return {
      motion: "stop",
      candidateId: "hard_brake",
      meta: { source: "rules", latency_ms: 0, input_tokens: 0, cost_usd: 0, model: "rules" },
      answers: null,
    };
  }

  // `by` is who made the decision, for `decidedBy`; a choice made from outside the autopilot (a
  // replay branch's alternate manoeuvre, picked by the person) counts as local: it is not the model's.
  apply(result, snap, candidates, request, by = "local") {
    const world = this.world;
    let context = decisionContext(request);
    if (!context && this.#decisionTrace && request.epoch === undefined) {
      context = startDecisionTrace(request, this.#decisionTrace, this.brainName, world.t * 1000);
      context.reason = "external_choice";
    }
    const offeredRoutes = context ? (this.pendingRoutes?.length ?? 0) : 0;
    let routeDisposition = offeredRoutes ? "pending" : "none";
    let installedRoute = null;
    // (a model answer that left a route or headlight question it was asked to the default is partial:
    // the car keeps the first route option, and the beam the sensing allows)
    const beam = result.headlights ?? result.answers?.headlights?.choice;
    const partial =
      by === "model" &&
      ((request.questions?.route && !this.pendingRoutes?.some((r) => r.id === result.routeId)) ||
        (request.questions?.headlights && beam !== "high" && beam !== "low"));
    if (world.highBeams) {
      world.ego.highBeam =
        (beam === "high" || beam === "low" ? beam : snap.headlights?.high_allowed ? "high" : "low") === "high";
    }
    let chosen = candidates.find((c) => c.id === result.candidateId) || null;
    if (result.motion === "stop") {
      const brakeCand = candidates.find((c) => c.id === "hard_brake");
      chosen =
        world.ego.v > 0.5
          ? brakeCand
          : { id: "hold", law: { ...(brakeCand?.law || { offset: 0 }), kind: "lane", vTarget: 0 }, sim: null };
    }
    if (chosen) {
      const s0 = snap.routeProj ? snap.routeProj.s : 0;
      // A turnaround under way carries on as it is (its leg moves on while a model answers), and so
      // does parking.
      const going = chosen.law.kind === "turnaround" && world.turnaround?.id === chosen.law.id;
      const parking = chosen.law.kind === "park" && world.parking?.id === chosen.law.id;
      const law = going ? world.turnaround : parking ? world.parking : { ...chosen.law, s0 };
      if (law.kind === "turnaround") {
        world.turnaround = law;
        this.turnaroundRoute = world.route;
      }
      if (law.kind === "park") {
        world.parking = law;
        law.s0 = s0;
      }
      if (law.stopAtRoute !== undefined) law.stopAt = law.stopAtRoute - s0;
      // (stamped with sim time in ms, as the decision clock is, never wall time: a checkpoint of this state replays
      // exactly)
      this.executing = { candidate: chosen, law, s0, decidedAt: world.t * 1000, hazard: null };
    }
    if (result.routeId && this.pendingRoutes?.length) {
      const offered = this.pendingRoutes.find((r) => r.id === result.routeId);
      const pick = offered || this.pendingRoutes[0];
      if (context) {
        routeDisposition = offered ? "selected" : "first_option";
        installedRoute = pick.id;
      }
      world.route = new Route(pick, world.map, world.ego.spec);
      this.pendingRoutes = null;
      this.bumpEpoch();
    } else if (
      this.pendingRoutes?.length &&
      request.questions?.route &&
      !["rules_fallback", "local"].includes(result.meta?.source)
    ) {
      // The model answered without a usable route: keep the first option, which the car already
      // follows, rather than paying to ask the same route question on every later decision. A
      // fallback or a local decision (an emergency stop) never asked the model, so it asks again.
      this.pendingRoutes = null;
      if (context) routeDisposition = "kept_current";
    }
    // (a flagged manoeuvre chosen to go on with; holding still, or the brake a stop answer applies, is none)
    if (chosen?.flagged && result.motion !== "stop")
      this.flaggedChoices[chosen.reject] = (this.flaggedChoices[chosen.reject] || 0) + 1;
    this.totals.decisions++;
    this.decidedBy[by]++;
    if (partial) this.decidedBy.partial++;
    this.totals.tokens += result.meta.input_tokens || 0;
    this.totals.cost += result.meta.cost_usd || 0;
    this.lastDecision = {
      decidedBy: by,
      state: request.state,
      questions: request.questions,
      answers: result.answers,
      meta: result.meta,
      trace: result.trace,
      candidates,
      chosenId: chosen ? chosen.id : null,
      motion: result.motion,
      ...(world.highBeams ? { headlights: world.ego.highBeam ? "high" : "low" } : {}),
      flags: request.flags,
      at: world.t * 1000,
    };
    if (context && this.#decisionTrace === context.trace) {
      context.trace.record(this.lastDecision, context, request, {
        partial,
        requestedId: Object.hasOwn(context, "requestedId") ? context.requestedId : result.candidateId,
        selectedId: result.candidateId,
        route: {
          offered: offeredRoutes,
          requested: typeof result.routeId === "string" ? result.routeId : null,
          installed: installedRoute,
          disposition: routeDisposition,
        },
        headlights: world.highBeams
          ? {
              requested: typeof beam === "string" ? beam : null,
              applied: this.lastDecision.headlights,
              defaulted: beam !== "high" && beam !== "low",
            }
          : null,
      });
    }
    this.onDecision(this.lastDecision);
  }

  async reroute() {
    const world = this.world;
    if (!world.destination) return;
    const epoch = this.epoch;
    this.rerouting = true;
    try {
      const body = {
        bbox: world.map.routingBbox.join(","),
        ...(world.map.pack.synthetic ? { synthetic: true } : {}),
        from: { x: world.ego.x, y: world.ego.y, heading: world.ego.psi },
        to: { x: world.destination[0], y: world.destination[1] },
        k: 3,
        ...featureRouteOptions(world, true),
      };
      // (without a server, in Node, the browser's router finds the way round: demo/routing.js)
      const res = body.avoid?.length
        ? await api("/api/route", body).catch(() => {
            const r = browserRoute(world.map, body.from, body.to, body);
            return { routes: r ? [r] : [] };
          })
        : await api("/api/route", body);
      if (epoch !== this.epoch) return;
      if (res.routes.length) {
        if (res.routes.length === 1 || this.brainName === "rules") {
          world.route = new Route(res.routes[0], world.map, world.ego.spec);
          this.rerouting = false;
          this.bumpEpoch();
        } else {
          this.pendingRoutes = res.routes; // the next decision asks the model which one
          world.route = new Route(res.routes[0], world.map, world.ego.spec);
          // (an answer still on its way was asked on the old route: it must not install that route's lanes)
          this.bumpEpoch();
        }
        this.offRouteFor = 0;
        // A lane manoeuvre under way was planned on the old route: its lanes (named by that route's
        // chains) and arc lengths mean nothing on the new one, so decide again at once, as the app
        // does when the driver picks a new destination (main.js).
        if (this.executing && (this.executing.law.kind === "lane" || this.executing.law.kind === "hard_brake")) {
          this.executing = null;
          this.lastStart = -Infinity;
        }
        const installed = world.route;
        this.onEvent({ type: "reroute", count: res.routes.length });
        return installed;
      }
    } catch (err) {
      if (epoch === this.epoch) this.onEvent({ type: "error", error: err.message });
    } finally {
      if (epoch === this.epoch) this.rerouting = false;
    }
  }
}

// Within the last few metres of the route, on it and in its lane: only there can something parked
// in the way mean the car has arrived. The route's projection alone does not say how far the car is
// from the destination, or which way it faces.
function atGoal(snap) {
  const l = snap.lane;
  return !!(
    snap.nav &&
    snap.onRoute &&
    snap.nav.remaining_m < DESTINATION_ZONE_M &&
    (!l || l.delta === 0) &&
    Math.abs(l ? l.lateral : snap.routeProj.lateral) < GOAL_LATERAL_M
  );
}

// Something parked across the last few metres to the destination: every manoeuvre along the
// route's lane that would get the car more than a metre closer hits a parked car or static
// scenery. Edging out around it or changing lanes does not reach a destination it stands on, and
// the car must be in the route's lane. Returns the obstacle's id, or null when there is a way on
// (even one ruled out for now, by a red light, say) or when traffic that will move on is in the way.
export function goalBlocker(candidates, world) {
  let by = null;
  for (const c of candidates) {
    if (c.law.kind !== "lane" && c.law.kind !== "hard_brake") continue;
    if (c.change || c.law.lane || c.law.shift || (c.law.offset ?? 0) !== (c.law.center ?? 0)) continue;
    if (!c.sim || !(c.sim.progress_m > 1)) continue;
    const hit = c.sim.collision;
    if (!hit || (!hit.static && !world.parked.list.some((p) => p.id === hit.id))) return null;
    by ||= hit.id;
  }
  return by;
}

// What a stalled car was waiting on, for its deadlock event: the manoeuvre it last chose, why the
// others were rejected, the vehicle ahead, the control it was at, its lane and its next turn.
function stallContext(snap, decision, stuckFor) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const rejected = {};
  for (const c of decision?.candidates || []) if (c.reject) rejected[c.reject] = (rejected[c.reject] || 0) + 1;
  const i = snap.intersection,
    f = snap.following,
    nav = snap.nav;
  return {
    stuck_s: r1(stuckFor),
    holding: decision?.chosenId ?? null,
    rejected,
    ...(f ? { ahead: f.id, gap_m: r1(f.gap_m) } : {}),
    ...(i ? { control: i.id ? `${i.control} ${i.id}` : i.control, line_m: r1(i.bumper_to_line_m) } : {}),
    ...(snap.lane?.delta ? { lanes_from_route: snap.lane.delta } : {}),
    ...(nav && nav.next_turn !== "none" ? { next_turn: nav.next_turn, turn_in_m: r1(nav.turn_in_m) } : {}),
  };
}
