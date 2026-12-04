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
  retryS: 10, // a step up undone within this long counts as a failed try
  maxFastS: 64, // the longest wait before another try, after failed ones doubled it
  log: 20, // how many of the latest changes are kept (snapshot)
};

// Options a caller passed, brought to values the stepping can work with: a step and a floor inside
// (0, 1], the slow threshold above the fast one, positive waits. Anything else falls back to ADAPTIVE.
export function adaptiveOptions(options = {}) {
  const o = { ...ADAPTIVE };
  const positive = (key) => {
    if (Number.isFinite(options[key]) && options[key] > 0) o[key] = options[key];
  };
  for (const key of ["slowMs", "fastMs", "slowS", "fastS", "retryS", "maxFastS"]) positive(key);
  if (options.step > 0 && options.step <= 1) o.step = options.step;
  if (options.floor > 0 && options.floor <= 1) o.floor = options.floor;
  if (options.smoothing > 0 && options.smoothing <= 1) o.smoothing = options.smoothing;
  if (Number.isInteger(options.log) && options.log >= 0) o.log = options.log;
  if (!(o.fastMs < o.slowMs)) {
    o.slowMs = ADAPTIVE.slowMs;
    o.fastMs = ADAPTIVE.fastMs;
  }
  o.maxFastS = Math.max(o.maxFastS, o.fastS);
  return o;
}

// The pixel ratio a preset asks for on this display (as SceneView.setQuality sets it).
export function presetPixelRatio(quality, dpr = globalThis.devicePixelRatio) {
  const q = QUALITY[quality] ?? QUALITY.high;
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, q.pixelRatio) : 1;
}

export class AdaptiveResolution {
  constructor(view, options = {}) {
    this.view = view;
    this.options = adaptiveOptions(options);
    this.scale = 1;
    this.clock = 0; // seconds of frames seen
    this.wait = this.options.fastS; // seconds of quick frames the next step up needs
    this.raisedAt = null; // when the last step up was made
    this.changes = [];
    this.average = null;
    this.slowFor = 0;
    this.fastFor = 0;
    this.applied = null; // the pixel ratio this set last
    // (reachable from the view: `__jev.view.adaptive.snapshot()` in the console)
    if (view) view.adaptive = this;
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
    this.clock += s;
    if (this.average > o.slowMs) {
      this.slowFor += s;
      this.fastFor = 0;
    } else if (this.average < o.fastMs) {
      this.fastFor += s;
      this.slowFor = 0;
    } else this.slowFor = this.fastFor = 0;
    if (this.slowFor >= o.slowS && this.scale > o.floor) {
      // A step up that had to be undone this soon was one step too many for this machine: wait
      // twice as long before trying it again, so the resolution does not flip back and forth.
      if (this.raisedAt !== null && this.clock - this.raisedAt <= o.retryS)
        this.wait = Math.min(o.maxFastS, this.wait * 2);
      this.raisedAt = null;
      this.set(Math.max(o.floor, this.scale - o.step));
    } else if (this.fastFor >= this.wait && this.scale < 1) {
      this.set(Math.min(1, this.scale + o.step));
      this.raisedAt = this.clock;
    } else if (this.raisedAt !== null && this.clock - this.raisedAt > o.retryS) {
      // (the step up held: the next one waits the usual time again)
      this.raisedAt = null;
      this.wait = o.fastS;
    }
    return this.scale;
  }

  // The state as plain data: the scale, the smoothed frame time, how long frames have run slow or
  // quick, the wait the next step up needs and the latest changes (seconds of frames seen, from, to).
  snapshot() {
    return {
      scale: this.scale,
      average_ms: this.average,
      slow_for_s: this.slowFor,
      fast_for_s: this.fastFor,
      step_up_wait_s: this.wait,
      changes: this.changes.map((change) => ({ ...change })),
    };
  }

  // Stop adapting: put the preset's own pixel ratio back if this had lowered it.
  dispose() {
    if (this.scale !== 1 && this.applied !== null && this.view.renderer.getPixelRatio() === this.applied) {
      this.view.renderer.setPixelRatio(presetPixelRatio(this.view.quality));
      this.view.resolutionScale = 1;
      this.view.resize();
    }
    this.reset();
    if (this.view.adaptive === this) delete this.view.adaptive;
  }

  set(scale) {
    if (this.options.log > 0) {
      this.changes.push({ at_s: Number(this.clock.toFixed(3)), from: this.scale, to: scale });
      if (this.changes.length > this.options.log) this.changes.shift();
    }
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
    this.wait = this.options.fastS;
    this.raisedAt = null;
    this.view.resolutionScale = 1;
  }
}
