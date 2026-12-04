// The trip computer behind the insights drawer's Trip tab: distance and time driven, average and top
// speed, stops, time over the limit, braking and cornering peaks, how much the autopilot drove, and
// an odometer remembered between visits. It only reads the car once a frame; nothing here writes
// simulation state. Pure code, checked under Node (scripts/test_k3_hud-input-a11y_trip.mjs);
// ui/hud-extras.js feeds it and draws its rows.

import { formatStamp } from "./notices.js";
import { preference } from "./preferences.js";
import { formatTripDistance, speedFactor, unitLabel } from "./units.js";

export const G = 9.81;
// Slower than this the car counts as stopped; a stop is counted once it has lasted STOP_HOLD_S.
export const STOPPED_MPS = 0.3;
export const STOP_HOLD_S = 1;
// Braking harder than this counts as a hard brake, once per press.
export const HARD_BRAKE_MPS2 = 3.5;
// The sprint the Trip tab times: from a standstill to this speed (50 km/h).
export const SPRINT_MPS = 50 / 3.6;
// (a frame that asks for more than this is a teleport, a swap or a reset, not driving)
const MAX_ACCEL = 14;

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class TripComputer {
  constructor() {
    this.reset();
  }

  reset() {
    Object.assign(this, {
      distance: 0,
      time: 0,
      movingTime: 0,
      stoppedTime: 0,
      stops: 0,
      topSpeed: 0,
      overTime: 0,
      hardBrakes: 0,
      peakBrake: 0,
      peakLateral: 0,
      autoDistance: 0,
      longG: 0,
      latG: 0,
      sprint: null,
      bestSprint: null,
    });
    this.sprintFor = null;
    this.last = null;
    this.stopFor = 0;
    this.braking = false;
  }

  // One frame of driving: `ego` is the car ({ v, psi }), `dt` seconds since the last frame. Paused
  // frames and frames with no time are skipped, and the first frame after a pause only re-arms.
  sample(ego, dt, { limit = null, grace = 0, autopilot = false, paused = false } = {}) {
    if (paused || !(dt > 0) || !Number.isFinite(ego?.v)) {
      this.last = null;
      return false;
    }
    const speed = Math.abs(ego.v);
    const step = Math.min(dt, 0.25);
    this.time += step;
    this.distance += speed * step;
    if (autopilot) this.autoDistance += speed * step;
    if (speed > this.topSpeed) this.topSpeed = speed;
    // (the sprint clock starts as the car leaves a standstill and stops at 50 km/h; slowing to a
    // stop again before then starts it over)
    if (speed < STOPPED_MPS) this.sprintFor = 0;
    else if (this.sprintFor !== null) {
      this.sprintFor += step;
      if (speed >= SPRINT_MPS) {
        this.sprint = this.sprintFor;
        if (this.bestSprint === null || this.sprint < this.bestSprint) this.bestSprint = this.sprint;
        this.sprintFor = null;
      }
    }
    if (speed < STOPPED_MPS) {
      this.stoppedTime += step;
      this.stopFor += step;
      if (this.stopFor >= STOP_HOLD_S && this.stopFor - step < STOP_HOLD_S && this.distance > 1) this.stops++;
    } else {
      this.movingTime += step;
      this.stopFor = 0;
    }
    if (Number.isFinite(limit) && limit > 0 && speed > limit + Math.max(0, grace || 0)) this.overTime += step;
    if (this.last) {
      const accel = (ego.v - this.last.v) / step;
      const yaw = Number.isFinite(ego.psi) && Number.isFinite(this.last.psi) ? wrap(ego.psi - this.last.psi) / step : 0;
      const lateral = speed * yaw;
      if (Math.abs(accel) <= MAX_ACCEL && Math.abs(lateral) <= MAX_ACCEL) {
        // (a short average, so one uneven frame does not set a peak)
        this.longG += (accel / G - this.longG) * Math.min(1, step * 8);
        this.latG += (lateral / G - this.latG) * Math.min(1, step * 8);
        // (slowing down, whichever way the car rolls)
        const slowing = -this.longG * Math.sign(ego.v || 1) * G;
        if (slowing > this.peakBrake) this.peakBrake = slowing;
        if (Math.abs(this.latG) * G > this.peakLateral) this.peakLateral = Math.abs(this.latG) * G;
        const hard = slowing >= HARD_BRAKE_MPS2;
        if (hard && !this.braking) this.hardBrakes++;
        this.braking = hard || (this.braking && slowing > HARD_BRAKE_MPS2 * 0.6);
      }
    }
    this.last = { v: ego.v, psi: ego.psi };
    return true;
  }

  // Averages in m/s: over the whole trip, and over the time the car was moving.
  get average() {
    return this.time > 0 ? this.distance / this.time : 0;
  }
  get movingAverage() {
    return this.movingTime > 0 ? this.distance / this.movingTime : 0;
  }
  get autoShare() {
    return this.distance > 0 ? Math.min(1, this.autoDistance / this.distance) : 0;
  }
  get overShare() {
    return this.movingTime > 0 ? Math.min(1, this.overTime / this.movingTime) : 0;
  }
}

