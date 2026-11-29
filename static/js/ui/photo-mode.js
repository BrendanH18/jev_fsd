// Photo mode: freeze the world, hide the HUD, frame the car with the free or cinematic camera, adjust
// exposure and grade, and save the rendered frame as a PNG. Only the WebGL canvas is captured, so
// the controls never appear in the photo.

import { h } from "../common.js";
import { formatClock } from "../sim/world-clock.js";
import { preference } from "./preferences.js";

export const LOOK_RANGES = {
  exposure: { min: -2, max: 2, step: 0.1, label: "Exposure", unit: " EV" },
  contrast: { min: -0.3, max: 0.3, step: 0.02, label: "Contrast" },
  saturation: { min: -0.6, max: 0.6, step: 0.02, label: "Saturation" },
  vignette: { min: -0.3, max: 0.6, step: 0.02, label: "Vignette" },
};

// One-press looks. Each sets all four grades; contrast, saturation and vignette need High or Ultra
// graphics (the post-processing pass), exposure works everywhere.
export const LOOK_PRESETS = Object.freeze({
  natural: { label: "Natural", look: { exposure: 0, contrast: 0, saturation: 0, vignette: 0 } },
  vivid: { label: "Vivid", look: { exposure: 0.2, contrast: 0.12, saturation: 0.3, vignette: 0.08 } },
  moody: { label: "Moody", look: { exposure: -0.5, contrast: 0.2, saturation: -0.25, vignette: 0.35 } },
  muted: { label: "Muted", look: { exposure: 0.1, contrast: -0.12, saturation: -0.6, vignette: 0.2 } },
  faded: { label: "Faded", look: { exposure: 0.3, contrast: -0.24, saturation: -0.2, vignette: -0.1 } },
});

// Which preset a look matches, or null for a custom grade.
export function matchPreset(look) {
  for (const [name, preset] of Object.entries(LOOK_PRESETS))
    if (Object.entries(preset.look).every(([key, value]) => Math.abs(clampLook(key, look?.[key]) - value) < 1e-6))
      return name;
  return null;
}

// Composition guides drawn over the frame (only the canvas is captured, so they never show in the
// photo). The crops mark the frame a square or a 4:5 portrait post would keep.
export const GUIDES = Object.freeze({
  none: "No guides",
  thirds: "Rule of thirds",
  phi: "Golden ratio",
  centre: "Centre cross",
  square: "Square crop",
  portrait: "4:5 crop",
});

// The photo field of view: 0 keeps the camera's own, otherwise degrees.
export const FOV_RANGE = Object.freeze({ min: 20, max: 100, step: 1 });
export function clampFov(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(FOV_RANGE.max, Math.max(FOV_RANGE.min, Math.round(v)));
}

export function clampLook(key, value) {
  const range = LOOK_RANGES[key];
  const v = Number(value);
  if (!range || !Number.isFinite(v)) return 0;
  return Math.min(range.max, Math.max(range.min, v));
}

// "jev-kitsilano-vancouver-2026-10-07-1930.png": a readable, sortable, filesystem-safe name.
export function photoFilename(place, date = new Date()) {
  const slug =
    String(place || "drive")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "drive";
  if (!Number.isFinite(date.getTime())) return `jev-${slug}.png`;
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `jev-${slug}-${stamp}.png`;
}

const canCopyImages = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.clipboard?.write === "function" &&
  typeof globalThis.ClipboardItem === "function";

