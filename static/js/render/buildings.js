// Buildings from OSM footprints. Houses (most of Kitsilano) get walls with windows and a gabled or
// hipped roof when the footprint is roughly rectangular; larger or taller buildings get flat roofs
// and an apartment/storefront facade. Each building picks one of three facade styles for its kind
// (textures.js): houses in lap siding, cedar shakes or stucco; blocks in render, brick or a glass
// curtain wall. Houses facing a street get the details that make a Kitsilano block: a front porch
// with steps and posts, a brick chimney, a clipped hedge along the front yard, and under the eaves
// a soffit, a gutter and a downspout. Flat roofs sit inside a parapet and carry a stair penthouse,
// air handlers and vent stacks; blocks get a cornice, and shop fronts on a street get awnings.
// Geometry is merged per ~180 m chunk so the camera and the shadow pass can skip what they cannot
// see; the styles share one atlas, so they add no draws.

import * as THREE from "three";
import { snowable } from "./weather.js";
import { GeoBuilder, hash01, planarUV } from "./geo.js";
import {
  DETAIL_TILE,
  FACADE_STYLES,
  FACADE_TILE,
  facadeTextures,
  flatRoofSurface,
  flatRoofTexture,
  shingleSurface,
  shingleTexture,
  grassTexture,
} from "./textures.js";
import { buildingShapes, minRect } from "../map/building-scenery.js";
import { NIGHT_LIGHT_FRAGMENT, NIGHT_LIGHT_PARS, nightLights, withoutPointLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

const CHUNK = 180;
const SHINGLE_TILE = 4;
const FLAT_TILE = 9;
const EAVE = 0.4;
const PARAPET = 0.55; // how far a flat roof sits below the top of its walls
const PARAPET_WIDTH = 0.25;

const HOUSE_COLORS = [
  0xf2eee6, 0xe9dfc8, 0xd8d3c6, 0xb6c3ae, 0x9fb1c2, 0x707d88, 0x414c58, 0xc9b99c, 0xeadba4, 0x8f604b, 0xf5f3ec,
  0x5f705d, 0xc6cfd4, 0xa77b5c,
];
const BLOCK_COLORS = [0xdad2c4, 0xc9b9a0, 0xaba59c, 0x9d6c56, 0xe4dfd5, 0x8f9296, 0xb98b6b, 0xcfc8bb];
// stained cedar, weathered grey shakes, and the clay-to-chocolate range of brick
const CEDAR_COLORS = [0x9a6b47, 0x7d5a40, 0xa98a6c, 0x8c8a84, 0x6f6a62, 0xb08b62];
const BRICK_COLORS = [0xa4553f, 0x8e4a3a, 0xb26a4e, 0x7a4636, 0x9c6a52, 0xb98a6a];
const CURTAIN_COLORS = [0x5d7480, 0x4f6670, 0x6e8792, 0x55636c, 0x708a8a];
const ROOF_COLORS = [0x6d7075, 0x585b60, 0x80695a, 0x777b80, 0x5d6e67, 0x8c7765, 0x4c4e53, 0x9a6452];
const FLAT_COLORS = [0x9c9c98, 0x8b8d8f, 0xa9a59c, 0x7a7d80];
const AWNING_COLORS = [0x7a1f24, 0x1f4a3a, 0x1d2f4f, 0x2b2b2b, 0x8a6a3a, 0x4a2a4a, 0x9c3b22];
const METAL = new THREE.Color(0x9ea3a7),
  DARK_METAL = new THREE.Color(0x4d5257);

const color = (list, key, salt, jitter = 0.08) => {
  const c = new THREE.Color(list[Math.floor(hash01(key, salt) * list.length)]);
  return c.multiplyScalar(1 - jitter + 2 * jitter * hash01(key, salt + 1));
};

// Which facade style a building wears: mostly the plain one of its kind, with taller blocks more
// often glazed and low ones more often brick.
export function facadeStyle(kind, key, height = 0) {
  const r = hash01(key, 13);
  if (kind === "house") return r < 0.55 ? "siding" : r < 0.8 ? "shakes" : "stucco";
  const glass = height > 18 ? 0.45 : 0.12;
  return r < glass ? "curtain" : r < glass + (height > 18 ? 0.2 : 0.4) ? "brick" : "render";
}

// The facade shader: samples the kind's atlas at the building's style column, adds the fine wall
// finish (siding boards, shakes, brick), and behind each window a room seen in depth (interior
// mapping: a ray through the glass into a box one bay wide, one storey tall and one bay deep).
// After dark rooms light up one by one as night deepens, each wall with its own pattern seeded in
// world space, a few flickering blue with a television; shop windows stay lit.
const ROOM_DEPTH = 1; // in bays (3 m)
function wallMaterial(kind) {
  const { map, mask, normalMap, detailMap, columns } = facadeTextures(kind);
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(1, 1),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, nightLights);
    shader.uniforms.tintMask = { value: mask };
    shader.uniforms.detailMap = { value: detailMap };
    shader.uniforms.uNight = lighting.night;
    shader.uniforms.uTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aFacade;\nvarying float vFacade;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvFacade = aFacade;");
    // The driven car's real spots cast shadows on walls. Only traffic needs analytic beams here.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n#define FACADE_SPOTLIGHTS\nuniform int nightEgoBeam;\n${NIGHT_LIGHT_PARS}`,
      )
      .replace(
        "#include <lights_fragment_begin>",
        `${withoutPointLights(THREE.ShaderChunk.lights_fragment_begin)}\n${NIGHT_LIGHT_FRAGMENT}`,
      )
      .replace(
        "#include <normalmap_pars_fragment>",
        `#include <normalmap_pars_fragment>
        uniform sampler2D tintMask;
        uniform sampler2D detailMap;
        uniform float uNight;
        uniform float uTime;
        varying float vFacade;
        // One style's column of the atlas, repeating; derivatives come from the unwrapped
        // coordinates so the mip level does not jump at the tile seams.
        vec4 facadeAtlas( sampler2D t, vec2 uv ) {
          vec2 k = vec2( ${(1 / columns).toFixed(6)}, 1.0 );
          return textureGrad( t, vec2( ( fract( uv.x ) + vFacade ) * k.x, uv.y ), dFdx( uv ) * k, dFdy( uv ) * k );
        }
        float facadeHash( vec3 p ) {
          p = fract( p * 0.1031 );
          p += dot( p, p.zyx + 31.32 );
          return fract( ( p.x + p.y ) * p.z );
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `vec4 facadeMask = facadeAtlas( tintMask, vMapUv );
        vec4 facadeFine = facadeAtlas( detailMap, vMapUv * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)} );
        #ifdef USE_MAP
          diffuseColor *= facadeAtlas( map, vMapUv );
        #endif
        diffuseColor.rgb *= mix( 1.0, facadeFine.b * 2.0, facadeMask.r );
        // The room behind this bay's window, seeded in world space by the wall's plane and the bay,
        // so every wall has its own pattern while overlapping copies of one wall (two footprints
        // sharing it) agree and cannot flicker against each other.
        vec3 wallN = normalize( vNormal );
        float wallPlane = floor( dot( - vViewPosition - viewMatrix[ 3 ].xyz, wallN ) * 2.0 + 0.5 );
        vec2 roomCell = floor( vMapUv * 4.0 ), roomAt = fract( vMapUv * 4.0 );
        float roomSeed = facadeHash( vec3( roomCell, mod( wallPlane, 4096.0 ) + 0.5 ) );
        vec3 roomColor = vec3( 0.0 );
        {
          // the wall's own frame, worked out from its normal (walls are vertical and their texture's
          // u runs along them): steadier than screen-space derivatives at grazing angles
          vec3 worldN = ( vec4( wallN, 0.0 ) * viewMatrix ).xyz;
          vec3 wallT = ( viewMatrix * vec4( normalize( vec3( worldN.z, 0.0, - worldN.x ) + 1e-6 ), 0.0 ) ).xyz;
          vec3 wallB = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
          vec3 ray = - normalize( vViewPosition );
          vec3 d = vec3( dot( ray, wallT ), dot( ray, wallB ), dot( ray, wallN ) );
          vec3 roomAverage = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) ) * 0.6;
          roomColor = roomAverage;
          if ( d.z < -1e-4 ) {
            float tx = d.x > 1e-5 ? ( 1.0 - roomAt.x ) / d.x : d.x < -1e-5 ? - roomAt.x / d.x : 1e5;
            float ty = d.y > 1e-5 ? ( 1.0 - roomAt.y ) / d.y : d.y < -1e-5 ? - roomAt.y / d.y : 1e5;
            float tz = - ${ROOM_DEPTH.toFixed(1)} / d.z;
            // pick the face the ray meets first with ordered comparisons (exact float equality
            // flickers between faces at grazing angles)
            bool back = tz <= tx && tz <= ty;
            bool side = ! back && tx <= ty;
            float t = back ? tz : side ? tx : ty;
            vec3 hit = vec3( roomAt, 0.0 ) + d * t;
            vec3 wallTone = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) );
            if ( back ) roomColor = wallTone * ( 0.9 + 0.1 * step( 0.55, fract( hit.x * 1.7 + roomSeed ) ) );
            else if ( side ) roomColor = wallTone * 0.7;
            else if ( d.y < 0.0 ) roomColor = vec3( 0.40, 0.29, 0.20 ) * mix( 0.75, 1.15, fract( roomSeed * 5.3 ) );
            else roomColor = vec3( 0.95 );
            roomColor *= 1.0 - 0.4 * clamp( - hit.z / ${ROOM_DEPTH.toFixed(1)}, 0.0, 1.0 );
            // seen almost edge-on the room flattens to its average rather than flickering
            roomColor = mix( roomAverage, roomColor, smoothstep( 0.04, 0.2, - d.z ) );
          }
          // drawn curtains on some windows, closing in from both sides
          float curtain = step( 0.62, fract( roomSeed * 13.1 ) ) * step( 0.12 + 0.3 * fract( roomSeed * 7.7 ), abs( roomAt.x - 0.5 ) );
          roomColor = mix( roomColor, mix( vec3( 0.85, 0.80, 0.70 ), vec3( 0.55, 0.30, 0.25 ), fract( roomSeed * 19.3 ) ), curtain );
        }
        diffuseColor.rgb = mix( diffuseColor.rgb, roomColor * 0.6, facadeMask.g * 0.4 );`,
      )
      .replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR )
          diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, facadeMask.r );
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix( roughness * mix( 1.0, facadeFine.a, facadeMask.r ), 0.12, facadeMask.g );`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 mapN = facadeAtlas( normalMap, vMapUv ).xyz * 2.0 - 1.0;
        mapN.xy = mapN.xy * normalScale + ( facadeFine.xy * 2.0 - 1.0 ) * facadeMask.r;
        normal = normalize( tbn * mapN );`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if ( facadeMask.g > 0.01 && uNight > 0.0 ) {
          // about two rooms in five are in use tonight; each switches on at its own point in the dusk
          float inUse = step( fract( roomSeed * 11.3 ), 0.42 );
          float onAt = fract( roomSeed * 17.9 ) * 0.7;
          float lit = max( inUse * smoothstep( onAt, onAt + 0.08, uNight ), facadeMask.b * step( 0.12, uNight ) );
          float screen = step( 0.94, fract( roomSeed * 23.1 ) ) * ( 1.0 - facadeMask.b );
          vec3 tone = mix( vec3( 1.0, 0.68, 0.36 ), vec3( 0.62, 0.74, 1.0 ), screen );
          tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( uTime * ( 7.0 + 9.0 * roomSeed ) ) * sin( uTime * 3.1 + roomSeed * 40.0 ) );
          totalEmissiveRadiance += facadeMask.g * tone * lit * uNight * ( 0.35 + 0.85 * roomColor );
        }`,
      );
  };
  mat.customProgramCacheKey = () => `facade-atlas-${kind}`;
  return mat;
}

