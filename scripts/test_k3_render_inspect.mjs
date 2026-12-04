// node --experimental-default-type=module scripts/test_k3_render_inspect.mjs
// Third-thousand render checks: the scene inspection (render/scene-inspection.js) on scenes with
// one planted fault each, and on Kitsilano's real roads, buildings, parks and street furniture.
// Also the scenery the area added: what it is, and that it stands clear of everything else.
// Asserts on counts, codes and names only.
import assert from "./safe_assert.mjs";
import { test } from "node:test";
import { THREE, loadMap, KITSILANO, SASKATOON, meshes } from "./k2_render_world_env.mjs";

const { inspectScene, formatInspection, objectPath, ISSUE_CODES, INSPECT, GROUND_ORDERS } = await import(
  "../static/js/render/scene-inspection.js"
);
const { SceneView, LAYER, groundLayer } = await import("../static/js/render/scene.js");
const { chunkLOD } = await import("../static/js/render/lod.js");

const box = (name = "") => {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.y = 2;
  return mesh;
};
function sceneWith(...objects) {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = "Root";
  root.add(...objects);
  scene.add(root);
  return scene;
}
const codes = (report) => Object.keys(report.counts).sort();

test("1: a sound scene inspects clean, and the report is plain data", () => {
  const report = inspectScene(sceneWith(box("a"), box("b")));
  assert.equal(report.clean, true);
  assert.equal(report.meshes, 2);
  assert.deepEqual([report.errors, report.warnings, report.notes], [0, 0, 0]);
  assert.deepEqual(report.issues, []);
  assert.equal(JSON.parse(JSON.stringify(report)).meshes, 2);
  assert.equal(Object.isFrozen(ISSUE_CODES) && ISSUE_CODES.length >= 12, true);
  assert.equal(GROUND_ORDERS.grass, LAYER.grass);
  assert.equal(GROUND_ORDERS.sky, LAYER.sky);
  assert.equal(GROUND_ORDERS.last, LAYER.marking, "the ground orders match the scene's own");
  assert.ok(LAYER.pool > GROUND_ORDERS.last, "the light pools are overlays, drawn after the ground");
});

test("2: a transform that is not finite is an error, named by its path", () => {
  const bad = box("Lamp");
  bad.position.x = NaN;
  const post = new THREE.Group();
  post.name = "Posts";
  post.add(bad);
  const report = inspectScene(sceneWith(post, box("fine")));
  assert.deepEqual(codes(report), ["nan_transform"]);
  assert.equal(report.errors, 1);
  assert.equal(report.clean, false);
  assert.equal(report.issues[0].object, "Root / Posts / Lamp");
  assert.equal(report.issues[0].level, "error");
  assert.equal(objectPath(bad), "Root / Posts / Lamp");
  const scale = box("Flat");
  scale.scale.set(Infinity, 1, 1);
  assert.equal(inspectScene(sceneWith(scale)).counts.nan_transform, 1);
});

test("3: a vertex that is not finite is an error", () => {
  const bad = box("Kerb");
  bad.geometry.attributes.position.array[7] = NaN;
  const twin = new THREE.Mesh(bad.geometry, bad.material);
  twin.name = "Kerb twin";
  twin.position.y = 2;
  const report = inspectScene(sceneWith(bad, twin));
  assert.equal(report.counts.nan_geometry, 2, "each mesh that draws the geometry is reported");
  assert.match(report.issues[0].detail, /position\[7\]/);
  assert.equal(report.counts.below_ground, undefined, "and its bounds are not judged");
});

test("4: a shader uniform that is NaN is an error", () => {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      level: { value: NaN },
      tint: { value: new THREE.Color(1, NaN, 0) },
      dir: { value: new THREE.Vector3(0, 1, 0) },
      map: { value: null },
      list: { value: [1, 2] },
    },
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
  mesh.position.y = 2;
  const other = new THREE.Mesh(new THREE.BoxGeometry(), material);
  other.position.y = 2;
  const report = inspectScene(sceneWith(mesh, other));
  assert.equal(report.counts.nan_uniform, 2, "level and tint, once for the material");
  assert.deepEqual(report.issues.map((issue) => issue.detail).sort(), ["uniform level", "uniform tint"]);
});