export class PhotoMode {
  constructor({ view, place, getHour, setHour, getWeather, setWeather, onEnter, onExit, orbit, zoom }) {
    Object.assign(this, { view, place, getHour, setHour, getWeather, setWeather, onEnter, onExit, orbit, zoom });
    this.active = false;
    this.session = 0;
    this.inputs = {};
    const sliders = Object.entries(LOOK_RANGES).map(([key, range]) => {
      const output = h("output", { class: "photo-value" }, this.describe(key, 0));
      const input = h("input", {
        type: "range",
        min: range.min,
        max: range.max,
        step: range.step,
        value: 0,
        "aria-label": range.label,
        oninput: (ev) => {
          const value = clampLook(key, ev.target.value);
          this.view.setLook({ [key]: value });
          this.updateLookLabel(key, value);
          this.showPreset();
        },
      });
      this.inputs[key] = { input, output };
      return h("label", { class: "photo-slider" }, h("span", { class: "label" }, range.label), input, output);
    });
    this.timeOutput = h("output", { class: "photo-value" }, "");
    this.timeInput = h("input", {
      type: "range",
      min: 0,
      max: 23.75,
      step: 0.25,
      value: 12,
      "aria-label": "Time of day",
      oninput: (ev) => {
        this.setHour(String(ev.target.value));
        this.updateTimeLabel(Number(ev.target.value));
      },
    });
    this.weather = setWeather
      ? h(
          "select",
          { onchange: (ev) => this.setWeather(ev.target.value) },
          ["dry", "rain", "fog", "snow"].map((name) => h("option", { value: name }, name)),
        )
      : null;
    this.grid = h("div", { class: "photo-grid", "aria-hidden": "true", hidden: true });
    // (an earlier version saved only whether the thirds grid was on)
    const legacyGrid = preference("photo-grid", false);
    this.guidePreference = preference("photo-guide", legacyGrid.read() ? "thirds" : "none", undefined, {
      valid: (value) => Object.hasOwn(GUIDES, value),
    });
    this.guide = h(
      "select",
      {
        "aria-label": "Composition guide",
        onchange: (ev) => this.setGuide(ev.target.value),
      },
      Object.entries(GUIDES).map(([value, label]) => h("option", { value }, label)),
    );
    this.guide.value = this.guidePreference.read();
    this.presetButtons = Object.entries(LOOK_PRESETS).map(([name, preset]) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          "data-photo-preset": name,
          "aria-pressed": "false",
          onclick: () => this.applyPreset(name),
        },
        preset.label,
      ),
    );
    this.fovOutput = h("output", { class: "photo-value" }, "Auto");
    this.fovInput = h("input", {
      type: "range",
      min: 0,
      max: FOV_RANGE.max,
      step: FOV_RANGE.step,
      value: 0,
      "aria-label": "Field of view",
      "aria-valuetext": "Automatic",
      oninput: (ev) => this.setFov(ev.target.value),
    });
    this.cameraButtons = ["orbit", "cinematic", "chase", "hood"].map((mode) =>
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          "data-photo-camera": mode,
          "aria-pressed": "false",
          onclick: () => this.setCamera(mode),
        },
        { orbit: "Free", cinematic: "Cinematic", chase: "Chase", hood: "Hood" }[mode],
      ),
    );
    this.status = h("p", { class: "photo-status", role: "status", "aria-live": "polite" });
    this.panel = h(
      "section",
      {
        id: "photo-panel",
        class: "photo-panel panel",
        tabindex: "-1",
        "aria-label": "Photo mode",
        hidden: true,
        onkeydown: (ev) => {
          if (ev.key === "Escape" && !ev.isComposing) {
            ev.preventDefault();
            ev.stopPropagation();
            this.exit();
          }
        },
      },
      h(
        "div",
        { class: "card-heading" },
        h("span", { class: "label" }, "Photo mode"),
        h(
          "button",
          {
            type: "button",
            class: "chip-button",
            "aria-label": "Hide photo controls",
            onclick: () => this.collapse(true),
          },
          "Hide",
        ),
      ),
      h("div", { class: "photo-cameras", role: "group", "aria-label": "Photo camera" }, ...this.cameraButtons),
      h("div", { class: "photo-presets", role: "group", "aria-label": "Look presets" }, ...this.presetButtons),
      ...sliders,
      h(
        "label",
        { class: "photo-slider" },
        h("span", { class: "label" }, "Field of view"),
        this.fovInput,
        this.fovOutput,
      ),
      h(
        "label",
        { class: "photo-slider" },
        h("span", { class: "label" }, "Time of day"),
        this.timeInput,
        this.timeOutput,
      ),
      this.weather && h("label", { class: "photo-weather" }, "Weather ", this.weather),
      h("label", { class: "photo-weather" }, "Guides ", this.guide),
      (this.hint = h("p", { class: "photo-status" })),
      h(
        "p",
        { class: "photo-status photo-keys" },
        "Keys: Space saves, H hides the panel, G changes the guide, arrows orbit, + and − zoom.",
      ),
      this.status,
      h(
        "div",
        { class: "photo-actions" },
        h("button", { type: "button", class: "chip-button", onclick: () => this.resetLook() }, "Reset look"),
        h(
          "button",
          {
            type: "button",
            class: "chip-button",
            onclick: () => this.resetConditions(),
          },
          "Reset conditions",
        ),
        h("button", { type: "button", class: "toggle", onclick: () => this.exit() }, "Done"),
        (this.copyButton = h(
          "button",
          {
            type: "button",
            class: "chip-button",
            hidden: !canCopyImages(),
            onclick: () => this.copy(),
          },
          "Copy",
        )),
        (this.captureButton = h(
          "button",
          {
            type: "button",
            class: "toggle photo-capture",
            "aria-keyshortcuts": "Space",
            onclick: () => this.capture(),
          },
          "Save photo",
        )),
      ),
    );
    this.reveal = h(
      "button",
      { type: "button", class: "chip-button photo-reveal", hidden: true, onclick: () => this.collapse(false) },
      "Show photo controls",
    );
    document.body.append(this.grid, this.panel, this.reveal);
  }

  describe(key, value) {
    const range = LOOK_RANGES[key];
    const shown = key === "exposure" ? value.toFixed(1) : Math.round(value * 100);
    return `${value > 0 ? "+" : ""}${shown}${range.unit || ""}`;
  }

  toggle() {
    return this.active ? this.exit() : this.enter();
  }

  enter() {
    if (this.active) return;
    this.active = true;
    this.session++;
    this.status.textContent = "";
    this.previousLook = { ...this.view.look };
    this.returnFocus = document.activeElement;
    this.previousCamera = this.view.mode;
    this.previousHour = this.getHour();
    this.previousWeather = this.getWeather?.();
    this.onEnter?.();
    document.body.classList.add("photo-mode");
    this.panel.hidden = false;
    this.collapse(false);
    this.setGuide(this.guide.value);
    this.setFov(0);
    this.syncConditions();
    this.syncLook(this.previousLook);
    this.setCamera(this.previousCamera === "cinematic" ? "cinematic" : "orbit");
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.session++;
    this.view.setLook(this.previousLook);
    this.view.photoFov = 0;
    this.grid.hidden = true;
    this.panel.hidden = true;
    this.reveal.hidden = true;
    document.body.classList.remove("photo-mode");
    this.view.setCamera(this.previousCamera || "chase");
    this.onExit?.();
    const target = this.returnFocus?.getClientRects().length ? this.returnFocus : this.view.renderer.domElement;
    target.focus({ preventScroll: true });
  }

  updateTimeLabel(hour) {
    this.timeOutput.textContent = formatClock(hour);
    this.timeInput.setAttribute("aria-valuetext", this.timeOutput.textContent);
  }

  collapse(hidden) {
    this.panel.hidden = hidden || !this.active;
    this.reveal.hidden = !hidden || !this.active;
    (hidden ? this.reveal : this.panel).focus({ preventScroll: true });
  }

  // Keys photo mode takes while the view (not a control) has focus.
  handleKey(key) {
    if (!this.active) return false;
    const orbitKey = { arrowleft: [-24, 0], arrowright: [24, 0], arrowup: [0, -24], arrowdown: [0, 24] }[key];
    if (key === " ") this.capture();
    else if (key === "h") this.collapse(!this.panel.hidden);
    else if (key === "g") this.cycleGuide();
    else if (orbitKey && this.orbit) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.orbit(...orbitKey);
    } else if ((key === "+" || key === "=" || key === "-" || key === "_") && this.zoom) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.zoom(key === "-" || key === "_" ? 160 : -160);
    } else return false;
    return true;
  }

  setGuide(name) {
    const guide = Object.hasOwn(GUIDES, name) ? name : "none";
    this.guide.value = guide;
    this.guidePreference.write(guide);
    this.grid.className = `photo-grid photo-guide-${guide}`;
    this.grid.hidden = !this.active || guide === "none";
    return guide;
  }

  cycleGuide() {
    const names = Object.keys(GUIDES);
    const guide = this.setGuide(names[(names.indexOf(this.guide.value) + 1) % names.length]);
    this.status.textContent = `Guide: ${GUIDES[guide]}`;
    return guide;
  }

  setFov(value) {
    const fov = clampFov(value);
    this.view.photoFov = fov;
    this.fovInput.value = String(fov);
    this.fovOutput.textContent = fov ? `${fov}°` : "Auto";
    this.fovInput.setAttribute("aria-valuetext", fov ? `${fov} degrees` : "Automatic");
    return fov;
  }

  applyPreset(name) {
    const preset = LOOK_PRESETS[name];
    if (!preset) return;
    const look = this.view.setLook({ ...preset.look });
    this.syncLook(look);
    this.status.textContent = `${preset.label} look${this.view.post ? "" : " (exposure only at this graphics quality)"}`;
  }

  showPreset() {
    const current = matchPreset(this.view.look);
    for (const button of this.presetButtons)
      button.setAttribute("aria-pressed", String(button.dataset.photoPreset === current));
  }

  setCamera(mode) {
    this.view.setCamera(mode);
    for (const button of this.cameraButtons)
      button.setAttribute("aria-pressed", String(button.dataset.photoCamera === mode));
    const hint =
      mode === "orbit"
        ? "Drag to orbit · scroll to zoom"
        : mode === "cinematic"
          ? "The director cuts between shots"
          : "Fixed to the car";
    this.hint.textContent = this.view.post
      ? hint
      : `${hint}. Contrast, saturation and vignette need High or Ultra graphics.`;
    for (const [key, { input }] of Object.entries(this.inputs)) input.disabled = key !== "exposure" && !this.view.post;
  }

  syncConditions() {
    if (this.weather) this.weather.value = this.previousWeather;
    this.timeInput.value = String(Math.round(this.previousHour * 4) / 4);
    this.updateTimeLabel(this.previousHour);
  }

  resetConditions() {
    this.setHour(String(this.previousHour));
    if (this.previousWeather) this.setWeather?.(this.previousWeather);
    this.syncConditions();
  }

  updateLookLabel(key, value) {
    const { input, output } = this.inputs[key];
    const text = this.describe(key, value);
    output.textContent = text;
    input.setAttribute("aria-valuetext", text);
  }

  syncLook(look) {
    for (const [key, { input }] of Object.entries(this.inputs)) {
      const value = clampLook(key, look[key]);
      input.value = String(value);
      this.updateLookLabel(key, value);
    }
    this.showPreset();
  }

  resetLook() {
    const defaults = this.view.setLook({ exposure: 0, contrast: 0, saturation: 0, vignette: 0 });
    this.syncLook(defaults);
  }

  // Render a fresh frame and put it on the clipboard as a PNG (where the browser allows images there).
  copy() {
    const canvas = this.view.renderer.domElement;
    if (!this.active || this.copyButton.disabled || !canCopyImages()) return;
    const session = this.session;
    this.copyButton.disabled = true;
    this.status.textContent = "Copying photo…";
    const done = (message) => {
      this.copyButton.disabled = false;
      if (session === this.session) this.status.textContent = message;
    };
    try {
      this.view.render(0, true);
      const blob = new Promise((resolve, reject) =>
        canvas.toBlob((b) => (b?.size ? resolve(b) : reject(new Error("empty frame"))), "image/png"),
      );
      // (the item takes the pending blob, so Safari keeps the click's permission to write)
      navigator.clipboard
        .write([new ClipboardItem({ "image/png": blob })])
        .then(() => done("Photo copied to the clipboard"))
        .catch(() => done("This browser could not copy the photo. Use Save photo instead."));
    } catch {
      done("This browser could not copy the photo. Use Save photo instead.");
    }
  }

  // Render a fresh frame and read it back in the same task, before the browser clears the buffer.
  capture() {
    const canvas = this.view.renderer.domElement;
    if (!this.active || this.captureButton.disabled) return;
    const session = this.session;
    this.captureButton.disabled = true;
    this.status.textContent = "Saving photo…";
    const failed = () => {
      this.captureButton.disabled = false;
      if (session === this.session) this.status.textContent = "This browser could not save the frame. Try again.";
    };
    try {
      this.view.render(0, true);
      const width = canvas.width;
      const height = canvas.height;
      canvas.toBlob((blob) => {
        if (!blob?.size) return failed();
        this.captureButton.disabled = false;
        if (session !== this.session) return;
        let url;
        let link;
        try {
          url = URL.createObjectURL(blob);
          link = h("a", { href: url, download: photoFilename(this.place) });
          document.body.append(link);
          link.click();
          this.status.textContent = `Saved ${width} × ${height} photo as ${link.download}`;
        } catch {
          failed();
        } finally {
          link?.remove();
          if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }, "image/png");
    } catch {
      failed();
    }
  }
}
