// Cascaded sun shadows, the physical sky and aerial perspective (static/js/render/scene.js and
// atmosphere.js), without a GPU: the shader patches, the cascade layout and schedule, and the sky
// model's numbers. The same shaders are compiled and drawn in WebGL by static/tests/render-light-tests.js.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(specifier.replace("three/addons/", "examples/jsm/"), vendor).href, context);
    return next(specifier, context);
  },
});
globalThis.window ??= { devicePixelRatio: 1, addEventListener() {} };

const THREE = await import("three");
const scene = await import("../static/js/render/scene.js");
const { airMass, atmosphereFor, lighting, MOON_DIR, skyScatter } = await import("../static/js/render/atmosphere.js");
const { buildBackdrop } = await import("../static/js/render/backdrop.js");
const {
  CASCADE_MAP,
  CASCADE_SHADOW,
  CASCADES_PATCHED,
  EXPOSURE_ADAPT_S,
  FAINT_KEY,
  FOG_PATCHED,
  SceneView,
  SUN_CASCADES,
  skyMaterial,
} = scene;

let passed = 0;
function test(_name, fn) {
  fn();
  passed++;
}

const chunks = THREE.ShaderChunk;

test("the directional-light and fog chunks are patched once, with Three's own code kept for other scenes", () => {
  assert.equal(CASCADES_PATCHED, true);
  assert.equal(FOG_PATCHED, true);
  assert.equal(chunks.lights_fragment_begin.split("sunCascadeShadow()").length, 2);
  assert.equal(chunks.shadowmap_pars_fragment.split(CASCADE_SHADOW).length, 2);
  // a scene without exactly three shadowed directional lights keeps the ordinary per-light shadow
  assert.match(
    chunks.lights_fragment_begin,
    /#else\s*directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( directionalShadowMap\[ i \]/,
  );
  // the helper cascades add no light of their own
  assert.match(chunks.lights_fragment_begin, /NUM_DIR_LIGHT_SHADOWS != 3 \|\| UNROLLED_LOOP_INDEX == 0/);
  assert.match(chunks.fog_fragment, /fogHeightScale\( fogDensity \)/);
  assert.match(chunks.fog_fragment, /defined\( FOG_LIT \) && NUM_DIR_LIGHTS > 0/);
  assert.equal(chunks.lights_pars_begin.startsWith("#define FOG_LIT"), true);
  assert.match(chunks.fog_vertex, /vFogRay = /);
  assert.match(chunks.fog_pars_fragment, /varying vec3 vFogRay;/);
});

test("the cascade shader blends each cascade into the next and fades the last one out", () => {
  // finest first; the leftover weight after the far cascade is unshadowed light
  assert.match(CASCADE_SHADOW, /return shadow \+ rest - w;/);
  assert.match(CASCADE_SHADOW, /smoothstep\( 0\.0, 0\.18, sunCascadeEdge\( vDirectionalShadowCoord\[ 2 \] \) \)/);
});

test("three nested cascades reach from crisp near the car to 220 m and beyond", () => {
  assert.equal(SUN_CASCADES.length, 3);
  const [near, mid, far] = SUN_CASCADES;
  assert.equal(near.ahead - near.half <= -10 && near.ahead + near.half >= 20, true);
  assert.equal(mid.ahead + mid.half >= 75, true);
  assert.equal(far.ahead + far.half >= 220, true);
  assert.deepEqual(
    SUN_CASCADES.map((c) => c.every),
    [1, 2, 4],
  );
  // the near cascade's texels are far finer than the old single ±70 m map's at 2048
  assert.equal((2 * near.half) / CASCADE_MAP.high < 140 / 2048 / 3, true);
  assert.deepEqual(CASCADE_MAP, { low: 1024, high: 2048, ultra: 2048 });
});

