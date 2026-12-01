# Matched Arena repeat evidence

[The Arena evidence report](../../../scripts/arena_evidence.mjs) adds 250 named views for
[repeat runs](../../../ROADMAP.md#phase-7-results-that-hold-up) and
[the harder test](../../../ROADMAP.md#phase-9-a-harder-test). A view combines one of ten Arena drive
panels with one of 25 measures. Each view reports measurement coverage, an estimate for each
recording and its spread across recordings, and the range and direction of gaps between drivers.
The command works offline with Arena model tapes and requires no server or provider credentials.

Use the pinned plan to check coverage, source, runtime and driver settings before measuring the
planned repeats. JSON is the default. Use Markdown for a compact table of the selected results.

```sh
node --experimental-default-type=module scripts/arena_evidence.mjs --list
node --experimental-default-type=module scripts/arena_evidence.mjs \
  --plan "$repeat_dir/repeat-plan.json" --panel all,judgment --metric score,pass-rate,flags \
  "$repeat_dir"/*.tape.json.gz
node --experimental-default-type=module scripts/arena_evidence.mjs \
  --published --panel all,parking --metric pass-rate,flags,safety-brakes --markdown \
  data/recordings/jev-open-2026-11-20.json.gz \
  data/recordings/claude-haiku-open-2026-11-20.json.gz
```

## View inventory

The view ID is `PANEL/METRIC`. The order below matches `--list`. The panel ranges are local
to this inventory, with the 25 metrics in the order shown.

| Views | Panel ID | Drive selection |
| --- | --- | --- |
| 001–025 | `all` | Every drive in the shared Arena recording scope. |
| 026–050 | `challenges` | IDs from the standard challenge catalog. |
| 051–075 | `road-tests` | IDs of authored road tests. |
| 076–100 | `parking` | Matching authored configurations whose finish requires parking. |
| 101–125 | `dry` | Recorded dry setups. |
| 126–150 | `rain` | Recorded rain setups. |
| 151–175 | `fog` | Recorded fog setups. |
| 176–200 | `snow` | Recorded snow setups. |
| 201–225 | `overnight` | Starts from 22:00 to 05:59 according to the recorded clock setting. |
| 226–250 | `judgment` | Matching authored configurations with the catalog's “Judgement” difficulty. |

| Metric ID | What the estimate measures |
| --- | --- |
| `pass-rate` | Share of attempts that passed, as a percentage. |
| `arrival-rate` | Share of attempts that reached the destination, as a percentage. |
| `score` | Mean of the displayed drive scores, in points. |
| `progress` | Mean route progress, with arrival counted as 100%. |
| `pace` | Mean displayed pace score, in points. |
| `comfort` | Mean displayed comfort score, in points. |
| `margin` | Mean displayed safety-margin score, in points. |
| `elapsed-time` | Mean elapsed simulation seconds per drive, including failed attempts. |
| `distance` | Mean driven metres per attempt. |
| `collisions` | Mean recorded collisions per drive. |
| `at-fault` | Mean recorded at-fault collisions per drive. |
| `red-lights` | Mean audited red light violations per drive. |
| `stop-signs` | Mean audited stop sign violations per drive. |
| `failed-to-yield` | Mean audited failures to yield per drive. |
| `off-road` | Mean seconds driven off the road per attempt. |
| `speeding` | Mean seconds spent speeding per attempt. |
| `safety-brakes` | Safety-brake interventions per 100 decisions. |
| `hard-brakes` | Hard brakes per kilometre driven. |
| `jerk` | Mean recorded per-drive RMS jerk in m/s³. |
| `fallbacks` | Recorded fallbacks per 100 decisions. |
| `model-share` | Percentage of classified decisions made by the model. |
| `partial-share` | Percentage of model decisions that used a default for a secondary question. |
| `flags` | Open-track flagged choices per 100 decisions. |
| `calls` | Model calls per 100 decisions. |
| `cost` | Mean recorded USD cost per drive. |

## How to read the evidence

The recordings must agree on the simulation source revision, engine, study conditions, maps,
authored drives, mode and track. Repeats of a single driver must also agree on model, prompt and
provider settings. `--published` accepts one repository recording per driver at a shared source
revision, using the generated results index to identify older recordings and cross-check their
published verdicts, maps, versions and durations. This includes curated model submissions under
their published driver IDs. The index and each input tape must match the committed bytes at the
checkout's `HEAD`. These are single-run observations.

Panels may overlap. Parking and judgement use current metadata only when the recorded ID, map,
seed, version, weather and start time match it. The report lists drives whose authored panel
membership could not be checked. Each view uses drive IDs with the required measurements in
every supplied recording. A recording lists its own missing measurements, and every driver
is measured on the same matched ID set. A zero count is a measurement. A zero total exposure
yields an unmeasured rate. Exposure-based rates sum numerators and denominators before dividing,
and `exposed_drives` counts positive denominators.

Score views use the displayed per-drive components from the shared score formula and require
the supporting measurements. Their mean can differ slightly from a driver score rounded after
aggregation. The unit, numerator and denominator accompany each estimate. Use the pass-rate
and arrival views alongside pace and elapsed time when failed drives run for a shorter time.

A pair's gap is left driver minus right driver. The report compares every available repeat on the
left with every available repeat on the right on the same drive IDs. Recording order does not
pair the repeats. The report counts positive, tied and negative gaps, and identifies how the
observed ranges meet. A single measured recording per side is labeled `observed`. A pair is
labeled `repeated` only with at least two measured recordings on each side. These are descriptive
ranges across the supplied recordings. Pairings share recordings and do not provide independent
samples for a significance test. For pass rate and score, the report gives up to five drives whose
omission changes the mean gap most, with the direction and the revised gap.

[The focused check](../../../scripts/test_arena_evidence.mjs) exercises all 250 views with synthetic
recordings and the checked repeat plan. A Boat run on the checked-in Jev and Claude Haiku tapes
returned an observation for each of the 250 views, including 62 and 61 passes and 8 and 216 flagged
choices across the 62 matched drives. The live runs specified in the
[repeat plan](../arena-repeat-plan.md) are still due.
