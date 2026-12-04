// Street furniture: fire hydrants near the corners, wooden utility poles carrying overhead wires
// along the side streets, and on the busier streets mailboxes, litter bins, bike racks, planters,
// newspaper boxes and parking pay stations at the curb. Each signalled junction has its controller
// cabinet, some residential blocks a little free library, and crows sit on some of the wires.
//
// It is render-only: none of it is in the driving geometry (map/scenery.js), so it is placed by its
// own hashes in the boulevard or at the curb edge of the sidewalk, off the walking line, and keeps
// clear of the trees, posts, porches, driveways and crosswalks the simulation knows about. Pieces
// are merged per 260 m chunk in one material for the painted metal and wood, so with multi-draw
// batching they cost one draw, and the wires of the whole map are one set of lines.

import * as THREE from "three";
import { headingAt, pointAt } from "../map/mapdata.js";
import { analyzeStreets, sceneryFor, trimAt } from "../map/scenery.js";
import { CURB, GUTTER, streetOf } from "../map/streets.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { snowable } from "./weather.js";

const CHUNK = 260;
const ARTERIAL = new Set(["primary", "secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"]);
const POLED = new Set(["residential", "unclassified", "living_street"]);
export const POLE_SPACING_M = 40;
export const POLE_H = 10.5;
const WIRE_SAG_M = 0.45;
const WIRE_MAX_SPAN_M = 60;
export const LIBRARY_SHARE = 0.1; // of the residential blocks
export const BIRD_SHARE = 0.1; // of the spans of wire

// A vertical n-sided prism (a post, a pole, a can) from z0 to z1, capped on top.
function prism(b, x, y, r, z0, z1, color, sides = 6, r1 = r) {
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2,
      a1 = ((i + 1) / sides) * Math.PI * 2;
    const p = (a, rr, z) => [x + Math.cos(a) * rr, y + Math.sin(a) * rr, z];
    const out = [Math.cos((a0 + a1) / 2), Math.sin((a0 + a1) / 2), 0];
    b.quad(p(a0, r, z0), p(a1, r, z0), p(a1, r1, z1), p(a0, r1, z1), null, color, out);
    b.tri([x, y, z1], p(a0, r1, z1), p(a1, r1, z1), null, color, [0, 0, 1]);
  }
}

const HYDRANT = new THREE.Color(0xb3261e),
  BONNET = new THREE.Color(0xe8e4da),
  STEEL = new THREE.Color(0x5b6166),
  WOOD = new THREE.Color(0x5e4a3a),
  CAN = new THREE.Color(0x8b9196),
  MAILBOX = new THREE.Color(0xb02a22),
  BIN = new THREE.Color(0x2c3a33),
  PAY = new THREE.Color(0x2b3035),
  SCREEN = new THREE.Color(0x3f6f8c);

