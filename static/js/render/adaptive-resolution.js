// Opt-in dynamic resolution (`?adaptive=1`): while frames run long, the renderer's pixel ratio steps
// down from the quality preset's (in quarters, to half of it at most) so the frame rate holds; once
// frames are quick again for a while, it steps back up. Only the drawing-buffer size changes: the
// scene, its detail and every effect stay as the preset has them, and the readout (`?stats=1`) shows
// the scale. A frame-time average with a little memory decides, so one slow frame (a shader compile,
// a garbage collection) changes nothing, and a pause or a hidden tab (a jump of a second or more) is
// ignored.
import { QUALITY } from "./post.js";

export const ADAPTIVE = {
  slowMs: 40, // average frame time that counts as running long (25 fps)
  fastMs: 22, // and as quick enough to step back up (45 fps)
  slowS: 1, // seconds of running long before a step down
  fastS: 4, // seconds of quick frames before a step up
  step: 0.25,
  floor: 0.5, // the smallest share of the preset's pixel ratio
  smoothing: 0.1,
};

// The pixel ratio a preset asks for on this display (as SceneView.setQuality sets it).
export function presetPixelRatio(quality, dpr = globalThis.devicePixelRatio) {
  const q = QUALITY[quality] ?? QUALITY.high;
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, q.pixelRatio) : 1;
}

export class AdaptiveResolution {
  constructor(view, options = {}) {
    this.view = view;
    this.options = { ...ADAPTIVE, ...options };
    this.scale = 1;
    this.average = null;
    this.slowFor = 0;
    this.fastFor = 0;
    this.applied = null; // the pixel ratio this set last
  }

  // `ms`: how long the frame took. Returns the scale now in use.
  update(ms) {
    const o = this.options;
    if (!(ms > 0) || ms >= 1000) return this.scale;
    const renderer = this.view.renderer;
    // A quality change (or anything else) set the pixel ratio itself: start again from the preset.
    if (this.applied !== null && renderer.getPixelRatio() !== this.applied) this.reset();
    this.average = this.average === null ? ms : this.average + (ms - this.average) * o.smoothing;
    const s = ms / 1000;
    if (this.average > o.slowMs) {
      this.slowFor += s;
      this.fastFor = 0;
    } else if (this.average < o.fastMs) {
      this.fastFor += s;
      this.slowFor = 0;
    } else this.slowFor = this.fastFor = 0;
    if (this.slowFor >= o.slowS && this.scale > o.floor) this.set(Math.max(o.floor, this.scale - o.step));
    else if (this.fastFor >= o.fastS && this.scale < 1) this.set(Math.min(1, this.scale + o.step));
    return this.scale;
  }

  set(scale) {
    this.scale = scale;
    this.slowFor = this.fastFor = 0;
    this.average = null; // (the new size's frames decide the next step)
    const ratio = presetPixelRatio(this.view.quality) * scale;
    this.view.renderer.setPixelRatio(ratio);
    this.applied = this.view.renderer.getPixelRatio();
    this.view.resolutionScale = scale;
    this.view.resize();
  }

  reset() {
    this.scale = 1;
    this.applied = null;
    this.average = null;
    this.slowFor = this.fastFor = 0;
    this.view.resolutionScale = 1;
  }
}
