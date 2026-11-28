// A car-relative camera rig. Pure geometry keeps controls independent of rendering/physics.
// `distance` is where the wheel or pinch asked the camera to be; the camera glides there over about a
// tenth of a second when `pose` is given the frame's time, so a wheel's notches zoom smoothly.
const clamp = (x, min, max) => Math.max(min, Math.min(max, x));
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const ZOOM_RATE = 12; // 1/s

export class OrbitCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.azimuth = Math.PI;
    this.elevation = 0.34;
    this.distance = 10;
    this.shown = null;
  }

  rotate(dx, dy) {
    if (Number.isFinite(dx)) this.azimuth = wrap(this.azimuth - dx * 0.007);
    if (Number.isFinite(dy)) this.elevation = clamp(this.elevation - dy * 0.005, 0.12, 1.36);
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

  pose(ego, height = 1.45, dt = 0) {
    this.setDistance(this.distance, ego.spec);
    const ease = Number.isFinite(dt) && dt > 0 ? 1 - Math.exp(-ZOOM_RATE * dt) : 1;
    this.shown = Number.isFinite(this.shown) ? this.shown + (this.distance - this.shown) * ease : this.distance;
    const distance = this.shown;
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
