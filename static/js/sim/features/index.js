// The feature registry (docs/feature-interface.md). Each opt-in feature that has moved here is one record,
// in a file of its own beside this one, and one line in FEATURES. The core (sim/world.js, sim/step.js,
// sim/npc.js, brain/sensors.js, brain/candidates.js, brain/state.js, brain/llm-prompt.js, brain/tracks.js,
// brain/rules.js, brain/safety.js, agents/cautious.js, sim/free-drive.js, bench/metrics.js,
// lab/trace.js, lab/examiner.js)
// loops over the records' hooks and never names these features.
//
// A record:
//   key       the World option (fleet option when `buildFleet` is present) and the default World property
//   flag      optional URL parameter including when it differs from the lowercase option key
//   property  the World property when it differs from `key`
//   defaultCount  the free-drive default for a feature whose option is a count
//   freeDrive(on, { hour })  the free-drive option, when it depends on more than its query flag
//   buildAt   optional earlier construction: "early" before the crowd, or "afterSpawn" before other bay reservations;
//             a fleet record at "early" also builds its fleet state first, right after the cyclists
//   snapshot  default sensing fields kept in the snapshot even when the feature is inactive
//   seen      the World flag that gates the metric after the feature has met the driven car
//             (required unless metric.reportWhenEnabled uses a boolean World option)
//   calls     an optional World map of the audit's calls, cleared when the car is moved by hand
//   build(world, { enabled, seed, map, options })   the feature's World state (`options`: every World option,
//             for one the feature reads beside its own)
//   buildFleet(fleet, { enabled, seed, makePath })   fleet state, stored under the option key
//   worldOption  true: a fleet feature whose option the World takes too (free drives set both)
//   metric    { at, name, failure, label, category?, decimals?, threshold?, traceType? }: the violation,
//             failure text, trace label and examiner category. `eventType` supplies a world event's replay marker.
//             `initial` supplies an existing counter at World creation. A duration can round to `decimals` and
//             fail above `threshold`. With `traceType` it emits a single named event at the threshold
//             instead of logging every increase.
//   obstacle  { test(o), traffic?, likePedestrian?, fixed?, predict(o, t)?, visible(world, observer, o)?, label? }:
//             an obstacle supplied by the feature. `traffic` allows it in the traffic sensing pass.
//             `likePedestrian` assigns fault to the ego car on impact. `fixed` treats it as scenery.
//             `predict` and `visible` override its position in predictions and its local visibility.
//             `oncoming(o, vehicle)` identifies an opposing rider instead of a leader or cyclist to pass.
//             `long` uses the long-vehicle leader check. `parkedClearance(o)` eases by cars at the kerb.
//             `noParking(o)` skips the fleet's parking scheduler. `fixedCruise` keeps the actor's
//             own free speed in all weathers. `noCyclistPass` keeps it behind cyclists. `heavy`
//             (buses, school buses, streetcars) keeps under the limit and stops for any body in its way
//             just ahead. `onTrack` never pulls over for an emergency vehicle. `pathPolicy(o)` is the
//             transit kind the traffic path policy takes it as, or false for none. `noseFirst`, with
//             `heavy`, leaves what is beside it short of its front to give way to it. `ownLane` keeps
//             it from easing past what stands at the kerb. `laneShift(o)` is how far right of its lane it
//             has moved over (toward the kerb, say), and `standing(o)` whether drivers ease past it.
//   priority  candidate ids kept ahead of lateral alternatives when the list is cut
//   flagText  the model's wording for each road-rule rejection id this feature owns
//   motion    (snap) => whether the model must be asked to stop or drive
//   parkingTraffic(n)  whether this traffic is entering a parking bay
//   freeDriveExtra(enabled)  more free-drive World or fleet options the feature sets with its own (sim/free-drive.js)
//   verdict   { failure, category, examinerRemark, fails(m) }: a failure reason for a drive as a whole when
//             `fails` holds for its metrics, after the metrics' own (bench/metrics.js, lab/examiner.js)
//   examinerMinors  { [incident type]: { category, remark, when?(report) } }: minor errors the examiner marks
//             from the incident stream (lab/examiner.js), counted only when `when` is not false
//   day       true: while it is on, the World's clock keeps the `day` of the year (World.setClock)
//   utcOffset true: while it is on, the World's clock keeps `utc_offset`
//   and the hooks below.
//
//   rulesStop(snap, eligible)          true when Rules should stop ("beforeSignal" or "end")
//   rulesCost(candidate, snap)        a signed change to Rules' cost for the candidate ("end")
//   rulesWait(candidate)               true when Rules counts the candidate as a required wait ("end")
//   rulesLaneGoal(candidate, snap)    metres off its lane's centre the candidate is meant to end, or null ("end")
//   cautious(snap, eligible, target)   a candidate the cautious agent should choose, or null
//                                       ("first", "beforeBusLanes", "end", "beforeAmber", "afterAmber")
//   cautiousStop(snap)                true when the cautious agent sets a target of zero ("end")
//   cautiousDrive(candidate, snap)    true when the candidate's own law brings it to a stop ("end"), or
//                                       counts as a planned stop like a pull-over ("plannedStop")
//   legitimateStop(snap, clearing)    true when waiting here is legitimate and should not count as deadlock ("end")
//
// A hook is a function, or { at, run } to run it at a slot, or a list of those for a feature that acts at
// two places in one pipeline (emergency vehicles' state and wording). The core runs each hook where the feature's
// own code used to be, so every result stays exactly as it was. While other features are still written
// into the core, a slot names the one (or the core step) the hook runs right after in that pipeline;
// hooks without `at` run at the slot "end". Once every feature is a record (ROADMAP 3.2), registration
// order alone can place them and the slots can go.
//
// Hooks (and their slots in the core): "beforeRunner" keeps sensing, candidate checks, wording and
// metrics before the red-light runner's corresponding code. SLOTS lists every supported position.
//   obstacles(world, x, y, r)          World.obstaclesNear, after the others ("end")
//   stepBeforeTraffic(world, fleet, dt) sim/step.js: before anything else ("first"), or just before the
//                                       traffic moves ("end"), with "afterOutages" and "stepOuts" between them
//   stepAfterTraffic(world, fleet, dt)  sim/step.js, after traffic and before the people on foot move ("end")
//   audit(world, frontOnPath?)           World.audit: "afterCyclists" (with the road), "beforeCollisions" (with dt),
//                                       "afterFlagger", "afterCalming", "driveways",
//                                       "streetHazards", "rearTraffic", "late", "destination" (last of all)
//   hides(world, observer, o)           true: it hides `o` from `observer` (World.sees) ("end")
//   standingHides(world, observer, ped) vehicles standing at the kerb that may hide pedestrian `ped`, beside
//                                       moving traffic (World.sees), or null ("end")
//   vehicleHides(world, observer, o, reach) true: another vehicle's body hides road user `o` (World.sees) ("end")
//   hiddenByVehicle(world, observer, o) true: `o` is in sight but for another vehicle's body (World.hiddenByVehicle)
//   trafficSight(world)                 { laneSight(world, observer, lane, from, far) } when road vehicles hide
//                                       traffic along the lanes the car gives way to, or null ("end")
//   placeEgo(world, lane)               the driven car has just been put down on `lane` by hand ("end")
//   evKerb(world, road, front)          the emergency audit's furthest right the car can be asked to pull
//                                       over, metres right of its lane's centre, or Infinity ("end";
//                                       run by sim/emergency-audit.js)
//   sense(world, snap, ctx)             the sensing pass: "afterRightHook" (with the lane, `visible` and what is
//                                       executing), "parking", "driveways", "streetHazards", "late", "junctions",
//                                       or "following" once the vehicles ahead and behind are known
//   laneOffer(snap, side, ctx)          a lane-change offer for a side without one, before bus-lane checks ("end")
//   finishLanes(snap)                   read the final lane-change offers and update sensing ("end")
//   limit(snap)                         the speed ceiling `snap.limit`: "passing", "driveways", "streetHazards", "parking" (once
//                                       the turnaround and the parking are known)
//   target(snap, v, reasons, ctx)       `desiredSpeed`, returns the new speed at that point in the planner
//                                       ("afterBus": after the bus pulling out, among others)
//   hazard(snap)                        a hazard flag, a list of them, or null: "afterRightHook", "parking", "driveways", "streetHazards",
//                                       "rearTraffic", "late"
//   followingExclusion(snap)           id of a vehicle treated as a stop instead of a follow target ("end")
//   detour(snap)                        a move round an obstruction ("parking") or inside the lane
//                                       in registration order ("end"), or null
//   evStop(world, route, frontS, v, stop, decel)  where the car stops for an emergency vehicle, kept short
//                                       of where the feature has it keep out ("end"; run by sim/emergency-yield.js)
//   blocksView(world, from, to)         true: it blocks the car's view along a street from a junction ("end")
//   turnPace(world, frontS, distance)   { mps, accel } the car crosses a junction at, over what the feature
//                                       makes slippery, or null ("end")
//   candidates(ctx, out)                lane candidates: "restrictions", "driveways", "streetHazards", "junctions", "rearTraffic",
//                                       "afterRightHook", "parking"
//   laneChangeCandidate(ctx, out)       handle a lane-change offer and return true to consume it ("end")
//   lineStop(snap)                      extra law fields for the candidate that stops at the line ("end")
//   adjust(ctx, list)                   every lane candidate once the list is cut: "first", "streetHazards", "end"
//   pullOverDetour(snap, detour, stopS) true: pulling over for an emergency vehicle to stop at `stopS`
//                                       drops the lane's `detour` ("end"; run by the emergency record)
//   brakeDetour(ctx)                    the move `hard_brake` keeps to, or null ("end")
//   sim(world, snap, predictions)       the forward sims: null, or a checker { wheels, start(), afterLaw(car,
//                                       wheelsBefore, t), along(s, front, car), near(car, box, obstacle,
//                                       predictedBox, ahead, side, meeting), reject(c), settle(candidates) }
//                                       whose rejection comes at its slot: "first", "beforeRunner", "driveways",
//                                       "streetHazards", "beforeEmergency", "afterParkers", "parking" or "end";
//                                       `settle` runs after `candidateSettle` and may let a rejection stand down
//   predictionIgnore(snap, obstacle, world) true to skip an obstacle in the forward simulations ("end")
//   predictionStill(world, obstacle)   true: the forward simulations have the obstacle stay where it is ("end")
//   candidateSettle(snap, candidates)  apply checks that compare candidates after all are judged ("end")
//   state(snap, state)                  the decision state: "restrictions", "driveways", "streetHazards", "junctions", "rearTraffic",
//                                       "afterRearTraffic", "beforeTurnaround", "parking"
//   greenSignalClause(snap, metres)     wording replacing the normal green-light instruction, or null ("end")
//   outcome(c, snap)                    a candidate's outcome label by its id, or null: "ids"
//   slowOutcome(c, snap)                the outcome of a lane candidate slowed for it, or null: "lane", "end"
//   clause(snap)                        the situation's wording (a sentence or a list), or null: "restrictions",
//                                       "driveways", "streetHazards", "ice" (after black ice's), "rearTraffic",
//                                       "afterRearTraffic", "beforeFollowing", "parking"
//   holdStill(snap)                     when holding still is right, or "": "driveways", "late", "afterLate", "parking",
//                                       "destination"
//   prompt                              { at, text }: a section of the LLM system prompt: "afterRightHook", "restrictions",
//                                       "streetHazards", "driveways", "snowbanks", "junctions", "rearTraffic", "parking", "afterParking"
//   phaseBansRedTurns(intersection)    true when the current signal plan forbids all turns on red
//   redLightEvent(event, intersection) attach phase-specific fields to a red-light event
//   intersectionFields(world, inter, context) snapshot fields next to the turn-on-red offers
//   intersectionModelFields(intersection) decision fields before cross-traffic data
//   controlReplace(world, control, edgeId) replacement control, or the original to prevent later overrides
//   alternateSignal(world, id)         temporary signal state or null
//   diagonalCrossing(intersection)     true if pedestrians may choose the opposite corner
//   senseSignalControl(world, routeControl, signal) { control, fields } for a visible replacement
//   controlEvent(control)             extra fields on an audited stop or all-way yield event
//   trafficReleaseControl(world, n, edge, control, memory, distance) true when traffic clears a replaced stop
//   controlDirection(world, vehicle, edgeId) direction overriding the normal signal ("end")
//   controlAudit(world, control, edge, rc, past, entered) true if the feature audits that signal itself ("end")
//   auditSignal(world, control, edge, rc, past, entered) observe a signal approach under the ordinary signal audit ("end")
//   resetContact(world)                clear per-approach state when the car is moved by hand ("end")
//   controlSense(world, routeControl, frontS) { direction, fields(signal) } for a visible override ("end")
//   junctionPlan(intersection)          what the sensed override means for speed, rejection and models ("end")
//   trafficControl(world, vehicle, edgeId) direction overriding traffic's signal, with per-car state ("end")
//   trafficSignalProceed(world, fleet, n, edge, control, signal, distance, canStop) truthy to skip an ordinary signal stop ("end")
//   trafficSignalHold(world, n, edge, control, distance, traffic) truthy to hold ordinary traffic at a green ("end")
//   evQueueHold(world, front)         { distance, vehicle } of a stopped queue the ego approaches ("end"; run by
//                                       sim/emergency-audit.js)
//   vehicleLabel(vehicle)             what a vehicle is called that is not an ordinary car, or null ("end")
//   trafficManage(world, fleet, dt)     update fleet-wide state before the transit ("beforeTransit"), before and after plow
//                                       dispatch ("beforePlows", "afterPlows") or before the vehicle loop ("end")
//   trafficDriver(world, n)             first override of a traffic driver's offset, speedFactor,
//                                       skipFollowing, leadSpeed(leader, speed) or brake(leader, gap, accel) ("end")
//   trafficManeuver(world, fleet, n, dt, all, extra) true when a feature drives the whole vehicle step ("beforeSpecial"
//                                       or "end"); `all` is the car and the fleet, `extra` the road users outside it
//   trafficGiveWay(world, fleet, n, proj, dt) the first call on a driver to give way: null, or { yielding }, the
//                                       call it pulls over and stops for (null while it drives on) ("end")
//   trafficPullOver(world, fleet, n, edge, front, dt, giveWay) metres right of its line a driver has moved over
//                                       to give way, added to its offset ("end")
//   trafficRejoin(world, fleet, n, offset, dt) the first { offset, own } line a driver keeps to on its way back
//                                       into its lane, `own` while still its own line, or null ("end")
//   trafficStopAt(world, fleet, n, front, giveWay) where a driver giving way stops, metres from its front, or null ("end")
//   trafficHangBack(world, fleet, n, path, front) { gap, v } of a virtual leader a driver hangs back from ("end")
//   trafficStop(world, fleet, n, front, dt, proj)  plan a stop and return the following controller's gap, or
//                                       null ("end", handed the vehicle's projection on its path)
//   trafficHold(world, fleet, n, front, all)  where a driver stops for the feature, metres from its front, or
//                                       null ("buses", before the planned stops, or "end", after them)
//   emergencyHold(world, fleet, n, front, all)  the same for an emergency vehicle under its siren ("end")
//   trafficCorridor(world, n, path, front) first corridor { shift, lineAt(s), ignore, limit, stop() }, or null
//   trafficLaneControl(world, n, path, front) a separate lane restriction with the corridor fields above
//                                       and a deferred stop returning { gap, v } or null
//   trafficOvertaking(world, n, edge, all, dt, held, driver) { vehicle, shift, clearance } of a current pass
//   activeManeuver(snap, passing)       { keep(candidate), brake } or null, for a passing law under way
//   activeOutcome(candidate, snap)    how a passing candidate finishes, checked after the road edge
//   passClearance(world, snap)          { metres, rejection } for bicycle clearance, or null for the default
//   driveCriterion(snap)               wording appended to the motion question's drive criterion ("end"),
//                                       or after the turnaround's ("destination")
//   followingOmitted(snap, vehicle)     true if this vehicle is left out of ordinary leader sensing
//   laneGapBlocked(snap, side)          true if the destination lane's rear gap is too short
//   laneTargetFields(sideSnap, offset) adjust constraints for the destination lane's speed calculation
//   lanePassBlocked(snap, side, leader) true if a pass of this leader in the destination lane is prohibited
//   trafficFollowingLeader(fleet, n, path, front, offset, limit, look) { vehicle, gap }, or null
//   trafficLeadPolicy(n, leader, limit, standstillGap) { fields, extraGap } for a special leader
//   trafficPassingLaneBlocked(world, n, dir) true if traffic cannot pass in the proposed direction
//   trafficMergeGap(vehicle, distance, limit) minimum extra gap from a vehicle across a lane change
//   coachCorridor(world, limit)        temporary passage through a restricted area for the coach
//   coachCorridorFrame(score, corridor, context) record a passage incident and return immediate guidance
//   examinerFail(report)              an examiner failure item or null ("beforeTracks")
//   checkpoint(world, fleet)            restore references after the recorder reinstates state ("end")
//   trafficLeaderHold(world, n, path, front) { gap, vehicle } of a virtual traffic leader ("end")
//   trafficParkingPlan(n, standstillGap) { shift, stop, signal } for a car preparing to park ("end")
//   trafficStart(world, n)              each vehicle step, first ("end") or before scanning signals ("beforeControl")
//   trafficReplan(world, n, fleet)      before its path is extended; true when re-planned ("beforeCorner", "corner"
//                                       for a long vehicle's own corner check, or "end")
//   trafficStanding(world, fleet)      vehicles a driver may ease left past while they stand at the kerb ("end")
//   trafficIndicator(n)                { signal } a feature has the vehicle give this step, or null ("end")
//   parkingZones(world, map)           where nobody parks, for the World's parked cars, or null ("end")
//   crosswalkVehicle(n)                what to call a vehicle stopped at a crosswalk, or null for the core's ("end")
//   trafficLaneChange(world, fleet, n, edge, front) true when the feature handles the vehicle's lane
//                                       changes itself this step ("end")
//   trafficRecover(world, fleet, n, near) true when the feature put the vehicle back on its path ("end")
//   trafficSpawnBlocked(world, x, y)   true when a traffic spawn is too close to an obstruction ("end")
//   trafficBypass(world, n, front, all, defaultDriver) first bypass or wait for an obstruction: { shift,
//                                       lineAt(s), ignore, waitGap, limit } at the pursuit point ("end")
//   trafficActors(world)               road users outside the fleet, also considered by traffic
//   trafficLane(world, n, front, busy, dt, { offset, moves, pursuit })  { result, shift, aim, now, easing }:
//                                       a move inside the lane ("beforeLaneMoves", "laneMoves", or "late" for a line it keeps
//                                       to), handed where the vehicle keeps in its lane so far (`offset`) and
//                                       what the earlier hooks at that slot returned (`moves`): `shift` is
//                                       added to its offset now, `result.limit` caps its speed, `aim` is where
//                                       the move is heading and `now` where it has got to (metres right of the
//                                       lane's centre), `easing` that it is moving off the middle.
//                                       "beforeLaneMoves" offsets apply first and may return a `hold`. At
//                                       "late" it is also handed `pursuit()`, the arc length its steering
//                                       aims at, and returns `hold` (where it stops), `lineAt(s)` (how much further
//                                       the line moves by arc length s) and `kept(lat)` (how far `lat` is from
//                                       the line it keeps to), for what is in its way
//   trafficYield(world, n, front)       { hold, limit, canStop, controls }: where it stops, its ceiling, and
//                                       how the driver handles the car (`controls(vehicle, steer, accel, dt)`,
//                                       while not braking harder than comfortable) ("end")
//   trafficSpeed(world, n, front)       a speed ceiling for ordinary traffic before reading the signals
//                                       ("beforeControl") or later ("ordinary"), or both ordinary
//                                       and emergency traffic ("end")
//   trafficPullOut(world, n)            false: a car parked at the kerb must not pull out yet ("end")
//   trafficKeepBack(world, n, path, { dt, look, isLong }) { gap, vehicle } traffic keeps back from, as from a
//                                       stopped leader, or null; it may update the driver's own wait ("end")
//   replacesDestinationStop(ctx)        true: the feature's own stop takes the place of stop_at_destination ("end")
//   manoeuvreCandidates(ctx, out)       a manoeuvre on offer and carried on until done, after the turnaround's
//                                       ("afterTurnaround"); `ctx` is { snap, world }
//   arrivalCriterion(snap)              wording added to the motion question's "reached the destination" ("end")
//   keepsDestination(snap)              true: arriving is not yet a reason for Rules to stop ("end")
//   manoeuvreGoesOn(candidate)          true: Rules carries on with this clear manoeuvre whatever the reasons to
//                                       stop ahead, as with a turnaround ("end")
//   rulesTerms(candidate, snap)         { term: amount } added to Rules' cost under those names ("special", beside
//                                       turning round, or "afterTurnaround")
//   safetyLaw(world, law)               { reversing, gapStill, gapMoving, ttcMoving, passesOncoming } for a
//                                       manoeuvre the safety brake allows closer, or null ("end")
//   examinerScript(route, lines, { say }) push the examiner's own lines for the road test ("end")
//   examinerMarks(report, mark)         mark minor errors from a finished report ("end")
//   eventBadge(event)                   the HUD badge for an event the core raises too, when it is this
//                                       feature's (a stop missed at a flagger), or null ("end")
//   signalLamp(world, id)               what a signal's lamps show in place of its phase ("dark"), or null ("end")
//   manualArrival(world, challenge)     the arrival a drive finished by hand counts as ({ parked, ... }), or null ("end")
//   view      () => import(RENDER_MODULE): the feature's render module (render/geese.js, say, by its path
//             from the record), whose `view` export declares its scenery, meshes and frame effects
//             (render/feature-views.js lists the fields)
//   sound     { name, distance(world, fleet) }: a drive sound (ui/drive-audio.js) and its nearest source, in metres
//   notice    { at, order, duration, read(world, autopilot, views, previous, fleet), style, hold? }, or a list
//             of them: a HUD badge shown once while `read` returns { key, text }
//   parkingObstructed(world, edgeId)    true when it rules out parking anywhere on the street, for destination
//                                       parking and traffic parking alike (sim/parallel-park.js) ("end")

