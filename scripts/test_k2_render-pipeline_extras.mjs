// More road furniture in the shared sign-face atlas (yield signs), named merged meshes, labelled
// textures in the GPU-memory estimate and the precompile a quality change starts.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { buildRoads } = await import("../static/js/render/roads.js");
const { sceneryFor } = await import("../static/js/map/scenery.js");
const { YIELD_FACE } = await import("../static/js/render/textures.js");

// 1. Yield signs print their face from the sign-face atlas (one triangle, not a red and a white mesh)
// and get a grey back in the shared back mesh.
{
  const map = { edges: new Map() };
  const scenery = sceneryFor(map);
  scenery.stopSigns.push({ x: 0, y: 0, heading: 0 });
  scenery.yieldSigns.push({ x: 4, y: 0, heading: 0 }, { x: 20, y: 6, heading: 2 });
  const { group } = buildRoads(map);
  const named = (name) => group.children.filter((o) => o.name === name);
  for (const name of ["Yield sign borders", "Yield sign insets", "Yield sign faces"])
    assert.equal(named(name).length, 0, `no ${name} mesh of its own`);
  assert.equal(named("Sign faces").length, 1);
  const faces = named("Sign faces")[0];
  const atlas = faces.material.map;
  assert.equal(atlas.image.width, 2 * 256, "the stop and yield faces, a cell each");
  // An octagon face has 9 vertices; each yield face is one triangle.
  assert.equal(faces.geometry.getAttribute("position").count, 9 + 2 * 3);
  assert.equal(faces.material.side, THREE.FrontSide);
  // The yield faces read the right half of the atlas, inside the printed triangle's cell.
  const uv = faces.geometry.getAttribute("uv");
  for (let i = 9; i < uv.count; i++) {
    assert.ok(uv.getX(i) > 0.5 && uv.getX(i) < 1, `u ${uv.getX(i)}`);
    assert.ok(uv.getY(i) > 0 && uv.getY(i) < 1);
  }
  // The triangle's corners sit on the printed triangle (u = 0.5 + 0.5 * local u in the second cell).
  const bottom = [0.5 + 0.5 * YIELD_FACE.u, YIELD_FACE.v - YIELD_FACE.r];
  assert.ok(Math.abs(uv.getX(9) - bottom[0]) < 0.01 && Math.abs(uv.getY(9) - bottom[1]) < 0.01);
  // The face points at the traffic: heading 0 is +x in the sim, so the face's normal is -x (Three's x).
  const n = faces.geometry.getAttribute("normal");
  assert.ok(n.getX(9) < -0.99, `normal ${n.getX(9)}`);
  // Posts: one stop and two yields; backs: one octagon (9) and two triangles.
  const posts = named("Sign posts")[0];
  const cylinder = new THREE.CylinderGeometry(0.035, 0.035, 1, 8).getAttribute("position").count;
  assert.equal(posts.geometry.getAttribute("position").count, 3 * cylinder);
  const backs = named("Sign backs")[0];
  assert.equal(backs.geometry.getAttribute("position").count, 9 + 2 * 3);
  const bn = backs.geometry.getAttribute("normal");
  assert.ok(bn.getX(9) > 0.99, "the yield's back faces away from the traffic");
}

// 2. The memory estimate tells an unnamed texture by the object and material slot that uses it.
{
  const { estimateGPUMemory } = await import("../static/js/render/gpu-memory.js");
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.name = "Sign faces";
  const unnamed = new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64);
  const named = new THREE.DataTexture(new Uint8Array(32 * 32 * 4), 32, 32);
  named.name = "atlas";
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial({ map: unnamed })));
  scene.add(group);
  const shader = new THREE.ShaderMaterial({ uniforms: { ripples: { value: named } } });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), shader));
  const { largest_textures: largest } = estimateGPUMemory(scene, { largest: 2 });
  assert.deepEqual(
    largest.map((t) => t.name),
    ["Sign faces map", "atlas"],
  );
  // (the same texture used again elsewhere keeps its first user's label)
  const other = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({ alphaMap: unnamed }));
  other.name = "later";
  scene.add(other);
  assert.equal(estimateGPUMemory(scene, { largest: 1 }).largest_textures[0].name, "Sign faces map");
  assert.equal(unnamed.name, "", "the texture itself is left unnamed");
}

