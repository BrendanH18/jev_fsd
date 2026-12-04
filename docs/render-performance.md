# Rendering performance

Parked cars and trees now use distance-based detail. Nearby scenery retains its existing meshes;
distant parked cars omit small trim and wheel spokes, and distant trees use fewer leaf cards,
simpler cores and trunks, and one batch per part instead of three variants. Both levels preserve
instance colors, placement and scale. Pull-outs hide the parked car in both levels.

The switch distance is 100 m plus the batch's bounding radius, with 10% hysteresis to avoid
flickering between levels. This conservatively keeps every nearby object detailed. Distant
levels do not cast shadows; the detailed levels retain shadows around the car. Static chunk
transforms are computed once, while parked-instance edits still upload normally.

## Parked wheels and sky refreshes

Parked bodies retain their 360 m batches. Near each batch, detailed wheels appear when a car of
that style is within 12 m of the camera and stay until all are at least 16 m away. The wheel mesh
switches geometry in place, retaining its instance transforms and draw count. Photo mode uses the
original detailed wheels wherever the body uses its near level.

On an Apple M5 in offscreen WebKit, the frozen Kitsilano afternoon chase view (seed 1, High,
1440 × 900) submitted 0.95 million fewer triangles per dry frame and 1.90 million fewer per
rainy frame. Switching between photo and driving wheel detail at the same pose kept the draw
count identical within each comparison. Rain took 22 ms with the original detail and 21 ms with
the driving detail. Dry took 14–15 ms and 14 ms respectively. These are median render times
over 24 frames after eight warm-ups per switch, including a one-pixel GPU readback.

The visible sky and lights follow every clock update. The prefiltered sky used by reflective
materials refreshes when the weather changes or the sun moves one degree since the previous
capture. Captures reuse the sphere and filter generator and dispose the previous render target.
The generator keeps a roughly 6 MiB scratch texture available for the next capture.
In the same dry view, 120 one-second clock increments reused the reflection map. Ten subsequent
time and weather changes left the renderer counts steady at 643 geometries and 91 textures.

## Road, shadow and reflection stability

Wet frames previously triggered WebGL feedback-loop errors: a reflective material left the
reflection texture bound as input while that same texture was attached to the render target.
Setting reflection strength to zero did not unbind the sampler. The mirror pass now unbinds
the texture and restores it afterward, including when rendering fails.

Reflection and main views also shared different generations of shadow maps. Wet frames now
update shadows in the reflection pass and reuse those fresh maps in the main pass. Scenery
detail is chosen once from the main camera before both passes, so the mirrored camera cannot
switch geometry independently. The reflection clips geometry below the road and fades at texture
borders, and blur dithering follows road coordinates rather than screen pixels.

Windshield trim, the driving instruments, drive coach and incident panel are opaque. Persistent
HUD panels avoid backdrop blur over the moving WebGL canvas; grass and reflected greenery
cannot show through the opaque surfaces. Street signs retain the same 2048² atlas and instance
batches, with proportionate printed rectangles, bold lettering, same-colour gutters, half-texel
UV insets and GPU-capped 8× anisotropy. Both sides show readable text without adding meshes or increasing render resolution.

The base ground plane now writes depth once. Road paint and surface color layers use depth
testing and a small raster bias without rewriting coplanar depth. This keeps the ground depth
stable for occlusion and avoids interpolated depth seams between overlapping triangles.

The high preset now renders at a maximum 1x pixel ratio with 2048 shadows, quarter-size
reflections, bloom and SMAA. Ambient occlusion, 4096 shadows, higher pixel ratios and half-size
reflections remain in ultra. This intentionally trades distant detail and AO for a lower GPU cost. (Since the
five-hundred batch every preset draws three shadow cascades instead, 1024² on Low and 2048² on High
and Ultra; see [graphics](reference/graphics.md).)

Hardware timer queries measured the following GPU render times against the first distance-detail
implementation, at the same 1280 × 800 CSS viewport and frozen spawn poses. Each case warmed up
for 12 renders, then sampled 12 renders. The GPU reported no disjoint clock condition.

| High preset | Mean GPU ms, first pass → current |
|---|---:|
| Dry afternoon | 14.85 → 6.97 |
| Rainy afternoon | 21.28 → 11.83 |
| Rainy night | 21.51 → 11.97 |

The current high preset uses fewer pixels and effects; these are not equal-quality comparisons.
The old wet pipeline also rejected draws due to its feedback loop. Raw GPU measurements are in
[`validation/render-stability-gpu.json`](validation/render-stability-gpu.json). GPU rendering cost
does not include CPU simulation or establish delivered FPS on another machine. Wet frames have
also been checked for zero GL errors across high/ultra/high/low transitions and during an
eight-second Rules drive that moved 50 m.

## Graphics artifact fixes (2026-10-14)

Reported as "weird artifacting, particularly for clouds and trees". Causes and fixes:

- **Dotted, crawling shading inside tree crowns and other partial shadows.** Three.js r183's PCF
  filter takes five taps on a disk rotated by per-pixel interleaved-gradient noise, which only
  averages out with temporal accumulation; this renderer has none, so every penumbra (most of each
  crown) wore a fixed screen-space dot pattern. `scene.js` replaces it with a fixed 3×3 tent of
  hardware-filtered taps (`shadow /= 16.0`): similar softness, no noise. Cost: four more shadow
  taps per shaded fragment on every preset.
- **Shadow blotches swimming over leaves.** Leaf cards sway in the vertex shader, but their shadow
  caster did not, so each card was shadowed by its own offset copy. The leaf and conifer depth
  materials now apply the same wind. The cost was not measured.
- **Salt-and-pepper leaf shading.** Leaf cards carry crown-space normals, but the double-sided
  material flipped them on back faces, lighting about half the cards from inside the crown. The
  flip is undone, and inner leaves receive less sky light (a cheap crown-depth term).
- **Dark ball in every crown.** The core that hides the sky through gaps was a smooth, grey-tinted
  sphere large enough to swallow the inner leaf cards. It is now about 20% smaller, coloured like
  the crown's foliage and textured with the leaf clusters (triplanar: three extra texture reads,
  on the core only).
- **Distant trees thinning, sparkling and darkening.** The leaf texture's mip chain averaged alpha
  below the cutoff (for a leaf-like test texture, the share of texels passing it fell from 0.20 at
  full size to 0.06 at 8×8 and to zero below) and averaged black from transparent texels into the
  leaf colour. `cutoutTexture` builds the chain by hand: alpha-weighted colour pushed into
  transparent texels, and each level's alpha rescaled to approximate full-size coverage. The real
  leaf texture holds 0.34–0.36 from 256² down to 16²; smaller levels have too few texels to match it
  (0.39 at 8², 0.31 at 4², 0.25 at 2², none at 1²), which only matters for cards about two pixels wide. Distant crowns use fewer, larger cards set slightly deeper,
  so their leaf cover matches the detailed crowns. Startup cost only.
- **Hard, crawling leaf edges.** High now renders the scene into a 4× multisampled target (no AO
  there, so no depth texture is needed) and leaves use alpha to coverage; Low gets the same from the
  antialiased canvas. Ultra keeps a single-sample target for AO and relies on its 2× pixel ratio,
  so the view switches alpha to coverage off there: on a single-sample target Three keeps the
  partly transparent edge texels as opaque fragments, which sparkled across every crown. The
  wet-road mirror pass draws the same leaves, so its target takes the main target's sample count.
- **Cloud shimmer toward the horizon.** The deck is projected onto a flat ceiling, so cells shrink
  without limit near the horizon and the finest octaves alias (and the sunward lighting term
  amplifies them fivefold). The noise now measures its pixel footprint with screen derivatives and
  fades each octave to its mean before it drops below about two pixels.
- **Blocky wet-road reflections.** The smear's per-tap jitter was quantized to 3 cm road cells,
  several pixels wide near the camera. The reflection target is now mipmapped and each smear tap
  reads the level whose texels match the tap spacing, so taps overlap without jitter.
- **Square snowflakes.** Points were hard-edged squares that grew into tiles in front of the lens;
  they are round, soft-edged sprites capped at about 1.5% of the view height. Three's `scale`
  uniform is half the CSS height, so the cap also multiplies by the pixel ratio.

Renderer assertions cover the noise-free shadow filter, leaf mip coverage and colour, swaying
shadow casters, multisampling with and without AO, alpha to coverage only where multisampled
(including the reflection pass), and the mipmapped reflection. They pass on
Low, High (rain, 4× MSAA) and Ultra (rain) with no GL errors.

Timing after the change, in a headless WKWebView (Metal) at a 1440 × 900 viewport, spawn pose,
afternoon: each render followed by a 1-pixel readback to wait for the GPU, median of 40 after 15
warm-up renders (1 ms timer resolution). Low 13 ms dry / 13 ms rain; High 15 / 24; Ultra 23 / 33.
A matching baseline run could not be completed in that session, so the added cost is not
measured; the main new cost is High's multisampled scene target (resolve plus 4× colour/depth
storage), then four extra shadow taps per lit fragment on every preset.

## HUD design review (2026-09-30)

The redesigned HUD refreshes text and statistics at most once every 100 ms. Unchanged text and
mode classes retain their DOM nodes. The decision card rebuilds only when the decision object
or autopilot state changes. Manual navigation caches route projection and turn lookup for
100 ms and invalidates the cache when the route changes. Indicator blinking still follows the
render loop; physics and decisions keep their existing cadence.

In a paused Kitsilano scene in the T3 Chromium preview, 120 repeated calls with unchanged HUD
state produced 2,040 DOM mutations before the review fixes and zero after warm-up with the
fixes. `MutationObserver` counted child, text and attribute changes across the HUD subtree.
The new HUD regression suite checks zero mutations for an unchanged update and verifies that
speed changes wait for the next 100 ms refresh. This measures avoided DOM work, not GPU time,
compositing cost or delivered FPS; the older GPU measurements above do not include this review.

