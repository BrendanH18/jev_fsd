# Developer tooling, CI, test infrastructure and docs

The area gained tools for ROADMAP item 5.7 and the weekly triage: a changelog reader and checker, a reader of the workflow files, and a triage tool that turns the weekly soak and the benchmark reports into items with their Boat commands. The repository rules grew from 34 to 58 and can be run by group, by changed files and against a baseline. The Node check runner can reproduce a CI shard and hold checks to a time budget. New pages describe CI and list every script, and the Lint, soak and benchmark workflows now report the changelog line, the week's triage and whether a release is due.

1. `scripts/changelog.mjs` reads `CHANGELOG.md` into sections with their dates and entries (continuation lines and nested bullets joined, `###` groups kept), and `--list` prints each section with its date and entry count. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
2. `changelog.mjs --check` reports a missing, misplaced or second `Unreleased` section, a first line that is not `# Changelog`, and text above the first section. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
3. `--check` reports a section heading that is not `Unreleased`, `X.Y.Z` or `X.Y.Z (D Month YYYY)`, a date that is no calendar date, and a release with no entries. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
4. `--check` reports releases that do not run newest first, a version given twice, a release dated after a newer one, and an undated release above a dated one. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
5. `--check` reports a release dated in the future, measured from `--today` or the current date. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
6. `--check` reports an entry repeated word for word elsewhere in the file, whatever its line wrapping, and names the first copy's line and release. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
7. `--check` compares the newest release with the version in `pyproject.toml`, and `--github` prints every finding as an annotation on its line. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
8. `changelog.mjs --stats` prints each release's entry count and the days since the release before it, and the number of unreleased entries. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
9. `--unreleased` and `--notes VERSION` print one section's Markdown, ready for a GitHub release body; `--base-url` makes its relative links absolute. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
10. `--since VERSION` prints every section newer than a release, for upgrade notes. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
11. `--find TEXT` prints the entries containing a phrase with the release each shipped in, and exits 1 when none does. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
12. `--next major|minor|patch` prints the version that follows the newest release. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
13. `--due` says whether the monthly release is due: the unreleased entries waiting and the days since the newest dated release against `--days` (31). `--strict` exits 1 when it is, and `--github` prints a notice or warning. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
14. `--pr-line --changed LIST` says whether a list of changed files needs a changelog line (app, server, tool and reference changes do; tests, CI and dated records do not) and warns when `CHANGELOG.md` is not among them. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
15. `--pr-line --base REF` compares the working tree with a git revision and names the entry the change added under `Unreleased`, so an edit elsewhere in the changelog does not count as the line. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
16. `--cut VERSION` prints the changelog with `Unreleased` cut into a dated release, and `--write` rewrites the file. It refuses an empty `Unreleased`, a version that does not follow the newest release, and a date before it. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs`.
17. `scripts/workflow_tools.mjs` reads the workflows' YAML without a dependency: block and flow collections, quoted and plain scalars, folded and literal blocks and comments, with the line of every key. It refuses anchors, tags, tabs, duplicate keys and multi-line flow collections instead of guessing. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
18. `matrixLegs()` expands a job's matrix as GitHub does (lists multiplied, excludes dropped, includes extending or adding legs), and `workflow_tools.mjs --legs FILE` prints one workflow's legs. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
19. `workflow_tools.mjs --schedule` prints the scheduled runs in week order with their UTC weekday and time, read from each cron line. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
20. `workflow_tools.mjs --actions` lists every action the workflows use with its pinned commit, version comment and users, and marks an action pinned to more than one commit or to none. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
21. `workflow_tools.mjs --required` lists the gate jobs (the required checks) with the jobs each waits for and any job a gate does not wait for. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
22. `namedLegs()` gives each soak leg the benchmark or soak command its job runs, with the leg's env values and `read -r -a` arrays written in and the CI-only summary option removed. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
23. `workflow_tools.mjs --map` prints every workflow with its triggers, jobs, matrix leg counts, time limits, needs, required gates and report-only jobs, as text, Markdown or JSON. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
24. `scripts/triage.mjs --soak SUMMARY` turns the weekly soak's summary into triage items: one per failed route, per harness failure and per leg or configuration without a result. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
25. Each triage item carries the command that reruns its configuration or route on Boat, built from the soak workflow's own command with the server started first. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
26. `triage.mjs --bench REPORT[,REPORT]` adds the failed routes of benchmark reports (the Monday matrix), named by their conditions; a Rules drive carries its rerun command and a paid model drive carries none. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
27. Triage items have ids that stay the same from week to week whatever the leg order, and whatever reasons a failing route gives that week. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
28. Each triage item names a first step for its kind of failure (a thrown step, a collision, a stall, a harness failure or a road-rule audit). Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
29. The triage groups routes that fail for the same reason across legs, most routes first, since one cause is likely. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
30. `triage.mjs --previous LAST.json` marks each item new or recurring with its week count and first week, and lists last week's items that no longer fail. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
31. An item failing `--overdue` weeks in a row (3) is marked overdue and sorted first. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
32. An item that failed, passed for a week and fails again is marked flaky and keeps its first week. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
33. `triage.mjs --format issue` prints a weekly GitHub issue: a checklist with each item's first step and Boat command, the shared reasons, the fixed items and a link to the run (`--run`). Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
34. `triage.mjs --format roadmap` prints one line per failed drive in the form ROADMAP 1.8 takes for a failure that is recorded and not fixed. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
35. `triage.mjs --format markdown` prints the week's table for a run summary, with the counts since last week. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
36. `triage.mjs --check any|new|overdue` exits 1 on any item, an item not in last week's triage, or an overdue one, and `--only KIND` keeps drive, harness or coverage items. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
37. `scripts/check_support.mjs` gives the tooling checks one named-test runner that refuses a repeated name and a file in which no test ran, a throwaway file tree (optionally a git repository) removed on exit, and a CLI runner that returns the exit status and output. The development guide documents it. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs` and `scripts/test_k3_tooling-docs_triage.mjs`.
38. New repository rule `workflow-yaml`: every workflow and `.github` YAML file parses, and no mapping gives a key twice (GitHub keeps the last one silently). Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
39. New rule `run-expressions`: a workflow `run:` script holds no `${{ }}` expression, which GitHub pastes into the shell before it runs; the value goes through the step's `env:`. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
40. `demo.yml`'s Node checks step passed `${{ matrix.shard }}` inside its script, which the new rule found; the shard now comes through `env: SHARD`. Validated by: `scripts/test_k3_tooling-docs_rules.mjs` and `scripts/test_ci_shard.mjs`.
41. New rule `gate-needs`: a gate job (a required check) waits for every other job of its workflow, so a new job cannot be left out of the gate without failing Lint. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
42. New rule `workflow-permissions`: each workflow grants read-only permissions at the top, and write scopes are named by the job that needs them. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
43. New rule `schedule-spread`: scheduled workflows start off the hour, the benchmark workflows run on different weekdays, and every cron line is one the tools can read. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
44. New rule `action-versions`: an action is pinned to one commit and one version comment in every workflow that uses it. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
45. New rule `required-checks`: every job has a name, and each check `AGENTS.md` says the main ruleset requires is the name of a job in a workflow that exists. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
46. New rule `run-pipefail`: a workflow script that pipes one command into another sets `pipefail`, so a failing first command fails the step. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
47. New rule `artifact-names`: a matrix job names its uploaded artifact for the leg, since two legs uploading one name fail the second upload. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
48. New rule `report-only-jobs`: a job with `continue-on-error: true` is read by a later job, so a report-only failure is listed somewhere. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
49. New rule `shell-syntax`: every tracked shell script parses under `bash -n`. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
50. New rule `json-syntax`: tracked JSON outside the data and vendored trees parses, with the line of the first error. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
51. New rule `portable-paths`: no tracked symbolic link, no two paths that differ only by case, and no name Windows refuses. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
52. A root `.editorconfig` gives editors the indent, line width and line endings Biome and Ruff enforce, and the new rule `editorconfig` fails when it is missing or disagrees with `biome.jsonc` or `pyproject.toml`. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
53. A root `.gitattributes` marks the vendored and generated trees so GitHub folds them in a pull request's diff, and the new rule `generated-attributes` fails on an unmarked tree or a pattern that matches no tracked file. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
54. New rule `changelog`: the structure `changelog.mjs --check` checks is now part of the repository rules the Lint job runs. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
55. New rule `doc-tables`: every row of a Markdown table has as many cells as its header, with escaped pipes and code spans read as GitHub reads them. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
56. New rule `doc-fences`: every fenced code block in a Markdown file closes. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
57. New rule `doc-http-links`: links in the docs use https, except to this machine. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
58. New rule `empty-checks`: every Python test file defines a test and every Node check asserts something, so a file that can only pass is refused. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
59. New rule `tool-usage`: a script's usage text lists every option it parses. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
60. New rule `ci-doc`: the workflow table in `docs/reference/ci.md` is the one the workflow files generate, so the page cannot go stale. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
61. Repository rules belong to one of four groups (ci, docs, tests, repo); `check_repo.mjs --group NAME` runs one group and `--list` prints each rule's group. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
62. `check_repo.mjs --changed FILES` and `--since REF` keep only the findings in the files a change touched. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
63. `check_repo.mjs --timings` prints each rule's run time, slowest first. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
64. `check_repo.mjs --save-baseline FILE` records today's findings and `--baseline FILE` fails only on new ones, matched by rule, file and message so a moved line is not new. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
65. `check_repo.mjs --summary PATH` appends a Markdown table of the rules that found something and their findings. The Lint job uses it to show the findings in the run summary, and the development guide lists every rule, group and option. Validated by: `scripts/test_k3_tooling-docs_rules.mjs` and `scripts/test_k3_tooling-docs_docs.mjs`.
66. `node_checks.mjs --shard I --shards N` runs exactly the files CI's shard runs, in CI's plan, to reproduce a failed shard on Boat. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
67. `node_checks.mjs --max-seconds S` fails a passing check that takes longer than S seconds and lists it in the JSON report. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
68. The Node checks' run summary names the passing checks that took over twice their time in the timing table. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
69. `ci_shard.mjs --from-run` takes a comma-separated list of shard reports and overlays all their times at once. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
70. `ci_shard.mjs --suggest S` prints the fewest shards whose slowest shard is estimated at S seconds or less, or says that one check alone is longer. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
71. `scripts/safe_assert.mjs` exports `near(actual, expected, tolerance)`, which compares numbers within a tolerance, refuses a value that is not a number and reports the difference. The development guide documents it. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
72. New page `docs/reference/ci.md`: what each workflow runs and when, the required checks and their gates, the week's scheduled runs, where each job's report is and how to rerun one failing check, and the rules a workflow change must keep. The reference index and the contributing guide link it. Validated by: `scripts/test_k3_tooling-docs_rules.mjs` and `scripts/test_k3_tooling-docs_docs.mjs`.
73. `workflow_tools.mjs --doc --write` rewrites the generated workflow table of the CI page between its markers and `--doc --check` exits 1 when it is stale. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
74. New tool `scripts/inventory_check.mjs` checks a batch inventory's format: a title, an opening paragraph, entries numbered without a gap, each ending `Validated by:`, no em dash, no repeated or thin entry, and with `--count N` the exact number of entries. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
75. `inventory_check.mjs` resolves the checks each entry names and reports one that does not exist; `--github` annotates the entry's line. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
76. `inventory_check.mjs` checks the `Check times` section: every new Node check of the area is listed with its seconds, none reaches the limit (30 s) and the area adds at most five. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
77. `inventory_check.mjs --batch DIR` checks every area of a batch, prints each area's entry count and the total, and with `--areas N` requires that many inventories. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
78. New tool `scripts/script_index.mjs` builds a table of the tools in `scripts/` from the comment or docstring at the top of each file; `--missing` lists the tools that open with none and `--write` and `--check` keep a page current. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
79. New page `docs/reference/scripts.md` lists all 102 tools with what each does. The reference index links it. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
80. New rule `script-index`: the table of the script index page is the one the scripts generate, so a new tool cannot be left out. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
81. New tool `scripts/doc_tools.mjs --links-to PAGE[#ANCHOR]` lists every link to a page or to one heading before it is renamed, and refuses an anchor the page does not have, naming the nearest ones. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
82. `doc_tools.mjs --orphans` lists the pages under `docs/` that no other page links to, and `--check` exits 1 when there is one. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
83. `doc_tools.mjs --outline PAGE` prints a page's headings with the anchor GitHub gives each, repeated headings numbered. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
84. `doc_tools.mjs --stats` prints the number of pages, words and links to repository files, and the longest pages. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
85. New repository rule `console-imports`: a console import named in the docs or a module's comments must be a path the server serves and a file that exists. Validated by: `scripts/test_k3_tooling-docs_rules.mjs`.
86. The development guide has a "Changelog and releases" section: what needs a line, every mode and option of `changelog.mjs`, and the steps of a release. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
87. The development guide has a "Weekly triage" section: where the week's list comes from, what an item holds, how items are marked from week to week and how one is closed. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
88. `scripts/workflow_tools.mjs --job FILE[:JOB] [--leg N]` prints the commands a CI job runs, with its matrix leg filled in, so a failed job can be reproduced. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
89. New issue template "Weekly triage" with the command that writes its body and the rule for closing an item. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
90. The Lint job tells a pull request whether its change needs a changelog line and whether it added one, as a notice or a warning that never fails the check. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
91. `scripts/doc_tools.mjs --retarget OLD --to NEW [--write]` points every link to a moved page or renamed heading at its new place. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
92. The weekly soak's summary job writes the week's triage table to the run summary and adds `triage.json` and a ready issue body to the `soak-summary` artifact. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
93. The weekly soak run says whether the monthly release is due. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
94. A failed benchmark leg writes its failed routes, each with its first step and Boat command, to the run summary; the hard city slice does the same. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
95. `CONTRIBUTING.md` says when a change needs a changelog line and how to check, and where a failed CI run's report is. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
96. `scripts/node_checks.mjs --budget S` keeps the shortest of the chosen checks whose measured times add up to S seconds at most. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
97. `triage.mjs --hard REPORT` reads the hard city slice's report: one item per failed route of each configuration and one per configuration the harness could not run. Validated by: `scripts/test_k3_tooling-docs_triage.mjs`.
98. `import_graph.mjs --check` reports app code under `static/js/` that imports a browser test module. Validated by: `scripts/test_k3_tooling-docs_runner.mjs`.
99. The development guide has a "Writing a repository rule" section: the view a rule gets, its group, its test and its table row. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.
100. `scripts/script_index.mjs --find TEXT` lists the tools whose name, description or options mention every word of TEXT, with the matching options. Validated by: `scripts/test_k3_tooling-docs_docs.mjs`.

