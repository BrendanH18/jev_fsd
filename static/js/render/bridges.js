// Bridges and overpasses from a map's bridges layer (jev/osm/bridges.py; map.bridges): a concrete
// parapet along the outer edge of each sidewalk with a steel railing on top, and a steel expansion
// joint across the deck at each end of the span. The road surface itself stays the street's.
// Render-only, like the rest of the scenery outside map/scenery.js: one draw for the parapets and
// railings of the whole map and one for the joints.

import * as THREE from "three";
import { headingAt, pointAt } from "../map/mapdata.js";
import { sceneryFor, trimAt } from "../map/scenery.js";
import { CURB, GUTTER, streetOf } from "../map/streets.js";
import { GeoBuilder } from "./geo.js";
import { LAYER, groundLayer } from "./scene.js";
import { snowable } from "./weather.js";

export const PARAPET_H = 0.85;
const PARAPET_W = 0.3;
const RAIL_H = 1.25;
const POST_EVERY_M = 2;

// One bridge per street: twin edges of a two-way street share their span. Each is
// { edge, from, to, name } with from < to in the edge's own stations, kept out of the junctions at
// either end (a span mapped from the node would put a parapet across the crossing street).
export function bridgeSpans(map) {
  const out = [],
    seen = new Set();
  const { legs, nodeR } = sceneryFor(map).roads;
  for (const span of map?.bridges ?? []) {
    const e = map.edges?.get(span.edge);
    if (!e || !(Number.isFinite(span.from) && Number.isFinite(span.to))) continue;
    const L = e.cum.at(-1);
    const from = Math.max(trimAt(nodeR, legs, e.from) + 1, Math.min(span.from, span.to)),
      to = Math.min(L - trimAt(nodeR, legs, e.to) - 1, Math.max(span.from, span.to));
    if (to - from < 4) continue;
    const key = [e.from, e.to].sort().join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ edge: e, from, to, name: span.name ?? "" });
  }
  return out;
}

const CONCRETE = new THREE.Color(0xb7b3aa),
  CAP = new THREE.Color(0xc9c5bc),
  RAIL = new THREE.Color(0x6c747a);

export function buildBridges(map) {
  const group = new THREE.Group();
  group.name = "Bridges";
  const spans = bridgeSpans(map);
  group.userData.count = spans.length;
  if (!spans.length) return group;
  const walls = new GeoBuilder({ colors: true }),
    joints = new GeoBuilder();
  for (const { edge: e, from, to } of spans) {
    const blocks = (x, y) => {
      const near = map.roadDistance?.(x, y);
      return (
        !!near?.edge &&
        near.distance < 0.8 &&
        near.edge.id !== e.id &&
        !(near.edge.from === e.to && near.edge.to === e.from)
      );
    };
    const [blvd, walk] = streetOf(e);
    const reach = GUTTER + CURB + blvd + walk;
    for (const side of [1, -1]) {
      const lat = side > 0 ? e.asphalt[1] + reach + PARAPET_W / 2 : e.asphalt[0] - reach - PARAPET_W / 2;
      // the parapet in pieces of about 2 m, following the edge's curve, each with its railing post
      const n = Math.max(1, Math.ceil((to - from) / POST_EVERY_M));
      for (let i = 0; i < n; i++) {
        const s0 = from + ((to - from) * i) / n,
          s1 = from + ((to - from) * (i + 1)) / n;
        const p0 = pointAt(e.pts, e.cum, s0),
          p1 = pointAt(e.pts, e.cum, s1);
        const h0 = headingAt(e.pts, e.cum, s0),
          h1 = headingAt(e.pts, e.cum, s1);
        if (!p0 || !p1) continue;
        const a = [p0[0] + Math.sin(h0) * lat, p0[1] - Math.cos(h0) * lat],
          b = [p1[0] + Math.sin(h1) * lat, p1[1] - Math.cos(h1) * lat];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-3) continue;
        const ux = (b[0] - a[0]) / len,
          uy = (b[1] - a[1]) / len;
        const cx = (a[0] + b[0]) / 2,
          cy = (a[1] + b[1]) / 2;
        // The world is flat, so a road passing under an overpass crosses its deck: leave the
        // parapet out where it would stand across that road.
        if (blocks(cx, cy) || blocks(a[0], a[1]) || blocks(b[0], b[1])) continue;
        walls.box(cx, cy, ux, uy, len / 2 + 0.01, PARAPET_W / 2, 0, PARAPET_H - 0.06, CONCRETE);
        walls.box(cx, cy, ux, uy, len / 2 + 0.01, PARAPET_W / 2 + 0.03, PARAPET_H - 0.06, PARAPET_H, CAP, {
          bottom: true,
        });
        // the railing: a post at the start of each piece and the top rail along it
        walls.box(a[0], a[1], ux, uy, 0.04, 0.04, PARAPET_H, RAIL_H, RAIL);
        walls.box(cx, cy, ux, uy, len / 2, 0.035, RAIL_H - 0.06, RAIL_H, RAIL, { bottom: true });
        walls.box(cx, cy, ux, uy, len / 2, 0.015, (PARAPET_H + RAIL_H) / 2, (PARAPET_H + RAIL_H) / 2 + 0.03, RAIL, {
          bottom: true,
        });
      }
    }
    // the expansion joints across the carriageway at both ends of the deck
    for (const s of [from + 0.6, to - 0.6]) {
      const p = pointAt(e.pts, e.cum, s),
        h = headingAt(e.pts, e.cum, s);
      if (!p) continue;
      const lo = e.asphalt[0] - GUTTER,
        hi = e.asphalt[1] + GUTTER;
      const mid = (lo + hi) / 2;
      joints.rect(p[0] + Math.sin(h) * mid, p[1] - Math.cos(h) * mid, h, 0.32, hi - lo);
    }
  }
  const wallMesh = new THREE.Mesh(
    walls.toGeometry(),
    snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), "concrete"),
  );
  wallMesh.name = "Bridge parapets";
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.matrixAutoUpdate = false;
  group.add(wallMesh);
  if (!joints.empty) {
    // ribbed steel: a stripe texture would alias, so its look is a dark, glossy metal
    const jointMesh = new THREE.Mesh(
      joints.toGeometry(),
      snowable(new THREE.MeshStandardMaterial({ color: 0x4b4f52, roughness: 0.35, metalness: 0.8 }), "paint"),
    );
    jointMesh.name = "Expansion joints";
    groundLayer(jointMesh, LAYER.marking);
    jointMesh.matrixAutoUpdate = false;
    group.add(jointMesh);
  }
  return group;
}
