// The sky, fog, trees and weather looks (render/scene.js skyMaterial and fog, atmosphere.js,
// trees.js, weather.js): moon phase, star colours, the evening star, cirrus, cloud afterglow,
// crepuscular rays, the low sun's squash, fog banks, autumn tints, leaf litter and wet bark.
import assert from "node:assert/strict";
import { KITSILANO, SASKATOON, THREE, loadMap, patched } from "./k2_render_world_env.mjs";

const scene = await import("../static/js/render/scene.js");
const { atmosphereFor } = await import("../static/js/render/atmosphere.js");
const trees = await import("../static/js/render/trees.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { WeatherView } = await import("../static/js/render/weather.js");

// --- the sky shader ---
const sky = scene.skyMaterial();
const frag = sky.fragmentShader;
for (const added of ["moonLit", "maria", "starTone", "venusLevel", "cirrusCover", "sunRays", "squash"])
  assert.ok(frag.includes(added), `sky shader has ${added}`);
for (const u of ["cirrusCover", "cirrusLit", "venusDir", "venusLevel", "sunRays"]) assert.ok(sky.uniforms[u], u);

// --- what the atmosphere asks of it ---
// (the evening hours whose sun stands at a given elevation, found by stepping the clock)
const at = (lo, hi) => {
  for (let hour = 16; hour < 22; hour += 1 / 60) {
    const a = atmosphereFor(hour, "dry");
    if (a.elevationDeg < hi && a.elevationDeg > lo) return hour;
  }
  throw new Error(`no hour with the sun between ${lo} and ${hi}`);
};
const duskHour = at(-5, -4),
  goldenHour = at(3, 4);
const noon = atmosphereFor(13, "dry"),
  dusk = atmosphereFor(duskHour, "dry"),
  night = atmosphereFor(23.5, "dry"),
  rain = atmosphereFor(13, "rain"),
  golden = atmosphereFor(goldenHour, "dry");
assert.equal(rain.cirrus.cover, 0, "no cirrus over a rain deck");
assert.ok(noon.cirrus.cover > 0, "cirrus on a fair day");
// cirrus stays lit pink after sunset, while the low cumulus has gone grey
const warm = (c) => c.r - c.b;
assert.ok(dusk.elevationDeg < -1 && dusk.elevationDeg > -9, `dusk at ${dusk.elevationDeg.toFixed(1)} degrees`);
assert.ok(warm(dusk.cirrus.lit) > 0.1, "cirrus glows after sunset");
assert.ok(warm(dusk.clouds.lit) > warm(night.clouds.lit) + 0.05, "the cumulus afterglow");
assert.ok(night.cirrus.lit.r < 0.2, "cirrus is dark at night");
// the evening star: after sunset, above the horizon, in the west
assert.ok(dusk.venus.level > 0, "the evening star shows at dusk");
assert.equal(noon.venus.level, 0);
assert.equal(night.venus.level, 0, "it has set by midnight");
assert.ok(dusk.venus.dir.y > 0 && dusk.venus.dir.x < 0, "low in the west");
assert.ok(Math.abs(dusk.venus.dir.length() - 1) < 1e-6);
// crepuscular rays: only with a low sun and broken cloud
assert.ok(golden.sunRays > 0.2, `golden-hour rays ${golden.sunRays}`);
assert.equal(noon.sunRays, 0);
assert.equal(rain.sunRays, 0);
assert.equal(atmosphereFor(goldenHour, "fog").sunRays, 0, "fog hides the deck and its rays");
// the uniforms follow
scene.setSkyUniforms(sky.uniforms, dusk);
assert.equal(sky.uniforms.venusLevel.value, dusk.venus.level);
assert.ok(sky.uniforms.cirrusLit.value.equals(dusk.cirrus.lit));
scene.setSkyUniforms(sky.uniforms, { ...noon, cirrus: undefined });
assert.equal(sky.uniforms.venusLevel.value, dusk.venus.level, "an atmosphere from before keeps the old values");

// the city's light hides the faint stars low in the sky
assert.match(frag, /polluted = clamp\(luma\(cityGlow\)/);
assert.ok(night.scatter.cityGlow.r > 0, "a clear night has its city glow");
// dew on a dry early morning only
const dawn = atmosphereFor(6.5, "dry");
assert.ok(dawn.dew > 0.9, `dew at 06:30: ${dawn.dew}`);
assert.equal(atmosphereFor(13, "dry").dew, 0);
assert.equal(atmosphereFor(6.5, "rain").dew, 0, "rain is not dew");
const { lighting } = await import("../static/js/render/atmosphere.js");
assert.ok(lighting.dew, "dew is a shared uniform");
const { snowable } = await import("../static/js/render/weather.js");
const lawn = patched(snowable(new THREE.MeshStandardMaterial(), "grass")).fragmentShader;
assert.match(lawn, /dewOn = uDew/);
const tarmac = patched(snowable(new THREE.MeshStandardMaterial(), "asphalt")).fragmentShader;
assert.ok(!tarmac.includes("dewOn"), "dew settles on grass, not on the road");

// contrails cross a fair sky only
assert.match(frag, /Contrails/);
assert.match(frag, /trail \* cirrusCover/, "contrails come and go with the fair-weather cirrus");
// people go to bed and shops close
const { lateness } = await import("../static/js/render/atmosphere.js");
assert.deepEqual(lateness(20), { late: 0, closed: 0 });
assert.equal(lateness(22.5).closed, 1);
assert.equal(lateness(22.5).late, 0, "at 22:30 most people are still up");
assert.equal(lateness(2).late, 1, "the small hours");
assert.equal(lateness(7.5).late, 0, "up again in the morning");
assert.ok(lateness(7.5).closed > 0 && lateness(7.5).closed < 1, "shops opening");
assert.equal(lateness(13).closed, 0);
assert.deepEqual(lateness(NaN), { late: 0, closed: 0 });
assert.equal(atmosphereFor(2, "dry").late, 1);
assert.ok(lighting.late && lighting.closed, "both are shared uniforms");

// --- fog banks ---
assert.ok(scene.FOG_PATCHED);
assert.match(THREE.ShaderChunk.fog_pars_fragment, /float fogBanks\( float density \)/);
assert.match(THREE.ShaderChunk.fog_fragment, /fogHeightScale\( fogDensity \) \* fogBanks\( fogDensity \)/);
assert.match(
  THREE.ShaderChunk.fog_pars_fragment,
  /smoothstep\( 0\.006, 0\.018, density \)/,
  "only thick fog lies in banks",
);

// --- trees ---
const map = loadMap(KITSILANO);
const spots = sceneryFor(map).trees;
const turned = spots.filter((t) => t.kind === "leaf" && trees.crownTint(t).turned > 0);
const leafy = spots.filter((t) => t.kind === "leaf");
const share = turned.length / leafy.length;
assert.ok(share > 0.15 && share < 0.25, `share turning: ${share.toFixed(3)}`);
assert.ok(
  spots.filter((t) => t.kind === "plum").every((t) => trees.crownTint(t).turned === 0),
  "purple plums keep their colour",
);
const tint = trees.crownTint(turned[0]).color;
assert.ok(tint.r > tint.b, "turned leaves are warm");
assert.deepEqual(trees.crownTint(turned[0]), trees.crownTint(turned[0]), "the tint is the tree's own, every load");
const litter = trees.leafLitter(spots);
assert.equal(litter.userData.count, turned.length, "one leaf fall per turning tree");
assert.equal(litter.renderOrder, trees.LITTER_LAYER);
assert.ok(trees.LITTER_LAYER > scene.LAYER.asphalt && trees.LITTER_LAYER < scene.LAYER.marking);
assert.equal(litter.material.depthWrite, false);
assert.match(patched(litter.material).fragmentShader, /discard/);
assert.equal(trees.leafLitter(spots.filter((t) => t.kind === "conifer")), null);
const group = trees.buildTrees(map);
assert.ok(
  group.children.every((o) => !/Fallen|bases/.test(o.name)),
  "the tree group keeps only its detail levels",
);
const ground = trees.buildTreeGround(map);
assert.deepEqual(
  ground.children.map((o) => o.name),
  ["Fallen leaves", "Tree bases"],
);
const bases = ground.children[1];
assert.equal(bases.renderOrder, trees.TREE_BASE_LAYER);
assert.ok(trees.TREE_BASE_LAYER < scene.LAYER.sidewalk && trees.TREE_BASE_LAYER > scene.LAYER.grass);
const streetTrees = spots.filter((t) => trees.isStreetTree(t) && t.kind !== "conifer").length;
assert.equal(
  bases.geometry.getAttribute("position").count,
  streetTrees * 12 * 3,
  "a mulch ring under every street tree",
);
// no tree is drawn standing in a mapped river (Saskatoon), while the simulation keeps its list
assert.equal(trees.drawnTrees(map).length, spots.length, "Kitsilano has no mapped water: every tree draws");
const saskatoon = loadMap(SASKATOON);
const { inWater, waterBodies } = await import("../static/js/render/water.js");
const river = waterBodies(saskatoon);
const planted = sceneryFor(saskatoon).trees;
const drawnSask = trees.drawnTrees(saskatoon);
assert.ok(
  planted.some((t) => inWater(river, t.x, t.y)),
  "the scenery plants trees on the river's grass",
);
assert.ok(drawnSask.length > 0 && !drawnSask.some((t) => inWater(river, t.x, t.y)), "none of them draws");
assert.equal(trees.buildTrees(saskatoon).userData.count, drawnSask.length, "the tree group draws only the dry ones");
assert.equal(sceneryFor(saskatoon).trees.length, planted.length, "the simulation's trees are untouched");
let bark = null;
group.traverse((o) => {
  if (o.material?.userData?.surface === "bark") bark = o.material;
});
assert.ok(bark, "trunks are tagged for the weather");
let crown = null;
group.traverse((o) => {
  if (o.material?.alphaTest && o.material.isMeshStandardMaterial) crown = o.material;
});
const crownShader = patched(crown).fragmentShader;
assert.match(crownShader, /directionalLights\[0\]\.direction/, "backlit leaves let the sun through");

// --- rain darkens trunks ---
const fake = new THREE.Scene();
const trunk = new THREE.Mesh(new THREE.BoxGeometry(), bark);
fake.add(trunk);
const view = { scene: fake, quality: "high", camera: new THREE.PerspectiveCamera(), atmosphere: null };
const weather = new WeatherView(view);
const dry = bark.color.r;
weather.setParticles = () => {};
weather.apply("rain");
assert.ok(bark.color.r < dry * 0.7, "wet bark is darker");
weather.apply("dry");
assert.equal(bark.color.r, dry);
console.log(`sky ok: ${turned.length} turning trees of ${leafy.length}`);
