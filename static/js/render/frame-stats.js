// A small live readout for checking rendering cost while driving in a visible browser (`?stats=1`):
// frames per second and frame time from the page's own frame loop (with the slowest frames of the
// window and the hitches, frames over HITCH_MS), the CPU time of the frame's rendering, the GPU's
// where the browser offers timer queries, long main-thread tasks where reported, and the whole frame's
// draw calls and triangles (flagged over DRAW_BUDGET), shadows, the wet-road mirror and post-processing
// included. Given the view, it also shows the draws
// of the mirror pass apart from the rest, and every few seconds the GPU memory the scene holds
// (gpu-memory.js), the renderer's geometry, texture and shader-program counts, and the page's
// JavaScript heap where the browser reports it. Three resets its counters at every render call
// (post-processing makes several a frame), so the readout takes over the reset: begin() before the
// frame's rendering, end() after it.
import { estimateGPUMemory, formatBytes, megabytes, viewTargets } from "./gpu-memory.js";

export const HITCH_MS = 50;
// The draw-call budget of the matched High dry profile (ROADMAP R2.1): a frame over it is flagged.
export const DRAW_BUDGET = 300;
// A frame this long is a pause (a hidden tab, a debugger stop), not a slow frame: it is left out.
export const PAUSE_MS = 1000;
// How many refreshed windows the readout remembers (history, summary, toCSV) and how many hitches.
export const HISTORY = 120;
export const HITCH_LOG = 20;

// How unevenly a list of frame times ran: their standard deviation in milliseconds.
export function jitter(times) {
  if (times.length < 2) return 0;
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return Math.sqrt(times.reduce((sum, t) => sum + (t - mean) ** 2, 0) / times.length);
}

// The frame rate of the slowest hundredth of a list of frame times (the "1% low").
export function lowFps(times) {
  if (!times.length) return 0;
  const slowest = [...times].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(times.length / 100)));
  const mean = slowest.reduce((a, b) => a + b, 0) / slowest.length;
  return mean > 0 ? 1000 / mean : 0;
}

const CSV_FIELDS = [
  "at_ms",
  "fps",
  "low_fps",
  "frame_ms",
  "p95_ms",
  "worst_ms",
  "jitter_ms",
  "hitches",
  "draw_calls",
  "triangles",
  "cpu_ms",
  "gpu_ms",
  "resolution_scale",
  "mirror_draws",
  "shadow_draws",
  "prepass_draws",
  "gpu_memory_bytes",
  "heap_bytes",
];

// Windows of the readout (FrameStats.history) as CSV text with a header row; missing numbers are
// left empty.
export function statsCSV(windows) {
  const cell = (value) =>
    value === null || value === undefined ? "" : Number.isFinite(value) ? String(Number(value.toFixed(3))) : "";
  return [CSV_FIELDS.join(","), ...windows.map((w) => CSV_FIELDS.map((field) => cell(w[field])).join(","))].join("\n");
}

// One line for a run of windows: the mean and lowest frame rate, the worst frame, the hitches, the
// most draw calls and how many windows went over the draw budget. Null for no windows.
export function summarizeStats(windows) {
  if (!windows.length) return null;
  const mean = (field) => windows.reduce((sum, w) => sum + w[field], 0) / windows.length;
  return {
    windows: windows.length,
    seconds: (windows.at(-1).at_ms - windows[0].at_ms) / 1000,
    mean_fps: mean("fps"),
    min_fps: Math.min(...windows.map((w) => w.fps)),
    low_fps: Math.min(...windows.map((w) => w.low_fps)),
    worst_ms: Math.max(...windows.map((w) => w.worst_ms)),
    // (each window carries the count of hitches since the readout started)
    hitches: windows.at(-1).hitches,
    max_draw_calls: Math.max(...windows.map((w) => w.draw_calls)),
    over_budget_windows: windows.filter((w) => w.over_budget).length,
  };
}

