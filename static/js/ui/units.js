// Display units for the HUD: km/h or mph for speeds, metres or feet and miles for distances, and a
// 24-hour or 12-hour clock. Display only: the simulation, the benchmark and saved results stay metric.
// Pure functions, checked under Node (scripts/test_k3_hud-input-a11y_trip.mjs); ui/hud.js and
// ui/hud-extras.js write what they return.

import { formatClock } from "../sim/world-clock.js";
import { preference } from "./preferences.js";
import { formatDistance } from "./readouts.js";

export const SPEED_UNITS = Object.freeze(["kmh", "mph"]);
export const CLOCK_STYLES = Object.freeze(["24", "12"]);
export const unitsPreference = (storage) =>
  preference("speed-units", "kmh", storage, { valid: (v) => SPEED_UNITS.includes(v) });
export const clockPreference = (storage) =>
  preference("clock-style", "24", storage, { valid: (v) => CLOCK_STYLES.includes(v) });

const KMH = 3.6;
const MPH = 2.2369362920544;
const FEET = 3.280839895;
const MILE_M = 1609.344;

export const speedFactor = (units) => (units === "mph" ? MPH : KMH);
export const unitLabel = (units) => (units === "mph" ? "mph" : "km/h");
export const spokenUnit = (units) => (units === "mph" ? "miles per hour" : "kilometres per hour");

// A speed in the chosen unit, unrounded, or null for a speed that is not a number.
export function speedIn(mps, units = "kmh") {
  return Number.isFinite(mps) ? Math.abs(mps) * speedFactor(units) : null;
}

// The whole figure the cluster shows, held until the speed moves 0.7 of a unit past it (as
// guidance.js's steadyKmh does for km/h, which this matches exactly for "kmh").
export function steadySpeed(mps, shown = null, units = "kmh") {
  const value = speedIn(mps, units);
  if (value === null) return null;
  if (Number.isInteger(shown) && Math.abs(value - shown) < 0.7) return shown;
  return Math.round(value);
}

// A posted limit as the sign shows it: whole km/h, or mph rounded to the nearest 5 as signs are.
export function limitIn(mps, units = "kmh") {
  if (!Number.isFinite(mps) || mps <= 0) return null;
  return units === "mph" ? Math.max(5, Math.round((mps * MPH) / 5) * 5) : Math.round(mps * KMH);
}

// How far over the limit, in whole units and at least 1, for "Slow down · 6 over".
export function overBy(speedMps, limitMps, units = "kmh") {
  if (!Number.isFinite(speedMps) || !Number.isFinite(limitMps)) return null;
  return Math.max(1, Math.round((Math.abs(speedMps) - limitMps) * speedFactor(units)));
}

// The autopilot's set speed, rounded to 5 of the chosen unit, or null when it is not driving to one.
export function setSpeedIn(targetMps, units = "kmh") {
  if (!Number.isFinite(targetMps) || targetMps <= 0.5) return null;
  return Math.max(5, Math.round((targetMps * speedFactor(units)) / 5) * 5);
}

// A distance for guidance. Metric keeps readouts.js's wording; under mph it reads in feet to a tenth
// of a mile (rounded to 10 ft, to 50 ft past 300 ft) and in miles beyond.
export function formatDistanceIn(metres, units = "kmh") {
  if (units !== "mph") return formatDistance(metres);
  if (!Number.isFinite(metres)) return "–";
  if (metres <= 0) return "0 ft";
  if (metres < MILE_M / 10) {
    const feet = metres * FEET;
    const step = feet < 300 ? 10 : 50;
    return `${Math.max(step, Math.round(feet / step) * step)} ft`;
  }
  const miles = metres / MILE_M;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

// A long distance for the trip computer and the odometer: "1.24 km", "12.4 km", "0.77 mi".
export function formatTripDistance(metres, units = "kmh") {
  if (!Number.isFinite(metres) || metres < 0) return "–";
  const value = units === "mph" ? metres / MILE_M : metres / 1000;
  const unit = units === "mph" ? "mi" : "km";
  return `${value < 10 ? value.toFixed(2) : value < 100 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

// A clock time from an hour of the day (15.5 is half past three): "15:30", or "3:30 pm".
export function formatClockIn(hour, style = "24") {
  if (!Number.isFinite(hour)) return "";
  const text = formatClock(((hour % 24) + 24) % 24);
  if (style !== "12") return text;
  const [hh, mm] = text.split(":");
  const h24 = Number(hh);
  return `${h24 % 12 || 12}:${mm} ${h24 < 12 ? "am" : "pm"}`;
}

// "15:40" written by guidance.js's arrivalClock, restyled for the chosen clock.
export function restyleClock(text, style = "24") {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? ""));
  if (!match) return String(text ?? "");
  return formatClockIn(Number(match[1]) + Number(match[2]) / 60, style);
}
