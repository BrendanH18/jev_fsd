// Bicycles in the moving-traffic batches: shared shapes and paint materials, every rigid part (the
// rider's helmet included) drawn by the fleet's multi-draw batches with the paint in the instance
// colour, the contact shadow in the decal batch, the instanced fallback, bicycles kept beside the
// fleet, and colours that upload only when they change. Also the fleet's batched brake glows and the
// driven car's wipers.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { setMultiDraw } = await import("../static/js/render/batching.js");
const { bikeGeometry, createBikeMesh, createCarMesh, syncBike, syncCar } = await import("../static/js/render/cars.js");
const { retireActor } = await import("../static/js/render/actor-resources.js");
const { TrafficCarBatches, setColorIfChanged, setMatrixIfChanged, BrakeGlows, BRAKE_GLOW_ORDER, TRAFFIC_DETAIL_M } =
  await import("../static/js/render/traffic-cars.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

const pose = (x, values = {}) => ({ x, y: 0, psi: 0, v: 4, latAccel: 0, ...values });
const batchesIn = (scene) => scene.children.filter((o) => o.isBatchedMesh);
const byName = (scene, name) => batchesIn(scene).find((b) => b.name === name);
const shown = (batch) => {
  let n = 0;
  for (let i = 0; i < batch.maxInstanceCount; i++) if (batch.getVisibleAt(i)) n++;
  return n;
};

// 1. One copy of each shape for every bike, kept when a bike is retired.
{
  const a = createBikeMesh(0x2b6cb0, "rider_1"),
    b = createBikeMesh(0xc0392b, "rider_2");
  const shapes = bikeGeometry();
  const tires = (bike) => {
    const out = [];
    bike.traverse((o) => o.name === "tire" && out.push(o.geometry));
    return out;
  };
  assert.equal(
    [...tires(a), ...tires(b)].every((g) => g === shapes.tire),
    true,
  );
  assert.equal(a.getObjectByName("frame").geometry === b.getObjectByName("frame").geometry, true);
  assert.equal(a.getObjectByName("helmet").geometry === shapes.helmet, true);
  assert.equal(a.userData.blob.geometry === b.userData.blob.geometry, true);
  let disposed = 0;
  for (const g of Object.values(shapes)) g.addEventListener("dispose", () => disposed++);
  retireActor(a);
  assert.equal(disposed, 0, "retiring a bike leaves the shared shapes for the others");
  // Paint: one material per colour, marked for tinted batching.
  const c = createBikeMesh(0x2b6cb0, "rider_3");
  assert.equal(c.getObjectByName("frame").material === b.getObjectByName("frame").material, false);
  assert.equal(
    c.getObjectByName("frame").material === createBikeMesh(0x2b6cb0, "x").getObjectByName("frame").material,
    true,
  );
  assert.equal(c.getObjectByName("frame").material.userData.batchTint, "bicycle-frame");
}

// 2. With multi-draw: every rigid part in the fleet's batches, the paint per instance.
{
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const batches = new TrafficCarBatches(scene, { multiDraw: true, camera });
  const bikes = [createBikeMesh(0x2b6cb0, "rider_1"), createBikeMesh(0xc0392b, "rider_2")];
  bikes.forEach((bike, i) => {
    scene.add(bike);
    syncBike(bike, pose(10 + i * 4), 0.1);
  });
  for (const bike of bikes) batches.addBike(bike);
  batches.flush();
  const frame = byName(scene, "moving traffic frame");
  assert.ok(frame, "the frames share one batch");
  assert.equal(shown(frame), 2);
  assert.equal(frame.material.color.getHex(), 0xffffff, "the batch's own material is white");
  const paint = new THREE.Color();
  frame.getColorAt(0, paint);
  assert.equal(paint.getHex(), 0x2b6cb0);
  frame.getColorAt(1, paint);
  assert.equal(paint.getHex(), 0xc0392b);
  // Parts batch by material: tires with saddles and fittings, hubs with bars and cranks.
  for (const name of ["tire", "hub-and-spokes", "helmet", "bicycle-front-lamp"])
    assert.ok(byName(scene, `moving traffic ${name}`), `${name} batch`);
  assert.equal(
    byName(scene, "moving traffic bicycle-rear-reflector"),
    undefined,
    "the blinking rear lamp draws itself",
  );
  const ofShape = (batch, shape) => {
    const id = batch.userData.geometryIds.get(shape);
    let n = 0;
    for (let i = 0; i < batch.maxInstanceCount; i++) if (batch.getVisibleAt(i) && batch.getGeometryIdAt(i) === id) n++;
    return n;
  };
  const shapes = bikeGeometry();
  assert.equal(ofShape(byName(scene, "moving traffic tire"), shapes.tire), 4, "two tires a bike");
  assert.equal(ofShape(byName(scene, "moving traffic tire"), shapes.saddle), 2, "saddles share the tires' rubber");
  assert.equal(ofShape(byName(scene, "moving traffic hub-and-spokes"), shapes.bars), 2, "bars share the hubs' steel");
  assert.equal(shown(byName(scene, "moving traffic helmet")), 2, "the rider's helmet joins too");
  // Batched parts leave every camera; the rider's skinned body keeps its own draw.
  for (const bike of bikes) {
    bike.traverse((o) => {
      if (!o.isMesh) return;
      // The rider's skinned body, the blinking rear lamp and the transparent lamp pool keep their own
      // draws; the contact shadow joins the decal batch.
      const own = o.isSkinnedMesh || o === bike.userData.rear || (o.material.transparent && o !== bike.userData.blob);
      if (own) assert.notEqual(o.layers.mask, 0, `${o.name || o.type} draws itself`);
      else assert.equal(o.layers.mask, 0, `${o.name || o.type} is drawn by a batch`);
    });
  }
  const blobs = batchesIn(scene).find((b) => b.material === bikes[0].userData.blob.material);
  assert.ok(blobs, "contact shadows join a decal batch");
  assert.equal(shown(blobs), 2);
  // Instances sit at the parts' animated poses.
  const m = new THREE.Matrix4();
  frame.getMatrixAt(1, m);
  assert.equal(m.equals(bikes[1].getObjectByName("frame").matrixWorld), true);
  // A bike that leaves: its instances hide on the next flush.
  batches.addBike(bikes[0]);
  batches.flush();
  assert.equal(shown(byName(scene, "moving traffic frame")), 1);
  // Steady colours upload nothing.
  const tinted = byName(scene, "moving traffic frame");
  const version = tinted._colorsTexture.version;
  batches.addBike(bikes[0]);
  batches.flush();
  assert.equal(tinted._colorsTexture.version, version, "an unchanged paint uploads no colour");
}

// 3. setColorIfChanged compares in the texture's 32-bit precision.
{
  const batch = new THREE.BatchedMesh(4, 8, 8, new THREE.MeshBasicMaterial());
  const id = batch.addGeometry(new THREE.PlaneGeometry());
  batch.addInstance(id);
  const glow = new THREE.Vector4(1, 1, 1, 0.8);
  assert.equal(setColorIfChanged(batch, 0, glow), true);
  assert.equal(setColorIfChanged(batch, 0, glow), false, "0.8 stored as a float32 still matches");
  assert.equal(setColorIfChanged(batch, 0, glow.set(1, 1, 1, 0.3)), true);
  batch.dispose();
}

// 4. Without multi-draw, bikes in one cell share instanced parts; tinted frames keep their own draw.
{
  setMultiDraw(false);
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: false });
  const bikes = [createBikeMesh(0x2b6cb0, "rider_1"), createBikeMesh(0xc0392b, "rider_2")];
  bikes.forEach((bike, i) => {
    scene.add(bike);
    syncBike(bike, pose(10 + i * 2), 0.1);
    batches.addBike(bike);
  });
  batches.flush();
  const instanced = scene.children.filter((o) => o.isInstancedMesh && o.name === "moving-traffic-batch");
  assert.ok(instanced.some((mesh) => mesh.geometry === bikeGeometry().tire && mesh.count === 4));
  assert.equal(instanced.filter((mesh) => mesh.geometry === bikeGeometry().frame).length, 0);
}

