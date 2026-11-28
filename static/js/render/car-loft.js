// Lofted car bodies (ROADMAP R1.6). A body is a run of rounded cross-sections along the car, each
// as tall as the side outline at that station and as wide as the plan view allows there, so the
// hood crowns, the flanks lean in and the corners round in plan as pressed metal does. The same
// surface tells trim, pillars and lamps where the panel is, so they sit on it instead of floating.
// Local +X is forward, +Y up, +Z right, as for the car meshes.

import * as THREE from "three";
import { mergeVertices, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

// Stations either side of a vertical edge of the outline, so a step (the pickup's cab to bed, a
// bumper face) stays sharp.
const STEP = 0.005;

// The lowest and highest point of a closed side outline at x, or null outside it.
export function outlineSpan(poly, x) {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i],
      [bx, by] = poly[(i + 1) % poly.length];
    if (x < Math.min(ax, bx) - 1e-9 || x > Math.max(ax, bx) + 1e-9) continue;
    const ys = Math.abs(bx - ax) < 1e-9 ? [ay, by] : [ay + ((x - ax) / (bx - ax)) * (by - ay)];
    for (const y of ys) {
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
  }
  return hi >= lo ? [lo, hi] : null;
}

// Grow a closed outline (anticlockwise, x forward, y up) outward by `by` everywhere except where it
// faces down (the sill and the wheel arches keep their clearance): the panels' rounded thickness,
// which the extruded bodies had from their bevel, so the hood still hides the lamps below it.
export function growOutline(poly, by) {
  const n = poly.length;
  const normal = (a, b) => {
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      len = Math.hypot(dx, dy) || 1;
    return [dy / len, -dx / len];
  };
  return poly.map((p, i) => {
    const a = normal(poly[(i - 1 + n) % n], p),
      b = normal(p, poly[(i + 1) % n]);
    let nx = a[0] + b[0],
      ny = a[1] + b[1];
    const len = Math.hypot(nx, ny);
    if (len < 1e-6) return p;
    nx /= len;
    ny /= len;
    if (ny < -0.5) return p;
    // (a corner moves along its bisector far enough for both edges to move `by`, within reason)
    const stretch = Math.min(1.6, 1 / Math.max(1e-3, nx * a[0] + ny * a[1]));
    return [p[0] + nx * by * stretch, p[1] + ny * by * stretch];
  });
}

// The rearmost and foremost point of a closed outline at height y, or null.
export function outlineRow(poly, y) {
  return outlineSpan(
    poly.map(([x, v]) => [v, x]),
    y,
  );
}

// Where the loft puts a section: the outline's own corners (and just either side of a vertical
// edge), the requested extras, and an even spacing between.
export function loftStations(poly, step, extra = []) {
  const xs = poly.map((p) => p[0]);
  const min = Math.min(...xs),
    max = Math.max(...xs);
  const all = [...extra, ...xs];
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i],
      [bx, by] = poly[(i + 1) % poly.length];
    if (Math.abs(bx - ax) < 0.02 && Math.abs(by - ay) > 0.05) all.push(ax - STEP, ax + STEP, bx - STEP, bx + STEP);
  }
  for (let x = min; x < max; x += step) all.push(x);
  const sorted = all.filter((x) => x > min + 1e-4 && x < max - 1e-4).sort((a, b) => a - b);
  const out = [min];
  for (const x of sorted) if (x - out.at(-1) > 0.002) out.push(x);
  if (max - out.at(-1) < 0.002) out.pop();
  out.push(max);
  return out;
}

