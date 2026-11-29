// Road furniture in few draws: turn-restriction signs and their hours plates from shared atlas pages
// (one face mesh per page, one post mesh for all), and every regulatory sign's posts and backs merged
// into one mesh each.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { buildRestrictions, ATLAS_W, ATLAS_H_MAX } = await import("../static/js/render/turn-restrictions.js");
const { buildRoads, signFaceAtlas, SIGN_CELL } = await import("../static/js/render/roads.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");

const straight = (id, x0, y0, x1, y1) => {
  const length = Math.hypot(x1 - x0, y1 - y0);
  return {
    id,
    pts: [
      [x0, y0],
      [x1, y1],
    ],
    cum: [0, length],
    length,
    width: 7,
    asphalt: [-3.5, 3.5],
  };
};

// 1. Turn restrictions: one face mesh and one post mesh, whatever the number of signs.
{
  const edges = new Map(["a", "b", "c"].map((id, i) => [id, straight(id, 0, i * 40, 100, i * 40)]));
  const map = { edges };
  const records = [
    { from: "a", kind: "no_left_turn" },
    { from: "a", kind: "no_u_turn" }, // stacked on the same post
    { from: "a", kind: "no_left_turn" }, // a duplicate: drawn once
    { from: "b", kind: "no_right_turn_on_red" },
    { from: "c", kind: "only_straight_on", condition: { start: 420, end: 540, days: [0, 1, 2, 3, 4] } },
  ];
  const group = buildRestrictions(map, records);
  const meshes = group.children.filter((o) => o.isMesh);
  assert.equal(meshes.length, 2, "one face mesh and one post mesh");
  const faces = group.getObjectByName("turn-restriction-faces");
  const posts = group.getObjectByName("turn-restriction-posts");
  assert.equal(group.userData.signs, 5, "four signs and one hours plate");
  assert.equal(group.userData.pages, 1);
  assert.equal(faces.geometry.getAttribute("position").count, 5 * 4, "a quad each");
  assert.equal(faces.material.side, THREE.DoubleSide);
  const atlas = faces.material.map;
  assert.equal(atlas.image.width, ATLAS_W);
  assert.equal(atlas.anisotropy, 8, "filtered like the street-name plates");
  // One shelf holds them all (cells of 128 or 256 texels plus 4 of padding each side), and the page
  // is as tall as its tallest cell, the on-red sign's 180 + 8.
  assert.equal(atlas.image.height, 188, "exactly as tall as its shelves");
  const uv = faces.geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) assert.ok(uv.getX(i) > 0 && uv.getX(i) < 1 && uv.getY(i) > 0 && uv.getY(i) < 1);
  // The first sign stands where the per-sign meshes stood: 0.8 m beyond the asphalt, 2.6 m up,
  // 15 m before the end of its edge, facing the oncoming traffic.
  const p = faces.geometry.getAttribute("position");
  const centre = new THREE.Vector3();
  for (let i = 0; i < 4; i++) centre.add(new THREE.Vector3().fromBufferAttribute(p, i));
  centre.multiplyScalar(1 / 4);
  // (positions are 32-bit floats)
  assert.ok(Math.abs(centre.x - 85 + 0.06) < 1e-4, `x ${centre.x}`);
  assert.ok(Math.abs(centre.y - 2.6) < 1e-4);
  assert.ok(Math.abs(centre.z - 4.3) < 1e-4, `z ${centre.z}`);
  // The second sign on the same approach sits one step higher.
  const second = new THREE.Vector3();
  for (let i = 4; i < 8; i++) second.add(new THREE.Vector3().fromBufferAttribute(p, i));
  assert.ok(Math.abs(second.multiplyScalar(1 / 4).y - 3.9) < 1e-4);
  // Posts: one cylinder per sign, merged.
  assert.equal(
    posts.geometry.getAttribute("position").count,
    4 * new THREE.CylinderGeometry(0.035, 0.035, 1, 6).getAttribute("position").count,
  );
  assert.equal(posts.matrixAutoUpdate, false);
  // Many signs open more pages, each one draw.
  const many = [];
  for (let i = 0; i < 400; i++)
    many.push({
      from: ["a", "b", "c"][i % 3],
      kind: i % 2 ? "no_left_turn" : "no_right_turn",
      condition: { start: i, end: i + 60, days: [i % 7] },
    });
  const big = buildRestrictions(map, many);
  assert.ok(big.userData.pages > 1, `pages: ${big.userData.pages}`);
  const bigFaces = big.children.filter((o) => o.name === "turn-restriction-faces");
  assert.equal(bigFaces.length, big.userData.pages);
  assert.ok(bigFaces.every((mesh) => mesh.material.map.image.height <= ATLAS_H_MAX));
  assert.equal(big.children.filter((o) => o.name === "turn-restriction-posts").length, 1);
  assert.equal(buildRestrictions(map, []).children.length, 0, "no records, nothing drawn");
}

