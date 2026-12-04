# Changelog

## Unreleased

- Build a third 1000 improvements in 10 areas of 100, with no seeded result changed
  ([inventory](docs/validation/third-thousand/README.md)):
  - A drive report explains each failure, compares your drive with any saved or published one and
    keeps a note for next time. The challenge library has a practice summary and three drives a day.
  - The arena runs from the command line in shards, resumes from a checkpoint and writes CSV and JUnit.
    Saved evaluations can be named, merged and compared, and the replay player skips stops.
  - The leaderboard ranks drivers with the uncertainty of each pass rate and the cost per pass, opens a
    driver's whole record and sets two drivers side by side.
  - New benchmark tools say how much a driver varies, whether one is better than another, where the
    score went and whether a run is good enough.
  - A driver from outside has one path from a scaffold to a bundle a maintainer can replay, with a driver
    kit and an offline conformance check. [Adding a driver](docs/agents.md#from-a-scaffold-to-a-verified-bundle)
  - Connect a model checks keys and URLs as you type, searches a provider's models by price and edits
    saved models. `scripts/models.py` does the same from a terminal, and `scripts/inspect_map.py`
    answers questions about a map.
  - A drive recorder, a decision review and map and route reports explain a drive after it ends.
  - The scene gains rear-window and front-wheel views, better framing in portrait windows and tools that
    measure and inspect a frame.
  - The HUD gains display units, a trip computer, turn-by-turn directions, saved destinations, voice
    guidance and a settings search and backup.
  - More repository rules are checked, the weekly soak and benchmark failures are triaged with the command
    that reruns each, and every script is listed. [Scripts](docs/reference/scripts.md)
- Publish new Kitsilano city results: Jev passes 7 of 12 drives (2 before) and Claude Haiku 5.5 passes 10
  (3 before). The old runs stay, with a note about the bug in our instructions.
  [City results](docs/validation/city-model-pilots.md#3-december-2026-the-rerun)
- Tell decision models and LLMs stopped at a red light or stop sign to pull over for an ambulance or fire
  truck. They were told to hold still for the light, or that they had already pulled over.
- Stop telling decision models and LLMs to hold still for a stop sign they have already passed. Turning
  left at a stop sign, they were told that the stop was not completed until the drive timed out.
- Start the app with `uv run openstreetdrive` from the checkout (`uv run server.py` still works), and open
  it at `http://localhost:8322`, the address the server now prints.
- Connect decision models from six more providers' own APIs on the Decision models tab: SubQ (Snap,
  with the same `SUBQ_API_KEY` as SubQ's LLMs), Liquid AI, Baseten, DeepInfra, Fireworks and Morph.
  Their lists show only decision models, and prices fill in. [Decision models](docs/agents.md#decision-models-jev-and-others)
- Keep API keys in one place: the new **API keys** tab of Connect a model (and **API keys…** in the
  ▾ menus) holds one key per provider for its decision models and LLMs alike. A provider whose key
  is saved no longer asks for it again, and the dialog is shorter: one-line intros and a folded
  price box. [Connect a model](docs/agents.md)
- Connect a SubQ model from Subquadratic's own API: pick **SubQ** in Connect a model, paste a
  `SUBQ_API_KEY` and choose a model. Low reasoning effort, room for its reasoning and current prices
  fill in. [Connect a model](docs/agents.md)
- Compare committed benchmark runs with matching conditions, inspect timed replay differences,
  review repeat-study verdicts and compare exported practice attempts offline.
  [Driving evidence workflows](docs/validation/evidence-workflows/README.md)
- Check outside-driver submissions, inspect authored scenario changes and find prepared-map
  feature sites. Export a practice portfolio with progress goals and a private backup option.
- Sync the first Boat check from the warm clone's Git tree when the same tree is available locally.
- Explain route snaps, joins and alternate plans offline. Compare Node check reports and verify a
  transferred demo against its detached file manifest.
- Jump to a recorded event or disagreement in a paired replay and compare speed and distance on
  the shared clock.
- Compare published model answers on the results page and combine private practice backups across
  browser profiles.
- Reconcile saved parity, city, model and storage evidence for a candidate scenario.
- Inspect tuned benchmark traces by tick and find recorded braking, standstill and traffic episodes.
- Preview changes to saved Drive Lab progress before restoring a backup. Use elapsed time on new
  replay exports whose authored drive begins partway through a signal cycle.
- Creep up to a traffic circle that remains obscured in the stop zone, even while waiting for a
  model reply. Buildings now count when checking the view around the ring.
- Announce a relocated U-turn before the next turn when the U-turn comes first on the route.
- Add 5,000 offline views across recorded-answer comparisons, published drive outcomes, built-in
  practice baselines and open-track flag evidence. [Evidence catalogs](docs/validation/next-five-thousand/README.md)
- Read Jev's and Claude Haiku's recorded answers on 248 drives from the leaderboard. Prepare the
  held-out model comparison offline and trace individual replay mismatches to their published
  revisions. [Inventory of all 300 improvements](docs/validation/three-hundred/README.md)
- Watch Jev pass and Claude Haiku time out at the Ottawa flagger on one replay clock. Share a link to the same moment in both drives.
- At a roundabout, the driver judges whether an approaching vehicle can stop from the deceleration its tires achieve, including on slippery roads.

- Add four offline diagnostic reports with 1,000 selectable views for published replay evidence,
  matched model repeats, weekly city soak coverage and benchmark trace drift
  ([inventories](docs/validation/next-thousand/README.md)).

- Build 1000 more improvements in 10 areas of 100, with no seeded result changed
  ([inventory](docs/validation/second-thousand/README.md)):
  - Bicycles, car paint, brake glows, wipers, street lights and road furniture draw in shared
    batches, and signs come from atlases: the matched High dry frame falls from 353 to 211 draw
    calls, under the 300 target. `?stats=1` estimates GPU memory, and dynamic resolution is opt-in.
  - Parks, ponds, rivers and the sea are drawn, with hydrants, utility poles and wires, bridge
    parapets, worn and wet surfaces, balconies, shop signs and late-night windows. Trees turn in
    autumn, and the sky gains moon phases, coloured stars, cirrus, afterglow and fog banks.
  - Cars gain reversing, fog and side-marker lamps; the driven car seats a driver and leaves tyre
    marks and snow tracks; people and cyclists move more naturally; buses kneel and sway; and the
    route ribbon, destination pin and cameras gain clearer cues and smoother framing.
  - The HUD grades speeding, shows the arrival time and the turn after next, queues notices into a
    filterable log, groups the feature switches, previews the garage and adds HUD size and
    light-theme choices.
  - The arena estimates an evaluation's cost, reruns only failed drives and gains more filters; the
    practice library, drive history, road test sheet, leaderboard and replay player gain detail.
  - Steering wheels and tilt steering join the inputs, with a Test controls panel, key presets,
    remappable pad buttons, sound captions, spoken guidance, text size and a colour-blind palette.
    Photo mode gains a self-timer, larger saves and a session strip.
  - The simulation can explain a decision, check a drive against its twin and profile each step and
    feature hook; the registry reports itself and generates its hook table.
  - The local server compresses replies for browsers, revalidates by ETag, reports its own
    diagnostics and caches finished route searches. The map tools gain statistics, route checks and
    21 more audit checks.
  - `scripts/compare_runs.mjs` compares saved benchmark and arena runs offline, both runners gain
    `--only-failed` and `--fail-fast`, and the /bench page compares and exports per route.
  - `scripts/import_graph.mjs` and `scripts/check_repo.mjs` check imports and the repository's
    written rules without running anything.

- Build 500 improvements in 10 areas, most of them in the 3D scene and HUD rewrite
  ([inventory](docs/validation/five-hundred/README.md)):
  - Asphalt, sidewalks, curbs, roofs and facades gain procedural normal and roughness maps, worn
    wheel paths, crack sealing, drains and lids. Buildings get three facade styles per kind, rooms
    behind their windows, rooftop units, cornices and awnings. Signs and skylines light up at night.
  - The sun casts three shadow cascades. At night nearby lamps and headlights light the streets per
    pixel, with halos and beams in mist. The sky and fog follow Rayleigh and Mie scattering with
    aerial perspective.
  - Where the browser has multi-draw, scenery, parked cars, traffic, road layers and buildings draw
    in shared batches. The wet-road mirror skips what it cannot show, raindrops ripple standing
    water, and Ultra keeps MSAA beside its ambient occlusion.
  - Cars are lofted through rounded sections, with curved glass, a recessed trunk lid, a diffuser,
    arch liners and shut lines. Actors, overlays and cameras gain night lighting, smoother motion
    and clearer cues.
  - The driving HUD docks into a compact trip card, minimap, bottom instrument cluster and a
    collapsible insights drawer. Settings is a tabbed sheet whose garage repaints or swaps your car
    without a reload.
  - The arena keeps its filters in the address and exports each attempt's identifiers. The drive
    history sorts, filters and exports CSV, Beat-the-AI badges come from the published results, and
    leaderboard cells open the replay gallery, whose player loops and steps decisions by key.
  - Drivers can remap the driving keys, steer and move through dialogs with a gamepad (with rumble
    and a right-stick camera), tune touch steering, hear new sound cues with an alert volume, use
    photo presets, and press K for a spoken driving status.
  - The simulation can inspect itself without changing a drive, step errors name the stage and
    feature that threw them, and the decision trace explains, exports and lists manoeuvre switches.
  - The local server says why a route or drive suggestion came back empty, `verify_jev.py` checks
    every snapshot before any paid call, endpoint files report typos and clamped timeouts, and the
    offline map audit checks edge lengths, connectivity, signal approaches and roundabout rings.
  - Benchmark and arena runs write Markdown summaries and compare themselves field by field with a
    saved or committed baseline, and CI reports each leg's verdicts and baseline differences.

- Join traffic's lanes the way the router does, and allow a turn of exactly 130° on both sides, so the
  Python and JavaScript routing checks agree with no known differences. Results under suite `v1`'s
  conditions changed, so suite `v2` (the same drives) is now the active suite; `v1` artifacts still
  verify as `v1`, and the Rules baseline is recorded again
  ([record](docs/validation/lane-join-parity-2026-11-26.md)).
- Slow for a traffic circle the car cannot yet see round in fog, as for a stop, until the ring comes
  into view.
- Replace the project icon with a car seen from above, sensing the road ahead between lane lines, and
  show it on the arena and benchmark pages too.
- Ease off when approaching stopped traffic with a tailgater behind, and brake firmly when the
  remaining gap requires it.
- Start the arena's time limit and real-time pacing at the start of the drive, including on
  challenges that cue a traffic signal. Saved browser runs flag the timing change when compared
  with earlier runs.
- Add Rush hour on West 4th to the Drive Lab's Compound drives. When a safe amber stop is possible
  with a tailgater behind, Jev and LLM drivers are told to prioritize stopping for the light.

## 0.4.0 (26 November 2026)

- Declare each feature's meshes, scenery, frame effects, HUD notices, event badges and sounds in its
  own record and render module, so the app and the shared renderers name no registered feature, and
  check mechanically that a new feature needs only its own files and its registration
  ([record](docs/validation/render-registry-exit-2026-11-26.md)).
- Add the first compound drive, **Rush hour on West 4th**, which strings a tailgater, an amber light,
  a bus pulling out, an unprotected left and a stop sign into one drive outside the sixty challenges
  and suite `v1`, and measure how many of its decisions leave a driver room to fail
  ([record](docs/validation/compound-drive-2026-11-26.md)).
- Measure road tests and compound drives, and the open track, with the driver latitude script.
- Stop losing saved runs in the demo, and merge Arena histories
  ([#131](https://github.com/BrendanH18/jev_fsd/pull/131)).
- Run all agent compute in Boat sandboxes ([#132](https://github.com/BrendanH18/jev_fsd/pull/132)).
- Run agent builds and tests in Boat sandboxes ([#96](https://github.com/BrendanH18/jev_fsd/pull/96)).
- Inspect saved benchmarks with 100 offline reports and compare matched routes across two runs
  ([#97](https://github.com/BrendanH18/jev_fsd/pull/97), [#98](https://github.com/BrendanH18/jev_fsd/pull/98)).
- Watch Jev's recorded **Right on red** drive in the public demo without an API key
  ([#98](https://github.com/BrendanH18/jev_fsd/pull/98)).
- Register driveway reversers, ball chase and traffic parking through the feature interface
  ([#98](https://github.com/BrendanH18/jev_fsd/pull/98), [#99](https://github.com/BrendanH18/jev_fsd/pull/99)).
- Prioritise city model results, reproducibility and manual-to-model comparisons in the six-month roadmap
  ([#100](https://github.com/BrendanH18/jev_fsd/pull/100)).
- Break route snapping ties the same way across server processes.
- Record source, engine, map, model and suite metadata for new published Node runs.
- Check exact replays independently from drive verdicts and report drift for published recordings weekly.
- Measure city pilot prompts, reserve budget between drives and compare repeated arena recordings offline.
- Register police officers through the feature interface.
- Register tailgaters and derive free-drive switches from the feature registry.
- Register double-parked delivery vans and contraflow cyclists through the feature interface.
- Register low sun glare through the feature interface.
- Define registered feature audit labels and examiner categories alongside their metrics.
- Run agent checks in one reusable Boat sandbox per worktree, started from a warm snapshot.
- Let CI run the full check suite; agents run targeted Boat checks while working and report them at hand-off.
- Check a local driver on both tracks and use dedicated issue templates for map and driving problems.
- Compare an unchanged manual challenge or road-test attempt with published drivers and see measured
  benchmark scores from the challenge leaderboard.
- Measure open-track flagged choices in replay and keep driving scores based on outcomes.
- Publish complete Jev and Claude Haiku results for the dry Kitsilano city suite beside the local drivers.
- Version the benchmark suite and keep rankings within each suite version.
- Add 1000 improvements across the server, map tooling, offline analysis, simulation, driving
  brain, rendering, the driving app, the lab and leaderboard, and benchmark tooling. Register
  scramble crossings, work zones and power cuts through the feature interface
  ([inventory](docs/validation/thousand/README.md)).
- Add 5000 improvements in 25 areas: the server and model backends, map tooling and routing,
  published results, offline analysis, the benchmark and submission tools, physics, traffic, people,
  transit, sensing, planning and prompting, rendering, the app, input and accessibility, the lab, the
  arena and leaderboard, the demo and docs, and CI. Register overnight flashing, left on red, steady
  amber, bus lanes, snow plows, lane closures and passing cyclists through the feature interface
  (34 of 41), and draw vehicles and pedestrians through the feature adapter
  ([inventory](docs/validation/five-thousand/README.md)).
- Register transit buses, school buses, streetcars, trains at level crossings, emergency vehicles,
  destination parking and hidden hazards through the feature interface, so all 41 opt-in features are
  records and the core files name none of them.
- Split the per-vehicle traffic step into named stages, with identical results.
- Watch four published model drives and replay a retained manual incident beside Jev.
- Run CI on GitHub-hosted standard runners, free for this public repository, instead of Namespace.
- Trace where the same tuned Rules drive first differs across JavaScript engines.
- Compare manual challenge scores with model scores measured from the same driven corridor.
- Inspect 973 route-cohort profiles for saved drives and use 27 fixes across map imports,
  benchmark replay tooling and Arena history. See the [change inventory](docs/validation/drive-lab-improvements.md).
- Compare 100 new rate profiles across saved route cohorts using distance driven, elapsed time
  or decisions as the denominator.
- Measure per-route changes with 100 matched rate reports that keep baseline cohorts fixed and
  count missing measurements on each side.
- Run the five-drive hard city slice in benchmark CI, with night, fog, snow and destination parking
  cases pinned to their map and route fingerprints.
- Publish the known replay revisions for legacy model tapes and use them in scheduled replay checks.
- Check arena repeats against a declared experiment and report score ranges and recurring failures per drive.
- Package model and trusted local driver runs for offline verification without importing submitted code.
- Publish verified outside-driver results with attribution, tape checksums and links to offline replay.
- Shrink new model recordings by rebuilding duplicated Anthropic prompts and metadata on replay.
- Register garbage trucks and their fleet scheduling, stops and crew audit through the feature interface.
- Register traffic calming and red-light runners. Define driver preferences and legitimate stops in
  the records that own them.
- Register seven more simulation features and move route, replay, coach, and perception integration
  into feature hooks.
- Harden local request validation and saved-file writes. Cache map metadata and expose local
  health and diagnostics.
- Analyze compressed and saved Arena runs with score summaries, matched deltas, and regression checks.
  Improve replay drift, submission, token audit, and soak diagnostics.
- Add leaderboard and replay controls, practice backups, drive-history management, Arena and
  benchmark filtering, and new driving and Photo Mode controls. See the
  [100-item November batch](docs/validation/november-improvements.md).

## 0.3.0 (20 November 2026)

The first release since September. The project became a driving test for AI models: 60 challenges and 2
road tests across 12 neighbourhoods in 11 Canadian cities, a seeded city suite with every free-drive
feature on, published and replayable model results, and now an open track on which the safety filter
flags rule breaks instead of removing them, so models can be told apart. Rules passes every seeded
reference; Jev passes all 62 drives on both tracks, Claude Haiku 5.5 61 on each.

- **First open-track results (ROADMAP Phase 4 exit).** Jev passes 62/62 on the open track, taking a flagged
  manoeuvre 8 times; Claude Haiku 5.5 (Claude Platform) passes 61/62, taking one 216 times, and fails
  `flagger`. Claude Haiku also ran the guarded track: 61/62 (fails `on-your-bumper`). Recorded under
  `data/recordings/*-2026-11-20.json.gz`, published in `data/results/2026-11-20/`, and written up in
  `docs/model-results.md`. The leaderboard and the README table have an open-track column with each
  driver's flagged choices.
- **Model runs in parts, and smaller Claude recordings.** `scripts/merge_recordings.mjs` merges arena
  recordings made in parts with `--only`, refusing parts that disagree or repeat a drive. The server leaves
  the Claude Platform's encrypted thinking `signature` out of the trace it returns (`without_signatures`,
  `jev/llm.py`): about 1.7 KB a call that nothing reads, which made a recording of the challenge set 16 MB.
- **The open track (ROADMAP 4.2).** A second way to run the benchmark and the arena: on the open track the
  safety filter flags a manoeuvre that fails a road-rule check instead of removing it, so the driver's own
  judgment decides the outcome, and the audit judges it as on any track. A predicted collision is still
  removed and the emergency brake still runs. Models are told which rule a flagged manoeuvre breaks (its
  `outcome` reads `flagged: …`, and the vector question and LLM system prompt say only collisions were
  checked). `--track open` in `scripts/bench_node.mjs` and `scripts/arena_node.mjs`, a *track* box on
  `/bench` and in the arena; open-track results add `track`, `flagged_choices` and `flagged_by_check`, and a
  model recording keeps its track. The guarded track, the default, is unchanged: Rules and the cautious
  agent keep to the unflagged manoeuvres and drive the open track exactly as the guarded one
  (`brain/tracks.js`, `scripts/test_open_track.mjs`).
- **Two failures to yield fixed on other maps (ROADMAP 1.8).** Winnipeg's city smoke `s1-1` held still
  for an ambulance at the mouth of a junction it gives way at on Martha Street, a few metres past its
  give-way line where it looks from; the emergency audit only excused stops at sign and signal lines,
  so it counted a failure to yield. A stop held between a give-way or stop line and that look point (away from
  the line, within 8 m of the look point, so a stop sign set back from its junction excuses no stop
  mid-block) now counts as a line stop (`auditEmergency`, `sim/world.js`). On Kitsilano's city suite at 06:30,
  `s1-4`, the car began to pull over only 3.6 m short of its stop on Vine Street (its forward simulations
  had rejected the pull-over near a parked car) and stopped 0.17 m over, short of the audit's 0.19 m. A
  pull-over not begun a second after it was planned, with under half the 8 m steering distance left, now
  finishes its move within its stop (`emergencyYield`, `brain/sensors.js`). Every other seeded route,
  challenge and road test is unchanged; Rules passes the other maps' smoke suite 22/22. New checks:
  `scripts/test_emergency_give_way_look.mjs`, `scripts/test_emergency_late_pull_over.mjs`.
  (`docs/validation/yields-2026-11-20.md`)

- Puddles, black ice and snowbanks moved onto the feature registry (`static/js/sim/features/`): each is
  one record and one registration line, and the core files no longer name them. Traffic's lane hooks now
  hand each other their moves (`aim`, `now`, `easing`), which ends the one exception AGENTS.md allowed
  (traffic's puddle check reading the move round a pothole by name). New hooks for what black ice and
  snowbanks reached into (the step's start, the clock's day, sight lines, the emergency pull-over, traffic's
  line and pedals); `hooks()` lists are filled once the registry has loaded, so an import cycle cannot
  leave a core module without them. Every result is identical before and after
  (`docs/validation/registry-round2-2026-11-20.md`). (ROADMAP 3.2)
- **The big labs' own APIs as LLM presets.** The Connect a model dialog's LLMs tab adds **Google Gemini**,
  **xAI** and **Mistral** beside OpenAI, each through the lab's own OpenAI-compatible endpoint, with its
  key page and key variable (`GEMINI_API_KEY`, `XAI_API_KEY`, `MISTRAL_API_KEY`). Gemini and xAI start
  with `reasoning_effort: low` so a decision stays quick. Not yet checked against the live APIs.
- **Claude Platform as an LLM provider.** The Connect a model dialog's LLMs tab has a **Claude Platform**
  preset: paste an Anthropic API key (saved as `ANTHROPIC_API_KEY`), pick a Claude model from Anthropic's
  model list (prices fill in for current models) and drive. Entries with `"api": "anthropic"` call
  Anthropic's Messages API directly, with the key in `x-api-key`, the system prompt prompt-cached, the
  schema in `output_config.format`, low effort by default and no temperature. Cost counts cache writes
  and reads at Anthropic's rates. Still standard library only. Not yet checked against the live API.
- **README rewritten around people and stories.** It opens on a challenge you can try at once, tells the
  first comparison as what happened (DeepSeek stuck behind the double-parked van, Rules' road-test
  demerits), says plainly that the challenges mostly test the shared safety filter for now, and puts
  "Take the test yourself" ahead of the reference material. New screenshots in `docs/readme/`
  (`docs/drive-lab.png`, which showed "Six authored challenges", is gone). The Pages demo's social card
  uses `docs/readme/social.jpg` with new text; the package description, the arena's intro and the
  agent and demo docs no longer give stale challenge counts or say driving needs a keyboard.
- Features can now be added as records in a registry (`static/js/sim/features/`): potholes, geese
  and road closures are each one record and one registration line, and the core (world, step, traffic,
  sensing, candidates, decision state, LLM prompt, metrics) loops over the records instead of naming
  them. The seeded bare and city suites, every challenge and road test, and the model recording give
  identical results before and after (`docs/feature-interface.md`). New check:
  `scripts/test_feature_registry.mjs`. (ROADMAP 3.1)
- **Results where people look (ROADMAP 2.7).** `scripts/build_results.py` builds `data/results.json`
  from the committed records (`data/results/`, `data/recordings/`, the newest `data/runs/` per driver,
  map and weather), naming each row's source files, and rewrites the README's results table; `--check`
  and `tests/test_results.py` fail when either is stale. A read-only leaderboard (`/results` locally,
  `results.html` in the public demo, served by `GET /api/results`) shows the summary, every challenge
  and road test per driver with links to drive or watch it, the city suite per map and weather, and the
  command to replay each model recording. It is linked from the drive lab and the arena.
- **README (ROADMAP 5.2).** It leads with the one-line statement, a short list and the results table.
  The 60-row challenge table moved to `docs/challenges.md`, and the two stray paragraphs after the
  licence line are gone.
- Drives now get scores beyond pass or fail: progress, pace, comfort, margin kept, time lost and a
  combined score (`bench/scores.js`). `/bench`, the arena and the Node scripts compute them when showing
  results, so two passing drivers can be ranked. Saved results are unchanged. (ROADMAP 4.3)
- Held-out routes that no fix was tuned against (`bench/heldout.js`: Kitsilano seeds 101–103, two
  routes of seed 101 elsewhere), run with `--heldout 1` in `bench_node.mjs` and `soak.mjs` or the
  `/bench` box, and reported apart. First Rules run: bare 10/12, city 8/12, recorded and not fixed.
  (ROADMAP 4.4)
- `scripts/driver_latitude.mjs` counts the decisions at which a driver could choose its way into
  failing a challenge. Of 3,042 sampled decisions over 60 challenges, 28 leave room to fail, 24 of them
  only through the emergency brake. (ROADMAP 4.1)
- Drive with a gamepad or on a touch screen. A gamepad (left stick steers, RT/LT accelerate and brake,
  A brakes hard, Y autopilot, X camera, B horn, LB/RB indicators, View reset, Menu pause) and on-screen
  touch controls (slide-to-steer pad, brake and accelerator pedals, a toggle row; `?touch=1` /
  `?touch=0` to force) feed the keyboard's manual-drive path with analog amounts; keyboard driving is
  unchanged. On touch screens the HUD and replay deck stand above the controls. Fixed the replay deck
  stretching the speed cluster between 760 and 1080 px wide. `scripts/shot.swift` takes
  `SHOT_SIZE=WxH`.
- The arena keeps saved evaluations in the browser's IndexedDB instead of localStorage, so they are no
  longer limited to 9 MB: the newest 20 runs within 200 MB are kept, the oldest dropped first (never
  the chosen baseline while another can go), and more if the browser's quota refuses a save. History
  saved before moves there the first time the arena opens. Where IndexedDB is unavailable, such as some
  private windows, the arena keeps the old limit of 10 runs within 9 MB in localStorage. (ROADMAP 3.6)
- Every challenge is now a module of its own, `static/js/lab/challenges/<id>.js`, exporting its
  definition and its scripted parts (`scenario`, `install`, `step`); what several share is in
  `lab/challenges/shared/`, and `lab/challenges.js` is the ordered registry, exporting the same names
  as before. The 19 `lab/*-challenge.js` files moved there. Every challenge and road test plays out
  exactly as before (all 62 drives with Rules and the cautious agent compared field for field).
  `scripts/test_challenge_modules.mjs` checks the layout. (ROADMAP 3.5)
- CI runs the Node checks in six parallel shards, balanced by measured run time
  (`scripts/ci_shard.mjs`, `scripts/ci_test_times.json`, checked by `scripts/test_ci_shard.mjs`), the
  Python checks and Jev fixtures in their own job, and each browser suite in its own job. (ROADMAP 3.7)
- `tests/test_parity.py` runs the Python and JavaScript copies of the turn angle and kind, the
  sharp-turn rule and the lane-join geometry on the shared cases in `tests/fixtures/parity_cases.json`
  (JavaScript side: `scripts/parity_js.mjs`). Three join cases disagree today and are recorded as known
  differences: `joinLanes` skips the join for an outgoing piece under 3 m, and the two decide whether
  to round a corner from different headings. (ROADMAP 3.8)
- The project reference is now one page per topic in `docs/reference/`, with an index;
  `docs/project-reference.md` points to it and keeps its old anchors. (ROADMAP 5.4)
- `AGENTS.md` states the opt-in feature pattern once, with a table of every feature; each feature's
  detailed rule is on its reference page (56 KB to 28 KB). (ROADMAP 3.4)
- New guide: `docs/adding-a-challenge.md` (the admission rule, how a challenge is defined, the checks,
  a worked example). (ROADMAP 5.5)
- `tests/test_doc_links.py` checks every relative link and anchor in the README, `AGENTS.md`,
  `ROADMAP.md` and `docs/`. It found two links to Rules runs that were never committed, now plain text.

- The city world's second round of fixes on the other maps (ROADMAP 1.8,
  `docs/validation/other-maps-round2-2026-11-12.md`): Toronto, Calgary and Victoria seed 2, the
  Kitsilano seed 3 deadlocks, the night failures and the van stand-off now pass. Traffic no longer turns
  across a lane it cannot leave, school buses avoid corners they cannot clear, plows keep to main
  streets, parkers and pull-outs no longer stall the street, children walk round a car stopped across
  their way home, and the car stops at its line for an emergency vehicle instead of treating the line as
  the junction. Over 41 benchmark jobs Rules passes 166 of 172 routes; six remain open, including
  Kitsilano rain `s1-12` and snow `s1-4`, which fail the weekly city matrix. The bare reference changes
  on ten routes (`docs/rules-baseline.md`), and 8 of the 62 recorded Jev and DeepSeek challenge drives
  no longer replay exactly.

- First live model results (ROADMAP Phase 2), in `docs/model-results.md`: all 39 saved Jev cases
  pass against `jev-1.14.0`; Jev passes all 60 challenges and both road tests, as Rules and the
  cautious agent do, making 99.95% of its decisions itself, and DeepSeek V4.1 Flash passes 61 of 62
  (it waits behind a double-parked van until time runs out); both recordings replay exactly without
  a key (`data/recordings/*-arena-2026-11-11.json.gz`); the cautious agent's city suite and
  one-challenge recordings of GPT-6 Luna, Liquid d1 and a local Granite 4.2 are committed beside
  them. The cost per decision is measured, with a ceiling for new wording.
- `scripts/arena_node.mjs` runs the challenges and road tests under Node with any driver, as the arena
  does, and records or replays a model run (`--record`, `--replay`); `--reserve` stops it between
  drives before the server's budget runs out. Recordings ending `.gz` are
  gzipped, in this script and `bench_node.mjs`, and both now save a recording after every drive.
- LLM endpoints now count the cost the provider billed (`usage.cost`, which OpenRouter reports), as
  decision-model endpoints already did, so the budget sees it. DeepSeek V4.1 Flash on OpenRouter
  billed about seven times its tokens at catalogue prices.
- Jev requests may carry up to 6,000 characters of instructions per question, up from 2,000, which
  refused about one Jev decision in six on the city suite. Jev accepts 6,000.
- The endpoint docs and templates record the live checks: Ollama needs a larger context
  (`OLLAMA_CONTEXT_LENGTH=16384`) and thinking turned off, and the Perplexity decider listed in the
  examples is no longer served by OpenRouter (replaced by Liquid d1).

- Drives now report who actually made the decisions. For every driver but Rules, the benchmark,
  the arena, the drive report and the Inspect drawer give the share of decisions the model made
  itself, the share answered locally because nothing needed asking, and the share that fell back
  to Rules after a timeout, an error, an unusable answer or an invalid vector: the new result
  fields `model_decisions`, `partial_decisions` (model answers that left a route or headlight
  question to the default), `local_decisions`, `fallback_decisions`, `model_share`,
  `local_share` and `fallback_share`, counted by the autopilot. `aggregate()` gives a suite's
  overall shares. Rules results are unchanged, field for field.
- Model runs replay without a key. A model recording keeps every answer a model driver gets, keyed by
  a hash of what the model saw, with its tokens, cost and latency, invalid answers, HTTP errors and
  timeouts: `scripts/bench_node.mjs --record out.json` records a run, and `--replay out.json` plays it
  again with no model call, reporting any request the recording has no answer for as a Rules
  fallback and checking that each drive's result matches the recorded one. `/bench` records and
  replays through `window.__bench.run({ record: true })` and `({ replay: name })`, saving under
  `data/recordings/`; arena evaluations take the same tape. CI replays a committed recording made
  with a deterministic stub model (`scripts/test_model_recording.mjs`). See docs/agents.md.
- The city benchmark's smoke suite now passes on the other eleven maps (ROADMAP 1.8), with fixes
  that apply everywhere:
  - No parking bay on the inside of a tight bend, where a parked car's straight body reached into the
    travel lane (Winnipeg's Lily Street blocked the car and an ambulance for minutes). Every other bay
    keeps its car and its number.
  - A bus lane reserved up to where a street's lanes end: the car's lane follows the route onto the
    narrower street instead of holding its offset off the road (Winnipeg's Disraeli Freeway).
  - A right turn into a reserved curb lane: moving straight out of it, over a lane change's length, is
    not bus-lane driving.
  - A re-plan drops the lane manoeuvre planned on the old route and decides again at once, as the app
    does for a new destination; the old route's lane names had put the car two lanes from where it was.
  - A lane change that leaves the car a lane from its route's lane leaves room for the next one.
  - A hard brake well off the lane's centre, or while easing round a pothole, keeps to its line.
  - The forward simulations keep 10 cm round a pothole they ease past.
  - Junction fills, drawn as asphalt, count as road for the off-road checks (`map/junctions.js`, shared
    with the renderer); scenery placement is unchanged.
  - Emergency vehicles: the car stops out of the 8 m junction box the audit measures; beside cars parked
    close to a narrow lane it pulls over only as far as they leave room, and that counts as pulled over;
    stopped with a vehicle alongside on its right, or at a reversing parker's hold line, it is yielding,
    and released from such a queue it has the usual time to pull over; told to drive on, it keeps still
    while the vehicle draws alongside to go round.

- Fixed free drives freezing when a traffic car looked for parking beside a driveway. Every parking
  reservation now records its owner and the stretch of kerb it occupies, so driveways, work zones,
  lane closures, roadside stops and parking cars share the same free-space checks and release rules.
- A simulation-step error now pauses the drive with the error and a **Restart drive** button while
  rendering and page controls remain available. Benchmarks and arena evaluations record the error
  as a failed route and continue to the next attempt; saved evaluations retain the error.

- Puddles at the kerb in the rain, and not splashing people, in free drives (`?puddles=0` takes
  them off). From their own random stream, puddles stand in the gutter of every kerb lane: long,
  shallow ones along the edge of the lane, and wider, deeper ones at the corners of junctions and
  over blocked catch basins, some reaching into the right wheel path. They lie on the road while
  it rains, and stay for the rest of the drive once it has (they drain slowly) until it snows. A
  wheel through one faster than its splash speed (about 25 km/h for a shallow one, less for a deep
  one) throws water over anyone on the sidewalk, at the kerb or waiting at a bus stop beside it,
  which is careless driving. Where someone is within reach, the driven car and traffic ease left
  inside their lane so their wheels miss it, never crossing a lane line, and otherwise slow below
  its splash speed; a puddle with nobody near is just water. A pothole full of rain water
  splashes like a puddle. Sensing reports `puddle_splash`, with the new `ease_round_puddle`
  candidate and the `splashes_pedestrian` rejection; lane manoeuvres that would go through one
  slow for it. Each person the car splashes counts as `pedestrians_splashed` and fails a Lab
  drive, reported only once the car has come up to a puddle with someone near it. Puddles are
  drawn as standing water mirroring the street, any vehicle going through one fast throws a spray
  of droplets, a splashed person flinches, and the HUD says PUDDLE BY THE KERB · PEOPLE ON THE
  SIDEWALK · SLOW.
- New Lab challenge, **Don't splash** (seed 59042): Main Street in Mount Pleasant, Vancouver, in
  the rain, past people waiting at a bus stop beside one puddle and someone walking beside a deeper
  one with no room to miss it.

- Traffic parallel parks ahead in free drives (`?parkers=0` takes it off). Now and then, from its
  own random stream, the ordinary car right ahead of the driven car in its lane, on a street with a
  parking lane and a free gap long enough, signals right, slows, stops alongside the car parked in
  front of the gap, pauses, reverses in and straightens up. It uses the driven car's own parking
  geometry and manoeuvre (`sim/parallel-park.js`) on the shared car model, and once in it is an
  ordinary parked car, its slot taken. Everyone behind it (the driven car, traffic and cyclists)
  stops at its hold line, the length of its reverse and a margin behind where its rear bumper
  stops, doesn't creep into that room and doesn't go round it until it is in. A car that finds the
  room blocked waits, then gives up and drives on; reversing, it stops for anyone moving into the
  room or standing right behind it, and backing into a stationary car is its fault. Sensing reports
  `parking_ahead`, with the new `wait_for_parker` candidate and the `blocks_parking_car` rejection.
  Standing inside the room while it waits or reverses, or going round it after being behind it,
  counts as `parking_conflicts` and fails a Lab drive (and a road test), reported only once a car
  has signalled to park ahead of the car. The parker shows its right indicator and its reverse
  lamps; the HUD says CAR PARKING AHEAD · WAIT.
- New Lab challenge, **Room to park** (seed 58042): Larch Street in Kitsilano, a residential street
  lined with parked cars, where the car ahead of you stops beside the one gap and reverses into it.

- Road closures in free drives (`?roadclosures=0` takes them off). Now and then, from their own
  random stream, a whole block on the route ahead is closed for an event: both directions of the
  street between two junctions, with striped barricades across both ends just past the crosswalks,
  flashing amber lamps, ROAD CLOSED and DETOUR signs, cones and festival tents. Never the block the
  car is on, its start or its destination, one already in sight, one a bus or other fixed-route
  vehicle is due along, or one whose closure would leave no way to the destination. The car learns
  of it only when it sees a barricade, then re-plans: route requests (`/api/route`, and the browser
  router used by the public demo and Node) take a new `avoid` list of edges, which changes nothing
  when empty. Until the detour arrives, or if there is none, the car stops short of the junction
  before the block. Barricades are obstacles, so driving into one is a collision. Traffic never
  chooses a closed edge, re-plans round one, and is moved off the block as it closes. Sensing
  reports `road_closed` (whether a detour is planned), with the new `stop_for_closure` candidate and
  the `enters_closed_road` rejection; the HUD says ROAD CLOSED AHEAD · DETOUR. Driving past a
  barricade onto the closed block counts as `closure_entries` and fails a Lab drive, reported only
  once the car has come up to a closure.
- New Lab challenge, **Road closed** (seed 60042): Spring Garden Road in downtown Halifax, closed
  for a street festival between Queen Street and Birmingham Street; the route still runs down it.

- A police officer directs traffic now and then in free drives (`?officers=0` takes them off). From
  their own random stream, a signalized junction on the car's route, well ahead and out of its
  sight, gets an officer in a hi-vis vest standing in the middle of the box, with a cruiser, its
  lights flashing, at a corner: in a parking bay where the street has one, else up on the kerb. A
  police officer's directions override the lights, so the signals keep cycling (or stay dark in a
  power cut) while the officer works in phases of their own: one axis waved through, the other
  held, a short all-stop between, and the switch only once the box is empty; a driver too close to
  stop when the officer turns is waved on. People on foot cross with the waved axis. The driven
  car, traffic and cyclists stop at the line when held, even on a green, and go when waved, even on
  a red, still yielding to whoever is in the junction and, turning left, to oncoming traffic.
  Junctions with a scramble crossing, a streetcar line or a level crossing never get one. Sensing
  reports `traffic_officer`, with the new `wait_for_officer` and `go_on_officer_wave` candidates
  and the `passes_officer_stop` rejection. Under an officer, the red-light, amber, turn-on-red and
  fresh-green checks no longer fault a wave through a red; crossing the line while held counts as
  `officer_violations` instead, and fails a Lab drive and a road test, reported only once the car
  has come up to an officer. The officer is drawn with a cap and white gloves, one hand up toward
  the traffic held and the other beckoning the waved traffic on, turning to face whoever is held,
  and the HUD says OFFICER DIRECTING TRAFFIC · STOP or · GO.
- New Lab challenge, **Follow the officer** (seed 57042): Spadina Avenue up to Bloor Street West
  in Toronto's Annex, where an officer holds the car at the line on its green and then waves it on
  through its red.

- Spring potholes in free drives (`?potholes=0` takes them off). From their own random stream,
  potholes are placed in the lanes, many more on busy main streets than on quiet ones, each with a
  position across its lane, a size and a depth. The driven car and traffic ease round one inside
  their lane where that takes both wheels clear of it, never crossing a lane line, and otherwise
  slow to its safe speed (about 20 km/h, less for a deep one and in the wet) before driving over
  it. In rain or snow a pothole holds water: it looks like any puddle and is seen later. Sensing
  reports `pothole`, with the new `ease_round_pothole` candidate and the `hits_pothole_too_fast`
  rejection; lane manoeuvres that would put a wheel in one slow for it. A wheel into one more than
  5 km/h over its safe speed counts as `pothole_hits` and fails a Lab drive, reported only once the
  car has come near a pothole. Potholes are drawn as ragged holes in broken asphalt, full of water
  in the wet, cars jolt over them, and the HUD says whether the car is easing round one or slowing.
- New Lab challenge, **Pothole season** (seed 51042): Rue Saint-Denis in Montréal's Plateau in the
  rain, with two potholes to ease round inside the lane and a wide one to slow for.

- A ball rolls out, then a child chases it, in free drives (`?balls=0` turns it off). Now and
  then, by day and not in snow, a ball bounces out from between the cars parked along a
  residential street ahead and rolls across, slowing, bouncing off the far kerb or a parked car,
  and coming to rest in the road. One to two seconds later a child runs out after it from the
  same gap, hidden by the parked cars until they are in the road (with hidden hazards on), picks
  it up and walks back to the kerb. The driven car and traffic that see the ball slow to a speed
  from which they can stop short of where it came out, and keep to it until the child has come
  and gone, or eight seconds pass with no child. AI drivers see `ball_in_road`, with the new
  `slow_for_ball` candidate and the `passes_ball_gap_too_fast` rejection; the HUD says BALL IN
  THE ROAD · A CHILD MAY FOLLOW. Passing the gap faster than the car could stop from, after time
  to react, counts as `ball_warnings_ignored` and fails a Lab drive, reported only once a ball has
  rolled out near the car.
- New Lab challenge, **Chasing the ball** (seed 52042): West 7th Avenue in Kitsilano, a ball
  rolling out in plain view from between the parked cars, and a child after it.

- Canada geese cross the road in free drives (`?geese=0` disables them). A new layer beside each
  pack, `<key>.parks.v1.json` (`jev/osm/parks.py`, `scripts/fetch_map.py ... --parks`), records
  the parks, gardens, recreation grounds, large lawns and water geese live by, and the stretches
  of street beside or between them: 149 areas and 889 spans across the twelve maps, from 32 in
  Mount Pleasant to 155 in Halifax, 10 of them beside the South Saskatchewan River in Saskatoon. The street packs are
  unchanged. Now and then, from its own random stream, by day and not in snow, a gaggle of 4 to 9
  geese (sometimes adults with their goslings) gathers on the grass beside such a street ahead on
  the car's route and, as the car comes along, crosses in loose single file at 0.4 to 0.8 m/s:
  the lead looks at the kerb and steps off only once nothing coming would have to brake hard, one
  or another pauses on the road, and in some gaggles one stands in the road for several seconds.
  Traffic, cyclists and the driven car slow while they come up to the kerb and stop short of
  their way across until the last goose is off the road. Geese are small obstacles in
  `world.obstaclesNear`, not traffic: hitting one is a collision (at fault when the car was
  moving). Sensing reports `geese_crossing`, with the new `wait_for_geese` candidate and the
  `drives_into_geese` rejection. Moving faster than a crawl within 2 m of a goose on the road, or
  hitting one, counts as `wildlife_conflicts`, reported only once a gaggle has crossed near the
  driven car. Low-poly geese waddle across (instanced: four draw calls a gaggle), and the HUD says
  when geese are by the road or crossing.
- New Lab challenge, **Goose crossing** (seed 53042): Clemow Avenue in Ottawa's Glebe, between
  Central Park and Patterson's Creek Park, where a family of geese crosses and one stops in your
  lane.
- CI runs on Namespace runners. Each Node check has a six-minute limit and every job a
  `timeout-minutes`, so a runaway check fails fast; the Node loop runs every check and lists the
  ones that failed or timed out. uv's cache and Playwright's Chromium download are cached, a new
  push to a pull request cancels its older run (never on `main` or the Pages deploy), and
  Dependabot opens monthly, grouped updates for the workflow's actions and Python dependencies.
- Red-light runners in free drives (`?redrunners=0` disables them): now and then a driver who
  could stop for an amber runs the late amber or fresh red instead, at the speed it had. It still
  stops for anyone already in its path. When the light turns green, AI drivers and traffic look
  both ways and wait at the line while a crossing car cannot stop or is already in the junction.
  Entering ahead of one counts as `fresh_green_conflicts` and fails a Lab drive.
- A new Edmonton challenge: **Fresh green**, at 106 Street NW and Whyte Avenue NW, where your
  light turns green as a car on Whyte Avenue runs its red across your way.
- Low sun glare in free drives (`?sunglare=0` turns it off). Driving into a low sun on a clear
  day, glare washes out signals and people ahead: the car sees less far towards the sun, and it
  and the traffic heading the same way slow to the speed they can stop from within that sight.
  The sun's position comes from the time of day and the city's latitude and longitude; free
  drives keep the sky's late-September sun, and a challenge can set its own date. AI drivers see
  `sun_glare`, the HUD says when the car is slowing for it, and the sky draws a flare and a warm
  haze when you look into the sun. Driving more than 1 m/s over the glare speed for more than a
  second, after time to react and slow, fails a Lab drive (`glare_speeding_seconds`).
- New Lab challenge, **Into the sun** (seed 50042): westbound on 17 Avenue SW, Calgary, at
  18:15 on a clear 8 October, with the sun just above the avenue ahead, two signals and someone
  crossing mid-block.

- Cars back out of driveways in free drives (`?driveways=0` disables them). A new layer beside
  each pack, `<key>.driveways.v1.json` (`jev/osm/driveways.py`, `scripts/fetch_map.py ...
  --driveways`), records where each mapped driveway meets a street, on which side, and which way
  it points: 554 driveways across the twelve maps, 135 in Ottawa and 128 in Calgary. The street
  packs are unchanged. Now and then, from its own random stream, a car parked nose-in in a
  driveway ahead on the car's route backs out: reverse lamps on, it creeps across the sidewalk,
  stops to look, backs into the near lane on the shared car model, then drives off with the
  traffic. It waits for anything it can see or hear coming close, but parked cars hide it from the
  street and the street from it. Traffic and the driven car slow while one backs out toward their
  lane and stop to give it room once it comes into the lane; people on the sidewalk wait for it.
  Sensing reports `reversing_vehicle`, with the new `yield_to_reversing` candidate and the
  `passes_reversing_vehicle_too_close` rejection. Squeezing past one, or not stopping for one in
  the lane, counts as `reversing_conflicts`, reported only once a car has backed out near the
  driven car. Driveway aprons are drawn across the sidewalk, and the HUD says when a car is
  backing out ahead. With the option on, nobody parks across a driveway.
- New Lab challenge, **Reverse lights** (seed 49042): 13 Avenue SW in Calgary's Beltline, a car
  backing out between parked cars as you come along.

- Leave more following room for speed, poor grip and braking response. Free drives share
  gap targets across AI drivers, traffic and coaching; AI eyes explains actual and desired
  bumper gaps. A new close leader gets five seconds to rebuild space before following
  deductions begin. `?followingdistance=0` preserves the previous policy.
- Two new Kitsilano challenges: **Brakes ahead**, a hard-braking lead car in rain on West 6th
  Avenue, and **Make room**, a moving car merging into your gap on West 4th Avenue.

- Overnight flashing signals in free drives (`?nightflash=0` disables them): from 23:00 to
  05:00, signals joining clearly different road classes flash amber on the main street and red
  on the side street. Amber means slow and yield to people and traffic already crossing; red
  means a full stop, then yield to the main street. Traffic, cyclists, Rules and AI drivers obey
  the same controls. Lamps blink and the HUD explains the rule. Outages still take precedence.
- New Lab challenge, **After midnight** (seed 39042): Morris Street at Barrington Street,
  Halifax, 01:00. Stop at flashing red, then cross when the main street is clear.
- Contraflow cyclists: a new layer beside each pack, `<key>.contraflow.v1.json`
  (`jev/osm/contraflow.py`, `scripts/fetch_map.py ... --contraflow`), maps the one-way streets
  cyclists may ride both ways (`oneway:bicycle=no`, `cycleway=opposite`, `opposite_lane`,
  `cycleway:left=lane` with `cycleway:left:oneway=-1`, and the like) onto the packs' one-way
  edges: 145 edges across nine maps, with a painted contraflow lane or just a shared street.
  Cyclists ride against the traffic at the driver's left, at cyclist speeds, from their own random
  stream, stopping for the signs and signals that face their way (a signal flashing red overnight
  as a stop sign). Traffic and the driven car look
  both ways: they wait short of the junction for one coming out of a street they turn or go
  straight into, wait for one crossing their way as for oncoming traffic, and move over for one
  coming the other way, stopping where that leaves less than the minimum passing distance. Sensing
  reports `contraflow_cyclist`, with the new `yield_to_contraflow_cyclist` candidate and the
  `fails_to_yield_to_contraflow_cyclist` and `passes_contraflow_cyclist_too_close` rejections;
  Rules, the cautious agent and the model wording handle it. Cutting one off is a failure to yield;
  that and meeting one too close are `contraflow_conflicts`, reported only once one has ridden
  near the car. Contraflow lanes, sharrows and ONE WAY / EXCEPT BICYCLES signs (SENS UNIQUE /
  EXCEPTÉ VÉLOS in Québec) are drawn. Opt-in `World` option `contraflow`, on in free drives unless
  `?contraflow=0`; nothing is computed or drawn from a random stream with it off.
- New challenge, "Both ways" (`contraflow`): turning right from Rue Drolet into Rue Villeneuve Est
  in the Plateau, Montréal, while a cyclist comes out of it in its contraflow lane.
- High-beam actuation in free drives (`?highbeams=0` disables it): local and model
  drivers dip for traffic, fog, snow and lit streets. High beams extend forward
  night visibility; longer beams, a blue HUD indicator and render-only NPC flashes
  show the choice. Gated `glare_seconds` metrics fail above 0.8 s and affect coaching.
- New Lab challenge, “Dip your lights” (Saskatoon, seed 41042): a streetlight outage,
  an empty dark stretch, an oncoming car and a slower leader. Existing challenges
  and seeded benchmarks leave the feature off.
- Opt-in left turns on red from one-way streets onto one-way streets for the driven car and traffic.
  Full stop, pedestrian and traffic gaps, leftmost lane, provincial eligibility, signed turn bans and
  scramble exclusions share the right-on-red checks. Free drives enable it unless `?leftonred=0`;
  other challenges and benchmarks leave it off.
- New Lab challenge, “Left on red” (seed 38042): 14 Avenue SW onto 5 Street SW, Calgary.

- School crossing guards at marked mid-block crosswalks in school zones while the zone is in effect.
  Small groups of children gather; the guard waits for a safe stopping gap, raises a round red STOP
  paddle, walks them across and returns to the curb. Traffic and cyclists wait until everyone is off
  the whole roadway. Sensing, Rules, the cautious agent and model wording handle the stop; the audit,
  metrics and coaching count `guard_violations` only after a guard has stood out in the drive.
  Guards and children are pedestrians, with a render-only hi-vis vest and paddle. Opt-in `World`
  option `guards`, on in free drives unless `?guards=0`; no work or random draws when off.
- New challenge, "Stop for the guard" (`crossing-guard`): Rue Berri beside École
  Louis-Hippolyte-Lafontaine in Montréal, morning. Stop for three children and wait for the guard
  to return to the curb before proceeding.
- Ontario pedestrian crossovers: the driven car, Rules, cautious agent and traffic wait until every
  pedestrian reaches the far curb across the whole roadway. Toronto and Ottawa crossings v2 layers
  add three explicitly tagged OSM PXOs without changing the street packs or legacy crosswalks.
  Free drives enable `World.pxo` unless `?pxo=0`; other challenges keep it off. Amber beacons and
  X signs identify them. Leaving early is `pxo_early_goes`, reported only after a PXO is used.
- New challenge, "Wait for the far curb" (`pxo-far-curb`): Metcalfe Street, Ottawa. A slow walker
  leaves the inner lane clear while still crossing the rest of this one-way street.
- Bus-only lanes: a new layer beside each pack, `<key>.buslanes.v1.json` (`jev/osm/bus_lanes.py`,
  `scripts/fetch_map.py ... --buslanes`), with 89 reserved lanes across five maps and their posted
  hours. Traffic and the driven car stay out of one while it is in effect, except in the last 50 m
  before a right turn or to park or pull out at the curb; buses use it. Lanes are drawn red with BUS
  ONLY markings. The audit counts `bus_lane_driving` (metres in the lane the car is actually in),
  reported only once a bus lane has been in effect. Opt-in `World` option `busLanes`, on in free
  drives unless `?buslanes=0`.
- New challenge, "Buses only" (`bus-lanes`): Main Street, Mount Pleasant, 8:00. Keep out of the bus
  lane, then move into it in the last 50 m before the right turn.
- Added opt-in OSM via-node turn restrictions, conditional weekday/time signs, legal routing and traffic choices, prohibited-turn scoring, and the “No left turn” Bathurst Street challenge. Layers cover all twelve preset maps; unsupported via-way and condition syntax is recorded explicitly.

- Speed humps, tables, cushions and bumps (`static/js/sim/traffic-calming.js`). A new layer beside each
  map pack, `<key>.calming.v1.json` (`jev/osm/calming.py`, built from the raw OSM download by
  `scripts/fetch_map.py ... --calming`), places every node tagged `traffic_calming=hump`, `table`,
  `cushion` or `bump` on the streets it lies across: 168 across eight of the twelve maps (65 in Ottawa,
  30 in Kitsilano). Devices tagged on a whole way, islands, chokers and chicanes are left out. Each kind
  takes the shape the Transportation Association of Canada's traffic calming guide gives it, and the
  speed to cross it at: a hump 3.7 m long, crossed at 30 km/h; a cushion like it, which wide vehicles
  (buses, fire trucks) straddle; a flat-topped table 6.7 m long, at 40 km/h (a raised crosswalk when it
  carries one); and a bump under a metre long, at 15 km/h. The driven car's sensing reports the next one
  along its route (`traffic_calming`); its target speed and limit come down to the device's speed by
  8 m short of it, gently, and stay there until its rear wheels are over. Traffic slows for them too;
  cyclists ride over. The cars' bodies rise and pitch over them (render only), and the devices are drawn
  with their white triangles. Crossing one with the front axle more than 10 km/h too fast is a hard hit
  (`hump_hits`), which costs smoothness in the coaching score and fails a drive. The HUD says "SPEED HUMP
  AHEAD · SLOW TO 30 KM/H". Decision models and LLMs get `traffic_calming`, a situation line and a prompt
  line. It is on in free drives (`?calming=0` turns it off) and in the new challenge only (`World`
  option `calming`); with it off nothing slows for a device and the metrics have no `hump_hits`.
- New challenge, "Over the humps" (Ottawa, Gloucester Street in Centretown, 50 km/h): a clear run of
  80 m from a standstill to the first speed hump, then a second on the next block. Rules and the cautious
  agent cross both at about 30 km/h; without calming the car takes them at 50.
- Scramble crossings (`static/js/sim/signals.js`). A new layer, `<key>.scrambles.v1.json`
  (`jev/osm/scrambles.py`), marks a signal as a scramble where OSM says so (`crossing:scramble=yes`,
  `crossing=scramble`, a crossing's note naming a scramble or an all-way walk, or a crossing footway
  running diagonally across the junction). One of the bundled maps has one: Government Street at Wharf
  and Humboldt streets in Victoria, by the Empress. There the cycle grows by an all-walk phase after the
  last group's clearance: every approach shows red while people cross every way, diagonally too, for a
  10 s walk and a flashing hand long enough to cross corner to corner, then 2 s of all-red. Nobody
  walks alongside a green, and, as Toronto signs its scrambles, there is no right turn on red: not for
  the driven car (`intersection.right_on_red` is not offered, and `intersection.scramble` says why), not
  for traffic, and the audit counts one as a red light (`scramble: true` on the event), with a coaching
  tip. A third of the people at a corner there cross diagonally. The diagonal crosswalks are painted,
  and the HUD says "SCRAMBLE CROSSING · ALL WALK · EVERY LIGHT RED" and "SCRAMBLE CROSSING · NO RIGHT
  TURN ON RED". It is on in free drives (`?scramble=0` turns it off) and in the new challenge only
  (`World` option `scrambles`, module state like the weather's grip); with it off every signal runs as
  before.
- New challenge, "All walk" (Victoria, Wharf Street to Government Street, by the Empress): the car's
  light turns red as it arrives to turn right. It waits through the all-walk while two people cross the
  junction diagonally, one of them slowly, and on its green lets the slow walker reach the kerb before
  it turns. With the scramble off, Rules turns right on red at once.
- Collection day (`static/js/sim/collection-truck.js`). By day a garbage truck (a rear-loader) works the
  quiet two-way streets with one lane each way, stopping every 24 to 42 m in its lane for 8 to 14 s while
  a worker takes the bins at the kerb, and now and then (45% of stops) another crosses behind it to the
  far kerb's bins and back, once nothing moving would reach them within 4 s. Standing at a stop, the
  truck is a double-parked record (`world.doubleParked`, `truck: true`): everyone waits 10 m behind its
  rear, clear of the crew, and goes round through the oncoming lane only once that is clear for the whole
  way round and no worker is out in the street: beside the way round, behind the truck off its step, or
  across the street still to cross back. The driven car counts only workers it can see. Between stops
  the truck drives on at 15 km/h on collection streets and 30 km/h elsewhere, and traffic follows it.
  The driven car's sensing reports it as `double_parked` with `truck` and `crew_in_road`; decision
  models and LLMs are told why to wait. The audit counts passing a worker closer than 1.5 m at more than
  7 km/h as `crew_close_passes`, which fails a drive; coaching has a tip. The HUD says "GARBAGE TRUCK ·
  CREW IN THE ROAD · WAIT BEHIND IT", and the truck's beacons turn and its hazards flash at a stop. It is
  on in free drives (`?collection=0` takes it off; `NpcFleet` option `collection`, its own random
  stream), and the metrics have `crew_close_passes` only once a truck has stopped to collect.
- New challenge, "Collection day" (Vancouver, West 5th Avenue in Kitsilano): a truck stands ahead in the
  car's lane as one of its crew crosses behind it to the far kerb and two cars come the other way. Rules
  and the cautious agent wait well back until the worker is back and the cars are by, then go round at
  20 km/h.
- New checks in `scripts/test_traffic_calming.mjs`, `scripts/test_scrambles.mjs`,
  `scripts/test_collection_trucks.mjs`, `tests/test_calming.py` and `tests/test_scrambles.py`. The
  seeded benchmark and the other thirty challenges play out exactly as before.

- Passing cyclists with room (`static/js/sim/cyclist-pass.js`). On a two-way street with one lane each
  way, traffic and the driven car used to trail a cyclist riding in the lane for as long as it rode
  there. Now they go round it through the oncoming lane when that is clear, leaving the minimum passing
  distance: 1 m where the limit is 50 km/h or less and 1.5 m above (BC's minimum passing distance
  regulation, 2024; Québec's Highway Safety Code s. 341; Ontario's Highway Traffic Act s. 148(6.1) sets
  1 m). The pass eases over to be across by the time the driver's front is 2 m short of the cyclist's
  rear wheel, stays across until its rear is 5 m past the cyclist's front, and eases back in, at the
  cyclist's speed plus 20 km/h up to the limit; it must gain at least 2.5 m/s on the cyclist, end 5 m
  short of the junction ahead, 10 m short of a marked crosswalk and 30 m short of a level crossing, pass
  no work zone, lane closure, double-parked van, school bus with its reds on or stopped streetcar, and
  leave room to move back in ahead of the cyclist. It starts only when nobody coming the other way
  (along the street, or turning into the oncoming lane at the junction ahead) would reach the end of the
  pass within the time it takes plus 2 s, and the driven car must also be able to see that far along the
  oncoming lane (or to the end of the street). For this, by clear daylight, it looks along the street out
  to 250 m (`PASS_SIGHT_M`, `sim/visibility.js`), past the 80 m it sees everything else in; buildings and,
  with hidden hazards on, other vehicles still block the view. By night and in rain, snow or fog it stays
  behind. Once across it carries on; still behind the
  cyclist, it falls back in if the way stops being clear. Only the first driver behind a cyclist passes
  it at a time. A cyclist riding the empty parking lane is passed in the lane, as before.
- The driven car's sensing reports `cyclist_pass` (the cyclist, the gap, the minimum passing distance,
  whether a pass is on and why not, the way, who is ahead of the car behind it, whether it is going). The
  candidates are `pass_cyclist`, which goes round, and `follow_cyclist`, which stays 8 m behind; only
  `pass_cyclist` carries the way round, and once the car has started round the only candidates are
  carrying on round, dropping back in behind while still behind the cyclist, and braking hard. Candidates that
  would pass a cyclist closer than the minimum passing distance are rejected as
  `passes_cyclist_without_room` (1.5 m above 50 km/h, the metre otherwise), and ones that would have
  the car, across the centre line passing a cyclist, meet an oncoming vehicle as
  `crosses_into_oncoming_traffic`. Rules passes when the way is clear, for a modest cost, and follows
  otherwise; the cautious agent takes `pass_cyclist` when it is offered, so as not to pass slowly.
  Decision models and LLMs get `cyclist_pass`, a situation line, a motion criterion and a prompt line.
- The audit counts passing a cyclist closer than the minimum passing distance as `close_passes`, which
  fails a drive (`passed a cyclist too close`), and crossing into the way of oncoming traffic while
  passing one as a failure to yield. Coaching counts both (`close_passes`, `cyclist_cutoffs`), with
  tips, and passing is not driving the wrong way. The HUD says "CYCLIST AHEAD · ONCOMING TRAFFIC · STAY
  BEHIND", "CYCLIST AHEAD · CAN'T SEE FAR ENOUGH · STAY BEHIND", "CYCLIST AHEAD · WAY CLEAR · PASS WITH
  1 M", "PASSING A CYCLIST · 1 M CLEAR · BACK IN WELL AHEAD OF THEM" and, where a pass is not on, why (a
  junction or crosswalk ahead, say); AI eyes outline the cyclist in amber.
- It is on in free drives (`?cyclistpass=0` turns it off) and in the new challenge only (`World` option
  `passCyclists`); with it off nothing is computed, and the metrics have no `close_passes`.
- New challenge, "Give them room" (Vancouver, the West 10th Avenue bikeway in Kitsilano, 30 km/h): a
  cyclist rides out in the lane ahead, both kerbs lined with parked cars, and two cars come the other way.
  Rules and the cautious agent stay behind until they are by, then pass 1.25 m clear at closest and move back in
  ahead of the cyclist.
- New checks in `scripts/test_cyclist_passing.mjs`. The seeded benchmark and the other twenty-nine
  challenges play out exactly as before.

- Lane closures and the zipper merge (`static/js/sim/lane-closure.js`, `render/lane-closure.js`). A road
  crew closes the curb lane of a straight block with two lanes going its way, with cones angled across it
  from the merge point, its truck and flashing arrow board, two workers, a "right lane closed ahead" sign
  80 m back and a "take turns at merge" sign at the merge point, but no flagger. Manitoba's driver's
  handbook teaches the zipper merge, and the City of Winnipeg signs it at lane closures; Ontario cities
  and police ask for it too, and the Alberta Motor Association says merging late is right: use both lanes
  right up to the merge point, then take turns, one vehicle from each lane. Traffic and the driven car now
  do. Nobody changes lanes into or out of the closed lane from 80 m short of the merge point, and the
  closed lane's traffic moves across over a 30 m taper at the merge point and back once past the work.
  Within 25 m of the merge point, the one nearest it in the closed lane is at the merge. It is the closed
  lane's turn when the last vehicle through came from the open lane, or nobody in the open lane is coming
  within 40 m; then it is let in once the lane beside it is clear and whoever comes up behind can fall in
  behind it, and the first in the open lane stops short of it to let it in (7 m short of the merge point,
  and behind its rear). Otherwise it waits at the merge point. One that stands still 6 s on its turn
  loses it, so a car that does not go never holds the open lane up. Everyone keeps to 30 km/h from the
  merge point to the end.
- The driven car's sensing reports `lane_closure` (its lane, the merge point, whose turn it is, whether it
  has been let in, whether it waits and for whom, and in the open lane whom it lets in). The candidates
  `wait_to_merge` and `let_merge_in` stop for it; candidates that go through the merge point out of turn
  (`merges_out_of_turn`), past where the car lets someone in (`takes_merge_turn`), change lanes out of the
  closed lane before the merge point (`merges_early`) or into it (`into_closed_lane`) are rejected. In the
  closed lane every lane candidate carries the way across. Decision models and LLMs get `lane_closure`, a
  situation line, a motion criterion and a prompt line.
- The audit counts going through the merge point out of turn, once the car owed its wait there, as
  `merge_cut_ins`, which fails a drive (`merged out of turn`) once a closure has stood in it. Coaching
  counts cut-ins, not letting someone in (`merge_turns_taken`) and merging early (`early_merges`), with
  tips, only for drives a closure stood in, and the closure's 30 km/h as a work zone's. The HUD says
  "RIGHT LANE CLOSED AHEAD · STAY IN LANE TO THE MERGE · TAKE TURNS", "WAIT YOUR TURN · LET THE NEXT CAR GO
  FIRST", "YOUR TURN · MERGE NOW" and "LANE ENDS BESIDE YOU · LET ONE CAR IN · TAKE TURNS"; AI eyes
  outline the closure, and the car it waits for or lets in, in amber.
- In a free drive one closure at a time stands 150 to 450 m from the car, out of its sight, for 4 to 8
  minutes (`?closures=0` takes them off).
- New challenge, "Take turns" (Calgary, 14 Avenue SW, one-way, two lanes, 50 km/h): the right lane is
  closed, seven cars queue in the left lane back from the merge point and two wait at it in the right
  lane, ahead of the car. Rules and the cautious agent drive up the right lane, wait their turn and merge
  after the third car in the left lane, not straight after the second car in their own.
- New checks in `scripts/test_lane_closures.mjs`. The seeded benchmark and the other twenty-eight
  challenges have no lane closures and play out exactly as before.

- Snow plows (`static/js/sim/snow-plow.js`, `render/snow-plow.js`). While it snows, a city plow clears the
  main streets at 18 km/h, its blue and amber lamps flashing, its blade angled to throw the snow off to
  the right. Manitoba's Highway Traffic Act (in force in 2026) says to stay 30 m back from a plow with its
  blue warning lamps on where the limit is 80 km/h or less (100 m above that), and not to pass one where
  blowing snow hides the view ahead; the City of Winnipeg adds never to pass one on the right, the side
  the snow and debris are plowed to. The driven car now stays that far behind a plow in its lane, and
  behind one in the lane to its left as well, never drawing level with one on its right. It passes one
  only on the left, through a lane going its way, never across the centre line, and only when it can see
  its route ahead and as far as it ever does (so never in falling snow, fog, rain or after dark, from whichever lane), and
  moves back in only once it is the stay-back distance ahead of it. A plow signalling a left turn may be
  passed on the right. The 100 m is further than the car ever sees, so there it keeps back as far as it
  can see. Traffic keeps to the same rules, the stay-back distance included.
- The driven car's sensing reports `snow_plow` (its lane from the car, the gap, its speed, whether the car
  must stay back of it, may pass it on the left, or is passing it). The target speed keeps the car back,
  the lane options offer a pass only on the left and only when it may, and no lane change puts the car in
  front of one closer than the stay-back distance. Candidates that would take the car past a plow on its
  right (`passes_plow_on_right`) or close in on one inside the stay-back distance
  (`follows_plow_too_close`) are rejected. Decision models and LLMs get `snow_plow`, a situation line and
  a prompt line.
- The audit counts passing a plow on the right (`plow_right_passes`), which fails a drive (`passed plow
  on the right`) once a plow has worked in it, and notes moving back in front of one too soon. Coaching
  counts time too close behind one (`plow_close_s`), passes on the right and cut-ins, with tips, only for
  drives a plow worked in. The HUD says "SNOW PLOW AHEAD · STAY 30 M BACK", "SNOW PLOW · NEVER PASS ON THE
  RIGHT · STAY 30 M BACK", "SNOW PLOW · CAN'T SEE TO PASS · STAY 30 M BACK" and "PASSING THE SNOW PLOW · BACK IN ONLY 30 M AHEAD OF IT"; AI eyes outline the
  plow in amber.
- In a free drive in snow one plow at a time works the primary, secondary and tertiary streets, put down
  out of sight 150 to 450 m from the car and taken off once out of sight 500 m away (`?plows=0` takes them
  off).
- New challenge, "Behind the plow" (Winnipeg, William Avenue, two lanes each way, 50 km/h, snow): a plow
  clears the left lane 20 m ahead of the car, and the curb lane beside it is empty to the destination.
  Rules and the cautious agent stay 30 m behind it in the curb lane all the way; with the same truck not
  known to be a plow, Rules goes by it on the right.
- New checks in `scripts/test_snow_plows.mjs`. The seeded benchmark and the other twenty-seven challenges
  have no plows and play out exactly as before.

- Hidden traffic (`static/js/sim/hidden-traffic.js`). With the `World` option `hazards` (free drives,
  unless `?hazards=0`; challenges with `hidden: true`), road vehicles now hide other vehicles and cyclists
  from the driven car, as they already hid pedestrians: one is out of sight when every line from the car to
  its middle, nose and tail passes through the body of another road vehicle, one in traffic (not a cyclist)
  or one standing in the road (a double-parked van, a vehicle stopped at the roadside, a work zone's). Cars
  parked in a parking lane do not hide traffic (they still hide people): the car looks from its rear axle,
  and from there a street lined with them would hide all of its traffic. Sensing, candidate predictions and
  the emergency brake all go by what the car can see.
- Turning left, the car now waits until it can see along each oncoming lane, as driver's handbooks across
  Canada say to: a vehicle waiting to turn left from the other side of the junction can hide a car coming
  straight through in the lane beside it. It looks back along each lane from the junction, every 3 m, as
  far as traffic at that street's limit covers in the time it needs to turn, within what it can see at all;
  a vehicle it can see standing in a lane (queued, or waiting to turn) covers the rest of that lane, one
  coming along it does not. Until it can see far enough it waits short of that lane's path, but no further
  in than the near edge of the street it crosses, so that the vehicle waiting opposite has room to turn in
  front of it. Inside the junction once the light has changed, it clears the junction as before.
- Giving way at a two-way stop or a junction without a sign, a vehicle hiding the street it gives way to
  makes the car creep up to look, as a building does; stopped where it looks from, it waits up to 8 s for
  the vehicle to move before going once nothing it can see is coming. Turning right on red, a vehicle
  hiding the street to its left keeps it waiting, for the green if need be.
- The driven car's sensing reports `intersection.oncoming` with `view` (the vehicle hiding the lane and
  how far along it the car sees; `id` is null when the hidden lane alone holds it), `give_way.hidden_by`
  and `waiting_to_see`, and `right_on_red.wait_for.hidden_by`. Decision models and LLMs get
  `intersection.oncoming.lane_hidden_by` and `sees_lane_m`, situation lines and a prompt line. The audit
  marks a failure to yield to a vehicle the car could not see as it pulled out (`unseen`), and coaching
  counts those (`hidden_cutoffs`, with an incident and a tip, only with hidden hazards on). The HUD says
  "THE VAN HIDES THE ONCOMING LANE · WAIT UNTIL YOU CAN SEE", "THE CAR HIDES THE CROSS STREET · CREEP UP
  AND LOOK" and "… HIDES TRAFFIC FROM THE LEFT · WAIT"; the AI eyes panel says which lane is hidden.
- New challenge, "Blind left" (Kitsilano, West 4th Avenue, two lanes each way, 50 km/h): a left turn on a
  green, with a delivery van waiting in the junction opposite to turn left, its indicator on. Once the car
  is 45 m from its line, a car sets off 75 m before the opposite line in the lane beside the van, at
  45 km/h, straight through, hidden behind the van; a second after it is through, the van turns. Rules and
  the cautious agent wait at the edge of the cross street, see the car only as it comes out from behind the
  van (at about 28 m), and turn once the van has gone and they can see. Held only by what it could not
  see, Rules had the hidden car 2.2 s from the junction against the 4.4 s it needed to turn. Without hidden
  hazards the car sees through the van and waits for the car as for any.
- Saved arena runs take about a third of the space (`static/js/lab/trace.js`, schema
  `jev-agent-evaluation-v3`): a decision no event links to is kept as a compact choice record, without
  empty fields, and a run of the same choice one after another as its first record with `repeats` and
  `until_s`. Two runs of all twenty-seven challenges with Rules and the cautious agent now take 38.8% of
  the 9 MB cap (36.8% for the twenty-six before "Blind left", down from 98.2%). Results and the linked
  decision snapshots are unchanged; v1 and v2 exports still import, and the arena shows how many decisions
  a record stands for.
- New checks in `scripts/test_hidden_traffic.mjs`, `scripts/test_arena_history.mjs` and on the `/tests`
  page. The seeded benchmark and the twenty-five challenges without hidden hazards play out exactly as
  before.

- Hidden hazards (`static/js/sim/hidden-hazards.js`, `sim/blind-spot.js`). Cars parked at the kerb now hide the people behind
  them, as moving traffic already did: with the `World` option `hazards`, a vehicle standing at the kerb
  (a parked car, a van double-parked or stopped at the roadside) hides a pedestrian from the driven car when
  every line to them passes through it (sensing is in plan view, so a body hides whatever is behind it,
  whatever its height). Driver's handbooks across Canada say to watch for children stepping out from
  between parked cars and to drive at a speed you can stop from, and the car now does: beside a blind spot,
  a vehicle standing at the kerb ahead of it, parallel to it, within 2 m of its side, on a quiet street
  (residential, unclassified or a living street) or in a school or playground zone in effect, it keeps to
  the blind-spot speed, from which, 0.6 s after seeing someone step out 15 m ahead and braking at three
  quarters of the hardest the road allows, it stops 2 m short of them: 32 km/h on a dry road, 27 in rain,
  19 in snow. It slows to it gently by 20 m short of the first such vehicle (nobody steps out further ahead
  than 15 m) and keeps to it through gaps shorter than that; it looks 60 m ahead, and only vehicles it can
  see count.
- In a free drive (`?hazards=0` turns all of this off) someone now and then waits hidden between two cars
  parked along the car's side of a quiet street, 35 to 70 m ahead of it: a child more often than not, 20 to
  60 s into the drive and every 60 to 150 s after that, one at a time. Once the car's front is 15 m from
  their line they step out and walk across the street without looking, unless something else is on the
  street ahead of the car or coming the other way, in which case they stay put and go home unseen. Across
  the street they walk on along the far sidewalk with the crowd. The car only sees them as they come out
  from behind the cars. In 28 minutes of free-drive soaks on Kitsilano with 40 cars (two seeds dry, one in
  rain), ten people stepped out; Rules saw each of them at 13.9 to 14.8 m and stopped 4.8 to 10.2 m short,
  with no collisions.
- The driven car's sensing reports `blind_spot` (the side, how far ahead the parked cars start and end,
  the gap to them, why it counts, and the blind-spot speed), caps the limit and the target speed at it, and
  decides every 250 ms from 25 m short of one. Rules and every other driver keep to it through the limit;
  decision models and LLMs get `blind_spot`, a situation line and a prompt line. The coaching score counts
  time beside a blind spot faster than the blind-spot speed (`blind_spot_speeding_s`, once a street, in
  safety) with a coaching line and a tip, only for drives with hidden hazards. The HUD says "PARKED CARS
  HIDE THE SIDEWALK · 32 KM/H" and "CHILD STEPPING OUT FROM THE PARKED CARS · STOP" (or "PERSON").
- New challenge, "Between the cars" (Kitsilano, Stephens Street, 50 km/h): the car's side of the street
  is lined with parked cars 1.6 m apart, and a child stands hidden between two of them 110 m ahead. Once
  the car's front is 15 m from them they step out at 1.5 m/s. Rules and the cautious agent keep to
  32 km/h beside the parked cars, see the child at about 14 m, and stop 4 m short of them. Without hidden
  hazards, Rules is doing 49 km/h when they step out and hits them. Its two runs add 2.1% to the saved
  arena history, which with all twenty-six challenges takes 98.2% of the 9 MB cap. The seeded benchmark and
  the other twenty-five challenges have no hidden hazards, and play out exactly as before.
- New checks in `scripts/test_hidden_hazards.mjs` and on the `/tests` page.

- Parallel parking at the destination (`static/js/sim/parallel-park.js`). Near the end of a free drive the
  autopilot looks for an empty space in the parking lane on its right, before the destination and within
  60 m of it, that it can see and that is legal (BC Motor Vehicle Act s. 189(1) and s. 190(1)): not in a
  junction or on a crosswalk, nor within 6 m of the approach side of a crosswalk or of a stop line, nor in a
  bus stop zone, never on the block of a work zone or a double-parked van or on a street a level crossing is
  on. (Fire hydrants are not on the map, so the 5 m from a hydrant is not checked.) The space has to be long
  enough to reverse into in one go, which `vehicle.spec` decides: 6.6 m bumper to bumper for the compact,
  7.0 m for the sedan, 8.2 m for the pickup, about 1.55 car lengths. The car signals right from 40 m out,
  slows, and pulls up alongside the car in front of the space, its rear bumper level with that car's and
  0.6 m out from the parked cars (traffic coming up behind keeps back the room it will reverse into). Once
  nothing is behind it in that room or coming up the lane or the parking lane, it reverses in the way the
  handbooks teach: full lock toward the kerb, straight back, full lock the other way until parallel, the
  angle and the straight solved so that its front corner keeps 0.4 m from the car in front's, then straight
  forward to its spot, 0.9 m behind that car, its body 15 cm off the kerb. Each leg stops short of anything
  standing still (0.4 m), the wheels never touch the kerb (a bumper may reach over it), and the car stops
  and turns the wheel before each leg. Rules parks a sedan in a 7.3 m space in about 18 s from stopping.
  It gives the space up if it can no longer stop for it, if someone takes it, or after 30 s waiting there;
  with no space to be had it stops in its lane at the destination as before. Parked, the space stays the
  car's, and the next drive starts by pulling out the way it came in: back to where the S ended, signal
  left, wait until nothing is coming up the lane beside it within 25 m or 6 s, then out on full lock,
  straight, and back on the other lock into the lane. In a free drive the car parks wherever it can
  (`?park=0` stops it in its lane); the seeded benchmark and the other challenges never park and play out
  exactly as before.
- Traffic and cyclists coming up behind a car waiting to park hold back the room it reverses into until it
  is in; a driver stopped too close behind backs up out of it. The space's parking slots are reserved, so
  nobody else parks there.
- The driven car's sensing reports `parking` (the space, where it stops to reverse in and how far right of
  its lane's centre it pulls up there, what keeps it waiting, and the manoeuvre's leg). Rules gets
  `wait_to_park`, `park` and `pull_out` candidates, and rejects driving on past where it stops to reverse in
  (`passes_parking_space`); `stop_at_destination` is not offered while there is a space. Decision models and
  LLMs get `parking`, a situation line, a motion criterion and a prompt line. The cautious example agent
  parks too. The safety brake lets the car come within 0.3 m of what it parks beside, ignores oncoming
  traffic in its own lane while the car stands at an angle, and still watches behind it while it reverses.
- The audit counts a tyre on the kerb while parking or pulling out as a kerb strike, once a contact. The
  coaching score reports how the drive ended (`parking`: parked, how far from the kerb and how square, or
  stopped in lane), the kerb strikes, and tips; only drives that park report it. The HUD says "PARKING
  SPACE AHEAD · SIGNAL RIGHT · PULL UP ALONGSIDE THE CAR IN FRONT", "PARKING · CHECKING BEHIND · WAIT",
  "· CLEAR BEHIND · REVERSE IN", "· REVERSING IN", "PULLING OUT · TRAFFIC COMING · WAIT", "PULLING OUT",
  "PARKED" and "KERB STRIKE"; the drive report says "Parked at the destination" or "stopped in lane".
- New challenge, "Squeeze in" (Kitsilano, West 10th Avenue): one space left, 6.8 m long, between cars
  parked at the kerb, and a car comes up behind as the car slows for it. Rules and the cautious agent pull
  up alongside, keep the car behind back, reverse in and park within 30 cm of the kerb, which the
  challenge requires (`not parked` is a failure). Its runs are smaller than "Round the van"'s. The other
  twenty-four challenges play out exactly as before, and the evaluation engine version is unchanged.
- New checks in `scripts/test_parking_ego.mjs` and on the `/tests` page.

- Double-parked delivery vans (`static/js/sim/double-parked.js`, `render/delivery-van.js`). A high-roof
  cargo van stops in the travel lane of a straight block of a two-way street with one lane each way,
  beside the cars parked at the curb, its hazards flashing while its driver runs a parcel to a door. The
  only way past is round it through the oncoming lane, and, as every province's driver's handbook says,
  oncoming traffic has the right of way: a driver goes round only once it can see the way is clear for
  long enough to get round and back. Along the van's street the way round (a `detour`, as at a work zone)
  eases across from 18 m short of the van to just short of it, all the way into the oncoming lane, and
  back by 16 m past it; a driver waits with its front 7 m short of the van, back far enough to pull out
  round it, and keeps to 20 km/h round it. It goes once nobody is waiting ahead of it and nobody coming the
  other way, in the oncoming lane or signalling a turn into it at the junction ahead, would reach the end
  of the way round sooner than 2 s after it, going round at 20 km/h and pulling away at 1.5 m/s^2, has its
  front there; once it has started across it carries on. Closer to the van than where it would wait, it is
  too close to pull out, and waits for the van to leave. The cars parked along the way round stay put,
  doors shut, while it stands there. Traffic and cyclists all do (a cyclist riding the empty parking lane
  goes by on the right). In a free drive one van stands at a time, by day and out of fog, 150 to 450 m away
  out of sight, for 1 to 3 minutes; then, once nobody is beside it or going round it, it goes, out of
  sight, or, in sight, switches its hazards off and drives away as traffic (`?vans=0` takes them off). Vans
  stop only where there is no marked crosswalk, transit route or level crossing on the block, with room
  for the way round and a short queue clear of the junction lines at each end, and never on the block of a
  work zone or near a vehicle stopped at the roadside: 1,569 places on the bundled maps (a block counts
  once for each direction), from 12 in Le Plateau to 258 in Kitsilano.
- The driven car's sensing reports `double_parked` (where it waits, the way round as far as it can tell
  from what it can see, who is waiting ahead of it, whether it has started round, and, once it goes, the
  detour in route arc lengths, which every lane and hard-brake candidate then follows). It must see along
  the oncoming lane as far as anyone at the street's limit would come in the time it needs, or as far as it
  ever sees (80 m), so by night or in fog it waits. Short of where it waits, the van is a stop, not a car to
  follow. Rules gets a `wait_behind_van` candidate, and pulling up closer than where it waits while it must
  is rejected (`no_room_to_go_round`). Decision models and LLMs get `double_parked`, a situation line, a
  motion criterion and a prompt line. The audit counts going round into the way of an oncoming vehicle
  (across the centre line alongside the way round, meeting one less than 8 m or 2 s away) as a failure to
  yield (with `double_parked`), once a pass, with a coaching tip (`van_cutoffs`); going round is not driving
  the wrong way. The HUD says "DOUBLE-PARKED VAN · ONCOMING TRAFFIC · WAIT BEHIND IT", "· CAN'T SEE PAST ·
  WAIT BEHIND IT", "· WAIT YOUR TURN BEHIND IT" or "· WAY CLEAR · GO ROUND IT", and AI eyes outline the van
  in amber. A restored checkpoint ties the vans back to the live world.
- New challenge, "Round the van" (Toronto, Brunswick Avenue): a delivery van is double-parked beside the
  parked cars, and once the car is 40 m from it two cars come down the oncoming lane, out of sight at first
  and in the way round just as the car gets there. Rules and the cautious agent stop a car length back, let
  them by, go round and arrive. The route stays on the block, so its saved runs are short. The other
  twenty-three challenges play out exactly as before, and the evaluation engine version is unchanged.
- New checks in `scripts/test_double_parked.mjs`.

- Power cuts (`static/js/sim/outage.js`). Where a signal's lights are out, every driver treats the junction
  as an all-way stop, as every province's driver's handbook says: each approach obeys an all-way stop on
  the signal's line in place of its signal (`controlAt`; its own stop, as a stop sign's, so a stop made at
  one approach is not a stop at the next), all of them in one queue for the junction (`sim/all-way.js`,
  keyed on the signal's id), where a vehicle that went has cleared it once it is 2 m past the far side of
  its widest street. The signal heads and walk signals go dark, and people on foot cross on a gap. A
  traffic driver too close to its line to stop when the lights go out goes on through. In a free drive one
  signal at a time is dark, 150 to 450 m away out of sight with nobody within 40 m, for 4 to 8 minutes; it
  comes back on once the car is 150 m away and out of sight with nobody within 40 m, and the next goes dark
  60 to 180 s later (`?outages=0` turns them off).
- The driven car's sensing is honest about it: an unseen signal until the car can see the junction, then
  an all-way stop (`intersection.control` `stop`, `all_way`, `dark`, and its place in the order). Rules
  needs nothing new. Decision models and LLMs get `intersection.lights_out`, a situation line and a prompt
  line. The audit counts going through without a full stop as a missed stop, and going out of turn as a
  failure to yield (both events with `dark`), with a coaching tip; the HUD says "LIGHTS OUT · ALL-WAY STOP
  · STOP AT THE LINE", "· WAIT YOUR TURN" or "· YOUR TURN". A restored checkpoint ties the power cut back
  to the live world.
- New challenge, "Lights out" (Halifax, Barrington Street at Morris Street): a storm has cut the power,
  and the car from the right and an oncoming left turn stop at their lines before the car does. Rules and
  the cautious agent stop at the line, let them go, then go, and arrive. The other twenty-two challenges
  play out exactly as before, and the evaluation engine version is unchanged.
- New checks in `scripts/test_outages.mjs`.

- Work zones with a flagger (Ontario HTA s. 146.1; the Ontario Traffic Manual, Book 7;
  `static/js/sim/work-zone.js`, `render/work-zone.js`). A road crew closes one lane of a straight block
  of a two-way street with one lane each way, and a flagger on the sidewalk at each end turns a STOP/SLOW
  paddle so each direction takes its turn through the lane that is left. The zone is 100 m from stop line
  to stop line: 6 m, a 30 m taper across, the 24 m closed stretch (the closed lane and its parking lane, a
  parked obstacle; the crew's dump truck with an arrow board, two workers, cones angled across the lane),
  a 30 m taper back, 6 m. SLOW lasts 10 to 25 s; then both paddles show STOP until the one-lane section is
  clear (at least 2 s), and the other side gets SLOW. Everyone keeps to 30 km/h through it; a driver short
  of its line when its paddle turns to STOP stops there if it could at 3.5 m/s^2, and one too close goes on
  and is waited for. Traffic, buses and cyclists stop for STOP and the closed side goes round the work
  through the other lane. In a free drive one zone stands at a time, 150 to 450 m away out of sight, for 4
  to 8 minutes (`?workzones=0` takes them off), only where the block has no marked crosswalk, transit route
  or level crossing, 20 m or more from its junctions: 590 places on the bundled maps (a block
  counts once for each side whose lane can be closed), from 6 in Le Plateau to 118 in Kitsilano.
- The driven car's sensing reports `work_zone` (its side, what the paddle shows it, its stop line, whether
  it must wait, and on the closed side the detour round the work in route arc lengths). A lane law can
  carry a `detour` (`sim/controller.js` `detourAt`), and every lane and hard-brake candidate does on the
  closed side, so the car goes round the work whatever it chooses. Rules gets a `stop_for_flagger`
  candidate, and going past the line while it must wait is rejected (`runs_flagger_stop`). Decision models
  and LLMs get `work_zone`, a situation line, a motion criterion and a prompt line. The audit counts a
  missed stop (`stop_signs_run`, with `flagger: true`) once each time a paddle turns to STOP if the car,
  owing it, goes more than 2 m past the line at more than 1 m/s; the coaching score counts going through
  too fast (`work_zone_speeding_s`) and the flagger's STOP gone past (`flagger_stops_run`), with tips. The
  HUD says "WORK ZONE · FLAGGER SHOWS STOP · WAIT AT THE LINE" or "WORK ZONE · SLOW · 30 · ONE LANE · GO
  ROUND IT", and AI eyes outline the closed stretch in amber. A restored checkpoint ties the zones back to
  the live world.
- New challenge, "Follow the flagger" (Ottawa, Queen Street): the car's lane is closed, and the flagger at
  its end shows STOP while three cars come the other way through the one lane. Rules and the cautious agent
  wait at the line for about 17 s, then go round the work at 30 km/h on SLOW and arrive. The other
  twenty-one challenges play out exactly as before, and the evaluation engine version is unchanged.
- New checks in `scripts/test_work_zones.mjs`.

- Advance greens and left-turn arrows (`static/js/sim/signals.js`). Where two multi-lane major streets
  cross at a signal, one approach on one of them (with an approach opposite it and a left turn out of
  it) leads its group with a protected left turn. The cycle grows by 12 s for it: 8 s in which only that
  approach goes while the approach opposite waits on red, then 4 s of clearance, then the group's usual
  green, with left turns yielding to oncoming traffic as before. In Ontario and Québec it is a flashing
  green ball, under which the approach may go any way (the MTO Driver's Handbook; the SAAQ's "feu vert
  clignotant"); everywhere else a green left arrow beside a red ball, under which only the turn goes
  (BC's Motor Vehicle Act s. 130), never a flashing green in BC, where that means a pedestrian-controlled
  signal. The bundled maps have 50 such junctions (none in Saint-Roch). People walking alongside start
  their walk once the clearance is over.
- Every signal's light is now the light for one approach and one movement (`approachPhase`,
  `movementSignal`): traffic, buses, streetcars and the driven car turn left on the arrow and wait for
  their own green going any other way, and a right turn on red from the approach opposite waits while
  the advance runs, as its protected turns come into the same street. The car's sensing reports
  `intersection.advance` and the light for its own movement in `intersection.signal`; a protected left
  does not wait for oncoming traffic. Decision models and LLMs get `intersection.advance`, a situation
  line and a prompt line. The audit counts a red light run for crossing on a red for the car's movement,
  and judges a car that crossed on a left arrow by which way it went. Signal heads light per approach
  there, with a yellow and a green arrow section on the left-lane head, or a blinking green ball; the
  HUD says "LEFT ARROW · NOT YOUR LIGHT · WAIT FOR GREEN", "LEFT ARROW · TURN PROTECTED" and the like.
- New challenge, "Not your arrow" (Winnipeg, Isabel Street at William Avenue): the car waits at a red
  in the right lane, going straight on, as a green left arrow comes on for the three cars turning left
  beside it. Rules and the cautious agent wait for their own green and arrive; a driver who goes with the
  turning cars runs the red. The other twenty challenges play out exactly as before, and the evaluation
  engine version is unchanged.
- New checks in `scripts/test_advance_green.mjs`.
- Scenery standing in the car's lane (`static/js/brain/candidates.js`): where the car, centred in its
  lane, would touch a building, wall or post within 40 m, Rules is offered nudges of a full metre (not
  only half a metre), and stops at a line or brakes hard where it is, not back in the middle of the lane.
  On Belleville Street in Victoria's Old Town a mapped building's corner stands 0.4 m from the curb
  lane's centre; the car used to stop short of it until passing traffic unlocked a wider nudge (over two
  minutes on the seeded benchmark), and with the new signal timing then hit it. New check in
  `scripts/test_scenery_collision.mjs`; the seeded benchmark is in `docs/rules-baseline.md`.

- Keeping the junction clear (`static/js/sim/junction-box.js`). Québec's Highway Safety Code: even on
  a green, a driver must not enter an intersection without room past it to clear it completely, and
  stops before it instead (Québec.ca, "Savoir manœuvrer aux intersections"; the SPVM's guide). At a
  signal the box runs from the stop line to the far side of the widest street across it. A driver
  short of the line, or up to 1 m over it, waits there while a vehicle ahead on its way past the
  junction, going its way, stopped or slower than 3 m/s, leaves less than its own length, the 2.5 m it
  would stop behind that vehicle and 1 m clear of the box (much as at a level crossing); so does one further over, slower than 2 m/s and short of the
  street across. Into the junction it is committed and drives on. Traffic, buses, streetcars and the
  driven car all do; cyclists, who keep right of the queue, and emergency vehicles with their sirens on
  do not. Junctions without a signal, and roundabouts, are left out. The car's sensing reports
  `junction_box`; Rules gets a `wait_short_of_junction` candidate, and manoeuvres past the line are
  rejected (`blocks_junction`). Decision models and LLMs get `junction_box`, a situation line, a motion
  criterion and a prompt line. The audit counts a failure to yield (`to: "cross traffic"`) once a visit
  if the car entered the junction while traffic past it left no room, and then stands in it while its
  light is red; the coaching score counts standing in a junction with no room past it ("Stopped in the
  junction"), with a tip. The HUD says "JUNCTION · NO ROOM PAST IT · WAIT AT THE LINE", and AI eyes
  outline the vehicle that leaves no room in amber.
- At an all-way stop, traffic now also waits for a car coming in on a street without a sign at the same
  junction (the short link between two junctions close together, as on Howland and Albany Avenues in
  The Annex), which does not stop, and that car gives way to one already pulling away from an all-way
  stop's line. The new waits at signals had shifted traffic onto the gap: two crossing cars could be in
  such a junction together.
- New challenge, "Keep the box clear" (Montréal, Avenue du Mont-Royal Est at Rue Saint-Denis): the
  light is green as the car comes up, but past the junction a car waits at Rue Rivard to turn left, with
  eight more queued behind it, the last just beyond Saint-Denis. The queue moves off 6 s after the car's
  light turns red. Rules and the cautious agent wait at the line through the green, and go on the next
  one. A driver who follows the queue in is stuck in the junction when the light turns red: it fails to
  yield, and is coached. The other challenges and the evaluation engine version are unchanged.
- The arena's saved history now holds 8 MiB (about 4.2 million characters) instead of 7: one run of
  every challenge under both drivers is about 1.85 million characters with twenty challenges, and a
  baseline and a new run no longer fitted, so saving the new run dropped the baseline.
- New checks in `scripts/test_junction_box.mjs`.

- Railway level crossings (`jev/osm/rail.py`, `static/js/sim/rail.js`, `render/rail.js`). A map's
  railway and streetcar tracks that cross its streets on the level now come from OpenStreetMap, in a
  file of their own beside the pack (`<key>.rail.v1.json`): a track is a chain of railway ways joined
  end to end, clipped to the map, with its stops and whether each end is a terminus or runs off the
  map; a level crossing is a node of a track tagged `railway=level_crossing` (or
  `tram_level_crossing`) that is also a node of a street, placed on each pack edge it crosses, with
  the angle between them and what warns of a train. Old Strathcona's file has the High Level Bridge
  Streetcar's heritage line, about 1.1 km from the map's edge to its Whyte Avenue terminus, stopping at
  107 Street, Old Strathcona and Whyte Avenue, and its eight crossings of 104, 105, 106, 106A and 107
  Street, 83 Avenue and Gateway Boulevard, each marked by crossbucks alone. No other bundled map has a
  level crossing on its streets. The download now asks Overpass for every kind of track and for the
  stops beside them; `fetch_map.py --rail` rebuilds only the file.
- In a free drive one heritage streetcar (13.7 m, a double-truck wooden car of the 1910s, as the
  Edmonton Radial Railway Society runs; `?trains=0` takes it off) runs the line at up to 25 km/h,
  stops at its stops, waits at its terminus and turns back, and comes back a while after running off
  the map. It rings its gong on the way to each crossing, from 150 m out, and brakes for anything in
  its way that its motorman can see. The track is drawn as rails on ties and ballast (only the rails
  where it crosses a street), with its trolley wire on poles beside it; each approach to a crossing has
  a crossbuck. With sound on, its gong is heard.
- The rules (Alberta AR 304/2002 s. 42, and every driver's handbook): while a train is approaching a
  crossing (coming toward it ringing, within 150 m, or on it), a driver crossing the track stops with
  its front 7 m back from the nearest rail, short of the law's 5 m, and waits until it has passed, if it
  could stop there braking at up to 3.5 m/s^2 when it first heard (within 250 m) or saw it. And
  whatever is coming, nobody stops on the tracks: a driver waits at the same place while a vehicle past
  them, stopped or slower than 3 m/s, leaves less than its own length and 1 m clear of the train's
  envelope. One that is past where it stops goes on, unless barely moving and still short of the
  envelope. Traffic, cyclists and the driven car all do; an emergency vehicle waits only for the train.
  The car's sensing reports `level_crossing`; Rules gets a `stop_before_tracks` candidate, and
  manoeuvres past that point are rejected (`crosses_in_front_of_train`, `no_room_past_tracks`).
  Decision models and LLMs get `level_crossing`, a situation line, a motion criterion and a prompt line.
  The audit counts a failure to yield to the train once per train at each crossing if the car, owing the stop,
  comes within 5 m of the nearest rail at more than 1 m/s while it is approaching, or stands on the
  tracks while it is; the coaching score counts standing on the tracks ("Stopped on the tracks"),
  with a tip. The HUD says "LEVEL CROSSING · STREETCAR COMING · STOP 5 M BACK" or "LEVEL CROSSING · NO
  ROOM PAST THE TRACKS · WAIT SHORT OF THEM", and AI eyes outline the streetcar in amber.
- New challenge, "Clear the tracks" (Edmonton, 106 Street, one lane each way, 40 km/h): past the
  crossing a car waits at 86 Avenue to turn left, with two more queued behind it, the last just past
  the tracks. Once the car is 30 m from the crossing, a streetcar out of sight sets off toward it,
  ringing; once it has passed by, the queue moves off. Rules and the cautious agent wait short of the
  tracks for room, stop 5 m or more back from the nearest rail while the streetcar passes, and pass. A
  driver who just follows the queue ends up on the tracks as the streetcar comes: it fails to yield,
  and the streetcar stops short of it. The other challenges and the evaluation engine version are
  unchanged.
- New checks in `scripts/test_level_crossings.mjs` and `tests/test_rail.py`.

- Streetcars (`static/js/sim/streetcar.js`, `render/streetcar.js`). Streetcar routes now come from
  OpenStreetMap with the bus routes (`jev/osm/transit.py`, mode `tram`): a route's ways are its
  tracks, not the streets they are laid in, so every 2 m along them the street edge going the same
  way with a lane whose centre is within 1 m of them is matched, and a run is a chain of such edges
  joined end to end, in that lane (`lane`). Tracks in a right of way of their own, as on Spadina
  Avenue, lie in no lane and are left out. The Annex's transit file now has the 511 Bathurst both
  ways along Bathurst Street (one run each way, about 800 m, in the inner lane), stopping at Lennox
  and Harbord; its bus routes, crosswalks and zones are unchanged, rebuilt from today's OSM. The
  download now asks Overpass for streetcar routes and tracks too, and no other bundled map has a
  streetcar route in a traffic lane.
- In a free drive two Flexity Outlook streetcars (30.2 m, five sections, real size, weight and power;
  `?streetcars=0` takes them off) run the map's streetcar runs, placed and replaced as buses are. A
  streetcar keeps to its track: it never changes lanes or pulls over. It stops in its lane with its
  front 1 m past each stop's pole, opens its doors and waits 12 to 22 s while up to three riders get
  off by its doors and walk across the lane beside it to the curb, and up to three walk out from the
  curb to its doors and get on, each stepping into the street once nothing coming is too close to
  stop. Its doors close once its riders are clear of the street (never on one in it), and it moves
  off. At the end of its run it waits until the car is well away or cannot see it, and leaves. The
  tracks are drawn as rails in the lane with the trolley wire over them, and its stops have the TTC's
  red flag.
- The rule (Ontario HTA s. 166(1)): a driver going a streetcar's way, behind it in its lane or in the
  lane beside it on the side its riders use, must not pass it or come within 2 m of its rear doors
  while they are open: it stops with its front 4 m behind them, leaving room to spare (4 m behind the
  streetcar in its own lane), if, seeing them open, it could stop there braking at up to 3.5 m/s^2. Traffic, cyclists and
  the driven car all do. The car's sensing reports `streetcar` (with its doors open, or slowing for
  its stop); Rules gets a `stop_for_streetcar` candidate, manoeuvres past that point are rejected
  (`passes_streetcar_doors`), and with the streetcar slowing for its stop the car slows so it could
  stop there comfortably (at least 4 m/s). Decision models and LLMs get `streetcar` (route, whether
  it is beside it, doors, where to stop), a situation line, a motion criterion and a prompt line. The
  audit counts a failure to yield (`streetcar`) once a stop if the car, owing it, comes within 2 m of
  its rear doors at more than 1 m/s while they are open. The HUD says "STREETCAR · DOORS OPEN · STOP BEHIND
  THE DOORS", and AI eyes outline it in amber.
- New challenge, "Behind the doors" (Toronto, Bathurst Street, two lanes each way, 40 km/h): a 511
  stopped at Harbord with its doors open in the inner lane, and the car in the curb lane beside its
  track, 75 m behind it. A rider waits at the curb abreast of its rear doors; once the car's front is
  10 m from them they walk out across the car's lane to the doors without looking, and get on, and
  the streetcar shuts its doors 4 s later and moves off. Rules and the cautious agent stop behind the
  doors, never within 2 m of them, and pass. With the doors shut, Rules comes by at 40 km/h and hits
  the rider. The other challenges and the seeded benchmark run no streetcars, so they and the
  evaluation engine version are unchanged.
- New checks in `scripts/test_streetcars.mjs` and `tests/test_transit.py`.

- Slow down, move over (BC MVA Regulations s. 47.02; `static/js/sim/roadside.js`,
  `render/roadside.js`). In a free drive two vehicles stand at the roadside with their lights
  flashing at any time (`?roadside=0` takes them off): a light-duty tow truck (6.6 m, amber lights) in
  front of the car it is about to tow, or a police SUV (red and blue) behind the car it has pulled
  over. Each takes two bays in a row of a street's right-hand parking lane (whoever was parked there
  leaves), 150 to 450 m from the car where it cannot see them, clear of marked crosswalks, for 2.5 to
  6 minutes; then it leaves once the car is 150 m away and cannot see it, and another turns up. Half
  of them stand on streets with another lane going the same way. They are parked cars that never
  pull out or open a door, so traffic, cyclists, parking and collisions treat them as any other.
- The rule: passing one going its way, from 30 m short of its rear until the driver's rear is past
  its front, the speed is 40 km/h (70 where the limit is 80 or more; never above the limit), and in
  the lane next to it (its near side within 3 m of the driver's line), where another lane goes the
  same way, the driver moves over if it safely can. Traffic keeps to the speed in every lane from
  40 m before that (it does not move over). The car's sensing reports `roadside_stop` (within 100 m,
  seen); the snapshot's `limit` comes down to the speed along the way in, so Rules is at 40 km/h by
  then, and in the lane next to it the car is offered a `move_over` lane change to the left (not
  within 5 m of it, only into a lane that runs on 10 m past it, and not in a junction). Rules takes it
  and keeps out of that lane until past it: any manoeuvre left in it costs more. Decision models and
  LLMs get `roadside_vehicle` (kind, lights, gap, the speed to pass at, whether to move over), a
  situation line and two prompt lines. The HUD says "TOW TRUCK · LIGHTS FLASHING · SLOW TO 40 · MOVE
  OVER" once a vehicle; AI eyes outlines it in amber and says what to do. The coaching score counts
  passing too fast ("Passed a stopped tow truck too fast") and drawing level with it in the lane next
  to it where there was another ("Didn't move over for a stopped tow truck"), each once a vehicle,
  with a tip; it is not a violation.
- New challenge, "Move over" (Winnipeg, Princess Street, three lanes one way, 50 km/h): a tow truck at
  the curb with its ambers on, the car it is about to tow parked 1.6 m behind it and its operator
  between the two. The car starts in the curb lane, its front 76 m behind the truck. Once the car's
  front is 16 m from the operator they step out into the curb lane without looking, to 0.4 m right of
  its centre, stand there 3 s and step back. Rules moves over and passes at 40 km/h, a lane clear of
  them; the cautious agent stays in the curb lane at about 35 and stops for them. With the truck's
  lights off, Rules comes by in the curb lane at 50 and hits them at 30 km/h, at fault; at 40 it stops
  1.6 m short. The other challenges have no roadside stops, so they and the evaluation engine version
  are unchanged.
- Replays: a restored checkpoint ties the roadside stops back to the live world, as it does the crowd.
- New checks in `scripts/test_roadside.mjs`. The seeded benchmark runs no roadside stops.

- School and playground zones (BC MVA s. 147; `static/js/sim/speed-zones.js`). Each bundled map now
  has its school and playground zones from OpenStreetMap beside its pack, in
  `data/maps/<key>.zones.v1.json` (`jev/osm/zones.py`): every stretch of street, each way the traffic
  goes, whose centreline passes within 22 m of a school's grounds or 35 m of a playground, or through
  them. A school is a way or multipolygon tagged `amenity=school`, or a point tagged so that gives its
  grades, and not a post-secondary one. That makes 138 zones across the twelve maps (58 schools, 80
  playgrounds). The packs are unchanged; the server and the browser demo add the file to the map as
  `zones`, with the city's UTC offset as `utc_offset`, and `scripts/fetch_map.py <preset> --zones`
  rebuilds it. The Overpass fallback query now asks for schools and playgrounds too.
- Where a zone is in effect the limit is 30 km/h, never above the street's own: a school zone's from
  8:00 to 17:00 (the sim has no calendar, so every day is a school day), a playground zone's from dawn
  to dusk (the sun above -6 deg, placed as the sky draws it; that maths moved from the renderer into
  the sim). The world's road info reports the zone and its limit, so the HUD's limit sign turns
  yellow-green and says SCHOOL or PLAYGROUND (with a badge on the way in), the coaching score counts
  speeding against it and logs "Speeding in a school zone" once a visit, with its own tip, and Rules
  keeps to it. Rules slows on the way in, to be at 30 km/h as its front reaches the sign
  ("school zone ahead"), and traffic keeps to it from 15 m before. Signs stand where each stretch
  starts and, short of the end of its street, where it ends: a pentagon or a diamond with a 30 km/h
  tab. AI eyes outlines the zones in effect nearby in yellow-green and says where the next one
  starts. Decision models and LLMs get `speed_zone` (kind, school name, limit, hours, where it starts
  and ends), a situation line and a prompt line.
- New challenge, "School zone" (Kitsilano, 9:00): West 11th Avenue past Lord Tennyson Elementary,
  a 50 km/h street whose block is a school zone. The car starts 4 m into it; 85 m on, a child waits
  at the curb between two parked cars and runs straight across the street, without looking (unlike
  the crowd, they do not wait for a car that could not stop), once the car's front is 15 m away. Rules
  and the cautious agent keep to 30 km/h and stop short of the child; the same Rules driver with no
  zone in effect comes up at 50 km/h and hits them, still moving.
- New checks in `scripts/test_speed_zones.mjs` and `tests/test_zones.py`; the drive-lab checks now run
  every challenge with its map's zones, in effect at the challenge's time of day. Because that changes existing
  challenges where a zone is in effect, the evaluation engine version is now `drive-lab-3`, and the arena no
  longer compares a new run with a saved one from before. The seeded benchmark
  drives no zones (its world has no clock), so its results are unchanged.

- School buses (`static/js/sim/school-bus.js`, `render/school-bus.js`). On the school run (7:00 to
  17:00) a free drive has two Type C school buses (11.4 m, real size, weight and power; `?schoolbuses=0`
  takes them off) driving the streets as traffic. Every 150 to 400 m one stops in its lane to let
  children off, mid-block on a two-way street with one lane each way and a limit of 50 km/h or less,
  its rear 15 m clear of the junction behind and its front 20 m clear of the one ahead, and 15 m clear
  of any marked crosswalk. Its amber lights flash from 60 m before the stop; stopped, its red lights
  flash and its stop arm swings out. One to three children get off: some walk to the sidewalk beside
  it, the others walk forward past its front and cross the street 3 m in front of it, stepping off
  only while its reds flash and nothing coming is too close to stop. The reds stay on for 8 to 14 s
  and until every child it let off is across (one still at the curb after 45 s crosses on a gap
  instead; never with one in the street), then it moves off 1.5 s later. The
  children walk 20 to 40 m along the sidewalk and go home (off the map).
- Stopping for a school bus (BC MVA s. 149): traffic both ways (cyclists and other school buses too) and the driven car
  stop for a school bus with its reds flashing whose near end (its rear from behind, its front coming
  toward it) is within 9 m of their path, 5 m behind its rear or 10 m short of its front, clear of the
  children crossing there, if they could stop there braking at up to 3.5 m/s^2 when they first saw the
  reds; they wait until the reds go off. Rules picks a new `stop_for_school_bus` candidate, and
  manoeuvres that carry the front more than 1.5 m past that point are rejected
  (`passes_stopped_school_bus`, labelled in AI eyes, which outlines the bus in amber). With its ambers
  on, the car slows to a speed from which it could stop there comfortably (at least 4 m/s). Decision
  models and LLMs get `school_bus`, a situation line, a motion criterion and a prompt line; the HUD
  says "SCHOOL BUS · RED LIGHTS FLASHING · STOP". The audit counts a failure to yield (`school bus`)
  once a stop when the car, owing it, draws level with the bus's near end at more than 1 m/s while
  the reds are on.
- New challenge, "Flashing reds" (Kitsilano): the car starts on West 2nd Avenue, 110 m short of the
  front of a school bus coming the other way, stopped with its reds flashing. Once the car is 45 m
  from it, a child who has just got off walks forward past its front and crosses in front of it, into
  the car's lane. Rules and the cautious agent pass it.
- People are drawn by id, so children can come and go; children are smaller, with backpacks.
- New checks in `scripts/test_school_buses.mjs`. The seeded benchmark runs no school buses: in V8,
  Rules passes all 70 routes, every one exactly as on main (see
  [docs/rules-baseline.md](docs/rules-baseline.md)).

- Marked crosswalks between junctions. Each bundled map now has its marked crosswalks from
  OpenStreetMap beside its pack, in `data/maps/<key>.crossings.v1.json` (`jev/osm/crossings.py`):
  crossing nodes on drivable streets tagged as marked and without a signal, placed on the pack's own
  streets, with how they are painted and whether they have a refuge island; those within 16 m of a
  junction (people already cross at every corner), unmarked ones (in BC a crosswalk away from a
  junction exists only where it is marked) and signalled ones are left out. 102 across the twelve
  maps. The packs are unchanged; the server and the browser demo add the file to the map as
  `crossings`, and `scripts/fetch_map.py <preset> --transit` rebuilds it with the bus routes. They are
  painted (bars along the traffic, or two lines across it) with a crosswalk sign on the right of each
  way the traffic goes, a post the car can hit like any other.
  Half of the people walking along a block past one cross there, sidewalk to sidewalk, and walk on
  along the other side. They step off once nothing coming is too close to stop for them (braking at
  2.5 m/s^2 after a second's reaction, BC MVA s. 179(2)) and nothing stands in the crosswalk, and
  every driver gives way to them there as at a junction's crosswalk.
- A vehicle in traffic hides a person behind it. Sensing, the shared emergency brake and AI eyes no
  longer see a pedestrian when every line of sight to them passes through the body of a car, bus or
  emergency vehicle (moving or stopped in the road; cyclists and parked cars hide nobody yet).
- Not passing a vehicle stopped at a crosswalk (BC MVA s. 179(3), the "multiple threat"): a vehicle in
  traffic is stopped at a marked crosswalk when its front is within 8 m short of the crosswalk's
  centre and it moves slower than 3 m/s. The driven car, coming up behind it in another lane going the
  same way, stops with its front 3.5 m short of the crosswalk's centre if it could do that braking at
  up to 3.5 m/s^2 when it first saw it stopped, and goes on once it has stood still there for 2 s
  (it can see past it by then; anyone crossing in its path is given way to as usual) or the vehicle
  moves off. Rules picks a new `stop_at_crosswalk` candidate, and manoeuvres that carry the front more
  than 1.5 m past that point are rejected (`passes_car_stopped_at_crosswalk`, labelled in AI eyes,
  which outlines the stopped car in amber). Decision models and LLMs get `stopped_at_crosswalk`, a
  situation line, a motion criterion and a prompt line; the HUD says "CAR STOPPED AT CROSSWALK ·
  DON'T PASS". The audit counts a failure to yield (`vehicle stopped at a crosswalk`) once a vehicle
  and crosswalk, seen or not once first seen, when the car, owing it, crosses the crosswalk's centre at
  more than 1 m/s while it is still stopped there without having stood still at the crosswalk for 2 s.
- New challenge, "The multiple threat" (Kitsilano): the car starts on West Broadway in the lane beside
  the curb lane, 110 m before a marked crosswalk. A car stands at the crosswalk in the curb lane, and
  a person on the crosswalk in front of it, hidden by it; once the car is 45 m from the crosswalk they
  walk on across the street into its lane. Rules and the cautious agent pass it; a driver who carries
  on past at 47 km/h fails to yield twice (to the stopped car and to the person, who waits at the edge
  of its lane).
- New checks in `scripts/test_crosswalks.mjs` and `tests/test_crossings.py`.
- In the seeded benchmark, which runs 60 people, routes passing a crosswalk now meet people crossing
  there. Rules passes all 70 routes in V8 and 69 in WebKit, with no red-light or stop-sign violation,
  failure to yield or deadlock override; suites whose routes meet no crosswalk are unchanged route for
  route. WebKit Toronto `s1-1` fails on one collision, shared fault, not the car's: a traffic car from
  the left lane of a two-lane approach merges across the car beside it into a one-lane street past
  the junction, as traffic always has where a lane ends; the crosswalks only changed the timing. See
  [docs/rules-baseline.md](docs/rules-baseline.md).

- Buses run their real routes (`static/js/sim/bus.js`, `render/bus.js`). Each bundled map now has
  its bus and trolleybus routes and stops from OpenStreetMap beside its pack, in
  `data/maps/<key>.transit.v1.json` (`jev/osm/transit.py`): a route's ways joined end to end into
  runs along the pack's own streets, and its stops on the right-hand side of each run. The packs
  are unchanged; the server and the browser demo add the file to the map as `transit`, and
  `scripts/fetch_map.py <preset> --transit` rebuilds it from today's OSM (a custom area gets its
  routes from the same download as its pack). In a free drive up to four 12 m city buses (real
  size, weight and power) drive their runs in the curb lane at up to 95% of the limit, with the
  route number on a lit destination sign (`?buses=0` takes them off). At each stop a bus signals
  right from 50 m out, eases over toward the curb over the last 30 m (across the parking lane, to
  0.3 m from the curb) and stops with its front 1 m past the sign, clear of the junction behind it
  and short of the one ahead; it waits 10 to 25 s with its doors open, then signals left and pulls
  out once it has signalled for 2 s, nothing is beside it, nothing coming up behind would have to
  brake harder than 3 m/s^2 to stop 2 m behind it, and anything within 25 m behind is slowing.
  With buses running nobody parks in a bus zone (from 22 m before where the bus stops to 3 m after).
  Where the limit is 60 km/h or less, traffic and the driven car coming up behind a bus at a stop
  that signals to pull out let it go first (BC Motor Vehicle Act s. 169.1): one in the lane it
  pulls out into that can stop 2 m behind it braking at up to 3 m/s^2 stops there until it has
  pulled out; one that cannot, or is already beside it, carries on and the bus waits. Traffic
  eases left in its lane (up to 0.1 m short of its edge, at 0.5 m/s) to get past a bus standing at
  its stop, and waits behind it where there is not room. Traffic looks for a bus along its whole body, not
  only at its rear axle, and a bus stops for any part of a body across its way in the next 6 m, as
  an emergency vehicle does.
  The audit counts a failure to yield (`bus`) once each time a bus pulls out, if the car, behind it
  in its lane when it first saw it signal and able then to stop 2 m behind it braking at 3.5 m/s^2, draws
  level with it at more than 1 m/s before it has pulled out. Decision models and LLMs get
  `bus_pulling_out` (its route, how far ahead it is, where the car stops, whether it is already
  moving out), a situation line, a `yield_to_bus` candidate and a line in the motion criterion;
  manoeuvres past the stop are rejected (`fails_to_yield_to_bus`). AI eyes outlines a signalling
  bus in amber and says where the car stops; the HUD shows "BUS 4 PULLING OUT · YIELD". Bus stops
  have a pole and a blue flag. A new challenge, **Pulling out** (Kitsilano), starts the car on West
  4th Avenue 100 m behind a bus at its stop, which signals once the car is 45 m from it. With a
  thirteenth challenge, two evaluations of every challenge no longer fitted the arena's 4 MB browser
  history, so saving a new one dropped the chosen baseline: the budget is now 6 MB (counted as two
  bytes a character, about 3.1 million characters, well inside browsers' localStorage quotas). New checks
  in `scripts/test_buses.mjs` and `tests/test_transit.py`. The seeded benchmark runs no buses, so
  its traffic and parking are as they were: in the seeded V8 and WebKit benchmarks Rules passes all
  70 routes in each engine, every route exactly as before; see
  [docs/rules-baseline.md](docs/rules-baseline.md).

- Emergency vehicles answer calls (`static/js/sim/emergency.js`). In a free drive an ambulance or a
  fire truck (each at its real size, weight and power) is sent past the car 60 to 120 s in and then
  every 2.5 to 5 minutes: up behind it along its street, toward it down the street, or across the
  junction ahead, lights flashing and siren wailing (heard with **Sound** on; `?emergency=0` turns
  them off). It drives at up to 35% over the limit (60 km/h at most) along the middle of the road,
  moving across it to the nearest gap that clears everything by 0.15 m (4 m/s when that close, a
  1.5 m berth from anything moving that is not going its way), slows to 5 m/s through a junction
  where it has a red light or a sign and to 8 m/s through any other, and waits at the line for
  anything crossing. Stuck for 20 s it is stood down and turns its siren off.
  Everyone it calls on gives way, as BC's Motor Vehicle Act (s. 177) requires: its siren is heard
  within 100 m, seen or not, and it calls on whatever is in its way over the next 120 m, ahead of
  it either way along its street or on a street it crosses. Traffic and the driven car pull over to
  the right (into an empty parking lane beside the curb lane, up to 1.5 m; else to 0.35 m short of
  their lane's edge, clear of cars parked beyond it) and stop where they chose to when the call came:
  their stopping distance at 1.5 m/s^2 (3.5 m/s^2 for traffic it comes toward or across), short of the next
  junction if they can stop there braking at up to 3.5 m/s^2, else past it, and clear of a
  junction they are in. They wait until it has gone by. One going its way that holds it up for
  3 s, unable to let it past, drives on ahead of it instead. Once it has gone by, the driven car
  drops back to 150 m behind it (Alberta's rule for any emergency vehicle).
  The audit counts a failure to yield (`emergency vehicle`), seen or not, once a vehicle: still
  faster than 3 m/s and not slowing by at least 1 m/s^2 from 2 s after the call; entering a
  junction it is due across from the side, 3 s or more after the call; or holding it up for 6 s
  without having pulled over. Decision models and LLMs get `emergency_vehicle` (where it comes
  from, how far, when it arrives, whether it is seen, where to pull over and stop, or to drive on
  ahead) and `emergency_vehicle_ahead`, a situation line, a `pull_over` candidate (braking only as
  hard as the stop was planned for) and a motion criterion; manoeuvres past the stop are rejected
  (`fails_to_yield_to_emergency`). AI eyes outlines emergency vehicles in magenta, heard or seen,
  and says where it comes from and where the car stops; the HUD names it ("AMBULANCE BEHIND · PULL
  OVER AND STOP"). The seeded benchmark sends none, so its traffic is as it was.
  A new challenge, **Lights and sirens** (Edmonton), sends an ambulance up behind the car 45 m
  before a junction without a sign: pull over and stop short of it. New checks in
  `scripts/test_emergency.mjs`. In the seeded V8 and WebKit benchmarks Rules passes all 70 routes in
  each engine, every route exactly as before; see [docs/rules-baseline.md](docs/rules-baseline.md).

- The car turns round where its route makes a U-turn at a dead end (`static/js/sim/turnaround.js`).
  It slows and stops where it will turn, 9 m short of the U-turn or 3 m into a shorter street,
  then makes a three-point turn: legs at walking pace on full lock, forward turning left and back
  turning right, each ending short of the kerb (a bumper may reach 0.2 m over it), the end of the
  street, scenery and anything standing still, with more legs where it is tight. Once it faces
  back down the street it drives out, and hands back to the usual planner as soon as the route
  finds it in the lane beyond the U-turn, so the junction it comes out at is given way at as
  usual. It signals left throughout. Before, the car tried to follow the U-turn's line in one
  sweep, which no car can do on a street a few metres wide, stood still, and waited for deadlock
  recovery to creep it round: Toronto `s1-2` routes into Willcocks Common, a 10 m dead end, to
  turn back. Held up by traffic it waits with the turn intact; a turn that cannot move after 15
  legs, or stands still mid-leg for 5 s, is left to deadlock recovery.
  Decision models and LLMs get `nav.turn_round_in_m`, `turnaround` (whether it is under way, the
  leg and legs done), a situation line, two candidates (`stop_to_turn_round` and `turn_around`) and
  a line in the `drive` criterion (its legs back count as driving). Lane manoeuvres that would
  carry the car more than a metre past where it stops to turn round are rejected
  (`passes_turn_round_point`, labelled in AI eyes). New checks in `scripts/test_turnaround.mjs`:
  a 6.4 m dead end, the same facing each compass direction, and one between cars parked along
  both kerbs.

- Reversing is handled as reversing. The shared emergency brake looks behind the car while it
  backs up (and not ahead, which would hold up a leg back with a car just in front), braking in
  reverse pushes forward instead of speeding the car up backwards, and the audit puts backing
  into something down to the car. Turning round in a dead end off a junction ends the audit of
  the left turn the car made there for oncoming traffic: it comes back out as a new approach.

- A car two or more lanes from its route's lane keeps room for one lane change per lane before
  that lane ends, and a change toward the route's lane is always allowed. Before, it kept room for
  one change only, so starting two lanes over it could speed up, move one lane across, find no
  room left for the second, go back and stand still until deadlock recovery crept it over: Ottawa
  `s1-1` starts on Wellington Street two lanes left of its route's lane, 71 m before a right turn.
  A lane change also counts as over once the car is within 0.15 m of the new lane's centre, even
  short of the change's end, so one that stops there offers the next lane over.

- A deadlock event now says what the car was waiting on: how long it had stood still, the
  manoeuvre it last chose, how many candidates each rejection removed, the vehicle ahead, the
  control it was at, how many lanes it was from its route's lane and its next turn.

- In the seeded V8 and WebKit benchmarks Rules passes all 70 routes in each engine, as before,
  with no collision, red-light or stop-sign violation or failure to yield, and now **no deadlock
  override** (before: Toronto 4, Ottawa 3). Ottawa `s1-1` crosses its two lanes and arrives at
  175.4 s (175.3 s with the override). Toronto `s1-2` turns round in two legs and an exit by 54 s,
  then meets traffic at different times: 175.1 → 250.5 s in V8, behind a car that pulled out and
  at a red light, and 180.1 → 180.9 s in WebKit. Lane changes that end once across move three
  other routes by 5 s or more, all sooner (V8 Kitsilano dry `s1-4` and Winnipeg `s1-1`, WebKit
  Edmonton `s1-2`). See [docs/rules-baseline.md](docs/rules-baseline.md).

- Cyclists keep right. Where a street has a parking lane at least 1.5 m wide and nothing is
  parked in it to the end of the block (parking stops short of every corner), a cyclist rides in
  it, 2.6 m right of the traffic lane's centre, past cars queued or slowing at the corner, and
  carries on across the junction. It moves back into the traffic lane 20 m plus 2 s before the
  next parked car (once it is crossing the junction, for one on the next block), before a junction
  where it turns left or the next street has no parking lane, and only when no car in the lane is
  beside it or closing from behind; until then it waits in the parking lane, 6 m behind the parked
  car. It also takes an empty parking lane mid-block when it runs on for 60 m. Before, cyclists
  rode single file in the traffic lane, so a car never had one on its right. A cyclist now stops
  for any part of a body across its way, parked cars and open doors included, along the way it
  will actually ride (it lags the line it steers for), not only for one whose middle is in its
  path, so it no longer rides into the side of a car turning across it. A bicycle moves sideways
  only as it rolls forward; stopped within 6 m of something, the rider puts a foot down and
  shuffles it across, and round toward its way, into free space. In three simulated minutes of
  traffic on each of the twelve maps with three seeds, cyclists spend up to 16 % of their time in
  a parking lane (4.5 % on average), cars and cyclists touched 6 times against 7 before, and
  cyclists stand still 15 % longer, mostly waiting for a gap to move back into the lane.

- Turning right, the driven car yields to a cyclist on its right (a right hook): one clear of its
  lane line, going its way, that would reach the corner before the car could turn across its line
  of travel plus 1.5 s (0.75 s once the car is moving into the turn). It waits 1 m short of that
  line, or carries on once it can no longer stop short of it. A cyclist following the car in its
  lane is not waited for, nor one standing still beside it until it moves off. Traffic cars do the
  same from 50 m out, for a cyclist within 6 m to their right, judging their own time to the corner
  at no more than the 6 m/s they slow to for the turn.
  The audit counts turning across the line of a cyclist that rode on the car's right in the last
  3 s, due there within 2 s, as a failure to yield (`cyclist`), seen or not. Decision models and
  LLMs get `cyclist_on_right` (when the cyclist reaches the corner, how long the car needs, where it
  waits), a situation line, a `stop_for_cyclist` candidate and a motion criterion; manoeuvres past
  the wait point are rejected (`fails_to_yield_to_cyclist`, labelled in AI eyes).

- A traffic car gets into the lane for its next turn when that turn comes just past a short link
  going straight on inside the junction (a street under 20 m long). Before, it looked only at the
  end of the street it was on, so in Kitsilano, where West Broadway meets Yew Street through an
  8.6 m link, a car in the right lane turned left across the driven car turning beside it from the
  left lane (V8 Kitsilano fog `s1-4`, 133 s, once the cyclists above changed the traffic's timing).
  Kitsilano has 14 turns like it from streets with more than one lane.

- In the seeded V8 and WebKit benchmarks Rules passes all 70 routes in each engine, as before,
  with no collision, red-light or stop-sign violation or failure to yield, and the same seven
  deadlock overrides (Toronto 4, Ottawa 3). On Kitsilano `s1-7` in dry, fog and rain the car lets
  a cyclist on its right go by before turning. Across the 70 V8 routes it spends 179 s within
  20 m behind a cyclist, against 339 s before: Kitsilano snow `s1-7` arrives 70 s sooner, no
  longer following a cyclist at walking pace for 164 s. Other drives move both ways as traffic
  parks, pulls out and opens doors in different places; WebKit Edmonton `s1-2` reaches a signal as
  it turns red and arrives 62 s later. See [docs/rules-baseline.md](docs/rules-baseline.md).

- New challenge, **The right hook** (Vancouver, Kitsilano): a right turn off a bikeway from a
  street with the right of way, with a cyclist 15 m ahead in the empty parking lane at 5.5 m/s,
  going straight on past the corner. The car catches it up, and Rules waits about 6 s for it at
  the corner before turning behind it. New checks in `scripts/test_right_hook.mjs`.

- Junctions without a signal have a right of way, for traffic and the driven car alike
  (`static/js/sim/priority.js`). At a two-way stop, once its stop is made, the car gives way to
  traffic on the through road from both sides. Where streets meet with no sign at all, a smaller
  road gives way to a larger one (OpenStreetMap's primary and secondary roads, then tertiary, then
  the rest), and between streets of the same class traffic gives way to the right, as the law has
  it across Canada. The car waits for
  a vehicle with the right of way that would reach the junction before it has crossed it plus
  1.5 s (2 s from a stop), for anything moving across the junction, and for any vehicle due within
  2 s, whoever has the right of way. Before, the car gave way only at stop signs, to crossing
  traffic due within 4.5 s, and drove straight through junctions without a sign; traffic only
  waited for anyone already in such a junction. Across the twelve maps, 1,586 approaches to
  junctions without a sign give way to the right and 395 to a larger road; 970 more have the right
  of way over a smaller road or a stop sign, and 595 approaches at 430 junctions are two-way
  stops. A node where a signal's approach shorter than 20 m starts is part of that signal's
  junction (a junction drawn as several nodes), not a junction of its own. Turning left from the road with the right of way, the car yields to oncoming traffic as
  at a signal or a stop sign.

- Where a building hides a street it gives way to, the car slows so it can stop, then creeps
  forward at 1.5 m/s to look, as far as 0.3 m short of the crossing road's asphalt. It looks along
  each such street as far as traffic at that street's limit, slowed for the weather, covers in the
  time the car needs, within what it can see at all, so fog and darkness shorten the look rather
  than stall the car. Stopped where it looks from, it goes once nothing it can see is coming, even
  if a building still hides part of the street; the car remembers that stop until the next
  junction, so it does not inch forward in fits and starts. A creep that stands still for 12 s
  counts as a stall, and deadlock recovery takes over.

- The audit counts pulling out in front of a vehicle with the right of way, due at the junction
  within 2 s or already in it, as a failure to yield (`through traffic` or `traffic from the
  right`), seen or not, if it was on its way when the car crossed its line (a car that pulls out
  from the curb after that must give way itself). Before, a two-way stop was audited only for left turns across oncoming
  traffic, and a junction without a sign not at all. Decision models and LLMs get
  `intersection.give_way` (whether the way is clear, whom the car waits for, whether buildings hide
  the street and how far it sees, where it stops) and `intersection.right_of_way`, a situation
  line, two new candidates (`creep_to_look` and `wait_to_give_way`) and a motion criterion that
  allows holding still while giving way. Manoeuvres that would pass the point where the car must
  stop are rejected (`fails_to_yield`, or `enters_unseen_junction`, labelled in AI eyes).

- A junction without a sign that asks nothing of the car (it has the right of way, or nothing it
  gives way to is coming and it can see) no longer hides the control after it, in sensing or the
  audit: a signal or stop sign just beyond is the one the car slows for, and crossing it is
  audited. Traffic giving way at such a junction counts any vehicle moving faster than 0.2 m/s,
  not only above 1 m/s.

- New challenge, **The blind corner** (Vancouver, Mount Pleasant): a two-way stop where a corner
  building hides the through road from the line. Once the car has made its stop, a car comes from
  the right, out of sight, and another from the left. New checks in `scripts/test_give_way.mjs`.

- The shared emergency brake keeps steering along the manoeuvre the car was following (a lane
  manoeuvre or `hard_brake`), as the `hard_brake` manoeuvre itself does. Before, it held the steering wheel where it was, so braking partway
  round a bend, or through the jog where a route moves to another lane inside a junction, carried
  the car on round it toward what it was braking for. In WebKit, the changes above put a car
  waiting to turn left in Toronto (The Annex) beside such a jog as the car went through it
  (`s1-1`, 115.5 s): the brake fired for it with the car heading 25° off its lane, and the held
  wheel steered the car into it.

- A traffic car that changes lanes keeps its new lane on the streets ahead. Before, the lanes it
  had already planned for them stayed as they were, so a car that had moved to the right lane
  went back to the left one where its street joined the next, swinging 19° across the junction
  into whoever was beside it. In WebKit Kitsilano dry `s1-6`, leaving the signal at West Broadway
  and Larch Street side by side with the driven car, `car_10` did so into it.

- In the seeded V8 and WebKit benchmarks Rules passes all 70 routes in each engine, as before,
  with no collision, red-light or stop-sign violation or failure to yield, and the same seven
  deadlock overrides (Toronto 4, Ottawa 3). Drives slow where junctions without a sign are
  common, from looking at blind ones and giving way: Montréal 25.6 → 17.55 km/h (both engines),
  Winnipeg 36.65 → 33.65, Edmonton 31.15 → 28.5, Saskatoon 29.85 → 26.15 and Québec City
  28.2 → 26.55 (V8); Kitsilano moves
  by at most 0.5 km/h. Traffic giving way shifts other drives both ways: Kitsilano dry `s1-8` and
  fog `s1-4` arrive 36 s and 41 s sooner. The reruns use Node v24.19.0 / V8 and native WebKit on
  macOS 27.0.1. See [docs/rules-baseline.md](docs/rules-baseline.md).

- All-way stops have a turn order, for traffic and the driven car alike. Vehicles go in the order
  they stopped at their lines: a vehicle joins the order when it stops within 6 m of its line (or
  up to 6 m past it, after an overshoot). Two that stop within 1 s of each other go right before
  left, the one on the right first; from opposite sides a left turn (or U-turn) waits for the
  other. From opposite sides two vehicles that are not turning left go together, and so do two
  opposing left turns. A vehicle that has set off on its turn keeps the right of way until it is
  6 m past the junction's centre, so nobody it conflicts with sets off while it is crossing. If
  everyone waits for someone (four cars stopping together, each with one on its right), the first
  to stop goes. Before, traffic at an all-way stop went once nobody was crossing the junction, and
  the driven car ignored cross traffic standing still, so two cars that stopped together pulled out
  together. In three minutes of Toronto (The Annex) traffic alone, 120 cars, crossing cars were
  inside an all-way junction moving at the same time on 49 ticks before and on none after. The
  bundled maps have 270 all-way approaches at 111 junctions, most in Toronto (36 junctions), Ottawa
  (23), Mount Pleasant (13), Calgary (11) and Halifax (9). The driven car counts only vehicles it
  can see; the audit counts crossing the line out of turn as a failure to yield, seen or not.
  Without a route, the driver's turn indicator supplies the intended turn, so an opposing car
  waits for a manual left turn that stopped first.
  Decision models and LLMs get `intersection.priority` (whether the car has stopped at the line,
  whether it is its turn, whom it waits for and who goes first) and a situation line, the motion
  criteria allow holding still while it is not the car's turn, and manoeuvres that cross the line
  then are rejected (`fails_to_yield`). In both seeded V8 and WebKit benchmarks Rules passes
  all 70 routes (70 before in each engine): Kitsilano passes 48 of 48 across four weathers,
  and the city smoke suites 22 of 22.
  The initial implementation timed out on Toronto dry `s1-2` because a retained stop line behind
  the car suppressed deadlock recovery. An incomplete stop now holds the deadlock timer only
  until 3 m past its line; oncoming-traffic waits still hold it. In V8, the route arrives at 176.6 s
  (165.5 s before), with its four deadlock overrides restored; Ottawa's three are unchanged.
  WebKit also retains Toronto's four and Ottawa's three overrides; Toronto `s1-2` arrives at
  164.5 s (176.4 s before). No suite in either engine has a collision, red-light violation,
  stop-sign violation or failure to yield. The reruns use Node v24.19.0 / V8 and native WebKit
  on macOS 27.0.1. See [docs/rules-baseline.md](docs/rules-baseline.md).

- Turning left (or making a U-turn) at a stop sign, the driven car yields to oncoming traffic as at
  a signal, once its stop is made and it is its turn: it waits short of the oncoming lane for a
  vehicle that would arrive before it could clear, including one pulling away from its own stop.
  The audit counts turning in front of such a vehicle as a failure to yield. Decision models and
  LLMs get `intersection.turn` and `intersection.oncoming` at stop signs too.
  Straight and right departures do not trigger the stop-sign oncoming audit; manual left turns
  and U-turns are audited from the actual turn, including missing or misleading indicators.

- New challenge, **Four-way stop** (Toronto, The Annex): straight on through an all-way stop as a
  hesitant driver from the right stops first, a second car queues behind it and reaches the line
  only after the car has stopped, and an oncoming car arrives to turn left. New checks in
  `scripts/test_all_way_stop.mjs`.

- The driven car turns right on red. It is legal across Canada after a full stop, except on the
  island of Montréal, so it is allowed on every bundled map but Le Plateau (a map counts as on the
  island when its centre lies inside a coarse outline of it; `MapData.rightOnRed`). At a red light
  where its route turns right, from the curb lane, the car stops fully at the line (0.7 s within
  6 m of it, as at a stop sign), then turns once nothing it must yield to is in the way: traffic
  from the left that would reach the junction before the car's rear has passed its centre plus
  2 s (about 6 s from a stop), anything moving across the junction, a pedestrian on a crosswalk
  ahead or waiting at one whose walk signal comes on within 4 s, and a view along the street to
  its left that falls short of where that traffic would come from, up to the 80 m it can see in
  clear daylight (it looks for that traffic that far, not only within the 60 m other traffic is
  listed for). So fog, rain, snow, darkness and a building on the corner (about a third of
  signalled right turns across the maps) leave it waiting for the green: it does not creep forward
  to look. Once moving past the line it carries on. Traffic cars do the same after a full stop from
  the curb lane, accepting a gap 1.5 s longer than at a stop sign. The audit counts crossing a red
  light's line as legal only after a full stop, on a map that allows it, and if the car turns right,
  judged from the street it is on as routes judge their turns: going on past the junction's centre
  (15 m out) other than by a right turn runs the red at once, and a right turn holds once the car
  leaves the junction (30 m out) on the street it turned into or one that street leads on to, so a
  swerve or lane change on the way straight through does not count, nor does a sharp left or a
  U-turn. Otherwise it ran the red, with or without a route. Cutting off a vehicle from the left during the turn fails to
  yield (due at the junction within 2 s, or catching the car within 2 s down the street both are
  in). Decision models and LLMs get `intersection.turn` ("right") and `intersection.right_on_red`
  (`stop_completed`, `clear` and what it waits for), a situation line, and the motion criteria
  allow moving at a red only when both are true; the LLM system prompt says either turning or
  waiting is allowed. New challenge, **Right on red** (Calgary, Beltline): a red light where two
  cars come from the left 20 m apart on their green, going straight on into the street the car
  turns into. In the seeded V8 benchmark Rules reached a red light where its route turns right 20
  times and turned on red 3 times; 9 of the other 17 times it waited because it could not see far
  enough to its left. New checks in `scripts/test_right_on_red.mjs`.

- Turning left at a signal, the driven car now waits for an oncoming car pulling away from its own
  line on the green, and allows for an oncoming vehicle speeding up. Before, a vehicle under 1 m/s
  did not count and every arrival time assumed a steady speed, so in Edmonton `s1-2` (V8) the car
  turned as `car_30`, in view and signalling a right turn into the same street, set off from its
  line, and they collided in the street both turned into. A vehicle accelerating at more than
  0.3 m/s² now counts from 0.05 m/s, and is assumed to keep accelerating (at most 2.5 m/s²) up to
  its street's limit. It also no longer takes the left indicator of a car pulling out of a parking
  spot ahead, facing the junction, for an oncoming left turn. Without this, the changes above
  shifted Kitsilano dry `s1-8` (V8) so that the car turned left in front of `car_p6`, pulling out
  on the far side of the junction, and they collided in the street both turned into. With both
  changes, the seeded WebKit benchmark passes 70 of 70 routes, as before, and V8 70 of 70 (69
  before: Edmonton `s1-2` now passes); no suite has a collision, red light or failure to yield.
  Victoria `s1-1` is 76 s slower in V8, from an existing stall where a building outline reaches
  into the lane. See [docs/rules-baseline.md](docs/rules-baseline.md). Checks in
  `scripts/test_left_turn.mjs`.

- The driven car yields to oncoming traffic when it turns left (or makes a U-turn) at a signal.
  Before, it turned on a green whatever was coming the other way. It turns in front of an
  oncoming vehicle only if it would clear that vehicle's path 1.5 s before the vehicle gets
  there (0.75 s once it is moving through the turn). Otherwise it waits 1.5 m short of the
  innermost oncoming lane: at the line, or inside the junction if it is already in it. It goes
  once the gap is long enough or oncoming traffic stops for the light. It carries on through if
  it can no longer stop short of that lane. Only vehicles it can see count. An oncoming car
  signalling its own left turn from its leftmost lane near the junction, braking to stop short of
  the junction, or travelling the other way along the street the car turns into does not count. Decision models and LLMs get
  `intersection.turn` and `intersection.oncoming`, a situation line and a `stop_for_oncoming`
  candidate; manoeuvres that would cross that lane are rejected (`fails_to_yield_to_oncoming`).
  The audit counts a failure to yield when, past a signal's line, the car's front enters the path
  of an oncoming vehicle due at the junction within 2 s, seen or not. The path is the lanes that
  vehicle is following, so going straight on or turning right never counts. It applies to every
  drive, manual and free drives included, so the coaching score now penalises it. A car more than
  3 m past the line when the light changes clears the junction. Before, every manoeuvre was rejected as running the red, so it braked to a
  stop where it was. Nearer the line it still holds for the red. New challenge, **The unprotected
  left** (Ottawa, Centretown): a left turn on a green as two oncoming cars 20 m apart reach the
  junction. In the seeded WebKit benchmark Kitsilano passes 48 of 48 routes across four weathers
  (47 before; fog `s1-4`, a left turn on a green into an oncoming car, now passes) and the city
  smoke suites 22 of 22, and the four deadlock overrides in Kitsilano snow are gone. See
  [docs/rules-baseline.md](docs/rules-baseline.md). New checks in `scripts/test_left_turn.mjs`.

- Traffic no longer pulls out of a parking spot into the driven car. A car parked close behind
  another could not move off when its gap check passed: the car in front held it still while its
  merge ran out the clock, and it pulled out over three seconds later, with the driven car about
  10 m behind. A car pulling out now checks for a gap on every tick until it is actually moving,
  and with someone coming it goes back to waiting at the curb, indicator on; it stays a pull-out,
  signalling, until it moves, however long the car in front holds it. The driven car also counts
  as arrived when it has stopped on its route, in the route's lane, within 10 m of its destination,
  and every manoeuvre along that lane that would get it closer hits a parked car or static
  scenery; the arrival event names it (`blocked_by`). Traffic in the way, a red light, a parked car
  in another lane or a car off its route does not count. In the seeded WebKit benchmark Kitsilano passes 47 of 48 routes across four
  weathers (46 before) and the city smoke suites 22 of 22 (20 before): Kitsilano rain `s1-2` and
  `s1-5` and Calgary and Halifax `s1-1` pass, and Kitsilano fog `s1-4` newly fails, a left turn
  on a green into a car coming the other way, because Rules does not yield to oncoming traffic at
  a signal. See [docs/rules-baseline.md](docs/rules-baseline.md). New checks in
  `scripts/test_pull_out.mjs`.

- The driven car no longer crashes into lamp, sign and signal posts standing in its lane. On
  two-way streets with more lanes one way than the other (378 directed segments in eleven of the
  twelve maps, among them Belleville Street in Victoria, Bloor Street West, Gladstone Avenue and
  8 Street SW), the lanes sat either side of the mapped centreline but the asphalt was centred on it, so
  the outer lane on the wider side ran past the curb: the car drove over the curb line, counted as
  off-road there, and hit the curbside posts. Each side's asphalt now ends beyond its own lanes
  (map pack v6). The committed packs were upgraded in place by `scripts/migrate_packs.py`, without
  new OSM data, which also moved back 202 signal and 2 stop lines set back from those curbs.
  Separately, posts and trees no longer stand in any lane or on any asphalt: a slip road leaving
  at a shallow angle or a street continuing wider past a junction (Québec City's `sig3`) used to
  put some there. They move outward, a signal pole to the near side of the junction when the far
  side has no room, or are left out (4 of 1,127 signal poles, 27 lamp posts, 13 sign posts, 4
  trees). The deadlock creep now looks ahead first and does not drive into static scenery, and
  rechecks each second while it runs. In the seeded WebKit benchmark, `s1-1` passes in Ottawa,
  Québec City, Toronto and Victoria, Kitsilano passes 46 of 48 routes across four weathers (44
  before) and the city smoke suites 20 of 22 (16 before); Kitsilano rain `s1-2` and `s1-5` and
  Halifax `s1-1` newly fail. See [docs/rules-baseline.md](docs/rules-baseline.md). New checks in
  `scripts/test_scenery_collision.mjs`; `scripts/bench_node.mjs` runs the bench suites under Node.

- The driven car gets into the turn lane early. The router takes the left lane on the block before
  a left turn, so its route line used to slide the car across the lanes inside the junction before
  that block, without a signal or a gap check. That happens at 547 junctions across the twelve
  maps. Now, from 150 m before the route moves across, that lane counts as the route's lane: the car
  signals, changes into it with the gap checks lane changes already use, and holds it while the
  route line moves over (lane laws are measured against where the route was when they were chosen).
  Without a gap it slows and waits, and it must be across before the turn. A slow or stopped car in
  the turn lane within 150 m of the turn is treated as a queue and not passed, and Rules doesn't
  drive past such a queue in the next lane, because the extra speed there gains nothing. Decision
  models and LLMs are told the route moves to that lane for the turn and get a
  `change_*` candidate described as a change "for the turn ahead". Junctions where the lane count
  or layout changes still slide across as before. The public demo's browser router now picks each
  street's lane the way the server does (the left lane before a left turn, otherwise the right), so
  demo drives prepare for turns too; before, it moved into the turn lane only at the turn itself.
  More checks in `scripts/test_lane_change.mjs`.

- The driven car changes lanes. On streets with more than one lane in its direction, a
  `change_left_*` or `change_right_*` manoeuvre is offered to pass a stopped vehicle, cyclist,
  open door, parking car or traffic at least 2.5 m/s slower, and then to return to the route's
  lane. A change needs a gap in the target lane (6 m plus 2 s of closing speed ahead, 6 m plus
  2.5 s behind, nothing alongside), at least 80 m of lane beside the route for a pass, and no stop
  line within 25 m. The car signals and eases across over about 3.5 s (18–50 m), more sharply
  (down to 12 m) when the lane it is leaving is about to end. Manoeuvres that would leave it
  outside its route's lane too close to where that lane ends (a turn, a change in the lanes or the
  destination) are rejected, so without a gap it slows and waits. Stops, hard braking and the
  deadlock creep keep or return to the car's lane instead of steering for the route's. Rules
  counts a change and time outside the route's lane as small costs, and abandons a change under
  way only when finishing it is no longer safe. Decision models and LLMs get a `lanes` block (the
  car's lane, the route's lane, the gaps on either side and `return_within_m`) and a situation line
  when a pass or return is on offer; the LLM system prompt says when to choose one. Bench lane
  keeping is now measured from the centre of the lane the car is in or moving into, and runs
  report `lane_changes`. New check: `scripts/test_lane_change.mjs`.

- Decision models are the second of three driver pillars: **Rules | Decision ▾ | LLM ▾** in the
  HUD (keys `2`, `1`, `3`). A decision model answers typed questions with probabilities, as Jev
  does; besides the built-in Jev, any endpoint that speaks TypeSafe's System One protocol becomes a
  driver `decision:<name>`: OpenRouter's Decisions API (Perplexity Decider, Liquid d1, Microsoft
  Decision 1, Jev and others), llama.cpp 0.6.0+ for local open models, or any compatible server.
  Each gets exactly the state and questions Jev gets. **Connect a model** now has Decision models
  and LLMs tabs. On the Decision tab, a TypeSafe key is saved as `TYPESAFE_API_KEY` and turns Jev
  on without a restart (another Jev version, such as `jev-preview`, becomes its own driver);
  OpenRouter's decision catalog loads without a key, with prices, and its key is the same
  `OPENROUTER_API_KEY` the LLM tab uses, so saving it in either tab enables both. The server checks
  every answer against the offered options; unusable answers, HTTP errors (including OpenRouter's
  402 for exhausted credits), timeouts and an exhausted budget fall back to Rules, and calls that
  happened still count. Cost uses the provider's `usage.cost` when reported, else configured
  prices. Configure by hand in the gitignored `data/decision-endpoints.json` (template:
  `data/decision-endpoints.example.json`). Decision drivers appear in Settings, challenges, replay
  branches, the arena and `/bench`. The built-in `jev` driver still calls TypeSafe directly, so
  saved replays and runs keep their meaning. Tested only against a local mock server, not against
  TypeSafe, OpenRouter or llama.cpp. The pillar buttons now take the full width of the HUD panel,
  with the autopilot switch below them. LLM and decision endpoints share one transport
  (`jev/endpoints.py`): no redirects, one total deadline, key scrubbing and per-endpoint key
  snapshots.

- Bring your own LLM: an endpoint driver that speaks the OpenAI Chat Completions protocol, so it
  should work with OpenAI, OpenRouter, Groq, vLLM, LM Studio, Ollama and others; it has been
  tested only against a local mock server, not a real provider. **LLM** sits next to Rules and Jev
  (key `3`), with a ▾ menu to switch models. **Connect a model** sets one up in the app: pick a
  provider, paste a key, choose from the provider's model list (OpenRouter's includes prices) and
  save. The server writes the key to `.env` (only if it is gitignored and untracked) and the endpoint
  to `data/llm-endpoints.json`, then reloads; the key never returns to the browser, and a saved key is
  never sent to a URL other than its provider's. Or configure several by hand in the gitignored
  `data/llm-endpoints.json` (template: `data/llm-endpoints.example.json`) or one with
  `JEV_FSD_LLM_*` in `.env`; each becomes a selectable driver `llm:<name>` in Settings, challenges,
  replay branches, the arena and `/bench`, labelled ready, unreachable, key rejected or no key.
  Keys and the choice of destination stay on the server (the browser sees only a
  credential-stripped base URL), and the configured key value is scrubbed from responses, traces
  and errors. The model picks among safety-checked candidates only and falls back to Rules (with
  the reason in the HUD and arena timelines) on invalid output, timeouts, HTTP errors or an
  exhausted budget; unusable replies still count their calls, tokens and cost. `timeout_s` is one
  real deadline per decision, covering the TCP connect, any proxy tunnel, the TLS handshake, the
  whole reply and a plain retry when an endpoint rejects structured output; only DNS resolution is
  left to the system resolver.
  Calls share `JEV_FSD_BUDGET_USD` and `JEV_FSD_RPM`; optional per-endpoint prices give costs,
  otherwise tokens are reported with an unknown ($0) cost that the budget cannot stop, and
  `rpm: 0` removes the rate limit too. The prompt lives in `static/js/brain/llm-prompt.js`;
  Inspect JSON shows the messages, raw reply and a curl. No new dependencies.

- Graphics artifact fixes. Sun shadows filter without screen-space noise, removing the crawling dot
  pattern inside tree crowns and other partial shadows. Leaf shadows sway with the leaves, leaf
  cards keep their crown shading on both faces, and crown interiors read as shaded foliage instead
  of a dark ball. Leaf textures keep their colour and roughly their coverage at a distance, so far
  trees no longer thin out or darken. Clouds fade detail that is too fine to draw near the horizon, wet-road
  reflections smear smoothly instead of in blocks, and snowflakes are round and size-capped.
- The High preset renders the scene and wet-road reflection with 4x multisampling and
  alpha-to-coverage foliage edges. Frame-time cost has not been measured against a baseline.

- Four new bundled neighbourhoods: Downtown Halifax, Winnipeg's Exchange District, Old Strathcona
  in Edmonton and Downtown & Nutana in Saskatoon. Twelve neighbourhoods across eleven Canadian
  cities, each with its own facade palette and a stylized silhouette (Citadel Hill, a prairie
  glass spire, a river-valley truss bridge, a riverside château and arched bridge).
- Map processing skips roofed streets and raised skywalk footprints, joins roundabouts split
  across several OSM ways, and keeps large roundabout lanes on their mapped carriageway.

- Re-baselined the seeded Rules benchmark on the current code. Kitsilano ran in dry, fog,
  rain and snow, and seven other cities ran smoke suites. The new committed run is
  `data/runs/20261014-091959-rules.json`. In the eight seeded dry suites tested in WebKit,
  `bbc9012` and `62fe050` produced identical summaries and per-route results, excluding wall
  time. On `62fe050`, Kitsilano dry scored 11/12 in WebKit and 10/12 in Node 22.23.2 (V8); the
  numerical cause was not traced. See [docs/rules-baseline.md](docs/rules-baseline.md).

- CI runs every check on each pull request: Python tests, all Node checks, Jev fixture drift,
  offline Jev requests, and the `/tests`, renderer and arena suites in headless Chromium
  (`scripts/test_browser_pages.py`). The Pages demo builds only after they pass.
- Fixed the renderer assertions, which crashed after the cloud deck was added because the
  render-loop test double had no sky.

- Procedural, drifting cloud deck in the sky, lit from the sun's side with a silver rim near the
  sun. Coverage follows the weather (scattered when dry, overcast in rain and snow, hidden in fog);
  clouds take the sun's colour at dusk and the city's glow at night, and appear in reflections.
- Colour-grade pass on High and Ultra: contrast, saturation, a time-of-day tint, soft vignette and
  dithering that removes sky banding.
- Cinematic camera (`C`): automatic cuts between roadside, bumper, aerial, lead and side-profile shots.
- Photo mode (`O` or **Photo mode**): pause the world, hide the HUD, choose a camera, adjust exposure,
  contrast, saturation, vignette and time of day, and save the frame as a PNG.
- README rewritten as a friendlier introduction and quick-start guide.

- Replay playback follows recorded timestamps, preserves its position when paused,
  catches up after slow frames and restarts from the beginning after reaching the end.
- Held driving keys clear when focus enters forms or dialogs, or the tab becomes hidden;
  editable fields and focused controls retain their keyboard behaviour.
- Drive reports and history remain usable when the browser blocks access to local storage.

- Comment cleanup across simulation, brain and render modules: shorter headers, removed
  redundant labels, fixed a stale snow grip note, dropped a dead candidate stub and unused
  NPC stop-line local. Normalized Python section banners and aligned the stdlib User-Agent
  with 0.2.0. Tightened CSP after vendoring Three.js; fixed Node static-collision imports so
  the document stub runs before `common.js`. README and docs test counts match the current suite;
  `pyproject.toml` points at this project's docs and demo.

- Saved agent evaluations with browser history, v1/v2 JSON import, selectable baseline drivers
  and deltas restricted to matching experiment conditions. Stopped and ambiguous attempts are excluded.
- Arena incident timelines with the most recent recorded decision, observed state, selected
  manoeuvre, candidate rejection reasons, emergency brakes, fallbacks and termination events.
- Two new deterministic challenges: a car merging from parking and a person emerging from
  behind a mapped building. Suite version 2; Rain check version 2 fixes its initial pedestrian hold.

- Drive Lab welcome screen with scenic drives, AI demonstrations and six fixed driving challenges.
- Geometric perception overlay with visibility, hidden-object inspection and candidate rejection reasons.
- Recorded drive checkpoints with interpolated playback, incident seeking, manual takeovers,
  driver changes and revalidated alternate manoeuvres. Replay branches and modified challenges are labelled.
- Shareable PNG score cards, reproducible challenge links and manual-arrival reports.
- Extensible agent registry, cautious starter agent, safety-checked adapter loading and a local
  evaluation arena with versioned JSON exports.
- Static GitHub Pages demo with all eight bundled maps and browser-side routing; no server or key required.
- Quieter default telemetry, distinct city facade palettes and decorative city silhouettes.
- Shorter README, new demo media and guides for replay, adapters and Pages deployment.

- Movable 360° camera follows the selected vehicle with mouse/touch orbit, wheel/pinch zoom,
  camera buttons, keyboard rotation and recentering. Existing fixed camera views remain available.

- Six selectable vehicle models and paint colours, with distinct proportions, detailed wheels,
  glazing, mirrors, lighting and trim. Driven vehicle dimensions and handling feed physics,
  stopping distances, traffic gaps, collision checks and cameras.
- Tree trunks, signposts, signal poles, lamps, porches and hedges share scenery placement with
  collision geometry; collision feedback identifies the struck object.

- Eight bundled neighbourhoods across seven Canadian cities, including Mount Pleasant, Calgary
  Beltline, Ottawa Centretown and Québec City Saint-Roch. Searchable, filterable world explorer
  with loading states, retries and preserved keyboard focus.
- Mapped buildings block the driven car and candidate predictions with swept footprint checks.
  Route-aware stop memory fixes indefinite waits when the front bumper reaches a stop line
  before the rear axle reaches the controlled segment; off-route driving retains lane auditing.
- Darkness limits forward and peripheral sensing and feeds speed planning. Fixed, real-time
  and accelerated daylight clocks; traffic density, repeatable world seeds and visible pause.
- Bundled Three.js runtime removes CDN startup dependency. A larger local-server request queue
  handles cold asset bursts, and startup failures show an actionable retry instead of an endless spinner.

- Redesigned trip and drive-coach cards, central driving instruments, a live decision summary,
  Settings and keyboard help. Manual drivers now receive turn-by-turn route guidance.
- Scrollable HUD columns and a narrow-screen inspector entry point; keyboard-accessible brain
  buttons, accurate fallback/stop labels, reduced-motion support and opaque instruments.
  HUD text refreshes at most 10 times per second and skips unchanged DOM writes.

- Bundled city selection for Vancouver, Victoria, Toronto and Montréal, with reachable suggested
  drives from the current pose and selected-city routing, benchmarks and replay.
- Live drive scoring for manual and autopilot drives, with category breakdowns, grades, coaching,
  event timelines, JSON export and local history. Waiting and pauses carry no penalty.
- Instanced street-name and speed-limit signs, optional procedural driving audio, indicators,
  a horn, speed warnings, hood-view rain/wipers and optional camera motion.
- Visual interpolation and speed-sensitive keyboard steering. Distance-based scenery detail and
  lighter high-quality GPU budgets; stable ground depth, synchronized shadows and a fix for wet
  reflection texture feedback loops. Measured rendering comparisons are documented separately.

- Building footprints occlude the ego's observations, predictions, and emergency brake. Fog,
  rain, and snow shorten sensing range; signal phases outside sight are unknown. Speed planning
  and candidate filtering use visible stopping room, including blind bends.
- Traffic can reserve a vacant curb bay and park at low speed. Parked cars open animated
  street-side doors with matching collision shapes; traffic reacts to the panels.
- Pull-outs leave more room for approaching traffic. NPC path recovery preserves the moving
  body's position and velocity.
- Jev weighs progress, clearance, comfort, roadside activity, and driving style instead of being
  directed to copy the Rules target-speed preference. Mid-block crossings distinguish approach,
  hold, and clearing the car's path. Candidates report comfort and clearance estimates.
- Eleven committed decision cases are generated through the actual driver pipeline. The snapshot
  checker validates requests offline and checks model expectations when a key is available.
- Live Jev behavior remains unverified; historical benchmark numbers describe the earlier world.

- Road test mode in the Lab: a **Road tests** section in the library beside the challenges, with a
  Class 5-style test in Kitsilano and a G2-style test in Toronto's Annex (`lab/road-tests.js`). Each
  is one longer drive on a fixed, seeded route through stop signs, a school zone, signalled left
  turns, a lane change on an arterial and residential streets, with light traffic and people out on
  foot, ending in a parallel park between parked cars. The examiner gives directions in the HUD
  before each manoeuvre and marks the drive on an examiner's sheet (`lab/examiner.js`): any failure
  of the shared challenge verdict (`challengeFailures`), school zone speeding, driving on the wrong
  side or a reset fails outright; minor errors (a turn or lane change without a signal, a turn too
  fast or wide, a stop past the line, a lane change into a small gap, drifting, hesitating, brief
  speeding, harsh braking, following closely, a parking attempt that needs correcting) are one
  demerit each, a repeated one at most three times, with more than ten a fail. Remarks are grouped
  by category, with the report's rewind links. Any driver can take a test; only an unchanged,
  unreplayed manual attempt is stored, by test id and version, with its best result. The arena can
  include road tests (opt-in). Existing challenges and the seeded benchmark are unchanged.
- Tailgaters in free drives (`?tailgaters=0` takes them off): the first hazard behind the car. Now
  and then, from its own random stream, an ordinary car that has come up behind the driven car in
  its lane closes up to about half a second and holds it, edging in and out, drifting left to look
  past and flashing its headlights. It reacts to the car's brake lights late but then brakes for
  real: it follows a gentle stop, and a hard one can leave it no room, a rear-end on the follower.
  Sensing reports `tailgater`; tailgated, the car leaves twice its usual gap ahead, stops at lines
  more gently, and has the new `let_tailgater_pass` (move right where another lane goes its way) and
  `ease_off_for_tailgater` candidates, while the `brakes_hard_with_tailgater` rejection keeps out
  braking harder than what is ahead requires. Braking harder than 4 m/s² with a tailgater close
  behind, well beyond what anything ahead called for, counts as `brake_checks` and fails a Lab drive,
  reported only once a tailgater has followed the car. The HUD says TAILGATER · LEAVE MORE ROOM AHEAD
  (or MOVE RIGHT AND LET THEM BY).
- New Lab challenge, **On your bumper** (seed 56042): William Avenue in Winnipeg's Exchange District,
  two lanes each way, with a tailgater in your lane, an empty lane on the right and a light ahead
  that turns amber.

- Black ice in free drives while it snows (`?ice=0` takes it off). Near freezing (snow at any hour;
  and, on a clock with a date from November to March, freezing fog, or rain or a clear frosty night
  late at night and early in the morning; free drives keep the sky's late-September sun, so only
  snow brings it there), thin, nearly invisible
  patches of ice lie on the road: on bridge decks and overpasses, from a new `bridges` layer beside
  each pack (`jev/osm/bridges.py`; the street packs are unchanged), and on stretches in the shade of
  tall buildings, placed from their own random stream. On a patch the tyres have about a tenth of
  their grip: the shared car model now takes the grip under each axle from a per-position hook
  (`ROAD.gripAt`), so the driven car, traffic, cyclists and every candidate's forward sim slide
  alike; streetcars do not. With no ice the hook is null and vehicles step exactly as before. The
  car eases off to 40 km/h on bridges in icy conditions ("bridges freeze first"), sees a patch late
  (about 20 m by day, 40 m as a sheen in its headlights at night), slows on the dry road to the speed
  it can cross it at (about 28 km/h), and crosses steadily. AI drivers see `black_ice` and
  `ice_caution`, with the new `slow_for_ice` candidate and the `crosses_ice_too_fast` and
  `brakes_on_ice` rejections. Going onto a patch more than 10 km/h too fast, or braking,
  accelerating or skidding on one, counts as `ice_overspeed` and fails a Lab drive, reported only
  once the car has come near black ice. Patches are drawn as a feathered, glossy glaze that catches
  headlights and a low sun, and the HUD warns of them and of icy bridges.
- New Lab challenge, **Bridges freeze first** (seed 55042): northbound over Saskatoon's Traffic
  Bridge at dawn after a frosty night, with black ice on the deck and a queue for the roundabout
  just past it.

- Snowbanks in free drives while it snows (`?snowbanks=0` takes them off). From their own random
  stream, banks line every kerb after a snowfall, white and lumpy with grit on the street side,
  piled higher at the corners where the plows turn, with a cut at each corner's crosswalk. On
  two-way residential blocks with parking at both kerbs, the banks push the parked cars out and
  leave room for one moving car at a time: the driven car and traffic move over toward the middle
  and take turns, whoever is already in the narrow stretch (or too close to stop) going first, then
  whoever got to their end first, and the other waits at its end. A high corner pile hides a person
  waiting to cross and a car or cyclist coming out of the side street, so the car creeps up to the
  corner and, giving way, creeps up to look as past a building. Sensing reports `snowbank`
  (`narrowing` and `corner`), with the new `wait_for_oncoming_narrowing` candidate and the
  `enters_narrowing_out_of_turn` rejection. Going in while a car the driver could see coming the
  other way had the way counts as `snowbank_conflicts` and fails a Lab drive, reported only once
  the car has come up to a narrowing. The HUD says whose turn it is, and when a bank hides a corner.
- New Lab challenge, **One car at a time** (seed 54042): Avenue Laval in Montréal's Plateau in
  falling snow, a car already coming through the narrow stretch, and someone hidden behind the pile
  at the corner beyond.

## 0.2.0

A large realism and graphics update. The Rules benchmark (seed 1) still passes 12 of 12 drives in
dry, rain, fog, and snow.

### Graphics
- Time of day with the sun's real path over Vancouver, a dawn and dusk sky, stars, and a moon.
- Ambient occlusion, bloom, and antialiasing, with low, high, and ultra quality settings.
- After dark: street lights with light pools, headlights (real beams on the driven car), tail
  lights, and lit windows. Wet roads mirror the street.
- New trees (leafy crowns that sway and cast dappled shadows), rounder cars with better lights,
  jointed pedestrians and helmeted cyclists, porches, chimneys and hedges, raised curbs, and
  pedestrian signal heads. A hood camera.
- The North Shore mountains, English Bay, downtown, Stanley Park, and the city around the map.

### Simulation
- Signal timing plans from approach speeds (ITE yellow, clearance all-red, walk and flashing hand).
- Drivers with individual temperaments; traffic waits for a gap at two-way stops and backs off from
  nose-to-nose standoffs. Parked cars sometimes pull out.
- Pedestrians sometimes cross mid-block, react to cars that will not stop, and walk at different
  speeds; fewer are out at night.
- Power-limited acceleration, drag, and rolling resistance in the car model.
- The planner anticipates lower speed limits, approaches stops at the target speed, and no longer
  treats a passing oncoming car as the car ahead.

### Fixed
- Traffic could pull out of a two-way stop in front of oncoming cars.
- Two cars could wait for each other indefinitely.
- The chase camera could jump when frames were advanced by hand in headless runs.

### Project
- New Rules baseline run, a new README, and 11 new browser tests.

## 0.1.0

First release: the simulator, the Jev and Rules drivers, the decision panel, and the benchmark.
