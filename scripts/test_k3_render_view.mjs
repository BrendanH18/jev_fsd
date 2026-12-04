// node --experimental-default-type=module scripts/test_k3_render_view.mjs
// Third-thousand render checks: the view's housekeeping (disposal, a fixed viewport, preset names),
// its reports (shadows, quality, scenery detail), the teleport cut and photo lens guards, the
// screen-and-ground helpers and the dynamic resolution's stepping. No renderer and no World.
import assert from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { SceneView, SUN_CASCADES, CASCADE_MAP, qualityName } = await import("../static/js/render/scene.js");
const { chunkLOD } = await import("../static/js/render/lod.js");
const lens = await import("../static/js/render/camera-lens.js");
const space = await import("../static/js/render/screen-space.js");
const { AdaptiveResolution, ADAPTIVE, adaptiveOptions } = await import("../static/js/render/adaptive-resolution.js");
const { OrbitCamera } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera } = await import("../static/js/render/cinematic-camera.js");
const { ChaseCamera, CHASE } = await import("../static/js/render/chase-camera.js");

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const car = { x: 0, y: 0, psi: 0, v: 0, r: 0, ax: 0, spec: { length: 4.5, rearOverhang: 0.9 } };

// A renderer that records what the view asks of it.
function fakeRenderer(size = [1440, 900]) {
  const r = {
    ratio: 1,
    size: new THREE.Vector2(...size),
    disposed: 0,
    sizes: [],
    getPixelRatio: () => r.ratio,
    setPixelRatio: (v) => {
      r.ratio = v;
    },
    getSize: (target) => target.copy(r.size),
    setSize: (w, h) => {
      r.size.set(w, h);
      r.sizes.push([w, h]);
    },
    getDrawingBufferSize: (target) => target.copy(r.size).multiplyScalar(r.ratio),
    dispose: () => r.disposed++,
    extensions: { has: () => false },
  };
  return r;
}

function fakeView() {
  const camera = new THREE.PerspectiveCamera(58, 1.6, 0.3, 6000);
  const renderer = fakeRenderer();
  const lights = SUN_CASCADES.map((_, i) => {
    const light = new THREE.DirectionalLight();
    light.name = `sun-cascade-${i}`;
    light.shadow.mapSize.set(2048, 2048);
    return light;
  });
  const view = Object.assign(Object.create(SceneView.prototype), {
    camera,
    renderer,
    scene: new THREE.Scene(),
    cascades: lights,
    sun: lights[0],
    camPos: new THREE.Vector3(),
    camLook: new THREE.Vector3(),
    rendererSize: new THREE.Vector2(),
    drawingBufferSize: new THREE.Vector2(),
    orbit: new OrbitCamera(),
    cinematic: new CinematicCamera(),
    chase: new ChaseCamera(),
    sky: new THREE.Object3D(),
    sceneryLODs: new Set(),
    quality: "high",
    post: null,
    reflection: { enabled: true, setSize() {}, setSamples() {}, dispose() {} },
    followShadow() {},
  });
  view.setCamera("chase");
  return { view, camera, renderer };
}

test("1: a view lets go of what it holds", () => {
  const { view, renderer } = fakeView();
  const removed = [];
  globalThis.removeEventListener = (type, handler) => removed.push([type, handler]);
  const handler = () => {};
  view.onResize = handler;
  let post = 0,
    mirror = 0,
    sky = 0,
    generator = 0,
    maps = 0;
  view.post = { dispose: () => post++ };
  view.reflection = { dispose: () => mirror++ };
  view.environmentTarget = { dispose: () => sky++ };
  view.environmentGenerator = { dispose: () => generator++ };
  for (const light of view.cascades) light.shadow.dispose = () => maps++;
  view.sceneryLODs.add(new THREE.LOD());
  assert.equal(view.dispose(), true);
  assert.equal(removed.length === 1 && removed[0][0] === "resize" && removed[0][1] === handler, true);
  assert.deepEqual([post, mirror, sky, generator, maps, renderer.disposed], [1, 1, 1, 1, SUN_CASCADES.length, 1]);
  assert.equal(view.post, null);
  assert.equal(view.sceneryLODs.size, 0);
  assert.equal(view.dispose(), false, "once only");
  assert.equal(renderer.disposed, 1);
  // a disposed view neither draws nor resizes
  view.render(0.016);
  view.resize();
  assert.equal(renderer.sizes.length, 0);
  delete globalThis.removeEventListener;
});

