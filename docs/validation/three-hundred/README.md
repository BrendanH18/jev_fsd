# 300 roadmap improvements for recorded drives

The leaderboard now opens a decision summary for each of 248 published drives. Two offline tools add 52 capabilities for preparing the held-out model comparison and investigating weekly replay drift.

| Items | What you can open or run | Evidence |
| --- | --- | --- |
| 001–062 | [Jev on the guarded track](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=jev-guarded%2Fdoor-zone#decisions-heading) | 60 challenges and two road tests recorded on 11 November |
| 063–124 | [Jev on the open track](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=jev-open%2Fdoor-zone#decisions-heading) | The same 62 drive IDs recorded on 20 November |
| 125–186 | [Claude Haiku on the guarded track](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=haiku-guarded%2Fdoor-zone#decisions-heading) | 62 drives recorded on 20 November |
| 187–248 | [Claude Haiku on the open track](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=haiku-open%2Fdoor-zone#decisions-heading) | 62 drives recorded on 20 November |
| 249–274 | [Prepare and report the held-out study](heldout.md) | 26 capabilities for the frozen Kitsilano panel |
| 275–300 | [Triage replay drift](drift.md) | 26 capabilities for checking and recovering published recordings |

## Reading a decision summary

Choose **Decision summary** in a model's leaderboard cell, or use the **Recording** and **Drive** pickers under **Recorded decisions**. Switching recordings keeps the selected drive. Each summary has a permanent link and links to the original run report, recording and simulation revision.

Each table counts the model's recorded answers to one question. The manoeuvre, motion and headlight questions can all appear in a single reply. The tables give frequencies across the drive. The run report supplies the verdict, any failure reasons, fallbacks and, on the open track, how often the chosen manoeuvre triggered a prediction check.

For example, on the open track in Ottawa, Claude Haiku returned `keep_lane_stop` 656 times and `stop_for_flagger` 35 times. All 691 calls received replies. The drive timed out, with eight choices flagged for the stop paddle. Jev passed after 213 replies and zero flagged choices. [Claude Haiku's drive](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=haiku-open%2Fflagger#decisions-heading) · [Jev's drive](https://brendanh18.github.io/OpenStreetDrive/results.html?decisions=jev-open%2Fflagger#decisions-heading)

The [public data](../../../static/data/recorded-decisions.json) lists every item in the table's order, one row per drive. The [generator](../../../scripts/build_recorded_decisions.py) verifies the reports against the published index and recordings. Regenerate with `uv run --locked scripts/build_recorded_decisions.py` or pass `--check` to verify the committed bytes. [Generator tests](../../../tests/test_recorded_decisions.py)

These four recordings predate suite v2. The budget and live runs for [roadmap 7.5 and 7.6](../../../ROADMAP.md#phase-7-results-that-hold-up) remain open.
