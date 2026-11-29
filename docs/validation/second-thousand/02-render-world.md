# Rendering: roads, buildings, nature, sky and weather looks (R1)

The static world gained what the earlier batches left out of the 3D scene. The parks layer is now
drawn: mown lawns with mowing stripes, garden beds, gravel paths with benches, bins and lanterns,
and ponds and rivers in a shared moving water material that the sea around Vancouver uses too.
Streets carry hydrants, utility poles with sagging overhead wires and, on the arterials, mailboxes,
bins, bike racks, planters, newspaper boxes and pay stations; bridges have parapets, railings and
expansion joints. The road shader adds concrete gutter pans, oil drips, a surface age per street,
ponding gutters and snow worn into tyre tracks; sidewalks, curbs and crosswalks gain slab tints,
stains, puddles, tactile plates and dropped kerbs. Buildings gain balconies, shop signs, lit
lobbies and porch lamps, solar panels, antennas, aircraft beacons, roof moss, facade weathering and
windows that go dark as the night wears on. Trees turn for autumn and drop leaves, and the sky shows
the moon's phase, coloured stars, the evening star, cirrus with its afterglow, contrails,
crepuscular rays and a squashed setting sun; thick fog lies in banks. All of it is render-only and
drawn in a handful of map-wide draws. The work is in `static/js/render/` (the new `parks.js`,
`water.js`, `furniture.js` and `bridges.js`, and `roads.js`, `buildings.js`, `trees.js`,
`scene.js`'s sky and fog, `atmosphere.js`, `weather.js`, `surroundings.js`, `textures.js` and
`rail.js`), with two lines in `main.js`, and in `docs/reference/graphics.md`. Before and after
screenshots (headless Chromium with SwiftShader on Boat, `scripts/render_looks.py`; base
`c69d21fe` as `base-`, this branch as `head-`) of a park, Saskatoon's river, a street at golden
hour, at night and in rain are in `shots/02-render-world/`, with this branch alone in snow and at
dusk.

