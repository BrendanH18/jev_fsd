// WebGL checks for lighting, shadows, sky and fog (run from render-tests.js on the live renderer):
// each draws a tiny fixture scene into a render target and reads back pixels, so the patched shader
// chunks and the analytic night lights are compiled and shown to do what they claim.
import * as THREE from "three";
import { snowable } from "../js/render/weather.js";
import { BEAM, nightLights } from "../js/render/night-lights.js";
import { LAYER, grassGeometry, groundLayer, setSkyUniforms, skyMaterial } from "../js/render/scene.js";
import { atmosphereFor } from "../js/render/atmosphere.js";

const SIZE = 64;

// Draw a scene and return a reader of linear 8-bit pixels at normalized (0..1) screen positions.
function shoot(renderer, scene, camera) {
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE);
  const previous = renderer.getRenderTarget();
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  try {
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels);
  } finally {
    renderer.setRenderTarget(previous);
    target.dispose();
  }
  return (u, v) => {
    const i = (Math.min(SIZE - 1, Math.floor(v * SIZE)) * SIZE + Math.min(SIZE - 1, Math.floor(u * SIZE))) * 4;
    return [pixels[i], pixels[i + 1], pixels[i + 2]];
  };
}
const level = ([r, g, b]) => (r + g + b) / 3;

// An orthographic camera looking straight down on ±half metres around the origin; world x maps to u.
function topDown(half) {
  const camera = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 200);
  camera.position.set(0, 100, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

function saveNightLights() {
  const saved = Object.fromEntries(
    Object.entries(nightLights).map(([k, u]) => [
      k,
      u.value?.slice ? u.value.slice() : (u.value?.clone?.() ?? u.value),
    ]),
  );
  return () => {
    for (const [k, v] of Object.entries(saved)) {
      const u = nightLights[k];
      if (u.value?.set && v?.length !== undefined) u.value.set(v);
      else if (u.value?.copy) u.value.copy(v);
      else u.value = v;
    }
  };
}

function checkNightLights(check, renderer) {
  const restore = saveNightLights();
  const scene = new THREE.Scene();
  const material = snowable(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), "asphalt");
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), material);
  scene.add(ground);
  const camera = topDown(30);
  const at = (x) => 0.5 + x / 60; // world x to u along the centre line
  try {
    nightLights.nightLampCount.value = 0;
    nightLights.nightBeamCount.value = 0;
    const dark = shoot(renderer, scene, camera);
    nightLights.nightLampCount.value = 1;
    nightLights.nightLamps.value.set([0, 8, 0, 36]);
    nightLights.nightLampAims.value.set([1, 0, 27, 0]);
    const lit = shoot(renderer, scene, camera);
    check("an analytic lamp lights the road under it in WebGL", level(lit(0.5, 0.5)) > level(dark(0.5, 0.5)) + 20);
    check("lamp light falls off with distance", level(lit(at(18), 0.5)) < level(lit(0.5, 0.5)) * 0.6);
    check(
      "a lamp throws more light toward the street than behind it",
      level(lit(at(7), 0.5)) > level(lit(at(-7), 0.5)),
    );
    nightLights.nightLampCount.value = 0;
    nightLights.nightBeamCount.value = 1;
    nightLights.nightBeams.value.set([0, 0.72, 0, BEAM.low.intensity]);
    nightLights.nightBeamAims.value.set([1, 0, BEAM.low.range, 0]);
    const beam = shoot(renderer, scene, camera);
    check(
      "a headlight beam lights the road ahead of a car and not behind it",
      level(beam(at(4), 0.5)) > level(beam(at(-4), 0.5)) + 15,
    );
  } finally {
    restore();
    ground.geometry.dispose();
    material.dispose();
  }
}

function checkCascades(check, renderer) {
  const scene = new THREE.Scene();
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0xffffff }),
  );
  ground.receiveShadow = true;
  scene.add(ground);
  const box = new THREE.BoxGeometry(2, 4, 2).translate(0, 2, 0);
  const occluder = new THREE.MeshLambertMaterial({ color: 0x000000 });
  for (const x of [0, 30]) {
    const m = new THREE.Mesh(box, occluder);
    m.position.x = x;
    m.castShadow = true;
    scene.add(m);
  }
  // three cascades, as SceneView builds them: the first carries the light
  const toLight = new THREE.Vector3(1, 1, 0).normalize();
  const lights = [6, 15, 40].map((half, i) => {
    const light = new THREE.DirectionalLight(0xffffff, i === 0 ? 3 : 0);
    light.castShadow = true;
    Object.assign(light.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 200 });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.mapSize.set(512, 512);
    light.shadow.bias = -0.0005;
    light.position.copy(toLight).multiplyScalar(80);
    scene.add(light, light.target);
    return light;
  });
  const camera = topDown(40);
  const at = (x) => 0.5 + x / 80;
  try {
    const read = shoot(renderer, scene, camera);
    const lit = level(read(at(4), 0.5));
    check("cascaded sun light is drawn once, not three times", lit > 120 && lit < 250);
    check("the near cascade shades the ground beside a nearby post", level(read(at(-3), 0.5)) < lit * 0.4);
    check("the far cascade shades the ground where only it reaches", level(read(at(27), 0.5)) < lit * 0.4);
    check("ground clear of shadow stays lit in the far cascade", level(read(at(34), 0.5)) > lit * 0.8);
  } finally {
    for (const light of lights) light.shadow.dispose();
    box.dispose();
    occluder.dispose();
    ground.geometry.dispose();
    ground.material.dispose();
  }
}

