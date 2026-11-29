// node --experimental-default-type=module scripts/test_k2_render-actors_cars.mjs
// Cars, bicycles and the driven car's own effects (render-only: nothing here writes sim state).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const cars = await import("../static/js/render/cars.js");
const { createCarMesh, syncCar, syncCarLights, addHeadlights, createBikeMesh, syncBike } = cars;
const { springToward, SUSPENSION, resetActorMotion } = await import("../static/js/render/actor-motion.js");
const ego = await import("../static/js/render/ego-effects.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");
const { TrafficCarBatches } = await import("../static/js/render/traffic-cars.js");

const pose = { x: 0, y: 0, psi: 0, v: 5, ax: 0, latAccel: 0, delta: 0 };
const STYLES = [0, 2, 3, 5, 6, 7]; // sedan, hatch, suv, sport, wagon, pickup
const box = (geometry) => new THREE.Box3().setFromBufferAttribute(geometry.attributes.position);
const ranges = (mesh, part) => mesh.geometry.userData.parts?.[part] ?? [];

test("every car has reversing lamps that light only while it backs up, in the plates' draw when unlit", () => {
  for (const style of STYLES) {
    const car = createCarMesh(0x335577, `car-${style}`, style);
    const u = car.userData;
    assert.equal(u.reverse.name, "reverse-lamps");
    syncCar(car, pose, 0.1, 0.1);
    assert.equal(u.reverse.visible, false, "driving forward: dark");
    syncCar(car, { ...pose, v: -1.2 }, 0.1, 0.2);
    assert.equal(u.reverse.visible, true, "backing up: lit");
    syncCar(car, { ...pose, v: -0.1 }, 0.1, 0.3);
    assert.equal(u.reverse.visible, false, "creeping: not yet");
    // the unlit lenses are part of the plates' merge, so batched parked cars show them too
    const plates = car.getObjectByName("plates");
    assert.equal(ranges(plates, "reverse-lamp").length, 2);
    assert.equal(ranges(plates, "fog-lamp").length, 2);
    // the lit lens lies just behind the unlit one at the rear bumper
    const lit = box(u.reverse.geometry),
      body = box(car.getObjectByName("bodywork").geometry);
    assert.ok(lit.max.x < body.min.x + 0.1, `${style}: at the rear`);
    assert.ok(lit.min.y > 0.25 && lit.max.y < 0.6, `${style}: in the bumper`);
  }
});

test("hazard lights flash both indicators together", () => {
  const car = createCarMesh();
  syncCar(car, { ...pose, hazards: true }, 0.1, 0.1);
  assert.equal(car.userData.blinkers.left.visible && car.userData.blinkers.right.visible, true);
  syncCar(car, { ...pose, hazards: true }, 0.1, 0.6);
  assert.equal(car.userData.blinkers.left.visible || car.userData.blinkers.right.visible, false);
  syncCar(car, { ...pose, signal: "left" }, 0.1, 0.1);
  assert.equal(car.userData.blinkers.right.visible, false);
});

test("the driven car's fog lamps light in fog; traffic's never do; running lights dim at night", () => {
  const driven = createCarMesh(0x2f7cff, "ego", "compact"),
    traffic = createCarMesh(0x2f7cff, "n1", 0);
  addHeadlights(driven);
  syncCarLights(0, true, "fog");
  syncCar(driven, pose, 0.1, 0);
  syncCar(traffic, pose, 0.1, 0);
  assert.equal(driven.userData.fog.visible, true);
  assert.equal(traffic.userData.fog.visible, false);
  syncCarLights(0, false, "dry");
  syncCar(driven, pose, 0.1, 0);
  assert.equal(driven.userData.fog.visible, false);
  const drl = driven.getObjectByName("daytime-running-lights").material;
  syncCarLights(0, false, "dry");
  const day = drl.emissiveIntensity;
  syncCarLights(1, false, "dry");
  assert.ok(drl.emissiveIntensity < day * 0.5, "position-lamp level at night");
  syncCarLights(0, false, "dry");
  // fog lamps stay inside the body's rounded nose for every style
  for (const style of STYLES) {
    const car = createCarMesh(0x777777, `fog-${style}`, style);
    const fog = box(car.userData.fog.geometry),
      body = box(car.getObjectByName("bodywork").geometry);
    assert.ok(fog.max.z < body.max.z && fog.min.z > body.min.z, `${style}: within the body's width`);
    assert.ok(fog.max.x <= body.max.x + 0.06, `${style}: not ahead of the bumper`);
  }
});

