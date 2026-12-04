// Birds that move: ducks paddling on the ponds of a map's parks layer, and gulls wheeling over the
// streets of the coastal cities by day. Render-only, with no state: each bird keeps to a circle, and the
// vertex shader carries it round from its own phase and the shared clock (atmosphere.js lighting.time), so
// a map's birds are one mesh and cost nothing per frame on the CPU.

import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { openBank } from "./parks.js";
import { waterBodies } from "./water.js";

export const DUCKS_MAX = 120;
export const GULLS_PER_KM2 = 14;
const GULLS_MAX = 60;

const inRing = (ring, x, y) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};

// The ducks of each water body: { x, y, r, speed, phase, drake }, (x, y) the centre of the circle of
// radius r a duck paddles round, all of it on open water. `open(x, y)`: no bridge crosses there.
export function duckCircles(bodies, open = () => true) {
  const out = [];
  for (const [n, body] of bodies.entries()) {
    const xs = body.outer.map((p) => p[0]),
      ys = body.outer.map((p) => p[1]);
    const x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      d = Math.max(...ys) - y0;
    const wet = (x, y) => inRing(body.outer, x, y) && !body.holes.some((h) => inRing(h, x, y)) && open(x, y);
    const want = Math.min(16, 2 + Math.floor((w * d) / 900));
    for (let attempt = 0, made = 0; attempt < want * 12 && made < want && out.length < DUCKS_MAX; attempt++) {
      const key = `${n}:${attempt}`;
      const x = x0 + hash01(key, 1) * w,
        y = y0 + hash01(key, 2) * d,
        r = 1 + 2.5 * hash01(key, 3);
      let afloat = wet(x, y);
      for (let k = 0; k < 8 && afloat; k++)
        afloat = wet(x + Math.cos((k * Math.PI) / 4) * (r + 0.6), y + Math.sin((k * Math.PI) / 4) * (r + 0.6));
      if (!afloat) continue;
      const way = hash01(key, 4) < 0.5 ? -1 : 1;
      out.push({ x, y, r, speed: (way * 0.35) / r, phase: hash01(key, 5) * Math.PI * 2, drake: hash01(key, 6) < 0.5 });
      made++;
    }
  }
  return out;
}

// The gulls over a map: each wheels round a circle of its own, 25 to 60 m up.
export function gullCircles(extent) {
  const [x0, y0, x1, y1] = extent;
  const n = Math.min(GULLS_MAX, Math.round((((x1 - x0) * (y1 - y0)) / 1e6) * GULLS_PER_KM2));
  return Array.from({ length: Math.max(0, n) }, (_, i) => {
    const r = 18 + 30 * hash01(i, 203);
    return {
      x: x0 + hash01(i, 201) * (x1 - x0),
      y: y0 + hash01(i, 202) * (y1 - y0),
      z: 25 + 35 * hash01(i, 204),
      r,
      speed: ((hash01(i, 205) < 0.5 ? -1 : 1) * 8) / r,
      phase: hash01(i, 206) * Math.PI * 2,
    };
  });
}

// Moves each vertex, modelled about the bird's own middle with +x forward, round the bird's circle.
// aCircle: the circle's centre in world xz, its radius and the bird's height; aFlight: its speed
// (radians a second, the sign its way round), phase, how far the vertex is out along a wing, and 1 for a
// bird that goes to roost at night.
export function birdMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
  // (moved by this shader alone, so Ultra's depth prepass, which would draw them where they are modelled,
  // has to leave them out: post.js prepassRole)
  material.alphaTest = 0.01;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.birdTime = lighting.time;
    shader.uniforms.birdNight = lighting.night;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 aCircle, aFlight;
        uniform float birdTime, birdNight;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        float birdAngle = aFlight.y + birdTime * aFlight.x;
        float birdWay = sign( aFlight.x );
        // the way it faces: along the circle, counter-clockwise seen from above when the speed is positive
        vec2 birdFwd = vec2( - sin( birdAngle ), - cos( birdAngle ) ) * birdWay;
        objectNormal = vec3( objectNormal.x * birdFwd.x - objectNormal.z * birdFwd.y, objectNormal.y, objectNormal.x * birdFwd.y + objectNormal.z * birdFwd.x );`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        // gulls glide, with a few beats of the wings now and then; every bird bobs a little
        float birdBeat = smoothstep( 0.55, 0.8, sin( birdTime * 0.45 + aFlight.y * 5.0 ) );
        transformed.y += abs( aFlight.z ) * ( 0.22 + birdBeat * 0.55 * sin( birdTime * 11.0 + aFlight.y ) );
        // (leaning into the turn)
        transformed.y += transformed.z * birdWay * 0.3 * step( 10.0, aCircle.w );
        transformed.xz = vec2( transformed.x * birdFwd.x - transformed.z * birdFwd.y, transformed.x * birdFwd.y + transformed.z * birdFwd.x );
        transformed *= 1.0 - aFlight.w * smoothstep( 0.3, 0.6, birdNight );
        transformed.xz += aCircle.xy + vec2( cos( birdAngle ), - sin( birdAngle ) ) * aCircle.z;
        transformed.y += aCircle.w + 0.015 * sin( birdTime * 2.1 + aFlight.y * 3.0 );`,
      );
  };
  material.customProgramCacheKey = () => "birds-v1";
  return material;
}

