# Weekly city soak history

Roadmap [1.8](../../../ROADMAP.md#phase-1-make-the-default-world-pass) calls for
triaging failures that show up on maps and configurations outside the blocking
city gate. [Soak history](../../../scripts/soak_history.mjs) compares saved
results of the scheduled [City interaction soak](../../../.github/workflows/soak.yml)
without a server, provider credentials, or a new drive.

Download the raw `soak-0` through `soak-7` artifacts for each run into its own
directory. Each artifact contains `soak.json`. GitHub retains these raw
artifacts for 14 days, so keep local copies for a longer history. A directory
with some shards missing works, as does a single raw JSON or JSON.gz file.
Use the workflow run date in UTC as the label. The report sorts the labels
and compares the latest two supplied dates. A manual rerun on the same date
needs a choice of which attempt to keep.

```sh
node --experimental-default-type=module scripts/soak_history.mjs --catalog
node --experimental-default-type=module scripts/soak_history.mjs \
  --weeks 2026-11-19=week-1,2026-11-26=week-2 \
  --config city/toronto/seed-2,pairwise-v1-1-4/kitsilano/seed-1 \
  --view route-coverage,recurring-failures,latest-changes
node --experimental-default-type=module scripts/soak_history.mjs \
  --weeks 2026-11-26=week-2 --view artifact-coverage --check coverage --json
```

The inventory covers the two routes in each of the 25 dry map/seed and
feature-pair configurations in the weekly eight-shard plan. The four
parking and night suites have separate `run.json` artifacts. Their verdicts,
and the retained `soak-summary` artifacts, still use the
[weekly summary and its comparison](../../reference/benchmarks.md#select-and-rerun-soak-configurations).

Each configuration has ten selectable views. Run `--catalog --json` for the
250 configuration-and-view entries and use `--config` and `--view` to narrow
that inventory or the report.

| Configurations | Scope | Views per configuration |
| --- | --- | --- |
| 12 city samples | Kitsilano, Toronto, Calgary and Victoria with seeds 1, 2 and 3 | 10 |
| 13 feature-pair configurations | `pairwise-v1-1-0` through `pairwise-v1-1-12`, on Kitsilano with seed 1 | 10 |

| View | Recorded evidence |
| --- | --- |
| `artifact-coverage` | Each date's status, including missing shard, unreadable shard, skipped or absent configuration, harness error and incompatible conditions. |
| `route-coverage` | Expected, observed and missing route IDs, and the number of unexpected IDs excluded from the report. |
| `drive-verdicts` | Passing and failing drives under the complete benchmark verdict. |
| `harness-errors` | Dates affected by a benchmark subprocess error or early stop. |
| `simulation-errors` | Routes that recorded a thrown simulation error. |
| `deadlocks-and-timeouts` | Routes with deadlock overrides or an unfinished arrival, with count and arrival status. |
| `collisions` | Routes with collisions and their collision counts. |
| `rule-audits` | Routes that received non-collision audit verdicts, with their respective reasons. |
| `recurring-failures` | Route-reason pairs seen at least twice and which comparable dates supplied observations and failures. |
| `latest-changes` | Routes that changed pass verdict, plus issue changes such as deadlock overrides on a passing drive. It identifies unmatched route IDs and coverage gaps separately. |

Comparisons require the same benchmark conditions, Node release, map pack
version and bounds, suite label, and saved map and route fingerprints when
available. Older shards record route IDs and five route tags (length, signals,
stops, left turns, right turns). Comparisons between two such shards use that
coarser evidence and label it `route-tags`. A mixed old/new pair reports
different evidence. Missing observations never count as recoveries.

`--check coverage` exits 1 when any selected configuration in the latest
week lacks either route or contains an unexpected result. `--check clean`
also exits 1 if any of those drives recorded an issue, including an audit,
collision or deadlock override. Invalid options or an unusable directly
supplied file exit 2. Reports with an unusable artifact under its named shard
directory mark that shard unreadable.

The [focused check](../../../scripts/test_soak_history.mjs) verifies the exact
inventory and exercises synthetic weeks with missing, corrupt, incompatible
and partial evidence, compressed artifacts, and both matching modes.
In Boat under Node 22.23.5, fresh shard 0 artifacts for the dry Kitsilano
seed 1 city sample and covering row 4 each reported two passing drives and
complete coverage. The city sample also verified that the runner saved both
fingerprints.
