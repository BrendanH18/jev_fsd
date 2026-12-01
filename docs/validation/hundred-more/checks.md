# Triage saved Node check reports

Download the `node-checks-*` artifacts from the Demo workflow or save a targeted
local run with `node scripts/node_checks.mjs --json checks.json -- FILE...`.

```sh
node scripts/check_report.mjs --reports shard-0/checks.json,shard-1/checks.json
node scripts/check_report.mjs --reports current.json.gz --baseline earlier.json --sort change --limit 10
node scripts/check_report.mjs --reports attempt-1.json,attempt-2.json --json --status flaky
node scripts/check_report.mjs --reports current.json --rerun-report selected.json
node scripts/node_checks.mjs --rerun selected.json --include-skipped
```

Use comparable runners and configurations when comparing durations. Timing summaries include
every executed observation. A missing check means the supplied reports did not contain it.
Pass plus skip is a pass, while fail plus skip is a failure. Selecting `--status failed` shows
checks that never passed in the supplied runs. Select `--status flaky` for checks that both
passed and failed. `--limit` only shortens the display. `--check` and the rerun report use the
full filtered selection.

Rerun exports require repository-relative `scripts/test_*.mjs` paths. Reports
with absolute paths can still be inspected and compared by their recorded paths.

76. Combine artifacts from separate shards or repeated attempts in one view.
77. Read compressed reports directly alongside ordinary JSON.
78. Reject repeated observations of a check within one report.
79. Count checks by observed outcome, including skips.
80. Identify checks that both passed and failed across reports.
81. Identify checks that failed every time they ran.
82. Count recorded timeouts per check.
83. Count recorded interruptions per check.
84. Count terminations by signal per check.
85. Count executions whose captured output was truncated.
86. Calculate the median elapsed time for each check.
87. Show the observed duration range across runs.
88. Compare median elapsed time in seconds with an earlier report set.
89. Compare median elapsed time as a percentage where the baseline is positive.
90. Flag a check that passed in the baseline and now has a failure.
91. Flag a previously failing check that now passes consistently.
92. Identify checks present only in the current reports.
93. Identify checks present only in the baseline reports.
94. Filter the report by a literal substring of a check's path.
95. Filter the report by outcome, including skipped and flaky selections.
96. Rank details by duration, timing change, or failure count.
97. Limit the displayed rows while keeping totals over the full selection.
98. Emit structured JSON for use in another report or script.
99. Export selected repository checks for the existing failure and skip rerun workflow.
100. Return a failing exit status when the selected checks include a failure.
