// Road, sidewalk, building, rail and bridge looks (render/roads.js, buildings.js, rail.js,
// bridges.js) on the bundled Kitsilano and Saskatoon maps.
import assert from "node:assert/strict";
import { KITSILANO, SASKATOON, THREE, loadMap, meshes, patched } from "./k2_render_world_env.mjs";

const { buildRoads, streetAge, CURB_RAMP_M, LETDOWN_M } = await import("../static/js/render/roads.js");
const B = await import("../static/js/render/buildings.js");
const { buildBridges, bridgeSpans, PARAPET_H } = await import("../static/js/render/bridges.js");
const { buildRail } = await import("../static/js/render/rail.js");
const { LAYER } = await import("../static/js/render/scene.js");
const { snowable } = await import("../static/js/render/weather.js");
const { buildingShapes } = await import("../static/js/map/building-scenery.js");

const kits = loadMap(KITSILANO);
const saskatoon = loadMap(SASKATOON);

// --- the asphalt ---
const roads = buildRoads(kits);
const asphalt = roads.group.children.filter((m) => m.renderOrder === LAYER.asphalt);
const age = asphalt[0].geometry.getAttribute("aAge");
assert.ok(age && age.count === asphalt[0].geometry.getAttribute("position").count, "every asphalt vertex has an age");
const ages = new Set();
for (const m of asphalt) {
  const a = m.geometry.getAttribute("aAge");
  for (let i = 0; i < a.count; i += 37) ages.add(a.getX(i).toFixed(2));
}
assert.ok(ages.size > 20, `streets differ in age: ${ages.size}`);
const edges = [...kits.edges.values()];
const mean = (list) => list.reduce((s, e) => s + streetAge(e), 0) / list.length;
const arterials = edges.filter((e) => /^(primary|secondary|tertiary)/.test(e.cls)),
  side = edges.filter((e) => e.cls === "residential");
assert.ok(mean(arterials) < mean(side), "arterials are resurfaced more often");
assert.ok(edges.every((e) => streetAge(e) >= 0 && streetAge(e) <= 1));
const road = patched(asphalt[0].material);
for (const added of ["gutterPan", "oilDrip", "vAge", "ponding", "roadWet", "SNOW_TRACK", "roadSnowTrack"])
  assert.ok(road.fragmentShader.includes(added), `asphalt shader has ${added}`);
// the snow track hook sits in the snow cover, after the drifts are worked out
const drift = road.fragmentShader.indexOf("snowCover = clamp(uSnow");
const track = road.fragmentShader.indexOf("snowCover * SNOW_TRACK");
assert.ok(drift > 0 && track > drift, "traffic wears tracks into the drifted snow");
assert.ok(road.fragmentShader.indexOf("#define SNOW_TRACK") < track);
// (a surface without the hook keeps its snow as it was)
const plain = patched(snowable(new THREE.MeshStandardMaterial(), "grass"));
assert.ok(plain.fragmentShader.includes("#ifdef SNOW_TRACK") && !plain.fragmentShader.includes("#define SNOW_TRACK"));

// --- the sidewalks ---
const walks = roads.group.children.filter((m) => m.renderOrder === LAYER.sidewalk);
const walk = walks[0].geometry.getAttribute("aWalk");
let near = 0,
  far = 0;
for (let i = 0; i < walk.count; i++) walk.getX(i) < 0.01 ? near++ : walk.getX(i) > 0.99 && far++;
assert.ok(near > 0 && near === far, "each sidewalk runs 0 to 1 across");
const sidewalk = patched(walks[0].material).fragmentShader;
for (const added of ["slab", "stain", "walkPuddle", "roadSnowTrack", "tReflect", "uSnow"])
  assert.ok(sidewalk.includes(added), `sidewalk shader has ${added}`);

// --- tactile plates at signal crosswalks ---
const tactile = roads.group.children.filter(
  (m) => m.renderOrder === LAYER.marking && m.material.map?.image && m.material.roughness === 0.5,
);
assert.ok(tactile.length > 0, "tactile plates are drawn");
const plates = tactile.reduce((n, m) => n + m.geometry.getAttribute("position").count / 6, 0);
const signals = edges.filter((e) => e.control?.type === "signal" && e.control.s_line + 4.2 < e.cum.at(-1)).length;
const midBlock = kits.crosswalks.filter((c) => kits.edges.has(c.edge)).length;
assert.equal(plates, (signals + midBlock) * 2, "a plate at both kerbs of every signal and mid-block crosswalk");