Persistent panels use a dark background without backdrop filtering; instruments, drive coach
and incidents use a solid background. The low preset also removes HUD panel shadows. Speeding
uses a static highlight instead of an infinite glow animation. Reduced-motion preferences
disable CSS transitions and animations. The temporary toast retains its blur, and modal-dialog
backdrops may blur while the simulation is paused.

## First-pass geometry comparison

These earlier measurements describe the distance-detail changes before the stability fixes and
preset changes above; they are retained as the geometry baseline.

Measured on 2026-09-29 against commit `96bbd34`, using T3 Code's Electron 44 / Chromium 152
preview on macOS. Both versions used the included Kitsilano map, world seed 1, NPC seed 7,
40 traffic cars and 60 pedestrians, with the spawn poses frozen at simulation time zero and
the chase camera settled. The CSS viewport was 1280 × 800 (1920 × 1200 render buffer on high).
Each case warmed up for 12 renders, then sampled 60 renders. Counts include shadow,
reflection and post-processing passes. Raw measurements are in
[`validation/render-lod.json`](validation/render-lod.json).

| Case | Triangles before → after | Draw calls before → after | Mean CPU submission, ms before → after |
|---|---:|---:|---:|
| High, dry afternoon | 10,994,280 → 5,415,513 | 1,953 → 1,524 | 5.24 → 3.81 |
| Low, dry afternoon | 10,994,259 → 5,415,492 | 1,932 → 1,503 | 3.13 → 3.60 |
| High, rainy afternoon | 19,563,147 → 9,335,965 | 3,610 → 2,836 | 10.85 → 7.32 |
| High, dry night | 10,620,606 → 5,442,087 | 1,923 → 1,535 | 15.89 → 11.51 |

Submitted geometry falls by about 49–52%, and draw calls by 20–22%. These are single-view
samples, not guaranteed frame-rate gains. CPU timings vary with browser scheduling, garbage
collection and queued GPU work; low quality was slightly slower in this sample. The preview's
frame cadence is throttled, so it cannot establish delivered FPS. The hardware GPU profiler below
measures rendering work independently; check actual FPS in a visible browser while driving.

Smaller parked-car batches were also evaluated. They culled more geometry but increased draw
calls and CPU submission time, so parked cars retain their existing 360 m batches.

## Traffic signal batching

Vehicle lenses, turn arrows, walk figures and hands each share one instanced mesh for the map.
Camera-facing glows share one mesh per mast so they sort near the mast's depth alongside weather
and glass. They use the same phase as their lenses. Steady phases leave the instance buffers
alone. The pedestrian face shows the walk figure and hand in turn so the opaque symbols cannot
cover each other.

Matched profiles used Boat's headless Chromium 151 with SwiftShader at 1440 × 900, High, on
Kitsilano at a frozen afternoon chase pose. Set the drive seed to 1, pause at simulation time
zero, and place the ego 28 m back from the first signal approach's far-side mast
(`sig0`, edge `e354`), centered on that approach and facing the signal. Snap the camera and
use `profileRendering` with one warm-up and two sampled frames. The counts cover the full
frame, including shadows, reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,426 → 1,350 (−5.3%) | 2,980,675 → 2,992,841 |
| Rain | 2,646 → 2,494 (−5.7%) | 5,006,699 → 5,031,031 |

Map-wide face batches submit some off-screen lamp geometry, adding less than 0.5% to the frame's
triangle count in each profile. These measurements cover draw submission in a single view with
software WebGL. Use hardware timings to evaluate GPU performance.

## GPU weather and tire spray

Rain and snow keep their seeded positions on the GPU. The vertex shaders wrap them around the
viewing camera and apply wind, fall and snowfall sway. Each frame updates only the precipitation
clock and camera anchor, eliminating the 120,000-byte rain or 72,000-byte snow position upload
on moving frames. Rain now uses soft-edged quads stretched along the fall direction. Snow keeps
its round texture and on-screen size cap.

In rain, forward-moving road vehicles near the camera share one tire-spray batch. The closest
24 vehicles whose spray can reach the view get a slot. The shader spreads
and fades the spray behind the wheels using each vehicle's rendered pose and speed. Spray phase
follows the drive clock, so paused and replayed poses produce a consistent spray pattern.

The matched High-preset profiles reused the frozen Kitsilano chase pose above, at 1440 × 900 on
Boat Chromium 151 (ANGLE, Intel UHD 620). Counts include shadows, reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,350 → 1,350 | 2,992,841 → 2,992,841 |
| Rain | 2,494 → 2,494 | 5,031,031 → 5,051,031 |

The rain quads add 20,000 triangles across the main and reflection passes, about 0.4% of the
matched frame. The frozen pose had no vehicle moving fast enough to spray. With spray active, the
batch adds one draw per scene pass. These profiles measure submitted geometry and calls.

## Moving traffic car batching

