// node --experimental-default-type=module scripts/test_k3_render_stats.mjs
// Third-thousand render checks: the frame readout's history, summary, CSV, 1% low, jitter, hitch
// log and pause handling; the GPU memory estimate's packed and compressed textures, per-root table
// and difference; and the scene census. No renderer and no World.
import assert from "./safe_assert.mjs";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const stats = await import("../static/js/render/frame-stats.js");
const memory = await import("../static/js/render/gpu-memory.js");
const census = await import("../static/js/render/scene-census.js");

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function element() {
  return {
    style: {},
    className: "",
    textContent: "",
    removed: false,
    setAttribute() {},
    remove() {
      this.removed = true;
    },
  };
}
function readout(options = {}) {
  const info = {
    autoReset: true,
    render: { calls: 120, triangles: 400000 },
    memory: { geometries: 3, textures: 2 },
    programs: [1],
    reset() {},
  };
  const made = [];
  const saved = globalThis.document;
  globalThis.document = {
    createElement: () => {
      const el = element();
      made.push(el);
      return el;
    },
  };
  const frame = new stats.FrameStats({ info }, { parent: { append() {} }, every: 500, ...options });
  globalThis.document = saved;
  return { frame, info, el: made[0] };
}
// Feed frames `ms` apart (a list, repeated) until `until` ms; returns the readout texts shown.
function feed(frame, start, until, ms) {
  const list = [].concat(ms);
  const shown = [];
  let now = start,
    i = 0;
  while (now <= until) {
    frame.begin();
    const text = frame.end(now);
    if (text) shown.push(text);
    now += list[i++ % list.length];
  }
  return { shown, now };
}

test("1: the readout remembers its refreshed windows", () => {
  const { frame } = readout();
  assert.deepEqual(frame.history(), []);
  feed(frame, 0, 2600, 16);
  const history = frame.history();
  assert.equal(history.length, 5, "five half-second windows in 2.6 s");
  assert.ok(history.every((w, i) => i === 0 || w.at_ms > history[i - 1].at_ms));
  assert.ok(close(history[0].fps, 62.5, 0.5));
  assert.equal(history[0].draw_calls, 120);
  history[0].fps = 0;
  assert.ok(frame.history()[0].fps > 60, "copies, not the records themselves");
  // only the latest HISTORY windows are kept
  const long = readout({ every: 16 }).frame;
  feed(long, 0, 16 * (stats.HISTORY + 40), 16);
  assert.equal(long.history().length, stats.HISTORY);
});

test("2: summary puts a run of windows in one record", () => {
  const { frame, info } = readout();
  assert.equal(frame.summary(), null);
  let { now } = feed(frame, 0, 1100, 16);
  info.render.calls = 340; // a busy stretch, over the draw budget
  ({ now } = feed(frame, now, now + 600, [16, 16, 80]));
  const summary = frame.summary();
  assert.equal(summary.windows, frame.history().length);
  assert.equal(summary.max_draw_calls, 340);
  assert.equal(summary.over_budget_windows >= 1, true);
  assert.ok(summary.min_fps < summary.mean_fps && summary.mean_fps < 62.6);
  assert.ok(close(summary.worst_ms, 80));
  assert.equal(summary.hitches, frame.snapshot().hitches);
  assert.ok(summary.hitches >= 3);
  assert.ok(summary.seconds > 0.9);
  assert.equal(stats.summarizeStats([]), null);
});

test("3: the history exports as CSV", () => {
  const { frame } = readout();
  feed(frame, 0, 1100, 16);
  const rows = frame.toCSV().split("\n");
  assert.equal(rows.length, 1 + frame.history().length);
  const header = rows[0].split(",");
  for (const field of ["at_ms", "fps", "low_fps", "p95_ms", "jitter_ms", "draw_calls", "gpu_ms"])
    assert.ok(header.includes(field), field);
  const first = rows[1].split(",");
  assert.equal(first.length, header.length);
  assert.equal(Number(first[header.indexOf("draw_calls")]), 120);
  assert.equal(first[header.indexOf("gpu_ms")], "", "no GPU timer: an empty cell, not null or NaN");
  assert.equal(stats.statsCSV([]).split("\n").length, 1);
  assert.equal(
    stats
      .statsCSV([{ fps: NaN, at_ms: 1 }])
      .split("\n")[1]
      .split(",")[1],
    "",
  );
});

