# Leaderboard and public demo: reading the results, sharing a view and checking a build

The leaderboard says more about the results it already shows and the public demo's build says more about what it ships. The summary ranks drivers, gives each pass rate its interval and each pass its cost, and opens a card with a driver's whole record. The challenge, open-track and city tables gain breakdowns of the rows shown, a comparison of two drivers, your own practice beside the models, a search that takes phrases and exclusions and marks what it found, hidden columns, row links, Markdown copies and self-describing JSON exports. The source list labels and counts its files and the page checks the results file for inconsistencies. The demo's data loader retries, stops stalled downloads, reports progress and bounds its memory, and its router uses a heap. The demo build records its commit, writes a canonical address and sharing title per page, a sitemap, `robots.txt` and a 404 page, enforces size limits and a byte budget, and reports page weights and unreached modules. Nothing that runs during a drive changed: the simulation, brain, benchmark runner, arena evaluation, map code and the Python router are untouched, so no seeded benchmark comparison was needed. `static/js/demo/routing.js` plans routes only for the static demo page, and its heap is checked against a copy of the earlier frontier scan on seeded origin and destination pairs on the Kitsilano pack: all 127 routes found are identical. `data/results.json`, the packs, recordings, suites and fixtures are byte for byte as they were. The Node and Python checks ran on Boat; the browser checks ran in headless Chromium on Boat against the local server.

