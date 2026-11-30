// node --experimental-default-type=module scripts/test_k2_render-actors_fleet.mjs
// Buses, streetcars, trains, emergency and work vehicles, and the feature views that draw them.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { syncBodySway, resetActorMotion } = await import("../static/js/render/actor-motion.js");
const { createBusMesh, syncBus, kneel } = await import("../static/js/render/bus.js");
const { createStreetcarMesh, syncStreetcar } = await import("../static/js/render/streetcar.js");
const { createSchoolBusMesh, syncSchoolBus, CROSSING_ARM_M } = await import("../static/js/render/school-bus.js");
const { createEmergencyMesh, syncEmergency, WIGWAG_S } = await import("../static/js/render/emergency.js");
const { createPlowMesh, syncPlow } = await import("../static/js/render/snow-plow.js");
const { createTruckMesh, syncTruck } = await import("../static/js/render/collection-truck.js");
const { createVanMesh, syncVan } = await import("../static/js/render/delivery-van.js");
const { createRoadsideMesh, syncRoadside } = await import("../static/js/render/roadside.js");
const rail = await import("../static/js/render/rail.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");

const pose = { x: 0, y: 0, psi: 0, v: 8, ax: 0, latAccel: 0, delta: 0 };
const run = (mesh, sync, state, frames = 60, dt = 1 / 60) => {
  for (let i = 0; i < frames; i++) sync(mesh, state, dt, i * dt, 0);
};

test("heavy vehicles' bodies dip under braking and lean out of turns, about their middle", () => {
  const kinds = [
    ["bus", createBusMesh("b1", "14 Downtown"), syncBus],
    ["school bus", createSchoolBusMesh("s1"), syncSchoolBus],
    ["ambulance", createEmergencyMesh("ambulance", "a1"), syncEmergency],
    ["fire truck", createEmergencyMesh("fire_truck", "f1"), syncEmergency],
    ["plow", createPlowMesh({ id: "p1", x: 0, y: 0, psi: 0 }), syncPlow],
    ["collection truck", createTruckMesh({ id: "c1", x: 0, y: 0, psi: 0 }), syncTruck],
    ["van", createVanMesh({ id: "v1", x: 0, y: 0, psi: 0 }), syncVan],
  ];
  for (const [name, mesh, sync] of kinds) {
    const body = mesh.userData.body;
    run(mesh, sync, { ...pose, ax: -5 });
    assert.ok(body.rotation.z < -0.008, `${name}: nose down braking`);
    run(mesh, sync, { ...pose, latAccel: 3 }, 120);
    assert.ok(body.rotation.x > 0.01, `${name}: leans out of a left turn`);
    // the wheels stay on the road: only the body moves
    assert.equal(mesh.userData.wheels[0].pivot.parent, mesh, `${name}: wheels on the chassis`);
    resetActorMotion(mesh);
    assert.equal(body.rotation.x + body.rotation.z + body.position.y, 0, `${name}: a seek levels it`);
  }
  // pivoting about the middle keeps the body's middle where it was
  const actor = {},
    body = new THREE.Group();
  syncBodySway(actor, body, { ax: -8, latAccel: 0 }, 0.5, { pitchPer: 0.01, pivot: [3, 1] });
  const middle = new THREE.Vector3(3, 1, 0).applyEuler(body.rotation).add(body.position);
  assert.ok(middle.distanceTo(new THREE.Vector3(3, 1, 0)) < 1e-9);
});

test("a bus kneels toward the curb at a stop; its destination signs read brighter after dark", () => {
  const bus = createBusMesh("b2", "99 B-Line");
  const body = bus.userData.body;
  run(bus, syncBus, { ...pose, v: 0, doors: true }, 120);
  assert.ok(body.position.y < -0.07, "lowered");
  assert.ok(body.rotation.x > 0.02, "leaning toward the curb (+Z)");
  run(bus, syncBus, { ...pose, v: 0, doors: false }, 180);
  assert.ok(body.position.y > -0.01, "back up to ride height");
  assert.deepEqual(kneel(Number.NaN), { drop: 0, roll: 0, pitch: 0 });
  const [front] = bus.userData.signs;
  syncBus(bus, pose, 0.1, 0, 0);
  const day = front.emissiveIntensity;
  syncBus(bus, pose, 0.1, 0, 1);
  assert.ok(front.emissiveIntensity > day + 1);
  syncBus(bus, pose, 0.1, 0, 0);
  // a folded bike rack across the front bumper
  const details = bus.children[0].children.find((m) => m.geometry?.userData?.parts?.["bike-rack-tray"]);
  assert.ok(details, "bike-rack parts in the batched details");
  assert.equal(details.geometry.userData.parts["bike-rack-arm"].length, 2);
});