test("4: the 1% low frame rate tells of the slowest frames", () => {
  const steady = Array.from({ length: 200 }, () => 16);
  assert.ok(close(stats.lowFps(steady), 62.5));
  const spiky = [...steady.slice(2), 100, 100];
  assert.ok(close(stats.lowFps(spiky), 10), "the slowest two of 200");
  assert.equal(stats.lowFps([]), 0);
  assert.ok(close(stats.lowFps([20]), 50));
  const { frame } = readout();
  const { shown } = feed(frame, 0, 600, [16, 16, 16, 60]);
  assert.match(shown[0], /1% low 17 fps/);
  assert.ok(close(frame.snapshot().low_fps, 1000 / 60, 1e-3));
});

test("5: jitter measures how unevenly frames ran", () => {
  assert.equal(stats.jitter([16, 16, 16]), 0);
  assert.equal(stats.jitter([]), 0);
  assert.equal(stats.jitter([33]), 0);
  assert.ok(close(stats.jitter([10, 30]), 10));
  const smooth = readout().frame,
    rough = readout().frame;
  feed(smooth, 0, 600, 20);
  const { shown } = feed(rough, 0, 600, [8, 32]);
  assert.equal(smooth.snapshot().jitter_ms, 0);
  assert.ok(close(rough.snapshot().jitter_ms, 12, 0.5), "the same mean frame time, far less even");
  assert.match(shown[0], /jitter 1[12]\.\d ms/);
});

test("6: the latest hitches are logged with their times", () => {
  const { frame } = readout();
  assert.deepEqual(frame.hitchesLog(), []);
  feed(frame, 0, 400, [16, 16, 16, 90]);
  const log = frame.hitchesLog();
  assert.ok(log.length >= 2);
  assert.ok(log.every((h) => h.frame_ms === 90 && h.at_ms > 0));
  assert.ok(log[1].at_ms - log[0].at_ms === 138);
  log.length = 0;
  assert.ok(frame.hitchesLog().length >= 2);
  const many = readout().frame;
  feed(many, 0, 60 * (stats.HITCH_LOG + 10), 60);
  assert.equal(many.hitchesLog().length, stats.HITCH_LOG, "only the latest are kept");
});

test("7: a pause is not a hitch, and a bad timestamp is not a frame", () => {
  const { frame } = readout();
  let { now } = feed(frame, 0, 200, 16);
  // the tab is hidden for half a minute
  now += 30000;
  frame.begin();
  assert.equal(frame.end(now), null);
  ({ now } = feed(frame, now + 16, now + 600, 16));
  const window = frame.snapshot();
  assert.equal(window.hitches, 0);
  assert.ok(window.worst_ms < 20, "the pause is not the window's worst frame");
  assert.ok(window.fps > 55, "and does not drag the frame rate down");
  assert.equal(window.paused, 1);
  // a timestamp that is not a number, or one that runs backwards
  const odd = readout().frame;
  ({ now } = feed(odd, 0, 100, 16));
  odd.begin();
  assert.equal(odd.end(NaN), null);
  odd.begin();
  assert.equal(odd.end(now - 500), null);
  feed(odd, now, now + 600, 16);
  assert.equal(odd.snapshot().hitches, 0);
  assert.equal(Number.isFinite(odd.snapshot().fps), true);
  assert.equal(stats.PAUSE_MS, 1000);
});

