// A heading-up street view for driving and a north-up overview for choosing a destination.

import { pointAt } from "../map/mapdata.js";

// (`marks`: how a kind of vehicle is marked, "emergency" or "transit"; the features that draw those kinds
// say so in their views, render/feature-views.js)
const NO_MARKS = new Map();
// How many metres the heading-up view spans across its shorter side, nearest first; + and − step through.
export const FOLLOW_SPANS_M = Object.freeze([90, 175, 350]);
const FOLLOW_SPAN_M = 175;
const SCALE_STEPS_M = [10, 20, 25, 50, 100, 200, 250, 500];

// The map's colours. Each follows a CSS token (hud.css's --map-* and the accent and status tokens), so
// the light HUD theme recolours the map; these are the dark values, used where styles cannot be read.
export const MAP_PALETTE = Object.freeze({
  ground: "#11151c",
  land: "#171d26",
  building: "#1c222c",
  park: "#253b31",
  water: "#213b51",
  shore: "#325979",
  minor: "#3a4250",
  major: "#586275",
  rail: "#b29479",
  junction: "#e0b33c",
  traffic: "#ffd166",
  transit: "#38d9f5",
  emergency: "#ff4fd8",
  bike: "#9be564",
  route: "#4cc2ff",
  routeHalo: "#11263b",
  routeDone: "#3d6d8a",
  destination: "#57d27f",
  ego: "#4cc2ff",
  egoOutline: "#102530",
  text: "#d6e2ea",
  chip: "rgba(11, 14, 19, 0.72)",
  halo: "rgba(11, 14, 19, 0.85)",
});
const PALETTE_TOKENS = Object.freeze({
  ground: "--map-ground",
  land: "--map-land",
  building: "--map-building",
  park: "--map-park",
  water: "--map-water",
  shore: "--map-shore",
  minor: "--map-minor",
  major: "--map-major",
  rail: "--map-rail",
  junction: "--map-junction",
  traffic: "--map-traffic",
  transit: "--map-transit",
  emergency: "--map-emergency",
  bike: "--map-bike",
  route: "--accent",
  routeHalo: "--map-route-halo",
  routeDone: "--map-route-done",
  destination: "--good",
  ego: "--accent",
  text: "--map-text",
  chip: "--map-chip",
  halo: "--map-halo",
});

// The palette from a computed style (getPropertyValue), falling back to MAP_PALETTE for each unset token.
export function readPalette(style) {
  const palette = { ...MAP_PALETTE };
  for (const [name, token] of Object.entries(PALETTE_TOKENS)) {
    const value = style?.getPropertyValue?.(token)?.trim();
    if (value) palette[name] = value;
  }
  return palette;
}

// The nearest named street to a world point within `maxM` metres, or "" (for the overview's readout).
export function nearestStreet(edges, x, y, maxM = 30) {
  let best = "",
    bestD = maxM * maxM;
  for (const edge of edges?.values?.() ?? []) {
    const pts = edge.pts;
    if (!edge.name || !pts?.length) continue;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay] = pts[i],
        [bx, by] = pts[i + 1];
      const dx = bx - ax,
        dy = by - ay,
        len = dx * dx + dy * dy;
      const t = len > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
      const ex = ax + dx * t - x,
        ey = ay + dy * t - y,
        d = ex * ex + ey * ey;
      if (d < bestD) {
        bestD = d;
        best = edge.name;
      }
    }
  }
  return best;
}

