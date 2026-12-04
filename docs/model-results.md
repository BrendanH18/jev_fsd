# Model results

The first live results for model drivers (ROADMAP Phase 2). Everything here was run on
11 November 2026 from commit `ce670cd` (the simulation, sensing, candidates and question wording
unchanged), Node 22.23.4, lockstep clock, each challenge's own authored seed, weather, time and
traffic. Every model drive below is committed as a recording under `data/recordings/` and replays
exactly with no key and no model call:

```sh
PORT=8331 uv run server.py      # in one terminal; it keeps running
node --experimental-default-type=module scripts/arena_node.mjs --replay data/recordings/jev-arena-2026-11-11.json.gz --check 1   # in another
```

A recording replays exactly only on the JavaScript engine it was made on (here V8, through Node),
and only on a tree whose traffic, sensing and candidates ask the same questions. The 12 November
1.8 fixes (`docs/validation/other-maps-round2-2026-11-12.md`) change traffic, so after them 54
of the 62 drives replay exactly; `door-zone`, `snow-plow`, `zipper`, `roundabout-gap`, `make-room`,
`on-your-bumper` and both road tests ask questions the recordings have no answer for, which fall back
to Rules (Jev still passes all 62, DeepSeek still fails only `double-parked`). Check out `dcfc663`
to replay every drive exactly, or record those eight again. Since 27 November 2026
`scramble` and `bridges-freeze-first` drift too (52 of 62): see
[which tapes replay on the current tree](#which-tapes-replay-on-the-current-tree).
The per-drive results are in `data/results/2026-11-11/`.

The [Kitsilano city results](validation/city-model-pilots.md#complete-city-suites)
cover the 12-route dry suite for Rules, Cautious, Jev and Claude Haiku 5.5,
with recorded replies and provider usage for both models.

## Which tapes replay on the current tree

Every published tape declares the revision and Node release it replays exactly on: `source_commit`
in its manifest, or `replay_source_commit` in its [published row](../data/results.json) for the
tapes that predate manifests. The leaderboard gives the command for each. A change to traffic,
sensing or candidates changes the questions a drive asks, so a tape can stop replaying on later
trees while its published result stands on the declared one. On 27 November 2026 traffic's lane
joins at traffic circles were made to match the router's
([record](validation/lane-join-parity-2026-11-26.md)); checked that day on Node 22.23.5:

| Tape (`data/recordings/`) | Declared revision | On the declared revision | On main, 27 November |
|---|---|---|---|
| `20261121-075524-jev` (Kitsilano city, 12 drives) | `9b53a07` | all 12 | none of 12: traffic differs from the first circle on every route |
| `20261121-092730-llmclaudehaiku55` (Kitsilano city, 12 drives) | `9b53a07` | all 12 | none of 12 |
| `20261203-233248-jev`, `20261204-002204-llmclaudehaiku55` (Kitsilano city, 12 drives each) | `3f4aa41` | all 12, each tape | recorded later |
| `jev-open-2026-11-20`, `claude-haiku-arena-2026-11-20`, `claude-haiku-open-2026-11-20` (62 drives each) | `a616469` | all 62, each tape | 58 of 62: `scramble`, `roundabout-gap`, `bridges-freeze-first` and `road-test-kitsilano` drift |
| `jev-arena-2026-11-11`, `deepseek-arena-2026-11-11` (62 drives each) | `dcfc663` | all 62, each tape | 52 of 62: `door-zone`, `snow-plow`, `zipper`, `scramble`, `roundabout-gap`, `make-room`, `on-your-bumper`, `bridges-freeze-first` and both road tests drift |
| `deepseek-door-zone-2026-11-11`, `liquid-d1-door-zone-2026-11-11`, `luna-door-zone-2026-11-11` (1 drive each) | `dcfc663` | as recorded, each tape | drifts, as before |
| `granite-local-2026-11-11` (2 drives) | `dcfc663` | both drives | both drives |

Wording changes since then ask the models different questions. On `3f4aa41` (3 December),
`jev-open-2026-11-20` replays 57 of 62 drives, `jev-arena-2026-11-11` replays 51, and neither 62-drive
Claude Haiku tape replays any. The two December tapes were recorded on that revision. #174 changed the
siren wording after it, and how they replay since then hasn't been measured.

A drifted replay runs out of recorded answers and falls back to Rules, so its verdicts are not the
model's. The weekly [replay drift workflow](../.github/workflows/replay-drift.yml) replays every
published tape on main and on its declared revision and reports both; it never fails a change. Its
summary opens with a table of the tapes, runners, drive counts, Node versions and published
revisions (`scripts/report_replay_drift.py matrix --markdown`), and each replay's line gives its
wall time, server start included (`seconds` in its `--json` verdict), to set the job's timeout by.

## The open track (ROADMAP 4.2), 20 November 2026

On the guarded track every manoeuvre a driver is offered has already passed the shared safety filter, so a
pass says more about the filter than the driver ([4.1](../ROADMAP.md#phase-4-a-benchmark-that-separates-drivers)).
On the open track the filter flags a manoeuvre that breaks a road rule instead of removing it, says which rule,
and leaves the choice to the driver; a predicted collision is still removed and the emergency brake still runs
([how it works](reference/benchmarks.md#benchmarks-and-validation)). The same 60 challenges and 2 road tests,
Node 22.23.4, lockstep, each challenge's authored seed. Every model drive is recorded and replays exactly on the
tree it was published with (`a616469`; [later trees drift](#which-tapes-replay-on-the-current-tree)):

```sh
node --experimental-default-type=module scripts/arena_node.mjs --replay data/recordings/claude-haiku-open-2026-11-20.json.gz --check replay
```

The results page plays four open-track drives on demand. In the paired Ottawa replay, pause at
10 seconds to see where Haiku has stopped. Scrub forward to follow Jev through the work zone as
Haiku waits. Both panels follow elapsed driving time, and a shared link opens both drives at the
selected moment. [Compare Jev and Haiku at 10 seconds](https://brendanh18.github.io/OpenStreetDrive/results.html?replay=jev-flagger&compare=claude-haiku-flagger&at=10#replay-heading)

The gallery also shows Jev’s flagged choice on the unprotected left and its right turn on red in
Calgary. The viewer renders sampled poses and signal states from exact replays of the saved drives.
It works without an API key or model calls. Run the local server on port 8331 before rebuilding the
browser data.

```sh
node --experimental-default-type=module scripts/arena_node.mjs \
  --replay data/recordings/jev-open-2026-11-20.json.gz --only right-on-red \
  --browser-replay static/replays/jev-right-on-red.json --check replay
```

The export requires every tape answer and the replay result to match the original recording.
It records a repository-relative source path when the recording is inside the repository.
An export from elsewhere keeps the result hash and omits the local path.

| Driver | Model | Guarded | Open track | Flagged choices (drives) | Model's own decisions, open | Score, open | Cost, open |
|---|---|---|---|---|---|---|---|
| Rules | none | 62 / 62 | 62 / 62 | 0 | n/a | 65.0 | $0 |
| Cautious agent | none | 62 / 62 | 62 / 62 | 0 | 99.98% | 63.8 | $0 |
| Jev | `jev-1.14.0` | 62 / 62 (11 Nov) | 62 / 62 | 8 (5) | 99.98% (3 timeouts) | 63.3 | $1.47 |
| Claude Haiku 5.5 (LLM) | `claude-haiku-5-5`, Claude Platform, effort low | **61 / 62** | **61 / 62** | 216 (37) | 100% | 61.9 | $4.53 |

A **flagged choice** is a decision at which the driver went on with a manoeuvre whose 3-second prediction broke a
road rule (`flagged_choices`, `flagged_by_check`). Rules and the cautious agent never take one, and drive the open
track exactly as the guarded one (all 124 drives identical but for the trace's offered candidates). The score is
the combined score of `bench/scores.js`, shown, not saved.

**The two models differ, and the open track says why.** Jev took a flagged manoeuvre 8 times in 5 drives, five of
them turning left across oncoming traffic that had the right of way (`fails_to_yield_to_oncoming`). Claude Haiku
took one 216 times in 37 drives: rolling a stop sign (68), going on at a red (39), going round the double-parked
van without room (18), turning across oncoming traffic (15), not stopping for a pedestrian (11), passing a school
bus with its red lights flashing (11), driving into geese (9) and 15 other rules. Most of those never became a
violation: a decision holds for 250 to 650 ms and the prediction looks 3 s ahead, so Haiku usually chose to stop
again before the line, and the audit counted no red light, rolled stop or collision on either track. The
difference shows in the drives it lost and in its score, 61.9 to Jev's 63.3 (Haiku scores 63.2 on the guarded track).

- **Open track, `flagger` (Ottawa):** Haiku chose a manoeuvre flagged for the STOP paddle eight times.
  It stopped with its front 1.034 m over the line, just outside the work zone's 1 m waiting window.
  The paddle stayed at STOP for every recorded request and the drive timed out.
- **Guarded track, `on-your-bumper` (Winnipeg):** Haiku chose to let the tailgater by on all four early
  offers. At the red light it chose `keep_lane_stop` when both remaining options predicted hard braking,
  despite advice to brake at no more than 3.8 m/s². The audit counted one brake check at 33.183 s.

Both failures replayed exactly. [Decision and audit evidence](validation/haiku-two-losses-2026-11-21.md).

That meets the Phase 4 exit: two models with measurably different scores for a stated reason. It is one run of
each model on one set, so the size of the gap, not its direction, is what further runs should check.

**What it cost and what went wrong.** About $136 in model calls: $1.71 for Jev, $17.80 for Claude Haiku and $116
for a Claude Sonnet 5.5 run that was dropped at the owner's request and is not published (live test runs now use
Jev and Claude Haiku 5.5 only, AGENTS.md). The first attempt ran 36 processes against one Anthropic organisation
and one local server; Anthropic's limit on requests in flight across all models answered most Claude calls with a
429, and the server's own `JEV_FSD_RPM` cap refused 604 of Jev's, all of which fell back to Rules. Those runs were
thrown away and recorded again with 12 Claude requests in flight at most; Jev's seven affected drives were
recorded again and spliced in (`scripts/merge_recordings.mjs`). After review changed the open track's wording for
black ice and for cyclists, four drives of each open recording were recorded again on the published tree. The
Claude Platform's replies carry an encrypted thinking `signature` of about 1.7 KB per call, which made each Haiku
recording 16 MB; the server now leaves it out of the trace (`without_signatures`, `jev/llm.py`), and the published
recordings had it emptied, which replays exactly. The per-drive results are in `data/results/2026-11-20/`.

## The 60 challenges and the 2 road tests

| Driver | Model | Passed | Model's own decisions | Rules fallbacks | Hard brakes | Emergency brakes | Driving time | Cost |
|---|---|---|---|---|---|---|---|---|
| Rules | none | 62 / 62 | n/a | n/a | 132 | 1 | 3,518 s | $0 |
| Cautious agent | none (browser agent) | 62 / 62 | 99.98% | 0 | 182 | 0 | 3,877 s | $0 |
| Jev | `jev-1.14.0` (asked as `jev-latest`) | 62 / 62 | 99.95% | 1 (a timeout) | 137 | 5 | 3,785 s | $1.26 |
| DeepSeek V4.1 Flash (LLM) | `deepseek/deepseek-v4.1-flash-1017`, reasoning off | **61 / 62** | 99.0% | 7 (timeouts) | 148 | 0 | 3,815 s | $2.55 |

"Model's own decisions" is `model_share` (ROADMAP 2.4), weighted by decisions; Jev answered
12,096 of its 12,102 decisions itself, 5 were answered locally and 1 fell back to Rules, so, as 2.4
predicted, the local share is near zero.
"Emergency brakes" are the shared emergency brake stepping in under the driver
(`safety_brakes`): twice in `right-on-red`, twice in `on-your-bumper` and once in `zipper` for Jev.
None of them led to a failure. Jev took 7.6% longer over the set than Rules, most of it in
`road-closed` (93 s longer) and `into-the-sun` (34 s longer); the recordings show each decision
for anyone who wants to see why.

**DeepSeek fails `double-parked`** (Toronto: a van stands double-parked in the car's lane): it
stopped behind the van and stayed there. It answered "stop, `keep_lane_stop`" to 577 of its 674
calls, though a lane change to the left (`left_1_target`) was among the safe options at least 55
times; it timed out at 180 s, and in the little it did move it also failed to yield once. Rules
finished in 33 s. Apart from that drive DeepSeek drove much as Jev did: 1% of its decisions were
answered locally (questions with one eligible answer, mostly the motion question), 7 fell back to
Rules when the provider took more than 10 s, and it never needed the emergency brake. Its median
call took 0.61 s (p95 1.30 s), with 6,187 input tokens (p95 6,991), at $0.00021 a decision as
billed: prompt caching brought it down from the $0.00031 of the pilot.

The other three drivers pass everything, so on pass or fail this set tells only DeepSeek apart, and
on one drive. That is the problem ROADMAP Phase 4 is for: every option offered to a driver has
already passed the safety filter.

### Other model drivers, one challenge each

These were pilots to price and check each driver before a full run: the three hosted drivers on
`door-zone` (Kitsilano, dry), and Granite, the local one, on `dont-splash` and `left-on-red`. Each
passed, with every decision the model's own and no fallback.

They were recorded before the LLM driver counted the provider's billed cost (see
[the endpoints](#endpoints-checked-against-real-providers-roadmap-23)), so the `cost_usd` saved
with the DeepSeek and Luna pilots (in their recordings and `data/results/2026-11-11/`) is tokens at
catalogue prices: $0.0078 and $0.108 for the drive. The billed cost below is OpenRouter's own
`usage.cost`, which each recorded reply also carries: $0.053 and $0.080. Liquid d1 is a decision
model, whose driver already counted the billed cost.

| Driver | Model | Where | Decisions | Billed cost a decision | Latency p50 / p95 |
|---|---|---|---|---|---|
| `llm:deepseek` | `deepseek/deepseek-v4.1-flash-1017` | OpenRouter | 170 | $0.00031 (catalogue: $0.000046) | 0.64 / 1.43 s |
| `llm:luna` | `openai/gpt-6-luna` | OpenRouter | 165 | $0.00049 (catalogue: $0.00066) | 1.24 / 4.33 s |
| `decision:liquid-d1` | `liquid/d1-20260930` | OpenRouter Decisions API | 185 | $0.00005 | 0.48 / 0.64 s |
| `llm:granite` | `granite4.2:3b` | Ollama, this Mac | 240 (`dont-splash`, `left-on-red`) | $0 | about 1 s |

LLM prompt version (the hash of `SYSTEM_PROMPT` in `static/js/brain/llm-prompt.js`):
`971452a84ca8b571`. DeepSeek's full run is `data/recordings/deepseek-arena-2026-11-11.json.gz`
(1.2 MB), recorded in five shards on one server and merged; it replays exactly.

## The city suite

| Driver | Kitsilano, dry / fog / rain / snow | Other 11 maps, two routes each, dry | Runs |
|---|---|---|---|
| Rules | 12 / 12 / 12 / 12 | 22 / 22 | `data/runs/20261111-130206-rules` to `-130221-rules` |
| Cautious agent | 10 / 10 / 12 / 6 | 17 / 22 | `data/runs/20261111-172000-cautious` to `-172014-cautious` |

The cautious agent's failures: Kitsilano dry `s1-1` collision with a pedestrian and `s1-12` braked
hard with a tailgater close behind; fog `s1-1` timeout and `s1-8` failed to yield; snow `s1-2`,
`s1-6`, `s1-12` failed to yield, `s1-3` timeout, `s1-4` collision and failed to yield, `s1-10`
stuck and failed to yield; on the other maps, one route each in five cities: Edmonton and Montreal
`s1-1` stuck and failed to yield, Québec City `s1-1` and Toronto `s1-2` timeouts, Winnipeg `s1-1`
failed to yield. Rules was tuned on this suite in Phase 1 and the cautious agent
was not, so read this as a measure of the suite, not of the agent alone.

**Jev and Claude Haiku on the city suite.** On Kitsilano dry, Jev passes 7 of 12 drives and Claude
Haiku 5.5 passes 10 of 12 (3 December 2026, suite `v2`). Their first runs, on 21 November, passed 2
and 3; in most of the failed drives our instructions told them to hold at a stop sign they had
already passed.
[Both runs, the failures and the costs](validation/city-model-pilots.md#3-december-2026-the-rerun).

## Live check of the saved cases (ROADMAP 2.1)

`uv run scripts/verify_jev.py`, 11 November 2026, model `jev-1.14.0`: **39 of 39 pass** (the 11
fixtures in `static/tests/fixtures/jev/` and the 28 cases in `data/snapshots/`), total $0.0039.
No wording needed fixing. Two are close calls between two acceptable answers:
`building_hidden_traffic` (keep_lane_stop 51%, hard_brake 49%) and `following_brake`
(keep_lane_stop 55%, hard_brake 45%).

| Case | Answer (top probability) | Input tokens |
|---|---|---|
| amber_clear | drive 83%, keep_lane_target 61% | 3,104 |
| amber_stop | stop_at_line 83% | 2,737 |
| bridges_freeze_first | drive 100%, slow_for_ice 98% | 3,250 |
| building_hidden_traffic | keep_lane_stop 51% | 1,036 |
| car_ahead | drive 99%, stop_at_line 87% | 2,163 |
| chasing_the_ball | slow_for_ball 90% | 2,317 |
| clear_road | keep_lane_faster 66% | 965 |
| crosswalk_approach | drive 70%, stop_for_pedestrian 87% | 2,442 |
| crosswalk_at | stop 100%, keep_lane_stop 100% | 1,419 |
| cyclist_ahead | drive 100%, keep_lane_target 51% | 3,535 |
| dont_splash | ease_round_puddle 99% | 3,516 |
| fog_unseen_traffic | keep_lane_cautious 60% | 2,425 |
| follow_the_officer | drive 63%, wait_for_officer 84% | 2,768 |
| following_brake | keep_lane_stop 55% | 1,266 |
| following_merge | drive 100%, keep_lane_target 83% | 2,555 |
| goose_crossing | drive 93%, wait_for_geese 96% | 3,219 |
| green_light | drive 100%, keep_lane_target 94% | 1,768 |
| into_the_sun | keep_lane_target 60% | 1,994 |
| left_on_red_clear | drive 92%, keep_lane_cautious 27% | 2,588 |
| left_on_red_traffic | stop 100%, keep_lane_stop 99% | 1,752 |
| mid_block_approach | drive 84%, stop_for_pedestrian 81% | 2,453 |
| mid_block_at | stop 100%, keep_lane_stop 99% | 1,432 |
| mid_block_cleared | keep_lane_cautious 73% | 2,491 |
| no_turn_on_red | stop 100%, keep_lane_stop 99% | 1,659 |
| on_your_bumper | let_tailgater_pass 99% | 2,223 |
| one_car_at_a_time | drive 93%, wait_for_oncoming_narrowing 95% | 3,608 |
| open_door | drive 99%, keep_lane_target 52% | 2,884 |
| parking_car | drive 99%, keep_lane_target 63% | 3,452 |
| pothole_season | ease_round_pothole 93% | 3,236 |
| pulling_out | drive 99%, keep_lane_target 59% | 3,453 |
| red_light | stop 100%, keep_lane_stop 98% | 1,493 |
| red_light_far | drive 100%, stop_at_line 94% | 1,287 |
| reverse_lights | drive 86%, yield_to_reversing 97% | 3,318 |
| road_closed | drive 96%, stop_for_closure 94% | 3,495 |
| room_to_park | drive 83%, wait_for_parker 93% | 3,708 |
| stop_sign_at_line | stop 100%, keep_lane_stop 99% | 1,550 |
| stop_sign_completed | drive 100%, keep_lane_target 98% | 1,872 |
| stop_sign_far | drive 100%, stop_at_line 81% | 1,317 |
| turn_ahead | keep_lane_target 90% | 1,460 |

## What a decision costs (ROADMAP 2.2)

| | Input tokens p50 / p95 / max | Latency p50 / p95 | Cost a decision, mean / max |
|---|---|---|---|
| Jev, plain road (`clear_road`) | 965 | 59 ms | $0.00004 |
| Jev, busiest saved case (`room_to_park`) | 3,708 | 76 ms | $0.00016 |
| Jev, 62 challenges and road tests | 2,372 / 3,696 / 4,810 | 69 / 105 ms | $0.00010 / $0.00020 |
| Jev, Kitsilano city dry | 3,391 / 4,478 / 5,225 | 77 / 121 ms | $0.00014 / $0.00022 |
| An LLM, any of them | 5,200 to 7,000 (the system prompt alone is about 5,000) | see above | see above |

Jev's price is $0.042 a million input tokens. The city suite, with every free-drive feature on, is
now the costliest place to drive: its median request is 43% larger than a challenge's.

**The ceiling.** A new situation clause, or new question wording, must keep:

- each question's instructions under **4,000 characters** on the city suite (the November 21 city
  run peaked at 3,006 characters and the server refuses anything over 6,000);
- a Jev decision under **5,500 input tokens**, about $0.00023 (39 decisions exceeded this target
  in the November 21 city run, with a maximum of 5,927);
- the LLM system prompt under **6,000 tokens** (about 5,000 today).

Audit input sizes from a saved Jev recording without running a server or replaying a drive:

```sh
node --experimental-default-type=module scripts/audit_jev_tokens.mjs data/recordings/jev-arena-2026-11-11.json.gz
```

The JSON gives each drive's recorded call count, the number with provider-reported usage,
the recorded input token total and maximum, and the number above 5,500 tokens. Calls without
usage are included in the call count only.

## Endpoints checked against real providers (ROADMAP 2.3)

| Kind | Provider | Model | Result |
|---|---|---|---|
| Decision model, hosted | TypeSafe, through `decision:<name>` | `jev-latest` (`jev-1.14.0`) | works; the same choices as the built-in `jev` driver on three saved cases |
| Decision model, hosted | OpenRouter Decisions API | `liquid/d1` | works; drove `door-zone` |
| Decision model, hosted | OpenRouter Decisions API | `perplexity/pplx-decider-v1.1-27b` | **gone**: HTTP 404, removed from the examples |
| LLM, hosted | OpenRouter | `openai/gpt-6-luna`, `openai/gpt-6.1-terra`, `deepseek/deepseek-v4.1-flash-1017` | work with the default `json_schema` format and reasoning turned down |
| LLM, local | Ollama 0.40.9 on an Apple-silicon Mac | `granite4.2:3b` | works once the context is raised and thinking is off (below) |

What needed changing:

- **Ollama's default context is 4,096 tokens**, smaller than the prompt; Ollama refuses the
  request with HTTP 400. Start it with `OLLAMA_CONTEXT_LENGTH=16384 ollama serve`.
- **Thinking models reply with nothing**: Granite 4.2 spent all 400 `max_tokens` thinking. Add
  `"extra_body": {"reasoning_effort": "none"}` (Ollama) or `{"reasoning": {"effort": "minimal"}}`
  (OpenAI models on OpenRouter).
- **The LLM driver ignored the provider's billed cost.** OpenRouter reports `usage.cost`; the
  decision-model driver used it, the LLM driver priced tokens at the configured list price. For
  DeepSeek V4.1 Flash the list in OpenRouter's model catalogue said $0.006 a million input tokens
  and the bill came to about $0.05: seven times the estimate, which the budget guard never saw. Both
  drivers now use `usage.cost` when it is reported (`reported_cost` in `jev/endpoints.py`).

llama.cpp has not been tried.

## Spend and what went wrong

The budget for this first comparison was $5 ([D2](../ROADMAP.md#open-decisions)). About **$5.79**
was spent: $3.16 with TypeSafe (live check $0.004, the 62 Jev drives $1.05, the 14 re-recorded
$0.45, the unpublished city run $1.66) and $2.63 with OpenRouter (smoke tests and pilots about
$0.25, the stopped DeepSeek and Luna runs the rest). The overrun came from the cost estimate
above; the runs were stopped as soon as the bill was checked. The budget was then raised for
DeepSeek's full run, which cost $2.57 more, with the server's count (now the billed cost) matching
OpenRouter's to within 2 cents: **about $8.36 in all** to date.

Two things to avoid next time:

- **Several runs against one server share its rate limit.** The first Jev challenge run overlapped
  the city run, and 14 of its drives lost 1,545 decisions to the server's own 429. Those 14 were
  recorded again on their own server; the published recording has them. Give each parallel run its
  own server, or raise `JEV_FSD_RPM`.
- **Recordings used to be written only at the end.** Stopping a run lost its finished drives.
  `arena_node.mjs` and `bench_node.mjs` now save after every drive.

## What is still open for 2.5

- Both city runs again with the siren wording of #174 (about $7.50): Jev's three failures to pull over
  came from the old wording.
- A second LLM over the 62 drives, if wanted: GPT-6 Luna about $5.50 at billed prices. A larger LLM
  such as GPT-6.1 Terra (about $0.0055 a decision) costs about $60 for the 62 drives, so it needs a
  smaller set or a bigger budget.