Ordinary fleet cars share instanced draws for repeated opaque parts with matching geometry and
material in the same 120 m cell. All four wheels share a batch even when a car is alone in its
cell. The individual parts still supply the suspension, steering, wheel spin and turn signal state.
Rear lamps with per-car emissive intensity and transparent effects keep their individual draws.
The sun shadow, wet reflection and main camera cull the batches independently.

Matched High-preset profiles used Boat Chromium 151 (ANGLE, Intel UHD 620) at 1440 × 900
on Kitsilano with seed 1 and afternoon light. Advance free drive by one second, then pause
with the ego 12 m behind the first ordinary car moving above 0.2 m/s (`car_3`), facing the same way.
Snap the chase camera and run `profileRendering` with one warm-up and two sampled frames.
Counts include the shadow, reflection and post-processing passes.

| Weather | Draw calls before → after | Triangles in both profiles |
|---|---:|---:|
| Dry | 1,958 → 1,862 (−4.9%) | 4,641,667 |
| Rain | 3,666 → 3,492 (−4.7%) | 7,783,613 |

The scene graph comparison matched all 4,158 frames across 66 drives after filtering the
new batch nodes from the capture. The actor adapter check compares the instance transforms
against the animated parts and covers light changes and cars leaving the fleet.

## Pedestrian draws and the display pass

Each person submits one skinned mesh for their body, limbs and open umbrella. The existing joints
still drive walking, cycling and carried props. The merged mesh casts and receives shadows.
Tone mapping, display-space grading, vignette and dither now share one full-screen draw. This saves
one full-resolution RGBA8 target and one draw per High or Ultra frame. SMAA reads the combined
output.

The matched High profiles used Boat Chromium 151 with ANGLE on Intel UHD 620 at 1440 × 900.
On Kitsilano with seed 1 and afternoon light, pause at simulation time zero and place the ego car
12 m behind the first pedestrian (`ped_1`), facing the same way. Snap the chase camera and use
`profileRendering` with one warm-up and two sampled frames. The counts include shadows,
reflections and post-processing.

| Weather | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| Dry | 1,149 → 1,100 (−4.3%) | 3,004,084 → 3,004,083 |
| Rain | 2,024 → 1,951 (−3.6%) | 4,873,242 → 4,873,241 |

The pedestrian scene comparison matched 4,158 frames across 66 drives after accounting for the
change from rigid parts to a skinned mesh. It covers person and joint transforms, umbrella state,
attached props and the rest of the scene graph. The animated vertices and normals were also
compared across 72 poses, including walking, falling, cycling and carrying a guard sign.
Chromium also rendered all twelve combinations of Low, High and Ultra with dry weather, rain,
fog and snow without WebGL errors.

## Multi-draw batches and the wet-road mirror (2026-11-28)

Where the browser offers `WEBGL_multi_draw`, static scenery and traffic draw through `BatchedMesh`
batches ([`render/batching.js`](../static/js/render/batching.js)): one draw per material for a 1 km
cell instead of one per chunk and variant, with every instance culled against each camera on its
own. `SceneView` records the extension before the scenery is built; without it
the instanced chunks above stay. What changed:

- **Detail per object.** `BatchLOD` gives each tree and parked car its own detail level by its
  distance from the camera, with the same 10% hysteresis (trees and parked bodies switch at 180 m
  out, 200 m in; parked wheels keep their spokes within 12 m, until 16 m). A chunk no longer
  switches a whole 180 or 360 m block at once. A parked car's four wheels are one instance (they
  never turn), and a pull-out hides the car at every level.
- **Trees and parked cars** share one batch per material and cell, whatever the variant or body
  style. **Road layers and building walls** fold every chunk mesh of a material into one batch
  (`batchStaticMeshes`); each chunk stays its own culled instance.
- **Moving traffic** shares one batch per material for every car in the fleet, the driven car
  included. The rear lamps join them: each car's brake and light glow rides in its instance
  colour's alpha. Contact-shadow decals of one size share a batch. Past 150 m a car leaves out its
  plates and brightwork.
- **Street signs** merge their 250 m chunks into one instanced mesh per atlas page (with or without
  multi-draw), and the outskirts' houses, apartment blocks and towers share one facade material, with
  the window pattern per instance, in 1.5 km chunks.
- **Daylight headlamps.** The driven car's unlit spot lights stay out of the frame, so no daytime
  frame renders the headlamp's shadow map (about 90 draws).
- **The mirror** draws no ground layer (they face away from it: they now sit on a layer only the main
  camera renders), nothing wholly beyond the fog's reach (2% of a surface's colour left), no prop
  narrower than one of its texels, and no contact shadow or light pool. Rain rings the reflections
  in standing water near the camera.
- **Post-processing.** The display pass adds the half-size composited bloom as it tone-maps, so the
  bloom no longer copies itself onto the full-size scene target. Ultra multisamples like High: its
  ambient occlusion reads a half-size depth prepass (opaque surfaces with one colourless material;
  leaves with their swaying shadow-depth material), so leaf edges keep alpha to coverage.

