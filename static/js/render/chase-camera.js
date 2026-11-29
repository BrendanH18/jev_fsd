// The chase camera. It trails the car along a heading that follows the car's own with a little lag,
// so a turn swings the view round behind the car instead of dragging it sideways; it pulls back,
// rises and widens a touch with speed; and it looks a little way into the curve the car is driving.
// With camera motion off (reduced motion) it keeps a fixed distance, height and lens, and looks
// straight ahead. Pure geometry in sim coordinates (x east, y north, z up); it never touches the car.

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const finite = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);

export const CHASE = Object.freeze({
  back: 8, // metres behind the rear axle, for a 4.5 m car
  up: 3.1, // camera height for a 1.45 m tall car
  ahead: 8, // where it looks, ahead of the rear axle
  fov: 58,
  headingRate: 4.5, // 1/s: how quickly the trailing heading catches the car's
  speedRate: 2, // 1/s: how quickly speed changes reach the camera
  pullBack: 0.07, // extra metres back per m/s, up to `maxPullBack`
  maxPullBack: 1.8,
  rise: 0.015, // extra metres up per m/s, up to `maxRise`
  maxRise: 0.4,
  widen: 0.22, // extra degrees of view per m/s, up to `maxWiden`
  maxWiden: 6,
  maxLook: 2.4, // how far into a curve the aim may move, metres
  jumpM: 15, // a car that moved further than this between frames was placed, not driven
});

export class ChaseCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.heading = null;
    this.speed = 0;
    this.look = 0;
    this.last = null;
  }

  // `height`: the vehicle's height; `motion`: false when camera motion is reduced.
  pose(ego, dt = 0, height = 1.45, motion = true) {
    const psi = finite(ego.psi);
    const x = finite(ego.x),
      y = finite(ego.y);
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    // A replay seek, a restart or a teleport puts the camera straight behind the car again, at its
    // resting distance and lens, from which it eases out to the car's speed.
    const jumped = this.last && Math.hypot(x - this.last[0], y - this.last[1]) > CHASE.jumpM;
    if (this.heading === null || jumped || !motion) {
      this.heading = psi;
      this.speed = 0;
      this.look = 0;
    } else {
      this.heading = wrap(this.heading + wrap(psi - this.heading) * (1 - Math.exp(-CHASE.headingRate * dt)));
      this.speed += (Math.abs(finite(ego.v)) - this.speed) * (1 - Math.exp(-CHASE.speedRate * dt));
      // the path's sideways drift 8 m ahead for this yaw rate (curvature r / v)
      const v = Math.max(3, Math.abs(finite(ego.v))),
        drift = ((CHASE.ahead * CHASE.ahead) / 2) * (finite(ego.r) / v);
      const aim = Math.max(-CHASE.maxLook, Math.min(CHASE.maxLook, drift));
      this.look += (aim - this.look) * (1 - Math.exp(-CHASE.speedRate * dt));
    }
    this.last = [x, y];
    const length = finite(ego.spec?.length, 4.5),
      tall = Math.max(0, finite(height, 1.45) - 1.45);
    const speed = motion ? this.speed : 0;
    const back = CHASE.back + Math.max(0, length - 4.5) + Math.min(CHASE.maxPullBack, speed * CHASE.pullBack);
    const up = CHASE.up + tall + Math.min(CHASE.maxRise, speed * CHASE.rise);
    const fx = Math.cos(this.heading),
      fy = Math.sin(this.heading);
    // (left of the car's own heading is positive, as the yaw rate is)
    const lx = -Math.sin(psi),
      ly = Math.cos(psi);
    const look = motion ? this.look : 0;
    return {
      position: [x - fx * back, y - fy * back, up],
      look: [x + Math.cos(psi) * CHASE.ahead + lx * look, y + Math.sin(psi) * CHASE.ahead + ly * look, 1.1],
      fov: CHASE.fov + Math.min(CHASE.maxWiden, speed * CHASE.widen),
    };
  }
}
