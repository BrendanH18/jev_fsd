# Second-thousand-improvement batch

This batch adds 1000 improvements in 10 areas of 100 each, again weighted toward the 3D scene
rendering and HUD rewrite ([ROADMAP R1 to R3](../../../ROADMAP.md#top-priority-3d-scene-rendering--ui-rewrite)).
Each area file numbers its own entries from 1 to 100, and the batch-wide number of an entry is its
area's offset plus its number: entry 7 in the HUD area is number 307. Every entry names the check
that proved it. Before-and-after screenshots for the rendering and UI areas are in [shots](shots/).

| Numbers | Area | Inventory |
|---|---|---|
| 1–100 | Rendering: pipeline, batching and performance (R2.1, R2.3) | [01-render-pipeline.md](01-render-pipeline.md) |
| 101–200 | Rendering: roads, buildings, nature, sky and weather looks (R1) | [02-render-world.md](02-render-world.md) |
| 201–300 | Rendering: vehicles, people, feature views, overlays and cameras | [03-render-actors.md](03-render-actors.md) |
| 301–400 | Driving HUD, settings, garage, minimap and notices (R3) | [04-hud-ui.md](04-hud-ui.md) |
| 401–500 | Practice, road tests, arena, leaderboard, replay and the demo (Phase 8) | [05-lab-arena.md](05-lab-arena.md) |
| 501–600 | Input, audio, accessibility and photo mode | [06-input-a11y.md](06-input-a11y.md) |
| 601–700 | Simulation and driving brain: diagnostics, robustness and explainability | [07-sim-brain.md](07-sim-brain.md) |
| 701–800 | Server, model backends, maps and routing | [08-python.md](08-python.md) |
| 801–900 | Benchmark, results, submissions and analysis (Phases 7, 9, 10) | [09-bench-results.md](09-bench-results.md) |
| 901–1000 | Developer tooling, CI, test infrastructure and docs | [10-tooling-docs.md](10-tooling-docs.md) |

Each area was built in its own worktree by its own agent and checked on its own Boat sandbox. Eight
of the ten agents stopped part-way at a usage limit; a second agent finished each of those from the
first one's committed work, checked every inventory entry against the code again and reran the area's
proof on the final tree. Every area that touched the simulation, the driving brain, the lab, the
benchmark or routing ran the seeded Rules suites on Kitsilano (seed 1, dry, `bare` and `city`) and
all 62 challenge and road-test drives with Rules and the cautious agent, before and after its change;
all matched in every field except timings and run provenance. The rendering and UI areas compared
screenshots before and after in headless Chromium and ran their browser groups with no WebGL or page
errors.

## Integration

Merging the ten branches needed these changes on top:

- Bicycles keep the pipeline area's shared shapes and tinted batches and the actor area's looks: the
  six seeded helmet colours batch like the frames (one white material, the colour per instance), and
  the rear lamp, which blinks by swapping its material, keeps its own draw, as the transparent lamp
  pool does. The Node and browser batching checks expect those two parts to draw themselves.
- The outskirts keep the pipeline area's 3 km chunks with the world area's sea shallows.
- `render/rail.js` takes both areas' textures in one import.
- The console examples at the top of five of the simulation area's modules (`brain/introspect.js`,
  `brain/overlay-data.js`, `sim/determinism.js`, `sim/registry-report.js`, `sim/step-profile.js`)
  name the module's path in a variable: the demo build checks every `import()` of a quoted path as a
  real import, comments included, and refused them.
- `scripts/hud_shots.py` imports Playwright when it runs rather than when it loads, so the script
  checks pass where Playwright is not installed.
- The server area's compressed replies go only to requests that carry `Sec-Fetch-Dest` (browsers):
  Node's fetch asks for gzip and then fails to read it from this server, which broke every Node
  benchmark and arena drive until the area's own comparison caught it.
- The fifty new Node checks are in `scripts/ci_test_times.json`, from one Boat run of all of them,
  one at a time.

## Merged comparison

The merged tree was compared with the base commit `c69d21fe` on one xlarge Boat sandbox under Node
22, each tree with its own server and `PYTHONHASHSEED=0`, by `scripts/compare_runs.mjs --check`.
Every field matched except timings and run provenance:

| Suite | Base | Merged | Fields |
|---|---|---|---|
| Kitsilano seed 1, Rules, `bare`, dry | 12/12 | 12/12 | match |
| Kitsilano seed 1, Rules, `city`, dry | 12/12 | 12/12 | match |
| Kitsilano seed 1, Rules, `city`, rain | 12/12 | 12/12 | match |
| Kitsilano seed 1, Rules, `city`, snow | 12/12 | 12/12 | match |
| Kitsilano seed 1, Rules, `city`, fog | 12/12 | 12/12 | match |
| Kitsilano seed 1, Rules, `city`, 23:30 | 12/12 | 12/12 | match |
| All 62 challenge and road-test drives, Rules | 62/62 | 62/62 | match |
| All 62 challenge and road-test drives, cautious agent | 62/62 | 62/62 | match |

`scripts/test_model_recording.mjs` (the stub model tape) and `scripts/build_jev_fixtures.mjs --check`
pass on the merged tree. The server area also showed that its packs and layers are byte-identical to
the base and that 1,200 route requests over all twelve bundled maps return the same routes.

## Merged checks

On the merged tree, on Boat:

- All 1,487 Python tests pass, with Ruff, the offline Jev requests and the results check.

- All fifty `scripts/test_k2_*.mjs` checks pass (49 s one at a time), with the render, feature and
  registry checks the rendering areas named.
- `scripts/test_500_input-a11y_browser.py` passes in full (the input area's 59 new checks, the 44
  earlier ones, forced colours and pseudo-localisation).
- `scripts/test_browser_pages.py --group pages` passes in full: 411 browser tests, 259 renderer
  assertions, HUD road share (the default HUD still leaves at least 75% of a 1440×900 viewport for the
  road), the second-thousand HUD and HUD viewport checks, the garage and the app controls.
- Biome, Ruff, `scripts/import_graph.mjs --check` and `scripts/check_repo.mjs` report nothing.

## Render profile

The merged tree was profiled against the base commit `c69d21fe` with
`scripts/render_compare.sh c69d21fe --pose pedestrian --matrix` on one xlarge Boat sandbox: Kitsilano,
seed 1, afternoon, the camera 12 m behind a pedestrian, 1440×900 headless Chromium on SwiftShader
(software WebGL, so frame times are not GPU timings). Draw calls, base → merged:

| Quality | Dry | Rain | Fog | Snow |
|---|---:|---:|---:|---:|
| Low | 337 → 195 | 377 → 229 | 374 → 227 | 381 → 233 |
| High | 353 → 211 | 523 → 332 | 490 → 323 | 397 → 249 |
| Ultra | 525 → 289 | 699 → 412 | 666 → 404 | 570 → 328 |

The pipeline area alone brought High dry to 194; the new scenery (parks, water, street furniture) and
actor details (lamps, lamp pools, each bicycle's blinking rear lamp) add 17 back, and the frame stays
under R2.1's target of 300. The pipeline area's [render matrix](render-matrix-2026-11-29.json) passed
all 259 renderer assertions in each of the twelve cases with no WebGL error on its own branch.
