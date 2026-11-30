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

1. `(await import("/static/js/sim/drive-inspection.js")).inspectDrive(window.__jev)`: is any state broken?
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