// Incidents against the road driven, apart from the trip: resetting the trip figures changes neither.
// `note` takes every frame's running count of incidents and the metres driven in that frame, so the
// clean streak starts where the incident happened, whether or not anything is showing it.
export class IncidentTally {
  constructor() {
    this.count = 0;
    this.distance = 0;
    this.lastAt = 0;
  }

  note(count, metres = 0) {
    if (metres > 0 && Number.isFinite(metres)) this.distance += metres;
    if (count === this.count) return false;
    const more = count > this.count;
    this.count = count;
    if (more) this.lastAt = this.distance;
    return more;
  }
}

const speedText = (mps, units) => `${Math.round(mps * speedFactor(units))} ${unitLabel(units)}`;
const gText = (mps2) => `${(mps2 / G).toFixed(2)} g`;
const percent = (share) => `${Math.round(share * 100)}%`;

// The Trip tab's rows, as [key, label, value], in the chosen units.
export function tripRows(trip, units = "kmh") {
  return [
    ["distance", "Distance", formatTripDistance(trip.distance, units)],
    ["time", "Drive time", formatStamp(trip.time)],
    ["average", "Average speed", speedText(trip.average, units)],
    ["moving", "Moving average", speedText(trip.movingAverage, units)],
    ["top", "Top speed", speedText(trip.topSpeed, units)],
    ["stopped", "Stopped", `${formatStamp(trip.stoppedTime)} · ${trip.stops} stop${trip.stops === 1 ? "" : "s"}`],
    [
      "over",
      "Over the limit",
      trip.overTime >= 1 ? `${formatStamp(trip.overTime)} · ${percent(trip.overShare)}` : "none",
    ],
    [
      "braking",
      "Hardest braking",
      `${gText(trip.peakBrake)} · ${trip.hardBrakes} hard brake${trip.hardBrakes === 1 ? "" : "s"}`,
    ],
    ["cornering", "Hardest cornering", gText(trip.peakLateral)],
    ["auto", "Autopilot drove", trip.distance > 1 ? percent(trip.autoShare) : "–"],
  ];
}

// The live g readout: "0.21 g braking · 0.05 g left" (the car's own left and right).
export function gLine(trip) {
  const long = trip.longG,
    lat = trip.latG;
  const parts = [];
  if (Math.abs(long) >= 0.03) parts.push(`${Math.abs(long).toFixed(2)} g ${long < 0 ? "braking" : "accelerating"}`);
  if (Math.abs(lat) >= 0.03) parts.push(`${Math.abs(lat).toFixed(2)} g ${lat > 0 ? "left" : "right"}`);
  return parts.length ? parts.join(" · ") : "steady";
}

// "6.4 s · best 5.9 s" for the 0 to 50 km/h sprint, or "–" before the first one.
export function sprintLine(trip) {
  if (!Number.isFinite(trip?.sprint)) return "–";
  const best =
    Number.isFinite(trip.bestSprint) && trip.bestSprint < trip.sprint ? ` · best ${trip.bestSprint.toFixed(1)} s` : "";
  return `${trip.sprint.toFixed(1)} s${best}`;
}

// The trip as lines of text, for Copy.
export function tripText(trip, units = "kmh", { world = "", odometer = null } = {}) {
  const lines = [
    `Trip · ${world || "Jev FSD drive"}`,
    ...tripRows(trip, units).map(([, label, value]) => `${label}: ${value}`),
  ];
  if (Number.isFinite(odometer)) lines.push(`Odometer: ${formatTripDistance(odometer, units)}`);
  return lines.join("\n");
}

// The odometer: every metre driven on this device, kept in a preference and written at most every
// `everyM` metres (and when asked, as the page hides), so driving does not write storage each frame.
export class Odometer {
  constructor({ storage, everyM = 200 } = {}) {
    this.saved = preference("odometer-m", 0, storage, { valid: (v) => v >= 0 });
    this.total = this.saved.read();
    this.unsaved = 0;
    this.everyM = everyM;
  }

  add(metres) {
    if (!(metres > 0) || !Number.isFinite(metres)) return false;
    this.total += metres;
    this.unsaved += metres;
    return this.unsaved >= this.everyM ? this.flush() : false;
  }

  flush() {
    if (!this.unsaved) return false;
    this.unsaved = 0;
    return this.saved.write(Math.round(this.total));
  }

  reset() {
    this.total = 0;
    this.unsaved = 0;
    return this.saved.reset();
  }
}
