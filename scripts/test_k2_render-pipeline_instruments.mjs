// Frame-time and memory instrumentation: the GPU-memory estimate, the `?stats=1` readout's slow
// frames, hitches, mirror share and memory lines, the draw-call breakdown's pass classification
// (every shadow cascade, Ultra's prepass) and labels, and the startup shader precompile.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { estimateGPUMemory, textureBytes, targetBytes, texelBytes, viewTargets, megabytes } = await import(
  "../static/js/render/gpu-memory.js"
);

// 1. Texture, target and geometry sizes.
{
  const data = new THREE.DataTexture(new Uint8Array(64 * 32 * 4), 64, 32);
  assert.equal(texelBytes(data), 4);
  assert.equal(textureBytes(data), 64 * 32 * 4, "no mipmaps on a data texture");
  const canvas = new THREE.Texture({ width: 256, height: 128 });
  assert.equal(textureBytes(canvas), Math.round(256 * 128 * 4 * (4 / 3)), "a mipmapped texture adds its chain");
  const half = new THREE.DataTexture(new Uint16Array(4 * 4 * 4), 4, 4, THREE.RGBAFormat, THREE.HalfFloatType);
  assert.equal(texelBytes(half), 8);
  const red = new THREE.DataTexture(new Float32Array(16), 4, 4, THREE.RedFormat, THREE.FloatType);
  assert.equal(texelBytes(red), 4);
  const target = new THREE.WebGLRenderTarget(100, 50, { type: THREE.HalfFloatType, samples: 4 });
  assert.equal(targetBytes(target), 100 * 50 * 8 + 100 * 50 * 8 * 4 + 100 * 50 * 4 * 4, "resolve, samples and depth");
  const flat = new THREE.WebGLRenderTarget(10, 10, { depthBuffer: false });
  assert.equal(targetBytes(flat), 400);
  assert.equal(targetBytes(null), 0);

  const scene = new THREE.Scene();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial({ map: data });
  scene.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, material)); // shared: counted once
  const instanced = new THREE.InstancedMesh(geometry, material, 10);
  scene.add(instanced);
  const shader = new THREE.ShaderMaterial({ uniforms: { tex: { value: canvas } } });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(), shader));
  const geoBytes = (g) =>
    g.index.array.byteLength + Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0);
  const estimate = estimateGPUMemory(scene, { targets: [target, null] });
  assert.equal(estimate.geometries, 2);
  assert.equal(
    estimate.geometry_bytes,
    geoBytes(geometry) + geoBytes(new THREE.PlaneGeometry()) + instanced.instanceMatrix.array.byteLength,
  );
  assert.equal(estimate.textures, 2, "material maps and shader uniforms");
  assert.equal(estimate.texture_bytes, textureBytes(data) + textureBytes(canvas));
  assert.equal(estimate.target_bytes, targetBytes(target));
  assert.equal(
    estimate.total_bytes,
    estimate.geometry_bytes + estimate.texture_bytes + estimate.target_bytes + estimate.shadow_bytes,
  );
  // A light's shadow map counts as shadow memory, not as a texture.
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  sun.shadow.map = new THREE.WebGLRenderTarget(512, 512);
  scene.add(sun);
  assert.equal(estimateGPUMemory(scene).shadow_bytes, targetBytes(sun.shadow.map));
  assert.equal(megabytes(1024 * 1024), 1);
  // The view's own targets: post-processing, bloom, SMAA and the mirror.
  const fakeView = {
    reflection: { rt: target },
    post: {
      sceneRT: flat,
      displayRT: flat,
      bloom: { renderTargetBright: flat, renderTargetsHorizontal: [flat], renderTargetsVertical: [flat] },
      smaa: { _edgesRT: flat, _weightsRT: flat },
    },
  };
  assert.equal(viewTargets(fakeView).filter(Boolean).length, 8);
}

