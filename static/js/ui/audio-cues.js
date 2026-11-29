// The arithmetic behind the drive's sounds (ui/drive-audio.js), kept pure so it can be checked
// without a Web Audio device: a geared engine, wind, tyre squeal, cabin muffling, the siren's
// Doppler shift, the parking sensor's beep rate and the gap it measures, stereo placement of the
// indicator and the city's background hum. Display only: nothing here writes simulation state.

export const IDLE_RPM = 800;
// The top speed (m/s) of each forward gear; the last gear has no top.
export const GEAR_TOPS = Object.freeze([6, 11, 17, 24, Infinity]);
const SHIFT_LOW_RPM = 1500;
const SHIFT_HIGH_RPM = 3000;

// The engine for a speed (m/s) and throttle (0 to 1): its gear (1 to 5) and rpm. In each gear the
// rpm rises from 1,500 to 3,000 (up to 4,000 under full throttle) and drops back on the upshift;
// first gear starts from idle. Reversing uses first gear.
export function engineState(speed, throttle = 0) {
  const v = Number.isFinite(speed) ? Math.abs(speed) : 0;
  const load = Number.isFinite(throttle) ? Math.max(0, Math.min(1, throttle)) : 0;
  const top = SHIFT_HIGH_RPM + 1000 * load;
  let low = 0;
  for (let gear = 1; gear <= GEAR_TOPS.length; gear++) {
    const high = GEAR_TOPS[gear - 1];
    if (v < high || gear === GEAR_TOPS.length) {
      const floor = gear === 1 ? IDLE_RPM : SHIFT_LOW_RPM;
      // (the last gear keeps climbing at the fourth gear's rate)
      const span = Number.isFinite(high) ? high - low : GEAR_TOPS[3] - GEAR_TOPS[2];
      const rpm = Math.min(6000, floor + ((v - low) / span) * (top - floor));
      return { gear, rpm };
    }
    low = high;
  }
  return { gear: 1, rpm: IDLE_RPM };
}

// The motor tone's frequency for an rpm (four cylinders' firing rate, an octave up so small
// speakers carry it): about 53 Hz at idle and 200 Hz at 3,000 rpm.
export const engineFrequency = (rpm) => (Number.isFinite(rpm) ? Math.max(30, rpm / 15) : IDLE_RPM / 15);

// Wind noise: silent below 40 km/h, then rising with the square of speed.
export function windGain(speed) {
  const v = Number.isFinite(speed) ? Math.abs(speed) : 0;
  if (v <= 11) return 0;
  return Math.min(0.12, ((v - 11) / 25) ** 2 * 0.12);
}

// Tyre squeal from how much grip the car uses: the vehicle model's `slipping` (0 to 1, beyond the
// tyres' limit), or a hard lateral or braking acceleration on its own.
export function tyreSqueal(ego) {
  const slip = Number.isFinite(ego?.slipping) ? Math.max(0, ego.slipping) : 0;
  const lateral = Number.isFinite(ego?.latAccel) ? Math.abs(ego.latAccel) : 0;
  const braking = Number.isFinite(ego?.ax) && Number.isFinite(ego?.v) && Math.abs(ego.v) > 2 ? Math.max(0, -ego.ax) : 0;
  const fromSlip = Math.max(0, slip - 0.1) * 0.25;
  const fromForces = Math.max(0, lateral - 4) * 0.02 + Math.max(0, braking - 7) * 0.03;
  return Math.min(0.16, Math.max(fromSlip, fromForces));
}

// Inside the car (the hood view) the road, tyres and wind are muffled and the engine is nearer;
// the outside views hear the car open.
export function cabinMix(inside) {
  return inside
    ? { road: 0.6, tyres: 0.7, wind: 0.45, engine: 1.15, cutoff: 0.7 }
    : { road: 1, tyres: 1, wind: 1, engine: 1, cutoff: 1 };
}

// The pitch ratio for a source whose distance changes at `rate` m/s (positive: moving away), with
// sound at 343 m/s, kept within a musical third either way.
export const SPEED_OF_SOUND = 343;
export function dopplerRatio(rate) {
  if (!Number.isFinite(rate)) return 1;
  return Math.max(0.84, Math.min(1.19, SPEED_OF_SOUND / (SPEED_OF_SOUND + rate)));
}

