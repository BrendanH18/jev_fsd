// A heading-up street view for driving and a north-up overview for choosing a destination.

// (`marks`: how a kind of vehicle is marked, "emergency" or "transit"; the features that draw those kinds
// say so in their views, render/feature-views.js)
const NO_MARKS = new Map();
// How many metres the heading-up view spans across its shorter side, nearest first; + and − step through.
export const FOLLOW_SPANS_M = Object.freeze([90, 175, 350]);
const FOLLOW_SPAN_M = 175;
const SCALE_STEPS_M = [10, 20, 25, 50, 100, 200, 250, 500];

// The backing store follows the display's pixel ratio (capped), so the map stays sharp on HiDPI screens
// while every coordinate stays in CSS pixels.
export function minimapPixelRatio(ratio = globalThis.devicePixelRatio) {
  return Number.isFinite(ratio) && ratio > 1 ? Math.min(3, ratio) : 1;
}

// A round scale-bar length near a quarter of the view, for metres per CSS pixel `mPerPx`.
export function scaleBar(mPerPx, widthPx) {
  if (!(mPerPx > 0) || !(widthPx > 0)) return null;
  const target = mPerPx * widthPx * 0.25;
  const metres = SCALE_STEPS_M.reduce((best, step) =>
    Math.abs(step - target) < Math.abs(best - target) ? step : best,
  );
  return { metres, px: metres / mPerPx };
}