class Chunk {
  constructor() {
    const facade = () => {
      const b = new GeoBuilder({ colors: true, attributes: { aFacade: 1 } });
      b.uvScale = 1 / FACADE_TILE;
      return b;
    };
    this.house = facade();
    this.block = facade();
    this.roof = new GeoBuilder({ colors: true });
    this.roof.uvScale = 1 / SHINGLE_TILE;
    this.flat = new GeoBuilder({ colors: true });
    this.detail = new GeoBuilder({ colors: true });
    this.hedge = new GeoBuilder({ colors: true });
    this.hedge.uvScale = 1 / 3;
  }
}

const WHITE = new THREE.Color(0xf4f2ec),
  DECK = new THREE.Color(0x7d746a),
  BRICK = new THREE.Color(0x8a4c3c),
  STEP = new THREE.Color(0xa9a59c);
const HEDGE = [0x6f9a50, 0x7fa85a, 0x648c48];

// The details of a house with a street in front: porch, chimney, hedge.
function houseDetails(chunk, r, wallH, roofTop, key, roofCol, boxes) {
  if (chunk && hash01(key, 41) < 0.45) {
    // a chimney up through the roof near one gable end
    const end = hash01(key, 42) < 0.5 ? -1 : 1;
    const a = end * Math.max(0, r.hl - 0.9),
      c = r.hw * 0.35 * (hash01(key, 43) < 0.5 ? -1 : 1);
    chunk.detail.box(
      r.cx + r.ux * a - r.uy * c,
      r.cy + r.uy * a + r.ux * c,
      r.ux,
      r.uy,
      0.35,
      0.3,
      wallH - 0.5,
      roofTop + 0.7,
      BRICK,
    );
  }
  for (const box of boxes) {
    const { part, cx, cy, ux, uy, hl, hw, z0, z1 } = box;
    const materialColor =
      part === "porch"
        ? DECK
        : part === "porch_step"
          ? STEP
          : part === "porch_roof"
            ? roofCol
            : part === "door"
              ? new THREE.Color([0x5a2e22, 0x2b3a4a, 0x1f1f1f, 0x7a1f1f, 0x2f4a3a][Math.floor(hash01(key, 46) * 5)])
              : part === "hedge"
                ? new THREE.Color(HEDGE[Math.floor(hash01(key, 48) * HEDGE.length)])
                : WHITE;
    (part === "hedge" ? chunk.hedge : chunk.detail).box(cx, cy, ux, uy, hl, hw, z0, z1, materialColor);
  }
}