// Tracks a sound source's distance over sim time and smooths its rate of change, for the Doppler
// shift and for captions that say whether it is approaching.
export class RangeRate {
  constructor(smoothing = 0.5) {
    this.smoothing = smoothing;
    this.reset();
  }
  reset() {
    this.distance = null;
    this.t = null;
    this.rate = 0;
  }
  // The smoothed rate after a sample at sim time `t` (seconds); a gap of over 2 s starts afresh.
  update(distance, t) {
    if (!Number.isFinite(distance) || !Number.isFinite(t)) {
      this.reset();
      return 0;
    }
    if (this.distance != null && t === this.t) return this.rate; // (the same moment: paused)
    if (this.distance != null && t > this.t && t - this.t < 2) {
      const raw = (distance - this.distance) / (t - this.t);
      this.rate += (raw - this.rate) * this.smoothing;
    } else this.rate = 0;
    this.distance = distance;
    this.t = t;
    return this.rate;
  }
  // "approaching", "leaving" or "" (holding its distance) at the last sample.
  trend(threshold = 1) {
    if (this.rate < -threshold) return "approaching";
    if (this.rate > threshold) return "leaving";
    return "";
  }
}

// The parking sensor: no beeps beyond 1.8 m, a continuous tone within 0.4 m and in between a beep
// every 0.1 to 0.6 s, faster as the gap closes. Returns null (silent), 0 (continuous) or seconds.
export const SENSOR_RANGE_M = 1.8;
export const SENSOR_CONTINUOUS_M = 0.4;
export function parkingInterval(gap) {
  if (!Number.isFinite(gap) || gap > SENSOR_RANGE_M) return null;
  if (gap <= SENSOR_CONTINUOUS_M) return 0;
  const u = (gap - SENSOR_CONTINUOUS_M) / (SENSOR_RANGE_M - SENSOR_CONTINUOUS_M);
  return 0.1 + 0.5 * u;
}

const headingOf = (o) => [o?.psi, o?.h, o?.heading].find(Number.isFinite) ?? 0;

// Points on an obstacle's outline: a vehicle's body box from its rear-axle reference, or the point
// itself for a person or a small object.
function outline(o) {
  const spec = o?.spec;
  if (!spec || !Number.isFinite(spec.length) || !Number.isFinite(spec.width)) return [[o.x, o.y]];
  const psi = headingOf(o),
    c = Math.cos(psi),
    s = Math.sin(psi);
  const back = -(Number.isFinite(spec.rearOverhang) ? spec.rearOverhang : spec.length * 0.2);
  const front = back + spec.length,
    half = spec.width / 2;
  const points = [];
  for (const along of [back, (back + front) / 2, front])
    for (const across of [-half, 0, half]) points.push([o.x + c * along - s * across, o.y + s * along + c * across]);
  return points;
}

// The gap (m) from the car's rear bumper to the nearest obstacle behind it, within its width and a
// little either side, or null when nothing is within the sensor's range. Read only.
export function rearGap(ego, obstacles, range = SENSOR_RANGE_M + 0.5) {
  if (!ego || !Number.isFinite(ego.x) || !Number.isFinite(ego.y)) return null;
  const spec = ego.spec || {};
  const psi = Number.isFinite(ego.psi) ? ego.psi : 0,
    c = Math.cos(psi),
    s = Math.sin(psi);
  const overhang = Number.isFinite(spec.rearOverhang) ? spec.rearOverhang : 0.9;
  const half = (Number.isFinite(spec.width) ? spec.width : 1.9) / 2 + 0.3;
  let best = null;
  for (const o of obstacles || []) {
    if (!o || o === ego || !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;
    for (const [x, y] of outline(o)) {
      const dx = x - ego.x,
        dy = y - ego.y;
      const along = dx * c + dy * s + overhang,
        across = -dx * s + dy * c;
      if (along >= 0 || -along > range || Math.abs(across) > half) continue;
      if (best == null || -along < best) best = -along;
    }
  }
  return best;
}

// Where in the stereo field an indicator ticks: its own side.
export const indicatorPan = (side) => (side === "left" ? -0.6 : side === "right" ? 0.6 : 0);

// The city's background hum for the vehicles within earshot.
export function trafficHum(count) {
  const n = Number.isFinite(count) ? Math.max(0, count) : 0;
  return Math.min(0.05, 0.006 * Math.sqrt(n));
}
