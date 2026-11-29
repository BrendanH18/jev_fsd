// A small live readout for checking rendering cost while driving in a visible browser (`?stats=1`):
// frames per second and frame time from the page's own frame loop (with the slowest frames of the
// window and the hitches, frames over HITCH_MS), and the whole frame's draw calls and triangles,
// shadows, the wet-road mirror and post-processing included. Given the view, it also shows the draws
// of the mirror pass apart from the rest, and every few seconds the GPU memory the scene holds
// (gpu-memory.js), the renderer's geometry, texture and shader-program counts, and the page's
// JavaScript heap where the browser reports it. Three resets its counters at every render call
// (post-processing makes several a frame), so the readout takes over the reset: begin() before the
// frame's rendering, end() after it.
import { estimateGPUMemory, megabytes, viewTargets } from "./gpu-memory.js";

export const HITCH_MS = 50;

// The p-th percentile (0 to 1) of a list of frame times.
export function percentile(times, p) {
  if (!times.length) return 0;
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export class FrameStats {
  constructor(renderer, { parent = document.body, every = 500, view = null, memoryEvery = 2000 } = {}) {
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
    parent.append(this.el);
    this.autoReset = this.info.autoReset;
    this.info.autoReset = false;
    if (view) view.passDraws = {};
  }

  begin() {
    this.info.reset();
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
    this.calls = this.info.render.calls;
    this.triangles = this.info.render.triangles;
    if (this.since === null) {
      this.since = this.previous = now;
      return null;
    }
    const frameMs = now - this.previous;
    this.previous = now;
    this.times.push(frameMs);
    if (frameMs > HITCH_MS) this.hitches++;
    this.frames++;
    const elapsed = now - this.since;
    if (elapsed < this.every) return null;
    const fps = (this.frames * 1000) / elapsed;
    const lines = [
      `${fps.toFixed(0)} fps  ${(elapsed / this.frames).toFixed(1)} ms`,
      `${this.calls} draws  ${(this.triangles / 1e6).toFixed(2)} M tris`,
      `p95 ${percentile(this.times, 0.95).toFixed(1)} ms  worst ${Math.max(...this.times).toFixed(1)} ms  ${this.hitches} hitches`,
    ];
    const passes = this.view?.passDraws;
    if (passes && Number.isFinite(passes.mirror) && passes.mirror > 0)
      lines.push(`mirror ${passes.mirror}  view ${this.calls - passes.mirror} draws`);
    const memory = this.sampleMemory(now);
    if (memory) {
      const { renderer } = memory;
      lines.push(
        `GPU ${megabytes(memory.total_bytes).toFixed(0)} MB  ${renderer.geometries} geo  ${renderer.textures} tex  ${renderer.programs} prog`,
      );
      if (memory.heap_bytes !== null) lines.push(`JS heap ${megabytes(memory.heap_bytes).toFixed(0)} MB`);
    }
    this.el.textContent = lines.join("\n");
    this.frames = 0;
    this.times.length = 0;
    this.since = now;
    return this.el.textContent;
  }

  dispose() {
    this.info.autoReset = this.autoReset;
    if (this.view) delete this.view.passDraws;
    this.el.remove();
  }
}
