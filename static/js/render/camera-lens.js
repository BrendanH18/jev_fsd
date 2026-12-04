// Lens and clip-plane rules the cameras share, and plain-data views of a camera for tools. Pure
// functions of numbers (and of a camera's own fields), so they are unit-testable without a renderer.
//
// A portrait window (a phone held upright) keeps the vertical field of view and so shows a narrow
// slice of the road: at 390x844 the chase lens covers under 29 degrees across. `fovForAspect` widens
// the vertical lens there until the view across reaches MIN_HFOV, up to MAX_VFOV. A landscape
// window keeps its lens exactly.
//
// The overhead camera sits more than a hundred metres up, where a 0.3 m near plane spends almost
// all of the depth buffer on empty air. `clipPlanes` moves the near plane out for the high cameras.

export const MIN_HFOV = 50; // degrees across that every view keeps
export const MAX_VFOV = 85; // the widest vertical lens a portrait window is given

const rad = (deg) => (deg * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// Degrees across for a vertical lens of `fov` degrees in a window of `aspect` (width over height).
export function horizontalFov(fov, aspect) {
  if (!(fov > 0 && fov < 180) || !(aspect > 0)) return 0;
  return deg(2 * Math.atan(Math.tan(rad(fov) / 2) * aspect));
}

// The vertical lens to use in a window of `aspect`, so the view across is at least MIN_HFOV.
export function fovForAspect(fov, aspect) {
  if (!(fov > 0 && fov < 180) || !(aspect > 0) || aspect >= 1) return fov;
  if (horizontalFov(fov, aspect) >= MIN_HFOV) return fov;
  const wanted = deg(2 * Math.atan(Math.tan(rad(MIN_HFOV) / 2) / aspect));
  return Math.max(fov, Math.min(MAX_VFOV, wanted));
}

// Photo mode's lens, kept to what a projection can draw: 5 to 120 degrees. A lens of 180 degrees or
// more (a mistyped number) used to turn the whole frame inside out.
export const PHOTO_FOV = Object.freeze({ min: 5, max: 120 });
export function photoLens(fov) {
  return Math.max(PHOTO_FOV.min, Math.min(PHOTO_FOV.max, fov));
}

export const CLIP = Object.freeze({
  near: 0.3,
  far: 6000,
  // the overhead camera looks straight down from TOP.height (130 m) or more: nothing it should show
  // is within 20 m of it
  top: Object.freeze({ near: 20, far: 6000 }),
  // the far camera is 17 m up and 28 m back
  far_view: Object.freeze({ near: 1, far: 6000 }),
});

// The near and far planes for a camera mode.
export function clipPlanes(mode) {
  if (mode === "top") return CLIP.top;
  if (mode === "far") return CLIP.far_view;
  return CLIP;
}

// How finely a depth buffer of `bits` tells two surfaces apart at `distance` metres, in metres.
export function depthResolution(distance, near = CLIP.near, far = CLIP.far, bits = 24) {
  if (!(distance > 0) || !(near > 0) || !(far > near)) return Infinity;
  return (distance * distance * (far - near)) / (near * far * 2 ** bits);
}

// A pose every rig can place a camera from: a finite position and heading.
export function finitePose(ego) {
  return !!ego && Number.isFinite(ego.x) && Number.isFinite(ego.y) && Number.isFinite(ego.psi);
}

const round = (v, digits = 3) => (Number.isFinite(v) ? Number(v.toFixed(digits)) : null);

// A camera as plain data in sim coordinates (x east, y north, z up): where it is, where it looks,
// its heading (radians counter-clockwise from east) and pitch (negative looking down), and its lens.
export function describeCamera(camera, { mode = null, look = null } = {}) {
  const p = camera.position;
  const position = [round(p.x), round(-p.z), round(p.y)];
  const e = camera.matrixWorld?.elements;
  // the camera looks down its own -z axis: the third column of its world matrix, negated
  let heading = null,
    pitch = null;
  if (e) {
    const dx = -e[8],
      dy = -e[9],
      dz = -e[10];
    const flat = Math.hypot(dx, dz);
    heading = flat > 1e-9 ? round(Math.atan2(-dz, dx), 4) : null;
    pitch = round(Math.atan2(dy, flat), 4);
  }
  return {
    mode,
    position,
    look: look ? [round(look.x), round(-look.z), round(look.y)] : null,
    heading,
    pitch,
    fov: round(camera.fov, 2),
    horizontal_fov: round(horizontalFov(camera.fov, camera.aspect), 2),
    aspect: round(camera.aspect, 4),
    near: camera.near,
    far: camera.far,
  };
}
