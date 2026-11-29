// node --experimental-default-type=module scripts/test_500_render-actors_views.mjs
// Overlays, the perception view, the camera rigs and feature-view lighting (render-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { Overlays, pinSize, routeProgress, traceLength, chevrons } = await import("../static/js/render/overlays.js");
const { PerceptionView, easeRanges, outlineSegments } = await import("../static/js/render/perception.js");
const { ChaseCamera, CHASE } = await import("../static/js/render/chase-camera.js");
const { OrbitCamera } = await import("../static/js/render/orbit-camera.js");
const { CinematicCamera, CINEMATIC_SHOTS } = await import("../static/js/render/cinematic-camera.js");
const { GeoBuilder } = await import("../static/js/render/geo.js");
const { createEmergencyMesh, syncEmergency } = await import("../static/js/render/emergency.js");
const { createPlowMesh, syncPlow } = await import("../static/js/render/snow-plow.js");
const { createTruckMesh, syncTruck } = await import("../static/js/render/collection-truck.js");
const { createBusMesh, syncBus } = await import("../static/js/render/bus.js");
const { createStreetcarMesh, syncStreetcar } = await import("../static/js/render/streetcar.js");
const { bandMaterial, syncReflectiveBands } = await import("../static/js/render/work-zone.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");

const straight = (n = 30, step = 1) => Array.from({ length: n + 1 }, (_, i) => [i * step, 0]);

test("candidate paths fade along their length and the chosen one carries chevrons", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const trace = straight(30);
  overlays.setCandidates(
    [
      { id: "a", trace, eligible: true },
      { id: "b", trace: trace.map(([x]) => [x, 2]), eligible: true },
    ],
    "a",
  );
  const chosen = overlays.candidateMeshes.find((m) => m.material === overlays.mats.chosen);
  const uv = chosen.geometry.attributes.uv;
  let max = 0;
  for (let i = 0; i < uv.count; i++) max = Math.max(max, uv.getX(i));
  assert.ok(Math.abs(max - 1) < 1e-6, "u runs from the car (0) to the end of the path (1)");
  const ribbonOnly = new GeoBuilder();
  ribbonOnly.ribbon(trace, -0.16, 0.16, 0.04, { uv: "along", scale: 30 });
  const arrows = (chosen.geometry.attributes.position.count - ribbonOnly.pos.length / 3) / 12;
  assert.equal(arrows, Math.floor((30 - 0.5) / 2.6), "a chevron every 2.6 m");
  const eligible = overlays.candidateMeshes.find((m) => m.material === overlays.mats.eligible);
  assert.equal(eligible.geometry.attributes.position.count, ribbonOnly.pos.length / 3, "no chevrons on the others");
  // the fade is compiled into the material
  const shader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <alphamap_fragment>",
  };
  overlays.mats.eligible.onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes("diffuseColor.a *= mix(1.0, 0.3"));
  assert.equal(traceLength(trace), 30);
  const builder = new GeoBuilder();
  chevrons(builder, [[0, 0]], 0);
  assert.equal(builder.empty, true);
});

test("the route dims behind the car and the destination pin stays readable far away", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const route = { pts: straight(100, 2), cum: straight(100, 2).map(([x]) => x), hint: 12, endPoint: () => [200, 0] };
  overlays.setRoute(route);
  assert.equal(routeProgress(route), 24);
  assert.equal(routeProgress({ cum: [0, 5], hint: 9 }), 5);
  assert.equal(routeProgress(null), 0);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(200, 2, 0);
  overlays.tick(1, camera);
  assert.equal(overlays.progress.value, 24);
  assert.equal(overlays.pin.scale.x, 1.5, "close by, the pin keeps its own size");
  camera.position.set(-100, 30, 0);
  overlays.tick(1.2, camera);
  assert.ok(overlays.pin.scale.x > 8, "300 m off it grows to stay visible");
  assert.equal(pinSize(Number.NaN), 1.5);
  assert.equal(pinSize(1e6), 9);
  const shader = {
    uniforms: {},
    vertexShader: "#include <common>\n#include <begin_vertex>",
    fragmentShader: "#include <common>\n#include <alphamap_fragment>",
  };
  overlays.mats.route.onBeforeCompile(shader);
  assert.equal(shader.uniforms.uProgress, overlays.progress);
});

