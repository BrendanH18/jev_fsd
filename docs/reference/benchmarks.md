# Benchmarks and validation

![The benchmark page](../bench.png)

Open [/bench](http://localhost:8322/bench), or use **Benchmark this map** in the explorer.
The benchmark runs seeded drives through the same simulation and autopilot without graphics.
**Lockstep** pauses while decisions are pending; **realtime** keeps the world moving so model
latency affects the drive. Runs save under `data/runs/`, support side-by-side comparison and
open as 3D replays on their recorded map.

A benchmark drive passes only if it arrives with no collision, red light, rolled stop or failed
yield, and less than one second off-road. A car arrives within 3.5 m of its destination, or
within 10 m, stopped on its route and in the route's lane, when every manoeuvre along that lane
that would get it closer hits a parked car or static scenery. It also reports comfort, lane keeping (measured from
the centre of the lane the car is in or moving into), lane changes, fault, safety
brakes, gaps, tokens, cost and latency. This pass criterion is separate from the live coach's
weighted score.

**Scores and held-out routes.** So that two drivers that both pass can still be ranked, the table, the
arena and the Node scripts also show each drive's progress, pace, comfort, margin kept and time lost
and a combined score, computed from the saved fields when shown (`bench/scores.js`). Published lab
scores use the planned route length when the source has one and the driven distance otherwise.
The **held-out routes** box (`--heldout 1` in `bench_node.mjs` and `soak.mjs`) runs routes no fix was tuned against,
reported apart. Formulas and the held-out policy are in the [Rules baseline](../rules-baseline.md).
The [held-out study workflow](../validation/three-hundred/heldout.md) prepares and checks the two
planned model runs against the frozen Kitsilano panel.

**Guarded and open tracks.** By default (the **guarded** track) the shared safety filter removes every
manoeuvre that fails a collision or road-rule check, so a driver only chooses among those left, and a
pass says more about the filter than the driver ([ROADMAP 4.1](../../ROADMAP.md#phase-4-a-benchmark-that-separates-drivers)).
On the **open** track (`track: "open"`; `--track open` in `bench_node.mjs` and `arena_node.mjs`, the
*track* box on `/bench` and in the arena) the filter advises instead: a manoeuvre that fails a road-rule
check stays on offer, flagged with the check, and the driver's own judgment decides the outcome, which
the audit judges as on any track (`brain/tracks.js`). A predicted collision is still removed, and the
emergency brake still brakes for one about to happen. Models are told so: the vector question's
instructions and the LLM system prompt say that only collisions were checked, and a flagged manoeuvre's
`outcome` reads `flagged: <the rule it breaks>`. Rules and the built-in agents keep to the unflagged
manoeuvres and brake where none is left, so they drive the open track exactly as the guarded one, and
remain the reference (`scripts/test_open_track.mjs`). An open-track result adds `track: "open"`,
`flagged_choices` (how often the car went on with a flagged manoeuvre) and `flagged_by_check`; a
guarded result and config are as before. A model recording keeps its track and replays on it.

**Who made the decisions.** A model can pass a drive that Rules mostly drove: many decisions need
no question and are answered locally, and a timeout or an unusable answer falls back to Rules.
So every driver but Rules also reports, per drive, where its decisions came from, counted by the
autopilot as it applies each one (`Autopilot.decidedBy`):

| Field | Meaning |
|---|---|
| `model_decisions` | The driver's own answer was used (for the cautious starter, the agent itself) |
| `partial_decisions` | Of those, answers that left a route or headlight question it was asked to the default (the first route option, the beam sensing allows) |
| `local_decisions` | Nothing needed asking, so the decision was made locally with no call; also the hard brake when no manoeuvre is eligible |
| `fallback_decisions` | Rules decided instead: a timeout, an error, an unusable answer, or a vector outside the eligible set replaced by the Rules choice |
| `model_share`, `local_share`, `fallback_share` | Each count over `decisions` (model + local + fallback), to 0.001; `null` with no decisions |

A Rules drive reports none of these, so its results stay field-for-field as before and earlier
records compare. `aggregate()` sums the counts over the drives that report them and gives the
suite's overall shares; the benchmark table shows the model and local shares per route and the
summary cards the three shares. The arena shows them in each result row, its details and each
driver's summary; the drive report and the Inspect drawer show them for an AI drive.

Recorded validation spans both deterministic Rules baselines and live, recorded model runs.
In [Rules benchmark baseline](../rules-baseline.md) (updated through 20 November 2026 on Node
22.23.4 / V8), Rules passes 12/12 on Kitsilano `bare` dry, 12/12 on Kitsilano `city` in all four
weathers (dry, fog, rain and snow) and `city` dry with destination parking, 2/2 on all eleven other
bundled maps' city smoke suites (94/94 seed-1 drives), 5/5 on the [hard city slice](#hard-city-slice)
(23 November 2026, Node 22.23.5), and 62/62 on the authored challenges and road tests. Earlier
WebKit records (including the 2026-10-20 WebKit suite) remain in the same baseline document;
results vary between JavaScript engines (V8 vs JavaScriptCore), so compare runs from the same
engine and browser. These are recorded checks, not guarantees for every city or seed.

Live model runs are published in [Model results](../model-results.md) with exact keyless replay
tapes under `data/recordings/`: 39/39 committed Jev snapshots passed live on `jev-1.14.0`
(11 November 2026); complete 62-drive arena suites exist for Jev (`jev-1.14.0`, 62/62 guarded and
62/62 open track), Claude Haiku 5.5 (61/62 guarded and 61/62 open track, 20 November 2026) and
DeepSeek V4.1 Flash (61/62 guarded, 11 November 2026); and full 12-route Kitsilano dry city suites
are published for Rules (12/12), Cautious (9/12, 21 November 2026), Jev (7/12) and Claude Haiku 5.5
(10/12) (3 December 2026, [city results](../validation/city-model-pilots.md#3-december-2026-the-rerun)).

Detailed results: [Rules benchmark baseline](../rules-baseline.md), [drive experience](../drive-experience.md),
[realism validation](../realism-validation.md) and [rendering validation](../render-performance.md). Release history is in [CHANGELOG.md](../../CHANGELOG.md).
The [world expansion validation](../world-validation.md) records the new maps, physical building
collisions, darkness, startup reliability and final seeded comparisons.

## Benchmark internals

The project notes on the benchmark code, moved here verbatim from `AGENTS.md`, which keeps a summary.

**Benchmark** (`static/js/bench/`): `scenarios.buildSuite` (seeded, routes via `/api/route`), `runner.runScenario` / `setupScenario` (also used by the app's `/?replay=1`), and `metrics.DriveMetrics`. Pass/fail rules live in `failures()` (collisions, red lights, stop signs, failures to yield, off road). Who made the decisions is counted in the autopilot (`Autopilot.decidedBy`, classified where `fire` applies each decision) and reported by `decidedBy` in `metrics.js` for every driver but Rules (`model_decisions`, `partial_decisions`, `local_decisions`, `fallback_decisions` and their shares); Rules results never get these fields, so earlier records compare. Bench runs take a `weather` option. They also take `features`: `bare` (the default: every opt-in feature off, so earlier records compare) or `city` (the free drive's features from `freeDriveOptions` in `sim/free-drive.js`, without parking at the destination, on the app's 15:30 Monday clock, with routes that keep to turn restrictions). `freeDriveOptions` is the one definition of a free drive: the app builds its world from it, so a new opt-in feature is added there, never inline in `main.js` (`scripts/test_free_drive.mjs` checks every `World` option is in it). `node --experimental-default-type=module scripts/bench_node.mjs --features city` runs the city suite. A drive's deadline is its route length at 2.5 m/s (divided by the weather's speed for city snow); when a road closure re-plans the route (`autopilot.detourRouting`), it becomes the distance driven plus the new route at the same pace, while other re-plans keep theirs. Both presets accept `--park 1` (the challenge parking verdict, except that an arrival with no space ever planned near the destination, where the car stops in its lane as a free drive does, records `no_space` and is no failure; a space given up still fails) and `--hour 23.5` (local Monday time, including darkness and time-dependent populations); defaults keep earlier records unchanged. City accepts `--without geese,ice` (World/fleet option names) and `--cover 0` through `12`, the seeded binary pairwise array in `bench/features.js`, including destination parking and respecting `stepOuts`/`hazards`. `scripts/soak.mjs --port 8381 --maps kitsilano,toronto,calgary,victoria --seeds 1,2,3 --count 2 --shard 0 --shards 8 --json soak.json` runs city map/seed samples plus all covering rows on the first map/seed; `--mode city` or `pairs` selects one part. Throws, deadlocks/timeouts and collisions fail it; other audits are reported separately while city triage is open. `.github/workflows/soak.yml` runs the eight shards and four parking/night suites weekly and manually, report-only, on GitHub-hosted runners; its `Soak summary` job (`scripts/soak_summary.py`) lists each leg's failed routes in the run summary and as warning annotations, since the run itself stays green, and keeps the same verdicts as JSON (`--json`, format `jev-soak-summary/1`) in a `soak-summary` artifact for 90 days, so weekly soaks can be compared. The summary also counts the failure reasons over all legs (each failing route counts a reason once, harness errors apart), and the JSON gives them per leg and in all. Runs are stored by `server.py` under `data/runs/`, which is gitignored, so a baseline has to be added with `git add -f`. Model recordings (`static/js/brain/recording.js`: `bench_node.mjs --record PATH` / `--replay PATH`, `window.__bench.run({ record | replay })`, the `tape` option of `runScenario` and `evaluateChallenge`, lockstep only) wrap a model brain's `transport` and are saved under `data/recordings/`, which is committed; with no tape every result is exactly as before.

## Before-and-after runs

A comparison is only as good as its before tree. Build it from a fresh `git archive <commit>` in its
own directory, check it with `diff -r` against that archive (a tree that carries edits or
untracked files from another worktree measures the wrong code), and confirm its results
reproduce the previous record before running the change. WebKit can expose timing bugs V8 misses.
On the Mac, keep these trees out of `/tmp`: macOS clears it at restart and deletes files left
unused for three days, and the server writes each run into the tree's own `data/runs/`.

For the comparison with a committed run, `bench_node.mjs --baseline newest` finds the newest
complete run in `data/runs/` under the same conditions (driver, map and box, pack version, count,
seed, traffic, weather, preset and options, and the same JavaScript runtime) before it drives, and
afterwards lists each route that differs from it field by field (timings, diagnostics and suite
labels aside) or that it did not drive. `--baseline FILE` names the run instead and refuses one
made under other conditions. When `newest` finds nothing, the run goes on without a comparison;
`--check baseline` instead exits 1 then, and on any difference, whatever the verdicts. The result
line also goes into the `--summary`. Benchmark CI runs every leg with `--baseline newest`,
report-only, so a change that moves results shows which routes moved in the run summary:

```sh
node --experimental-default-type=module scripts/bench_node.mjs --features city --weather fog \
  --baseline newest --check baseline
```

When nothing matches, the message names the nearest committed run and the conditions it differs
in (`weather`, `engine` and so on), so a missing baseline is told apart from a mistyped option. The
baseline line also names the routes whose verdict moved (`newly failing`, `newly passing`).
`node --experimental-default-type=module scripts/bench_baseline.mjs RUN.json [--check]` does the
same comparison offline for a report saved earlier.

Use [benchmark history](../validation/evidence-workflows/benchmark-history.md) to find all
committed reports with matching map and route fingerprints and follow each route's saved results
across those reports. Its inventory also explains why archive reports could not be compared.

To compare two trees, save each one's reports (`bench_node.mjs --json`, `arena_node.mjs --json`)
under a directory of its own with the same file names, and compare them offline:

```sh
node --experimental-default-type=module scripts/compare_runs.mjs --markdown --check before/ after/
```

`compare_runs.mjs` pairs the reports by file name, then pairs a remaining `.json` file with its
`.json.gz` counterpart. It prints one row per pair with the drives
compared, how many are identical, the passes before and after, and what differs. Every field a
drive measured is compared, its verdict included; timings (`wall_ms` and model latencies), run
provenance (the manifest, saved name and time, the engine's version) and suite labels are left
out. The drives' total wall time is printed beside the comparison, never part of it. A run made
under other conditions (driver, map, seed, weather, preset, track, runtime and the rest) is
refused with status 2 unless `--any-conditions` is given. Differences show both values, including
changes in recorded conditions for individual arena drives. Benchmark and arena reports never mix.
`--ignore field,field` leaves fields out, `--fields pass,failures` compares only those,
`--only id,id` selects exact IDs and `--match 's1-[1-4]'` selects a pattern. Add `--exclude id,id`
to omit IDs. Use `--limit N` to set the maximum number of field differences shown per drive (12)
or `--summary-only` to keep the terminal and job summaries compact.

`--check` exits 1 when any pair differs or a report has no counterpart. Use `--check-regressions`
when the gate should fail only for a recorded pass becoming a recorded fail, even if a new pass
elsewhere offsets the loss. That gate requires complete paired verdicts from tuned runs and
returns 2 for coverage gaps, including early stops. Held-out comparisons show aggregate results.
`--score-deltas` adds the mean score change with its 95% interval, what moved each changed drive's
score and whether the changed verdicts could be chance. `--fail-on-score-drop N` exits 1 when any
drive lost more than N points, even one that still passes, and 2 unless it could compare every drive
of two complete tuned runs, so `--only`, `--match` and `--exclude` that leave out a drive also
return 2.

Use `-` for either input to read a plain or gzipped report from stdin. `--json FILE` saves the
comparison (`jev-run-comparison/1`), compressing a `.gz` destination. `--json -` sends JSON to
stdout for pipelines. `--summary FILE` appends the Markdown summary to a job summary. Use `--`
before file names beginning with `--`.

## Trace a tuned Rules drive across engines

Run these commands in the same Boat checkout with its loopback server on port 8331. Capture
the scenario on Node, then reuse it on Bun, which runs JavaScriptCore.

```sh
node --experimental-default-type=module scripts/bench_node.mjs --only s1-1 --trace /tmp/jev-v8.json
npm exec --yes --package=bun@1.4.5 -- bun scripts/bench_node.mjs --trace-from /tmp/jev-v8.json --trace /tmp/jev-jsc.json
node scripts/bench_trace.mjs /tmp/jev-v8.json /tmp/jev-jsc.json
```

Use the same benchmark settings for both commands. `--trace-from` reuses the exact start, route
and traffic seed even when engines would generate different scenarios from the same suite seed.
The comparator verifies the map fingerprint, scenario and settings before comparing samples.
Tick 0 is the initial state. Each following tick is one 1/60 s simulation step. The trace samples
ego and fleet position, heading and speed, plus the count, motion, candidate ID and applicable
headlight choice of the latest applied decision. The report gives the first state difference at full
precision, the first exceeding `1e-9` in the field's units or changing a non-numeric field,
and the first sampled decision difference. It also identifies the first missing tick and the first
result field that differs. Add `--check` to exit nonzero on any of these differences, with a
`1e-9` tolerance for numeric state fields.
Use tuned seeds for diagnosis.

`bench_trace.mjs` takes `--position-tolerance` (metres), `--heading-tolerance` (radians) and
`--speed-tolerance` (metres per second) when a single numeric tolerance is insufficient.
`--exact --check` treats even sub-tolerance state differences as divergence.
`--output comparison.json.gz` writes the comparison directly to a compressed artifact. `--compact`
omits indentation.

Use `scripts/bench_trace_profile.mjs --baseline LEFT.json --current RIGHT.json` for drift
coverage, onset, peak and persistence before and after the first recorded decision change. It
also separates the baseline's moving and stopped ticks, counts unmatched traffic IDs and
reports displacement along and across the baseline car's heading. See the
[drift profile catalog](../validation/next-thousand/trace.md) for filters and units.

Bun provides a headless JavaScriptCore comparison on Linux. Safari's WKWebView results remain in
the [Rules baseline](../rules-baseline.md). See the [engine trace validation](../validation/benchmark-engine-drift-2026-11-21.md).

For **exact replay of a published tape**, use the source commit and exact Node release recorded
in its manifest (`source_commit` and `engine`). `engine_version` gives the V8 build. The
published tapes currently use Node v22.23.4. For older tapes, use `replay_source_commit` and
`engine` in the [published row](../../data/results.json). The leaderboard supplies the matching
runner command. `node --experimental-default-type=module scripts/run_manifest.mjs --check
TAPE.json.gz` (or a report) prints the manifest's driver, suite, commit and engine and lists what
this checkout must change first (the commit to check out, the Node release or V8 build to use,
uncommitted changes on either side), exiting 1 while anything is listed. Use `--check replay` on
checkouts that support it. On older checkouts, look for
the terminal line confirming that all drives played out as recorded. The published-drive web
player provides a visual replay.

Use the [offline tape inspector](../validation/hundred-more/replay.md) to check
coverage or compare the stored answers and recording conditions without starting a drive.
The [published replay evidence report](../validation/next-thousand/publication.md) reconciles
the weekly replay verdicts with the results index, tape bytes and recorded runtime.

## Inspect a saved benchmark

Use [trace incident review](../validation/evidence-workflows/trace-incident.md) to inspect one tuned
capture by simulation tick, decision change, motion episode or captured traffic actor.

Run these commands from the repository root. The inspector reads saved benchmark JSON and prints JSON to standard output. It works offline with Python 3.10 or newer.

```sh
uv run python scripts/inspect_run.py --list
uv run python scripts/inspect_run.py data/runs/20261120-120000-rules.json suite-verdicts safety-collisions motion-following-gap
```

Omit the report IDs to run all 100 reports. The catalog describes each question. Use the suite reports for verdicts, route geometry and retained events, safety reports for measured traffic audits, motion reports for route rankings, and decision reports for model attribution and resource use. Missing or unmeasured feature counters carry different information from a measured zero. Event analyses use the first 50 retained events per route. Use the benchmark's separate summary for held-out suites.

Add `--compare` to run the selected reports side by side. This compares two Winnipeg runs and shows that `s1-1` stopped failing to yield.

```sh
uv run python scripts/inspect_run.py data/runs/20261112-190015-rules.json \
  --compare data/runs/20261120-120000-rules.json suite-verdicts safety-yields motion-duration
```

The first file is the baseline. Both files need the same map, pack version, seed, requested suite size and route restriction settings. Drivers, tracks, weather, traffic counts and other run conditions may differ. Read the settings beside the reports when interpreting differences. The comparison uses the route ID and saved lengths and counts of lights, stops and turns as a proxy for route identity. It lists routes exclusive to either file and routes with changed or missing tags. Each report uses the matched routes in baseline order. The output shows the run settings and any changes in saved verdicts, arrivals or known failure reasons.

### Benchmark profiles by route cohort

`--list-profiles` lists 1,073 additional reports. Select them by ID, mix them with the original
reports, or use `--profiles` to run the entire profile catalog.

```sh
uv run python scripts/inspect_run.py --list-profiles
uv run python scripts/inspect_run.py data/runs/20261121-075524-jev.json \
  profile-latency-p95-ms-by-signals profile-off-road-s-by-verdict
uv run python scripts/inspect_run.py data/results/2026-11-20/claude-haiku-open.json \
  profile-safety-brakes-by-flags profile-flags-per-100-decisions-by-arrival
```

Each group gives its route count, measured and unavailable counts, measured zeros, and its
minimum, lower quartile, median, upper quartile, mean, 90th and 95th percentiles, and maximum. Quantiles interpolate within the
observed range and give each measured route equal weight. Use the counts to interpret small groups.
The latency example distributes the saved per-route p95 values across groups. A missing audit or
flag counter goes down as unavailable. Missing grouping fields go to an unknown group. When all 50
retained events are present and none is a reroute, the rerouting group is unknown because the log
may be truncated. Arrival counts as complete progress, and saved progress on unfinished detours
can understate distance covered.

The 100 rate profiles use each drive's recorded exposure. Collisions, at-fault collisions,
hard brakes, lane changes, model calls and cost are reported per kilometre driven. Off-road,
stopped and speeding times are percentages of elapsed driving time. Flagged choices are
reported per 100 decisions. Each of the ten measures is available by planned length, signals,
stops, lefts, rights, control mix, turn balance, arrival, parking or observed rerouting.
A missing measurement or zero exposure leaves the rate unavailable. An unfinished drive
with recorded exposure contributes its rate over the portion it drove.

Profiles also work with `--compare` for matched seeded benchmarks. Geometry groups contain the
same routes on both sides. Groups defined by behavior or outcomes can change membership, so use the
group counts and route changes alongside the distributions. The reports describe associations
within the saved runs.

### Matched rate changes

`--list-paired-rates` lists 100 reports that show how each matched route's exposure-adjusted
rate changed. Select an ID or use `--paired-rates` with `--compare` to run all of them.

```sh
uv run python scripts/inspect_run.py data/runs/20261112-190015-rules.json \
  --compare data/runs/20261120-120000-rules.json paired-collisions-per-km-by-arrival
```

Each pair stays in its baseline cohort, even if the second run changes its arrival or parking
outcome. The baseline, comparison and change distributions all use the same complete pairs.
Changes subtract the baseline rate from the comparison rate for each drive. Changes in time
percentages are reported in percentage points. One-sided
measurements are counted separately, and the distributions show how many pairs lacked a rate
on either side. A zero rate or zero change is a measured value.

### Scores, safety and regression checks

`inspect_run.py` accepts saved benchmark and Arena JSON, including gzip files. The original
report catalog remains available through `--list`. Use `--list-analytics` for composite scores,
safety exposure, and decision summaries, or `--list-paired-metrics` for changes in scores,
motion, latency and decision shares on matched drives. Add `--filter` to search a catalog.

```sh
uv run python scripts/inspect_run.py data/results/2026-11-20/claude-haiku-open.json --summary --format table
uv run python scripts/inspect_run.py baseline.json --compare candidate.json --paired-metrics \
  --fail-on-regression --format markdown
```

`--only-failures`, repeatable `--route`, and `--cohort` restrict the input. `--top` limits ranked
lists in the output. JSON is the default. The regression check reports evidence coverage and
exits 2 for fewer passes, more measured collisions, an increased violation counter, or a new
audit failure. It exits 3 when selected routes or measurements could not be compared and
the matched evidence showed no regression. A report saved with a stop marker (a run stopped
before its whole selection, such as a budget stop) counts as incomplete coverage even when both
reports stopped at the same route; the coverage's `stopped` field gives each stop reason.

`--output FILE` writes any result to a file (`.gz` compresses it), never over a saved report.

### Hard city slice

[Hard city v1](../../data/suites/hard-city-v1.json) selects five tuned Kitsilano seed-1
drives that previously exposed difficult conditions. It pins the full generated route set and map
fingerprints as well as the selected IDs, weather, local Monday clock and parking settings. It has
its own report and benchmark check.

| Route | Conditions | Earlier finding |
| --- | --- | --- |
| `s1-4` | 23:30, dry | A bicycle entering the West 8th Avenue traffic circle. [Night soak](../validation/night-2026-11-12.md) |
| `s1-7` | 06:30, dry | A stop sign well before the Arbutus junction and an ambulance behind a reversing parker. [Night soak](../validation/night-2026-11-12.md) |
| `s1-6` | 23:30, fog | An unprotected left turn on West Broadway in 28 metres of visibility. [Night soak](../validation/night-2026-11-12.md) |
| `s1-3` | 15:30, snow | Starting within a snowbank narrowing. [Snow probe](../validation/city-snow-2026-11-10.json) |
| `s1-10` | 15:30, dry, parking | Parking on Stephens Street. [Roadmap 1.8](../../ROADMAP.md#phase-1-make-the-default-world-pass) |

With the local server already running, run Rules on all five drives and write a JSON report.

```sh
node --experimental-default-type=module scripts/soak.mjs --port 8331 --mode hard --json hard-city.json
```

The runner exits nonzero on any failed verdict or fingerprint mismatch and preserves the
per-leg results or harness error in the report. Benchmark CI publishes the report as the
`hard-city` artifact and adds the slice's Markdown table (`scripts/hard_city_report.mjs --format
markdown`) to the run summary. Rules passed 5/5 on Node 22.23.5 on 23 November 2026, with elapsed drive
times of 296.7, 235.2, 275.2, 318.9 and 236.9 seconds in the order above.

## Publish a Node run

Start the local server and Node runner from the same clean checkout. Use `--json` for the report
and, for a model, `--record` for the answer tape. Each carries a run manifest with the source
commit, Node and V8 versions, suite and seeds, track, model id, prompt fingerprint, the full
map fingerprint and a fingerprint for each map component, and the cost counted by the server.
The LLM fingerprint covers the selected track's system prompt. The decision model fingerprint
covers the question builder and its feature modules. An uncommitted checkout is marked dirty.

For the seeded benchmark, add the JSON report under `data/runs/` using `git add -f`. Put its tape
under `data/recordings/` with the same filename stem and the extension `.json.gz`. For the arena,
put the report at `data/results/<date>/<name>.json` and its tape at
`data/recordings/<name>-<date>.json.gz`. Standard seeded rows exclude `--only` pilots and suite
variants. `scripts/build_results.py` checks the manifests and matching tapes as it builds the
leaderboard. `--list` prints the published rows without writing anything; `--driver`,
`--suite-version`, `--track`, `--map` and `--since YYYY-MM-DD` filter them, and `--markdown` prints
them as a table. Historical records through 20 November 2026 still load without a manifest.
Their published rows carry `replay_source_commit` when there is a known revision for replay.
In an offline Node 22.23.4 replay, all 62 drives in the November 11 DeepSeek arena tape matched
on `dcfc663`. On `fb3ddff` the same tape matched 54 drives.
The [replay recovery workflow](../validation/three-hundred/drift.md) uses saved weekly verdicts to
identify which drives changed and which revision reproduces each recorded outcome.

For a long seeded benchmark, use `--only` to record disjoint groups of
drives with the same full suite settings. Give each part's JSON report and
gzip tape the same stem, such as `part-1.json` and `part-1.json.gz`. Use
`scripts/merge_bench_recordings.mjs --json RUN.json --record RUN.json.gz PART.json PART.json [...]`
to assemble a complete suite in seeded order. Replay the combined tape
before publishing it. The merge checks the complete scenario fingerprint
from each part. For earlier parts without the fingerprint, regenerate the
full scenario array from the original source and server, and pass its JSON
file as `--suite ROUTES.json`.

For a merged arena recording, replay the whole tape with `arena_node.mjs --replay RUN.json.gz
--check replay --json RUN.json` on its recorded Node version. When the replay is exact, the
report carries the merged tape's manifest for publication.

## Compare scores with a manual drive

The manual challenge report compares scores only when both drives have `driven-corridor-v1`
measurements. The sampler measures progress, time headway and time to collision after each
physics step, using the car's actual route position and lateral corridor. Verdicts, durations
and incidents are still shown when comparable measurements are unavailable. The leaderboard's
original arena scores use the measurements saved with each published result.

New arena reports and recordings include the shared measurements. To measure an older
recording, run the local server and export the drives that replay exactly:

```sh
node --experimental-default-type=module scripts/arena_node.mjs --port 8322 \
  --replay data/recordings/jev-arena-2026-11-11.json.gz \
  --comparison-json /tmp/jev-arena-2026-11-11.json
```

The export pairs each measurement with the drive's original result hash. Put a verified export
under `data/score-comparisons/` with the recording's base name and regenerate the leaderboard
with `uv run scripts/build_results.py`. The guarded backfill covers 54 Jev drives and all 62
Claude Haiku drives. Rules' older report has no model tape; its scores remain unavailable in
the manual comparison until a run with the shared measurements is published.

## Compare repeated model runs

Use `node --experimental-default-type=module scripts/compare_repeats.mjs`
with the paths to the completed arena recordings. Use the same clean source,
engine, track, maps and authored drives for every repeat, and keep the model
version, prompt and provider settings fixed for each driver. The report gives each driver's
minimum, mean and maximum driving score and pass count. It also reports
open-track flags per decision, audit totals, drive failures by reason and by drive,
emergency brake interventions, fallbacks, model share and recorded cost. The `runs` list
has each repeat's decision and flag counts, violation totals and failed drives. The `by_drive`
section gives the score range and failure reasons for each matched drive.

`--markdown` prints the comparison as tables for a validation record instead: each driver's
repeats, passes, score, flags per decision, fallbacks and cost as min / mean / max, the drives whose
verdict changed between repeats, and the drives that failed every repeat. With `--json` the full
report still goes to the file.

For the first repeated comparison, use `--plan FILE` with the pinned
[open-track arena plan](../validation/arena-repeat-plan.md). The option checks the named
suite, track, drivers, repeat counts and declared model settings.
The [Arena evidence report](../validation/next-thousand/repeats.md) uses that same validation
and adds matched driving metrics by authored panel, with separate coverage for each measure.

## Analyse saved runs

These tools read reports saved by `bench_node.mjs --json` or `arena_node.mjs --json` (`.json`,
`.json.gz`, or a directory of them). They drive nothing, so they cost nothing. Each takes `--json`
to save its result, `--summary FILE` to append Markdown to a job summary, and `--help`. Reports made
under other conditions are refused unless `--any-conditions` is given. Scores that a report did not
record the measurements for are left out, as in the older published arena results.

A run is held out when it drove a held-out seed, with or without `--heldout`. These tools read such a
run only as the map's whole held-out set and in aggregate: none of them names, ranks or explains one
of its routes ([policy](../rules-baseline.md)).

| Question | Tool |
|---|---|
| How much does one driver vary between runs? | `bench_repeat.mjs`, `run_spread.mjs` |
| Is one driver better than another? | `driver_margin.mjs` |
| Which driver comes first, and how firmly? | `driver_ranking.mjs` |
| Which drives tell the drivers apart? | `route_difficulty.mjs` |
| What do rain, city features or the open track cost a driver? | `condition_effect.mjs` |
| Where did the score go? | `score_report.mjs` |
| Did a driver get better or worse over time? | `run_trend.mjs` |
| Does it do as well on held-out routes? | `heldout_report.mjs` |
| Is this run good enough? | `run_gate.mjs` |

All of them are run with `node --experimental-default-type=module scripts/<tool>`. They share
`scripts/run_groups.mjs`, which loads and groups the reports. The score figures come from
`static/js/bench/score-display.js` and the statistics from `static/js/bench/stats.js`.

### Repeats of one driver

```sh
node --experimental-default-type=module scripts/bench_repeat.mjs --repeats 3 --dir repeats -- --features city
node --experimental-default-type=module scripts/run_spread.mjs --markdown repeats/
```

`bench_repeat.mjs` runs `bench_node.mjs` once per repeat, with the options after `--`, and saves
`repeat-1.json`, `repeat-2.json` and so on. `--resume` skips repeats that are already complete, so an
interrupted paid study does not pay twice. It continues only a study driven with the same options.
Held-out routes are not repeated. `--until-varied` stops as soon as a drive's verdict has changed
between repeats, and `--max-cost USD` starts no repeat that would take the total past that amount.
`--dry-run` prints the commands.

`run_spread.mjs` reports the repeats: the range of passes and scores, the pass rate with its 95%
interval, the drives whose verdict varied or that always failed, and repeats that played out
identically (a copied file, if the driver is a model). The interval counts the drives, not the
repeats: driving the same twelve routes again adds no routes. `--by-driver` reports every driver in a
directory. `--check` fails when a verdict varied and `--max-score-range N` when the mean scores range
over more than N points; both fail on a single run. For one measure at a time, use
`inspect_run.py --repeat`.

### Margins between drivers

```sh
node --experimental-default-type=module scripts/driver_margin.mjs --all-pairs --markdown runs/
node --experimental-default-type=module scripts/driver_ranking.mjs rules.json jev.json haiku.json
node --experimental-default-type=module scripts/route_difficulty.mjs --slice 5 runs/
```

`driver_margin.mjs` calls two drivers separated only when their repeats' pass counts do not overlap.
It also gives the paired score difference with its 95% interval, the drives each passed and the other
failed (with a sign test), the failure reasons and measures behind the gap, an effect size and
whether the drivers find the same drives hard. When the drivers are not separated it says how many
different drives would be needed to tell their pass rates apart. When the better driver also costs
more, it gives the price of each extra pass. `--per-drive` adds both results on every drive. `--check-margin N` and `--check-score-margin N` fail when a pair is closer than that.

`driver_ranking.mjs` orders two or more drivers by the drives they all drove, and says how often each
would come first on another draw of drives like these. It names the drivers that cost more than one
that did at least as well, and says whether the order by score changes when pace, comfort or margin
counts twice.

`route_difficulty.mjs` ranks the drives by how far apart the drivers' results on them are, lists the
hardest and, for benchmark routes, says how the score goes with route length, signals, stop signs and
turns. `--slice N` prints the N most telling drives as an `--only` option for the next run.

### What a condition costs

```sh
node --experimental-default-type=module scripts/condition_effect.mjs --by weather data/runs/
```

`condition_effect.mjs` sets each driver's newest run in fog, rain or snow against its newest dry run,
drive by drive: the passes, the mean score change and the drives that fail only there.
`--by features` compares city with bare streets and `--by track` the open with the guarded track. When
another driver has a run that this one lacks, it prints the `bench_node.mjs` command for it.

### Scores of one run

```sh
node --experimental-default-type=module scripts/score_report.mjs --compare before.json after.json
node --experimental-default-type=module scripts/score_report.mjs --plan-size 0.9,0.7 --cost-from jev.json
```

`score_report.mjs` shows how the scores are distributed, the mean points lost to progress, pace,
comfort and margin, the weakest measures, the drives that lost most and why, unusual scores, the
drives that passed but came close to a collision, and the passes and score for each kind of route. It
gives the violations per kilometre with their 95% interval and says whether a model answers fast
enough to drive in real time. `--compare BASELINE` says what moved each drive's score.
`--only` limits it to some drives. `--plan-size P1,P2` estimates how many drives per driver it takes
to tell two pass rates apart, and `--cost-from REPORT` prices that plan from a saved run.
`--detect P,DRIVES` says the reverse: the pass rates that many drives can tell apart from P.

### Runs over time

```sh
node --experimental-default-type=module scripts/run_trend.mjs --driver rules --weather fog data/runs/
```

`run_trend.mjs` groups dated reports by driver and conditions and prints each group's passes and
scores from run to run. `--drive ID` says since which run a drive has had its present verdict, with
the commits between the two runs when both recorded theirs. Each group lists the drives whose verdict
changed most often, the drives that still pass but score less than they did, and failures the driver
never had before. `--check` fails when the newest run passed fewer drives
than the one before. [`bench_history.mjs`](../validation/evidence-workflows/benchmark-history.md) instead matches a whole report
by its route and map fingerprints. Both it and `bench_baseline.mjs` print Markdown with `--markdown`.

### Held-out gap

```sh
node --experimental-default-type=module scripts/heldout_report.mjs tuned.json heldout.json
```

`heldout_report.mjs` sets a driver's tuned run beside its complete held-out run, in aggregate: both
pass rates with their intervals, whether the gap could be chance (Fisher's exact test), the score
gap, and how the routes and driving measures differ. It suggests a tuned seed no saved run has used
yet, for reproducing a failure there ([policy](../rules-baseline.md)). `--max-gap POINTS` and
`--max-score-drop POINTS` fail on a wider gap.

### Gates

```sh
node --experimental-default-type=module scripts/run_gate.mjs --write-gate gate.json repeats/
node --experimental-default-type=module scripts/run_gate.mjs --gate gate.json --require-pass s1-4 new.json
```

`run_gate.mjs` holds reports to thresholds such as `--min-passed`, `--min-score`, `--max-violations`
and `--max-cost` (`--help` lists all of them), given on the command line or in a `--gate` file. A
measure the report did not record fails, and so does a run that stopped early unless `--allow-stopped`
is given. `--require-pass` names drives that must pass. `--write-gate FILE` writes thresholds that
all the given reports meet, and `--no-worse-than REPORT` takes them straight from a saved report of
the same drives and conditions. Another threshold given beside it can only be stricter.
`--driver`, `--map`, `--weather`, `--features`, `--track` and `--suite`
choose reports from a directory.

## Inspect published Arena evidence

The [offline driving evidence catalogs](../validation/next-five-thousand/README.md) show the
published model answers and outcomes, archived Rules and Cautious practice baselines, and
open-track prediction flags. Each tool lists the available views with `--list` and returns one
view with `--view ID`. The views carry the source provenance and the measurement coverage needed
to interpret historical results.

## Suite versions

Suite [v2](../../data/suites/v2.json) is the active suite and defines the 1.0 test in three parts. [v1](../../data/suites/v1.json) pins the same drives, routes and maps; `v2` exists because the [lane-join parity fix](../validation/lane-join-parity-2026-11-26.md) (27 November 2026) changed the traffic the car meets at traffic circles, and with it results under `v1`'s conditions. Results from the two are never compared with each other.

- The 60 authored challenges and two road tests on the lockstep clock, with their recorded seeds, authored versions and map fingerprints. Guarded and open are separate tracks.
- Kitsilano city, with 12 routes from seed 1, 40 traffic cars and the lockstep clock. Dry, fog, rain and snow are separate weather legs. The definition pins the generated route fingerprint.
- Kitsilano city held out, with four routes each from seeds 101, 102 and 103 and the same city settings. The definition pins these routes with a separate fingerprint. Keep these reports apart from the tuned legs.

The [compound drive](../drive-lab.md#compound-drives) is in none of them: `arena_node.mjs --set compound` runs it, `--set all` is still the 60 challenges and two road tests, and a compound run is labelled `custom`. A numbered suite that includes it would be a new definition beside these.

A numbered run completes one of these members. Failed drives count as completed attempts. Incomplete runs, pilots, other presets and browser-local evaluations are labeled `custom`. The merge tools can qualify a complete run from version-aware shards only after checking the inputs and coverage. Unversioned publications and tapes remain `legacy`, including when they replay exactly. The leaderboard and README show each numbered version separately from legacy history. The leaderboard opens on the newest suite in which a model has a published result (`defaultSuite`, `static/js/lab/results.js`), so a new suite that so far holds only Rules' runs, as `v2` did on 27 November 2026, is one pick away and the models' legacy results stay in front until a model is published on it. Custom runs are listed individually on the leaderboard. A partial recording names the suite its writer was recording for (`suite_target` in the tape header) beside its `custom` label, and a complete set of parts qualifies for that suite only; parts with no target predate `v2` and merge as `custom`.

The browser can compare new local runs with versionless saved baselines under matching conditions. Comparisons involving a numbered suite require the same version.

New Node publication manifests use `jev-run-manifest/2`. The report, manifest, tape header and per-drive results declare the same `suite_version`. Replay checks simulation data against the recorded answers and drive hashes. Suite membership is verified separately, so labeling reports and merging shards do not change existing drive hashes.

Use `bench_node.mjs --replay TAPE.json.gz --check replay --json RUN.json` to export a complete exact benchmark replay for publication. The report retains the tape's manifest and recording date when the recorded engine and suite match.

When a change alters any canonical result, add a new definition and switch the Node writers to it: add `data/suites/vN.json` (`defined_from` is the main commit the change was built on), list it in `SUITES` in `scripts/canonical_suite.mjs` and make it `activeSuite`. Keep earlier definitions and recordings so publication and replay can verify older results on their declared source and engine. Every definition stays loaded: `canonical_suite.mjs --check`, the merge tools, `compare_repeats.mjs --plan` and `build_results.py` check an artifact against the definition it declares, so a `v1` report or tape still verifies as `v1` and never becomes `v2`. No `v1` result was published before `v2` replaced it; the rows published before either are `legacy`.

`canonical_suite.mjs` explains one report (`declared`, `eligible` and the `issues` that keep it
from a numbered suite) or several at once: with more than one path it prints the explanations
keyed by path, lists an unreadable report with its `error` instead of stopping, and with `--check`
exits 1 unless every report qualifies for the suite it declares. `run_manifest.mjs` checks several
reports or tapes at once the same way (keyed by path, `--check` failing unless all replay here),
and both take `--markdown` for a validation record: `canonical_suite.mjs` then prints a table of
each report's declared and eligible suite, whether it qualifies and its first issues, and
`run_manifest.mjs` one of each artifact's driver, suite, commit and engine, whether it replays here
and what to change first.

## Select and rerun benchmark routes

Use the same seed, map and requested count to regenerate route IDs. Use
`--list` to inspect selected IDs and route tags without driving. `--start-at`
includes the named route and all following routes. `--skip` drops named IDs and
`--limit` caps what remains. Filtering always preserves suite order.

```sh
node --experimental-default-type=module scripts/bench_node.mjs \
  --map kitsilano --seed 1 --count 12 --features city --list
node --experimental-default-type=module scripts/bench_node.mjs \
  --map kitsilano --seed 1 --count 12 --features city \
  --start-at s1-4 --skip s1-5 --limit 2 --check 1 \
  --quiet --progress --json subset.json.gz
```

`arena_node.mjs` takes `--start-at ID` the same way: the named drive and every later one in set
order, before `--only`, `--skip`, the filters and `--limit`, so a stopped run resumes where it
left off. An unknown ID fails like one in `--only`, and the run is labelled `custom`.
`--checkpoint FILE` rewrites an explicitly partial per-drive report (`stopped: "intermediate
checkpoint"`, its `summary.next` naming the drive to resume from) after every finished drive, so
an interrupted run keeps what it drove even without `--record`. `--baseline FILE` compares each
drive with a saved `--json` report by the same driver on the same track, on the fields that report
kept (its suite label and the comparison measurements aside), and lists the drives that differ or
that it lacks; `--check baseline` exits 1 when any does. Save the report on the tree before a change
and pass it on the tree after.

`--only-failed RUN.json` reruns just the routes (or, for `arena_node.mjs`, the drives) a saved
report failed, after checking that the report was made under the same conditions so its IDs name
the same routes. It never reruns held-out routes. `--fail-fast` stops a run after its first failed
route or drive; the report keeps what was driven and is marked stopped, as a budget stop is.
`bench_node.mjs` also takes `--max-failures N` and `--max-minutes N`, which stop the same way.
`--match 's1-[1-4]'` selects routes by pattern and `--order longest` or `shortest` sets the order
they are driven in. `--min-score N` fails the run when its mean score is below N, and
`--score-breakdown` prints how the scores are distributed and each route's weakest part. A suite of
held-out routes, by `--heldout` or by its seed, takes none of these options but `--min-score`.
`bench_node.mjs --jobs N` drives up to N routes at once, each in its own `bench_node.mjs` process
with `--only`, longest route first, and puts the results back in suite order before the summary,
`--baseline`, `--json` and `--check`. Every drive starts from a fresh world, so the report is the one
a run of one route at a time gives, timings aside. It drives offline drivers only, and refuses
`--record`, `--replay`, `--trace`, `--checkpoint`, `--reserve`, `--prompt-audit`, `--fail-fast`,
`--max-failures` and `--max-minutes`, which follow one drive after another. `soak.mjs --jobs N` runs up to N configurations at once and
prints each one's output whole when it ends; it refuses `--fail-fast`. CI's benchmark legs and the
hard city slice use `--jobs 4`, one per vCPU of the runner.
`--list-format markdown` with `--list` prints the planned routes and their tags, or the selected drives
and their conditions, as a Markdown table instead of JSON. `bench_node.mjs` also takes
`--list-format csv`, and its Markdown list gives the selection's totals.

With `--quiet`, the final JSON summary is the only standard-output line.
`--progress` sends each drive start to standard error, with the drives finished, the time elapsed
and an estimate of the time left. The full artifact is
written with `--json`; a `.gz` suffix compresses it. Selected subsets carry
the custom suite label.

Both runners take `--summary FILE`, which appends a Markdown summary of the finished run to the
file: the conditions, passes, mean score and suite version, failure reasons with their counts and
a table of the failed, errored or drifted routes or drives (the first 50, with simulation errors cut
to 200 characters). It also gives the display scores (progress, pace, comfort, margin and time
lost), the distance driven with the collisions and violations per kilometre, the registered
features' audit counters above zero, who decided and what it cost for a model driver, and the five
lowest-scoring passes. Benchmark CI passes
`$GITHUB_STEP_SUMMARY`, so each leg's verdicts appear in the run summary. Nothing is added to the
saved reports. The arena summary names the filters that chose its drives.

Saved reports can be summarised later without driving them again:

```sh
node --experimental-default-type=module scripts/run_summary.mjs data/runs/20261127-090850-rules.json
node --experimental-default-type=module scripts/run_table.mjs --columns id,pass,score,min_ttc_s --sort score RUN.json
```

`run_summary.mjs` prints the same Markdown for one or more saved benchmark or arena reports, or the
reports in a directory (an overview table first when there are several; `--output FILE` appends
instead; `--score-breakdown` adds the score spread and the weakest measure). `run_table.mjs`
prints a report's per-route table with the benchmark page's columns (`static/js/bench/columns.js`)
as Markdown, `--format csv`, `--format tsv` or `--format json` (one object per row); `--columns`, `--sort column[:desc]`, `--failures`,
`--find` (the page's search) and `--top N` choose the rows and columns, and `--compare OTHER.json`
adds each route's verdict in another saved report and its score change. `--with-score-parts` adds each
route's weakest part, points lost, stopped share and moving speed, `--view scores` (or `safety`,
`comfort`, `decisions`) picks one of the page's column sets, and `--stats` prints each column's range,
mean and median instead of the rows. A held-out run gets no score parts. The summary also counts the
open track's flagged choices by check, a parking run's outcomes and, for an arena run over several
maps, the passes on each map.

The browser benchmark can collect incident context, run a city covering row
and skip saving the run. Search the results by route ID or failure; a word starting with a minus
sign excludes routes, and a comparison such as `score<50`, `length>800`, `signals>=2` or `ttc<2`
tests a route tag or column. Press `/` to search and Escape to clear it. The failure reasons above
the table are buttons that find their routes, and the line above the cards names the shown run's
conditions (a held-out run also says to report it apart). The page
shows differences only for matching benchmark conditions and completed route
IDs. With a matching compared run (**Newest matching run** picks one), a "vs compared" column gives
each route's verdict there when it moved and its score change, and **Changed from compared run**
keeps only the routes that moved. The search, filters and sort stay in the address, so a reload or
a shared link shows the same rows. **Export Markdown** downloads the run's summary as the Node
runners write it (naming the routes whose verdict moved against a compared run), **Copy rerun
command** copies the `bench_node.mjs` command, with the run's conditions and the `--only` list of
the visible failed routes, that reruns them (never for a held-out run), **Export JSON** keeps a saved
run's name and time, and
the CSV carries the route tags, progress and pace (and, when comparing, the compared verdict and
score change) beside the table's columns. A score cell's tooltip explains the score's parts, a
card's change shows the compared run's own value on hover, and the comparison note says how many
routes are newly failing or newly passing, with the mean score change and its 95% interval.

Above the table, one square per route shows its verdict and leads to its row. Below the cards are the
score spread, the weakest measures and **Results by kind of route**, and a line gives the driver's
earlier saved runs under the same conditions. Searches also take `weakest:pace`, `score_loss>30`,
`stopped_share>0.3` and `moving_kmh<25`. **Columns** shows one group of columns, and **Clear filters**
resets the search. **Open a report file** reads a saved report from this device without uploading
it. **Copy summary** and **Copy table** put the run on the clipboard, **Copy run command** copies the
`bench_node.mjs` command for the whole suite, **Use these settings** fills the form with the shown
run's conditions, and **Swap with compared** exchanges the two runs. The address names both runs, so a
link opens them. With a paid driver the form says what the run would cost, from its newest saved run.
During a run the tab's title shows the progress, and closing the tab asks first; a run that ends in a
background tab leaves its result in the title. Press `n` or `p` for the next or previous failed route,
choose a kind of route to find its routes, hover over a column's header for what it measures, and drop
a saved report anywhere on the page to open it.

A held-out run, by the box or by its seed, is shown without the parts that diagnose single routes: the
squares, the score spread, the kinds of route, the point losses, the `n` and `p` keys and the buttons
that copy its command or settings.

## Select and rerun soak configurations

`--list` prints the IDs assigned to a shard. Pass those IDs to `--only` or
`--skip` to retry specific configurations.

`scripts/soak_summary.py ARTIFACTS --previous LAST_WEEK.json` adds a "Since the previous soak"
section to the summary: the legs that started or stopped failing (or were added or dropped), each
leg's routes that started or stopped failing (a route failing for another reason is the same
failing route), and the failure reasons and artifact coverage that moved. `--compare
LAST_WEEK.json THIS_WEEK.json` prints that comparison for two saved `--json` summaries, and
`--comparison-json FILE` keeps it as `jev-soak-comparison/1`. `--fail-on-audit` makes every
recorded drive verdict count, and `--require-count` checks the requested number
of routes completed. `--fail-fast` finishes the report after the first failed
configuration and lists IDs still queued. The scheduled soak retains its usual
policies.

Use [weekly city soak history](../validation/next-thousand/soak.md) on raw `soak-0` through
`soak-7` artifacts to compare multiple weeks, identify missing routes and find recurring failures
among comparable observations.
