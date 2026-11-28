// node --experimental-default-type=module scripts/test_500_render-actors_bodies.mjs
// Lofted car bodies and their trim, the driven car's wipers, bicycles and pedestrians (render-only).
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const cars = await import("../static/js/render/cars.js");
const loft = await import("../static/js/render/car-loft.js");
const { createPersonMesh, syncPerson, headwearOf } = await import("../static/js/render/people.js");
const { VEHICLE_MODELS } = await import("../static/js/sim/vehicle-models.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

const { createCarMesh, buildParkedCars, createDoorMesh, parkedSteer, syncCar, syncCarLights, addHeadlights } = cars;
const camera = new THREE.PerspectiveCamera();

// Vertices of a geometry, or of one named part of it, as [x, y, z] triples.
function vertices(geometry, part = null) {
  const p = geometry.attributes.position;
  const ranges = part ? geometry.userData.parts?.[part] : [{ start: 0, count: p.count }];
  const out = [];
  for (const { start, count } of ranges ?? [])
    for (let i = start; i < start + count; i++) out.push([p.getX(i), p.getY(i), p.getZ(i)]);
  return out;
}
const extent = (points, axis) => [Math.min(...points.map((p) => p[axis])), Math.max(...points.map((p) => p[axis]))];
const part = (mesh, name) => mesh.getObjectByName(name);
// The widest the body is in a slice of x.
function halfWidthNear(points, x, slack = 0.03) {
  return Math.max(...points.filter((p) => Math.abs(p[0] - x) < slack).map((p) => Math.abs(p[2])));
}

test("every garage body is lofted within its model's length, width and height", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const { spec, height } = car.userData;
    const body = vertices(part(car, "bodywork").geometry);
    assert.equal(
      body.every((p) => p.every(Number.isFinite)),
      true,
      `${model.id}: finite`,
    );
    const [x0, x1] = extent(body, 0),
      [, y1] = extent(body, 1),
      [z0, z1] = extent(body, 2);
    assert.ok(x0 > -spec.rearOverhang - 0.25 && x1 < spec.length - spec.rearOverhang + 0.05, `${model.id}: length`);
    assert.ok(z1 <= spec.width / 2 + 0.2 && z0 >= -spec.width / 2 - 0.2, `${model.id}: width (mirrors included)`);
    assert.ok(y1 < height + 0.1, `${model.id}: height`);
  }
});

test("the plan view rounds at the nose and tail and the hood crowns", () => {
  const car = createCarMesh(0x3366aa, "ego", "sedan");
  const body = vertices(part(car, "bodywork").geometry, "body");
  const { spec } = car.userData;
  const nose = spec.length - spec.rearOverhang;
  const [tail, tip] = extent(body, 0);
  const middle = extent(body, 2)[1];
  for (const end of [tip - 0.02, tail + 0.02]) {
    const width = halfWidthNear(body, end, 0.02);
    assert.ok(width < middle - 0.04, `${width} at ${end} against ${middle}`);
  }
  // across the hood, the centre stands higher than the shoulders
  const hood = body.filter((p) => Math.abs(p[0] - (nose - 0.6)) < 0.04);
  const top = (inner) =>
    Math.max(...hood.filter((p) => (inner ? Math.abs(p[2]) < 0.1 : Math.abs(p[2]) > 0.55)).map((p) => p[1]));
  assert.ok(top(true) > top(false) + 0.01);
});

test("the greenhouse wraps: windshield and rear glass curve across the car", () => {
  for (const name of ["sedan", "suv"]) {
    const car = createCarMesh(0x3366aa, "ego", name);
    const glass = vertices(part(car, "windows").geometry);
    const st = car.userData;
    const x = st.windshield.base[0] - 0.25; // part way up the windshield
    const slice = glass.filter((p) => Math.abs(p[0] - x) < 0.04);
    const centre = Math.max(...slice.filter((p) => Math.abs(p[2]) < 0.1).map((p) => p[1]));
    const edge = Math.max(...slice.filter((p) => Math.abs(p[2]) > 0.45).map((p) => p[1]));
    assert.ok(centre > edge, `${name}: crowned windshield`);
  }
});

