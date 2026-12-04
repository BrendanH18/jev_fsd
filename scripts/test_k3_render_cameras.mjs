// node --experimental-default-type=module scripts/test_k3_render_cameras.mjs
// Third-thousand render checks: the camera lens rules, the rear and wheel views, the 360° view's
// named places and saved framing, the cinematic director's controls and the view's camera guards.
// Pure geometry on plain numbers; nothing here builds a World.
import assert from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const lens = await import("../static/js/render/camera-lens.js");
const { ChaseCamera, CHASE, chaseScale } = await import("../static/js/render/chase-camera.js");
const { OrbitCamera, ORBIT_VIEWS } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera, CINEMATIC_SHOTS } = await import("../static/js/render/cinematic-camera.js");
const { ViewRigs, FAR, REAR, WHEEL } = await import("../static/js/render/view-rigs.js");
const { SceneView, CAMERA_MODES, EXTRA_CAMERA_MODES, fromThree, toThree } = await import(
  "../static/js/render/scene.js"
);

const car = {
  x: 0,
  y: 0,
  psi: 0,
  v: 10,
  r: 0,
  ax: 0,
  spec: { length: 4.5, rearOverhang: 0.9, wheelbase: 2.7, width: 1.9 },
};
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// A SceneView without a renderer: the camera methods only need these fields.
function fakeView(aspect = 1) {
  const camera = new THREE.PerspectiveCamera(58, aspect, 0.3, 6000);
  let projections = 0;
  const update = camera.updateProjectionMatrix.bind(camera);
  camera.updateProjectionMatrix = () => {
    projections++;
    update();
  };
  const view = Object.assign(Object.create(SceneView.prototype), {
    camera,
    camPos: new THREE.Vector3(),
    camLook: new THREE.Vector3(),
    orbit: new OrbitCamera(),
    cinematic: new CinematicCamera(),
    chase: new ChaseCamera(),
    sky: new THREE.Object3D(),
    followShadow() {},
  });
  view.setCamera("chase");
  return { view, camera, projections: () => projections };
}

test("1: a portrait window widens the lens until the view across reaches the minimum", () => {
  // landscape and square windows keep the lens exactly
  for (const aspect of [1, 1.6, 2.4]) assert.equal(lens.fovForAspect(58, aspect), 58);
  assert.equal(lens.fovForAspect(58, 0.95), 58, "a near-square window already shows enough");
  const phone = 390 / 844;
  assert.ok(lens.horizontalFov(58, phone) < 29, "the gap: under 29 degrees across");
  const wide = lens.fovForAspect(58, phone);
  assert.equal(wide, lens.MAX_VFOV, "capped rather than a fisheye");
  assert.ok(lens.horizontalFov(wide, phone) > 45);
  const tablet = lens.fovForAspect(58, 0.75);
  assert.ok(tablet > 58 && tablet < lens.MAX_VFOV);
  assert.ok(close(lens.horizontalFov(tablet, 0.75), lens.MIN_HFOV, 1e-6));
  // bad numbers leave the lens alone
  assert.equal(lens.fovForAspect(58, NaN), 58);
  assert.equal(lens.fovForAspect(58, 0), 58);
  assert.equal(lens.horizontalFov(NaN, 1), 0);
  // the view applies it, and photo mode's chosen lens is taken as it is
  const { view, camera } = fakeView(phone);
  view.updateCamera(car, 0.016);
  assert.equal(camera.fov, lens.MAX_VFOV);
  view.photoFov = 35;
  view.updateCamera(car, 0.016);
  assert.equal(camera.fov, 35);
});