// Import a record through this registry (or a core module), never on its own: the snowbanks record's simulation
// reaches sim/npc.js, which loads this registry while that record is still loading
// (scripts/test_feature_registry.mjs checks each record loads after it).
import { featureRecordProblem, featureRegistryProblem, hookEntries, slotOf } from "../feature-schema.js";
import { setSignalPhaseResolver } from "../signals.js";
import { fillHookLists, hooks } from "./hook-lists.js";
import balls from "./balls.js";
import contraflow from "./contraflow.js";
import collection from "./collection-truck.js";
import driveways from "./driveways.js";
import potholes from "./potholes.js";
import geese from "./geese.js";
import officers from "./officers.js";
import tailgaters from "./tailgaters.js";
import ice from "./black-ice.js";
import snowbanks from "./snowbanks.js";
import puddles from "./puddles.js";
import parkers from "./parkers.js";
import roadClosures from "./road-closures.js";
import doubleParked from "./double-parked.js";
import sunGlare from "./sun-glare.js";
import calming from "./traffic-calming.js";
import guards from "./crossing-guard.js";
import pxo from "./pxo.js";
import roadside from "./roadside.js";
import following from "./following.js";
import restrictions from "./turn-restrictions.js";
import highBeams from "./high-beams.js";
import redTurnSigns from "./red-turn-signs.js";
import workZones from "./work-zones.js";
import outages from "./outages.js";
import nightFlash from "./night-flash.js";
import leftOnRed from "./left-on-red.js";
import amber from "./amber.js";
import busLanes from "./bus-lanes.js";
import scrambles from "./scrambles.js";
import cyclistPassing from "./cyclist-pass.js";
import closures from "./lane-closure.js";
import plows from "./snow-plow.js";
import runners from "./red-light-runner.js";
import buses from "./buses.js";
import schoolBuses from "./school-buses.js";
import streetcars from "./streetcars.js";
import trains from "./trains.js";
import emergency from "./emergency.js";
import destinationParking from "./destination-parking.js";
import hazards from "./hidden-hazards.js";

