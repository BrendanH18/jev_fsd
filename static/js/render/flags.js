// Maple leaf flags flying from poles on the roofs of some mid-rise blocks. The cloth waves in the vertex
// shader from the shared clock (atmosphere.js lighting.time), so a map's flags are one mesh.

import * as THREE from "three";
import { buildingShapes, minRect } from "../map/building-scenery.js";
import { lighting } from "./atmosphere.js";
import { GeoBuilder, hash01 } from "./geo.js";

export const FLAG_SHARE = 0.06; // of the flat-roofed blocks 9 to 60 m tall
const LENGTH = 3,
  HEIGHT = 1.5,
  POLE = 5.5;
const RED = new THREE.Color(0xc8102e),
  WHITE = new THREE.Color(0xf6f5f0),
  STEEL = new THREE.Color(0xc9cdd0);

// Where the flags fly: { x, y, z }, the foot of each pole on its roof.
export function flagPoles(map) {
  const out = [];
  for (const { pts, i, h, kind, pitched } of buildingShapes(map)) {
    if (kind !== "block" || pitched || h < 9 || h > 60 || hash01(i, 301) >= FLAG_SHARE) continue;
    const r = minRect(pts);
    if (!r) continue;
    // by the middle of the roof's long side, a step in from the parapet
    const side = hash01(i, 302) < 0.5 ? -1 : 1,
      c = side * Math.max(0, r.hw - 1);
    out.push({ x: r.cx - r.uy * c, y: r.cy + r.ux * c, z: h - 0.5 });
  }
  return out;
}

// aCloth: how far along the cloth a vertex is from the pole (metres), and the flag's phase.
export function clothMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  material.alphaTest = 0.01; // (the cloth moves in this shader alone: keeps it out of post.js's depth prepass)
  material.onBeforeCompile = (shader) => {
    shader.uniforms.flagTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aCloth;\nuniform float flagTime;")
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        float flagWave = flagTime * 5.5 - aCloth.x * 2.6 + aCloth.y;
        if ( aCloth.x > 0.0 ) objectNormal = normalize( vec3( 0.5 * cos( flagWave ), 0.0, 1.0 ) );`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        transformed.z += 0.11 * aCloth.x * sin( flagWave );
        transformed.y -= 0.05 * aCloth.x * aCloth.x * ( 0.7 + 0.3 * sin( flagTime * 0.7 + aCloth.y ) );`,
      );
  };
  material.customProgramCacheKey = () => "flag-cloth-v1";
  return material;
}

// Half of the maple leaf's outline, from its top to its stem, in units of the flag's height.
const LEAF = [
  [0, 0.4],
  [0.07, 0.27],
  [0.14, 0.3],
  [0.11, 0.08],
  [0.22, 0.19],
  [0.25, 0.13],
  [0.38, 0.15],
  [0.33, 0.03],
  [0.37, 0],
  [0.17, -0.17],
  [0.19, -0.24],
  [0.025, -0.21],
  [0.025, -0.4],
  [0, -0.4],
];

export function buildFlags(map) {
  const group = new THREE.Group();
  group.name = "Flags";
  const poles = flagPoles(map);
  group.userData.counts = { flags: poles.length };
  if (!poles.length) return group;
  const b = new GeoBuilder({ colors: true, attributes: { aCloth: 2 } });
  for (const { x, y, z } of poles) {
    const phase = hash01(`${Math.round(x)},${Math.round(y)}`, 1) * 6.28;
    b.use("aCloth", null);
    b.box(x, y, 1, 0, 0.05, 0.05, z, z + POLE, STEEL);
    b.box(x, y, 1, 0, 0.09, 0.09, z + POLE, z + POLE + 0.14, STEEL, { bottom: true });
    const top = z + POLE - 0.1;
    const at = (u) => ({ aCloth: [u, phase] });
    const P = (u, v, off = 0) => [x + 0.06 + u, y + off, top - HEIGHT / 2 + v];
    const STEPS = 12;
    for (let k = 0; k < STEPS; k++) {
      const u0 = (k / STEPS) * LENGTH,
        u1 = ((k + 1) / STEPS) * LENGTH;
      // (a quarter red, half white, a quarter red)
      const color = k < STEPS / 4 || k >= (STEPS * 3) / 4 ? RED : WHITE;
      const h = HEIGHT / 2;
      b.quad(P(u0, -h), P(u1, -h), P(u1, h), P(u0, h), null, color, [0, -1, 0], [at(u0), at(u1), at(u1), at(u0)]);
    }
    // the leaf on both faces, a hair off the cloth: strips from the middle line out to its outline
    for (const face of [-1, 1])
      for (const half of [-1, 1])
        for (let k = 1; k < LEAF.length; k++) {
          const [a0, v0] = LEAF[k - 1],
            [a1, v1] = LEAF[k];
          const mid = LENGTH / 2,
            u0 = mid + half * a0 * HEIGHT,
            u1 = mid + half * a1 * HEIGHT;
          const off = face * 0.035; // (clear of the folds between)
          b.tri(
            P(mid, -0.06 * HEIGHT, off),
            P(u0, v0 * HEIGHT, off),
            P(u1, v1 * HEIGHT, off),
            null,
            RED,
            [0, face, 0],
            [at(mid), at(u0), at(u1)],
          );
        }
  }
  const mesh = new THREE.Mesh(b.toGeometry(), clothMaterial());
  mesh.name = "Flags";
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  return group;
}