Matched profiles: Boat Chromium (SwiftShader, which offers `WEBGL_multi_draw`) at 1440 × 900,
Kitsilano, drive seed 1, afternoon, simulation time zero, the ego car 12 m behind the first
pedestrian (`ped_1`) facing the same way, chase camera snapped; `profileRendering` with one warm-up
and two sampled frames, measured by `scripts/render_compare.sh` against `52461513` with each tree on
its own server. Counts include shadows, the mirror, the Ultra prepass and post-processing.

| Case | Draw calls before → after | Triangles before → after |
|---|---:|---:|
| High, dry | 1,100 → 290 (−74%) | 3,004,083 → 1,682,578 (−44%) |
| High, rain | 1,951 → 468 (−76%) | 4,873,241 → 2,874,783 (−41%) |
| Ultra, dry | 1,104 → 457 (−59%) | 3,004,087 → 2,820,896 (−6%) |
| Low, dry | 1,083 → 274 (−75%) | 3,004,066 → 1,682,562 (−44%) |

In the dry High frame the main pass went from 837 draws to 207 and the shadow pass from 159 to 67;
the headlamp shadow pass is gone. In rain the mirror pass went from 841 draws to 138, so rain no
longer doubles the frame. Ultra's 183 post-pass draws include the new depth prepass. Triangles fall
because detail is chosen per object rather than per chunk. The remaining dry draws are mostly the
road layers and road furniture (63), two cyclists (35), feature scenery (32), the outskirts (28),
parked cars (28) and street trees (20). The software-rendered frame's CPU submission time fell in
every matched case, by 29–63% over two runs, but SwiftShader rasterises on the CPU, so these are
not GPU timings or frame rates; check those in a visible browser with `?stats=1`. The frames before
and after look the same in each case (the screenshots, at 640 × 400 after profiling, are in
[`validation/five-hundred/shots/03-render-pipeline/`](validation/five-hundred/shots/03-render-pipeline/)).

## Bicycles, road furniture and pass culling (2026-11-29)

