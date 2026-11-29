// Analytic night lighting and weather looks (static/js/render/night-lights.js, citylights.js,
// weather.js, weather-particles.js, tire-spray.js) without a GPU: which lamps and headlights fill
// the shader slots, how they fade, outages, the shader injection, and precipitation tinting.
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

// A stand-in 2D canvas, enough for the snowflake texture to be drawn without a browser.
const context = new Proxy(
  {},
  {
    get: (target, key) => (key in target ? target[key] : () => ({ addColorStop() {}, data: new Uint8ClampedArray(4) })),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  },
);
globalThis.document ??= {
  createElement: () => ({ width: 1, height: 1, getContext: () => context }),
  querySelector: () => null,
};

const THREE = await import("three");
await import("../static/js/render/scene.js"); // installs the cascade and fog chunk patches
const { atmosphereFor, lighting } = await import("../static/js/render/atmosphere.js");
const night = await import("../static/js/render/night-lights.js");
const { LAMP_FADE_S, LAMP_LIGHT, LAMP_WANTED, NearLights, lampWarmth } = await import(
  "../static/js/render/citylights.js"
);
const { PARTICLES, WeatherView, snowable } = await import("../static/js/render/weather.js");
const { tintPrecipitation } = await import("../static/js/render/weather-particles.js");
const { BEAM, BEAM_SLOTS, HeadlightBeams, LAMP_SLOTS, nightLights, syncBeamCones, withoutPointLights } = night;

let passed = 0;
function test(_name, fn) {
  fn();
  passed++;
}

// A street of lamps every 20 m along x, alternating sides, heads reaching toward the road.
const lamps = Array.from({ length: 60 }, (_, i) => {
  const side = i % 2 ? 1 : -1;
  const x = i * 20,
    y = side * 9;
  return { x, y, lx: x, ly: y - side * 2, h: 8.4, tall: i % 3 !== 0, heading: 0 };
});
function rig() {
  const group = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(1, 1);
  geometry.setAttribute("poolFade", new THREE.InstancedBufferAttribute(new Float32Array(lamps.length).fill(1), 1));
  const pools = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), lamps.length);
  const uniforms = {
    nightLampCount: { value: 0 },
    nightLamps: { value: new Float32Array(LAMP_SLOTS * 4) },
    nightLampAims: { value: new Float32Array(LAMP_SLOTS * 4) },
  };
  const near = new NearLights(group, lamps, pools, null, uniforms);
  const camera = new THREE.PerspectiveCamera();
  const place = (x, y) => {
    camera.position.set(x, 3, -y);
    camera.lookAt(x + 20, 1, -y);
    camera.updateMatrixWorld();
  };
  return { near, uniforms, camera, place, fade: geometry.getAttribute("poolFade").array };
}
const slotLamps = (uniforms) =>
  Array.from({ length: uniforms.nightLampCount.value }, (_, i) => uniforms.nightLamps.value[i * 4]);

test("after dark the nearest lamps fill the slots at once, lit in proportion to the darkness", () => {
  lighting.night.value = 1;
  const { near, uniforms, camera, place, fade } = rig();
  place(200, 0);
  near.update(camera, 0.016);
  assert.equal(LAMP_WANTED < LAMP_SLOTS, true, "spare slots let outgoing lamps fade");
  assert.equal(uniforms.nightLampCount.value, LAMP_WANTED);
  const xs = slotLamps(uniforms);
  assert.equal(
    xs.every((x) => Math.abs(x - 200) <= 260),
    true,
  );
  // a lamp straight ahead of the camera ranks ahead of one equally far behind it
  assert.equal(xs.includes(360), true);
  for (let i = 0; i < LAMP_WANTED; i++) {
    const index = lamps.findIndex((l) => l.lx === xs[i] && -l.ly === uniforms.nightLamps.value[i * 4 + 2]);
    const light = lamps[index].tall ? LAMP_LIGHT.tall : LAMP_LIGHT.short;
    assert.equal(uniforms.nightLamps.value[i * 4 + 3], light.intensity);
    assert.equal(uniforms.nightLampAims.value[i * 4 + 2], light.reach);
    assert.equal(uniforms.nightLampAims.value[i * 4 + 3], Math.fround(lampWarmth(index)));
    // the throw points from the pole toward the road
    assert.equal(Math.sign(uniforms.nightLampAims.value[i * 4 + 1]), Math.sign(lamps[index].y));
    assert.equal(fade[index], 0, "a lamp lit analytically draws no pool");
  }
  assert.equal(fade.filter((f) => f === 1).length, lamps.length - LAMP_WANTED);
  lighting.night.value = 0.5;
  near.update(camera, 0.016);
  assert.equal(
    [LAMP_LIGHT.tall.intensity * 0.5, LAMP_LIGHT.short.intensity * 0.5].includes(uniforms.nightLamps.value[3]),
    true,
  );
});