function cascadeView(atmosphere = atmosphereFor(15.5, "dry")) {
  const view = Object.assign(Object.create(SceneView.prototype), {
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(58, 1.6, 0.3, 6000),
    keyDir: atmosphere.key.dir.clone(),
    shadowCenter: new THREE.Vector3(),
    shadowSnap: new THREE.Vector3(),
    shadowLook: new THREE.Vector3(),
    shadowFrame: 0,
    atmosphere,
    look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 },
  });
  view.cascades = SUN_CASCADES.map(() => {
    const light = new THREE.DirectionalLight();
    light.shadow.mapSize.set(2048, 2048);
    return light;
  });
  view.sun = view.cascades[0];
  view._basis = view.lightBasis();
  return view;
}

test("each cascade sits ahead of the car along the camera's view, snapped to its own texels", () => {
  const view = cascadeView();
  view.camera.position.set(100, 3, -50);
  view.camera.lookAt(140, 1, -50); // looking east
  view.camera.updateMatrixWorld();
  view.tuneShadows();
  view.followShadow(108, 50);
  const { right, up } = view._basis;
  view.cascades.forEach((light, i) => {
    const cascade = SUN_CASCADES[i];
    const target = light.target.position;
    const texel = (2 * cascade.half) / 2048;
    for (const axis of [right, up]) {
      const steps = target.dot(axis) / texel;
      assert.equal(Math.abs(Math.round(steps) - steps) < 1e-6, true);
    }
    // the centre's ground position is within a texel or two of (car + ahead) once projected
    const toLight = light.position.clone().sub(target);
    assert.equal(Math.abs(toLight.length() - 400) < 1e-6, true);
    const ground = target.clone().addScaledVector(view.keyDir, -target.y / view.keyDir.y);
    assert.equal(Math.abs(ground.x - (108 + cascade.ahead)) < 0.02 + (2 * texel) / view.keyDir.y, true);
    assert.equal(Math.abs(ground.z + 50) < 0.02 + (2 * texel) / view.keyDir.y, true);
  });
});

test("an overhead camera centres every cascade on the car", () => {
  const view = cascadeView();
  view.camera.position.set(0, 130, 0);
  view.camera.up.set(0, 0, -1);
  view.camera.lookAt(0, 0, 0);
  view.camera.updateMatrixWorld();
  view.followShadow(0, 0);
  for (const light of view.cascades) {
    const t = light.target.position;
    const ground = t.clone().addScaledVector(view.keyDir, -t.y / view.keyDir.y);
    assert.equal(Math.hypot(ground.x, ground.z) < 0.5, true);
  }
});

test("cascades refresh on their own cadence and at once after a jump, a resize or a turn of the sun", () => {
  const view = cascadeView();
  view.camera.updateMatrixWorld();
  view.tuneShadows();
  view.followShadow(0, 0);
  const counts = [0, 0, 0];
  const frame = () => {
    view.scheduleShadows();
    view.cascades.forEach((light, i) => {
      if (light.shadow.needsUpdate) counts[i]++;
      light.shadow.needsUpdate = false;
      assert.equal(light.shadow.autoUpdate, false);
    });
  };
  frame(); // the first frame draws everything
  counts.fill(0);
  for (let i = 0; i < 12; i++) frame();
  assert.deepEqual(counts, [12, 6, 3]);
  // a small move keeps the cadence; a jump of the far cascade's centre redraws it at once
  counts.fill(0);
  view.followShadow(0.5, 0);
  frame();
  const before = counts.slice();
  counts.fill(0);
  view.followShadow(500, 0);
  frame();
  assert.deepEqual(counts, [1, 1, 1]);
  assert.equal(before[0], 1);
});

