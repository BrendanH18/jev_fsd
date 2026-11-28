// The "Controls and sound" section of Settings: driving keys, gamepad steering response, vibration,
// the touch steering slide, the alert volume and the speeding chime. Every choice is a display or
// input preference (ui/preferences.js); none changes the simulation.

import { h } from "../common.js";
import { getSteerResponse, setSteerResponse } from "./gamepad.js";
import { drivingKeysSettings } from "./key-bindings.js";
import { preference } from "./preferences.js";
import { STEER_RANGES } from "./touch.js";

const RANGE_LABELS = { quick: "Quick (short slide)", standard: "Standard", gentle: "Gentle (long slide)" };

export const vibrationPreference = preference("vibration", true);
export const speedingChimePreference = preference("speeding-chime", true);
export const alertVolumePreference = preference("alert-volume", 100, undefined, {
  valid: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
});
export const touchRangePreference = preference("touch-steer-range", "standard", undefined, {
  valid: (v) => Object.hasOwn(STEER_RANGES, v),
});

let helpCount = 0;

// Build the section. `getBindings` / `setBindings` and `shortcutKeys` drive the key rows;
// `onTouchRange(px)` and `onAlertVolume(0..1)` apply those settings at once.
export function controlsSettings({ getBindings, setBindings, shortcutKeys, onTouchRange, onAlertVolume }) {
  const id = `controls-${++helpCount}`;
  const keys = drivingKeysSettings({ getBindings, setBindings, shortcutKeys });
  const response = h(
    "select",
    {
      id: `${id}-response`,
      "aria-describedby": `${id}-response-help`,
      onchange: (ev) => {
        ev.target.value = setSteerResponse(ev.target.value);
      },
    },
    h("option", { value: "linear" }, "Linear"),
    h("option", { value: "fine" }, "Fine centre"),
  );
  response.value = getSteerResponse();
  const vibration = h("input", {
    type: "checkbox",
    id: `${id}-vibration`,
    checked: vibrationPreference.read(),
    "aria-describedby": `${id}-vibration-help`,
    onchange: (ev) => vibrationPreference.write(ev.target.checked),
  });
  const range = h(
    "select",
    {
      id: `${id}-range`,
      "aria-describedby": `${id}-range-help`,
      onchange: (ev) => {
        touchRangePreference.write(ev.target.value);
        onTouchRange?.(STEER_RANGES[ev.target.value]);
      },
    },
    Object.keys(STEER_RANGES).map((name) => h("option", { value: name }, RANGE_LABELS[name])),
  );
  range.value = touchRangePreference.read();
  const alertValue = h("output", { class: "muted", for: `${id}-alerts` });
  const showAlert = (value) => {
    alertValue.textContent = `${value}%`;
    alerts.setAttribute("aria-valuetext", `${value} percent`);
  };
  const alerts = h("input", {
    type: "range",
    id: `${id}-alerts`,
    min: 0,
    max: 100,
    step: 1,
    value: alertVolumePreference.read(),
    "aria-describedby": `${id}-alerts-help`,
    oninput: (ev) => {
      const value = Number(ev.target.value);
      alertVolumePreference.write(value);
      showAlert(value);
      onAlertVolume?.(value / 100);
    },
  });
  showAlert(alertVolumePreference.read());
  const chime = h("input", {
    type: "checkbox",
    id: `${id}-chime`,
    checked: speedingChimePreference.read(),
    "aria-describedby": `${id}-chime-help`,
    onchange: (ev) => speedingChimePreference.write(ev.target.checked),
  });
  const help = (suffix, text) => h("span", { id: `${id}-${suffix}-help`, hidden: true }, text);
  const el = h(
    "details",
    { class: "controls-settings wide" },
    h("summary", {}, "Controls and sound"),
    h("h3", { class: "settings-section-heading" }, "Driving keys"),
    keys.el,
    h("h3", { class: "settings-section-heading" }, "Gamepad and touch"),
    h(
      "div",
      { class: "controls-grid" },
      h("label", {}, h("span", { class: "label" }, "gamepad steering"), response),
      h("label", {}, h("span", { class: "label" }, "touch steering slide"), range),
      h("label", { class: "check" }, vibration, " Vibration on collisions"),
    ),
    h("h3", { class: "settings-section-heading" }, "Sound"),
    h(
      "div",
      { class: "controls-grid" },
      h(
        "label",
        { class: "wide" },
        h("span", { class: "label" }, "alert volume"),
        h("span", { class: "range-row" }, alerts, alertValue),
      ),
      h("label", { class: "check" }, chime, " Speeding chime"),
    ),
    help("response", "Fine centre makes small stick movements steer gently; full travel is still full lock."),
    help("range", "How far a finger slides on the touch steering pad for full lock."),
    help("vibration", "Shakes the gamepad, or the phone with touch controls, on a collision or kerb strike."),
    help("alerts", "Horn, indicators, sirens, the reversing beeper and chimes, relative to the sound volume."),
    help("chime", "Plays a chime once when you drive more than 10% over the limit by hand."),
  );
  return {
    el,
    refreshKeys: keys.refresh,
    vibration: () => vibration.checked,
    speedingChime: () => chime.checked,
    touchRange: () => STEER_RANGES[range.value],
    alertVolume: () => Number(alerts.value) / 100,
  };
}
