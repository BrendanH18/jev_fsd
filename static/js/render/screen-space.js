// Between the screen and the ground. Pure functions of a camera whose world matrix is up to date:
// where a point of the world lands on screen, which point of the ground a place on screen shows,
// and the patch of ground the view covers. Sim coordinates are x east, y north, z up; Three.js is
// (x, z, -y). Screen places are CSS pixels from the top left of the view.
import * as THREE from "three";

const point = new THREE.Vector3();
const origin = new THREE.Vector3();
const direction = new THREE.Vector3();

// { x, y, visible, distance }: `visible` when the point is in front of the camera, between its clip
// planes and inside the frame. A point behind the camera has no place on screen: x and y are null.
export function worldToScreen(camera, x, y, z, width, height) {
  if (![x, y, z, width, height].every(Number.isFinite)) return { x: null, y: null, visible: false, distance: null };
  point.set(x, z, -y);
  const distance = point.distanceTo(origin.setFromMatrixPosition(camera.matrixWorld));
  point.applyMatrix4(camera.matrixWorldInverse);
  const ahead = point.z < 0;
  point.applyMatrix4(camera.projectionMatrix);
  if (!ahead || !Number.isFinite(point.x + point.y)) return { x: null, y: null, visible: false, distance };
  const inside = Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1;
  return {
    x: ((point.x + 1) / 2) * width,
    y: ((1 - point.y) / 2) * height,
    visible: inside,
    distance,
  };
}

// The ground point (z = 0) under a place on screen as [x, y] in sim coordinates, or null where the
// ray from the camera never reaches the ground (the sky, or a camera below the ground).
export function screenToGround(camera, px, py, width, height) {
  if (![px, py, width, height].every(Number.isFinite) || !(width > 0) || !(height > 0)) return null;
  return groundAlong(camera, (px / width) * 2 - 1, 1 - (py / height) * 2);
}

// (nx, ny in normalised device coordinates, -1 to 1)
function groundAlong(camera, nx, ny, reach = Infinity) {
  origin.setFromMatrixPosition(camera.matrixWorld);
  direction.set(nx, ny, 0.5).unproject(camera).sub(origin).normalize();
  if (!(origin.y > 0)) return null;
  // the ray meets the ground where its height falls to zero
  const t = direction.y < -1e-9 ? -origin.y / direction.y : Infinity;
  if (t === Infinity) {
    if (!(reach < Infinity)) return null;
    // toward the horizon or above it: `reach` metres out along the ray's direction over the ground
    const flat = Math.hypot(direction.x, direction.z);
    if (!(flat > 1e-9)) return null;
    return [origin.x + (direction.x / flat) * reach, -(origin.z + (direction.z / flat) * reach)];
  }
  let gx = direction.x * t,
    gz = direction.z * t;
  const out = Math.hypot(gx, gz);
  if (out > reach) {
    gx *= reach / out;
    gz *= reach / out;
  }
  return [origin.x + gx, -(origin.z + gz)];
}

// The ground the view covers: its four corners as [x, y] in sim coordinates, in the order bottom
// left, bottom right, top right, top left of the frame. A corner whose ray runs to the horizon (or
// further than `reach` metres over the ground) is placed `reach` metres out. Null for a camera at
// or below the ground.
export function groundFootprint(camera, reach = 300) {
  const limit = Number.isFinite(reach) && reach > 0 ? reach : 300;
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([nx, ny]) => groundAlong(camera, nx, ny, limit));
  return corners.every(Boolean) ? corners : null;
}

// The area of a footprint in square metres (the shoelace formula), 0 for none.
export function footprintArea(corners) {
  if (!Array.isArray(corners) || corners.length < 3) return 0;
  let twice = 0;
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i],
      [bx, by] = corners[(i + 1) % corners.length];
    twice += ax * by - bx * ay;
  }
  return Math.abs(twice) / 2;
}