// Each piece at (x, y) facing `h` (the street's heading), z up from the ground.
const PIECES = {
  hydrant(b, { x, y, h }) {
    prism(b, x, y, 0.16, 0, 0.08, HYDRANT, 8); // flange
    prism(b, x, y, 0.12, 0.08, 0.62, HYDRANT, 8);
    prism(b, x, y, 0.135, 0.62, 0.7, HYDRANT, 8);
    prism(b, x, y, 0.11, 0.7, 0.8, BONNET, 8, 0.05); // the white bonnet
    const c = Math.cos(h),
      s = Math.sin(h);
    // two hose outlets on the sides and the pumper outlet toward the street
    for (const [dx, dy, len] of [
      [c, s, 0.11],
      [-c, -s, 0.11],
      [-s, c, 0.13],
    ])
      b.box(x + dx * 0.15, y + dy * 0.15, dx, dy, len / 2 + 0.02, 0.045, 0.36, 0.46, BONNET);
  },
  pole(b, { x, y, h, transformer }) {
    prism(b, x, y, 0.15, 0, POLE_H, WOOD, 6, 0.12);
    // the crossarm across the street's line, carrying the wires
    const c = Math.cos(h),
      s = Math.sin(h);
    b.box(x, y, s, -c, 1.1, 0.05, POLE_H - 0.55, POLE_H - 0.43, WOOD);
    for (const k of [-0.9, 0, 0.9]) prism(b, x + s * k, y - c * k, 0.04, POLE_H - 0.43, POLE_H - 0.3, BONNET, 5);
    if (transformer) {
      prism(b, x + c * 0.38, y + s * 0.38, 0.24, POLE_H - 3.4, POLE_H - 2.3, CAN, 8);
      b.box(x + c * 0.2, y + s * 0.2, c, s, 0.14, 0.04, POLE_H - 2.9, POLE_H - 2.75, STEEL);
    }
    // a telephone cable lower down on its own bracket
    b.box(x + s * 0.18, y - c * 0.18, s, -c, 0.18, 0.03, POLE_H - 2.05, POLE_H - 1.98, STEEL);
  },
  mailbox(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    for (const k of [-0.18, 0.18]) b.box(x + c * k, y + s * k, c, s, 0.025, 0.025, 0, 0.35, PAY);
    b.box(x, y, c, s, 0.3, 0.24, 0.35, 1.15, MAILBOX);
    b.box(x, y, c, s, 0.31, 0.25, 1.15, 1.22, MAILBOX);
  },
  bin(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    prism(b, x, y, 0.27, 0, 0.92, BIN, 8);
    prism(b, x, y, 0.3, 0.92, 1.0, STEEL, 8, 0.22);
    b.box(x + s * 0.27, y - c * 0.27, c, s, 0.12, 0.02, 0.62, 0.78, STEEL); // the slot's hood
  },
  paystation(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    b.box(x, y, c, s, 0.11, 0.09, 0, 1.0, PAY);
    b.box(x, y, c, s, 0.17, 0.13, 1.0, 1.55, PAY);
    b.box(x - s * 0.14, y + c * 0.14, c, s, 0.1, 0.008, 1.25, 1.45, SCREEN); // screen toward the street
  },
};

const RACK = new THREE.Color(0x8d949a),
  PLANTER = new THREE.Color(0xa9a39a),
  SHRUB = new THREE.Color(0x4f7536),
  BOXES = [0x2f5aa0, 0xc8a21e, 0x8a2b2b, 0x2e6b46].map((c) => new THREE.Color(c));
Object.assign(PIECES, {
  // two inverted-U bike stands side by side, along the curb
  bikerack(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    for (const k of [-0.45, 0.45]) {
      const cx = x + c * k,
        cy = y + s * k;
      for (const a of [-0.3, 0.3]) b.box(cx + s * a, cy - c * a, c, s, 0.025, 0.025, 0, 0.78, RACK);
      b.box(cx, cy, s, -c, 0.33, 0.025, 0.78, 0.83, RACK);
    }
  },
  // a concrete planter with a clipped shrub
  planter(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    b.box(x, y, c, s, 0.6, 0.4, 0, 0.55, PLANTER);
    b.box(x, y, c, s, 0.52, 0.32, 0.55, 1.05, SHRUB);
  },
  // a row of coin-operated newspaper boxes
  newsboxes(b, { x, y, h, key }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    const n = 2 + Math.floor(hash01(key, 1) * 2);
    for (let i = 0; i < n; i++) {
      const k = (i - (n - 1) / 2) * 0.5;
      const col = BOXES[Math.floor(hash01(key, 2 + i) * BOXES.length)];
      b.box(x + c * k, y + s * k, c, s, 0.22, 0.2, 0, 0.95, col);
      b.box(x + c * k - s * 0.2, y + s * k + c * 0.2, c, s, 0.16, 0.01, 0.55, 0.85, SCREEN);
    }
  },
});