test("the painted roof lies just over the glass and the pillars on it", () => {
  const car = createCarMesh(0x3366aa, "ego", "wagon");
  const paint = part(car, "bodywork").geometry,
    glass = vertices(part(car, "windows").geometry);
  const roof = vertices(paint, "roof");
  assert.ok(roof.length > 100);
  const glassTop = extent(glass, 1)[1];
  const [low, high] = extent(roof, 1);
  assert.ok(high > glassTop && high < glassTop + 0.02, "the roof skin is a few millimetres proud of the glass");
  assert.ok(low > car.userData.windshield.base[1] + 0.2, "and covers only the top of the greenhouse");
  const bPillar = vertices(part(car, "trim-and-interior").geometry, "b-pillar");
  const glassAtPillar = halfWidthNear(glass, extent(bPillar, 0)[0] + 0.02, 0.05);
  assert.ok(Math.abs(extent(bPillar, 2)[1] - glassAtPillar) < 0.06, "the B-pillar sits on the side glass");
});

test("trunk recess, diffuser, intake, arch liners and shut lines are where they belong", () => {
  const sedan = createCarMesh(0x3366aa, "ego", "sedan");
  const coupe = createCarMesh(0x3366aa, "ego", "sport");
  const wagon = createCarMesh(0x3366aa, "ego", "wagon");
  const trim = (car) => part(car, "trim-and-interior").geometry;
  const { spec } = sedan.userData;
  assert.ok(vertices(trim(sedan), "trunk-lid").length > 0);
  assert.equal(vertices(trim(wagon), "trunk-lid").length, 0, "a wagon has a tailgate, not a trunk lid");
  // the sedan's lid sits lower at its centre than the fenders either side of it
  const deck = vertices(part(sedan, "bodywork").geometry, "body").filter(
    (p) => Math.abs(p[0] - (-spec.rearOverhang + 0.3)) < 0.05,
  );
  const crown = (inner) =>
    Math.max(...deck.filter((p) => (inner ? Math.abs(p[2]) < 0.1 : Math.abs(p[2]) > 0.6)).map((p) => p[1]));
  assert.ok(crown(true) < crown(false), "the trunk lid is recessed");
  const strakes = (car) => trim(car).userData.parts["diffuser-strake"].length;
  assert.equal(strakes(coupe), 4);
  assert.equal(strakes(sedan), 2);
  assert.ok(extent(vertices(trim(sedan), "diffuser"), 0)[1] < -spec.rearOverhang + 0.6);
  assert.ok(extent(vertices(trim(sedan), "intake"), 0)[0] > spec.length - spec.rearOverhang - 0.1);
  assert.equal(trim(coupe).userData.parts.splitter.length, 1);
  assert.equal(trim(sedan).userData.parts.splitter, undefined);
  assert.equal(trim(sedan).userData.parts["arch-liner"].length, 4);
  // each liner stays within its wheel arch, inside the body side
  const liners = vertices(trim(sedan), "arch-liner");
  assert.ok(extent(liners, 1)[0] >= sedan.userData.tire - 0.01 && extent(liners, 2)[1] < spec.width / 2);
  // a sedan has front and rear door shut lines (three uprights and a sill line a side); a coupe one door
  assert.equal(trim(sedan).userData.parts["shut-line"].length, 8);
  assert.equal(trim(coupe).userData.parts["shut-line"].length, 6);
});

test("trim follows the leaning panel instead of floating off it", () => {
  const car = createCarMesh(0x3366aa, "ego", "sedan");
  const body = vertices(part(car, "bodywork").geometry, "body");
  for (const name of ["door-handle", "belt-crease"]) {
    const pieces = vertices(part(car, "brightwork").geometry, name).filter((p) => p[2] > 0);
    const [x0, x1] = extent(pieces, 0),
      y = (extent(pieces, 1)[0] + extent(pieces, 1)[1]) / 2;
    const x = (x0 + x1) / 2;
    const side = Math.max(
      ...body.filter((p) => Math.abs(p[0] - x) < 0.05 && Math.abs(p[1] - y) < 0.1).map((p) => p[2]),
    );
    assert.ok(Math.abs(extent(pieces, 2)[1] - side) < 0.03, `${name} sits on the panel`);
  }
});