// --- curb ramps and driveway letdowns: no raised kerb face where people cross or cars turn in ---
const faces = roads.group.children.filter((m) => m.material?.userData.surface === "curb" && m.renderOrder === 0);
const facePoints = [];
for (const m of faces) {
  const p = m.geometry.getAttribute("position"),
    n = m.geometry.getAttribute("normal");
  for (let i = 0; i < p.count; i += 6) if (Math.abs(n.getY(i)) < 0.5) facePoints.push([p.getX(i), -p.getZ(i)]);
}
assert.ok(facePoints.length > 1000, `kerb face quads: ${facePoints.length}`);
const { pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const nearFace = (x, y, r) => facePoints.some(([fx, fy]) => Math.hypot(fx - x, fy - y) < r);
// the kerb line beside an edge at station s, on the right (side 1) or the left (-1)
const kerbAt = (e, s, side) => {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const lat = side > 0 ? e.asphalt[1] + 0.3 : e.asphalt[0] - 0.3;
  return [p[0] + Math.sin(h) * lat, p[1] - Math.cos(h) * lat];
};
let ramps = 0;
for (const c of kits.crosswalks) {
  const e = kits.edges.get(c.edge);
  if (e && !nearFace(...kerbAt(e, c.s, 1), CURB_RAMP_M - 1.2) && !nearFace(...kerbAt(e, c.s, -1), CURB_RAMP_M - 1.2))
    ramps++;
}
assert.ok(ramps >= kits.crosswalks.length * 0.8, `ramps at ${ramps} of ${kits.crosswalks.length} crosswalks`);
let letdowns = 0;
for (const d of kits.driveways) {
  const e = kits.edges.get(d.edge);
  const s = (Math.max(0, Math.min(e.length, d.s)) * e.cum.at(-1)) / e.length;
  if (!nearFace(...kerbAt(e, s, d.side === "left" ? -1 : 1), LETDOWN_M - 1.4)) letdowns++;
}
assert.ok(letdowns >= kits.driveways.length * 0.8, `letdowns at ${letdowns} of ${kits.driveways.length} driveways`);

// --- buildings ---
const buildings = B.buildBuildings(kits);
const counts = buildings.userData.counts;
assert.ok(counts.balconies > 50, `balconies: ${counts.balconies}`);
assert.ok(counts.signs === counts.awnings && counts.signs > 0, `fascia signs: ${counts.signs}`);
assert.ok(counts.solar > 10, `solar roofs: ${counts.solar}`);
assert.ok(counts.lobbies > 10, `lit lobbies: ${counts.lobbies}`);
// a lobby door lines up with a bay of the facade texture
for (const { pts, kind } of buildingShapes(kits).slice(0, 400)) {
  if (kind !== "block") continue;
  const door = B.lobbyDoor(kits, pts);
  if (!door) continue;
  const wall = B.streetWalls(kits, pts).find((w) => w.tx === door.ux && w.ty === door.uy);
  const u = wall.u0 + (door.x - wall.p[0]) * wall.tx + (door.y - wall.p[1]) * wall.ty;
  const off = (((u - 1.5) % 3) + 3) % 3;
  assert.ok(
    off < 1e-6 || off > 3 - 1e-6 || Math.abs(u - wall.u0 - 1.5) < 1e-6 || Math.abs(wall.u0 + wall.l - 1.5 - u) < 1e-6,
  );
}
// antennas stand on about one house ridge in eight
let antennas = 0;
for (let k = 0; k < 1000; k++)
  if ((await import("../static/js/render/geo.js")).hash01(k, 150) < B.ANTENNA_SHARE) antennas++;
assert.ok(antennas > 80 && antennas < 170);
assert.ok(new Set(buildings.children.map((m) => m.material)).size <= 9, "the new details add three materials");
const glow = buildings.children.find((m) => m.material.customProgramCacheKey() === "building-glow-v1");
assert.ok(glow, "porch lamps and signs share the glow material");
assert.match(patched(glow.material).fragmentShader, /vColor\.rgb \* glowNight/);
assert.ok(!glow.castShadow, "lamps and signs add no shadow draws");
const solar = buildings.children.find((m) => m.material.map?.image && m.material.metalness === 0.35);
assert.ok(solar, "solar panels draw");
// every panel lies on a south-facing slope: its normal points up and south (Three +z)
const sn = solar.geometry.getAttribute("normal");
for (let i = 0; i < sn.count; i += 6) assert.ok(sn.getY(i) > 0.3 && sn.getZ(i) > 0.1, "panels face the sun");
assert.equal(B.solarSlope({ ux: 0, uy: 1, hl: 6 }, 0), 0, "a ridge running north-south has no sunny slope");
let sunny = 0;
for (let k = 0; k < 400; k++) if (B.solarSlope({ ux: 1, uy: 0, hl: 6 }, k)) sunny++;
assert.ok(sunny > 30 && sunny < 100, `about one roof in seven: ${sunny}/400`);
// balconies: on street walls, above the ground floor, aligned with the 3 m bays
const shapes = buildingShapes(kits);
let checked = 0;
for (const { pts, i, h, kind } of shapes) {
  if (kind !== "block") continue;
  const style = B.facadeStyle(kind, i, h);
  for (const b of B.balconies(kits, pts, i, h, style)) {
    assert.ok(b.z >= 3 && b.z + B.BALCONY.rail < h + 0.01, "balconies sit between the first floor and the roof");
    const walls = B.streetWalls(kits, pts);
    const wall = walls.find((w) => Math.abs(w.tx - b.ux) < 1e-9 && Math.abs(w.ty - b.uy) < 1e-9);
    assert.ok(wall, "a balcony hangs on a street wall");
    const u = wall.u0 + (b.x - wall.p[0]) * wall.tx + (b.y - wall.p[1]) * wall.ty;
    assert.ok(
      Math.abs((((u - 1.5) % 3) + 3) % 3) < 1e-6 || Math.abs((((u - 1.5) % 3) + 3) % 3) - 3 > -1e-6,
      "on a bay",
    );
    checked++;
  }
}
assert.ok(checked > 50);
// tall buildings carry aircraft warning lamps; Kitsilano has one, Saskatoon many
const sask = B.buildBuildings(saskatoon);
assert.ok(sask.userData.counts.beacons >= 12, `beacons: ${sask.userData.counts.beacons}`);
const beacon = sask.children.find((m) => m.material.customProgramCacheKey() === "aircraft-beacon-v1");
const beaconShader = patched(beacon.material).fragmentShader;
assert.match(beaconShader, /beaconTime/, "the lamps flash");
assert.match(beaconShader, /beaconNight/, "only after dark");
// shader patches on walls and roofs
const wallMesh = buildings.children.find((m) => m.material.customProgramCacheKey() === "facade-atlas-v2-block");
const wall = patched(wallMesh.material).fragmentShader;
for (const added of ["sillDirt", "splashBack", "wallWet", "uWet", "bulb < 0.55", "bedtime", "uLate", "uClosed"])
  assert.ok(wall.includes(added), `facade shader has ${added}`);
assert.ok(!wall.includes("#include <map_fragment>"), "the facade map chunk is replaced");
// flat roofs pond in rain; awnings are striped on some blocks
const flat = buildings.children.find((m) => m.material.customProgramCacheKey().includes("roof-ponding"));
assert.ok(flat, "flat roofs take the ponding hook");
assert.match(patched(flat.material).fragmentShader, /pond = pondWet/);
const detail = buildings.children.filter((m) => m.material.userData.surface === "roof" && !m.material.map);
const canvas = new THREE.Color(0xefe9dc);
let creamQuads = 0;
for (const m of detail) {
  const c = m.geometry.getAttribute("color");
  for (let i = 0; i < c.count; i += 6)
    if (Math.abs(c.getX(i) - canvas.r) < 1e-6 && Math.abs(c.getZ(i) - canvas.b) < 1e-6) creamQuads++;
}
assert.ok(creamQuads > 20, `cream canvas stripes on awnings: ${creamQuads}`);
assert.ok(B.STRIPED_SHARE > 0 && B.STRIPED_SHARE < 1);
// older streets carry more crack sealing
assert.match(road.fragmentShader, /\.r \* smoothstep\( 0\.1, 0\.7, vAge \)/);
const roof = buildings.children.find(
  (m) => m.material.userData.surface === "roof" && m.material.side === THREE.DoubleSide,
);
const roofShader = patched(roof.material).fragmentShader;
assert.match(roofShader, /- roofN\.z/, "moss grows on the slopes facing north");
assert.match(roofShader, /uSnow/, "roofs still take snow");

// --- rail ---
const rail = buildRail(saskatoon);
if (rail.children.length) {
  const railMesh = rail.children.find((m) => m.renderOrder === LAYER.marking);
  const colours = railMesh.geometry.getAttribute("color");
  const tones = new Set();
  for (let i = 0; i < colours.count; i += 3) tones.add(colours.getX(i).toFixed(2));
  assert.ok(tones.size >= 2, "polished heads and rusty sides");
}
const ballast = (await import("../static/js/render/rail.js")).view;
assert.ok(ballast.scenery.build === buildRail);

// --- bridges ---
const spans = bridgeSpans(kits);
assert.ok(spans.length >= 1 && spans.length <= kits.bridges.length, `Kitsilano bridges: ${spans.length}`);
const bridges = buildBridges(kits);
const parapets = meshes(bridges).find((m) => m.name === "Bridge parapets");
const joints = meshes(bridges).find((m) => m.name === "Expansion joints");
assert.ok(parapets?.castShadow, "parapets cast shadows");
assert.equal(joints.renderOrder, LAYER.marking);
assert.equal(joints.geometry.getAttribute("position").count, spans.length * 2 * 6, "a joint at each end of every span");
let top = 0;
const pp = parapets.geometry.getAttribute("position");
for (let i = 0; i < pp.count; i++) top = Math.max(top, pp.getY(i));
assert.ok(top > PARAPET_H && top < 1.4, `the railing tops out at ${top.toFixed(2)} m`);
// parapets stand clear of the carriageway
for (let i = 0; i < pp.count; i += 7) {
  const d = kits.roadDistance(pp.getX(i), -pp.getZ(i));
  assert.ok(d.distance > 0.3, "parapets stand off the road");
}
assert.equal(buildBridges({ bridges: [], edges: new Map() }).children.length, 0);
const sasBridges = bridgeSpans(saskatoon);
assert.ok(sasBridges.some((s) => /Broadway Bridge/.test(s.name)));
console.log(
  `surfaces ok: ${ages.size} ages, ${plates} tactile plates, ${counts.balconies} balconies, ${counts.solar} solar roofs, ${spans.length} bridges`,
);