const DRAKE_HEAD = new THREE.Color(0x1f5a3c),
  HEN = new THREE.Color(0x7d6246),
  DRAKE = new THREE.Color(0x9a958c),
  BREAST = new THREE.Color(0x5b3524),
  BILL = new THREE.Color(0xd0a02c),
  GULL = new THREE.Color(0xf0f1f0),
  MANTLE = new THREE.Color(0xa9b2b8),
  TIP = new THREE.Color(0x24272a);

function duck(b, drake) {
  const body = drake ? DRAKE : HEN;
  b.box(0, 0, 1, 0, 0.17, 0.09, -0.02, 0.1, body);
  b.box(0.13, 0, 1, 0, 0.06, 0.075, -0.01, 0.1, drake ? BREAST : HEN);
  b.box(-0.2, 0, 1, 0, 0.05, 0.04, 0.06, 0.11, body);
  b.box(0.17, 0, 1, 0, 0.045, 0.038, 0.08, 0.22, drake ? DRAKE_HEAD : HEN);
  b.box(0.24, 0, 1, 0, 0.035, 0.022, 0.13, 0.155, BILL, { bottom: true });
}
function gull(b, flight) {
  b.box(0, 0, 1, 0, 0.24, 0.07, -0.04, 0.07, GULL, { bottom: true });
  b.box(0.27, 0, 1, 0, 0.06, 0.045, -0.01, 0.08, GULL, { bottom: true });
  b.box(0.36, 0, 1, 0, 0.04, 0.015, 0.02, 0.05, BILL, { bottom: true });
  b.box(-0.3, 0, 1, 0, 0.09, 0.07, 0, 0.02, GULL, { bottom: true });
  // two long wings in two panels, the tips black, the outer panel swept back
  const extra = (out) => ({ aFlight: [flight[0], flight[1], out, flight[3]] });
  for (const side of [-1, 1]) {
    const inner = [
      [0.12, 0.06 * side, 0.04],
      [-0.12, 0.06 * side, 0.04],
      [-0.1, 0.45 * side, 0.04],
      [0.14, 0.45 * side, 0.04],
    ];
    b.quad(...inner, null, MANTLE, [0, 0, 1], [extra(0), extra(0), extra(0.45), extra(0.45)]);
    const outer = [
      [0.14, 0.45 * side, 0.04],
      [-0.1, 0.45 * side, 0.04],
      [-0.14, 0.74 * side, 0.04],
      [0.04, 0.74 * side, 0.04],
    ];
    b.quad(...outer, null, MANTLE, [0, 0, 1], [extra(0.45), extra(0.45), extra(0.6), extra(0.6)]);
    b.tri(outer[3], outer[2], [-0.16, 0.95 * side, 0.04], null, TIP, [0, 0, 1], [extra(0.6), extra(0.6), extra(0.7)]);
  }
}

// `gulls`: the city is by the sea.
export function buildBirds(map, { gulls = false } = {}) {
  const group = new THREE.Group();
  group.name = "Birds";
  const ducks = duckCircles(waterBodies(map), openBank(map)),
    flying = gulls && Array.isArray(map.extent) ? gullCircles(map.extent) : [];
  group.userData.counts = { ducks: ducks.length, gulls: flying.length };
  if (!ducks.length && !flying.length) return group;
  const b = new GeoBuilder({ colors: true, attributes: { aCircle: 4, aFlight: 4 } });
  const bounds = new THREE.Box3();
  const place = (bird, z, roosts) => {
    const flight = [bird.speed, bird.phase, 0, roosts];
    b.use("aCircle", [bird.x, -bird.y, bird.r, z]);
    b.use("aFlight", flight);
    bounds.expandByPoint(new THREE.Vector3(bird.x - bird.r - 1, z - 1, -bird.y - bird.r - 1));
    bounds.expandByPoint(new THREE.Vector3(bird.x + bird.r + 1, z + 1, -bird.y + bird.r + 1));
    return flight;
  };
  for (const d of ducks) {
    place(d, 0.02, 0);
    duck(b, d.drake);
  }
  for (const g of flying) gull(b, place(g, g.z, 1));
  const geometry = b.toGeometry();
  // (the vertices are modelled about the origin: cull by where the birds really go)
  geometry.boundingBox = bounds;
  geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  const mesh = new THREE.Mesh(geometry, birdMaterial());
  mesh.name = "Birds";
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  return group;
}
