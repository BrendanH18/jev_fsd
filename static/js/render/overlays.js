// Candidate paths, the route, and the destination marker, drawn as flat ribbons on the road
// (1-pixel GL lines alias badly and vanish at a distance).

import * as THREE from "three";
import { GeoBuilder } from "./geo.js";
import { destinationPinTexture } from "./textures.js";
import { headingAt, pointAt } from "../map/mapdata.js";

const COLORS = { eligible: 0x57d27f, flagged: 0xffa53d, rejected: 0xff6b6b, chosen: 0xffe066, route: 0x4cc2ff };

// Transparent, unlit, depth-tested against cars and buildings; the ground layers never write depth,
// so these always sit on top of the road.
const overlayMat = (color, opacity) =>
  new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });

// Fade a ribbon along its texture coordinate u, which runs along it: `alpha` is a GLSL expression of
// `vAlong` (and of the material's uniforms, `extra`) that multiplies the ribbon's opacity.
function fadeAlong(material, alpha, uniforms = {}) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const declare = Object.keys(uniforms)
      .map((name) => `uniform float ${name};`)
      .join("\n");
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vAlong;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvAlong = uv.x;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying float vAlong;\n${declare}`)
      .replace("#include <alphamap_fragment>", `#include <alphamap_fragment>\ndiffuseColor.a *= ${alpha};`);
  };
  material.customProgramCacheKey = () => `fade-along:${alpha}`;
  return material;
}

// A candidate path is strongest near the car and fades toward its end, three seconds ahead. Rejected
// paths are dashed and flagged ones dotted, so the three differ by more than their colours.
const CANDIDATE_FADE = "mix(1.0, 0.3, clamp(vAlong, 0.0, 1.0))";
export const REJECTED_FADE = `${CANDIDATE_FADE} * step(0.42, fract(vAlong * 9.0))`;
export const FLAGGED_FADE = `${CANDIDATE_FADE} * step(0.62, fract(vAlong * 20.0))`;
// The route behind the car (u in metres along it) dims to a trace of where it has been.
const ROUTE_FADE = "mix(0.3, 1.0, smoothstep(uProgress - 8.0, uProgress, vAlong))";
const CHEVRON_EVERY_M = 2.6;
// Along the route, a chevron every 12 m shows its direction; a turn arrow is painted at each turn.
export const ROUTE_CHEVRON_EVERY_M = 12;
export const TURN = Object.freeze({ angle: 0.6, look: 10, before: 9, after: 6, gap: 25 });
const PIN_M = 1.5;
// Within this distance of the destination, the ring turns gold and quickens: nearly there.
export const ARRIVE_M = 30;

function overlayMesh(b, material, order) {
  const mesh = new THREE.Mesh(b.toGeometry(), material);
  mesh.renderOrder = order;
  return mesh;
}

