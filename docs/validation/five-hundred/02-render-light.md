# Rendering: lighting, shadows, sky and weather looks

The sun now casts three cascaded shadow maps instead of one ±70 m frustum (ROADMAP R1.2). Night streets
are lit per pixel by the nearest street lamps and headlights in the road and other weather surfaces,
replacing the flat additive decals, with halos and beams in mist (R1.3). The clear sky and fog follow
a Rayleigh and Mie scattering model with height-based aerial perspective (R1.4). Weather looks gain
cloud shadows, lit and gusting precipitation, splashes, drifts and wet roofs and lawns. The work is in
`static/js/render/scene.js`, `atmosphere.js`, `citylights.js`, `weather.js`, `weather-particles.js`,
`tire-spray.js` and the new `night-lights.js`, with small hooks in `main.js` and `cars.js`.
`scripts/test_500_render-light_shadows.mjs` and `scripts/test_500_render-light_lamps.mjs` check them
in Node. `static/tests/render-light-tests.js` draws fixture scenes in WebGL from the browser renderer
suite, and the screenshots in `shots/02-render-light/` compare the base commit with this branch.

1. Replace the single ±70 m sun shadow map with three cascades, each pixel taking its shadow from the finest cascade that covers it. Validated by: scripts/test_500_render-light_shadows.mjs; static/tests/render-light-tests.js (near and far cascade fixture).
2. Give the cascades fixed sizes, place them ahead of the car along the camera's view and snap them to whole texels, so shadows neither shimmer as the camera turns nor crawl as the car moves, with overhead views centred on the car. Validated by: scripts/test_500_render-light_shadows.mjs.
3. Blend each cascade into the next across a band at its edge and fade the far cascade out instead of cutting shadows off. Validated by: scripts/test_500_render-light_shadows.mjs; shots/02-render-light/after-night-dry.png.
4. Redraw the near, mid and far cascades every first, second and fourth frame. Validated by: scripts/test_500_render-light_shadows.mjs.
5. Redraw a cascade at once when its centre jumps or the sun turns, while sub-degree clock steps keep the cadence. Validated by: scripts/test_500_render-light_shadows.mjs.
6. Size the cascades per quality preset (Low 1024², High and Ultra 2048²), so Ultra no longer allocates a 4096² map. Validated by: scripts/test_500_render-light_shadows.mjs; scripts/test_5k_render-world_views.mjs.
7. Set each cascade's normal offset and filter width from its texel size so the penumbra is equally soft in every cascade. Validated by: scripts/test_500_render-light_shadows.mjs.
8. Widen and pale sun shadows under cloud. Validated by: scripts/test_500_render-light_shadows.mjs.
9. Skip every shadow pass while the key light is too faint to show a shadow (moonlight behind cloud), still drawing a never-drawn map once and redrawing all cascades when the light returns. Validated by: scripts/test_500_render-light_shadows.mjs.
10. Drift the shadows of a broken fair-weather cloud deck across streets, roofs, lawns and cars with the sky's wind. Validated by: scripts/test_500_render-light_lamps.mjs; scripts/test_500_render-light_shadows.mjs.
11. Colour the clear daytime sky by single scattering of sunlight (Rayleigh and Mie, with Kasten–Young air mass), keeping the tuned horizon-to-zenith brightness. Validated by: scripts/test_500_render-light_shadows.mjs; static/tests/render-light-tests.js (sky fixture); shots/02-render-light/after-dawn-fog.png.
12. Draw the sun as a limb-darkened disk with a narrow aureole where the scattering sky already brightens around it. Validated by: static/tests/render-light-tests.js (sky fixture); shots/02-render-light/after-dawn-fog.png.
13. Show the pink Belt of Venus over the Earth's blue shadow opposite the sun at twilight in clear air. Validated by: scripts/test_500_render-light_shadows.mjs.
14. Add a faint orange city glow low in the clear night sky. Validated by: scripts/test_500_render-light_shadows.mjs; shots/02-render-light/after-night-dry.png.
15. Turn the sky to the fog colour near the horizon, over a band that deepens as the fog thickens. Validated by: scripts/test_500_render-light_shadows.mjs; shots/02-render-light/after-dawn-fog.png.
16. Take the fog colour from the scattering model's horizon so distant streets fade into the sky behind them. Validated by: scripts/test_500_render-light_shadows.mjs.
17. Thin the fog with height in every fogged material, shallower in denser fog, so rooftops rise out of a fog bank. Validated by: static/tests/render-light-tests.js (height fog fixture).
18. Make the fog toward the sun or moon glow with its light in lit materials. Validated by: static/tests/render-light-tests.js (fog glow fixture).
19. Make stars scintillate at their own rates, more near the horizon. Validated by: static/tests/render-light-tests.js (sky shader compiles and draws).
20. Give the moon a soft corona in haze and share one moon direction between the sky and the moonlight. Validated by: scripts/test_500_render-light_shadows.mjs.
21. Sink distant clouds into the horizon haze instead of ending them in sharp cells at the skyline. Validated by: static/tests/render-light-tests.js (sky shader compiles and draws); shots/02-render-light/after-night-dry.png.
22. Give clouds passing the moon on a clear night a silver edge. Validated by: static/tests/render-light-tests.js (sky shader compiles and draws).
23. Add a light ground haze to dry mornings that burns off by mid-morning. Validated by: scripts/test_500_render-light_shadows.mjs.
24. Adapt the exposure over about a second when the light changes, instead of flashing the frame. Validated by: scripts/test_500_render-light_shadows.mjs.
25. Brighten the light thrown up from snow-covered ground. Validated by: scripts/test_500_render-light_shadows.mjs.
26. Light the road, sidewalks, curbs, paint, lawns, roofs, foliage and car paint per pixel from the nearest street lamps through each material's own BRDF, replacing the flat additive pools near the camera. Validated by: scripts/test_500_render-light_lamps.mjs; static/tests/render-light-tests.js (lamp fixture); shots/02-render-light/after-night-rain.png.
27. Shape each lamp's light down and out over the street rather than as an even sphere. Validated by: static/tests/render-light-tests.js (street side brighter than behind).
28. Fade lamps into and out of the per-pixel set with spare slots for outgoing lamps, so lights never pop. Validated by: scripts/test_500_render-light_lamps.mjs.
29. Fade each real point light out before it moves to another lamp, and keep two from sharing one. Validated by: scripts/test_500_render-light_lamps.mjs.
30. Keep a pool decal only for lamps beyond the per-pixel set, fading it in exactly as the per-pixel light fades out. Validated by: scripts/test_500_render-light_lamps.mjs.
31. Snap to the new lamps after a camera jump instead of fading through darkness. Validated by: scripts/test_500_render-light_lamps.mjs.
32. Light the road per pixel from the headlights of the eight road vehicles nearest the camera, the driven car included (dipped and high beam shapes, a grazing-angle floor on the road, dimmed at the edge of range), and stop drawing the flat headlight decals. Validated by: scripts/test_500_render-light_lamps.mjs; static/tests/render-light-tests.js (beam fixture); shots/02-render-light/after-night-dry.png.
33. Give each lamp head a soft halo that widens and brightens in mist, rain and snow and fades near the camera and into fog. Validated by: shots/02-render-light/after-dawn-fog.png; scripts/test_browser_pages.py --group pages.
34. Show the driven car's headlights as faint beams in misty dark air, longer on high beam. Validated by: scripts/test_500_render-light_lamps.mjs.
35. Light rain, snow and tyre spray where a lamp or headlight shines through them, brightest when backlit. Validated by: scripts/test_500_render-light_lamps.mjs; shots/02-render-light/after-night-rain.png.
36. Vary each lamp's colour temperature a little. Validated by: scripts/test_500_render-light_lamps.mjs.
37. Choose lamps from the camera's position in the current frame rather than the previous one. Validated by: scripts/test_browser_pages.py --group pages.
38. Put out the per-pixel lamp light and restore every pool at once in a power cut. Validated by: scripts/test_500_render-light_lamps.mjs.
39. Tint rain, snow, spray and splashes by the light of the sky, so they are dim at night except where lit. Validated by: scripts/test_500_render-light_lamps.mjs; shots/02-render-light/after-night-snow.png.
40. Make raindrops between the eye and the sun glint. Validated by: scripts/test_500_render-light_lamps.mjs.
41. Draw rain and snow counts per quality preset and rebuild them when the preset changes mid-storm. Validated by: scripts/test_500_render-light_lamps.mjs.
42. Let the wind gust slowly, slanting drops and drifting flakes further for a few seconds at a time. Validated by: scripts/test_500_render-light_lamps.mjs.
43. Splash raindrops off the ground around the camera. Validated by: scripts/test_500_render-light_lamps.mjs; shots/02-render-light/after-night-rain.png.
44. Darken and gloss roofs, lawns and foliage in rain as well as paving. Validated by: scripts/test_500_render-light_lamps.mjs.
45. Lay snow on fixed surfaces in drifts and bare patches, thinnest on plowed roads, while moving vehicles keep even snow. Validated by: scripts/test_500_render-light_lamps.mjs; shots/02-render-light/after-night-snow.png.
46. Add `scripts/render_looks.py` to screenshot the driving view at a list of times and weathers against any server for before-and-after comparisons. Validated by: the Boat run that produced shots/02-render-light/.
47. Extract `setSkyUniforms` so the live sky, its reflection probe and the tests share one way of applying an atmosphere. Validated by: scripts/test_500_render-light_shadows.mjs; static/tests/render-light-tests.js.
48. Patch the shadow and fog shader chunks only once, keep scenes without exactly three shadowed directional lights on Three's own shadow path, and fall back to one sun map or plain fog with a warning if a Three update changes those chunks. Validated by: scripts/test_500_render-light_shadows.mjs.
49. Document the sky, aerial perspective, cascades, night lighting, weather looks and the new presets' shadow sizes in the graphics reference. Validated by: tests/test_doc_links.py.
50. Add WebGL fixture checks that draw cascades, lamps, beams, the sky and height fog and require every shader program to link. Validated by: static/tests/render-light-tests.js; scripts/test_browser_pages.py --group pages.
