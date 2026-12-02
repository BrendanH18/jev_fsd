# Review the timed choices in a replay

The offline replay review finds the first recorded difference between two drivers, measures how
long their choices differed, and shows what surrounded an event. The inputs are
`jev-browser-replay/1` exports, either JSON or gzip-compressed JSON. They include timed choice
markers, movement samples and events. [Replay review command](../../../scripts/review_decision_sequence.mjs)

```sh
node --experimental-default-type=module scripts/review_decision_sequence.mjs \
  --replay static/replays/jev-flagger.json \
  --against static/replays/claude-haiku-flagger.json

node --experimental-default-type=module scripts/review_decision_sequence.mjs \
  --replay static/replays/claude-haiku-flagger.json --event 2 --radius 3

node --experimental-default-type=module scripts/review_decision_sequence.mjs \
  --replay static/replays/jev-flagger.json \
  --against static/replays/claude-haiku-flagger.json --at 180 --limit 10
```

The Ottawa flagger pair first differs at **6.917 s**. Jev selects `keep_lane_stop` while Haiku
selects `stop_for_flagger`. Both choices have `drive` motion. The Haiku marker carries a flag and
the replay contains eight such markers. Jev reaches the destination and its last frame is at
56.15 s. Haiku times out at 180 s, with 123.85 s of its replay beyond the shared time window.
The second command jumps to Haiku's `Hard braking` event at 8.7 s. The last command shows the
timeout and marks the Jev replay as ended at that point.
[Jev replay](../../../static/replays/jev-flagger.json) · [Haiku replay](../../../static/replays/claude-haiku-flagger.json)

The comparison requires matching challenge IDs, suite labels and initial route geometry. It uses
elapsed replay time and stops measuring agreement when either replay ends. The route geometry
check covers the initial planned path. Drivers can reach the same spot at different times and see
different scenes. Time before both sides have retained choices is reported as unknown. Manoeuvre
and motion differences can overlap. Flags are counted by reason.

Each replay summary includes the recorded verdict, source recording and result hash when present.
Captures that start after an authored signal cue use elapsed time from their first frame.
New browser exports also record times relative to that first frame.
It also gives time by recorded motion, the longest stop-choice span, sampled distance and peak
absolute speed. A stop-choice span measures time between retained choices. Actual vehicle speed
comes from the frames. Frame context uses the latest sample at or before the requested time and
gives its age. The frame gap list identifies intervals longer than the export's 0.1 s sampling
period, allowing 0.001 s for rounding.

Use `--at` for an exact time or `--event` for a one-based event number on the first replay. An
event row shows the latest choice marker at or before it and the next marker strictly after it.
Events and choices can share timestamps. The order in the artifact breaks ties within the same
kind of marker. The limit retains nearby markers and keeps an explicitly requested event visible.
The report gives the number of omitted markers. Events and choices are linked by timestamp alone.

For an automatically selected window, the priority is the first shared choice disagreement, the
first flag, the first event, and then the first choice. The window affects only the displayed
timeline. The summaries still cover the full replay. The capture retains choice changes and
flagged choices. Its marker counts are separate from decision and request counts. For aggregate
counts from the raw answer queues, use [the recorded answer comparison](../next-five-thousand/decision-comparisons.md).

The focused check covers four published captures with 3,312 frames, 115 choice markers, 23 events
and one matched recording pair. It also checks same-time markers, missing samples and choices, and
events rounded past the last frame. [Replay review check](../../../scripts/test_review_decision_sequence.mjs)
