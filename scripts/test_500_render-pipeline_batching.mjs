// Multi-draw scenery batches: geometry helpers, per-instance detail, batched trees and parked cars.
// Both layouts are built here: the instanced chunks (no WEBGL_multi_draw) and the batches.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const {
  BatchBuilder,
  BatchCells,
  BatchLOD,
  batchStaticMeshes,
  harmonize,
  mergeInstancedChunks,
  multiDrawAvailable,
  setMultiDraw,
  splitGroups,
} = await import("../static/js/render/batching.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildTrees, TREE_DETAIL_M } = await import("../static/js/render/trees.js");
const { buildParkedCars, hideParkedCar, restoreParkedCar } = await import("../static/js/render/cars.js");
const { PARKED_DETAIL_M } = await import("../static/js/render/parked-batch.js");
const { buildStreetSigns } = await import("../static/js/render/signs.js");

// The flag follows the renderer's extensions, or a boolean.
assert.equal(multiDrawAvailable(), false);
assert.equal(setMultiDraw({ extensions: { has: (name) => name === "WEBGL_multi_draw" } }), true);
assert.equal(setMultiDraw({ extensions: { has: () => false } }), false);
assert.equal(setMultiDraw(null), false);
assert.equal(setMultiDraw(true), true);
setMultiDraw(false);

// splitGroups: one geometry per group, indexed or not.
const box = new THREE.BoxGeometry(); // indexed, six groups
const faces = splitGroups(box);
assert.equal(faces.length, 6);
assert.equal(
  faces.every((g) => g.getIndex().count === 6 && g.getAttribute("position") === box.getAttribute("position")),
  true,
);
const flat = box.toNonIndexed();
flat.clearGroups();
flat.addGroup(0, 12, 0);
flat.addGroup(12, 24, 1);
const [first, rest] = splitGroups(flat);
assert.equal(first.getAttribute("position").count, 12);
assert.equal(rest.getAttribute("position").count, 24);
assert.equal(first.getIndex(), null);
assert.equal(rest.getAttribute("position").getX(0), flat.getAttribute("position").getX(12));
assert.equal(splitGroups(new THREE.PlaneGeometry())[0] instanceof THREE.BufferGeometry, true);

// harmonize: common attributes only, and a trivial index wherever another shape is indexed.
const withColor = new THREE.PlaneGeometry();
withColor.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(12), 3));
const unindexed = new THREE.CylinderGeometry(1, 1, 1, 5).toNonIndexed();
const [a, b] = harmonize([withColor, unindexed]);
assert.deepEqual(Object.keys(a.attributes).sort(), ["normal", "position", "uv"]);
assert.deepEqual(Object.keys(b.attributes).sort(), ["normal", "position", "uv"]);
assert.equal(b.getIndex().count, unindexed.getAttribute("position").count);
assert.equal(b.getIndex().getX(7), 7);
assert.equal(a.getAttribute("position") === withColor.getAttribute("position"), true, "views share buffers");

// BatchBuilder: exact capacity, colours, hidden shape-less instances.
const material = new THREE.MeshStandardMaterial();
const builder = new BatchBuilder(material, { name: "fixture", castShadow: true });
const small = new THREE.BoxGeometry(1, 1, 1),
  big = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
const red = new THREE.Color(1, 0, 0);
assert.equal(builder.add(small, new THREE.Matrix4().makeTranslation(5, 0, 0), red), 0);
assert.equal(builder.add(big, new THREE.Matrix4()), 1);
assert.equal(builder.add(null, new THREE.Matrix4()), 2);
const batch = builder.build();
assert.equal(builder.build() === batch, true, "building twice returns the same batch");
assert.equal(batch.isBatchedMesh && batch.name === "fixture" && batch.castShadow, true);
assert.equal(batch.maxInstanceCount, 3);
assert.equal(batch.sortObjects, false);
assert.equal(batch.getVisibleAt(0) && batch.getVisibleAt(1) && !batch.getVisibleAt(2), true);
assert.equal(batch.getColorAt(0, new THREE.Color()).equals(red), true);
assert.equal(batch.getMatrixAt(0, new THREE.Matrix4()).elements[12], 5);
assert.equal(batch.userData.geometryIds.size, 2);
assert.equal(new BatchBuilder(material).build(), null);