const CABINET = new THREE.Color(0x9aa39c),
  SEAM = new THREE.Color(0x59605b),
  LIBRARY = [0x3f6f8c, 0xa8443a, 0x4c7a4f, 0xd0a23a].map((c) => new THREE.Color(c)),
  BOOKS = [0xb5432f, 0x2f5d8a, 0xd8b04a, 0x4d7d55, 0x6a4a7c].map((c) => new THREE.Color(c)),
  SHINGLE = new THREE.Color(0x4a4742),
  CROW = new THREE.Color(0x16171b);
Object.assign(PIECES, {
  // the traffic signal's controller: a ventilated steel cabinet on a concrete pad
  cabinet(b, { x, y, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    b.box(x, y, c, s, 0.46, 0.32, 0, 0.16, PLANTER);
    b.box(x, y, c, s, 0.38, 0.25, 0.16, 1.5, CABINET);
    b.box(x, y, c, s, 0.42, 0.29, 1.5, 1.56, CABINET);
    // its door toward the sidewalk: a seam, a handle and the vents
    const door = (a, half, z0, z1) =>
      b.box(x + s * 0.255 + c * a, y - c * 0.255 + s * a, c, s, half, 0.008, z0, z1, SEAM);
    door(0, 0.012, 0.22, 1.44);
    door(0.06, 0.02, 0.78, 0.94);
    for (const z of [0.34, 0.42, 0.5]) door(-0.2, 0.11, z, z + 0.03);
  },
  // a little free library: a painted box of books with a pitched roof, on a post
  library(b, { x, y, h, key }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    const paint = LIBRARY[Math.floor(hash01(key, 1) * LIBRARY.length)];
    b.box(x, y, c, s, 0.05, 0.05, 0, 1.05, WOOD);
    b.box(x, y, c, s, 0.27, 0.19, 1.05, 1.55, paint, { bottom: true });
    for (let i = 0; i < 7; i++) {
      // the books behind the glass, on the side people walk past
      const a = -0.18 + i * 0.06;
      const spine = BOOKS[Math.floor(hash01(key, 2 + i) * BOOKS.length)];
      b.box(
        x + s * 0.195 + c * a,
        y - c * 0.195 + s * a,
        c,
        s,
        0.026,
        0.006,
        1.13,
        1.36 + 0.07 * hash01(key, 12 + i),
        spine,
      );
    }
    const at = (a, w, z) => [x + c * a + s * w, y + s * a - c * w, z];
    for (const side of [-1, 1])
      b.quad(
        at(-0.33, side * 0.27, 1.53),
        at(0.33, side * 0.27, 1.53),
        at(0.33, 0, 1.78),
        at(-0.33, 0, 1.78),
        null,
        SHINGLE,
        [s * side, -c * side, 1],
      );
    for (const end of [-1, 1])
      b.tri(at(end * 0.27, -0.19, 1.55), at(end * 0.27, 0.19, 1.55), at(end * 0.27, 0, 1.73), null, paint, [
        c * end,
        s * end,
        0,
      ]);
  },
  // a crow perched on a wire at height z, facing `h`
  crow(b, { x, y, z, h }) {
    const c = Math.cos(h),
      s = Math.sin(h);
    b.box(x, y, c, s, 0.13, 0.07, z + 0.04, z + 0.2, CROW, { bottom: true });
    b.box(x + c * 0.12, y + s * 0.12, c, s, 0.06, 0.045, z + 0.17, z + 0.28, CROW, { bottom: true });
    b.box(x - c * 0.19, y - s * 0.19, c, s, 0.1, 0.035, z + 0.03, z + 0.08, CROW, { bottom: true });
  },
});

// Every piece's placement: { kind, x, y, h, edge, key } (and, for poles, `run` and `transformer`).
export function streetFurniture(map) {
  if (!map?.edges?.size) return [];
  const scenery = sceneryFor(map);
  const { streets, legs, nodeR } = scenery.roads ?? analyzeStreets(map);
  const cell = 16,
    grid = new Map();
  const put = (x, y, r) => {
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y, r]);
  };
  const clear = (x, y, r) => {
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - 1; i <= gx + 1; i++)
      for (let j = gy - 1; j <= gy + 1; j++)
        for (const [cx, cy, cr] of grid.get(`${i},${j}`) ?? []) if (Math.hypot(x - cx, y - cy) < r + cr) return false;
    return true;
  };
  for (const c of scenery.circles ?? []) if (Number.isFinite(c.x)) put(c.x, c.y, (c.radius ?? 0.2) + 0.5);
  for (const poly of scenery.polygons ?? [])
    for (const [x, y] of poly.pts ?? []) if (Number.isFinite(x)) put(x, y, 0.8);
  for (const d of map.driveways ?? []) if (Number.isFinite(d.x)) put(d.x, d.y, 3);
  for (const c of map.crosswalks ?? []) {
    const e = map.edges.get(c.edge);
    const p = e && pointAt(e.pts, e.cum, c.s);
    if (p) put(p[0], p[1], Math.max(Math.abs(e.asphalt[0]), Math.abs(e.asphalt[1])) + 4);
  }
  const out = [];
  const at = (e, s, lat) => {
    const p = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    if (!p || !Number.isFinite(h)) return null;
    return { x: p[0] + Math.sin(h) * lat, y: p[1] - Math.cos(h) * lat, h };
  };
  // the curbside line: in the boulevard where there is one, else at the curb edge of the sidewalk
  const curbside = (e, side, inset) => {
    const [blvd] = streetOf(e);
    const reach = GUTTER + CURB + (blvd >= 1 ? blvd / 2 : inset);
    return side > 0 ? e.asphalt[1] + reach : e.asphalt[0] - reach;
  };
  const place = (kind, e, s, side, r, extra = {}) => {
    const p = at(e, s, curbside(e, side, 0.45));
    if (!p || !clear(p.x, p.y, r) || (map.roadDistance?.(p.x, p.y)?.distance ?? 9) < 0.6) return null;
    // turned to face the street on the left side, as on the right
    const item = { kind, ...p, h: side > 0 ? p.h : p.h + Math.PI, edge: e.id, ...extra };
    out.push(item);
    put(p.x, p.y, r);
    return item;
  };
  for (const st of streets) {
    const e = st.edge;
    const L = e.cum.at(-1);
    const from = trimAt(nodeR, legs, e.from) + 2,
      to = L - trimAt(nodeR, legs, e.to) - 2;
    if (to - from < 12) continue;
    const arterial = ARTERIAL.has(e.cls);
    // a hydrant near one corner of most blocks, on one side or the other
    if (hash01(e.id, 61) < 0.75) {
      const side = hash01(e.id, 62) < 0.5 ? 1 : -1;
      const s = hash01(e.id, 63) < 0.5 ? from + 3 : to - 3;
      place("hydrant", e, s, side, 0.35, { key: `${e.id}:hydrant` });
    }
    if (POLED.has(e.cls) && to - from > 30) {
      // poles along one side of the street, the wires strung between neighbours
      const side = hash01(e.id, 64) < 0.5 ? 1 : -1;
      let run = 0;
      for (
        let s = from + 4 + hash01(e.id, 65) * 8;
        s < to - 2;
        s += POLE_SPACING_M * (0.9 + 0.2 * hash01(e.id + s, 66))
      ) {
        const item = place("pole", e, s, side, 0.6, {
          key: `${e.id}:pole:${run}`,
          run: `${e.id}:${side}`,
          transformer: hash01(`${e.id}:${run}`, 67) < 0.18,
        });
        if (item) run++;
      }
    }
    if (arterial) {
      // a mailbox and a bin at one corner of some blocks, and pay stations where cars park
      if (hash01(e.id, 70) < 0.35) {
        const side = hash01(e.id, 71) < 0.5 ? 1 : -1;
        const s = hash01(e.id, 72) < 0.5 ? from + 6 : to - 6;
        place("mailbox", e, s, side, 0.5, { key: `${e.id}:mailbox` });
        place("bin", e, s + (s < L / 2 ? 2 : -2), side, 0.45, { key: `${e.id}:bin` });
      }
      for (let s = from + 25; s < to - 10; s += 80) {
        const side = hash01(e.id + s, 73) < 0.5 ? 1 : -1;
        if (hash01(e.id + s, 74) < 0.5) place("bin", e, s, side, 0.45, { key: `${e.id}:bin:${Math.round(s)}` });
        // a bike rack or a planter part way along, and newspaper boxes near the corners
        const extra = hash01(e.id + s, 76);
        const key = `${e.id}:${Math.round(s)}`;
        if (extra < 0.3) place("bikerack", e, s + 12, -side, 1.0, { key: `${key}:rack` });
        else if (extra < 0.55) place("planter", e, s + 12, -side, 0.8, { key: `${key}:planter` });
      }
      if (hash01(e.id, 77) < 0.3) {
        const side = hash01(e.id, 78) < 0.5 ? 1 : -1;
        place("newsboxes", e, hash01(e.id, 79) < 0.5 ? from + 9 : to - 9, side, 0.9, { key: `${e.id}:news` });
      }
      // Pay stations along the curb: beside a mapped parking lane, and otherwise at about half the
      // spots on either side, since the pack gives most arterials no parking lane (their parking
      // comes and goes with the rush hours) while their curbs still carry the machines.
      const parked = (e.parking ?? []).flatMap((w, i) => (w > 0 ? [i === 1 ? 1 : -1] : []));
      for (const side of parked.length ? parked : [1, -1])
        for (let s = from + 15; s < to - 8; s += 55) {
          if (!parked.length && hash01(`${e.id}:${side}:${Math.round(s)}`, 81) < 0.5) continue;
          place("paystation", e, s + hash01(e.id + s, 75) * 6, side, 0.45, {
            key: `${e.id}:pay:${side}:${Math.round(s)}`,
          });
        }
    }
  }
  // (after everything else, so nothing above moves for them)
  for (const junction of map.intersections?.values?.() ?? []) {
    // one controller cabinet at a corner of each signalled junction
    for (const { edge } of junction.approaches ?? []) {
      const e = map.edges.get(edge);
      if (!e) continue;
      const s = e.cum.at(-1) - trimAt(nodeR, legs, e.to) - 3.5;
      if (s > 2 && place("cabinet", e, s, 1, 0.6, { key: `${junction.id}:cabinet` })) break;
    }
  }
  for (const { edge: e } of streets) {
    if (!POLED.has(e.cls) || hash01(e.id, 91) >= LIBRARY_SHARE) continue;
    const L = e.cum.at(-1);
    if (L < 40) continue;
    const side = hash01(e.id, 92) < 0.5 ? 1 : -1;
    place("library", e, L * (0.3 + 0.4 * hash01(e.id, 93)), side, 0.5, { key: `${e.id}:library` });
  }
  return out;
}