test("new trim: a roof antenna, mirror glass, a rear wiper on hatchbacks, wagons and SUVs, brake discs", () => {
  const byStyle = Object.fromEntries(STYLES.map((s) => [s, createCarMesh(0x777777, `trim-${s}`, s)]));
  for (const [style, car] of Object.entries(byStyle)) {
    const trim = car.getObjectByName("trim-and-interior"),
      chrome = car.getObjectByName("brightwork");
    assert.equal(ranges(trim, "antenna").length, 1, `${style}: antenna`);
    assert.equal(ranges(chrome, "mirror-glass").length, 2, `${style}: mirror glass`);
    // the antenna stands on the roof, at its highest point
    const top = box(car.getObjectByName("bodywork").geometry).max.y;
    const p = trim.geometry.attributes.position,
      [{ start, count }] = ranges(trim, "antenna");
    let high = -Infinity;
    for (let i = start; i < start + count; i++) high = Math.max(high, p.getY(i));
    assert.ok(high > top - 0.03 && high < top + 0.12, `${style}: on the roof, not buried in it`);
  }
  const wiper = (car) => ranges(car.getObjectByName("trim-and-interior"), "rear-wiper").length;
  assert.deepEqual(
    STYLES.map((s) => wiper(byStyle[s])),
    [0, 1, 1, 0, 1, 0],
  );
  // the brake disc sits inside the rim, between the spokes' faces
  const wheel = byStyle[0].userData.wheels[0].wheel;
  const rim = wheel.geometry.groups.find((g) => g.materialIndex === 1);
  let inside = 0;
  const p = wheel.geometry.attributes.position;
  for (let i = rim.start; i < rim.start + rim.count; i++) if (Math.abs(p.getZ(i)) < 0.015) inside++;
  assert.ok(inside >= 40, "disc vertices at the wheel's mid-plane");
});

test("the body rocks back past level once after a hard stop, then settles (damped spring)", () => {
  const car = createCarMesh();
  for (let i = 0; i < 60; i++) syncCar(car, { ...pose, ax: -7 }, 1 / 60, i / 60);
  const dive = car.userData.pitch;
  assert.ok(dive < -0.025, "nose dives under braking");
  let rebound = 0;
  for (let i = 0; i < 90; i++) {
    syncCar(car, { ...pose, v: 0, ax: 0 }, 1 / 60, 1 + i / 60);
    rebound = Math.max(rebound, car.userData.pitch);
  }
  assert.ok(rebound > 0.002, "rocks back past level");
  for (let i = 0; i < 240; i++) syncCar(car, { ...pose, v: 0, ax: 0 }, 1 / 60, 3 + i / 60);
  assert.ok(Math.abs(car.userData.pitch) < 1e-3, "settles");
  resetActorMotion(car);
  assert.equal(car.userData.pitchRate, 0);
  // stable and finite at any frame time
  const u = { x: 0 };
  springToward(u, "x", 1, 5);
  assert.ok(Number.isFinite(u.x) && Math.abs(u.x) < 2);
  springToward(u, "x", 1, Number.NaN);
  assert.ok(Number.isFinite(u.x));
  assert.ok(SUSPENSION.zeta < 1, "under-damped");
});