test("penumbra width and normal offset follow each cascade's texel size, softer under cloud", () => {
  const dry = cascadeView(atmosphereFor(15.5, "dry"));
  dry.tuneShadows();
  const rain = cascadeView(atmosphereFor(15.5, "rain"));
  rain.tuneShadows();
  const biases = dry.cascades.map((light) => light.shadow.normalBias);
  assert.equal(biases[0] < biases[1] && biases[1] < biases[2], true);
  for (const [i, light] of dry.cascades.entries()) {
    const texel = (2 * SUN_CASCADES[i].half) / 2048;
    assert.equal(Math.abs(light.shadow.normalBias - 0.6 * texel) < 1e-12, true);
    assert.equal(light.shadow.radius >= 2 && light.shadow.radius <= 8, true);
    assert.equal(rain.cascades[i].shadow.radius >= light.shadow.radius, true);
  }
  assert.equal(dry.sun.shadow.intensity, 1);
  assert.equal(rain.sun.shadow.intensity < 0.7, true);
});

test("quality presets size every cascade and Ultra no longer allocates a 4096 map", () => {
  const view = cascadeView();
  let released = 0;
  for (const light of view.cascades) {
    light.shadow.map = new THREE.WebGLRenderTarget(2, 2);
    light.shadow.map.addEventListener("dispose", () => released++);
  }
  Object.assign(view, {
    renderer: {
      getPixelRatio: () => 1,
      setPixelRatio() {},
      getSize: (out) => out.set(4, 4),
      setSize() {},
      getDrawingBufferSize: (out) => out.set(4, 4),
      getContextAttributes: () => ({ antialias: true }),
      toneMappingExposure: 1,
    },
    post: { setAO() {}, setBloom() {}, setGrade() {}, setSize() {}, dispose() {}, sceneRT: { samples: 0 } },
    reflection: { setSamples() {}, setSize() {} },
    rendererSize: new THREE.Vector2(),
    drawingBufferSize: new THREE.Vector2(),
    applyCoverage() {},
    resize() {},
  });
  view.setQuality("ultra");
  assert.equal(released, 0);
  assert.equal(
    view.cascades.every((light) => light.shadow.mapSize.x === 2048),
    true,
  );
  view.setQuality("low");
  assert.equal(released, 3);
  assert.equal(
    view.cascades.every((light) => light.shadow.mapSize.x === 1024 && light.userData.stale),
    true,
  );
});

test("air mass grows from 1 overhead to about 38 at the horizon", () => {
  assert.equal(Math.abs(airMass(1) - 1) < 0.01, true);
  assert.equal(Math.abs(airMass(0) - 38) < 1, true);
  assert.equal(airMass(0.5) > airMass(0.9) && airMass(0.1) > airMass(0.5), true);
  assert.equal(Number.isFinite(airMass(NaN)) && Number.isFinite(airMass(-1)), true);
});

test("single scattering makes the zenith blue, the horizon whiter and the low sun's side red", () => {
  const noon = new THREE.Vector3(0.2, 0.9, 0.3).normalize();
  const zenith = skyScatter(new THREE.Vector3(0, 1, 0), noon);
  const horizon = skyScatter(new THREE.Vector3(-0.3, 0.02, 1).normalize(), noon);
  assert.equal(zenith.b > zenith.g && zenith.g > zenith.r, true);
  assert.equal(horizon.r / horizon.b > zenith.r / zenith.b, true);
  const low = new THREE.Vector3(1, 0.03, 0).normalize();
  const towardSun = skyScatter(new THREE.Vector3(1, 0.05, 0).normalize(), low);
  const awayFromSun = skyScatter(new THREE.Vector3(-1, 0.05, 0).normalize(), low);
  assert.equal(towardSun.r / towardSun.b > 1, true);
  assert.equal(towardSun.r + towardSun.g + towardSun.b > awayFromSun.r + awayFromSun.g + awayFromSun.b, true);
  // more haze brightens the aureole around the sun
  const near = new THREE.Vector3(0.25, 0.92, 0.3).normalize();
  assert.equal(skyScatter(near, noon, 3).r > skyScatter(near, noon, 1).r, true);
});