function checkSky(check, renderer) {
  const material = skyMaterial();
  material.depthTest = false;
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), material));
  const look = (a, dir) => {
    setSkyUniforms(material.uniforms, a);
    const camera = new THREE.PerspectiveCamera(10, 1, 0.1, 200);
    if (Math.abs(dir.y) > 0.9) camera.up.set(0, 0, -1);
    camera.lookAt(dir);
    camera.updateMatrixWorld();
    return shoot(renderer, scene, camera)(0.5, 0.5);
  };
  try {
    const noon = atmosphereFor(13, "dry");
    const s = noon.sun.dir;
    const side = new THREE.Vector3(-s.z, 0.06, s.x).normalize();
    const zenith = look(noon, new THREE.Vector3(0.001, 1, 0)),
      horizon = look(noon, side);
    check(
      "the clear sky is deepest blue overhead and whiter at the horizon",
      zenith[2] / Math.max(1, zenith[0]) > horizon[2] / Math.max(1, horizon[0]),
    );
    const dusk = atmosphereFor(19, "dry");
    const d = dusk.sun.dir;
    const toward = look(dusk, new THREE.Vector3(d.x, 0.08, d.z).normalize()),
      away = look(dusk, new THREE.Vector3(-d.x, 0.08, -d.z).normalize());
    check(
      "a low sun brightens and warms its own side of the sky",
      level(toward) > level(away) && toward[0] >= toward[2],
    );
    checkNightSky(check, renderer, scene, material.uniforms);
  } finally {
    material.dispose();
  }
}

// Where the sky shader (scene.js skyMaterial) draws the first shooting star and the first airliner, and
// when: its own hash and paths, so the checks know where to look.
const MILKY_WAY_POLE = [0.5393, 0.4903, -0.6849];
function skyHash(x, y) {
  const q = [x, y, x].map((v) => (v * 0.1031) % 1);
  const add = q[0] * (q[1] + 33.33) + q[1] * (q[2] + 33.33) + q[2] * (q[0] + 33.33);
  return ((q[0] + q[1] + 2 * add) * (q[2] + add)) % 1;
}
function firstMeteor() {
  let slot = 0;
  while (skyHash(slot, 3) >= 0.5) slot++;
  const az = 6.2832 * skyHash(slot, 5);
  const from = new THREE.Vector3(Math.cos(az), 0.45 + 0.5 * skyHash(slot, 7), Math.sin(az)).normalize();
  const way = new THREE.Vector3(skyHash(slot, 11) - 0.5, -0.45, skyHash(slot, 13) - 0.5);
  way.addScaledVector(from, -from.dot(way)).normalize();
  return { time: slot * 20 + 0.4, dir: from.addScaledVector(way, 0.17).normalize() };
}
function firstAirliner() {
  const course = 6.2832 * skyHash(0, 17),
    abeam = skyHash(0, 19) - 0.5;
  const ahead = new THREE.Vector3(Math.cos(course), 0, Math.sin(course));
  const dir = new THREE.Vector3(-ahead.z, 0, ahead.x).multiplyScalar(abeam * 1.4);
  // (half way over, in the middle of a flash)
  const time = 36 * 1.3 + 0.03;
  dir.addScaledVector(ahead, (time / 95 - 0.5) * 4);
  dir.y = 0.6;
  return { time, dir: dir.normalize() };
}

// What moves or glows in a clear night sky: the Milky Way, a shooting star and an airliner's lights.
function checkNightSky(check, renderer, scene, uniforms) {
  setSkyUniforms(uniforms, atmosphereFor(1, "dry"));
  const camera = new THREE.PerspectiveCamera(10, 1, 0.1, 200);
  // the mean level and the brightest pixel of a square of sky `fov` degrees across
  const patch = (dir, fov, time) => {
    uniforms.cloudTime.value = time;
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.lookAt(dir);
    camera.updateMatrixWorld();
    const read = shoot(renderer, scene, camera);
    let sum = 0,
      peak = 0;
    for (let i = 0; i < SIZE; i++)
      for (let j = 0; j < SIZE; j++) {
        const v = level(read((i + 0.5) / SIZE, (j + 0.5) / SIZE));
        sum += v;
        peak = Math.max(peak, v);
      }
    return { mean: sum / SIZE ** 2, peak };
  };
  const clouds = uniforms.cloudCover.value,
    cirrus = uniforms.cirrusCover.value,
    moon = uniforms.moonDir.value.clone();
  uniforms.cloudCover.value = uniforms.cirrusCover.value = 0;
  uniforms.moonDir.value.set(0, -1, 0);
  const pole = new THREE.Vector3(...MILKY_WAY_POLE);
  // two places the same height up the sky, one in the band and one well off it
  const inBand = new THREE.Vector3()
    .crossVectors(pole, new THREE.Vector3(0, 1, 0))
    .cross(pole)
    .normalize();
  if (inBand.y < 0) inBand.negate();
  const off = inBand.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const band = patch(inBand, 25, 5),
    dark = patch(off, 25, 5);
  check("the Milky Way crosses a clear night sky", band.mean > dark.mean + 0.5);
  const meteor = firstMeteor();
  const streak = patch(meteor.dir, 6, meteor.time),
    gone = patch(meteor.dir, 6, meteor.time + 3);
  check("a shooting star crosses it now and then", streak.peak > gone.peak + 25);
  const plane = firstAirliner();
  const lights = patch(plane.dir, 3, plane.time),
    after = patch(plane.dir, 3, plane.time + 15);
  check("an airliner's lights cross it", lights.peak > after.peak + 25);
  uniforms.cloudCover.value = clouds;
  uniforms.cirrusCover.value = cirrus;
  uniforms.moonDir.value.copy(moon);
}

