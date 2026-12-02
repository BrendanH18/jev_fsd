# Practice baselines

The baseline explorer opens 1,240 views from four archived Arena reports. Each report has
62 authored drives, including both road tests. Each drive has five profiles. The reports
share a simulation revision and Node runtime and represent one attempt per driver and track.

| Baseline ID | Report |
| --- | --- |
| `rules-guarded` | [Rules, guarded](../../../data/results/2026-11-21/rules-arena.json) |
| `rules-open` | [Rules, open](../../../data/results/2026-11-21/rules-open.json) |
| `cautious-guarded` | [Cautious, guarded](../../../data/results/2026-11-21/cautious-arena.json) |
| `cautious-open` | [Cautious, open](../../../data/results/2026-11-21/cautious-open.json) |

| Profile | Evidence |
| --- | --- |
| `setup` | Archived map, pack, fingerprint, seed and challenge version alongside the current authored values. Weather, time of day and the parking requirement come from the authored drive. The archive omits those three conditions, so their relationship is unavailable. |
| `pace` | Arrival, elapsed simulation seconds, driven distance, mean speed over the whole drive and reported route progress. A parking result is shown when recorded. |
| `audit` | Pass or fail, reported reasons, collisions and fault, hard-braking events and emergency-brake interventions. The recorded clearance fields can contain a number or a null reading. |
| `scores` | The shared benchmark score, pace, comfort, margin and time lost. The archived score uses the driver's planner snapshot and actual driven distance. These reports lack the driven-corridor score used for direct manual comparison. |
| `decisions` | Decisions per simulation minute, Rules fallbacks and fallback percentage, and flagged selections per 1,000 decisions where the track reports them. Guarded flag counts are unavailable. Open-track zeroes are measured zeroes. |

```sh
node --experimental-default-type=module scripts/practice_baselines.mjs --list
node --experimental-default-type=module scripts/practice_baselines.mjs --list --baseline cautious-open --drive road-test-kitsilano
node --experimental-default-type=module scripts/practice_baselines.mjs --view rules-guarded/door-zone/setup
node --experimental-default-type=module scripts/practice_baselines.mjs --view cautious-open/road-test-kitsilano/audit
```

The JSON catalog gives a total and the selected `BASELINE/DRIVE/PROFILE` IDs. List filters can
be combined. A view includes the report path, original commit, engine, track, and suite label.
The archive predates numbered suites. The [v1 definition](../../../data/suites/v1.json)
supplies the stable roster for listing its original 62 drives.

In the Rules guarded `door-zone` run the car took 61.7 seconds to cover 315 m, averaging
18.38 km/h. The audit recorded two hard-braking events and zero emergency-brake interventions.
The `setup` profile compares the archive against the map and layers bundled in the current
checkout. An identity match covers the displayed fields. The simulation revision and runtime
remain the ones listed under provenance.

The [catalog check](../../../scripts/test_practice_baselines.mjs) resolves every view against
the source archive and exercises CLI lookup, setup evidence and rate denominators. The
[explorer](../../../scripts/practice_baselines.mjs) needs only the repository and Node 22.
