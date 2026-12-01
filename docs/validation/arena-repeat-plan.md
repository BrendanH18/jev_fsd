# Open-track arena repeat plan

The [experiment definition](arena-open-repeats-v2.json) for [roadmap 7.5](../../ROADMAP.md#phase-7-results-that-hold-up)
calls for three repeats each of Jev and Claude Haiku 5.5 on the [v2 arena](../../data/suites/v2.json).
The plan was first written for suite `v1` and reissued for `v2` on 27 November 2026, before any repeat
was recorded: `v2` has the same drives, and exists because the
[lane-join parity fix](lane-join-parity-2026-11-26.md) changed results under `v1`'s conditions.
Each recording covers the 60 authored challenges and both road tests on the open track with the
lockstep clock, for 372 drives in total. Claude uses the Claude Platform at low effort.

Before recording, run the offline preflight from the clean checkout and exact Node 22 release you
want all six repeats to use. Supply the resolved Jev model ID and the approved per-drive reserve.
The preflight writes `repeat-plan.json` with the commit, Node and V8 versions, and both drivers'
settings. It refuses to proceed if a planned output already exists and prints one recording
command per repeat. It needs no server or credentials.

```sh
repeat_dir=$(mktemp -d)
node --experimental-default-type=module scripts/preflight_repeats.mjs \
  --dir "$repeat_dir" --jev-model "$jev_model" --reserve "$reserve_usd"
```

Add `--dry-run` to preview the plan and check output paths without writing anything. Add `--json`
for machine-readable paths, drive counts and command arguments. Use `--port` if the recording
server will use a port other than 8331.

Use a dedicated live Boat sandbox and a loopback server for each repeat after the owner approves
the repeat budget. In each sandbox, check out the pinned commit, use the pinned Node release,
configure the pinned driver, and set `JEV_FSD_BUDGET_USD` before starting the server on the port used in preflight.
Create the output directory at the same absolute path with the recording and summary paths still
vacant, then run that repeat's printed command from the repository root. Collect the tapes and
summaries in the preparation directory. Keep every completed repeat, including drives that failed
or fell back. If the reserve stops a run between drives, retain and disclose the incomplete attempt
separately. Keep the total within the approved budget and verify recorded usage against the
providers' charge. The repeat budget remains open in [D7](../../ROADMAP.md#open-decisions).

The workspace inventory checks collection progress offline.

```sh
node --experimental-default-type=module scripts/repeat_workspace.mjs \
  --plan "$repeat_dir/repeat-plan.json" --verify
```

Omit `--verify` for a quick file inventory. Use `--check` to require complete tape/report pairs or
`--driver ID` to scope the output. Add `--json` for machine-readable statuses and command arguments.
The workspace lists exact replay commands for complete tapes and a comparison command when all
planned tapes are complete and the comparison path is free.

Replay all six recordings offline with `arena_node.mjs --replay "$recording" --check replay`
on the declared tree and runtime. Then compare them with the pinned plan. The comparison checks
the authored drives and map fingerprints against the suite, checks source and runtime provenance,
and requires matching model, prompt and provider settings per driver. Publish the pinned plan with
the report.

```sh
node --experimental-default-type=module scripts/compare_repeats.mjs \
  --plan "$repeat_dir/repeat-plan.json" --json "$repeat_dir/repeat-report.json" \
  "$repeat_dir"/*.tape.json.gz
```

Publish each driver's score and pass count with its minimum, mean and maximum. Use `by_drive`
to check which failures and score differences recur on the same drive. Report flagged choices
per decision, audited counts or durations, emergency-brake interventions, fallbacks, model share
and cost separately. A flag records a predicted rule violation if the manoeuvre runs to completion.
The audit records what happened on the drive. With three repeats, report the observed range and
identify gaps whose ranges overlap.