// 5. Brake glows: one camera-facing instanced draw for every braking car, coloured by its glow.
{
  const scene = new THREE.Scene();
  const glows = new BrakeGlows(scene);
  const cars = [createCarMesh(0x2f7cff, "car_1"), createCarMesh(0x777777, "car_2")];
  cars.forEach((car, i) => {
    scene.add(car);
    // (stopped and held: the brake lamps are on)
    syncCar(car, { x: i * 8, y: 0, psi: 0, v: 0, ax: 0, spec: CAR }, 0.5, 0, 0);
  });
  const lit = cars.flatMap((car) => car.userData.brake).filter((s) => s.visible);
  assert.ok(lit.length >= 2, "held cars show their brake glow");
  for (const car of cars) glows.add(car);
  glows.flush();
  const mesh = scene.children.find((o) => o.name === "moving traffic brake glows");
  assert.ok(mesh?.isInstancedMesh);
  assert.equal(mesh.count, lit.length);
  assert.equal(mesh.renderOrder, BRAKE_GLOW_ORDER);
  assert.equal(mesh.material.blending, THREE.AdditiveBlending);
  assert.equal(
    lit.every((s) => s.layers.mask === 0),
    true,
    "the sprites leave every camera",
  );
  const colors = mesh.geometry.getAttribute("signalColor");
  const expected = new THREE.Color(0xff1a0a).multiplyScalar(lit[0].material.opacity / 0.9);
  assert.ok(Math.abs(colors.getX(0) - expected.r) < 1e-6 && Math.abs(colors.getY(0) - expected.g) < 1e-6);
  const position = new THREE.Vector3(),
    m = new THREE.Matrix4();
  mesh.getMatrixAt(0, m);
  position.setFromMatrixPosition(m);
  assert.ok(position.distanceTo(new THREE.Vector3().setFromMatrixPosition(lit[0].matrixWorld)) < 1e-5);
  // Lamps off: nothing drawn, the sprites keep their own layers again.
  for (const s of lit) s.visible = false;
  for (const car of cars) glows.add(car);
  glows.flush();
  assert.equal(mesh.count, 0);
  assert.equal(mesh.visible, false);
  assert.equal(
    lit.every((s) => s.layers.mask !== 0),
    true,
  );
}