export class Minimap {
  constructor(
    canvas,
    map,
    onClick,
    { onClearRoute = null, clearButton = null, modeButton = null, onModeChange = null, onZoom = null } = {},
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.map = map;
    this._onClearRoute = onClearRoute;
    this.clearButton = clearButton || canvas.parentElement?.querySelector("#clear-route") || null;
    this.modeButton = modeButton;
    this.onModeChange = onModeChange;
    this.onZoom = onZoom;
    this.expanded = !modeButton;
    this.compactSize = [canvas.width, canvas.height];
    this.logical = [canvas.width, canvas.height];
    this.followSpan = FOLLOW_SPAN_M;
    const [x0, , , y1] = map.extent;
    this.x0 = x0;
    this.y1 = y1;
    this.extent = map.extent;
    this.roads = document.createElement("canvas");
    this._onPick = onClick;
    this.syncSize();
    this._events = new AbortController();
    const { signal } = this._events;
    this.clearButton?.addEventListener("click", () => this._onClearRoute?.(), { signal });
    modeButton?.addEventListener("click", () => this.setExpanded(!this.expanded), { signal });
    const panel = modeButton?.closest("[data-map-view]");
    panel?.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape" && this.setExpanded(false)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "click",
      (ev) => {
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        if (this.setExpanded(true)) return;
        const px = (ev.clientX - rect.left) * (this.width / rect.width);
        const py = (ev.clientY - rect.top) * (this.height / rect.height);
        this.pick(px, py);
      },
      { signal },
    );
    canvas.addEventListener(
      "wheel",
      (ev) => {
        if (this.expanded || !ev.deltaY) return;
        ev.preventDefault();
        this.zoomBy(ev.deltaY < 0 ? -1 : 1);
      },
      { signal, passive: false },
    );
  }

  // Steps the heading-up view nearer (-1) or farther (+1); returns whether the span changed.
  zoomBy(step) {
    if (this._events.signal.aborted || this.expanded) return false;
    const i = FOLLOW_SPANS_M.indexOf(this.followSpan);
    return this.setFollowSpan(
      FOLLOW_SPANS_M[Math.min(FOLLOW_SPANS_M.length - 1, Math.max(0, (i < 0 ? 1 : i) + Math.sign(step)))],
    );
  }

  // Sets the heading-up view's span to one of FOLLOW_SPANS_M; returns whether it changed.
  setFollowSpan(span) {
    if (this._events.signal.aborted || !FOLLOW_SPANS_M.includes(span) || span === this.followSpan) return false;
    this.followSpan = span;
    this.width = null; // (re-derive the zoom and redraw the street base at the new detail)
    this.syncSize();
    this.canvas.setAttribute("aria-description", `About ${span} metres across`);
    this.onZoom?.(span);
    return true;
  }

  resetZoom() {
    return this.setFollowSpan(FOLLOW_SPAN_M);
  }

  // The map's size in CSS pixels, the space every minimap coordinate uses.
  logicalSize() {
    return [...this.logical];
  }

  setExpanded(expanded) {
    if (this._events.signal.aborted || !this.modeButton || this.expanded === expanded) return false;
    this.expanded = expanded;
    this.modeButton.closest("[data-map-view]").dataset.mapView = expanded ? "overview" : "follow";
    this.modeButton.setAttribute("aria-expanded", String(expanded));
    this.modeButton.textContent = expanded ? "Follow car" : "Full map";
    this.canvas.setAttribute("aria-label", expanded ? "Destination map, north up" : "Route minimap, heading up");
    this.logical = expanded ? [480, 480] : [...this.compactSize];
    this.syncSize();
    this.canvas.focus({ preventScroll: true });
    this.onModeChange?.(expanded);
    return true;
  }

  syncSize() {
    const [w, h] = this.logical;
    const ratio = minimapPixelRatio();
    if (this._events?.signal.aborted || (w === this.width && h === this.height && ratio === this.ratio)) return;
    this.width = w;
    this.height = h;
    this.ratio = ratio;
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    this.routePoints = null;
    this.routePath = null;
    const [x0, y0, x1, y1] = this.extent;
    const dx = x1 - x0,
      dy = y1 - y0;
    this.scale = dx > 0 && dy > 0 ? Math.min(w / dx, h / dy) : 0;
    this.ox = this.scale > 0 ? (w - dx * this.scale) / 2 : 0;
    this.oy = this.scale > 0 ? (h - dy * this.scale) / 2 : 0;
    // Keep the static base sharp at street scale without allocating a city-sized texture.
    this.zoom = this.scale ? Math.max(1, Math.min(w, h) / this.followSpan / this.scale) : 1;
    const detail = Math.min((this.expanded ? 1 : this.zoom) * ratio, 2048 / Math.max(w, h));
    this.roads.width = Math.round(w * detail);
    this.roads.height = Math.round(h * detail);
    if (this.scale > 0) this.drawRoads();
  }

  dispose() {
    this._events.abort();
    this._onPick = null;
    this._onClearRoute = null;
    this.scale = 0;
    if (this.clearButton) this.clearButton.hidden = true;
    this.roads.width = this.roads.height = 0;
    this.routePoints = null;
    this.routePath = null;
  }

  // Sets a destination at a canvas pixel when it lies on the map, for pointer and keyboard alike.
  pick(px, py) {
    return this.pickKeyboard(px, py);
  }

  // The keyboard marker is clamped to pxBounds(), whose edges can convert back a rounding step
  // outside the extent, so it is checked in pixels and clamped to the extent in world coordinates.
  pickKeyboard(px, py) {
    if (!this.expanded) return false;
    const [left, top, right, bottom] = this.pxBounds();
    if (!(this._onPick && this.scale > 0 && px >= left && px <= right && py >= top && py <= bottom)) return false;
    const [x0, y0, x1, y1] = this.extent;
    const [x, y] = this.toWorld(px, py);
    this._onPick([Math.min(x1, Math.max(x0, x)), Math.min(y1, Math.max(y0, y))]);
    this.setExpanded(false);
    return true;
  }

  // The map's projected rectangle in canvas pixels, inside any letterbox.
  pxBounds() {
    this.syncSize();
    if (!this.scale) return [0, 0, 0, 0];
    const [x0, y0, x1, y1] = this.extent;
    return [this.ox, this.oy, this.ox + (x1 - x0) * this.scale, this.oy + (y1 - y0) * this.scale];
  }

  onClearRoute(fn) {
    this._onClearRoute = fn;
  }

  toPx(x, y) {
    return [this.ox + (x - this.x0) * this.scale, this.oy + (this.y1 - y) * this.scale];
  }
  toWorld(px, py) {
    return [this.x0 + (px - this.ox) / this.scale, this.y1 - (py - this.oy) / this.scale];
  }

  trace(path, points) {
    for (const [i, [x, y]] of points.entries()) {
      const [px, py] = this.toPx(x, y);
      if (i === 0) path.moveTo(px, py);
      else path.lineTo(px, py);
    }
  }

  drawRoads() {
    const c = this.roads.getContext("2d");
    if (!c) return;
    c.save();
    c.scale(this.roads.width / this.width, this.roads.height / this.height);
    const detail = this.expanded ? 1 : this.zoom;
    c.fillStyle = "#11151c";
    c.fillRect(0, 0, this.width, this.height);
    const [x0, y0, x1, y1] = this.extent;
    c.beginPath();
    c.rect(this.ox, this.oy, (x1 - x0) * this.scale, (y1 - y0) * this.scale);
    c.clip();
    c.fillStyle = "#171d26";
    c.fillRect(0, 0, this.width, this.height);

    for (const area of this.map.parks ?? []) {
      if (area.closed) {
        c.fillStyle = area.kind === "water" ? "#213b51" : "#253b31";
        c.beginPath();
        for (const ring of area.rings) this.trace(c, ring);
        c.fill("evenodd");
      }
      if (area.lines?.length) {
        c.strokeStyle = "#325979";
        c.lineWidth = 1.5 / detail;
        c.beginPath();
        for (const line of area.lines) this.trace(c, line);
        c.stroke();
      }
    }
    c.fillStyle = "#1c222c";
    for (const b of this.map.pack.buildings ?? []) {
      c.beginPath();
      this.trace(c, b.pts);
      c.fill();
    }
    c.lineCap = "round";
    // Arterials stay visible where minor streets meet them.
    const minor = (e) => e.cls === "residential" || e.cls === "living_street";
    for (const isMinor of [true, false]) {
      c.strokeStyle = isMinor ? "#3a4250" : "#586275";
      for (const e of this.map.edges.values()) {
        if (minor(e) !== isMinor) continue;
        c.lineWidth = Math.max(1 / detail, e.width * this.scale * 0.8);
        c.beginPath();
        this.trace(c, e.pts);
        c.stroke();
      }
    }
    if (this.map.rail?.tracks?.length) {
      c.strokeStyle = "#b29479";
      c.lineWidth = 1 / detail;
      c.setLineDash([2 / detail, 3 / detail]);
      c.beginPath();
      for (const track of this.map.rail.tracks) this.trace(c, track.pts);
      c.stroke();
      c.setLineDash([]);
    }
    for (const inter of this.map.intersections.values()) {
      const [px, py] = this.toPx(inter.x, inter.y);
      c.fillStyle = "#e0b33c";
      c.beginPath();
      c.arc(px, py, 1.6 / detail, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  drawCompass(c, rotation) {
    const x = this.width - 14,
      y = 18;
    c.save();
    c.fillStyle = "rgba(11, 14, 19, 0.72)";
    c.beginPath();
    c.arc(x, y, 10, 0, Math.PI * 2);
    c.fill();
    c.translate(x, y);
    c.rotate(rotation);
    c.fillStyle = "#d6e2ea";
    c.beginPath();
    c.moveTo(0, -9);
    c.lineTo(-3, -4);
    c.lineTo(3, -4);
    c.closePath();
    c.fill();
    c.rotate(-rotation);
    c.font = "700 8px system-ui, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("N", 0, 1);
    c.restore();
  }

  draw({ ego, npcs = [], route = null, destination = null, marks = NO_MARKS }) {
    if (this._events.signal.aborted) return;
    // (nothing to see: a hidden tab, or a minimap on the page that is not displayed, such as Photo mode)
    if (globalThis.document?.hidden || (this.canvas.isConnected && !this.canvas.getClientRects().length)) return;
    this.syncSize();
    const c = this.ctx;
    if (this.clearButton) {
      const shouldHide = !this.scale || !route || !this._onClearRoute;
      if (this.clearButton.hidden !== shouldHide) this.clearButton.hidden = shouldHide;
    }
    if (!c || !this.scale) return;
    const hasPose = ego && [ego.x, ego.y, ego.psi].every(Number.isFinite);
    const follow = !this.expanded && hasPose;
    const rotation = follow ? ego.psi - Math.PI / 2 : 0;
    const zoom = follow ? this.zoom : 1;
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    c.save();
    if (follow) {
      const [px, py] = this.toPx(ego.x, ego.y);
      c.fillStyle = "#11151c";
      c.fillRect(0, 0, this.width, this.height);
      c.translate(this.width / 2, this.height * 0.64);
      c.rotate(rotation);
      c.scale(zoom, zoom);
      c.translate(-px, -py);
    }
    c.drawImage(this.roads, 0, 0, this.width, this.height);
    if (route) {
      if (this.routePoints !== route.pts) {
        this.routePoints = route.pts;
        this.routePath = new Path2D();
        this.trace(this.routePath, route.pts);
      }
      c.save();
      c.lineCap = "round";
      c.lineJoin = "round";
      c.strokeStyle = "#11263b";
      c.lineWidth = 4 / zoom;
      c.stroke(this.routePath);
      c.strokeStyle = "#4cc2ff";
      c.lineWidth = 2 / zoom;
      c.stroke(this.routePath);
      c.restore();
    } else {
      this.routePoints = null;
      this.routePath = null;
    }
    const [left, top, right, bottom] = this.pxBounds();
    c.save();
    c.beginPath();
    c.rect(left, top, right - left, bottom - top);
    c.clip();
    for (const n of npcs) {
      const [px, py] = this.toPx(n.x, n.y);
      if (!(px >= left && px <= right && py >= top && py <= bottom)) continue;
      const mark = marks.get(n.kind);
      if (mark === "emergency") {
        if (n.siren) {
          c.strokeStyle = "rgba(255, 79, 216, 0.65)";
          c.lineWidth = 1.2 / zoom;
          c.beginPath();
          c.arc(px, py, 4.5 / zoom, 0, Math.PI * 2);
          c.stroke();
        }
        c.fillStyle = "#ff4fd8";
        c.beginPath();
        c.arc(px, py, 2.5 / zoom, 0, Math.PI * 2);
        c.fill();
      } else if (mark === "transit") {
        c.fillStyle = "#38d9f5";
        c.fillRect(px - 2 / zoom, py - 2 / zoom, 4 / zoom, 4 / zoom);
      } else if (n.kind === "bike") {
        c.fillStyle = "#9be564";
        c.beginPath();
        c.arc(px, py, 1.7 / zoom, 0, Math.PI * 2);
        c.fill();
      } else {
        c.fillStyle = "#ffd166";
        c.fillRect(px - 1.5 / zoom, py - 1.5 / zoom, 3 / zoom, 3 / zoom);
      }
    }
    if (destination?.every(Number.isFinite)) {
      const [px, py] = this.toPx(destination[0], destination[1]);
      c.strokeStyle = "#57d27f";
      c.lineWidth = 2 / zoom;
      c.beginPath();
      c.arc(px, py, 5 / zoom, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = "#57d27f";
      c.fillRect(px - 1 / zoom, py - 1 / zoom, 2 / zoom, 2 / zoom);
    }
    if (hasPose) {
      const [px, py] = this.toPx(ego.x, ego.y);
      c.save();
      c.translate(px, py);
      c.rotate(-ego.psi);
      if (follow) c.scale(1 / zoom, 1 / zoom);
      c.fillStyle = "#4cc2ff";
      c.beginPath();
      c.moveTo(7, 0);
      c.lineTo(-5, 4);
      c.lineTo(-5, -4);
      c.closePath();
      c.strokeStyle = "#102530";
      c.lineWidth = 2;
      c.lineJoin = "round";
      c.stroke();
      c.fill();
      c.restore();
    }
    c.restore();
    c.restore();
    this.drawCompass(c, rotation);
    if (follow) this.drawScale(c, zoom);
  }

  // A scale bar in the heading-up view's lower left, so the zoom level reads in metres.
  drawScale(c, zoom) {
    const bar = scaleBar(1 / (this.scale * zoom), this.width);
    if (!bar) return;
    const x = 8,
      y = this.height - 9;
    c.save();
    c.strokeStyle = "rgba(11, 14, 19, 0.85)";
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(x, y - 4);
    c.lineTo(x, y);
    c.lineTo(x + bar.px, y);
    c.lineTo(x + bar.px, y - 4);
    c.stroke();
    c.strokeStyle = "#d6e2ea";
    c.lineWidth = 1.5;
    c.stroke();
    c.font = "600 9px system-ui, sans-serif";
    c.textBaseline = "bottom";
    c.strokeStyle = "rgba(11, 14, 19, 0.85)";
    c.lineWidth = 3;
    c.strokeText(`${bar.metres} m`, x + 3, y - 3);
    c.fillStyle = "#d6e2ea";
    c.fillText(`${bar.metres} m`, x + 3, y - 3);
    c.restore();
  }
}