test("the perception footprint follows the car every frame and glides between samples", () => {
  const eased = easeRanges(Float64Array.from([10, 10]), [20, 0], 0.05);
  assert.deepEqual([...eased], [15, 5]);
  assert.deepEqual([...easeRanges(null, [3, 4], 0.1)], [3, 4], "a first sample is drawn as it is");
  assert.deepEqual([...easeRanges(Float64Array.from([1]), [9], Number.NaN)], [1]);
  assert.equal(outlineSegments([0, 0], [4, 0], false).length, 1);
  const dashes = outlineSegments([0, 0], [4, 0], true);
  assert.equal(dashes.length, 3);
  assert.deepEqual(dashes[1], [
    [1.4, 0],
    [2.2, 0],
  ]);
  const view = new PerceptionView(new THREE.Scene());
  view.setEnabled(true);
  view.heading = 0;
  view.ranges = Float64Array.from({ length: 64 }, () => 10);
  view.target = Float64Array.from({ length: 64 }, () => 30);
  view.follow({ x: 5, y: 7 }, 1000);
  view.follow({ x: 9, y: 7 }, 1040);
  assert.equal(view.footprint.position.x, 9, "the footprint moved with the car between samples");
  assert.ok(view.ranges[0] > 10 && view.ranges[0] < 30);
  assert.equal(view.rim.geometry.attributes.position, view.footprint.geometry.attributes.position);
  view.setEnabled(false);
  assert.equal(view.ranges, null);
});

test("the chase camera trails the car's heading, pulls back with speed and looks into curves", () => {
  const rig = new ChaseCamera();
  const ego = { x: 0, y: 0, psi: 0, v: 0, r: 0, spec: { length: 4.5 } };
  const state = JSON.stringify(ego);
  const rest = rig.pose(ego, 0.016);
  assert.deepEqual(rest.position, [-CHASE.back, 0, CHASE.up], "at rest, as before");
  assert.deepEqual(rest.look, [CHASE.ahead, 0, 1.1]);
  assert.equal(rest.fov, 58);
  // a sudden turn of the car swings the camera round over time, not at once
  const turned = rig.pose({ ...ego, psi: 1 }, 0.05);
  assert.ok(rig.heading > 0.1 && rig.heading < 0.5);
  assert.ok(turned.position[1] < 0, "still mostly behind the old heading");
  for (let i = 0; i < 200; i++) rig.pose({ ...ego, psi: 1 }, 0.05);
  assert.ok(Math.abs(rig.heading - 1) < 1e-3, "and settles behind the car");
  // speed: further back, a little higher, a wider lens
  const fast = new ChaseCamera();
  for (let i = 0; i < 200; i++) fast.pose({ ...ego, v: 20 }, 0.05);
  const quick = fast.pose({ ...ego, v: 20 }, 0.05);
  assert.ok(quick.position[0] < -CHASE.back - 1 && quick.position[2] > CHASE.up && quick.fov > 60);
  // a left turn (positive yaw rate) moves the aim to the left
  const curve = new ChaseCamera();
  for (let i = 0; i < 100; i++) curve.pose({ ...ego, v: 10, r: 0.5 }, 0.05);
  assert.ok(curve.pose({ ...ego, v: 10, r: 0.5 }, 0.05).look[1] > 1);
  // reduced motion: none of that
  const still = new ChaseCamera();
  for (let i = 0; i < 100; i++) still.pose({ ...ego, v: 20, r: 0.3 }, 0.05, 1.45, false);
  assert.deepEqual(still.pose({ ...ego, v: 20, r: 0.3 }, 0.05, 1.45, false), rest);
  // a seek puts it straight behind the car again
  rig.pose({ ...ego, x: 500, psi: -2 }, 0.05);
  assert.equal(rig.heading, -2);
  assert.equal(JSON.stringify(ego), state, "never modifies the vehicle");
  const broken = new ChaseCamera().pose({ x: Number.NaN, y: 0, psi: Number.NaN, v: Infinity }, Number.NaN, Number.NaN);
  assert.equal([...broken.position, ...broken.look, broken.fov].every(Number.isFinite), true);
});

test("the orbit zoom glides to the requested distance", () => {
  const rig = new OrbitCamera();
  const ego = { x: 0, y: 0, psi: 0, spec: { length: 4.5, rearOverhang: 0.9 } };
  const first = rig.pose(ego, 1.45, 0.016);
  rig.zoom(800, ego.spec);
  assert.ok(rig.distance > 25, "the requested distance changes at once");
  const step = rig.pose(ego, 1.45, 0.016);
  const reach = (p) => Math.hypot(p.x - p.look[0], p.y - p.look[1]);
  assert.ok(
    reach(step) > reach(first) && reach(step) < rig.distance * Math.cos(rig.elevation) - 1,
    "the camera follows",
  );
  for (let i = 0; i < 120; i++) rig.pose(ego, 1.45, 0.016);
  assert.ok(Math.abs(reach(rig.pose(ego, 1.45, 0.016)) - rig.distance * Math.cos(rig.elevation)) < 1e-3);
  // without a frame time it is where it was asked to be
  rig.zoom(-800, ego.spec);
  assert.ok(Math.abs(reach(rig.pose(ego)) - rig.distance * Math.cos(rig.elevation)) < 1e-9);
});