export const FEATURES = [
  highBeams,
  guards,
  pxo,
  restrictions,
  calming,
  sunGlare,
  contraflow,
  runners,
  driveways,
  balls,
  potholes,
  geese,
  officers,
  tailgaters,
  ice,
  snowbanks,
  puddles,
  parkers,
  // (anywhere would do: each of its hooks has a slot of its own, and its traffic, its pull-over and its
  // audit read only what the records registered before it do: snowbanks and parkers dispatch through it)
  emergency,
  roadClosures,
  // Transit and rail traffic, built by the fleet in this order before the garbage trucks and plows, as it
  // always placed them; their sensing, candidates, wording and audits keep their places through the
  // "buses", "afterCrosswalk" and "streetcars" slots.
  buses,
  schoolBuses,
  streetcars,
  trains,
  collection, // A stopped truck also matches the double-parked obstacle.
  doubleParked,
  roadside,
  following,
  redTurnSigns,
  scrambles,
  workZones,
  outages,
  plows,
  closures,
  cyclistPassing,
  nightFlash,
  leftOnRed,
  amber,
  busLanes,
  // Destination parking runs at slots of its own ("destination", "afterTurnaround", "parking" for the
  // cautious agent, "plannedStop") and hooks no other record has; where it shares one (outcome labels by
  // candidate id, the motion test, legitimate stops, resetting contact) the order does not matter.
  destinationParking,
  // Hidden hazards run at slots of their own ("blindSpots", "stepOuts", "hiddenHazards") and hooks no other
  // record has, so their place here changes no order.
  hazards,
];