export class Overlays {
  constructor(scene) {
    this.scene = scene;
    // (everything the overlays draw hangs off one root, so photo mode can leave it all out)
    this.root = new THREE.Group();
    this.root.name = "overlays";
    scene.add(this.root);
    this.group = new THREE.Group();
    this.root.add(this.group);
    this.routeMesh = null;
    this.candidateMeshes = [];
    this.progress = { value: 0 };
    this.nextTurn = { value: 0 };
    this.offRoute = 0;
    this.routeColor = new THREE.Color(COLORS.route);
    this.offColor = new THREE.Color(COLORS.flagged);
    this.turns = [];
    this.mats = {
      route: fadeAlong(overlayMat(COLORS.route, 0.22), ROUTE_FADE, { uProgress: this.progress }),
      eligible: fadeAlong(overlayMat(COLORS.eligible, 0.5), CANDIDATE_FADE),
      // (the open track's flagged manoeuvres: offered, though they failed a road-rule check)
      flagged: fadeAlong(overlayMat(COLORS.flagged, 0.5), FLAGGED_FADE),
      rejected: fadeAlong(overlayMat(COLORS.rejected, 0.4), REJECTED_FADE),
      chosen: fadeAlong(overlayMat(COLORS.chosen, 0.9), CANDIDATE_FADE),
      // (the chosen path's end, where the car will be in three seconds; the route's turn arrows)
      end: overlayMat(COLORS.chosen, 0.75),
      // (the next turn's arrow brightest; the ones after it fainter until the car is through it)
      turn: fadeAlong(overlayMat(COLORS.route, 0.55), `${ROUTE_FADE} * mix(0.45, 1.0, step(vAlong, uNextTurn))`, {
        uProgress: this.progress,
        uNextTurn: this.nextTurn,
      }),
    };
    this.endMark = null;
    this.turnMesh = null;
    this.marker = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.7, 2.2, 48).rotateX(-Math.PI / 2),
      overlayMat(COLORS.eligible, 0.9),
    );
    this.ringColor = new THREE.Color(COLORS.eligible);
    this.arriveColor = new THREE.Color(COLORS.chosen);
    ring.position.y = 0.05;
    ring.renderOrder = 4;
    const pin = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: destinationPinTexture(),
        depthWrite: false,
        toneMapped: false,
      }),
    );
    pin.center.set(0.5, 0);
    pin.scale.set(PIN_M, PIN_M, 1);
    pin.position.y = ring.position.y;
    pin.renderOrder = 5;
    this.marker.add(ring, pin);
    this.ring = ring;
    this.pin = pin;
    this.marker.visible = false;
    this.root.add(this.marker);
    this.showCandidates = true;
  }

  setRoute(route) {
    if (this.route === route) return;
    this.route = route;
    for (const key of ["routeMesh", "turnMesh"]) {
      if (!this[key]) continue;
      this.root.remove(this[key]);
      this[key].geometry.dispose();
      this[key] = null;
    }
    this.turns = [];
    if (!route) {
      this.marker.visible = false;
      return;
    }
    const ribbon = new GeoBuilder();
    ribbon.ribbon(route.pts, -0.175, 0.175, 0.04, { uv: "along" });
    if (!ribbon.empty) {
      // (u in metres along the route, so the chevrons dim with the ribbon once passed)
      const length = traceLength(route.pts);
      chevrons(ribbon, route.pts, length, ROUTE_CHEVRON_EVERY_M, 1);
      this.routeMesh = overlayMesh(ribbon, this.mats.route, 1);
      this.root.add(this.routeMesh);
      const arrows = new GeoBuilder();
      this.turns = routeTurns(route.pts);
      for (const s of this.turns) turnArrow(arrows, route.pts, s);
      if (!arrows.empty) {
        this.turnMesh = overlayMesh(arrows, this.mats.turn, 1);
        this.root.add(this.turnMesh);
      }
    }
    const end = route.endPoint();
    this.marker.visible = Number.isFinite(end?.[0]) && Number.isFinite(end?.[1]);
    if (this.marker.visible) this.marker.position.set(end[0], 0, -end[1]);
  }

  setCandidates(candidates, chosenId) {
    const shown = this.showCandidates ? (candidates ?? null) : null;
    if (this.candidates === shown && this.chosenId === chosenId) return;
    this.candidates = shown;
    this.chosenId = chosenId;
    for (const m of this.candidateMeshes) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.candidateMeshes = [];
    if (this.endMark) {
      this.group.remove(this.endMark);
      this.endMark.geometry.dispose();
      this.endMark = null;
    }
    if (!shown) return;
    const end = new GeoBuilder();
    const batches = new Map();
    for (const c of shown) {
      if (!c.trace || c.trace.length < 2) continue;
      const status = c.id === chosenId ? "chosen" : c.flagged ? "flagged" : c.eligible ? "eligible" : "rejected";
      if (!batches.has(status)) batches.set(status, new GeoBuilder());
      const halfWidth = status === "chosen" ? 0.16 : 0.06;
      const length = traceLength(c.trace);
      if (!(length > 0)) continue;
      // (u runs from 0 at the car to 1 at the path's end, for the fade)
      batches.get(status).ribbon(c.trace, -halfWidth, halfWidth, 0.04, { uv: "along", scale: length });
      if (status === "chosen") {
        chevrons(batches.get(status), c.trace, length);
        endRing(end, ...c.trace.at(-1));
      }
    }
    if (!end.empty) {
      this.endMark = overlayMesh(end, this.mats.end, 3);
      this.group.add(this.endMark);
    }
    for (const [status, batch] of batches) {
      if (batch.empty) continue;
      const mesh = overlayMesh(batch, this.mats[status], status === "chosen" ? 3 : 2);
      this.group.add(mesh);
      this.candidateMeshes.push(mesh);
    }
  }

  // `camera` keeps the pin and ring readable from afar; the route's progress dims what is behind the
  // car. `ego` (sim coordinates) turns the ring gold as the car arrives; with `motion` false (reduced
  // motion) the ring holds still and the pin does not bob.
  tick(t, camera = null, ego = null, motion = true) {
    const distance = camera ? camera.position.distanceTo(this.marker.position) : null;
    if (this.marker.visible && Number.isFinite(t)) {
      const near = arrival(ego, this.marker.position);
      const pulse = motion ? 1 + (0.12 + 0.06 * near) * Math.sin(t * (4 + 3 * near)) : 1;
      this.ring.scale.setScalar(pulse * ringSize(distance));
      this.ring.material.color.copy(this.ringColor).lerp(this.arriveColor, near);
      this.pin.position.y =
        this.ring.position.y + (motion ? 0.12 * (1 + Math.sin(t * 2.2)) * (this.pin.scale.y / PIN_M) : 0);
    }
    if (this.marker.visible && camera) {
      const size = pinSize(distance);
      this.pin.scale.set(size, size, 1);
    }
    this.progress.value = routeProgress(this.route);
    this.nextTurn.value = nextTurnEnd(this.turns, this.progress.value);
    // Off the route (a wrong turn, before it re-plans), the ribbon turns amber.
    const off = offRoute(this.route, ego);
    this.offRoute = Number.isFinite(t) && motion ? this.offRoute + (off - this.offRoute) * 0.15 : off;
    this.mats.route.color.copy(this.routeColor).lerp(this.offColor, this.offRoute);
    if (this.marker.visible && ego) this.label(ego);
  }

  // The distance left to the destination, on a tag above the pin, in 10 m steps (50 m past 1 km).
  label(ego) {
    const left = distanceToGo(this.route, this.progress.value, ego, this.marker.position);
    const text = formatDistance(left);
    if (!text) return;
    if (!this.tag) {
      this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ depthWrite: false, toneMapped: false }));
      this.tag.center.set(0.5, 0);
      this.tag.renderOrder = 5;
      this.marker.add(this.tag);
    }
    if (text !== this.tagText) {
      this.tagText = text;
      this.tag.material.map?.dispose();
      this.tag.material.map = distanceTexture(text);
      this.tag.material.needsUpdate = true;
    }
    // (just over the pin, its size following the pin's)
    const size = this.pin.scale.y;
    this.tag.scale.set(size * 0.9, size * 0.3, 1);
    this.tag.position.y = this.pin.position.y + size * 1.02;
  }

  // Show or leave out every overlay at once (photo mode's pictures carry none), keeping their state.
  setVisible(on) {
    this.root.visible = !!on;
  }

  // Release every buffer and material the overlays own.
  dispose() {
    this.setRoute(null);
    this.setCandidates(null);
    this.scene.remove(this.root);
    this.ring.geometry.dispose();
    this.ring.material.dispose();
    this.pin.material.dispose();
    this.tag?.material.map?.dispose();
    this.tag?.material.dispose();
    for (const material of Object.values(this.mats)) material.dispose();
  }
}

