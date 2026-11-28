# Render pipeline, batching and performance

Where the browser offers `WEBGL_multi_draw`, trees, parked cars, moving traffic (the driven car included), road layers and building walls now draw through `BatchedMesh` batches with per-object detail and culling, street signs and the outskirts merge their chunks, the wet-road mirror skips what it cannot show and ripples in rain, Ultra keeps MSAA beside a depth prepass for its ambient occlusion, and the bloom folds into the display pass. In the matched Kitsilano profile the dry High frame fell from 1,100 draw calls to 290 and the rainy one from 1,951 to 468, with the same picture; new profiling tools measure and break the frame down. Draw counts and screenshots come from `scripts/render_compare.sh` against `52461513` on Boat (headless Chromium, 1440 × 900, pedestrian pose); see `docs/render-performance.md`.

1. Break a frame's draw calls down by pass (shadow, mirror, main, post) and by the scene object that submitted them, counting only draws the renderer actually submits (`profileDrawCalls`). Validated by: static/tests/render-pipeline-tests.js ("the draw-call breakdown accounts for every draw call") in scripts/test_browser_pages.py --group pages.
2. Place the matched profiling poses (spawn, behind `ped_1`, behind the first moving car) from code instead of by hand (`setProfilePose`). Validated by: scripts/render_compare.sh runs on Boat (pedestrian pose).
3. Report a scene census of meshes, instanced and batched meshes, instances, materials, programs and GPU resources (`profileScene`). Validated by: scripts/render_profile.py records on Boat.
4. Profile any number of servers in headless Chromium with frozen frames, per-case JSON written as it goes, canvas screenshots, the busiest draw sources and a failure on any WebGL or page error (`scripts/render_profile.py`). Validated by: scripts/render_compare.sh runs on Boat.
5. Fail a profile whose case submits more draw calls than a budget (`--fail-above`). Validated by: scripts/render_compare.sh ... --fail-above 300 on Boat.
6. Print each case's draw-call and triangle change against the first server. Validated by: scripts/render_compare.sh output on Boat.
7. Profile on the machine's GPU instead of SwiftShader (`--gpu`), and record the WebGL renderer and multi-draw support with every case. Validated by: scripts/render_profile.py records on Boat.
8. Serve a base commit beside the checkout, each on its own port, for matched before-and-after profiles, stopping both servers' process groups and never holding the check lock (`scripts/render_compare.sh`). Validated by: Boat runs.
9. Show live frame rate, frame time and the whole frame's draw calls and triangles with `?stats=1`. Validated by: scripts/test_500_render-pipeline_stats.mjs.
10. Capture render parity scenes in the multi-draw layout, digesting every batched instance's pose, colour, shape and visibility (`render_parity.mjs --multi-draw`). Validated by: two `capture --only after-midnight --multi-draw` runs compared identical on Boat.
11. Keep the ground layers, which face away from it, out of the wet-road mirror while the main camera and the shadow pass still draw them. Validated by: scripts/test_500_render-pipeline_reflection.mjs; static/tests/render-pipeline-tests.js.
12. Leave out of the mirror every mesh wholly beyond the distance where fog leaves 2% of its colour. Validated by: scripts/test_500_render-pipeline_reflection.mjs.
13. Leave out of the mirror every prop narrower than half one of its texels. Validated by: scripts/test_500_render-pipeline_reflection.mjs.
14. Keep cars' contact shadows and headlamp pools out of the mirror. Validated by: scripts/test_500_render-pipeline_traffic.mjs (contact-shadow batch layers).
15. Keep street lights' ground pools out of the mirror. Validated by: static/tests/render-pipeline-tests.js (no skipped-layer draw in the mirror pass).
16. Ripple the reflections in standing water near the camera with expanding raindrop rings while it rains. Validated by: scripts/test_500_render-pipeline_reflection.mjs; wet High frame without GL errors in static/tests/render-pipeline-tests.js.
17. Keep MSAA and alpha-to-coverage leaf edges on Ultra by reading ambient occlusion from a half-size depth prepass that draws leaves with their swaying shadow-depth material. Validated by: scripts/test_500_render-pipeline_post.mjs; static/tests/render-pipeline-tests.js; Ultra screenshots.
18. Add the half-size composited bloom in the display pass instead of copying it onto the full-size scene target. Validated by: scripts/test_500_render-pipeline_post.mjs; scripts/test_5k_render-world_views.mjs.
19. Leave the driven car's unlit headlamps out of the frame, dropping the daytime headlamp shadow pass (about 90 draws). Validated by: static/tests/render-pipeline-tests.js ("unlit headlamps are left out of the frame").
20. Upload only the signal lamp strengths that change, and nothing when a lamp is set to its current strength. Validated by: scripts/test_500_render-pipeline_coverage.mjs (check 4).
21. Detect `WEBGL_multi_draw` when the view starts and keep the instanced chunk layouts where it is missing. Validated by: scripts/test_500_render-pipeline_batching.mjs; static/tests/render-pipeline-tests.js.
22. Build exact-size `BatchedMesh` batches from shapes with mismatched attributes or indexing, split multi-material shapes by group, and key them by material and 1 km cell. Validated by: scripts/test_500_render-pipeline_batching.mjs.
23. Choose each batched object's detail level by its own distance, with hysteresis, photo-mode detail and hiding that survives level changes (`BatchLOD`). Validated by: scripts/test_500_render-pipeline_batching.mjs.
24. Draw every street tree part in a cell with one multi-draw per material, each tree switching detail on its own and keeping its swaying shadows. Validated by: scripts/test_500_render-pipeline_batching.mjs (placements identical to the chunks).
25. Draw every parked car part in a cell with one multi-draw per material, with a car's four wheels as one instance and pull-outs hidden at every detail level. Validated by: scripts/test_500_render-pipeline_batching.mjs.
26. Fold each road surface's and building material's chunk meshes into one batch, releasing the copied source geometry. Validated by: scripts/test_500_render-pipeline_batching.mjs; static/tests/render-pipeline-tests.js.
27. Draw moving traffic with one multi-draw batch per material for the whole fleet, each part at its animated pose and culled on its own. Validated by: scripts/test_500_render-pipeline_traffic.mjs.
28. Batch every moving car's rear lamps together, carrying each car's brake and light glow in its instance colour. Validated by: scripts/test_500_render-pipeline_traffic.mjs.
29. Draw the driven car's parts through the traffic batches. Validated by: scripts/test_5k_render-actors_adapter.mjs; head screenshots in docs/validation/five-hundred/shots/03-render-pipeline/.
30. Batch moving cars' contact-shadow decals by size in their own render order. Validated by: scripts/test_500_render-pipeline_traffic.mjs.
31. Leave out plates and brightwork on batched cars beyond 150 m, and restore them when the car comes close. Validated by: scripts/test_500_render-pipeline_traffic.mjs.
32. Drop shapes no car has drawn for 120 frames when a traffic batch rebuilds, so batches stay bounded over a long drive. Validated by: scripts/test_500_render-pipeline_traffic.mjs.
33. Draw the outskirts' houses, apartment blocks and towers with one facade material whose window pattern is per instance. Validated by: scripts/test_500_render-pipeline_coverage.mjs (checks 8 and 10); scripts/render_compare.sh breakdown on Boat.
34. Cull the outskirts in 1.5 km chunks instead of 500 m ones. Validated by: scripts/render_compare.sh breakdown (surroundings draws) on Boat.
35. Merge street-sign plate and post chunks into one instanced mesh per atlas page, keeping every plate's transform and label. Validated by: scripts/test_500_render-pipeline_batching.mjs.
36. Describe multi-draw batching, the mirror changes and the Ultra MSAA prepass in the graphics reference and its preset table. Validated by: tests/test_doc_links.py.
37. Explain the parity tool's multi-draw captures in the feature interface guide. Validated by: tests/test_doc_links.py.
38. Record the matched before-and-after profiles and the new profiling tools in the rendering performance notes. Validated by: tests/test_doc_links.py; scripts/render_compare.sh on Boat.
39. Check the live multi-draw batches, mirror layers, Ultra prepass and daytime headlamps in WebGL with no GL errors. Validated by: static/tests/render-pipeline-tests.js in scripts/test_browser_pages.py --group pages.
40. Pin the three signal lens programs, the hidden pedestrian face's discard and the colour lens's lit-only diffuse. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
41. Pin signal glows as additive, depth-free and off screen while unlit. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
42. Pin that an empty signal batch releases its geometry and material and mounts nothing. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
43. Pin a mounted signal batch's lamp colours, strengths and static transform. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
44. Pin that a chunk's distant level casts no shadows and switches at 100 m plus the chunk's radius. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
45. Pin the outskirts' Vancouver geography (Kitsilano, English Bay, False Creek, Stanley Park, the North Shore). Validated by: scripts/test_500_render-pipeline_coverage.mjs.
46. Pin the outskirts' haze strengths for fog, rain, night and day. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
47. Pin that the outskirts build identically every time and keep every building outside the map. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
48. Pin English Bay's water, the towers and Stanley Park for a Vancouver map and their absence elsewhere. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
49. Pin the purple-leaf plums' colour among the green street trees. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
50. Pin the ambient occlusion's 60 to 160 m distance fade and half-size buffers against Three's shader text. Validated by: scripts/test_500_render-pipeline_coverage.mjs.