// The slots the core runs each hook and placed field at. A record's hook at any other slot would never
// run, so `hooks` refuses to load one (and scripts/test_feature_registry.mjs checks every record).
export const SLOTS = {
  routeOptions: ["end"],
  requestReroute: ["beforeOffRoute", "afterOffRoute"],
  checkpointShare: ["end"],
  rulesStop: ["beforeSignal", "end"],
  notice: [
    "first",
    "afterCrosswalk",
    "beforeMerge",
    "beforePlow",
    "parking",
    "afterTraffic",
    "beforeLeftOnRed",
    "afterTurnNotice",
    "end",
    "beforeZone",
  ],
  signalLamp: ["end"],
  eventBadge: ["end"],
  manualArrival: ["end"],
  perceptionLine: ["end"],
  perceptionFocus: ["end"],
  rulesCost: ["beforeSpeedCost", "beforeSignalStop", "beforeStops", "stops", "afterSpecial", "beforePassing", "end"],
  rulesLaneGoal: ["end"],
  cautious: [
    "first",
    "beforeBusLanes",
    "reservedLane",
    "afterBusLanes",
    "parking",
    "passing",
    "afterPassing",
    "end",
    "beforeAmber",
    "signalStop",
    "afterAmber",
  ],
  cautiousStop: ["end"],
  rulesWait: ["end"],
  cautiousDrive: ["plannedStop", "end"],
  legitimateStop: ["end"],
  obstacles: ["end"],
  stepBeforeTraffic: ["first", "afterParked", "afterMerge", "afterOutages", "stepOuts", "end"],
  stepAfterTraffic: ["end"],
  audit: [
    "afterCyclists",
    "buses",
    "afterPassing",
    "beforeCollisions",
    "beforeMerge",
    "afterFlagger",
    "afterCalming",
    "beforeReservedLane",
    "afterRoadsideVehicles",
    "beforeDriveways",
    "driveways",
    "streetHazards",
    "rearTraffic",
    "late",
    "destination",
  ],
  sense: [
    "beforeLaneState",
    "afterRightHook",
    "buses",
    "afterPedestrians",
    "afterCrosswalk",
    "beforeWorkZone",
    "afterCalming",
    "beforeRunner",
    "afterParking",
    "beforeParking",
    "parking",
    "driveways",
    "streetHazards",
    "late",
    "junctions",
    "following",
    "beforeTarget",
    "end",
    "blindSpots",
    "destination",
  ],
  finishLanes: ["end"],
  laneOfferBlocked: ["end"],
  candidateLaneReject: ["end"],
  routeLaneIndex: ["end"],
  routeLaneMerges: ["end"],
  trafficLaneInto: ["end"],
  trafficSuccessorPool: ["end"],
  trafficSpawnLaneBlocked: ["end"],
  busSpawnLane: ["end"],
  trafficPathPolicy: ["end"],
  trafficLaneDirection: ["end"],
  limit: [
    "beforeWorkZone",
    "beforeRunner",
    "passing",
    "driveways",
    "streetHazards",
    "beforeBlindSpots",
    "beforeParking",
    "parking",
  ],
  target: [
    "beforeMerge",
    "afterBus",
    "beforeRunner",
    "restrictions",
    "beforeCurve",
    "beforeRoadside",
    "beforeParked",
    "afterLeader",
    "beforeCrosswalk",
    "buses",
    "afterCrosswalk",
    "afterSchoolBus",
    "streetcars",
    "driveways",
    "streetHazards",
    "beforeEmergency",
    "beforeParking",
    "parking",
    "blindSpots",
    "destination",
  ],
  hazard: [
    "afterRightHook",
    "buses",
    "afterCrosswalk",
    "beforeWorkZone",
    "beforeRunner",
    "afterParking",
    "parkingApproach",
    "parking",
    "driveways",
    "streetHazards",
    "rearTraffic",
    "late",
    "blindSpots",
    "destination",
  ],
  laneOffer: ["afterPassing", "end"],
  laneChangeCandidate: ["end"],
  laneChangeStyle: ["end"],
  lineStop: ["beforeFollower", "end"],
  predictionIgnore: ["end"],
  predictionStill: ["end"],
  candidateSettle: ["end"],
  controlDirection: ["end"],
  controlAudit: ["end"],
  auditSignal: ["end"],
  observeControl: ["end"],
  observeSignal: ["end"],
  arrowExitAudit: ["end"],
  routeControlSense: ["end"],
  signalDecision: ["end"],
  clearingLimit: ["end"],
  yellowSignalClause: ["end"],
  stopAtLineDrive: ["end"],
  trafficSignalDecision: ["end"],
  specialSignalPhase: ["end"],
  priorityLevel: ["end"],
  priorityJunction: ["end"],
  priorityTrafficOutside: ["end"],
  trafficSignalPolicy: ["end"],
  visibleSignalPolicy: ["end"],
  signalClause: ["end"],
  resetContact: ["end"],
  controlSense: ["end"],
  junctionPlan: ["end"],
  trafficControl: ["end"],
  trafficSignalProceed: ["end"],
  trafficSignalHold: ["end"],
  turnPace: ["end"],
  candidates: [
    "afterRightHook",
    "buses",
    "afterCrosswalk",
    "beforeMerge",
    "afterFlagger",
    "beforeRunner",
    "restrictions",
    "driveways",
    "streetHazards",
    "junctions",
    "rearTraffic",
    "beforeParking",
    "afterParking",
    "parking",
    "destination",
  ],
  adjust: ["first", "streetHazards", "end", "finish"],
  brakeDetour: ["end"],
  sim: [
    "beforeRunner",
    "first",
    "beforeOffRoad",
    "afterCollision",
    "beforeMerge",
    "driveways",
    "streetHazards",
    "beforeEmergency",
    "afterParkers",
    "buses",
    "afterCrosswalk",
    "parking",
    "merge",
    "afterMerge",
    "destination",
    "end",
  ],
  state: [
    "beforeRoadConstraints",
    "buses",
    "afterCrosswalk",
    "beforeMerge",
    "signal",
    "afterFollowing",
    "afterParking",
    "beforePlow",
    "nearbySpecial",
    "afterPlow",
    "beforeRunner",
    "restrictions",
    "afterCalming",
    "driveways",
    "streetHazards",
    "junctions",
    "rearTraffic",
    "afterRearTraffic",
    "beforeTurnaround",
    "beforeParking",
    "parking",
    "blindSpots",
    "destination",
  ],
  greenSignalClause: ["end"],
  outcome: ["ids", "laneChange"],
  slowOutcome: ["lane", "end"],
  clause: [
    "beforeCalming",
    "buses",
    "afterCrosswalk",
    "stopStart",
    "signal",
    "afterJunctionBox",
    "afterClosure",
    "afterParking",
    "afterPassing",
    "following",
    "beforeRunner",
    "restrictions",
    "afterCalming",
    "driveways",
    "streetHazards",
    "ice",
    "rearTraffic",
    "afterRearTraffic",
    "beforeFollowing",
    "beforeParking",
    "parking",
    "blindSpots",
    "destination",
  ],
  holdStill: [
    "buses",
    "afterCrosswalk",
    "beforeMerge",
    "afterFlagger",
    "beforeRunner",
    "driveways",
    "late",
    "afterLate",
    "beforeParking",
    "parking",
    "destination",
  ],
  prompt: [
    "introduction",
    "afterRightHook",
    "headlights",
    "pedestrian",
    "beforeSchoolBus",
    "schoolBuses",
    "buses",
    "afterCrosswalk",
    "beforeMerge",
    "nearbySpecial",
    "afterPlow",
    "afterAllWay",
    "beforeBusLanes",
    "reservedLane",
    "afterBusLanes",
    "beforeRightOnRed",
    "amberDecision",
    "afterGlare",
    "hiddenHazards",
    "beforeRunner",
    "restrictions",
    "streetHazards",
    "driveways",
    "snowbanks",
    "junctions",
    "rearTraffic",
    "beforeParking",
    "afterParkingAdvice",
    "parking",
    "afterParking",
    "afterTurnaround",
  ],
  metric: [
    "afterRedLights",
    "vehiclePassing",
    "afterPassing",
    "headlights",
    "afterHeadlights",
    "pxo",
    "turns",
    "afterRestrictions",
    "afterCalming",
    "guards",
    "beforeRunner",
    "driveways",
    "streetHazards",
    "rearTraffic",
    "late",
    "junctions",
  ],
  evQueueHold: ["end"],
  trafficManage: ["beforeTransit", "buses", "schoolBuses", "beforePlows", "dispatch", "afterPlows", "end"],
  trafficLaneChange: ["end"],
  trafficStanding: ["end"],
  trafficIndicator: ["end"],
  parkingZones: ["end"],
  crosswalkVehicle: ["end"],
  trafficRecover: ["end"],
  trafficFollowingLeader: ["end"],
  trafficLeadPolicy: ["end"],
  trafficPassingLaneBlocked: ["end"],
  trafficMergeGap: ["end"],
  laneGapBlocked: ["end"],
  laneTargetFields: ["end"],
  lanePassBlocked: ["end"],
  trafficDriver: ["end"],
  trafficManeuver: ["beforeSpecial", "end"],
  trafficStop: ["afterMerge", "end"],
  trafficHold: ["buses", "end"],
  emergencyHold: ["end"],
  checkpoint: ["end"],
  trafficLeaderHold: ["end"],
  trafficParkingPlan: ["end"],
  trafficStart: ["end", "beforeControl"],
  trafficReplan: ["beforeCorner", "corner", "end"],
  trafficActors: ["end"],
  trafficLane: ["beforeLaneMoves", "laneMoves", "late"],
  trafficYield: ["end"],
  trafficSpeed: ["beforeControl", "clearing", "limit", "following", "ordinary", "end"],
  trafficParkingReach: ["end"],
  trafficTurnBlocked: ["end"],
  visionRange: ["end"],
  redEntryBans: ["end"],
  turnOnRedBlocked: ["end"],
  extraRedTurn: ["end"],
  senseRedTurn: ["end"],
  redTurnMemory: ["end"],
  redTurnExit: ["end"],
  trafficRedTurnLane: ["end"],
  routeTurnOnRedBlocked: ["end"],
  phaseBansRedTurns: ["end"],
  controlReplace: ["end"],
  alternateSignal: ["end"],
  diagonalCrossing: ["end"],
  senseSignalControl: ["end"],
  controlEvent: ["end"],
  trafficReleaseControl: ["end"],
  intersectionModelFields: ["beforeCrossTraffic", "afterCrossTraffic"],
  redLightEvent: ["end"],
  intersectionFields: ["beforeLine", "afterRightTurn"],
  signalEntryFields: ["end"],
  followingPolicy: ["end"],
  handlesPedestrian: ["end"],
  returnClause: ["end"],
  standingVehicleLabel: ["end"],
  vehicleLabel: ["end"],
  questions: ["end"],
  decisionFields: ["end"],
  trafficPullOut: ["end"],
  trafficGiveWay: ["end"],
  trafficPullOver: ["end"],
  trafficRejoin: ["end"],
  trafficStopAt: ["end"],
  trafficHangBack: ["end"],
  hides: ["end"],
  standingHides: ["end"],
  vehicleHides: ["end"],
  hiddenByVehicle: ["end"],
  trafficSight: ["end"],
  blocksView: ["end"],
  placeEgo: ["end"],
  evKerb: ["end"],
  evStop: ["end"],
  followingExclusion: ["end"],
  trafficBypass: ["end"],
  trafficOvertaking: ["end"],
  activeManeuver: ["end"],
  activeOutcome: ["end"],
  passClearance: ["end"],
  suppressFollowingClause: ["end"],
  driveCriterion: ["destination", "end"],
  followingOmitted: ["end"],
  trafficLaneControl: ["end"],
  trafficCorridor: ["end"],
  coachCorridor: ["end"],
  coachCorridorFrame: ["end"],
  examinerFail: ["beforeTracks"],
  passBlockReason: ["end"],
  trafficSpawnBlocked: ["end"],
  parkingObstructed: ["end"],
  trafficKeepBack: ["end"],
  replacesDestinationStop: ["end"],
  manoeuvreCandidates: ["afterTurnaround"],
  arrivalCriterion: ["end"],
  keepsDestination: ["end"],
  manoeuvreGoesOn: ["end"],
  rulesTerms: ["special", "afterTurnaround"],
  safetyLaw: ["end"],
  examinerScript: ["end"],
  examinerMarks: ["end"],
  detour: ["beforeMerge", "laneControl", "parking", "optional", "end"],
  pullOverDetour: ["end"],
};
export const recordProblem = (record) => featureRecordProblem(record, SLOTS);
export const registryProblem = (records) => featureRegistryProblem(records, SLOTS);
const problem = registryProblem(FEATURES);
if (problem) throw new Error(`Feature registry: ${problem}.`);
freezeDeclarations(FEATURES);
freezeDeclarations(SLOTS);