// The full map's readout for a spot: the nearest named street and, when the car's place is known, its
// straight-line distance from the car ("Destination near Yew Street · 420 m away", "1.3 km away").
export function spotLine(street, metres = null) {
  const base = street ? `Destination near ${street}` : "Destination off the street grid";
  if (!Number.isFinite(metres) || metres < 0) return base;
  const away = metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`;
  return `${base} · ${away} away`;
}

// The part of a route still ahead of `s` metres along it, as points from the car's place on it.
export function routeAhead(pts, cum, s) {
  if (!Array.isArray(pts) || !Array.isArray(cum) || cum.length !== pts.length || !Number.isFinite(s)) return null;
  if (s <= 0) return pts;
  const start = pointAt(pts, cum, s);
  if (!start) return null;
  const ahead = [start];
  for (let i = 0; i < pts.length; i++) if (cum[i] > s) ahead.push(pts[i]);
  return ahead;
}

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
    {
      onClearRoute = null,
      clearButton = null,
      modeButton = null,
      onModeChange = null,
      onZoom = null,
      northButton = null,
      onNorthUp = null,
      collapseButton = null,
      onCollapse = null,
      hoverLabel = null,
      minIntervalMs = 0,
    } = {},
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.map = map;
    this._onClearRoute = onClearRoute;
    this.clearButton = clearButton || canvas.parentElement?.querySelector("#clear-route") || null;
    this.modeButton = modeButton;
    this.onModeChange = onModeChange;
    this.onZoom = onZoom;
    this.northButton = northButton;
    this.onNorthUp = onNorthUp;
    this.northUp = false;
    this.collapseButton = collapseButton;
    this.onCollapse = onCollapse;
    this.collapsed = false;
    this.hoverLabel = hoverLabel;
    // (the app caps drawing at about 30 a second; a frame with a new view, route or destination draws at once)
    this.minIntervalMs = minIntervalMs;
    this.lastDrawAt = -Infinity;
    this.palette = { ...MAP_PALETTE };
    this.paletteTheme = undefined;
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
    this.refreshPalette();
    this.syncSize();
    this._events = new AbortController();
    const { signal } = this._events;
    this.clearButton?.addEventListener("click", () => this._onClearRoute?.(), { signal });
    modeButton?.addEventListener("click", () => this.setExpanded(!this.expanded), { signal });
    northButton?.addEventListener("click", () => this.setNorthUp(!this.northUp), { signal });
    collapseButton?.addEventListener("click", () => this.setCollapsed(!this.collapsed), { signal });
    // (the overview names the street under the pointer, and refuses the letterbox with its cursor)
    canvas.addEventListener("pointermove", (ev) => this.hoverPointer(ev), { signal });
    canvas.addEventListener("pointerleave", () => this.describe(null), { signal });
    const panel = modeButton?.closest("[data-map-view]");
    panel?.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape" && this.setExpanded(false)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
        // (N, while the driving map has focus, switches between heading up and north up)
        const plain = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
        if (plain && (ev.key === "n" || ev.key === "N") && ev.target === canvas && !this.expanded && this.northButton) {
          ev.preventDefault();
          ev.stopPropagation();
          this.setNorthUp(!this.northUp);
        }
      },
      { signal },
    );
    canvas.addEventListener(
      "click",
      (ev) => {
        const rect = canvas.getBoundingClientRect();
        if (!(rect.width > 0 && rect.height > 0)) return;
        const px = (ev.clientX - rect.left) * (this.width / rect.width);
        const py = (ev.clientY - rect.top) * (this.height / rect.height);
        // (on the driving map, the compass switches between heading up and north up)
        if (!this.expanded && this.northButton && Math.hypot(px - (this.width - 14), py - 18) <= 12) {
          this.setNorthUp(!this.northUp);
          return;
        }
        if (this.setExpanded(true)) return;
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

  // The driving map turns with the car (heading up) unless north-up is chosen; returns whether it changed.
  setNorthUp(on) {
    on = !!on;
    if (this._events.signal.aborted || on === this.northUp) return false;
    this.northUp = on;
    if (this.northButton) {
      this.northButton.setAttribute("aria-pressed", String(on));
      this.northButton.title = on
        ? "The driving map keeps north up; select to turn it with the car"
        : "The driving map turns with the car; select to keep north up";
    }
    if (!this.expanded)
      this.canvas.setAttribute("aria-label", on ? "Route minimap, north up" : "Route minimap, heading up");
    this.lastDrawAt = -Infinity;
    this.onNorthUp?.(on);
    return true;
  }

  // Hides the driving map, leaving its buttons, for more road; returns whether it changed.
  setCollapsed(collapsed) {
    collapsed = !!collapsed;
    if (this._events.signal.aborted || collapsed === this.collapsed) return false;
    if (collapsed && this.expanded) this.setExpanded(false);
    this.collapsed = collapsed;
    const panel = this.canvas.closest?.("[data-map-view]");
    if (panel) panel.dataset.mapHidden = String(collapsed);
    if (this.collapseButton) {
      this.collapseButton.setAttribute("aria-expanded", String(!collapsed));
      this.collapseButton.textContent = collapsed ? "Show map" : "Hide";
      this.collapseButton.setAttribute("aria-label", collapsed ? "Show the driving map" : "Hide the driving map");
    }
    this.lastDrawAt = -Infinity;
    this.onCollapse?.(collapsed);
    return true;
  }

  refreshPalette() {
    const theme = globalThis.document?.documentElement?.dataset?.hudTheme ?? "";
    this.paletteTheme = theme;
    const style = this.canvas.isConnected ? globalThis.getComputedStyle?.(this.canvas) : null;
    this.palette = readPalette(style);
  }

  // The overview's readout for a canvas point (CSS pixels): the street nearest a destination there.
  describe(point) {
    const label = this.hoverLabel;
    if (!label) return "";
    let text = "";
    if (point && this.expanded && this.scale > 0) {
      const [left, top, right, bottom] = this.pxBounds();
      const [px, py] = point;
      if (px < left || px > right || py < top || py > bottom) text = "Outside the map";
      else {
        // (within about 12 pixels of the point, whatever the map's scale)
        const reach = Math.min(80, Math.max(15, 12 / this.scale));
        const [wx, wy] = this.toWorld(px, py);
        const street = nearestStreet(this.map.edges, wx, wy, reach);
        // (and how far it is from the car, as the crow flies)
        const car = this.lastPose;
        text = spotLine(street, car ? Math.hypot(wx - car[0], wy - car[1]) : null);
      }
    }
    if (label.textContent !== text) label.textContent = text;
    label.hidden = !text;
    return text;
  }

  hoverPointer(ev) {
    if (!this.expanded) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const px = (ev.clientX - rect.left) * (this.width / rect.width);
    const py = (ev.clientY - rect.top) * (this.height / rect.height);
    const text = this.describe([px, py]);
    const cursor = text === "Outside the map" ? "not-allowed" : "";
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  // The map's size in CSS pixels, the space every minimap coordinate uses.
  logicalSize() {
    return [...this.logical];
  }

  setExpanded(expanded) {
    if (this._events.signal.aborted || !this.modeButton || this.expanded === expanded) return false;
    if (expanded && this.collapsed) this.setCollapsed(false);
    this.expanded = expanded;
    this.modeButton.closest("[data-map-view]").dataset.mapView = expanded ? "overview" : "follow";
    this.modeButton.setAttribute("aria-expanded", String(expanded));
    this.modeButton.textContent = expanded ? "Follow car" : "Full map";
    this.canvas.setAttribute(
      "aria-label",
      expanded ? "Destination map, north up" : this.northUp ? "Route minimap, north up" : "Route minimap, heading up",
    );
    if (!expanded) {
      this.describe(null);
      this.canvas.style.cursor = "";
    }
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
    const colour = this.palette;
    c.fillStyle = colour.ground;
    c.fillRect(0, 0, this.width, this.height);
    const [x0, y0, x1, y1] = this.extent;
    c.beginPath();
    c.rect(this.ox, this.oy, (x1 - x0) * this.scale, (y1 - y0) * this.scale);
    c.clip();
    c.fillStyle = colour.land;
    c.fillRect(0, 0, this.width, this.height);

    for (const area of this.map.parks ?? []) {
      if (area.closed) {
        c.fillStyle = area.kind === "water" ? colour.water : colour.park;
        c.beginPath();
        for (const ring of area.rings) this.trace(c, ring);
        c.fill("evenodd");
      }
      if (area.lines?.length) {
        c.strokeStyle = colour.shore;
        c.lineWidth = 1.5 / detail;
        c.beginPath();
        for (const line of area.lines) this.trace(c, line);
        c.stroke();
      }
    }
    c.fillStyle = colour.building;
    for (const b of this.map.pack.buildings ?? []) {
      c.beginPath();
      this.trace(c, b.pts);
      c.fill();
    }
    c.lineCap = "round";
    // Arterials stay visible where minor streets meet them.
    const minor = (e) => e.cls === "residential" || e.cls === "living_street";
    for (const isMinor of [true, false]) {
      c.strokeStyle = isMinor ? colour.minor : colour.major;
      for (const e of this.map.edges.values()) {
        if (minor(e) !== isMinor) continue;
        c.lineWidth = Math.max(1 / detail, e.width * this.scale * 0.8);
        c.beginPath();
        this.trace(c, e.pts);
        c.stroke();
      }
    }
    if (this.map.rail?.tracks?.length) {
      c.strokeStyle = colour.rail;
      c.lineWidth = 1 / detail;
      c.setLineDash([2 / detail, 3 / detail]);
      c.beginPath();
      for (const track of this.map.rail.tracks) this.trace(c, track.pts);
      c.stroke();
      c.setLineDash([]);
    }
    for (const inter of this.map.intersections.values()) {
      const [px, py] = this.toPx(inter.x, inter.y);
      c.fillStyle = colour.junction;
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
    c.fillStyle = this.palette.chip;
    c.beginPath();
    c.arc(x, y, 10, 0, Math.PI * 2);
    c.fill();
    c.translate(x, y);
    c.rotate(rotation);
    c.fillStyle = this.palette.text;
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

  // `progress` is how far along the route the car is (m), `turnAt` where the next turn is and `remaining`
  // the metres left; each is optional.
  draw({
    ego,
    npcs = [],
    route = null,
    destination = null,
    marks = NO_MARKS,
    progress = null,
    turnAt = null,
    remaining = null,
  }) {
    if (this._events.signal.aborted) return;
    // (nothing to see: a hidden tab, or a minimap on the page that is not displayed, such as Photo mode)
    if (globalThis.document?.hidden || (this.canvas.isConnected && !this.canvas.getClientRects().length)) return;
    // (the light or dark HUD theme recolours the map and its street base)
    const theme = globalThis.document?.documentElement?.dataset?.hudTheme ?? "";
    if (theme !== this.paletteTheme) {
      this.refreshPalette();
      this.width = null;
    }
    this.syncSize();
    const now = globalThis.performance?.now() ?? 0;
    const view = `${this.expanded}|${this.followSpan}|${this.northUp}|${this.width}|${this.height}`;
    if (
      this.minIntervalMs > 0 &&
      now - this.lastDrawAt < this.minIntervalMs &&
      view === this.lastView &&
      route === this.lastRoute &&
      destination === this.lastDestination
    )
      return;
    this.lastDrawAt = now;
    this.lastView = view;
    this.lastRoute = route;
    this.lastDestination = destination;
    const c = this.ctx;
    const colour = this.palette;
    if (this.clearButton) {
      const shouldHide = !this.scale || !route || !this._onClearRoute;
      if (this.clearButton.hidden !== shouldHide) this.clearButton.hidden = shouldHide;
    }
    if (!c || !this.scale) return;
    const hasPose = ego && [ego.x, ego.y, ego.psi].every(Number.isFinite);
    if (hasPose) this.lastPose = [ego.x, ego.y]; // (the full map's readout measures from here)
    const follow = !this.expanded && hasPose;
    // (heading up turns the map with the car and keeps more of the road ahead in view; north up centres it)
    const rotation = follow && !this.northUp ? ego.psi - Math.PI / 2 : 0;
    const zoom = follow ? this.zoom : 1;
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    c.save();
    if (follow) {
      const [px, py] = this.toPx(ego.x, ego.y);
      c.fillStyle = colour.ground;
      c.fillRect(0, 0, this.width, this.height);
      c.translate(this.width / 2, this.height * (this.northUp ? 0.5 : 0.64));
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
      c.strokeStyle = colour.routeHalo;
      c.lineWidth = 4 / zoom;
      c.stroke(this.routePath);
      // (the part already driven fades; what is still ahead stays bright)
      const tracked = Number.isFinite(progress) && !!route.cum;
      const ahead = tracked ? this.aheadPath(route, progress) : null;
      c.strokeStyle = tracked ? colour.routeDone : colour.route;
      c.lineWidth = 2 / zoom;
      c.stroke(this.routePath);
      if (ahead) {
        c.strokeStyle = colour.route;
        c.stroke(ahead);
      }
      // (a ring where the next turn is)
      const turn = Number.isFinite(turnAt) && route.cum ? pointAt(route.pts, route.cum, turnAt) : null;
      if (turn) {
        const [tx, ty] = this.toPx(turn[0], turn[1]);
        c.beginPath();
        c.arc(tx, ty, 4 / zoom, 0, Math.PI * 2);
        c.fillStyle = colour.routeHalo;
        c.fill();
        c.lineWidth = 1.5 / zoom;
        c.strokeStyle = colour.text;
        c.stroke();
      }
      c.restore();
    } else {
      this.routePoints = null;
      this.routePath = null;
      this.aheadKey = null;
    }
    const [left, top, right, bottom] = this.pxBounds();
    c.save();
    c.beginPath();
    c.rect(left, top, right - left, bottom - top);
    c.clip();
    // (a faint cone ahead of the car while driving, so its heading reads at a glance)
    if (follow) {
      const [px, py] = this.toPx(ego.x, ego.y);
      c.save();
      c.translate(px, py);
      c.rotate(-ego.psi);
      c.scale(1 / zoom, 1 / zoom);
      c.beginPath();
      c.moveTo(0, 0);
      c.arc(0, 0, 30, -0.42, 0.42);
      c.closePath();
      c.globalAlpha = 0.16;
      c.fillStyle = colour.ego;
      c.fill();
      c.restore();
    }
    for (const n of npcs) {
      const [px, py] = this.toPx(n.x, n.y);
      if (!(px >= left && px <= right && py >= top && py <= bottom)) continue;
      const mark = marks.get(n.kind);
      if (mark === "emergency") {
        if (n.siren) {
          c.globalAlpha = 0.65;
          c.strokeStyle = colour.emergency;
          c.lineWidth = 1.2 / zoom;
          c.beginPath();
          c.arc(px, py, 4.5 / zoom, 0, Math.PI * 2);
          c.stroke();
          c.globalAlpha = 1;
        }
        c.fillStyle = colour.emergency;
        c.beginPath();
        c.arc(px, py, 2.5 / zoom, 0, Math.PI * 2);
        c.fill();
      } else if (mark === "transit") {
        c.fillStyle = colour.transit;
        c.fillRect(px - 2 / zoom, py - 2 / zoom, 4 / zoom, 4 / zoom);
      } else if (n.kind === "bike") {
        c.fillStyle = colour.bike;
        c.beginPath();
        c.arc(px, py, 1.7 / zoom, 0, Math.PI * 2);
        c.fill();
      } else {
        c.fillStyle = colour.traffic;
        c.fillRect(px - 1.5 / zoom, py - 1.5 / zoom, 3 / zoom, 3 / zoom);
      }
    }
    if (destination?.every(Number.isFinite)) {
      const [px, py] = this.toPx(destination[0], destination[1]);
      // (a dark rim keeps the target ring readable over bright streets and parks)
      c.strokeStyle = colour.routeHalo;
      c.lineWidth = 4 / zoom;
      c.beginPath();
      c.arc(px, py, 5 / zoom, 0, Math.PI * 2);
      c.stroke();
      c.strokeStyle = colour.destination;
      c.lineWidth = 2 / zoom;
      c.stroke();
      c.fillStyle = colour.destination;
      c.fillRect(px - 1 / zoom, py - 1 / zoom, 2 / zoom, 2 / zoom);
      // (the full map says how far the destination is along the route)
      if (this.expanded && Number.isFinite(remaining) && remaining > 0) {
        const text = remaining < 1000 ? `${Math.round(remaining / 10) * 10} m` : `${(remaining / 1000).toFixed(1)} km`;
        c.font = "600 10px system-ui, sans-serif";
        c.textBaseline = "middle";
        c.lineWidth = 3;
        c.strokeStyle = colour.halo;
        c.strokeText(text, px + 8, py - 7);
        c.fillStyle = colour.text;
        c.fillText(text, px + 8, py - 7);
      }
    }
    if (hasPose) {
      const [px, py] = this.toPx(ego.x, ego.y);
      c.save();
      c.translate(px, py);
      c.rotate(-ego.psi);
      if (follow) c.scale(1 / zoom, 1 / zoom);
      c.fillStyle = colour.ego;
      c.beginPath();
      c.moveTo(7, 0);
      c.lineTo(-5, 4);
      c.lineTo(-5, -4);
      c.closePath();
      c.strokeStyle = colour.egoOutline;
      c.lineWidth = 2;
      c.lineJoin = "round";
      c.stroke();
      c.fill();
      c.restore();
    }
    c.restore();
    c.restore();
    this.drawCompass(c, rotation);
    this.drawScale(c, zoom);
  }

  // The route ahead of `progress` as a path, rebuilt when the car has moved a couple of metres along it.
  aheadPath(route, progress) {
    if (!Number.isFinite(progress) || !route.cum) return null;
    const key = Math.round(progress / 2);
    if (this.aheadKey === key && this.aheadRoute === route) return this.ahead;
    const pts = routeAhead(route.pts, route.cum, progress);
    this.aheadKey = key;
    this.aheadRoute = route;
    this.ahead = null;
    if (pts && pts.length > 1) {
      this.ahead = new Path2D();
      this.trace(this.ahead, pts);
    }
    return this.ahead;
  }

  // A scale bar in the heading-up view's lower left, so the zoom level reads in metres.
  drawScale(c, zoom) {
    const bar = scaleBar(1 / (this.scale * zoom), this.width);
    if (!bar) return;
    const x = 8,
      y = this.height - 9;
    c.save();
    c.strokeStyle = this.palette.halo;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(x, y - 4);
    c.lineTo(x, y);
    c.lineTo(x + bar.px, y);
    c.lineTo(x + bar.px, y - 4);
    c.stroke();
    c.strokeStyle = this.palette.text;
    c.lineWidth = 1.5;
    c.stroke();
    c.font = "600 9px system-ui, sans-serif";
    c.textBaseline = "bottom";
    c.strokeStyle = this.palette.halo;
    c.lineWidth = 3;
    c.strokeText(`${bar.metres} m`, x + 3, y - 3);
    c.fillStyle = this.palette.text;
    c.fillText(`${bar.metres} m`, x + 3, y - 3);
    c.restore();
  }
}