test("2: a view can draw at a fixed size instead of the window's", () => {
  const { view, renderer, camera } = fakeView();
  globalThis.window = { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1 };
  assert.deepEqual(view.setViewport(640.9, 360), { width: 640, height: 360 });
  assert.deepEqual(renderer.sizes.at(-1), [640, 360]);
  assert.ok(close(camera.aspect, 640 / 360));
  globalThis.window.innerWidth = 800; // the window changing no longer moves it
  view.resize();
  assert.deepEqual(renderer.sizes.at(-1), [640, 360]);
  assert.equal(view.setViewport(), null);
  assert.deepEqual(renderer.sizes.at(-1), [800, 900]);
  assert.equal(view.setViewport(0, 100), null, "a size under one pixel is no size");
  assert.equal(view.setViewport(NaN, 100), null);
  delete globalThis.window;
});

test("3: preset names are read whatever their case and spacing", () => {
  assert.equal(qualityName("Low"), "low");
  assert.equal(qualityName(" ULTRA "), "ultra");
  assert.equal(qualityName("high"), "high");
  for (const name of ["nonsense", undefined, null, 7, "constructor", "", {}]) assert.equal(qualityName(name), "high");
  // the view takes its preset through it
  const { view } = fakeView();
  globalThis.window = { innerWidth: 1440, innerHeight: 900, devicePixelRatio: 2 };
  view.tuneShadows = () => {};
  view.applyCoverage = () => {};
  view.precompile = () => {};
  assert.equal(view.setQuality(" LOW "), "low");
  assert.equal(view.quality, "low");
  delete globalThis.window;
});

test("4: shadowReport lists each cascade's reach and texel size", () => {
  const { view } = fakeView();
  view.tuneShadows(false);
  const report = view.shadowReport();
  assert.equal(report.length, SUN_CASCADES.length);
  assert.equal(report[0].name, "sun-cascade-0");
  report.forEach((row, i) => {
    assert.equal(row.half_m, SUN_CASCADES[i].half);
    assert.equal(row.every_frames, SUN_CASCADES[i].every);
    assert.ok(close(row.texel_m, (2 * SUN_CASCADES[i].half) / 2048));
    assert.equal(row.drawn, false);
    assert.equal(row.faint, false);
    assert.ok(row.radius >= 2 && row.intensity === 1);
  });
  assert.ok(report.at(-1).texel_m > report[0].texel_m, "the far cascade is the coarsest");
  view.cascades[0].userData.stale = true;
  assert.equal(view.shadowReport()[0].stale, true);
  // moonlight behind cloud: no visible shadow
  view.sun.intensity = 0.01;
  view.tuneShadows(false);
  assert.equal(view.shadowReport()[0].faint, true);
  assert.equal(view.shadowReport()[0].intensity, 0);
  assert.equal(JSON.parse(JSON.stringify(report)).length, report.length);
});

test("5: qualityReport says what the preset comes to", () => {
  const { view, renderer } = fakeView();
  renderer.ratio = 1.5;
  let report = view.qualityReport();
  assert.equal(report.quality, "high");
  assert.equal(report.pixel_ratio, 1.5);
  assert.equal(report.post, false);
  assert.equal(report.samples, null);
  assert.equal(report.ambient_occlusion, false);
  assert.equal(report.shadow_map, CASCADE_MAP.high);
  assert.equal(report.cascades, SUN_CASCADES.length);
  assert.equal(report.resolution_scale, 1);
  assert.equal(report.detail_scale, 1);
  view.quality = "ultra";
  view.post = { sceneRT: { samples: 0 } };
  view.resolutionScale = 0.75;
  view.multiDraw = true;
  report = view.qualityReport();
  assert.equal(report.ambient_occlusion, true);
  assert.equal(report.samples, 0);
  assert.equal(report.resolution_scale, 0.75);
  assert.equal(report.multi_draw, true);
  assert.equal(report.reflection_scale, 0.5);
});

function chunk(view, x = 0) {
  const near = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  const far = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
  near.position.x = far.position.x = x;
  const lod = chunkLOD(near, far, 100);
  view.addScenery(lod);
  return lod;
}