1. The parks layer's parks and mapped grass are drawn in 3D as mown lawns, a ground layer above the base grass and below every street surface, instead of existing only on the minimap. Validated by: scripts/test_k2_render-world_parks.mjs; shots/02-render-world/head-park-noon-dry.jpg.
2. Park lawns show 4.5 m mowing stripes that are lighter seen along the lay of the grass and darker against it, so the pattern swaps as the camera goes round. Validated by: scripts/test_k2_render-world_parks.mjs (shader hook reads the camera position); shots/02-render-world/head-park-noon-dry.jpg.
3. The stripes run along each park's long side, from its minimum bounding rectangle, and each park mows on its own phase. Validated by: scripts/test_k2_render-world_parks.mjs (aStripe attribute).
4. A rougher, darker unmown fringe runs inside every park's edge and around the holes in it. Validated by: scripts/test_k2_render-world_parks.mjs (fringe vertices carry no stripes and a darker tint).
5. Mapped gardens are planted beds of dark mulch, clumps of foliage and patches of red, yellow, purple and white flowers, laid out in world space. Validated by: scripts/test_k2_render-world_parks.mjs (garden shader).
6. Parks over 5,000 m² get gravel footpaths along the diagonals of their bounding rectangle (both diagonals over 20,000 m²), kept inside the park and out of water, buildings and tree trunks. Validated by: scripts/test_k2_render-world_parks.mjs (every 2 m of path inside its park and clear of trunks and posts).
7. The grass either side of each path is trodden thin and pale. Validated by: scripts/test_k2_render-world_parks.mjs; shots/02-render-world/head-park-noon-dry.jpg.
8. Benches stand beside the paths every 28 m or so, facing the path with their backs away from it. Validated by: scripts/test_k2_render-world_parks.mjs (placement deterministic and clear of trees).
9. About half the benches have a litter bin at one end. Validated by: scripts/test_k2_render-world_parks.mjs.
10. Lanterns on slim posts line the paths every 32 m on alternate sides and glow warm after dark. Validated by: scripts/test_k2_render-world_parks.mjs (unlit by day, one per 32 m of path).
11. Mapped ponds, lakes, rivers and canals are drawn as water. Validated by: scripts/test_k2_render-world_parks.mjs (Saskatoon's river mesh at the water layer); shots/02-render-world/head-river-noon-dry.jpg.
12. A river the download cut off at the map's edges, which the layer holds as its two unclosed banks, is joined into one outline the short way across, so the South Saskatchewan runs through Saskatoon. Validated by: scripts/test_k2_render-world_parks.mjs (joinBanks fixtures and mid-river point).
13. Water lies inside a band of shore: dark wet stone at the waterline and paler dry stone above it. Validated by: scripts/test_k2_render-world_parks.mjs; shots/02-render-world/head-river-noon-dry.jpg.
14. Mapped water is lighter over the shallows near its shores, from each vertex's distance to the shore, with the outline's triangles split so lakes and rivers carry the gradient inside. Validated by: scripts/test_k2_render-world_parks.mjs (open-water and shore vertices, every triangle facing up, under 60,000 vertices).
15. Open water shares one material whose ripples are two copies of a procedural normal map scrolling across each other in world space, so the surface moves and never shows its tile. Validated by: scripts/test_k2_render-world_parks.mjs (waterRipples and waterTime in the shader, ripple height field finite and varied).
16. The ripples flatten with distance, where a pixel covers many of them, so far water reads as a calm mirror instead of shimmering. Validated by: scripts/test_k2_render-world_parks.mjs (rippleFade in the normal hook).
17. Rain roughens and chops the water. Validated by: scripts/test_k2_render-world_parks.mjs (waterWet in roughness and ripples).
18. The sea around Vancouver uses the moving water material instead of a static bump map. Validated by: scripts/test_k2_render-world_parks.mjs (the sea's material is the shared water).
19. English Bay is lighter and greener over the sandy shallows within 60 m of the beaches. Validated by: scripts/test_k2_render-world_parks.mjs (sea vertices near land carry a low aShore).
20. Whitecaps fleck the open sea in rain on the steepest ripple crests; ponds and rivers stay calm. Validated by: scripts/test_k2_render-world_parks.mjs (WATER_WHITECAPS on the sea only).
21. Water takes the street lamps' and headlights' light at night and the drifting cloud shadows by day, like the other ground surfaces. Validated by: scripts/test_k2_render-world_parks.mjs (water material through snowable, which carries both).
22. Nothing stands in mapped water: the filler city drawn outside the map keeps out of it, and the trees the scenery plants on what it took for open grass are not drawn where they would stand in a pond or river (the simulation's own tree list is unchanged), so no house or tree stands in Saskatoon's river. Validated by: scripts/test_k2_render-world_parks.mjs (no filler house inside the river) and scripts/test_k2_render-world_sky.mjs (drawnTrees on Saskatoon); shots/02-render-world/head-river-noon-dry.jpg.
23. Fire hydrants with a white bonnet, two hose outlets and a pumper outlet toward the street stand near one corner of most blocks. Validated by: scripts/test_k2_render-world_parks.mjs (over 100 on Kitsilano, clear of trees, posts and driveways); shots/02-render-world/head-street-golden-dry.jpg.
24. Wooden utility poles with crossarms and insulators stand every 40 m or so along one side of each side street. Validated by: scripts/test_k2_render-world_parks.mjs; shots/02-render-world/head-street-golden-dry.jpg.
25. Overhead wires, three power conductors and a lower telephone cable, sag between neighbouring poles, drawn as one set of lines for the whole map. Validated by: scripts/test_k2_render-world_parks.mjs (spans under 60 m within one run, sag between 6.5 and 10.5 m).
26. Some poles carry a transformer can on a bracket. Validated by: scripts/test_k2_render-world_parks.mjs (placement records); shots/02-render-world/head-street-golden-dry.jpg.
27. Mailboxes stand at one corner of some arterial blocks. Validated by: scripts/test_k2_render-world_parks.mjs.
28. Litter bins with a hooded slot stand along the arterial sidewalks and beside the mailboxes. Validated by: scripts/test_k2_render-world_parks.mjs.
29. Bike racks of two inverted-U stands stand along some arterial curbs. Validated by: scripts/test_k2_render-world_parks.mjs.
30. Concrete planters with clipped shrubs stand along some arterial curbs. Validated by: scripts/test_k2_render-world_parks.mjs.
31. Rows of two or three coloured newspaper boxes stand near some arterial corners. Validated by: scripts/test_k2_render-world_parks.mjs.
32. Parking pay stations with a screen toward the street stand along the arterial curbs: beside a mapped parking lane, and at about half the spots on arterials whose parking the pack leaves out because it comes and goes with the rush hours. Validated by: scripts/test_k2_render-world_parks.mjs (pay stations on Kitsilano's arterials).
33. Bridges and overpasses from the bridges layer get a concrete parapet with a cap along the outer edge of each sidewalk, one per street and kept out of the junctions at either end. Validated by: scripts/test_k2_render-world_surfaces.mjs (Kitsilano's West Broadway and Saskatoon's Broadway Bridge).
34. A steel railing with posts and a mid rail runs along the top of each parapet, to 1.25 m. Validated by: scripts/test_k2_render-world_surfaces.mjs (top between the parapet and 1.4 m); shots/02-render-world/head-river-noon-dry.jpg.
35. A steel expansion joint crosses the carriageway at both ends of each bridge deck. Validated by: scripts/test_k2_render-world_surfaces.mjs (two joints per span on the marking layer).
36. Parapets are left out where a road passes under the overpass, since in the flat world that road crosses the deck. Validated by: scripts/test_k2_render-world_surfaces.mjs (no parapet within 0.3 m of any carriageway).
37. The 0.3 m gutter along each curb is a concrete pan, with a crisp seam where the asphalt meets it. Validated by: scripts/test_k2_render-world_surfaces.mjs (gutterPan in the road shader); shots/02-render-world/head-street-golden-dry.jpg.
38. A dark, glossy oil-drip stripe runs down the middle of each lane, broken up along it. Validated by: scripts/test_k2_render-world_surfaces.mjs (oilDrip).
39. Each street has its own surface age: new asphalt dark and even, old asphalt paler and greyer with more stone showing, with arterials resurfaced more often than side streets. Validated by: scripts/test_k2_render-world_surfaces.mjs (aAge on every asphalt vertex, more than 20 ages, arterials younger on average).
40. Older streets carry more crack sealing, and a newly paved one hardly any. Validated by: scripts/test_k2_render-world_surfaces.mjs (crack sealing scaled by aAge).
41. In rain, water stands along the curbs in dark, mirror-smooth patches. Validated by: scripts/test_k2_render-world_surfaces.mjs (ponding); shots/02-render-world/head-rain-afternoon-rain.jpg.
42. In snow, traffic wears tyre tracks through the snow in every lane's wheel paths. Validated by: scripts/test_k2_render-world_surfaces.mjs (roadSnowTrack applied after the drifts); shots/02-render-world/head-snow-afternoon-snow.jpg.
43. In snow, slush banks up in the gutters along the curbs. Validated by: scripts/test_k2_render-world_surfaces.mjs (roadSnowTrack raises cover near the curb).
44. Any snowable surface can say where traffic or feet wear its snow away or where it banks up, through a `SNOW_TRACK` expression the drift code applies, and surfaces without one keep their snow as before. Validated by: scripts/test_k2_render-world_surfaces.mjs (the hook is guarded and only roads and sidewalks define it).
45. Sidewalk slabs differ a little in tint, slab by slab. Validated by: scripts/test_k2_render-world_surfaces.mjs (slab in the sidewalk shader).
46. Sidewalks carry scattered dark gum and drip stains. Validated by: scripts/test_k2_render-world_surfaces.mjs (stain).
47. In rain, puddles stand in the hollows of old sidewalk slabs. Validated by: scripts/test_k2_render-world_surfaces.mjs (walkPuddle).
48. In snow, a trodden line runs down the middle of each sidewalk where people walk (aWalk, across the walk). Validated by: scripts/test_k2_render-world_surfaces.mjs (every sidewalk runs 0 to 1 across); shots/02-render-world/head-snow-afternoon-snow.jpg.
49. Yellow tactile warning plates with truncated domes sit at both curbs of every signal crosswalk. Validated by: scripts/test_k2_render-world_surfaces.mjs (two plates per crosswalk).
50. Mid-block crosswalks get the same tactile plates at both curbs. Validated by: scripts/test_k2_render-world_surfaces.mjs.
51. The raised curb face drops flush at mid-block crosswalks, where people step off. Validated by: scripts/test_k2_render-world_surfaces.mjs (no kerb face at 80% or more of the crosswalk kerbs).
52. The raised curb face drops where a driveway crosses it, on that side of the street only. Validated by: scripts/test_k2_render-world_surfaces.mjs (no kerb face at 80% or more of the driveways).
53. Apartment blocks get balconies on their street walls in columns over the facade texture's 3 m bays, every column or every other, on each floor above the ground floor, with steel railings. Validated by: scripts/test_k2_render-world_surfaces.mjs (over 50 on Kitsilano, all on a street wall, on a bay, below the roof); shots/02-render-world/head-street-golden-dry.jpg.
54. Balconies on glass curtain-wall blocks have frosted glass fronts and sides instead of railings. Validated by: scripts/test_k2_render-world_surfaces.mjs (balcony placement by style).
55. A fascia sign in its own colour hangs above each shop awning and lights up from within after dark. Validated by: scripts/test_k2_render-world_surfaces.mjs (one sign per awning, glow material lit by the night uniform); shots/02-render-world/head-night-night-dry.jpg.
56. Some blocks' shop awnings are striped, their colour alternating with cream canvas in 30 cm stripes. Validated by: scripts/test_k2_render-world_surfaces.mjs (cream stripe quads).
57. Apartment blocks without shops have a lit glass lobby entrance under a canopy in the middle bay of their longest street wall. Validated by: scripts/test_k2_render-world_surfaces.mjs (lobby doors on a bay); shots/02-render-world/head-night-night-dry.jpg.
58. Porch lamps beside house doors glow after dark at about two houses in three; the rest stay unlit glass. Validated by: scripts/test_k2_render-world_surfaces.mjs (glow material); shots/02-render-world/head-night-night-dry.jpg.
59. Chimneys have a concrete cap and a clay flue pot. Validated by: scripts/test_k2_render-world_surfaces.mjs (building detail counts).
60. About one house ridge in eight carries an old TV antenna, a mast with its elements across the top. Validated by: scripts/test_k2_render-world_surfaces.mjs (ANTENNA_SHARE).
61. Solar panels in silver-framed modules cover the sunny slope of about one gable roof in seven, and shed the snow the shingles keep. Validated by: scripts/test_k2_render-world_surfaces.mjs (every panel faces up and south, none on roofs whose ridge runs north-south).
62. Roofs of 45 m and more carry red aircraft-warning lamps on short masts at their corners, which flash together about every two seconds after dark, out of step with the next building's. Validated by: scripts/test_k2_render-world_surfaces.mjs (Saskatoon beacons, flash shader on time and night).
63. Moss grows in patches on the north-facing slopes of pitched roofs, more on some roofs than others. Validated by: scripts/test_k2_render-world_surfaces.mjs (moss on slopes facing north, snow kept); shots/02-render-world/head-street-golden-dry.jpg.
64. Rain stands in shallow, glossy ponds on flat roofs. Validated by: scripts/test_k2_render-world_surfaces.mjs (roof ponding hook).
65. Dirt washes down the wall in uneven streaks below each window sill. Validated by: scripts/test_k2_render-world_surfaces.mjs (sillDirt in the facade shader).
66. Rain splash-back darkens the foot of every wall. Validated by: scripts/test_k2_render-world_surfaces.mjs (splashBack).
67. In rain, walls turn a shade darker and a little glossier while their glass stays as it was. Validated by: scripts/test_k2_render-world_surfaces.mjs (wallWet in colour and roughness); shots/02-render-world/head-rain-afternoon-rain.jpg.
68. Lit windows vary between warm incandescent, halogen and cool LED light. Validated by: scripts/test_k2_render-world_surfaces.mjs (three lamp tones in the facade shader).
69. After 23:00 rooms go dark one by one until about one in five is lit in the small hours, and they come back on from 05:00. Validated by: scripts/test_k2_render-world_sky.mjs (lateness) and scripts/test_k2_render-world_surfaces.mjs (bedtime in the facade shader).
70. Shop windows dim to a night light once the shops close, from 21:00, and brighten again from 07:00. Validated by: scripts/test_k2_render-world_sky.mjs (lateness) and scripts/test_k2_render-world_surfaces.mjs (uClosed).
71. About a fifth of the broadleaf trees have begun to turn for late September, each part of the way to yellow, orange or red, while the purple plums keep their colour. Validated by: scripts/test_k2_render-world_sky.mjs (share between 15% and 25%, deterministic tint); shots/02-render-world/head-street-golden-dry.jpg.
72. Fallen leaves lie under the trees that have begun to turn, thickest by the trunk, over the grass, sidewalks and gutters and under the lane markings. Validated by: scripts/test_k2_render-world_sky.mjs (one leaf fall per turning tree, between the asphalt and marking layers).
73. Street trees stand in rings of bark mulch in the boulevard grass. Validated by: scripts/test_k2_render-world_sky.mjs (a ring under every broadleaf street tree, below the sidewalks).
74. Leaves let the light through when the sun is behind a crown, brightest on its outer leaves. Validated by: scripts/test_k2_render-world_sky.mjs (crown shader reads the key light's direction); shots/02-render-world/head-dusk-19.6-dry.jpg.
75. Rain soaks tree trunks dark. Validated by: scripts/test_k2_render-world_sky.mjs (bark darker in rain and back in the dry).
76. The moon is lit on the side that faces the sun, so it shows a phase, with a faint earthshine on its dark side. Validated by: scripts/test_k2_render-world_sky.mjs (moonLit in the sky shader); shots/02-render-world/head-night-night-dry.jpg.
77. The moon's disk shows darker maria. Validated by: scripts/test_k2_render-world_sky.mjs (maria).
78. Stars range in colour from blue-white to orange, and a few in every hundred are bright. Validated by: scripts/test_k2_render-world_sky.mjs (starTone).
79. The city's light washes all but the brightest stars out of the low sky. Validated by: scripts/test_k2_render-world_sky.mjs (polluted, from the city glow a clear night has).
80. The evening star stands low in the west in the half hour after sunset, and as the morning star in the east before sunrise. Validated by: scripts/test_k2_render-world_sky.mjs (shows at dusk above the western horizon, not at noon or midnight); shots/02-render-world/head-dusk-19.6-dry.jpg.
81. Thin cirrus streaks drawn out along the upper wind cross a fair sky above the cumulus. Validated by: scripts/test_k2_render-world_sky.mjs (cirrus on dry days, none over a rain deck); shots/02-render-world/head-park-noon-dry.jpg.
82. The cirrus stays lit gold and then pink after the street has lost the sun, and is dark at night. Validated by: scripts/test_k2_render-world_sky.mjs (warm after sunset); shots/02-render-world/head-dusk-19.6-dry.jpg.
83. The undersides of the cumulus glow orange and pink for a few minutes after sunset. Validated by: scripts/test_k2_render-world_sky.mjs (afterglow in the lit cloud colour).
84. Two aircraft contrails cross a fair sky, spreading and fading along their length. Validated by: scripts/test_k2_render-world_sky.mjs (contrails tied to the fair-weather cirrus).
85. A low sun behind broken cloud fans out crepuscular rays, with cloud shadow between them, and none in fog, rain or at noon. Validated by: scripts/test_k2_render-world_sky.mjs (sunRays).
86. Near the horizon the sun's disk is squashed into an oval, as refraction lifts its lower limb more than its upper one. Validated by: scripts/test_k2_render-world_sky.mjs (squash in the sun disk).
87. Lawns carry dew on a clear early morning, darker and glossier until mid-morning, and the road takes none. Validated by: scripts/test_k2_render-world_sky.mjs (dew from 04:00 to 10:00 on dry days, on grass only).
88. Thick fog lies in banks about 90 m across, so a street thickens and clears as you drive through it; light rain and snow haze stay even. Validated by: scripts/test_k2_render-world_sky.mjs (fogBanks in the patched fog chunks, only in thick fog).
89. Railway ballast is crushed stone with relief instead of a flat colour, and takes snow and rain. Validated by: scripts/test_k2_render-world_surfaces.mjs (rail view).
90. Every railway tie is weathered to its own shade. Validated by: scripts/test_k2_render-world_surfaces.mjs.
91. Rails have a head polished bright by the wheels over rusty brown sides. Validated by: scripts/test_k2_render-world_surfaces.mjs (two rail tones).
92. `scripts/render_looks.py` takes `--map` and `--at X,Y,HEADING`, which stands the car at a point and pauses the drive, so a look can frame a park, a bridge or a river. Validated by: the Boat run that produced shots/02-render-world/ (park and river looks).
93. `scripts/render_looks.py --jpeg QUALITY` saves compact JPEGs for documentation shots. Validated by: the Boat run that produced shots/02-render-world/ (all under 250 KB).
94. `scripts/render_looks.py` counts an error Three logs, such as a shader that fails to compile, as a failed look. Validated by: the Boat run that produced shots/02-render-world/ (no look logged one).
95. A check of the parks, water and street furniture on the bundled Kitsilano and Saskatoon maps guards their layers, placement, clearances, draws and shader hooks. Validated by: scripts/test_k2_render-world_parks.mjs.
96. A check of the road, sidewalk, crosswalk, curb, building, rail and bridge looks guards their attributes, placement and shader hooks. Validated by: scripts/test_k2_render-world_surfaces.mjs.
97. A check of the sky, fog, tree and weather looks guards what the atmosphere asks of the sky shader at noon, dusk and night and how the trees and weather respond. Validated by: scripts/test_k2_render-world_sky.mjs.
98. Gravel park paths hold dark, mirror-smooth puddles in their ruts in rain. Validated by: scripts/test_k2_render-world_parks.mjs (pathPuddle in the path shader).
99. The overhead wires fade out between 45 m and 140 m from the camera, so the far streets are not webbed with lines a pixel wide. Validated by: scripts/test_k2_render-world_parks.mjs (wire shader fades by view distance).
100. The graphics reference describes the night sky, fog banks, parks and water, street furniture, bridges, the road's wear, the new building and tree details and the screenshot options. Validated by: tests/test_doc_links.py; docs/reference/graphics.md.
