# Compare saved Node check runs

Use [check report triage](../../../scripts/check_report.mjs) to compare CI artifacts or focused
[Node runner reports](../../../scripts/node_checks.mjs). Pass the report files from each run or shard
as comma-separated groups. The reports and the resulting selection can be plain or compressed JSON.

```sh
node scripts/check_report.mjs \
  --reports current/shard-0.json,current/shard-1.json \
  --baseline baseline/shard-0.json,baseline/shard-1.json \
  --sort clean-change --min-slowdown 0.5 --json
```

The report counts how many supplied files selected each check. It distinguishes a queued skip
from a check absent from a report. An absent check may belong to another shard or selection.
Recognizable historical absolute paths with the matching repository-relative test label
are matched to current Node runner paths.

The original median includes every executed outcome. Passing timing comparisons use only
successful attempts without a timeout, interruption or signal. They compare observations
within matching recorded worker counts, timeouts, Node and V8 versions, platforms and
architectures. The report gives the sample counts on both sides and the number of passing
observations whose settings do not match. Older reports can lack one or more settings.
The JSON field `context_complete` distinguishes those comparisons from ones with every field.
Run these checks under comparable machine load before attributing a timing difference to code.

Failure modes classify exits including their exit codes, signals, timeouts, interruptions,
startup errors and rows that lack a more specific result. The comparison can show a failure
cause changing even when the check fails in both report groups. Use `--failure-mode timeout` to
select current timeout failures and `--transition recovered` to select checks that now pass.
Captured stdout and stderr stay in the original report.

Use `--focus-report` to save a filtered selection for reproduction. It includes every selected
repository check, including passing checks such as matched timing regressions. The display limit
only affects the printed rows.

```sh
node scripts/check_report.mjs --reports current.json --baseline baseline.json \
  --min-slowdown 0.5 --sort clean-change --focus-report focused.json
node scripts/node_checks.mjs --selection focused.json --order input --list
scripts/boat-check.sh -- node scripts/node_checks.mjs --selection focused.json --order input
```

The runner reads repository-relative `scripts/test_*.mjs` paths from a versioned selection.
Use `--rerun-report` for the existing failed-check workflow.