test("lamps fade into and out of the analytic set, with their pools fading the other way", () => {
  lighting.night.value = 1;
  const { near, uniforms, camera, place, fade } = rig();
  place(200, 0);
  near.update(camera, 0.016);
  const before = new Set(slotLamps(uniforms));
  // move on 20 m: one lamp joins ahead and one leaves behind, over LAMP_FADE_S
  place(220, 0);
  near.next = 0;
  near.update(camera, 0.1);
  const weights = [...near.weights.values()];
  const rising = weights.filter((w) => w > 0 && w < 1);
  assert.equal(rising.length >= 2, true, "an incoming and an outgoing lamp are mid-fade");
  assert.equal(
    rising.every((w) => Math.abs(w - 0.1 / LAMP_FADE_S) < 1e-9 || Math.abs(w - (1 - 0.1 / LAMP_FADE_S)) < 1e-9),
    true,
  );
  for (const [i, w] of near.weights) assert.equal(Math.abs(fade[i] - (1 - w)) < 1e-6, true);
  for (let t = 0; t < 1; t += 0.1) near.update(camera, 0.1);
  const after = new Set(slotLamps(uniforms));
  assert.equal(after.size, LAMP_WANTED);
  assert.equal(
    [...after].some((x) => !before.has(x)),
    true,
  );
  assert.equal(
    [...near.weights.values()].every((w) => w === 1),
    true,
  );
});

test("a camera jump snaps to the new lamps instead of fading through darkness", () => {
  lighting.night.value = 1;
  const { near, uniforms, camera, place } = rig();
  place(0, 0);
  near.update(camera, 0.016);
  place(900, 0);
  near.update(camera, 0.016);
  assert.equal(uniforms.nightLampCount.value, LAMP_WANTED);
  assert.equal(
    [...near.weights.values()].every((w) => w === 1),
    true,
  );
  assert.equal(
    slotLamps(uniforms).every((x) => x > 600),
    true,
  );
});

test("real point lights fade out before they move to another lamp", () => {
  lighting.night.value = 1;
  const { near, camera, place } = rig();
  place(200, 0);
  near.update(camera, 0.016);
  assert.equal(
    near.lights.every((slot) => slot.weight === 1 && slot.light.intensity === 28),
    true,
  );
  place(220, 0);
  near.next = 0;
  near.update(camera, 0.1);
  const leaving = near.lights.filter((slot) => slot.weight < 1);
  assert.equal(leaving.length > 0, true);
  assert.equal(
    leaving.every((slot) => slot.light.intensity > 0 && slot.light.intensity < 28),
    true,
  );
  for (let t = 0; t < 2; t += 0.1) near.update(camera, 0.1);
  const held = near.lights.map((slot) => slot.lamp);
  assert.equal(new Set(held).size, held.length, "no two real lights share a lamp");
  assert.equal(
    near.lights.every((slot) => slot.light.intensity === 28),
    true,
  );
});

test("daylight and power cuts empty the slots and restore every pool", () => {
  lighting.night.value = 1;
  const { near, uniforms, camera, place, fade } = rig();
  place(200, 0);
  near.update(camera, 0.016);
  near.clear();
  assert.equal(uniforms.nightLampCount.value, 0);
  assert.equal(
    fade.every((f) => f === 1),
    true,
  );
  assert.equal(
    near.lights.every((slot) => slot.light.intensity === 0),
    true,
  );
  near.update(camera, 0.016);
  lighting.night.value = 0;
  near.update(camera, 0.016);
  assert.equal(uniforms.nightLampCount.value, 0);
  assert.equal(near.pools.visible, false);
  near.group.visible = false; // an outage hides the lamps; nothing is chosen while it lasts
  lighting.night.value = 1;
  near.update(camera, 0.016);
  assert.equal(uniforms.nightLampCount.value, 0);
});

