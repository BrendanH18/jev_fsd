// A small geometry builder: flat arrays in, one non-indexed BufferGeometry out. Everything the
// scenery draws (roads, walls, roofs, markings) is accumulated here so each material becomes one
// draw call. Inputs are sim coordinates (x east, y north, z up); output is Three.js (x, z, -y).

import * as THREE from "three";

export class GeoBuilder {
  // `attributes` declares extra per-vertex attributes as { name: size } (or { name: [default] }).
  // A vertex takes its value from the per-vertex extras a primitive passes, else from the value
  // set with `use(name, value)`, else from the declared default (zeros).
  constructor({ colors = false, attributes = null } = {}) {
    this.pos = [];
    this.nrm = [];
    this.uv = [];
    this.col = colors ? [] : null;
    this.uvScale = 1; // applied to automatic (planar) texture coordinates
    this.extra = {};
    for (const [name, spec] of Object.entries(attributes ?? {})) {
      const fallback = Array.isArray(spec) ? spec.map(Number) : new Array(Math.max(1, Math.floor(spec) || 1)).fill(0);
      if (!/^[A-Za-z_]\w*$/.test(name) || fallback.length > 4 || !fallback.every(Number.isFinite))
        throw new Error(`GeoBuilder: invalid attribute ${name}`);
      this.extra[name] = { size: fallback.length, data: [], fallback, current: fallback };
    }
  }

  // Set the value later vertices take for a declared attribute (null restores its default).
  use(name, value) {
    const a = this.extra[name];
    if (!a) throw new Error(`GeoBuilder: undeclared attribute ${name}`);
    const v = value == null ? a.fallback : validValue(a, value);
    if (!v) throw new Error(`GeoBuilder: ${name} needs ${a.size} finite numbers`);
    a.current = v;
    return this;
  }

  get vertexCount() {
    return this.pos.length / 3;
  }

  get empty() {
    return this.pos.length === 0;
  }

  // One vertex. p = [x, y, z] in sim coordinates, n likewise.
  vert(p, n, uv, color, extras = null) {
    this.pos.push(p[0], p[2], -p[1]);
    this.nrm.push(n[0], n[2], -n[1]);
    this.uv.push(uv[0], uv[1]);
    if (this.col) this.col.push(color?.r ?? 1, color?.g ?? 1, color?.b ?? 1);
    for (const name in this.extra) {
      const a = this.extra[name],
        own = extras?.[name];
      // A corrupt value (from a damaged pack) falls back to the default rather than poisoning the buffer.
      const v = (own != null && validValue(a, own)) || a.current;
      for (let k = 0; k < a.size; k++) a.data.push(v[k]);
    }
  }

  // Triangle with a flat normal computed from its winding (counter-clockwise seen from the front).
  // `extras`: optional per-vertex attribute values, [{ name: value }, ...] in a, b, c order.
  tri(a, b, c, uvs, color, flipTo = null, extras = null) {
    let n = normalOf(a, b, c);
    if (!n.every(Number.isFinite) || (n[0] === 0 && n[1] === 0 && n[2] === 0)) return;
    if (flipTo && n[0] * flipTo[0] + n[1] * flipTo[1] + n[2] * flipTo[2] < 0) {
      [b, c] = [c, b];
      uvs = uvs && [uvs[0], uvs[2], uvs[1]];
      extras = extras && [extras[0], extras[2], extras[1]];
      n = [-n[0], -n[1], -n[2]];
    }
    if (!uvs) {
      const k = this.uvScale;
      uvs = [a, b, c].map((p) => {
        const [u, v] = planarUV(p, n);
        return [u * k, v * k];
      });
    }
    this.vert(a, n, uvs[0], color, extras?.[0]);
    this.vert(b, n, uvs[1], color, extras?.[1]);
    this.vert(c, n, uvs[2], color, extras?.[2]);
  }

  quad(a, b, c, d, uvs, color, flipTo = null, extras = null) {
    this.tri(a, b, c, uvs && [uvs[0], uvs[1], uvs[2]], color, flipTo, extras && [extras[0], extras[1], extras[2]]);
    this.tri(a, c, d, uvs && [uvs[0], uvs[2], uvs[3]], color, flipTo, extras && [extras[0], extras[2], extras[3]]);
  }

