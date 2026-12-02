# Offline driving evidence workflows

These workflows use saved files to investigate benchmark changes, compare recorded decisions,
inspect repeat-study verdicts and review practice attempts.

| Workflow | Independent improvements | Verified coverage |
| --- | ---: | --- |
| [Benchmark history](benchmark-history.md) | 10 | 101 committed reports, 23 with usable fingerprints in 19 comparable cohorts |
| [Timed replay review and capture](decision-sequence.md) | 11 | 4 captures, 3,312 frames, 115 choice markers, 23 events and an authored-clock offset case |
| [Repeat-study verdicts](repeat-study.md) | 7 | 62 authored drives in repeat fixtures and 62 in single-run publications |
| [Practice review](practice-review.md) | 18 | 62 authored setups and 248 guarded publication comparisons |
| [Submission review](submission-review.md) | 7 | A real local-agent recording, 210 decisions replayed and the recorded failure reproduced |
| [Map evidence](map-audit.md) | 9 | 12 maps, 6,960 directed edges and 7,234 feature footprints |
| [Scenario readiness](scenario-readiness.md) | 16 | 63 recipes across 11 maps, including archived single-scenario pilots |
| [Practice portfolio](practice-portfolio.md) | 13 | 63 authored report shapes and a native backup round trip |
| [Warm Boat checkout sync](../../reference/development.md#boat-checks) | 1 | First synchronization, subsequent delta and rejection of a mismatched index |
| [Route diagnostics](route-diagnostics.md) | 10 | Three saved plan alternatives for a bundled Toronto trip, plus controlled failure cases |
| [Node check history](check-history.md) | 11 | Two genuine reports compared and a focused selection rerun |
| [Paired replay review](replay-comparison-ui.md) | 4 | One pair with 2,364 sampled frames, six disagreement intervals and nine events |
| [Demo manifest](demo-manifest.md) | 6 | A 435-file build verified with a standalone script and a 437-file ZIP checked without extraction |
| [Practice backup merge](practice-backups.md) | 6 | Challenge and road-test backups imported by the browser's validator |
| [Published answer comparison](published-decision-ui.md) | 5 | 372 publication pairs across 62 setups and 6,875 generated comparison rows |
| [Scenario admission evidence](admission-evidence.md) | 12 | A saved 2-route Ottawa city report and controlled parity, snapshot and storage checks |
| [Benchmark trace incident review](trace-incident.md) | 11 | A tuned 5,218-tick trace with 55 captured traffic actors |
| [Drive Lab backup preview](backup-preview-ui.md) | 4 | Both native collections and five drive records across all four change outcomes |
| Total | 161 | |

## Benchmark history

1. Inventory the committed archive by comparable report cohorts.
2. Pin the archive to a Git revision and read the committed report bytes.
3. Explain excluded reports, context mismatches and copies of the reference.
4. Identify reports and reference content by digest and show their claimed source revisions.
5. Match a whole report to its historical observations using the route and map fingerprints,
   runtime, drive conditions and suite membership.
6. Track per-drive changes and the saved time, distance, margins and interventions across matches.
7. Count per-drive passed and failed observations with the frequency of each failure reason.
8. Identify verdict regressions and recoveries against the most recent matching archive report.
9. Fail an automated check for a regression and use a distinct exit status when no comparison is
   possible.
10. Identify which map components changed between otherwise related reports.

`scripts/test_bench_history.mjs` exercises the committed Edmonton city cohort, exact references,
changed and unchanged routes, unmatched fingerprints, a synthetic failure and held-out exclusion.

## Timed replay review

1. Read the retained choices and events as a chronological record.
2. Compare two captures on a shared clock when the challenge, suite and initial route match.
3. Identify the first observable manoeuvre or motion disagreement.
4. Measure matched, differing and unknown choice time with differences by field.
5. Count retained flags by reason.
6. Measure recorded motion dwell and the longest retained stop-choice span.
7. Investigate an event with its previous and next retained choices.
8. Inspect movement at an exact replay time with the age of the nearest preceding sample.
9. Detect gaps in the captured movement samples.
10. Summarize sampled distance and peak speed for each capture.
11. Export playable browser captures when an authored signal phase advances the simulation clock
    before the first recorded frame.

`scripts/test_review_decision_sequence.mjs` exercises the four archived captures and checks the
two Ottawa flagger recordings against each other.

## Repeat-study verdicts

1. Summarize per-drive repeat verdicts and recurring failure reasons.
2. Count each possible cross-driver verdict pairing and show when its direction reverses.
3. Keep flagged choices, audited counters, safety braking and fallbacks separate per observation.
4. Link observations to the repeat timestamp and recording content digest.
5. Inspect individual authored drives from an otherwise matched complete study.
6. Check saved Arena report measurements against the corresponding Arena tape fields.
7. Reconcile the manifest cost of a standalone tape with the sum of its recorded drives.

`scripts/test_arena_evidence.mjs` and `scripts/test_repeat_preflight.mjs` exercise the complete
authored set, published observations and inconsistent study files.

## Practice review

1. Merge single Drive Report exports and multi-attempt Drive History exports.
2. Reconcile overlapping files and reject conflicting reports for the same recording.
3. Explain practice eligibility and the fields that differ from the authored setup.
4. Group personal attempts by exact map and drive setup.
5. Apply benchmark audit verdicts to eligible attempts.
6. Apply road-test examiner verdicts separately from the benchmark.
7. Identify first-pass milestones for each eligible cohort.
8. Compare to a strictly earlier matching personal attempt.
9. Identify audit failures introduced or resolved since that attempt.
10. Summarize recurring audit failures across attempts.
11. Retain the timestamp and distance context of each incident.
12. Count attempts that contain each type of retained incident.
13. Match eligible attempts to guarded driver publications.
14. Show the availability and provenance of each published comparison.
15. Compare elapsed time and distinguish differences in arrival status.
16. Compare measured counts of audited incidents.
17. Compare scores using compatible and complete corridor measurements.
18. Restrict the review to selected drives or published drivers.

`scripts/test_practice_review.mjs` exercises native export shapes and all 62 authored setups
against the published guarded baselines. It verifies that missing measurements stay unavailable.

## Submission review

1. Check portable and published submission bundles offline before starting the simulator.
2. Preflight a loose report and tape before packing either into a submission.
3. Check the selected checkout, Node release and V8 build, with an automation exit status.
4. Explain claims about frozen suites and reject a declaration that the inputs cannot support.
5. Inspect saved results and recorded decision outcome counts for a selected drive.
6. Validate source and artifacts before checked packing writes a file.
7. Reject an incompatible checkout before actual verification contacts the server.

`scripts/test_submission_preflight.mjs` exercises portable and published files, checkout and runtime
mismatches, failed drives, and invalid claims. A local driver recorded the Door zone challenge and
verified it offline on its declared clean checkout.

## Map evidence

1. Inventory the geometry eligibility of local turns across the prepared directed edges.
2. Check movement eligibility at a local clock and show the applicable restriction IDs.
3. Measure each mutually reachable group of directed edges.
4. Check reachability in both directions between outlying edges and the largest group.
5. Identify approaches with missing entry or exit movements.
6. Compare two clocks and list movements whose eligibility changes.
7. Measure feature coverage with overlapping directed span lengths counted once per feature.
8. Search for places where two mapped features overlap or fall within a chosen station distance.
9. Inspect an edge with its geometry, controls, feature stations and possible outgoing turns.

`tests/test_audit_map_evidence.py` checks the bundled maps, overnight restrictions, one-way
reachability, staged input errors and an actual signal and transit stop pair.

## Scenario readiness

1. Capture selected or full authored scenario rosters with bundled map metadata.
2. Surface recipe errors while continuing to inspect the remaining roster.
3. Check that a recipe builds reproducibly on the same map data.
4. Check initial start, goal, route and traffic seed invariants.
5. Fingerprint the geometry the recipe builds.
6. Show scripted actor and parking placement inputs.
7. Trace the map layers accessed during construction.
8. Report enabled feature options and the associated audit contracts.
9. Identify recipe modules, setup hooks and module changes.
10. Inspect related lessons and detect exact text reuse.
11. Reconcile current map, seed and authored version against each frozen suite.
12. Reconcile guarded and open archived setups and identify unknown legacy fields.
13. Compare saved captures field by field.
14. Distinguish changes to a full roster from omissions in a partial capture.
15. Detect version regressions and authored changes that still carry the same version.
16. Identify changes isolated to map identity for separate review.

`scripts/test_scenario_readiness.mjs` checks all authored recipes, then edits a capture to verify
how setup changes, missing evidence and code-only changes are reported.

## Practice portfolio

1. Turn a native Drive Report or Drive History export into a shareable practice summary.
2. Select eligible practice for the portfolio using the app's practice rules.
3. Keep private report fields out of the share artifact using an allowlist.
4. Preserve day order with day numbers in the default output.
5. Scope a portfolio to selected authored drives or dates.
6. Include calendar months when explicitly requested.
7. Include coaching and examiner grades when explicitly requested.
8. Track an eligible attempt target.
9. Track a distinct practice-day target.
10. Track a clean benchmark drive target.
11. Track a road-test examiner pass target.
12. Record the attempt or day reaching a goal as a milestone.
13. Rebuild a native private progress backup using the app's progress semantics.

`scripts/test_practice_portfolio.mjs` checks private fields, progress targets and the native import
format. The backup format retains timestamps and is intended for the driver's own import.

## Warm Boat checkout sync

The first check sends a verified delta from the warm checkout when its index tree is known to
local Git. The observed first synchronization transferred 1,171 changed paths in 14 seconds.
A second run applied a one-file delta. A deliberately altered sandbox index triggered the existing
full transfer and restored the tracked `CLAUDE.md` and its contents before running the command.

## Route diagnostics

1. Inspect a manually specified route offline using projected or geographic coordinates and record
   the projected request and map sources.
2. Explain the heading-aware start snap, closest snap and nearby directed edges.
3. Explain the available destination candidates, including when the start could not be snapped.
4. Measure the displacement from each chosen snap to the routed lane and point.
5. Inspect turn and raw lane-end geometry at each join.
6. Measure the sampled route geometry and export the polyline.
7. Run the four combinations of closures and ordinary turn restrictions.
8. Attribute blocked route transitions to specific edge and rule IDs.
9. Measure route length changes and list the ordered parts of the route that differ.
10. Compare the same request and closures across two local clocks.

`tests/test_diagnose_route.py` checks direct router parity on a Toronto trip, including a closure
and a separately controlled timed restriction.

## Node check history

1. Record Node, V8, platform and architecture in new check reports.
2. Distinguish absent checks from skipped checks in selection coverage.
3. Match portable check paths to compatible older reports that stored an absolute path.
4. Classify the cause of a failed or interrupted check.
5. Report changed causes when a check still has the same overall verdict.
6. Filter the report to selected failure causes.
7. Filter baseline verdict transitions, including checks absent from the current report.
8. Compare passing durations across matched runtime, timeout and worker contexts and report missing
   timing coverage.
9. Rank and filter passing checks by slowdown in matched contexts.
10. Export a versioned focused selection that the Node runner executes, including selected passes.
11. Prevent focused and rerun output from replacing a selected test file.

`scripts/test_check_report.mjs` and `scripts/test_node_checks.mjs` check the timing context, failure
classification and selection artifacts. A focused Boat rerun executed only the exported test.

## Paired replay review

1. Show how much shared capture time has matching, different or missing decision evidence.
2. Seek recorded disagreement intervals and show which choice fields differ at the cursor.
3. Seek either driver's recorded events from one ordered picker.
4. Compare speed and cumulative sampled distance at the cursor, including a finished replay.

The paired replay Chromium check exercises the Ottawa comparison on desktop and mobile, including
keyboard controls. `scripts/test_5k_arena-ui_replay.mjs` checks the comparison timeline and markers.

## Demo manifest

1. Export a deterministic file inventory with SHA-256 digests and sizes.
2. Check a transferred package against its detached inventory without a source checkout.
3. Compare two saved manifests with added, removed and changed file diagnostics and an optional
   check exit status.
4. Quantify per-file and total changes to the download's size.
5. Reject symbolic links, non-regular files and conflicting asset names during inventory or
   verification.
6. Verify ZIP packages and wrapped archive roots without extracting them.

`tests/test_demo_manifest.py` checks a copied package, a changed file with the same byte count,
missing and extra files, and invalid entries. A standalone copy of the tool verified a built demo.

## Practice backup merge

1. Validate exported progress with the browser's own import rules.
2. Combine disjoint challenge and road-test records across backups.
3. Deduplicate identical aggregate records without adding attempt counts.
4. Show each differing record together with its source backups.
5. Choose a specific source for each conflict, including different authored versions.
6. Write a separate importable backup after every conflict is resolved and preserve the inputs.

`scripts/test_merge_practice_backups.mjs` exercises overlapping histories, conflicting versions,
the native backup round trip, and the command's output protection.

## Published answer comparison

1. Compare two publications on a matching authored drive with verdicts and source provenance.
2. Rank changes in recognized answer shares in the selected comparison direction.
3. Compare the share of replies containing each recognized question answer.
4. Compare recorded call dispositions for replies, timeouts, cancellations and errors.
5. Reverse or share the comparison and restore the selected drive and measure from its link.

The focused Node check exercises all four publications. Chromium verifies the matching choices,
shared URL state and existing single-summary selection on desktop and mobile.

## Scenario admission evidence

1. Collect saved admission evidence while distinguishing missing, invalid and unconfirmed inputs.
2. Check the candidate's membership in before and after setup captures.
3. Bind saved parity outputs to the declared clean setup revisions and runtime.
4. Verify complete paired bare runs and their saved route fingerprints.
5. Compare every existing standard challenge and road-test result in the paired Arena runs.
6. Validate a complete passing city report.
7. Report city feature exclusions and the availability of audit measurements for the candidate.
8. Check a saved model snapshot offline and measure each question's instruction length.
9. Reconcile a saved live result with the matching snapshot digest.
10. Check measured decision input tokens and report when usage was not recorded.
11. Require matched, traced, passing Rules and Cautious runs for the storage measurement.
12. Measure the saved payload and the fallback store's actual retention for two entries.

`scripts/test_admission_evidence.mjs` checks all evidence classes and confirms a passing archived
city report alone does not demonstrate coverage for a candidate. The tool reads existing model
evidence and leaves manual admission decisions visible.

## Benchmark trace incident review

1. Inspect a timed capture at an absolute simulation tick with the recording provenance.
2. Jump to the strongest measured sample in a selected episode.
3. Identify changes to the latest applied choice, headlights or motion.
4. Identify jumps and resets in the decision counter.
5. Identify intervals with and without recorded decision evidence.
6. Find sustained decreases in sampled vehicle speed.
7. Find standstill intervals.
8. Find episodes of nearby captured traffic by sampled positions.
9. Display the presence and absence intervals for a captured actor.
10. Track one traffic actor with its ego-relative position and rate of approach.
11. Sample the displayed window at a chosen stride while keeping its bounds and anchor.

The focused check covers synthetic episodes and invalid inputs. A Rules capture on the tuned
Kitsilano `s1-1` passed at 86.9 seconds and gave 71 choice changes, seven braking episodes,
three standstill episodes and one proximity episode. Its first braking peak was at tick 667.

## Drive Lab backup preview

1. Show how many records the imported file will add, replace, remove or leave as they are in each
   native progress collection.
2. Inspect the changed fields and before-and-after values for each drive.
3. Identify unreadable or normalized saved data that the import will replace.
4. Refresh the preview when another writer changes saved progress before or during consent.

The practice library checks cover the preview and protection against overwriting concurrent state.
Chromium exercised file parsing, keyboard navigation, the mobile layout, cancellation and consent.

## Second batch

| Workflow | Independent improvements | Verified coverage |
| --- | ---: | --- |
| [Suite evolution](suite-evolution.md) | 8 | Two frozen definitions, 130 archived artifacts and 260 compatibility entries |
| [Browser practice goals](practice-goals-ui.md) | 8 | 63 authored drives and a real finished-drive report |
| [Explorer route plans](explorer-route-plans.md) | 5 | Four Toronto plans across the local app and the built demo |
| [Saved route trips](route-trip.md) | 10 | Two Toronto legs, four saved alternatives and two comparable plans |
| [Map pack evolution](map-pack-evolution.md) | 8 | 12 historical maps and 6,960 retained directed edges |
| Batch total | 39 | |
| Cumulative total | 200 | |
