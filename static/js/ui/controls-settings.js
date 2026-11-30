// The "Controls and sound" section of Settings: driving keys, the gamepad (steering response,
// pedals, buttons, rumble and camera), a steering wheel (rotation, lock and pedals), touch and tilt
// steering, vibration, the sound buses, the parking sensor and the speeding chime. Every choice is
// a display or input preference (ui/preferences.js); none changes the simulation.

import { h } from "../common.js";
import {
  BUTTON_ACTIONS,
  LOOK_SPEEDS,
  PAD_ACTION_LABELS,
  REMAPPABLE_BUTTONS,
  RUMBLE_LEVELS,
  assignButton,
  buttonName,
  getLookInvert,
  getLookSpeed,
  getPedalLayout,
  getRumbleLevel,
  getSteerResponse,
  setLookInvert,
  setLookSpeed,
  setPedalLayout,
  setRumbleLevel,
  setSteerResponse,
  validateButtonActions,
} from "./gamepad.js";
import { drivingKeysSettings } from "./key-bindings.js";
import { preference } from "./preferences.js";
import { t } from "./strings.js";
import { requestTilt } from "./tilt.js";
import { STEER_RANGES, TOUCH_SIZES } from "./touch.js";
import { STEERING_LOCKS, WHEEL_ROTATIONS, wheelSettings } from "./wheel.js";

const RANGE_LABELS = { quick: "Quick (short slide)", standard: "Standard", gentle: "Gentle (long slide)" };

export const vibrationPreference = preference("vibration", true);
export const speedingChimePreference = preference("speeding-chime", true);
export const alertVolumePreference = preference("alert-volume", 100, undefined, {
  valid: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
});
export const touchRangePreference = preference("touch-steer-range", "standard", undefined, {
  valid: (v) => Object.hasOwn(STEER_RANGES, v),
});
export const ambienceVolumePreference = preference("ambience-volume", 100, undefined, {
  valid: (v) => Number.isInteger(v) && v >= 0 && v <= 100,
});
export const parkingSensorPreference = preference("parking-sensor", true);
export const soundAutostartPreference = preference("sound-autostart", false);
export const tiltPreference = preference("tilt-steering", false);
export const analogPedalsPreference = preference("analog-pedals", false);
export const touchSizePreference = preference("touch-size", "standard", undefined, {
  valid: (v) => TOUCH_SIZES.includes(v),
});
export const touchOpacityPreference = preference("touch-opacity", 100, undefined, {
  valid: (v) => Number.isInteger(v) && v >= 40 && v <= 100,
});
export const touchActionsPreference = preference("touch-actions", true);
export const padButtonsPreference = preference("gamepad-buttons", {}, undefined, {
  valid: (v) => !!v && typeof v === "object" && !Array.isArray(v),
});
// The saved gamepad button table, validated (the defaults when missing or broken).
export const readPadButtons = () =>
  validateButtonActions({ ...BUTTON_ACTIONS, ...padButtonsPreference.read() }).actions;

let helpCount = 0;