// The plan view: full half-width, pulled in by `pull` toward each end over a rounded corner `front`
// and `rear` metres long.
export function planHalfWidth(x, half, min, max, pull, front = 0.42, rear = 0.38) {
  const d = Math.min((x - min) / rear, (max - x) / front);
  if (!(d < 1)) return half;
  const u = 1 - Math.max(0, d);
  return half - pull * (1 - Math.sqrt(Math.max(0, 1 - u * u)));
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

// One cross-section, as [z, y] points: from the bottom centre round the right side, over the top and
// down the left. The top crowns (`crown` higher at the centre than at the shoulders; negative dishes
// it), and above y = 0.55 the sides lean in by `tumble` at `top`. `pad` pushes the whole section out.
// Every section has the same number of points, so neighbouring sections join quad to quad.
export function sectionRing(yb, yt, hw, { rb = 0.07, rt = 0.13, crown = 0, tumble = 0, top = 1.5, k = 4 } = {}) {
  const h = Math.max(0.004, yt - yb);
  const rB = Math.min(rb, h * 0.45, hw * 0.45),
    rT = Math.min(rt, h * 0.45, hw * 0.45);
  const pts = [[0, yb]];
  const arc = (cz, cy, r, a0, a1) => {
    for (let i = 0; i <= k; i++) {
      const a = a0 + ((a1 - a0) * i) / k;
      pts.push([cz + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
  };
  const side = (z, from, to) => {
    for (const f of [1 / 3, 2 / 3]) pts.push([z, from + (to - from) * f]);
  };
  arc(hw - rB, yb + rB, rB, -Math.PI / 2, 0);
  side(hw, yb + rB, yt - rT);
  arc(hw - rT, yt - rT, rT, 0, Math.PI / 2);
  for (const f of [0.5, 0, -0.5]) pts.push([(hw - rT) * f, yt]);
  arc(-(hw - rT), yt - rT, rT, Math.PI / 2, Math.PI);
  side(-hw, yt - rT, yb + rB);
  arc(-(hw - rB), yb + rB, rB, Math.PI, (3 * Math.PI) / 2);
  pts.pop(); // (the last corner ends where the ring began, below the centre)
  const dish = Math.sign(crown) * Math.min(Math.abs(crown), h * 0.3);
  const mid = (yb + yt) / 2;
  for (const p of pts) {
    const upper = clamp01((p[1] - mid) / (h / 2));
    p[1] -= dish * (p[0] / hw) ** 2 * upper;
    p[0] *= 1 - tumble * Math.max(0, (p[1] - 0.55) / (top - 0.55));
  }
  return pts;
}

// The right-hand surface of a section at height y (z > 0), read off the ring.
export function ringSideZ(ring, y) {
  const right = ring.filter(([z]) => z > 0);
  let best = right[0];
  for (let i = 0; i + 1 < right.length; i++) {
    const [z0, y0] = right[i],
      [z1, y1] = right[i + 1];
    if ((y - y0) * (y - y1) <= 0 && y0 !== y1) return z0 + ((y - y0) / (y1 - y0)) * (z1 - z0);
    if (Math.abs(y0 - y) < Math.abs(best[1] - y)) best = right[i];
  }
  return best[0];
}

// A body lofted through `poly` (a closed side outline) with `options` for the sections:
//   half(x)    plan half-width at the station
//   ring       sectionRing options, with `crown(x)` replacing a fixed crown
//   step       section spacing; `extra` adds stations
//   rows       keep only these ring indices (an open sheet such as a roof skin), offset by `pad`
//   keep(x, span)   keep a station (a sheet over part of the length)
export function loftSurface(poly, { half, ring = {}, step = 0.06, extra = [], rows = null, pad = 0, keep = null }) {
  const xs = loftStations(poly, step, extra);
  const sections = [];
  for (const x of xs) {
    const span = outlineSpan(poly, x);
    if (!span || (keep && !keep(x, span))) continue;
    const crown = typeof ring.crown === "function" ? ring.crown(x) : (ring.crown ?? 0);
    let pts = sectionRing(span[0], span[1], half(x), { ...ring, crown });
    if (rows) pts = offsetRows(pts, rows, pad);
    sections.push({ x, pts });
  }
  // (coarse sections, two segments a corner, still shade smooth round their corners)
  return buildLoft(sections, !rows, (ring.k ?? 4) <= 2 ? Math.PI / 3 : Math.PI / 5);
}

// A sheet of ring rows pushed out along the section's own normal.
function offsetRows(pts, rows, pad) {
  const n = pts.length;
  return rows.map((j) => {
    const [z, y] = pts[j],
      a = pts[(j - 1 + n) % n],
      b = pts[(j + 1) % n];
    const tz = b[0] - a[0],
      ty = b[1] - a[1],
      len = Math.hypot(tz, ty) || 1;
    // (the ring runs anticlockwise seen from the front, so its outward normal is (ty, -tz))
    return [z + (ty / len) * pad, y - (tz / len) * pad];
  });
}

function buildLoft(sections, closed, crease) {
  const positions = [],
    uvs = [],
    index = [];
  if (sections.length < 2) return emptyGeometry();
  const n = sections[0].pts.length;
  const x0 = sections[0].x,
    span = sections.at(-1).x - x0 || 1;
  for (const { x, pts } of sections)
    pts.forEach(([z, y], j) => {
      positions.push(x, y, z);
      uvs.push((x - x0) / span, j / n);
    });
  const at = (s, j) => s * n + j;
  const wrap = closed ? n : n - 1;
  for (let s = 0; s + 1 < sections.length; s++)
    for (let j = 0; j < wrap; j++) {
      const a = at(s, j),
        b = at(s + 1, j),
        c = at(s + 1, (j + 1) % n),
        d = at(s, (j + 1) % n);
      index.push(a, b, c, a, c, d);
    }
  if (closed) {
    // A fan over each end: the rear facing back, the nose facing forward.
    for (const [s, front] of [
      [0, false],
      [sections.length - 1, true],
    ]) {
      const { x, pts } = sections[s];
      const cy = pts.reduce((sum, p) => sum + p[1], 0) / n;
      const centre = positions.length / 3;
      positions.push(x, cy, 0);
      uvs.push(front ? 1 : 0, 0.5);
      for (let j = 0; j < n; j++) {
        const a = at(s, j),
          b = at(s, (j + 1) % n);
        if (front) index.push(centre, b, a);
        else index.push(centre, a, b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  // (creased, then shared again wherever neighbouring faces agree, so the GPU transforms each once)
  return mergeVertices(toCreasedNormals(g, crease));
}

function emptyGeometry() {
  const g = new THREE.BufferGeometry();
  for (const [name, size] of [
    ["position", 3],
    ["normal", 3],
    ["uv", 2],
  ])
    g.setAttribute(name, new THREE.Float32BufferAttribute([], size));
  return g;
}

// A thin painted-on line (a shut line, a crease) along `samples` ({ p: [x, y, z], n: [x, y, z] }),
// `half` wide across `across`, standing `lift` off the surface along its normal.
export function surfaceLine(samples, across, half, lift = 0.0025) {
  const positions = [],
    normals = [];
  const corner = ({ p, n }, sign) => [0, 1, 2].map((i) => p[i] + n[i] * lift + across[i] * half * sign);
  for (let i = 0; i + 1 < samples.length; i++) {
    const a = samples[i],
      b = samples[i + 1];
    const quad = [corner(a, -1), corner(b, -1), corner(b, 1), corner(a, -1), corner(b, 1), corner(a, 1)];
    // Face the line out of the panel whichever way the samples run.
    const e1 = quad[1].map((v, k) => v - quad[0][k]),
      e2 = quad[2].map((v, k) => v - quad[0][k]);
    const nx = e1[1] * e2[2] - e1[2] * e2[1],
      ny = e1[2] * e2[0] - e1[0] * e2[2],
      nz = e1[0] * e2[1] - e1[1] * e2[0];
    if (nx * a.n[0] + ny * a.n[1] + nz * a.n[2] < 0)
      [quad[1], quad[2], quad[4], quad[5]] = [quad[2], quad[1], quad[5], quad[4]];
    for (const v of quad) positions.push(...v);
    for (let k = 0; k < 6; k++) normals.push(...a.n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Array((positions.length / 3) * 2).fill(0), 2));
  return g;
}
