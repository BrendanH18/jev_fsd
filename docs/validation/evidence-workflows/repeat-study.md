# Arena repeat verdicts and collection checks

The [Arena evidence command](../../../scripts/arena_evidence.mjs) can compare every attempt
on the same drive. Its verdict report identifies disagreements that recur and disagreements
that depend on which attempt you pick. It also shows the driving measurements behind each
verdict.

For the [open-track repeat study](../arena-repeat-plan.md), use the pinned plan with the
collected recordings:

```sh
node --experimental-default-type=module scripts/arena_evidence.mjs \
  --verdicts --plan "$repeat_dir/repeat-plan.json" "$repeat_dir"/*.tape.json.gz
```

Add `--drive fog-junction,door-zone` to inspect specific drives and `--markdown` for
verdict tables. The JSON output includes each repeat's timestamp and content hash,
unique failure reasons, recorded audit counters, safety-brake interventions, fallbacks,
and flagged choices per 100 decisions. A zero decision denominator leaves the flag rate
unmeasured. Each recorded failure reason counts at most once per attempt.

For each drive, the report counts four possible outcomes across all pairs of recordings
from different drivers: both passed, both failed, left only passed, and right only
passed. The gap is the difference in their observed pass rates in percentage points.
A direction of `reverses` means each driver passed in at least one pair that the other
failed. `unanimous_difference` means exactly one driver passed in every possible pair.
Each pair is descriptive. At least two attempts per driver are needed for the
`repeated` evidence label.

The same command can inspect the historical open-track publications:

```sh
node --experimental-default-type=module scripts/arena_evidence.mjs \
  --verdicts --published \
  data/recordings/jev-open-2026-11-20.json.gz \
  data/recordings/claude-haiku-open-2026-11-20.json.gz
```

The 62 drives in these publications have one attempt per driver. The report labels their
comparisons `observed`. It requires a matched source revision, engine, track and authored
drive conditions.

During collection, [repeat workspace verification](../../../scripts/repeat_workspace.mjs)
checks each tape's manifest cost against its saved drives. When both artifacts are available,
it also checks each report field against the tape, including failure reasons, interventions
and comparison measurements. The diagnostic identifies the first differing field and drive.
