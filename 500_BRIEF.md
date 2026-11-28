# Five-hundred batch: worker brief (temporary; the integrator removes this file)

You are one of 10 parallel workers building a batch of exactly 500 improvements to jev_fsd (a driving
test for AI models on real Canadian streets). Each worker owns one area and delivers exactly 50
improvements. An integrator merges all 10 branches into one PR, so stay inside your area.

Read AGENTS.md first and follow it: Boat for all builds, tests, lint and browser runs (never run
them on this machine, a Raspberry Pi shared by all 10 workers); targeted checks with
`scripts/boat-check.sh -- CMD`; the Node gotchas; the feature invariants. Read ROADMAP.md, starting
with its top priority (the 3D scene rendering and UI rewrite, R1 to R3), and skim
docs/validation/five-thousand/ for the format and quality bar of the previous batch. Do not repeat
its entries.

The base commit is `52461513` (main).

## Your area

Your task message names your NN and SLUG. Your row says which files you own and what to focus on.
You may touch other files only where your change needs it, keeping those edits small, because other
workers own them.

| NN | Slug | Area | Owns | Focus |
|---|---|---|---|---|
| 01 | render-surface | Rendering: surfaces and buildings | static/js/render/textures.js, buildings.js, roads.js, signs.js, city-identity.js, backdrop.js, geo.js and their tests | ROADMAP R1.1 (procedural normal and roughness maps for asphalt, sidewalks, curbs, siding, brick, facades, roofs) and R1.5 (window lights seeded per building in world space, 2-3 facade styles, rooftop details, awnings; parallax interior mapping if it fits). Road and marking detail. Keep the ground rendering order rules. |
| 02 | render-light | Rendering: lighting, shadows, sky and weather looks | static/js/render/scene.js, atmosphere.js, citylights.js, weather.js, weather-particles.js, tire-spray.js and their tests | ROADMAP R1.2 (cascaded shadow maps replacing the single ±70 m frustum), R1.3 (analytic night lighting from nearby lamps and headlights in road and building shaders, replacing flat additive decals; subtle beams and halos in rain, fog and night), R1.4 (physical sky with Rayleigh and Mie scattering and aerial perspective). Time-of-day and weather looks. |
| 03 | render-pipeline | Rendering: pipeline, batching and performance | static/js/render/post.js, reflection.js, lod.js, trees.js, surroundings.js, signal-lamps.js, traffic-cars.js, scripts/render_parity.mjs, docs/render-performance.md and render perf tooling | ROADMAP R2.1 (fewer draw calls: instancing scenery, props, parked cars, pedestrians where not yet done; target the dry High profile under 300), R2.3 (fold the remaining post passes, opaque depth prepass so Ultra keeps MSAA and GTAO, layer-cull or shorten the ground reflection so rain stops doubling draw calls; wet-surface raindrop ripples belong here too). Disposal and leak fixes, LOD. Record matched before-and-after profiles per docs/render-performance.md. |
| 04 | render-actors | Rendering: vehicles, people, overlays and cameras | static/js/render/cars.js, people.js, actor-details.js, actor-motion.js, actor-resources.js, overlays.js, perception.js, cinematic-camera.js, orbit-camera.js, feature-views.js and every feature view module in static/js/render/ (bus.js, school-bus.js, emergency.js, ... the per-feature files) | ROADMAP R1.6 (better car silhouettes by lofted sections: curved rear glass, trunk recess, diffuser, wheel-well depth for the six garage cars), actor animation and detail, feature view polish, camera smoothing. Render-only: never write simulation state. After changing the adapter, a view or a shared renderer, compare scene graphs with scripts/render_parity.mjs. |
| 05 | hud | HUD, settings and garage | static/css/app.css, lab.css, static/js/ui/hud.js, panel.js, cockpit.js, readouts.js, preferences.js, map-picker.js, route-request.js, model-setup.js, static/js/render/minimap.js, static/index.html, the UI parts of static/js/main.js and start.js, common.js | ROADMAP R3.1 (one semantic CSS token system across app.css and lab.css; a slim default driving HUD: compact nav card, bottom instrument cluster, minimap, with telemetry, AI eyes, coach and inspector in one collapsible drawer; at least 75% of a 1440x900 viewport left for the road), R3.2 (settings and garage in a tabbed drawer or modal; live vehicle and paint swap without a page reload), R3.3 (docked HUD layout regions instead of `:has()` offsets). The simulation must be untouched. |
| 06 | lab-arena | Practice, road tests, arena, leaderboard, replay and the demo | static/js/lab/ (all of it, including challenges/ metadata but no challenge outcome change), static/js/ui/lab.js, results.js, published-replay.js, drive-report.js, road-test.js, replay-link.js, export.js, static/arena.html, results.html, bench.html, static/css/arena.css, results.css, bench.css, static/js/demo/ (not routing.js), scripts/build_demo.py | ROADMAP Phase 8 (you against the models: your drive beside Rules, Jev and Claude Haiku on the public demo with no key), practice and debrief clarity, examiner sheets, leaderboard filters and sorting, replay controls, gallery robustness, IndexedDB history robustness, exports, keyless demo robustness. No new challenges and no change to any challenge outcome. The arena storage cap must still pass scripts/test_drive_lab.mjs. |
| 07 | input-a11y | Input, audio, photo mode and accessibility | static/js/ui/input.js, touch.js, gamepad.js, drive-audio.js, photo-mode.js, orbit-controls.js, explorer.js, static/css/a11y.css, ARIA attributes and keyboard handling across static/*.html (attribute-level edits only in files other workers own) | Analog input invariants (true == 1, false == 0), new inputs only through addSource, gamepad and touch polish, haptics, remappable keys, keyboard navigation, screen-reader labels and live regions, focus management, reduced motion, colour contrast, mobile layout, audio cues and mixing, photo mode features. |
| 08 | sim-brain | Simulation and driving brain | static/js/sim/ (core modules and feature records), static/js/brain/, static/js/agents/, static/js/map/ and their tests | Robustness guards, invariant checks, clearer errors, decision traces and explainability, small extractions that keep results identical, regression coverage of yielding, following, parking, transit and emergency invariants. Seeded results, Jev fixtures and the stub model tape must not change. Do not change Jev wording or the LLM prompt. |
| 09 | python | Server, model backends, maps and routing | server.py, jev/ (all), scripts/fetch_map.py, scripts/migrate_packs.py, scripts/verify_jev.py, tests/ for those | Request validation, clearer errors, config and setup, model reply validation and limits (mock every provider; no live paid calls), map pipeline robustness and offline map audits (packs and layers byte-identical, no PACK_VERSION bump), routing input validation and parity coverage (every route, lane join and turn decision identical). Provider presets only for the major labs' own APIs, OpenRouter and Groq. |
| 10 | tooling | Benchmark, results, submissions, CI and docs | static/js/bench/, scripts/*.mjs and scripts/*.py tooling not owned above (bench_node, arena_node, inspect_run, run_insights/, build_results, submission and recording scripts, node_checks, ci_shard), .github/workflows/, scripts/boat-check.sh, docs/ (not docs/render-performance.md, not docs/validation/five-hundred/README.md) | ROADMAP Phases 7, 9 and 10: manifest and replay checks, offline reports and matched comparisons, repeat-spread summaries, hard-city-slice reporting, submission bundle validation, check runner robustness, workflow hygiene (pinned SHAs, GitHub-hosted ubuntu-24.04, required gates' needs), docs accuracy against the code. Generated data/results.json and the README block must stay byte-identical. Do not change required check names or scripts/ci_test_times.json. |

## What counts as an improvement

- A real, user- or developer-visible change: a new feature, a visual upgrade, a fix, a new option or
  report, stricter validation with a clear error, a robustness guard, a clearer message, an
  accessibility or UI fix, a doc correction tied to code, a small refactor that removes duplication,
  or a new regression check that pins down existing behaviour that had no test.
- At least 35 of your 50 must change shipped code (not only tests or docs). At most 15 may be
  regression coverage alone.
- Each must be distinct and checked. No filler, no renames for their own sake, no splitting one change
  into many entries. Prefer substantial work: the rendering and HUD areas should land real progress on
  their ROADMAP items, not only small fixes.

## Hard rules

- Seeded results must not change. If you touch anything under static/js/sim, brain, agents, map, lab,
  bench or jev/routing.py, run a before-and-after comparison on Boat in one command: the base tree
  (`git archive 52461513` into its own directory) and your tree, each with its own server (different
  ports), Rules on Kitsilano seed 1 dry, `bare` and `city` (`scripts/bench_node.mjs --features
  bare|city --json out.json`), and `scripts/arena_node.mjs --set all --brain rules|cautious` with its
  JSON output. Compare every field except timings and run provenance. Also run
  `scripts/test_model_recording.mjs` and `scripts/build_jev_fixtures.mjs --check`. Any difference is a
  bug in your change: fix or drop it.
- Rendering and UI areas: render-only. Prove visual changes by running the app in Boat (headless
  Chromium through Playwright, as `scripts/test_browser_pages.py` does) and looking at screenshots you
  take before and after, plus the relevant browser group (`scripts/test_browser_pages.py --group
  pages`, or `--group ui` where it applies) with zero WebGL errors. Copy the screenshots you want to
  keep to `docs/validation/five-hundred/shots/NN-SLUG/` (PNG, keep each under 400 KB, at most 8 per
  area).
- Do not edit these shared files (the integrator does): CHANGELOG.md, ROADMAP.md, AGENTS.md,
  CLAUDE.md, README.md, scripts/ci_test_times.json, docs/validation/five-hundred/README.md,
  data/results.json, data/runs/, data/recordings/, data/suites/, 500_BRIEF.md.
- New test files carry your area slug in the name: `scripts/test_500_SLUG_<topic>.mjs` or
  `tests/test_500_SLUG_<topic>.py`. Keep each Node file under 40 s on Boat and record its measured
  seconds. Node tests: assert only on primitives, end Autopilot tests with `process.exit(0)`, Node 22.
- No new dependencies, tools or services. No live paid model calls (mock providers). No new
  challenges or scenarios. No pack or PACK_VERSION change.
- Lint must pass: `npm run lint` and `uv run --locked ruff check && uv run --locked ruff format
  --check` for what you touched (fix, do not silence).
- Boat budget: the account's daily sandbox starts are shared. Use at most 15 `scripts/boat-check.sh`
  runs; batch many checks into one `-- "cmd1 && cmd2"` run. Do not run `--full` or the plain full
  check. For browser runs and before-and-after comparisons, a run with `JEV_BOAT_TYPE=large` is fine.
  Use your own sandbox (the script makes one per worktree). When done, run
  `scripts/boat-check.sh --done`.
- Do not run tests, servers, builds, lint or browsers on this machine. Reading, editing, git and
  searches only.

## Inventory

Write `docs/validation/five-hundred/NN-SLUG.md`: a `# Title` line, one short paragraph on what the
area changed, then exactly 50 numbered entries `1.` to `50.`, one line each:
`N. <What changed, as a sentence>. Validated by: <test file, command or screenshot>.` The integrator
checks the count with a script, so exactly 50 lines start with a number and a period.

Update the reference docs your changes affect (docs/reference/, docs/graphics notes, etc.) and keep
`tests/test_doc_links.py` passing.

## Delivery

- Work on a branch named `500/NN-SLUG` in your worktree. Commit in logical commits. Do not push and
  do not open a PR.
- Make sure the worktree is clean and everything is committed.
- Final message (the integrator reads only this): branch name, head SHA, entry count, the Boat checks
  you ran with pass/fail, the before-and-after comparison result (or why none was needed), each new
  test file with its measured seconds, the screenshots you kept, any suggested CHANGELOG line (one
  sentence), any ROADMAP item progress to record (which R-items moved, what remains), and anything
  you could not finish.
