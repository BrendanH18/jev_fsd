# Inspect an incident in a tuned benchmark trace

The trace incident report reads one `bench_node.mjs --trace` capture, including compressed JSON.
It keeps the recorded map fingerprint, scenario ID, settings, runtime, source revision and
verdict with the analysis. Use it to choose a time before comparing two captures or revisiting a
tuned route. [Trace incident command](../../../scripts/review_trace_incident.mjs)

```sh
node --experimental-default-type=module scripts/review_trace_incident.mjs \
  --trace /tmp/jev-v8.json --incident braking:1 --radius 25 --stride 5
node --experimental-default-type=module scripts/review_trace_incident.mjs \
  --trace /tmp/jev-v8.json --at 667 --actor car_4 --radius 12
```

Tick 0 is the initial state. Every following sample advances the benchmark clock by 1/60 s.
`--at` takes an absolute tick. `--incident KIND:N` uses a one-based index within the selected kind
to center on that incident's most extreme sample or its decision change. Each range also reports
its first and last tick. `--stride` reduces the displayed rows while retaining the window ends and
the anchor. Spacing and derived speed differences use the original samples. `--limit` bounds
the incident and actor lists. `--output FILE.json.gz` saves a compressed report alongside the
capture. [Capture a tuned Rules trace](../../reference/benchmarks.md#trace-a-tuned-rules-drive-across-engines)

| Episode | Recorded evidence |
| --- | --- |
| `decision-change` | The chosen manoeuvre, motion, or headlights changed between consecutive ticks with available decisions |
| `decision-gap` | Two consecutive recorded decisions show a count jump of more than one or a decrease |
| `braking` | Consecutive ticks with a decrease in absolute ego speed of at least 3 m/s² by default |
| `stopped` | Consecutive samples with absolute ego speed at or below 0.1 m/s by default |
| `near-traffic` | Consecutive samples with a captured traffic position within 5 m of the ego position by default |

`--braking`, `--stopped` and `--near` set the three numerical thresholds. These episodes describe
the recorded telemetry. Position separation measures the distance between stored vehicle points.
Use the simulator's saved audit for incident verdicts. Decision coverage
lists ticks when no latest decision was recorded and count changes apply only to adjacent known
samples. The `result` field keeps the producer's verdict.

`--actor` matches an exact string ID. Use `--actor-number` for a numeric ID. The traffic list
shows each displayed actor's captured spans and internal gaps, and a selected actor adds its
position relative to ego, separation and change in separation to each window row. Positive radial
closing speed means the two stored positions got closer since the preceding tick. A missing
sample on either adjacent tick leaves radial closing speed empty. Window rows also show the
nearest captured actor at that tick. A near-traffic episode focuses
on its closest actor unless an actor was supplied explicitly, in which case proximity episodes
are computed for that actor.

On Boat, the tuned Kitsilano `s1-1` capture contained 5,218 samples and 55 distinct traffic IDs.
The drive passed in 86.9 simulation seconds. The default thresholds found 71 decision changes,
seven braking episodes, three standstill episodes and one near-traffic episode. The first braking
episode's peak was tick 667. The focused check covers signed reverse speeds, decision gaps, actor
type and presence, strided windows, held-out refusal and gzip input and output.
[Trace incident checks](../../../scripts/test_review_trace_incident.mjs)