test("lit lenses keep traffic batched: lamps on or off, cars share their batches", () => {
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: false });
  const a = createCarMesh(0x335577, "a", 0),
    b = createCarMesh(0x335577, "b", 0);
  syncCar(a, { ...pose, v: -1 }, 0.1, 0);
  syncCar(b, { ...pose, x: 5, v: -1 }, 0.1, 0);
  batches.add(a);
  batches.add(b);
  batches.flush();
  const lit = scene.children.filter((m) => m.isInstancedMesh && m.material === a.userData.reverse.material);
  assert.equal(lit.length, 1, "both cars' lit reversing lamps in one instanced draw");
  assert.equal(lit[0].count, 2);
});

test("the driven car seats a driver who looks into turns, and its wheels blur at speed", () => {
  const car = createCarMesh(0x2f7cff, "ego", "compact");
  addHeadlights(car);
  const fx = car.userData.egoEffects;
  assert.ok(fx.driver?.isSkinnedMesh);
  assert.equal(car.userData.body.children.includes(fx.driver), false, "not a body part traffic batches");
  const head = new THREE.Vector3();
  fx.driver.updateWorldMatrix(true, true);
  fx.driver.userData.neck.getWorldPosition(head);
  const roof = box(car.getObjectByName("bodywork").geometry).max.y;
  assert.ok(head.y < roof - 0.15 && head.y > 0.8, `head ${head.y.toFixed(2)} under a ${roof.toFixed(2)} m roof`);
  syncCar(car, { ...pose, signal: "left" }, 0.5, 0);
  assert.ok(fx.driver.userData.neck.rotation.y > 0.2, "looks left before a left turn");
  syncCar(car, { ...pose, signal: "right" }, 1, 1);
  assert.ok(fx.driver.userData.neck.rotation.y < -0.2);
  assert.equal(
    fx.blur.every((f) => !f.visible),
    true,
    "at 5 m/s the spokes are still seen",
  );
  syncCar(car, { ...pose, v: 2 }, 0.1, 2);
  assert.equal(
    fx.blur.some((f) => f.visible),
    false,
  );
  syncCar(car, { ...pose, v: 18 }, 0.1, 2.1);
  assert.equal(
    fx.blur.every((f) => f.visible),
    true,
  );
  assert.ok(fx.blurMaterial.opacity > 0.7);
  assert.equal(ego.blurOpacity(Number.NaN, 0.3), 0);
  // each blur disc is on the wheel's outer face
  for (const face of fx.blur) assert.ok(face.position.z * face.parent.position.z > 0);
  // traffic has none of this
  const traffic = createCarMesh(0x2f7cff, "n2", 0);
  syncCar(traffic, { ...pose, v: 20 }, 0.1, 0);
  assert.equal(traffic.userData.egoEffects, undefined);
  assert.equal(traffic.getObjectByName("driver"), undefined);
});

test("tyre marks: laid under a slide or a hard stop, in world space, cleared on a seek", () => {
  const car = createCarMesh(0x2f7cff, "ego", "compact");
  addHeadlights(car);
  const scene = new THREE.Scene();
  scene.add(car);
  const fx = car.userData.egoEffects;
  assert.equal(ego.skidIntensity({ v: 10, ax: -2, slipping: 0 }), 0);
  assert.ok(ego.skidIntensity({ v: 10, ax: -9.5, slipping: 0 }) > 0.6);
  assert.ok(ego.skidIntensity({ v: 10, ax: 0, slipping: 0.8 }) === 1);
  assert.equal(ego.skidIntensity({ v: 1, ax: -9.5, slipping: 1 }), 0, "too slow to mark");
  let x = 0;
  for (let i = 0; i < 30; i++) {
    x += 0.5;
    syncCar(car, { ...pose, x, v: 15, ax: -9 }, 1 / 30, i / 30);
  }
  assert.ok(fx.skids.laid > 50, `${fx.skids.laid} strips`);
  assert.equal(fx.skids.mesh.visible, true);
  // the marks stay where they were laid when the car moves on
  scene.updateMatrixWorld(true);
  assert.equal(fx.world.matrixWorld.equals(new THREE.Matrix4()), true);
  const p = fx.skids.mesh.geometry.attributes.position;
  assert.ok(p.getX(0) > -1 && p.getX(0) < 4.5, "the first strip is near where braking began");
  assert.ok(Math.abs(p.getY(0) - 0.012) < 1e-6, "on the asphalt, never under it");
  resetActorMotion(car);
  assert.equal(fx.skids.mesh.visible, false);
  assert.equal(fx.skids.laid, 0);
  // a jump starts a new strip rather than painting one across the map
  syncCar(car, { ...pose, x: 0, v: 15, ax: -9 }, 1 / 30, 5);
  syncCar(car, { ...pose, x: 400, v: 15, ax: -9 }, 1 / 30, 5.03);
  assert.equal(fx.skids.laid, 0);
});

