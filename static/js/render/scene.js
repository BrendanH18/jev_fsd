// Renderer, sky, sun (or moon), ground, post-processing, and the cameras. Sim coordinates (x east,
// y north, z up) map to Three.js as (x, z, -y).
//
// Ground-level layers (grass, sidewalks, asphalt, markings) are coplanar, so instead of lifting
// them apart by millimeters (which z-fights at a distance) they are drawn first, in a fixed
// order over a single depth-writing ground plane. Surface color layers do not rewrite depth, so
// coplanar triangle interpolation cannot make the AO's reconstructed ground normals shimmer.

import * as THREE from "three";
import { grassTexture, setMaxAnisotropy, withMacroVariation } from "./textures.js";
import { snowable } from "./weather.js";
import { PostFX, QUALITY } from "./post.js";
import { atmosphereFor, lighting, updateNightMaterials } from "./atmosphere.js";
import { GroundReflection, MIRROR_SKIP_LAYER } from "./reflection.js";
import { buildBackdrop, tintBackdrop } from "./backdrop.js";
import { OrbitCamera } from "./orbit-camera.js";
import { setMultiDraw } from "./batching.js";
import { CinematicCamera } from "./cinematic-camera.js";
import { ChaseCamera } from "./chase-camera.js";
import { ViewRigs } from "./view-rigs.js";
import { clipPlanes, describeCamera, finitePose, fovForAspect } from "./camera-lens.js";
import { groundFootprint, screenToGround, worldToScreen } from "./screen-space.js";
import { inspectScene } from "./scene-inspection.js";
import { sceneCensus } from "./scene-census.js";
import { describeAtmosphere } from "./atmosphere-report.js";
import { estimateGPUMemory, viewTargets } from "./gpu-memory.js";

export const toThree = (x, y, z = 0) => new THREE.Vector3(x, z, -y);

// Three's PCF filter takes five shadow taps on a disk rotated by per-pixel noise. Nothing here
// accumulates frames to average that noise away, so partly shadowed surfaces (the dappled inside
// of every tree crown above all) wore a fixed screen-space dot pattern that crawled as the camera
// moved. A fixed 3x3 tent of hardware-filtered compares is about as soft and has no noise.
const NOISY_PCF =
  /float phi = interleavedGradientNoise\( gl_FragCoord\.xy \) \* PI2;\s*shadow = \(\s*(?:texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( \d, 5, phi \) \* radius, shadowCoord\.z \) \)\s*\+?\s*){5}\) \* 0\.2;/;
export const STABLE_PCF = `vec2 tap = texelSize * max( shadowRadius * 0.5, 0.5 );
				shadow = 0.0;
				for ( int sx = - 1; sx <= 1; sx ++ ) for ( int sy = - 1; sy <= 1; sy ++ ) {
					float w = ( 2.0 - abs( float( sx ) ) ) * ( 2.0 - abs( float( sy ) ) );
					shadow += w * texture( shadowMap, vec3( shadowCoord.xy + vec2( sx, sy ) * tap, shadowCoord.z ) );
				}
				shadow /= 16.0;`;
if (NOISY_PCF.test(THREE.ShaderChunk.shadowmap_pars_fragment)) {
  THREE.ShaderChunk.shadowmap_pars_fragment = THREE.ShaderChunk.shadowmap_pars_fragment.replace(NOISY_PCF, STABLE_PCF);
} else if (!THREE.ShaderChunk.shadowmap_pars_fragment.includes(STABLE_PCF)) {
  console.warn("scene: PCF shadow chunk changed; keeping Three's default filter");
}

