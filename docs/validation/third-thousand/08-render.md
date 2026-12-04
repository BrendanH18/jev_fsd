# Render: cameras, view housekeeping, instruments and scene inspection

The 3D scene gains camera options, guards and tools without changing how any existing frame is drawn in a landscape window. A portrait window now gets a lens wide enough to drive by, the overhead view a finer depth buffer, and a car with no finite pose or a replay seek no longer blanks or sweeps the view. There are two new views (rear window and front wheel), named places and saved framing for the 360° view, and controls for the cinematic director, which now holds still with camera motion reduced. The view can be disposed, drawn at a fixed size, and asked what its preset, shadows and scenery detail come to. The frame readout keeps a history with a summary, CSV, 1% low, jitter and a hitch log, and no longer counts a hidden tab as a hitch. The GPU memory estimate sizes packed and compressed textures correctly and says which part of the scene holds the memory. A scene inspection reports what breaks rendering quietly, and passes on Kitsilano's real scenery. Nothing under `static/js/sim`, `brain`, `bench`, `map` or the router changed, so no seeded benchmark comparison was needed; every change is render-only.

## Cameras

1. A portrait window widens the lens until the view across reaches 50 degrees, up to an 85 degree vertical lens (`fovForAspect`, `render/camera-lens.js`, applied in `SceneView.updateCamera`); at 390x844 the chase view covered under 29 degrees across. Landscape windows and photo mode's chosen lens are unchanged. Validated by: `scripts/test_k3_render_cameras.mjs` (1).
2. The overhead view moves its near plane from 0.3 m to 20 m (`clipPlanes`), which makes the depth buffer over 60 times finer at the road from 130 m up; `depthResolution` gives the figure. Validated by: `scripts/test_k3_render_cameras.mjs` (2).
3. The far view uses a 1 m near plane, and the projection is rebuilt only when the lens or the planes change. Validated by: `scripts/test_k3_render_cameras.mjs` (3).
4. A car whose position or heading is not a finite number keeps the last good view in every camera mode (`finitePose`), instead of turning the camera matrix to NaN. Validated by: `scripts/test_k3_render_cameras.mjs` (4).
5. An eased camera position that has become NaN snaps back to the car on the next good frame; before, one bad frame left a blank scene until the view was changed. Validated by: `scripts/test_k3_render_cameras.mjs` (5).
6. `SceneView.cameraState()` gives the camera as plain data in sim coordinates: position, look point, heading, pitch, lens, view across, clip planes and the cinematic shot on screen (`describeCamera`, with `fromThree` as the inverse of `toThree`). Validated by: `scripts/test_k3_render_cameras.mjs` (6).
7. `SceneView.toggleCamera(-1)` steps to the previous view, and the list of views is exported as the frozen `CAMERA_MODES`. Validated by: `scripts/test_k3_render_cameras.mjs` (7).
8. A rear view (`setCamera("rear")`, `ViewRigs.rear`) looks back down the road from the top of the back window, higher in a taller vehicle. Validated by: `scripts/test_k3_render_cameras.mjs` (8).
9. A wheel view (`setCamera("wheel")`, `ViewRigs.wheel`) sits low beside the front wheel on the driver's side and moves out for a wider vehicle. Validated by: `scripts/test_k3_render_cameras.mjs` (9).
10. The far view backs off and rises for a vehicle longer than a car, up to a limit, so a bus is all in view; a car's far view is as it was. Validated by: `scripts/test_k3_render_cameras.mjs` (10).
11. `OrbitCamera.nudge(azimuth, elevation)` turns the 360° view by angles in radians for keys or a stick, inside the drag's limits and without coasting. Validated by: `scripts/test_k3_render_cameras.mjs` (11).
12. `OrbitCamera.lookFrom(name)` puts the 360° view at a named place (`ORBIT_VIEWS`: rear, front, left, right, front-quarter, rear-quarter, above) and keeps the zoom. Validated by: `scripts/test_k3_render_cameras.mjs` (12).
13. `OrbitCamera.state()` and `restore(state)` save a 360° framing as plain data and put it back with no glide, bringing out-of-range values inside the limits and ignoring values that are not numbers. Validated by: `scripts/test_k3_render_cameras.mjs` (13).
14. `CinematicCamera.skip()` and `SceneView.nextShot()` cut the cinematic view to its next shot on demand. Validated by: `scripts/test_k3_render_cameras.mjs` (14).
15. `CinematicCamera.info()` reports the shot on screen: its name, place in the sequence, seconds shown and seconds left. Validated by: `scripts/test_k3_render_cameras.mjs` (15).
16. With camera motion reduced, the cinematic shots hold still: the helicopter stops circling, the profile shot stops its dolly and the camera steps with the car instead of easing after it. The setting was ignored in this view before. Validated by: `scripts/test_k3_render_cameras.mjs` (16).
17. `CinematicCamera.setShots(names)` keeps the director to chosen shots in a chosen order, survives the view being chosen again, and `setShots()` restores the full sequence. Validated by: `scripts/test_k3_render_cameras.mjs` (17).
18. The chase camera can sit closer or further back (`view.chaseDistance`, `chaseScale`, 0.6 to 1.8), scaling its height from the aim so a close camera still looks over the car. Validated by: `scripts/test_k3_render_cameras.mjs` (18).
19. The overhead view can turn with the car instead of keeping north up (`view.topHeadingUp`, `ViewRigs.topUp`), following the heading over a moment, or at once with camera motion reduced. Validated by: `scripts/test_k3_render_cameras.mjs` (19).

