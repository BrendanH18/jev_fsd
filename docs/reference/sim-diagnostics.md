# Simulation diagnostics

Read-only tools for finding out why a drive did what it did, or where its state went wrong. None of
them steps the simulation, prunes a queue or draws a random number, so a drive you inspect plays out
exactly as one you do not (`scripts/test_500_sim-brain_inspection.mjs` checks this on a city drive).
Pause the drive first, then call them from the browser console.

## World and parking inspection

`window.__jev.world.inspect()` returns `{ world, parking }`. Each part has counts and an `issues`
list of `{ code, message, ...where }`; an empty list means every check passed.

- `world` (`sim/world-inspection.js`, `WORLD_ISSUES`): the clock and tick, the weather name, the
  shared road grip against this World's weather (`weather_grip`: another World set its own since),
  the driven car's pose, that it has no `id` and is not listed as traffic, duplicated traffic,
  ids shared by two road users (traffic and parked cars), the route's tracking hint, violation
  counters, each registered feature's calls map and seen flag, and the per-step events.
- `parking` (`sim/parking-inspection.js`, `PARKING_ISSUES`), also `world.inspectParking()`: every
  reservation's `{ owner, sFrom, sTo }` shape, bays both reserved and occupied, occupants that do
  not point back at their bay or sit in two, the spatial grid against the parked list (missing,
  misfiled or stray cars), duplicated cars and ids, parked flags and poses, open doors whose car
  lost them, the change logs' cap, and bays on edges the map does not have.

- `crowd` (`sim/crowd-inspection.js`, `CROWD_ISSUES`): people listed twice, missing or shared ids,
  poses that are not finite, walking backwards or at no pace, a lost pedestrian footprint, paths whose
  waypoints are not finite points, and negative waits. It also counts who is walking, crossing and a
  child.

The world report also files per-step events without a `type` (`event_type`), a stuck time that is
negative or not finite (`stuck_time`) and a destination that is not an `[x, y]` point (`destination`:
the road-closure detour and rerouting read it as an array).

The traffic fleet has its own report, `window.__jev.fleet.inspectTraffic()`, and
`inspectAutopilot(autopilot)` (`brain/autopilot-inspection.js`, `AUTOPILOT_ISSUES`) checks the driver:
that the selected driver is loaded, the epoch, the track, the decided-by counts (never more partial
decisions than model ones), the spend totals, the flagged-choice counts, the manoeuvre being carried
out, a request in flight while the autopilot is off, a last decision stamped after the World's sim time
(a wall-clock time reaching the decision clock), the World it drives, a latest snapshot from later than
that World and the deadlock detector's timer.

`inspectDrive(window.__jev)` (`sim/drive-inspection.js`) runs every report at once (world, parking,
crowd, traffic, route and autopilot) and returns them with `found` (issues by part), `total` and
`clean`.

A live city drive is not always `clean`: a traffic path that appends a short lane after a rounded
corner can end up to a metre shorter than it was, so the traffic report files that edge as
`path_edge_interval` (its interval runs backwards, so the path never counts that edge as current);
changing the join would change seeded results, so `scripts/test_k2_sim-brain_inspect.mjs` pins the
finding by code and size and fails on anything else.

`routeIssues(route)` (`map/route.js`, `ROUTE_ISSUES`) checks a built route: the tracking hint, edge
starts summed and measured on the polyline, controls in order with finite stop lines, turns on the
route and traffic-calming marks in order.

## Step failures

When a step throws, `stepWorld` (`sim/step.js`) rethrows the same error with the same message, so
saved `simulation_error` fields do not change. It adds a non-enumerable `stepContext`, read with
`stepErrorContext(error)`: `{ stage, feature, tick, t }`. The stage is one of `decision` (a decision
that failed while the car waited for it), `first`, `challenge`, `autopilot` or `manual`, `parked`,
`afterParked`, `afterMerge`, `afterOutages`, `stepOuts`, `beforeTraffic`, `traffic`, `afterTraffic`,
`crowd` or `audit`; `feature` is the key of the registered feature whose hook threw, or null.

`describeStepError(error)` says the same in one line: `Step 120 at 2.00 s failed in the parked stage:
...`, naming the feature whose hook it was.