// BatchCells: one builder per key and cell.
const cells = new BatchCells(100);
assert.equal(cells.at("k", material, 10, 10) === cells.at("k", material, 90, 50), true);
assert.equal(cells.at("k", material, 10, 10) === cells.at("k", material, 110, 10), false);
assert.equal(cells.at("k", material, 10, 10) === cells.at("j", material, 10, 10), false);

// BatchLOD: levels with hysteresis, photo mode, hiding.
const lodBuilder = new BatchBuilder(material);
const shapes = [new THREE.BoxGeometry(), new THREE.SphereGeometry(), new THREE.ConeGeometry()];
for (const shape of shapes) lodBuilder.shape(shape);
const parts = [
  { builder: lodBuilder, id: lodBuilder.add(shapes[0], new THREE.Matrix4()), levels: shapes },
  { builder: lodBuilder, id: lodBuilder.add(shapes[0], new THREE.Matrix4()), levels: [shapes[0], shapes[0], null] },
];
lodBuilder.build();
const lod = new BatchLOD([
  [10, 12],
  [100, 110],
]);
assert.equal(lod.isLOD && lod.autoUpdate === false, true);
const index = lod.addObject(0, 0, parts);
const ids = lodBuilder.batch.userData.geometryIds;
const camera = new THREE.PerspectiveCamera();
const view = (x, photo = false) => {
  camera.position.set(x, 0, 0);
  lod.update(camera, photo);
  return [lodBuilder.batch.getGeometryIdAt(0), lodBuilder.batch.getVisibleAt(1)];
};
assert.deepEqual(view(5), [ids.get(shapes[0]), true]);
assert.deepEqual(view(11), [ids.get(shapes[0]), true], "inside the hysteresis band");
assert.deepEqual(view(13), [ids.get(shapes[1]), true]);
assert.deepEqual(view(11), [ids.get(shapes[1]), true], "coming back needs the inward limit");
assert.deepEqual(view(9), [ids.get(shapes[0]), true]);
assert.deepEqual(view(500), [ids.get(shapes[2]), false], "a part without a far shape is hidden");
assert.deepEqual(view(5), [ids.get(shapes[0]), true], "a camera snap settles in one update");
assert.deepEqual(view(50, true), [ids.get(shapes[0]), true], "photo mode keeps the closest level");
assert.deepEqual(view(50), [ids.get(shapes[1]), true]);
lod.setHidden(index, true);
assert.equal(lodBuilder.batch.getVisibleAt(0) || lodBuilder.batch.getVisibleAt(1), false);
assert.deepEqual(view(5), [ids.get(shapes[1]), false], "hidden objects stay hidden as their level changes");
lod.setHidden(index, false);
assert.deepEqual(view(5.2), [ids.get(shapes[0]), true]);

// Trees: the batches hold the same placements, colours and both detail levels as the chunks.
const fixture = {};
const placements = sceneryFor(fixture);
for (let i = 0; i < 40; i++)
  placements.trees.push({
    x: (i % 8) * 140 - 500,
    y: Math.floor(i / 8) * 160 - 300,
    kind: i % 5 === 0 ? "conifer" : i % 7 === 0 ? "plum" : "street",
    size: 0.8 + (i % 3) * 0.2,
    key: `tree-${i}`,
  });