test("2: the overhead view moves its near plane out, for a finer depth buffer on the ground", () => {
  assert.equal(lens.clipPlanes("chase").near, 0.3);
  assert.equal(lens.clipPlanes("hood").near, 0.3);
  assert.equal(lens.clipPlanes("top").near, 20);
  assert.equal(lens.clipPlanes("nonsense").near, 0.3);
  const before = lens.depthResolution(130, 0.3, 6000),
    after = lens.depthResolution(130, lens.clipPlanes("top").near, 6000);
  assert.ok(before > 0.003, "millimetres at the road from 130 m up");
  assert.ok(before / after > 60);
  assert.equal(lens.depthResolution(0), Infinity);
  assert.equal(lens.depthResolution(10, 0), Infinity);
  const { view, camera, projections } = fakeView();
  view.updateCamera(car, 0.016);
  assert.equal(projections(), 0, "the chase view keeps its projection");
  view.setCamera("top");
  view.updateCamera(car, 0.016);
  assert.equal(camera.near, 20);
  assert.equal(projections(), 1);
  view.updateCamera(car, 0.016);
  assert.equal(projections(), 1, "and it is not rebuilt every frame");
  view.setCamera("chase");
  view.updateCamera(car, 0.016);
  assert.equal(camera.near, 0.3);
});

test("3: the far view keeps a 1 m near plane", () => {
  assert.equal(lens.clipPlanes("far").near, 1);
  assert.equal(lens.clipPlanes("far").far, 6000);
  const { view, camera } = fakeView();
  view.setCamera("far");
  view.updateCamera(car, 0.016);
  assert.equal(camera.near, 1);
  assert.ok(camera.position.y > 16, "17 m up");
});

test("4: a car with no finite pose keeps the last good view", () => {
  assert.equal(lens.finitePose(car), true);
  assert.equal(lens.finitePose({ ...car, psi: NaN }), false);
  assert.equal(lens.finitePose({ ...car, x: Infinity }), false);
  assert.equal(lens.finitePose(null), false);
  for (const mode of [...CAMERA_MODES, ...EXTRA_CAMERA_MODES]) {
    const { view, camera } = fakeView();
    view.setCamera(mode);
    assert.equal(view.updateCamera(car, 0.016), true);
    const at = camera.position.toArray();
    assert.equal(view.updateCamera({ ...car, x: NaN }, 0.016), false, mode);
    assert.equal(view.updateCamera({ ...car, psi: NaN }, 0.016), false, mode);
    assert.deepEqual(camera.position.toArray(), at, mode);
    assert.equal(Number.isFinite(camera.quaternion.x + camera.quaternion.w), true, mode);
  }
});

test("5: an eased camera position that turned to NaN recovers on the next good frame", () => {
  const { view, camera } = fakeView();
  view.updateCamera(car, 0.016);
  view.camPos.set(NaN, NaN, NaN);
  view.updateCamera(car, 0.016);
  assert.equal(Number.isFinite(camera.position.x + camera.position.y + camera.position.z), true);
  assert.ok(Math.abs(camera.position.x + CHASE.back) < 0.5, "back behind the car");
  view.camLook.set(0, Infinity, 0);
  view.updateCamera(car, 0.016);
  assert.equal(Number.isFinite(view.camLook.y), true);
});

test("6: cameraState gives the camera as plain data in sim coordinates", () => {
  const { view } = fakeView(1.6);
  view.updateCamera({ ...car, x: 100, y: 50, psi: Math.PI / 2 }, 0.016);
  const state = view.cameraState();
  assert.equal(state.mode, "chase");
  assert.ok(close(state.position[0], 100, 1e-3) && close(state.position[1], 50 - CHASE.back, 1e-3));
  assert.ok(close(state.position[2], CHASE.up, 1e-3), "z is up");
  assert.ok(close(state.heading, Math.PI / 2, 1e-3), "looking north, as the car heads");
  assert.ok(state.pitch < 0, "and down at the car");
  assert.equal(state.fov, 58);
  assert.ok(close(state.horizontal_fov, lens.horizontalFov(58, 1.6), 0.01));
  assert.equal(state.near, 0.3);
  assert.equal(state.shot, undefined);
  assert.equal(JSON.parse(JSON.stringify(state)).mode, "chase", "JSON-ready");
  // straight down, the heading is unknown rather than a made-up number
  const down = new THREE.PerspectiveCamera();
  down.position.set(0, 100, 0);
  down.up.set(0, 0, -1);
  down.lookAt(0, 0, 0);
  down.updateMatrixWorld();
  const overhead = lens.describeCamera(down);
  assert.equal(overhead.heading, null);
  assert.ok(close(overhead.pitch, -Math.PI / 2, 1e-3));
  assert.equal(overhead.look, null);
  // fromThree undoes toThree
  assert.deepEqual(fromThree(toThree(3, 4, 5)), [3, 4, 5]);
});