// Build the section. `getBindings` / `setBindings` and `shortcutKeys` drive the key rows;
// `onTouchRange(px)`, `onAlertVolume(0..1)`, `onAmbienceVolume(0..1)`, `onPadButtons(table)` and
// `onTouch(options)` apply those settings at once; `padFamily()` names the pad in use; `wheel` is
// the steering wheel source and `tilt` the tilt steering source (either may be null); `testSound()`
// plays the sample and returns whether sound was on.
export function controlsSettings({
  getBindings,
  setBindings,
  shortcutKeys,
  onTouchRange,
  onAlertVolume,
  onAmbienceVolume = null,
  onPadButtons = null,
  onTouch = null,
  padFamily = () => "xbox",
  wheel = null,
  tilt = null,
  testSound = null,
}) {
  const id = `controls-${++helpCount}`;
  const select = (suffix, options, value, onchange, label = null) => {
    const el = h(
      "select",
      { id: `${id}-${suffix}`, "aria-describedby": `${id}-${suffix}-help`, "aria-label": label, onchange },
      options.map(([v, text]) => h("option", { value: String(v) }, text)),
    );
    el.value = String(value);
    return el;
  };
  const checkbox = (suffix, checked, onchange) =>
    h("input", {
      type: "checkbox",
      id: `${id}-${suffix}`,
      checked,
      "aria-describedby": `${id}-${suffix}-help`,
      onchange,
    });
  // Gamepad: pedals, rumble, the camera stick and the buttons.
  const pedals = select(
    "pedals",
    [
      ["standard", "RT accelerates, LT brakes"],
      ["swapped", "LT accelerates, RT brakes"],
    ],
    getPedalLayout(),
    (ev) => {
      ev.target.value = setPedalLayout(ev.target.value);
    },
  );
  const rumble = select(
    "rumble",
    Object.keys(RUMBLE_LEVELS).map((name) => [name, name[0].toUpperCase() + name.slice(1)]),
    getRumbleLevel(),
    (ev) => {
      ev.target.value = setRumbleLevel(ev.target.value);
    },
  );
  const lookSpeed = select(
    "look",
    Object.keys(LOOK_SPEEDS).map((name) => [name, name[0].toUpperCase() + name.slice(1)]),
    getLookSpeed(),
    (ev) => {
      ev.target.value = setLookSpeed(ev.target.value);
    },
  );
  const invert = checkbox("invert", getLookInvert(), (ev) => {
    ev.target.checked = setLookInvert(ev.target.checked);
  });
  let padButtons = readPadButtons();
  const buttonStatus = h("p", { class: "binding-status muted", role: "status", "aria-live": "polite" });
  const buttonSelects = new Map();
  const buttonLabels = new Map();
  const showButtons = () => {
    const family = padFamily();
    for (const button of REMAPPABLE_BUTTONS) {
      buttonSelects.get(button).value = padButtons[button] ?? "none";
      buttonLabels.get(button).textContent = buttonName(button, family);
    }
  };
  const setPadButtons = (table, message) => {
    padButtons = validateButtonActions(table).actions;
    const changes = Object.fromEntries(
      REMAPPABLE_BUTTONS.filter((b) => padButtons[b] !== (BUTTON_ACTIONS[b] ?? "none")).map((b) => [b, padButtons[b]]),
    );
    if (Object.keys(changes).length) padButtonsPreference.write(changes);
    else padButtonsPreference.reset();
    onPadButtons?.(padButtons);
    showButtons();
    if (message) buttonStatus.textContent = message;
  };
  const buttonRows = h(
    "div",
    { class: "pad-button-rows", role: "group", "aria-label": "Gamepad buttons" },
    REMAPPABLE_BUTTONS.map((button) => {
      const label = h("span", { class: "binding-action" });
      const choice = h(
        "select",
        {
          "data-pad-button": String(button),
          onchange: (ev) => {
            const before = padButtons[button];
            const action = ev.target.value;
            const next = assignButton(padButtons, button, action);
            const moved = REMAPPABLE_BUTTONS.find((b) => b !== button && next[b] !== padButtons[b]);
            const family = padFamily();
            setPadButtons(
              next,
              moved != null
                ? `${buttonName(button, family)}: ${PAD_ACTION_LABELS[action]}. ${buttonName(moved, family)} now does ${PAD_ACTION_LABELS[before ?? "none"].toLowerCase()}.`
                : `${buttonName(button, family)}: ${PAD_ACTION_LABELS[action]}.`,
            );
          },
        },
        Object.entries(PAD_ACTION_LABELS).map(([value, text]) => h("option", { value }, text)),
      );
      choice.setAttribute("aria-label", "Action");
      buttonSelects.set(button, choice);
      buttonLabels.set(button, label);
      const row = h("label", { class: "binding-row pad-button-row" }, label, choice);
      return row;
    }),
  );
  showButtons();
  for (const [button, choice] of buttonSelects)
    choice.setAttribute("aria-label", `Action for ${buttonName(button, padFamily())}`);
  const resetButtons = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => setPadButtons({ ...BUTTON_ACTIONS }, "Gamepad buttons reset."),
    },
    "Reset gamepad buttons",
  );
  // Steering wheel: rotation, lock and pedals.
  const steering = wheelSettings();
  const wheelStatus = h("p", { class: "binding-status muted", role: "status", "aria-live": "polite" });
  const rotation = select(
    "rotation",
    WHEEL_ROTATIONS.map((d) => [d, `${d}°`]),
    steering.rotation,
    (ev) => wheel?.setSteering({ rotation: Number(ev.target.value) }),
  );
  const lock = select(
    "lock",
    STEERING_LOCKS.map((d) => [d, `${d}°`]),
    steering.lock,
    (ev) => wheel?.setSteering({ lock: Number(ev.target.value) }),
  );
  const learn = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        const started = wheel?.learnPedals((step) => {
          wheelStatus.textContent =
            step === "throttle"
              ? "Press the accelerator all the way, then let it up."
              : step === "brake"
                ? "Now press the brake all the way, then let it up."
                : "Pedals set up for this wheel.";
        });
        if (!started) wheelStatus.textContent = "Connect a steering wheel and turn it or press a pedal first.";
      },
    },
    "Set up pedals",
  );
  const forget = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        wheelStatus.textContent = wheel?.clearPedals()
          ? "Pedal set-up cleared for this wheel."
          : "No steering wheel is connected.";
      },
    },
    "Forget pedals",
  );
  // Touch and tilt.
  const touchOptions = () => ({
    analog: analog.checked,
    size: size.value,
    opacity: Number(opacity.value),
    actions: actions.checked,
  });
  const applyTouch = () => {
    analogPedalsPreference.write(analog.checked);
    touchSizePreference.write(size.value);
    touchOpacityPreference.write(Number(opacity.value));
    touchActionsPreference.write(actions.checked);
    opacityValue.textContent = `${opacity.value}%`;
    opacity.setAttribute("aria-valuetext", `${opacity.value} percent`);
    onTouch?.(touchOptions());
  };
  const analog = checkbox("analog", analogPedalsPreference.read(), applyTouch);
  const size = select(
    "size",
    TOUCH_SIZES.map((name) => [name, name[0].toUpperCase() + name.slice(1)]),
    touchSizePreference.read(),
    applyTouch,
  );
  const opacityValue = h("output", { class: "muted", for: `${id}-opacity` });
  const opacity = h("input", {
    type: "range",
    id: `${id}-opacity`,
    min: 40,
    max: 100,
    step: 5,
    value: touchOpacityPreference.read(),
    "aria-describedby": `${id}-opacity-help`,
    oninput: applyTouch,
  });
  opacityValue.textContent = `${opacity.value}%`;
  opacity.setAttribute("aria-valuetext", `${opacity.value} percent`);
  const actions = checkbox("actions", touchActionsPreference.read(), applyTouch);
  const tiltStatus = h("p", { class: "binding-status muted", role: "status", "aria-live": "polite" });
  const tiltCheck = checkbox("tilt", tiltPreference.read() && !!tilt, async (ev) => {
    if (!ev.target.checked) {
      tiltPreference.write(false);
      tilt?.enable(false);
      tiltStatus.textContent = "";
      level.disabled = true;
      return;
    }
    // (iOS grants motion data only from a tap, so the change itself asks)
    const answer = tilt ? await requestTilt() : "unavailable";
    if (answer !== "granted") {
      ev.target.checked = false;
      tiltStatus.textContent = t(answer === "denied" ? "tilt.denied" : "tilt.unavailable");
      return;
    }
    tiltPreference.write(true);
    tilt.enable(true);
    level.disabled = false;
    tiltStatus.textContent = "Tilt to steer. Hold the device straight and choose Set level here.";
  });
  const level = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      disabled: !tiltCheck.checked,
      onclick: () => {
        tiltStatus.textContent = tilt?.setLevel() ? t("tilt.level") : t("tilt.unavailable");
      },
    },
    "Set level here",
  );
  // Sound.
  const ambienceValue = h("output", { class: "muted", for: `${id}-ambience` });
  const ambience = h("input", {
    type: "range",
    id: `${id}-ambience`,
    min: 0,
    max: 100,
    step: 1,
    value: ambienceVolumePreference.read(),
    "aria-describedby": `${id}-ambience-help`,
    oninput: (ev) => {
      const value = Number(ev.target.value);
      ambienceVolumePreference.write(value);
      showAmbience(value);
      onAmbienceVolume?.(value / 100);
    },
  });
  const showAmbience = (value) => {
    ambienceValue.textContent = `${value}%`;
    ambience.setAttribute("aria-valuetext", `${value} percent`);
  };
  showAmbience(ambienceVolumePreference.read());
  const sensor = checkbox("sensor", parkingSensorPreference.read(), (ev) =>
    parkingSensorPreference.write(ev.target.checked),
  );
  const autostart = checkbox("autostart", soundAutostartPreference.read(), (ev) =>
    soundAutostartPreference.write(ev.target.checked),
  );
  const soundStatus = h("p", { class: "binding-status muted", role: "status", "aria-live": "polite" });
  const test = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        soundStatus.textContent = testSound?.()
          ? "Playing a chime and an engine rev."
          : "Sound is off. Turn it on with Sound or M first.";
      },
    },
    "Play test sound",
  );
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
      h("label", {}, h("span", { class: "label" }, "gamepad pedals"), pedals),
      h("label", {}, h("span", { class: "label" }, "rumble"), rumble),
      h("label", {}, h("span", { class: "label" }, "camera stick speed"), lookSpeed),
      h("label", { class: "check" }, invert, " Invert camera up and down"),
      h("label", { class: "check" }, vibration, " Vibration on collisions"),
    ),
    h("h3", { class: "settings-section-heading" }, "Gamepad buttons"),
    buttonRows,
    h("div", { class: "binding-footer" }, resetButtons),
    buttonStatus,
    h("h3", { class: "settings-section-heading" }, "Steering wheel"),
    h(
      "div",
      { class: "controls-grid" },
      h("label", {}, h("span", { class: "label" }, "wheel rotation"), rotation),
      h("label", {}, h("span", { class: "label" }, "steering lock"), lock),
    ),
    h("div", { class: "binding-footer" }, learn, forget),
    wheelStatus,
    h("h3", { class: "settings-section-heading" }, "Touch and tilt"),
    h(
      "div",
      { class: "controls-grid" },
      h("label", {}, h("span", { class: "label" }, "touch control size"), size),
      h(
        "label",
        {},
        h("span", { class: "label" }, "touch control opacity"),
        h("span", { class: "range-row" }, opacity, opacityValue),
      ),
      h("label", { class: "check" }, analog, " Analog pedals"),
      h("label", { class: "check" }, actions, " Show action buttons"),
      h("label", { class: "check" }, tiltCheck, " Tilt to steer"),
      h("div", { class: "binding-footer" }, level),
    ),
    tiltStatus,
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
      h(
        "label",
        { class: "wide" },
        h("span", { class: "label" }, "engine and road volume"),
        h("span", { class: "range-row" }, ambience, ambienceValue),
      ),
      h("label", { class: "check" }, chime, " Speeding chime"),
      h("label", { class: "check" }, sensor, " Parking sensor"),
      h("label", { class: "check" }, autostart, " Start sound with the first key or tap"),
      h("div", { class: "binding-footer" }, test),
    ),
    soundStatus,
    help("response", "Fine centre makes small stick movements steer gently; full travel is still full lock."),
    help("range", "How far a finger slides on the touch steering pad for full lock."),
    help("vibration", "Shakes the gamepad, or the phone with touch controls, on a collision or kerb strike."),
    help("alerts", "Horn, indicators, sirens, the reversing beeper and chimes, relative to the sound volume."),
    help("chime", "Plays a chime once when you drive more than 10% over the limit by hand."),
    help("pedals", "Which trigger accelerates. The help and the connection notice follow this."),
    help("rumble", "How strongly the gamepad shakes on collisions, kerb strikes and slides."),
    help("look", "How fast the right stick turns the 360° camera."),
    help("invert", "Pushing the right stick up looks down instead of up."),
    help("rotation", "Your wheel's full turn from lock to lock, as set in its own software."),
    help("lock", "How far you turn the wheel for the car's full steering. Less is quicker."),
    help("size", "Larger pedals and steering pad are easier to hit; compact leaves more of the road visible."),
    help("opacity", "Lower lets more of the road show through the touch controls."),
    help("analog", "The higher your finger on a pedal, the harder it presses."),
    help("actions", "Hides the row of autopilot, indicator, camera and other buttons; the pedals and steering stay."),
    help("tilt", "Steer by tilting the device like a wheel. The touch pedals still set the speed."),
    help("ambience", "The engine, road, wind, rain and city sounds, relative to the sound volume."),
    help("sensor", "Beeps faster as you reverse towards something, with a steady tone when very close."),
    help(
      "autostart",
      "Browsers only start sound after you interact, so this turns it on at your first key press or tap.",
    ),
  );
  return {
    el,
    refreshKeys: keys.refresh,
    vibration: () => vibration.checked,
    speedingChime: () => chime.checked,
    touchRange: () => STEER_RANGES[range.value],
    alertVolume: () => Number(alerts.value) / 100,
    ambienceVolume: () => Number(ambience.value) / 100,
    parkingSensor: () => sensor.checked,
    autostart: () => autostart.checked,
    touchOptions,
    tiltOn: () => tiltCheck.checked,
    padButtons: () => padButtons,
    refreshPad: () => {
      showButtons();
      for (const [button, choice] of buttonSelects)
        choice.setAttribute("aria-label", `Action for ${buttonName(button, padFamily())}`);
    },
  };
}
