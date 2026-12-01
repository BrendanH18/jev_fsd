# Benchmark trace drift profiles

Use the [trace profiler](../../../scripts/bench_trace_profile.mjs) on two captures of the same
tuned Rules drive. The [benchmark reference](../../reference/benchmarks.md#trace-a-tuned-rules-drive-across-engines)
shows how to capture the route and pin its inputs across engines.

```sh
node --experimental-default-type=module scripts/bench_trace_profile.mjs --list
node --experimental-default-type=module scripts/bench_trace_profile.mjs \
  --baseline /tmp/jev-v8.json --current /tmp/jev-jsc.json \
  --window before-decision --signal ego-position,traffic-position \
  --position-tolerance 0.01 --measure observed,onset,longest,peak
```

The catalog contains 250 individually selectable diagnostics. Each ID joins one window, one
signal and one measure with `/`. The five windows each contain 50 views.

| Window | Shared ticks included |
| --- | --- |
| `all` | Every tick present in both captures |
| `before-decision` | Ticks before the first recorded decision mismatch, or all shared ticks if the decisions match |
| `from-decision` | Ticks from the first decision mismatch onward, including the tick where it occurs |
| `baseline-moving` | Ticks where the absolute baseline ego speed exceeds `--moving-speed`, including reverse motion |
| `baseline-stopped` | Ticks at or below the baseline movement threshold, 0.1 m/s by default |

| Signal | Measurement at each tick |
| --- | --- |
| `ego-position` | Euclidean displacement in metres |
| `ego-longitudinal` | Absolute displacement along the baseline ego heading in metres |
| `ego-lateral` | Absolute displacement perpendicular to the baseline ego heading in metres |
| `ego-heading` | Shortest angular distance in radians, including across the wrap boundary |
| `ego-speed` | Absolute difference between the recorded signed speeds in m/s |
| `traffic-position` | Largest Euclidean displacement among shared traffic IDs in metres |
| `traffic-heading` | Largest shortest angular distance among shared traffic IDs in radians |
| `traffic-speed` | Largest absolute signed speed difference among shared traffic IDs in m/s |
| `traffic-missing` | Number of traffic IDs present only in the baseline sample |
| `traffic-new` | Number of traffic IDs present only in the current sample |

| Measure | Value |
| --- | --- |
| `observed` | Number of ticks with a defined signal |
| `exceeded` | Number of observations strictly above the signal threshold |
| `onset` | Absolute tick of the first exceedance, or null |
| `longest` | Earliest longest run of consecutive exceedances, with its tick range and length, or null |
| `peak` | Largest observation and its earliest tick, plus the traffic ID when applicable, or null |

Traffic state is matched by ID, with numeric and string IDs kept distinct. Traffic pose signals
have no observation when there are no shared IDs. The two actor-count signals always have
observations and use a zero threshold. The report gives the shared and unmatched tick counts,
the five window denominators, both recorded outcomes, and the first change in the captured
decision fields. Every selected view includes `observedTicks`, so zero exceedances can be
distinguished from zero observations. Gaps in a window break consecutive runs. A decision
mismatch establishes a time boundary in the comparison and gives no causal verdict.

New captures record the source commit and whether the checkout was dirty. The report marks
the source `matched` for the same clean commit, `different` for different known commits,
and `unknown` when older captures lack provenance or a shared commit has local changes.

The [focused check](../../../scripts/test_bench_trace_profile.mjs) exercises the view catalog,
matching and missing actor coverage, decision windows, signed reverse speeds, angular wrap,
longest runs, and the CLI with plain and gzip captures.

On Boat, a pinned Kitsilano `s1-1` drive captured under Node v22.23.5 and Bun 1.4.5 passed in
both engines in 86.9 simulation seconds. The report covered 5,218 shared ticks with no recorded
decision mismatch. With a zero position tolerance, shared traffic first differed at tick 0 and
the peak separation was 563 m for `car_10` at tick 5,217.
