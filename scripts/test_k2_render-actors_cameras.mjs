// node --experimental-default-type=module scripts/test_k2_render-actors_cameras.mjs
// The chase, 360°, cinematic, hood, overhead and far camera rigs (pure geometry; render-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const { ChaseCamera, CHASE } = await import("../static/js/render/chase-camera.js");
const { OrbitCamera, framingScale, IDLE_S, COAST_S } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera, tracksideFov } = await import("../static/js/render/cinematic-camera.js");
const { ViewRigs, TOP, HOOD } = await import("../static/js/render/view-rigs.js");

const car = { x: 0, y: 0, psi: 0, v: 10, r: 0, ax: 0, spec: { length: 4.5, rearOverhang: 0.9 } };
const settle = (rig, ego, frames = 240, ...rest) => {
  let pose;
  for (let i = 0; i < frames; i++) pose = rig.pose(ego, 1 / 60, ...rest);
  return pose;
};
const behind = (pose, ego) => Math.hypot(pose.position[0] - ego.x, pose.position[1] - ego.y);

test("chase: braking carries the camera a little toward the car; accelerating, it lags back", () => {
  const cruise = behind(settle(new ChaseCamera(), car), car);
  const braking = behind(settle(new ChaseCamera(), { ...car, ax: -7 }), car);
  const pulling = behind(settle(new ChaseCamera(), { ...car, ax: 3 }), car);
  assert.ok(cruise - braking > 0.4 && cruise - braking <= CHASE.maxSurge + 1e-9);
  assert.ok(pulling > cruise + 0.15);
  // with camera motion reduced, none of it
  const rig = new ChaseCamera();
  for (let i = 0; i < 60; i++) rig.pose({ ...car, ax: -7 }, 1 / 60, 1.45, false);
  assert.ok(Math.abs(behind(rig.pose({ ...car, ax: -7 }, 1 / 60, 1.45, false), car) - CHASE.back) < 1e-9);
});

test("chase: backing up, the camera rises and looks down past the car", () => {
  const forward = settle(new ChaseCamera(), car);
  const back = settle(new ChaseCamera(), { ...car, v: -2 });
  assert.ok(back.position[2] > forward.position[2] + 1);
  assert.ok(back.look[2] < forward.look[2]);
  assert.ok(behind(back, car) < behind(forward, car));
  const reduced = new ChaseCamera().pose({ ...car, v: -2 }, 1 / 60, 1.45, false);
  assert.ok(reduced.position[2] > forward.position[2] + 1, "with reduced motion it moves up at once");
});

test("chase: a taller vehicle's camera aims higher", () => {
  const car145 = new ChaseCamera().pose(car, 0, 1.45);
  const van = new ChaseCamera().pose(car, 0, 2.6);
  assert.ok(van.look[2] > car145.look[2] + 0.5);
  assert.equal(car145.look[2], 1.1);
});

test("orbit: a flung drag coasts on and slows; a held one stops; reduced motion never coasts", () => {
  const rig = new OrbitCamera();
  rig.pose(car, 1.45, 1 / 60);
  for (let i = 0; i < 6; i++) {
    rig.rotate(-12, 0);
    rig.pose({ ...car, v: 0 }, 1.45, 1 / 60);
  }
  rig.release(true);
  const at = rig.azimuth;
  rig.pose({ ...car, v: 0 }, 1.45, 1 / 60);
  const step = rig.azimuth - at;
  assert.ok(step > 0.02, "keeps turning");
  for (let i = 0; i < Math.ceil((COAST_S * 6) / (1 / 60)); i++) rig.pose({ ...car, v: 0 }, 1.45, 1 / 60);
  const resting = rig.azimuth;
  rig.pose({ ...car, v: 0 }, 1.45, 1 / 60);
  assert.ok(Math.abs(rig.azimuth - resting) < 1e-6, "and comes to rest");
  // held still before letting go: no fling
  const held = new OrbitCamera();
  held.rotate(-12, 0);
  held.pose(car, 1.45, 1 / 60);
  for (let i = 0; i < 30; i++) held.pose(car, 1.45, 1 / 60);
  held.release(true);
  const before = held.azimuth;
  held.pose(car, 1.45, 1 / 60);
  assert.equal(held.azimuth, before);
  // reduced motion
  const calm = new OrbitCamera();
  calm.rotate(-12, 0);
  calm.pose(car, 1.45, 1 / 60, { motion: false });
  calm.release(true);
  const still = calm.azimuth;
  calm.pose(car, 1.45, 1 / 60, { motion: false });
  assert.equal(calm.azimuth, still);
});

