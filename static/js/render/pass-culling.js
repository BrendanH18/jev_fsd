// Culling for the extra scene passes (the wet-road mirror and Ultra's depth prepass): meshes a pass
// cannot show are hidden for that pass alone and shown again after it. The main camera's frustum
// culling still applies inside the pass; this leaves out what is in view but cannot matter there.
import * as THREE from "three";

const sphere = new THREE.Sphere();
const toCenter = new THREE.Vector3();

// A mesh's world-space bounding sphere (instanced and batched meshes by their instances), or null.
export function worldBounds(object, target = sphere) {
  let bounds = object.boundingSphere;
  if (!bounds && (object.isInstancedMesh || object.isBatchedMesh)) {
    object.computeBoundingSphere();
    bounds = object.boundingSphere;
  }
  if (!bounds) {
    if (!object.geometry) return null;
    if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    bounds = object.geometry.boundingSphere;
  }
  const s = target.copy(bounds).applyMatrix4(object.matrixWorld);
  return Number.isFinite(s.radius) && s.radius >= 0 ? s : null;
}

// Hide the visible meshes of `scene` that a pass from `position` cannot show, pushing each onto `out`
// (the caller shows them again). A mesh is left out when its bounds lie wholly farther than `distance`,
// measured along `forward` when given (view depth, which is what fog and the occlusion fade use) or
// straight from `position` otherwise, or when it subtends less than `minAngle` (radians of bounding
// radius per meter: too small to cover a texel of the pass's target). `layers` limits it to the meshes
// the pass's camera would draw. Meshes that skip frustum culling (the sky) always stay.
export function cullForPass(
  scene,
  { position, forward = null, distance = Infinity, minAngle = 0, layers = null },
  out,
) {
  if (!(distance < Infinity) && !(minAngle > 0)) return out;
  scene.traverseVisible((object) => {
    if (!object.isMesh || !object.frustumCulled) return;
    if (layers && !object.layers.test(layers)) return;
    const s = worldBounds(object);
    if (!s) return;
    toCenter.subVectors(s.center, position);
    const along = forward ? toCenter.dot(forward) : toCenter.length();
    const near = forward ? Math.max(toCenter.length() - s.radius, 0) : along - s.radius;
    if (along - s.radius > distance || s.radius < minAngle * near) {
      object.visible = false;
      out.push(object);
    }
  });
  return out;
}

// Show what cullForPass hid, and empty the list.
export function restoreCulled(out) {
  for (const object of out) object.visible = true;
  out.length = 0;
}
