# Inventory audit (working file, removed before the pull request)

Flagged entries that do not count, then bugs. "Double" means the entry is the same delivered thing as another.

## Group A
- 01: doubles 1, 8, 12, 13, 17, 18, 29, 33, 42, 68, 98; unreachable 67 (the caller passes `CHALLENGES`, which holds no compound drives, `ui/lab.js:1086`). Wording: 53 (city and province breakdowns never shown), 57 ("same city" cannot appear, `ui/lab.js:800` passes null).
- 02: doubles 28 (of 24), 29 (of 69), 31 (of 32).
- 03: doubles 4, 5, 29, 37, 76; unreachable 81 (`demoCacheState`), 83 (no caller passes a signal). Wording: 24 warns only on too many failures.
- Real changes already in the tree with no entry of their own, usable as replacements after checking each is new in this batch and tested: 01 (inside 75) undo after Reset progress, unreadable-storage notice, progress sync between tabs, the meter's spoken value; 01 explanation and link when a comparison is unavailable, "undated" history entries; 02 "Did not arrive within the N s limit" in the outcome cell; 03 Recording link in city cells, "No custom run has been published", Retry keeps keyboard focus after failing again.
  Reword the entry they were part of so nothing is counted twice.
- Bugs:
  - `scripts/arena_node.mjs:1114` with `--resume --check 1`, drives that failed before the checkpoint are ignored, so a run with failures can exit 0.
  - `scripts/driver_conformance.mjs:556` skips comment lines before the secret scan, so a key in a commented-out line is not reported.
  - `static/js/ui/published-replay.js:859` the paired speed difference always says km/h.
  - `static/js/demo/api.js:413` a results file that fails the page's stricter check stays cached, so Retry reuses it.
  - `static/js/demo/api.js:183` the 60 s limit covers the whole download, so a large pack on a slow connection fails; it should limit stalls instead.
  - `static/js/ui/drive-report.js:1180` after importing into an empty history, the filter and export toolbar is missing until History is reopened.

## Group B
- 07: 29 and 45 (regression checks only), 94 and 97 (unreachable), 100 (documents 1 to 92).
- 08: unreachable 20, 22, 28, 34, 35, 44, 45; doubles 5 (of 4), 15 (of 6), 26 (of 72), 51 (of 80), 65 (of 77), 70 (of 71), 83 (of 85), 84 (of 86), 99, 100; 66 (regression check only).
- 09: 86 is false as built: the clean streak is measured from when the Incidents tab notices the count. Fix it.
- 10: 85 (comments only), 88 (of 38 to 65), 91 (of 65), 96 (of 72 and 79), 100 (of 37 and 71).
- Bugs:
  - Documented console imports say `/static/js/...`, but the server serves `static/` at the root, so they 404: `docs/feature-interface.md:682`, the header comments of nine new `sim`, `brain` and `map` modules, and older text such as `docs/reference/sim-diagnostics.md:167`. Fix them all (the demo is served under `/OpenStreetDrive/`).
  - `ui/hud-extras.js` `renderPilot`: the incident rate after a trip Reset divides all incidents by the reset distance, and the clean streak vanishes until the new distance catches up.
  - `ui/hud-extras.js` `pagehide` listener writes the old odometer back after "Reset all settings" or an import.
  - `ui/prefs-backup.js:7` export and reset miss `jev-fsd-quality` (`main.js:152`).
  - `ui/loading.js:35` the offline hint is wrong for a local server.
  - `ui/hud-extras.js` changing units repeats the "Route set" announcement.
  - `render/camera-lens.js:43` the overhead view's 20 m near plane may clip towers above about 110 m; check the camera height against the tallest building and fix.

## Area 04 (as found at 9e2364fe)

I checked all 100 entries in area 04 at `9e2364fe` against the code and base `b0508ba6`, and flagged 22. I also found 16 bugs and 4 held-out problems. This is from reading code only; nothing was run. "About" marks approximate line numbers. I searched the sibling inventories by keyword only and found no duplicates there.

### Flagged entries

### The base already did it
Most of these were already in base `scripts/inspect_run.py RUN --repeat RUN2 ...` (`scripts/run_insights/repeats.py`).

| # | Reason and evidence | Sure |
|---|---|---|
| 9 | `--expected-repeats N` (base `inspect_run.py:609, 757-760`). The new option checks a minimum instead of an exact count. | High |
| 2 | Per-measure ranges existed: `repeat-flagged-decision-rate`, `repeat-red-light-violations`, `repeat-safety-brakes`, `repeat-fallback-incidents`. | High |
| 3 | `repeat-verdicts` (`changed`) and `repeat-failures` (`every_attempt`). | High |
| 11 | `--route ID` with the repeat reports shows one drive in each repeat. | Medium-high |
| 66 | Base `run_summary.mjs data/runs/` (`overviewMarkdown`) already lists driver, conditions, passes, score and suite. | Medium-high |
| 5 | `repeat-failures` gives `occurrences` and `recurring`, per route rather than per run. | Medium |
| 7 | `repeats.validate_inputs` already refuses mixed conditions or drivers. | Medium |
| 1 | `repeat-pass-rate` and `repeat-driving-score`. Only the pooled interval is new, and it is wrong (bug 1). | Medium |
| 58 | `motion-stopped-share` and `motion-moving-speed` (`motion.py:81, 98`). Only the whole-run figure is new, and it is wrong for arena reports (bug 3). | Medium |
| 4 | `repeat-driving-score` gives each route's range. Only the ranking is new. | Medium-low |

Keep 48 and 56: their command-line half existed in the base, but the page half is new.

### Duplicates within this area
- **76:** `inspect_run --breakdown` recomputes 49-52 in Python (`run_insights/breakdown.py`). Only the pass interval and cohort filter differ. Medium.
- **82:** the same search change as 81 (`routeMatches` in `static/js/bench/view-options.js`). Medium.

