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
const CAMERA_MODES = ["chase", "orbit", "hood", "top", "far", "cinematic"];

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
const SHADOW_HALF = 70; // meters of shadow coverage around the car

function skyMaterial() {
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
      cloudCover: { value: 0 },
      cloudLit: { value: new THREE.Color() },
      cloudShade: { value: new THREE.Color() },
      cloudTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      uniform vec3 zenith, horizon, groundColor, glowColor, sunColor, sunDir, cloudLit, cloudShade;
      uniform float sunGlow, stars, cloudCover, cloudTime;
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
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizon, zenith, pow(clamp(h, 0.0, 1.0), 0.5));
        // the warm band along the horizon on the sun's side at dawn and dusk
        vec2 across = normalize(d.xz + 1e-5), sunFlat = normalize(sunDir.xz + 1e-5);
        float toward = max(dot(across, sunFlat), 0.0);
        col += glowColor * (0.25 + 0.75 * pow(toward, 4.0)) * exp(-max(h, 0.0) * 7.0);
        col = mix(col, groundColor, 1.0 - smoothstep(-0.08, 0.0, h));
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * sunGlow * (pow(s, 1400.0) * 40.0 + pow(s, 60.0) * 0.35 + pow(s, 6.0) * 0.12);
        if (stars > 0.0 && h > 0.0) {
          vec3 cell = floor(d * 900.0);
          float r = hash3(cell);
          float tw = 0.3 + 0.7 * hash3(cell + 7.0);
          col += vec3(0.85, 0.9, 1.0) * step(0.9986, r) * tw * stars * smoothstep(0.0, 0.3, h) * 0.55;
          // the moon, high in the south-east
          float m = dot(d, normalize(vec3(0.35, 0.72, 0.6)));
          col += vec3(0.75, 0.8, 0.9) * stars * (smoothstep(0.99985, 0.99992, m) * 1.6 + pow(max(m, 0.0), 400.0) * 0.12);
        }
        // A drifting cloud deck projected onto a flat ceiling, so cells shrink toward the horizon.
        // A second sample nudged toward the sun estimates self-shadowing: the sunward edges of each
        // cloud catch the light and the far sides fall into shade, with a silver rim near the sun.
        // Derivatives are taken outside the branch, where every pixel of a quad computes them.
        vec2 uv = d.xz / (max(h, 0.0) + 0.12) * 1.35 + vec2(cloudTime * 0.010, cloudTime * 0.004);
        float fw = max(length(dFdx(uv)), length(dFdy(uv)));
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
          col = mix(col, cloud, cover * smoothstep(0.0, 0.16, h) * 0.96);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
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
    const sun = new THREE.DirectionalLight(0xfff0dc, 3.0);
    sun.castShadow = true;
    Object.assign(sun.shadow.camera, {
      left: -SHADOW_HALF,
      right: SHADOW_HALF,
      top: SHADOW_HALF,
      bottom: -SHADOW_HALF,
      near: 1,
      far: 800,
    });
    sun.shadow.camera.updateProjectionMatrix();
    // Shadows follow the shadow camera's own layers, so wet frames (whose shadows render during
    // the mirror pass) still cast from objects the mirror skips.
    sun.shadow.camera.layers.enable(MIRROR_SKIP_LAYER);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = 2.5;
    this.sun = sun;
    this.keyDir = new THREE.Vector3(-0.52, 0.6, 0.6).normalize();
    this.scene.add(sun, sun.target);

    const [x0, y0, x1, y1] = extent;
    const size = Math.max(x1 - x0, y1 - y0) + 6000;
    const grassMap = grassTexture().clone();
    const grassMat = snowable(
      withMacroVariation(new THREE.MeshStandardMaterial({ map: grassMap, roughness: 0.95, metalness: 0 }), 0.06, 0.3),
      "grass",
    );
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), grassMat);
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
    this.quality = Object.hasOwn(QUALITY, name) ? name : "high";
    const q = QUALITY[this.quality];
    const dpr = window.devicePixelRatio;
    const pixelRatio = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, q.pixelRatio) : 1;
    if (this.renderer.getPixelRatio() !== pixelRatio) this.renderer.setPixelRatio(pixelRatio);
    if (this.sun.shadow.mapSize.x !== q.shadowMap) {
      this.sun.shadow.mapSize.set(q.shadowMap, q.shadowMap);
      this.sun.shadow.dispose();
      this.sun.shadow.map = null;
      this.sun.shadow.mapPass = null;
      this.sun.shadow.needsUpdate = true;
    }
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
    return this.quality;
  }

  // Sky, fog, the key light (sun or moon), fill light, reflections, and exposure for a time of day
  // and weather (see atmosphere.js).
  setAtmosphere(a) {
    this.atmosphere = a;
    const u = this.sky.material.uniforms;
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
    this.scene.background.copy(a.fogColor);
    this.scene.fog.color.copy(a.fogColor);
    this.scene.fog.density = a.fogDensity;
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
    this.reflection?.setRain(a.weather === "rain" ? 1 : 0);
    lighting.sunDir.value.copy(a.sun.dir);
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
    this.renderer.toneMappingExposure = a.exposure * 2 ** THREE.MathUtils.clamp(this.look.exposure, -16, 16);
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

  // Keep the shadow map centered on the car, snapped to whole shadow texels so edges do not shimmer
  // as it moves.
  followShadow(x, y) {
    const { fwd, right, up } = this._basis;
    const texel = (2 * SHADOW_HALF) / this.sun.shadow.mapSize.x;
    const c = this.shadowCenter.set(x, 0, -y);
    const a = Math.round(c.dot(right) / texel) * texel;
    const b = Math.round(c.dot(up) / texel) * texel;
    const f = c.dot(fwd);
    const snapped = this.shadowSnap.copy(right).multiplyScalar(a).addScaledVector(up, b).addScaledVector(fwd, f);
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(this.keyDir, 400);
    this.sun.target.updateMatrixWorld();
  }

  resize() {
    const w = Math.max(1, window.innerWidth),
      h = Math.max(1, window.innerHeight);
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

  toggleCamera() {
    return this.setCamera(CAMERA_MODES[(CAMERA_MODES.indexOf(this.mode) + 1) % CAMERA_MODES.length]);
  }

  setCamera(mode) {
    this.mode = CAMERA_MODES.includes(mode) ? mode : "chase";
    this.snapCamera = true; // snap rather than swoop between very different views
    this.cameraPitch = 0;
    this.cameraRoll = 0;
    if (this.mode === "cinematic") this.cinematic.reset();
    return this.mode;
  }

  updateCamera(ego, dt) {
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const fx = Math.cos(ego.psi),
      fy = Math.sin(ego.psi);
    const target = (this.cameraTarget ??= new THREE.Vector3());
    const look = (this.cameraAim ??= new THREE.Vector3());
    const up = (this.cameraUp ??= new THREE.Vector3()).set(0, 1, 0);
    let lerp = 1 - 0.002 ** dt;
    let fov = this.mode === "hood" ? 64 : 58;
    if (this.mode === "cinematic") {
      const shot = this.cinematic.pose(ego, dt, this.vehicleHeight);
      target.set(shot.position[0], shot.position[2], -shot.position[1]);
      look.set(shot.look[0], shot.look[2], -shot.look[1]);
      fov = shot.fov;
      if (shot.cut) this.snapCamera = true;
      lerp = 1 - shot.lag ** dt;
    } else if (this.mode === "orbit") {
      const pose = this.orbit.pose(ego, this.vehicleHeight);
      target.set(pose.x, pose.z, -pose.y);
      look.set(pose.look[0], pose.look[2], -pose.look[1]);
      lerp = 1; // Direct manipulation: no spring lag while dragging, still follows the car.
    } else if (this.mode === "top") {
      target.set(ego.x, 130, -ego.y);
      look.set(ego.x, 0, -ego.y);
      up.set(0, 0, -1);
      lerp = 1 - 0.02 ** dt;
    } else if (this.mode === "far") {
      target.set(ego.x - fx * 28, 17, fy * 28 - ego.y);
      look.set(ego.x + fx * 12, 0.5, -ego.y - fy * 12);
    } else if (this.mode === "hood") {
      // at the base of the windshield, looking down the road over the hood
      const hood = this.vehicleCamera || { x: 2.05, y: 1.32 };
      target.set(ego.x + fx * hood.x, hood.y, -ego.y - fy * hood.x);
      look.set(ego.x + fx * 30, hood.y - 0.42, -ego.y - fy * 30);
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
      const extra = Math.max(0, (ego.spec?.length || 4.5) - 4.5);
      target.set(
        ego.x - fx * (8 + extra),
        3.1 + Math.max(0, (this.vehicleHeight || 1.45) - 1.45),
        fy * (8 + extra) - ego.y,
      );
      look.set(ego.x + fx * 8, 1.1, -ego.y - fy * 8);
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
    if (this.camera.fov !== fov) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    this.sky.position.copy(this.camera.position);
    this.followShadow(ego.x, ego.y);
  }

  render(dt = 0, photoMode = false) {
    if (Number.isFinite(dt) && dt > 0) lighting.time.value += dt;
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
    try {
      // Wet frames update shadows in the first scene pass (the reflection), then reuse those same
      // fresh maps in the main pass. Dry frames update them in the main pass as usual.
      if (this.reflection.render()) this.renderer.shadowMap.autoUpdate = false;
      if (this.post) this.post.render();
      else {
        this.renderer.setRenderTarget(null);
        this.renderer.render(this.scene, this.camera);
      }
    } finally {
      this.renderer.shadowMap.autoUpdate = shadows;
    }
  }

  addScenery(object) {
    object.traverse((child) => {
      if (child.isLOD) {
        child.autoUpdate = false;
        this.sceneryLODs.add(child);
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
