// The chase camera. It trails the car along a heading that follows the car's own with a little lag,
// so a turn swings the view round behind the car instead of dragging it sideways; it pulls back,
// rises and widens a touch with speed; and it looks a little way into the curve the car is driving.
// Braking, it closes in a little on the car, and lags back accelerating; backing up, it rises and
// looks down past the car at the road behind. With camera motion off (reduced motion) it keeps a
// fixed distance, height and lens, and looks straight ahead (backing up, it moves up at once). Pure geometry in sim coordinates (x east, y north, z up); it never touches the car.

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
  surge: 0.075, // metres the camera closes in per m/s^2 of braking (falls back accelerating)
  maxSurge: 0.6,
  surgeRate: 3, // 1/s
  reverseRise: 1.3, // backing up, the camera rises this much and closes in by `reverseIn`,
  reverseIn: 1.6, //   looking down past the car at the road it is backing into
  reverseRate: 2.5, // 1/s
  aimRise: 0.6, // the aim rises by this share of the vehicle's height over a car's
  minScale: 0.6, // the closest and furthest the camera may be asked to sit, as a share of its
  maxScale: 1.8, //   usual distance and height (chaseScale)
});

// A chase distance preference brought inside its limits; anything that is not a number is 1.
export function chaseScale(scale) {
  if (!Number.isFinite(scale)) return 1;
  return Math.max(CHASE.minScale, Math.min(CHASE.maxScale, scale));
}

export class ChaseCamera {
  constructor() {
    this.reset();
  }

  reset() {
    this.heading = null;
    this.speed = 0;
    this.look = 0;
    this.surge = 0;
    this.reverse = 0;
    this.last = null;
  }

  // `height`: the vehicle's height; `motion`: false when camera motion is reduced; `scale`: how far
  // back and how high the camera sits, as a share of its usual place (1 leaves every number as it was).
  pose(ego, dt = 0, height = 1.45, motion = true, scale = 1) {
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
      this.surge = 0;
      this.reverse = finite(ego.v) < -0.5 ? 1 : 0;
    } else {
      this.heading = wrap(this.heading + wrap(psi - this.heading) * (1 - Math.exp(-CHASE.headingRate * dt)));
      this.speed += (Math.abs(finite(ego.v)) - this.speed) * (1 - Math.exp(-CHASE.speedRate * dt));
      // the path's sideways drift 8 m ahead for this yaw rate (curvature r / v)
      const v = Math.max(3, Math.abs(finite(ego.v))),
        drift = ((CHASE.ahead * CHASE.ahead) / 2) * (finite(ego.r) / v);
      const aim = Math.max(-CHASE.maxLook, Math.min(CHASE.maxLook, drift));
      this.look += (aim - this.look) * (1 - Math.exp(-CHASE.speedRate * dt));
      // braking, the camera's own inertia carries it a little toward the car; accelerating, it lags
      const surge = Math.max(-CHASE.maxSurge, Math.min(CHASE.maxSurge, -finite(ego.ax) * CHASE.surge));
      this.surge += (surge - this.surge) * (1 - Math.exp(-CHASE.surgeRate * dt));
      // backing up (faster than a crawl), it rises and looks down past the car
      const reversing = finite(ego.v) < -0.5 ? 1 : 0;
      this.reverse += (reversing - this.reverse) * (1 - Math.exp(-CHASE.reverseRate * dt));
    }
    this.last = [x, y];
    const length = finite(ego.spec?.length, 4.5),
      tall = Math.max(0, finite(height, 1.45) - 1.45);
    const speed = motion ? this.speed : 0;
    const surge = motion ? this.surge : 0,
      reverse = this.reverse;
    const k = chaseScale(scale);
    let back =
      CHASE.back +
      Math.max(0, length - 4.5) +
      Math.min(CHASE.maxPullBack, speed * CHASE.pullBack) -
      surge -
      reverse * CHASE.reverseIn;
    let up = CHASE.up + tall + Math.min(CHASE.maxRise, speed * CHASE.rise) + reverse * CHASE.reverseRise;
    if (k !== 1) {
      back *= k;
      // (the height scales from the aim's, so a close camera still looks over the car, not into it)
      up = 1.1 + tall + (up - 1.1 - tall) * k;
    }
    // (a taller vehicle's camera aims higher, at its own roof line rather than a car's)
    const aimZ = 1.1 + tall * CHASE.aimRise - reverse * 0.6;
    const aimAhead = CHASE.ahead * (1 - 0.75 * reverse);
    const fx = Math.cos(this.heading),
      fy = Math.sin(this.heading);
    // (left of the car's own heading is positive, as the yaw rate is)
    const lx = -Math.sin(psi),
      ly = Math.cos(psi);
    const look = motion ? this.look : 0;
    return {
      position: [x - fx * back, y - fy * back, up],
      look: [x + Math.cos(psi) * aimAhead + lx * look, y + Math.sin(psi) * aimAhead + ly * look, aimZ],
      fov: CHASE.fov + Math.min(CHASE.maxWiden, speed * CHASE.widen),
    };
  }
}