function walls(b, pts, h, col) {
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    b.quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h], null, col);
  }
}

// Under a pitched roof's overhang: a soffit board from the wall out to the eave, and along the eave
// a fascia with its gutter; a downspout runs from the gutter down one front corner.
function eaves(detail, r, zE, hip, key, trim) {
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const down = [0, 0, -1];
  const sides = hip ? [-1, 1, -2, 2] : [-1, 1];
  for (const side of sides) {
    const along = Math.abs(side) === 1; // the long sides (±hw); ±2 are a hip roof's ends (±hl)
    const s = Math.sign(side);
    const half = along ? r.hl + EAVE : r.hw + EAVE;
    const inner = along ? r.hw : r.hl,
      outer = inner + EAVE;
    const at = (t, d, z) => (along ? P(t, s * d, z) : P(s * d, t, z));
    detail.quad(at(-half, inner, zE), at(half, inner, zE), at(half, outer, zE), at(-half, outer, zE), null, trim, down);
    // the fascia and gutter: a small box along the eave edge
    const mid = at(0, outer + 0.06, 0);
    const ux = along ? r.ux : -r.uy,
      uy = along ? r.uy : r.ux;
    detail.box(mid[0], mid[1], ux, uy, half, 0.07, zE - 0.16, zE + 0.04, trim, { bottom: true });
  }
  // a downspout at one corner of a long side
  const s = hash01(key, 51) < 0.5 ? -1 : 1,
    e = hash01(key, 52) < 0.5 ? -1 : 1;
  const foot = P(e * (r.hl - 0.12), s * (r.hw + 0.07), 0);
  detail.box(foot[0], foot[1], r.ux, r.uy, 0.045, 0.045, 0, zE - 0.1, trim);
}

