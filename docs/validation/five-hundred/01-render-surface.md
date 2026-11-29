# Rendering: surfaces and buildings

Ground and building surfaces now carry procedural normal, roughness and occlusion maps (ROADMAP
R1.1). Buildings wear three facade styles per kind from one atlas, with interior-mapped rooms,
per-building night lighting and rooftop, cornice, awning and eave detail (R1.5). Streets gained
lane wear, crack sealing, worn paint, approach lines, drains, lids and patches. Signs are
retroreflective, and the backdrop and city silhouettes are richer and cheaper to draw. Before and
after screenshots are in `shots/01-render-surface/` (before on the left, after on the right).

1. GeoBuilder declares extra per-vertex attributes with defaults, a `use()` state and per-vertex values, and a corrupt value falls back to the default instead of poisoning the buffer. Validated by: scripts/test_500_render-surface_world.mjs (aFacade, aLane and aCurb counts and finiteness).
2. GeoBuilder ribbons take an `attrs(lat)` callback so attributes linear in the lateral offset interpolate exactly across a strip. Validated by: scripts/test_500_render-surface_world.mjs.
3. GeoBuilder gains a shared oriented `box()` primitive (with an optional underside), replacing the buildings module's private copy. Validated by: scripts/test_500_render-surface_world.mjs and scripts/test_5k_render-world_geometry.mjs.
4. GeoBuilder gains a textured `disc()` primitive mapping a texture rectangle onto a ground disc. Validated by: scripts/test_500_render-surface_world.mjs (manhole lids drawn).
5. `normalMapData` builds tileable tangent-space normals (OpenGL convention) from a height field with wrap-around central differences and physical pixel scale. Validated by: scripts/test_500_render-surface_maps.mjs.
6. `packedSurfaceData` and `dataTexture` pack occlusion (red) and roughness (green) into linear, mipmapped, repeating data textures that need no canvas. Validated by: scripts/test_500_render-surface_maps.mjs.
7. Asphalt has normal, roughness and occlusion maps whose raised, polished stones match the pale grains of its colour map. Validated by: scripts/test_500_render-surface_maps.mjs; shots day-road.png and rain-road.png.
8. Sidewalk concrete has a recessed, occluded tooled joint and a broom finish across the walk. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-houses.png.
9. Curbs repeat every 3 m with a darker control joint and pitted-concrete normal and roughness maps. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-road.png.
10. Curb faces are textured and normal-mapped like the curb tops instead of a flat colour. Validated by: scripts/test_500_render-surface_world.mjs.
11. Pitched roofs show shingle courses stepping down the slope, with recessed, shadowed tab slots. Validated by: scripts/test_500_render-surface_maps.mjs and scripts/test_500_render-surface_world.mjs; shot day-houses.png.
12. Flat roofs show 1 m membrane laps and mineral granules. Validated by: scripts/test_500_render-surface_maps.mjs; shot night-north.png.
13. `facadeLayout` describes each style's windows as data, shared by the colour, mask and relief rasterisers. Validated by: scripts/test_500_render-surface_maps.mjs.
14. Houses wear lap siding, cedar shakes with divided lights, or stucco with dark mid-century trim. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-houses.png.
15. Apartment and shop blocks wear painted render, brick with stone sills and lintels, or a glass curtain wall with spandrels and mullions. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-shops.png.
16. All three styles of a kind share one atlas and one draw per chunk, picked per vertex and sampled with `textureGrad`, so the mip level does not jump at tile seams. Validated by: scripts/test_500_render-surface_world.mjs (two facade materials, at most six materials).
17. The facade mask is a data texture with a shop-glass channel, replacing the shader's guess that the bottom quarter of every block tile is a shop. Validated by: scripts/test_500_render-surface_maps.mjs.
18. A facade relief normal map sets glass back in its opening behind raised trim, sills, lintels, floor slabs and the foundation band. Validated by: scripts/test_500_render-surface_maps.mjs (reveal faces into the opening).
19. A 1.2 m detail map per style adds siding boards, shakes, stucco, render grain, running-bond brick with lighter recessed mortar and odd dark bricks, and smooth spandrels to colour, normals and roughness. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-shops.png.
20. Windows show interior-mapped rooms (back wall, side walls, floor and ceiling in parallax) one bay wide and one storey deep, at no geometry cost. Validated by: scripts/test_500_render-surface_world.mjs (shader patch); shots day-shops.png and night-houses.png.
21. The interior ray uses the wall's analytic frame and flattens to the room's average near edge-on, so grazing windows do not flicker. Validated by: scripts/test_500_render-surface_world.mjs (shader patch); shot night-shops.png.
22. Some windows show drawn curtains closing in from both sides. Validated by: scripts/test_500_render-surface_world.mjs (shader patch); shot night-houses.png.
23. Lit windows are seeded in world space by each wall's plane and bay, so neighbouring buildings no longer share a pattern and walls shared by overlapping footprints cannot flicker against each other. Validated by: scripts/test_500_render-surface_world.mjs (shader patch); shots night-houses.png and night-shops.png.
24. Rooms switch on one by one as night deepens instead of all at once. Validated by: scripts/test_500_render-surface_world.mjs (shader patch).
25. A few rooms flicker blue with a television, animated on the shared shader clock. Validated by: scripts/test_500_render-surface_world.mjs (uTime uniform).
26. `facadeStyle` picks styles per building (taller blocks glazed more often) with matching cedar, brick and curtain-wall palettes. Validated by: scripts/test_500_render-surface_world.mjs.
27. Flat roofs sit inside a parapet with an inner face and cap instead of a flat rim at wall height. Validated by: scripts/test_500_render-surface_world.mjs; shot day-shops.png.
28. Flat roofs carry stair penthouses, air handlers and vent stacks, kept inside the footprint and clear of each other. Validated by: scripts/test_500_render-surface_world.mjs (rooftopUnits).
29. Blocks have a projecting cornice, or a slim metal coping on a curtain wall. Validated by: shot day-shops.png.
30. Shop fronts facing a street get awnings, one over each ground-floor shop bay and aligned with the texture's windows. Validated by: scripts/test_500_render-surface_world.mjs (bay phase check); shot day-shops.png.
31. Pitched-roof eaves get soffits and a fascia with its gutter. Validated by: shot day-houses.png.
32. Houses get a downspout at one corner. Validated by: shot day-houses.png.
33. Pitched roofs get a ridge cap. Validated by: shot day-houses.png.
34. The buildings group reports facade style, rooftop unit and awning counts in `userData.counts`. Validated by: scripts/test_500_render-surface_world.mjs.
35. Every lane shows two darker, smoother wheel paths from per-vertex lane coordinates (`laneFrame`, `aLane`), which catch the light first in rain. Validated by: scripts/test_500_render-surface_world.mjs; shot rain-road.png.
36. Crack sealant runs as thin, shiny black bands over a seamless 48 m pattern. Validated by: scripts/test_500_render-surface_maps.mjs; shot day-road.png.
37. Grime gathers in the gutters along each curb (`aCurb`). Validated by: scripts/test_500_render-surface_world.mjs; shot day-road.png.
38. Lane paint wears through in world-space patches, rougher where worn. Validated by: scripts/test_500_render-surface_world.mjs; shot day-road.png.
39. Lane lines turn solid for the last 30 m before a signal's stop line. Validated by: scripts/test_500_render-surface_world.mjs; shot day-road.png.
40. Storm-drain grates sit in the gutters before each corner, clear of the stop line. Validated by: scripts/test_500_render-surface_world.mjs.
41. Manhole lids sit in the lanes, clear of mid-block crosswalks. Validated by: scripts/test_500_render-surface_world.mjs.
42. Some streets have a darker, newer patched utility cut on the patch layer. Validated by: scripts/test_500_render-surface_world.mjs.
43. Stop, yield, crosswalk and school-zone sign faces are retroreflective and brighten after dark. Validated by: scripts/test_500_render-surface_world.mjs.
44. Montréal and Québec City stop signs read ARRÊT, and the legend shrinks to fit any word. Validated by: scripts/test_500_render-surface_maps.mjs and scripts/test_500_render-surface_world.mjs.
45. Street-name and speed plates glow in their printed colours at night through the atlas shader. Validated by: scripts/test_500_render-surface_world.mjs.
46. Street-sign batches skip damaged placements, and `signCount` counts only drawn plates; posts reach nearly to the plate top. Validated by: scripts/test_500_render-surface_world.mjs.
47. A paler second range stands behind the North Shore mountains, and their lit streets climb the lower slopes at night. Validated by: scripts/test_500_render-surface_world.mjs; shot night-north.png.
48. The high slopes catch the warm sunrise and sunset glow, and a missing night level reads as day. Validated by: scripts/test_500_render-surface_world.mjs.
49. City skyline silhouettes merge into one mesh per material, reject a damaged extent and light their windows at night. Validated by: scripts/test_500_render-surface_world.mjs and scripts/test_5k_render-world_geometry.mjs.
50. A regression check runs each new shader hook on Three's standard shader and checks that every chunk it targets was patched (facade, asphalt, patch, paint, sign plates). Validated by: scripts/test_500_render-surface_world.mjs.