test("6: scenery can stay detailed further out, or less far", () => {
  const { view } = fakeView();
  view.applyCoverage = () => {};
  const lod = chunk(view);
  const built = lod.levels[1].distance;
  assert.ok(built > 100, "the chunk's own radius pads the switch distance");
  assert.equal(view.setDetailScale(2), 2);
  assert.equal(lod.userData.farDistance, built, "the distance as built is remembered");
  assert.ok(close(lod.levels[1].distance, built * 2));
  assert.equal(view.setDetailScale(0.5), 0.5);
  assert.ok(close(lod.levels[1].distance, built / 2), "scaled from the distance as built, not compounded");
  // scenery added later takes the scale in use
  const later = chunk(view, 500);
  assert.ok(close(later.levels[1].distance, later.userData.farDistance / 2));
  assert.equal(view.setDetailScale(100), 4);
  assert.equal(view.setDetailScale(0), 0.25);
  assert.equal(view.setDetailScale("far"), 1);
  assert.equal(view.setDetailScale(), 1);
  assert.equal(lod.levels[1].distance, built);
  assert.equal(view.qualityReport().detail_scale, 1);
});

test("7: lodReport counts the chunks showing their near and far meshes", () => {
  const { view, camera } = fakeView();
  view.applyCoverage = () => {};
  const here = chunk(view, 0),
    there = chunk(view, 900);
  camera.position.set(0, 5, 20);
  camera.updateMatrixWorld();
  for (const lod of [here, there]) lod.update(camera);
  assert.deepEqual(view.lodReport(), { chunks: 2, near: 1, far: 1, detail_scale: 1 });
  view.setDetailScale(4);
  camera.position.set(600, 5, 0);
  camera.updateMatrixWorld();
  for (const lod of [here, there]) lod.update(camera);
  assert.equal(view.lodReport().near, 1, "the one within four times its usual distance");
  assert.equal(view.lodReport().detail_scale, 4);
});

test("8: a car placed somewhere else is cut to, not flown to", () => {
  const { view, camera } = fakeView();
  view.updateCamera(car, 1 / 60);
  view.updateCamera({ ...car, x: 1 }, 1 / 60);
  assert.ok(camera.position.x < -CHASE.back + 0.5, "driving, the camera eases after the car");
  view.updateCamera({ ...car, x: 800, y: -300 }, 1 / 60);
  assert.ok(close(camera.position.x, 800 - CHASE.back) && close(camera.position.z, 300), "a seek: it is there at once");
  // and in the far view
  view.setCamera("far");
  view.updateCamera({ ...car, x: 800, y: -300 }, 1 / 60);
  view.updateCamera({ ...car, x: -500, y: 40 }, 1 / 60);
  assert.ok(Math.abs(camera.position.x - -528) < 1e-6);
});

test("9: photo mode's lens is kept to what a projection can draw", () => {
  assert.equal(lens.photoLens(35), 35);
  assert.equal(lens.photoLens(500), lens.PHOTO_FOV.max);
  assert.equal(lens.photoLens(180), lens.PHOTO_FOV.max);
  assert.equal(lens.photoLens(0.01), lens.PHOTO_FOV.min);
  const { view, camera } = fakeView();
  view.photoFov = 400;
  view.updateCamera(car, 1 / 60);
  assert.equal(camera.fov, 120);
  assert.equal(camera.projectionMatrix.elements.every(Number.isFinite), true);
  assert.ok(camera.projectionMatrix.elements[5] > 0, "the frame is the right way up");
  view.photoFov = 24;
  view.updateCamera(car, 1 / 60);
  assert.equal(camera.fov, 24);
});

function aimed(position, target, up = [0, 1, 0]) {
  const camera = new THREE.PerspectiveCamera(60, 2, 0.3, 6000);
  camera.position.set(...position);
  camera.up.set(...up);
  camera.lookAt(...target);
  camera.updateMatrixWorld();
  return camera;
}