// Cascaded sun shadows. The sun is three directional lights that share one direction: the first
// carries all of the light, and each casts a shadow map of its own around the car, from a crisp
// near cascade to a coarse far one. Each pixel takes its shadow from the finest cascade that
// covers it, blending across a band at each cascade's edge, and the far cascade fades out
// rather than cutting off. The two helper lights add no light. Only a scene with exactly three
// shadowed directional lights (the driving scene) takes this path.
const DIR_SHADOW =
  /(#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS \)\s*directionalLightShadow = directionalLightShadows\[ i \];\s*)(directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \],[^;]*;)(\s*#endif\s*)(RE_Direct\([^;]*;)/;
export const CASCADE_SHADOW = `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS == 3
	float sunCascadeEdge( const in vec4 coord ) {
		vec2 uv = coord.xy / coord.w;
		return min( min( uv.x, 1.0 - uv.x ), min( uv.y, 1.0 - uv.y ) );
	}
	float sunCascadeShadow() {
		float shadow = 0.0, rest = 1.0, w;
		w = smoothstep( 0.0, 0.05, sunCascadeEdge( vDirectionalShadowCoord[ 0 ] ) );
		if ( w > 0.0 ) shadow += w * getShadow( directionalShadowMap[ 0 ], directionalLightShadows[ 0 ].shadowMapSize, directionalLightShadows[ 0 ].shadowIntensity, directionalLightShadows[ 0 ].shadowBias, directionalLightShadows[ 0 ].shadowRadius, vDirectionalShadowCoord[ 0 ] );
		rest -= w;
		w = rest * smoothstep( 0.0, 0.05, sunCascadeEdge( vDirectionalShadowCoord[ 1 ] ) );
		if ( w > 0.0 ) shadow += w * getShadow( directionalShadowMap[ 1 ], directionalLightShadows[ 1 ].shadowMapSize, directionalLightShadows[ 1 ].shadowIntensity, directionalLightShadows[ 1 ].shadowBias, directionalLightShadows[ 1 ].shadowRadius, vDirectionalShadowCoord[ 1 ] );
		rest -= w;
		w = rest * smoothstep( 0.0, 0.18, sunCascadeEdge( vDirectionalShadowCoord[ 2 ] ) );
		if ( w > 0.0 ) shadow += w * getShadow( directionalShadowMap[ 2 ], directionalLightShadows[ 2 ].shadowMapSize, directionalLightShadows[ 2 ].shadowIntensity, directionalLightShadows[ 2 ].shadowBias, directionalLightShadows[ 2 ].shadowRadius, vDirectionalShadowCoord[ 2 ] );
		return shadow + rest - w;
	}
#endif
`;
function patchCascades() {
  const chunks = THREE.ShaderChunk;
  if (chunks.lights_fragment_begin.includes("sunCascadeShadow()")) return true;
  if (!DIR_SHADOW.test(chunks.lights_fragment_begin)) {
    console.warn("scene: directional light chunk changed; using a single sun shadow map");
    return false;
  }
  chunks.lights_fragment_begin = chunks.lights_fragment_begin.replace(
    DIR_SHADOW,
    (_all, open, shade, close, direct) => `${open}#if NUM_DIR_LIGHT_SHADOWS == 3
		#if UNROLLED_LOOP_INDEX == 0
		directLight.color *= ( directLight.visible && receiveShadow ) ? sunCascadeShadow() : 1.0;
		#endif
		#else
		${shade}
		#endif${close}#if NUM_DIR_LIGHT_SHADOWS != 3 || UNROLLED_LOOP_INDEX == 0 || UNROLLED_LOOP_INDEX >= NUM_DIR_LIGHT_SHADOWS
		${direct}
		#endif`,
  );
  chunks.shadowmap_pars_fragment += CASCADE_SHADOW;
  return true;
}
export const CASCADES_PATCHED = patchCascades();

// Cascade layout around the car: half-width of each square shadow map (m), how far ahead of the
// car along the camera's view it is centred (m), and how many frames pass between its updates.
// Fixed sizes keep the maps from shimmering as the camera turns; whole-texel snapping keeps them
// still as the car moves.
export const SUN_CASCADES = CASCADES_PATCHED
  ? [
      { half: 18, ahead: 6, every: 1 },
      { half: 50, ahead: 40, every: 2 },
      { half: 130, ahead: 110, every: 4 },
    ]
  : [{ half: 70, ahead: 0, every: 1 }];
// Shadow map size per cascade for each quality preset (Ultra no longer needs one 4096² map).
// Below this key-light intensity (moonlight behind cloud) shadows are invisible and are not drawn.
export const FAINT_KEY = 0.06;
// Seconds for the exposure to adapt most of the way to a new light.
export const EXPOSURE_ADAPT_S = 0.6;
export const CASCADE_MAP = { low: 1024, high: 2048, ultra: 2048 };

// Aerial perspective. Exponential fog thins with height, so rooftops and towers rise out of a fog
// bank (the denser the fog, the shallower its layer), and in lit materials the fog toward the key
// light glows with its colour, as haze does toward a low sun.
export const FOG_BANK_M = 90;
const FOG_PATCH = {
  fog_pars_vertex: "\n#ifdef USE_FOG\n\tvarying vec3 vFogRay;\n#endif",
  fog_vertex: "\n#ifdef USE_FOG\n\tvFogRay = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;\n#endif",
  fog_pars_fragment: `
#ifdef USE_FOG
	varying vec3 vFogRay;
	float fogHeightScale( float density ) {
		float H = mix( 260.0, 28.0, smoothstep( 0.002, 0.02, density ) );
		float a = abs( cameraPosition.y ) / H, b = abs( cameraPosition.y + vFogRay.y ) / H;
		return abs( b - a ) < 1e-3 ? exp( - a ) : ( exp( - min( a, b ) ) - exp( - max( a, b ) ) ) / abs( b - a );
	}
	// Thick fog lies in banks: denser over some blocks, thinner over others, from noise at the
	// middle and the end of the ray (FOG_BANK_M across), so it thickens and clears as you drive.
	float fogBankHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
	float fogBankNoise( vec2 p ) {
		vec2 i = floor( p ), f = fract( p );
		f = f * f * ( 3.0 - 2.0 * f );
		return mix( mix( fogBankHash( i ), fogBankHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( fogBankHash( i + vec2( 0.0, 1.0 ) ), fogBankHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
	}
	float fogBanks( float density ) {
		float k = smoothstep( 0.006, 0.018, density );
		if ( k <= 0.0 ) return 1.0;
		vec2 mid = ( cameraPosition.xz + vFogRay.xz * 0.5 ) / ${FOG_BANK_M.toFixed(1)}, end = ( cameraPosition.xz + vFogRay.xz ) / ${FOG_BANK_M.toFixed(1)};
		float n = 0.5 * fogBankNoise( mid ) + 0.5 * fogBankNoise( end + 3.7 );
		return mix( 1.0, 0.55 + 0.9 * n, k );
	}
#endif`,
};
export const FOG_SUN_SCATTER = 0.06;
function patchFog() {
  const chunks = THREE.ShaderChunk;
  if (chunks.fog_fragment.includes("fogHeightScale")) return true;
  const exp2 = "float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );";
  const blend = "gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );";
  if (!chunks.fog_fragment.includes(exp2) || !chunks.fog_fragment.includes(blend)) {
    console.warn("scene: fog chunk changed; keeping Three's uniform fog");
    return false;
  }
  for (const [name, text] of Object.entries(FOG_PATCH)) chunks[name] += text;
  chunks.fog_fragment = chunks.fog_fragment
    .replace(
      exp2,
      "float fogDepth = vFogDepth * fogHeightScale( fogDensity ) * fogBanks( fogDensity );\n\t\tfloat fogFactor = 1.0 - exp( - fogDensity * fogDensity * fogDepth * fogDepth );",
    )
    .replace(
      blend,
      `vec3 fogTint = fogColor;
	#if defined( FOG_LIT ) && NUM_DIR_LIGHTS > 0
		float fogSun = dot( normalize( - vViewPosition ), directionalLights[ 0 ].direction );
		fogTint += directionalLights[ 0 ].color * ( ${FOG_SUN_SCATTER} * 0.0795775 * 0.51 / pow( 1.49 - 1.4 * fogSun, 1.5 ) );
	#endif
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );`,
    );
  chunks.lights_pars_begin = `#define FOG_LIT\n${chunks.lights_pars_begin}`;
  return true;
}
export const FOG_PATCHED = patchFog();

export const LAYER = {
  sky: -100,
  grass: -50,
  water: -46,
  sidewalk: -40,
  curb: -38,
  asphalt: -30,
  patch: -28,
  islandCurb: -27,
  island: -26,
  marking: -20,
  pool: -10,
};
// The views the camera control steps through, in order, and the views only `setCamera` reaches
// (scripts/render_looks.py --camera, the console): the rear window and the front wheel.
export const CAMERA_MODES = Object.freeze(["chase", "orbit", "hood", "top", "far", "cinematic"]);
export const EXTRA_CAMERA_MODES = Object.freeze(["rear", "wheel"]);
// Three.js coordinates back to sim coordinates (the inverse of toThree), as [x, y, z].
export const fromThree = (v) => [v.x, -v.z, v.y];

// The base plane, `size` metres square, in cells of at most GRASS_CELL_M. As a single quad, kilometres
// across, a software renderer's depth error on it was more than the colour layers' bias and hid whole
// roads near the camera.
const GRASS_CELL_M = 120;
export function grassGeometry(size) {
  const cells = Math.ceil(size / GRASS_CELL_M);
  return new THREE.PlaneGeometry(size, size, cells, cells);
}

// Only the base plane writes depth. Color layers use a small raster depth bias to pass the test
// against that plane, retaining depth tests against other geometry without stacking depth errors.
export function groundLayer(mesh, order) {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    m.depthTest = true;
    m.depthFunc = THREE.LessEqualDepth;
    m.depthWrite = order === LAYER.grass;
    m.polygonOffset = order !== LAYER.grass;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -1;
  }
  mesh.renderOrder = order;
  // Facing up, a ground layer is invisible to the wet-road mirror below it: skip it there.
  mesh.layers.set(MIRROR_SKIP_LAYER);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return mesh;
}

