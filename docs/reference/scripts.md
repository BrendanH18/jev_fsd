# Scripts

Every tool in `scripts/`, with what the top of its file says it does. Run a Node tool with
`node scripts/<name> --help` and a Python tool with `uv run scripts/<name> --help` for its options.
The checks (`scripts/test_*.mjs` and `scripts/test_*.py`) are not listed here:
`node scripts/node_checks.mjs --list` names the Node checks, and [development](development.md)
says which check covers which kind of change.

This table is generated. After adding a script or changing its opening comment, refresh it with
`node scripts/script_index.mjs --write`; the `script-index` [repository rule](development.md#repository-rules)
fails the Lint job when it is out of date.

<!-- scripts:start -->
| Script | What it does |
|---|---|
| `scripts/admission_evidence.mjs` | Review saved scenario-admission evidence without starting a simulator or calling a model. |
| `scripts/arena_evidence.mjs` | Describe matched Arena evidence from saved recordings without replaying them or calling a model. |
| `scripts/arena_node.mjs` | Run the drive lab's challenges and road tests under Node against a running local server, with any driver, as the arena does (lab/evaluation.js evaluateChallenge), and record or replay a model run. |
| `scripts/arena_tape.mjs` | Arena replay can use historical partial recordings. |
| `scripts/audit_jev_tokens.mjs` | Summarise provider-reported tokens from saved model tapes without replaying the drives. |
| `scripts/audit_map_evidence.py` | Review turn connectivity and co-located driving features in prepared map bundles. |
| `scripts/audit_transit_layers.mjs` | Inspect transit and rail data offline, using the same street packs as the arena. |
| `scripts/bench_baseline.mjs` | Compare a benchmark run with a saved one under the same conditions (AGENTS.md: after a change to physics, traffic, planner or router, rerun suite seed 1 and compare with the newest committed run in data/runs/). |
| `scripts/bench_history.mjs` | Inspect tracked benchmark reports under the same measured conditions. |
| `scripts/bench_node.mjs` | Run the production bench suite under Node against a running local server: the same suite builder, runner and metrics as /bench, without a browser. |
| `scripts/bench_selection.mjs` | Route selection shared by the benchmark tools: the --min- and --max- ranges on a route's length, signals, stops and turns, the only, skip, limit and start-at selection, and the coverage a selection leaves of the… |
| `scripts/bench_trace.mjs` | Compare two captures from bench_node.mjs --trace. |
| `scripts/bench_trace_profile.mjs` | Profiles how far two traces of the same drive drift apart, by window, signal and measure, so the first step at which they differ can be found without reading both traces. |
| `scripts/boat-check.sh` | Run checks in this worktree's own long-lived Boat sandbox. |
| `scripts/browser_explorer_route_plans.py` | Check a manually planned trip in Chromium against a running local app or built static demo. |
| `scripts/browser_replay.mjs` | Export a read-only street view of an arena replay. |
| `scripts/build_demo.py` | Build a self-contained Rules-only browser demo for GitHub Pages using the standard library. |
| `scripts/build_jev_fixtures.mjs` | node --experimental-default-type=module scripts/build_jev_fixtures.mjs [--check] Only common.js's optional CSRF lookup needs a DOM; generation makes no API calls. |
| `scripts/build_recorded_decisions.py` | Build the public decision summaries from the four published Arena recordings. |
| `scripts/build_results.py` | Build data/results.json and the README's results table from the committed records (ROADMAP 2.7). |
| `scripts/canonical_suite.mjs` | The frozen input definition used by the Node writers and the publication builder. |
| `scripts/changelog.mjs` | Reads CHANGELOG.md and helps keep it current (ROADMAP 5.7: each pull request adds its line, and a release is cut each month). |
| `scripts/check_driver.mjs` | Compare a trusted local driver with the built-in drivers and published model results. |
| `scripts/check_repo.mjs` | Repository rules that AGENTS.md and the contributor docs state but nothing else enforces: the instruction files, test naming and exits, the docs' claims about code, and the CI wiring. |
| `scripts/check_repo_more.mjs` | More repository rules for scripts/check_repo.mjs: how the workflows are wired (read through |
| `scripts/check_report.mjs` | Triage saved Node check reports without rerunning checks or replaying their captured output. |
| `scripts/check_support.mjs` | Shared parts of the tooling checks (scripts/test_k3_tooling-docs_*.mjs): a named-test runner that counts, a throwaway file tree (optionally a git repository), and running a repository CLI and reading its exit status… |
| `scripts/ci_shard.mjs` | Which scripts/test_*.mjs each parallel CI job runs (.github/workflows/demo.yml, ROADMAP 3.7). |
| `scripts/cli_tools.mjs` | Shared parts of the command-line tools in scripts/: option parsing, checks on numbers, lists and modes, bounded JSON reading, input and output path checks, and artifact writes. |
| `scripts/compare_maps.py` | Review changes in prepared map packs and layers without reading OSM or modifying either directory. |
| `scripts/compare_recorded_decisions.mjs` | Compare only the aggregate answers allowed in the public recording summaries. |
| `scripts/compare_repeats.mjs` | Summarise repeated arena recordings without calling a model. |
| `scripts/compare_runs.mjs` | Compare two saved runs offline, drive by drive, on every field except timings and provenance: the before-and-after check a change to physics, traffic, the planner, the router or the benchmark needs (AGENTS.md "Checking… |
| `scripts/demo_doc_links.py` | Check repository-relative links and anchors in Markdown without network access. |
| `scripts/demo_manifest.py` | Inventory, verify or compare a packaged demo without using the source checkout. |
| `scripts/diagnose_route.py` | Explain a manually specified route on a prepared map without starting a server. |
| `scripts/doc_tools.mjs` | Questions about the Markdown docs that come up before an edit: who links to this page or heading, which pages nothing links to, what a page's heading anchors are, and how big the docs are. |
| `scripts/drive_lab_arena.mjs` | A worker thread for scripts/test_drive_lab.mjs: given a challenge's index in CHALLENGES, drives it with Rules and then the cautious agent on one freshly loaded map, as that test's arena loop did, and posts back {… |
| `scripts/drive_lab_maps.mjs` | The bundled maps used by the drive-lab tests and their arena workers. |
| `scripts/driver_comparison.mjs` | Keep published benchmarks comparable to the version and street pack used for the driver check. |
| `scripts/driver_latitude.mjs` | How much is left to the driver (ROADMAP 4.1): for each challenge, count the decisions at which the safety filter leaves the driver a manoeuvre that leads to a failure. |
| `scripts/driver_scaffold.mjs` | Writes a starter agent module for a new driver (the --scaffold option of scripts/check_driver.mjs). |
| `scripts/driver_submission.mjs` | Packs, verifies and publishes an outside driver's submission: a recording with its report. |
| `scripts/fetch_map.py` | Build a prepared street map and its layers from OpenStreetMap data. |
| `scripts/hard_city_report.mjs` | Consolidate the fixed slice's soak artifacts without running or replaying any drives. |
| `scripts/heldout_study.mjs` | Plan the two held-out model runs and read their saved evidence without driving or replaying a route. |
| `scripts/hud_shots.py` | Screenshots of the driving HUD at desktop, tablet and phone widths, downscaled for the docs. |
| `scripts/import_graph.mjs` | The repository's JavaScript import graph, read statically: which module imports which names from which file. |
| `scripts/inspect_run.py` | Query a saved Jev benchmark without starting the simulator. |
| `scripts/inspect_tape.mjs` | Inspect stored decision queues without starting a server or reconstructing a request. |
| `scripts/inventory_check.mjs` | Checks a batch inventory (docs/validation/<batch>/NN-<area>.md) against the format its brief sets: a title, a paragraph, entries numbered from 1 with no gap, each ending Validated by: with checks that exist, a "Check… |
| `scripts/k2_render_world_env.mjs` | Shared setup for the render-world checks (scripts/test_k2_render-world_*.mjs): Three resolved from the vendored copy, a canvas stub for the procedural textures, the bundled packs with every layer, and a helper that… |
| `scripts/k2_sim_brain_fixture.mjs` | The Kitsilano drive the k2 sim-brain checks share (scripts/test_k2_sim-brain_*.mjs): a seeded Rules drive to a goal some 400 m off, with the city's features (city: true) or none, as the 500 batch's inspection check… |
| `scripts/local_recording.mjs` | Local decision tapes use the same request matching and timeout handling as model tapes. |
| `scripts/map_evolution.py` | Frozen inputs and driving impact for the prepared map comparison. |
| `scripts/merge_bench_recordings.mjs` | Reassemble a complete seeded benchmark from disjoint --only runs. |
| `scripts/merge_practice_backups.mjs` | Combine private aggregate progress exports before importing them into the browser. |
| `scripts/merge_recordings.mjs` | Merge arena model recordings made in parts into one (docs/agents.md). |
| `scripts/migrate_packs.py` | Upgrade committed v5 map packs to v6 without new OSM data. |
| `scripts/node_checks.mjs` | Run Node checks locally, in Boat and in the CI shards. |
| `scripts/open_track_flags.py` | Compare open-track prediction flags on the published Jev and Claude Haiku drives. |
| `scripts/parity_js.mjs` | The JavaScript side of the rules that exist in both Python and JavaScript (ROADMAP 3.8): reads tests/fixtures/parity_cases.json and prints what the browser code makes of each case as JSON. tests/test_parity.py runs… |
| `scripts/practice_baselines.mjs` | Look up historical built-in driver references for authored practice drives. |
| `scripts/practice_catalog.mjs` | Offline companion to the Drive Lab's browser library. |
| `scripts/practice_goals_browser.py` | Exercise the practice goal editor in the running Drive Lab. |
| `scripts/practice_portfolio.mjs` | Make a shareable portfolio or rebuild private browser progress from a native drive export. |
| `scripts/practice_review.mjs` | Compare exported manual attempts with one another and with guarded Arena evidence. |
| `scripts/preflight_repeats.mjs` | Prepare the declared model comparison entirely offline. |
| `scripts/progress_helpers.mjs` | Focused city-progress tests use the same bundled map and layers as the offline arena. |
| `scripts/prompt_audit.mjs` | Request-size audit for a benchmark recording/replay or a stream of saved request bodies. |
| `scripts/published_drive_outcomes.py` | Inspect outcome measurements from four historical Arena publications offline. |
| `scripts/recording_artifacts.mjs` | Shared file handling for recorded answers and their offline reports. |
| `scripts/registry_parity.mjs` | Registry migration checks. |
| `scripts/render_actor_test_support.mjs` | Lets a Node check import the render modules: resolves the bare three and three/addons/ imports to the vendored copy under static/vendor/three/, as the browser's import map does. |
| `scripts/render_compare.sh` | Matched before-and-after render profiles: this checkout against a base commit, each with its own server, measured by scripts/render_profile.py. |
| `scripts/render_looks.py` | Screenshot the driving view at a set of times of day and weathers, for before-and-after looks. |
| `scripts/render_parity.mjs` | Scene-graph captures for a renderer refactor (docs/feature-interface.md, "Running the render comparison"). |
| `scripts/render_profile.py` | Matched render profiles against one or more running servers, with screenshots. |
| `scripts/repeat_workspace.mjs` | Inventories the recording and report files beside a pinned Arena repeat plan, and with --verify checks their provenance and coverage. |
| `scripts/replay_evidence.py` | Audit saved replay verdicts against the published results and their tape bytes. |
| `scripts/replay_recovery.py` | Build an offline per-drive recovery plan from weekly replay verdicts and published tapes. |
| `scripts/report_replay_drift.py` | List the published tapes and report replay fidelity for a checkout in scheduled CI. |
| `scripts/rerun_selection.mjs` | Rerun what a saved run failed: bench_node.mjs --only-failed RUN.json and arena_node.mjs --only-failed RUN.json select the routes or drives a report failed, after checking the report was made under the conditions of the… |
| `scripts/review_decision_sequence.mjs` | Inspect timed replay evidence without replaying the simulation or reading model answer queues. |
| `scripts/review_route_trip.py` | Review a trip assembled from saved route diagnostics and compare it with another plan. |
| `scripts/review_trace_incident.mjs` | Inspect observed episodes in one tuned benchmark capture without running the simulation. |
| `scripts/run_manifest.mjs` | Provenance shared by the Node benchmark and arena runners. |
| `scripts/run_summary.mjs` | Markdown summaries of a finished Node benchmark or arena run, for a CI job summary (GITHUB_STEP_SUMMARY) or a pull request comment. |
| `scripts/run_table.mjs` | Print a saved run's per-route table offline, with the /bench page's columns (static/js/bench/columns.js): the route, its verdict and tags, the display scores and every measurement the page shows. |
| `scripts/safe_assert.mjs` | node:assert/strict for Node checks, made safe for the simulation's object graphs. |
| `scripts/scenario_readiness.mjs` | Capture authored setup evidence without starting the simulator or a model. |
| `scripts/script_index.mjs` | Builds the index of the tools in scripts/ (docs/reference/scripts.md): one row per script with what its opening comment or docstring says it does. |
| `scripts/shot.swift` | Offscreen screenshot of a URL with WKWebView (WebGL renders through Metal). |
| `scripts/soak.mjs` | Weekly interaction probe. |
| `scripts/soak_history.mjs` | Compare raw City interaction soak shards without rerunning any routes. |
| `scripts/soak_summary.py` | Summarise the weekly city soak (.github/workflows/soak.yml) from its downloaded artifacts. |
| `scripts/submission_bundle.mjs` | Submission files contain recorded data only. |
| `scripts/suite_artifact_matrix.mjs` | Reviews one saved run report or recording against the suite definition it declares, and lists what disagrees. |
| `scripts/suite_evolution.mjs` | Review numbered suite declarations and saved provenance without rebuilding or driving routes. |
| `scripts/triage.mjs` | The weekly triage (ROADMAP "Every week"): turns the Thursday city soak's summary and the Monday benchmark matrix's reports into a list of items to act on. |
| `scripts/verify_jev.py` | Send saved decision snapshots to the live model and check expectations. |
| `scripts/workflow_tools.mjs` | Reads the GitHub Actions workflows without running them: a small YAML reader for the subset the workflows and dependabot.yml use, the jobs' matrix legs, schedules and pinned actions, and the reports built from them. |
<!-- scripts:end -->