## Check times

Measured on Boat (`default` sandbox, Node 22), one at a time.

- `scripts/test_k3_tooling-docs_changelog.mjs`: 1.0 s
- `scripts/test_k3_tooling-docs_triage.mjs`: 0.9 s
- `scripts/test_k3_tooling-docs_rules.mjs`: 2.0 s
- `scripts/test_k3_tooling-docs_runner.mjs`: 9.3 s
- `scripts/test_k3_tooling-docs_docs.mjs`: 1.6 s

## Shared files touched

- `.github/workflows/lint.yml`: the checkout fetches two commits, the repository rules step writes a run summary, and a report-only "Changelog line" step runs on pull requests.
- `.github/workflows/soak.yml`: the `Soak summary` job sets up Node 22, writes the weekly triage and the release notice, and uploads `triage.json` and `triage-issue.md` in the `soak-summary` artifact.
- `.github/workflows/bench.yml`: two report-only steps write a failed leg's triage to the run summary.
- `.github/workflows/demo.yml`: the Node checks step takes its shard through `env: SHARD`. No job was added, so no gate's `needs` changed.
- `scripts/check_repo.mjs`: registers the rules of `scripts/check_repo_more.mjs` and gains the group, changed-files, timing, baseline and summary options.
- `scripts/node_checks.mjs`, `scripts/ci_shard.mjs`, `scripts/import_graph.mjs`, `scripts/safe_assert.mjs`: the options and the export the entries above name.
- `scripts/test_ci_shard.mjs` and `scripts/test_k2_tooling-docs_repo.mjs`: one pattern each, to accept the reworded workflow steps.
- `scripts/bench_selection.mjs`, `scripts/bench_trace_profile.mjs`, `scripts/cli_tools.mjs`, `scripts/driver_scaffold.mjs`, `scripts/driver_submission.mjs`, `scripts/render_actor_test_support.mjs`, `scripts/repeat_workspace.mjs`, `scripts/suite_artifact_matrix.mjs`: an opening comment only.
- `docs/reference/development.md`, `docs/reference/README.md`, `CONTRIBUTING.md`: new sections, rows and links.
- New root files `.editorconfig` and `.gitattributes`, and `.github/ISSUE_TEMPLATE/weekly-triage.md`.
- `scripts/ci_test_times.json` is not touched: the parent adds the five times above after the merge.