// The crows on the wires: small parties side by side on one conductor of some spans, as
// { kind: "crow", x, y, z, h }, out on the wire where it sags.
export function wireBirds(spans) {
  const out = [];
  for (const span of spans) {
    const key = `${span.a.key}:birds`;
    if (hash01(key, 1) >= BIRD_SHARE) continue;
    const k = [-0.9, 0, 0.9][Math.floor(hash01(key, 2) * 3)];
    const n = 2 + Math.floor(hash01(key, 3) * 5);
    const along = Math.atan2(span.b.y - span.a.y, span.b.x - span.a.x);
    let t = 0.2 + 0.4 * hash01(key, 4);
    for (let i = 0; i < n; i++) {
      const [x, y, z] = wirePoint(span, k, POLE_H - 0.3, WIRE_SAG_M, t);
      // they face across the wire, most of them the same way
      out.push({ kind: "crow", x, y, z, h: along + (hash01(key, 20 + i) < 0.8 ? 1 : -1) * (Math.PI / 2) });
      t += (0.35 + 0.5 * hash01(key, 40 + i)) / span.len;
    }
  }
  return out;
}

// Overhead wires: three power conductors from crossarm to crossarm and the telephone cable below,
// each sagging in a catenary-like curve (a parabola is close enough at these spans).
export function wireSpans(items) {
  const runs = new Map();
  for (const it of items) {
    if (it.kind !== "pole") continue;
    if (!runs.has(it.run)) runs.set(it.run, []);
    runs.get(it.run).push(it);
  }
  const spans = [];
  for (const poles of runs.values())
    for (let i = 1; i < poles.length; i++) {
      const a = poles[i - 1],
        b = poles[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > WIRE_MAX_SPAN_M || len < 4) continue;
      spans.push({ a, b, len });
    }
  return spans;
}
// The point a share `t` along the wire `k` metres to the side of a span's poles, strung at height z.
function wirePoint({ a, b, len }, k, z, sag, t) {
  const pa = [a.x + Math.sin(a.h) * k, a.y - Math.cos(a.h) * k],
    pb = [b.x + Math.sin(b.h) * k, b.y - Math.cos(b.h) * k];
  return [pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t, z - sag * (len / POLE_SPACING_M) * 4 * t * (1 - t)];
}
function wireSegments(pos, span) {
  const SEG = 8;
  const wires = [];
  for (const k of [-0.9, 0, 0.9]) wires.push([k, POLE_H - 0.3, WIRE_SAG_M]);
  wires.push([0.18, POLE_H - 1.98, WIRE_SAG_M * 1.4]);
  for (const [k, z, sag] of wires) {
    const point = (t) => {
      const [x, y, height] = wirePoint(span, k, z, sag, t);
      return [x, height, -y];
    };
    for (let i = 0; i < SEG; i++) pos.push(...point(i / SEG), ...point((i + 1) / SEG));
  }
}