  // An oriented box standing on the ground plan: centred at (cx, cy), long axis (ux, uy), half
  // extents hl along it and hw across, from height z0 to z1, every side facing out. `top` adds
  // the lid; `bottom` the underside (for parts that overhang, such as awnings and cornices).
  box(cx, cy, ux, uy, hl, hw, z0, z1, color = null, { top = true, bottom = false } = {}) {
    if (![cx, cy, ux, uy, hl, hw, z0, z1].every(Number.isFinite) || !(hl > 0 && hw > 0 && z1 > z0)) return;
    const vx = -uy,
      vy = ux;
    const P = (a, c, z) => [cx + ux * a + vx * c, cy + uy * a + vy * c, z];
    const corners = [
      [-hl, -hw],
      [hl, -hw],
      [hl, hw],
      [-hl, hw],
    ];
    for (let i = 0; i < 4; i++) {
      const [a0, c0] = corners[i],
        [a1, c1] = corners[(i + 1) % 4];
      const out = [((a0 + a1) / 2) * ux + ((c0 + c1) / 2) * vx, ((a0 + a1) / 2) * uy + ((c0 + c1) / 2) * vy, 0];
      this.quad(P(a0, c0, z0), P(a1, c1, z0), P(a1, c1, z1), P(a0, c0, z1), null, color, out);
    }
    if (top) this.quad(P(-hl, -hw, z1), P(hl, -hw, z1), P(hl, hw, z1), P(-hl, hw, z1), null, color, [0, 0, 1]);
    if (bottom) this.quad(P(-hl, -hw, z0), P(hl, -hw, z0), P(hl, hw, z0), P(-hl, hw, z0), null, color, [0, 0, -1]);
  }

  // A flat disc on the ground (a manhole lid): `segments` triangles around (x, y) at height z,
  // with texture coordinates mapping the unit square [u0, u0 + du] x [v0, v0 + dv] onto it.
  disc(x, y, r, z = 0, { segments = 16, color = null, uvRect = [0, 0, 1, 1] } = {}) {
    if (![x, y, r, z].every(Number.isFinite) || !(r > 0)) return;
    const n = Math.max(3, Math.min(64, Math.floor(segments) || 16));
    const [u0, v0, du, dv] = uvRect;
    const uvAt = (c, s) => [u0 + du * (0.5 + c / 2), v0 + dv * (0.5 + s / 2)];
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2,
        a1 = ((i + 1) / n) * Math.PI * 2;
      const c0 = Math.cos(a0),
        s0 = Math.sin(a0),
        c1 = Math.cos(a1),
        s1 = Math.sin(a1);
      this.tri(
        [x, y, z],
        [x + c0 * r, y + s0 * r, z],
        [x + c1 * r, y + s1 * r, z],
        [uvAt(0, 0), uvAt(c0, s0), uvAt(c1, s1)],
        color,
        [0, 0, 1],
      );
    }
  }

  // A flat strip along a polyline at height z, between signed lateral offsets left..right
  // (right of travel is positive). uv: "world" tiles in world meters / scale; "along" runs u
  // along the line and v across it.
  // `attrs(lat)`, when given, returns the extra attribute values at a lateral offset; values must be
  // linear in the offset, since they are interpolated across the strip.
  ribbon(
    pts,
    left,
    right,
    z = 0,
    { uv = "world", scale = 1, color = null, from = 0, to = Infinity, attrs = null } = {},
  ) {
    if (
      !Number.isFinite(left) ||
      !Number.isFinite(right) ||
      !Number.isFinite(z) ||
      !(scale > 0 && Number.isFinite(scale)) ||
      !(from < to) ||
      left === right
    )
      return;
    const rows = (pts instanceof RibbonPath ? pts : new RibbonPath(pts)).rows;
    const n = rows.length;
    if (n < 2 || from >= rows[n - 1].s || to <= 0) return;
    // Find the first segment intersecting the requested span. Dashed markings only visit
    // the few segments they cover even on a long, highly sampled centreline.
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].s <= from) lo = mid;
      else hi = mid;
    }
    const up = [0, 0, 1];
    const sides = attrs && [attrs(left), attrs(right)];
    const at = (r, lat) => [r.x + r.nx * lat, r.y + r.ny * lat, z];
    const uvOf = (p, r, lat) => (uv === "along" ? [r.s / scale, lat / scale] : [p[0] / scale, p[1] / scale]);
    for (let i = lo; i < n - 1 && rows[i].s < to; i++) {
      let r0 = rows[i],
        r1 = rows[i + 1];
      if (r0.s < from) r0 = lerpRow(r0, r1, (from - r0.s) / (r1.s - r0.s));
      if (r1.s > to) r1 = lerpRow(rows[i], r1, (to - rows[i].s) / (r1.s - rows[i].s));
      const a = at(r0, right),
        b = at(r1, right),
        c = at(r1, left),
        d = at(r0, left);
      const uvs = [uvOf(a, r0, right), uvOf(b, r1, right), uvOf(c, r1, left), uvOf(d, r0, left)];
      this.quad(a, b, c, d, uvs, color, up, sides && [sides[1], sides[1], sides[0], sides[0]]);
    }
  }

  // Filled convex or simple polygon (sim xy) at height z, facing up.
  polygon(pts, z = 0, { scale = 1, color = null } = {}) {
    if (pts.length < 3 || !Number.isFinite(z) || !(scale > 0 && Number.isFinite(scale))) return;
    if (pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return;
    const contour = pts.map(([x, y]) => new THREE.Vector2(x, y));
    const tris = contour.length === 3 ? [[0, 1, 2]] : THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i, j, k] of tris) {
      const a = [pts[i][0], pts[i][1], z],
        b = [pts[j][0], pts[j][1], z],
        c = [pts[k][0], pts[k][1], z];
      this.tri(
        a,
        b,
        c,
        [
          [a[0] / scale, a[1] / scale],
          [b[0] / scale, b[1] / scale],
          [c[0] / scale, c[1] / scale],
        ],
        color,
        [0, 0, 1],
      );
    }
  }

  // A rectangle on the ground centered at (x, y) with the given heading, length along it and width.
  rect(x, y, heading, length, width, z = 0, color = null) {
    if (!(length > 0 && width > 0)) return;
    const c = Math.cos(heading),
      s = Math.sin(heading);
    const hl = length / 2,
      hw = width / 2;
    const p = (a, b) => [x + a * c + b * s, y + a * s - b * c, z];
    this.quad(
      p(-hl, hw),
      p(hl, hw),
      p(hl, -hw),
      p(-hl, -hw),
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      color,
      [0, 0, 1],
    );
  }

  toGeometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(this.nrm, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    if (this.col) geo.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    for (const [name, a] of Object.entries(this.extra))
      geo.setAttribute(name, new THREE.Float32BufferAttribute(a.data, a.size));
    geo.computeBoundingSphere();
    return geo;
  }
}

