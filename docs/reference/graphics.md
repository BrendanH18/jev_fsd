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
vignette and time of day. **Save photo** downloads the rendered frame as a PNG at the canvas
resolution; the controls are never included. Leaving photo mode restores the previous camera,
the default look and the previous pause state.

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