test("a streetcar sways on its bogies, with the lean taken from how its heading turns", () => {
  const car = createStreetcarMesh("t1", "504 King");
  // (no lateral acceleration reported, as for a vehicle placed along its rails)
  const onRails = { x: 0, y: 0, v: 8, ax: 0 };
  for (let i = 0; i < 120; i++) syncStreetcar(car, { ...onRails, psi: i * 0.004 }, 1 / 60, i / 60, 0);
  assert.ok(car.userData.body.rotation.x > 0.003, "leans out of the curve");
  for (let i = 0; i < 200; i++) syncStreetcar(car, { ...onRails, psi: 0.48 }, 1 / 60, 2 + i / 60, 0);
  assert.ok(Math.abs(car.userData.body.rotation.x) < 1e-3, "upright on the straight");
  syncStreetcar(car, pose, 0.1, 0, 1);
  assert.ok(car.userData.sign.emissiveIntensity > 2, "destination sign brighter at night");
});

test("a school bus swings out its crossing arm and flashes its stop-arm lamps with the reds", () => {
  const bus = createSchoolBusMesh("s2");
  const u = bus.userData;
  syncSchoolBus(bus, { ...pose, v: 0, school: { arm: false } }, 0.1, 0);
  assert.ok(Math.abs(u.gate.rotation.y - Math.PI / 2) < 1e-9, "folded across the bumper");
  run(bus, syncSchoolBus, { ...pose, v: 0, doors: true, school: { arm: true, lights: "red" } }, 120);
  assert.ok(Math.abs(u.gate.rotation.y) < 0.02, "square ahead of the bus");
  const tip = new THREE.Vector3(CROSSING_ARM_M, 0, 0);
  bus.updateMatrixWorld(true);
  u.gate.localToWorld(tip);
  const front = new THREE.Box3().setFromObject(u.body.getObjectByName("bumpers"));
  assert.ok(tip.x > front.max.x + 1.4, "reaching out ahead");
  const lit = new Set();
  for (let i = 0; i < 20; i++) {
    syncSchoolBus(bus, { ...pose, v: 0, doors: true, school: { arm: true, lights: "red" } }, 0.05, i * 0.05);
    lit.add(u.armLamps.map((l) => l.material.emissiveIntensity > 0).join());
  }
  assert.ok(lit.has("true,false") && lit.has("false,true"), "in turn");
  assert.equal(lit.has("true,true"), false);
  run(bus, syncSchoolBus, { ...pose, v: 0, school: { arm: false } }, 120);
  assert.equal(
    u.armLamps.some((l) => l.material.emissiveIntensity > 0),
    false,
  );
});

test("emergency headlamps wig-wag with the siren; turn indicators blink on emergency vehicles and plows", () => {
  const amb = createEmergencyMesh("ambulance", "a2");
  const u = amb.userData;
  const headlamps = amb.getObjectByName("headlamps");
  assert.equal(headlamps.material.length, 2);
  assert.deepEqual(
    headlamps.geometry.groups.map((g) => g.materialIndex),
    [0, 1],
  );
  const states = new Set();
  for (let i = 0; i < 20; i++) {
    syncEmergency(amb, { ...pose, siren: true }, 0.05, (i * WIGWAG_S) / 10);
    states.add(u.head.emissiveIntensity > u.headRight.emissiveIntensity ? "L" : "R");
  }
  assert.ok(states.has("L") && states.has("R"));
  syncEmergency(amb, pose, 0.05, 0.3, 0);
  assert.equal(u.head.emissiveIntensity, u.headRight.emissiveIntensity, "steady without the siren");
  for (const mesh of [amb, createPlowMesh({ id: "p2", x: 0, y: 0, psi: 0 })]) {
    const sync = mesh === amb ? syncEmergency : syncPlow;
    const turns = mesh.userData.turns;
    assert.equal(turns.length, 4);
    sync(mesh, { ...pose, signal: "left" }, 0.05, 0.1);
    assert.ok(turns.filter((l) => l.side === "left").every((l) => l.mesh.material.emissiveIntensity > 0));
    assert.ok(turns.filter((l) => l.side === "right").every((l) => l.mesh.material.emissiveIntensity === 0));
    sync(mesh, { ...pose, signal: "left" }, 0.05, 0.6);
    assert.ok(
      turns.every((l) => l.mesh.material.emissiveIntensity === 0),
      "between flashes",
    );
  }
});

