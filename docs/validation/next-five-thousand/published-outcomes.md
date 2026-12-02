# Published Arena outcomes

The [outcome reader](../../../scripts/published_drive_outcomes.py) opens five evidence views for each
of the 62 historical Arena drives across four publications. The read-only catalog has 1,240 view
IDs. It uses the same Jev and Claude Haiku publications as the
[recorded decision summaries](../three-hundred/README.md).

```sh
python3 scripts/published_drive_outcomes.py --list
python3 scripts/published_drive_outcomes.py --view haiku-open/flagger/verdict
python3 scripts/published_drive_outcomes.py --view jev-guarded/road-test-kitsilano/pace
python3 scripts/published_drive_outcomes.py --view haiku-guarded/door-zone/score
```

The ID takes the form `PUBLICATION/DRIVE/PROFILE`. Valid publication IDs are `jev-guarded`,
`jev-open`, `haiku-guarded` and `haiku-open`. Each selection returns JSON with the archived report,
results index, recording, source revision, score source when applicable, and map fingerprint.
The reader checks the drive roster, provenance and shared measurements against the
[leaderboard index](../../../data/results.json). The richer measurements in that index come from the
published recordings and verified score inputs. The reader opens only the report JSON and results index.

| Profile | Evidence |
| --- | --- |
| `pace` | Arrival, time, recorded route progress, distance and average speed from the stored elapsed time and distance. An arrived drive can have recorded progress below one. |
| `safety` | Collisions, at-fault collisions, emergency brake interventions and minimum following margins. An explicit `no-sample` means no qualifying sample was recorded. `unpublished` marks a field unavailable in the index. |
| `comfort` | RMS jerk, peak lateral acceleration and hard braking. The displayed brake rate divides by the recorded distance in kilometres when positive. |
| `verdict` | Audited pass or fail and its reasons, stopped status, decision attribution, fallbacks and the open track’s recorded prediction-flag count. Guarded flag counts are `null`. |
| `score` | Display-only score and component values from the existing score formula. The leaderboard uses the original telemetry. The driven-corridor score uses the separately published manual-comparison measurements when available. |

The original telemetry supports leaderboard scores for all 248 drives. The manual-comparison
measurements cover 54 Jev guarded drives and all 62 Claude Haiku guarded drives.

On Ottawa’s **Follow the flagger**, Claude Haiku’s open-track result records eight flagged choices,
691 decisions and no emergency brake interventions. Its audit failed for timeout. On Winnipeg’s
**On your bumper**, its guarded run arrived and the tailgater braking audit failed. Each view describes
one historical drive. The [repeat study](../../../ROADMAP.md#phase-7-results-that-hold-up) will supply
multiple attempts for measuring variability.

The [focused tests](../../../tests/test_published_drive_outcomes.py) open every catalog ID and exercise
both recorded failures, historical score availability, zero and missing effects, and mismatched
measurements.
