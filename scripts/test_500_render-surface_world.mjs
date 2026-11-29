// Buildings, streets, signs and the skyline on the bundled Kitsilano map and small fixtures:
// facade styles and attributes, rooftop units, awnings, lane-wear attributes, approach lines,
// drains and lids, sign retroreflection, the North Shore backdrop and merged city silhouettes.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(specifier.replace("three/addons/", "examples/jsm/"), vendor).href, context);
    return next(specifier, context);
  },
});
const drawn = [];
globalThis.document = {
  querySelector: () => null,
  createElement() {
    const context = {
      font: "",
      fillText(text) {
        drawn.push(text);
      },
      measureText: (text) => ({ width: String(text).length * 20 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData(_x, _y, w, h) {
        return this.createImageData(w, h);
      },
    };
    for (const name of "fillRect strokeRect roundRect quadraticCurveTo clearRect beginPath moveTo lineTo closePath stroke fill arc save restore translate rotate putImageData".split(
      " ",
    ))
      context[name] = () => {};
    return { getContext: () => context };
  },
};

const THREE = await import("three");
const { MapData } = await import("../static/js/map/mapdata.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");
const B = await import("../static/js/render/buildings.js");
const { buildRoads, laneFrame, laneDashes } = await import("../static/js/render/roads.js");
const { GeoBuilder } = await import("../static/js/render/geo.js");
const { buildStreetSigns } = await import("../static/js/render/signs.js");
const { buildBackdrop, tintBackdrop, farRidge } = await import("../static/js/render/backdrop.js");
const { CITY_STYLES, buildCityIdentity } = await import("../static/js/render/city-identity.js");
const { lighting, updateNightMaterials } = await import("../static/js/render/atmosphere.js");
const { nightLights } = await import("../static/js/render/night-lights.js");
const { LAYER } = await import("../static/js/render/scene.js");

// Run a material's shader hook on the standard shader and return the patched source.
function patched(material) {
  const shader = {
    uniforms: {},
    vertexShader: THREE.ShaderLib.standard.vertexShader,
    fragmentShader: THREE.ShaderLib.standard.fragmentShader,
  };
  material.onBeforeCompile(shader, {});
  return shader;
}

const dir = new URL("../data/maps/", import.meta.url);
const packName = readdirSync(dir).find((name) => /^623b012bc8b5\.v\d+\.pack\.json$/.test(name));
const map = new MapData(JSON.parse(readFileSync(new URL(packName, dir), "utf8")));

// --- facade styles ---
const tally = { house: {}, block: {} };
for (let i = 0; i < 3000; i++) {
  const h = B.facadeStyle("house", i);
  tally.house[h] = (tally.house[h] ?? 0) + 1;
  const b = B.facadeStyle("block", i, i % 2 ? 30 : 10);
  tally.block[b] = (tally.block[b] ?? 0) + 1;
}
assert.deepEqual(Object.keys(tally.house).sort(), ["shakes", "siding", "stucco"]);
assert.deepEqual(Object.keys(tally.block).sort(), ["brick", "curtain", "render"]);
assert.equal(tally.house.siding > tally.house.shakes && tally.house.shakes > tally.house.stucco, true);
const glazed = (tall) =>
  Array.from({ length: 1000 }, (_, i) => B.facadeStyle("block", i, tall ? 30 : 10)).filter((s) => s === "curtain")
    .length;
assert.equal(glazed(true) > 2 * glazed(false), true, "tall blocks are glazed more often");
assert.equal(B.facadeStyle("house", 7), B.facadeStyle("house", 7), "styles are stable per building");

// --- the whole neighbourhood ---
const t0 = performance.now();
const buildings = B.buildBuildings(map);
const buildSeconds = (performance.now() - t0) / 1000;
const { counts } = buildings.userData;
assert.equal(Object.keys(counts.styles).length >= 5, true, `styles in Kitsilano: ${JSON.stringify(counts.styles)}`);
assert.equal(counts.rooftop > 50, true, `rooftop units: ${counts.rooftop}`);
assert.equal(counts.awnings > 10, true, `awnings: ${counts.awnings}`);
const facades = buildings.children.filter((m) => m.geometry.hasAttribute("aFacade"));
assert.equal(facades.length > 0, true);
for (const mesh of facades) {
  const a = mesh.geometry.attributes.aFacade;
  assert.equal(a.count, mesh.geometry.attributes.position.count);
  assert.equal(a.itemSize, 1);
  for (let i = 0; i < a.count; i++) {
    const style = a.getX(i);
    assert.equal(Number.isInteger(style) && style >= 0 && style < 3, true);
  }
}
// three styles per kind share one material and one draw per chunk
const facadeMaterials = new Set(facades.map((m) => m.material));
assert.equal(facadeMaterials.size, 2, "one facade material per kind");
// (houses, blocks, roofs, flat roofs, details and hedges, and since the second thousand the glow of
// porch lamps and shop signs, solar panels and aircraft beacons; the styles add none)
assert.equal(new Set(buildings.children.map((m) => m.material)).size <= 9, true, "styles add no materials");
// every style appears in the facade attribute of some chunk
const used = new Set();
for (const mesh of facades) for (const v of mesh.geometry.attributes.aFacade.array) used.add(v);
assert.deepEqual([...used].sort(), [0, 1, 2]);

// the facade shader patches every chunk it relies on
for (const mesh of facades.slice(0, 1)) {
  const { fragmentShader, vertexShader, uniforms } = patched(mesh.material);
  for (const gone of ["#include <map_fragment>", "#include <normal_fragment_maps>", "#include <roughnessmap_fragment>"])
    assert.equal(fragmentShader.includes(gone), false, `facade replaces ${gone}`);
  for (const added of ["facadeAtlas", "roomColor", "textureGrad", "uNight", "inUse", "wallPlane", "roomAverage"])
    assert.equal(fragmentShader.includes(added), true, `facade shader has ${added}`);
  assert.equal(vertexShader.includes("vFacade = aFacade"), true);
  assert.equal(uniforms.nightLamps, nightLights.nightLamps);
  assert.equal(uniforms.nightEgoBeam, nightLights.nightEgoBeam);
  assert.match(fragmentShader, /#define FACADE_SPOTLIGHTS/);
  assert.match(fragmentShader, /if \( i == nightEgoBeam \) continue/);
  assert.equal(uniforms.uNight, lighting.night);
  assert.equal(uniforms.uTime, lighting.time);
  assert.equal(mesh.material.normalMap?.isDataTexture, true, "facades carry a normal map");
}
// roofs carry their surface maps
const roofMats = buildings.children.map((m) => m.material).filter((m) => m.userData.surface === "roof" && m.map);
assert.equal(roofMats.length >= 2 && roofMats.every((m) => m.normalMap && m.roughnessMap && m.aoMap), true);

// rooftop units stand inside their footprints and clear of each other
const shapes = buildingShapes(map).filter((s) => !s.pitched);
let checked = 0;
for (const s of shapes.slice(0, 400)) {
  const units = B.rooftopUnits(s.pts, s.i, s.h);
  for (const [k, u] of units.entries()) {
    checked++;
    assert.equal([u.x, u.y, u.hl, u.hw, u.tall].every(Number.isFinite), true);
    for (const o of units.slice(k + 1))
      assert.equal(Math.abs(o.u - u.u) > o.hl + u.hl || Math.abs(o.v - u.v) > o.hw + u.hw, true, "units overlap");
  }
  assert.deepEqual(B.rooftopUnits(s.pts, s.i, s.h), units, "rooftops are deterministic");
}
assert.equal(checked > 20, true);
assert.deepEqual(
  B.rooftopUnits(
    [
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ],
    1,
    10,
  ),
  [],
  "tiny roofs stay bare",
);

// awnings sit over the shop bays: their centres fall every 3 m in the wall's texture coordinate
let awnings = 0;
for (const s of buildingShapes(map).filter((x) => x.kind === "block")) {
  for (const a of B.shopAwnings(map, s.pts, s.i)) {
    awnings++;
    const u = a.x * a.ux + a.y * a.uy;
    const phase = (((u - 1.5) % 3) + 3) % 3;
    assert.equal(Math.min(phase, 3 - phase) < 1e-6, true, `awning off its bay (${phase})`);
    const near = map.nearestLane(a.x + a.nx * 6, a.y + a.ny * 6, null, 60); // (the wall was tested at its midpoint)
    assert.equal(!!near, true, "awnings face a street");
  }
}
assert.equal(awnings, counts.awnings);
assert.deepEqual(B.shopAwnings({}, shapes[0].pts, 1), [], "no street data, no awnings");

// --- streets ---
assert.deepEqual(laneFrame({ oneway: true, lanes: 2, lane_width: 3, lane_offsets: [-1.5, 1.5] }), {
  base: -3,
  width: 3,
  left: 0,
  right: 2,
});
assert.deepEqual(laneFrame({ oneway: false, lanes: 1, lane_width: 3.2, lane_offsets: [1.6] }, { lanes: 2 }), {
  base: 0,
  width: 3.2,
  left: 2,
  right: 1,
});
assert.deepEqual(laneFrame({ oneway: false, lanes: NaN, lane_width: -1 }).width, 3.3, "corrupt lanes fall back");

const roads = buildRoads(map);
const asphalt = roads.group.children.filter((m) => m.renderOrder === LAYER.asphalt);
for (const mesh of asphalt) {
  const lane = mesh.geometry.attributes.aLane,
    curb = mesh.geometry.attributes.aCurb;
  assert.equal(lane.count === mesh.geometry.attributes.position.count && curb.count === lane.count, true);
  assert.equal(lane.array.every(Number.isFinite) && curb.array.every(Number.isFinite), true);
}
// a two-way street's lanes count out from its centreline; its curbs lie beyond them
const twoWay = [...map.edges.values()].find((e) => !e.oneway && e.lanes === 1);
const frame = laneFrame(twoWay, { lanes: 1 });
assert.equal(frame.base, 0);
assert.equal((twoWay.asphalt[1] + 0.3 - frame.base) / frame.width > frame.right, true);
const wear = patched(asphalt[0].material).fragmentShader;
for (const added of ["wheelPath", "crackSeal", "gutterGrime", "macroMap", "uSnow", "tReflect"])
  assert.equal(wear.includes(added), true, `asphalt shader has ${added}`);
assert.equal(asphalt[0].material.normalMap?.isDataTexture && asphalt[0].material.roughnessMap?.isDataTexture, true);
const patches = roads.group.children.filter((m) => m.renderOrder === LAYER.patch);
assert.equal(patches.length > 0, true, "older streets have patched cuts");
assert.equal(patched(patches[0].material).fragmentShader.includes("wheelPath"), false);
const white = roads.group.children.find(
  (m) => m.renderOrder === LAYER.marking && m.material.color?.getHex() === 0xe6e6df,
);
assert.equal(patched(white.material).fragmentShader.includes("paintWear"), true, "lane paint wears");
const covers = roads.group.children.filter((m) => m.material?.map && m.renderOrder === LAYER.marking);
assert.equal(covers.length > 0, true, "drains and manhole lids are drawn");
const coverTris = covers.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0);
assert.equal(coverTris > 400, true, `cover triangles: ${coverTris}`);
// lids keep clear of mid-block crosswalks (the cover layer only holds drains and lids)
const curbFaces = roads.group.children.filter((m) => m.material?.userData.surface === "curb" && m.renderOrder === 0);
assert.equal(
  curbFaces.every((m) => m.material.normalMap && m.material.map),
  true,
  "curb faces are textured",
);

// solid lane lines in the last 30 m before a signal
const edge = {
  id: "e",
  lanes: 2,
  lane_offsets: [1.6, 4.8],
  pts: [
    [0, 0],
    [100, 0],
  ],
  cum: [0, 100],
};
const dashed = new GeoBuilder();
laneDashes(dashed, edge, 0, 100);
const solid = new GeoBuilder();
laneDashes(solid, { ...edge, control: { type: "signal", s_line: 100 } }, 0, 100);
const xs = (b) => {
  const out = [];
  for (let i = 0; i < b.pos.length; i += 3) out.push(b.pos[i]);
  return out;
};
assert.equal(Math.max(...xs(dashed)) < 100, true);
assert.equal(Math.max(...xs(solid)), 100, "the approach line reaches the stop line");
assert.equal(Math.min(...xs(solid).filter((x) => x > 69)) <= 70.0001, true, "it starts 30 m out");
assert.equal(xs(solid).filter((x) => x > 70 && x < 100).length, 0, "and runs unbroken");

// stop signs read ARRÊT in Québec
assert.equal(CITY_STYLES.montreal.stopText, "ARRÊT");
assert.equal(CITY_STYLES.quebec_city.stopText, "ARRÊT");
assert.equal(CITY_STYLES.toronto.stopText, undefined);
const signMap = { edges: new Map() };
sceneryFor(signMap).stopSigns.push({ x: 0, y: 0, heading: 0 });
sceneryFor(signMap).yieldSigns.push({ x: 4, y: 0, heading: 0 });
drawn.length = 0;
const quebec = buildRoads(signMap, { stopText: "ARRÊT" });
assert.equal(drawn.includes("ARRÊT") && !drawn.includes("STOP"), true);
// sign faces shine back at night
lighting.night.value = 0;
updateNightMaterials();
// (sign faces glow at 0.05 by day; lamp heads have their own levels)
const faces = quebec.group.children.filter((m) => m.material?.emissiveIntensity === 0.05);
// (the stop and yield faces print from one shared atlas mesh since the second-thousand batch)
assert.equal(faces.length >= 1 && faces.some((m) => m.name === "Sign faces"), true, "the shared sign faces");
const day = faces.map((m) => m.material.emissiveIntensity);
lighting.night.value = 1;
updateNightMaterials();
assert.equal(
  faces.every((m, i) => m.material.emissiveIntensity > 5 * day[i]),
  true,
);
lighting.night.value = 0;
updateNightMaterials();

// street-name plates: damaged placements are left out, posts reach the plate tops
const plateMap = {};
const plates = sceneryFor(plateMap).streetSigns;
plates.push({ x: 0, y: 0, z: 2.7, heading: 0, text: "W 4th Ave", width: 2.2, height: 0.42 });
plates.push({ x: NaN, y: 0, z: 2.7, heading: 0, text: "Broken", width: 2.2, height: 0.42 });
plates.push({ x: 1, y: 0, z: 2.7, heading: 0, text: "", width: 2.2, height: 0.42 });
plates.push({ x: 2, y: 0, z: 2.3, heading: 0, text: "50", speed: true, width: 0.65, height: 0.85 });
const signs = buildStreetSigns(plateMap);
assert.equal(signs.userData.signCount, 2);
const posts = signs.children.find((m) => !m.geometry.hasAttribute("signUv"));
const m4 = new THREE.Matrix4();
posts.getMatrixAt(1, m4);
const scale = new THREE.Vector3().setFromMatrixScale(m4);
assert.equal(Math.abs(scale.y - (2.3 + 0.85 * 0.4)) < 1e-6, true);
const plateMesh = signs.children.find((m) => m.geometry.hasAttribute("signUv"));
assert.equal(patched(plateMesh.material).fragmentShader.includes("totalEmissiveRadiance *= diffuseColor.rgb"), true);
lighting.night.value = 1;
updateNightMaterials();
assert.equal(plateMesh.material.emissiveIntensity, 0.4);
lighting.night.value = 0;
updateNightMaterials();
assert.equal(plateMesh.material.emissiveIntensity, 0);

// --- the North Shore backdrop ---
const backdrop = buildBackdrop(new THREE.Vector3(0, 0, 0));
const layer = backdrop.geometry.attributes.ridgeLayer;
assert.equal(layer.count, backdrop.geometry.attributes.position.count);
assert.equal(layer.getX(0), 1, "the far range draws first");
assert.equal(layer.getX(layer.count - 1), 0);
const pos = backdrop.geometry.attributes.position;
const radius = (i) => Math.hypot(pos.getX(i), pos.getZ(i));
assert.equal(radius(0) > radius(layer.count - 1) + 1000, true);
for (let az = -70; az <= 65; az += 5) assert.equal(Number.isFinite(farRidge(az)) && farRidge(az) >= 0, true);
tintBackdrop(backdrop, {
  fogColor: new THREE.Color(0.5, 0.5, 0.6),
  day: 0.3,
  night: 0.7,
  weather: "dry",
  sky: { glow: new THREE.Color(1, 0.5, 0.2) },
  sunGlow: 0.5,
});
const uni = backdrop.material.uniforms;
assert.equal(uni.night.value, 0.7);
assert.equal(Math.abs(uni.glow.value.r - 0.5) < 1e-9 && Math.abs(uni.glow.value.b - 0.1) < 1e-9, true);
tintBackdrop(backdrop, { fogColor: new THREE.Color(), day: 1, night: NaN, weather: "dry" });
assert.equal(uni.night.value, 0, "a missing night level reads as day");

// --- city silhouettes ---
for (const [id, style] of Object.entries(CITY_STYLES).filter(([, s]) => s.skyline)) {
  const group = buildCityIdentity({ extent: [-500, -400, 500, 400] }, id);
  assert.equal(group.userData.parts >= 14, true, `${id} parts`);
  assert.equal(group.children.length <= 8, true, `${style.city} merges its parts into a few draws`);
  assert.equal(
    group.children.every((m) => m.geometry.attributes.position.array.every(Number.isFinite)),
    true,
  );
  assert.equal(new Set(group.children.map((m) => m.material)).size, group.children.length);
  const towers = group.children.filter((m) => m.material.emissiveMap);
  assert.equal(towers.length, 1, `${id}: one lit-window material`);
  lighting.night.value = 1;
  updateNightMaterials();
  assert.equal(towers[0].material.emissiveIntensity, 0.9);
  lighting.night.value = 0;
  updateNightMaterials();
  assert.equal(towers[0].material.emissiveIntensity, 0);
}
assert.equal(buildCityIdentity({ extent: [NaN, 0, 1, 1] }, "toronto").children.length, 0);
assert.equal(buildCityIdentity({}, "toronto").children.length, 0);
console.log(`Buildings, streets, signs and skylines passed (buildings built in ${buildSeconds.toFixed(2)} s).`);