test("10: worldToScreen places a point of the world on screen", () => {
  // 10 m up, 20 m south of the origin, looking north at the origin (sim y north is Three -z)
  const camera = aimed([0, 10, 20], [0, 0, 0]);
  const centre = space.worldToScreen(camera, 0, 0, 0, 800, 400);
  assert.ok(close(centre.x, 400) && close(centre.y, 200), "what it looks at is the middle of the frame");
  assert.equal(centre.visible, true);
  assert.ok(close(centre.distance, Math.hypot(10, 20)));
  const east = space.worldToScreen(camera, 5, 0, 0, 800, 400);
  assert.ok(east.x > 400 && close(east.y, 200, 1e-3), "east is to the right, looking north");
  const above = space.worldToScreen(camera, 0, 0, 3, 800, 400);
  assert.ok(above.y < 200, "up is up");
  const behind = space.worldToScreen(camera, 0, -100, 0, 800, 400);
  assert.deepEqual([behind.x, behind.y, behind.visible], [null, null, false]);
  assert.ok(behind.distance > 80);
  const outside = space.worldToScreen(camera, 500, 0, 0, 800, 400);
  assert.equal(outside.visible, false);
  assert.ok(outside.x > 800, "off the right edge, but still placed");
  assert.equal(space.worldToScreen(camera, NaN, 0, 0, 800, 400).visible, false);
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  const car3 = view.worldToScreen(0, 0, 1);
  assert.equal(car3.visible, true);
  assert.ok(close(car3.x, 720, 1e-3), "the car is centred across the 1440 px view");
});

test("11: screenToGround finds the ground under a place on screen", () => {
  const camera = aimed([0, 10, 20], [0, 0, 0]);
  const centre = space.screenToGround(camera, 400, 200, 800, 400);
  assert.ok(close(centre[0], 0, 1e-4) && close(centre[1], 0, 1e-4));
  // there and back again
  for (const [x, y] of [
    [7, 3],
    [-12, 30],
    [2, -5],
  ]) {
    const screen = space.worldToScreen(camera, x, y, 0, 800, 400);
    const ground = space.screenToGround(camera, screen.x, screen.y, 800, 400);
    assert.ok(close(ground[0], x, 1e-3) && close(ground[1], y, 1e-3), `${x},${y}`);
  }
  assert.equal(space.screenToGround(camera, 400, 0, 800, 400), null, "the top of this frame is sky");
  assert.equal(space.screenToGround(camera, 400, NaN, 800, 400), null);
  assert.equal(space.screenToGround(camera, 400, 200, 0, 400), null);
  assert.equal(space.screenToGround(aimed([0, -1, 20], [0, -5, 0]), 400, 200, 800, 400), null, "under the ground");
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  const ahead = view.screenToGround(720, 700);
  assert.ok(Math.abs(ahead[1]) < 1e-3 && ahead[0] > -CHASE.back, "low in the frame: the road just behind the car");
});

test("12: groundFootprint gives the patch of ground in view", () => {
  // straight down from 100 m, north up: a rectangle around the point below
  const down = aimed([50, 100, -20], [50, 0, -20], [0, 0, -1]);
  const corners = space.groundFootprint(down, 1000);
  const half = 100 * Math.tan((60 * Math.PI) / 360);
  assert.ok(close(corners[0][0], 50 - half * 2, 1e-3) && close(corners[0][1], 20 - half, 1e-3), "bottom left");
  assert.ok(close(corners[2][0], 50 + half * 2, 1e-3) && close(corners[2][1], 20 + half, 1e-3), "top right");
  assert.ok(close(space.footprintArea(corners), 4 * half * 2 * half, 1e-2));
  // a chase view runs to the horizon: its far corners stop at the reach
  const chase = aimed([0, 3, 8], [0, 1, -8]);
  const patch = space.groundFootprint(chase, 300);
  assert.ok(patch[0][1] > -8 && patch[0][1] < 0, "the near edge is just ahead of the camera");
  for (const corner of [patch[2], patch[3]])
    assert.ok(close(Math.hypot(corner[0], corner[1] + 8), 300, 1e-3), "the far edge, 300 m out");
  assert.ok(space.footprintArea(patch) > 1000);
  assert.equal(space.groundFootprint(aimed([0, -2, 0], [0, -3, -5])), null);
  assert.equal(space.footprintArea(null), 0);
  const { view, camera: own } = fakeView();
  view.updateCamera(car, 1 / 60);
  own.updateMatrixWorld();
  assert.equal(view.groundFootprint(200).length, 4);
});

