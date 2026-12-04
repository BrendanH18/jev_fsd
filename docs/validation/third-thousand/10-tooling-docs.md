# Developer tooling, CI, test infrastructure and docs

Work in progress: this inventory grows with each commit on the branch until it holds 100 entries.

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
37. `scripts/check_support.mjs` gives the tooling checks one named-test runner that refuses a repeated name and a file in which no test ran, a throwaway file tree (optionally a git repository) removed on exit, and a CLI runner that returns the exit status and output. Validated by: `scripts/test_k3_tooling-docs_changelog.mjs` and `scripts/test_k3_tooling-docs_triage.mjs`.

## Check times

To be measured.

## Shared files touched

None so far.
