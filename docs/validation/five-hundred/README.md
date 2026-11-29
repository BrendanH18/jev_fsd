# Five-hundred-improvement batch

This batch adds 500 improvements in 10 areas of 50 each, weighted toward the top priority, the 3D
scene rendering and HUD rewrite ([ROADMAP R1 to R3](../../../ROADMAP.md#top-priority-3d-scene-rendering--ui-rewrite)).
Each area file numbers its own entries from 1 to 50, and the batch-wide number of an entry is its
area's offset plus its number: entry 7 in the HUD area is number 207. Every entry names the check
that proved it. Before-and-after screenshots for the rendering and UI areas are in [shots](shots/).

| Numbers | Area | Inventory |
|---|---|---|
| 1–50 | Rendering: surfaces and buildings (R1.1, R1.5) | [01-render-surface.md](01-render-surface.md) |
| 51–100 | Rendering: lighting, shadows, sky and weather looks (R1.2, R1.3, R1.4) | [02-render-light.md](02-render-light.md) |
| 101–150 | Rendering: pipeline, batching and performance (R2.1, R2.3) | [03-render-pipeline.md](03-render-pipeline.md) |
| 151–200 | Rendering: vehicles, people, overlays and cameras (R1.6) | [04-render-actors.md](04-render-actors.md) |
| 201–250 | HUD, settings and garage (R3.1, R3.2, R3.3) | [05-hud.md](05-hud.md) |
| 251–300 | Practice, road tests, arena, leaderboard, replay and the demo (Phase 8) | [06-lab-arena.md](06-lab-arena.md) |
| 301–350 | Input, audio, photo mode and accessibility | [07-input-a11y.md](07-input-a11y.md) |
| 351–400 | Simulation and driving brain | [08-sim-brain.md](08-sim-brain.md) |
| 401–450 | Server, model backends, maps and routing | [09-python.md](09-python.md) |
| 451–500 | Benchmark, results, submissions, CI and docs (Phases 7, 9, 10) | [10-tooling.md](10-tooling.md) |

Each area was built in its own worktree by its own agent and checked on its own Boat sandbox.
Every area that touched the simulation, the driving brain, the lab, the benchmark or routing ran
the seeded Rules suites on Kitsilano (seed 1, dry, `bare` and `city`) and all 62 challenge and
road-test drives with Rules and the cautious agent, before and after its change; all matched in
every field except timings and run provenance. The rendering and UI areas compared screenshots
before and after in headless Chromium and ran the browser pages group with no WebGL or page
errors.

## Integration

Merging the ten branches needed these changes on top:

- The wet-road mirror's layer (pipeline) is enabled on each of the three sun shadow cascades
  (lighting), so wet frames keep the shadows of objects the mirror skips.
- Batched parked cars turn their front wheels toward the kerb like the instanced ones, in steps of
  0.04 rad so cars share a few wheel sets per style.
- The Controls and sound section (input) mounts on the Settings sheet's Controls tab (HUD), where the
  sheet would otherwise have moved it into the Agents tab.
- The two new Playwright checks (`scripts/test_500_lab_arena_browser.py` and
  `scripts/test_500_input-a11y_browser.py`) run in CI's browser matrix, and the new Node checks are
  in `scripts/ci_test_times.json`.
- `tests/test_5k_input-a11y_markup.py` is now `tests/test_5k_input_a11y_markup.py`: the hyphen kept
  `unittest discover` from importing it, so CI had never run it.

## Merged comparison

The merged tree (with the review fixes of the first two rounds; the third touched only the app's
vehicle swap and the baseline tooling) was compared with the base commit `52461513` on one xlarge
Boat sandbox under Node 22, each tree with its own server and `PYTHONHASHSEED=0`. Every field
matched except timings and run provenance:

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
pass on the merged tree.

## Render profile

The merged tree was profiled against the base commit `52461513` with
`scripts/render_compare.sh 52461513 --pose pedestrian` on one large Boat sandbox: Kitsilano, seed 1,
afternoon, the camera 12 m behind a pedestrian, 1440×900 headless Chromium on SwiftShader (software
WebGL, so the frame times are not GPU timings). No case logged a WebGL or page error.

| Case | Draw calls, base → merged | Triangles |
|---|---:|---:|
| High, dry | 1,100 → 353 (−68%) | +15% |
| High, rain | 1,951 → 523 (−73%) | +17% |
| High, snow | 1,114 → 397 (−64%) | +30% |
| High, fog | 1,947 → 490 (−75%) | +18% |
| Low, dry | 1,083 → 337 (−69%) | +15% |
| Ultra, dry | 1,104 → 525 (−52%) | +92% |

The pipeline area alone brought High dry to 290. The other rendering areas, built beside it from the
same base, added draws and triangles back (among them the road chunks' utility covers and patches and
the lofted car bodies), so R2.1's under-300 target stays open. Ultra's triangles include its depth prepass, which draws the
opaque scene a second time at half size.