The second-thousand batch took the matched High dry frame under the 300-draw target of
[ROADMAP R2.1](../ROADMAP.md#r2-renderer-architecture-instancing--post-processing-rewrite). The
five-hundred batch left its largest unbatched sources named: bicycles, feature scenery and road
furniture. What changed:

- **Bicycles.** Every rigid part of a bicycle (frame, tires, hubs and spokes, bars, saddle, lamps,
  cranks, mudguards and rack) and its rider's helmet draws through the moving-traffic multi-draw
  batches ([`render/traffic-cars.js`](../static/js/render/traffic-cars.js)), in the fleet or kept
  beside it by a feature. Frames share one white material and carry their paint in the instance
  colour (a material marks itself with `userData.batchTint`). The contact shadow joins the decal
  batch. Every bicycle shares one copy of each shape, and past 150 m a bicycle leaves out its spokes,
  cranks and mudguards while its rider stops casting a shadow. The rider's skinned body keeps its
  own draw.
- **Car paint.** Every paint colour is the same finish, so moving traffic's bodywork draws as one
  batch with the colour per instance instead of one batch per colour (seven draws a pass in the
  matched frame). The batch keeps the paint's own shader hooks, so snow and the analytic night
  lights reach it through the same uniforms, and it takes the paint's finish each frame.
- **Brake glows.** Every braking car's two glow sprites became one instanced draw of camera-facing
  quads for the fleet (additive light adds up in any order), each glow's opacity in its colour. A
  car a feature keeps beside the fleet draws its own body but its glows join that draw.
- **Uploads.** Batched parts write their instance matrix and colour only when they change, so a
  fleet waiting at a light uploads no matrix or colour texture that frame.
- **Road furniture.** Turn-restriction signs and their hours plates (one mesh, material and canvas
  texture each before) draw from shared atlas pages, one mesh a page and one for every post. The
  posts and backs of every stop, yield, crosswalk and zone sign merge into one mesh each, and their
  printed faces share one atlas and one cut-out mesh. A yield sign's face is one triangle printed from
  that atlas (a red and a white mesh for the map before) with a grey back like the other signs. Signal
  poles, housings and backplates carry names, so profiles say what they are. Street lights' two designs share a multi-draw
  batch per material (three draws instead of six). The driven car's wiper blades join the traffic
  batches. A road closure's barricades, signs, cones and tents merge into a mesh per material for
  each end and tent (`mergeByMaterial` in [`render/batching.js`](../static/js/render/batching.js)).
  A work-zone or lane-closure crew truck's arrow board is one mesh for its ten lamps.
- **Cells.** Scenery batches cover 2 km cells instead of 1 km (one to four per material in view
  instead of four to nine; each instance is still culled on its own), and the outskirts 3 km chunks.
- **Ultra's depth prepass** leaves out what lies wholly deeper than the ambient occlusion's 160 m fade
  and props narrower than half a prepass texel (`AO_FADE_M` in [`render/post.js`](../static/js/render/post.js);
  the culling is shared with the wet-road mirror in [`render/pass-culling.js`](../static/js/render/pass-culling.js)).
- **GPU memory.** The last street-name atlas page keeps only the rows its labels use, and the turn
  sign atlas is exactly as tall as its shelves.
- **Shaders** compile before the first frame (in parallel where the browser offers
  `KHR_parallel_shader_compile`, at once while the loading screen is up otherwise), and again after a
  quality change where they can compile in parallel.

Matched profiles: `scripts/render_compare.sh c69d21fe --pose pedestrian --matrix` on Boat
(headless Chromium on SwiftShader, which offers `WEBGL_multi_draw`, at 1440 × 900; Kitsilano, drive
seed 1, afternoon, simulation time zero, the ego car 12 m behind `ped_1`), each tree on its own
server. Counts include shadows, the mirror, the Ultra prepass and post-processing. No case logged a
WebGL or page error.

The matched High dry frame fell from 353 to 194 draw calls (under the 300 target) and the rainy one
from 523 to 301; every quality and weather dropped by 159 to 323 draws. The base tree reports no GPU
memory (its profiler has no estimator).

| Server | Case | Draw calls | main | post | prepass | reflection | shadow | Triangles | GPU MB | WebGL errors |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| base | Low, dry | 337 | 214 | 0 | 0 | 0 | 61 | 3,465,828 | ? | 0 |
| head | Low, dry | 178 (-159) | 99 | 0 | 0 | 0 | 39 | 3,314,746 | 212 | 0 |
| base | Low, rain | 377 | 218 | 0 | 0 | 0 | 97 | 3,825,979 | ? | 0 |
| head | Low, rain | 204 (-173) | 103 | 0 | 0 | 0 | 61 | 3,586,825 | 220 | 0 |
| base | Low, fog | 374 | 215 | 0 | 0 | 0 | 97 | 3,799,519 | ? | 0 |
| head | Low, fog | 201 (-173) | 100 | 0 | 0 | 0 | 61 | 3,560,365 | 220 | 0 |
| base | Low, snow | 381 | 219 | 0 | 0 | 0 | 99 | 7,041,137 | ? | 0 |
| head | Low, snow | 208 (-173) | 104 | 0 | 0 | 0 | 63 | 6,801,983 | 246 | 0 |
| base | High, dry | 353 | 214 | 16 | 0 | 0 | 61 | 3,465,844 | ? | 0 |
| head | High, dry | 194 (-159) | 99 | 16 | 0 | 0 | 39 | 3,314,762 | 390 | 0 |
| base | High, rain | 523 | 218 | 16 | 0 | 142 | 91 | 5,717,789 | ? | 0 |
| head | High, rain | 301 (-222) | 103 | 16 | 0 | 85 | 59 | 5,561,123 | 398 | 0 |
| base | High, fog | 490 | 215 | 16 | 0 | 112 | 91 | 5,672,345 | ? | 0 |
| head | High, fog | 292 (-198) | 100 | 16 | 0 | 79 | 59 | 5,515,991 | 398 | 0 |
| base | High, snow | 397 | 219 | 16 | 0 | 0 | 99 | 7,041,153 | ? | 0 |
| head | High, snow | 224 (-173) | 104 | 16 | 0 | 0 | 63 | 6,801,999 | 424 | 0 |
| base | Ultra, dry | 525 | 214 | 20 | 168 | 0 | 61 | 5,758,276 | ? | 0 |
| head | Ultra, dry | 269 (-256) | 99 | 20 | 71 | 0 | 39 | 5,517,370 | 416 | 0 |
| base | Ultra, rain | 699 | 218 | 20 | 168 | 142 | 93 | 8,020,941 | ? | 0 |
| head | Ultra, rain | 376 (-323) | 103 | 20 | 71 | 85 | 59 | 7,774,131 | 424 | 0 |
| base | Ultra, fog | 666 | 215 | 20 | 168 | 112 | 93 | 7,965,097 | ? | 0 |
| head | Ultra, fog | 367 (-299) | 100 | 20 | 71 | 79 | 59 | 7,718,599 | 424 | 0 |
| base | Ultra, snow | 570 | 219 | 20 | 169 | 0 | 99 | 10,140,939 | ? | 0 |
| head | Ultra, snow | 300 (-270) | 104 | 20 | 72 | 0 | 63 | 9,811,961 | 450 | 0 |

The table measures the render pipeline's changes alone. With the same batch's new scenery (parks,
water, street furniture) and actor details (lamps, lamp pools, a blinking rear lamp that keeps its own
draw on every bicycle) on top, the same command gave these draw calls (base → head):

| Quality | Dry | Rain | Fog | Snow |
|---|---:|---:|---:|---:|
| Low | 337 → 195 | 377 → 229 | 374 → 227 | 381 → 233 |
| High | 353 → 211 | 523 → 332 | 490 → 323 | 397 → 249 |
| Ultra | 525 → 289 | 699 → 412 | 666 → 404 | 570 → 328 |

The matched High dry frame stays under the 300 target at 211.

SwiftShader rasterises on the CPU, so the frame times it reports are not GPU timings; check frame
rate and GPU time in a visible browser with `?stats=1`. Screenshots of the matched frames before and
after are in [`validation/second-thousand/shots/01-render-pipeline/`](validation/second-thousand/shots/01-render-pipeline/).

### Measuring

- `profileDrawCalls` counts every shadow cascade (and the headlamp's) as the shadow pass and Ultra's
  depth prepass as its own `prepass` pass, gives each row its triangles and a batch's instances that
  survived culling, and labels an unnamed mesh by its shape and material and an unnamed top-level
  group by the names inside it. A feature's unnamed scene objects take its key.
- `profileMemory` estimates the GPU memory the scene and the view's render targets hold
  ([`render/gpu-memory.js`](../static/js/render/gpu-memory.js)): buffers, textures with their mip
  chains, render targets with their samples, shadow maps, and the largest textures by name (an
  unnamed texture by the object and material slot that first uses it, "Sign faces map").
  `profileScene` adds the shader programs most materials share and how many meshes are kept only as
  animation targets for a batch.
- `scripts/render_profile.py --matrix` profiles every quality in every weather, `--pose` can repeat,
  `--table FILE` writes a Markdown table (each later server's draw calls with their change from the
  first server's same case), `--fail-memory-above MB` sets a memory budget beside
  `--fail-above DRAWS`, and the comparison prints each pass's change and the memory's.
  `scripts/render_compare.sh` takes `BASE_PORT` and `HEAD_PORT` and refuses a port that is already
  serving, which would otherwise have been measured in place of the tree it was meant to serve.
- `?stats=1` adds the window's 95th-percentile and slowest frame, hitches over 50 ms, the CPU time
  of the frame's rendering, GPU time where timer queries exist, long tasks where reported, the
  mirror's draws apart from the rest, a flag over 300 draws, and every two seconds the GPU memory
  estimate with the renderer's geometry, texture and program counts and the JavaScript heap.
  `window.__jev.frameStats()` returns the same numbers for scripts.
- `scripts/test_browser_pages.py --group render-matrix [--record FILE]` runs the renderer assertions
  in each of Low, High and Ultra in dry weather, rain, fog and snow, and fails on any WebGL error. It
  is not part of the default run. Its record also gives each case's draw calls, triangles and GPU
  memory estimate.

### Keeping new render code within budget

Every mesh is a draw in each pass that sees it: the main view, each shadow cascade that holds it, the
wet-road mirror and Ultra's prepass. A prop built from twenty boxes costs twenty draws a pass. So:

- Build static props from merged geometry, or call `mergeByMaterial` on the prop before it is first
  drawn; keep apart only the parts something animates (`keep`).
- Give parts that differ only in colour one material per colour marked `userData.batchTint`; the
  moving-traffic batches then draw every colour together with the colour per instance.
- Draw many copies of one shape with an `InstancedMesh`, or a `BatchBuilder` where multi-draw exists.
- Print several sign faces from one atlas texture rather than a material and canvas each.
- Name what you add (or let the feature adapter name it `feature <key>`), so a profile says whose
  draws they are, and leave small far parts out past a detail distance as the traffic batches do.
- Check with `scripts/render_compare.sh <base> --pose pedestrian` on Boat: the matched High dry frame
  must stay under 300 draws (`--fail-above 300`).

## Reproduce and test

Start `uv run server.py`, open `/?quality=high&weather=dry&time=afternoon`, and pause with `P`.
Use identical map, pose, time, weather, quality and viewport on both revisions. From the
simulator's browser console:

```js
const { profileRendering, profileGPU } = await import('/tests/render-profile.js');
profileRendering();
await profileGPU(); // reports unavailable if hardware timing is unsupported or invalid

const { runRenderTests } = await import('/tests/render-tests.js');
runRenderTests(); // each result should have ok: true
```

The profiler restores the pause state and renderer statistics configuration after sampling.
`profileDrawCalls()` breaks one frame's draws down by pass (shadow, mirror, main, post) and by the
scene object that submitted them, `setProfilePose(app, "pedestrian")` places the matched pose above
(also `spawn` and `traffic`), and `profileScene()` counts the scene's meshes, batches, instances,
materials and programs. `?stats=1` shows the live frame rate, draw calls and triangles of the whole
frame while driving. For a matched before-and-after comparison on Boat:

```sh
scripts/boat-check.sh -- scripts/render_compare.sh <base commit> --case high:dry --case high:rain \
    --pose pedestrian --out data/runs/render-compare.json --shots data/runs/render-shots
```

`scripts/render_profile.py` (which the comparison runs) prints each case's draws by pass and its
busiest draw sources, the change against the first server, and fails on a WebGL or page error, or
when a case on the last server (the "after") submits more than `--fail-above DRAWS`.
Renderer tests cover world transforms, paint, detail selection, hysteresis, geometry reduction,
nearby shadows, removal of a parked car from both detail levels without removing its neighbor,
reflection clipping, sampler/state restoration, quality changes and actual wet WebGL draws
(106 assertions when run from the simulator, including city lighting, sign proportions, city skyline
silhouettes, artifact regressions and front/rear WebGL lettering).
The `/tests` suite remains independent of Three.js and also passes (146 assertions: 99 simulation,
27 HUD and 20 explorer), as do the 158 Python tests and offline fixture checks. The subsequent drive-experience changes add
visual interpolation and gentler manual steering; the Rules/Jev controller and decision pipeline
remain shared with the benchmark.

## Reading the frame readout

`?stats=1` shows the live readout (`static/js/render/frame-stats.js`), which is also reachable as `window.__jev.view.frameStats`. Besides the frame rate, draw calls and pass shares it shows:

- **1% low**: the frame rate of the slowest hundredth of the window's frames.
- **jitter**: the standard deviation of the frame times, which tells an uneven 50 fps from a smooth one.
- **scenery**: how many scenery chunks show their detailed mesh and how many their distant one.
- **over N MB** on the GPU line when the readout was built with a `memoryBudgetMB` and the scene's estimate is over it.

A gap of a second or more between frames (a hidden tab) is counted as a pause, not as a hitch or the window's worst frame. The readout keeps its last 120 half-second windows:

```js
const stats = window.__jev.view.frameStats;
stats.summary();    // mean and lowest frame rate, worst frame, hitches, most draw calls
stats.hitchesLog(); // the latest 20 hitches: when, and how long
copy(stats.toCSV()); // the windows as CSV, for a spreadsheet
stats.setVisible(false); // keep collecting without the overlay
```

With `?adaptive=1`, `window.__jev.view.adaptive.snapshot()` gives the dynamic resolution's scale, its waits and its latest changes. A step up that has to be undone within ten seconds doubles the wait before the next try, so the resolution does not flip back and forth.

## Scene inspection

`inspectScene` (`static/js/render/scene-inspection.js`), which `view.inspect()` runs on the live scene, looks the scene over for what breaks rendering without an error. Each issue has a code, a level, the object's path of names and a detail. Errors and warnings make the report not clean; notes do not.

| Code | Level | What it means |
|---|---|---|
| `nan_transform` | error | A world matrix is not finite: the object vanishes. |
| `nan_geometry` | error | A vertex position is not finite: the mesh's bounds are NaN and it flickers or vanishes. |
| `nan_uniform` | error | A shader uniform is NaN: the material draws black. |
| `ground_layer` | error | A coplanar ground layer writes depth, lacks its polygon offset, is not depth-tested or casts a shadow (see `LAYER` in `render/scene.js`). |
| `cascade_lights` | error | The scene has a number of shadowed directional lights other than three, which turns the sun's cascades off. |
| `below_ground` | warning | Geometry reaches more than 5 cm under the ground. |
| `lod_unregistered`, `lod_stale` | warning | A scenery chunk was added with `scene.add` instead of `view.addScenery`, or still switches in every pass. |
| `empty_draw` | warning | A visible mesh has nothing to draw. |
| `batch_full` | warning | A batch has no room for another instance. |
| `oversize_texture` | warning | A texture is larger than the GPU's limit (when the limit is given). |
| `batch_spare`, `instances_spare` | note | A batch or instanced mesh has over eight times the room it uses. |
| `many_lights` | note | More than eight point and spot lights are lit. |
| `never_culled`, `unnamed_root`, `duplicate_root` | note | A mesh is drawn in every pass, or a top-level object has no name or shares one, so profiles cannot tell it apart. |

Without a browser, `scripts/render_inspect.mjs` builds a bundled map's static scenery in Node and inspects it:

```sh
scripts/boat-check.sh -- node --experimental-default-type=module scripts/render_inspect.mjs --memory --census
scripts/boat-check.sh -- node --experimental-default-type=module scripts/render_inspect.mjs --map 623b012bc8b5 --json --top 5
```

`--memory` adds the memory under each part of the scene and `--census` its meshes, instances and triangles; `--list` prints the map keys; `--strict` fails on a warning too. The exit status is 1 for an error or a builder that throws.

## Profiler and looks options

`scripts/render_profile.py` (and `scripts/render_compare.sh`, which passes its arguments on) takes:

- `--inspect`: run the scene inspection in each case; an error fails the run.
- `--cameras`: also measure one frame's draw calls and triangles from every camera view.
- `--csv FILE`: write the records as CSV, a row a case with a column for each pass's draws.
- `--fail-pass shadow=90`: a draw budget for one pass on the last server (repeatable).
- `--fail-increase 5`: fail a case whose draw calls on the last server exceed the first server's by more than 5%.

`scripts/render_looks.py` takes `--manifest` (a `looks.json` with each shot's cost, camera, preset and inspection), `--index` (an HTML contact sheet), `--inspect`, `--list`, and the camera options `--orbit-view`, `--heading-up`, `--chase-distance`, `--detail-scale` and `--shots`.

In the console, `view.qualityReport()` says what the preset comes to on this display, `view.shadowReport()` lists each cascade's reach and texel size, and `memoryByRoot`, `memoryDiff` (`render/gpu-memory.js`), `sceneCensus` and `censusDiff` (`render/scene-census.js`) say where the memory and the triangles are and what a change added.
