// A car-relative camera rig. Pure geometry keeps controls independent of rendering/physics.
// `distance` is where the wheel or pinch asked the camera to be; the camera glides there over about a
// tenth of a second when `pose` is given the frame's time, so a wheel's notches zoom smoothly.
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const ZOOM_RATE = 12; // 1/s
// Let go mid-drag and the view keeps turning, slowing over about a third of a second.
export const COAST_S = 0.35;
// Left alone this long beside a car standing still, the view slowly turns round it, a turntable.
export const IDLE_S = 8;
export const TURNTABLE_RAD_S = 0.12;
// The photo lens the orbit distance is framed for: a longer lens moves the camera back to match.
const BASE_FOV = 58;

// How far back the camera moves for a lens of `fov` degrees so the car keeps its size in the frame
// (a dolly zoom): 1 at the base lens, more for a longer one.
export function framingScale(fov) {
  if (!(fov > 1 && fov < 179)) return 1;
  return Math.tan((BASE_FOV * Math.PI) / 360) / Math.tan((fov * Math.PI) / 360);
}

const MIN_ELEVATION = 0.12,
  MAX_ELEVATION = 1.36;

// Named places to look at the car from: [azimuth, elevation] in radians, the azimuth measured
// counter-clockwise from the car's nose (so pi is straight behind and pi / 2 the car's left side).
export const ORBIT_VIEWS = Object.freeze({
  rear: Object.freeze([Math.PI, 0.34]),
  front: Object.freeze([0, 0.3]),
  left: Object.freeze([Math.PI / 2, 0.25]),
  right: Object.freeze([-Math.PI / 2, 0.25]),
  "front-quarter": Object.freeze([0.6, 0.3]),
  "rear-quarter": Object.freeze([Math.PI - 0.6, 0.3]),
  above: Object.freeze([Math.PI, MAX_ELEVATION]),
});