// A street laid on the grass base, seen from a chase camera at places across a map. `geometry`: the base.
export function hiddenStreet(renderer, geometry) {
  const scene = new THREE.Scene();
  const grass = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x00ff00 }));
  grass.rotation.x = -Math.PI / 2;
  const street = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400, 70, 70).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xff0000 }),
  );
  scene.add(groundLayer(grass, LAYER.grass), groundLayer(street, LAYER.asphalt));
  const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 6000);
  camera.layers.enableAll();
  let hidden = 0;
  for (const x of [-600, -247, 93, 412])
    for (const z of [-500, -93, 220, 560])
      for (const [dx, dz] of [
        [20, 0],
        [0, -20],
      ]) {
        camera.position.set(x, 3, z);
        camera.lookAt(x + dx, 0, z + dz);
        camera.updateMatrixWorld();
        const read = shoot(renderer, scene, camera);
        // (the lower part of the picture, all of it street)
        for (let u = 0.05; u < 1; u += 0.1) for (const v of [0.05, 0.2, 0.35]) if (read(u, v)[1] > 60) hidden++;
      }
  geometry.dispose();
  for (const mesh of [street, grass]) mesh.material.dispose();
  street.geometry.dispose();
  return hidden;
}

function checkFog(check, renderer) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xffffff, 0.02);
  const black = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const quad = new THREE.PlaneGeometry(30, 30);
  const low = new THREE.Mesh(quad, black),
    high = new THREE.Mesh(quad, black);
  low.position.set(-40, 2, -150);
  high.position.set(40, 70, -150);
  scene.add(low, high);
  const camera = new THREE.PerspectiveCamera(90, 1, 0.5, 1000);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 20, -150);
  camera.updateMatrixWorld();
  const toPixel = (p) => {
    const v = p.clone().project(camera);
    return [(v.x + 1) / 2, (v.y + 1) / 2];
  };
  // a lit black surface fades into fog that glows toward the light
  const lit = new THREE.Scene();
  lit.fog = new THREE.FogExp2(0x000000, 0.02);
  const dark = new THREE.MeshLambertMaterial({ color: 0x000000 });
  const front = new THREE.Mesh(quad, dark),
    back = new THREE.Mesh(quad, dark);
  front.position.set(0, 2, -120);
  back.position.set(0, 2, 120);
  back.rotation.y = Math.PI;
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.position.set(0, 1, -10);
  lit.add(front, back, sun, sun.target);
  try {
    const read = shoot(renderer, scene, camera);
    check(
      "fog thins with height, so a rooftop shows through a fog bank",
      level(read(...toPixel(high.position))) < level(read(...toPixel(low.position))) - 20,
    );
    const view = new THREE.PerspectiveCamera(30, 1, 0.5, 1000);
    view.position.set(0, 2, 0);
    view.lookAt(0, 2, -100);
    view.updateMatrixWorld();
    const ahead = shoot(renderer, lit, view)(0.5, 0.5);
    view.lookAt(0, 2, 100);
    view.updateMatrixWorld();
    const behind = shoot(renderer, lit, view)(0.5, 0.5);
    check("fog toward the sun glows with its light", level(ahead) > level(behind) + 5);
  } finally {
    quad.dispose();
    black.dispose();
    dark.dispose();
  }
}

export function runRenderLightTests(check, renderer) {
  const gl = renderer.getContext();
  for (let i = 0; i < 10 && gl.getError() !== gl.NO_ERROR; i++) {
    /* drain earlier errors */
  }
  checkNightLights(check, renderer);
  checkCascades(check, renderer);
  checkSky(check, renderer);
  check("the grass base hides none of a street near the camera", hiddenStreet(renderer, grassGeometry(7452)) === 0);
  checkFog(check, renderer);
  check("lighting, shadow, sky and fog fixtures draw without WebGL errors", gl.getError() === gl.NO_ERROR);
  const broken = renderer.info.programs?.filter((p) => p.diagnostics && p.diagnostics.runnable === false) ?? [];
  check("every shader program the renderer built links", broken.length === 0);
}