// 2. The live readout: slow frames, hitches, the mirror's share and the memory line.
{
  const appended = [];
  globalThis.document.body = { append: (el) => appended.push(el) };
  const realCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => ({
    style: {},
    setAttribute() {},
    remove() {},
  });
  const { FrameStats, HITCH_MS, DRAW_BUDGET, percentile, GPUTimer } = await import(
    "../static/js/render/frame-stats.js"
  );
  assert.equal(percentile([5, 1, 3, 2, 4], 0.5), 3);
  assert.equal(percentile([], 0.95), 0);
  const info = {
    autoReset: true,
    render: { calls: 0, triangles: 0 },
    memory: { geometries: 12, textures: 7 },
    programs: [1, 2, 3],
    reset() {
      this.render.calls = 0;
      this.render.triangles = 0;
    },
  };
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const view = { scene };
  const stats = new FrameStats({ info }, { view, every: 500, memoryEvery: 2000 });
  assert.deepEqual(view.passDraws, {}, "the view starts counting its passes");
  const frame = (now, calls, mirror = 0) => {
    stats.begin();
    info.render.calls += calls;
    view.passDraws.mirror = mirror;
    return stats.end(now);
  };
  frame(0, 100);
  assert.equal(stats.snapshot(), null, "nothing before the first refresh");
  let t = 0;
  for (let i = 0; i < 20; i++) frame((t += 16), 300, 80);
  assert.equal(frame((t += 80), 300, 80), null, "a hitch, inside the half-second window");
  const text = frame((t += 400), 300, 80); // and a long one that closes it
  assert.ok(HITCH_MS < 80);
  const lines = text.split("\n");
  assert.equal(lines.length, 7, text);
  assert.match(lines[6], /^1% low \d+ fps {2}jitter \d+\.\d ms$/, "the third-thousand line comes last");
  assert.match(lines[0], /^\d+ fps {2}\d+\.\d ms$/);
  assert.equal(lines[1], "300 draws  0.00 M tris", "at the budget, not over it");
  assert.match(lines[2], /^p95 80\.0 ms {2}worst 400\.0 ms {2}2 hitches$/);
  assert.match(lines[3], /^render CPU \d+\.\d ms$/, "no GPU timer or long-task support here");
  assert.equal(lines[4], "mirror 80  view 220 draws");
  assert.match(lines[5], /^GPU 0 MB {2}12 geo {2}7 tex {2}3 prog$/);
  assert.equal(stats.memory.geometries, 1, "the estimate counts the scene's geometries");
  const snap = stats.snapshot();
  assert.equal(snap.draw_calls, 300);
  assert.equal(snap.hitches, 2);
  assert.equal(snap.worst_ms, 400);
  assert.equal(snap.mirror_draws, 80);
  assert.equal(snap.over_budget, false);
  assert.equal(snap.gpu_ms, null);
  assert.equal(typeof snap.gpu_memory_bytes, "number");
  snap.draw_calls = 0;
  assert.equal(stats.snapshot().draw_calls, 300, "a copy, not the readout's own");
  // Over the budget, the draw line says so.
  for (let i = 0; i < 40; i++) frame((t += 16), DRAW_BUDGET + 1, 0);
  assert.match(
    stats.el.textContent.split("\n")[1],
    new RegExp(`^${DRAW_BUDGET + 1} draws {2}0.00 M tris {2}over ${DRAW_BUDGET}$`),
  );
  // Memory refreshes on its own slower clock.
  const sampled = stats.memoryAt;
  for (let i = 0; i < 40; i++) frame((t += 16), 300, 0);
  assert.ok(stats.memoryAt === sampled || stats.memoryAt - sampled >= 2000);
  assert.ok(!stats.el.textContent.includes("mirror"), "no mirror line in a dry frame");
  stats.dispose();
  assert.equal("passDraws" in view, false);
  // The GPU timer: one query at a time, results as they arrive, disjoint samples dropped.
  const queries = [];
  let available = false,
    disjoint = false;
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const gl = {
    QUERY_RESULT_AVAILABLE: 3,
    QUERY_RESULT: 4,
    getExtension: (name) => (name === "EXT_disjoint_timer_query_webgl2" ? ext : null),
    createQuery: () => queries.push({ deleted: false }) && queries.at(-1),
    beginQuery() {},
    endQuery() {},
    deleteQuery: (q) => (q.deleted = true),
    getQueryParameter: (_q, what) => (what === 3 ? available : 4e6),
    getParameter: () => disjoint,
  };
  const timer = new GPUTimer(gl);
  timer.begin();
  timer.end();
  assert.equal(timer.take(), null, "the result is not back yet");
  timer.begin();
  timer.end();
  assert.equal(queries.length, 2, "a new query while the last waits");
  available = true;
  timer.end();
  assert.equal(timer.take(), 4, "4 ms, each query read once");
  assert.equal(
    queries.every((q) => q.deleted),
    true,
  );
  disjoint = true;
  timer.begin();
  timer.end();
  assert.equal(timer.take(), null, "a disjoint clock's sample is dropped");
  assert.equal(new GPUTimer(null).ext, null);
  assert.equal(info.autoReset, true);
  // With a renderer's shadow maps and Ultra's prepass: each pass's share, the rest as the view's.
  const shadowInfo = {
    autoReset: true,
    render: { calls: 0, triangles: 0 },
    reset() {
      this.render.calls = 0;
    },
  };
  const shadowMap = {
    render() {
      shadowInfo.render.calls += 40;
    },
  };
  const ultraView = { scene: new THREE.Scene(), post: { prepassDraws: 70 } };
  const shadowed = new FrameStats({ info: shadowInfo, shadowMap }, { view: ultraView });
  const ultraFrame = (now) => {
    shadowed.begin();
    shadowInfo.render.calls += 10;
    shadowMap.render();
    shadowInfo.render.calls += 200;
    return shadowed.end(now);
  };
  ultraFrame(0);
  const ultra = ultraFrame(600).split("\n");
  assert.equal(ultra[4], "shadow 40  prepass 70  view 140 draws");
  assert.equal(shadowed.snapshot().shadow_draws, 40);
  const wrapped = shadowMap.render;
  shadowed.dispose();
  assert.notEqual(shadowMap.render, wrapped, "the shadow map's own render comes back");
  globalThis.document.createElement = realCreate;
}

