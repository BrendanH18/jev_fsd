// A small live readout for checking rendering cost while driving in a visible browser (`?stats=1`):
// frames per second and frame time from the page's own frame loop, and the whole frame's draw
// calls and triangles, shadows, the wet-road mirror and post-processing included. Three resets its
// counters at every render call (post-processing makes several a frame), so the readout takes over
// the reset: begin() before the frame's rendering, end() after it.
export class FrameStats {
  constructor(renderer, { parent = document.body, every = 500 } = {}) {
    this.info = renderer.info;
    this.every = every;
    this.frames = 0;
    this.since = null;
    this.calls = 0;
    this.triangles = 0;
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
  }

  begin() {
    this.info.reset();
  }

  // `now` in milliseconds (the frame loop's timestamp). Returns the text shown, when it changes.
  end(now) {
    this.calls = this.info.render.calls;
    this.triangles = this.info.render.triangles;
    if (this.since === null) {
      this.since = now;
      return null;
    }
    this.frames++;
    const elapsed = now - this.since;
    if (elapsed < this.every) return null;
    const fps = (this.frames * 1000) / elapsed;
    this.el.textContent = `${fps.toFixed(0)} fps  ${(elapsed / this.frames).toFixed(1)} ms\n${this.calls} draws  ${(this.triangles / 1e6).toFixed(2)} M tris`;
    this.frames = 0;
    this.since = now;
    return this.el.textContent;
  }

  dispose() {
    this.info.autoReset = this.autoReset;
    this.el.remove();
  }
}
