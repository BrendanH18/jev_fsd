// Parks, gardens and water from a map's parks layer (jev/osm/parks.py; map.parks), drawn as ground
// layers over the base grass: mown park lawns with mowing stripes and a rougher unmown fringe,
// planted garden beds, ponds and rivers (water.js) inside a band of wet shore, worn footpaths
// across the larger parks with trodden edges, benches and litter bins beside the paths, and
// lanterns along them that glow after dark. The larger parks have a playground
// and picnic tables where there is room, and ponds have reeds along their banks.
//
// Everything here is render-only scenery: nothing is added to the driving geometry (map/scenery.js),
// so placement draws on its own hashes and keeps clear of the trees, signs and buildings the
// simulation knows about. The layer adds at most seven draws for a whole map.

import * as THREE from "three";
import { buildingShapes, minRect } from "../map/building-scenery.js";
import { sceneryFor } from "../map/scenery.js";
import { FootprintIndex } from "./buildings.js";
import { GeoBuilder, RibbonPath, hash01 } from "./geo.js";
import { LAYER, groundLayer } from "./scene.js";
import { concreteTexture, grassTexture, withMacroVariation } from "./textures.js";
import { glowsAtNight, lighting } from "./atmosphere.js";
import { snowable } from "./weather.js";
import { inWater, waterBodies, waterGeometry, waterMaterial } from "./water.js";

// Ground order (scene.js LAYER): grass < lawn < garden < shore < water < path < sidewalk.
export const PARK_LAYER = {
  lawn: LAYER.grass + 1,
  garden: LAYER.grass + 2,
  shore: LAYER.grass + 3,
  water: LAYER.water,
  path: LAYER.water + 2,
};
const LAWN_KINDS = new Set(["park", "grass", "recreation_ground"]);
export const STRIPE_M = 4.5; // one mower pass
const FRINGE_M = 1.1; // the unmown strip inside a park's edge
const PATH_M = 1.8;
const SHORE_M = 2.4;
const PATH_PARK_M2 = 5000; // a park this big gets a path along its long diagonal; four times this, both

const signedArea = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
};
const finite = (ring) =>
  Array.isArray(ring) && ring.length >= 3 && ring.every((p) => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
const openRing = (ring) =>
  ring.length > 3 && ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring;
function inside(ring, x, y) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// The closed lawn and garden areas, each as { id, kind, outer, holes, area, rect }.
export function parkAreas(map) {
  const out = [];
  for (const a of map?.parks ?? []) {
    if (!a?.closed || !(LAWN_KINDS.has(a.kind) || a.kind === "garden") || !Array.isArray(a.rings)) continue;
    const rings = a.rings.filter(finite).map(openRing);
    if (!rings.length) continue;
    rings.sort((p, q) => Math.abs(signedArea(q)) - Math.abs(signedArea(p)));
    const outer = rings[0];
    const area = Math.abs(signedArea(outer)) - rings.slice(1).reduce((s, r) => s + Math.abs(signedArea(r)), 0);
    if (!(area > 20)) continue;
    out.push({
      id: String(a.id),
      kind: a.kind === "garden" ? "garden" : "lawn",
      outer,
      holes: rings.slice(1),
      area,
      rect: minRect(outer),
    });
  }
  return out;
}
export const inPark = (park, x, y) => inside(park.outer, x, y) && !park.holes.some((h) => inside(h, x, y));

// Fill a ring with holes into a builder, facing up.
function fill(builder, outer, holes, uvScale, extras = null) {
  const contour = outer.map(([x, y]) => new THREE.Vector2(x, y));
  const holeContours = holes.map((h) => h.map(([x, y]) => new THREE.Vector2(x, y)));
  const pts = [...outer, ...holes.flat()];
  let tris;
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, holeContours);
  } catch {
    return;
  }
  const ex = extras && [extras, extras, extras];
  for (const [i, j, k] of tris) {
    const [a, b, c] = [pts[i], pts[j], pts[k]].map(([x, y]) => [x, y, 0]);
    builder.tri(
      a,
      b,
      c,
      [a, b, c].map((p) => [p[0] * uvScale, p[1] * uvScale]),
      null,
      [0, 0, 1],
      ex,
    );
  }
}

