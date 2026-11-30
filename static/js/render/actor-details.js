import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { shareActorResources } from "./actor-resources.js";
import { glowTexture } from "./textures.js";

const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
shareActorResources([material]);
const geometries = new Map();

export const RUBBER = 0x24272a;
export const STEEL = 0x8c969b;
export const REFLECT_RED = 0xc32425;
export const REFLECT_AMBER = 0xec9e28;
export const REFLECT_WHITE = 0xdde1dd;

export function boxDetail(name, color, width, height, depth, x, y, z) {
  return { name, color, geometry: new THREE.BoxGeometry(width, height, depth).translate(x, y, z) };
}

export function mirroredDetails(build) {
  return [-1, 1].flatMap(build);
}

// The wash of a flashing beacon on the road round a vehicle (render-only): an additive ground glow,
// `length` by `width` centred `x` along it, with a material of its own so each vehicle's flashes on
// its own. It sits on the vehicle's root, below its suspension, so it stays flat on the road.
export function addBeaconSpill(parent, length, width, x = 0) {
  const spill = new THREE.Mesh(
    new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      map: glowTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    }),
  );
  spill.name = "beacon-spill";
  spill.position.set(x, 0.035, 0);
  spill.renderOrder = 2;
  spill.visible = false;
  parent.add(spill);
  return spill;
}

// Light the spill in `color` while a beacon is lit: faint by day, plain on the road at night.
export function syncBeaconSpill(spill, color, lightsOn = 0) {
  const level = color == null ? 0 : 0.06 + 0.5 * Math.max(0, Math.min(1, Number(lightsOn) || 0));
  spill.visible = level > 0;
  spill.material.opacity = level;
  if (color != null) spill.material.color.setHex(color);
}

// Amber turn indicators at the corners of a vehicle, for syncAmberLenses (actor-motion.js): a lens
// at each `x` (its front and its back) on both sides, `z` out from the centre line, `y` up, each with
// a material of its own so it blinks on its own vehicle.
export function addTurnLenses(body, xs, y, z) {
  const lenses = [];
  for (const [side, sign] of [
    ["left", -1],
    ["right", 1],
  ])
    for (const x of xs) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.05, 0.12, 0.16).translate(x, y, sign * z),
        new THREE.MeshStandardMaterial({ color: 0xb06a12, emissive: 0xff9a1a, emissiveIntensity: 0, roughness: 0.3 }),
      );
      mesh.name = "turn-indicator";
      body.add(mesh);
      lenses.push({ mesh, side });
    }
  return lenses;
}

// The colour the road takes from the lit lenses among `lists` (lens meshes with their own emissive
// materials) at time t: each lit colour in turn, a few times a second, or null with none lit.
export function litLensColor(t, ...lists) {
  const colors = [];
  for (const list of lists)
    for (const lens of list)
      if (lens.material.emissiveIntensity > 0) {
        const hex = lens.material.color.getHex();
        if (!colors.includes(hex)) colors.push(hex);
      }
  if (!colors.length) return null;
  const turn = Number.isFinite(t) ? Math.floor(Math.abs(t) * 6) : 0;
  return colors[turn % colors.length];
}

// Batch small rigid details into one mesh per vehicle, sharing the buffers among vehicles of that
// model. Keep the part ranges on the geometry for inspection without adding more draw calls.
export function addActorDetails(parent, model, build) {
  let geometry = geometries.get(model);
  if (!geometry) {
    const parts = build();
    let start = 0;
    const ranges = new Map();
    const colored = [];
    for (const part of parts) {
      const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry;
      const color = new THREE.Color(part.color);
      const count = g.attributes.position.count;
      const rgb = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) color.toArray(rgb, i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
      const range = { start, count };
      if (!ranges.has(part.name)) ranges.set(part.name, []);
      ranges.get(part.name).push(range);
      start += count;
      colored.push(g);
    }
    geometry = mergeGeometries(colored);
    geometry.userData.parts = Object.fromEntries(ranges);
    geometries.set(model, geometry);
    shareActorResources([geometry]);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "body-details";
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