test("lamp warmth is a fixed value in [-1, 1] per lamp", () => {
  const w = Array.from({ length: 200 }, (_, i) => lampWarmth(i));
  assert.equal(
    w.every((v) => v >= -1 && v <= 1),
    true,
  );
  assert.equal(lampWarmth(7), lampWarmth(7));
  assert.equal(new Set(w.map((v) => Math.round(v * 10))).size > 10, true);
});

test("headlight beams keep the nearest vehicles, fade at the edge of range and skip when lights are off", () => {
  const uniforms = {
    nightBeamCount: { value: 0 },
    nightBeams: { value: new Float32Array(BEAM_SLOTS * 4) },
    nightBeamAims: { value: new Float32Array(BEAM_SLOTS * 4) },
  };
  const beams = new HeadlightBeams(uniforms);
  assert.equal(new HeadlightBeams().egoBeam, nightLights.nightEgoBeam, "the renderer writes the facade shader uniform");
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, 0);
  camera.updateMatrixWorld();
  const car = (x, extra = {}) => ({ x, y: 0, psi: 0, spec: { length: 4.5, rearOverhang: 0.9 }, ...extra });
  beams.begin(camera, 0);
  beams.add(car(10));
  beams.end();
  assert.equal(uniforms.nightBeamCount.value, 0, "no beams in daylight");
  beams.begin(camera, 1);
  beams.add(car(85), true);
  assert.equal(beams.egoBeam.value, 0);
  for (let x = 20; x < 200; x += 10) beams.add(car(x));
  beams.add(car(5, { highBeam: true })); // visited last, but nearest
  beams.add({ x: NaN, y: 0 });
  beams.end();
  assert.equal(uniforms.nightBeamCount.value, BEAM_SLOTS);
  assert.equal(beams.egoBeam.value, -1, "a nearer traffic beam can take the ego slot");
  const xs = Array.from({ length: BEAM_SLOTS }, (_, i) => uniforms.nightBeams.value[i * 4]);
  assert.equal(
    xs.every((x) => x < 90),
    true,
  );
  assert.equal(xs.includes(Math.fround(5 + 3.6)), true, "the lamps sit at the front of the car");
  const high = xs.indexOf(Math.fround(5 + 3.6)) * 4;
  assert.equal(uniforms.nightBeamAims.value[high + 3], 1);
  assert.equal(uniforms.nightBeamAims.value[high + 2], BEAM.high.range);
  assert.equal(uniforms.nightBeams.value[high + 3], BEAM.high.intensity);
  // a car near the edge of range is dimmed rather than cut off
  beams.begin(camera, 1);
  beams.add(car(80 - 3.6));
  beams.end();
  assert.equal(uniforms.nightBeams.value[3] < BEAM.low.intensity && uniforms.nightBeams.value[3] > 0, true);
  // the beam points along the car's heading in Three's axes
  beams.begin(camera, 0.5);
  beams.add({ ...car(10), psi: Math.PI / 2 });
  beams.end();
  assert.equal(Math.abs(uniforms.nightBeamAims.value[1] + 1) < 1e-9, true);
  assert.equal(uniforms.nightBeams.value[3], BEAM.low.intensity * 0.5);
});