test("the plow's salt spinner turns while it works", () => {
  const plow = createPlowMesh({ id: "p3", x: 0, y: 0, psi: 0 });
  const spinner = plow.userData.spinner;
  syncPlow(plow, { ...pose, beacons: false }, 0.1, 0);
  assert.equal(spinner.rotation.y, 0);
  syncPlow(plow, { ...pose, beacons: true }, 0.1, 0.1);
  assert.ok(spinner.rotation.y !== 0);
  const turned = spinner.rotation.y;
  syncPlow(plow, { ...pose, v: 0, beacons: true }, 0.1, 0.2);
  assert.equal(spinner.rotation.y, turned, "parked, it stops");
});

test("roadside tow trucks and police cars wash the road with their flashing lights", () => {
  for (const kind of ["tow", "police"]) {
    const mesh = createRoadsideMesh({ id: `r-${kind}`, kind, x: 0, y: 0, psi: 0, color: 0xffffff });
    const spill = mesh.userData.roadside.spill;
    syncRoadside(mesh, { ...pose, v: 0, flashing: false }, 0.1, 0, 1);
    assert.equal(spill.visible, false, `${kind}: dark when not flashing`);
    let lit = false;
    for (let i = 0; i < 10; i++) {
      syncRoadside(mesh, { ...pose, v: 0, flashing: true }, 0.05, i * 0.05, 1);
      lit ||= spill.visible && spill.material.opacity > 0.3;
    }
    assert.ok(lit, `${kind}: washes the road at night`);
    retireActor(mesh);
  }
});

test("level crossings: red lamps under each crossbuck flash in turn while a train comes", () => {
  const crossing = [10, 20];
  const lamps = [-1, 1].map((side) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.1), null);
    m.userData = { crossing, side };
    return m;
  });
  const far = [{ x: 600, y: 20, rail: { gong: true } }];
  const near = [{ x: 60, y: 20, rail: { gong: true } }];
  const quiet = [{ x: 15, y: 20, rail: { gong: false } }];
  assert.equal(rail.crossingActive(...crossing, far), false);
  assert.equal(rail.crossingActive(...crossing, near), true);
  assert.equal(rail.crossingActive(...crossing, quiet), false, "a train standing silent sets nothing off");
  assert.equal(rail.crossingActive(...crossing, undefined), false);
  rail.crossingLampsFrame(lamps, near, 0.1);
  const first = lamps.map((l) => l.material.emissiveIntensity > 0);
  rail.crossingLampsFrame(lamps, near, 0.6);
  const second = lamps.map((l) => l.material.emissiveIntensity > 0);
  assert.deepEqual(first, [true, false]);
  assert.deepEqual(second, [false, true]);
  rail.crossingLampsFrame(lamps, far, 0.1);
  assert.equal(
    lamps.some((l) => l.material.emissiveIntensity > 0),
    false,
  );
  // the view mounts only where the map has crossing lamps, and leaves them alone when it has none
  assert.equal(rail.view.mount.run({ scene: new THREE.Scene() }), null);
  const scene = new THREE.Scene(),
    group = new THREE.Group();
  group.name = "crossing-lamps";
  group.add(...lamps);
  scene.add(group);
  const mounted = rail.view.mount.run({ scene });
  assert.equal(mounted.length, 2);
  rail.view.mount.frame(mounted, { world: { t: 0.1 }, fleet: { trains: { list: near } } });
  assert.ok(lamps[0].material.emissiveIntensity > 0);
  rail.view.mount.frame(mounted, { world: { t: 0.1 }, fleet: {} });
  assert.equal(lamps[0].material.emissiveIntensity, 0, "trains off: dark");
});