test("lamps: a high-mounted stop lamp, side repeaters, brake glows on the rear lamps, exhausts", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const u = car.userData;
    const chmsl = vertices(part(car, "rear-lamps").geometry, "high-mount-stop-lamp");
    assert.ok(extent(chmsl, 1)[0] > u.windshield.base[1] - 0.05, `${model.id}: high-mounted`);
    const repeater = vertices(u.blinkers.left.geometry, "side-repeater");
    assert.ok(extent(repeater, 2)[1] < -u.spec.width / 2, `${model.id}: repeater outboard on the left mirror`);
    const lamps = vertices(part(car, "rear-lamps").geometry).filter((p) => p[1] < u.windshield.base[1] - 0.05);
    for (const sprite of u.brake) {
      const z = sprite.position.z,
        same = lamps.filter((p) => Math.sign(p[2]) === Math.sign(z));
      const [z0, z1] = extent(same, 2);
      assert.ok(z0 <= z && z <= z1, `${model.id}: brake glow over a lamp`);
    }
  }
  const tips = (style) =>
    part(createCarMesh(0x3366aa, "ego", style), "brightwork").geometry.userData.parts.exhaust.length;
  assert.deepEqual(["sedan", "sport", "wagon", "suv", "pickup", "compact"].map(tips), [1, 2, 2, 2, 1, 1]);
});

test("from the hood camera the hood hides the car's own headlamps", () => {
  for (const model of VEHICLE_MODELS) {
    const car = createCarMesh(0x3366aa, "ego", model.id);
    const { hoodCamera: eye, headlampPosition: lamp } = car.userData;
    const lens = [
      ...vertices(part(car, "headlamp-lenses").geometry),
      ...vertices(part(car, "daytime-running-lights").geometry),
    ];
    const top = extent(lens, 1)[1];
    const body = vertices(part(car, "bodywork").geometry, "body");
    // the hood's height over the lamp at x: its top edge, interpolated across to the lamp's z
    const hoodAt = (x) => {
      const slice = body.filter((p) => Math.abs(p[0] - x) < 1e-4 && p[2] >= 0);
      const mid = (extent(slice, 1)[0] + extent(slice, 1)[1]) / 2;
      const topEdge = slice.filter((p) => p[1] > mid).sort((a, b) => a[2] - b[2]);
      for (let i = 0; i + 1 < topEdge.length; i++) {
        const [, y0, z0] = topEdge[i],
          [, y1, z1] = topEdge[i + 1];
        if (z0 <= lamp.z && lamp.z <= z1 && z1 > z0) return y0 + ((lamp.z - z0) / (z1 - z0)) * (y1 - y0);
      }
      return -Infinity;
    };
    // somewhere between the eye and the lens, the hood stands above the line of sight
    const stations = [...new Set(body.map((p) => p[0]))].filter((x) => x > eye.x && x < lamp.x - 0.04);
    const hidden = stations.some((x) => hoodAt(x) > eye.y + ((top - eye.y) * (x - eye.x)) / (lamp.x - eye.x));
    assert.ok(hidden, `${model.id}: lamps hidden under the hood`);
  }
});

test("distant parked cars keep the near body's silhouette with fewer vertices", () => {
  const near = buildParkedCars([{ id: "p", x: 0, y: 0, psi: 0, color: 0x777777, style: 1 }]).children[0];
  const [detailed, far] = near.levels.map((l) => l.object);
  const paint = (group) => group.children[0].geometry;
  const a = vertices(paint(detailed), "body"),
    b = vertices(paint(far), "body");
  assert.ok(paint(far).index.count < paint(detailed).index.count / 2, "fewer than half the triangles");
  for (const axis of [0, 1, 2]) {
    assert.ok(Math.abs(extent(a, axis)[1] - extent(b, axis)[1]) < 0.05, `axis ${axis} max`);
    assert.ok(Math.abs(extent(a, axis)[0] - extent(b, axis)[0]) < 0.05, `axis ${axis} min`);
  }
});

