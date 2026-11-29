// Behaviour of the render pipeline's scenery, signal and post modules that no check pinned before:
// signal lamp batches and materials, distant LOD shadows, the outskirts' geography, water, haze and
// determinism, street tree colours and the occlusion's distance fade.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { SignalBatch, signalGlowMaterial, signalLensMaterial } = await import("../static/js/render/signal-lamps.js");
const { chunkLOD } = await import("../static/js/render/lod.js");
const { buildSurroundings, haze, isWater, tintSurroundings } = await import("../static/js/render/surroundings.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { buildTrees } = await import("../static/js/render/trees.js");

// 1. The three lens programs compile separately, and each face hides or colours as intended.
const keys = [
  signalLensMaterial({ colorLens: true }),
  signalLensMaterial({ texturedFace: true }),
  signalLensMaterial({}),
].map((m) => m.customProgramCacheKey());
assert.deepEqual(keys, ["colored-signal-lens", "pedestrian-signal-face", "signal-arrow"]);
const pedestrian = signalLensMaterial({ texturedFace: true });
const lensShader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
pedestrian.onBeforeCompile(lensShader);
assert.ok(lensShader.fragmentShader.includes("if (vSignalStrength < 0.0) discard;"), "a hidden face discards");
assert.ok(lensShader.fragmentShader.includes("totalEmissiveRadiance = vSignalColor * vSignalStrength;"));

// 2. Glows add light without writing depth, and an unlit glow leaves the screen entirely.
const glow = signalGlowMaterial();
assert.equal(glow.blending === THREE.AdditiveBlending && glow.transparent && !glow.depthWrite, true);
const glowShader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.basic.vertexShader,
  fragmentShader: THREE.ShaderLib.basic.fragmentShader,
};
glow.onBeforeCompile(glowShader);
assert.ok(
  glowShader.vertexShader.includes("signalStrength > 0.0 ? projectionMatrix * mvPosition : vec4(2.0, 2.0, 2.0, 1.0)"),
);

// 3. An empty batch releases its geometry and material and mounts nothing.
let released = 0;
const geometry = new THREE.PlaneGeometry();
const material = new THREE.MeshBasicMaterial();
geometry.addEventListener("dispose", () => released++);
material.addEventListener("dispose", () => released++);
const group = new THREE.Group();
assert.equal(new SignalBatch("empty", geometry, material).mount(group), undefined);
assert.equal(released, 2);
assert.equal(group.children.length, 0);

// 4. A mounted batch keeps each lamp's colour and strength, never updates its transform, and
// only shades shadows when asked; a strength set to its current value uploads nothing.
const batch = new SignalBatch("lamps", new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial());
const red = batch.add(new THREE.Matrix4().makeTranslation(1, 2, 3), 0xff0000, 0.04);
const greenLamp = batch.add(new THREE.Matrix4(), 0x00ff00, 5);
const mesh = batch.mount(group, false);
assert.equal(mesh.count === 2 && mesh.receiveShadow === false && mesh.matrixAutoUpdate === false, true);
assert.equal(mesh.geometry.getAttribute("signalColor").getX(red), 1);
assert.equal(mesh.geometry.getAttribute("signalColor").getY(greenLamp), 1);
assert.equal(mesh.geometry.getAttribute("signalStrength").getX(greenLamp), 5);
assert.equal(batch.instances.length, 0, "the pending list is released once mounted");
const version = batch.strengths.version;
assert.equal(batch.setStrength(red, 0.04), false);
assert.equal(batch.strengths.version, version);
assert.equal(batch.setStrength(red, 5), true);
assert.equal(batch.setStrength(greenLamp, 0.04), true);
assert.deepEqual(batch.strengths.updateRanges, [{ start: 0, count: 2 }], "one range covers both lamps");
assert.equal(batch.setStrength(9, 1), false, "an unknown lamp is ignored");

// 5. A chunk's distant level casts no shadows; its detailed level keeps them.
const near = new THREE.Group().add(Object.assign(new THREE.Mesh(new THREE.BoxGeometry()), { castShadow: true }));
const far = new THREE.Group().add(Object.assign(new THREE.Mesh(new THREE.BoxGeometry()), { castShadow: true }));
near.children[0].position.set(30, 0, 40);
far.children[0].position.set(30, 0, 40);
const lod = chunkLOD(near, far, 100);
assert.equal(near.children[0].castShadow, true);
assert.equal(far.children[0].castShadow, false);
assert.equal(Math.abs(lod.levels[1].distance - (100 + Math.sqrt(3) / 2)) < 1e-9, true);
assert.equal(lod.levels[1].hysteresis, 0.1);

// 6. Geography in the Kitsilano frame: English Bay north of Kits Beach, False Creek, Stanley Park.
assert.equal(isWater(0, 0), false, "Kitsilano");
assert.equal(isWater(0, 2000), true, "English Bay");
assert.equal(isWater(2500, 1100), true, "False Creek");
assert.equal(isWater(1450, 4050), false, "Stanley Park");
assert.equal(isWater(2500, 6000), false, "the North Shore");