## The view

20. `SceneView.dispose()` removes the window's resize listener and frees the post-processing and mirror targets, the prefiltered sky, the shadow maps and the renderer; a disposed view neither draws nor resizes. The listener was an anonymous function that could not be removed. Validated by: `scripts/test_k3_render_view.mjs` (1).
21. `SceneView.setViewport(width, height)` draws at a fixed size instead of the window's, and `setViewport()` follows the window again. Validated by: `scripts/test_k3_render_view.mjs` (2).
22. Graphics preset names are read whatever their case and spacing (`qualityName`): `Ultra` used to fall back to High silently. Validated by: `scripts/test_k3_render_view.mjs` (3).
23. `SceneView.shadowReport()` lists each sun cascade's reach, map size, texel size on the ground, cadence, softness, strength and whether it is stale or too faint to draw. Validated by: `scripts/test_k3_render_view.mjs` (4).
24. `SceneView.qualityReport()` says what the preset comes to on this display: pixel ratio, resolution scale, post-processing, ambient occlusion, samples, mirror scale, shadow map, cascades, multi-draw and detail scale. Validated by: `scripts/test_k3_render_view.mjs` (5).
25. `SceneView.setDetailScale(scale)` keeps scenery detailed out to 0.25 to 4 times its usual distance, scaled from the distance as built, and applies to scenery added later. Validated by: `scripts/test_k3_render_view.mjs` (6).
26. `SceneView.lodReport()` counts the scenery chunks showing their near and far meshes this frame. Validated by: `scripts/test_k3_render_view.mjs` (7).
27. A car placed somewhere else (a replay seek, a restart) is cut to at once; the eased camera used to fly across the map for about a second. Validated by: `scripts/test_k3_render_view.mjs` (8).
28. Photo mode's lens is kept between 5 and 120 degrees (`photoLens`); a lens of 180 degrees or more turned the projection inside out. Validated by: `scripts/test_k3_render_view.mjs` (9).
29. `SceneView.worldToScreen(x, y, z)` places a point of the world on screen in CSS pixels, with whether it is in the frame and its distance (`render/screen-space.js`). Validated by: `scripts/test_k3_render_view.mjs` (10).
30. `SceneView.screenToGround(px, py)` gives the ground point under a place on screen in sim coordinates, or null for sky. Validated by: `scripts/test_k3_render_view.mjs` (11).
31. `SceneView.groundFootprint(reach)` gives the four corners of the ground in view, cut off at a reach where the view runs to the horizon, and `footprintArea` its area. Validated by: `scripts/test_k3_render_view.mjs` (12).
32. Dynamic resolution (`?adaptive=1`) doubles the wait before the next step up when a step up had to be undone within ten seconds, up to a limit, so the resolution no longer flips back and forth on a machine at the edge. Validated by: `scripts/test_k3_render_view.mjs` (13).
33. `AdaptiveResolution.snapshot()` reports the scale, the smoothed frame time, the current waits and the latest changes with their times; it is reachable as `view.adaptive`. Validated by: `scripts/test_k3_render_view.mjs` (14).
34. `AdaptiveResolution.dispose()` puts the preset's own pixel ratio back when it had lowered it, and leaves a ratio someone else set alone. Validated by: `scripts/test_k3_render_view.mjs` (15).
35. Dynamic resolution options that cannot work (a step or floor outside 0 to 1, a fast threshold at or above the slow one, waits that are not positive) fall back to the defaults (`adaptiveOptions`); a step of zero used to leave the scale stuck. Validated by: `scripts/test_k3_render_view.mjs` (16).

## Instruments

