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

The traffic fleet has its own report, `window.__jev.fleet.inspectTraffic()`.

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

Every hook the registry hands out carries its record's key as `hook.feature`, and
`hookOwners(name, slot)` (`sim/features/index.js`) lists the features that run at a slot in order.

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

## Roundabout yielding

`ringBlocker(rb, node, vehicles, self, extra)` and `ringJoiner(rb, node, vehicles, extra)`
(`sim/roundabout.js`) say which vehicle makes `ringBusy` or `ringJoining` hold an entry, with its arc
to the entry and its time to get there (`reason` "passing" or "due" for a circulating vehicle).
`ringBusy` and `ringJoining` are defined by them, so the two always agree.