function freezeDeclarations(object) {
  if (!object || typeof object !== "object" || Object.isFrozen(object)) return;
  Object.freeze(object);
  for (const { value } of Object.values(Object.getOwnPropertyDescriptors(object))) freezeDeclarations(value);
}

// A core module can ask before the registry finishes loading through an import cycle: the lists live in
// ./hook-lists.js, which keeps each list's identity and has this module fill it in registration order once
// all records are ready.
export { hooks };

function fillHooks(out, name, slot) {
  if (name === "metric" || name === "prompt" || name === "notice")
    throw new Error(`Feature registry: ${name} is data. use recordsAt().`);
  if (!Object.hasOwn(SLOTS, name) || !SLOTS[name].includes(slot)) throw new Error(noSlot(name, slot));
  for (const record of FEATURES)
    for (const hook of hookEntries(record[name]))
      if (slotOf(hook) === slot) {
        const bound = (typeof hook === "function" ? hook : hook.run).bind(record);
        // (named, so a failure in it can say whose it was: sim/step.js, hookOwners)
        Object.defineProperty(bound, "feature", { value: record.key });
        out.push(bound);
      }
  Object.freeze(out);
}

// What a misspelt hook or slot should have been: the slots a hook has, or the hook names nearest the one asked
// for, so the error says what to write instead.
function noSlot(name, slot) {
  const asked = `Feature registry: no slot "${String(slot)}" for ${String(name)}`;
  if (Object.hasOwn(SLOTS, name)) return `${asked}; its slots are ${SLOTS[name].join(", ")}.`;
  const near = nearest(String(name), Object.keys(SLOTS));
  return `${asked}; no hook has that name${near.length ? ` (did you mean ${near.join(" or ")}?)` : ""}.`;
}

