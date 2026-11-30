// The Accessibility section of Settings: text size, contrast, a colour-blind-safe palette, motion,
// text spacing, sound captions, spoken guidance, mono sound and two driving assists (a sticky
// accelerator and smooth keyboard steering). Every choice is a display or input preference
// (ui/preferences.js) applied as a class or custom property on <body>; none changes the simulation.

import { h } from "../common.js";
import { preference } from "./preferences.js";

export const TEXT_SIZES = Object.freeze([100, 115, 130, 150]);
export const MOTION_CHOICES = Object.freeze(["system", "reduce", "full"]);
export const PALETTES = Object.freeze(["standard", "cvd"]);
// Smooth keyboard steering: seconds from centre to full lock (0: off, keys steer at once).
export const STEER_RAMPS = Object.freeze({ off: 0, short: 0.25, long: 0.5 });

const choice = (name, fallback, list) => preference(name, fallback, undefined, { valid: (v) => list.includes(v) });
export const a11yPreferences = Object.freeze({
  textSize: preference("text-size", 100, undefined, { valid: (v) => TEXT_SIZES.includes(v) }),
  contrast: preference("high-contrast", false),
  palette: choice("palette", "standard", PALETTES),
  motion: choice("ui-motion", "system", MOTION_CHOICES),
  spacing: preference("text-spacing", false),
  captions: preference("sound-captions", false),
  guidance: preference("spoken-guidance", false),
  mono: preference("mono-sound", false),
  sticky: preference("sticky-accelerator", false),
  steerRamp: choice("keyboard-steer-ramp", "off", Object.keys(STEER_RAMPS)),
});

// The <body> classes and custom properties for a set of display choices. `systemReduced` is the
// operating system's reduced-motion preference.
export function displayState(
  { textSize = 100, contrast = false, palette = "standard", motion = "system", spacing = false } = {},
  systemReduced = false,
) {
  const scale = TEXT_SIZES.includes(textSize) ? textSize / 100 : 1;
  return {
    classes: {
      "ui-scaled": scale !== 1,
      "high-contrast": !!contrast,
      "cvd-palette": palette === "cvd",
      "reduce-motion": motion === "reduce" || (motion === "system" && !!systemReduced),
      "full-motion": motion === "full",
      "text-spacing": !!spacing,
    },
    scale,
  };
}

export function applyDisplay(state, body = document.body) {
  for (const [name, on] of Object.entries(state.classes)) body.classList.toggle(name, on);
  body.style.setProperty("--ui-scale", String(state.scale));
}

let count = 0;

// Build the section. `onChange(name, value)` hears every change after it is saved and applied.
export function accessibilitySettings({ onChange = () => {}, systemMotion = null, body = document.body } = {}) {
  const id = `a11y-${++count}`;
  const prefs = a11yPreferences;
  const values = Object.fromEntries(Object.entries(prefs).map(([name, p]) => [name, p.read()]));
  const reducedSystem = () => !!systemMotion?.matches;
  const apply = () => applyDisplay(displayState(values, reducedSystem()), body);
  const set = (name, value) => {
    values[name] = value;
    prefs[name].write(value);
    apply();
    onChange(name, value);
  };
  const help = (suffix, text) => h("span", { id: `${id}-${suffix}-help`, hidden: true }, text);
  const select = (name, options, suffix, parse = (v) => v) => {
    const el = h(
      "select",
      {
        id: `${id}-${suffix}`,
        "aria-describedby": `${id}-${suffix}-help`,
        onchange: (ev) => set(name, parse(ev.target.value)),
      },
      options.map(([value, label]) => h("option", { value: String(value) }, label)),
    );
    el.value = String(values[name]);
    return el;
  };
  const check = (name, suffix, label) => {
    const el = h("input", {
      type: "checkbox",
      id: `${id}-${suffix}`,
      checked: values[name],
      "aria-describedby": `${id}-${suffix}-help`,
      onchange: (ev) => set(name, ev.target.checked),
    });
    return h("label", { class: "check" }, el, ` ${label}`);
  };
  const el = h(
    "details",
    { class: "controls-settings a11y-settings wide" },
    h("summary", {}, "Accessibility"),
    h("h3", { class: "settings-section-heading" }, "Display"),
    h(
      "div",
      { class: "controls-grid" },
      h(
        "label",
        {},
        h("span", { class: "label" }, "text size"),
        select(
          "textSize",
          TEXT_SIZES.map((v) => [v, `${v}%`]),
          "text",
          Number,
        ),
      ),
      h(
        "label",
        {},
        h("span", { class: "label" }, "interface motion"),
        select(
          "motion",
          [
            ["system", "Follow the system"],
            ["reduce", "Reduced"],
            ["full", "Full"],
          ],
          "motion",
        ),
      ),
      h(
        "label",
        {},
        h("span", { class: "label" }, "status colours"),
        select(
          "palette",
          [
            ["standard", "Standard"],
            ["cvd", "Colour-blind safe"],
          ],
          "palette",
        ),
      ),
      check("contrast", "contrast", "High contrast"),
      check("spacing", "spacing", "Wider text spacing"),
    ),
    h("h3", { class: "settings-section-heading" }, "Sound and speech"),
    h(
      "div",
      { class: "controls-grid" },
      check("captions", "captions", "Sound captions"),
      check("guidance", "guidance", "Spoken guidance"),
      check("mono", "mono", "Mono sound"),
    ),
    h("h3", { class: "settings-section-heading" }, "Driving assists"),
    h(
      "div",
      { class: "controls-grid" },
      check("sticky", "sticky", "Sticky accelerator"),
      h(
        "label",
        {},
        h("span", { class: "label" }, "keyboard steering"),
        select(
          "steerRamp",
          [
            ["off", "Instant"],
            ["short", "Smooth"],
            ["long", "Very smooth"],
          ],
          "ramp",
        ),
      ),
    ),
    help("text", "Enlarges the driving panels, settings, help, captions and photo controls."),
    help(
      "motion",
      "Reduced turns off interface animations and the collision flash, and camera motion unless you set it.",
    ),
    help("palette", "Uses blue, orange and yellow for good, bad and caution, with shapes on notices."),
    help("contrast", "Solid panels, brighter secondary text, stronger borders and thicker focus rings."),
    help("spacing", "More space between letters, words and lines."),
    help("captions", "Shows a caption for each sound, even with sound off."),
    help("guidance", "Screen readers announce turns, speed limits, autopilot changes and the indicators."),
    help("mono", "Plays both channels in each ear."),
    help("sticky", "Tap an accelerator key once to hold it; tap it again or brake to let go."),
    help("ramp", "Steering keys turn the wheel gradually instead of at once."),
  );
  apply();
  systemMotion?.addEventListener?.("change", apply);
  return {
    el,
    values,
    reducedMotion: () => displayState(values, reducedSystem()).classes["reduce-motion"],
    steerRamp: () => STEER_RAMPS[values.steerRamp] ?? 0,
  };
}