test("orbit: left alone beside a car standing still, the view turns slowly round it", () => {
  const rig = new OrbitCamera();
  const stopped = { ...car, v: 0 };
  for (let i = 0; i < IDLE_S * 60 - 10; i++) rig.pose(stopped, 1.45, 1 / 60);
  const start = rig.azimuth;
  for (let i = 0; i < 120; i++) rig.pose(stopped, 1.45, 1 / 60);
  const turned = Math.atan2(Math.sin(rig.azimuth - start), Math.cos(rig.azimuth - start));
  assert.ok(turned > 0.15, "turning after the idle time");
  const moving = new OrbitCamera();
  for (let i = 0; i < (IDLE_S + 2) * 60; i++) moving.pose(car, 1.45, 1 / 60);
  assert.equal(moving.azimuth, Math.PI, "never while driving");
  rig.rotate(1, 0);
  const touched = rig.azimuth;
  rig.pose(stopped, 1.45, 1 / 60);
  assert.equal(rig.azimuth, touched, "input stops the turntable");
});

test("orbit: a longer photo lens dollies the camera back so the car keeps its size", () => {
  assert.equal(framingScale(58), 1);
  assert.equal(framingScale(null), 1);
  assert.ok(framingScale(29) > 2);
  const rig = new OrbitCamera();
  const base = rig.pose(car, 1.45, 0);
  const tele = rig.pose(car, 1.45, 0, { fov: 29 });
  const d = (p) => Math.hypot(p.x - p.look[0], p.y - p.look[1], p.z - p.look[2]);
  assert.ok(Math.abs(d(tele) / d(base) - framingScale(29)) < 1e-9);
  assert.equal(rig.distance, 10, "the requested distance is unchanged");
});

test("cinematic: the trackside lens zooms with distance; a long vehicle gets a wider aerial orbit", () => {
  assert.ok(tracksideFov(80) < tracksideFov(20));
  assert.equal(tracksideFov(0.0), 38);
  assert.ok(tracksideFov(1000) >= 14 && tracksideFov(1) <= 50);
  const rig = new CinematicCamera();
  const a = rig.pose(car, 0);
  assert.equal(a.shot, "trackside");
  const later = rig.pose({ ...car, x: 25 }, 1);
  assert.ok(later.fov > a.fov, "wider as the car comes near");
  const aerial = (spec) => {
    const r = new CinematicCamera();
    r.index = 1;
    r.cut({ ...car, spec });
    const p = r.pose({ ...car, spec }, 0);
    return Math.hypot(p.position[0] - p.look[0], p.position[1] - p.look[1]);
  };
  assert.ok(Math.abs(aerial(car.spec) - 30) < 1e-9);
  assert.ok(aerial({ length: 12, rearOverhang: 2.5 }) > 40);
});

test("cinematic: the profile shot dollies along the car; hero shots alternate sides; never under the road", () => {
  const rig = new CinematicCamera();
  rig.index = 4;
  rig.cut(car); // the profile
  const start = rig.pose(car, 0),
    end = rig.pose(car, 4.9);
  assert.equal(start.shot, "profile");
  assert.ok(start.position[0] - end.position[0] > 1.5, "moved back along the car");
  const sides = [];
  for (let k = 0; k < 2; k++) {
    rig.index = 5;
    rig.cut(car);
    sides.push(Math.sign(rig.pose(car, 0).position[1]));
  }
  assert.equal(sides[0], -sides[1]);
  const low = new CinematicCamera();
  low.index = 5;
  low.cut(car);
  assert.ok(low.pose(car, 0, 0.3).position[2] >= 0.3);
});

test("hood: looks into the curve; overhead: rises and leads with speed; far: trails the heading", () => {
  const rigs = new ViewRigs();
  const straight = rigs.hood(car, 1 / 60);
  for (let i = 0; i < 120; i++) rigs.hood({ ...car, r: 0.3 }, 1 / 60);
  const curve = rigs.hood({ ...car, r: 0.3 }, 1 / 60);
  assert.ok(curve.look[1] > straight.look[1] + 2, "aims left into a left curve");
  assert.ok(curve.look[1] <= HOOD.maxLook + 1e-9);
  assert.equal(new ViewRigs().hood({ ...car, r: 0.3 }, 1 / 60, undefined, false).look[1], 0, "reduced motion: ahead");
  const top = new ViewRigs();
  const parked = top.top({ ...car, v: 0 }, 0);
  assert.equal(parked.position[2], TOP.height);
  assert.equal(parked.position[0], 0);
  for (let i = 0; i < 300; i++) top.top({ ...car, v: 14 }, 1 / 60);
  const fast = top.top({ ...car, v: 14 }, 1 / 60);
  assert.ok(fast.position[2] > TOP.height + 15 && fast.position[0] > 20);
  assert.equal(fast.look[0], fast.position[0], "still straight down, north up");
  const far = new ViewRigs();
  far.far(car, 0);
  const turned = far.far({ ...car, psi: 1 }, 1 / 60);
  assert.ok(Math.abs(turned.position[1]) < 28 * Math.sin(1) * 0.5, "the heading trails the car's");
  // a seek or teleport starts each rig from rest
  far.jumped(car);
  assert.equal(far.jumped({ ...car, x: 500 }), true);
  assert.equal(far.farHeading, null);
  for (const pose of [rigs.hood({}, 0), new ViewRigs().top({}, 0), new ViewRigs().far({}, 0)])
    assert.ok([...pose.position, ...pose.look].every(Number.isFinite), "finite on an empty pose");
});