// The candidates within a third of a word's length in edits of `word`, the closest first (at most two).
function nearest(word, candidates) {
  const limit = Math.max(1, Math.floor(word.length / 3));
  return candidates
    .map((c) => [c, editDistance(word.toLowerCase(), c.toLowerCase())])
    .filter(([, d]) => d <= limit)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 2)
    .map(([c]) => c);
}
function editDistance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// The keys of the features whose hooks run at a slot, in the order they run there: a check on the
// registration order without loading a drive.
export function hookOwners(name, slot = "end") {
  return hooks(name, slot).map((hook) => hook.feature);
}

// Return the first result when a feature takes over a core decision.
export function firstHookResult(list, ...args) {
  for (const run of list) {
    const result = run(...args);
    if (result) return result;
  }
  return null;
}

const ROUTE_OPTIONS = hooks("routeOptions");
export function featureRouteOptions(world, rerouting = false) {
  const result = {};
  for (const options of ROUTE_OPTIONS) Object.assign(result, options(world, rerouting));
  return result;
}

const CONTROL_DIRECTION = hooks("controlDirection");
const JUNCTION_PLAN = hooks("junctionPlan");
export const controlDirection = (world, vehicle, edgeId) => firstHookResult(CONTROL_DIRECTION, world, vehicle, edgeId);
export const junctionPlan = (intersection) => firstHookResult(JUNCTION_PLAN, intersection);

