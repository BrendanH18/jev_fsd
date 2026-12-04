# Outside drivers: a driver kit, offline conformance, starter templates and submission tools

An outside driver author now has one documented path from an empty file to a bundle a maintainer can replay ([From a scaffold to a verified bundle](../../agents.md#from-a-scaffold-to-a-verified-bundle), ROADMAP Phase 10's exit), and tools for each step that need no server. A driver kit (`static/js/agents/kit.js`) holds the selection, ranking, decision and logging helpers a driver is otherwise left to write. An offline conformance command asks a driver made-up decisions and checks the contract the harness relies on, and reads its source for what stops it loading in the browser or leaks a key. The scaffold gains four more starter templates and messages that say what to do next. `driver_submission.mjs` gains commands that read a bundle without replaying it: what it adds to the repository, a readiness checklist, a pull-request summary, a comparison of two bundles, an audit of the published submissions and a check of the machine. A saved driver comparison can be read again and compared with an earlier one. No file that runs during a drive changed: the kit is a new module that no simulation, brain or benchmark code imports, so the seeded Rules benchmark was not rerun, and seeded results, the stub recording, the Jev fixtures, suites `v1` and `v2` and published results are untouched. No published row was added.

1. `unflagged(eligible)` (`static/js/agents/kit.js`) gives the manoeuvres that passed every road-rule check, and an empty list for anything that is not an offer. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
2. `flaggedChecks(eligible)` lists the open track's flagged manoeuvres with the check each one failed. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
3. `byId(eligible, id)` finds one candidate or returns null, and `brakeCandidate(eligible)` finds the emergency stop when it is offered. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
4. `mostProgress(eligible)` picks the candidate with the most predicted progress; the first of equals wins and a candidate without the field never does. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
5. `widestGap(eligible)` picks the candidate whose prediction keeps the largest smallest gap. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
6. `nearestSpeed(eligible, target)` picks the candidate whose end speed is closest to a target, and returns null for a target that is not a number. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
7. `gentlest(eligible)` picks the candidate with the least braking and cornering over its prediction. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
8. `safeOnly(eligible, { minGap, onRoad, inLane })` keeps the candidates whose prediction holds the stated margins; a field the prediction lacks never excludes one. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
9. `rank(eligible, cost)` returns every candidate with its cost, cheapest first, keeps the offered order for equal costs and sorts a cost that is not finite last. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
10. `weightedCost({ target, gap, weights })` builds a cost function from the cautious starter's four terms and refuses an unknown term or a weight that is not a number, naming the terms. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
11. `meta(fields)` fills the measured fields a result reports and throws on a negative or non-finite value or a `live_call` that is not a boolean, instead of letting it become a silent 0 in a report. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
12. `choice(candidate, { motion, meta })` builds a decision the harness accepts (stop for the emergency stop, drive otherwise), returns null for no candidate and names the allowed motions for an unknown one. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
13. `stopChoice(eligible)` builds a stop decision when the emergency stop is offered and returns null otherwise, so Rules decides. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
14. `checkChoice(result, eligible)` says in one sentence why the harness would refuse a result, with the nearest offered id for a misspelt one, and agrees with `validAgentChoice` on every case. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
15. `fallThrough(...policies)` composes policies so that the first to return a candidate decides. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
16. `sticky(cost, { margin })` keeps the previous choice while it is still offered and within a margin of the best, with separate memory for each policy made. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
17. `timed(decide, now)` wraps a decide function so its result reports the time it took as `meta.latency_ms`, with an injectable clock. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
18. `abortable(promise, signal)` rejects with an `AbortError` when the harness cancels the decision, so a driver's own waiting stops at the same moment. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
19. `describeCandidate(candidate)` gives one candidate as a line of text with its progress, end speed, gap and flag. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
20. `offerTable(eligible)` gives the whole offer as rows of plain values for `console.table`. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
21. `situation(snap)` reads the snapshot's speed, limit, target and route state with a missing field as null, and the limit as the target when sensing gives none. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
22. `overTarget(candidate, snap)` gives how far a candidate's predicted end speed is above the sensing target. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
23. `questionOptions(request)` lists each question a question-driven driver is asked with the options offered. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
24. `seededRandom(seed)` is a repeatable random source, so a driver that explores gives the same drive twice. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
25. `withLog(decide, { limit })` keeps the last decisions of a decide function (what was offered, what was chosen, why it would be refused, or the error) on `decide.log`. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
26. `defineDriver({ id, label, decide, setup, timeoutMs, questionDriven })` builds a driver definition whose `create()` returns a fresh instance with its own state, and names the bad field for an invalid id, label, decide, setup, timeout or mode. Validated by: `scripts/test_k3_outside-drivers_kit.mjs`.
27. `scripts/driver_conformance.mjs --agent FILE` checks a driver's contract offline, with no server, map or drive, prints one line per check and exits with status 1 on a failure; a definition that does not load fails its check and skips the rest instead of throwing. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
28. The `valid-choice` check fails a driver that names a manoeuvre that was not offered or an unknown motion, with the kind of decision it happened on. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
29. The `chooses` check warns when a driver never chooses, so that every drive would be Rules' driving. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
30. The `errors` check counts the decisions on which `decide()` threw and shows the first message, since each is a Rules fallback in a drive. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
31. The `empty-offer` check fails a driver that invents a manoeuvre when none is offered and warns when it throws instead of returning null. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
32. The `flagged` check warns when a driver takes a flagged manoeuvre on the open track while a clear one is on offer. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
33. The `no-mutation` check hands the driver frozen inputs and fails one that writes to a candidate, the snapshot or the list of candidates. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
34. The `serialisable` check fails an answer that a recording would store differently (an `undefined` field, `NaN`, a BigInt), naming the field. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
35. The `deterministic` check warns when two fresh instances answer the same decisions differently, naming the first decision. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
36. The `deadline` check holds each decision to the driver's own `timeoutMs` (1.5 seconds without one) and fails a driver that does not answer, without waiting on it. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
37. The `abort` check warns when a driver keeps working after the decision is cancelled. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
38. The `meta` check fails a negative or non-finite latency, token count or cost and a `live_call` that is not a boolean, and warns when no answer reports measurements. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
39. The `randomness` check counts draws from `Math.random` while the driver decides, warns about them and restores the function. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
40. The network is switched off while a driver decides in a conformance run, and the `network` check counts the `fetch` calls and fails an answer after a call that does not set `meta.live_call`. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
41. The `settings` check reports the driver's `timeoutMs` and `questionDriven` and warns about a timeout above ten seconds, which a lockstep drive waits out on every decision. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
42. `syntheticOffers({ seed, count })` generates repeatable made-up decisions that end with the three edge cases every driver meets: only the emergency stop, a flagged manoeuvre beside a clear one, and nothing but flagged manoeuvres. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
43. `--fixtures FILE` asks a driver your own decisions instead, and `checkOffers` refuses a malformed file with the index of the bad offer or candidate. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
44. `--only` and `--skip` choose conformance checks by name; a misspelt name suggests the nearest check, and a name both selected and skipped is refused. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
45. `driver_conformance.mjs --list` prints every check with what it guards. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
46. `--strict` makes a conformance warning fail the run. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
47. `--json` prints the conformance report in the format `jev-driver-conformance/1`, with the driver, the deadline, each check's status and detail, and the counts. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
48. `--summary FILE` appends the conformance report as a Markdown table, for a job summary in a driver author's own CI. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
49. `--deadline MS` holds a driver to a different decision deadline than its own. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
50. The source scan (`sourceFindings`) reports an import of a Node built-in, which the arena page cannot load. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
51. The source scan reports an import of a package by bare name and an import fetched over the network. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
52. The source scan fails a relative import whose file does not exist. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
53. The source scan warns about a relative import that leaves the module's own folder, which breaks when the driver is copied elsewhere. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
54. The source scan fails text that looks like an API key or a bearer token and shows only its first characters. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs`.
55. `check_driver.mjs --validate` runs the conformance checks and the source scan and adds a `conformance` summary (passed, failed, warnings, the checks not passed and the source findings) to its JSON. Validated by: `scripts/test_k3_outside-drivers_conformance.mjs` and `scripts/test_5k_submissions_cli.mjs`.
56. `check_driver.mjs --scaffold FILE --template NAME` chooses the starter to write, and an unknown name lists the five; the `scored` template scores each clear manoeuvre on speed, lane position, clearance and progress with weights to tune, and reports its measurements. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
57. The `stateful` template remembers its last choice and keeps it while it stays close to the best, with memory made inside `create()` so each run starts fresh. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
58. The `question-driven` template sets `questionDriven` and answers the motion question, as a starting point for drivers that are asked only when a question needs an answer. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
59. The `remote` template posts each decision to the author's own HTTP service, passes on the abort signal, sets `live_call` and a timeout, and attaches its measurements to a failed call so the harness still counts it. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
60. `check_driver.mjs --list-templates` prints each template with one line on what it does. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
61. `--scaffold FILE --print` prints the starter instead of writing it, with an id made from the file name. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
62. Scaffolding over an existing file says the file already exists and to choose another path or delete it, where it printed a raw `EEXIST` error. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs` and `scripts/test_5k_submissions_cli.mjs`.
63. Scaffolding into a folder that does not exist says so and to create it first. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
64. When a file name is not a valid driver id, the scaffold's error names an id that is (`suggestDriverId`: "My Driver v2.mjs" gives `--id my-driver-v2`). Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
65. A scaffolded driver's default label is its id in words ("New driver" for `new-driver`) instead of the bare id. Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
66. After writing a starter, the scaffold prints the three commands to run next (validate, conformance, the driving check). Validated by: `scripts/test_k3_outside-drivers_scaffold.mjs`.
67. `driver_submission.mjs unpack --bundle FILE --recording TAPE --report REPORT` splits a bundle back into its tape and report as new files, identical to what was packed. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
68. `inspect --failures` lists each failed drive with its map and reasons and a tally of the failure reasons (`failedDrives`, `failureTally` in `scripts/submission_tools.mjs`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
69. `inspect --shares` reports who made the decisions over the whole submission, weighted by each drive's decision count, and how many drives report none (`decisionShares`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
70. `driver_submission.mjs size --bundle FILE` states what publishing adds to the repository: the gzipped tape and the report measured as `publish` writes them, and the largest drives (`bundleSizes`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
71. `size --max-kib N --check` exits with status 1 when a bundle is over its budget (1,024 KiB by default) and names the largest drive. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
72. `driver_submission.mjs summary --bundle FILE` prints a Markdown card for a pull request: driver, track, suite and leaderboard section, drives passed, who decided, cost, source, runtime, repository growth, the bundle's SHA-256 and each failed drive. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
73. `summary --out card.md` writes the card to a new Markdown file and `--submitter` adds the handle, checked as `publish` checks it. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
74. `driver_submission.mjs diff --bundle A --against B` lists the manifest fields and drives that differ between two bundles, with regressions and fixes, and says when the two are not like for like (`bundleDiff`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
75. `diff --check` exits with status 1 when a drive that passed in the first bundle fails or is missing in the second. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
76. `driver_submission.mjs checklist --bundle FILE` ticks every item a maintainer looks at (a clean source commit, no stopped drive, lockstep, who decided, size) and `--check` exits with status 1 on an unticked one. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
77. The checklist says where the leaderboard will list the run: a complete numbered suite ranks with that suite, anything else goes under Custom runs with the first reasons (`placement`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
78. The checklist scans every string in a bundle for an API key, a token, a home folder path and an e-mail address and names where each is, showing only its first characters (`privacyFindings`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
79. The checklist says whether this checkout and runtime (or `--checkout PATH`) can replay the bundle, naming the fields that differ. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
80. `publish --dry-run` checks the handle, the output path and the bundle as `publish` does and prints the two files it would write with their sizes, without a replay, a server or a file. Validated by: `scripts/test_k3_outside-drivers_submission.mjs` and `scripts/test_submission_bundle.mjs`.
81. A refused submitter handle now suggests a usable one ("@Driving Team" gives `driving-team`; `suggestHandle`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
82. `pack` prints the bundle's SHA-256 and size, the checksum a submitter quotes and a maintainer passes to `--expect-sha256`. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
83. `pack` onto an existing file names the option and file and says to name a new one, where it printed a raw `EEXIST` error. Validated by: `scripts/test_k3_outside-drivers_submission.mjs` and `scripts/test_cli_tooling.mjs`.
84. `driver_submission.mjs audit` checks every published submission without replaying it: dated folders, file names, the format and handle, the tape beside each report and its SHA-256 (`auditSubmissions`). Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
85. The audit reports a tape with no report beside it and one driver published twice for a track and suite on the same day. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
86. `driver_submission.mjs doctor` checks the machine before recording: Node 22, a clean git checkout and the arena runner, each on its own line. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
87. `doctor --port N` also checks that the local server answers, and reports an unreachable one as an item to fix instead of failing. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
88. A mistyped `driver_submission.mjs` command names the nearest one ("verfy": did you mean verify?) before the usage. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
89. `driver_submission.mjs help COMMAND` and `COMMAND --help` print that command's usage lines alone. Validated by: `scripts/test_k3_outside-drivers_submission.mjs`.
90. `scripts/driver_report.mjs --comparison FILE` reads a comparison saved by `check_driver.mjs --out` without a server and prints, per track, the pass count and where the driver is ahead of or behind Rules, the cautious starter and each published driver (`comparisonStanding`). Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
91. `driver_report.mjs --markdown` prints one table per track with each drive's verdict beside the other drivers', and `--summary FILE` appends it. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
92. `driver_report.mjs --against EARLIER` lists what moved since an earlier comparison of the same driver: drives fixed, broken, added and removed (`comparisonDelta`). Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
93. `driver_report.mjs --check-regressions` exits with status 1 when the saved comparison has a drive Rules passes and the driver fails, and says when the comparison has no Rules baseline. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
94. `driver_report.mjs --check-broken` exits with status 1 when a drive that passed in the earlier comparison fails now. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
95. `driver_report.mjs --track` and `--json` show one track or print the standing as `jev-driver-report/1`, and `readComparison` says what a wrong file is missing. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
96. `docs/agents.md` gains "From a scaffold to a verified bundle", the one documented path from an empty file to a verified bundle; the check holds its ten steps in order. Validated by: `scripts/test_k3_outside-drivers_report.mjs` and `tests/test_doc_links.py`.
97. `docs/agents.md` documents the driver kit with a table of its functions, and the check fails when an exported function is missing from it. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
98. `docs/agents.md` documents offline conformance with every check, source finding and option, and the starter templates; the check fails when one is added without its line. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
99. `docs/agents.md` documents the submission tools and the saved-comparison report, states how much a submission adds to the repository and what the privacy scan looks for; the check holds every command and option. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.
100. `docs/agents.md` gains a troubleshooting table of twelve messages with their cause and fix, and the check fails when a message is no longer one the tools print. Validated by: `scripts/test_k3_outside-drivers_report.mjs`.

## Check times

Measured on Boat (`default`, 4 vCPUs, Node 22.23.5), one at a time:

| Check | Seconds |
|---|---|
| `scripts/test_k3_outside-drivers_kit.mjs` | 0.1 |
| `scripts/test_k3_outside-drivers_conformance.mjs` | 2.2 |
| `scripts/test_k3_outside-drivers_scaffold.mjs` | 2.0 |
| `scripts/test_k3_outside-drivers_submission.mjs` | 6.7 |
| `scripts/test_k3_outside-drivers_report.mjs` | 0.7 |

## Shared files touched

None. Every edited file is in this area: `scripts/check_driver.mjs`, `scripts/driver_scaffold.mjs`, `scripts/driver_comparison.mjs`, `scripts/driver_submission.mjs` and `docs/agents.md`. The new files are `static/js/agents/kit.js`, `scripts/driver_conformance.mjs`, `scripts/driver_report.mjs`, `scripts/submission_tools.mjs` and the five checks.
