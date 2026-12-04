// Opt-in assists for driving by hand, applied to what the keys, pad, wheel or touch controls ask for
// before the car receives it (ui/input.js): a speed limiter that eases the accelerator off at the
// posted limit, cruise control that holds a set speed, and steering that turns less at speed. With
// every assist off the controls pass through untouched. The autopilot, the benchmark and the arena
// never use these: they only shape manual input. Pure code, checked under Node
// (scripts/test_k3_hud-input-a11y_input.mjs).

// The limiter starts easing the accelerator this far under the limit and closes it this far over.
export const LIMITER_BAND_MPS = 1.2;

// The accelerator the car receives with the limiter on: untouched well under the limit, eased to
// nothing as the speed reaches the limit plus `over`. Reversing and an unknown limit are untouched.
export function limitThrottle(throttle, speedMps, limitMps, over = 0.3) {
  if (!(throttle > 0) || !Number.isFinite(speedMps) || !Number.isFinite(limitMps) || limitMps <= 0 || speedMps < 0)
    return throttle;
  const top = limitMps + over;
  if (speedMps >= top) return 0;
  const from = top - LIMITER_BAND_MPS;
  return speedMps <= from ? throttle : throttle * ((top - speedMps) / LIMITER_BAND_MPS);
}

// Steering scaled for speed: full lock up to 8 m/s, easing to 45% of the request at 25 m/s and above.
export function speedSteer(steer, speedMps) {
  const speed = Number.isFinite(speedMps) ? Math.abs(speedMps) : 0;
  if (speed <= 8) return steer;
  const k = Math.min(1, (speed - 8) / 17);
  return steer * (1 - 0.55 * k);
}

export const CRUISE_MIN_MPS = 4;
// How far a tap of the faster or slower control moves the set speed (5 km/h).
export const CRUISE_STEP_MPS = 5 / 3.6;

// Cruise control: holds the speed it was set at with the accelerator, and lightly with the brake
// when the car runs more than 2 m/s over it. Braking by hand cancels it; the accelerator overrides
// it while held.
export class CruiseControl {
  constructor() {
    this.target = null;
  }

  get active() {
    return this.target !== null;
  }

  // Sets the speed to hold; refuses below CRUISE_MIN_MPS. Returns the target, or null.
  set(speedMps) {
    if (!Number.isFinite(speedMps) || speedMps < CRUISE_MIN_MPS) return null;
    this.target = speedMps;
    return this.target;
  }

  adjust(steps) {
    if (!this.active) return null;
    this.target = Math.max(CRUISE_MIN_MPS, this.target + steps * CRUISE_STEP_MPS);
    return this.target;
  }

  cancel() {
    const was = this.active;
    this.target = null;
    return was;
  }

  // The pedals the car receives: { throttle, brake }. A brake by hand cancels cruise.
  apply({ throttle = 0, brake = 0, hardBrake = false }, speedMps) {
    if (!this.active) return { throttle, brake };
    if (brake > 0 || hardBrake) {
      this.cancel();
      return { throttle, brake };
    }
    const error = this.target - (Number.isFinite(speedMps) ? speedMps : 0);
    const hold = Math.max(0, Math.min(1, 0.12 + error * 0.35));
    return {
      throttle: Math.max(throttle, error > -0.3 ? hold : 0),
      brake: throttle > 0 || error > -2 ? 0 : Math.min(0.4, (-error - 2) * 0.2),
    };
  }
}

// The assists as one filter for Input: read the settings and the car each frame, shape the pedals
// and the steering. `state()` gives { limiter, speedSteer, speed, limit }.
export class ManualAssists {
  constructor(state = () => ({})) {
    this.state = state;
    this.cruise = new CruiseControl();
  }

  pedals(raw) {
    const { limiter = false, speed = 0, limit = null } = this.state() ?? {};
    let { throttle, brake } = this.cruise.apply(raw, speed);
    if (limiter) throttle = limitThrottle(throttle, speed, limit);
    return { throttle, brake };
  }

  steer(amount) {
    const { speedSteer: on = false, speed = 0 } = this.state() ?? {};
    return on ? speedSteer(amount, speed) : amount;
  }
}
