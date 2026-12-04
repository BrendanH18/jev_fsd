// Route guidance and instrument readouts for the HUD: arrival estimates, turn wording and the cluster's
// speed, limit and set-speed rules. Pure functions, checked under Node (scripts/test_k2_hud-ui_guidance.mjs);
// ui/hud.js writes what they return.

import { formatClock } from "../sim/world-clock.js";
import { formatDistance } from "./readouts.js";

const KMH = 3.6;

// Seconds left on the route. The estimate blends the car's speed with most of the posted limit and never
// assumes walking pace, so a car waiting at a light still gets a sensible figure; null without a route.
export function etaSeconds(remainingM, speedMps, limitMps) {
  if (!Number.isFinite(remainingM) || remainingM < 0) return null;
  if (remainingM === 0) return 0;
  const speed = Number.isFinite(speedMps) ? Math.abs(speedMps) : 0;
  const cruise = Number.isFinite(limitMps) && limitMps > 0 ? limitMps * 0.6 : 8;
  return remainingM / Math.max(4, speed * 0.5 + cruise * 0.5, Math.min(speed, cruise));
}

export function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 45) return "<1 min";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

// The world-clock time the car should arrive, as HH:MM, or "" without a clock or an estimate.
export function arrivalClock(hour, seconds) {
  if (!Number.isFinite(hour) || !Number.isFinite(seconds) || seconds < 0) return "";
  return formatClock((((hour + seconds / 3600) % 24) + 24) % 24);
}

export function ordinal(n) {
  if (!Number.isInteger(n) || n < 1) return "";
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th";
  return `${n}${suffix}`;
}

export function roundaboutAction(exit) {
  const which = ordinal(Number(exit));
  return which ? `At the roundabout, take the ${which} exit` : "Enter the roundabout";
}

// A turn is "now" within 30 m, or within three seconds at speed.
export function turnImminent(turnInM, speedMps = 0) {
  if (!Number.isFinite(turnInM) || turnInM < 0) return false;
  return turnInM <= Math.max(30, (Number.isFinite(speedMps) ? Math.abs(speedMps) : 0) * 3);
}

// How far through the last `windowM` before a turn the car is, 0 to 1, or null farther out.
export function turnApproach(turnInM, windowM = 300) {
  if (!Number.isFinite(turnInM) || turnInM < 0 || turnInM > windowM || !(windowM > 0)) return null;
  return Math.round((1 - turnInM / windowM) * 100) / 100;
}

// "over" past the limit and its grace, "well-over" more than 10 km/h past the limit, else "".
export function speedingLevel(speedMps, limitMps, graceMps = 0) {
  if (!Number.isFinite(speedMps) || !Number.isFinite(limitMps) || limitMps <= 0) return "";
  const speed = Math.abs(speedMps);
  if (speed <= limitMps + Math.max(0, graceMps || 0)) return "";
  return (speed - limitMps) * KMH > 10 ? "well-over" : "over";
}

// The whole km/h the cluster shows. It keeps the shown figure until the speed moves 0.7 km/h past it,
// so a car holding 49.5 km/h does not flicker between 49 and 50.
export function steadyKmh(speedMps, shown = null) {
  if (!Number.isFinite(speedMps)) return null;
  const kmh = Math.abs(speedMps) * KMH;
  if (Number.isInteger(shown) && Math.abs(kmh - shown) < 0.7) return shown;
  return Math.round(kmh);
}

// The autopilot's set speed in km/h, rounded to 5, or null when it is not driving to a target.
export function setSpeedKmh(targetMps) {
  if (!Number.isFinite(targetMps) || targetMps <= 0.5) return null;
  return Math.max(5, Math.round((targetMps * KMH) / 5) * 5);
}

// A posted limit that changed from one known value to another, as { from, to } in km/h, else null.
export function limitChange(previousMps, nextMps) {
  const known = (v) => Number.isFinite(v) && v > 0;
  if (!known(previousMps) || !known(nextMps)) return null;
  const from = Math.round(previousMps * KMH),
    to = Math.round(nextMps * KMH);
  return from === to ? null : { from, to };
}

// The extra words under the guidance distance: the whole route left and the time to go.
// `format` words the distance (ui/units.js); without one it reads in metres and kilometres.
export function remainingLine(nav, { speed, limit, format = formatDistance } = {}) {
  if (!nav || nav.arrived || !Number.isFinite(nav.remaining_m)) return "";
  const eta = formatEta(etaSeconds(nav.remaining_m, speed, limit));
  const turning = nav.next_turn && nav.next_turn !== "none";
  return [turning ? `${format(nav.remaining_m)} total` : "", eta].filter(Boolean).join(" · ");
}

const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
// The compass point the car faces, from a sim heading (radians counter-clockwise from east), or "".
export function compassPoint(psi) {
  if (!Number.isFinite(psi)) return "";
  const bearing = (((90 - (psi * 180) / Math.PI) % 360) + 360) % 360;
  return POINTS[Math.round(bearing / 45) % 8];
}

const THEN_WORDS = {
  left: "turn left",
  right: "turn right",
  "slight left": "bear left",
  "slight right": "bear right",
  sharp_left: "turn sharply left",
  sharp_right: "turn sharply right",
  uturn: "make a U-turn",
  roundabout: "the roundabout",
};
export const THEN_WITHIN_M = 120;

// "Then turn right 80 m later" when the turn after the next one follows it within `withinM` metres, else
// "". `turns` are the route's turns ({ dir, at_m }) and `nextAt` the next turn's place along the route.
// The gap reads to 10 m; a turn straight after the next one (under 15 m) says "straight after".
// `format` words the gap in another unit (ui/units.js).
export function thenLine(turns, nextAt, withinM = THEN_WITHIN_M, format = null) {
  if (!Array.isArray(turns) || !Number.isFinite(nextAt)) return "";
  const after = turns.find((turn) => Number.isFinite(turn?.at_m) && turn.at_m > nextAt + 1);
  if (!after || after.at_m - nextAt > withinM || !Object.hasOwn(THEN_WORDS, after.dir)) return "";
  const gap = after.at_m - nextAt;
  const rounded = Math.round(gap / 10) * 10;
  const when = gap < 15 ? "straight after" : `${format ? format(rounded) : `${rounded} m`} later`;
  return `Then ${THEN_WORDS[after.dir]} ${when}`;
}
