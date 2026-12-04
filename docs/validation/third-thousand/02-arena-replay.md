# Arena and replay: command-line reports, saved-run tools, run details and the replay player

The arena gains ways to run, stop, resume and report an evaluation from the command line, tools over the evaluations saved in the browser, more to read in the results table and the run details, and a replay player that says more about the drive under the cursor. `scripts/arena_node.mjs` writes CSV, JUnit, an export the arena page imports and per-drive traces, splits a selection into shards, resumes from a checkpoint, stops on failures, wall time, cost or Ctrl-C, and answers questions about the sets without a server. Saved evaluations can be named, cleared, bundled, compressed, merged, narrowed and compared across runs. `evaluateChallenge` now refuses an unknown driver instead of letting the default drive under its name, names a missing map or challenge, and takes an `AbortSignal` and a progress callback; none of these changes a result field. Because `lab/evaluation.js` changed, the seeded Rules benchmark (Kitsilano, seed 1, dry, `bare` and `city`) was run before and after on Boat and compared with `scripts/compare_runs.mjs --check`, which found no difference. Suites, saved-run compatibility, the stub recording and published results are unchanged ([arena tools reference](../../reference/arena-cli.md)).

1. `arena_node.mjs --csv <path>` writes one row per drive with its verdict, failures, time, decisions, hard brakes, collisions, cost and score (`driveCsv` in `scripts/arena_reports.mjs`). Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
2. `--junit <path>` writes a JUnit XML report with one test case per drive: a failed or drifted drive is a failure, a stopped one is skipped, and text is escaped. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
3. `--evaluation <path[.gz]>` writes an export the arena page imports, decision traces included, and validates it with `validateEvaluation` before writing. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
4. `--trace-dir <dir>` writes each drive's full result, with its decision trace and events, to `<dir>/<id>.json`. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
5. `--annotations` prints GitHub Actions error lines for failed drives and warnings for drifted replays, with the runner's escaping. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
6. `--breakdown` reports what failed across the run, most frequent first, on stderr and in the `--summary` notes. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
7. `--slowest N` reports the N drives that took the longest to compute, with wall seconds and the simulated-to-wall rate. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
8. `--shard INDEX/COUNT` runs every COUNT-th selected drive starting at the INDEX-th, so the shards of a selection are disjoint and cover it. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
9. `--order reverse` and `--order shuffle:SEED` change the run order; the same seed gives the same order, and the option is refused with `--start-at` or `--checkpoint`. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
10. `--resume <checkpoint>` keeps a checkpoint's finished drives in the report and starts at the drive it names; a checkpoint by another driver, set or track is refused. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
11. `--max-failures N` stops the run before the next drive once N drives have failed, and marks the report stopped. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
12. `--wall-limit SECONDS` starts no further drive after that much wall time, though never before the first; the checkpoint names the drive it stopped before. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
13. `--max-cost USD` starts no further drive once the run's drives have cost that much. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
14. `--min-pass N` exits with status 1 when fewer than N drives pass, even when no drive failed a check. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
15. `--repeat N` drives each drive N times, compares the result hashes and exits with status 1 when a repeat differs; the summary lists the unstable drives. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
16. `--dry-run` checks the selection, the driver, the maps and any recording, prints the plan as JSON and stops before driving. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
17. `--sets` lists each set with its number of drives, maps and parking drives, without a server. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
18. `--about` prints the evaluation engine label, the label the arena page saves under, the active suite and the Node version, without a server. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
19. `--explain <id>` prints one drive's title, lesson, map and place, conditions, hazard and the options it turns on, without a server. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
20. `--list --group-by <field>` counts the selection by map, region, weather, hazard or difficulty. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
21. `--list --list-format count` prints the number of selected drives. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
22. `--list --list-format csv` prints the selection as CSV with the columns of the JSON list. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
23. A mistyped drive ID in `--only`, `--skip`, `--start-at` or `--explain` is answered with the nearest known IDs (`suggestIds`). Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
24. Ctrl-C stops the run and still writes every report for the drives already finished: at once when the driver is waiting on a model, otherwise before the next drive. A drive cut short is left out. It stops the drive under way through the `signal` option of `evaluateChallenge`. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
25. `--tape-info --tape-drives` adds each recorded drive's verdict, requests, answers, timeouts, errors and cost, without replaying (`tapeDriveRows`). Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
26. The `--progress` line of each drive after the first says how many drives have passed so far. Validated by: `scripts/test_k3_arena-replay_cli.mjs`.
27. `evaluateChallenge` (`static/js/lab/evaluation.js`) refuses an unknown driver by name. Before, the default driver drove and the result carried the unknown driver's name. Validated by: `scripts/test_k3_arena-replay_evaluation.mjs`.
28. The outcome cell of an attempt that ran out of time says "Did not arrive within the N s limit" (`static/js/lab/arena.js`). Validated by: `scripts/test_500_lab_arena_browser.py`.
29. "Notify me when an evaluation finishes in a background tab" shows a browser notification with how it ended and what passed (`finishNotice` in `static/js/lab/arena-insights.js`). Validated by: `scripts/test_k3_arena-replay_view.mjs` and `scripts/test_500_lab_arena_browser.py`.
30. `evaluateChallenge` says when it lacks a loaded map or a challenge definition, instead of failing inside the simulation. Validated by: `scripts/test_k3_arena-replay_evaluation.mjs`.
31. "Skip stops" in the replay player passes over the time the car stands still (`pastStop` in `static/js/ui/replay-tools.js`). Validated by: `scripts/test_k3_arena-replay_player.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
32. Both history stores have `rename(run, label)`, which names a saved run in place or removes its name, and the arena page has a name field for the run shown. The name is one line of at most 80 characters, shown in the history list. Validated by: `scripts/test_k3_arena-replay_history.mjs`.
33. Both history stores have `clear()`, and the arena page has Delete all saved runs, which needs a second press within five seconds. Validated by: `scripts/test_k3_arena-replay_history.mjs`.
34. Both history stores have `usage()`, and the arena page shows how many runs and bytes are saved against the limits and in which store. Validated by: `scripts/test_k3_arena-replay_history.mjs`.
35. An import with an invalid result now names the attempt number and the first bad field (`resultProblem`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
36. "Export all saved" writes every saved evaluation into one bundle file (`evaluationBundle` in `static/js/lab/arena-history-tools.js`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
37. Import reads a bundle back, validates each run and names the run that fails (`evaluationsOf`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
38. Import reads gzip-compressed exports, told by their first bytes, and refuses one that expands past the size limit (`readEvaluationFile`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
39. "Export compressed" writes the run shown as `.json.gz` (`gzipJson`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
40. Import takes several files at once, from the file chooser or a drop, and reports how many were saved. Validated by: `scripts/test_k3_arena-replay_view.mjs`.
41. Import recognises an evaluation that is already saved, whatever the saved copy has since been named: several evaluations at once skip the saved ones, and a single one is saved with a note that it is a second copy (`findSavedCopy`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
42. A trend panel lists each agent's passes across the saved runs, oldest first (`passRateTrend`, `trendText`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
43. The trend panel lists the verdicts that changed between saved runs made under the same conditions (`verdictFlips`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
44. "Compare with the closest saved run" picks the saved run that shares the most attempts with the run shown, the newest of equals (`suggestBaseline`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
45. A saved run is marked when its challenge set or simulation label is older than the current one (`runStaleness`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
46. "Merge the baseline into this view" joins two evaluations on the same clock, track and suite into one, the newer attempt winning (`mergeEvaluations`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
47. "Export shown attempts" writes a valid export of only the rows the table shows, with a plan that matches them (`subsetEvaluation`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
48. "Ask the browser to keep saved runs" asks the browser not to evict the site's storage and reports what it answered and how much room there is (`requestPersistence`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
49. The page address keeps the saved run shown (`run`), so a copied link reopens it (`savedRunParam`, `findRunByParam`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
50. The storage readout warns when the history is at its run limit or nearly out of room, since the next save then evicts the oldest run (`usageWarning`). Validated by: `scripts/test_k3_arena-replay_history.mjs`.
51. Outcome chips above the table count passes, failures, stopped attempts and simulation errors, and narrow the table to one (`outcomeCounts` in `static/js/lab/arena-insights.js`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
52. A matrix view shows drives down the side and agents across, marks split verdicts, and is kept in the address (`resultMatrix`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
53. A column chooser hides table columns, never the first, and remembers the choice in the browser (`readHiddenColumns`, `writeHiddenColumns`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
54. "Copy table as Markdown" copies the rows and columns shown as a Markdown table (`arenaMarkdown`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
55. The address keeps the attempt whose run details are open (`attempt`), so a link opens them (`attemptParam`, `findAttempt`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
56. "Recorded order" returns the table to the order the evaluation ran in. Validated by: `scripts/test_k3_arena-replay_view.mjs`.
57. The outcome cell's tooltip says what each failure means (`failuresHelp`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
58. The totals row adds the flagged choices, where the track reports them, and the mean ranking score of the rows shown (`tableTotalsExtra`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
59. Each agent card shows what a clean arrival cost in dollars (`costPerPass`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
60. Each agent card names its slowest clean arrival and its attempt with the most incidents (`agentExtremes`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
61. A line under the summary names the drives no agent passed and those every agent passed (`driveDifficulty`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
62. Before a run, the page estimates how long it will take from the wall times of saved attempts on the same clock (`estimatePlanSeconds`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
63. The estimate says how many planned attempts the chosen baseline can be compared with (`comparableAttempts`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
64. A search field narrows the custom drive list by title, ID, map, place, hazard and conditions, ignoring accents (`matchDrives`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
65. "Select the drives found" selects every drive the search leaves in the custom list. Validated by: `scripts/test_k3_arena-replay_view.mjs`.
66. "Pick 10 at random" picks ten of the listed drives at random and shows the seed (`sampleDrives`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
67. "Copy link to this setup" puts the agents, clock, track and drives in a link, and opening it sets the evaluation up once (`writeArenaSetup`, `readArenaSetup`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
68. An evaluation with 20 or more paid attempts starts only on a second press (`needsPaidConfirmation`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
69. The status line shows the simulated time of the drive under way against its limit, from `onProgress`. Validated by: `scripts/test_k3_arena-replay_view.mjs`.
70. The completion line says how long the evaluation took. Validated by: `scripts/test_k3_arena-replay_view.mjs`.
71. Run details say how fast the attempt was computed against real time (`simRate`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
72. Run details say what the decisions chose most, counting folded repeats (`choiceHistogram`, `tallyText`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
73. Run details say who answered the decisions when more than one source did (`sourceCounts`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
74. Run details say when the attempt first chose differently from each other agent on the same drive (`firstDivergence`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
75. Run details show the matched baseline attempt side by side, with each change and the failures that came or went (`attemptDiff`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
76. Run details have a strip with a mark per event along the drive; a mark jumps to its event (`timelineMarks`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
77. Run details download the decision trace as CSV (`decisionsCsv`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
78. Run details download the event timeline as CSV (`eventsCsv`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
79. The arena page prints with its results and without its controls (`@media print` in `static/css/arena.css`). Validated by: `scripts/test_k3_arena-replay_view.mjs`.
80. The replay player has a strip under the time slider coloured by the motion in force (`motionBands` in `static/js/ui/replay-tools.js`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
81. The player states the drive in numbers: distance, mean and moving speed, top speed and standing time (`driveStats`, `statsText`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
82. Go to top speed and Go to hardest braking jump to those moments. Validated by: `scripts/test_k3_arena-replay_player.mjs`.
83. The player lists what the flagged choices were flagged for, most frequent first (`flagCounts`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
84. The player lists the stretches the car stood still, each a button that jumps to it (`stopIntervals`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
85. A line that follows the cursor names the next recorded event and how far off it is (`nextEvent`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
86. The same line counts the vehicles within 30 m and gives the distance to the nearest (`nearbyTraffic`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
87. Each logged decision shows how long it was held (`heldDurations`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
88. A search field narrows the decision log by manoeuvre, motion or flag, together with the flagged-only box (`matchChoice`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
89. Go to time accepts seconds, minutes and seconds, or a share of the drive (`parseReplayTime`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
90. Loop around here replays the six seconds around the cursor until it is pressed again or the reader seeks outside them (`loopWindow`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
91. Describe this moment puts the frame into words: the car's speed, the vehicles near it and the approach light (`sceneText`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
92. Copy decision copies the decision in force as one line with its time, held time and flag (`decisionLine`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
93. Download path CSV writes one row per frame with position, heading, speed, distance driven and vehicle count (`pathCsv`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
94. Download events CSV writes the recorded events with the labels the player shows (`replayEventsCsv`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
95. A speed unit choice shows speeds in km/h or mph and is remembered in the browser (`speedText`, `readReplayPrefs`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
96. The playback speed last chosen is remembered and used when a link gives none. Validated by: `scripts/test_k3_arena-replay_player.mjs`.
97. A paired review says how much earlier one car reached the point the other is at (`timeGapAtDistance`). Validated by: `scripts/test_k3_arena-replay_player.mjs`.
98. Prev frame and Next frame buttons, and the `<` and `>` keys, step one recorded frame. Validated by: `scripts/test_k3_arena-replay_player.mjs`.
99. With the player focused, `e` and `f` go to the next event and flag (Shift for the previous), `l` turns looping on or off and `g` moves to the Go to time field. Validated by: `scripts/test_k3_arena-replay_player.mjs`.
100. "Set up this attempt again" in the run details selects that agent and drive on the same clock and track, ready to run (`static/js/lab/arena.js`). Validated by: `scripts/test_500_lab_arena_browser.py`.

## Check times

Measured on Boat (`default` sandbox, Node 22), one at a time.

| Check | Seconds |
|---|---|
| `scripts/test_k3_arena-replay_cli.mjs` | 10.9 |
| `scripts/test_k3_arena-replay_evaluation.mjs` | 3.0 |
| `scripts/test_k3_arena-replay_history.mjs` | 0.2 |
| `scripts/test_k3_arena-replay_player.mjs` | 0.1 |
| `scripts/test_k3_arena-replay_view.mjs` | 0.1 |

`scripts/k3_arena_replay_fake_idb.mjs` is a helper the history check imports, not a check.

## Shared files touched

- `docs/reference/README.md`: one added line linking the new reference page.
- `static/css/results.css`: rules appended for the replay player's new parts; no existing rule changed.
- `scripts/test_500_lab_arena_browser.py`: one browser check of the arena page (`check_k3_arena`).
- `scripts/k3_leaderboard_demo_browser.py` (leaderboard area): one browser check of the replay player (`check_replay`).
