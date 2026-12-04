# Benchmark analysis: repeats, margins, scores and gates from saved runs

These tools answer questions about saved benchmark and arena runs without driving again: how much a driver varies, whether one driver is better than another, where the score went, how results changed over time and whether a run is good enough. The benchmark page and `bench_node.mjs` gain options for choosing, stopping, comparing and sharing runs. No drive, saved result or score changes: the seeded Rules benchmark (Kitsilano, seed 1, dry, `bare` and `city`) is identical before (`b0508ba6`) and after, and before (`d4af0358`) and after the area's repairs, on every measured field, timings aside (`scripts/compare_runs.mjs --check`). All of it is documented in [benchmarks](../../reference/benchmarks.md#analyse-saved-runs).

1. `run_spread.mjs` gives the pass rate of one driver's repeats a 95% interval that counts the drives, so driving the same routes again does not narrow it. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
2. `condition_effect.mjs` says what fog, rain or snow, city features or the open track cost a driver against its run without them: passes, score and the drives that fail only there. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
3. `condition_effect.mjs` lists the conditions another driver has a run under and this one lacks, with the command that makes each run. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
4. `score_report.mjs` gives a run's violations per kilometre with their exact 95% interval. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
5. `driver_ranking.mjs` names the drivers that cost more than another and do no better. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
6. `run_spread.mjs` points out repeats whose drives played out identically, which is expected of Rules and means a copied file for a model. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
7. `driver_ranking.mjs` orders drivers over the drives they share and says how often each would come first on another draw of such drives. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
8. `run_spread.mjs --check` fails when a verdict varied between repeats, and `--max-score-range` when the mean scores range too widely. Both fail on a single run, which shows neither. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
9. `score_report.mjs` says whether a model answers fast enough to drive in real time. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
10. `run_spread.mjs --by-driver` reports every driver in a directory of runs. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
11. `run_trend.mjs` lists the drives that still pass but score less than they did. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
12. `bench_repeat.mjs` drives the same benchmark several times, saves each repeat's report and prints their spread. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
13. `bench_repeat.mjs --resume` skips repeats already saved complete, so an interrupted paid study does not pay twice, and continues only a study driven with the same options. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
14. `bench_repeat.mjs --dry-run` prints the commands without driving. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
15. `bench_repeat.mjs --until-varied` stops as soon as a verdict has changed between repeats. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
16. `bench_repeat.mjs --max-cost` starts no repeat that would take the total cost past an amount. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
17. `driver_margin.mjs` says whether two drivers are separated: only when the pass counts of their repeats do not overlap. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
18. `driver_margin.mjs` gives the paired score difference over the matched drives with a resampled 95% interval. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
19. `driver_margin.mjs` counts the drives only one driver passed, with a sign test, and leaves out drives a driver was not consistent on. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
20. `driver_margin.mjs` names the failure reasons and the driving measure behind the gap, and warns when Rules made many of a driver's decisions as fallbacks. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
21. `driver_margin.mjs` gives the size of the score gap relative to the repeats' own variation. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
22. `driver_margin.mjs` says whether the two drivers find the same drives hard. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
23. When two drivers are not separated, `driver_margin.mjs` says how many different drives would be needed to tell their pass rates apart. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
24. `driver_margin.mjs` gives the price of each drive that a costlier driver passed beyond the other's. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
25. `driver_margin.mjs --all-pairs` compares every pair of drivers, with an overview table first. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
26. `driver_margin.mjs --per-drive` adds each driver's result and mean score on every drive. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
27. `driver_margin.mjs --check-margin` and `--check-score-margin` fail when a pair of drivers is closer than that. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
28. `route_difficulty.mjs` ranks the drives by how far apart the drivers' results on them are, and lists the hardest. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
29. `route_difficulty.mjs` says how the score goes with a route's length, signals, stop signs and turns. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
30. `route_difficulty.mjs --slice N` prints the drives that tell drivers apart most as an `--only` option for the next run. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
31. `run_trend.mjs` groups dated runs by driver and conditions and shows the passes and scores from run to run. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
32. `run_trend.mjs --drive ID` says since which run a drive has passed or failed, and between which commits that changed when both runs recorded theirs. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
33. `run_trend.mjs` lists the drives whose verdict changed most often over the runs. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
34. `run_trend.mjs --check` fails when the newest run passed fewer drives than the one before. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
35. `heldout_report.mjs` sets a driver's tuned run beside its complete held-out run in aggregate, with both pass rates' intervals and a test of whether the gap could be chance. It names no held-out route. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
36. `heldout_report.mjs` compares the two sets' route mix and driving measures, which can explain a gap. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
37. `heldout_report.mjs` suggests a tuned seed no saved run has used yet, for reproducing a held-out failure. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
38. `heldout_report.mjs` refuses a held-out run that is not the map's complete held-out set, and two runs given in the wrong order. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
39. Given a directory with several drivers, `heldout_report.mjs` pairs each driver's two runs and adds an overview. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
40. `heldout_report.mjs --max-gap` and `--max-score-drop` fail on a wider gap. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
41. `run_gate.mjs` holds saved reports to 16 thresholds, such as passes, score, violations per kilometre, fallback share and cost, without driving again. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
42. `run_gate.mjs --gate FILE` reads the thresholds from a file, and options on the command line override it. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
43. A measure the report did not record fails the gate, such as the red lights or scores of older arena reports, and so does a run that stopped early unless `--allow-stopped` is given. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
44. `run_gate.mjs` chooses reports from a directory by driver, map, weather, feature preset, track or suite. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
45. `run_gate.mjs --require-pass` names drives that must pass. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
46. `run_gate.mjs --write-gate` writes thresholds that all the given reports meet. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
47. `run_gate.mjs --no-worse-than REPORT` holds a run to what a saved run of the same drives and conditions reached, which no looser threshold overrides. Validated by: `scripts/test_k3_bench-analysis_heldout_gate.mjs`.
48. The benchmark page shows how a run's scores are distributed, with the lowest, median and highest. Validated by: `scripts/test_k2_bench_results_browser.py`.
49. `score_report.mjs` gives the mean points a run lost to progress, pace, comfort and margin. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
50. `score_report.mjs` and the benchmark page rank the measures behind comfort and margin, weakest first. Validated by: `scripts/test_k3_bench-analysis_stats.mjs` and `scripts/test_k2_bench_results_browser.py`.
51. `compare_runs.mjs --score-deltas` says whether the verdicts that changed between two runs could be chance. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
52. `score_report.mjs --compare` and `compare_runs.mjs --score-deltas` say what moved each drive's score: progress, pace, comfort or margin. Validated by: `scripts/test_k3_bench-analysis_stats.mjs` and `scripts/test_k3_bench-analysis_cli.mjs`.
53. `score_report.mjs --only` limits the report to some drives, and is refused for held-out runs. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
54. `score_report.mjs --plan-size` estimates how many drives per driver it takes to tell two pass rates apart. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
55. `score_report.mjs --cost-from` prices that plan in dollars and hours from a saved run of the driver. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
56. The benchmark page gives passes and scores by kind of route: length, signals, stop signs and left turns. Validated by: `scripts/test_k2_bench_results_browser.py`.
57. `score_report.mjs` points out drives whose score lies far from the rest of the run. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
58. `run_trend.mjs` names the failures a driver had in its newest run and never before. Validated by: `scripts/test_k3_bench-analysis_history.mjs`.
59. `score_report.mjs` lists the drives that passed but came close to a collision or needed the emergency brake. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
60. `run_table.mjs --with-score-parts` adds each route's weakest part, points lost, stopped share and moving speed. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
61. `run_table.mjs --stats` prints each numeric column's lowest, median, mean, highest and spread instead of the rows. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
62. `run_table.mjs --view` and the benchmark page's **Columns** menu show one group of columns: scores, safety, comfort or decisions. Validated by: `scripts/test_k3_bench-analysis_cli.mjs` and `scripts/test_k2_bench_results_browser.py`.
63. `bench_node.mjs` and `run_summary.mjs` take `--score-breakdown`, which adds the score spread and the weakest measures to their output. Validated by: `tests/test_k3_bench_analysis_runner.py` and `scripts/test_k3_bench-analysis_cli.mjs`.
64. `compare_runs.mjs --score-deltas` and the benchmark page's comparison note give the mean score change with its 95% interval. Validated by: `scripts/test_k3_bench-analysis_cli.mjs` and `scripts/test_k2_bench_results_browser.py`.
65. `compare_runs.mjs --fail-on-score-drop` fails when a drive's score fell by more than a number of points, even if it still passes, and when it could not compare every drive. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
66. `driver_ranking.mjs` says whether the order by score changes when pace, comfort or margin counts twice. Validated by: `scripts/test_k3_bench-analysis_repeats.mjs`.
67. `bench_baseline.mjs` and `bench_history.mjs` print their results as Markdown with `--markdown`. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
68. `bench_node.mjs --match` selects routes by pattern, such as `s1-[1-4]`. Validated by: `scripts/test_k3_bench-analysis_cli.mjs` and `tests/test_k3_bench_analysis_runner.py`.
69. `bench_node.mjs --order longest` or `shortest` sets the order the routes are driven in. Validated by: `scripts/test_k3_bench-analysis_cli.mjs` and `tests/test_k3_bench_analysis_runner.py`.
70. `bench_node.mjs --list-format csv` prints the planned routes and their tags for a spreadsheet. Validated by: `tests/test_k3_bench_analysis_runner.py`.
71. `bench_node.mjs --list-format markdown` ends with the selection's total length, signals, stop signs and turns. Validated by: `tests/test_k3_bench_analysis_runner.py`.
72. `bench_node.mjs --min-score` fails a run whose mean score is below a limit. Validated by: `tests/test_k3_bench_analysis_runner.py`.
73. `bench_node.mjs --max-failures` stops a run after a number of failed routes and marks the report stopped. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
74. `bench_node.mjs --max-minutes` starts no new route once the time is up and marks the report stopped. Validated by: `tests/test_k3_bench_analysis_runner.py`.
75. `bench_node.mjs` says how many simulated minutes it drove, in how much time. Validated by: `tests/test_k3_bench_analysis_runner.py`.
76. `score_report.mjs --detect` says which pass rates a number of drives can tell apart. Validated by: `scripts/test_k3_bench-analysis_stats.mjs`.
77. `inspect_run.py --output` writes any result to a file, compressed for `.gz`, and never over a saved report. Validated by: `tests/test_k3_bench_analysis_inspect.py`.
78. The benchmark page's pass-rate card gives the 95% interval on hover. Validated by: `scripts/test_k2_bench_results_browser.py`.
79. A score's tooltip on the benchmark page says how many points went to which cause, how long the car stood still and how fast it moved. Validated by: `scripts/test_k2_bench_results_browser.py`.
80. A compared route's tooltip on the benchmark page says what moved its score. Validated by: `scripts/test_k2_bench_results_browser.py`.
81. The benchmark page's route search takes the parts of the score: `weakest:pace`, and comparisons on `score_loss`, `stopped_share` and `moving_kmh`. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.
82. **Copy rerun command** also works for a run that the page saved: the command names a map that `bench_node.mjs` takes. Validated by: `scripts/test_k3_bench-analysis_cli.mjs` and `scripts/test_k2_bench_results_browser.py`.
83. **Clear filters** resets the search and both filters of the benchmark page. Validated by: `scripts/test_k2_bench_results_browser.py`.
84. **Copy summary** puts the run's Markdown summary on the clipboard. Validated by: `scripts/test_k2_bench_results_browser.py`.
85. **Copy table** puts the visible routes and columns on the clipboard for a spreadsheet. Validated by: `scripts/test_k2_bench_results_browser.py`.
86. **Copy run command** copies the `bench_node.mjs` command that drives the shown run's whole suite. Validated by: `scripts/test_k2_bench_results_browser.py`.
87. **Use these settings** fills the benchmark form with the shown run's conditions. Validated by: `scripts/test_k2_bench_results_browser.py`.
88. **Swap with compared** exchanges the shown run and the compared one. Validated by: `scripts/test_k2_bench_results_browser.py`.
89. **Open a report file**, or dropping the file on the page, shows a saved report from this device without uploading it. Validated by: `scripts/test_k2_bench_results_browser.py`.
90. The page's address names the shown and the compared run, so a link or a reload opens both, even runs too old for the list. Validated by: `scripts/test_k2_bench_results_browser.py`.
91. One square per route shows its verdict and leads to its row, clearing a filter that hides it. Validated by: `scripts/test_k2_bench_results_browser.py`.
92. Choosing a kind of route on the benchmark page finds its routes in the table. Validated by: `scripts/test_k2_bench_results_browser.py`.
93. `n` and `p` move to the next and previous failed route. Validated by: `scripts/test_k2_bench_results_browser.py`.
94. Each measured column's header says what it measures on hover. Validated by: `scripts/test_k2_bench_results_browser.py`.
95. The page shows the driver's earlier saved runs under the same conditions, with their pass rates over time. Validated by: `scripts/test_k2_bench_results_browser.py` and `scripts/test_k3_bench-analysis_cli.mjs`.
96. With a paid driver chosen, the benchmark form says what the run would cost, from its newest saved run. Validated by: `scripts/test_k2_bench_results_browser.py` and `scripts/test_k3_bench-analysis_cli.mjs`.
97. A running benchmark shows its progress in the tab's title. Validated by: `scripts/test_k2_bench_results_browser.py`.
98. A benchmark that ends in a background tab leaves its result in the title until the tab is looked at. Validated by: `scripts/test_k2_bench_results_browser.py`.
99. Closing the tab during a benchmark asks first. Validated by: `scripts/test_k2_bench_results_browser.py`.
100. Files downloaded from a stopped run say how many routes they hold (`first-3`), so they are not mistaken for the whole suite. Validated by: `scripts/test_k3_bench-analysis_cli.mjs`.

## Check times

Measured on Boat (`default` sandbox, Node 22), one at a time.

- `scripts/test_k3_bench-analysis_cli.mjs`: 2.6 s
- `scripts/test_k3_bench-analysis_heldout_gate.mjs`: 0.2 s
- `scripts/test_k3_bench-analysis_history.mjs`: 0.2 s
- `scripts/test_k3_bench-analysis_repeats.mjs`: 0.3 s
- `scripts/test_k3_bench-analysis_stats.mjs`: 0.1 s

## Shared files touched

None outside this area's ownership. `scripts/bench_baseline.mjs`, `scripts/bench_history.mjs`, `scripts/bench_selection.mjs`, `scripts/run_summary.mjs`, `scripts/run_table.mjs` and `scripts/inspect_run.py` are analysis scripts, and `scripts/test_k2_bench_results_browser.py` is the benchmark page's browser check, extended here.