test("in snow: rear-wheel tracks and exhaust vapour; neither in the dry", () => {
  const car = createCarMesh(0x2f7cff, "ego", "compact");
  addHeadlights(car);
  const fx = car.userData.egoEffects;
  syncCarLights(0, false, "dry");
  for (let i = 0; i < 20; i++) syncCar(car, { ...pose, x: i * 0.6, v: 8 }, 1 / 20, i / 20);
  assert.equal(fx.tracks.laid, 0);
  assert.equal(fx.vapour.points.visible, false);
  syncCarLights(0.2, true, "snow");
  for (let i = 0; i < 20; i++) syncCar(car, { ...pose, x: i * 0.6, v: 8 }, 1 / 20, 2 + i / 20);
  assert.ok(fx.tracks.laid > 20, "tracks behind the rear wheels");
  // only the two rear wheels track
  assert.ok(fx.tracks.last.size <= 2);
  assert.equal(fx.vapour.points.visible, true);
  const c = fx.vapour.points.geometry.attributes.color.array;
  let alive = 0;
  for (let i = 3; i < c.length; i += 4) if (c[i] > 0) alive++;
  assert.ok(alive >= 2, `${alive} puffs`);
  // puffs start at the tailpipe, behind the car
  const pipe = car.userData.exhaust;
  assert.ok(pipe.x < 0 && pipe.z.length >= 1);
  syncCarLights(0, false, "dry");
  for (let i = 0; i < 60; i++) syncCar(car, { ...pose, v: 8 }, 1 / 20, 5 + i / 20);
  assert.equal(fx.vapour.points.visible, false, "the vapour clears once out of the cold");
  // the instrument glow is dark by day and lit at night
  syncCar(car, pose, 0.1, 9, 0);
  assert.equal(fx.instruments.visible, false);
  syncCar(car, pose, 0.1, 9.1, 1);
  assert.ok(fx.instruments.visible && fx.instruments.material.opacity > 0.5);
  // released with the car
  let disposed = 0;
  fx.skids.mesh.geometry.addEventListener("dispose", () => disposed++);
  fx.vapour.points.geometry.addEventListener("dispose", () => disposed++);
  retireActor(car);
  assert.equal(disposed, 2);
});

