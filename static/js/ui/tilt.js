// Tilt steering on phones and tablets: tilt the device like a wheel to steer, with the touch pedals
// for speed. Input only: a source for ui/input.js that gives steering alone (-1 to 1).
//
// The steering angle comes from DeviceOrientationEvent, read for the screen's orientation (in
// landscape the device's front-to-back tilt, beta, is the wheel; in portrait its left-to-right
// tilt, gamma), measured from a centre the driver can set ("Set level here"), with a small dead
// zone and full lock at TILT_LOCK_DEG. iOS asks permission for motion data, which only a tap can
// request, so the setting's own change asks.

export const TILT_LOCK_DEG = 30;
export const TILT_DEAD_DEG = 2;

// The tilt that steers for a screen angle (0, 90, 180 or 270 degrees, as screen.orientation.angle
// reports): positive is to the right.
export function tiltAngle({ beta, gamma } = {}, screenAngle = 0) {
  const a = (((Math.round(Number(screenAngle) / 90) * 90) % 360) + 360) % 360;
  if (a === 90) return Number.isFinite(beta) ? beta : null;
  if (a === 270) return Number.isFinite(beta) ? -beta : null;
  if (a === 180) return Number.isFinite(gamma) ? -gamma : null;
  return Number.isFinite(gamma) ? gamma : null;
}

// Steering for a tilt (degrees) from the centre `level`: nothing within the dead zone, full lock at
// `lock` degrees past it.
export function tiltSteer(angle, level = 0, lock = TILT_LOCK_DEG) {
  if (!Number.isFinite(angle)) return 0;
  const d = angle - (Number.isFinite(level) ? level : 0);
  if (Math.abs(d) <= TILT_DEAD_DEG) return 0;
  const span = Math.max(5, Number.isFinite(lock) ? lock : TILT_LOCK_DEG) - TILT_DEAD_DEG;
  return Math.max(-1, Math.min(1, (Math.sign(d) * (Math.abs(d) - TILT_DEAD_DEG)) / span));
}

// Ask for motion data where the browser needs a grant (iOS). Resolves "granted", "denied" or
// "unavailable".
export async function requestTilt(win = globalThis) {
  const Orientation = win.DeviceOrientationEvent;
  if (typeof Orientation !== "function") return "unavailable";
  if (typeof Orientation.requestPermission !== "function") return "granted";
  try {
    return (await Orientation.requestPermission()) === "granted" ? "granted" : "denied";
  } catch {
    return "denied";
  }
}

export class TiltSteering {
  constructor({ win = globalThis, screenAngle = () => win.screen?.orientation?.angle ?? win.orientation ?? 0 } = {}) {
    this.kind = "tilt";
    this.win = win;
    this.screenAngle = screenAngle;
    this.enabled = false;
    this.level = 0;
    this.angle = null;
    this.seen = false;
    this.onOrientation = (ev) => {
      this.seen = true;
      this.angle = tiltAngle(ev, this.screenAngle());
    };
  }
  enable(on) {
    if (!!on === this.enabled) return this.enabled;
    this.enabled = !!on;
    if (this.enabled) this.win.addEventListener?.("deviceorientation", this.onOrientation);
    else {
      this.win.removeEventListener?.("deviceorientation", this.onOrientation);
      this.angle = null;
    }
    return this.enabled;
  }
  // Take the current tilt as straight ahead.
  setLevel() {
    if (!Number.isFinite(this.angle)) return false;
    this.level = this.angle;
    return true;
  }
  release() {
    // (nothing is held: the steering follows the device, and the input blocks it while suspended)
  }
  raw() {
    return { tilt: this.angle };
  }
  get state() {
    return { steer: this.enabled ? tiltSteer(this.angle, this.level) : 0, throttle: 0, brake: 0, hardBrake: false };
  }
}