function pitchedRoof(chunk, wallsB, r, wallH, key, wallCol, roofCol) {
  const hip = hash01(key, 5) < 0.4;
  const hw = r.hw,
    hl = r.hl;
  const rise = hip ? Math.min(3.4, Math.max(1.3, hw * 0.62)) : Math.min(4.2, Math.max(1.5, hw * 0.78));
  const top = wallH + rise,
    zE = wallH - EAVE * (rise / hw);
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const up = [0, 0, 1];
  const A = P(-hl - EAVE, -hw - EAVE, zE),
    B = P(hl + EAVE, -hw - EAVE, zE);
  const C = P(hl + EAVE, hw + EAVE, zE),
    D = P(-hl - EAVE, hw + EAVE, zE);
  if (hip) {
    const rl = Math.max(0, hl - hw);
    const R1 = P(-rl, 0, top),
      R2 = P(rl, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    chunk.roof.tri(B, C, R2, null, roofCol, up);
    chunk.roof.tri(D, A, R1, null, roofCol, up);
  } else {
    const R1 = P(-hl - EAVE, 0, top),
      R2 = P(hl + EAVE, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    // gable ends, in the wall material
    for (const s of [-1, 1]) {
      const out = [s * r.ux, s * r.uy, 0];
      wallsB.tri(P(s * hl, -hw, wallH), P(s * hl, hw, wallH), P(s * hl, 0, top), null, wallCol, out);
    }
  }
  // a ridge cap along the top
  const ridge = hip ? Math.max(0, hl - hw) : hl + EAVE;
  if (ridge > 0.2)
    chunk.detail.box(r.cx, r.cy, r.ux, r.uy, ridge, 0.11, top - 0.04, top + 0.07, roofCol.clone().multiplyScalar(0.8));
  eaves(chunk.detail, r, zE, hip, key, WHITE);
  return top;
}

// A flat roof: the membrane sits a little below the top of the walls, inside a parapet with a cap.
function flatRoof(chunk, pts, h, key, wallCol) {
  const roofZ = h - PARAPET;
  chunk.flat.polygon(pts, roofZ, { scale: FLAT_TILE, color: color(FLAT_COLORS, key, 31) });
  const inner = wallCol.clone().multiplyScalar(0.82);
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * PARAPET_WIDTH,
      ny = (dx / l) * PARAPET_WIDTH; // inward for a counter-clockwise ring
    chunk.flat.quad(
      [p[0], p[1], h],
      [q[0], q[1], h],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      [
        [0, 0],
        [1, 0],
        [1, 0.1],
        [0, 0.1],
      ],
      wallCol,
      [0, 0, 1],
    );
    // the parapet's inner face, down to the membrane
    chunk.detail.quad(
      [p[0] + nx, p[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      null,
      inner,
      [nx, ny, 0],
    );
  }
  return roofZ;
}

// What stands on a flat roof: on larger roofs a stair penthouse, then one to three air handlers
// and a few vent stacks, each kept clear of the parapet and inside the footprint.
export function rooftopUnits(pts, key, height) {
  const r = minRect(pts);
  if (!r || r.hl < 3 || r.hw < 2.5 || height < 5) return [];
  const units = [];
  const fits = (u, v, hl, hw) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].every(([a, b]) => {
      const x = r.cx + r.ux * (u + a * hl) - r.uy * (v + b * hw),
        y = r.cy + r.uy * (u + a * hl) + r.ux * (v + b * hw);
      return insideOrNear(pts, x, y, 0);
    });
  const place = (part, salt, hl, hw, tall) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const u = (hash01(key, salt + attempt * 2) - 0.5) * 2 * Math.max(0, r.hl - hl - 1.2),
        v = (hash01(key, salt + attempt * 2 + 1) - 0.5) * 2 * Math.max(0, r.hw - hw - 1.2);
      const clear = units.every((o) => Math.abs(o.u - u) > o.hl + hl + 0.4 || Math.abs(o.v - v) > o.hw + hw + 0.4);
      if (clear && fits(u, v, hl + 0.3, hw + 0.3)) {
        units.push({
          part,
          u,
          v,
          hl,
          hw,
          tall,
          x: r.cx + r.ux * u - r.uy * v,
          y: r.cy + r.uy * u + r.ux * v,
          ux: r.ux,
          uy: r.uy,
        });
        return;
      }
    }
  };
  if (r.area > 260 && height > 9) place("penthouse", 61, 1.6, 1.3, 2.6);
  const handlers = 1 + Math.floor(hash01(key, 62) * (r.area > 200 ? 3 : 2));
  for (let n = 0; n < handlers; n++)
    place(
      "hvac",
      70 + n * 12,
      0.6 + 0.5 * hash01(key, 63 + n),
      0.45 + 0.25 * hash01(key, 64 + n),
      1 + 0.5 * hash01(key, 65 + n),
    );
  for (let n = 0; n < 3; n++)
    if (hash01(key, 90 + n) < 0.7) place("vent", 100 + n * 12, 0.09, 0.09, 0.7 + 0.5 * hash01(key, 93 + n));
  return units;
}

