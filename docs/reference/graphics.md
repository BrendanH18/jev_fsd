# Graphics and recent rendering fixes

![A rainy-night Rules drive in Kitsilano with the current HUD and lights reflected in the wet road](../night-hud.jpg)

The sky draws a drifting procedural cloud deck. Each cloud is lit from the sun's side, with a
silver rim near the sun. Coverage follows the weather: scattered fair-weather cumulus when dry and
a continuous low deck in rain or snow; fog hides it. At dusk the clouds take the sun's colour, and
at night they reflect the city's glow. Wet roads and car paint reflect the same clouds through the
environment map.

## Sky and aerial perspective

In clear daylight the sky's colour and its variation around the sky come from single scattering
of sunlight by air (Rayleigh) and haze (Mie), using the air mass along each ray (`scatterSky` in
`static/js/render/scene.js`, mirrored by `skyScatter` in `atmosphere.js`). The tuned keyframes keep
the brightness from horizon to zenith; scattering makes the sky deepest blue a quarter-turn from
the sun, whiter and brighter toward it, and red toward a low sun. Haze is heavier in rain, snow and
fog. Cloud and night hand back to the keyframed greys and blues. While the sun is just below the
horizon, the pink Belt of Venus stands over the Earth's blue shadow opposite it; a clear night
glows faintly orange over the city; stars scintillate, and the moon wears a soft corona in haze.
The sun is a limb-darkened disk.

The night sky has more in it than stars of one colour. Stars range from blue-white to orange, a few
in each hundred are bright, and the city's light washes all but the brightest out of the low sky.
The moon is lit on the side that faces the sun, so it shows a phase, with darker maria and a faint
earthshine on its dark side. In the half hour after sunset the evening star stands low in the west
(before sunrise, the morning star in the east). On a fair day thin cirrus streaks run high above
the cumulus; because it is so high it stays lit gold and then pink after the street has lost the
sun, and the undersides of the cumulus glow orange for a few minutes after sunset too. A low sun
behind broken cloud fans out crepuscular rays, and near the horizon the sun's disk is squashed into
an oval, as refraction lifts its lower limb more than its upper one. Lawns carry dew on a clear
early morning, darker and glossier until mid-morning. On a clear night the Milky Way crosses the dark
part of the sky, a shooting star falls now and then, and airliners pass over with their red and green
wingtip lights and a white flash.

Fog is aerial perspective. The fog colour is the sky's own horizon, and the sky turns to that
colour near the horizon (more so in thicker fog), so distant streets fade into the sky behind
them and distant clouds sink into the haze. Fog thins with height, so towers and hilltops rise
out of a fog bank (the thicker the fog, the shallower its layer), and in lit materials the fog
toward the sun or moon glows with its light. A dry morning carries a light haze that burns off by
mid-morning. These are patches to Three's fog shader chunks in `scene.js` and apply to every
fogged material.

Thick fog lies in banks about 90 m across (`FOG_BANK_M`): the fog along each ray is scaled by
noise at the ray's middle and end, so a street thickens and clears as you drive through it.

When the light changes (a new weather, a jump of the clock) the exposure adapts over about a
second instead of jumping.

## Shadows

The sun (or moon) casts three cascaded shadow maps around the car: a crisp near cascade 36 m
across, a mid cascade 100 m across and a far one 260 m across, each placed ahead of the car along
the camera's view (`SUN_CASCADES` in `scene.js`). Their sizes are fixed and their centres snap to
whole texels, so they neither shimmer as the camera turns nor crawl as the car moves. Each pixel
takes its shadow from the finest cascade that covers it, blends across a band at each cascade's
edge, and the far cascade fades out instead of cutting off. The near cascade is redrawn every
frame, the mid every second frame and the far every fourth; any cascade that jumps (a camera
change or a replay seek) or whose light turns is redrawn at once. Filter width and normal offset
follow each cascade's texel size, so the penumbra is equally soft in all three. Under cloud the
penumbra widens and shadows pale; when the key light is too faint to show a shadow (moonlight
behind cloud) no shadow passes are drawn. Under a broken fair-weather deck, cloud shadows drift
across the streets, roofs and cars with the wind the sky's clouds move on.