// 6. The adapter batches bicycles in the fleet and those a feature keeps beside it.
{
  setMultiDraw(true);
  const { mountActorViews } = await import("../static/js/render/feature-views.js");
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const view = { scene, camera, addScenery: (group) => scene.add(group) };
  const edge = {
    id: "road",
    pts: [
      [0, 0],
      [110, 0],
    ],
    cum: [0, 110],
    length: 110,
    lane_width: 3.5,
    lane_offsets: [1.75],
    asphalt: [-3.5, 3.5],
  };
  const map = {
    edges: new Map([["road", edge]]),
    intersections: new Map(),
    calming: [],
    rail: [],
    buslanes: [],
    transit: [],
    extent: [0, -10, 110, 10],
  };
  const world = {
    map,
    t: 0,
    weather: "dry",
    ego: { x: 0, y: 0, psi: 0, v: 0 },
    parked: { list: [], activeDoors: [] },
    crowd: { list: [] },
    contraflow: { riders: [{ id: "contra_1", kind: "bike", x: 40, y: 2, psi: Math.PI, v: 3, color: 0x227744 }] },
    driveways: { cars: [] },
    roadside: { vehicles: [] },
    doubleParked: { vans: [] },
    laneClosures: { zones: [] },
    workZones: { zones: [] },
    officers: { list: [] },
  };
  const fleet = { vehicles: [{ id: "bike_1", kind: "bike", x: 20, y: -2, psi: 0, v: 4, color: 0x2b6cb0 }] };
  const actors = mountActorViews(view, world, fleet);
  actors.updateVehicles(0.1, 0, 1, null, 0);
  const frame = byName(scene, "moving traffic frame");
  assert.ok(frame, "bicycle frames batch through the adapter");
  assert.equal(shown(frame), 2, "the fleet's bicycle and the one kept beside the fleet");
  setMultiDraw(false);
}

// 7. The driven car's wiper blades join the batches too.
{
  const { addWipers } = await import("../static/js/render/cars.js");
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: true });
  const ego = createCarMesh(0x2f7cff, "ego");
  addWipers(ego);
  scene.add(ego);
  syncCar(ego, { x: 0, y: 0, psi: 0, v: 3, ax: 0, spec: CAR }, 0.1, 0, 0);
  batches.add(ego);
  batches.flush();
  assert.equal(
    ego.userData.wipers.every((arm) => arm.layers.mask === 0),
    true,
    "the blades are drawn by a batch",
  );
  const blades = batchesIn(scene).filter((b) => b.userData.geometryIds.has(ego.userData.wipers[0].geometry));
  assert.equal(blades.length, 1);
  const id = blades[0].userData.geometryIds.get(ego.userData.wipers[0].geometry);
  let n = 0;
  for (let i = 0; i < blades[0].maxInstanceCount; i++)
    if (blades[0].getVisibleAt(i) && blades[0].getGeometryIdAt(i) === id) n++;
  assert.equal(n, 2);
}

