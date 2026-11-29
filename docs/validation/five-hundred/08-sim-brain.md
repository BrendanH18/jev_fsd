# Simulation and driving brain

The simulation gains read-only inspections of a World and its parked cars, a stage-and-feature tag on every error a step throws, and a decision trace that explains decisions in plain words, lists switch points and exports itself. Roundabout yielding can name the vehicle that holds an entry, routes check their own consistency, and route, junction, following, clock and registry inputs fail with clear errors instead of answering silently. Regression checks pin roundabout yielding, the following gap, the parking reservation life cycle, open doors, bus pull-out yielding, the emergency drive-on latch and the shared weather grip. Seeded benchmark and arena results, the Jev fixtures and the stub model tape are unchanged ([sim diagnostics reference](../../reference/sim-diagnostics.md)).

1. `stepWorld` names the missing world, fleet, autopilot, parked cars or crowd with a TypeError before anything moves, and still accepts a disabled autopilot without a step function. Validated by: `scripts/test_500_sim-brain_step.mjs`.
2. `stepWorld` tags a thrown error with a non-enumerable `stepContext` (stage, tick and time), read with `stepErrorContext`, keeping the error's identity and message so saved `simulation_error` fields do not change. Validated by: `scripts/test_500_sim-brain_step.mjs`.
3. A step error thrown by a registered feature's hook names that feature's key in its step context. Validated by: `scripts/test_500_sim-brain_step.mjs`.
4. A decision that failed while the car waited fails the next step under the `decision` stage and keeps the tick it first failed at when it is rethrown. Validated by: `scripts/test_500_sim-brain_step.mjs`.
5. Every hook the feature registry hands out carries its record's key, and `hookOwners(name, slot)` lists the features that run at a slot in registration order. Validated by: `scripts/test_500_sim-brain_step.mjs`.
6. `inspectParking` (`sim/parking-inspection.js`) and `World.inspectParking()` report parked-car and bay problems by issue code without changing state or drawing random numbers. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
7. The parking inspection checks every reservation's `{ owner, sFrom, sTo }` shape. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
8. The parking inspection reports a bay that is both reserved and occupied. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
9. The parking inspection reports an occupant that does not point back at its bay, is not in the parked list or occupies two bays. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
10. The parking inspection compares the spatial grid with the parked list: cars missing from it, filed under another cell, or strays in it. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
11. The parking inspection reports parked cars listed twice or sharing an id. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
12. The parking inspection reports parked cars with a broken pose, a lost parked flag or a speed, without tripping over a pose the vehicle refuses to project. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
13. The parking inspection reports open doors whose car lost them or left the list, and doors with a broken pose or opening time. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
14. The parking inspection reports change logs past their cap and bays on unknown edges or without a position, sharing the grid cell and log cap with `sim/parking.js` through exported constants. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
15. `inspectWorld` (`sim/world-inspection.js`) and `World.inspect()` report World-level problems by code, together with the parking report. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
16. The world inspection checks the simulation time, tick and weather name. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
17. The world inspection reports when the shared road grip no longer matches the World's weather because another World set its own. Validated by: `scripts/test_500_sim-brain_inspection.mjs`, `scripts/test_500_sim-brain_invariants.mjs`.
18. The world inspection reports a driven car with an id, a driven car listed as traffic and traffic listed twice. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
19. The world inspection reports ids shared by two road users across the traffic and the parked cars. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
20. The world inspection reports a route tracking hint off the polyline and violation counters that are negative or not finite. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
21. The world inspection checks each registered feature's calls map and seen flag generically, without naming a feature in core code. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
22. A 25-second Kitsilano city drive inspects clean every second, and an inspected drive stays identical to an uninspected twin. Validated by: `scripts/test_500_sim-brain_inspection.mjs`.
23. `routeIssues(route)` checks the tracking hint, summed and measured edge starts, control order and positions, turn positions and traffic-calming order. Validated by: `scripts/test_500_sim-brain_geometry.mjs`, `scripts/test_500_sim-brain_inspection.mjs`.
24. `Route.project` refuses a hint that is not a whole segment index (NaN, a fraction, a string) instead of silently dropping it and searching the whole route, and pins that a hint never moves the ego's tracking hint. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
25. `Route.limitsAhead` and `Route.zonesAhead` refuse a distance or lookahead that is not a finite number. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
26. `Route.edgeIndexAt` and `Route.laneEdgeAt` refuse NaN instead of answering with the first edge. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
27. `Route.curveSpeedAt` refuses a distance or lookahead that is not finite. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
28. `MapData.turnThrough` names an unknown road or a bad edge index instead of failing on a missing record. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
29. `ringBlocker` names the circulating vehicle that holds a roundabout entry, whether it is passing or due, its arc and its time to the entry, and `ringBusy` is defined by it so the two always agree. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
30. `ringJoiner` names the vehicle about to join the ring that `ringJoining` gives way to, and `ringJoining` is defined by it. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
31. The roundabout yield window extension must be finite, and `ringLookPoint` refuses a missing ring, a negative or non-finite speed or a ring without a lane radius. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
32. `followingPolicy` refuses a vehicle speed, lead gap or lead speed that is not finite and a gap scale that is not positive. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
33. `behindInLane` refuses a lookback that is not a nonnegative distance. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
34. `World.setClock` refuses an hour outside 0 to 24, a weekday that is not a whole day from 0 to 6 and a non-finite sun elevation, keeping the previous clock. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
35. `ParkedCars.move` reports whether it moved the car. Validated by: `scripts/test_500_sim-brain_geometry.mjs`.
36. The decision trace reports its `capacity` and `size`. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
37. Decision trace filters also take the executed candidate, `partial`, `track` and `epoch`, and refuse a non-boolean `partial`. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
38. `trace.switches()` lists the decisions where the executed manoeuvre changed, with who decided and why. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
39. `trace.explain()` describes one decision in plain words: driver, offer, questions, requested and executed manoeuvres, score standing, the policy's own reasons, rejections and hazards. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
40. `trace.export()` returns a versioned plain-data copy of the trace to save or share. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
41. `trace.summarize()` counts overridden decisions (the harness ran something other than the policy's pick) and substituted ones (the driver's request was replaced). Validated by: `scripts/test_500_sim-brain_trace.mjs`.
42. `Autopilot.decisionTrace` returns the running capture without starting a new one. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
43. `Autopilot.setBrain` reports whether the driver switched. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
44. `registerAgent` says which part of an agent definition is wrong while keeping its message prefix. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
45. `updateAgent` refuses an endpoint field other than `llm` or `decision`, and it and `setAgentAvailability` report unknown agent ids. Validated by: `scripts/test_500_sim-brain_trace.mjs`.
46. Regression check: roundabout entries are held only by circulating traffic due within the window, the approach widens it, and the ring's direction counts. Validated by: `scripts/test_500_sim-brain_invariants.mjs`.
47. Regression check: the following gap is the standstill gap at rest, grows with speed and low grip, doubles its speed-dependent part when tailgated and allows no speed inside the standstill gap. Validated by: `scripts/test_500_sim-brain_invariants.mjs`.
48. Regression check: a bay's reservation is released only by its holder, cleared when a car parks and the bay freed when it pulls out, and an open door blocks pulling out and is an obstacle until it closes. Validated by: `scripts/test_500_sim-brain_invariants.mjs`.
49. Regression check: buses get the right of way only while signalling on streets of 60 km/h or less from traffic behind them in their lane, at the exact braking-distance boundary. Validated by: `scripts/test_500_sim-brain_invariants.mjs`.
50. Regression check: the emergency drive-on latch is granted only with the audit's readiness while the vehicle is held up behind the car, then kept until its call record goes. Validated by: `scripts/test_500_sim-brain_invariants.mjs`.