// 1 when the car (sim coordinates) is more than OFF_ROUTE_M from where its route tracks it, else 0.
export const OFF_ROUTE_M = 12;
export function offRoute(route, ego) {
  const p = Number.isInteger(route?.hint) ? route.pts?.[route.hint] : null;
  if (!p || !Number.isFinite(ego?.x) || !Number.isFinite(ego?.y)) return 0;
  return Math.hypot(p[0] - ego.x, p[1] - ego.y) > OFF_ROUTE_M ? 1 : 0;
}

// Where the next turn's arrow ends (metres along the route), for the car `progress` metres along it.
export function nextTurnEnd(turns, progress) {
  for (const s of turns ?? []) if (s + TURN.after > progress) return s + TURN.after;
  return 0;
}

// Metres left to drive: along the route from the car's progress, or straight to the pin without one.
export function distanceToGo(route, progress, ego, marker) {
  const total = route?.cum?.at?.(-1);
  if (Number.isFinite(total) && total > 0) return Math.max(0, total - (Number(progress) || 0));
  if (!ego || !marker || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return NaN;
  return Math.hypot(ego.x - marker.x, -ego.y - marker.z);
}

export function formatDistance(m) {
  if (!Number.isFinite(m) || m < 0) return null;
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${((Math.round(m / 50) * 50) / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}

function distanceTexture(text) {
  const c = document.createElement("canvas");
  c.width = 192;
  c.height = 64;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(12, 18, 24, 0.82)";
  ctx.beginPath();
  ctx.roundRect?.(4, 6, 184, 52, 14);
  ctx.fill();
  ctx.fillStyle = "#e9fff1";
  ctx.font = "bold 30px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 96, 33, 176);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// How close the car is to arriving, from 0 (ARRIVE_M away or more) to 1 (on the spot).
export function arrival(ego, marker) {
  if (!ego || !marker || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return 0;
  const d = Math.hypot(ego.x - marker.x, -ego.y - marker.z);
  return Number.isFinite(d) ? Math.max(0, Math.min(1, 1 - d / ARRIVE_M)) : 0;
}

// The ring's scale for a camera `distance` away: its own size near by, up to four times from far off.
export function ringSize(distance) {
  return Number.isFinite(distance) ? Math.min(4, Math.max(1, distance * 0.012)) : 1;
}

// Where the route turns (metres along it): the heading TURN.look metres either side differs by more
// than TURN.angle, at the sharpest point of each bend, bends at least TURN.gap apart.
export function routeTurns(pts) {
  if (!Array.isArray(pts) || pts.length < 3) return [];
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum.at(-1);
  const turnAt = (s) => {
    const a = headingAt(pts, cum, Math.max(0, s - TURN.look)),
      b = headingAt(pts, cum, Math.min(total, s + TURN.look));
    return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  };
  const out = [];
  // (each bend: the run of samples past the threshold; its turn, the middle of its sharpest stretch)
  let run = [];
  const close = () => {
    if (!run.length) return;
    const peak = Math.max(...run.map((r) => r.angle));
    const sharp = run.filter((r) => r.angle >= peak - 0.02);
    const s = (sharp[0].s + sharp.at(-1).s) / 2;
    if (!out.length || s - out.at(-1) >= TURN.gap) out.push(s);
    run = [];
  };
  for (let s = TURN.before; s <= total - 2; s += 1) {
    const angle = turnAt(s);
    if (angle > TURN.angle) run.push({ s, angle });
    else close();
  }
  close();
  return out;
}

// A turn arrow painted along the route through the turn at `s`: a wide shaft from TURN.before metres
// before it to TURN.after past it, and a head pointing the way out.
export function turnArrow(builder, pts, s) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const from = Math.max(0, s - TURN.before),
    to = Math.min(cum.at(-1), s + TURN.after);
  if (!(to > from)) return;
  builder.ribbon(pts, -0.3, 0.3, 0.045, { uv: "along", from, to });
  const tip = pointAt(pts, cum, to),
    h = headingAt(pts, cum, to);
  if (!tip || !Number.isFinite(h)) return;
  const fx = Math.cos(h),
    fy = Math.sin(h);
  builder.tri(
    [tip[0] + fy * 0.75, tip[1] - fx * 0.75, 0.045],
    [tip[0] + fx * 1.1, tip[1] + fy * 1.1, 0.045],
    [tip[0] - fy * 0.75, tip[1] + fx * 0.75, 0.045],
    [
      [to, 0],
      [to, 0.5],
      [to, 1],
    ],
    null,
    [0, 0, 1],
  );
}

// A small ring on the road at (x, y): the end of the chosen path.
export function endRing(builder, x, y, inner = 0.2, outer = 0.32, segments = 16) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2,
      b = ((i + 1) / segments) * Math.PI * 2;
    const at = (r, t) => [x + Math.cos(t) * r, y + Math.sin(t) * r, 0.05];
    builder.quad(
      at(inner, a),
      at(outer, a),
      at(outer, b),
      at(inner, b),
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      null,
      [0, 0, 1],
    );
  }
}

// The pin's height for a camera `distance` away: its own size close by, growing so it keeps about
// the same size on screen out to a few hundred metres.
export function pinSize(distance) {
  return Number.isFinite(distance) ? Math.min(9, Math.max(PIN_M, distance * 0.035)) : PIN_M;
}

// How far along its route the car is, from the route's own tracking of it (read, never moved).
export function routeProgress(route) {
  const cum = route?.cum;
  if (!cum?.length || !Number.isInteger(route.hint)) return 0;
  return cum[Math.max(0, Math.min(cum.length - 1, route.hint))];
}

export function traceLength(trace) {
  let length = 0;
  for (let i = 1; i < trace.length; i++)
    length += Math.hypot(trace[i][0] - trace[i - 1][0], trace[i][1] - trace[i - 1][1]);
  return length;
}

// Chevrons along the chosen path (or the route), pointing the way the car will go. Each chevron's u
// is its distance along divided by `uScale` (the path's length: 0 to 1; or 1, for metres).
export function chevrons(builder, trace, length, every = CHEVRON_EVERY_M, uScale = length) {
  let s = 0,
    next = every;
  for (let i = 1; i < trace.length && next < length - 0.5; i++) {
    const [ax, ay] = trace[i - 1],
      [bx, by] = trace[i];
    const seg = Math.hypot(bx - ax, by - ay);
    while (seg > 0 && next <= s + seg && next < length - 0.5) {
      const f = (next - s) / seg,
        x = ax + (bx - ax) * f,
        y = ay + (by - ay) * f;
      const fx = (bx - ax) / seg,
        fy = (by - ay) / seg;
      const u = next / uScale;
      // two arms swept back from the tip, each a thin quad
      for (const side of [-1, 1]) {
        const tip = [x + fx * 0.25, y + fy * 0.25];
        const end = [x - fx * 0.2 + fy * side * 0.32, y - fy * 0.2 - fx * side * 0.32];
        const nx = -(end[1] - tip[1]),
          ny = end[0] - tip[0],
          nl = Math.hypot(nx, ny) || 1;
        const o = [(nx / nl) * 0.045, (ny / nl) * 0.045];
        builder.quad(
          [tip[0] - o[0], tip[1] - o[1], 0.05],
          [end[0] - o[0], end[1] - o[1], 0.05],
          [end[0] + o[0], end[1] + o[1], 0.05],
          [tip[0] + o[0], tip[1] + o[1], 0.05],
          [
            [u, 0],
            [u, 0],
            [u, 1],
            [u, 1],
          ],
          null,
          [0, 0, 1],
        );
      }
      next += every;
    }
    s += seg;
  }
}