test("5: a ground layer out of the coplanar order is an error", () => {
  const layer = (order) => {
    const mesh = groundLayer(new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial()), order);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };
  const sound = sceneWith(layer(LAYER.grass), layer(LAYER.asphalt), layer(LAYER.marking));
  assert.equal(inspectScene(sound).clean, true, "what groundLayer sets up passes");
  const writes = layer(LAYER.asphalt);
  writes.material.depthWrite = true;
  const lifted = layer(LAYER.marking);
  lifted.material.polygonOffset = false;
  const base = layer(LAYER.grass);
  base.material.depthWrite = false;
  const caster = layer(LAYER.sidewalk);
  caster.castShadow = true;
  const untested = layer(LAYER.curb);
  untested.material.depthTest = false;
  const report = inspectScene(sceneWith(writes, lifted, base, caster, untested));
  assert.equal(report.counts.ground_layer, 5);
  assert.deepEqual(
    report.issues.map((issue) => issue.detail),
    [
      `writes depth (order ${LAYER.asphalt})`,
      `no polygon offset (order ${LAYER.marking})`,
      `the grass base must write depth (order ${LAYER.grass})`,
      `casts a shadow (order ${LAYER.sidewalk})`,
      `not depth-tested (order ${LAYER.curb})`,
    ],
  );
  assert.equal(report.errors, 5);
});

test("6: geometry under the ground is a warning", () => {
  const sunk = box("Footing");
  sunk.position.y = 0.2; // a 1 m box centred 0.2 m up reaches 0.3 m under
  const resting = box("Planter");
  resting.position.y = 0.5;
  const report = inspectScene(sceneWith(sunk, resting));
  assert.deepEqual(codes(report), ["below_ground"]);
  assert.equal(report.warnings, 1);
  assert.match(report.issues[0].detail, /0\.30 m under/);
  assert.equal(report.issues[0].object, "Root / Footing");
  const barely = box();
  barely.position.y = 0.5 - INSPECT.belowGroundM / 2;
  assert.equal(inspectScene(sceneWith(barely)).clean, true, "within the allowance");
});

test("7: a second shadowed sun, which turns the cascades off, is an error", () => {
  const suns = (n) => {
    const scene = sceneWith(box());
    for (let i = 0; i < n; i++) {
      const light = new THREE.DirectionalLight();
      light.castShadow = true;
      scene.add(light);
    }
    return scene;
  };
  assert.equal(inspectScene(suns(3)).clean, true);
  assert.equal(inspectScene(suns(0)).clean, true, "a scene without the sun (a preview) is not judged");
  const four = inspectScene(suns(4));
  assert.equal(four.counts.cascade_lights, 1);
  assert.match(four.issues[0].detail, /4 shadowed directional lights/);
  assert.equal(four.issues[0].object, null);
  assert.equal(inspectScene(suns(4), { cascades: false }).clean, true);
  // an unshadowed fill light is fine
  const fill = suns(3);
  fill.add(new THREE.DirectionalLight());
  assert.equal(inspectScene(fill).clean, true);
});

function lodChunk() {
  const near = box(),
    far = box();
  const lod = chunkLOD(near, far, 100);
  lod.name = "Chunk";
  return lod;
}

test("8: scenery chunks the view does not switch are warnings", () => {
  const view = Object.assign(Object.create(SceneView.prototype), {
    scene: new THREE.Scene(),
    sceneryLODs: new Set(),
    applyCoverage() {},
    cascades: [],
  });
  view.addScenery(lodChunk());
  assert.equal(view.inspect().counts.lod_unregistered, undefined);
  // added the plain way: the view never updates it, so its far mesh never shows
  view.scene.add(lodChunk());
  const report = view.inspect();
  assert.equal(report.counts.lod_unregistered, 1);
  assert.equal(report.issues.find((issue) => issue.code === "lod_unregistered").level, "warning");
  // without a view, a chunk that still switches by itself in every pass
  const scene = new THREE.Scene();
  const own = lodChunk();
  scene.add(own);
  assert.equal(inspectScene(scene).counts.lod_stale, 1);
  own.autoUpdate = false;
  assert.equal(inspectScene(scene).counts.lod_stale, undefined);
});