test("about a third of parked cars rest with their front wheels turned to the kerb", () => {
  let turned = 0,
    wrongWay = 0;
  for (let i = 0; i < 600; i++) {
    const curb = i % 2 ? "left" : "right";
    const steer = parkedSteer({ id: `car_${i}`, curb });
    if (steer) turned++;
    if (steer && Math.sign(steer) !== (curb === "left" ? 1 : -1)) wrongWay++;
    assert.equal(parkedSteer({ id: `car_${i}`, curb }), steer, "seeded");
  }
  assert.ok(turned > 140 && turned < 260, `${turned} turned`);
  assert.equal(wrongWay, 0);
  // the instanced front wheels carry the turn; the rear ones do not
  const id = Array.from({ length: 50 }, (_, i) => `car_${i}`).find((n) => parkedSteer({ id: n, curb: "right" }));
  const parked = buildParkedCars([{ id, x: 0, y: 0, psi: 0, color: 0x777777, style: 1, curb: "right" }]);
  const wheels = parked.children[0].levels[0].object.children.find((m) => Array.isArray(m.material));
  const m = new THREE.Matrix4(),
    q = new THREE.Quaternion();
  const yaw = (i) => {
    wheels.getMatrixAt(i, m);
    m.decompose(new THREE.Vector3(), q, new THREE.Vector3());
    return new THREE.Euler().setFromQuaternion(q, "YXZ").y;
  };
  assert.ok(Math.abs(yaw(0) - parkedSteer({ id, curb: "right" })) < 1e-6);
  assert.ok(Math.abs(yaw(2)) < 1e-6);
});

test("an open door is as tall as its own car's door", () => {
  const door = (style) => createDoorMesh({ id: "d", style, color: 0x777777, curb: "right" });
  const height = (mesh, name) => mesh.getObjectByName(name).geometry.parameters.height;
  const suv = door(3),
    coupe = door(5);
  assert.ok(height(suv, "door-panel") > height(coupe, "door-panel") + 0.05);
  assert.ok(suv.getObjectByName("door-window").position.y > coupe.getObjectByName("door-window").position.y + 0.2);
});

test("the driven car's wipers rest in dry weather and sweep in rain and snow", () => {
  const ego = createCarMesh(0x3366aa, "ego", "suv");
  addHeadlights(ego);
  addHeadlights(ego);
  assert.equal(ego.userData.wipers.length, 2, "added once");
  const pose = { x: 0, y: 0, psi: 0, v: 5 };
  const angleAt = (weather, t) => {
    syncCarLights(0, weather !== "dry", weather);
    syncCar(ego, pose, 1 / 60, t, 0);
    return ego.userData.wipers[0].rotation.y;
  };
  assert.equal(angleAt("dry", 0.4), 0);
  assert.equal(angleAt("fog", 0.4), 0);
  assert.ok(angleAt("rain", 0.65) < -1.4, "the top of the stroke");
  assert.ok(Math.abs(angleAt("rain", 1.3)) < 1e-9, "parked again a period later");
  assert.ok(angleAt("snow", 0.95) < -1.4, "snow sweeps more slowly");
  syncCarLights(0, false, "dry");
  const traffic = createCarMesh(0x3366aa, "traffic_1", 2);
  assert.equal(traffic.userData.wipers, undefined, "traffic draws no wipers");
});