test("7: the camera control steps backwards as well as forwards", () => {
  const { view } = fakeView();
  assert.equal(Object.isFrozen(CAMERA_MODES), true);
  const forward = CAMERA_MODES.map(() => view.toggleCamera());
  assert.deepEqual(forward, [...CAMERA_MODES.slice(1), CAMERA_MODES[0]]);
  assert.equal(view.toggleCamera(-1), CAMERA_MODES.at(-1));
  assert.equal(view.toggleCamera(-1), CAMERA_MODES.at(-2));
  // from a view outside the cycle: on to the first, back to the last
  view.setCamera("rear");
  assert.equal(view.toggleCamera(), CAMERA_MODES[0]);
  view.setCamera("wheel");
  assert.equal(view.toggleCamera(-1), CAMERA_MODES.at(-1));
  assert.equal(view.setCamera("nonsense"), "chase");
});

test("8: the rear view looks back down the road from the back window", () => {
  const rigs = new ViewRigs();
  const pose = rigs.rear({ ...car, x: 10, y: 5, psi: 0 }, 1.45);
  assert.ok(pose.position[0] < 10 && pose.position[0] > 10 - 0.9, "inside the rear bumper");
  assert.equal(pose.position[1], 5);
  assert.ok(pose.look[0] < pose.position[0] - REAR.behind + 1e-9, "aimed behind the car");
  assert.ok(pose.look[2] < pose.position[2]);
  assert.ok(rigs.rear(car, 2.6).position[2] > pose.position[2] + 0.8, "higher in a taller vehicle");
  assert.equal(Number.isFinite(rigs.rear({ x: 0, y: 0, psi: 0 }, NaN).position[2]), true);
  const { view, camera } = fakeView();
  assert.equal(view.setCamera("rear"), "rear");
  view.updateCamera(car, 0.016);
  const dir = camera.getWorldDirection(new THREE.Vector3());
  assert.ok(dir.x < -0.99, "the camera faces backwards");
  assert.equal(camera.fov, 64);
});

test("9: the wheel view sits low beside the front wheel on the driver's side", () => {
  const rigs = new ViewRigs();
  const pose = rigs.wheel(car);
  assert.ok(pose.position[1] > 1.9 / 2, "left of the car, outside its body");
  assert.ok(close(pose.position[1], 1.9 / 2 + WHEEL.out));
  assert.equal(pose.position[2], WHEEL.z);
  assert.ok(pose.position[0] > 0 && pose.position[0] < 2.7, "between the axles, near the front");
  assert.ok(pose.look[0] > 2.7 + 20);
  // heading north, left is west
  const north = rigs.wheel({ ...car, psi: Math.PI / 2 });
  assert.ok(north.position[0] < -0.9);
  // a wider vehicle moves it out
  assert.ok(rigs.wheel({ ...car, spec: { ...car.spec, width: 2.5 } }).position[1] > pose.position[1] + 0.25);
  const { view, camera } = fakeView();
  view.setCamera("wheel");
  view.updateCamera(car, 0.016);
  assert.ok(close(camera.position.y, WHEEL.z, 1e-6));
});