test("8: the readout can collect without showing", () => {
  const hidden = readout({ visible: false });
  assert.equal(hidden.el.style.display, "none");
  feed(hidden.frame, 0, 600, 16);
  assert.ok(hidden.frame.snapshot().fps > 60, "the numbers are collected all the same");
  assert.equal(hidden.frame.setVisible(true), true);
  assert.equal(hidden.el.style.display, "");
  assert.equal(hidden.frame.setVisible(0), false);
  assert.equal(hidden.el.style.display, "none");
  const shown = readout();
  assert.equal(shown.el.style.display, undefined, "shown by default, as before");
  shown.frame.dispose();
  assert.equal(shown.el.removed, true);
});

test("9: packed and compressed textures are sized as they are stored", () => {
  const packed = (type) => memory.texelBytes({ type, format: THREE.RGBAFormat });
  assert.equal(packed(THREE.UnsignedShort4444Type), 2);
  assert.equal(packed(THREE.UnsignedShort5551Type), 2);
  assert.equal(memory.texelBytes({ type: THREE.UnsignedInt5999Type, format: THREE.RGBFormat }), 4);
  // the ordinary ones are as they were
  assert.equal(packed(THREE.UnsignedByteType), 4);
  assert.equal(packed(THREE.HalfFloatType), 8);
  assert.equal(memory.texelBytes({ type: THREE.FloatType, format: THREE.RedFormat }), 4);
  assert.equal(memory.texelBytes({ isDepthTexture: true, type: THREE.UnsignedInt248Type }), 4);
  const compressed = {
    isCompressedTexture: true,
    image: { width: 1024, height: 1024 },
    mipmaps: [{ data: new Uint8Array(524288) }, { data: new Uint8Array(131072) }],
  };
  assert.equal(memory.textureBytes(compressed), 655360, "the data of its levels, not width x height x 4");
  const plain = new THREE.DataTexture(new Uint8Array(4 * 64 * 64), 64, 64);
  assert.equal(memory.textureBytes(plain), 64 * 64 * 4);
});

test("10: sizes read as people write them", () => {
  assert.equal(memory.formatBytes(0), "0 B");
  assert.equal(memory.formatBytes(512), "512 B");
  assert.equal(memory.formatBytes(3482), "3.4 KB");
  assert.equal(memory.formatBytes(5.5 * 1024 ** 2), "5.5 MB");
  assert.equal(memory.formatBytes(212 * 1024 ** 2), "212 MB");
  assert.equal(memory.formatBytes(1.25 * 1024 ** 3), "1.25 GB");
  assert.equal(memory.formatBytes(-2048), "-2.0 KB");
  assert.equal(memory.formatBytes(NaN), "?");
  // the readout switches to gigabytes instead of a four-digit megabyte count
  const scene = new THREE.Scene();
  const big = new THREE.DataTexture(new Uint8Array(4), 20000, 20000);
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: big })));
  const { frame } = readout({ view: { scene }, memoryEvery: 0 });
  const { shown } = feed(frame, 0, 600, 16);
  assert.match(shown[0], /GPU 1\.49 GB/);
});

function sampleScene() {
  const scene = new THREE.Scene();
  const shared = new THREE.DataTexture(new Uint8Array(4 * 256 * 256), 256, 256);
  const roads = new THREE.Group();
  roads.name = "Roads";
  roads.add(new THREE.Mesh(new THREE.PlaneGeometry(10, 10, 20, 20), new THREE.MeshBasicMaterial({ map: shared })));
  const trees = new THREE.Group();
  trees.name = "Trees";
  const crowns = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 8, 6),
    new THREE.MeshBasicMaterial({ map: shared }),
    50,
  );
  crowns.castShadow = true;
  trees.add(crowns);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ transparent: true }));
  glass.name = "Glass";
  const hidden = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  hidden.name = "Hidden";
  hidden.visible = false;
  const sun = new THREE.DirectionalLight();
  sun.castShadow = true;
  scene.add(roads, trees, glass, hidden, sun, new THREE.Group());
  return { scene, roads, trees, crowns, shared };
}

