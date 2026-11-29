# Graphics and recent rendering fixes

![A rainy-night Rules drive in Kitsilano with the current HUD and lights reflected in the wet road](../night-hud.jpg)

The sky draws a drifting procedural cloud deck. Each cloud is lit from the sun's side, with a
silver rim near the sun. Coverage follows the weather: scattered fair-weather cumulus when dry and
a continuous low deck in rain or snow; fog hides it. At dusk the clouds take the sun's colour, and
at night they reflect the city's glow. Wet roads and car paint reflect the same clouds through the
environment map.

On High and Ultra, a grade pass after tone mapping sets contrast, saturation, a time-of-day tint
(warm at golden hour, cool at night) and a soft vignette. It also adds a ±½-step dither that removes
8-bit banding in smooth sky gradients.

The **cinematic** camera cuts automatically between five shots: a roadside camera the car sweeps
past, a low bumper chase, a slow helicopter orbit, a tracking shot from ahead and a wheel-height
side profile. **Photo mode** (`O`) pauses the world and hides the HUD. You can frame the car with
the free, cinematic, chase or hood camera. Sliders set exposure (±2 EV), contrast, saturation,
vignette and time of day. **Save photo** downloads the rendered frame as a PNG at the canvas
resolution; the controls are never included. Leaving photo mode restores the previous camera,
the default look and the previous pause state.

Parked cars and trees use distance-based detail to reduce distant geometry. Nearby scenery
retains detailed meshes and shadows, while hysteresis prevents repeated detail switches around
the distance threshold. Static scenery transforms are computed once.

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
| Low | Direct rendering at 1× pixel ratio, 2048 shadows, no post-processing or wet reflections |
| High | 1× pixel ratio, 2048 shadows, bloom, SMAA and quarter-size wet reflections |
| Ultra | Up to 2× pixel ratio, 4096 shadows, ambient occlusion and half-size wet reflections |

High is the default. URL options also work, for example
[Victoria in rain at night](http://127.0.0.1:8322/?map=victoria&weather=rain&time=night&quality=high).
Time accepts presets or a clock value such as `?time=17:45`.

Measured GPU work fell in the recorded rendering comparisons, but the high preset also uses
fewer pixels and effects than the earlier version. Those measurements do not establish a
frame-rate guarantee or an equal-quality speedup. See [rendering measurements, tradeoffs and
profiling instructions](../render-performance.md).