// 3. A quality change precompiles the new preset's programs where they can compile in parallel.
{
  globalThis.window ??= { devicePixelRatio: 1 };
  const { SceneView } = await import("../static/js/render/scene.js");
  const view = Object.create(SceneView.prototype);
  let ratio = 1;
  let compiles = 0;
  const parallel = { value: true };
  view.renderer = {
    getPixelRatio: () => ratio,
    setPixelRatio: (r) => {
      ratio = r;
    },
    extensions: { has: (name) => parallel.value && name === "KHR_parallel_shader_compile" },
  };
  view.shadowLights = () => [];
  view.tuneShadows = () => {};
  view.applyCoverage = () => {};
  view.resize = () => {};
  view.reflection = {};
  view.post = null;
  view.precompile = () => {
    compiles++;
    return Promise.resolve(true);
  };
  assert.equal(view.setQuality("low"), "low");
  assert.equal(compiles, 1);
  parallel.value = false;
  view.setQuality("low");
  assert.equal(compiles, 1, "without the extension the programs compile on first use, as before");
}

// 4. A crew truck's arrow board (work zones and lane closures): its ten chevron lamps are one mesh, a
// draw instead of ten, and still flash through their one material.
{
  const { crewTruck } = await import("../static/js/render/work-zone.js");
  const truck = crewTruck();
  const lamps = [];
  truck.g.traverse((o) => o.isMesh && o.material === truck.lampMaterial && lamps.push(o));
  assert.equal(lamps.length, 1);
  assert.equal(lamps[0].name, "arrow-board-lamps");
  assert.equal(lamps[0].geometry.getAttribute("position").count, 10 * 10 * 3, "ten ten-sided discs");
  // (every disc still faces back along -X, toward the traffic behind the truck)
  const n = lamps[0].geometry.getAttribute("normal");
  for (let i = 0; i < n.count; i += 30) assert.ok(n.getX(i) < -0.99);
}

// 5. Post-processing's full-screen passes carry names, so a profile's post draws say whose they are.
{
  globalThis.Image ??= class {};
  const { PostFX, namePassMaterials } = await import("../static/js/render/post.js");
  const gl = {
    capabilities: { maxSamples: 4 },
    getDrawingBufferSize: (v) => v.set(160, 90),
  };
  const post = new PostFX(gl, new THREE.Scene(), new THREE.PerspectiveCamera(), { ao: true });
  const names = [
    post.display,
    post.bloom.materialHighPassFilter,
    ...post.bloom.separableBlurMaterials,
    post.bloom.compositeMaterial,
    post.smaa._materialEdges,
    post.smaa._materialWeights,
    post.smaa._materialBlend,
    post.ao.gtaoMaterial,
    post.ao.pdMaterial,
  ].map((m) => m.name);
  assert.equal(names.every(Boolean), true, names.join(" | "));
  assert.equal(new Set(names).size, names.length, "each pass told apart");
  assert.equal(post.smaa._materialEdges.name, "SMAA edges");
  assert.equal(post.bloom.separableBlurMaterials[2].name, "Bloom blur 2");
  // A name already given is kept, and missing passes are skipped.
  const own = new THREE.ShaderMaterial({ name: "mine" });
  namePassMaterials({ display: own });
  assert.equal(own.name, "mine");
}

// 6. A car a feature keeps beside the fleet draws its own parts, but its lit brake glows join the
// fleet's one instanced glow draw (and the car is marked for the browser check).
{
  const { TrafficCarBatches } = await import("../static/js/render/traffic-cars.js");
  const scene = new THREE.Scene();
  const batches = new TrafficCarBatches(scene, { multiDraw: false });
  const car = new THREE.Group();
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xff1a0a, opacity: 0.9 }));
  sprite.position.set(-2, 0.8, 0.6);
  car.add(sprite);
  car.userData.brake = [sprite];
  scene.add(car);
  car.updateMatrixWorld(true);
  batches.addBrakes(car);
  batches.flush();
  const glows = scene.getObjectByName("moving traffic brake glows");
  assert.equal(glows?.count, 1, "one glow in the fleet's draw");
  assert.equal(sprite.layers.mask, 0, "the sprite itself leaves every camera");
  assert.equal(car.userData.brakesBatched, true);
  // Brakes off: the sprite hides, the draw is empty and the sprite gets its layers back.
  sprite.visible = false;
  batches.addBrakes(car);
  batches.flush();
  assert.equal(glows.count, 0);
  assert.notEqual(sprite.layers.mask, 0);
}

console.log("Render pipeline extra checks passed.");
process.exit(0);