test("10: the far view backs off and rises for a long vehicle", () => {
  const ego = { ...car, v: 0 };
  const carPose = new ViewRigs().far(ego, 0.016);
  assert.deepEqual(carPose.position, [-FAR.back, 0, FAR.up], "a car's view is as it was");
  const bus = new ViewRigs().far({ ...ego, spec: { ...car.spec, length: 12 } }, 0.016);
  assert.ok(close(bus.position[0], -(FAR.back + 7.5 * FAR.perMetre)));
  assert.ok(bus.position[2] > FAR.up + 6);
  const train = new ViewRigs().far({ ...ego, spec: { length: 200 } }, 0.016);
  assert.ok(close(train.position[0], -(FAR.back + FAR.maxExtra)), "up to a limit");
  assert.equal(new ViewRigs().far({ x: 0, y: 0, psi: 0 }, 0.016).position[2], FAR.up);
});

test("11: the 360° view turns by keyboard-sized angles without coasting", () => {
  const rig = new OrbitCamera();
  const start = rig.azimuth,
    tilt = rig.elevation;
  rig.nudge(0.2, 0.1);
  assert.ok(close(Math.abs(Math.atan2(Math.sin(rig.azimuth - start), Math.cos(rig.azimuth - start))), 0.2));
  assert.ok(close(rig.elevation, tilt + 0.1));
  rig.nudge(0, 10);
  assert.equal(rig.elevation, 1.36, "kept inside the drag's own limits");
  rig.nudge(0, -10);
  assert.equal(rig.elevation, 0.12);
  rig.nudge(NaN, NaN);
  assert.equal(rig.elevation, 0.12);
  // it stops a coast and never starts one
  rig.spin = 3;
  rig.flung = true;
  rig.nudge(0.1, 0);
  const at = rig.azimuth;
  rig.pose({ ...car, v: 5 }, 1.45, 1 / 60);
  rig.pose({ ...car, v: 5 }, 1.45, 1 / 60);
  assert.equal(rig.azimuth, at);
  assert.equal(rig.idle > 0 && rig.idle < 0.1, true, "and counts as touching the view");
});

test("12: the 360° view looks from named places", () => {
  const rig = new OrbitCamera();
  rig.setDistance(14, car.spec);
  assert.equal(rig.lookFrom("left"), true);
  let pose = rig.pose({ ...car, v: 5 }, 1.45, 0);
  assert.ok(pose.y > 5 && Math.abs(pose.x - pose.look[0]) < 1e-6, "on the car's left, level with its middle");
  rig.lookFrom("right");
  assert.ok(rig.pose({ ...car, v: 5 }, 1.45, 0).y < -5);
  rig.lookFrom("front");
  pose = rig.pose({ ...car, v: 5 }, 1.45, 0);
  assert.ok(pose.x > pose.look[0] + 5 && Math.abs(pose.y) < 1e-6);
  rig.lookFrom("above");
  assert.ok(rig.pose({ ...car, v: 5 }, 1.45, 0).z > 13);
  assert.equal(rig.distance, 14, "the zoom is kept");
  assert.equal(rig.lookFrom("underneath"), false);
  assert.equal(rig.lookFrom("constructor"), false);
  assert.equal(Object.isFrozen(ORBIT_VIEWS) && Object.isFrozen(ORBIT_VIEWS.rear), true);
  // "rear" is where reset puts it
  rig.lookFrom("rear");
  const fresh = new OrbitCamera();
  assert.ok(close(Math.cos(rig.azimuth), Math.cos(fresh.azimuth)) && rig.elevation === fresh.elevation);
});

test("13: a 360° framing can be saved and put back", () => {
  const rig = new OrbitCamera();
  rig.rotate(120, -40);
  rig.setDistance(17, car.spec);
  const saved = JSON.parse(JSON.stringify(rig.state()));
  const other = new OrbitCamera();
  other.pose(car, 1.45, 1 / 60); // (showing its own zoom)
  const now = other.restore(saved, car.spec);
  assert.deepEqual(now, saved);
  const a = rig.pose(car, 1.45, 0),
    b = other.pose(car, 1.45, 0);
  assert.ok(close(a.x, b.x) && close(a.y, b.y) && close(a.z, b.z), "no glide from the old zoom");
  // out of range is brought inside; rubbish changes nothing
  const kept = other.restore({ azimuth: 50, elevation: 9, distance: 1e6 }, car.spec);
  assert.ok(Math.abs(kept.azimuth) <= Math.PI && kept.elevation === 1.36 && kept.distance === 35);
  assert.deepEqual(other.restore({ azimuth: "x", elevation: null, distance: NaN }), kept);
  assert.deepEqual(other.restore(null), kept);
  assert.deepEqual(other.restore("left"), kept);
});