function validValue(a, value) {
  const v = typeof value === "number" ? [value] : value;
  return v && v.length === a.size && Array.prototype.every.call(v, Number.isFinite) ? v : null;
}

// Reuse the prepared distance and miter rows across ribbons on the same static street.
export class RibbonPath {
  constructor(pts) {
    if (pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
      this.rows = [];
      return;
    }
    pts = pts.filter(([x, y], i) => i === 0 || x !== pts[i - 1][0] || y !== pts[i - 1][1]);
    const n = pts.length;
    if (n < 2) {
      this.rows = [];
      return;
    }
    const segments = [];
    for (let i = 0; i < n - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0],
        dy = pts[i + 1][1] - pts[i][1];
      const l = Math.hypot(dx, dy) || 1;
      segments.push({ nx: dy / l, ny: -dx / l, length: l });
    }
    const rows = [];
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) s += segments[i - 1].length;
      let nx,
        ny,
        k = 1;
      if (i === 0) ({ nx, ny } = segments[0]);
      else if (i === n - 1) ({ nx, ny } = segments[n - 2]);
      else {
        const a = segments[i - 1],
          b = segments[i];
        nx = a.nx + b.nx;
        ny = a.ny + b.ny;
        const l = Math.hypot(nx, ny);
        if (l < 1e-6) ({ nx, ny } = a);
        else {
          nx /= l;
          ny /= l;
          k = Math.min(2, 1 / Math.max(0.3, a.nx * nx + a.ny * ny));
        }
      }
      rows.push({ s, x: pts[i][0], y: pts[i][1], nx: nx * k, ny: ny * k });
    }
    this.rows = rows;
  }
}

function lerpRow(a, b, t) {
  return {
    s: a.s + (b.s - a.s) * t,
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    nx: a.nx + (b.nx - a.nx) * t,
    ny: a.ny + (b.ny - a.ny) * t,
  };
}

export function normalOf(a, b, c) {
  const ux = b[0] - a[0],
    uy = b[1] - a[1],
    uz = b[2] - a[2];
  const vx = c[0] - a[0],
    vy = c[1] - a[1],
    vz = c[2] - a[2];
  const nx = uy * vz - uz * vy,
    ny = uz * vx - ux * vz,
    nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

// Texture coordinates in meters on the face's own plane: u runs horizontally along the face, v up
// its slope. Windows, siding, and shingle rows therefore stay level on every wall and roof.
export function planarUV(p, n) {
  let tx = -n[1],
    ty = n[0];
  const tl = Math.hypot(tx, ty);
  if (tl < 1e-4) return [p[0], p[1]]; // horizontal face
  tx /= tl;
  ty /= tl;
  // bitangent = n x t (t has no z component)
  const bx = -n[2] * ty,
    by = n[2] * tx,
    bz = n[0] * ty - n[1] * tx;
  return [p[0] * tx + p[1] * ty, p[0] * bx + p[1] * by + p[2] * bz];
}

// Deterministic per-item randomness from a string or number.
export function hash01(key, salt = 0) {
  let h = 2166136261 ^ salt;
  const s = String(key);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
