# Benchmark, results, submissions and analysis

This area makes saved runs easier to compare, summarise and act on without driving them again, and it changes no seeded result. A new offline comparison (`scripts/compare_runs.mjs`) checks two saved benchmark or arena reports, or two directories of them, drive by drive on every field except timings and provenance. It is the before-and-after check this batch's comparison table came from. The run summaries the Node runners append to a CI job now give scores, totals, feature counters, open-track checks, parking, per-map passes, model decisions and cost, and the lowest-scoring passes. The same summary and the /bench page's columns are shared modules (`static/js/bench/report.js`, `static/js/bench/columns.js`), so the page's Markdown export, `scripts/run_summary.mjs` and `scripts/run_table.mjs` say the same thing as the runners. Both runners can rerun only what a saved run failed (never held-out routes), stop at the first failure, estimate the time left and list their selections as Markdown. The /bench page gains a per-route comparison column, failure-reason buttons, search comparisons, a view kept in the address and more exports. The soak summary compares one week with the last, and the published-row listing filters by track, map and date. New guards check that every committed run and arena report is read by the offline tools and that the newest runs' verdicts and summaries recompute from their saved drives.

1. `scripts/compare_runs.mjs BEFORE AFTER` compares two saved benchmark reports route by route on every field a drive measured, its verdict included. It leaves out the timings (`wall_ms`, model latencies), the run provenance (manifest, saved name and time, the engine's version, start and completion marks) and the suite labels. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
2. `compare_runs.mjs` compares two arena reports (`arena_node.mjs --json`) drive by drive by challenge, with the driver, set, track and runtime as the conditions. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
3. `compare_runs.mjs BEFORE_DIR AFTER_DIR` pairs two directories' reports by file name, compares each pair and lists the reports found on one side only. Validated by: `scripts/test_k2_bench-results_compare.mjs` and the Boat before-and-after table below.
4. `compare_runs.mjs` refuses with status 2 to compare runs made under other conditions (driver, map, seed, weather, preset, track, held-out policy, runtime and the rest) unless `--any-conditions` is given. It also refuses a benchmark report paired with an arena report and an unreadable report. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
5. `compare_runs.mjs` compares the two runs' saved summaries field by field, besides their drives. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
6. `compare_runs.mjs` lists the drives whose verdict moved, as newly failing and newly passing, apart from the field-by-field differences. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
7. `compare_runs.mjs --markdown` prints one table row per compared pair (drives, identical, passes before and after, what differs), then each changed pair's moved drives with their first differences. Validated by: `scripts/test_k2_bench-results_compare.mjs` and the table below.
8. `compare_runs.mjs --json FILE` keeps the whole comparison as `jev-run-comparison/1`. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
9. `compare_runs.mjs --check` exits 1 when any pair differs or a report has no namesake, and 0 when every pair is identical. Validated by: `scripts/test_k2_bench-results_compare.mjs` and the Boat comparison (`--check` exit 0).
10. `compare_runs.mjs --ignore field,field` leaves more drive fields out of the comparison. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
11. `compare_runs.mjs --fields pass,failures` compares only the named fields, for a verdicts-only check. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
12. `compare_runs.mjs --only id,id` compares only the named routes or drives. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
13. `compare_runs.mjs --limit N` sets how many differences are listed per drive (12 by default). Validated by: `scripts/test_k2_bench-results_compare.mjs`.
14. `compare_runs.mjs --summary FILE` appends the comparison table to a job summary. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
15. `compare_runs.mjs` reports the two runs' engines, suite labels and total wall time beside the comparison, never as part of it. For a held-out run, it says to report the results apart and never debug against them. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
16. When `bench_node.mjs --baseline newest` finds no matching committed run, its message names the nearest one and the conditions it differs in (`nearestBaseline`), so a missing baseline is told apart from a mistyped option. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
17. The baseline comparison names the routes whose verdict moved (`newly_failing`, `newly_passing`), and `bench_node.mjs`'s baseline line and run summary list them. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
18. `node scripts/bench_baseline.mjs RUN.json [--check]` compares a saved report offline with the newest committed run under its conditions, as `--baseline newest` would after driving it. Validated by: `scripts/test_k2_bench-results_compare.mjs`.
19. Run summaries give the display scores over the run (progress, pace, comfort, margin and time lost per km). Validated by: `scripts/test_k2_bench-results_reports.mjs`.
20. Run summaries give the distance driven, the collisions (and how many were at fault) and the violations per kilometre. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
21. Run summaries list the registered features' audit counters that are above zero, with how many drives they came from, read from the feature registry rather than a fixed list. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
22. Open-track run summaries count the flagged choices by road-rule check. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
23. Run summaries of parking runs give the parked, no-space and not-parked counts. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
24. Arena run summaries over several maps give the passes on each map. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
25. Model drivers' run summaries say who decided (model, local and fallback shares, with the partial answers). Validated by: `scripts/test_k2_bench-results_reports.mjs`.
26. Model drivers' run summaries give the run's cost with its calls and tokens. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
27. Run summaries list the five lowest-scoring passes with their pace, comfort and margin, which is the first place to look for a regression that has not yet failed. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
28. A simulation error in a run summary's table is cut to 200 characters, so a stack trace cannot swamp the job summary. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
29. Benchmark summary conditions name a non-default traffic count and the realtime clock. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
30. Arena summary conditions name the filters that chose the drives (`--map`, `--region`, `--weather`, `--hazard`, `--difficulty`, `--parking-only`, `--only-failed`). Validated by: a Boat run of `arena_node.mjs --hazard door --limit 2 --summary` (conditions `all · guarded track · hazard door · partial selection`) and `scripts/test_k2_bench-results_runners.mjs`.
31. `node scripts/run_summary.mjs REPORT` prints a saved benchmark or arena report's Markdown summary offline, as its runner would have written it. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
32. `run_summary.mjs` with several reports opens with an overview table of each report's driver, conditions, passes, score and suite. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
33. `run_summary.mjs` takes a directory and summarises the reports in it by file name. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
34. `run_summary.mjs --output FILE` appends to a job summary instead of printing, and an unreadable report is named and fails the run. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
35. A held-out report summarised offline is titled as held out and says to report it apart. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
36. `node scripts/run_table.mjs REPORT` prints a saved report's per-route table with the /bench page's columns, from the module the page now shares (`static/js/bench/columns.js`). Validated by: `scripts/test_k2_bench-results_reports.mjs`.
37. `run_table.mjs --format csv|tsv|json` prints the table for a spreadsheet, a shell pipeline or a script. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
38. `run_table.mjs --columns a,b` prints only the chosen columns and names the available ones when one is unknown. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
39. `run_table.mjs --sort column[:desc]` sorts by any column, keeping suite order for ties and missing values last. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
40. `run_table.mjs --failures` prints only the failed routes or drives. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
41. `run_table.mjs --find QUERY` filters with the /bench page's search, comparisons included. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
42. `run_table.mjs --compare OTHER.json` adds each route's verdict in another saved report and its score change. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
43. `run_table.mjs --top N` keeps the first rows after sorting. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
44. `bench_node.mjs --only-failed RUN.json` reruns only the routes a saved run failed, after checking that the run was made under the same conditions so its IDs name the same routes, and its summary names the source report. Validated by: `scripts/test_k2_bench-results_compare.mjs` (`rerun_selection.mjs`), `scripts/test_k2_bench-results_runners.mjs` and a Boat run against a report failing `s1-3` (drove only `s1-3`, summary line `Rerunning the routes fake-failed.json failed`, identical to the base run's `s1-3`).
45. `--only-failed` refuses held-out routes, both with `--heldout 1` and for a held-out report, so they are never rerun to debug them. Validated by: `scripts/test_k2_bench-results_runners.mjs`.
46. `bench_node.mjs --fail-fast` stops after the first failed route. The report keeps the drives so far, is marked stopped and labelled custom, as a budget stop is. Validated by: `scripts/test_k2_bench-results_runners.mjs` (option checks), a Boat run with `--fail-fast` over passing drives (not stopped), and review of the stop path, which reuses the budget stop's.
47. `bench_node.mjs --progress` lines give the routes finished, the time elapsed and an estimate of the time left. Validated by: `scripts/test_k2_bench-results_view.mjs` (`progressText`) and a Boat run (`[1/1] Starting s1-3 · 0 of 1 done · 0 s elapsed`).
48. `bench_node.mjs --list --list-format markdown` prints the planned routes and their tags as a Markdown table. Validated by: `scripts/test_k2_bench-results_runners.mjs` (option checks) and `scripts/test_k2_bench-results_reports.mjs` (`markdownTable`).
49. `arena_node.mjs --only-failed RUN.json` reruns only the drives a saved arena report failed, in set order. It refuses a report from another set, track or driver, or of another kind. Validated by: `scripts/test_k2_bench-results_runners.mjs`.
50. `arena_node.mjs --fail-fast` stops after the first failed drive and marks the report stopped. Validated by: `scripts/test_k2_bench-results_runners.mjs` (option checks).
51. `arena_node.mjs --progress` lines give the drives finished, the time elapsed and an estimate of the time left. Validated by: `scripts/test_k2_bench-results_view.mjs` (`progressText`) and a Boat run (`[1/1] Starting door-zone on kitsilano · 0 of 1 done`).
52. `arena_node.mjs --list --list-format markdown` prints the selected drives and their map, region, weather, hazard, difficulty and parking as a Markdown table, with seed, time, version and limit under `--details`. Validated by: `scripts/test_k2_bench-results_runners.mjs`.
53. The /bench page names the shown run's conditions above the cards: map, driver, preset, weather, seed, routes, traffic, track, options, suite and engine. Validated by: `scripts/test_k2_bench-results_view.mjs` and `scripts/test_k2_bench_results_browser.py`.
54. The /bench page shows a held-out notice when the shown run is a held-out suite. Validated by: `tests/test_k2_bench_results_markup.py` and `scripts/test_k2_bench_results_browser.py`.
55. The /bench page lists the failure reasons with their counts as buttons that find their routes. Validated by: `scripts/test_k2_bench_results_browser.py`.
56. With a matching compared run, a "vs compared" column gives each route's verdict there when it moved ("was PASS"). Validated by: `scripts/test_k2_bench-results_view.mjs` (`routeChanges`) and `scripts/test_k2_bench_results_browser.py`.
57. The same column gives each route's score change against the compared run and sorts by it. Validated by: `scripts/test_k2_bench-results_view.mjs` and `scripts/test_k2_bench_results_browser.py`.
58. **Changed from compared run** keeps only the routes whose verdict or score moved. Validated by: `scripts/test_k2_bench_results_browser.py`.
59. The route search accepts comparisons on route tags, measurements and display scores (`score<50`, `length>800`, `signals>=2`, `ttc<2`). Validated by: `scripts/test_k2_bench-results_view.mjs` and `scripts/test_k2_bench_results_browser.py`.
60. The route search excludes routes with a word that starts with a minus sign (`-collision`). Validated by: `scripts/test_k2_bench-results_view.mjs` and `scripts/test_k2_bench_results_browser.py`.
61. On /bench, `/` focuses the route search and Escape clears it. Validated by: `scripts/test_k2_bench_results_browser.py`.
62. The page keeps the search, filters and sort in the address hash, so a reload or a shared link shows the same rows. Validated by: `scripts/test_k2_bench_results_browser.py`.
63. **Newest matching run** picks the newest saved run made under the shown run's conditions as the comparison. Validated by: `scripts/test_k2_bench_results_browser.py`.
64. **Export Markdown** downloads the run's summary as the Node runners write it, from the shared `static/js/bench/report.js`. When a run is compared, it names the routes whose verdict moved. Validated by: `scripts/test_k2_bench_results_browser.py` and `scripts/test_k2_bench-results_reports.mjs`.
65. **Copy rerun command** copies the `bench_node.mjs` command that reruns the visible failed routes under the run's conditions. It is disabled for a held-out run. Validated by: `scripts/test_k2_bench-results_view.mjs` (`rerunCommand`) and `scripts/test_k2_bench_results_browser.py`.
66. The page says how many routes the table shows of the suite, and how many of those were driven. Validated by: `scripts/test_k2_bench_results_browser.py`.
67. While a benchmark runs on the page, the status line gives the routes finished, the time elapsed and an estimate of the time left. Validated by: `scripts/test_k2_bench-results_view.mjs` (`progressText`, shared with the runners).
68. A route's score cell explains the score in its tooltip: progress, pace, comfort, margin and time lost, and each part of comfort and margin. Validated by: `scripts/test_k2_bench-results_view.mjs` (`scorePartsText`) and `scripts/test_k2_bench_results_browser.py`.
69. The page's CSV export adds the route tags, progress and pace beside the table's columns. Validated by: `scripts/test_k2_bench-results_view.mjs` (`csvTable`) and `scripts/test_k2_bench_results_browser.py`.
70. With a compared run, the CSV export adds each route's verdict there, whether it moved and its score change. Validated by: `scripts/test_k2_bench_results_browser.py`.
71. With a comparable run, the comparison note says how many routes are newly failing and newly passing. Validated by: `scripts/test_k2_bench_results_browser.py`.
72. A summary card's change shows the compared run's own value on hover. Validated by: `scripts/test_k2_bench_results_browser.py`.
73. The page's JSON export keeps a saved run's name and time. Validated by: `scripts/test_k2_bench_results_browser.py`.
74. Benchmark download names include the excluded features and a non-default traffic count, so two such runs no longer share a file name. Validated by: `scripts/test_k2_bench-results_view.mjs`.
75. `scoresText` shows a dash for an unmeasured score part instead of "null" or a 0% progress. Validated by: `scripts/test_k2_bench-results_view.mjs`.
76. `comfortParts`, `marginParts` and `scorePartsText` (`bench/scores.js`) expose the parts of comfort and margin, giving exactly the same scores as before (`SCORES_VERSION` unchanged). Validated by: `scripts/test_k2_bench-results_view.mjs` and `scripts/test_scores.mjs`.
77. `soak_summary.py --compare LAST.json THIS.json` compares two weekly soak summaries. It lists the legs that started or stopped failing, were added or were dropped, and the failure reasons, categories and coverage that moved. Validated by: `tests/test_k2_bench_results_soak.py`.
78. The comparison follows each leg's failing routes, so a route that fails for another reason stays the same failing route and only new or fixed routes are listed. Validated by: `tests/test_k2_bench_results_soak.py`.
79. `soak_summary.py ARTIFACTS --previous LAST.json` adds a "Since the previous soak" section to the weekly summary. An unreadable previous summary gives a warning, not a failure, as the soak is report-only. Validated by: `tests/test_k2_bench_results_soak.py`.
80. `soak_summary.py --compare … --comparison-json FILE` keeps the comparison as `jev-soak-comparison/1`. Validated by: `tests/test_k2_bench_results_soak.py`.
81. `build_results.py --list --track open|guarded` lists one track's published rows. Validated by: `tests/test_k2_bench_results_listing.py`.
82. `build_results.py --list --map ID` lists one map's published rows. Validated by: `tests/test_k2_bench_results_listing.py`.
83. `build_results.py --list --since YYYY-MM-DD` lists the rows published on or after a day and refuses a date that is not a calendar day. Validated by: `tests/test_k2_bench_results_listing.py`.
84. `build_results.py --list --markdown` prints the published rows as a Markdown table, without writing `data/results.json` or the README. Validated by: `tests/test_k2_bench_results_listing.py` and `tests/test_500_tooling_results.py`.
85. `canonical_suite.mjs --markdown` prints a table of each report's declared and eligible suite, whether it qualifies and its first issues. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
86. `run_manifest.mjs` checks several reports or tapes at once, keyed by path. It lists an unreadable one with its error, and `--check` fails unless every artifact replays on this checkout. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
87. `run_manifest.mjs --markdown` prints each artifact's driver, suite, commit and engine, whether it replays here and what to change first. Validated by: `scripts/test_k2_bench-results_reports.mjs`.
88. The hard city slice's Markdown table now escapes Markdown syntax in its cells with the shared escaper, as the run summaries do, and cuts simulation errors to 200 characters. Validated by: `scripts/test_k2_bench-results_reports.mjs`, `scripts/test_5k_bench_hard_city.mjs` and `scripts/test_500_tooling_tools.mjs`.
89. A guard reads every committed benchmark run and published arena report with the offline tools: its summary, its table and a comparison with itself, which must be identical. Validated by: `scripts/test_k2_bench-results_saved.mjs`.
90. A guard recomputes the verdict of every drive in the newest committed runs with `failures()`, so a change to the pass rules shows against saved results. Validated by: `scripts/test_k2_bench-results_saved.mjs`.
91. A guard recomputes the newest committed runs' saved summaries with `aggregate()`, so a change to a summary field shows before it reaches a saved run. Validated by: `scripts/test_k2_bench-results_saved.mjs`.
92. A guard requires every saved drive's display scores to be finite and in range. Validated by: `scripts/test_k2_bench-results_saved.mjs`.
93. A guard requires that no committed tuned run carries a held-out route. Validated by: `scripts/test_k2_bench-results_saved.mjs`.
94. A markup check pins the /bench page's new controls, their help text, and the page script's wiring for each one. Validated by: `tests/test_k2_bench_results_markup.py`.
95. A Playwright check drives the /bench page's additions against two committed runs, with nothing driven. Validated by: `scripts/test_k2_bench_results_browser.py` on Boat.
96. A docs check requires the benchmark reference to document every option of the offline comparison, summary and table tools, and the runners' new rerun options. Validated by: `tests/test_k2_bench_results_docs.py`.
97. The benchmark reference documents the before-and-after procedure with `compare_runs.mjs`, the offline summaries and tables, the rerun options, the page's additions and the soak comparison. Validated by: `tests/test_doc_links.py` and `tests/test_k2_bench_results_docs.py`.
98. The driver guide (`docs/agents.md`) shows driver authors how to rerun only their failed drives, stop at the first failure, summarise a saved report and compare two runs. Validated by: `tests/test_k2_bench_results_docs.py`.
99. The driver guide now says the checks need Node 22, as CI uses, instead of "Node 22 or newer": Node 24 rejects the `--experimental-default-type` flag. Validated by: `tests/test_k2_bench_results_docs.py`.
100. The driver guide's arena browser command pins the Playwright release CI uses (`playwright==1.65.2`). Validated by: `tests/test_k2_bench_results_docs.py`.

## Before-and-after comparison

On one xlarge Boat sandbox under Node 22.23.5, the base commit `c69d21fe` and this branch each started their own server (`PYTHONHASHSEED=0`) and drove the Kitsilano seed-1 Rules suites (`bench_node.mjs`, dry, `bare` and `city`) and all 62 challenge and road-test drives with Rules and with the cautious agent (`arena_node.mjs --set all`). `scripts/compare_runs.mjs --markdown --check before/ after/` then compared every field except timings and run provenance, and exited 0:

| Run | Kind | Driven | Identical | Passed before → after | Result |
|---|---|---:|---:|---|---|
| arena-cautious.json | arena | 62 | 62 | 62 → 62 | identical |
| arena-rules.json | arena | 62 | 62 | 62 → 62 | identical |
| bare.json | bench | 12 | 12 | 12 → 12 | identical |
| city.json | bench | 12 | 12 | 12 → 12 | identical |

The stub model recording (`scripts/test_model_recording.mjs`) replays without `--write`, and `scripts/build_jev_fixtures.mjs --check` reports no stale fixture.