// 2. Regulatory signs share one post mesh and one back mesh for the map.
{
  const signMap = { edges: new Map() };
  const scenery = sceneryFor(signMap);
  scenery.stopSigns.push({ x: 0, y: 0, heading: 0 }, { x: 10, y: 0, heading: 1 });
  scenery.yieldSigns.push({ x: 4, y: 0, heading: 0 });
  scenery.crosswalkSigns.push({ x: 8, y: 2, heading: 0 });
  scenery.zoneSigns.push({ x: 12, y: 2, heading: 0, kind: "school", end: false });
  const { group } = buildRoads(signMap);
  const posts = group.children.filter((o) => o.name === "Sign posts");
  const backs = group.children.filter((o) => o.name === "Sign backs");
  assert.equal(posts.length, 1, "every sign's post in one mesh");
  assert.equal(backs.length, 1, "every sign's back in one mesh");
  const cylinder = new THREE.CylinderGeometry(0.035, 0.035, 1, 8).getAttribute("position").count;
  assert.equal(posts[0].geometry.getAttribute("position").count, 5 * cylinder, "five posts");
  assert.equal(posts[0].material.color.getHex(), 0x9aa0a6);
  assert.equal(backs[0].material.color.getHex(), 0x8d9298);
  // Every printed face in one atlas mesh: stop, yield, crosswalk and the zone kind.
  const faces = group.children.filter((o) => o.name === "Sign faces");
  assert.equal(faces.length, 1);
  for (const name of ["Stop sign faces", "Crosswalk sign faces", "Zone sign faces"])
    assert.equal(group.children.filter((o) => o.name === name).length, 0, name);
  const atlas = faces[0].material.map;
  assert.equal(atlas.image.width, 4 * SIGN_CELL, "four kinds in one row of four cells");
  assert.equal(atlas.image.height, SIGN_CELL);
  assert.equal(faces[0].material.alphaTest, 0.5, "a cut-out, not a sorted transparent");
  assert.equal(faces[0].material.transparent, false);
  assert.equal(faces[0].material.emissiveMap === atlas, true, "the faces still shine back at night");
  const uv = faces[0].geometry.getAttribute("uv");
  const cells = new Set();
  for (let i = 0; i < uv.count; i++) {
    assert.ok(uv.getX(i) > 0 && uv.getX(i) < 1 && uv.getY(i) > 0 && uv.getY(i) < 1);
    cells.add(Math.floor(uv.getX(i) * 4));
  }
  assert.deepEqual([...cells].sort(), [0, 1, 2, 3], "each kind reads its own cell");
  // The atlas's cell rectangles: half a texel inside each cell.
  const one = signFaceAtlas([new THREE.Texture({ width: 256, height: 256 })]);
  assert.equal(one.texture.image.width, SIGN_CELL);
  assert.deepEqual([...one.rects.values()][0], [0.5 / 256, 0.5 / 256, 255.5 / 256, 255.5 / 256]);
  const five = signFaceAtlas([1, 2, 3, 4, 5].map(() => new THREE.Texture({ width: 128, height: 128 })));
  assert.deepEqual([five.texture.image.width, five.texture.image.height], [1024, 512]);
  // No two meshes share a material that could have merged them (posts and backs of different kinds
  // were separate meshes with identical materials).
  const signature = (m) => `${m.type}:${m.color?.getHex()}:${m.roughness}:${m.metalness}:${m.map?.uuid ?? ""}`;
  const plain = group.children.filter((o) => o.isMesh && !o.material.map && o.material.color);
  assert.equal(new Set(plain.map((o) => signature(o.material))).size, plain.length);
}

// 3. Street-name atlas pages: the last page keeps only the rows its labels use, and the plates'
// texture coordinates follow its final height.
{
  const { buildStreetSigns, trimPage } = await import("../static/js/render/signs.js");
  const plateMap = {};
  const plates = sceneryFor(plateMap).streetSigns;
  for (let i = 0; i < 10; i++)
    plates.push({ x: i * 30, y: 0, z: 2.7, heading: 0, text: `Street ${i}`, width: 2, height: 0.4 });
  const root = buildStreetSigns(plateMap);
  const atlas = root.userData.atlas;
  assert.equal(atlas.image.width, 2048);
  assert.equal(atlas.image.height, 2 * 128, "ten labels fill two rows of eight, not sixteen rows");
  const board = root.children.find((o) => o.geometry.getAttribute("signUv"));
  const uv = board.geometry.getAttribute("signUv");
  for (let i = 0; i < board.count; i++) {
    assert.ok(uv.getY(i) > 0 && uv.getY(i) + uv.getW(i) < 1, "inside the trimmed page");
    // (a street board is 46 texels tall, less the half-texel insets)
    assert.ok(Math.abs(uv.getW(i) * atlas.image.height - 45) < 1e-6);
  }
  // A full page stays as it is; a canvas without drawImage keeps the whole page.
  const full = { used: 128, canvas: { width: 2048, height: 2048 } };
  assert.equal(trimPage(full), false);
  const realCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => ({ width: 0, height: 0, getContext: () => ({}) });
  const page = { used: 3, canvas: { width: 2048, height: 2048 }, texture: { image: null } };
  assert.equal(trimPage(page), false);
  assert.equal(page.canvas.height, 2048);
  globalThis.document.createElement = realCreate;
}

console.log("Road furniture batching checks passed.");