### The code doesn't do what the entry says
- **43:** "A measure the report did not record fails the gate" is false for arena violations (bug 2). High.
- **86:** **Copy run command** gives a broken command for runs made on the page (bug 6). Its browser check uses a Node-saved run. High.
- **13:** "Held-out routes are repeated only with it" is bypassed by `-- --seed 101` (held-out 1). High.
- **77:** "Never over a saved report" protects only its own inputs (`inspect_run.py:780-781`). `--output data/runs/other.json` overwrites another report. High.

### The named check doesn't assert the claim
The features are real; they need assertions. I'm sure the assertions are missing.
- **18, 21, 22:** `test_k3_bench-analysis_repeats.mjs` never asserts `score.paired`, `effect_size` or `rank_correlation`. Only the helper functions are tested.
- **4** (also flagged above): `widest_scores` is asserted only as empty, for held-out runs.
- **36:** the route mix and measures are never asserted, and the measures appear only in `--json`.
- **39:** no directory with several drivers is tested.

### Bugs: statistics, verdicts and exit codes
All high confidence unless marked.

1. **Pass interval too narrow:** `run_spread.mjs:161-164` counts repeats of the same routes as independent drives. Three identical Rules repeats of 12 routes give n=36. Related: `driver_margin.mjs:279-282` advises more repeats, which add nothing for a deterministic driver (medium).
2. **Arena violations read as 0:** arena reports don't save `red_lights`, `stop_signs` or `failed_to_yield`, but `run_gate.mjs:22, 59` and `run_spread.mjs:33-34, 54` count missing as 0. `run_gate --max-violations 0 arena.json` passes a run that ran red lights.
3. **Wrong stopped time:** `score_report.mjs:157, 171` sums a missing `stopped_s` as 0. Every arena report says "stopped 0%" with a wrong moving speed.
4. **Model-share gates always fail on arena reports:** `run_gate.mjs:60-61, 80-81` needs `model_decisions`, which they lack. The `driver_margin` fallback warning (entry 20) never appears for them either.
5. **`compare_runs --fail-on-score-drop` passes when it compared nothing:** `compare_runs.mjs:478-486` skips missing, stopped or unpaired drives. Trigger: two reports with different `--only` routes exit 0.
6. **Wrong map in the copied command:** `view-options.js:202` writes `--map ${config.map}`, but page runs save the pack's hash (`bench/main.js:553`), so `bench_node` says "Unknown map". The base's **Copy rerun command** has the same fault.
7. **Page-saved runs are missed by map:** for the same reason, `heldout_report.mjs:111-120` refuses a complete Kitsilano held-out run saved from the page, and `--map kitsilano` filters skip page runs.
8. **Model against Rules refused:** `driver_margin.mjs:109` and `route_difficulty.mjs:47` treat `endpoint` as a condition. Trigger: a page-saved model run compared with a Rules run.
9. **Conditions not checked:** `run_gate --no-worse-than` (`run_gate.mjs:229-237`) and `score_report --compare` (`score_report.mjs:115-117`) accept city against bare, or 12 routes against 2. A looser `--gate` or command-line threshold also replaces the reference's.
10. **`--check` passes with one report:** `run_spread.mjs:332-339` and `bench_repeat.mjs` (about 183-189). Trigger: `bench_repeat --check --max-cost` stopping after one repeat.
11. **`bench_repeat --resume` mixes studies:** it skips any complete file without checking its options (`bench_repeat.mjs:55-63, 82`). An old `bare` repeat plus new `city` options drives, and pays for, the rest before failing. A saved `--limit 2` run also counts as complete.
12. **A low score aborts a repeat study:** `bench_repeat.mjs:23` doesn't reserve `--min-score`, `--max-failures` or `--max-minutes`. A repeat below `--min-score` ends the study with status 2.
13. **Trends mix different runs:** `run_trend.mjs:39` groups by route count, not route IDs, and ignores `suite_version`. `--only s1-1` then `--only s1-2` can report a false regression.

### Bugs: page and smaller
14. **Swap with compared** (`bench/main.js:135-141`) loses the comparison when a run opened by link is too old to be in the list. High.
15. **Use these settings** (`bench/main.js:113-133`) never calls `showCostEstimate`, so the cost estimate (entry 96) stays stale. High.
16. `bench_node.mjs:845-849` prints "NaN times real time" if a run stops before its first route. Medium-high, minor.

### Held-out routes
1. **Free repeats:** `bench_repeat.mjs:72` looks only for `--heldout`, so `-- --seed 101` (or 102, 103) repeats held-out routes without restriction. With `--resume`, 2 to 20 reruns are allowed, and `--until-varied` works on them. `--heldout 0` is wrongly refused. High.
2. **Single held-out routes:** `bench_node --heldout 1 --match 's101-2'`, or `--order` with `--limit 1`, drives one held-out route. The base already allowed this through `--only`; the new options add more ways in. High.
3. **Per-route scores shown:** `bench_node.mjs:882-887` hides the breakdown only for `--heldout 1`. `--seed 101 --score-breakdown` prints it. High.
4. **New per-route diagnosis of held-out runs:** `/bench` (loss tooltips, `weakest:` search, `n`/`p` keys) and `run_table.mjs --with-score-parts` show it, while the new reports hide it. **Use these settings** also stays enabled for a held-out run (`bench/main.js:1121`) and ticks the held-out box. High on the code; how serious it is depends on your policy.

### No problem found
- Default result shapes, seeded behaviour and saved-run formats are unchanged.
- The Wilson, Fisher, sign-test, bootstrap, Spearman and sample-size formulas in `static/js/bench/stats.js` look correct.