// A one-degree change moves the reflected sun enough to refresh the prefiltered sky.
const ENVIRONMENT_SUN_DOT = Math.cos(THREE.MathUtils.degToRad(1));
export function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: {
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      groundColor: { value: new THREE.Color() },
      glowColor: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() },
      sunGlow: { value: 1 },
      stars: { value: 0 },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      moonDir: { value: new THREE.Vector3(0.35, 0.72, 0.6).normalize() },
      cloudCover: { value: 0 },
      cloudLit: { value: new THREE.Color() },
      cloudShade: { value: new THREE.Color() },
      cloudTime: { value: 0 },
      physical: { value: 0 },
      haze: { value: 1 },
      twilight: { value: 0 },
      hazeHeight: { value: 0.1 },
      fogTint: { value: new THREE.Color() },
      cityGlow: { value: new THREE.Color() },
      cirrusCover: { value: 0 },
      cirrusLit: { value: new THREE.Color() },
      venusDir: { value: new THREE.Vector3(0, -1, 0) },
      venusLevel: { value: 0 },
      sunRays: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 zenith, horizon, groundColor, glowColor, sunColor, sunDir, moonDir, cloudLit, cloudShade, fogTint, cityGlow, cirrusLit, venusDir;
      uniform float sunGlow, stars, cloudCover, cloudTime, physical, haze, twilight, hazeHeight, cirrusCover, venusLevel, sunRays;
      varying vec3 vDir;
      float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      // fw is the pixel footprint in noise cells. An octave whose cells are narrower than about two
      // pixels cannot be drawn without aliasing (the deck's cells shrink without limit toward the
      // horizon), so each one fades to its mean value before it reaches that size.
      float fbm(vec2 p, float fw) {
        float sum = 0.0, amp = 0.5;
        mat2 turn = mat2(1.6, 1.2, -1.2, 1.6);
        for (int i = 0; i < 5; i++) {
          sum += amp * (fw < 0.5 ? mix(0.5, vnoise(p), 1.0 - smoothstep(0.2, 0.5, fw)) : 0.5);
          p = turn * p; amp *= 0.5; fw *= 2.0;
        }
        return sum;
      }
      // a point of light at a direction, r radians across
      float lamp(vec3 d, vec3 at, float r) { return 1.0 - smoothstep(r * 0.35, r, length(d - at)); }
      float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
      // Relative air mass along a direction (Kasten and Young), 1 at the zenith, about 38 at the horizon.
      float airMass(float c) {
        c = clamp(c, 0.0, 1.0);
        return 1.0 / (c + 0.50572 * pow(max(96.07995 - degrees(acos(c)), 1e-3), -1.6364));
      }
      // Sunlight scattered once toward the eye by air molecules (Rayleigh) and haze (Mie), after the
      // sunlight has crossed its own air mass. Mirrored by skyScatter in atmosphere.js.
      vec3 scatterSky(vec3 d, vec3 s) {
        const vec3 betaR = vec3(5.8e-6, 13.5e-6, 33.1e-6);
        float betaM = 8e-6 * haze;
        vec3 tau = betaR * 8000.0 + betaM * 1200.0;
        float c = dot(d, s);
        float phaseR = 0.0596831 * (1.0 + c * c);
        float phaseM = 0.0795775 * 0.4224 / pow(1.5776 - 1.52 * c, 1.5);
        return exp(-tau * airMass(s.y)) * (betaR * phaseR + betaM * phaseM) / (betaR + betaM) * (1.0 - exp(-tau * airMass(d.y)));
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.5));
        // the warm band along the horizon on the sun's side at dawn and dusk
        vec2 across = normalize(d.xz + 1e-5), sunFlat = normalize(sunDir.xz + 1e-5);
        float toward = max(dot(across, sunFlat), 0.0);
        col += glowColor * (0.25 + 0.75 * pow(toward, 4.0)) * exp(-max(h, 0.0) * 7.0);
        // The clear daytime sky keeps the tuned brightness from horizon to zenith but takes its
        // colour and its variation around the sky from single scattering: brighter and whiter
        // toward the sun, deepest blue a quarter-turn away, reddened when the sun is low.
        if (physical > 0.0) {
          vec3 up = normalize(vec3(d.x, max(h, 0.02), d.z));
          float level = sqrt(max(1.0 - up.y * up.y, 0.0));
          vec3 side = vec3(-sunFlat.y * level, up.y, sunFlat.x * level);
          vec3 lit = scatterSky(up, sunDir), ref = scatterSky(side, sunDir);
          float angular = clamp(luma(lit) / max(luma(ref), 1e-6), 0.6, 6.0);
          vec3 hue = mix(col / max(luma(col), 1e-5), lit / max(luma(lit), 1e-6), 0.6);
          col = mix(col, luma(col) * angular * hue, physical);
        }
        // Twilight: the pink Belt of Venus above the Earth's blue shadow, opposite the sun.
        if (twilight > 0.0) {
          float anti = max(-dot(across, sunFlat), 0.0);
          float beltAt = (h - 0.07) / 0.05;
          float belt = exp(-beltAt * beltAt);
          col += vec3(0.55, 0.3, 0.34) * belt * anti * twilight * luma(horizon);
          col = mix(col, col * vec3(0.7, 0.76, 0.95), (1.0 - smoothstep(0.0, 0.05, h)) * anti * twilight * 0.6);
        }
        // the city's light reflected by a clear night sky, low over the rooftops
        col += cityGlow * exp(-max(h, 0.0) * 9.0);
        // aerial perspective: near the horizon the sky turns to the fog the ground fades into
        col = mix(col, fogTint, exp(-max(h, 0.0) / hazeHeight));
        col = mix(col, groundColor, 1.0 - smoothstep(-0.08, 0.0, h));
        // The sun: a limb-darkened disk and its glow (the physical sky already brightens around it).
        // Near the horizon refraction lifts its lower limb more than its upper one, so a setting
        // sun is squashed into an oval.
        float c = dot(d, sunDir);
        float s = max(c, 0.0);
        vec3 fromSun = d - sunDir;
        float squash = mix(1.0, 0.8, 1.0 - smoothstep(0.0, 0.09, sunDir.y));
        fromSun.y /= squash;
        float limb = clamp(dot(fromSun, fromSun) * 0.5 / 1.6e-5, 0.0, 1.0);
        float disk = (1.0 - smoothstep(0.82, 1.0, limb)) * (0.4 + 0.6 * sqrt(1.0 - limb));
        float glow = mix(pow(s, 60.0) * 0.35 + pow(s, 6.0) * 0.12, pow(s, 600.0) * 0.5, physical);
        col += sunColor * sunGlow * (disk * 40.0 + glow);
        // Crepuscular rays: with a low sun behind broken cloud, shafts of lit haze fan out from it
        // across the lower sky, with the cloud shadows between them.
        if (sunRays > 0.0 && s > 0.0) {
          vec3 rel = normalize(d - sunDir * c + 1e-5);
          vec3 sideA = normalize(cross(sunDir, vec3(0.0, 1.0, 0.0)) + 1e-5);
          vec3 sideB = cross(sunDir, sideA);
          float around = atan(dot(rel, sideB), dot(rel, sideA));
          float shafts = vnoise(vec2(around * 7.0, cloudTime * 0.02)) * 0.65 + vnoise(vec2(around * 19.0, 3.0)) * 0.35;
          float reach = pow(s, 5.0) * (1.0 - smoothstep(0.0, 0.45, max(h, 0.0)));
          col += sunColor * sunRays * reach * (smoothstep(0.42, 0.7, shafts) - 0.35) * 0.22;
        }
        if (stars > 0.0 && h > 0.0) {
          vec3 cell = floor(d * 900.0);
          float r = hash3(cell);
          // each star scintillates at its own rate, more near the horizon where the air is thicker
          float flicker = 0.5 + 0.5 * sin(cloudTime * (1.3 + 3.1 * hash3(cell + 13.0)) + 6.2832 * hash3(cell + 29.0));
          float tw = (0.3 + 0.7 * hash3(cell + 7.0)) * mix(1.0, 0.55 + 0.45 * flicker, 0.35 + 0.5 * (1.0 - h));
          // stars differ in colour (blue-white to orange) and a few in every hundred are bright
          vec3 starTone = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.82, 0.62), hash3(cell + 41.0));
          float bright = 1.0 + 2.2 * step(0.97, hash3(cell + 53.0));
          // the city's light washes all but the brightest stars out of the low sky
          float polluted = clamp(luma(cityGlow) * 25.0, 0.0, 1.0) * (1.0 - smoothstep(0.08, 0.5, h));
          float seen = mix(1.0, step(2.0, bright) * 0.6, polluted);
          col += starTone * step(0.9986, r) * tw * bright * seen * stars * smoothstep(0.0, 0.3, h) * 0.55;
          // The Milky Way: a pale band of unresolved stars across the dark part of the sky, mottled, with
          // a dark rift along its middle. City light hides it near the horizon.
          const vec3 pole = vec3(0.5393, 0.4903, -0.6849);
          vec3 bandA = normalize(cross(pole, vec3(0.0, 1.0, 0.0))), bandB = cross(pole, bandA);
          float across = dot(d, pole);
          vec2 along = vec2(dot(d, bandA), dot(d, bandB));
          float mottle = vnoise(along * 6.0 + across * 7.0) * 0.6 + vnoise(along * 15.0 - across * 13.0 + 5.0) * 0.4;
          float rift = smoothstep(0.35, 0.8, vnoise(along * 5.0 + vec2(across * 9.0, 9.0))) * exp(-across * across * 260.0);
          float band = exp(-across * across * 34.0) * (0.35 + 0.9 * mottle) * (1.0 - 0.7 * rift);
          col += vec3(0.66, 0.72, 0.9) * band * stars * (1.0 - 0.8 * polluted) * smoothstep(0.05, 0.4, h) * 0.05;
          // A shooting star now and then: a streak that runs down the sky for under a second.
          float slot = floor(cloudTime / 20.0), mt = (cloudTime - slot * 20.0) / 0.8;
          if (mt < 1.0 && hash2(vec2(slot, 3.0)) < 0.6) {
            float az = 6.2832 * hash2(vec2(slot, 5.0));
            vec3 from = normalize(vec3(cos(az), 0.45 + 0.5 * hash2(vec2(slot, 7.0)), sin(az)));
            vec3 way = vec3(hash2(vec2(slot, 11.0)) - 0.5, -0.45, hash2(vec2(slot, 13.0)) - 0.5);
            way = normalize(way - from * dot(way, from));
            vec3 rel = d - normalize(from + way * mt * 0.4);
            float behind = -dot(rel, way);
            float streak = step(0.0, behind) * (1.0 - smoothstep(0.0, 0.15, behind)) * (1.0 - smoothstep(0.0006, 0.002, length(rel + way * behind)));
            col += vec3(0.9, 0.95, 1.0) * streak * sin(mt * 3.1416) * stars * 1.6;
          }
          // An airliner on its way over: red and green wingtips and a double white flash.
          float flight = floor(cloudTime / 95.0), ft = cloudTime - flight * 95.0;
          float course = 6.2832 * hash2(vec2(flight, 17.0)), abeam = hash2(vec2(flight, 19.0)) - 0.5;
          vec3 ahead = vec3(cos(course), 0.0, sin(course)), starboard = vec3(-ahead.z, 0.0, ahead.x);
          vec3 plane = ahead * (ft / 95.0 - 0.5) * 4.0 + starboard * abeam * 1.4 + vec3(0.0, 0.6, 0.0);
          if (dot(d, normalize(plane)) > 0.9998) {
            float beat = fract(ft / 1.3);
            float flash = step(beat, 0.05) + step(0.12, beat) * step(beat, 0.17);
            vec3 lights = vec3(1.0, 0.12, 0.08) * lamp(d, normalize(plane - starboard * 0.0026), 0.0016)
              + vec3(0.1, 1.0, 0.3) * lamp(d, normalize(plane + starboard * 0.0026), 0.0016)
              + vec3(1.0) * flash * 3.0 * lamp(d, normalize(plane - ahead * 0.0012), 0.0024);
            col += lights * stars * 0.9 * smoothstep(0.03, 0.12, h);
          }
          // The moon, lit on the side that faces the sun (so it shows its phase), with darker maria,
          // the faint earthshine on its dark side and a soft corona through haze.
          float m = dot(d, moonDir);
          float moonDisk = smoothstep(0.99985, 0.99992, m);
          float moonLit = 1.0;
          if (moonDisk > 0.0) {
            vec3 mRight = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
            vec3 mUp = cross(mRight, moonDir);
            vec2 q = vec2(dot(d, mRight), dot(d, mUp)) / 0.0155;
            vec3 surface = normalize(q.x * mRight + q.y * mUp - sqrt(max(1.0 - dot(q, q), 0.0)) * moonDir);
            float maria = smoothstep(0.45, 0.7, vnoise(q * 2.3 + 4.0) * 0.7 + vnoise(q * 5.1) * 0.3);
            moonLit = mix(0.04, 1.0, smoothstep(-0.06, 0.1, dot(surface, sunDir))) * (1.0 - 0.32 * maria);
          }
          col += vec3(0.75, 0.8, 0.9) * stars * (moonDisk * 1.6 * moonLit + pow(max(m, 0.0), 400.0) * 0.12 + pow(max(m, 0.0), 40.0) * 0.025 * haze);
        }
        // the evening (or morning) star, low in the twilight near where the sun went down
        if (venusLevel > 0.0) {
          float v = dot(d, venusDir);
          col += vec3(1.0, 0.97, 0.9) * venusLevel * (smoothstep(0.999992, 0.999998, v) * 6.0 + pow(max(v, 0.0), 20000.0) * 0.6) * smoothstep(0.0, 0.03, h);
        }
        // A drifting cloud deck projected onto a flat ceiling, so cells shrink toward the horizon.
        // A second sample nudged toward the sun estimates self-shadowing: the sunward edges of each
        // cloud catch the light and the far sides fall into shade, with a silver rim near the sun.
        // Derivatives are taken outside the branch, where every pixel of a quad computes them.
        vec2 uv = d.xz / (max(h, 0.0) + 0.12) * 1.35 + vec2(cloudTime * 0.010, cloudTime * 0.004);
        float fw = max(length(dFdx(uv)), length(dFdy(uv)));
        // High cirrus on a fair day: thin streaks drawn out along the upper wind, far above the
        // cumulus, which stay lit pink and gold for a while after the sun has set.
        // Contrails: two aircraft trails across a fair sky, each a thin line along a great circle
        // that spreads and fades along its length, drifting slowly with the upper wind.
        if (cirrusCover > 0.0 && h > 0.0) {
          for (int k = 0; k < 2; k++) {
            float fk = float(k);
            vec3 plane = normalize(vec3(sin(fk * 2.4 + 0.7), 0.35 + 0.2 * fk, cos(fk * 2.4 + 0.7)) + vec3(0.0, 0.0, cloudTime * 0.0004));
            float off = abs(dot(d, plane));
            vec3 along = normalize(cross(plane, vec3(0.0, 1.0, 0.0)) + 1e-5);
            float run = dot(d, along) * 0.5 + 0.5;
            float width = mix(0.0015, 0.006, run);
            float trail = (1.0 - smoothstep(width * 0.4, width, off)) * smoothstep(0.05, 0.3, run) * (1.0 - smoothstep(0.75, 0.95, run));
            col = mix(col, cirrusLit, trail * cirrusCover * 0.55 * smoothstep(0.05, 0.25, h));
          }
        }
        // (derivatives outside the branch, as for the cumulus below)
        vec2 cuv = d.xz / (max(h, 0.0) + 0.05) * 0.5 + vec2(cloudTime * 0.004, cloudTime * 0.0015);
        vec2 streak = vec2(cuv.x * 0.35 + cuv.y * 0.9, cuv.y * 0.35 - cuv.x * 0.9) * vec2(1.0, 7.0);
        float cfw = max(length(dFdx(streak)), length(dFdy(streak)));
        if (cirrusCover > 0.0 && h > 0.0) {
          float wisps = fbm(streak, cfw);
          float thin = smoothstep(0.52, 0.8, wisps) * (0.5 + 0.5 * fbm(cuv * 0.6 + 7.0, cfw * 0.1));
          col = mix(col, cirrusLit, thin * cirrusCover * smoothstep(0.02, 0.2, h) * 0.75);
        }
        if (cloudCover > 0.0 && h > 0.0) {
          float n = fbm(uv, fw);
          float edge = mix(0.60, 0.28, cloudCover);
          // Storm decks close into a continuous sheet with softer, lower-contrast mottling.
          float sheet = smoothstep(0.7, 1.0, cloudCover);
          float cover = max(smoothstep(edge, edge + 0.16, n), sheet * 0.92);
          float toSun = fbm(uv + sunFlat * 0.18, fw);
          float lit = clamp(0.62 + (n - toSun) * 5.0 * (1.0 - 0.55 * sheet) - sheet * (0.55 - n), 0.0, 1.0);
          vec3 cloud = mix(cloudShade, cloudLit, lit);
          cloud += cloudLit * (pow(s, 10.0) * 0.9 + pow(s, 3.0) * 0.15) * (1.0 - cover * 0.6);
          // on a clear night the clouds passing the moon catch a silver edge
          cloud += vec3(0.5, 0.55, 0.65) * pow(max(dot(d, moonDir), 0.0), 12.0) * stars * 0.25 * (1.0 - cover * 0.5);
          // distant clouds sink into the haze along the horizon instead of ending in sharp cells
          cloud = mix(cloud, fogTint, (1.0 - smoothstep(0.0, 0.3, h)) * 0.5);
          col = mix(col, cloud, cover * smoothstep(0.0, 0.16, h) * 0.96);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Copy one atmosphere (atmosphere.js) into the sky material's uniforms.
export function setSkyUniforms(u, a) {
  u.zenith.value.copy(a.sky.zenith);
  u.horizon.value.copy(a.sky.horizon);
  u.groundColor.value.copy(a.sky.ground);
  u.glowColor.value.copy(a.sky.glow);
  u.sunColor.value.copy(a.sky.sun);
  u.sunDir.value.copy(a.sun.dir);
  u.sunGlow.value = a.sunGlow;
  u.stars.value = a.stars;
  u.cloudCover.value = a.clouds.cover;
  u.cloudLit.value.copy(a.clouds.lit);
  u.cloudShade.value.copy(a.clouds.shade);
  // (a sky material from before the scattering model has none of these)
  if (a.scatter && u.physical) {
    u.physical.value = a.scatter.physical;
    u.haze.value = a.scatter.haze;
    u.twilight.value = a.scatter.twilight;
    u.hazeHeight.value = a.scatter.hazeHeight;
    u.cityGlow.value.copy(a.scatter.cityGlow);
    u.fogTint.value.copy(a.fogColor);
    u.moonDir.value.copy(a.moon.dir);
  }
  if (a.cirrus && u.cirrusCover) {
    u.cirrusCover.value = a.cirrus.cover;
    u.cirrusLit.value.copy(a.cirrus.lit);
    u.venusDir.value.copy(a.venus.dir);
    u.venusLevel.value = a.venus.level;
    u.sunRays.value = a.sunRays;
  }
}

// The graphics preset a name asks for, whatever its case and spacing ("Ultra"), or null for no preset.
export function presetName(name) {
  const key = typeof name === "string" ? name.trim().toLowerCase() : "";
  return Object.hasOwn(QUALITY, key) ? key : null;
}

export class SceneView {
  constructor(canvas, extent, { quality = "high" } = {}) {
    this.canvas = canvas;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = renderer;
    // Scenery built after this draws through BatchedMesh where multi-draw exists (batching.js).
    this.multiDraw = setMultiDraw(renderer);
    setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.sceneryLODs = new Set();
    this.scene.background = new THREE.Color();
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.0016);
    this.camera = new THREE.PerspectiveCamera(58, 1, 0.3, 6000);
    this.camera.layers.enable(MIRROR_SKIP_LAYER);
    this.mode = "chase";
    this.orbit = new OrbitCamera();
    this.cinematic = new CinematicCamera();
    this.chase = new ChaseCamera();
    // Photo-mode adjustments on top of the atmosphere's own exposure and grade (0 = as lit).
    this.look = { exposure: 0, contrast: 0, saturation: 0, vignette: 0 };
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();
    this.drawingBufferSize = new THREE.Vector2();
    this.shadowCenter = new THREE.Vector3();
    this.shadowSnap = new THREE.Vector3();
    this.rendererSize = new THREE.Vector2();

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(4500, 32, 16), skyMaterial());
    this.sky.renderOrder = LAYER.sky;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.environmentScene = new THREE.Scene();
    const environmentMaterial = this.sky.material.clone();
    environmentMaterial.uniforms = { ...this.sky.material.uniforms, stars: { value: 0 } };
    environmentMaterial.depthTest = true;
    this.environmentScene.add(new THREE.Mesh(this.sky.geometry, environmentMaterial));
    this.environmentGenerator = new THREE.PMREMGenerator(renderer);
    this.environmentTarget = null;
    this.environmentSun = new THREE.Vector3();

    this.hemi = new THREE.HemisphereLight(0xcfe0f2, 0x6c7358, 0.55);
    this.scene.add(this.hemi);
    // The sun (or moon) and its shadow cascades: the first light carries the light, the others
    // only cast their cascade's shadow map (see SUN_CASCADES).
    this.cascades = SUN_CASCADES.map((cascade, i) => {
      const light = i === 0 ? new THREE.DirectionalLight(0xfff0dc, 3.0) : new THREE.DirectionalLight(0x000000, 0);
      light.name = `sun-cascade-${i}`;
      light.castShadow = true;
      Object.assign(light.shadow.camera, {
        left: -cascade.half,
        right: cascade.half,
        top: cascade.half,
        bottom: -cascade.half,
        near: 1,
        far: 800,
      });
      light.shadow.camera.updateProjectionMatrix();
      // Shadows follow the shadow camera's own layers, so wet frames (whose shadows render during
      // the mirror pass) still cast from objects the mirror skips.
      light.shadow.camera.layers.enable(MIRROR_SKIP_LAYER);
      light.shadow.bias = -0.0004;
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = true;
      this.scene.add(light, light.target);
      return light;
    });
    this.sun = this.cascades[0];
    this.shadowFrame = 0;
    this.shadowLook = new THREE.Vector3();
    this.keyDir = new THREE.Vector3(-0.52, 0.6, 0.6).normalize();

    const [x0, y0, x1, y1] = extent;
    const size = Math.max(x1 - x0, y1 - y0) + 6000;
    const grassMap = grassTexture().clone();
    const grassMat = snowable(
      withMacroVariation(new THREE.MeshStandardMaterial({ map: grassMap, roughness: 0.95, metalness: 0 }), 0.06, 0.3),
      "grass",
    );
    const ground = new THREE.Mesh(grassGeometry(size), grassMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
    grassMap.repeat.set(size / 14, size / 14);
    groundLayer(ground, LAYER.grass);
    this.scene.add(ground);
    this.backdrop = buildBackdrop(new THREE.Vector3((x0 + x1) / 2, 0, -(y0 + y1) / 2));
    this.scene.add(this.backdrop);

    this.post = null;
    this.reflection = new GroundReflection(renderer, this.scene, this.camera);
    this.setQuality(quality);
    this.setAtmosphere(atmosphereFor(15.5, "dry"));
    window.addEventListener("resize", () => this.resize());
  }

  setQuality(name) {
    this.quality = presetName(name) ?? "high";
    const q = QUALITY[this.quality];
    const dpr = window.devicePixelRatio;
    const pixelRatio = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, q.pixelRatio) : 1;
    if (this.renderer.getPixelRatio() !== pixelRatio) this.renderer.setPixelRatio(pixelRatio);
    const shadowMap = CASCADE_MAP[this.quality];
    for (const light of this.shadowLights()) {
      if (light.shadow.mapSize.x === shadowMap) continue;
      light.shadow.mapSize.set(shadowMap, shadowMap);
      light.shadow.dispose();
      light.shadow.map = null;
      light.shadow.mapPass = null;
      light.shadow.needsUpdate = true;
    }
    this.tuneShadows();
    if (q.post) {
      if (this.post) this.post.setAO(q.ao);
      else this.post = new PostFX(this.renderer, this.scene, this.camera, { ao: q.ao });
    }
    if (!q.post && this.post) {
      this.post.dispose();
      this.post = null;
    }
    this.reflection.enabled = q.post;
    this.reflection.resolutionScale = q.reflectionScale;
    this.applyCoverage();
    this.resize();
    if (this.atmosphere) {
      this.post?.setBloom(this.atmosphere.bloom.strength, this.atmosphere.bloom.threshold);
      this.applyLook();
    }
    // (the programs the new preset needs, its sample counts and coverage among them, compile in
    // parallel now where the browser can, rather than one by one in the next frame)
    if (this.renderer.extensions?.has?.("KHR_parallel_shader_compile")) this.precompile();
    return this.quality;
  }

  // Sky, fog, the key light (sun or moon), fill light, reflections, and exposure for a time of day
  // and weather (see atmosphere.js).
  setAtmosphere(a) {
    this.atmosphere = a;
    // the eye adapts to a change of light over a moment (render), starting from the first light
    if (!Number.isFinite(this.exposure)) this.exposure = a.exposure;
    setSkyUniforms(this.sky.material.uniforms, a);
    this.scene.background.copy(a.fogColor);
    this.scene.fog.color.copy(a.fogColor);
    this.scene.fog.density = a.fogDensity;
    const turned = this.keyDir.angleTo(a.key.dir) > 1e-3;
    this.keyDir.copy(a.key.dir);
    this.sun.color.copy(a.key.color);
    this.sun.intensity = a.key.intensity;
    this.hemi.color.copy(a.hemi.sky);
    this.hemi.groundColor.copy(a.hemi.ground);
    this.hemi.intensity = a.hemi.intensity;
    this.scene.environmentIntensity = a.env;
    if (this.post) this.post.setBloom(a.bloom.strength, a.bloom.threshold);
    this.applyLook();
    tintBackdrop(this.backdrop, a);
    lighting.night.value = a.night;
    lighting.wet.value = a.wet;
    lighting.mist.value = a.mist ?? 0;
    lighting.dew.value = a.dew ?? 0;
    lighting.late.value = a.late ?? 0;
    lighting.closed.value = a.closed ?? 0;
    // drifting cloud shadows on the ground under a broken deck (a closed deck already dims the sun)
    lighting.clouds.value = (a.cloud ?? 0) < 0.5 ? (a.clouds?.cover ?? 0) : 0;
    this.reflection?.setRain(a.weather === "rain" ? 1 : 0);
    lighting.sunDir.value.copy(a.sun.dir);
    this.tuneShadows(turned);
    updateNightMaterials();
    if (
      !this.environmentTarget ||
      this.environmentWeather !== a.weather ||
      this.environmentSun.dot(a.sun.dir) < ENVIRONMENT_SUN_DOT
    ) {
      const next = this.environmentGenerator.fromScene(this.environmentScene, 0.02, 0.1, 1000);
      this.scene.environment = next.texture;
      this.environmentTarget?.dispose();
      this.environmentTarget = next;
      this.environmentSun.copy(a.sun.dir);
      this.environmentWeather = a.weather;
    }
    this._basis = this.lightBasis();
  }

  // Ease the exposure toward the atmosphere's over about a second, as eyes adjust, so a change of
  // weather or a jump of the clock does not flash the whole frame.
  adaptExposure(dt) {
    const target = this.atmosphere?.exposure;
    if (!Number.isFinite(target) || !Number.isFinite(this.exposure) || this.exposure === target) return;
    const next = this.exposure + (target - this.exposure) * (1 - Math.exp(-dt / EXPOSURE_ADAPT_S));
    this.exposure = Math.abs(next - target) < 1e-3 ? target : next;
    this.applyLook();
  }

  // Exposure in stops and grade offsets chosen in photo mode, layered on the current atmosphere.
  setLook(changes = {}) {
    for (const [key, value] of Object.entries(changes))
      if (Object.hasOwn(this.look, key) && Number.isFinite(value)) this.look[key] = value;
    this.applyLook();
    return { ...this.look };
  }

  applyLook() {
    const a = this.atmosphere;
    if (!a) return;
    const exposure = Number.isFinite(this.exposure) ? this.exposure : a.exposure;
    this.renderer.toneMappingExposure = exposure * 2 ** THREE.MathUtils.clamp(this.look.exposure, -16, 16);
    if (this.post) {
      const g = a.grade;
      this.post.setGrade({
        contrast: Math.max(0.5, g.contrast + this.look.contrast),
        saturation: Math.max(0, g.saturation + this.look.saturation),
        tint: g.tint,
        vignette: THREE.MathUtils.clamp(g.vignette + this.look.vignette, 0, 1),
      });
    }
  }

  lightBasis() {
    const fwd = this.keyDir.clone().negate();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
    return { fwd, right, up };
  }

  shadowLights() {
    return this.cascades ?? [this.sun];
  }

  // Softer, paler sun shadows under cloud, with each cascade's filter radius and normal offset set
  // from its texel size, so the penumbra is the same width in metres in every cascade and neither
  // the near cascade's fine texels nor the far one's coarse ones show as acne or a visible seam.
  tuneShadows(redraw = true) {
    const cloud = this.atmosphere?.cloud ?? 0;
    const penumbra = 0.035 * (1 + 2.5 * cloud);
    this.shadowsFaint = (this.sun?.intensity ?? 1) < FAINT_KEY;
    this.shadowLights().forEach((light, i) => {
      const cascade = SUN_CASCADES[i] ?? SUN_CASCADES[0];
      const texel = (2 * cascade.half) / light.shadow.mapSize.x;
      light.shadow.normalBias = 0.6 * texel;
      light.shadow.radius = THREE.MathUtils.clamp(penumbra / texel, 1, 4) * 2;
      light.shadow.intensity = this.shadowsFaint ? 0 : 1 - 0.35 * cloud;
      if (redraw) light.userData.stale = true;
    });
  }

  // Keep each cascade centred on the car (moved ahead of it along the camera's view), snapped to
  // whole shadow texels so edges do not shimmer as it moves. A cascade whose centre jumps (a camera
  // change or a replay seek) is redrawn at once rather than waiting for its turn.
  followShadow(x, y) {
    const { fwd, right, up } = this._basis;
    const look = this.camera?.getWorldDirection(this.shadowLook);
    const flat = look ? Math.hypot(look.x, look.z) : 0;
    const ax = flat > 0.2 ? look.x / flat : 0,
      az = flat > 0.2 ? look.z / flat : 0;
    this.shadowLights().forEach((light, i) => {
      const cascade = SUN_CASCADES[i] ?? SUN_CASCADES[0];
      const texel = (2 * cascade.half) / light.shadow.mapSize.x;
      const c = this.shadowCenter.set(x + ax * cascade.ahead, 0, -y + az * cascade.ahead);
      const a = Math.round(c.dot(right) / texel) * texel;
      const b = Math.round(c.dot(up) / texel) * texel;
      const f = c.dot(fwd);
      const snapped = this.shadowSnap.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(fwd, f);
      const last = light.userData.shadowCenter;
      if (!last) light.userData.shadowCenter = snapped.clone();
      else {
        if (last.distanceToSquared(snapped) > (cascade.half * 0.15) ** 2) light.userData.stale = true;
        last.copy(snapped);
      }
      light.target.position.copy(snapped);
      light.position.copy(snapped).addScaledVector(this.keyDir, 400);
      light.target.updateMatrixWorld();
    });
  }

  // Refresh each cascade on its own cadence (the far ones change least from frame to frame), and
  // any cascade that moved, resized or changed direction at once. A skipped cascade keeps both its
  // map and the matrix it was drawn with, so its shadows stay put until it is redrawn.
  scheduleShadows() {
    const frame = this.shadowFrame++;
    this.shadowLights().forEach((light, i) => {
      const every = (SUN_CASCADES[i] ?? SUN_CASCADES[0]).every;
      light.shadow.autoUpdate = false;
      // a key light too faint to cast a visible shadow (a cloudy night) draws no shadow passes;
      // the maps are redrawn as soon as it is bright enough again
      if (this.shadowsFaint && light.shadow.map) {
        light.userData.stale = true;
        return;
      }
      if (light.userData.stale || (frame + i) % every === 0) light.shadow.needsUpdate = true;
      light.userData.stale = false;
    });
  }

  // Draw at a fixed size in CSS pixels instead of the window's (an embedded preview, a still at a
  // set size); `setViewport()` follows the window again. Sizes are whole pixels of at least 1.
  setViewport(width = null, height = null) {
    const ok = (v) => Number.isFinite(v) && v >= 1;
    this.viewport = ok(width) && ok(height) ? { width: Math.floor(width), height: Math.floor(height) } : null;
    this.resize();
    return this.viewport ? { ...this.viewport } : null;
  }

  resize() {
    const w = Math.max(1, this.viewport?.width ?? window.innerWidth),
      h = Math.max(1, this.viewport?.height ?? window.innerHeight);
    const current = this.renderer.getSize(this.rendererSize);
    if (current.x !== w || current.y !== h) this.renderer.setSize(w, h, false);
    if (this.camera.aspect !== w / h) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    const size = this.renderer.getDrawingBufferSize(this.drawingBufferSize);
    if (this.post) this.post.setSize(size.x, size.y);
    if (this.reflection) this.reflection.setSize(size.x, size.y);
  }

  // The next view in CAMERA_MODES (`step` 1) or the one before (`step` -1). From a view outside
  // that list (EXTRA_CAMERA_MODES) it goes to the first, or backwards to the last.
  toggleCamera(step = 1) {
    const n = CAMERA_MODES.length,
      at = CAMERA_MODES.indexOf(this.mode),
      back = step < 0;
    const next = at < 0 ? (back ? n - 1 : 0) : (at + (back ? n - 1 : 1)) % n;
    return this.setCamera(CAMERA_MODES[next]);
  }

  // Cut the cinematic view to its next shot now. False in any other view.
  nextShot() {
    if (this.mode !== "cinematic") return false;
    this.cinematic.skip();
    return true;
  }

  // The camera as plain data in sim coordinates (camera-lens.js describeCamera), with the cinematic
  // shot on screen when that view is up.
  cameraState() {
    this.camera.updateMatrixWorld();
    const state = describeCamera(this.camera, { mode: this.mode, look: this.camLook });
    if (this.mode === "cinematic") state.shot = this.cinematic.info();
    return state;
  }

  setCamera(mode) {
    this.mode = CAMERA_MODES.includes(mode) || EXTRA_CAMERA_MODES.includes(mode) ? mode : "chase";
    this.snapCamera = true; // snap rather than swoop between very different views
    this.cameraPitch = 0;
    this.cameraRoll = 0;
    if (this.mode === "cinematic") this.cinematic.reset();
    this.chase?.reset();
    this.rigs?.reset();
    return this.mode;
  }

  updateCamera(ego, dt) {
    // A car whose position or heading is not a finite number (a failed step) has nowhere to put a
    // camera: keep the last good view. One such frame used to turn the eased camera position into
    // NaN for good, leaving a blank scene until the view was changed.
    if (!finitePose(ego)) return false;
    if (
      !Number.isFinite(this.camPos.x + this.camPos.y + this.camPos.z + this.camLook.x + this.camLook.y + this.camLook.z)
    )
      this.snapCamera = true;
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const target = (this.cameraTarget ??= new THREE.Vector3());
    const look = (this.cameraAim ??= new THREE.Vector3());
    const up = (this.cameraUp ??= new THREE.Vector3()).set(0, 1, 0);
    let lerp = 1 - 0.002 ** dt;
    let fov = this.mode === "hood" ? 64 : 58,
      roof = 0; // the tallest tower under the overhead camera
    const rigs = (this.rigs ??= new ViewRigs()),
      motion = this.cameraMotion !== false;
    // A car that was placed somewhere else (a replay seek, a restart) is cut to, not flown to: the
    // eased camera used to cross the map for a second to catch up.
    if (rigs.jumped(ego)) this.snapCamera = true;
    const place = (pose) => {
      target.set(pose.position[0], pose.position[2], -pose.position[1]);
      look.set(pose.look[0], pose.look[2], -pose.look[1]);
    };
    if (this.mode === "cinematic") {
      const shot = this.cinematic.pose(ego, dt, this.vehicleHeight, motion);
      target.set(shot.position[0], shot.position[2], -shot.position[1]);
      look.set(shot.look[0], shot.look[2], -shot.look[1]);
      fov = shot.fov;
      if (shot.cut) this.snapCamera = true;
      lerp = 1 - shot.lag ** dt;
    } else if (this.mode === "orbit") {
      // (photo mode's lens keeps the car its size in the frame: the camera dollies to match)
      const pose = this.orbit.pose(ego, this.vehicleHeight, dt, {
        motion,
        fov: this.photoFov > 0 ? this.photoFov : null,
      });
      target.set(pose.x, pose.z, -pose.y);
      look.set(pose.look[0], pose.look[2], -pose.look[1]);
      lerp = 1; // Direct manipulation: no spring lag while dragging, still follows the car.
    } else if (this.mode === "top") {
      const pose = rigs.top(ego, dt, motion, this.roofAt);
      place(pose);
      roof = pose.roof;
      // north up, or with `topHeadingUp` set the way the car is going (view-rigs.js topUp)
      const [ux, uy] = rigs.topUp(ego, dt, this.topHeadingUp === true, motion);
      up.set(ux, 0, -uy);
      lerp = 1 - 0.02 ** dt;
    } else if (this.mode === "far") {
      place(rigs.far(ego, dt, motion));
    } else if (this.mode === "rear") {
      place(rigs.rear(ego, this.vehicleHeight || 1.45));
      fov = 64;
      lerp = 1;
    } else if (this.mode === "wheel") {
      place(rigs.wheel(ego));
      fov = 64;
      lerp = 1;
    } else if (this.mode === "hood") {
      // at the base of the windshield, looking down the road over the hood (render/view-rigs.js)
      place(rigs.hood(ego, dt, this.vehicleCamera || { x: 2.05, y: 1.32 }, motion));
      if (this.cameraMotion !== false) {
        const smooth = 1 - Math.exp(-8 * dt);
        this.cameraPitch =
          (this.cameraPitch || 0) +
          (THREE.MathUtils.clamp((Number.isFinite(ego.ax) ? ego.ax : 0) * 0.006, -0.035, 0.025) -
            (this.cameraPitch || 0)) *
            smooth;
        this.cameraRoll =
          (this.cameraRoll || 0) +
          (THREE.MathUtils.clamp((Number.isFinite(ego.latAccel) ? ego.latAccel : 0) * 0.005, -0.03, 0.03) -
            (this.cameraRoll || 0)) *
            smooth;
        look.y += this.cameraPitch * 30;
        up.set(Math.sin(ego.psi) * this.cameraRoll, 1, Math.cos(ego.psi) * this.cameraRoll).normalize();
      } else {
        this.cameraPitch = 0;
        this.cameraRoll = 0;
      }
      lerp = 1;
    } else {
      this.chase ??= new ChaseCamera();
      // (`chaseDistance`: a closer or further chase camera, 1 when unset: chase-camera.js chaseScale)
      const pose = this.chase.pose(
        ego,
        dt,
        this.vehicleHeight || 1.45,
        this.cameraMotion !== false,
        this.chaseDistance ?? 1,
      );
      target.set(pose.position[0], pose.position[2], -pose.position[1]);
      look.set(pose.look[0], pose.look[2], -pose.look[1]);
      fov = pose.fov;
    }
    if (this.snapCamera !== false) {
      this.snapCamera = false;
      this.camPos.copy(target);
      this.camLook.copy(look);
    }
    this.camPos.lerp(target, lerp);
    this.camLook.lerp(look, lerp);
    this.camera.position.copy(this.camPos);
    this.camera.up.copy(up);
    this.camera.lookAt(this.camLook);
    // photo mode's field of view (ui/photo-mode.js) is taken as chosen; any other lens widens in a
    // portrait window so the view across stays wide enough to drive by (camera-lens.js)
    if (this.photoFov > 0) fov = this.photoFov;
    else fov = fovForAspect(fov, this.camera.aspect);
    const clip = clipPlanes(this.mode, this.camPos.y - roof - 2);
    if (this.camera.fov !== fov || this.camera.near !== clip.near || this.camera.far !== clip.far) {
      this.camera.fov = fov;
      this.camera.near = clip.near;
      this.camera.far = clip.far;
      this.camera.updateProjectionMatrix();
    }
    this.sky.position.copy(this.camera.position);
    this.followShadow(ego.x, ego.y);
    return true;
  }

  // A point in sim coordinates as a place on screen: { x, y } in CSS pixels from the top left of the
  // view, `visible` when it is in front of the camera and inside the frame, and its distance in
  // metres (screen-space.js). For labels and markers drawn over the 3D view.
  worldToScreen(x, y, z = 0) {
    const size = this.renderer.getSize(this.rendererSize);
    return worldToScreen(this.camera, x, y, z, size.x, size.y);
  }

  // The point on the ground (sim coordinates, z = 0) under a place on screen, or null where the
  // view shows sky. For tools that pick a place on the road.
  screenToGround(px, py) {
    const size = this.renderer.getSize(this.rendererSize);
    return screenToGround(this.camera, px, py, size.x, size.y);
  }

  // The patch of ground in view: its corners in sim coordinates, with the far side cut off at
  // `reach` metres where the view runs to the horizon.
  groundFootprint(reach = 300) {
    return groundFootprint(this.camera, reach);
  }

  // Each sun shadow cascade as plain data: how far it reaches, its map, the size of one shadow
  // texel on the ground, how often it is redrawn and how soft and strong its shadows are now.
  shadowReport() {
    return this.shadowLights().map((light, i) => {
      const cascade = SUN_CASCADES[i] ?? SUN_CASCADES[0];
      const map = light.shadow.mapSize.x;
      return {
        name: light.name || `cascade-${i}`,
        half_m: cascade.half,
        ahead_m: cascade.ahead,
        every_frames: cascade.every,
        map,
        texel_m: (2 * cascade.half) / map,
        radius: light.shadow.radius,
        normal_bias: light.shadow.normalBias,
        intensity: light.shadow.intensity,
        drawn: !!light.shadow.map,
        stale: !!light.userData.stale,
        faint: !!this.shadowsFaint,
      };
    });
  }

  // What the graphics preset in use comes to on this display, as plain data.
  qualityReport() {
    const q = QUALITY[this.quality];
    return {
      quality: this.quality,
      pixel_ratio: this.renderer.getPixelRatio(),
      resolution_scale: this.resolutionScale ?? 1,
      post: !!this.post,
      ambient_occlusion: !!(this.post && q.ao),
      samples: this.post ? this.post.sceneRT.samples : null,
      reflection: !!this.reflection?.enabled,
      reflection_scale: q.reflectionScale,
      shadow_map: CASCADE_MAP[this.quality],
      cascades: this.shadowLights().length,
      multi_draw: !!this.multiDraw,
      detail_scale: this.detailScale ?? 1,
    };
  }

  // Keep scenery detailed out to `scale` times its usual distance (0.25 to 4; 1 is as built): more
  // for a still or a film, less on a slow machine. Scenery added later takes the same scale.
  setDetailScale(scale = 1) {
    this.detailScale = Number.isFinite(scale) ? THREE.MathUtils.clamp(scale, 0.25, 4) : 1;
    for (const lod of this.sceneryLODs) this.applyDetailScale(lod);
    return this.detailScale;
  }

  applyDetailScale(lod) {
    const far = lod.levels?.[1];
    if (!far) return;
    lod.userData.farDistance ??= far.distance;
    far.distance = lod.userData.farDistance * (this.detailScale ?? 1);
  }

  // How many scenery chunks show their detailed mesh and how many their distant one this frame.
  lodReport() {
    let near = 0,
      far = 0;
    for (const lod of this.sceneryLODs) {
      if (lod.levels?.[0]?.object.visible) near++;
      else far++;
    }
    return { chunks: this.sceneryLODs.size, near, far, detail_scale: this.detailScale ?? 1 };
  }

  // Everything the view can say about itself in one record of plain data: the camera, the preset,
  // the light, the shadows, the scenery detail, what the scene holds, the memory it uses and the
  // inspection's verdict. For a bug report, a screenshot's caption or a tool's manifest.
  report() {
    const inspection = this.inspect();
    return {
      camera: this.cameraState(),
      quality: this.qualityReport(),
      atmosphere: describeAtmosphere(this.atmosphere),
      shadows: this.shadowReport(),
      scenery: this.lodReport(),
      census: sceneCensus(this.scene),
      memory: estimateGPUMemory(this.scene, { targets: viewTargets(this) }),
      inspection: {
        clean: inspection.clean,
        errors: inspection.errors,
        warnings: inspection.warnings,
        notes: inspection.notes,
        counts: inspection.counts,
      },
    };
  }

  // Look the scene over for what breaks rendering quietly (scene-inspection.js): non-finite
  // transforms and vertices, broken ground layers, a lost shadow cascade path and the rest.
  inspect(options = {}) {
    return inspectScene(this.scene, { view: this, ...options });
  }

  render(dt = 0, photoMode = false) {
    if (Number.isFinite(dt) && dt > 0) {
      lighting.time.value += dt;
      this.adaptExposure(dt);
    }
    this.sky.material.uniforms.cloudTime.value = lighting.time.value;
    this.camera.updateMatrixWorld();
    // Select detail once from the viewing camera. A mirrored camera must not change the meshes
    // between the reflection, shadow and main passes within the same frame.
    for (const lod of this.sceneryLODs) {
      let root = lod;
      while (root.parent) root = root.parent;
      if (root === this.scene) lod.update(this.camera, photoMode);
      else this.sceneryLODs.delete(lod);
    }
    const shadows = this.renderer.shadowMap.autoUpdate;
    if (this.shadowLights) this.scheduleShadows();
    // (with the counters left to add up across the frame, as `?stats=1` does, the mirror's share)
    const info = this.renderer.info,
      counting = this.passDraws && info.autoReset === false,
      start = counting ? info.render.calls : 0;
    try {
      // Wet frames update shadows in the first scene pass (the reflection), then reuse those same
      // fresh maps in the main pass. Dry frames update them in the main pass as usual.
      if (this.reflection.render()) this.renderer.shadowMap.autoUpdate = false;
      if (counting) this.passDraws.mirror = info.render.calls - start;
      if (this.post) this.post.render();
      else {
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.scene, this.camera);
      }
    } finally {
      this.renderer.shadowMap.autoUpdate = shadows;
    }
  }

  // Compile every material the scene holds before the first frame, in parallel where the browser
  // offers KHR_parallel_shader_compile, so the first frames do not stall linking shader programs one
  // by one. Without the extension the programs compile at once, while the loading screen is up
  // rather than in the first frame. Resolves after `timeoutMs` at the latest (whatever is still
  // compiling then finishes on use), and true once everything has compiled.
  precompile(timeoutMs = 4000) {
    const renderer = this.renderer;
    if (!renderer.extensions?.has?.("KHR_parallel_shader_compile")) {
      if (!renderer.compile) return Promise.resolve(false);
      try {
        renderer.compile(this.scene, this.camera);
        return Promise.resolve(true);
      } catch {
        return Promise.resolve(false);
      }
    }
    const compile = renderer.compileAsync?.(this.scene, this.camera);
    if (!compile) return Promise.resolve(false);
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    return Promise.race([compile.then(() => true), timeout])
      .catch(() => false)
      .finally(() => clearTimeout(timer));
  }

  addScenery(object) {
    object.traverse((child) => {
      if (child.isLOD) {
        child.autoUpdate = false;
        this.sceneryLODs.add(child);
        if ((this.detailScale ?? 1) !== 1) this.applyDetailScale(child);
      }
    });
    this.scene.add(object);
    this.applyCoverage(object);
  }

  // Cut-out materials marked coverageEdges use alpha to coverage only where the scene target is
  // multisampled. On a single-sample target (Ultra keeps one for ambient occlusion) Three no longer
  // discards the partly transparent edge texels, and they sparkle across every tree crown. The wet-road
  // mirror pass draws the same materials, so it takes the main target's sample count.
  applyCoverage(root = this.scene) {
    const on = this.post ? this.post.sceneRT.samples > 0 : !!this.renderer.getContextAttributes?.()?.antialias;
    this.reflection?.setSamples(this.post ? this.post.sceneRT.samples : 0);
    root.traverse((o) => {
      if (!o.material) return;

      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m?.userData.coverageEdges && m.alphaToCoverage !== on) {
          m.alphaToCoverage = on;
          m.needsUpdate = true;
        }
      }
    });
  }
}
