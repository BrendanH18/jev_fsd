// Parked cars through BatchedMesh (see batching.js): one multi-draw per material for every parked
// car in a 1 km cell, whatever its body style. Each car keeps the detail levels the instanced
// chunks had, now chosen per car (BatchLOD):
//   level 0, within 12 m (out again past 16 m): full body, trim, lamps and plates, spoked wheels
//   level 1, out to PARKED_DETAIL_M: the same body with plain wheels
//   level 2, beyond: the distant silhouette (paint, glass, trim and plain wheels only)
// Photo mode keeps spoked wheels on every car at level 0 or 1, as before. A car's four wheels never
// move once parked, so they are one instance per car (a wheel set per style) rather than four.
// cars.js supplies the shapes and materials, so the batched cars look exactly like the chunked ones.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { BatchCells, BatchLOD, splitGroups } from "./batching.js";

export const PARKED_DETAIL_M = [180, 200];
export const PARKED_WHEEL_M = [12, 16];

// Four copies of a wheel part at the axle positions, in the car's frame, the front pair turned by
// `steer` radians (a car left with its wheels toward the kerb: cars.js parkedSteer).
function wheelSet(part, offsets, tire, steer = 0) {
  const front = Math.max(...offsets.map(([lx]) => lx));
  return mergeGeometries(
    offsets.map(([lx, lz]) => {
      const wheel = part.clone();
      if (steer && lx === front) wheel.rotateY(steer);
      return wheel.translate(lx, tire, lz);
    }),
  );
}

// Parked steer is drawn in steps of this many radians, so cars share a few wheel sets per style.
const STEER_STEP = 0.04;

// `kit`: { styleOf(car), steerOf(car)?, style(name) -> { near, distant, wheels, tire }, wheelOffsets,
//   materials }
//   near: { paint, glass, trim, chrome, plate, head, tail }, distant: { paint, glass, trim, wheels }
//   wheels: the detailed wheel (tire and rim groups); materials: { paint, glass, trim, chrome, plate,
//   head, tail, tire, rim }.
export function buildBatchedParkedCars(cars, kit) {
  const group = new THREE.Group();
  group.name = "Parked cars";
  const instances = (group.userData.instances = new WeakMap());
  group.userData.count = cars.length;
  group.userData.batched = true;
  if (!cars.length) return group;
  const cells = new BatchCells();
  const lod = new BatchLOD([PARKED_WHEEL_M, PARKED_DETAIL_M]);
  lod.name = "Parked car detail";
  const styles = new Map();
  const styleParts = (name, steerStep = 0) => {
    const key = `${name}|${steerStep}`;
    if (styles.has(key)) return styles.get(key);
    const { near, distant, wheels, tire } = kit.style(name);
    const steer = steerStep * STEER_STEP;
    const [detailedTire, detailedRim] = splitGroups(wheels).map((g) => wheelSet(g, kit.wheelOffsets, tire, steer));
    const [plainTire, plainRim] = splitGroups(distant.wheels).map((g) =>
      wheelSet(g, kit.wheelOffsets, tire, steer),
    );
    // Each part's shape at levels 0, 1 and 2 (null: not drawn at that level).
    const parts = {
      paint: [near.paint, near.paint, distant.paint],
      glass: [near.glass, near.glass, distant.glass],
      trim: [near.trim, near.trim, distant.trim],
      chrome: [near.chrome, near.chrome, null],
      plate: [near.plate, near.plate, null],
      head: [near.head, near.head, null],
      tail: [near.tail, near.tail, null],
      tire: [detailedTire, plainTire, plainTire],
      rim: [detailedRim, plainRim, plainRim],
    };
    styles.set(key, parts);
    return parts;
  };
  const shadows = new Set(["paint", "glass"]);
  const Y = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  const pending = [];
  for (const car of cars) {
    const parts = styleParts(kit.styleOf(car), Math.round((kit.steerOf?.(car) ?? 0) / STEER_STEP));
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(car.x, 0, -car.y),
      new THREE.Quaternion().setFromAxisAngle(Y, car.psi),
      one,
    );
    const color = new THREE.Color(car.color);
    const handles = [];
    for (const [part, levels] of Object.entries(parts)) {
      const builder = cells.at(part, kit.materials[part], car.x, -car.y, {
        name: `Parked cars ${part}`,
        castShadow: shadows.has(part),
      });
      for (const shape of levels) builder.shape(shape);
      const id = builder.add(levels[0], matrix, part === "paint" ? color : null);
      handles.push({ builder, id, levels });
    }
    pending.push([car, handles]);
  }
  cells.build(group);
  for (const [car, parts] of pending) {
    const index = lod.addObject(car.x, -car.y, parts);
    instances.set(car, { lod, index });
  }
  group.add(lod);
  return group;
}
