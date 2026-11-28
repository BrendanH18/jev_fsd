# Vehicles, people, overlays and cameras

The six car styles are now lofted through rounded cross-sections (ROADMAP R1.6) instead of being a side
profile extruded to the car's width: the plan view rounds at the nose and tail, the hood crowns, the
greenhouse wraps so the windshield and rear glass curve across the car, and sedans and coupes have a
recessed trunk lid. Trim, pillars and lamps are placed on the lofted surface, and each body gains shut
lines, wheel-arch liners, a diffuser, a lower intake, a high-mounted stop lamp, side repeaters and
exhaust tips. Pedestrians, bicycles and beacon-carrying vehicles got animation and night detail, the
route and candidate overlays and the perception view read more clearly, and the chase, orbit and
cinematic cameras move more smoothly. Everything is render-only: nothing writes simulation state, and no seeded result can change.
Screenshots (Boat, headless Chromium, before at `52461513` and after) are in
`shots/04-render-actors/` (for example [the coupe from behind](shots/04-render-actors/after-coupe-rear.png)).

1. Loft the lower body of the six car styles through rounded sections along the side profile, with rounded plan-view corners and a crowned hood, replacing the extruded slab (the profile keeps the old bevel's panel thickness everywhere but the sill and arches). Validated by: `scripts/test_500_render-actors_bodies.mjs` ("every garage body is lofted…", "the plan view rounds…") and the `after-coupe-rear`, `after-suv-front` screenshots.
2. Loft the greenhouse the same way so the windshield and rear glass curve across the car. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("the greenhouse wraps…").
3. Make the painted roof a skin lofted a few millimetres over the top of the greenhouse, from the windshield header back. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("the painted roof lies just over the glass…").
4. Lay the A- and C-pillars on the lofted glass and replace the hidden interior B-pillar box with black B-pillars on the side glass. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("…and the pillars on it").
5. Recess the sedan's and coupe's trunk lid between the rear fenders and outline it with shut lines. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("trunk recess, diffuser…").
6. Add a rear diffuser under every bumper, with four strakes on the coupe and two on the others. Validated by: `scripts/test_500_render-actors_bodies.mjs` and the `after-street` screenshot.
7. Line each wheel arch with a dark liner so the arches have depth instead of showing painted underside. Validated by: `scripts/test_500_render-actors_bodies.mjs` and the `after-sedan-side` screenshot.
8. Add a lower front intake to every car and a splitter lip to the coupe. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
9. Draw door shut lines on the flanks: front and rear doors on four-door bodies, one long door on the coupe, a crew cab on the pickup. Validated by: `scripts/test_500_render-actors_bodies.mjs` (shut-line counts) and the `after-sedan-side` screenshot.
10. Place the door handles, belt crease, window seal and coupe side intakes on the leaning panel surface rather than floating off it. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("trim follows the leaning panel…").
11. Keep headlamps, tail lamps and front indicators inside the rounded plan-view corners, and keep the lamps and running lights below the hood line seen from the hood camera. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("from the hood camera the hood hides the car's own headlamps") and the `after-rain-hood` screenshot.
12. Add a high-mounted stop lamp to every style (on the coupe's ducktail) that lights with the brakes. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("lamps: a high-mounted stop lamp…").
13. Add side repeaters on the mirror caps that blink with each side's indicators. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
14. Place the brake glows over each style's own tail lamps instead of a fixed offset. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
15. Give every style exhaust tips: one on the sedan, hatch and pickup, two on the wagon, SUV and coupe. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
16. Draw distant parked cars with the same loft through coarser sections, so a car keeps its silhouette when its detail changes. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("distant parked cars keep…").
17. Index merged car geometry and keep named vertex ranges for each tagged part (`geometry.userData.parts`). Validated by: `scripts/test_500_render-actors_bodies.mjs` (part ranges read throughout) and `scripts/test_5k_render-actors_parts.mjs`.
18. Leave about a third of parked cars with their front wheels turned toward the kerb, seeded by the car. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("about a third of parked cars…").
19. Size an opening door's panel, window and dark opening from its own car's body, so an SUV's door is taller than a coupe's. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("an open door is as tall…") and `scripts/test_5k_render-actors_parts.mjs`.
20. Give the driven car wipers that rest at the windshield base and sweep in rain and snow. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("the driven car's wipers…").
21. Turn a bicycle's crankset, with arms and pedals, with its rider's legs. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("a bicycle's cranks turn…").
22. Fit some bicycles with mudguards and a rear rack, seeded by the bicycle. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
23. Give some pedestrians a toque or a ball cap, seeded by their look, and none under a cyclist's helmet or on a worker. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("pedestrians: headwear…").
24. Give children proportionally larger heads. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
25. Let people standing still sway slightly from foot to foot, each on their own rhythm. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
26. Animate running: above 2.2 m/s a person leans in, bends their elbows and lengthens their stride. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
27. Rest a knocked-down pedestrian on the road surface instead of half under it. Validated by: `scripts/test_500_render-actors_bodies.mjs`.
28. Fade candidate paths from the car toward their ends. Validated by: `scripts/test_500_render-actors_views.mjs` ("candidate paths fade…").
29. Draw direction chevrons along the chosen path. Validated by: `scripts/test_500_render-actors_views.mjs`.
30. Dim the route behind the car, from the route's own progress, read without moving it. Validated by: `scripts/test_500_render-actors_views.mjs` ("the route dims behind the car…").
31. Grow the destination pin with camera distance so it stays readable from a few hundred metres. Validated by: `scripts/test_500_render-actors_views.mjs`.
32. Keep the perception footprint on the car every frame instead of only at its quarter-second samples. Validated by: `scripts/test_500_render-actors_views.mjs` ("the perception footprint follows the car…").
33. Ease the footprint's edge between samples so it glides instead of jumping. Validated by: `scripts/test_500_render-actors_views.mjs`.
34. Outline the footprint's edge with a line that shares its positions. Validated by: `scripts/test_500_render-actors_views.mjs`.
35. Dash the outlines of hidden road users so seen and hidden differ without relying on red and green. Validated by: `scripts/test_500_render-actors_views.mjs`.
36. Reuse the perception outline buffers between updates instead of allocating new geometry four times a second. Validated by: `scripts/test_500_render-actors_views.mjs` and `scripts/test_browser_pages.py --group pages` (renderer tests 228/228).
37. Trail the chase camera along a heading that follows the car's with a short lag, so turns swing the view round behind the car. Validated by: `scripts/test_500_render-actors_views.mjs` ("the chase camera trails…").
38. Pull the chase camera back, raise it and widen its lens slightly with speed. Validated by: `scripts/test_500_render-actors_views.mjs`.
39. Aim the chase camera a little way into the curve the car is driving. Validated by: `scripts/test_500_render-actors_views.mjs`.
40. Keep the chase camera fixed in distance, height, lens and aim when camera motion is reduced, and put it straight behind the car after a seek. Validated by: `scripts/test_500_render-actors_views.mjs` and `scripts/test_5k_render-world_views.mjs`.
41. Glide the 360° camera to the distance a wheel or pinch asks for. Validated by: `scripts/test_500_render-actors_views.mjs` ("the orbit zoom glides…") and `scripts/test_orbit_camera.mjs`.
42. Chase a reversing car from its front in the cinematic bumper and lead shots. Validated by: `scripts/test_500_render-actors_views.mjs` ("cinematic shots follow a reversing car…").
43. Keep the cinematic low shots at a height relative to the vehicle's. Validated by: `scripts/test_500_render-actors_views.mjs`.
44. Add a low hero shot from ahead on a long lens to the end of the cinematic sequence. Validated by: `scripts/test_500_render-actors_views.mjs` and `scripts/test_cinematic_photo.mjs`.
45. Wash the road round emergency vehicles with the colours of their flashing bars. Validated by: `scripts/test_500_render-actors_views.mjs` ("beacons wash the road…").
46. Wash the road round snow plows and collection trucks with their amber and blue beacons. Validated by: `scripts/test_500_render-actors_views.mjs`.
47. Light bus and streetcar cabins after dark so their window bands glow warm. Validated by: `scripts/test_500_render-actors_views.mjs`.
48. Make the reflective bands on cones, barrels and police officers' vests shine at night. Validated by: `scripts/test_500_render-actors_views.mjs`.
49. Cover the loft helpers: outline spans and rows, equal section sizes, tumblehome and plan rounding. Validated by: `scripts/test_500_render-actors_bodies.mjs` ("loft helpers…").
50. Cover the camera rigs never modifying the vehicle and staying finite on invalid input. Validated by: `scripts/test_500_render-actors_views.mjs`.
