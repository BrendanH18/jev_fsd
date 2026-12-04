// Turn-by-turn directions for the route in hand: every step with its arrow, wording, street and the
// distance from the step before, the step the car is on, a one-line summary, and the whole list as
// text. Pure code, checked under Node (scripts/test_k3_hud-input-a11y_trip.mjs); ui/hud-extras.js
// lists the steps on the insights drawer's Trip tab.

import { etaSeconds, formatEta, roundaboutAction } from "./guidance.js";
import { formatDistanceIn } from "./units.js";

const ARROWS = {
  left: "↰",
  right: "↱",
  "slight left": "↖",
  "slight right": "↗",
  sharp_left: "↰",
  sharp_right: "↱",
  uturn: "↶",
  roundabout: "↻",
};
const ACTIONS = {
  left: "Turn left",
  right: "Turn right",
  "slight left": "Bear left",
  "slight right": "Bear right",
  sharp_left: "Turn sharply left",
  sharp_right: "Turn sharply right",
  uturn: "Make a U-turn",
};

// The words for one turn: "Turn left onto Yew Street", "At the roundabout, take the 2nd exit".
export function stepAction(turn) {
  const action = turn?.dir === "roundabout" ? roundaboutAction(turn.exit) : ACTIONS[turn?.dir] || "Follow the route";
  const street = typeof turn?.street === "string" ? turn.street.trim() : "";
  return street ? `${action} onto ${street}` : action;
}

// The route's steps in order, ending with the arrival. Each has the place along the route (`at_m`),
// the distance from the step before (`leg_m`), an arrow and its words. Turns outside the route, out
// of order or without a place are left out.
export function routeSteps(turns, length) {
  if (!Number.isFinite(length) || length <= 0) return [];
  const steps = [];
  let from = 0;
  for (const turn of Array.isArray(turns) ? turns : []) {
    if (!Number.isFinite(turn?.at_m) || turn.at_m < from || turn.at_m > length + 1 || turn.dir === "none") continue;
    steps.push({
      kind: "turn",
      dir: turn.dir,
      at_m: turn.at_m,
      leg_m: turn.at_m - from,
      arrow: ARROWS[turn.dir] || "↑",
      text: stepAction(turn),
    });
    from = turn.at_m;
  }
  steps.push({
    kind: "arrive",
    dir: "arrive",
    at_m: length,
    leg_m: length - from,
    arrow: "◎",
    text: "Arrive at the destination",
  });
  return steps;
}

// The index of the step the car is driving toward, given how far along the route it is, or -1.
export function currentStep(steps, progressM) {
  if (!Array.isArray(steps) || !steps.length || !Number.isFinite(progressM)) return -1;
  const i = steps.findIndex((step) => step.at_m > progressM - 3);
  return i < 0 ? steps.length - 1 : i;
}

// "2.3 km · 6 turns · about 5 min", for the list's heading and the spoken route summary.
export function routeSummary(length, turns, { units = "kmh", limit = null } = {}) {
  if (!Number.isFinite(length) || length <= 0) return "";
  const count = routeSteps(turns, length).length - 1;
  const eta = formatEta(etaSeconds(length, 0, limit));
  return [
    formatDistanceIn(length, units),
    count ? `${count} turn${count === 1 ? "" : "s"}` : "no turns",
    eta ? `about ${eta}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// The steps as numbered lines: "1. In 240 m, turn left onto Yew Street".
export function directionsText(steps, { units = "kmh", heading = "" } = {}) {
  const lines = (Array.isArray(steps) ? steps : []).map(
    (step, i) =>
      `${i + 1}. In ${formatDistanceIn(step.leg_m, units)}, ${step.text.charAt(0).toLowerCase()}${step.text.slice(1)}`,
  );
  return [heading, ...lines].filter(Boolean).join("\n");
}
