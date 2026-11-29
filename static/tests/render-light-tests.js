// WebGL checks for lighting, shadows, sky and fog (run from render-tests.js on the live renderer):
// each draws a tiny fixture scene into a render target and reads back pixels, so the patched shader
// chunks and the analytic night lights are compiled and shown to do what they claim.
import * as THREE from "three";
import { snowable } from "../js/render/weather.js";
import { BEAM, nightLights } from "../js/render/night-lights.js";
import { setSkyUniforms, skyMaterial } from "../js/render/scene.js";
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
  } finally {
    material.dispose();
  }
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
  checkFog(check, renderer);
  check("lighting, shadow, sky and fog fixtures draw without WebGL errors", gl.getError() === gl.NO_ERROR);
  const broken = renderer.info.programs?.filter((p) => p.diagnostics && p.diagnostics.runnable === false) ?? [];
  check("every shader program the renderer built links", broken.length === 0);
}