test("9: a visible draw of nothing is a warning", () => {
  const none = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 8);
  none.count = 0;
  none.name = "Cones";
  none.position.y = 2;
  const empty = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  empty.name = "Empty";
  const ranged = box("Ranged");
  ranged.geometry.setDrawRange(0, 0);
  const report = inspectScene(sceneWith(none, empty, ranged));
  assert.equal(report.counts.empty_draw, 3);
  // hidden, or kept only as a batch's animation target, it costs nothing
  none.visible = false;
  empty.layers.mask = 0;
  ranged.geometry.setDrawRange(0, Infinity);
  assert.equal(inspectScene(sceneWith(none, empty, ranged)).counts.empty_draw, undefined);
});

function batch(room, used) {
  const mesh = new THREE.BatchedMesh(room, 64, 96, new THREE.MeshStandardMaterial());
  const id = mesh.addGeometry(new THREE.BoxGeometry());
  for (let i = 0; i < used; i++) mesh.addInstance(id);
  mesh.name = `Batch ${used}/${room}`;
  return mesh;
}

test("10: a full batch is a warning and a mostly empty one a note", () => {
  const full = inspectScene(sceneWith(batch(4, 4)));
  assert.equal(full.counts.batch_full, 1);
  assert.match(full.issues[0].detail, /4 of 4 instances/);
  assert.equal(full.warnings, 1);
  const spare = inspectScene(sceneWith(batch(2000, 10)));
  assert.equal(spare.counts.batch_spare, 1);
  assert.equal(spare.notes, 1);
  assert.equal(spare.clean, true, "a note does not fail a scene");
  assert.equal(inspectScene(sceneWith(batch(200, 10))).counts.batch_spare, undefined, "small batches are let be");
  assert.equal(inspectScene(sceneWith(batch(2000, 1000))).issues.length, 0);
});

test("11: textures over the GPU's size limit are warnings when a limit is given", () => {
  const big = new THREE.DataTexture(new Uint8Array(4), 8192, 2048);
  const mesh = box("Billboard");
  mesh.material.map = big;
  const twin = box("Twin");
  twin.material = mesh.material;
  assert.equal(inspectScene(sceneWith(mesh, twin)).clean, true, "not judged without a limit");
  const report = inspectScene(sceneWith(mesh, twin), { maxTextureSize: 4096 });
  assert.equal(report.counts.oversize_texture, 1, "once a texture");
  assert.match(report.issues[0].detail, /8192 px \(limit 4096\)/);
  assert.equal(inspectScene(sceneWith(mesh), { maxTextureSize: 8192 }).clean, true);
});

test("12: meshes that are never culled and unnamed roots are notes", () => {
  const always = box("Halo");
  always.frustumCulled = false;
  const sky = box("Sky");
  sky.frustumCulled = false;
  sky.renderOrder = LAYER.sky;
  const scene = sceneWith(always, sky);
  const anonymous = new THREE.Group();
  anonymous.add(box());
  scene.add(anonymous, new THREE.Group(), new THREE.AmbientLight());
  const report = inspectScene(scene);
  assert.equal(report.counts.never_culled, 1, "the sky is meant to be");
  assert.equal(report.counts.unnamed_root, 1, "an empty group and a light need no name");
  assert.equal(report.notes, 2);
  assert.equal(report.clean, true);
});

test("13: a flood of one fault is counted in full but listed in part", () => {
  const many = Array.from({ length: 40 }, (_, i) => {
    const mesh = box(`m${i}`);
    mesh.position.y = -3;
    return mesh;
  });
  const report = inspectScene(sceneWith(...many));
  assert.equal(report.counts.below_ground, 40);
  assert.equal(report.warnings, 40);
  assert.equal(report.issues.length, INSPECT.maxListed);
  assert.equal(report.listed.warnings, INSPECT.maxListed);
  const lines = formatInspection(report);
  assert.equal(lines[0], "40 meshes: 0 errors, 40 warnings, 0 notes");
  assert.equal(lines.at(-1), `(${40 - INSPECT.maxListed} more below_ground not listed)`);
});

test("14: the report prints errors first", () => {
  const sunk = box("Sunk");
  sunk.position.y = -1;
  const lost = box("Lost");
  lost.position.z = NaN;
  const always = box("Always");
  always.frustumCulled = false;
  const lines = formatInspection(inspectScene(sceneWith(always, sunk, lost)));
  assert.equal(lines.length, 4);
  assert.match(lines[1], /^error nan_transform Root \/ Lost: /);
  assert.match(lines[2], /^warning below_ground Root \/ Sunk: /);
  assert.match(lines[3], /^note never_culled Root \/ Always: /);
});