// 3. The draw-call breakdown: every shadow camera is a shadow pass, Ultra's prepass has its own,
// and unnamed objects are labelled by shape, material and the names around them.
{
  globalThis.window = globalThis;
  const { profileDrawCalls } = await import("../static/tests/render-profile.js");
  const scene = new THREE.Scene();
  const cascades = [0, 1, 2].map(() => {
    const light = new THREE.DirectionalLight();
    light.castShadow = true;
    scene.add(light);
    return light;
  });
  const roads = new THREE.Group(); // unnamed, holding a named mesh
  const posts = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  posts.name = "Sign posts";
  const plain = new THREE.Mesh(new THREE.CylinderGeometry(), new THREE.MeshStandardMaterial());
  roads.add(posts, plain);
  const car = new THREE.Group();
  car.name = "car-sedan";
  const sprite = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.SpriteMaterial());
  car.add(sprite);
  scene.add(roads, car);
  // (a post-processing pass's full-screen quad, outside the scene, its shader named)
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({ name: "SMAAEdgesShader" }));
  const sceneRT = { name: "scene" },
    depthRT = { name: "depth" },
    mirrorRT = { name: "mirror" },
    shadowRT = { name: "shadow" };
  let target = null;
  const info = { render: { calls: 0, triangles: 0 } };
  const renderer = {
    info,
    getRenderTarget: () => target,
    renderBufferDirect(_camera, _scene, geometry) {
      info.render.calls++;
      info.render.triangles += geometry.index ? geometry.index.count / 3 : 0;
    },
  };
  const camera = new THREE.PerspectiveCamera();
  const draw = (cam, t, object) => {
    target = t;
    renderer.renderBufferDirect(cam, scene, object.geometry, object.material, object, null);
  };
  const view = {
    renderer,
    scene,
    sun: cascades[0],
    reflection: { rt: mirrorRT },
    post: { sceneRT, depthRT },
    render() {
      for (const light of cascades) draw(light.shadow.camera, shadowRT, posts);
      draw(camera, depthRT, posts);
      draw(camera, mirrorRT, posts);
      draw(camera, sceneRT, posts);
      draw(camera, sceneRT, plain);
      draw(camera, sceneRT, sprite);
      draw(camera, { name: "display" }, plain);
      draw(camera, { name: "display" }, quad);
    },
  };
  const breakdown = profileDrawCalls({ world: { paused: false }, view }, { top: 10 });
  assert.equal(breakdown.passes.shadow.draws, 3, "every cascade's shadow camera");
  assert.equal(breakdown.passes.prepass.draws, 1);
  assert.equal(breakdown.passes.reflection.draws, 1);
  assert.equal(breakdown.passes.main.draws, 3);
  assert.equal(breakdown.passes.post.draws, 2);
  assert.equal(breakdown.draw_calls, 10);
  // Triangles by pass and by label: the box has 12, the cylinder 96 and the plane 2.
  assert.equal(breakdown.passes.shadow.triangles, 36);
  assert.equal(breakdown.passes.main.triangles, 12 + new THREE.CylinderGeometry().index.count / 3 + 2);
  assert.equal(breakdown.top.find((row) => row.label === "Sign posts").triangles, 12 * 6);
  const labels = breakdown.top.map((row) => row.label);
  assert.ok(labels.includes("Sign posts"));
  assert.ok(labels.includes("PlaneGeometry SpriteMaterial < car-sedan"), labels.join(" | "));
  const unnamed = labels.find((l) => l.startsWith("Mesh CylinderGeometry MeshStandardMaterial in #"));
  assert.ok(unnamed?.endsWith("Group: Sign posts"), unnamed);
  assert.ok(
    labels.includes('Mesh PlaneGeometry ShaderMaterial "SMAAEdgesShader" in (outside the scene)'),
    labels.join(" | "),
  );
  assert.ok(breakdown.roots.some((r) => r.root.endsWith("Group: Sign posts") && r.draws === 8));
}

