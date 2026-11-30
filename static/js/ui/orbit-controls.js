// Bind only the driving canvas: HUD buttons and minimap gestures retain their own behavior.
//
// Drag to orbit, pinch or scroll to zoom, double-click or double-tap to recentre; with the view
// focused, Shift and the arrows orbit and + or − zoom.
export const TAP_MS = 260;
export const DOUBLE_TAP_MS = 380;
export const TAP_SLOP_PX = 10;

// Tracks taps (short presses that barely move) and reports the second of two close together.
export class TapTracker {
  constructor() {
    this.down = new Map();
    this.last = null;
  }
  start(id, x, y, t) {
    this.down.set(id, { x, y, t, moved: false });
  }
  move(id, x, y) {
    const d = this.down.get(id);
    if (d && Math.hypot(x - d.x, y - d.y) > TAP_SLOP_PX) d.moved = true;
  }
  cancel(id) {
    this.down.delete(id);
    this.last = null;
  }
  // Whether this release completes a double tap.
  end(id, x, y, t, touches) {
    const d = this.down.get(id);
    this.down.delete(id);
    if (!d || d.moved || touches > 0 || t - d.t > TAP_MS) {
      if (d) this.last = null;
      return false;
    }
    const previous = this.last;
    if (previous && t - previous.t <= DOUBLE_TAP_MS && Math.hypot(x - previous.x, y - previous.y) <= TAP_SLOP_PX * 3) {
      this.last = null;
      return true;
    }
    this.last = { x, y, t };
    return false;
  }
}

export class OrbitControls {
  // `release`: called once every finger or button has let go (the view may coast on: orbit-camera.js)
  constructor(canvas, { rotate, zoom, pinch, recenter = null, release: letGo = null }) {
    this.points = new Map();
    this.taps = new TapTracker();
    let multiTouch = false;
    const gesture = () => {
      const points = [...this.points.values()];
      const [a, b] = points;
      return b
        ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.hypot(a.x - b.x, a.y - b.y) }
        : a
          ? { ...a, span: 0 }
          : null;
    };
    const clear = () => {
      for (const id of this.points.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
      this.points.clear();
      canvas.classList.remove("orbit-dragging");
    };
    canvas.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || this.points.size >= 2) return;
      canvas.focus({ preventScroll: true });
      this.points.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      multiTouch ||= this.points.size > 1;
      this.taps.start(ev.pointerId, ev.clientX, ev.clientY, ev.timeStamp);
      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch (error) {
        if (error.name !== "NotFoundError") throw error;
      }
      canvas.classList.add("orbit-dragging");
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!this.points.has(ev.pointerId)) return;
      this.taps.move(ev.pointerId, ev.clientX, ev.clientY);
      const before = gesture();
      this.points.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      const after = gesture();
      if (before.span > 2 && after.span > 2) pinch(before.span / after.span);
      if (after.x !== before.x || after.y !== before.y) rotate(after.x - before.x, after.y - before.y);
    });
    const release = (ev) => {
      if (!this.points.delete(ev.pointerId)) return;
      if (canvas.hasPointerCapture(ev.pointerId)) canvas.releasePointerCapture(ev.pointerId);
      if (ev.type !== "pointerup" || multiTouch) this.taps.cancel(ev.pointerId);
      else if (this.taps.end(ev.pointerId, ev.clientX, ev.clientY, ev.timeStamp, this.points.size)) recenter?.();
      if (!this.points.size) {
        multiTouch = false;
        canvas.classList.remove("orbit-dragging");
        letGo?.(ev.type === "pointerup");
      }
    };
    canvas.addEventListener("pointerup", release);
    canvas.addEventListener("pointercancel", release);
    canvas.addEventListener("lostpointercapture", release);
    canvas.addEventListener(
      "wheel",
      (ev) => {
        if (ev.ctrlKey || ev.metaKey) return; // Keep browser zoom available.
        ev.preventDefault();
        zoom(ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? canvas.clientHeight : 1));
      },
      { passive: false },
    );
    canvas.addEventListener("keydown", (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
      // + and − zoom (the keys beside Backspace, with or without Shift, and the keypad's).
      if (["+", "=", "-", "_"].includes(ev.key)) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        zoom(ev.key === "-" || ev.key === "_" ? 160 : -160);
        return;
      }
      // Shift+arrows orbit; plain arrows remain driving inputs.
      if (!ev.shiftKey) return;
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      rotate(
        ev.key === "ArrowLeft" ? -24 : ev.key === "ArrowRight" ? 24 : 0,
        ev.key === "ArrowUp" ? -24 : ev.key === "ArrowDown" ? 24 : 0,
      );
    });
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) clear();
    });
  }
}