const SIGNAL_DECISIONS = hooks("signalDecision");
export const signalDecision = (intersection) => firstHookResult(SIGNAL_DECISIONS, intersection);
const STOP_AT_LINE_DRIVE = hooks("stopAtLineDrive");
const CLEARING_LIMITS = hooks("clearingLimit");
export const clearingLimits = (snap) => CLEARING_LIMITS.map((limit) => limit(snap)).filter(Boolean);
export const stopAtLineDrive = (snap, candidate) =>
  STOP_AT_LINE_DRIVE.some((keepDriving) => keepDriving(snap, candidate));

const PHASE_BANS_RED_TURNS = hooks("phaseBansRedTurns");
export const phaseBansRedTurns = (inter) => PHASE_BANS_RED_TURNS.some((blocked) => blocked(inter));

const EXTRA_RED_TURNS = hooks("extraRedTurn");
export const extraRedTurn = (intersection) => firstHookResult(EXTRA_RED_TURNS, intersection);
export const redTurnAllowed = (intersection) => intersection?.right_on_red?.go || extraRedTurn(intersection)?.move.go;

const TRAFFIC_PATH_POLICY = hooks("trafficPathPolicy");
export function applyTrafficPathPolicy(world, path, transit = null) {
  for (const apply of TRAFFIC_PATH_POLICY) apply(world, path, transit);
}
const PRIMARY_DETOURS = hooks("detour", "beforeMerge");
export const primaryDetour = (snap) => firstHookResult(PRIMARY_DETOURS, snap);

const LANE_CONTROL_DETOURS = hooks("detour", "laneControl");
export const laneControlDetour = (snap) => firstHookResult(LANE_CONTROL_DETOURS, snap);

const OPTIONAL_DETOURS = hooks("detour", "optional");
export const featureOptionalDetour = (snap) => firstHookResult(OPTIONAL_DETOURS, snap);

const CONTROL_REPLACEMENTS = hooks("controlReplace");
const SIGNAL_OVERRIDES = hooks("alternateSignal");
const SPECIAL_SIGNAL_PHASE = hooks("specialSignalPhase");
export const specialSignalPhase = (inter, world) => firstHookResult(SPECIAL_SIGNAL_PHASE, inter, world);
export const controlAt = (world, control, edge) =>
  firstHookResult(CONTROL_REPLACEMENTS, world, control, edge) ?? control;
export const alternateSignal = (world, id) => firstHookResult(SIGNAL_OVERRIDES, world, id);

// The records with field `name` at `slot` (for data fields such as `metric` and `prompt`).
export function recordsAt(name, slot) {
  if (!Object.hasOwn(SLOTS, name) || !SLOTS[name].includes(slot)) throw new Error(noSlot(name, slot));
  return FEATURES.filter((f) => f[name] && slotOf(f[name]) === slot);
}

// A record's notices, each under its own name in the map of what has been announced (the first under the
// record's key, as when a record could have only one).
const NOTICES = Object.fromEntries(
  SLOTS.notice.map((slot) => [
    slot,
    FEATURES.flatMap((f) => hookEntries(f.notice).map((notice, i) => ({ key: i ? `${f.key}/${i}` : f.key, notice })))
      .filter(({ notice }) => slotOf(notice) === slot)
      .sort((a, b) => a.notice.order - b.notice.order),
  ]),
);
const EVENT_BADGES = Object.assign(Object.create(null), ...FEATURES.map((f) => f.eventBadges));
const PERCEPTION_REJECTIONS = Object.assign(Object.create(null), ...FEATURES.map((f) => f.perceptionRejections));

export function announceFeatureNotices(slot, world, autopilot, views, announced, hud, fleet = null) {
  if (!Object.hasOwn(NOTICES, slot))
    throw new Error(`Feature registry: no notice slot "${String(slot)}"; notice slots: ${SLOTS.notice.join(", ")}.`);
  for (const { key, notice } of NOTICES[slot]) {
    const previous = announced.get(key);
    const line = notice.read(world, autopilot, views, previous, fleet);
    if (line && line.key !== previous) {
      if (line.key == null || typeof line.text !== "string" || !line.text.trim())
        throw new Error(`Feature registry: ${key} returned a notice without a key or text.`);
      const style = typeof notice.style === "function" ? notice.style(line) : notice.style;
      hud.badge(line.text, style ?? "", notice.duration);
      announced.set(key, line.key);
    } else if (!line && !notice.hold) announced.delete(key);
  }
}

// The render module of each feature that draws something, for the browser adapter (render/feature-views.js)
// to load: this registry stays free of Three.js, so a record only says where its view is.
export const FEATURE_VIEWS = Object.freeze(
  FEATURES.filter((f) => f.view).map((f) => Object.freeze({ key: f.key, load: f.view })),
);

// The sounds features make: the name of a drive sound (ui/drive-audio.js) and how far off its nearest source is.
export const FEATURE_SOUNDS = Object.freeze(FEATURES.filter((f) => f.sound).map((f) => f.sound));

// What a signal's lamps show in place of its phase ("dark" with the power out), or null.
const SIGNAL_LAMPS = hooks("signalLamp");
export const featureSignalLamp = (world, id) => firstHookResult(SIGNAL_LAMPS, world, id);

// What a vehicle stopped at a crosswalk is called, for the HUD: a feature's name for it, or "car".
const CROSSWALK_VEHICLES = hooks("crosswalkVehicle");
export const crosswalkVehicleName = (vehicle) => firstHookResult(CROSSWALK_VEHICLES, vehicle) ?? "car";

// A drive finished by hand that a feature counts as an arrival: the fields of that arrival, or null.
const MANUAL_ARRIVALS = hooks("manualArrival");
export const featureManualArrival = (world, challenge) => firstHookResult(MANUAL_ARRIVALS, world, challenge);

const EVENT_BADGE_HOOKS = hooks("eventBadge");
export function featureEventBadge(event) {
  const badge = EVENT_BADGES[event?.type];
  if (badge !== undefined) return typeof badge === "function" ? badge(event) : badge;
  // (an event the core raises too, that a feature words its own way: a stop missed at a flagger, say)
  return event ? (firstHookResult(EVENT_BADGE_HOOKS, event) ?? undefined) : undefined;
}

export const featurePerceptionRejection = (id) => PERCEPTION_REJECTIONS[id];