The cascades are three directional lights sharing one direction; the first carries all the light.
A patch to Three's `lights_fragment_begin` chunk picks the cascade per pixel in any scene with
exactly three shadowed directional lights, and leaves other scenes on Three's own path.

## Night lighting and weather

After dark the nearest street lamps (up to 20) and the headlights of the 8 road vehicles nearest
the camera (the driven car's among them) are evaluated per pixel in the road, sidewalk, curb, paint, lawn, roof, facade, foliage and car-paint
materials (`static/js/render/night-lights.js`), through each material's own BRDF, so wet asphalt
shows real highlights instead of being washed out by flat additive decals. A lamp throws its light
down and out over the street; a dipped beam spreads wide below the horizon and a high beam reaches
further, and the road takes a beam at no less than half its head-on strength so the lit road ahead
reads as it does from a driver's seat. Lamps fade into and out of this set as the camera moves (`citylights.js`); further lamps
keep a cheap pool of light on the ground that fades in only where the per-pixel light fades out.
Facades keep the driven car’s shadow-casting spotlights and skip its matching analytic beam.
The six nearest lamps are also real point lights for other scenery and people, and each fades out
before it moves to another lamp. Lamps differ a little in colour temperature. A power cut puts all
of it out at once.

In mist, rain and snow each lamp head wears a soft halo, the driven car's headlights show as faint
beams in the air, and rain, snow and tyre spray glitter where a lamp or headlight shines through
them (drops between the eye and a low sun glitter too). Precipitation takes the light of the sky
it falls through, so it is dim at night except where it is lit, and the wind gusts slowly. Low
draws half the drops and flakes; Ultra draws more. Rain darkens and glosses roofs, lawns and
foliage as well as paving. Snow lies in drifts and bare patches on fixed surfaces (most thinly on
plowed roads) and throws a cool, bright light back up.

`scripts/render_looks.py` screenshots the driving view at a list of times and weathers (for
example `--looks night:rain,golden:dry`) against any running server, for before-and-after
comparisons.

## Grading, cameras and detail

On High and Ultra, a grade pass after tone mapping sets contrast, saturation, a time-of-day tint
(warm at golden hour, cool at night) and a soft vignette. It also adds a ±½-step dither that removes
8-bit banding in smooth sky gradients.

The **chase** camera trails the car along a heading that follows the car's with a short lag, so a
turn swings the view round behind the car instead of dragging it sideways. It pulls back, rises and
widens its lens slightly with speed, and aims a little way into the curve the car is driving
(`static/js/render/chase-camera.js`). With camera motion off it keeps a fixed distance, height and
lens. After a seek or restart it starts again straight behind the car. The 360° camera glides to
the distance a wheel or pinch asks for.

The **cinematic** camera cuts automatically between six shots: a roadside camera the car sweeps
past, a low bumper chase, a slow helicopter orbit, a tracking shot from ahead, a wheel-height
side profile and a low hero shot from ahead on a long lens. The chase shots follow a reversing car
from its front, and the low shots keep their height to the vehicle's. **Photo mode** (`O`) pauses the world and hides the HUD. You can frame the car with
the free, cinematic, chase or hood camera. Sliders set exposure (±2 EV), contrast, saturation,
vignette, field of view (20° to 100°, or the camera's own) and time of day; **Natural**, **Vivid**,
**Moody**, **Muted** and **Faded** set the four grades at once. **Guides** overlays the rule of
thirds, the golden ratio, a centre cross, or a square or 4:5 crop. With the view focused, Space
saves, `H` hides the panel, `G` changes the guide, the arrows orbit and `+` / `−` zoom; a gamepad
moves through the panel and `B` leaves. **Save photo** downloads the rendered frame as a PNG at the
canvas resolution and names the file; **Copy** puts it on the clipboard where the browser allows
images there. The controls and guides are never included. Leaving photo mode restores the previous
camera, field of view, look and pause state, and shows the car again if **Show the car** hid it.
Photo mode also has a 3 or 10 s self-timer, 2× saves (screen size past 8,192 px), **Crop to guide**
(square, 4:5 or the 2.39:1 cinema guide), **Stamp place and time**, buttons that jump to dawn,
noon, golden hour, dusk or night, `[` / `]` for the look presets, comma and full stop for a quarter
hour and `R` to reset the look, a strip of the session's last six photos, **Share** where the
browser shares files, and a shutter sound. It remembers the last look and the saving options
(`static/js/ui/photo-mode.js`).

Car bodies are lofted (`static/js/render/car-loft.js`): each of the six styles is a run of rounded
cross-sections along its side profile, as tall as the profile and as wide as a plan view with rounded
nose and tail corners, with a crowned hood and flanks that lean in toward the roof. The greenhouse is
lofted the same way, so the windshield and rear glass curve across the car, and the painted roof is
a skin a few millimetres over its top. Sedans and coupes have a trunk lid recessed between the rear
fenders. Every body has door shut lines, dark wheel-arch liners, a rear diffuser (four strakes on the
coupe), a lower front intake, a high-mounted stop lamp, side repeaters on the mirrors and exhaust
tips. Trim, pillars and lamps are placed on the lofted surface. Merged car parts are indexed and keep
named vertex ranges (`geometry.userData.parts`). Distant parked cars use the same loft with coarser
sections. About a third of parked cars rest with their front wheels turned toward the kerb. The
driven car's wipers sweep in rain and snow.

Pedestrians wear seeded toques or caps, children have proportionally larger heads, people standing
still shift their weight, runners lean in with bent elbows, and a person knocked down lies on the
road surface. Bicycles have turning cranks with pedals, and some carry mudguards and a rack.
Emergency vehicles, snow plows and collection trucks wash the road with the colour of their lit
beacons, most visibly at night. Buses and streetcars light their cabins after dark, and the
reflective bands on cones, barrels and police officers' vests shine at night.

Candidate paths fade toward their ends, the chosen path carries direction chevrons, and the route
behind the car dims. The destination pin grows with distance so it stays readable. In the
perception view the visibility footprint follows the car every frame and eases between its
quarter-second samples, has an outlined edge, and hidden road users are outlined with dashes as
well as in red.

Parked cars and trees use distance-based detail to reduce distant geometry. Nearby scenery
retains detailed meshes and shadows, while hysteresis prevents repeated detail switches around
the distance threshold. Static scenery transforms are computed once.

Where the browser offers `WEBGL_multi_draw` (Chromium does), trees, parked cars, moving traffic,
road layers and building walls draw through multi-draw batches: one draw per material for a wide
area instead of one per chunk, with each object culled and given its detail level on its own. Other
browsers keep the instanced chunks. The wet-road mirror skips the ground layers (they face away
from it), whatever lies beyond the fog and props narrower than one of its texels, and in rain
raindrop rings ripple the reflections in standing water near the camera.

Bicycles' rigid parts, every car's paint (whatever its colour) and the driven car's wipers draw
through the same moving-traffic batches, with paint in the instance colour; every braking car's glow
is one instanced draw; and past 150 m a bicycle leaves out its spokes, cranks and mudguards. Street
lights batch per material, every regulatory sign's posts, backs and printed faces (from one atlas)
are a mesh each, turn-restriction signs draw from atlas pages, and a road closure's props merge by
material. Ultra's depth prepass leaves out what lies deeper than the occlusion's 160 m fade and
props smaller than half a prepass texel. See [rendering performance](../render-performance.md#bicycles-road-furniture-and-pass-culling-2026-11-29).

## Surfaces and buildings

Ground and building surfaces carry procedural normal and roughness maps, generated at startup
in `static/js/render/textures.js` from height fields that tile exactly like the colour maps they
sit on (no image assets). Asphalt shows its coarse aggregate, with pale stones polished smooth.
Sidewalk slabs have recessed tooled joints and a broom finish, and curbs have a control joint
every 3 m. Shingle courses step down the roof and flat roofs show their membrane laps. The
asphalt shader also knows where each fragment lies across the street: every lane has two
darker, smoother wheel paths, which shine first in the rain. Thin bands of black crack sealant
run over a 48 m pattern, and grime gathers along the gutters. Lane paint wears through in
patches. Lane lines turn solid for the last 30 m before a signal's stop line. Storm-drain
grates sit in the gutters before the corners, manhole lids in the lanes, and some streets have a
darker patched utility cut.

Each building wears one of three facade styles for its kind: houses in lap siding, cedar shakes
or stucco; apartment and shop blocks in painted render, brick with stone lintels, or a glass
curtain wall. The styles share one texture atlas per kind, so they add no draw calls. A fine
1.2 m detail map adds the boards, shakes, brick coursing and mortar in the normals and colour,
and the facade's own normal map sets glass back in its opening behind raised trim and sills.
Behind each window the shader traces a ray into a room one bay wide and one storey deep
(interior mapping), so windows show walls, floor, ceiling and sometimes drawn curtains with
parallax at no geometry cost. After dark, rooms light up one by one as night deepens. The pattern
is seeded in world space by each wall and bay, so neighbours never share it. A few windows flicker with a
television, and shop windows stay lit.

Flat roofs sit inside a parapet and carry a stair penthouse, air handlers and vent stacks. Blocks
have a cornice, or a slim coping on a curtain wall. Shop fronts that face a street get awnings,
one over each ground-floor shop window. Pitched roofs have a ridge cap. Soffits, fascias with
gutters and a downspout finish their eaves. Sign faces are retroreflective and shine back in
their own colours at night; Montréal and Québec City stop signs read ARRÊT. Skyline silhouettes
outside the map merge into one mesh per material and light their windows at night. Behind
Kitsilano, a paler second range stands behind the North Shore mountains. The lit streets of the
North Shore climb their lower slopes after dark, and the high ground catches the low sun.

Road layers share a stable ground depth. Wet reflections no longer sample their own render
target, and reflection and main passes share the same shadow maps and scenery detail within
each frame. These changes address road flicker, inconsistent shadows and wet-rendering errors.

Street-name and speed-limit signs use correctly proportioned printed rectangles, bolder street
lettering, padded atlas cells and up to 8× anisotropic filtering. Text reads correctly from
both sides. The signs keep their shared 2048² atlas and batched meshes. Driving instruments,
the drive coach, incident panel and windshield trim are opaque, and persistent HUD panels
avoid backdrop blur, so green scenery cannot bleed through the opaque surfaces.

HUD text and statistics refresh at most 10 times per second and skip unchanged DOM writes.
The decision card rebuilds only when a decision or autopilot state changes. These changes
reduce DOM work while physics and pilot decisions keep their existing cadence.

| Preset | Rendering |
|---|---|
| Low | Direct rendering at 1× pixel ratio, three 1024² shadow cascades, half the rain and snow, no post-processing or wet reflections |
| High | 1× pixel ratio, 4× MSAA, three 2048² shadow cascades, bloom, SMAA and quarter-size wet reflections |
| Ultra | Up to 2× pixel ratio, 4× MSAA, three 2048² shadow cascades, more rain and snow, ambient occlusion from a half-size depth prepass and half-size wet reflections |

High is the default. URL options also work, for example
[Victoria in rain at night](http://localhost:8322/?map=victoria&weather=rain&time=night&quality=high).
Time accepts presets or a clock value such as `?time=17:45`.

Measured GPU work fell in the recorded rendering comparisons, but the high preset also uses
fewer pixels and effects than the earlier version. Those measurements do not establish a
frame-rate guarantee or an equal-quality speedup. See [rendering measurements, tradeoffs and
profiling instructions](../render-performance.md).

## Parks, water, street furniture and the street's wear

The parks layer beside each map pack (`map.parks`) is drawn in 3D (`static/js/render/parks.js`),
not only on the minimap. Parks and mapped grass are mown lawns over the base grass: mowing stripes
4.5 m wide run along each park's long side, lighter seen along the lay of the grass and darker
against it, so they swap as the camera goes round; a rougher, unmown fringe runs inside each park's
edge. Gardens are planted beds of mulch, foliage and flowers. Parks over 5,000 m² have gravel
footpaths along the diagonals of their bounding rectangle, kept inside the park and clear of trees,
buildings and water, with the grass trodden pale either side, benches facing the path, litter bins
and lanterns that glow after dark. Ponds, lakes and rivers are water inside a band of wet shore;
a river the download cut off at its edges, which comes as its two unclosed banks, is joined into
one outline the short way across (`joinBanks` in `water.js`), so Saskatoon's South Saskatchewan
runs through the map, and the filler city outside the map keeps out of it. All open water, the sea
around Vancouver included, shares one material (`waterMaterial`): two copies of a ripple normal map
scroll across each other in world space and fade with distance, rain roughens it, and it is lighter
over the shallows near a shore (English Bay's beaches among them). Larger parks have a playground (swings and a slide on wood chips) and picnic tables where there is room clear of trees,
paths, buildings and water (`parkGrounds`). Ponds have patches of reeds and cattails along their banks
(`reedBeds`) and ducks paddling on them, and by day gulls wheel over the coastal cities (`birds.js`).
Everything here is render-only.

Street furniture (`furniture.js`) stands in the boulevard, or at the curb edge of the sidewalk on
streets without one, off the walking line and clear of the trees, posts, porches, driveways and
crosswalks the simulation knows about: fire hydrants near most corners; wooden utility poles every
40 m or so along one side of the side streets, some with a transformer, carrying three power
conductors and a telephone cable that sag between them (one set of lines for the map); and on the
arterials mailboxes, litter bins, bike racks, planters, newspaper boxes and, along parking lanes,
pay stations. Each signalled junction has its steel controller cabinet at a corner, about one
residential block in ten a little free library, and small parties of crows sit on some of the wires.
Bridges and overpasses from the bridges layer (`bridges.js`) get concrete parapets
with steel railings along the outer edges of their sidewalks (left out where a road passes under the
deck, since the world is flat) and steel expansion joints across both ends of the deck.

The road shader knows more about the street. The 0.3 m gutter along each curb is a concrete pan
with a crisp seam to the asphalt, a dark and glossy oil-drip stripe runs down the middle of each
lane, and each street has its own surface age (`streetAge` in `roads.js`; arterials are resurfaced
more often): new asphalt is dark and even, old asphalt pale and grey with more stone showing. In
rain, water stands along the curbs; in snow, traffic wears tyre tracks through the snow in each lane
and slush banks up in the gutters (a surface sets `SNOW_TRACK`, which `snowable` in `weather.js`
applies to its drifts). Sidewalk slabs differ a little in tint, carry scattered stains, hold puddles
in rain and show a trodden line down the middle in snow. Signal and mid-block crosswalks have yellow
tactile plates at both curbs; the raised curb drops flush at mid-block crosswalks and where
driveways cross it. Rails have polished heads over rusty sides on stone ballast and weathered ties.

Buildings gained balconies on the street walls of most apartment blocks (steel railings, or frosted
glass on curtain walls) in columns over the facade's bays, a fascia sign above each shop awning
that lights up after dark, a lit lobby entrance under a canopy on blocks without shops, porch lamps
beside house doors (on at about two houses in three), chimney caps and flue pots, an old TV
antenna on about one house ridge in eight, solar panels on sunny gable slopes and red
aircraft-warning lamps that flash at night on roofs of 45 m and more. North-facing roof slopes
grow moss. Facades weather: dirt streaks below the sills, splash-back along the foot of the wall,
and in rain the wall a shade darker and glossier. Lit windows vary between warm incandescent,
halogen and cool LED light. After 23:00 rooms go dark one by one until about one in five is lit in
the small hours, coming back on from 05:00, and shop windows dim to a night light from 21:00 to
07:00 (`lateness` in `atmosphere.js`). Some lower flat roofs have skylights, some lit after dark; some
mid-rise roofs fly a maple leaf flag (`flags.js`); and while it snows, smoke rises from the chimneys of
houses with a fire lit (`chimney-smoke.js`). Bulk carriers wait at anchor in English Bay beyond the
Vancouver maps, with their deck lights on after dark (`anchoredShips` in `surroundings.js`). About a fifth of the broadleaf trees have begun to turn for autumn and
drop leaves beneath them, street trees stand in mulch rings, leaves glow when the sun is behind
them, and rain soaks the trunks dark.

`scripts/render_looks.py` takes `--map`, `--at X,Y,HEADING` (to frame a park, a bridge or a river)
and `--jpeg QUALITY` for compact documentation shots, and counts a shader that fails to compile as
an error.

## Camera options

The camera control steps through six views (chase, 360°, hood, top, far, cinematic); `view.toggleCamera(-1)` steps back. Two more views are reached by name: `view.setCamera("rear")` looks back from the top of the rear window, and `view.setCamera("wheel")` sits low beside the front wheel on the driver's side. `scripts/render_looks.py --camera rear` shoots them.

Rules every view follows (`static/js/render/camera-lens.js`):

- **Portrait windows.** A window narrower than it is tall gets a wider vertical lens, until the view across reaches 50 degrees or the lens reaches 85 degrees. Landscape windows keep their lens exactly, and photo mode's chosen lens is taken as chosen.
- **Clip planes.** The overhead view's near plane is 20 m and the far view's 1 m; the others keep 0.3 m. From 130 m up this makes the depth buffer over 60 times finer at the road. Beside a tower the overhead camera climbs to 25 m above its roof, and while it is still climbing the near plane moves in so the roof is not cut open.
- **A car with no finite pose** keeps the last good view, and a car placed somewhere else (a replay seek, a restart) is cut to instead of flown to.

`?quality=` starts the page in a graphics preset (`low`, `high`, `ultra`), whatever the capitals: `?quality=Ultra` works too.

Options, set on the view (`window.__jev.view` in the console):

| Option | What it does |
|---|---|
| `view.chaseDistance = 1.4` | The chase camera sits further back and higher (0.6 to 1.8; 1 is usual). |
| `view.topHeadingUp = true` | The overhead view turns with the car instead of keeping north up. |
| `view.orbit.lookFrom("front-quarter")` | The 360° view looks from a named place: `rear`, `front`, `left`, `right`, `front-quarter`, `rear-quarter`, `above`. |
| `view.orbit.nudge(0.1, 0)` | Turns the 360° view by angles in radians, for keys or a stick. |
| `view.orbit.state()`, `view.orbit.restore(state)` | Save a 360° framing and put it back. |
| `view.orbit.setTurntable(false)` | Stops the slow turn round a standing car. |
| `view.cinematic.setShots(["aerial", "hero"])` | Keeps the cinematic director to chosen shots; `setShots()` restores all of them. |
| `view.cinematic.setPace(2)` | Holds each cinematic shot twice as long (0.25 to 4). |
| `view.nextShot()` | Cuts the cinematic view to its next shot now. |
| `view.setDetailScale(2)` | Keeps scenery detailed out to twice its usual distance (0.25 to 4). |
| `view.setViewport(1280, 720)` | Draws at a fixed size; `setViewport()` follows the window again. |

With camera motion reduced, the cinematic shots still cut but none moves on its own: the helicopter holds its place, the profile shot holds the middle of its dolly, and the camera steps with the car.

`view.cameraState()` returns the camera as plain data in sim coordinates (position, look point, heading, pitch, lens, view across and clip planes). `view.worldToScreen(x, y, z)`, `view.screenToGround(px, py)` and `view.groundFootprint(reach)` convert between the screen and the ground (`static/js/render/screen-space.js`). `view.report()` gathers the camera, the preset, the light, the shadows, the scenery detail, the scene's census and memory and the [scene inspection](../render-performance.md#scene-inspection) in one record.