// The wires are lines a pixel wide at any distance, so far off they would draw a dark web across
// the sky: they fade out from WIRE_FADE_M[0] to WIRE_FADE_M[1] from the camera.
export const WIRE_FADE_M = [45, 140];
export function wireMaterial() {
  const material = new THREE.LineBasicMaterial({ color: 0x1d1f22, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vWireDist;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvWireDist = length( mvPosition.xyz );");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vWireDist;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        diffuseColor.a *= 1.0 - smoothstep( ${WIRE_FADE_M[0].toFixed(1)}, ${WIRE_FADE_M[1].toFixed(1)}, vWireDist );`,
      );
  };
  material.customProgramCacheKey = () => "wire-fade-v1";
  return material;
}

export function buildStreetFurniture(map) {
  const group = new THREE.Group();
  group.name = "Street furniture";
  const items = streetFurniture(map);
  const counts = {};
  for (const it of items) counts[it.kind] = (counts[it.kind] ?? 0) + 1;
  group.userData.counts = { ...counts, wires: 0 };
  if (!items.length) return group;
  const chunks = new Map();
  const chunk = (x, y) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)}`;
    if (!chunks.has(k)) chunks.set(k, new GeoBuilder({ colors: true }));
    return chunks.get(k);
  };
  const spans = wireSpans(items),
    birds = wireBirds(spans);
  for (const it of [...items, ...birds]) PIECES[it.kind](chunk(it.x, it.y), it);
  const wires = [];
  for (const span of spans) wireSegments(wires, span);
  group.userData.counts.wires = spans.length;
  group.userData.counts.crow = birds.length;
  // painted metal and weathered wood
  const solid = snowable(
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1 }),
    "roof",
  );
  for (const b of chunks.values()) {
    if (b.empty) continue;
    const mesh = new THREE.Mesh(b.toGeometry(), solid);
    mesh.name = "Street furniture";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (wires.length) {
    // (thin enough to draw as lines: a few pixels at most from the street)
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(wires, 3));
    geo.computeBoundingSphere();
    const lines = new THREE.LineSegments(geo, wireMaterial());
    lines.name = "Overhead wires";
    lines.matrixAutoUpdate = false;
    group.add(lines);
  }
  return group;
}