test("weather surfaces swap point lights for analytic lamps and beams, keeping their other patches", () => {
  const chunk = THREE.ShaderChunk.lights_fragment_begin;
  const off = withoutPointLights(chunk);
  assert.match(off, /#if \( NUM_POINT_LIGHTS > 0 \) && defined\( RE_Direct \) && 0/);
  assert.equal(withoutPointLights("no point lights"), "no point lights");
  const material = snowable(new THREE.MeshStandardMaterial(), "asphalt");
  const shader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <defaultnormal_vertex>",
    fragmentShader:
      "#include <common>\n#include <map_fragment>\n#include <lights_fragment_begin>\n#include <lights_fragment_maps>",
  };
  material.onBeforeCompile(shader, null);
  for (const key of Object.keys(nightLights)) assert.equal(shader.uniforms[key] === nightLights[key], true);
  assert.match(shader.fragmentShader, /uniform vec4 nightLamps\[ 20 \]/);
  assert.match(shader.fragmentShader, /&& 0/);
  assert.match(shader.fragmentShader, /nightLampShape\( - toLamp, aim\.xy \)/);
  assert.match(shader.fragmentShader, /#include <lights_fragment_maps>/);
  assert.match(shader.fragmentShader, /snowNoise\(snowAt \* 0\.23\)/, "fixed surfaces lie in drifts");
  // the sun's light passes through the drifting cloud shadows first
  assert.equal(
    shader.uniforms.skyCloudCover === lighting.clouds && shader.uniforms.skyCloudTime === lighting.time,
    true,
  );
  assert.match(
    shader.fragmentShader,
    /getDirectionalLightInfo\( directionalLight, directLight \);\s*#if UNROLLED_LOOP_INDEX == 0\s*directLight\.color \*= cloudShadeAt\( geometryPosition, directLight\.direction \);/,
  );
  const paint = snowable(new THREE.MeshStandardMaterial(), "car");
  const carShader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <defaultnormal_vertex>",
    fragmentShader: "#include <common>\n#include <map_fragment>",
  };
  paint.onBeforeCompile(carShader, null);
  assert.equal(carShader.fragmentShader.includes("snowAt"), false, "a moving car keeps even snow");
  assert.notEqual(material.customProgramCacheKey(), paint.customProgramCacheKey());
});

test("rain darkens and glosses roofs, lawns and foliage as well as paving", () => {
  const scene = new THREE.Scene();
  const roof = snowable(new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.9 }), "roof");
  const grass = snowable(new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.95 }), "grass");
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), [roof, grass]));
  const weather = new WeatherView({ scene, camera: new THREE.PerspectiveCamera() });
  weather.apply("rain");
  assert.equal(roof.color.r < 0.8 * roof.userData.base.color.r && roof.roughness < 0.5, true);
  assert.equal(grass.color.r < roof.userData.base.color.r && grass.roughness < 0.95, true);
  weather.apply("dry");
  assert.equal(roof.color.equals(roof.userData.base.color) && roof.roughness === 0.9, true);
});

test("precipitation follows the quality preset and the light of the sky", () => {
  const scene = new THREE.Scene();
  const view = { scene, camera: new THREE.PerspectiveCamera(), quality: "low", atmosphere: atmosphereFor(13, "rain") };
  const weather = new WeatherView(view);
  weather.apply("rain");
  assert.equal(weather.rain.mesh.geometry.instanceCount, PARTICLES.low.rain);
  const dayColor = weather.rain.mesh.material.uniforms.particleColor.value.clone();
  view.quality = "ultra";
  view.atmosphere = atmosphereFor(23, "rain");
  weather.update(0.016);
  assert.equal(weather.rain.mesh.geometry.instanceCount, PARTICLES.ultra.rain);
  assert.equal(scene.children.filter((o) => o.name === "rain").length, 1, "the old drops are removed");
  const nightColor = weather.rain.mesh.material.uniforms.particleColor.value;
  assert.equal(weather.splash.mesh.geometry.instanceCount, PARTICLES.ultra.splash);
  assert.equal(weather.splash.mesh.material.uniforms.particleColor.value.r < 0.5, true);
  const splashTime = weather.splash.uniforms.weatherTime.value;
  weather.update(0.25);
  assert.equal(weather.splash.uniforms.weatherTime.value, splashTime + 0.25, "splashes run on their own clock");
  assert.equal(nightColor.r < dayColor.r * 0.5, true);
  assert.equal(weather.spray.mesh.material.uniforms.particleColor.value.r < 0.5, true);
  weather.apply("snow");
  assert.equal(weather.snow.mesh.geometry.getAttribute("position").count, PARTICLES.ultra.snow);
  assert.equal(weather.splash, null, "no splashes in snow");
  assert.equal(scene.getObjectByName("rain-splashes"), undefined);
  assert.equal(weather.snow.mesh.material.color.r < 0.5, true, "snow at night is grey until lit");
  // tinting without an atmosphere or a base colour leaves the particle alone
  const plain = { mesh: { userData: {}, material: { color: new THREE.Color(1, 1, 1) } } };
  tintPrecipitation(plain, atmosphereFor(23, "rain"));
  assert.equal(plain.mesh.material.color.r, 1);
  tintPrecipitation(weather.snow, null);
});