test("14: the cinematic view can be cut to its next shot", () => {
  const director = new CinematicCamera();
  director.skip(); // (before the first pose: nothing to end)
  assert.equal(director.pose(car, 0.016).shot, "trackside");
  director.skip();
  const next = director.pose(car, 0.016);
  assert.equal(next.shot, "bumper");
  assert.equal(next.cut, true);
  assert.equal(director.pose(car, 0.016).cut, false);
  const { view } = fakeView();
  assert.equal(view.nextShot(), false, "only in the cinematic view");
  view.setCamera("cinematic");
  view.updateCamera(car, 0.016);
  const first = view.cinematic.shot.name;
  assert.equal(view.nextShot(), true);
  view.updateCamera(car, 0.016);
  assert.notEqual(view.cinematic.shot.name, first);
});

test("15: the cinematic view reports the shot on screen", () => {
  const director = new CinematicCamera();
  assert.equal(director.info(), null);
  director.pose(car, 0.016);
  director.skip();
  director.pose(car, 0.016);
  for (let i = 0; i < 60; i++) director.pose(car, 1 / 60);
  const info = director.info();
  assert.equal(info.shot, "bumper");
  assert.equal(info.index, 1);
  assert.equal(info.of, CINEMATIC_SHOTS.length);
  assert.ok(close(info.elapsed, 1, 1e-6) && close(info.remaining, 5, 1e-6));
  director.skip();
  assert.equal(director.info().remaining, 0);
  const { view } = fakeView();
  view.setCamera("cinematic");
  view.updateCamera(car, 0.016);
  assert.equal(view.cameraState().shot.shot, "trackside");
});

test("16: with camera motion reduced the cinematic shots hold still", () => {
  const still = { ...car, v: 0 };
  const run = (motion) => {
    const director = new CinematicCamera();
    director.setShots(["aerial"]);
    const first = director.pose(still, 0.016, 1.45, motion);
    let last;
    for (let i = 0; i < 120; i++) last = director.pose(still, 1 / 60, 1.45, motion);
    return [first, last];
  };
  const [a0, a1] = run(true);
  assert.ok(Math.hypot(a1.position[0] - a0.position[0], a1.position[1] - a0.position[1]) > 5, "it circles");
  const [r0, r1] = run(false);
  assert.deepEqual(r1.position, r0.position, "reduced: it holds its place");
  assert.equal(r1.lag, 0, "and steps with the car instead of easing");
  assert.ok(a1.lag > 0);
  const profile = new CinematicCamera();
  profile.setShots(["profile"]);
  const p0 = profile.pose(still, 0.016, 1.45, false);
  for (let i = 0; i < 100; i++) profile.pose(still, 1 / 60, 1.45, false);
  assert.deepEqual(profile.pose(still, 1 / 60, 1.45, false).position, p0.position);
  // the view passes its camera-motion setting on
  const { view } = fakeView();
  view.cameraMotion = false;
  view.cinematic.setShots(["aerial"]);
  view.setCamera("cinematic");
  view.updateCamera(still, 0.016);
  const at = view.camera.position.toArray();
  for (let i = 0; i < 60; i++) view.updateCamera(still, 1 / 60);
  assert.deepEqual(view.camera.position.toArray(), at);
});

