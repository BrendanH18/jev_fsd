// Compare CPU render submission and geometry in the current view, without advancing the world.
// Warm-up excludes shader compilation. This does not measure GPU time or delivered frame rate.
export function profileRendering(app = window.__jev, { frames = 60, warmup = 12 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(frames) || frames < 1 || !Number.isInteger(warmup) || warmup < 0) {
    throw new Error("frames must be positive and warmup must be nonnegative integers");
  }
  const { world, view } = app,
    info = view.renderer.info;
  const paused = world.paused,
    autoReset = info.autoReset;
  world.paused = true;
  info.autoReset = false;
  try {
    for (let i = 0; i < warmup; i++) view.render(0);
    const times = [],
      draws = [];
    for (let i = 0; i < frames; i++) {
      info.reset();
      const start = performance.now();
      view.render(0);
      times.push(performance.now() - start);
      draws.push(info.render.calls);
    }
    const sorted = [...times].sort((a, b) => a - b);
    return {
      quality: view.quality,
      weather: world.weather,
      camera: view.mode,
      frames,
      viewport: [view.canvas.width, view.canvas.height],
      draw_calls: info.render.calls,
      // (frames of one frozen pose differ when the far cascades take turns refreshing)
      draw_calls_range: [Math.min(...draws), Math.max(...draws)],
      triangles: info.render.triangles,
      cpu_ms: {
        mean: times.reduce((a, b) => a + b, 0) / frames,
        p50: sorted[Math.floor(frames * 0.5)],
        p95: sorted[Math.floor(frames * 0.95)],
      },
    };
  } finally {
    world.paused = paused;
    info.autoReset = autoReset;
  }
}

// Hardware timer queries measure GPU work, including shadows and reflections. They complete
// asynchronously; report unavailable/disjoint samples explicitly instead of inferring FPS from CPU.
export async function profileGPU(app = window.__jev, { frames = 10, warmup = 6 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(frames) || frames < 1 || !Number.isInteger(warmup) || warmup < 0) {
    throw new Error("frames must be positive and warmup must be nonnegative integers");
  }
  const { world, view } = app,
    gl = view.renderer.getContext();
  const extension = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!extension) return { available: false, reason: "GPU timer queries are unavailable" };
  const paused = world.paused,
    queries = [];
  world.paused = true;
  try {
    for (let i = 0; i < warmup; i++) view.render(0);
    for (let i = 0; i < frames; i++) {
      const query = gl.createQuery();
      queries.push(query);
      gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
      try {
        view.render(0);
      } finally {
        gl.endQuery(extension.TIME_ELAPSED_EXT);
      }
    }
    const start = performance.now();
    while (!queries.every((query) => gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE))) {
      if (gl.isContextLost() || performance.now() - start > 5000) {
        return { available: false, reason: "GPU timer queries did not complete" };
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (gl.getParameter(extension.GPU_DISJOINT_EXT))
      return { available: false, reason: "GPU clock changed during the sample" };
    const times = queries.map((query) => gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6).sort((a, b) => a - b);
    return {
      available: true,
      quality: view.quality,
      weather: world.weather,
      frames,
      viewport: [view.canvas.width, view.canvas.height],
      gpu_ms: {
        mean: times.reduce((a, b) => a + b, 0) / frames,
        p50: times[Math.floor(frames * 0.5)],
        p95: times[Math.floor(frames * 0.95)],
      },
    };
  } finally {
    for (const query of queries) gl.deleteQuery(query);
    world.paused = paused;
  }
}