function adaptiveView() {
  const { view, renderer } = fakeView();
  globalThis.devicePixelRatio = 1;
  let resizes = 0;
  view.resize = () => resizes++;
  return { view, renderer, resizes: () => resizes };
}
const run = (adaptive, ms, seconds) => {
  for (let t = 0; t < seconds * 1000; t += ms) adaptive.update(ms);
};

test("13: a step up that has to be undone doubles the wait before the next try", () => {
  const { view } = adaptiveView();
  const adaptive = new AdaptiveResolution(view);
  run(adaptive, 50, 1.2);
  assert.equal(adaptive.scale, 0.75);
  run(adaptive, 16, ADAPTIVE.fastS + 0.5);
  assert.equal(adaptive.scale, 1, "quick again: back up after the usual wait");
  run(adaptive, 50, 2); // and at once too slow at full size
  assert.equal(adaptive.scale, 0.75);
  assert.equal(adaptive.snapshot().step_up_wait_s, ADAPTIVE.fastS * 2);
  run(adaptive, 16, ADAPTIVE.fastS + 0.5);
  assert.equal(adaptive.scale, 0.75, "no flip back after the usual wait");
  run(adaptive, 16, ADAPTIVE.fastS);
  assert.equal(adaptive.scale, 1, "but after twice it");
  // a step up that holds brings the usual wait back
  run(adaptive, 16, ADAPTIVE.retryS + 1);
  assert.equal(adaptive.snapshot().step_up_wait_s, ADAPTIVE.fastS);
  // the wait never grows past its limit
  const stubborn = new AdaptiveResolution(view, { maxFastS: 8 });
  for (let i = 0; i < 6; i++) {
    run(stubborn, 50, 1.8);
    run(stubborn, 16, 9);
  }
  assert.equal(stubborn.snapshot().step_up_wait_s, 8);
});

test("14: the dynamic resolution reports its state and its latest changes", () => {
  const { view } = adaptiveView();
  const adaptive = new AdaptiveResolution(view);
  assert.deepEqual(adaptive.snapshot().changes, []);
  run(adaptive, 50, 2.2);
  const state = adaptive.snapshot();
  assert.equal(state.scale, 0.5);
  assert.deepEqual(
    state.changes.map((c) => [c.from, c.to]),
    [
      [1, 0.75],
      [0.75, 0.5],
    ],
  );
  assert.ok(state.changes[0].at_s > 0.9 && state.changes[1].at_s > state.changes[0].at_s);
  assert.ok(state.average_ms === null || state.average_ms > 40);
  state.changes.length = 0;
  assert.equal(adaptive.snapshot().changes.length, 2, "a copy, not the log itself");
  const short = new AdaptiveResolution(view, { log: 1 });
  run(short, 50, 2.2);
  assert.equal(short.snapshot().changes.length, 1);
  assert.equal(short.snapshot().changes[0].to, 0.5);
});

test("15: switching the dynamic resolution off puts the preset's pixel ratio back", () => {
  const { view, renderer, resizes } = adaptiveView();
  const adaptive = new AdaptiveResolution(view);
  run(adaptive, 50, 1.2);
  assert.equal(renderer.ratio, 0.75);
  const before = resizes();
  adaptive.dispose();
  assert.equal(renderer.ratio, 1);
  assert.equal(view.resolutionScale, 1);
  assert.equal(resizes(), before + 1);
  assert.equal(adaptive.scale, 1);
  // at full size there is nothing to undo, and a ratio someone else set is left alone
  adaptive.dispose();
  assert.equal(resizes(), before + 1);
  const other = new AdaptiveResolution(view);
  run(other, 50, 1.2);
  renderer.ratio = 2; // (a quality change)
  other.dispose();
  assert.equal(renderer.ratio, 2);
});