// A band along a ring, `from`..`to` meters toward `side` (+1 the ring's interior, -1 outward).
function band(builder, ring, from, to, side, opts = {}) {
  const ccw = signedArea(ring) > 0;
  // lateral > 0 is right of travel: a counter-clockwise ring has its interior on the left
  const k = (ccw ? -1 : 1) * side;
  const path = new RibbonPath([...ring, ring[0]]);
  builder.ribbon(path, Math.min(from * k, to * k), Math.max(from * k, to * k), 0, opts);
}

// Mown lawn: the base grass, a little greener, with stripes a mower leaves. Each pass lays the
// blades toward its direction of travel, so a stripe looks lighter seen along the lay and darker
// seen against it, and the pattern swaps as the camera goes round (aStripe = the stripes'
// direction in sim x, y, a per-park phase and their strength; the fringe has none).
export function lawnMaterial() {
  const material = snowable(
    withMacroVariation(
      new THREE.MeshStandardMaterial({ map: grassTexture(), color: 0xe4f2d2, roughness: 0.93, vertexColors: true }),
      0.06,
      0.28,
    ),
    "grass",
  );
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec4 aStripe;\nvarying vec4 vStripe;\nvarying vec3 vLawnW;",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvStripe = aStripe;\nvLawnW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vStripe;\nvarying vec3 vLawnW;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        if ( vStripe.w > 0.0 ) {
          vec2 lay = normalize( vec2( vStripe.x, - vStripe.y ) + 1e-6 ); // world xz
          float across = dot( vLawnW.xz, vec2( - lay.y, lay.x ) ) / ${STRIPE_M.toFixed(1)} + vStripe.z;
          float fw = max( fwidth( across ), 1e-4 );
          float tri = abs( fract( across * 0.5 ) * 2.0 - 1.0 );
          float pass = 1.0 - 2.0 * clamp( ( tri - 0.5 ) / fw + 0.5, 0.0, 1.0 );
          vec3 toEye = cameraPosition - vLawnW;
          float along = dot( normalize( toEye.xz + 1e-4 ), lay );
          float sheen = pass * along * vStripe.w * ( 1.0 - smoothstep( 0.25, 0.7, fw ) );
          diffuseColor.rgb *= 1.0 + 0.16 * sheen;
        }`,
      );
  };
  material.customProgramCacheKey = () => `lawn-stripes-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// Planted beds: dark mulch, clumps of foliage and patches of late-summer flowers, laid out in
// world space so beds of any shape share one material.
export function gardenMaterial() {
  const material = snowable(
    new THREE.MeshStandardMaterial({ map: grassTexture(), color: 0xffffff, roughness: 0.9 }),
    "grass",
  );
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vBedXZ;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvBedXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vBedXZ;
        float bedHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec2 cell = floor( vBedXZ / 0.7 ), at = fract( vBedXZ / 0.7 ) - 0.5;
          float h = bedHash( cell ), r = 0.28 + 0.18 * bedHash( cell + 3.1 );
          float plant = 1.0 - smoothstep( r - 0.06, r, length( at + ( vec2( bedHash( cell + 7.0 ), bedHash( cell + 9.0 ) ) - 0.5 ) * 0.2 ) );
          vec3 mulch = vec3( 0.22, 0.15, 0.10 ) * ( 0.8 + 0.4 * bedHash( floor( vBedXZ / 0.06 ) ) );
          vec3 bloom = h < 0.2 ? vec3( 0.78, 0.18, 0.22 ) : h < 0.34 ? vec3( 0.92, 0.72, 0.2 ) : h < 0.44 ? vec3( 0.62, 0.38, 0.72 ) : h < 0.5 ? vec3( 0.95, 0.93, 0.88 ) : vec3( 0.0 );
          float flower = step( 0.0001, bloom.r ) * step( 0.55, bedHash( floor( vBedXZ / 0.09 ) ) );
          vec3 leaves = diffuseColor.rgb * vec3( 0.75, 0.95, 0.7 );
          diffuseColor.rgb = mix( mulch, mix( leaves, bloom, flower ), plant );
        }`,
      );
  };
  material.customProgramCacheKey = () => `garden-beds-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// Compacted gravel for footpaths and wet stone for shores, both from the sidewalk concrete. In