test("bicycles: cranks still while coasting, a foot down at a stop, out of the saddle pulling away", () => {
  const bike = createBikeMesh(0x2b6cb0, "rider_7");
  const u = bike.userData,
    rider = u.rider.userData;
  syncBike(bike, { ...pose, v: 5 }, 0.1, 0);
  syncBike(bike, { ...pose, v: 5 }, 0.1, 0.1);
  assert.equal(u.state, "pedalling");
  for (let i = 0; i < 10; i++) syncBike(bike, { ...pose, v: 5 - i * 0.2 }, 0.1, 0.2 + i / 10);
  assert.equal(u.state, "coasting");
  const held = u.crank;
  syncBike(bike, { ...pose, v: 2.9 }, 0.1, 1.3);
  assert.equal(u.crank, held, "the cranks hold while coasting");
  for (let i = 0; i < 20; i++) syncBike(bike, { ...pose, v: 0 }, 0.1, 2 + i / 10);
  assert.equal(u.state, "stopped");
  assert.ok(bike.rotation.x < -0.08, "leans onto the foot down");
  const left = rider.legs.find((l) => l.side < 0);
  assert.ok(Math.abs(left.knee.rotation.z) < 0.2, "the foot-down leg is straight");
  for (let i = 0; i < 6; i++) syncBike(bike, { ...pose, v: 0.4 + i * 0.25 }, 0.1, 4 + i / 10);
  assert.equal(u.state, "standing");
  assert.ok(u.rider.position.y > rider.seatY + 0.05, "out of the saddle");
  assert.equal(cars.riderState(Number.NaN, Number.NaN), "stopped");
  // cadence: riders change gear, so the cranks turn at a steady rate at any speed
  assert.ok(cars.cadence(8) / cars.cadence(4) < 1.35);
  assert.ok(cars.cadence(8) < 10 && cars.cadence(8) > 8);
  assert.equal(cars.cadence(Number.NaN), 0);
});

test("bicycles: hand signals, blinking rear lamps after dark, helmets in several colours", () => {
  const bike = createBikeMesh(0x2b6cb0, "rider_3");
  syncBike(bike, { ...pose, signal: "left" }, 0.1, 0);
  const arms = bike.userData.rider.userData.arms;
  const leftArm = arms.find((a) => a.side < 0),
    rightArm = arms.find((a) => a.side > 0);
  assert.ok(leftArm.shoulder.rotation.x > 1.2, "left arm out");
  assert.ok(rightArm.shoulder.rotation.x < 0.5);
  syncBike(bike, { ...pose, signal: "right" }, 0.1, 0.1);
  assert.ok(rightArm.shoulder.rotation.x < -1.2, "right arm out");
  assert.ok(leftArm.shoulder.rotation.x < 0.5);
  const rear = bike.userData.rear;
  const day = rear.material;
  const states = new Set();
  for (let i = 0; i < 10; i++) {
    syncBike(bike, pose, 0.05, i * 0.05, 1);
    states.add(rear.material);
  }
  assert.equal(states.size, 2, "blinks at night");
  syncBike(bike, pose, 0.05, 1, 0);
  assert.equal(rear.material, day, "a plain reflector by day");
  const helmets = new Set(
    Array.from({ length: 60 }, (_, i) => {
      const m = createBikeMesh(0x2b6cb0, `rider_${i}`);
      let found = null;
      m.traverse((o) => {
        if (o.isMesh && o.geometry.type === "SphereGeometry" && o.parent?.isBone) found = o.material;
      });
      return found;
    }),
  );
  assert.ok(helmets.size >= 4, `${helmets.size} helmet colours`);
});

test("emergency stop signal: hard braking at speed flashes the brake lamps; ordinary braking does not", () => {
  const car = createCarMesh();
  assert.equal(cars.emergencyStop({ ax: -8, v: 20 }, 0.2), true, "off in the second half of each flash");
  assert.equal(cars.emergencyStop({ ax: -8, v: 20 }, 0.05), false);
  assert.equal(cars.emergencyStop({ ax: -4, v: 20 }, 0.2), false, "ordinary braking: steady");
  assert.equal(cars.emergencyStop({ ax: -8, v: 8 }, 0.2), false, "below 50 km/h: steady");
  const levels = new Set();
  for (let i = 0; i < 16; i++) {
    syncCar(car, { ...pose, v: 22 - i * 0.13, ax: -8 }, 1 / 60, i / 60);
    levels.add(car.userData.tail.emissiveIntensity > 1);
  }
  assert.equal(levels.size, 2, "the lamps flash");
});