test("the scattering sky takes over in clear daylight and gives way to cloud and night", () => {
  const noon = atmosphereFor(13, "dry");
  assert.equal(noon.scatter.physical > 0.99, true);
  assert.equal(atmosphereFor(13, "rain").scatter.physical, 0);
  assert.equal(atmosphereFor(13, "fog").scatter.physical, 0);
  assert.equal(atmosphereFor(23, "dry").scatter.physical, 0);
  assert.equal(noon.scatter.twilight, 0);
  // twilight shows the Belt of Venus only while the sun is just below the horizon, in clear air
  const dusk = [18.5, 19, 19.25, 19.5, 19.75, 20, 20.25].map((h) => atmosphereFor(h, "dry"));
  assert.equal(
    dusk.some((a) => a.scatter.twilight > 0.5 && a.elevationDeg < 0),
    true,
  );
  assert.equal(atmosphereFor(19.5, "rain").scatter.twilight, 0);
  // a clear night glows faintly over the city; overcast already reflects the glow in its greys
  assert.equal(atmosphereFor(1, "dry").scatter.cityGlow.r > 0, true);
  assert.equal(noon.scatter.cityGlow.r, 0);
  assert.equal(atmosphereFor(1, "rain").scatter.cityGlow.r, 0);
  // the haze band at the horizon deepens as the fog thickens
  const height = (w) => atmosphereFor(13, w).scatter.hazeHeight;
  assert.equal(height("fog") > height("rain") && height("rain") > height("dry"), true);
  assert.equal(
    atmosphereFor(13, "dry").moon.dir.equals(MOON_DIR) && atmosphereFor(23, "dry").key.dir.equals(MOON_DIR),
    true,
  );
});

test("the fog colour is the sky's horizon, so the ground fades into the sky behind it", () => {
  for (const [hour, weather] of [
    [13, "dry"],
    [7, "dry"],
    [19.6, "dry"],
    [13, "rain"],
    [2, "snow"],
  ]) {
    const a = atmosphereFor(hour, weather);
    assert.equal(
      [a.fogColor.r, a.fogColor.g, a.fogColor.b].every((v) => Number.isFinite(v) && v >= 0),
      true,
    );
  }
  const rain = atmosphereFor(13, "rain");
  assert.equal(rain.fogColor.equals(rain.sky.horizon), true);
  const dry = atmosphereFor(13, "dry");
  const level = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  assert.equal(Math.abs(level(dry.fogColor) - level(dry.sky.horizon)) < 0.02, true);
});

test("mist, which shows halos and beams, is thickest in fog and faint in clear air", () => {
  const mist = (w) => atmosphereFor(23, w).mist;
  assert.equal(mist("fog") > mist("rain") && mist("rain") > mist("snow") && mist("snow") > mist("dry"), true);
  assert.equal(mist("constructor"), mist("dry"));
});

test("setAtmosphere hands the sky its scattering, moon and haze, and the shared mist uniform", () => {
  const view = cascadeView();
  view.sky = new THREE.Mesh(new THREE.BufferGeometry(), skyMaterial());
  Object.assign(view, {
    hemi: new THREE.HemisphereLight(),
    backdrop: buildBackdrop(new THREE.Vector3()),
    environmentScene: new THREE.Scene(),
    environmentSun: new THREE.Vector3(),
    environmentGenerator: { fromScene: () => new THREE.WebGLRenderTarget(1, 1) },
    look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 },
    renderer: { toneMappingExposure: 1 },
    post: null,
  });
  view.scene.fog = new THREE.FogExp2();
  view.scene.background = new THREE.Color();
  const fog = atmosphereFor(6.5, "fog");
  view.setAtmosphere(fog);
  const u = view.sky.material.uniforms;
  assert.equal(u.haze.value, fog.scatter.haze);
  assert.equal(u.hazeHeight.value, fog.scatter.hazeHeight);
  assert.equal(u.fogTint.value.equals(fog.fogColor), true);
  assert.equal(u.moonDir.value.equals(MOON_DIR), true);
  assert.equal(lighting.mist.value, fog.mist);
  assert.equal(lighting.clouds.value, 0, "a closed deck casts no drifting shadows");
  assert.match(view.sky.material.fragmentShader, /scatterSky\(up, sunDir\)/);
  // a tiny step of the clock keeps the cascades; the sun moving redraws them all
  for (const light of view.cascades) light.userData.stale = false;
  view.setAtmosphere(atmosphereFor(6.50001, "fog"));
  assert.equal(
    view.cascades.some((light) => light.userData.stale),
    false,
  );
  view.setAtmosphere(atmosphereFor(9, "fog"));
  view.setAtmosphere(atmosphereFor(9, "dry"));
  assert.equal(lighting.clouds.value, atmosphereFor(9, "dry").clouds.cover);
  assert.equal(
    view.cascades.every((light) => light.userData.stale),
    true,
  );
  view.environmentTarget.dispose();
});

