// Parks, gardens, water and street furniture (render/parks.js, water.js, furniture.js) on the
// bundled Kitsilano and Saskatoon maps and small fixtures.
import assert from "node:assert/strict";
import { KITSILANO, SASKATOON, THREE, loadMap, meshes, patched } from "./k2_render_world_env.mjs";

const {
  buildParks,
  parkAreas,
  parkPaths,
  parkFurniture,
  pathLamps,
  inPark,
  PARK_LAYER,
  PATH_LAMP_M,
  lawnMaterial,
  gardenMaterial,
} = await import("../static/js/render/parks.js");
const { waterBodies, joinBanks, inWater, waterGeometry, waterMaterial } = await import("../static/js/render/water.js");
const { buildStreetFurniture, streetFurniture, wireSpans, POLE_H } = await import("../static/js/render/furniture.js");
const { buildSurroundings } = await import("../static/js/render/surroundings.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { waterRippleHeight } = await import("../static/js/render/textures.js");

const kits = loadMap(KITSILANO);
const saskatoon = loadMap(SASKATOON);

// --- park areas and the ground order ---
const kitsParks = parkAreas(kits);
assert.equal(kitsParks.length, 4, "Kitsilano's four mapped parks are lawns");
assert.ok(kitsParks.every((p) => p.kind === "lawn" && p.area > 1000));
assert.ok(PARK_LAYER.lawn > LAYER.grass && PARK_LAYER.lawn < PARK_LAYER.garden);
assert.ok(PARK_LAYER.garden < PARK_LAYER.shore && PARK_LAYER.shore < PARK_LAYER.water);
assert.ok(PARK_LAYER.water < PARK_LAYER.path && PARK_LAYER.path < LAYER.sidewalk, "parks lie under every street layer");
const connaught = kitsParks.find((p) => p.id === "w23198539");
assert.ok(inPark(connaught, 0, -320) && !inPark(connaught, 0, 0));

const kitsGroup = buildParks(kits);
const byName = Object.fromEntries(meshes(kitsGroup).map((m) => [m.name, m]));
assert.ok(byName["Park lawns"], "the lawns draw");
assert.equal(byName["Park lawns"].renderOrder, PARK_LAYER.lawn);
assert.equal(byName["Park lawns"].material.depthWrite, false, "only the base grass writes depth");
assert.equal(byName["Park lawns"].castShadow, false);
assert.ok(meshes(kitsGroup).length <= 7, "the whole layer is at most seven draws");
assert.equal(byName["Mapped water"], undefined, "Kitsilano has no mapped water");
// stripes on the lawn, none on the fringe band painted over its edge
const stripe = byName["Park lawns"].geometry.getAttribute("aStripe");
let striped = 0,
  fringe = 0;
for (let i = 0; i < stripe.count; i++) stripe.getW(i) > 0 ? striped++ : fringe++;
assert.ok(striped > 0 && fringe > 0, `striped ${striped}, fringe ${fringe}`);
const colors = byName["Park lawns"].geometry.getAttribute("color");
assert.ok(colors.getY(stripe.count - 1) < 1, "the fringe is darker than the lawn");

// --- paths and benches ---
const paths = parkPaths(kits);
assert.ok(paths.length >= 3, `paths across the larger parks: ${paths.length}`);
const circles = sceneryFor(kits).circles;
for (const p of paths) {
  const [a, b] = p.pts;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  assert.ok(len >= 15);
  for (let s = 0; s <= len; s += 2) {
    const x = a[0] + p.ux * s,
      y = a[1] + p.uy * s;
    assert.ok(
      kitsParks.some((k) => inPark(k, x, y)),
      "a path stays inside its park",
    );
    assert.ok(
      !circles.some((c) => Math.hypot(c.x - x, c.y - y) < c.radius + 0.9),
      "a path keeps clear of trunks and posts",
    );
  }
}
const furniture = parkFurniture(kits, paths);
const benches = furniture.filter((f) => f.kind === "bench");
assert.ok(benches.length >= 4, `benches: ${benches.length}`);
assert.ok(furniture.some((f) => f.kind === "bin"));
for (const f of furniture)
  assert.ok(
    !circles.some((c) => Math.hypot(c.x - f.x, c.y - f.y) < c.radius + 1),
    "benches and bins stand clear of trees",
  );
assert.equal(kitsGroup.userData.counts.benches, benches.length);
// deterministic
assert.deepEqual(
  parkFurniture(kits).map((f) => [f.kind, f.x.toFixed(3), f.y.toFixed(3)]),
  furniture.map((f) => [f.kind, f.x.toFixed(3), f.y.toFixed(3)]),
);

// lanterns along the paths, about one every PATH_LAMP_M, glowing only after dark
const lamps = pathLamps(kits, paths);
const pathLength = paths.reduce((n, p) => n + Math.hypot(p.pts[1][0] - p.pts[0][0], p.pts[1][1] - p.pts[0][1]), 0);
assert.ok(
  lamps.length >= (pathLength / PATH_LAMP_M) * 0.6,
  `lanterns: ${lamps.length} along ${pathLength.toFixed(0)} m`,
);
const lanterns = byName["Park lanterns"];
assert.ok(lanterns && lanterns.material.emissiveIntensity === 0, "unlit by day");
assert.equal(kitsGroup.userData.counts.lamps, lamps.length);
// the trodden grass either side of each path is on the lawn, unstriped
const worn = colors.getX(stripe.count - 1);
assert.ok(worn > colors.getZ(stripe.count - 1), "trodden grass is pale and yellowed");

// --- shader hooks ---
const lawn = patched(lawnMaterial());
assert.match(lawn.fragmentShader, /vStripe\.w > 0\.0/);
assert.match(lawn.fragmentShader, /cameraPosition - vLawnW/, "the sheen depends on where the camera looks from");
assert.match(lawn.vertexShader, /attribute vec4 aStripe/);
const garden = patched(gardenMaterial());
assert.match(garden.fragmentShader, /bedHash/);

// --- water ---
const bodies = waterBodies(saskatoon);
assert.equal(bodies.length, 1, "the South Saskatchewan River, joined from its two banks");
// the river crosses the map from south-west to north-east: its middle is water, the corners are not
// mid-river: halfway from the middle of one bank to the nearest point of the other
const [bankA, bankB] = saskatoon.parks.find((a) => a.kind === "water").rings;
const onA = bankA[bankA.length >> 1];
const onB = bankB.reduce((best, p) =>
  Math.hypot(p[0] - onA[0], p[1] - onA[1]) < Math.hypot(best[0] - onA[0], best[1] - onA[1]) ? p : best,
);
assert.ok(inWater(bodies, (onA[0] + onB[0]) / 2, (onA[1] + onB[1]) / 2), "mid-river is water");
assert.ok(!inWater(bodies, -700, 700) && !inWater(bodies, 700, -700));
assert.equal(
  joinBanks(
    [
      [0, 0],
      [100, 0],
      [200, 0],
    ],
    [
      [0, 50],
      [100, 50],
      [200, 50],
    ],
  ).length,
  6,
);
// the joins are the short way across: no crossing diagonal
const joined = joinBanks(
  [
    [0, 0],
    [50, 0],
    [100, 0],
  ],
  [
    [0, 60],
    [50, 60],
    [100, 60],
  ],
);
assert.deepEqual(joined.at(-1), [0, 60], "the second bank is reversed so the outline runs round");
assert.equal(
  joinBanks(
    [
      [0, 0],
      [1, 0],
    ],
    [
      [0, 0.1],
      [1, 0.1],
    ],
  ),
  null,
  "a sliver is no river",
);
const wgeo = waterGeometry(bodies);
const shore = wgeo.getAttribute("aShore");
let deep = 0,
  shallow = 0;
for (let i = 0; i < shore.count; i++) shore.getX(i) >= 1 ? deep++ : shore.getX(i) <= 0.01 && shallow++;
assert.ok(deep > 0 && shallow > 0, `open water ${deep} and shore ${shallow} vertices`);
assert.ok(shore.count < 60000, `the river stays cheap: ${shore.count} vertices`);
const n = wgeo.getAttribute("normal");
assert.equal(n.getY(0), 1);
// every triangle faces up in Three's axes
const pos = wgeo.getAttribute("position");
for (let i = 0; i < pos.count; i += 3) {
  const ax = pos.getX(i),
    az = pos.getZ(i),
    bx = pos.getX(i + 1),
    bz = pos.getZ(i + 1),
    cx = pos.getX(i + 2),
    cz = pos.getZ(i + 2);
  const y = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
  // (relative to the triangle's size: positions are 32-bit, and slivers are left out)
  const scale = Math.hypot(bx - ax, bz - az) * Math.hypot(cx - ax, cz - az);
  assert.ok(y >= -1e-4 * scale, "water triangles face up");
  assert.ok(Math.abs(y) >= 1e-4 * scale, "no sliver triangles");
}
const water = patched(waterMaterial());
assert.match(water.fragmentShader, /waterRipples/);
assert.match(water.fragmentShader, /waterTime/, "the ripples move");
assert.match(water.fragmentShader, /mix\( roughnessFactor, 0\.22, waterWet \)/, "rain roughens the water");
assert.match(water.vertexShader, /attribute float aShore/);
assert.ok(
  !water.fragmentShader.includes("#include <normal_fragment_maps>"),
  "the ripple normal replaces the map chunk",
);
const ripples = waterRippleHeight(64);
assert.ok(ripples.every(Number.isFinite));
assert.ok(Math.max(...ripples) - Math.min(...ripples) > 0.01);
const saskParks = buildParks(saskatoon);
const river = meshes(saskParks).find((m) => m.name === "Mapped water");
assert.ok(river && river.renderOrder === LAYER.water);
assert.ok(meshes(saskParks).some((m) => m.name === "Shores"));
// the filler city around Saskatoon keeps out of the river beyond the map's edge
const sasSurroundings = buildSurroundings(saskatoon);
const m4 = new THREE.Matrix4(),
  v = new THREE.Vector3();
let wet = 0,
  fillers = 0;
for (const chunk of sasSurroundings.children.filter((o) => o.name === "Surrounding buildings"))
  for (let i = 0; i < chunk.count; i++, fillers++) {
    chunk.getMatrixAt(i, m4);
    v.setFromMatrixPosition(m4);
    if (inWater(bodies, v.x, -v.z)) wet++;
  }
assert.ok(fillers > 100, `filler houses: ${fillers}`);
assert.equal(wet, 0, "no filler house stands in the river");
// whitecaps only on the open sea
assert.ok(!water.fragmentShader.includes("#define WATER_WHITECAPS"));
assert.match(patched(waterMaterial({ whitecaps: true })).fragmentShader, /#define WATER_WHITECAPS/);
// gravel paths hold puddles in rain
const pathMesh = byName["Park paths"];
assert.match(patched(pathMesh.material).fragmentShader, /pathPuddle = pathWet/);
// the Vancouver sea uses the moving water
const kitsSurroundings = buildSurroundings(kits);
const sea = kitsSurroundings.children.find((o) => o.name === "Sea");
assert.ok(sea?.material.userData.water, "the sea is the shared water material");
const seaShore = sea.geometry.getAttribute("aShore");
let shallowSea = 0;
for (let i = 0; i < seaShore.count; i++) if (seaShore.getX(i) < 0.5) shallowSea++;
assert.ok(
  shallowSea > 0 && shallowSea < seaShore.count / 2,
  `English Bay shallows: ${shallowSea} of ${seaShore.count}`,
);
assert.match(patched(sea.material).fragmentShader, /#define WATER_WHITECAPS/, "whitecaps on the sea in rain");

// --- street furniture ---
const items = streetFurniture(kits);
const count = (kind) => items.filter((i) => i.kind === kind).length;
for (const kind of ["hydrant", "pole", "mailbox", "bin", "paystation", "bikerack", "planter", "newsboxes"])
  assert.ok(count(kind) > 0, `${kind}: ${count(kind)}`);
assert.ok(count("hydrant") > 100 && count("pole") > 200, `hydrants ${count("hydrant")}, poles ${count("pole")}`);
// clear of trees, posts and driveways, and of each other
for (const it of items) {
  assert.ok(
    !circles.some((c) => Math.hypot(c.x - it.x, c.y - it.y) < c.radius + 0.5),
    `${it.kind} clear of solid scenery`,
  );
  assert.ok((kits.roadDistance(it.x, it.y)?.distance ?? 9) >= 0.6, `${it.kind} off the road`);
}
for (const d of kits.driveways) assert.ok(!items.some((it) => Math.hypot(it.x - d.x, it.y - d.y) < 3));
for (let i = 0; i < items.length; i++)
  for (let j = i + 1; j < items.length; j++)
    if (Math.abs(items[i].x - items[j].x) < 1)
      assert.ok(Math.hypot(items[i].x - items[j].x, items[i].y - items[j].y) > 0.5);
const spans = wireSpans(items);
assert.ok(spans.length > count("pole") * 0.5, `wire spans ${spans.length}`);
assert.ok(spans.every((s) => s.len <= 60 && s.a.run === s.b.run));
const furnitureGroup = buildStreetFurniture(kits);
const wires = meshes(furnitureGroup).find((m) => m.name === "Overhead wires");
assert.ok(wires?.isLineSegments, "the wires are one set of lines");
const wy = wires.geometry.getAttribute("position");
let low = Infinity,
  high = -Infinity;
for (let i = 0; i < wy.count; i++) {
  low = Math.min(low, wy.getY(i));
  high = Math.max(high, wy.getY(i));
}
assert.ok(high <= POLE_H && low > POLE_H - 4, `the wires sag between ${low.toFixed(2)} and ${high.toFixed(2)} m`);
// the wires fade out with distance instead of webbing the far sky
const wireShader = patched(wires.material, "basic");
assert.match(wireShader.fragmentShader, /diffuseColor\.a \*= 1\.0 - smoothstep\( 45\.0, 140\.0, vWireDist \)/);
assert.match(wireShader.vertexShader, /vWireDist = length\( mvPosition\.xyz \)/);
assert.ok(wires.material.transparent && !wires.material.depthWrite);
const solids = meshes(furnitureGroup).filter((m) => m.name === "Street furniture");
assert.ok(solids.length > 1 && new Set(solids.map((m) => m.material)).size === 1, "one material for every chunk");
assert.ok(solids.every((m) => m.castShadow && !m.matrixAutoUpdate));
assert.deepEqual(
  streetFurniture(kits).map((i) => i.key),
  items.map((i) => i.key),
  "placement is deterministic",
);
// nothing in the driving geometry changed
assert.equal(sceneryFor(kits).circles, circles);
assert.equal(streetFurniture({ edges: new Map() }).length, 0);
console.log(
  `parks ok: ${kitsParks.length} parks, ${paths.length} paths, ${benches.length} benches; ${count("hydrant")} hydrants, ${count("pole")} poles, ${spans.length} spans`,
);