test("the heritage car's trolley shoe arcs at the wire now and then, only after dark and moving", () => {
  const train = rail.createTrainMesh("h1");
  const arc = train.userData.arc;
  let flashes = 0;
  for (let i = 0; i < 600; i++) {
    rail.syncTrain(train, { ...pose, v: 6 }, 0.1, i * 0.1, 1);
    if (arc.visible) flashes++;
  }
  assert.ok(flashes > 5 && flashes < 60, `${flashes} flashes in a minute`);
  rail.syncTrain(train, { ...pose, v: 6 }, 0.1, 3, 0);
  assert.equal(rail.trolleyArcing(3, "h1", 6, 0), false, "never by day");
  assert.equal(rail.trolleyArcing(3, "h1", 0, 1), false, "never standing");
  const other = Array.from({ length: 600 }, (_, i) => rail.trolleyArcing(i * 0.1, "h2", 6, 1));
  const mine = Array.from({ length: 600 }, (_, i) => rail.trolleyArcing(i * 0.1, "h1", 6, 1));
  assert.notDeepEqual(other, mine, "each car on its own");
});

test("rail vehicles light the road ahead after dark; the streetcar's pantograph arcs too; bus doorways glow", () => {
  const train = rail.createTrainMesh("h3"),
    tram = createStreetcarMesh("t3", "501");
  for (const [mesh, sync] of [
    [train, rail.syncTrain],
    [tram, syncStreetcar],
  ]) {
    const pool = mesh.userData.pool;
    sync(mesh, pose, 0.1, 0, 0);
    assert.equal(pool.visible, false, "not by day");
    sync(mesh, pose, 0.1, 0, 1);
    assert.ok(pool.visible && pool.material.opacity > 0.3 && pool.position.x > 5, "ahead of the vehicle");
  }
  let flashes = 0;
  for (let i = 0; i < 600; i++) {
    syncStreetcar(tram, pose, 0.1, i * 0.1, 1);
    if (tram.userData.arc.visible) flashes++;
  }
  assert.ok(flashes > 5 && flashes < 60, `${flashes} pantograph arcs`);
  const bus = createBusMesh("b9", "2");
  const doorway = bus.getObjectByName("doorway").material;
  syncBus(bus, pose, 0.1, 0, 0);
  assert.equal(doorway.emissiveIntensity, 0);
  syncBus(bus, pose, 0.1, 0, 1);
  assert.ok(doorway.emissiveIntensity > 0.5);
  syncBus(bus, pose, 0.1, 0, 0);
});

test("flagger paddles and work-zone signs shine back at night; grazing geese look up as the car comes", async () => {
  const wz = await import("../static/js/render/work-zone.js");
  const zone = await import("../static/js/render/geese.js");
  wz.syncReflectiveBands(0);
  wz.syncReflectiveBands(1);
  assert.ok(wz.bandMaterial.emissiveIntensity > 5);
  wz.syncReflectiveBands(0);
  const scene = new THREE.Scene();
  const geese = new zone.GeeseView(scene);
  const gaggle = {
    phase: "waiting",
    geo: { uIn: 10, uOut: 20 },
    geese: Array.from({ length: 6 }, (_, i) => ({ x: i, y: 0, v: 0, psi: 0, u: 0, wobble: i * 0.3, gosling: false })),
  };
  const grazing = (ego) => {
    geese.sync({ ego, geese: { gaggles: [gaggle] } }, 1, null);
    return geese.meshes["false:true"].count;
  };
  const far = grazing({ x: 60, y: 0 }); // (within drawing distance, beyond ALERT_M)
  assert.ok(far > 0, "some grazing with no car near");
  assert.equal(grazing({ x: 10, y: 3 }), 0, "every head up with the car near");
  assert.equal(geese.meshes["false:false"].count, 6);
});

test("a school bus's flashing warning lamps wash the road round it, amber then red", async () => {
  const { warningWash } = await import("../static/js/render/school-bus.js");
  const bus = createSchoolBusMesh("s3");
  const spill = bus.userData.spill;
  syncSchoolBus(bus, { ...pose, school: {} }, 0.1, 0, 1);
  assert.equal(spill.visible, false, "no lamps, no wash");
  syncSchoolBus(bus, { ...pose, v: 2, school: { lights: "amber" } }, 0.1, 0.1, 1);
  assert.ok(spill.visible && spill.material.color.getHex() === 0xffa21a && spill.material.opacity > 0.4);
  syncSchoolBus(bus, { ...pose, v: 0, school: { lights: "red", arm: true } }, 0.1, 0.2, 0);
  assert.equal(spill.material.color.getHex(), 0xff2414);
  assert.ok(spill.material.opacity < 0.1, "faint by day");
  assert.equal(warningWash("green", 1), null);
});