test("rain, snow and spray glow where a lamp or beam crosses them", () => {
  const scene = new THREE.Scene();
  const weather = new WeatherView({ scene, camera: new THREE.PerspectiveCamera() });
  weather.apply("rain");
  const rain = weather.rain.mesh.material;
  assert.equal(rain.uniforms.nightLamps === nightLights.nightLamps, true);
  assert.match(rain.vertexShader, /vAirLight = min\(nightAirLight\(/);
  assert.match(rain.fragmentShader, /particleColor \+ vAirLight/);
  assert.match(rain.vertexShader, /weatherDrift\(1\.2, 1\.6\)/, "drops drift with the gusts");
  assert.match(
    rain.vertexShader,
    /particleSun \* pow\(max\(dot\(normalize\(dropWorld - cameraPosition\), sunDirection\)/,
  );
  assert.equal(rain.uniforms.sunDirection === lighting.sunDir, true);
  const golden = atmosphereFor(18.3, "rain");
  tintPrecipitation(weather.rain, golden);
  const glint = rain.uniforms.particleSun.value;
  assert.equal(Math.abs(glint.r - golden.key.color.r * 0.06 * golden.key.intensity) < 1e-9 && glint.r > 0, true);
  assert.match(weather.spray.mesh.material.vertexShader, /vAirLight = min\(nightAirLight\(vec3\(p\.x, height, p\.y\)/);
  weather.apply("snow");
  const snow = weather.snow.mesh.material;
  const shader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>\n#include <fog_vertex>",
    fragmentShader: "#include <common>\n#include <color_fragment>",
  };
  snow.onBeforeCompile(shader);
  assert.equal(shader.uniforms.nightBeams === nightLights.nightBeams, true);
  assert.match(shader.vertexShader, /vAirLight = min\(nightAirLight\(/);
  assert.match(shader.fragmentShader, /diffuseColor\.rgb \+= vAirLight;/);
});

test("the driven car's beam cones show only in misty dark air and reach further on high beam", () => {
  const body = new THREE.Group();
  const mesh = new THREE.Group();
  mesh.userData = { body, headlampPosition: { x: 3.6, y: 0.7, z: 0.7 } };
  lighting.night.value = 1;
  lighting.mist.value = 0;
  const cones = syncBeamCones(mesh, 1);
  assert.equal(cones.parent === body, true);
  assert.equal(cones.visible, false, "clear air shows no beam");
  lighting.mist.value = 1;
  syncBeamCones(mesh, 1);
  assert.equal(cones.visible, true);
  const low = cones.material.uniforms.beamStrength.value;
  syncBeamCones(mesh, 1, true);
  assert.equal(cones.material.uniforms.beamStrength.value > low, true);
  assert.equal(cones.scale.x > 1, true);
  // the lamp itself stays put when the cone is stretched
  const lamp = new THREE.Vector3(3.6, 0.7, 0).multiply(cones.scale).add(cones.position);
  assert.equal(Math.abs(lamp.x - 3.6) < 1e-9 && Math.abs(lamp.y - 0.7) < 1e-9, true);
  assert.equal(syncBeamCones(mesh, 1) === cones, true, "one set of cones per car");
  syncBeamCones(mesh, 0);
  assert.equal(cones.visible, false);
  assert.equal(syncBeamCones({ userData: {} }, 1), null);
  assert.equal(cones.geometry.getAttribute("position").count > 0 && !cones.castShadow, true);
  lighting.mist.value = 0;
  lighting.night.value = 0;
});

console.log(`render-light lamps, beams and weather: ${passed} checks passed`);
