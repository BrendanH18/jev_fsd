# Simulation and driving brain: a drive on record, flag exposure and decision review

The simulation and the driving brain gain tools for the questions the roadmap's Phase 9 asks after a drive ("what did a flagged choice cost?", "which decision lost it?") and Phase 3 asks before a feature ("what does it touch, and is it really off?"), all without changing a result. A drive recorder keeps the car's motion, every counter change and every event with its time; digest logs and a first-difference finder compare a drive with itself on another engine; a flag exposure report and a decision review read a decision trace for flagged spells, stalls, unprompted braking and the decision in effect at each incident; map and route reports say what a map holds, how its streets connect and what a route asks of a driver; a feature activity report says which features are on, met and counting in one drive, and a scaffold writes a record that passes the registry's rules; and eight inputs that failed far from their cause, or silently, now say what is wrong. The changes that reach code a drive runs are guards for inputs no drive gives and one added return value. The seeded Rules benchmark (Kitsilano, seed 1, dry, `bare` and `city`) was run before and after and compared with `scripts/compare_runs.mjs --check`, and matched ([sim diagnostics reference](../../reference/sim-diagnostics.md), [stage table](../../feature-interface.md#who-takes-part-where-the-stage-table)).

1. `mapSummary(map)` (`map/map-report.js`) counts what a loaded map holds: nodes, edges, lanes, kilometres of road and lane, signals, stop and yield signs, roundabouts and its extent. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
2. `roadClassCensus(map)` lists the streets by road class with each class's edges, length and lanes, the longest first. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
3. `speedLimitCensus(map)` lists the posted limits with the edges and length each covers, the lowest first. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
4. `controlCensus(map)` files every edge under how it ends: a signal, an all-way or other stop sign, a yield line, a junction where it gives way, gives way to the right or has the right of way, or nothing. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
5. `turnOptions(map, edge)` lists the ways on from an edge with each turn's angle and class and whether the routers take it under their 130 degree rule. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
6. `sharpTurns(map)` lists every join the routers refuse as too sharp, the sharpest first, marking the ones that lead straight back. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
7. `deadEnds(map)` lists the edges a drive can never leave and those it can never reach. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
8. `reachableFrom(map, edge)` gives the edges a drive starting on one edge can and cannot reach by turns the routers take. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
9. `connectivity(map)` counts the groups of edges that can all reach each other, the size of the largest and the edges outside it, without recursion so a city map does not overflow the stack. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
10. `layerCensus(map)` counts what each layer beside the street pack holds on this map, from crosswalks to rail crossings. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
11. `streetIndex(map)` lists the named streets with their edges and length, and `findStreet(map, text)` finds the streets whose name contains a text, whatever its case. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
12. `shortEdges(map, underM)` lists the edges shorter than a length, the junction links mostly, the shortest first. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
13. `describeEdge(map, id)` gives one edge as plain data: its street, lanes, limit, what stands at its end, its priority rule, the ways on and what the layers put on it. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
14. `describeJunction(map, node)` gives one junction: the streets meeting there, how each edge coming in ends, the edges out, and the signal or roundabout it belongs to. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
15. `locate(map, x, y, heading)` says where a point is (the lane, how far along and to the side, whether it is on the road, the nearest junction), and `locateWords` says it in a sentence. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
16. `routeEdgeTable(route)` (`map/route-report.js`) gives one row per route edge: the street, where the edge starts on the route, its length, lanes, the lane the route follows and its limit. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
17. `routeStreets(route)` gives the route as runs of one street, each with where it starts and ends. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
18. `routeControlsTable(route)` gives one row per control on the route for `console.table`: its line, kind, rule, the turn there, the junction's centre and the look-out point. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
19. `routeLaneMoves(route)` lists where the route moves to another lane of the same street: where, between which lanes, which way and how far. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
20. `routeSummary(route)` counts what a route asks of a driver: its length and directness, turns by direction, controls by kind, lane moves, limit changes, zones and calming devices. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
21. `routeCurvature(route)` samples the route's bends as a radius and a side, and `tightestCurve(route)` gives the tightest. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
22. `routeSpeedPlan(route)` gives, every few metres, the limit in effect, the comfortable speed for the bend and which of the two governs. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
23. `freeFlowTime(route)` gives the least time a route can take on an empty road at its limits and bends, the bound a drive that beats it was speeding against. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
24. `routeDirections(route)` writes the route as directions: the street it starts on, one line per turn with the distance to it and the street it turns onto, and the arrival. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
25. `routeProgress(route, s)` says how far along a drive is: the share done, what is left, the street, the limit and how far the next turn, control and limit change are. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
26. `routeDivergence(a, b)` says where two routes part and come together again, the edges only one of them drives and the change in length, for a route re-planned round a closure. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
27. `routeRevisits(route)` lists the edges and junctions a route passes more than once, the routes on which a projection without a hint can land on the wrong visit. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
28. `routeGeoJSON(route, { lonLat })` gives the route's line, controls and turns as GeoJSON, in the map's metres or in longitude and latitude from the pack's origin. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
29. Regression check: reading every map and route report leaves the route's tracking hint where it was, so none of them can corrupt the car's route position. Validated by: `scripts/test_k3_sim-brain_map.mjs`.
30. `DriveLog` (`sim/drive-log.js`) records the car's pose, speed, the limit in effect and the distance off the road after each step, once per tick, within a capacity, starting again when the World's clock goes back and refusing a World without a car or with a pose that is not finite. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
31. `log.kinematics()` gives a drive in numbers: distance, time moving and standing, mean and top speed, and the hardest acceleration, braking, jerk and cornering. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
32. `log.stops({ minS })` lists where the car stood still, when and for how long. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
33. `log.hardBrakes({ decel })` lists braking over a threshold with its peak and the speeds it went between. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
34. `log.reversing()` lists the stretches driven in reverse and how far back each went. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
35. `log.speeding({ marginMps })` lists the stretches driven over the limit in effect by more than a margin, with the limit and the most it was over. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
36. `log.offRoad()` lists the stretches spent off the road surface and how far off at the worst. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
37. `log.counterTimeline({ counter })` lists every change to a World counter with its time, tick and values, so the audit that failed a drive can be read off as the one that counted first. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
38. `log.eventLog({ type })` keeps each step's events with their time and tick, copying only their scalar fields so the log never holds a vehicle or a lane. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
39. `log.at(t)` gives the car's pose at a sim time, between the two samples either side of it. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
40. `log.path({ everyM })` gives the line the car drove, thinned to a point every few metres with the time and speed there, for an overlay. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
41. `log.window(fromS, toS)` gives the samples, counter changes and events of a span of time as a log of their own, the seconds round an incident. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
42. `log.toCSV()` writes the samples as CSV under fixed columns (`DRIVE_LOG_COLUMNS`), numbers printed in full. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
43. `log.export()` and `DriveLog.fromExport(data)` save and reload a log, refusing another format, an unknown version, a row of the wrong width, a pose that is not finite and rows out of order. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
44. `compareDriveLogs(a, b, { tolerance })` finds the first sample at which two logs of one drive part, with the field and both values, or says one ended first. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
45. Regression check: a city drive logged at every step, with a digest log kept beside it, plays out exactly as its unlogged twin. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
46. `floatHex(x)` and `hexFloat(hex)` (`sim/digest-log.js`) carry a double's exact bits as 16 hex digits and back, keeping -0 apart from 0. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
47. `ulpDistance(a, b)` counts the representable doubles between two values, 1 being the smallest difference two engines can show. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
48. `partValues(world, part)` lists the named values behind one part of a World's digest (`traffic[3:v12].x`), and an unknown part is refused with the parts there are. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
49. `firstDifference(worldA, worldB)` names the first value on which two Worlds differ, with both values, their bits and how many units in the last place apart they are. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
50. `worldCensus(world)` counts what a World holds: traffic by kind, parked cars and slots, open doors, people, the route's length and the counters above zero. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
51. `DigestLog` keeps a drive's fingerprint every so many steps (each part's hash too, when asked) and exports it as labelled JSON to carry to another engine or process. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
52. `compareDigestLogs(a, b)` gives the first step at which two digest logs part, the last at which they agreed and the parts that differ, refusing logs kept at different cadences; `digestLogOverlap` says how far they were compared. Validated by: `scripts/test_k3_sim-brain_drivelog.mjs`.
53. `flaggedOffers(entries)` (`brain/flag-exposure.js`) lists every flagged manoeuvre a traced drive had on offer, decision by decision, with the check it failed in words and whether it was taken. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
54. `flaggedChoices(entries)` lists the decisions that went on with a flagged manoeuvre and how long each held, counting a stop answer as none, as the autopilot does. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
55. `flagExposures(entries)` joins consecutive choices flagged by one check into spells, each with its start, end, decisions and length. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
56. `flagRates(entries)` gives, per check and in all, the decisions that offered a flagged manoeuvre, those that took one, the share and the time spent. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
57. `flagMargins(entries)` ranks the flagged choices by how close their prediction came: side clearance, gap ahead, the stop line, end speed and braking. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
58. `unflaggedAlternatives(entries)` says, at each flagged choice, what else on offer passed every check, whether the flag was the only way on and what it gained over the best alternative. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
59. `flagCost(entries, { weights, perSpell })` prices the flagged spells in weighted seconds as a display-only number with its own version, kept apart from the outcome score. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
60. `flagExposureCSV(entries)` writes the flagged spells as CSV under fixed columns (`FLAG_CSV_COLUMNS`). Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
61. `flagReportMarkdown(entries, watched)` writes a drive's flag report as a line of totals and a table by check, with a column for the spells that became a violation when a watch report is given. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
62. `FlagWatch` sets each flagged spell of a live drive beside the World counters that rose during it and for a few seconds after, so its report says which flags became a violation and which stayed clean; Rules on the open track, watched, takes no flagged manoeuvre and drives as its guarded twin. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
63. `decidedByShare(entries)` (`brain/decision-review.js`) says who decided, in counts and shares, how many answers were partial and the reasons given. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
64. `fallbackRuns(entries)` lists the runs of decisions Rules made in the driver's place, with their length and reasons. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
65. `decisionCadence(entries)` measures the time between decisions (shortest, median, longest) and lists the late ones. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
66. `stallSpans(entries)` finds the runs in which the car was told to stop with no duty to and a clear manoeuvre on offer, with who decided and the way on it had. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
67. `hardBrakeChoices(entries)` lists the decisions that braked hard and marks those with no hazard on record and no duty to stop. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
68. `reviewWindow(entries, simMs)` gives the decisions round a moment and the one in effect at it. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
69. `overrides(entries)` lists where what ran was not what was asked for: a request replaced, or a choice replaced by the brake. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
70. `spendSummary(entries)` totals the calls, tokens and known cost of a traced drive and lists the requests over the 5,500 input-token budget. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
71. `incidentReview(entries, incidents)` pairs each counter change or event from a drive log with the decision in effect: how old it was, who made it, what it ran and whether that was flagged. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
72. `choiceChurn(entries)` counts the changes of mind, where the car left a manoeuvre and was back on it within two seconds. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
73. `questionShare(entries)` says how often each question was put to the driver and how often the car answered it itself. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
74. `reviewMarkdown(entries, incidents)` writes the review of one drive as a report: who decided, stalls, unprompted braking, changes of mind, spend and the decision behind each incident. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
75. `lawWords(law)` (`brain/offer-report.js`) says a manoeuvre's law in words: what it steers by, its speed ceiling, where it stops and how far to the side it goes. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
76. `candidateDiff(before, after)` says what changed in the offer between two decisions: manoeuvres added and removed, and those whose standing or rejection changed. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
77. `offerLatitude(candidates)` measures how much one decision left to the driver: the manoeuvres that passed every check, the spread of their progress and end speed, the tightest predicted gap and whether there was a real choice. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
78. `stateBudget(state)` says where a decision state's bytes go, field by field, against the server's limit. Validated by: `scripts/test_k3_sim-brain_flags.mjs`.
79. `featureActivity(world, fleet)` (`sim/feature-activity.js`) gives one row per registered feature for one drive: on in the World and the fleet, met by the car, calls followed and its counter; `activeFeatures` gives the keys on, off and met. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
80. `offFeatureResidue(world, fleet)` lists the features that are off yet left a seen flag, a call or a count behind, the "off means untouched" rule as a check a feature author can run. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
81. `metricGates(world)` says for each feature metric whether a result would report it now, and flags a count hidden behind a shut gate. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
82. `activityDifference(a, b)` names the features two drives differ in, on or met. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
83. `FeatureWatch` records when each feature first met the car and first counted during a drive, reading the seen flags and counters only. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
84. `worldOptionIssues(options)` lists the option names a World would ignore without a word, each with the nearest real name or a note that it is a fleet option; `worldOptionNames()` lists the names it takes. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
85. `fleetOptionIssues(options)` does the same for the traffic fleet's options, with `fleetOptionNames()`. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
86. `worldOptionIssues` also reports a weather name the World does not know, which it would drive as dry, with the nearest weather. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
87. `stepPlan()` (`sim/step.js`) lists the stages of one step and each registered feature's step hook in the order they run. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
88. `featureStages(key)` (`sim/feature-stages.js`) files every hook and field of a record under one of twelve stages and counts them; `stageOfHook(name)` gives a hook's stage and `unfiledHooks()` the hooks nobody has filed, which the check keeps at none. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
89. `featureStageMatrix()` gives a row per feature with its count at every stage, and `featuresAtStage(stage)` the features that take part in one, the most involved first. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
90. `stageTableMarkdown()` generates the stage table that `docs/feature-interface.md` now carries between markers, and the check fails when the page is out of date (`--write` rewrites it). Validated by: `scripts/test_k3_sim-brain_features.mjs`.
91. `featureScaffold(spec)` (`sim/feature-scaffold.js`) returns the source of a new feature's record, its registration line and a checklist of what the feature needs; the generated record loads and passes the registry's rules alone and beside the registered features. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
92. `scaffoldProblem(spec)` says why a set of names cannot make a feature: a missing field, a key that is not an option name, or an option, flag, World field, metric or failure text a registered feature already holds. Validated by: `scripts/test_k3_sim-brain_features.mjs`.
93. `World.stepManual` says it needs the controls when called without them, instead of failing on a property of nothing. Validated by: `scripts/test_k3_sim-brain_guards.mjs`.
94. `World.resetToLane()` returns whether it moved the car: false when no lane is within 80 m, where it used to do nothing without saying so. Validated by: `scripts/test_k3_sim-brain_guards.mjs`.
95. `Route.laneSpan` refuses a number of lanes that is not whole, which used to give a span at NaN metres. Validated by: `scripts/test_k3_sim-brain_guards.mjs`.
96. An `Autopilot` built without a World says so at once, instead of failing at its first step inside sensing. Validated by: `scripts/test_k3_sim-brain_guards.mjs`.
97. `autopilot.brainNames` lists the drivers `setBrain` can switch to, for a caller whose `setBrain` returned false. Validated by: `scripts/test_k3_sim-brain_guards.mjs`.
98. `freeDriveOptions` says it takes a URLSearchParams when given a plain object, instead of `params.get is not a function`. Validated by: `scripts/test_k3_sim-brain_guards.mjs` and `scripts/test_free_drive.mjs`.
99. `StepProfiler.report({ top })` refuses a row count of zero, a fraction or NaN, which used to return empty lists that read as "nothing was profiled", and `hashString` refuses what is not a string, which used to hash every number to the same digits. Validated by: `scripts/test_k3_sim-brain_guards.mjs` and `scripts/test_k2_sim-brain_profile.mjs`.
100. The sim diagnostics reference documents the drive log, the digest log, the flag exposure report, the decision review, the offer report, the map and route reports and the feature activity report, and the feature interface page documents the stage table, the scaffold and `stepPlan`. Validated by: `tests/test_doc_links.py`.

## Check times

Measured on Boat (`default`, Node 22), one at a time.

| Check | Seconds |
|---|---:|
| `scripts/test_k3_sim-brain_map.mjs` | TBD |
| `scripts/test_k3_sim-brain_drivelog.mjs` | TBD |
| `scripts/test_k3_sim-brain_flags.mjs` | TBD |
| `scripts/test_k3_sim-brain_features.mjs` | TBD |
| `scripts/test_k3_sim-brain_guards.mjs` | TBD |

## Shared files touched

- `docs/reference/sim-diagnostics.md`: five sections appended for the new tools (the page the second-thousand batch's sim-brain area wrote; no area's row names it).