const chunked = buildTrees(fixture);
chunked.updateMatrixWorld(true);
const worldPositions = (root) => {
  const out = [];
  const m = new THREE.Matrix4(),
    p = new THREE.Vector3();
  root.traverse((o) => {
    if (o.isInstancedMesh && o.parent.visible !== false && o.parent === o.parent.parent.levels?.[0]?.object) {
      for (let i = 0; i < o.count; i++) {
        o.getMatrixAt(i, m).premultiply(o.matrixWorld);
        p.setFromMatrixPosition(m);
        out.push(`${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`);
      }
    }
    if (o.isBatchedMesh) {
      for (let i = 0; i < o.instanceCount; i++) {
        o.getMatrixAt(i, m);
        p.setFromMatrixPosition(m);
        out.push(`${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)}`);
      }
    }
  });
  return out.sort();
};
setMultiDraw(true);
const batched = buildTrees(fixture);
assert.equal(batched.userData.batched, true);
assert.equal(batched.name, "Street trees");
const batches = batched.children.filter((o) => o.isBatchedMesh);
const treeLod = batched.children.find((o) => o.isLOD);
assert.equal(treeLod.objects.length, 40);
assert.deepEqual(
  worldPositions(batched),
  worldPositions(chunked),
  "every trunk, core, crown and conifer is placed alike",
);
// The 1,100 m by 640 m fixture spans a few 1 km cells: one batch per part and cell.
assert.equal(batches.length <= 4 * 4 && batches.length >= 4, true);
assert.equal(new Set(batches.map((o) => o.name)).size, 4);
const crownBatch = batches.find((o) => o.name === "Street trees crown");
assert.equal(crownBatch.customDepthMaterial?.isMeshDepthMaterial, true, "leaves keep their swaying shadow caster");
assert.equal(
  batches.every((o) => o.castShadow),
  true,
);
assert.equal(crownBatch.userData.geometryIds.size >= 2, true, "detailed crowns and the distant one");
// Detail follows each tree's own distance.
const tree = treeLod.objects[0];
camera.position.set(tree.x, 3, tree.z);
treeLod.update(camera);
assert.equal(tree.level, 0);
camera.position.set(tree.x + TREE_DETAIL_M[1] + 5, 3, tree.z);
treeLod.update(camera);
assert.equal(tree.level, 1);
assert.equal(
  tree.parts.every((p) => p.batch.getGeometryIdAt(p.id) === p.ids[1]),
  true,
  "every part takes its distant shape",
);
// The wind sways batched leaves and their shadows like instanced ones.
const shader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
crownBatch.material.onBeforeCompile(shader, null);
assert.ok(shader.vertexShader.includes("vec3 treePos = batchingMatrix[3].xyz;"));
setMultiDraw(false);