test("16: options that cannot work fall back to the defaults", () => {
  const o = adaptiveOptions({ step: 0, floor: -1, slowMs: "x", fastMs: NaN, smoothing: 5, log: -3 });
  for (const key of ["step", "floor", "slowMs", "fastMs", "smoothing", "log"]) assert.equal(o[key], ADAPTIVE[key], key);
  // a fast threshold at or above the slow one would never settle
  const crossed = adaptiveOptions({ slowMs: 20, fastMs: 30 });
  assert.deepEqual([crossed.slowMs, crossed.fastMs], [ADAPTIVE.slowMs, ADAPTIVE.fastMs]);
  const good = adaptiveOptions({ step: 0.1, floor: 0.6, slowMs: 33, fastMs: 18, fastS: 100 });
  assert.deepEqual([good.step, good.floor, good.slowMs, good.fastMs], [0.1, 0.6, 33, 18]);
  assert.equal(good.maxFastS, 100, "the limit is never under the usual wait");
  assert.deepEqual(adaptiveOptions(), { ...ADAPTIVE });
  // a step of zero used to leave the scale where it was for ever; now it steps as usual
  const { view } = adaptiveView();
  const adaptive = new AdaptiveResolution(view, { step: 0 });
  run(adaptive, 50, 1.2);
  assert.equal(adaptive.scale, 0.75);
});

const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
const { describeAtmosphere, fogVisibility } = await import("../static/js/render/atmosphere-report.js");

test("17: report gathers what the view can say about itself", () => {
  const { view } = fakeView();
  view.tuneShadows(false);
  view.atmosphere = atmosphereFor(15.5, "dry");
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  mesh.name = "Crate";
  mesh.position.y = 2;
  view.scene.add(mesh);
  view.updateCamera(car, 1 / 60);
  const report = view.report();
  assert.deepEqual(Object.keys(report), [
    "camera",
    "quality",
    "atmosphere",
    "shadows",
    "scenery",
    "census",
    "memory",
    "inspection",
  ]);
  assert.equal(report.camera.mode, "chase");
  assert.equal(report.quality.quality, "high");
  assert.equal(report.atmosphere.weather, "dry");
  assert.equal(report.shadows.length, SUN_CASCADES.length);
  assert.equal(report.scenery.chunks, 0);
  assert.equal(report.census.meshes, 1);
  assert.ok(report.memory.total_bytes > 0);
  assert.equal(report.inspection.clean, true);
  assert.equal(report.inspection.errors, 0);
  assert.equal(JSON.parse(JSON.stringify(report)).census.meshes, 1, "JSON-ready");
  mesh.position.x = NaN;
  assert.equal(view.report().inspection.counts.nan_transform, 1);
});

test("18: fogVisibility turns a fog density into metres", () => {
  assert.ok(Math.abs(fogVisibility(0.0016) - 1081.7) < 1);
  assert.ok(Math.abs(fogVisibility(0.02) - 86.5) < 0.1);
  assert.equal(fogVisibility(0), Infinity);
  assert.equal(fogVisibility(NaN), Infinity);
  // at that distance 5% of the contrast is left
  const d = fogVisibility(0.01);
  assert.ok(Math.abs(Math.exp(-((0.01 * d) ** 2)) - 0.05) < 1e-9);
  const dry = atmosphereFor(12, "dry"),
    fog = atmosphereFor(12, "fog");
  assert.ok(fogVisibility(fog.fogDensity) < fogVisibility(dry.fogDensity) / 3, "fog shortens it severalfold");
});

test("19: describeAtmosphere gives the light as plain numbers", () => {
  const noon = describeAtmosphere(atmosphereFor(12, "dry")),
    evening = describeAtmosphere(atmosphereFor(18.5, "dry")),
    night = describeAtmosphere(atmosphereFor(1, "dry")),
    fog = describeAtmosphere(atmosphereFor(12, "fog"));
  assert.ok(noon.sun_elevation_deg > 20, `${noon.sun_elevation_deg} degrees at noon`);
  assert.ok(evening.sun_elevation_deg < noon.sun_elevation_deg);
  assert.ok(night.sun_elevation_deg < 0, "the sun is under the horizon at one in the morning");
  assert.ok(night.night > noon.night);
  assert.ok(night.key_elevation_deg > 0, "the key light at night is the moon, above the horizon");
  assert.ok(noon.key_intensity > night.key_intensity);
  assert.equal(fog.weather, "fog");
  assert.ok(fog.visibility_m < noon.visibility_m);
  assert.ok(noon.sun_bearing_deg >= 0 && noon.sun_bearing_deg < 360);
  for (const value of Object.values(noon)) assert.ok(value === null || ["number", "string"].includes(typeof value));
  assert.equal(describeAtmosphere(null), null);
  assert.equal(describeAtmosphere({}).visibility_m, null);
});