test("cinematic shots follow a reversing car, keep their height to the vehicle and end on a hero shot", () => {
  assert.equal(CINEMATIC_SHOTS.at(-1), "hero");
  const shoot = (name, ego, height) => {
    const rig = new CinematicCamera();
    rig.index = CINEMATIC_SHOTS.indexOf(name) - 1;
    rig.cut(ego);
    return rig.pose(ego, 0, height);
  };
  const ego = { x: 0, y: 0, psi: 0, v: 8, spec: { length: 4.5, rearOverhang: 0.9 } };
  const back = { ...ego, v: -3 };
  assert.ok(shoot("bumper", ego).position[0] < 0 && shoot("bumper", back).position[0] > 0);
  assert.ok(shoot("lead", ego).position[0] > 0 && shoot("lead", back).position[0] < 0);
  assert.ok(shoot("bumper", ego, 1.87).position[2] > shoot("bumper", ego, 1.29).position[2]);
  const hero = shoot("hero", ego);
  assert.ok(hero.position[0] > 4 && hero.position[1] > 0 && hero.position[2] < 1 && hero.fov < 40);
});

test("beacons wash the road with their colour and fleets light their cabins after dark", () => {
  const ambulance = createEmergencyMesh("ambulance", "amb_1");
  const pose = { x: 0, y: 0, psi: 0, v: 0, siren: true };
  let colours = new Set(),
    lit = 0;
  for (let t = 0; t < 1; t += 0.02) {
    syncEmergency(ambulance, pose, 0.02, t, 1);
    if (ambulance.userData.spill.visible) {
      lit++;
      colours.add(ambulance.userData.spill.material.color.getHex());
    }
  }
  assert.ok(lit > 5 && colours.size >= 2, "the wash changes colour with the bars");
  syncEmergency(ambulance, { ...pose, siren: false }, 0.02, 0.5, 1);
  assert.equal(ambulance.userData.spill.visible, false, "dark when the siren is off");
  let flash = 0;
  for (; flash < 1; flash += 0.01) {
    syncEmergency(ambulance, pose, 0.02, flash, 0);
    if (ambulance.userData.spill.visible) break;
  }
  const day = ambulance.userData.spill.material.opacity;
  syncEmergency(ambulance, pose, 0.02, flash, 1);
  assert.ok(day > 0 && ambulance.userData.spill.material.opacity > day * 4, "much stronger at night");
  const plow = createPlowMesh({ id: "plow_1", x: 0, y: 0, psi: 0 });
  colours = new Set();
  for (let t = 0; t < 1; t += 0.05) {
    syncPlow(plow, { ...pose, beacons: true }, 0.05, t, 1);
    if (plow.userData.spill.visible) colours.add(plow.userData.spill.material.color.getHex());
  }
  assert.ok(colours.size === 2, "amber and blue in turn");
  const truck = createTruckMesh({ id: "truck_1", x: 0, y: 0, psi: 0 });
  syncTruck(truck, { ...pose, beacons: false }, 0.05, 0.1, 1);
  assert.equal(truck.userData.spill.visible, false);
  syncTruck(truck, { ...pose, beacons: true }, 0.05, 0.1, 1);
  assert.equal(truck.userData.spill.visible, true);
  // the spill's material is the vehicle's own and leaves with it
  const material = ambulance.userData.spill.material;
  let disposed = false;
  material.addEventListener("dispose", () => {
    disposed = true;
  });
  retireActor(ambulance);
  assert.equal(disposed, true);
  // cabin lights and reflective bands
  const bus = createBusMesh("bus_1", "14 Hastings"),
    tram = createStreetcarMesh("tram_1", "501 Queen");
  const glass = (vehicle) => vehicle.getObjectByName("windows").material;
  syncBus(bus, pose, 0.02, 0, 0);
  syncStreetcar(tram, pose, 0.02, 0, 0);
  assert.equal(glass(bus).emissiveIntensity, 0);
  assert.equal(glass(tram).emissiveIntensity, 0);
  syncBus(bus, pose, 0.02, 0, 1);
  syncStreetcar(tram, pose, 0.02, 0, 1);
  assert.ok(glass(bus).emissiveIntensity > 0.3 && glass(tram).emissiveIntensity > 0.3);
  syncReflectiveBands(0);
  const plain = bandMaterial.emissiveIntensity;
  syncReflectiveBands(1);
  assert.ok(bandMaterial.emissiveIntensity > plain * 5);
  syncReflectiveBands(Number.NaN);
  assert.equal(bandMaterial.emissiveIntensity, plain);
});