// GPU time per frame from EXT_disjoint_timer_query_webgl2, where the browser offers it: one query
// at a time (results arrive a frame or more later), dropped when the GPU clock was disjoint.
export class GPUTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl?.getExtension?.("EXT_disjoint_timer_query_webgl2") ?? null;
    this.active = null;
    this.pending = [];
    this.samples = [];
  }

  begin() {
    if (!this.ext || this.active || this.pending.length > 2) return;
    this.active = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }

  end() {
    const { gl, ext } = this;
    if (!ext) return;
    if (this.active) {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      this.pending.push(this.active);
      this.active = null;
    }
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = this.pending.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
  }

  // The mean of the samples since the last call, or null.
  take() {
    if (!this.samples.length) return null;
    const mean = this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
    this.samples.length = 0;
    return mean;
  }

  dispose() {
    for (const query of [...this.pending, this.active].filter(Boolean)) this.gl.deleteQuery(query);
    this.pending.length = 0;
    this.active = null;
  }
}

// The p-th percentile (0 to 1) of a list of frame times.
export function percentile(times, p) {
  if (!times.length) return 0;
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export class FrameStats {
  // `visible` false: collect the numbers without showing the readout (an automated run reads them
  // through snapshot, history and summary).
  // `memoryBudgetMB`: flag the GPU memory line when the scene's estimate goes over this many megabytes.
  constructor(
    renderer,
    {
      parent = document.body,
      every = 500,
      view = null,
      memoryEvery = 2000,
      visible = true,
      memoryBudgetMB = null,
    } = {},
  ) {
    this.memoryBudgetMB = memoryBudgetMB > 0 ? memoryBudgetMB : null;
    this.renderer = renderer;
    this.info = renderer.info;
    this.every = every;
    this.view = view;
    this.memoryEvery = memoryEvery;
    this.frames = 0;
    this.since = null;
    this.previous = null;
    this.times = [];
    this.hitches = 0;
    this.calls = 0;
    this.triangles = 0;
    this.memory = null;
    this.memoryAt = -Infinity;
    this.last = null;
    this.windows = [];
    this.hitchLog = [];
    this.paused = 0;
    this.renderTimes = [];
    this.renderStart = 0;
    this.gpu = new GPUTimer(renderer.getContext?.());
    // Main-thread stalls of 50 ms or more (garbage collection, shader compiles), where reported.
    this.longTasks = null;
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes("longtask")) {
      this.longTasks = 0;
      this.observer = new PerformanceObserver((list) => {
        this.longTasks += list.getEntries().length;
      });
      this.observer.observe({ entryTypes: ["longtask"] });
    }
    this.el = document.createElement("div");
    this.el.className = "frame-stats";
    this.el.setAttribute("aria-hidden", "true");
    Object.assign(this.el.style, {
      position: "fixed",
      left: "8px",
      bottom: "8px",
      zIndex: 50,
      padding: "4px 8px",
      font: "12px/1.4 ui-monospace, monospace",
      color: "#e8edf2",
      background: "rgba(10, 14, 20, 0.82)",
      borderRadius: "4px",
      pointerEvents: "none",
      whiteSpace: "pre",
    });
    this.visible = visible !== false;
    if (!this.visible) this.el.style.display = "none";
    parent.append(this.el);
    this.autoReset = this.info.autoReset;
    this.info.autoReset = false;
    if (view) {
      view.passDraws = {};
      // (the readout is reachable from the view: `__jev.view.frameStats.toCSV()` in the console)
      view.frameStats = this;
    }
    // The shadow maps' share: Three renders them inside the frame's scene passes, so count around them.
    this.shadowDraws = null;
    const shadowMap = renderer.shadowMap;
    if (view && typeof shadowMap?.render === "function") {
      const original = shadowMap.render;
      this.shadowDraws = 0;
      shadowMap.render = (...args) => {
        const before = this.info.render.calls;
        try {
          return original.apply(shadowMap, args);
        } finally {
          this.shadowDraws += this.info.render.calls - before;
        }
      };
      this.unwrapShadows = () => {
        shadowMap.render = original;
      };
    }
  }

  begin() {
    this.info.reset();
    if (this.shadowDraws !== null) this.shadowDraws = 0;
    this.gpu.begin();
    this.renderStart = performance.now();
  }

  // The scene's GPU memory and the renderer's resource counts, refreshed every `memoryEvery` ms.
  sampleMemory(now) {
    if (!this.view || now - this.memoryAt < this.memoryEvery) return this.memory;
    this.memoryAt = now;
    const estimate = estimateGPUMemory(this.view.scene, { targets: viewTargets(this.view) });
    const heap = globalThis.performance?.memory?.usedJSHeapSize;
    this.memory = {
      ...estimate,
      renderer: { ...this.info.memory, programs: this.info.programs?.length ?? 0 },
      heap_bytes: Number.isFinite(heap) ? heap : null,
    };
    return this.memory;
  }

  // `now` in milliseconds (the frame loop's timestamp). Returns the text shown, when it changes.
  end(now) {
    this.renderTimes.push(performance.now() - this.renderStart);
    this.gpu.end();
    this.calls = this.info.render.calls;
    this.triangles = this.info.render.triangles;
    if (this.since === null) {
      this.since = this.previous = now;
      return null;
    }
    const frameMs = now - this.previous;
    // A timestamp that is not a number or runs backwards is no frame at all, and a gap of a second
    // or more is a pause (the tab was hidden): neither is a hitch or the window's worst frame.
    if (!(frameMs >= 0)) return null;
    this.previous = now;
    if (frameMs >= PAUSE_MS) {
      this.paused++;
      this.since += frameMs; // (the window's clock skips the pause too)
      return null;
    }
    this.times.push(frameMs);
    if (frameMs > HITCH_MS) {
      this.hitches++;
      this.hitchLog.push({ at_ms: now, frame_ms: frameMs });
      if (this.hitchLog.length > HITCH_LOG) this.hitchLog.shift();
    }
    this.frames++;
    const elapsed = now - this.since;
    if (elapsed < this.every) return null;
    const fps = (this.frames * 1000) / elapsed;
    const cpu = this.renderTimes.reduce((a, b) => a + b, 0) / Math.max(1, this.renderTimes.length);
    const gpu = this.gpu.take();
    const timing = [`CPU ${cpu.toFixed(1)} ms`];
    if (gpu !== null) timing.push(`GPU ${gpu.toFixed(1)} ms`);
    if (this.longTasks !== null) timing.push(`${this.longTasks} long tasks`);
    // (`?adaptive=1` has lowered the resolution: render/adaptive-resolution.js)
    const scale = this.view?.resolutionScale;
    if (scale > 0 && scale < 1) timing.push(`resolution ${Math.round(scale * 100)}%`);
    const lines = [
      `${fps.toFixed(0)} fps  ${(elapsed / this.frames).toFixed(1)} ms`,
      `${this.calls} draws  ${(this.triangles / 1e6).toFixed(2)} M tris${this.calls > DRAW_BUDGET ? `  over ${DRAW_BUDGET}` : ""}`,
      `p95 ${percentile(this.times, 0.95).toFixed(1)} ms  worst ${Math.max(...this.times).toFixed(1)} ms  ${this.hitches} hitches`,
      `render ${timing.join("  ")}`,
    ];
    const passes = this.view?.passDraws;
    const mirror = passes && Number.isFinite(passes.mirror) ? passes.mirror : 0,
      prepass = this.view?.post?.prepassDraws ?? 0;
    if (mirror > 0 || this.shadowDraws !== null || prepass > 0) {
      const parts = [];
      if (mirror > 0) parts.push(`mirror ${mirror}`);
      if (this.shadowDraws !== null) parts.push(`shadow ${this.shadowDraws}`);
      if (prepass > 0) parts.push(`prepass ${prepass}`);
      const rest = this.calls - mirror - (this.shadowDraws ?? 0) - prepass;
      lines.push(`${parts.join("  ")}  view ${rest} draws`);
    }
    const memory = this.sampleMemory(now);
    const overMemory = !!memory && this.memoryBudgetMB !== null && megabytes(memory.total_bytes) > this.memoryBudgetMB;
    // how many scenery chunks show their detailed mesh and how many their distant one
    const detail = this.view?.lodReport?.() ?? null;
    if (detail?.chunks > 0)
      lines.push(
        `scenery ${detail.near} near  ${detail.far} far${detail.detail_scale !== 1 ? `  detail x${detail.detail_scale}` : ""}`,
      );
    if (memory) {
      const { renderer } = memory;
      lines.push(
        `GPU ${megabytes(memory.total_bytes) < 1024 ? `${megabytes(memory.total_bytes).toFixed(0)} MB` : formatBytes(memory.total_bytes)}${overMemory ? `  over ${this.memoryBudgetMB} MB` : ""}  ${renderer.geometries} geo  ${renderer.textures} tex  ${renderer.programs} prog`,
      );
      if (memory.heap_bytes !== null) lines.push(`JS heap ${megabytes(memory.heap_bytes).toFixed(0)} MB`);
    }
    // (the last line, so the lines above keep their places)
    lines.push(`1% low ${lowFps(this.times).toFixed(0)} fps  jitter ${jitter(this.times).toFixed(1)} ms`);
    this.last = {
      at_ms: now,
      low_fps: lowFps(this.times),
      jitter_ms: jitter(this.times),
      paused: this.paused,
      fps,
      frame_ms: elapsed / this.frames,
      p95_ms: percentile(this.times, 0.95),
      worst_ms: Math.max(...this.times),
      hitches: this.hitches,
      draw_calls: this.calls,
      triangles: this.triangles,
      over_budget: this.calls > DRAW_BUDGET,
      cpu_ms: cpu,
      gpu_ms: gpu,
      long_tasks: this.longTasks,
      resolution_scale: this.view?.resolutionScale ?? 1,
      mirror_draws: passes?.mirror ?? null,
      shadow_draws: this.shadowDraws,
      prepass_draws: prepass,
      gpu_memory_bytes: memory?.total_bytes ?? null,
      over_memory_budget: overMemory,
      lod_near: detail?.near ?? null,
      lod_far: detail?.far ?? null,
      heap_bytes: memory?.heap_bytes ?? null,
    };
    this.windows.push(this.last);
    if (this.windows.length > HISTORY) this.windows.shift();
    this.el.textContent = lines.join("\n");
    this.frames = 0;
    this.times.length = 0;
    this.renderTimes.length = 0;
    this.since = now;
    return this.el.textContent;
  }

  // The last refreshed window's numbers (null before the first refresh), as plain data.
  snapshot() {
    return this.last ? { ...this.last } : null;
  }

  // The refreshed windows so far (the latest HISTORY of them), oldest first, as plain data.
  history() {
    return this.windows.map((w) => ({ ...w }));
  }

  // The run so far in one record (summarizeStats), or null before the first refresh.
  summary() {
    return summarizeStats(this.windows);
  }

  // The history as CSV text, for a spreadsheet or a plot.
  toCSV() {
    return statsCSV(this.windows);
  }

  // The latest hitches (frames over HITCH_MS): when each happened and how long it took.
  hitchesLog() {
    return this.hitchLog.map((h) => ({ ...h }));
  }

  // Show or hide the readout; the numbers are collected either way.
  setVisible(visible) {
    this.visible = !!visible;
    this.el.style.display = this.visible ? "" : "none";
    return this.visible;
  }

  dispose() {
    this.info.autoReset = this.autoReset;
    this.gpu.dispose();
    this.observer?.disconnect();
    this.unwrapShadows?.();
    if (this.view) {
      delete this.view.passDraws;
      if (this.view.frameStats === this) delete this.view.frameStats;
    }
    this.el.remove();
  }
}