36. The frame readout (`?stats=1`) remembers its last 120 refreshed windows (`FrameStats.history()`), and is reachable as `view.frameStats`. Validated by: `scripts/test_k3_render_stats.mjs` (1).
37. `FrameStats.summary()` puts a run in one record: mean and lowest frame rate, worst frame, hitches, most draw calls and windows over the draw budget. Validated by: `scripts/test_k3_render_stats.mjs` (2).
38. `FrameStats.toCSV()` exports the history as CSV, with empty cells for numbers the browser does not report. Validated by: `scripts/test_k3_render_stats.mjs` (3).
39. The readout shows the 1% low frame rate (`lowFps`), and each window records it. Validated by: `scripts/test_k3_render_stats.mjs` (4).
40. The readout shows frame-time jitter (`jitter`, the standard deviation), which tells an uneven 50 fps from a smooth one. Validated by: `scripts/test_k3_render_stats.mjs` (5).
41. `FrameStats.hitchesLog()` lists the latest 20 hitches with when each happened and how long it took. Validated by: `scripts/test_k3_render_stats.mjs` (6).
42. A gap of a second or more (a hidden tab) is counted as a pause, not as a hitch or the window's worst frame, and a timestamp that is not a number or runs backwards is ignored. Validated by: `scripts/test_k3_render_stats.mjs` (7).
43. The readout can collect without showing (`visible: false`, `setVisible`), for automated runs that read the numbers. Validated by: `scripts/test_k3_render_stats.mjs` (8).
44. The GPU memory estimate sizes packed texel types as one word a texel (4444, 5551 and 565 as 2 bytes, 5999 and 10F_11F_11F as 4); they were counted a channel at a time. Validated by: `scripts/test_k3_render_stats.mjs` (9).
45. The GPU memory estimate sizes a compressed texture by the data of its mip levels instead of width times height times four. Validated by: `scripts/test_k3_render_stats.mjs` (9).
46. `formatBytes` writes sizes as people do, and the readout switches to gigabytes at 1024 MB. Validated by: `scripts/test_k3_render_stats.mjs` (10).
47. `memoryByRoot(scene)` says which top-level part of the scene holds the memory, counting a shared geometry or texture once, so the rows add up to the estimate. Validated by: `scripts/test_k3_render_stats.mjs` (11).
48. `memoryDiff(before, after)` shows what grew between two estimates and which part grew most, for finding leaks. Validated by: `scripts/test_k3_render_stats.mjs` (12).
49. `sceneCensus(scene)` (`render/scene-census.js`) counts what a scene holds and would draw: objects by kind, visible meshes, shadow casters, transparent meshes, instances, triangles and distinct geometries, materials and textures. Validated by: `scripts/test_k3_render_stats.mjs` (13).
50. `censusDiff(before, after)` shows what a change added to or removed from the scene. Validated by: `scripts/test_k3_render_stats.mjs` (14).
51. `censusByRoot(scene)` ranks the parts of the scene by their triangles. Validated by: `scripts/test_k3_render_stats.mjs` (15).

## Scene inspection

52. `inspectScene(scene)` (`render/scene-inspection.js`) and `SceneView.inspect()` look a scene over and return plain data: issues with a code, a level, the object's path of names and a detail, with counts and a clean verdict. Validated by: `scripts/test_k3_render_inspect.mjs` (1, 8).
53. The inspection reports a world transform that is not finite. Validated by: `scripts/test_k3_render_inspect.mjs` (2).
54. The inspection reports a vertex position that is not finite, for each mesh that draws the geometry. Validated by: `scripts/test_k3_render_inspect.mjs` (3).
55. The inspection reports a shader uniform (number, vector or colour) that is NaN, once a material. Validated by: `scripts/test_k3_render_inspect.mjs` (4).
56. The inspection reports a ground layer out of the coplanar order: one that writes depth, lacks its polygon offset, is not depth-tested or casts a shadow, and a grass base that does not write depth. Validated by: `scripts/test_k3_render_inspect.mjs` (5).
57. The inspection reports geometry that reaches more than 5 cm under the ground. Validated by: `scripts/test_k3_render_inspect.mjs` (6).
58. The inspection reports a number of shadowed directional lights other than three, which silently turns the sun's cascades off. Validated by: `scripts/test_k3_render_inspect.mjs` (7).
59. The inspection reports scenery chunks added with `scene.add` instead of `view.addScenery` (their levels never switch) and chunks that still switch in every pass. Validated by: `scripts/test_k3_render_inspect.mjs` (8).
60. The inspection reports visible draws of nothing: an instanced mesh with no instances, an empty geometry or an empty draw range. Validated by: `scripts/test_k3_render_inspect.mjs` (9).
61. The inspection reports a batch that is full (a warning) and one with more than eight times the room it uses (a note). Validated by: `scripts/test_k3_render_inspect.mjs` (10).
62. Given the GPU's texture size limit, the inspection reports textures over it, once a texture. Validated by: `scripts/test_k3_render_inspect.mjs` (11).
63. The inspection notes meshes that are never culled (other than the sky) and top-level objects without a name, which profiles and memory tables cannot label. Validated by: `scripts/test_k3_render_inspect.mjs` (12).
64. A flood of one fault is counted in full but listed twelve at most, so one bad builder cannot bury the rest of the report. Validated by: `scripts/test_k3_render_inspect.mjs` (13).
65. `formatInspection(report)` prints the report as lines, errors first, with what was left unlisted. Validated by: `scripts/test_k3_render_inspect.mjs` (14).
66. Regression check: inspecting changes nothing it looks at, and Kitsilano's real roads, buildings, parks and street furniture (1028 meshes) inspect with no errors. Building it found that the street-light pools sit at order -10 as transparent overlays rather than ground layers, so the ground-layer rule stops at the markings. Validated by: `scripts/test_k3_render_inspect.mjs` (15, 16).