test("NA side markers, a tow hitch, pickup mud flaps, SUV running boards and a hatch spoiler", () => {
  const parts = (style, mesh, part) =>
    ranges(createCarMesh(0x777777, `p-${style}`, style).getObjectByName(mesh), part).length;
  for (const style of STYLES) assert.equal(parts(style, "rear-lamps", "side-marker"), 2, `${style}: rear side markers`);
  assert.deepEqual(
    STYLES.map((s) => parts(s, "trim-and-interior", "tow-hitch")),
    [0, 0, 1, 0, 0, 1],
  );
  assert.equal(parts(7, "trim-and-interior", "mud-flap"), 4);
  assert.equal(parts(0, "trim-and-interior", "mud-flap"), 0);
  assert.equal(parts(3, "trim-and-interior", "running-board"), 2);
  assert.equal(parts(2, "bodywork", "roof-spoiler"), 1);
  assert.equal(parts(0, "bodywork", "roof-spoiler"), 0);
});

test("a parked car's open door shows its cabin light after dark", () => {
  const owner = { id: "p9", x: 0, y: 0, psi: 0, color: 0x445566, style: 0, curb: "right", spec: { width: 1.8 } };
  const door = { id: "d", owner, x: 1.5, y: 0.9, psi: 0.6, spec: { length: 1.1, width: 0.12 } };
  const mesh = cars.createDoorMesh(owner, door);
  syncCarLights(0, false, "dry");
  cars.syncDoor(mesh, door);
  const day = mesh.userData.opening.material;
  syncCarLights(1, false, "dry");
  cars.syncDoor(mesh, door);
  assert.notEqual(mesh.userData.opening.material, day);
  assert.ok(mesh.userData.opening.material.emissiveIntensity > 0.5);
  syncCarLights(0, false, "dry");
  cars.syncDoor(mesh, door);
  assert.equal(mesh.userData.opening.material, day);
});

test("the driven car's brake and reversing lamps light the road behind it after dark", () => {
  const car = createCarMesh(0x2f7cff, "ego", "compact");
  addHeadlights(car);
  const glow = car.userData.egoEffects.rearGlow;
  assert.ok(glow.position.x < -1.5, "behind the car");
  syncCar(car, { ...pose, v: 0 }, 0.1, 0, 0);
  assert.equal(glow.visible, false, "not by day");
  for (let i = 0; i < 10; i++) syncCar(car, { ...pose, v: 0 }, 0.1, i / 10, 1);
  assert.equal(glow.visible, true, "held on the brakes at night");
  assert.equal(glow.material.color.getHex(), 0xff2410);
  syncCar(car, { ...pose, v: -1.5 }, 0.1, 2, 1);
  assert.equal(glow.material.color.getHex(), 0xf4f6ff, "white backing up");
  ego.syncRearGlow(null, 1, false, 1); // (no effects: nothing to do)
});

test("bicycles share a frame material per colour, look over the shoulder before turning, and light the road", () => {
  const a = createBikeMesh(0x2b6cb0, "x1"),
    b = createBikeMesh(0x2b6cb0, "x2"),
    c = createBikeMesh(0xaa3311, "x3");
  const frame = (bike) =>
    bike.children.find((m) => m.isMesh && m.geometry.type === "BufferGeometry" && m.material.color);
  assert.equal(frame(a).material, frame(b).material);
  assert.notEqual(frame(a).material, frame(c).material);
  retireActor(a);
  assert.equal(frame(b).material.color.getHex(), 0x2b6cb0, "still usable after another bicycle retires");
  syncBike(b, { ...pose, signal: "left" }, 0.1, 0, 0);
  assert.ok(b.userData.rider.userData.neck.rotation.y > 0.4, "looks left");
  syncBike(b, pose, 0.1, 0.1, 0);
  assert.equal(b.userData.rider.userData.neck.rotation.y, 0);
  assert.equal(b.userData.pool.visible, false);
  syncBike(b, pose, 0.1, 0.2, 1);
  assert.ok(b.userData.pool.visible && b.userData.pool.position.x > 1.5, "a pool ahead after dark");
});