Every hook the registry hands out carries its record's key as `hook.feature`, and
`hookOwners(name, slot)` (`sim/features/index.js`) lists the features that run at a slot in order.
`sim/registry-report.js` reads the registry whole: the slot table, one feature's hooks and card, the
owner of any name and a self-audit ([the hook table](../feature-interface.md#who-runs-where-the-hook-table)).

## Profiling a step and a decision

`sim/step-profile.js`: hand a `StepProfiler` to `stepWorld` as its `profiler` part (in the app, set
`window.__jev.profiler = new StepProfiler()` and every step takes it) and to
`autopilot.setProfiler(p)` for the decision cycle. `p.report()` lists the stages (`first` to `audit`,
and `decision` with its phases `sense`, `sample`, `simulate`, `state` and `choose` or `ask`) and each
registered feature's hooks, the costliest first, with their share of the step, the mean per step and
per call and the slowest call; `top` keeps the first few, `reset()` starts again. The profiled step is
kept apart from the plain one, which reads no clock, and a profiled drive plays out exactly as an
unprofiled one (`scripts/test_k2_sim-brain_profile.mjs`).

`autopilot.setSnapshotValidation(true)` checks every snapshot the autopilot builds
(`brain/snapshot-validation.js`) and fails the step at the first malformed one, naming its fields.

## Replays and determinism

`sim/determinism.js` says whether two drives are in the same state, and what reaches for an unseeded
number or the wall clock:

- `worldDigest(world)`: a hash for each part (`clock`, `ego`, `route`, `traffic`, `parked`, `doors`,
  `crowd`, `violations`, `features`) and a `fingerprint` of them all. Numbers are read to the last bit,
  -0 apart from 0. `digestDiff(a, b)` lists the parts two digests disagree on.
- `twinDivergence(build, { steps, dt, every })` builds two drives, steps them side by side in lockstep
  and returns the first step at which their digests part (with the parts), or null.
- `decisionFingerprint(autopilot.lastDecision)` hashes one decision (its time, every manoeuvre's
  eligibility, rejection and prediction, and what ran), to compare a replay's decisions one by one.
- `countRandomDraws(fn, { strict })` and `countWallClockReads(fn, { strict })` count the calls `fn`
  makes to `Math.random`, or to `Date.now` and `performance.now`; `strict` throws at the first, so its
  stack names the caller. Building a drive and stepping it, city or bare, draws no `Math.random` and a
  Rules drive reads no wall clock: the autopilot stamps the manoeuvre it carries out and its last
  decision with sim time (`scripts/test_k2_sim-brain_determinism.mjs`).

## Decision trace

`const trace = window.__jev.autopilot.startDecisionTrace(capacity)` starts a capture
(`autopilot.decisionTrace` returns the running one). Beside `trace.latest`, `trace.entries(filters)`
and `trace.summarize(filters)`:

- `trace.explain(sequence)` says what one decision did in plain words: who decided, what was on
  offer and asked, what the driver asked for and what ran, the policy's score and margin and its own
  reasons, what was ruled out and the hazards. Without a sequence it explains the latest.
- `trace.switches(filters)` lists the decisions where the executed manoeuvre changed.
- `trace.export(filters)` returns `{ format: "jev-decision-trace", version: 1, capacity, entries }`.
- Filters also take `executed` (a candidate id), `partial`, `track` and `epoch`.
- `summarize` counts `overridden` decisions (the harness ran something other than the policy's pick)
  and `substituted` ones (the driver asked for a manoeuvre that was not taken).
- `trace.capacity` and `trace.size` give the trace's limit and how many it holds.
- `trace.timeline(filters)` is one line per decision; `trace.holds(filters)` the runs of one executed
  manoeuvre (from, to, how many decisions); `trace.at(simMs)` the decision in effect at a time.
- `trace.diff(a, b)` says what changed from decision `a` to `b`: the manoeuvre, motion and driver, what
  was offered and asked, the hazards and each manoeuvre's rejection.
- `trace.whyNot(id)` tallies one manoeuvre's fate: how often it was predicted, eligible and run, what ruled
  it out how often, and when it was last eligible and last ruled out.
- `trace.hazardSpans(filters)` gives the runs of decisions that carried each hazard flag,
  `trace.closeCalls({ gapM, clearanceM })` the decisions whose executed manoeuvre was predicted close to
  something, and `trace.narrowMargins({ margin })` the policy's near-ties.
- `trace.compare(other)` finds the first decision where this trace and another (or an export) disagree,
  and the field, for a replay against its original.
- `trace.toCSV(filters)` writes the decisions for a spreadsheet (`TRACE_CSV_COLUMNS`), and
  `DecisionTrace.fromExport(data)` reloads an export into a trace with the same methods, refusing another
  format, an unknown version or entries out of order.
- `explain` also gives the executed manoeuvre's prediction, a predicted hazard on the path being
  driven, the questions answered locally and what became of the route and the headlights; `summarize`
  also counts `ties` and each hazard.
- Filters are checked: a name not in `TRACE_FILTERS`, a time that is not finite or `sinceMs` after
  `untilMs` throws instead of silently matching everything.

## One decision cycle, read

`brain/introspect.js` reads a snapshot (`autopilot.snap`) and the manoeuvres of a decision
(`autopilot.lastDecision.candidates`) without changing them:

- `candidateTable(candidates, executedId)` is a `console.table` row per manoeuvre (status, rejection,
  ceiling, stop, lane change, predicted progress, end speed, gap, clearance, braking, contact);
  `explainCandidate(c)` says one in words, with the road-rule text of its rejection;
  `rejectionGroups` lists the manoeuvres by what ruled them out, `offerSummary` counts them by kind and
  fate, and `alternatives(candidates, chosenId)` lists the other eligible ones with what each would have
  gained or lost.
- `speedTargetBreakdown(snap)` gives the target, the limit, every reason sensing gave and the one that set
  the target; `snapshotBrief(snap)` the few facts checked first (speed, target, lane, leader, control,
  navigation, pedestrian, hazards); `snapshotDiff(a, b)` the scalar fields that changed, one level down.
- `routeAhead(route, s)` lists the controls, turns and limit changes coming up, and
  `questionBudget(request.questions)` each question's characters against the 4,000-character target and
  the server's 6,000-character limit.

`brain/overlay-data.js` gives a debug overlay its data in sim coordinates, JSON-ready:
`candidatePaths` (each predicted path by status, with the point a prediction met something),
`stopMarks(snap)` (the control line, a give-way hold, crosswalk, junction-box and pedestrian stops and
the destination, ahead along the route), `leaderLink(snap)`, `observedMarks(snap)`, and
`overlayFrame(autopilot)` with all of them for the latest decision.

## Why did the car do that?

On a paused drive, from the console:

1. `const d = await import(new URL("js/sim/drive-inspection.js", document.baseURI))`, then
   `d.inspectDrive(window.__jev)`: is any state broken?
2. With a trace running, `trace.explain()` for the decision now, `trace.timeline({ sinceMs })` for the
   seconds before, and `trace.whyNot("lane_keep")` for a manoeuvre it did not take.
3. `i.speedTargetBreakdown(window.__jev.autopilot.snap)` for why it is slow, and
   `i.candidateTable(window.__jev.autopilot.lastDecision.candidates)` for what was on offer.
4. For a replay that went differently, `trace.compare(savedExport)` finds the first decision that
   parted, and `twinDivergence` the first step.

## Roundabout yielding

`ringBlocker(rb, node, vehicles, self, extra)` and `ringJoiner(rb, node, vehicles, extra)`
(`sim/roundabout.js`) say which vehicle makes `ringBusy` or `ringJoining` hold an entry, with its arc
to the entry and its time to get there (`reason` "passing" or "due" for a circulating vehicle).
`ringBusy` and `ringJoining` are defined by them, so the two always agree.

## A drive on record

`sim/drive-log.js` is a flight recorder. Make a `DriveLog`, call `log.sample(world)` after every
`stepWorld`, and it keeps the car's pose and speed, the limit in effect and the distance off the road at
each tick, every change to a `world.violations` counter with its time, and each step's events (their own
scalar fields only). It reads the World and writes nothing, so a logged drive plays out as an unlogged
one. From the console on a live drive, sample it from a loop of your own or from a benchmark's step
callback.

- `log.kinematics()`: distance, time moving and standing, mean and top speed, and the hardest
  acceleration, braking, jerk and cornering.
- `log.stops()`, `log.hardBrakes({ decel })`, `log.reversing()`, `log.speeding({ marginMps })` and
  `log.offRoad()`: the stretches of each, with when and how much.
- `log.counterTimeline({ counter })`: which counter changed when, from what to what. The audit that
  failed a drive is the one that counted first. `log.eventLog({ type })` lists the events.
- `log.at(t)`, `log.path({ everyM })` and `log.window(fromS, toS)`: the pose at a time, the line driven
  for an overlay, and the seconds round an incident as a log of their own.
- `log.toCSV()`, `log.export()` and `DriveLog.fromExport(data)`: out and back. `compareDriveLogs(a, b,
  { tolerance })` finds the first sample at which two logs of the same drive part, and the field.

`sim/near-miss-log.js` keeps the smallest gap the car left to each road user: make a `NearMissLog`, call
`misses.note(world)` after every `stepWorld`, and `misses.report({ underM: 1 })` lists the closest passes
first, with the time, the side, what it was and both speeds. A drive that hit nothing can still have
brushed past a cyclist.

`timeLost(route, log.rows())` (`map/route-report.js`) sets a logged drive against the speed the route
allows, stretch by stretch, and lists where the time went and how much of it the car stood still.

`sim/digest-log.js` compares a drive with itself on another JavaScript engine or in another process,
where `twinDivergence` cannot reach because the two Worlds are never in memory together:

- `new DigestLog({ every, parts })`, then `log.note(world)` after every step, keeps one fingerprint
  every `every` steps (and each part's hash with `parts`). `log.export({ engine })` is JSON to carry
  across; `compareDigestLogs(a, b)` gives the first step at which two logs part, the last they agreed at
  and the parts that differ, and `digestLogOverlap(a, b)` how far they were compared.
- `firstDifference(worldA, worldB)` names the first value two Worlds differ on (`traffic[3:v12].x`),
  with both values, their bits and how many units in the last place apart they are;
  `partValues(world, part)` lists one part's values by name.
- `floatHex(x)` and `hexFloat(hex)` carry a double's exact bits as text, and `ulpDistance(a, b)` counts
  the representable steps between two doubles.
- `worldCensus(world)` counts what a World holds: traffic by kind, parked cars, open doors, people and
  the counters above zero.

## Flagged choices and decision review

These read a decision trace's entries (`trace.entries()`, or a saved export's `entries`).

`brain/flag-exposure.js` reports what flagged choices cost on the open track, apart from the outcome
score and every verdict (ROADMAP 9.1):

- `flaggedOffers(entries)` and `flaggedChoices(entries)`: every flagged manoeuvre on offer, and the
  decisions that went on with one, with the check in words and how long each held.
- `flagExposures(entries)`: consecutive choices flagged by one check as one spell, with its length.
  `flagRates(entries)` gives each check's offers, choices, share and time.
- `flagMargins(entries)`: how close each flagged choice's prediction came (clearance, gap, stop line).
  `unflaggedAlternatives(entries)`: what else passed every check at that decision, and what the flag
  gained over the best of it.
- `flagCost(entries, { weights, perSpell })`: a display-only cost in weighted seconds.
  `flagExposureCSV(entries)` and `flagReportMarkdown(entries, watch.report())` write the report.
- `new FlagWatch(world, autopilot)`, then `watch.note()` after every step: each flagged spell of a live
  drive with the counters that rose during it and for three seconds after, so `watch.report()` says
  which flags became a violation and which stayed clean.

`brain/decision-review.js` reviews a drive after the fact (ROADMAP 9.2):

- `decidedByShare(entries)`, `fallbackRuns(entries)` and `decisionCadence(entries)`: who decided, when
  Rules stood in and for how long, and the time between decisions.
- `stallSpans(entries)`: the car told to stop for three seconds or more with no duty to and a clear way
  on. `hardBrakeChoices(entries)`: hard braking, marked `unprompted` with no hazard on record.
  `choiceChurn(entries)`: changes of mind (A, then B, then back to A within two seconds).
- `overrides(entries)`: where what ran was not what was asked for. `questionShare(entries)`: how often
  each question was asked. `spendSummary(entries)`: tokens, cost and the requests over 5,500 input tokens.
- `reviewWindow(entries, simMs)` and `incidentReview(entries, log.counterTimeline())`: the decisions
  round a moment, and for each counter change or event the decision in effect, how old it was and what
  it was running. `reviewMarkdown(entries, incidents)` writes the review.

`brain/offer-report.js` measures one decision's offer: `lawWords(candidate.law)` says a law in words,
`candidateDiff(before, after)` what changed in the offer between two decisions, `offerLatitude(candidates)`
how much room the offer left (how many manoeuvres passed every check and how far apart they end up), and
`stateBudget(decision.state)` where the decision state's bytes go against the server's limit.

## What the car could see, and what the lights did

- `explainSight(world, target)` (`sim/sight-report.js`) says why the car can or cannot see a road user or
  a point, and how far it sees that way: too far off (through distance, darkness, weather or sun glare),
  behind a building (with its height), or behind a vehicle or something at the roadside.
- `signalTimetable(map, id, { from, seconds })` (`sim/signal-timetable.js`) lists what each light and
  walk signal of a junction shows at a time and every change after it, for timing a challenge's actors to
  a phase.

## Maps and routes

`map/map-report.js` reads a loaded map (`window.__jev.world.map`):

- `mapSummary`, `roadClassCensus`, `speedLimitCensus`, `controlCensus` and `layerCensus`: what the map
  holds, by class, limit, how each edge ends, and layer.
- `turnOptions(map, edge)`, `sharpTurns(map)`, `deadEnds(map)`, `reachableFrom(map, edge)` and
  `connectivity(map)`: how the streets connect under the routers' 130 degree rule: the ways on from an
  edge, the joins the routers refuse, edges that cannot be left or reached, and whether every street can
  reach every other.
- `streetIndex(map)`, `findStreet(map, "4th")`, `shortEdges(map)`, `describeEdge(map, id)` and
  `describeJunction(map, node)`: finding a street and reading one edge or junction as data.
- `locate(map, x, y, heading)` and `locateWords(...)`: where a point is: the lane, how far along and to
  the side, whether it is on the road and the nearest junction.

`map/route-report.js` reads a built route (`window.__jev.world.route`) without moving its tracking hint:

- `routeSummary`, `routeEdgeTable`, `routeStreets`, `routeControlsTable` and `routeLaneMoves`: what the
  route asks of a driver, edge by edge, street by street, control by control.
- `routeCurvature`, `tightestCurve`, `routeSpeedPlan` and `freeFlowTime`: its bends, the speed an empty
  road allows and the least time it can take.
- `routeDirections(route)` and `routeProgress(route, s)`: the route as directions, and how far along a
  drive is.
- `routeDivergence(a, b)`: where a re-planned route parts from the one it replaced and where they come
  together again. `routeRevisits(route)`: edges and junctions passed more than once.
- `routeGeoJSON(route, { lonLat })`: the line, controls and turns for a map viewer.

## Features in a drive

`sim/feature-activity.js` says what the registered features are doing in one World and fleet
(`sim/registry-report.js` says what their records declare):

- `featureActivity(world, fleet)` and `activeFeatures(world, fleet)`: which features are on, which have
  met the car, how many calls each audit follows and each counter.
- `offFeatureResidue(world, fleet)`: features that are off yet left a seen flag, a call or a count
  behind. `metricGates(world)`: whether each feature metric would be reported now, and a count hidden
  behind a shut gate.
- `activityDifference(a, b)`: the features two drives differ in. `new FeatureWatch(world)`, then
  `watch.note()` after every step: when each feature first met the car and first counted.
- `worldOptionIssues(options)` and `fleetOptionIssues(options)`: option names a World or a fleet would
  ignore without a word, each with the nearest real name or the side it belongs to, and a weather name
  the World would drive as dry.
