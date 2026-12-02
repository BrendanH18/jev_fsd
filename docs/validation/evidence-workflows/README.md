# Offline driving evidence workflows

These workflows use saved files to investigate benchmark changes, compare recorded decisions,
inspect repeat-study verdicts and review practice attempts.

| Workflow | Independent improvements | Verified coverage |
| --- | ---: | --- |
| [Benchmark history](benchmark-history.md) | 9 | 101 committed reports, 23 with usable fingerprints in 19 comparable cohorts |
| [Timed replay review](decision-sequence.md) | 10 | 4 captures, 3,312 frames, 115 choice markers and 23 events |
| [Repeat-study verdicts](repeat-study.md) | 7 | 62 authored drives in repeat fixtures and 62 in single-run publications |
| [Practice review](practice-review.md) | 18 | 62 authored setups and 248 guarded publication comparisons |
| Total | 44 | |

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
12. Count earlier attempts that contain each type of retained incident.
13. Match eligible attempts to guarded driver publications.
14. Show the availability and provenance of each published comparison.
15. Compare elapsed time and distinguish differences in arrival status.
16. Compare measured counts of audited incidents.
17. Compare scores using compatible and complete corridor measurements.
18. Restrict the review to selected drives or published drivers.

`scripts/test_practice_review.mjs` exercises native export shapes and all 62 authored setups
against the published guarded baselines. It verifies that missing measurements stay unavailable.