test("15: inspecting changes nothing it looks at", () => {
  const mesh = box("Still");
  mesh.position.set(3, 4, 5);
  const scene = sceneWith(mesh);
  scene.updateMatrixWorld();
  const before = JSON.stringify([mesh.matrixWorld.elements, mesh.visible, mesh.layers.mask, mesh.material.depthWrite]);
  const first = JSON.stringify(inspectScene(scene));
  assert.equal(JSON.stringify(inspectScene(scene)), first, "twice gives the same report");
  assert.equal(
    JSON.stringify([mesh.matrixWorld.elements, mesh.visible, mesh.layers.mask, mesh.material.depthWrite]),
    before,
  );
});

test("16: Kitsilano's real scenery has no errors", async () => {
  const map = loadMap(KITSILANO);
  const { buildRoads } = await import("../static/js/render/roads.js");
  const { buildBuildings } = await import("../static/js/render/buildings.js");
  const { buildParks } = await import("../static/js/render/parks.js");
  const { buildStreetFurniture } = await import("../static/js/render/furniture.js");
  const scene = new THREE.Scene();
  const named = (object, name) => {
    object.name ||= name;
    return object;
  };
  scene.add(
    named(buildRoads(map).group, "Roads"),
    named(buildBuildings(map), "Buildings"),
    named(buildParks(map), "Parks"),
    named(buildStreetFurniture(map), "Street furniture"),
  );
  const report = inspectScene(scene);
  assert.ok(report.meshes > 50, `${report.meshes} meshes`);
  const lines = formatInspection(report);
  assert.equal(report.errors, 0, lines.slice(0, 12).join("\n"));
  // (printed for the record: what the inspection notes on the real scene)
  console.log(lines.slice(0, 16).join("\n"));
});

test("17: top-level objects that share a name are noted", () => {
  const scene = new THREE.Scene();
  for (const name of ["Signs", "Signs", "Trees"]) {
    const group = new THREE.Group();
    group.name = name;
    group.add(box());
    scene.add(group);
  }
  const report = inspectScene(scene);
  assert.equal(report.counts.duplicate_root, 1);
  assert.match(report.issues[0].detail, /2 top-level objects are named "Signs"/);
  assert.equal(report.issues[0].level, "note");
  assert.equal(report.clean, true);
});

test("18: an instanced mesh with far more room than instances is noted", () => {
  const mesh = (room, used) => {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), room);
    m.count = used;
    m.name = "Cones";
    m.position.y = 2;
    return m;
  };
  const spare = inspectScene(sceneWith(mesh(4000, 12)));
  assert.equal(spare.counts.instances_spare, 1);
  assert.match(spare.issues[0].detail, /12 of 4000 instances/);
  assert.equal(inspectScene(sceneWith(mesh(4000, 1000))).issues.length, 0);
  assert.equal(inspectScene(sceneWith(mesh(100, 4))).issues.length, 0, "small ones are let be");
  assert.equal(
    inspectScene(sceneWith(mesh(4000, 0))).counts.instances_spare,
    undefined,
    "an empty one is an empty draw",
  );
});

test("19: many lit point and spot lights are noted", () => {
  const lit = (n, intensity = 1) => {
    const scene = sceneWith(box());
    for (let i = 0; i < n; i++)
      scene.add(i % 2 ? new THREE.PointLight(0xffffff, intensity) : new THREE.SpotLight(0xffffff, intensity));
    return scene;
  };
  assert.equal(inspectScene(lit(INSPECT.manyLights)).counts.many_lights, undefined);
  const many = inspectScene(lit(INSPECT.manyLights + 1));
  assert.equal(many.counts.many_lights, 1);
  assert.match(many.issues.find((issue) => issue.code === "many_lights").detail, /9 point and spot lights are lit/);
  assert.equal(many.clean, true);
  assert.equal(inspectScene(lit(20, 0)).counts.many_lights, undefined, "lights that are off cost nothing");
});

const kitsilano = loadMap(KITSILANO),
  saskatoon = loadMap(SASKATOON);
const furniture = await import("../static/js/render/furniture.js");
const parks = await import("../static/js/render/parks.js");
const { waterBodies, inWater } = await import("../static/js/render/water.js");
const items = furniture.streetFurniture(kitsilano);