// Parked cars: one batch per part and cell, hide and restore through the same handles.
const cars = Array.from({ length: 12 }, (_, i) => ({
  id: `parked_${i}`,
  x: i * 30,
  y: -(i % 3) * 9,
  psi: (i % 4) * 0.7,
  color: 0x335577 + i * 4000,
  style: i,
}));
const legacy = buildParkedCars(cars);
assert.equal(legacy.userData.batched, undefined);
setMultiDraw(true);
const parked = buildParkedCars(cars);
setMultiDraw(false);
assert.equal(parked.userData.batched && parked.userData.count === 12, true);
const parkedBatches = parked.children.filter((o) => o.isBatchedMesh);
assert.deepEqual([...new Set(parkedBatches.map((o) => o.name.replace("Parked cars ", "")))].sort(), [
  "chrome",
  "glass",
  "head",
  "paint",
  "plate",
  "rim",
  "tail",
  "tire",
  "trim",
]);
assert.equal(parkedBatches.length, 9, "the fixture fits one cell");
const paintBatch = parkedBatches.find((o) => o.name === "Parked cars paint");
assert.equal(paintBatch.instanceCount, 12);
assert.equal(
  paintBatch.getColorAt(3, new THREE.Color()).getHex() === new THREE.Color(cars[3].color).getHex(),
  true,
  "each car keeps its paint",
);
assert.equal(parkedBatches.filter((o) => o.castShadow).length, 2, "paint and glass cast shadows, as before");
const handle = parked.userData.instances.get(cars[5]);
const carLod = parked.children.find((o) => o.isLOD);
const visibleParts = () => carLod.objects[handle.index].parts.filter((p) => p.batch.getVisibleAt(p.id)).length;
camera.position.set(cars[5].x + 3, 1.5, -cars[5].y);
carLod.update(camera);
assert.equal(visibleParts(), 9);
const tirePart = carLod.objects[handle.index].parts.find((p) => p.batch.name === "Parked cars tire");
assert.equal(tirePart.batch.getGeometryIdAt(tirePart.id), tirePart.ids[0], "spoked wheels up close");
camera.position.set(cars[5].x + 40, 1.5, -cars[5].y);
carLod.update(camera);
assert.equal(tirePart.batch.getGeometryIdAt(tirePart.id), tirePart.ids[1], "plain wheels beyond 16 m");
camera.position.set(cars[5].x + PARKED_DETAIL_M[1] + 50, 1.5, -cars[5].y);
carLod.update(camera);
assert.equal(visibleParts(), 5, "the distant silhouette drops chrome, plates and lamps");
hideParkedCar(handle);
assert.equal(visibleParts(), 0);
camera.position.set(cars[5].x + 3, 1.5, -cars[5].y);
carLod.update(camera);
assert.equal(visibleParts(), 0, "a car that pulled out stays hidden when the camera comes close");
restoreParkedCar(handle);
assert.equal(visibleParts(), 9);
const neighbour = parked.userData.instances.get(cars[6]);
assert.equal(carLod.objects[neighbour.index].hidden, false);
// Same placement as the chunked parked cars.
const pose = new THREE.Matrix4();
paintBatch.getMatrixAt(5, pose);
const position = new THREE.Vector3().setFromMatrixPosition(pose);
assert.deepEqual([position.x, position.y, position.z], [cars[5].x, 0, -cars[5].y]);
// Static chunk meshes: one batch per material and render state; anything else stays put.
const staticGroup = () => {
  const group = new THREE.Group();
  group.name = "Roads";
  const road = new THREE.MeshStandardMaterial(),
    paint = new THREE.MeshStandardMaterial();
  const chunk = (material, x, order = 0) => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(10, 10).translate(x, 0, 0), material);
    mesh.renderOrder = order;
    mesh.matrixAutoUpdate = false;
    mesh.layers.set(1);
    return mesh;
  };
  const moving = new THREE.Mesh(new THREE.BoxGeometry(), road); // updates its own transform
  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(), paint, 3);
  group.add(chunk(road, 0, -30), lamps, chunk(road, 100, -30), chunk(paint, 0, -20), chunk(paint, 50, -20), moving);
  group.add(chunk(road, 200, -10)); // same material, another layer order: its own batch (of one: kept)
  return { group, road, paint, moving, lamps };
};
const off = staticGroup();
assert.equal(batchStaticMeshes(off.group).children.length, 7, "without multi-draw nothing changes");
setMultiDraw(true);
const on = staticGroup();
const sourceGeometry = on.group.children[0].geometry;
let released = 0;
sourceGeometry.addEventListener("dispose", () => released++);
batchStaticMeshes(on.group);
setMultiDraw(false);
const kinds = on.group.children.map((o) =>
  o.isBatchedMesh ? `batch ${o.renderOrder} ${o.instanceCount}` : o.isInstancedMesh ? "InstancedMesh" : o.type,
);
assert.deepEqual(kinds, ["batch -30 2", "InstancedMesh", "batch -20 2", "Mesh", "Mesh"]);
assert.equal(on.group.children[0].layers.mask, 2, "the mirror-skip layer carries over");
assert.equal(on.group.children[0].material === on.road && on.group.children[2].material === on.paint, true);
assert.equal(on.group.children.includes(on.moving) && on.group.children.includes(on.lamps), true);
assert.equal(released, 1, "copied source geometry is released");
assert.equal(on.group.children[0].parent === on.group, true);
// Instanced chunks: street signs collapse to one plate and one post mesh per atlas page, keeping
// every plate's transform and label in order. This needs no multi-draw.
const signMap = {};
const signPlacements = sceneryFor(signMap);
for (let i = 0; i < 60; i++)
  signPlacements.streetSigns.push({
    x: i * 40,
    y: (i % 4) * 300,
    z: 2.4,
    heading: i,
    text: `Street ${i % 9}`,
    width: 2,
    height: 0.4,
  });
const signs = buildStreetSigns(signMap);
const before = signs.children.length;
const plateRows = (root) => {
  const rows = [];
  const m = new THREE.Matrix4();
  for (const o of root.children.filter((c) => c.geometry.getAttribute("signUv"))) {
    const uv = o.geometry.getAttribute("signUv");
    for (let i = 0; i < o.count; i++)
      rows.push(
        `${o
          .getMatrixAt(i, m)
          .elements.map((v) => v.toFixed(4))
          .join(",")}|${uv.getX(i).toFixed(4)},${uv.getY(i).toFixed(4)}`,
      );
  }
  return rows.sort();
};
const plateBefore = plateRows(signs);
mergeInstancedChunks(signs);
assert.equal(before > 4, true, "the fixture spans several chunks");
assert.equal(signs.children.length, 2, "one plate mesh and one post mesh");
assert.equal(
  signs.children.every((o) => o.isInstancedMesh && o.count === 60),
  true,
);
assert.deepEqual(plateRows(signs), plateBefore);
assert.equal(signs.userData.signCount, 60);
console.log("Multi-draw batch checks passed.");