test("17: the cinematic director can be kept to chosen shots", () => {
  const director = new CinematicCamera();
  assert.deepEqual(director.setShots(["hero", "nonsense", "aerial"]), ["hero", "aerial"]);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    seen.push(director.pose(car, 0.016).shot);
    director.skip();
  }
  assert.deepEqual(seen, ["hero", "aerial", "hero", "aerial"]);
  assert.equal(director.info().of, 2);
  assert.deepEqual(director.setShots(["nonsense"]), ["hero", "aerial"], "no known name: unchanged");
  // a reset (the view being chosen again) keeps the choice; setShots() brings everything back
  director.reset();
  assert.equal(director.pose(car, 0.016).shot, "hero");
  assert.deepEqual(director.setShots(), [...CINEMATIC_SHOTS]);
  assert.equal(director.pose(car, 0.016).shot, "trackside");
  // a standing car still passes over trackside shots, unless they are all it has
  const parked = new CinematicCamera();
  parked.setShots(["trackside", "lead"]);
  assert.equal(parked.pose({ ...car, v: 0 }, 0.016).shot, "lead");
  parked.setShots(["trackside"]);
  assert.equal(parked.pose({ ...car, v: 0 }, 0.016).shot, "trackside");
});

test("18: the chase camera can sit closer or further back", () => {
  const ego = { ...car, v: 0 };
  const usual = new ChaseCamera().pose(ego, 0.016);
  assert.deepEqual(new ChaseCamera().pose(ego, 0.016, 1.45, true, 1), usual, "1 changes nothing");
  const near = new ChaseCamera().pose(ego, 0.016, 1.45, true, 0.7);
  assert.ok(close(near.position[0], -CHASE.back * 0.7));
  assert.ok(near.position[2] < usual.position[2] && near.position[2] > 1.1, "lower, but still over the car");
  assert.deepEqual(near.look, usual.look);
  const far = new ChaseCamera().pose(ego, 0.016, 1.45, true, 1.5);
  assert.ok(close(far.position[0], -CHASE.back * 1.5) && far.position[2] > usual.position[2]);
  assert.equal(chaseScale(100), CHASE.maxScale);
  assert.equal(chaseScale(0), CHASE.minScale);
  assert.equal(chaseScale("far"), 1);
  assert.equal(chaseScale(NaN), 1);
  const { view, camera } = fakeView();
  view.chaseDistance = 1.5;
  view.updateCamera(ego, 0.016);
  assert.ok(close(camera.position.x, -CHASE.back * 1.5, 1e-6));
});

test("19: the overhead view can turn with the car instead of keeping north up", () => {
  const rigs = new ViewRigs();
  assert.deepEqual(rigs.topUp({ ...car, psi: 1 }, 0.016), [0, 1], "north up unless asked");
  const first = rigs.topUp({ ...car, psi: 0 }, 0.016, true);
  assert.deepEqual(first, [1, 0], "the car's heading is up");
  const turning = rigs.topUp({ ...car, psi: 1 }, 0.05, true);
  const angle = Math.atan2(turning[1], turning[0]);
  assert.ok(angle > 0.05 && angle < 0.5, "it turns after the car over a moment");
  for (let i = 0; i < 300; i++) rigs.topUp({ ...car, psi: 1 }, 0.05, true);
  const settled = rigs.topUp({ ...car, psi: 1 }, 0.05, true);
  assert.ok(close(Math.atan2(settled[1], settled[0]), 1, 1e-3));
  assert.deepEqual(new ViewRigs().topUp({ ...car, psi: 2 }, 0.05, true, false), [Math.cos(2), Math.sin(2)]);
  const { view, camera } = fakeView();
  view.setCamera("top");
  view.updateCamera({ ...car, psi: 0 }, 0.016);
  // north up: screen-up is -z in Three (north); heading up: +x (east, the way the car is going)
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  assert.ok(up.z < -0.99);
  view.topHeadingUp = true;
  view.updateCamera({ ...car, psi: 0 }, 0.016);
  const turned = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  assert.ok(turned.x > 0.99);
});