export class OrbitCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.azimuth = Math.PI;
    this.elevation = 0.34;
    this.distance = 10;
    this.shown = null;
    this.spin = 0; // rad/s the view turns with the drag, and keeps turning once flung
    this.turned = 0; // how far input turned it since the last frame
    this.flung = false;
    this.idle = 0;
    this.turntable ??= true; // (a choice, kept when the view is reset)
  }

  // Switch the idle turntable off (a still framing for a photo) or back on. The view still coasts
  // after a drag either way.
  setTurntable(on) {
    this.turntable = !!on;
    this.idle = 0;
    return this.turntable;
  }

  // The drag let go: `flung` (a pointer lifted, not cancelled) lets the view coast on at its speed.
  release(flung = true) {
    this.flung = !!flung && Math.abs(this.spin) > 0.05;
    if (!this.flung) this.spin = 0;
  }

  rotate(dx, dy) {
    if (Number.isFinite(dx)) {
      this.azimuth = wrap(this.azimuth - dx * 0.007);
      this.turned -= dx * 0.007;
      this.flung = false;
    }
    if (Number.isFinite(dy)) this.elevation = clamp(this.elevation - dy * 0.005, MIN_ELEVATION, MAX_ELEVATION);
    this.idle = 0;
  }

  // Turn by angles in radians (a keyboard's arrow keys, a gamepad stick), within the same limits as
  // a drag. It never coasts on: a key press turns the view by its step and stops.
  nudge(azimuth = 0, elevation = 0) {
    if (Number.isFinite(azimuth)) this.azimuth = wrap(this.azimuth + azimuth);
    if (Number.isFinite(elevation)) this.elevation = clamp(this.elevation + elevation, MIN_ELEVATION, MAX_ELEVATION);
    this.spin = 0;
    this.turned = 0;
    this.flung = false;
    this.idle = 0;
  }

  // Look at the car from a named place (ORBIT_VIEWS), keeping the zoom. False for an unknown name.
  lookFrom(name) {
    if (!Object.hasOwn(ORBIT_VIEWS, name)) return false;
    const [azimuth, elevation] = ORBIT_VIEWS[name];
    this.azimuth = wrap(azimuth);
    this.elevation = clamp(elevation, MIN_ELEVATION, MAX_ELEVATION);
    this.spin = 0;
    this.turned = 0;
    this.flung = false;
    this.idle = 0;
    return true;
  }

  // The framing as plain data, to keep with a photo or put back later (restore).
  state() {
    return { azimuth: this.azimuth, elevation: this.elevation, distance: this.distance };
  }

  // Put a saved framing back. Values out of range are brought inside it, and anything that is not
  // a finite number leaves that part of the framing as it is. Returns the framing now in use.
  restore(state, spec) {
    if (state && typeof state === "object") {
      if (Number.isFinite(state.azimuth)) this.azimuth = wrap(state.azimuth);
      if (Number.isFinite(state.elevation)) this.elevation = clamp(state.elevation, MIN_ELEVATION, MAX_ELEVATION);
      if (Number.isFinite(state.distance)) this.setDistance(state.distance, spec);
      this.shown = null; // (no glide from the old zoom)
      this.spin = 0;
      this.turned = 0;
      this.flung = false;
      this.idle = 0;
    }
    return this.state();
  }

  zoom(delta, spec) {
    this.setDistance(this.distance * Math.exp(clamp(delta, -2000, 2000) * 0.0015), spec);
  }

  setDistance(distance, spec) {
    // Leave clearance around the longest vehicle, even at the lowest camera angle.
    if (!Number.isFinite(distance)) return;
    const length = Number.isFinite(spec?.length) && spec.length > 0 ? spec.length : 4.5;
    const min = Math.max(4.2, length * 0.9);
    this.distance = clamp(distance, min, Math.max(35, min));
  }

  // `motion` false (reduced motion): no coasting after a drag and no turntable. `fov`: the photo lens,
  // framed so the car keeps its size (framingScale).
  pose(ego, height = 1.45, dt = 0, { motion = true, fov = null } = {}) {
    this.setDistance(this.distance, ego.spec);
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const ease = step ? 1 - Math.exp(-ZOOM_RATE * step) : 1;
    this.shown = Number.isFinite(this.shown) ? this.shown + (this.distance - this.shown) * ease : this.distance;
    if (step) {
      if (this.turned !== 0) {
        // (dragging: the coast takes the drag's own speed, smoothed over the last few frames)
        this.spin += (this.turned / step - this.spin) * Math.min(1, step * 20);
        this.turned = 0;
      } else if (motion && this.flung && Math.abs(this.spin) > 0.02) {
        this.azimuth = wrap(this.azimuth + this.spin * step);
        this.spin *= Math.exp(-step / COAST_S);
      } else if (this.flung || !motion) {
        this.spin = 0;
        this.flung = false;
      } else this.spin *= Math.exp(-step / 0.05); // (held still mid-drag: the drag's speed falls away)
      this.idle += step;
      const still = Math.abs(Number(ego.v) || 0) < 0.3;
      if (motion && this.turntable !== false && still && this.idle > IDLE_S)
        this.azimuth = wrap(this.azimuth + TURNTABLE_RAD_S * step);
    }
    if (!motion) this.spin = 0;
    const distance = this.shown * (fov ? framingScale(fov) : 1);
    const center = (ego.spec?.length ?? 4.5) / 2 - (ego.spec?.rearOverhang ?? 0.9);
    const cx = ego.x + Math.cos(ego.psi) * center,
      cy = ego.y + Math.sin(ego.psi) * center;
    const z = (Number.isFinite(height) && height > 0 ? height : 1.45) * 0.55,
      angle = ego.psi + this.azimuth;
    const radius = distance * Math.cos(this.elevation);
    return {
      x: cx + Math.cos(angle) * radius,
      y: cy + Math.sin(angle) * radius,
      z: z + distance * Math.sin(this.elevation),
      look: [cx, cy, z],
    };
  }
}