test("11: memoryByRoot says which part of the scene holds the memory", () => {
  const { scene, crowns } = sampleScene();
  const rows = memory.memoryByRoot(scene);
  assert.deepEqual(
    rows.map((r) => r.root),
    ["Roads", "Trees", "Glass", "Hidden"],
    "largest first; empty roots left out",
  );
  const [roads, trees] = rows;
  assert.equal(roads.texture_bytes, 256 * 256 * 4, "a shared texture is counted once, under its first user");
  assert.equal(trees.texture_bytes, 0);
  assert.ok(trees.geometry_bytes >= crowns.instanceMatrix.array.byteLength, "instance buffers included");
  assert.equal(trees.meshes, 1);
  assert.ok(rows.every((r) => r.total_bytes === r.geometry_bytes + r.texture_bytes));
  // the rows add up to the whole estimate's geometry and textures
  const whole = memory.estimateGPUMemory(scene);
  const sum = (field) => rows.reduce((total, r) => total + r[field], 0);
  assert.equal(sum("geometry_bytes"), whole.geometry_bytes);
  assert.equal(sum("texture_bytes"), whole.texture_bytes);
  assert.equal(memory.memoryByRoot(scene, { top: 2 }).length, 2);
});

test("12: memoryDiff shows what grew between two estimates", () => {
  const { scene, trees, shared } = sampleScene();
  const before = memory.estimateGPUMemory(scene);
  assert.deepEqual(
    Object.values(memory.memoryDiff(before, before)).filter((v) => typeof v === "number" && v !== 0),
    [],
  );
  assert.equal(memory.memoryDiff(before, before).grew, false);
  assert.equal(memory.memoryDiff(before, before).largest, null);
  // a leak: a new texture a frame
  for (let i = 0; i < 3; i++) {
    const leaked = new THREE.DataTexture(new Uint8Array(4 * 128 * 128), 128, 128);
    trees.add(new THREE.Mesh(trees.children[0].geometry, new THREE.MeshBasicMaterial({ map: leaked })));
  }
  const after = memory.estimateGPUMemory(scene);
  const diff = memory.memoryDiff(before, after);
  assert.equal(diff.texture_bytes, 3 * 128 * 128 * 4);
  assert.equal(diff.textures, 3);
  assert.equal(diff.geometry_bytes, 0, "the shared geometry is not counted again");
  assert.equal(diff.total_bytes, diff.texture_bytes);
  assert.equal(diff.grew, true);
  assert.equal(diff.largest, "texture");
  assert.equal(memory.memoryDiff(before, after, { tolerance: 1e9 }).grew, false);
  assert.equal(memory.memoryDiff(after, before).grew, false, "shrinking is not growth");
  assert.equal(memory.memoryDiff(null, after).total_bytes, after.total_bytes);
  assert.equal(shared.isTexture, true);
});

test("13: sceneCensus counts what a scene holds and would draw", () => {
  const { scene } = sampleScene();
  const c = census.sceneCensus(scene);
  assert.equal(c.meshes, 4);
  assert.equal(c.visible_meshes, 3, "a hidden mesh is counted but not as drawn");
  assert.equal(c.instanced, 1);
  assert.equal(c.instances, 50);
  assert.equal(c.lights, 1);
  assert.equal(c.shadow_lights, 1);
  assert.equal(c.shadow_casters, 1);
  assert.equal(c.transparent_meshes, 1);
  assert.equal(c.textures, 1);
  assert.equal(c.materials, 4);
  assert.equal(c.geometries, 4);
  // 20 x 20 quads, a sphere of 8 x 6 segments fifty times, and one box (the hidden one draws nothing)
  const sphere = census.geometryTriangles(new THREE.SphereGeometry(1, 8, 6));
  assert.equal(c.triangles, 800 + 50 * sphere + 12);
  // a draw range limits what a geometry draws
  const ranged = new THREE.PlaneGeometry(1, 1, 2, 2);
  assert.equal(census.geometryTriangles(ranged), 8);
  ranged.setDrawRange(0, 9);
  assert.equal(census.geometryTriangles(ranged), 3);
  assert.equal(census.geometryTriangles(null), 0);
  // a mesh under a hidden group, or with no layer left (a batch's animation target), is not drawn
  const group = new THREE.Group();
  group.visible = false;
  group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  const target = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  target.layers.mask = 0;
  scene.add(group, target);
  assert.equal(census.sceneCensus(scene).visible_meshes, 3);
  assert.equal(census.sceneCensus(scene).meshes, 6);
});