// Which pass and which scene object each draw call belongs to, for one frame of the current view.
// Draws are grouped by the nearest named ancestors (a batch counts once per pass that draws it) and
// by the top-level scene object they hang from, so a draw-call target can be traced to its source.
export function profileDrawCalls(app = window.__jev, { top = 40 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  if (!Number.isInteger(top) || top < 1) throw new Error("top must be a positive integer");
  const { world, view } = app,
    renderer = view.renderer;
  // Every shadow-casting light's camera (each sun cascade, the headlamps) draws into a shadow map.
  const shadowCameras = new Set();
  view.scene.traverse((o) => {
    if (o.isLight && o.shadow?.camera) shadowCameras.add(o.shadow.camera);
  });
  const passes = {},
    labels = new Map(),
    roots = new Map();
  // An unnamed top-level group is told apart by its index and the first names found inside it
  // ("#10 Group: Static batch, Sign posts"), so the roads, buildings and the rest read in a profile.
  const rootNames = new Map();
  const rootOf = (object) => {
    let o = object;
    while (o.parent && o.parent !== view.scene) o = o.parent;
    if (o.parent !== view.scene) return "(outside the scene)";
    if (o.name) return o.name;
    if (!rootNames.has(o)) {
      const inside = new Set();
      o.traverse((child) => {
        if (child !== o && child.name && inside.size < 2) inside.add(child.name);
      });
      const base = `#${view.scene.children.indexOf(o)} ${o.type}`;
      rootNames.set(o, inside.size ? `${base}: ${[...inside].join(", ")}` : base);
    }
    return rootNames.get(o);
  };
  const passOf = (camera) => {
    const target = renderer.getRenderTarget();
    if (shadowCameras.has(camera)) return "shadow";
    if (target && target === view.reflection?.rt) return "reflection";
    if (target && target === view.post?.depthRT) return "prepass";
    if (view.post ? target === view.post.sceneRT : target === null) return "main";
    return "post";
  };
  const original = renderer.renderBufferDirect;
  const paused = world.paused;
  world.paused = true;
  const info = renderer.info.render;
  let skipped = 0;
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    const pass = passOf(camera);
    // Count what reaches the GPU: a batch whose every instance is culled submits nothing.
    const calls = info.calls,
      triangles = info.triangles;
    const result = original.call(this, camera, scene, geometry, material, object, group);
    if (info.calls === calls) {
      skipped++;
      return result;
    }
    const drawn = (info.triangles ?? 0) - (triangles ?? 0);
    // (a batch's instances that survived its per-instance culling for this camera)
    const instances = object.isInstancedMesh ? object.count : object.isBatchedMesh ? (object._multiDrawCount ?? 1) : 1;
    const entry = (passes[pass] ??= { draws: 0, instances: 0, triangles: 0 });
    entry.draws++;
    entry.instances += instances;
    entry.triangles += drawn;
    const names = [];
    for (let o = object; o && names.length < 2; o = o.parent) if (o.name) names.push(o.name);
    // Unnamed meshes are told apart by their shape and material (with the material's own name, which
    // tells post-processing's full-screen passes apart), and the object they hang from.
    const shape =
      object.isMesh && !object.isInstancedMesh && !object.isBatchedMesh ? `${object.geometry?.type ?? "?"} ` : "";
    const named = material?.name && material.name !== "unspecified" ? ` "${material.name}"` : "";
    const kind = `${shape}${material?.type ?? "?"}${named}`;
    const label = object.name
      ? names.join(" < ")
      : names.length
        ? `${kind} < ${names.join(" < ")}`
        : `${object.type} ${kind} in ${rootOf(object)}`;
    const row = labels.get(label) ?? { label, draws: 0, instances: 0, triangles: 0, passes: {} };
    row.draws++;
    row.instances += instances;
    row.triangles += drawn;
    row.passes[pass] = (row.passes[pass] ?? 0) + 1;
    labels.set(label, row);
    const root = rootOf(object);
    roots.set(root, (roots.get(root) ?? 0) + 1);
    return result;
  };
  try {
    view.render(0);
  } finally {
    renderer.renderBufferDirect = original;
    world.paused = paused;
  }
  const total = Object.values(passes).reduce((sum, p) => sum + p.draws, 0);
  return {
    quality: view.quality,
    weather: world.weather,
    draw_calls: total,
    empty_draws: skipped,
    passes,
    roots: [...roots].map(([root, draws]) => ({ root, draws })).sort((a, b) => b.draws - a.draws),
    top: [...labels.values()].sort((a, b) => b.draws - a.draws).slice(0, top),
  };
}

// The matched poses in docs/render-performance.md (and "cyclist", 10 m behind the first bicycle).
// Each pauses the drive, places the ego, snaps
// the camera and draws one frame so the actor views catch up. "traffic" first runs the drive for
// one second, so call it on a freshly loaded drive (sim time zero) for a matched pose.
export function setProfilePose(app = window.__jev, pose = "spawn") {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { world, view, fleet } = app;
  const ego = world.ego;
  const behind = (target, gap) => {
    const psi = Number.isFinite(target.psi) ? target.psi : 0;
    Object.assign(ego, { x: target.x - Math.cos(psi) * gap, y: target.y - Math.sin(psi) * gap, psi, v: 0, a: 0 });
  };
  if (pose === "traffic") {
    world.paused = false;
    app.advance(1);
    const car = fleet?.vehicles?.find((v) => /^car_\d+$/.test(v.id ?? "") && v.v > 0.2);
    if (!car) throw new Error("No ordinary moving car to stand behind");
    behind(car, 12);
  } else if (pose === "cyclist") {
    // (bicycles ride in the fleet from the start: no need to run the drive)
    const bike = fleet?.vehicles?.find((v) => v.kind === "bike");
    if (!bike) throw new Error("No bicycle in this drive");
    behind(bike, 10);
  } else if (pose === "pedestrian") {
    const ped = world.crowd?.list?.find((p) => p.id === "ped_1");
    if (!ped) throw new Error("No ped_1 in this drive");
    behind(ped, 12);
  } else if (pose !== "spawn") throw new Error(`Unknown pose ${pose}: use spawn, pedestrian, traffic or cyclist`);
  world.paused = true;
  view.snapCamera = true;
  app.advance(1 / 30);
  return { pose, t: world.t, ego: { x: ego.x, y: ego.y, psi: ego.psi } };
}