// A cornice along the top of a block's walls (a deep moulded band on render and brick, a slim metal
// coping on a curtain wall): a projecting strip with its face, soffit and top.
function cornice(detail, pts, h, style, trim) {
  const depth = style === "curtain" ? 0.08 : 0.24,
    tall = style === "curtain" ? 0.16 : 0.38;
  const z0 = h - tall,
    z1 = h + 0.04;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 0.5) continue;
    const tx = dx / l,
      ty = dy / l,
      ox = ty * depth,
      oy = -tx * depth; // outward for a counter-clockwise ring
    // run past the corners so neighbouring strips meet
    const a = [p[0] - tx * depth, p[1] - ty * depth],
      b = [q[0] + tx * depth, q[1] + ty * depth];
    const A = [a[0] + ox, a[1] + oy],
      B = [b[0] + ox, b[1] + oy];
    const out = [ty, -tx, 0];
    detail.quad([A[0], A[1], z0], [B[0], B[1], z0], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, out);
    detail.quad([a[0], a[1], z0], [b[0], b[1], z0], [B[0], B[1], z0], [A[0], A[1], z0], null, trim, [0, 0, -1]);
    detail.quad([a[0], a[1], z1], [b[0], b[1], z1], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, [0, 0, 1]);
  }
}

// Shop awnings on the walls of a block that face a street: one over each ground-floor shop window,
// lined up with the facade texture's bays (their centres fall every 3 m in the wall's own texture
// coordinate). Returns the awnings as { x, y, ux, uy, half } for tests and placement checks.
export function shopAwnings(map, pts, key) {
  if (typeof map?.nearestLane !== "function" || hash01(key, 81) > 0.65) return [];
  const out = [];
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 3.2) continue;
    const tx = dx / l,
      ty = dy / l,
      nx = ty,
      ny = -tx;
    const mx = (p[0] + q[0]) / 2,
      my = (p[1] + q[1]) / 2;
    const near = map.nearestLane(mx + nx * 6, my + ny * 6, null, 18);
    if (!near?.point) continue;
    const fx = near.point[0] - mx,
      fy = near.point[1] - my;
    if (fx * nx + fy * ny < 4 || Math.hypot(fx, fy) > 24) continue; // the street is not in front of this wall
    const [u0] = planarUV([p[0], p[1], 0], [nx, ny, 0]); // meters along the wall where the face begins
    for (let c = Math.ceil((u0 + 1.4 - 1.5) / 3) * 3 + 1.5; c + 1.4 <= u0 + l; c += 3) {
      const s = c - u0;
      out.push({ x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, half: 1.35 });
    }
  }
  return out;
}