// 4. The startup precompile: resolves true once compiled, false on a timeout or without compileAsync.
{
  const { SceneView } = await import("../static/js/render/scene.js");
  const view = Object.create(SceneView.prototype);
  view.scene = new THREE.Scene();
  view.camera = new THREE.PerspectiveCamera();
  let asked = null;
  const parallel = { has: (name) => name === "KHR_parallel_shader_compile" };
  view.renderer = {
    extensions: parallel,
    compileAsync: (scene, camera) => {
      asked = [scene, camera];
      return Promise.resolve();
    },
  };
  assert.equal(await view.precompile(), true);
  assert.equal(asked[0] === view.scene && asked[1] === view.camera, true);
  view.renderer = { extensions: parallel, compileAsync: () => new Promise(() => {}) };
  assert.equal(await view.precompile(20), false, "a slow compile does not hold up the drive");
  view.renderer = { extensions: parallel, compileAsync: () => Promise.reject(new Error("lost")) };
  assert.equal(await view.precompile(), false);
  // Without the extension (Three warns when compileAsync is asked then): compile at once instead.
  let compiled = 0;
  view.renderer = {
    extensions: { has: () => false },
    compile: () => compiled++,
    compileAsync: () => assert.fail("compileAsync without the extension logs a warning"),
  };
  assert.equal(await view.precompile(), true);
  assert.equal(compiled, 1);
  view.renderer = { extensions: { has: () => false } };
  assert.equal(await view.precompile(), false);
}

console.log("Render instrumentation checks passed.");
process.exit(0);