// 7. Haze follows the fog colour; weather sets its strength, otherwise night thickens it.
const fogColor = new THREE.Color(0x334455);
tintSurroundings({ fogColor, weather: "fog", day: 1 });
assert.equal(haze.k.value, 0.004);
assert.equal(haze.color.value.equals(fogColor), true);
tintSurroundings({ fogColor, weather: "rain", day: 1 });
assert.equal(haze.k.value, 0.0011);
tintSurroundings({ fogColor, weather: "dry", day: 0 });
assert.equal(Math.abs(haze.k.value - 0.00042) < 1e-12, true);
tintSurroundings({ fogColor, weather: "dry", day: 1 });
assert.equal(Math.abs(haze.k.value - 0.00022) < 1e-12, true);

// 8. The outskirts are the same every time they are built, and outside Vancouver have no water,
// towers or forest.
const map = { extent: [-300, -300, 300, 300], pack: { origin: { lat: 43.65, lon: -79.38 } } };
const digest = (root) =>
  root.children
    .filter((o) => o.isInstancedMesh)
    .map((o) => `${o.name}:${o.count}:${Array.from(o.instanceMatrix.array.slice(0, 32)).join(",")}`)
    .join("|");
const once = buildSurroundings(map),
  twice = buildSurroundings(map);
assert.equal(digest(once), digest(twice));
assert.equal(once.userData.counts.towers + once.userData.counts.forest, 0);
assert.equal(
  once.children.some((o) => o.name === "Downtown towers" || o.name === "Stanley Park forest"),
  false,
);
assert.equal(once.userData.counts.houses > 0, true);
// No house stands inside the map (or its 8 m margin).
const m = new THREE.Matrix4(),
  p = new THREE.Vector3();
let inside = 0;
for (const o of once.children.filter((c) => c.name === "Surrounding buildings")) {
  for (let i = 0; i < o.count; i++) {
    p.setFromMatrixPosition(o.getMatrixAt(i, m));
    if (p.x > -292 && p.x < 292 && -p.z > -292 && -p.z < 292) inside++;
  }
}
assert.equal(inside, 0);

// 9. Purple-leaf plums keep their colour among the green street trees.
const fixture = {};
const placements = sceneryFor(fixture);
placements.trees.push(
  { x: 0, y: 0, kind: "plum", size: 1, key: "plum-1" },
  { x: 8, y: 0, kind: "street", size: 1, key: "green-1" },
);
const trees = buildTrees(fixture);
const colours = [];
trees.traverse((o) => {
  if (o.isInstancedMesh && o.material.alphaTest > 0 && o.instanceColor && o.parent === o.parent.parent.levels[0].object)
    for (let i = 0; i < o.count; i++) colours.push(o.getColorAt(i, new THREE.Color()));
});
assert.equal(colours.length, 2);
const plum = colours.find((c) => c.r > c.g),
  green = colours.find((c) => c.g > c.r);
assert.equal(!!plum && !!green, true);
// 10. A Vancouver map gets English Bay's water as a ground layer; elsewhere there is none.
const { LAYER } = await import("../static/js/render/scene.js");
const kits = buildSurroundings({ extent: [-300, -300, 300, 300], pack: { origin: { lat: 49.265, lon: -123.16 } } });
const sea = kits.children.find((o) => o.renderOrder === LAYER.water);
assert.equal(!!sea && sea.material.depthWrite === false && sea.receiveShadow, true);
assert.equal(
  once.children.some((o) => o.renderOrder === LAYER.water),
  false,
);
assert.equal(kits.userData.counts.towers > 0 && kits.userData.counts.forest > 0, true);

// 11. A colour lens takes its signal colour as its diffuse colour only while lit.
const colourLens = signalLensMaterial({ colorLens: true });
const colourShader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
colourLens.onBeforeCompile(colourShader);
assert.ok(colourShader.fragmentShader.includes("if (vSignalStrength > 1.0) diffuseColor.rgb = vSignalColor;"));
assert.equal(colourShader.fragmentShader.includes("discard"), false, "a colour lens never hides");

// 12. Ambient occlusion fades out between 60 m and 160 m, where depth-reconstructed normals turn to
// noise: the fade must survive Three's GTAO shader text.
globalThis.Image ??= class {};
const { PostFX } = await import("../static/js/render/post.js");
const post = new PostFX(
  { capabilities: { maxSamples: 4 }, getDrawingBufferSize: (v) => v.set(64, 32) },
  new THREE.Scene(),
  new THREE.PerspectiveCamera(),
  { ao: true },
);
assert.ok(post.ao.gtaoMaterial.fragmentShader.includes("ao = mix(ao, 1.0, smoothstep(60.0, 160.0, -viewPos.z));"));
assert.equal(post.ao.width === 32 && post.ao.height === 16, true, "occlusion runs at half resolution");
post.dispose();
console.log("Render pipeline coverage checks passed.");