test("20: the 360° view's idle turntable can be switched off", async () => {
  const { IDLE_S } = await import("../static/js/render/orbit-camera.js");
  const still = { ...car, v: 0 };
  const wait = (rig) => {
    for (let i = 0; i < (IDLE_S + 2) * 30; i++) rig.pose(still, 1.45, 1 / 30);
  };
  const turning = new OrbitCamera(),
    held = new OrbitCamera();
  const start = held.azimuth;
  assert.equal(held.setTurntable(false), false);
  wait(turning);
  wait(held);
  assert.notEqual(turning.azimuth, start, "left alone beside a standing car, the view turns");
  assert.equal(held.azimuth, start, "switched off, it holds");
  held.reset();
  assert.equal(held.turntable, false, "the choice outlives a reset of the view");
  assert.equal(held.setTurntable(1), true);
  wait(held);
  assert.notEqual(held.azimuth, start);
});

test("21: the cinematic shots can run longer or shorter", () => {
  const cuts = (pace) => {
    const director = new CinematicCamera();
    director.setShots(["bumper", "lead"]);
    director.setPace(pace);
    let n = 0;
    for (let i = 0; i < 60 * 30; i++) if (director.pose(car, 1 / 60).cut) n++;
    return n;
  };
  const usual = cuts(1);
  assert.ok(usual >= 5 && usual <= 6, `${usual} cuts in half a minute of six-second shots`);
  assert.ok(cuts(2) <= 3);
  assert.ok(cuts(0.5) >= 10);
  const director = new CinematicCamera();
  assert.equal(director.setPace(100), 4);
  assert.equal(director.setPace(0), 0.25);
  assert.equal(director.setPace("slow"), 1);
  assert.equal(director.setPace(), 1);
  director.setShots(["bumper"]);
  director.setPace(2);
  director.pose(car, 1 / 60);
  assert.ok(Math.abs(director.info().remaining - 12) < 0.1, "the shot on screen reports its paced length");
});

test("22: the overhead view climbs over a tower beside the car instead of cutting it open", () => {
  const tower = {
    h: 212,
    pts: [
      [15, -20],
      [55, -20],
      [55, 20],
      [15, 20],
    ],
  };
  const low = {
    h: 60,
    pts: [
      [-40, -20],
      [-15, -20],
      [-15, 20],
      [-40, 20],
    ],
  };
  const roofAt = lens.tallRoofs([tower, low, { h: 300 }, null]);
  assert.equal(roofAt(0, 0), 212, "15 m from the car");
  assert.equal(roofAt(-300, 0), 0);
  assert.equal(lens.tallRoofs(undefined)(0, 0), 0);
  const street = { ...car, v: 0 };
  // before: 130 m up, level with the tower's middle and with everything within 20 m cut away
  const { view, camera } = fakeView(1.6);
  view.setCamera("top");
  view.updateCamera(street, 0.016);
  assert.ok(close(camera.position.y, 130, 1e-6) && camera.near === 20, "with no towers it is as it was");
  view.roofAt = roofAt;
  view.setCamera("top");
  view.updateCamera(street, 0.016);
  assert.ok(camera.position.y >= 212 + camera.near, `${camera.position.y} m up, near plane ${camera.near} m`);
  assert.equal(camera.near, 20);
  // driving up to it, the camera rises smoothly, and the near plane never reaches the roof on the way
  view.roofAt = roofAt;
  view.setCamera("top");
  let last = null,
    climbed = 0;
  for (let x = -200; x <= 0; x += 0.2) {
    view.updateCamera({ ...car, x, v: 12 }, 1 / 60);
    const z = camera.position.y;
    if (last !== null) assert.ok(Math.abs(z - last) < 6, `${z - last} m in a frame`);
    if (roofAt(camera.position.x, -camera.position.z) === 212 && z > 212.5) {
      assert.ok(z - camera.near >= 212, `the roof is cut at ${z} m with a near plane of ${camera.near} m`);
      climbed++;
    }
    last = z;
  }
  assert.ok(climbed > 10 && last > 212, `${last} m up beside the tower`);
});