// rain a gravel path holds puddles in its ruts (`puddles`): dark, mirror-smooth patches.
function looseMaterial(color, surface, roughness, { puddles = false } = {}) {
  const material = new THREE.MeshStandardMaterial({ map: concreteTexture(), color, roughness, vertexColors: true });
  if (puddles) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.pathWet = lighting.wet;
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vPathXZ;")
        .replace(
          "#include <project_vertex>",
          "#include <project_vertex>\nvPathXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          uniform float pathWet;
          varying vec2 vPathXZ;
          float pathHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
          float pathNoise( vec2 p ) {
            vec2 i = floor( p ), f = fract( p );
            f = f * f * ( 3.0 - 2.0 * f );
            return mix( mix( pathHash( i ), pathHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( pathHash( i + vec2( 0.0, 1.0 ) ), pathHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
          }`,
        )
        .replace(
          "#include <map_fragment>",
          `#include <map_fragment>
          float pathPuddle = pathWet * smoothstep( 0.6, 0.68, 0.7 * pathNoise( vPathXZ * 0.8 ) + 0.3 * pathNoise( vPathXZ * 3.1 + 2.0 ) );
          diffuseColor.rgb *= 1.0 - 0.45 * pathPuddle;`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.04, pathPuddle );",
        );
    };
    material.customProgramCacheKey = () => "path-puddles-v1";
  }
  return snowable(withMacroVariation(material, 0.08, 0.3), surface);
}

// Is a point clear of solid scenery (trees, posts, buildings and their porches) by `r`?
const clearances = new WeakMap();
function clearance(map) {
  if (clearances.has(map)) return clearances.get(map);
  const cell = 20,
    grid = new Map();
  const put = (x, y, r) => {
    const k = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push([x, y, r]);
  };
  const scenery = sceneryFor(map);
  for (const c of scenery.circles ?? [])
    if (Number.isFinite(c.x) && Number.isFinite(c.y)) put(c.x, c.y, c.radius ?? 0.3);
  const footprints = new FootprintIndex(buildingShapes(map).map((b) => b.pts));
  const test = (x, y, r) => {
    const gx = Math.floor(x / cell),
      gy = Math.floor(y / cell);
    for (let i = gx - 1; i <= gx + 1; i++)
      for (let j = gy - 1; j <= gy + 1; j++)
        for (const [cx, cy, cr] of grid.get(`${i},${j}`) ?? []) if (Math.hypot(x - cx, y - cy) < r + cr) return false;
    return !footprints.near(x, y, r) && (map.roadDistance?.(x, y)?.distance ?? 99) > r + 2;
  };
  clearances.set(map, test);
  return test;
}

// Footpaths worn across a park along the diagonals of its bounding rectangle, kept to the parts
// of each diagonal that lie inside the park, out of buildings and water and around tree trunks.
// Each is { pts: [[x, y], [x, y]], ux, uy } in sim meters.
export function parkPaths(map, parks = parkAreas(map), water = waterBodies(map)) {
  const clear = clearance(map);
  const wet = (x, y) => water.some((w) => inside(w.outer, x, y));
  const paths = [];
  for (const park of parks) {
    if (park.kind !== "lawn" || park.area < PATH_PARK_M2 || !park.rect) continue;
    const { cx, cy, ux, uy, hl, hw } = park.rect;
    const corners = [
      [-1, -1],
      [-1, 1],
    ].slice(0, park.area >= 4 * PATH_PARK_M2 ? 2 : 1);
    for (const [a, b] of corners) {
      const p = [cx + ux * hl * a - uy * hw * b, cy + uy * hl * a + ux * hw * b];
      const q = [cx - ux * hl * a + uy * hw * b, cy - uy * hl * a - ux * hw * b];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const dx = (q[0] - p[0]) / len,
        dy = (q[1] - p[1]) / len;
      let run = null;
      const close = () => {
        if (run && run.to - run.from >= 15)
          paths.push({
            pts: [run.from, run.to].map((s) => [p[0] + dx * s, p[1] + dy * s]),
            ux: dx,
            uy: dy,
            park: park.id,
          });
        run = null;
      };
      for (let s = 0; s <= len; s += 1) {
        const x = p[0] + dx * s,
          y = p[1] + dy * s;
        const ok = inPark(park, x, y) && !wet(x, y) && clear(x, y, PATH_M / 2 + 0.4);
        if (ok && !run) run = { from: s, to: s };
        else if (ok) run.to = s;
        else close();
      }
      close();
    }
  }
  return paths;
}

// Lamps along each path every PATH_LAMP_M, on alternate sides, at the edge of the gravel.
export const PATH_LAMP_M = 32;
export function pathLamps(map, paths = parkPaths(map)) {
  const clear = clearance(map);
  const out = [];
  for (const path of paths) {
    const [p, q] = path.pts;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    for (let k = 0, s = PATH_LAMP_M / 2; s < len; s += PATH_LAMP_M, k++) {
      const side = k % 2 ? 1 : -1,
        off = PATH_M / 2 + 0.35;
      const x = p[0] + path.ux * s + path.uy * off * side,
        y = p[1] + path.uy * s - path.ux * off * side;
      if (clear(x, y, 0.5)) out.push({ x, y });
    }
  }
  return out;
}

// Benches every so often beside each path, facing it, each with a litter bin at one end on some.
export function parkFurniture(map, paths = parkPaths(map)) {
  const clear = clearance(map);
  const out = [];
  for (const path of paths) {
    const [p, q] = path.pts;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.floor(len / 28);
    for (let k = 1; k <= n; k++) {
      const key = `${path.park}:${Math.round(p[0])}:${k}`;
      const s = (k / (n + 1)) * len,
        side = hash01(key, 1) < 0.5 ? -1 : 1;
      const off = PATH_M / 2 + 0.75;
      const x = p[0] + path.ux * s + path.uy * off * side,
        y = p[1] + path.uy * s - path.ux * off * side;
      if (!clear(x, y, 1.2)) continue;
      // the bench faces the path: its back is away from it
      out.push({ kind: "bench", x, y, ux: path.ux, uy: path.uy, back: side, key });
      if (hash01(key, 2) < 0.5) {
        const bx = x + path.ux * 1.6,
          by = y + path.uy * 1.6;
        if (clear(bx, by, 0.6)) out.push({ kind: "bin", x: bx, y: by, ux: path.ux, uy: path.uy, key });
      }
    }
  }
  return out;
}

const WOOD = new THREE.Color(0x8a6646),
  FRAME = new THREE.Color(0x2f3337),
  BIN = new THREE.Color(0x2d4a3b),
  POST = new THREE.Color(0x24352c),
  LID = new THREE.Color(0x23282b);
function furnitureInto(b, f) {
  const { x, y, ux, uy } = f;
  const at = (a, c) => [x + ux * a - uy * c, y + uy * a + ux * c];
  if (f.kind === "bench") {
    const back = f.back; // +1: the back is on the right of (ux, uy)
    for (const [c, z0] of [
      [-0.12, 0.42],
      [0.06, 0.42],
    ]) {
      const [sx, sy] = at(0, -c * back);
      b.box(sx, sy, ux, uy, 0.9, 0.075, z0, z0 + 0.045, WOOD);
    }
    for (const z0 of [0.55, 0.7]) {
      const [sx, sy] = at(0, 0.24 * back);
      b.box(sx, sy, ux, uy, 0.9, 0.02, z0, z0 + 0.09, WOOD);
    }
    for (const a of [-0.72, 0.72]) {
      const [lx, ly] = at(a, 0.02 * back);
      b.box(lx, ly, ux, uy, 0.03, 0.27, 0, 0.42, FRAME);
      const [px, py] = at(a, 0.25 * back);
      b.box(px, py, ux, uy, 0.03, 0.025, 0.42, 0.82, FRAME);
    }
  } else {
    b.box(x, y, ux, uy, 0.24, 0.24, 0, 0.86, BIN);
    b.box(x, y, ux, uy, 0.27, 0.27, 0.86, 0.94, LID);
  }
}

// What stands out on the grass, each kept inside its park and clear of trees, buildings, water, paths
// and one another: { kind, x, y, ux, uy, hl, hw, key }, hl and hw the half length and width it takes up.
const GROUNDS = [
  { kind: "playground", min: 3500, hl: 7, hw: 5 },
  { kind: "picnic", min: 2500, hl: 1.4, hw: 1.3 },
  { kind: "picnic", min: 2500, hl: 1.4, hw: 1.3 },
  { kind: "picnic", min: 6000, hl: 1.4, hw: 1.3 },
];
export const GROUND_MARGIN_M = 1.2;
export function parkGrounds(
  map,
  parks = parkAreas(map),
  water = waterBodies(map),
  paths = parkPaths(map, parks, water),
) {
  const clear = clearance(map);
  // (beyond the map's extent the filler city stands on the grass)
  const [x0, y0, x1, y1] = map.extent ?? [-Infinity, -Infinity, Infinity, Infinity];
  const out = [];
  const offPath = (x, y, r) =>
    paths.every(({ pts: [p, q], ux, uy }) => {
      const along = (x - p[0]) * ux + (y - p[1]) * uy,
        len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const t = Math.max(0, Math.min(len, along));
      return Math.hypot(x - p[0] - ux * t, y - p[1] - uy * t) > PATH_M / 2 + r;
    });
  for (const park of parks) {
    if (park.kind !== "lawn" || !park.rect) continue;
    const { cx, cy, ux, uy, hl: parkL, hw: parkW } = park.rect;
    const own = [];
    GROUNDS.forEach((g, n) => {
      if (park.area < g.min) return;
      const { hl, hw } = g;
      const fits = (x, y) => {
        // (a grid over its footprint, close enough to catch a tree standing on it)
        const na = Math.max(1, Math.ceil(hl / 2)),
          nc = Math.max(1, Math.ceil(hw / 2));
        for (let i = -na; i <= na; i++)
          for (let j = -nc; j <= nc; j++) {
            const a = (i / na) * (hl + GROUND_MARGIN_M),
              c = (j / nc) * (hw + GROUND_MARGIN_M);
            const px = x + ux * a - uy * c,
              py = y + uy * a + ux * c;
            if (px < x0 || px > x1 || py < y0 || py > y1) return false;
            if (!inPark(park, px, py) || inWater(water, px, py)) return false;
            if (!clear(px, py, 0.8) || !offPath(px, py, 0.4)) return false;
          }
        return own.every((o) => Math.hypot(o.x - x, o.y - y) > Math.hypot(o.hl, o.hw) + Math.hypot(hl, hw) + 1);
      };
      for (let attempt = 0; attempt < 60; attempt++) {
        const key = `${park.id}:${g.kind}:${n}`;
        const a = (hash01(key, attempt * 2 + 1) * 2 - 1) * Math.max(0, parkL - hl),
          c = (hash01(key, attempt * 2 + 2) * 2 - 1) * Math.max(0, parkW - hw);
        const x = cx + ux * a - uy * c,
          y = cy + uy * a + ux * c;
        if (!fits(x, y)) continue;
        own.push({ kind: g.kind, x, y, ux, uy, hl, hw, key });
        break;
      }
    });
    out.push(...own);
  }
  return out;
}

// Reeds in patches along the banks of ponds and slow rivers, at the water's edge: [x, y, height, key].
// `open(x, y)`: the place is clear of bridges and the streets beside the water (openBank).
export const REEDS_MAX = 900;
export const openBank = (map) => (x, y) => (map.roadDistance?.(x, y)?.distance ?? 99) > BRIDGE_EDGE_M;
const BRIDGE_EDGE_M = 5; // the sidewalk and parapet beyond a bridge's asphalt
export function reedBeds(bodies, open = () => true) {
  const out = [];
  const length = (ring) =>
    ring.reduce((sum, p, i) => sum + Math.hypot(p[0] - ring.at(i - 1)[0], p[1] - ring.at(i - 1)[1]), 0);
  // patches some 14 m long on about a third of the bank, fewer along a long river
  const bank = bodies.reduce((sum, body) => sum + length(body.outer), 0);
  const share = Math.min(0.33, (0.7 * REEDS_MAX) / Math.max(1, bank));
  for (const [n, body] of bodies.entries()) {
    const ring = body.outer,
      ccw = signedArea(ring) > 0 ? 1 : -1;
    let run = 0;
    for (let i = 0; i < ring.length && out.length < REEDS_MAX; i++) {
      const [x0, y0] = ring[i],
        [x1, y1] = ring[(i + 1) % ring.length];
      const len = Math.hypot(x1 - x0, y1 - y0);
      for (let s = 0; s < len && out.length < REEDS_MAX; s += 0.7, run += 0.7) {
        const key = `${n}:${Math.round(run * 10)}`;
        if (hash01(`${n}:${Math.floor(run / 14)}`, 1) > share || hash01(key, 2) < 0.25) continue;
        const ux = (x1 - x0) / len,
          uy = (y1 - y0) / len,
          off = (0.1 + 0.8 * hash01(key, 3)) * ccw; // outward: right of a counter-clockwise ring
        const x = x0 + ux * s + uy * off,
          y = y0 + uy * s - ux * off;
        if (open(x, y)) out.push([x, y, 0.9 + 0.8 * hash01(key, 4), key]);
      }
    }
  }
  return out;
}

const CHIPS = new THREE.Color(0x9a7650),
  REED = [0x6f7d3a, 0x86863f, 0x5f7034].map((c) => new THREE.Color(c)),
  CATTAIL = new THREE.Color(0x4d3423),
  SLIDE = new THREE.Color(0xd8a51e),
  PLAY = [0xc0392b, 0x2a6f97].map((c) => new THREE.Color(c));
// A line painted on the grass, or a pad laid on it, from (a0, c0) to (a1, c1) in a piece's own axes.
function groundRect(b, at, a0, c0, a1, c1, color) {
  const P = (a, c) => [...at(a, c), 0];
  const corners = [P(a0, c0), P(a1, c0), P(a1, c1), P(a0, c1)];
  b.quad(
    ...corners,
    corners.map(([x, y]) => [x / 1.5, y / 1.5]),
    color,
    [0, 0, 1],
  );
}
// `ground`: the flat builder for what lies on the grass; `b`: what stands on it.
function groundsInto(b, ground, g) {
  const { x, y, ux, uy, hl, hw } = g;
  const at = (a, c) => [x + ux * a - uy * c, y + uy * a + ux * c];
  const box = (a, c, la, lc, z0, z1, color) => b.box(...at(a, c), ux, uy, la, lc, z0, z1, color, { bottom: true });
  // a leg leaning from (a0, c0) on the ground to (a1, c1) at height z
  const leg = (a0, c0, a1, c1, z, color, r = 0.04) => {
    for (const [da, dc] of [
      [r, 0],
      [0, r],
    ]) {
      const P = (a, c, h) => [...at(a, c), h];
      const ring = [P(a0 - da, c0 - dc, 0), P(a0 + da, c0 + dc, 0), P(a1 + da, c1 + dc, z), P(a1 - da, c1 - dc, z)];
      b.quad(...ring, null, color);
      b.quad(...ring.toReversed(), null, color);
    }
  };
  if (g.kind === "playground") {
    groundRect(ground, at, -hl, -hw, hl, hw, CHIPS);
    for (const c of [-hw, hw]) box(0, c, hl, 0.07, 0, 0.2, WOOD);
    for (const a of [-hl, hl]) box(a, 0, 0.07, hw, 0, 0.2, WOOD);
    const paint = PLAY[Math.floor(hash01(g.key, 900) * PLAY.length)];
    // the swings: two A-frames, a beam, and three seats on their chains
    for (const a of [-5.6, -0.8]) for (const c of [-1.1, 1.1]) leg(a, c - 1.2, a, -1.2, 2.4, paint, 0.05);
    box(-3.2, -1.2, 2.45, 0.05, 2.35, 2.45, paint);
    for (const a of [-4.7, -3.2, -1.7]) {
      for (const d of [-0.22, 0.22]) box(a + d, -1.2, 0.012, 0.012, 0.5, 2.35, FRAME);
      box(a, -1.2, 0.25, 0.09, 0.46, 0.5, FRAME);
    }
    // the slide: a platform on posts under a little roof, a ladder up and a chute down
    for (const a of [3.1, 4.5]) for (const c of [-0.6, 0.6]) box(a, c, 0.05, 0.05, 0, 2.6, paint);
    box(3.8, 0, 0.75, 0.65, 1.4, 1.48, WOOD);
    box(3.8, 0, 0.85, 0.75, 2.6, 2.68, SLIDE);
    for (const z of [0.3, 0.65, 1]) box(4.75, 0, 0.03, 0.35, z, z + 0.05, FRAME);
    const chute = (c, z) => [...at(3.05, c), z],
      foot = (c, z) => [...at(0.7, c), z];
    b.quad(chute(-0.3, 1.45), chute(0.3, 1.45), foot(0.3, 0.2), foot(-0.3, 0.2), null, SLIDE, [0, 0, 1]);
    for (const c of [-0.3, 0.3]) {
      const side = [chute(c, 1.45), chute(c, 1.7), foot(c, 0.45), foot(c, 0.2)];
      b.quad(...side, null, SLIDE);
      b.quad(...side.toReversed(), null, SLIDE);
    }
  } else {
    // a picnic table with a bench on each side
    box(0, 0, 0.95, 0.38, 0.7, 0.75, WOOD);
    for (const c of [-0.72, 0.72]) box(0, c, 0.95, 0.14, 0.42, 0.46, WOOD);
    for (const a of [-0.65, 0.65]) {
      box(a, 0, 0.04, 0.8, 0.36, 0.42, FRAME);
      for (const c of [-0.6, 0.6]) leg(a, c, a, c * 0.4, 0.7, FRAME, 0.035);
    }
  }
}
function reedInto(b, [x, y, h, key]) {
  const color = REED[Math.floor(hash01(key, 5) * REED.length)];
  for (let i = 0; i < 4; i++) {
    const a = hash01(key, 10 + i) * Math.PI * 2,
      lean = 0.1 + 0.25 * hash01(key, 20 + i),
      top = h * (0.7 + 0.3 * hash01(key, 30 + i));
    const c = Math.cos(a),
      s = Math.sin(a);
    const root = [x + c * 0.06, y + s * 0.06],
      w = 0.022;
    const p = [root[0] - s * w, root[1] + c * w, 0],
      q = [root[0] + s * w, root[1] - c * w, 0],
      tip = [root[0] + c * lean * h, root[1] + s * lean * h, top];
    b.tri(p, q, tip, null, color);
    b.tri(q, p, tip, null, color);
  }
  // some carry a brown cattail
  if (hash01(key, 6) < 0.4) {
    b.box(x, y, 1, 0, 0.008, 0.008, 0, h * 1.05, color);
    b.box(x, y, 1, 0, 0.025, 0.025, h * 0.85, h * 1.02, CATTAIL);
  }
}

export function buildParks(map) {
  const group = new THREE.Group();
  group.name = "Parks and water";
  const parks = parkAreas(map),
    bodies = waterBodies(map);
  const lawn = new GeoBuilder({ colors: true, attributes: { aStripe: [1, 0, 0, 0] } }),
    garden = new GeoBuilder(),
    shore = new GeoBuilder({ colors: true }),
    path = new GeoBuilder({ colors: true }),
    furniture = new GeoBuilder({ colors: true });
  const FRINGE = new THREE.Color(0xc2cfa8);
  for (const park of parks) {
    if (park.kind === "garden") {
      fill(garden, park.outer, park.holes, 1 / 14);
      continue;
    }
    const r = park.rect ?? { ux: 1, uy: 0 };
    // (stripes run along the park's long side, each park on its own phase)
    lawn.use("aStripe", [r.ux, r.uy, hash01(park.id, 5) * 2, park.area > 400 ? 1 : 0]);
    fill(lawn, park.outer, park.holes, 1 / 14);
    lawn.use("aStripe", [1, 0, 0, 0]);
    // the unmown fringe paints over the lawn's edge (later in the same buffer, at the same depth)
    band(lawn, park.outer, 0, FRINGE_M, 1, { scale: 14, color: FRINGE });
    for (const hole of park.holes) band(lawn, hole, 0, FRINGE_M, -1, { scale: 14, color: FRINGE });
  }
  const WET_EDGE = new THREE.Color(0x6f675a),
    DRY_EDGE = new THREE.Color(0xa49a86);
  for (const body of bodies) {
    for (const ring of [body.outer, ...body.holes]) {
      const out = ring === body.outer ? -1 : 1;
      band(shore, ring, 0, 0.9, out, { scale: 1.5, color: WET_EDGE });
      band(shore, ring, 0.9, SHORE_M, out, { scale: 1.5, color: DRY_EDGE });
    }
  }
  const paths = parkPaths(map, parks, bodies);
  const GRAVEL = new THREE.Color(0xc9b99a),
    WORN = new THREE.Color(0xb4ad8a);
  for (const p of paths) {
    path.ribbon(p.pts, -PATH_M / 2, PATH_M / 2, 0, { scale: 1.5, color: GRAVEL });
    // the grass either side is trodden thin and pale (on the lawn, under the gravel's edge)
    lawn.ribbon(p.pts, -PATH_M / 2 - 0.55, PATH_M / 2 + 0.55, 0, { scale: 14, color: WORN });
  }
  const items = parkFurniture(map, paths);
  for (const f of items) furnitureInto(furniture, f);
  const grounds = parkGrounds(map, parks, bodies, paths);
  for (const g of grounds) groundsInto(furniture, path, g);
  const reeds = reedBeds(bodies, openBank(map));
  for (const reed of reeds) reedInto(furniture, reed);
  const lamps = pathLamps(map, paths);
  const heads = new GeoBuilder();
  for (const { x, y } of lamps) {
    // a slim green post with a lantern on top
    furniture.box(x, y, 1, 0, 0.06, 0.06, 0, 3.4, POST);
    furniture.box(x, y, 1, 0, 0.16, 0.16, 3.4, 3.48, POST, { bottom: true });
    heads.box(x, y, 1, 0, 0.12, 0.12, 3.48, 3.85);
    furniture.box(x, y, 1, 0, 0.17, 0.17, 3.85, 3.93, POST, { bottom: true });
  }

  const ground = (builder, material, layer, name) => {
    if (builder.empty) return null;
    const mesh = new THREE.Mesh(builder.toGeometry(), material);
    mesh.name = name;
    groundLayer(mesh, layer);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    return mesh;
  };
  ground(lawn, lawnMaterial(), PARK_LAYER.lawn, "Park lawns");
  ground(garden, gardenMaterial(), PARK_LAYER.garden, "Garden beds");
  ground(shore, looseMaterial(0xffffff, "concrete", 0.7), PARK_LAYER.shore, "Shores");
  if (bodies.length) {
    const water = new THREE.Mesh(
      waterGeometry(bodies),
      waterMaterial({ deep: 0x22403f, shallow: 0x4d6656, chop: 0.7 }),
    );
    water.name = "Mapped water";
    groundLayer(water, PARK_LAYER.water);
    water.matrixAutoUpdate = false;
    group.add(water);
  }
  ground(path, looseMaterial(0xffffff, "concrete", 0.95, { puddles: true }), PARK_LAYER.path, "Park paths");
  if (!furniture.empty) {
    const mesh = new THREE.Mesh(
      furniture.toGeometry(),
      snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), "roof"),
    );
    mesh.name = "Park benches and bins";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  if (!heads.empty) {
    // the lanterns glow warm after dark
    const glass = glowsAtNight(
      new THREE.MeshStandardMaterial({ color: 0xf2ead8, emissive: 0xffd9a0, roughness: 0.3 }),
      0,
      2.2,
    );
    const mesh = new THREE.Mesh(heads.toGeometry(), glass);
    mesh.name = "Park lanterns";
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  group.userData.counts = {
    parks: parks.filter((p) => p.kind === "lawn").length,
    gardens: parks.filter((p) => p.kind === "garden").length,
    water: bodies.length,
    paths: paths.length,
    benches: items.filter((f) => f.kind === "bench").length,
    bins: items.filter((f) => f.kind === "bin").length,
    lamps: lamps.length,
    playgrounds: grounds.filter((g) => g.kind === "playground").length,
    tables: grounds.filter((g) => g.kind === "picnic").length,
    reeds: reeds.length,
  };
  return group;
}