// What the scene holds: objects by kind, how many instances the batches carry, materials and
// shader programs, and GPU memory the renderer reports. Counts only what is reachable from the
// scene (visible or not), so a leak shows as a number that grows between two identical frames.
export function profileScene(app = window.__jev) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { view } = app;
  // `batch_sources`: meshes kept only as animation targets while a batch draws them (no layer left).
  const counts = { objects: 0, meshes: 0, instanced: 0, batched: 0, skinned: 0, lods: 0, lights: 0, batch_sources: 0 };
  let instances = 0,
    batchedInstances = 0,
    batchedCapacity = 0;
  const materials = new Set(),
    geometries = new Set();
  view.scene.traverse((o) => {
    counts.objects++;
    if (o.isLight) counts.lights++;
    if (o.isLOD) counts.lods++;
    if (o.isSprite && o.layers.mask === 0) counts.batch_sources++;
    if (!o.isMesh) return;
    counts.meshes++;
    if (o.layers.mask === 0) counts.batch_sources++;
    geometries.add(o.geometry);
    for (const m of [o.material].flat()) if (m) materials.add(m);
    if (o.isInstancedMesh) {
      counts.instanced++;
      instances += o.count;
    } else if (o.isBatchedMesh) {
      counts.batched++;
      batchedInstances += o.instanceCount;
      batchedCapacity += o.maxInstanceCount;
    } else if (o.isSkinnedMesh) counts.skinned++;
  });
  const info = view.renderer.info;
  // The shader programs most materials share (Three's cache name and how many materials use each).
  const programs = (info.programs ?? [])
    .map((program) => ({ name: program.name, used: program.usedTimes }))
    .sort((a, b) => b.used - a.used)
    .slice(0, 10);
  // Each shadow-casting light and the size of its map (the sun's cascades, the driven car's headlamp).
  const shadows = [];
  view.scene.traverse((o) => {
    if (o.isLight && o.castShadow && o.shadow)
      shadows.push({ name: o.name || o.type, map: o.shadow.mapSize.x, visible: o.visible });
  });
  return {
    ...counts,
    shadow_lights: shadows,
    top_programs: programs,
    instances,
    batched_instances: batchedInstances,
    // (instances the batches have room for: the moving ones keep spare room to grow into)
    batched_capacity: batchedCapacity,
    materials: materials.size,
    geometries: geometries.size,
    programs: info.programs?.length ?? null,
    gpu: { geometries: info.memory.geometries, textures: info.memory.textures },
    multi_draw: !!view.multiDraw,
  };
}

// The GPU memory the scene and the view's render targets hold (render/gpu-memory.js), loaded from
// the page's own origin so this module also works when it is loaded from a blob (render_profile.py).
// Null on a tree without the estimator.
export async function profileMemory(app = window.__jev) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  try {
    const { estimateGPUMemory, viewTargets } = await import(new URL("/js/render/gpu-memory.js", location.origin).href);
    const info = app.view.renderer.info;
    return {
      ...estimateGPUMemory(app.view.scene, { targets: viewTargets(app.view), largest: 8 }),
      renderer: { ...info.memory, programs: info.programs?.length ?? null },
    };
  } catch {
    return null;
  }
}

// What the scene inspection finds in the live scene (render/scene-inspection.js, with the GPU's own
// texture size limit): the counts by level and code and the first issues listed. Loaded from the
// page's origin like profileMemory; null on a tree without the inspection.
export async function profileInspection(app = window.__jev, { list = 20 } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  try {
    const { inspectScene } = await import(new URL("/js/render/scene-inspection.js", location.origin).href);
    const gl = app.view.renderer.getContext();
    const report = inspectScene(app.view.scene, {
      view: app.view,
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    });
    return {
      meshes: report.meshes,
      errors: report.errors,
      warnings: report.warnings,
      notes: report.notes,
      counts: report.counts,
      issues: report.issues.slice(0, list),
    };
  } catch {
    return null;
  }
}

// The cost of the same moment from each camera: draw calls and triangles of one frame per view
// (the cycle's views and the rear and wheel views where the tree has them), with the drive paused.
// The view the page was on is put back afterwards.
export function profileCameras(app = window.__jev, { modes = null } = {}) {
  if (!app) throw new Error("Open the simulator and wait for it to load first");
  const { world, view } = app,
    info = view.renderer.info;
  const wanted = modes ?? ["chase", "orbit", "hood", "top", "far", "cinematic", "rear", "wheel"];
  const paused = world.paused,
    autoReset = info.autoReset,
    before = view.mode;
  world.paused = true;
  info.autoReset = false;
  const rows = [];
  try {
    for (const mode of wanted) {
      // (a tree without the view falls back to chase: leave it out rather than measure chase twice)
      if (view.setCamera(mode) !== mode) continue;
      app.advance(1 / 30);
      view.render(0); // (a second frame, so every shadow cascade has been drawn from this view)
      info.reset();
      view.render(0);
      rows.push({ mode, draw_calls: info.render.calls, triangles: info.render.triangles });
    }
  } finally {
    view.setCamera(before);
    app.advance(1 / 30);
    world.paused = paused;
    info.autoReset = autoReset;
  }
  return rows;
}