1. The summary table gives every challenge and open-track pass rate its 95% Wilson interval in the cell's title (`passInterval`, `passIntervalText` in `static/js/lab/results-stats.js`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
2. The summary table ranks drivers by pass rate on the challenges, then on the open track, and drivers with equal rates share a rank shown as tied (`rankDrivers`, `rankText`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
3. The summary's cost column adds the cost per passed drive (`costPerPass`). Amounts under a cent keep enough digits to read. Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
4. City cells link the recording their run can be replayed from (`static/js/ui/results.js`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
5. The driver card has previous and next driver buttons, which keep the keyboard where it is (`neighbourDriver` in `static/js/lab/results-driver.js`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
6. A "Simulated time" table under the challenge and open-track tables gives each driver's timed drives, total and median over the rows shown, in hours, minutes and seconds (`matrixTimes`, `durationText`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
7. Each challenge row marks the quickest of the drivers that passed it (`fastestIndex`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
8. Each challenge row marks the best score among the columns shown when more than one driver has a score. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
9. The breakdown panel lists the most frequent failure reasons of the rows shown, and each reason searches the table for it (`failureTally`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
10. The breakdown panel gives passes by map for each driver (`groupBreakdown`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
11. The breakdown panel gives passes by drive type, challenges apart from road tests. Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
12. The breakdown panel totals each driver's incidents by kind over the drives that report them (`incidentTotals`, `incidentLabel`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
13. The breakdown panel says on how many drives every measured driver passed, verdicts split or none passed, and the first two counts set the outcome filter (`consensus`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
14. The breakdown panel lists the drives only one driver passed and the drives only one driver failed (`uniqueOutcomes`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
15. A "Head to head" panel compares two drivers on the drives both ran: shared drives, both passed, only one passed, neither, and the mean score and time differences (`headToHead`, `headToHeadText`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
16. The compared pair is kept in the address as `<section>-compare=first~second`, so a copied link opens the same comparison (`pairParam`, `readPair`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
17. The open-track table notes the drives whose verdict differs from the same driver's guarded run (`trackChanges`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
18. A panel under the city grid gives routes passed by weather (`cityInsights` in `static/js/ui/results-widgets.js`, `groupBreakdown`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
19. The same panel gives routes passed by map, and `cityBreakdowns` returns both tables as plain data. Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs`.
20. Run dates are `<time>` elements whose title says how long ago the run was (`daysSince`, `relativeDayText`, `timeEl`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
21. The status line under the heading adds the number of drivers and the newest run date to the run count (`statusText`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
22. The page checks the results file for rows that name a driver or a map the file does not describe (`resultWarnings` in `static/js/lab/results-audit.js`). The Sources section lists what the checks find. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
23. It checks that a row's drive list has as many drives as its total and as many passes as its pass count. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
24. It warns when a row without a drive list names more failed drives than its counts allow. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
25. It checks the failed list against the drive list: a failed drive that is not listed, one that the list says passed, and a failed drive with no failure entry. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
26. It checks for run dates in the future. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
27. It checks that model, local and fallback decision shares add up to one. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
28. It checks that a recording is a JSON or gzipped JSON file. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
29. The driver card exports every published run of that driver as CSV (`driverRunsCsv` in `static/js/lab/results-driver.js`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
30. The Sources section states what the file holds: runs, drives, drivers, maps, source files and recordings (`resultsDigest`, `digestText`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
31. The suite picker shows how many runs each suite version has (`suiteRunCounts`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
32. The source list can be filtered by file type: run, published result, recording, submission or other (`SOURCE_KINDS`, `sourceKind`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
33. Each source file shows how many runs cite it (`sourceUsage`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
34. "Copy the paths shown" copies the listed source paths, one per line. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
35. A failed load adds what to do about it (offline, a damaged file, a missing file, a busy server, a dropped connection) beside the Retry button (`loadErrorAdvice`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
36. A results row that fails validation is named by its driver and suite as well as its number (`checkResults` in `static/js/lab/results.js`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
37. "Download the results file" in the Sources section saves the whole file the page read (`sourcesPanel`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
38. On the local app the terminal replay commands name the port the page is served on (`recordings(data, { port })`, `replayPort` in `static/js/lab/results-text.js`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`, `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
39. A driver's name in the summary opens a card listing every published run of that driver with its suite, version, place, result, date, cost and report (`driverCard` in `static/js/lab/results-driver.js`, `driverDialog`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
40. The card totals the driver's runs, drives passed, simulated driving, distance, billed cost, hard brakes per kilometre and emergency brakes. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
41. The card adds up the driver's decisions over its runs: by the model, answered locally and fallen back to Rules (`decisionsText`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
42. The card lists every failed drive of the driver across suites, tracks, maps and weather with its reasons. Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs`.
43. The card is in the address as `?driver=<id>`: a link opens it, closing removes the parameter, an unknown id is ignored, and the card has a button that copies its link (`readDriverParam`). Validated by: `scripts/test_k3_leaderboard-demo_audit.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
44. "Copy as Markdown" on the summary, challenge, open-track and city tables copies the table shown as a Markdown table with its title and the page address (`markdownTable`, `markdownExport`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
45. Every exported JSON file starts with its format (`jev-results-export/1`), table, suite version, time, source, page address and the rows shown of those available (`exportEnvelope`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
46. The terminal replay list downloads the commands shown as a bash script, `jev-replays.sh` (`replayScript`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
47. Table searches take quoted phrases (`parseQuery`, `queryMatches` in `static/js/lab/results-filters.js`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs`.
48. Table searches take exclusions, `-word` or `-"a phrase"`. Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
49. The terminal replay list's search takes the same phrases and exclusions. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
50. A search marks what it found in driver names and drive titles, ignoring case and accents (`highlightParts`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
51. The row count names the filters in effect (`activeFilters`, `activeFiltersText`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
52. Escape in a search box clears the search and keeps the other filters. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
53. A "Columns" control hides driver columns in the challenge and open-track tables; the last column shown cannot be hidden, and totals and breakdowns follow the columns shown (`columnsControl`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
54. Hidden columns are kept in the address as `<section>-hide` (`readHidden`, `writeHidden`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
55. A JSON export made with columns hidden lists them as `hidden_drivers`. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
56. Every challenge and open-track row has an address (`#challenges-row-<id>`), a link to it, and is marked and scrolled to when the page opens on it (`rowAnchor`, `readRowAnchor`). Validated by: `scripts/test_k3_leaderboard-demo_text.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
57. The terminal replay list can be filtered by driver. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
58. The terminal replay list's filters are kept in the address as `replays-query`, `-driver`, `-suite`, `-track` and `-engine`. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
59. With saved practice, the summary gains a "You" row counting your completed drives (`youVersus` in `static/js/lab/results-you.js`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
60. A note under the challenge table says how many drives you completed that a published model failed (`youVersusText`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
61. The practice filter gains "Completed by you, failed by a model" (`beatModel`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
62. The note suggests a drive to try next, the one most published drivers failed that you have not completed, with a link that starts it (`nextToTry`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
63. A "Compact rows" toggle shows verdicts only and is remembered on the browser (`compactToggle`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
64. The page's explanation of its marks is a folded legend (`#results-legend` in `static/results.html`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
65. `main` carries `aria-busy` while the results load and after a failed load. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
66. The tab title names the suite shown. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
67. A footer gives the version, the licence and the map attribution (`resultsFooter`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
68. The jump link of the section in view carries `aria-current` as the page scrolls (`trackJumps`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
69. A print stylesheet hides the controls and prints the tables in black on white (`static/css/results.css`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
70. Each weather's city cell in the summary is labelled with its weather for a screen reader and on hover. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
71. A city cell's failed routes are folded under a summary instead of filling the cell. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
72. A page built from a commit links every source file at that commit (`<meta name="jev-commit">` read by `static/js/ui/results.js`, `repositoryArtifactUrl`). Validated by: `scripts/k3_leaderboard_demo_browser.py`.
73. The footer of such a page names the commit and links to it. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
74. On the demo leaderboard, a results download that fails with no answer or a server error is tried once more after a short wait (`json` in `static/js/demo/api.js`; other pages keep their own Retry controls and do not retry by themselves; `setDemoDownloadLimits` holds the limits). Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
75. A download from which nothing arrives for 60 seconds is stopped and reported as stalled. A slow one that keeps arriving finishes. Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
76. The page names the runs published since this browser last opened it (`newRuns`, `newRunsText` in `static/js/lab/results-you.js`). Validated by: `scripts/test_k3_leaderboard-demo_stats.mjs` and `scripts/k3_leaderboard_demo_browser.py`.
77. `onDemoDownload` reports each download's progress, and the leaderboard shows it as a percentage or in kilobytes while it loads. Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
78. A damaged bundled leaderboard says which row is wrong and what is wrong with it, and is downloaded again on the next try (`resultsIssue`). Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
79. The bundled leaderboard is downloaded and checked once however many callers ask, and each caller gets its own copy. Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
80. The demo keeps the three most recently used map packs in memory instead of every pack visited. Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
81. A retry of the results that fails again keeps the keyboard on the Retry button. Validated by: `scripts/k3_leaderboard_demo_browser.py`.
82. An action the demo does not have fails with the path asked for and the code `demo_unsupported`. Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
83. `build_demo.py --serve` previews a built demo on this machine as GitHub Pages serves it, at its project path and with its 404 page (`demo_server`). Validated by: `tests/test_k3_leaderboard_demo_build.py`.
84. The demo's router takes the next junction from a binary heap instead of scanning every pending one, and finds the same routes (`Frontier` in `static/js/demo/routing.js`). Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
85. A route with one turn says "1 turn". Validated by: `scripts/test_k3_leaderboard-demo_demo.mjs`.
86. The demo build prints the number of files and the size of the site it built (`scripts/build_demo.py`). Validated by: `tests/test_k3_leaderboard_demo_build.py`.
87. `--check` prints the same count and size for the site it verified. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
88. The build and `--check` refuse a file over GitHub's 100 MB limit. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
89. They refuse a site over the 1 GB a GitHub Pages site may hold. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
90. `--max-total-bytes` sets a byte budget for a build, `--check` or `--report`, and a build over it leaves no output. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
91. `--commit`, or `GITHUB_SHA` when it is a full hash, records the build commit in every page, and `--check` refuses pages that disagree or carry anything but a full hash. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
92. Every page carries its published address as its canonical link and `og:url`, and `--check` verifies both. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
93. Every page has its own sharing title (`og:title`, `PAGE_TITLES`) instead of one title for all four. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
94. The build writes `sitemap.xml` and `robots.txt`, and `--check` refuses a site where either is missing or changed. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
95. The build writes a `404.html` that lists the demo's pages with absolute links. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
96. `--check` refuses a page without a title, a language or a device-width viewport. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
97. `--report` gives the build commit and what the bundled leaderboard holds: runs, drivers, maps, suite versions, recordings and the newest run date. Validated by: `tests/test_k3_leaderboard_demo_build.py`.
98. `--report` gives files and bytes per top-level directory, largest first (`by_directory`). Validated by: `tests/test_k3_leaderboard_demo_build.py`.
99. `--report` gives what each page loads before it can run and what it may load later (`page_weights`), and lists the project modules no page reaches (`unreachable_modules`). Validated by: `tests/test_k3_leaderboard_demo_build.py`.
100. `scripts/demo_manifest.py` comparisons include the byte difference and the ten files that moved the most bytes, `compare` and `verify` take `--format text`, and a new `summary` command prints a manifest's size by directory and file type. Validated by: `tests/test_k3_leaderboard_demo_manifest.py`.

## Check times

Measured on Boat (`default`, 4 vCPUs), one at a time.

| Check | Seconds |
|---|---|
| `scripts/test_k3_leaderboard-demo_stats.mjs` | 0.04 |
| `scripts/test_k3_leaderboard-demo_audit.mjs` | 0.05 |
| `scripts/test_k3_leaderboard-demo_text.mjs` | 0.02 |
| `scripts/test_k3_leaderboard-demo_demo.mjs` | 0.6 |

## Shared files touched

- `scripts/test_500_lab_arena_browser.py`: one import and one entry in its list of checks, so CI's browser job runs `scripts/k3_leaderboard_demo_browser.py`.
- `static/js/lab/results-filters.js`: the table filter calls the new `queryMatches`; the other additions are new exports. `searchMatches` is unchanged.
- `static/css/results.css`: styles for the new parts, appended.
- `scripts/demo_manifest.py`: new fields, the `--format` option and the `summary` command.
- `docs/browser-demo.md`: a section on the new report fields and options.
- `docs/reference/README.md`: one link to the new `docs/reference/leaderboard.md`.