// 8. A distant bicycle leaves out its spokes, cranks and mudguards, and its rider casts no shadow.
{
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const batches = new TrafficCarBatches(scene, { multiDraw: true, camera });
  const bike = createBikeMesh(0x2b6cb0, "rider_9");
  scene.add(bike);
  const place = (x) => {
    syncBike(bike, pose(x), 0.1);
    batches.addBike(bike);
    batches.flush();
  };
  const hubs = () => {
    const out = [];
    bike.traverse((o) => o.name === "hub-and-spokes" && out.push(o));
    return out;
  };
  const rider = () => {
    let skinned = null;
    bike.userData.rider.traverse((o) => o.isSkinnedMesh && (skinned = o));
    return skinned;
  };
  place(20);
  const hubBatch = byName(scene, "moving traffic hub-and-spokes");
  const near = shown(hubBatch);
  assert.ok(near >= 3, "hubs, bars and cranks near the camera");
  assert.equal(rider().castShadow, true);
  place(TRAFFIC_DETAIL_M + 30);
  assert.equal(shown(hubBatch), 1, "only the bars are left far away");
  assert.equal(
    hubs().every((o) => o.layers.mask === 0),
    true,
    "the far hubs are drawn by nothing",
  );
  assert.equal(rider().castShadow, false);
  place(20);
  assert.equal(shown(hubBatch), near, "they come back as the bike comes close");
  assert.equal(rider().castShadow, true);
}

// 9. setMatrixIfChanged: a part that did not move uploads nothing.
{
  const batch = new THREE.BatchedMesh(2, 8, 8, new THREE.MeshBasicMaterial());
  batch.addInstance(batch.addGeometry(new THREE.PlaneGeometry()));
  const m = new THREE.Matrix4().makeRotationY(0.3).setPosition(1.1, 0, -2.2);
  assert.equal(setMatrixIfChanged(batch, 0, m), true);
  const version = batch._matricesTexture.version;
  assert.equal(setMatrixIfChanged(batch, 0, m), false, "the same pose, in 32-bit floats");
  assert.equal(batch._matricesTexture.version, version);
  assert.equal(setMatrixIfChanged(batch, 0, m.setPosition(1.2, 0, -2.2)), true);
  batch.dispose();
}

// 10. Car paint: every colour in one batch, coloured per instance, with the paint's own shader hooks
// (snow and the analytic night lights) and its finish.
{
  const { WeatherView } = await import("../static/js/render/weather.js");
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: true });
  const cars = [0x335577, 0xaa2211].map((color, i) => {
    const car = createCarMesh(color, `car_${i}`, 0);
    scene.add(car);
    syncCar(car, { x: i * 8, y: 0, psi: 0, v: 5, ax: 0, spec: CAR }, 0.1, 0, 0);
    return car;
  });
  const draw = () => {
    for (const car of cars) batches.add(car);
    batches.flush();
  };
  draw();
  const paint = batchesIn(scene).find((b) => b.material.userData.batchTinted === "car-paint");
  assert.ok(paint, "one paint batch");
  const source = cars[0].getObjectByName("bodywork").material;
  assert.equal(paint.material.onBeforeCompile === source.onBeforeCompile, true, "the snow and light hooks");
  assert.equal(paint.material.customProgramCacheKey(), source.customProgramCacheKey());
  assert.equal(paint.material.userData.surface, undefined, "the weather leaves the batch's own colour alone");
  // Snow on the paint: the batch's hook binds the source paint's own snow uniform, which the weather
  // sets, and the batch's colour stays white whatever the weather does to the sources.
  const view = { scene, quality: "high" };
  const weather = Object.assign(Object.create(WeatherView.prototype), { view });
  weather.setParticles = () => {};
  weather.apply("snow");
  draw();
  assert.ok(source.userData.snow.value > 0, "snow settles on the paint");
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.physical.vertexShader,
    fragmentShader: THREE.ShaderLib.physical.fragmentShader,
  };
  paint.material.onBeforeCompile(shader, null);
  assert.equal(shader.uniforms.uSnow === source.userData.snow, true, "the batch shows the same snow");
  assert.equal(paint.material.color.getHex(), 0xffffff);
  assert.equal(paint.material.roughness, source.roughness, "the batch takes the paint's finish");
  const c = new THREE.Color();
  paint.getColorAt(0, c);
  assert.equal(c.getHex(), 0x335577);
  paint.getColorAt(1, c);
  assert.equal(c.getHex(), 0xaa2211);
  weather.apply("dry");
}

console.log("Bicycle batching checks passed.");
process.exit(0);
