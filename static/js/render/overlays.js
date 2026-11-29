// Candidate paths, the route, and the destination marker, drawn as flat ribbons on the road
// (1-pixel GL lines alias badly and vanish at a distance).

import * as THREE from "three";
import { GeoBuilder } from "./geo.js";
import { destinationPinTexture } from "./textures.js";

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

// A candidate path is strongest near the car and fades toward its end, three seconds ahead.
const CANDIDATE_FADE = "mix(1.0, 0.3, clamp(vAlong, 0.0, 1.0))";
// The route behind the car (u in metres along it) dims to a trace of where it has been.
const ROUTE_FADE = "mix(0.3, 1.0, smoothstep(uProgress - 8.0, uProgress, vAlong))";
const CHEVRON_EVERY_M = 2.6;
const PIN_M = 1.5;

function overlayMesh(b, material, order) {
  const mesh = new THREE.Mesh(b.toGeometry(), material);
  mesh.renderOrder = order;
  return mesh;
}

export class Overlays {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.routeMesh = null;
    this.candidateMeshes = [];
    this.progress = { value: 0 };
    this.mats = {
      route: fadeAlong(overlayMat(COLORS.route, 0.22), ROUTE_FADE, { uProgress: this.progress }),
      eligible: fadeAlong(overlayMat(COLORS.eligible, 0.5), CANDIDATE_FADE),
      // (the open track's flagged manoeuvres: offered, though they failed a road-rule check)
      flagged: fadeAlong(overlayMat(COLORS.flagged, 0.5), CANDIDATE_FADE),
      rejected: fadeAlong(overlayMat(COLORS.rejected, 0.4), CANDIDATE_FADE),
      chosen: fadeAlong(overlayMat(COLORS.chosen, 0.9), CANDIDATE_FADE),
    };
    this.marker = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.7, 2.2, 48).rotateX(-Math.PI / 2),
      overlayMat(COLORS.eligible, 0.9),
    );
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
    scene.add(this.marker);
    this.showCandidates = true;
  }

  setRoute(route) {
    if (this.route === route) return;
    this.route = route;
    if (this.routeMesh) {
      this.scene.remove(this.routeMesh);
      this.routeMesh.geometry.dispose();
      this.routeMesh = null;
    }
    if (!route) {
      this.marker.visible = false;
      return;
    }
    const ribbon = new GeoBuilder();
    ribbon.ribbon(route.pts, -0.175, 0.175, 0.04, { uv: "along" });
    if (!ribbon.empty) {
      this.routeMesh = overlayMesh(ribbon, this.mats.route, 1);
      this.scene.add(this.routeMesh);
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
    if (!shown) return;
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
      if (status === "chosen") chevrons(batches.get(status), c.trace, length);
    }
    for (const [status, batch] of batches) {
      if (batch.empty) continue;
      const mesh = overlayMesh(batch, this.mats[status], status === "chosen" ? 3 : 2);
      this.group.add(mesh);
      this.candidateMeshes.push(mesh);
    }
  }

  // `camera` keeps the pin readable from afar; the route's progress dims what is behind the car.
  tick(t, camera = null) {
    if (this.marker.visible && Number.isFinite(t)) this.ring.scale.setScalar(1 + 0.12 * Math.sin(t * 4));
    if (this.marker.visible && camera) {
      const distance = camera.position.distanceTo(this.marker.position);
      const size = pinSize(distance);
      this.pin.scale.set(size, size, 1);
    }
    this.progress.value = routeProgress(this.route);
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

// Chevrons along the chosen path, pointing the way the car will go.
export function chevrons(builder, trace, length, every = CHEVRON_EVERY_M) {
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
      const u = next / length;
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