test("a bicycle's cranks turn with its rider and some bicycles carry mudguards", () => {
  const bike = cars.createBikeMesh(0x2b6cb0, "rider_1");
  cars.syncBike(bike, { x: 0, y: 0, psi: 0, v: 5, latAccel: 0 }, 0.1);
  assert.ok(Math.abs(bike.userData.crankset.rotation.z + bike.userData.crank) < 1e-12);
  assert.ok(bike.userData.crank > 0);
  let fitted = 0;
  for (let i = 0; i < 200; i++)
    if (cars.createBikeMesh(0x2b6cb0, `rider_${i}`).getObjectByName("mudguards-and-rack")) fitted++;
  assert.ok(fitted > 60 && fitted < 130, `${fitted} of 200`);
});

test("pedestrians: headwear, a child's head, a sway at rest, a run and a fall", () => {
  const looks = Array.from({ length: 400 }, (_, i) => `ped_${i}`);
  const kinds = looks.map(headwearOf);
  assert.ok(kinds.filter((k) => k === "toque").length > 30 && kinds.filter((k) => k === "cap").length > 20);
  const toqued = looks[kinds.indexOf("toque")];
  const count = (mesh) => mesh.userData.umbrellaStart;
  assert.ok(count(createPersonMesh(toqued)) > count(createPersonMesh(toqued, { worker: true })));
  assert.equal(createPersonMesh(toqued, { helmet: true }).userData.hat, null, "no toque under a cyclist's helmet");
  // a child's head is larger for their height than an adult's
  const look = looks.find((l) => !headwearOf(l));
  const headTop = (mesh) => {
    const p = mesh.geometry.attributes.position;
    let top = 0;
    for (let i = 0; i < mesh.userData.umbrellaStart; i++) top = Math.max(top, p.getY(i));
    return top;
  };
  assert.ok(headTop(createPersonMesh(look, { child: true })) > headTop(createPersonMesh(look)) + 0.01);
  const person = createPersonMesh(look);
  const at = { x: 0, y: 0, psi: 0, v: 0, phase: 0, frozen: 0 };
  syncPerson(person, at, camera, false, 1);
  const first = person.userData.body.rotation.x;
  syncPerson(person, at, camera, false, 2.5);
  assert.ok(first !== person.userData.body.rotation.x && Math.abs(first) <= 0.025);
  syncPerson(person, { ...at, v: 1.2, phase: 0.3 }, camera, false, 3);
  assert.equal(person.userData.body.rotation.x, 0, "walking, no sway");
  assert.equal(person.userData.body.rotation.z, 0, "walking upright");
  syncPerson(person, { ...at, v: 4, phase: 0.3 }, camera, false, 3);
  assert.ok(person.userData.body.rotation.z < -0.15, "running leans in");
  assert.ok(person.userData.arms[0].elbow.rotation.z > 1, "with elbows bent");
  syncPerson(person, { ...at, frozen: 1 }, camera, false, 3);
  assert.ok(person.position.y > 0.08, "a fallen person lies on the road, not half under it");
  syncPerson(person, at, camera, false, 3);
  assert.equal(person.position.y, 0);
});

test("loft helpers: spans, rows and section rings are consistent", () => {
  const square = [
    [0, 0],
    [2, 0],
    [2, 1],
    [0, 1],
  ];
  assert.deepEqual(loft.outlineSpan(square, 1), [0, 1]);
  assert.equal(loft.outlineSpan(square, 3), null);
  assert.deepEqual(loft.outlineRow(square, 0.5), [0, 2]);
  const ring = loft.sectionRing(0.3, 1.0, 0.9, { crown: 0.03, tumble: 0.07, top: 1.4 });
  assert.equal(ring.length, loft.sectionRing(0.5, 0.6, 0.4).length, "every section has the same points");
  assert.ok(loft.ringSideZ(ring, 0.6) > loft.ringSideZ(ring, 0.95), "the side leans in toward the top");
  assert.ok(loft.planHalfWidth(0, 1, 0, 4, 0.1) < loft.planHalfWidth(2, 1, 0, 4, 0.1));
  assert.equal(loft.planHalfWidth(2, 1, 0, 4, 0.1), 1);
  assert.equal(CAR.width, 1.9);
});