test("20: each signalled junction has one controller cabinet at a corner, off the road", () => {
  const cabinets = items.filter((item) => item.kind === "cabinet");
  const junctions = kitsilano.intersections.size;
  assert.ok(cabinets.length > junctions * 0.6 && cabinets.length <= junctions, `${cabinets.length} of ${junctions}`);
  assert.equal(new Set(cabinets.map((item) => item.key)).size, cabinets.length);
  for (const { x, y } of cabinets) assert.ok(kitsilano.roadDistance(x, y).distance > 0.5);
});

test("21: some residential blocks have a little free library", () => {
  const libraries = items.filter((item) => item.kind === "library");
  assert.ok(libraries.length >= 5, `${libraries.length} libraries`);
  for (const { x, y, edge } of libraries) {
    assert.ok(["residential", "unclassified", "living_street"].includes(kitsilano.edges.get(edge).cls));
    assert.ok(kitsilano.roadDistance(x, y).distance > 0.5);
  }
});

test("22: crows sit on the overhead wires", () => {
  const spans = furniture.wireSpans(items);
  const crows = furniture.wireBirds(spans);
  assert.ok(crows.length >= 20, `${crows.length} crows`);
  for (const { x, y, z } of crows) {
    assert.ok(z < furniture.POLE_H && z > furniture.POLE_H - 1.6, `${z} m up`);
    const near = spans.some(({ a, b, len }) => Math.hypot(a.x - x, a.y - y) + Math.hypot(b.x - x, b.y - y) < len + 1);
    assert.ok(near, "between two poles");
  }
  assert.equal(furniture.buildStreetFurniture(kitsilano).userData.counts.crow, crows.length);
});

test("23: parks have playgrounds and picnic tables where there is room", () => {
  for (const map of [kitsilano, saskatoon]) {
    const areas = parks.parkAreas(map),
      water = waterBodies(map);
    const grounds = parks.parkGrounds(map, areas, water);
    for (const g of grounds) {
      for (const [i, j] of [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
        [0, 0],
      ]) {
        const x = g.x + g.ux * g.hl * i - g.uy * g.hw * j,
          y = g.y + g.uy * g.hl * i + g.ux * g.hw * j;
        assert.ok(
          areas.some((area) => parks.inPark(area, x, y)),
          `${g.key} is inside its park`,
        );
        assert.ok(!inWater(water, x, y) && map.roadDistance(x, y).distance > 2);
        const [x0, y0, x1, y1] = map.extent;
        assert.ok(x >= x0 && x <= x1 && y >= y0 && y <= y1, `${g.key} is clear of the filler city`);
      }
    }
    for (const [i, a] of grounds.entries())
      for (const b of grounds.slice(i + 1))
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > Math.min(a.hl + b.hl, a.hw + b.hw), `${a.key} and ${b.key}`);
  }
  const counts = parks.buildParks(saskatoon).userData.counts;
  assert.ok(counts.playgrounds >= 3 && counts.tables >= 8, JSON.stringify(counts));
  assert.ok(parks.buildParks(kitsilano).userData.counts.playgrounds >= 1);
});

test("24: reeds grow along the banks of mapped water, in the wet strip and not on the water", () => {
  const water = waterBodies(saskatoon),
    open = parks.openBank(saskatoon),
    reeds = parks.reedBeds(water, open);
  assert.ok(reeds.length > 200 && reeds.length <= parks.REEDS_MAX, `${reeds.length} clumps`);
  const wet = reeds.filter(([x, y]) => inWater(water, x, y)).length;
  assert.ok(wet < reeds.length * 0.02, `${wet} stand in the water`);
  // and they reach all along the bank, not only where the outline starts
  const xs = reeds.map(([x]) => x);
  const bank = water[0].outer.map(([x]) => x);
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.6 * (Math.max(...bank) - Math.min(...bank)));
  assert.equal(parks.reedBeds([]).length, 0);
  // none through a bridge's deck
  assert.ok(parks.reedBeds(water).some(([x, y]) => !open(x, y)));
  assert.ok(reeds.every(([x, y]) => open(x, y)));
});