test("14: censusDiff shows what a change added to the scene", () => {
  const { scene, roads } = sampleScene();
  const before = census.sceneCensus(scene);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {});
  const sign = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  sign.castShadow = true;
  roads.add(sign);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {
    objects: 1,
    meshes: 1,
    visible_meshes: 1,
    shadow_casters: 1,
    triangles: 12,
    geometries: 1,
    materials: 1,
  });
  roads.remove(sign);
  assert.deepEqual(census.censusDiff(before, census.sceneCensus(scene)), {});
  assert.deepEqual(census.censusDiff(null, { meshes: 2 }), { meshes: 2 });
});

test("15: censusByRoot ranks the parts of the scene by their triangles", () => {
  const { scene } = sampleScene();
  const rows = census.censusByRoot(scene);
  assert.deepEqual(
    rows.map((r) => r.root),
    ["Trees", "Roads", "Glass", "Hidden", "DirectionalLight"],
  );
  assert.equal(rows[0].instances, 50);
  assert.equal(rows[1].triangles, 800);
  assert.equal(rows.at(-1).lights, 1);
  assert.equal(census.censusByRoot(scene, { top: 1 })[0].root, "Trees");
  const whole = census.sceneCensus(scene);
  assert.equal(
    rows.reduce((sum, r) => sum + r.triangles, 0),
    whole.triangles,
  );
});

test("16: the readout shows how much scenery is near and far", () => {
  const scene = new THREE.Scene();
  const detail = { chunks: 40, near: 12, far: 28, detail_scale: 2 };
  const { frame } = readout({ view: { scene, lodReport: () => detail } });
  const { shown } = feed(frame, 0, 600, 16);
  assert.match(shown[0], /scenery 12 near {2}28 far {2}detail x2/);
  assert.equal(frame.snapshot().lod_near, 12);
  assert.equal(frame.snapshot().lod_far, 28);
  // at the usual detail there is no scale to show, and a scene without chunks has no line
  detail.detail_scale = 1;
  assert.match(feed(frame, 700, 1300, 16).shown[0], /scenery 12 near {2}28 far\n/);
  const bare = readout({ view: { scene, lodReport: () => ({ chunks: 0, near: 0, far: 0, detail_scale: 1 }) } });
  assert.doesNotMatch(feed(bare.frame, 0, 600, 16).shown[0], /scenery/);
  const older = readout({ view: { scene } });
  assert.equal(feed(older.frame, 0, 600, 16).shown.length, 1, "a view without the report still reads out");
  assert.equal(older.frame.snapshot().lod_near, null);
});

test("17: the readout flags GPU memory over a budget", () => {
  const scene = new THREE.Scene();
  const big = new THREE.DataTexture(new Uint8Array(4), 20000, 20000);
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: big })));
  const over = readout({ view: { scene }, memoryEvery: 0, memoryBudgetMB: 512 });
  assert.match(feed(over.frame, 0, 600, 16).shown[0], /GPU 1\.49 GB {2}over 512 MB/);
  assert.equal(over.frame.snapshot().over_memory_budget, true);
  const within = readout({ view: { scene }, memoryEvery: 0, memoryBudgetMB: 4096 });
  assert.doesNotMatch(feed(within.frame, 0, 600, 16).shown[0], /over \d+ MB/);
  assert.equal(within.frame.snapshot().over_memory_budget, false);
  const unset = readout({ view: { scene }, memoryEvery: 0 });
  feed(unset.frame, 0, 600, 16);
  assert.equal(unset.frame.snapshot().over_memory_budget, false, "no budget, no flag");
  assert.equal(readout({ memoryBudgetMB: -5 }).frame.memoryBudgetMB, null);
});