function awning(detail, a, col) {
  const { x, y, ux, uy, nx, ny, half } = a;
  const depth = 1.1,
    top = 3.05,
    low = 2.6,
    valance = 0.22;
  const P = (s, d, z) => [x + ux * s + nx * d, y + uy * s + ny * d, z];
  const slope = [nx * (top - low), ny * (top - low), depth];
  detail.quad(P(-half, 0.02, top), P(half, 0.02, top), P(half, depth, low), P(-half, depth, low), null, col, slope);
  detail.quad(
    P(-half, 0.02, top),
    P(half, 0.02, top),
    P(half, depth, low),
    P(-half, depth, low),
    null,
    col.clone().multiplyScalar(0.6),
    [-slope[0], -slope[1], -slope[2]],
  );
  detail.quad(
    P(-half, depth, low - valance),
    P(half, depth, low - valance),
    P(half, depth, low),
    P(-half, depth, low),
    null,
    col,
    [nx, ny, 0],
  );
  for (const s of [-1, 1])
    detail.tri(P(s * half, 0.02, top), P(s * half, depth, low), P(s * half, depth, low - valance), null, col, [
      s * ux,
      s * uy,
      0,
    ]);
}

export function buildBuildings(map, { houseColors = HOUSE_COLORS, blockColors = BLOCK_COLORS } = {}) {
  const group = new THREE.Group();
  const chunks = new Map();
  const footprints = [];
  const wallColors = houseColors?.length ? houseColors : HOUSE_COLORS;
  const towerColors = blockColors?.length ? blockColors : BLOCK_COLORS;
  const counts = { styles: {}, rooftop: 0, awnings: 0 };
  buildingShapes(map).forEach(({ pts, i, h, kind, r, pitched, cx, cy, boxes }) => {
    footprints.push(pts);
    const key = `${Math.floor(cx / CHUNK)},${Math.floor(cy / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, new Chunk());
    const chunk = chunks.get(key);
    const style = facadeStyle(kind, i, h);
    counts.styles[style] = (counts.styles[style] ?? 0) + 1;
    const palette =
      style === "shakes"
        ? CEDAR_COLORS
        : style === "brick"
          ? BRICK_COLORS
          : style === "curtain"
            ? CURTAIN_COLORS
            : kind === "house"
              ? wallColors
              : towerColors;
    const wallCol = color(palette, i, 11);
    const builder = kind === "house" ? chunk.house : chunk.block;
    builder.use("aFacade", FACADE_STYLES[kind].indexOf(style));
    if (pitched) {
      const wallH = Math.max(2.8, h - Math.min(4.2, r.hw * 0.7));
      walls(builder, pts, wallH, wallCol);
      const roofCol = color(ROOF_COLORS, i, 21, 0.12);
      const top = pitchedRoof(chunk, builder, r, wallH, i, wallCol, roofCol);
      if (kind === "house") houseDetails(chunk, r, wallH, top, i, roofCol, boxes);
    } else {
      walls(builder, pts, h, wallCol);
      const roofZ = flatRoof(chunk, pts, h, i, wallCol);
      for (const u of rooftopUnits(pts, i, h)) {
        const tint =
          u.part === "penthouse" ? wallCol.clone().multiplyScalar(0.9) : u.part === "vent" ? DARK_METAL : METAL;
        chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, tint);
        counts.rooftop++;
      }
      if (kind === "block") {
        cornice(chunk.detail, pts, h, style, wallCol.clone().lerp(WHITE, 0.35));
        const fabric = new THREE.Color(AWNING_COLORS[Math.floor(hash01(i, 82) * AWNING_COLORS.length)]);
        for (const a of shopAwnings(map, pts, i)) {
          awning(chunk.detail, a, fabric);
          counts.awnings++;
        }
      }
    }
  });

  const makeMaterial = {
    house: () => wallMaterial("house"),
    block: () => wallMaterial("block"),
    roof: () => {
      const { normalMap, roughnessMap } = shingleSurface();
      return snowable(
        new THREE.MeshStandardMaterial({
          map: shingleTexture(),
          normalMap,
          roughnessMap,
          aoMap: roughnessMap,
          aoMapIntensity: 0.6,
          vertexColors: true,
          roughness: 0.92,
          side: THREE.DoubleSide,
        }),
        "roof",
      );
    },
    flat: () => {
      const { normalMap, roughnessMap } = flatRoofSurface();
      return snowable(
        new THREE.MeshStandardMaterial({
          map: flatRoofTexture(),
          normalMap,
          roughnessMap,
          aoMap: roughnessMap,
          aoMapIntensity: 0.5,
          vertexColors: true,
          roughness: 0.95,
        }),
        "roof",
      );
    },
    detail: () => snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), "roof"),
    hedge: () =>
      snowable(new THREE.MeshStandardMaterial({ map: grassTexture(), vertexColors: true, roughness: 0.95 }), "leaf"),
  };
  const mats = {};
  for (const chunk of chunks.values()) {
    for (const name of Object.keys(makeMaterial)) {
      const b = chunk[name];
      if (b.empty) continue;
      mats[name] ??= makeMaterial[name]();
      const mesh = new THREE.Mesh(b.toGeometry(), mats[name]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  group.userData.index = new FootprintIndex(footprints);
  group.userData.counts = counts;
  return group;
}

// "Is this point inside or near a building?" for placing trees.
export class FootprintIndex {
  constructor(polys, cell = 25) {
    this.polys = polys;
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 25;
    this.grid = new Map();
    polys.forEach((pts, i) => {
      if (pts.length < 3 || pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return;
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const [x, y] of pts) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++)
        for (let gy = Math.floor(y0 / this.cell); gy <= Math.floor(y1 / this.cell); gy++) {
          const k = `${gx},${gy}`;
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(i);
        }
    });
  }

  near(x, y, margin) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(margin) || margin < 0) return false;
    const ix = Math.floor((x - margin) / this.cell),
      iy = Math.floor((y - margin) / this.cell),
      ax = Math.floor((x + margin) / this.cell),
      ay = Math.floor((y + margin) / this.cell);
    // A very wide query is cheaper to check against occupied cells than to span empty tiles.
    const candidates = new Set();
    if (![ix, iy, ax, ay].every(Number.isSafeInteger) || (ax - ix + 1) * (ay - iy + 1) > this.grid.size) {
      for (const [key, indices] of this.grid) {
        const [gx, gy] = key.split(",").map(Number);
        if (ix <= gx && gx <= ax && iy <= gy && gy <= ay) for (const idx of indices) candidates.add(idx);
      }
      return [...candidates].some((idx) => insideOrNear(this.polys[idx], x, y, margin));
    }
    for (let i = ix; i <= ax; i++)
      for (let j = iy; j <= ay; j++) {
        for (const idx of this.grid.get(`${i},${j}`) ?? []) {
          if (candidates.has(idx)) continue;
          candidates.add(idx);
          if (insideOrNear(this.polys[idx], x, y, margin)) return true;
        }
      }
    return false;
  }
}

function insideOrNear(pts, x, y, margin) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    if (!(margin > 0)) continue;
    const dx = xj - xi,
      dy = yj - yi,
      l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
    if ((x - xi - dx * t) ** 2 + (y - yi - dy * t) ** 2 < margin ** 2) return true;
  }
  return inside;
}