test("25: ducks paddle on mapped water and gulls wheel over the coastal cities", async () => {
  const birds = await import("../static/js/render/birds.js");
  const { CITY_STYLES } = await import("../static/js/render/city-identity.js");
  const water = waterBodies(saskatoon),
    ducks = birds.duckCircles(water, parks.openBank(saskatoon));
  assert.ok(ducks.length >= 4, `${ducks.length} ducks`);
  for (const { x, y, r } of ducks)
    for (let a = 0; a < 6.28; a += 0.4) assert.ok(inWater(water, x + Math.cos(a) * r, y + Math.sin(a) * r));
  assert.equal(birds.buildBirds(saskatoon).userData.counts.gulls, 0, "no gulls on the prairie");
  const coast = Object.keys(CITY_STYLES).filter((id) => CITY_STYLES[id].coast);
  assert.deepEqual(coast.sort(), ["halifax", "kitsilano", "mount_pleasant", "victoria"]);
  const group = birds.buildBirds(kitsilano, { gulls: true });
  assert.ok(group.userData.counts.gulls > 10);
  const [mesh] = meshes(group);
  assert.equal(meshes(group).length, 1, "a map's birds are one draw");
  // culled by where they fly, not by where they are modelled
  assert.ok(mesh.geometry.boundingSphere.radius > 300);
  assert.equal(inspectScene(sceneWith(group)).errors, 0);
});

test("26: Maple Leaf flags fly from some rooftops", async () => {
  const { buildFlags, flagPoles } = await import("../static/js/render/flags.js");
  const poles = flagPoles(kitsilano);
  assert.ok(poles.length >= 4, `${poles.length} flags`);
  for (const { z } of poles) assert.ok(z >= 8 && z <= 60);
  const [mesh] = meshes(buildFlags(kitsilano));
  const cloth = mesh.geometry.getAttribute("aCloth"),
    color = mesh.geometry.getAttribute("color");
  let red = 0,
    white = 0,
    still = 0;
  for (let i = 0; i < cloth.count; i++) {
    if (cloth.getX(i) === 0) still++;
    else if (color.getY(i) < 0.1) red++;
    else white++;
  }
  assert.ok(red > 0 && white > 0 && still > 0, "red and white cloth, and a pole that stands still");
});

test("27: chimneys smoke while it snows, and in no other weather", async () => {
  const { buildBuildings } = await import("../static/js/render/buildings.js");
  const { buildChimneySmoke, tintChimneySmoke, PUFFS } = await import("../static/js/render/chimney-smoke.js");
  const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
  const buildings = buildBuildings(kitsilano);
  const { chimneys, counts } = buildings.userData;
  assert.ok(chimneys.length > 100 && chimneys.every((c) => c.length === 3 && c.every(Number.isFinite)));
  const smoke = buildChimneySmoke(chimneys);
  const { plumes } = smoke.userData.counts;
  assert.ok(plumes > chimneys.length * 0.2 && plumes < chimneys.length * 0.5, `${plumes} of ${chimneys.length}`);
  assert.equal(smoke.children[0].geometry.index.count, plumes * PUFFS * 6);
  assert.equal(smoke.visible, false);
  for (const weather of ["snow", "dry", "rain", "fog"]) {
    tintChimneySmoke(smoke, atmosphereFor(12, weather));
    assert.equal(smoke.visible, weather === "snow", weather);
  }
  const none = buildChimneySmoke([]);
  tintChimneySmoke(none, atmosphereFor(12, "snow"));
  assert.equal(none.visible, false);
  // (the same build: skylights on the lower flat roofs)
  assert.ok(counts.skylights > 50, `${counts.skylights} skylights`);
});

test("28: ships lie at anchor in English Bay, afloat and clear of one another", async () => {
  const { anchoredShips, buildSurroundings, isWater } = await import("../static/js/render/surroundings.js");
  const { ships, boxes, lights } = anchoredShips((x, y) => [x, y]);
  assert.ok(ships >= 4, `${ships} ships`);
  for (const { x, y } of boxes) assert.ok(isWater(x, y));
  const hulls = boxes.filter((b) => b.sy === 8);
  assert.equal(hulls.length, ships);
  for (const [i, a] of hulls.entries())
    for (const b of hulls.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > a.sx / 2 + b.sx / 2 + 50);
  assert.equal(lights.length, ships * 5);
  assert.equal(buildSurroundings(kitsilano).userData.counts.ships, ships);
  assert.equal(buildSurroundings(saskatoon).userData.counts.ships, 0, "none on the prairie");
});