test("a key light too faint to show shadows draws no shadow passes until it brightens", () => {
  const view = cascadeView(atmosphereFor(23, "rain"));
  view.sun.intensity = FAINT_KEY / 2;
  view.tuneShadows();
  assert.equal(view.shadowsFaint, true);
  assert.equal(
    view.cascades.every((light) => light.shadow.intensity === 0),
    true,
  );
  // a map never drawn is drawn once, so the shader always samples a real map
  view.scheduleShadows();
  assert.equal(
    view.cascades.every((light) => light.shadow.needsUpdate),
    true,
  );
  for (const light of view.cascades) {
    light.shadow.needsUpdate = false;
    light.shadow.map = new THREE.WebGLRenderTarget(1, 1);
  }
  for (let i = 0; i < 8; i++) view.scheduleShadows();
  assert.equal(
    view.cascades.some((light) => light.shadow.needsUpdate),
    false,
  );
  view.sun.intensity = 1;
  view.tuneShadows(false);
  view.scheduleShadows();
  assert.equal(
    view.cascades.every((light) => light.shadow.needsUpdate && light.shadow.intensity > 0),
    true,
    "every cascade is redrawn as the light returns",
  );
  for (const light of view.cascades) light.shadow.map.dispose();
});

test("the exposure adapts to a change of light over about a second", () => {
  const view = cascadeView(atmosphereFor(13, "dry"));
  const renderer = { toneMappingExposure: 0 };
  Object.assign(view, { renderer, post: null });
  view.exposure = 1;
  view.atmosphere = { ...view.atmosphere, exposure: 1.3 };
  view.adaptExposure(EXPOSURE_ADAPT_S);
  assert.equal(view.exposure > 1.15 && view.exposure < 1.25, true);
  assert.equal(renderer.toneMappingExposure, view.exposure);
  for (let i = 0; i < 60; i++) view.adaptExposure(0.1);
  assert.equal(view.exposure, 1.3);
  view.look.exposure = 1;
  view.applyLook();
  assert.equal(renderer.toneMappingExposure, 2.6, "photo-mode stops still apply on top");
  view.exposure = NaN;
  view.adaptExposure(0.1);
  view.applyLook();
  assert.equal(renderer.toneMappingExposure, 2.6, "a missing exposure falls back to the atmosphere's");
});

test("a dry morning is hazier, and snow brightens the light from below", () => {
  assert.equal(atmosphereFor(7, "dry").fogDensity > 1.5 * atmosphereFor(13, "dry").fogDensity, true);
  assert.equal(atmosphereFor(7, "dry").mist > atmosphereFor(13, "dry").mist, true);
  assert.equal(atmosphereFor(7, "rain").fogDensity, atmosphereFor(13, "rain").fogDensity);
  const level = (c) => c.r + c.g + c.b;
  assert.equal(level(atmosphereFor(13, "snow").hemi.ground) > 1.5 * level(atmosphereFor(13, "rain").hemi.ground), true);
});

console.log(`render-light shadows and sky: ${passed} checks passed`);