// Metrics in slot order, with registration order within each slot.
const METRIC_RECORDS = new Map(SLOTS.metric.map((slot) => [slot, recordsAt("metric", slot)]));
export const FEATURE_METRICS = Object.freeze(
  [...METRIC_RECORDS.values()].flatMap((records) => records.map((f) => f.metric)),
);

export const FEATURE_INITIAL_COUNTERS = Object.freeze(
  Object.fromEntries(
    FEATURE_METRICS.filter(({ initial }) => initial !== undefined).map(({ name, initial }) => [name, initial]),
  ),
);

// The obstacle descriptor of the feature `o` belongs to, or null.
const OBSTACLES = FEATURES.filter((f) => f.obstacle).map((f) => f.obstacle);
export function featureObstacle(o) {
  for (const d of OBSTACLES) if (d.test(o)) return d;
  return null;
}

// Whether an obstacle can be followed or passed as traffic.
export function isTrafficObstacle(o) {
  const feature = featureObstacle(o);
  return !feature || feature.traffic;
}

// Candidate ids kept ahead of lateral alternatives when the list is cut.
export const PRIORITY_IDS = new Set(FEATURES.flatMap((f) => f.priority || []));
export const FEATURE_FLAG_TEXT = Object.assign({}, ...FEATURES.map((f) => f.flagText));

// Whether a traffic vehicle is manoeuvring into a parking space.
const PARKING_TRAFFIC = FEATURES.filter((f) => f.parkingTraffic).map((f) => f.parkingTraffic);
export const isParkingTraffic = (vehicle) => !!vehicle.parking || PARKING_TRAFFIC.some((test) => test(vehicle));

// Whether a registered feature needs the motion question asked.
const MOTION = FEATURES.filter((f) => f.motion).map((f) => f.motion);
export const featureMotion = (snap) => MOTION.some((m) => m(snap));

// Most metrics start when a feature meets the car. A boolean World option can report for the whole drive.
export function featureMetricEnabled(world, { key, property, seen, metric }) {
  return metric.reportWhenEnabled ? world[property ?? key] === true : !!world[seen];
}

export function featureMetrics(world, violations, slot) {
  const out = {};
  for (const feature of METRIC_RECORDS.get(slot) || []) {
    if (!featureMetricEnabled(world, feature)) continue;
    const { name, decimals } = feature.metric;
    const value = Object.hasOwn(violations, name) ? (violations[name] ?? 0) : 0;
    if (!Number.isFinite(value) || value < 0) out[name] = null;
    else if (decimals === undefined) out[name] = value;
    else {
      const scale = 10 ** decimals;
      const scaled = value * scale;
      out[name] = Number.isFinite(scaled) ? Math.round(scaled) / scale : value;
    }
  }
  return out;
}

// The failure texts of the features at `slot`, for a drive's metrics `m`.
export const featureFailures = (m, slot) =>
  (METRIC_RECORDS.get(slot) || [])
    .filter(
      ({ metric: { name, threshold = 0 } }) =>
        Object.hasOwn(m, name) && Number.isFinite(m[name]) && m[name] > threshold,
    )
    .map((f) => f.metric.failure);

// The LLM system prompt's lines at `slot`, each with its newline.
export const promptLines = (slot) =>
  recordsAt("prompt", slot)
    .map((f) => (f.prompt.inline ? f.prompt.text : `${f.prompt.text}\n`))
    .join("");

// Whether a registered feature that is on reads the day of the year from the World's clock.
const DAY = FEATURES.filter((f) => f.day);
const UTC_OFFSET = FEATURES.filter((f) => f.utcOffset);
const WEEKDAY = FEATURES.filter((f) => f.weekday);
function enabled(world, f) {
  const state = world[f.property ?? f.key];
  return state === true || (state?.enabled ?? state?.count > 0);
}
export const featureNeedsWeekday = (world) => WEEKDAY.some((f) => enabled(world, f));
export const featureNeedsDay = (world) => DAY.some((f) => enabled(world, f));
export const featureNeedsUtcOffset = (world) => UTC_OFFSET.some((f) => enabled(world, f));

// Supply default decision fields to built-in drivers.
const DECISION_FIELDS = hooks("decisionFields");
export function featureDecisionFields(snap) {
  const fields = {};
  for (const decide of DECISION_FIELDS) Object.assign(fields, decide(snap));
  return fields;
}

// Every World option a registered feature takes.
export const FEATURE_OPTIONS = Object.freeze(FEATURES.filter((f) => !f.buildFleet || f.worldOption).map((f) => f.key));
export const FLEET_FEATURES = Object.freeze(FEATURES.filter((f) => f.buildFleet));

// Build the fleet state of the fleet records at `position` ("early", or undefined for the rest), each
// stored under its option key.
export function buildFleetFeatures(fleet, options, seed, makePath, position) {
  for (const f of FLEET_FEATURES) {
    if ((f.buildAt === "early") !== (position === "early")) continue;
    fleet[f.key] = f.buildFleet(fleet, {
      enabled: options[f.key] ?? (f.defaultCount === undefined ? false : 0),
      seed,
      makePath,
    });
  }
}
const FEATURES_BY_POSITION = new Map(
  [undefined, "early", "afterSpawn"].map((position) => [position, FEATURES.filter((f) => f.buildAt === position)]),
);

export function buildFeatures(world, options, seed, map, position) {
  const records = FEATURES_BY_POSITION.get(position);
  if (!records)
    throw new Error(
      `Feature registry: unknown build position "${String(position)}"; positions: "early", "afterSpawn" or none.`,
    );
  for (const f of records) {
    const value = Object.hasOwn(options, f.key) ? options[f.key] : undefined;
    const enabled = value ?? (f.defaultCount === undefined ? false : 0);
    world[f.property ?? f.key] = f.build(world, { enabled, seed, map, options });
    if (f.seen) world[f.seen] = false;
    if (f.calls) world[f.calls] = new Map();
  }
}

// The registered features' verdicts on a drive as a whole (bench/metrics.js failures, lab/examiner.js), in
// registration order: each a failure reason when `fails(m)` holds for the drive's metrics `m`.
export const FEATURE_VERDICTS = Object.freeze(FEATURES.filter((f) => f.verdict).map((f) => f.verdict));
export const featureVerdicts = (m) => FEATURE_VERDICTS.filter(({ fails }) => fails(m)).map(({ failure }) => failure);

// Minor errors a registered feature has the examiner mark (lab/examiner.js), by incident type.
export const FEATURE_EXAMINER_MINORS = Object.freeze(Object.assign({}, ...FEATURES.map((f) => f.examinerMinors)));

// Default snapshot fields that older readers expect even when the feature is inactive.
export const FEATURE_SNAPSHOT_FIELDS = Object.freeze(Object.assign({}, ...FEATURES.map((f) => f.snapshot)));

// (the records have loaded: fill the lists handed out before)
fillHookLists(fillHooks);
setSignalPhaseResolver(specialSignalPhase);
