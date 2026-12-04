// Photo mode: freeze the world, hide the HUD, frame the car with the free or cinematic camera, adjust
// exposure and grade, and save the rendered frame as a PNG. Only the WebGL canvas is captured, so
// the controls never appear in the photo.
//
// Saving can wait on a self-timer, render at twice the screen's resolution, crop to the square, 4:5
// or 2.39:1 guide, and stamp the place and time in a corner. The car can be hidden, the time of day
// jumps to dawn, noon, golden hour, dusk or night, the session's last photos stay in a strip to save
// again, and where the browser can share files a Share button sends the photo. The last look is
// remembered for next time.

import { h } from "../common.js";
import { TIME_PRESETS, formatClock } from "../sim/world-clock.js";
import { preference } from "./preferences.js";
import { t } from "./strings.js";
import { clockPreference, formatClockIn } from "./units.js";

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
  cinema: "2.39:1 crop",
});
// The aspect ratios (width / height) of the crop guides.
export const CROPS = Object.freeze({ square: 1, portrait: 4 / 5, cinema: 2.39 });

// The part of a `width` × `height` frame a guide keeps: the largest centred box of its aspect
// ratio, or the whole frame for a guide that is not a crop. Whole pixels.
export function cropRect(width, height, guide) {
  const w = Math.max(1, Math.round(width)),
    hgt = Math.max(1, Math.round(height));
  const ratio = CROPS[guide];
  if (!ratio) return { x: 0, y: 0, width: w, height: hgt };
  let cw = w,
    ch = Math.round(w / ratio);
  if (ch > hgt) {
    ch = hgt;
    cw = Math.round(hgt * ratio);
  }
  return { x: Math.floor((w - cw) / 2), y: Math.floor((hgt - ch) / 2), width: cw, height: ch };
}

// The self-timer's choices (seconds) and the save sizes (times the screen's resolution).
export const TIMERS = Object.freeze([0, 3, 10]);
export const SAVE_SCALES = Object.freeze([1, 2]);
// The largest drawing buffer a 2× save asks for (most GPUs allow 8192 or more).
export const MAX_SAVE_PX = 8192;
export function saveScale(scale, width, height) {
  if (!SAVE_SCALES.includes(scale) || scale === 1) return 1;
  return Math.max(width, height) * scale <= MAX_SAVE_PX ? scale : 1;
}
// The time-of-day jumps.
export const TIME_JUMPS = Object.freeze([
  ["dawn", "Dawn"],
  ["noon", "Noon"],
  ["golden", "Golden hour"],
  ["dusk", "Dusk"],
  ["night", "Night"],
]);
// Keys photo mode takes while the view (not a control) has focus.
export const PHOTO_KEYS = Object.freeze([" ", "h", "g", "[", "]", ",", ".", "r"]);
export const GALLERY_SIZE = 6;
// The caption stamped on a photo: the driver's own words (when given), the place and the local time
// in the chosen clock ("24" or "12", ui/units.js).
export const CAPTION_MAX = 60;
export const stampText = (place, hour, caption = "", clockStyle = "24") =>
  [
    String(caption || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, CAPTION_MAX),
    String(place || "").trim(),
    Number.isFinite(hour) ? (clockStyle === "12" ? formatClockIn(hour, "12") : formatClock(hour)) : "",
  ]
    .filter(Boolean)
    .join(" · ");

// The file types a photo can be saved as. PNG is exact; JPEG and WebP are much smaller.
export const PHOTO_FORMATS = Object.freeze({
  png: { label: "PNG (exact)", type: "image/png", quality: undefined },
  jpeg: { label: "JPEG (smaller)", type: "image/jpeg", quality: 0.92 },
  webp: { label: "WebP (smallest)", type: "image/webp", quality: 0.9 },
});
export const photoFormat = (name) => PHOTO_FORMATS[name] ?? PHOTO_FORMATS.png;

// A border round the saved photo, as a share of its shorter side, and its colour.
export const PHOTO_FRAMES = Object.freeze({
  none: { label: "No border", share: 0, colour: "" },
  white: { label: "White border", share: 0.035, colour: "#ffffff" },
  black: { label: "Black border", share: 0.035, colour: "#000000" },
});
export function frameWidth(width, height, frame) {
  const share = PHOTO_FRAMES[frame]?.share ?? 0;
  return share ? Math.max(2, Math.round(Math.min(width, height) * share)) : 0;
}

// The corners a stamp can sit in.
export const STAMP_CORNERS = Object.freeze({
  "bottom-left": "Bottom left",
  "bottom-right": "Bottom right",
  "top-left": "Top left",
  "top-right": "Top right",
});
// Where the stamp's text is anchored in a `width` × `height` photo: { x, y, align, baseline }.
export function stampAnchor(width, height, size, corner = "bottom-left", inset = 0) {
  const [vertical, horizontal] = (Object.hasOwn(STAMP_CORNERS, corner) ? corner : "bottom-left").split("-");
  const pad = inset + size;
  return {
    x: horizontal === "right" ? width - pad : pad,
    y: vertical === "top" ? inset + size * 0.8 : height - inset - size * 0.8,
    align: horizontal,
    baseline: vertical,
  };
}

// The size a photo will be saved at: the screen's canvas times the save scale, cropped to the guide,
// plus a border. `megapixels` is rounded to a tenth.
export function outputSize(width, height, { scale = 1, guide = "none", crop = false, frame = "none" } = {}) {
  const k = saveScale(scale, width, height);
  const area = cropRect(width * k, height * k, crop ? guide : "none");
  const border = frameWidth(area.width, area.height, frame);
  const w = area.width + border * 2,
    hgt = area.height + border * 2;
  return { width: w, height: hgt, megapixels: Math.round((w * hgt) / 1e5) / 10 };
}

// "1.2 MB" or "840 KB" for a saved file.
export function fileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
}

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
export function photoFilename(place, date = new Date(), extension = "png") {
  const ext = /^[a-z0-9]{2,5}$/.test(extension) ? extension : "png";
  const slug =
    String(place || "drive")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48)
      .replace(/-+$/, "") || "drive";
  if (!Number.isFinite(date.getTime())) return `jev-${slug}.${ext}`;
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `jev-${slug}-${stamp}.${ext}`;
}

const canShareFiles = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.share === "function" &&
  typeof navigator.canShare === "function" &&
  typeof globalThis.File === "function";

const canCopyImages = () =>
  typeof navigator !== "undefined" &&
  typeof navigator.clipboard?.write === "function" &&
  typeof globalThis.ClipboardItem === "function";

export class PhotoMode {
  constructor({
    view,
    place,
    getHour,
    setHour,
    getWeather,
    setWeather,
    onEnter,
    onExit,
    orbit,
    zoom,
    setCarVisible = null,
    onShutter = null,
  }) {
    Object.assign(this, {
      view,
      place,
      getHour,
      setHour,
      getWeather,
      setWeather,
      onEnter,
      onExit,
      orbit,
      zoom,
      setCarVisible,
      onShutter,
    });
    this.lookPreference = preference("photo-look", null, undefined, { valid: () => true });
    this.gallery = [];
    this.timer = null;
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
    const savedOptions = preference("photo-options", {}, undefined, { valid: (v) => v && typeof v === "object" });
    this.optionsPreference = savedOptions;
    const options = savedOptions.read();
    this.timerSelect = h(
      "select",
      { "aria-label": "Self-timer", onchange: () => this.saveOptions() },
      TIMERS.map((s) => h("option", { value: String(s) }, s ? `${s} s timer` : "No timer")),
    );
    this.timerSelect.value = String(TIMERS.includes(options.timer) ? options.timer : 0);
    this.scaleSelect = h(
      "select",
      { "aria-label": "Photo size", onchange: () => this.saveOptions() },
      SAVE_SCALES.map((s) => h("option", { value: String(s) }, s === 1 ? "Screen size" : `${s}× size`)),
    );
    this.scaleSelect.value = String(SAVE_SCALES.includes(options.scale) ? options.scale : 1);
    this.cropCheck = h("input", { type: "checkbox", checked: !!options.crop, onchange: () => this.saveOptions() });
    this.stampCheck = h("input", { type: "checkbox", checked: !!options.stamp, onchange: () => this.saveOptions() });
    const choice = (label, table, value) => {
      const select = h(
        "select",
        { "aria-label": label, onchange: () => this.saveOptions() },
        Object.entries(table).map(([name, item]) => h("option", { value: name }, item.label ?? item)),
      );
      select.value = Object.hasOwn(table, value) ? value : Object.keys(table)[0];
      return select;
    };
    this.formatSelect = choice("File type", PHOTO_FORMATS, options.format);
    this.frameSelect = choice("Border", PHOTO_FRAMES, options.frame);
    this.cornerSelect = choice("Stamp corner", STAMP_CORNERS, options.corner);
    this.captionInput = h("input", {
      type: "text",
      class: "photo-caption",
      maxlength: String(CAPTION_MAX),
      placeholder: "Caption for the stamp",
      "aria-label": "Caption for the stamp",
      value: typeof options.caption === "string" ? options.caption.slice(0, CAPTION_MAX) : "",
      "data-local-keys": "",
      oninput: () => this.saveOptions(),
    });
    this.sizeNote = h("p", { class: "photo-status photo-size" });
    this.clearGallery = h(
      "button",
      { type: "button", class: "chip-button", hidden: true, onclick: () => this.emptyGallery() },
      "Clear photos",
    );
    this.clockStyle = clockPreference().read();
    this.carCheck = h("input", {
      type: "checkbox",
      checked: true,
      onchange: (ev) => this.showCar(ev.target.checked),
    });
    this.timeButtons = TIME_JUMPS.map(([name, label]) =>
      h(
        "button",
        { type: "button", class: "chip-button", "data-photo-time": name, onclick: () => this.jumpTime(name) },
        label,
      ),
    );
    this.galleryEl = h("div", {
      class: "photo-gallery",
      role: "list",
      "aria-label": "Photos this session",
      hidden: true,
    });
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
      h("div", { class: "photo-times", role: "group", "aria-label": "Time of day" }, ...this.timeButtons),
      this.weather && h("label", { class: "photo-weather" }, "Weather ", this.weather),
      h("label", { class: "photo-weather" }, "Guides ", this.guide),
      h(
        "div",
        { class: "photo-options", role: "group", "aria-label": "Saving" },
        this.timerSelect,
        this.scaleSelect,
        h("label", { class: "check" }, this.cropCheck, " Crop to guide"),
        h("label", { class: "check" }, this.stampCheck, " Stamp place and time"),
        h("label", { class: "check" }, this.carCheck, " Show the car"),
        this.formatSelect,
        this.frameSelect,
        this.cornerSelect,
        this.captionInput,
      ),
      this.sizeNote,
      (this.hint = h("p", { class: "photo-status" })),
      h(
        "p",
        { class: "photo-status photo-keys" },
        "Keys: Space saves, H hides the panel, G changes the guide, [ and ] change the look, comma and full stop change the time, R resets the look, arrows orbit, + and − zoom.",
      ),
      this.status,
      this.galleryEl,
      this.clearGallery,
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
        (this.shareButton = h(
          "button",
          { type: "button", class: "chip-button", hidden: !canShareFiles(), onclick: () => this.share() },
          "Share",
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
    // (the stamp's time reads in the clock chosen in Settings, which may have changed since)
    this.clockStyle = clockPreference().read();
    document.body.classList.add("photo-mode");
    this.panel.hidden = false;
    this.collapse(false);
    this.setGuide(this.guide.value);
    this.setFov(0);
    this.syncConditions();
    // (the look from the last photo session, if one was kept)
    const remembered = this.lookPreference.read();
    const look =
      remembered && typeof remembered === "object"
        ? this.view.setLook(
            Object.fromEntries(Object.keys(LOOK_RANGES).map((key) => [key, clampLook(key, remembered[key])])),
          )
        : this.previousLook;
    this.syncLook(look);
    this.carCheck.checked = true;
    this.setCamera(this.previousCamera === "cinematic" ? "cinematic" : "orbit");
  }

  exit() {
    if (!this.active) return;
    this.active = false;
    this.session++;
    this.cancelTimer(false);
    this.lookPreference.write({ ...this.view.look });
    if (!this.carCheck.checked) this.showCar(true);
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
    else if (key === "[" || key === "]") this.cyclePreset(key === "]" ? 1 : -1);
    else if (key === "," || key === ".") this.stepTime(key === "." ? 0.25 : -0.25);
    else if (key === "r") {
      this.resetLook();
      this.status.textContent = "Look reset";
    } else if (orbitKey && this.orbit) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.orbit(...orbitKey);
    } else if ((key === "+" || key === "=" || key === "-" || key === "_") && this.zoom) {
      if (this.view.mode !== "orbit") this.setCamera("orbit");
      this.zoom(key === "-" || key === "_" ? 160 : -160);
    } else return false;
    return true;
  }

  saveOptions() {
    this.optionsPreference.write({
      timer: Number(this.timerSelect.value),
      scale: Number(this.scaleSelect.value),
      crop: this.cropCheck.checked,
      stamp: this.stampCheck.checked,
      format: this.formatSelect.value,
      frame: this.frameSelect.value,
      corner: this.cornerSelect.value,
      caption: this.captionInput.value.slice(0, CAPTION_MAX),
    });
    this.showSize();
  }

  // "Saves 3840 × 2160 px · 8.3 MP" under the saving options, for the choices as they stand.
  showSize() {
    const canvas = this.view?.renderer?.domElement;
    if (!canvas || !this.sizeNote) return null;
    const size = outputSize(canvas.width, canvas.height, {
      scale: Number(this.scaleSelect.value),
      guide: this.guide.value,
      crop: this.cropCheck.checked,
      frame: this.frameSelect.value,
    });
    this.sizeNote.textContent = `Saves ${size.width} × ${size.height} px · ${size.megapixels} MP`;
    return size;
  }

  // Lets go of every photo in the session strip.
  emptyGallery() {
    for (const item of this.gallery.splice(0)) URL.revokeObjectURL(item.url);
    this.renderGallery();
    this.status.textContent = "Photos cleared";
  }

  // Lets go of one photo in the strip.
  removePhoto(url) {
    const index = this.gallery.findIndex((item) => item.url === url);
    if (index < 0) return false;
    URL.revokeObjectURL(this.gallery.splice(index, 1)[0].url);
    this.renderGallery();
    return true;
  }

  // The next or previous look preset after the current one (from Natural when the grade is custom).
  cyclePreset(delta) {
    const names = Object.keys(LOOK_PRESETS);
    const current = names.indexOf(matchPreset(this.view.look));
    const next = names[(((current < 0 ? 0 : current + delta) % names.length) + names.length) % names.length];
    this.applyPreset(next);
    return next;
  }

  // Move the time of day by `hours`, wrapping round midnight, in the slider's quarter-hour steps.
  stepTime(hours) {
    const now = Number(this.timeInput.value);
    const next = (((Math.round((now + hours) * 4) / 4) % 24) + 24) % 24;
    const value = Math.min(23.75, next);
    this.timeInput.value = String(value);
    this.setHour(String(value));
    this.updateTimeLabel(value);
    this.status.textContent = `Time ${formatClock(value)}`;
    return value;
  }

  jumpTime(name) {
    const hour = TIME_PRESETS[name];
    if (!Number.isFinite(hour)) return;
    this.setHour(name);
    this.timeInput.value = String(Math.round(hour * 4) / 4);
    this.updateTimeLabel(hour);
  }

  showCar(on) {
    this.carCheck.checked = !!on;
    this.setCarVisible?.(!!on);
    if (this.active) this.status.textContent = t(on ? "photo.carShown" : "photo.carHidden");
  }

  cancelTimer(say = true) {
    if (!this.timer) return false;
    clearTimeout(this.timer.handle);
    this.timer = null;
    this.captureButton.textContent = "Save photo";
    if (say) this.status.textContent = t("photo.timerCancelled");
    return true;
  }

  setGuide(name) {
    const guide = Object.hasOwn(GUIDES, name) ? name : "none";
    this.guide.value = guide;
    this.guidePreference.write(guide);
    this.grid.className = `photo-grid photo-guide-${guide}`;
    this.grid.hidden = !this.active || guide === "none";
    this.showSize();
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
    if (!this.active || this.copyButton.disabled || !canCopyImages()) return;
    const session = this.session;
    this.copyButton.disabled = true;
    this.status.textContent = "Copying photo…";
    const done = (message) => {
      this.copyButton.disabled = false;
      if (session === this.session) this.status.textContent = message;
    };
    try {
      const { source } = this.compose();
      const blob = new Promise((resolve, reject) =>
        source.toBlob((b) => (b?.size ? resolve(b) : reject(new Error("empty frame"))), "image/png"),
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

  // Render a fresh frame at the save size and draw it, cropped and stamped as chosen, into a canvas
  // in the same task (before the browser clears the WebGL buffer). Returns the canvas to read.
  compose() {
    const renderer = this.view.renderer;
    const canvas = renderer.domElement;
    const ratio = renderer.getPixelRatio?.() ?? 1;
    const scale = saveScale(Number(this.scaleSelect.value), canvas.width, canvas.height);
    const crop = this.cropCheck.checked && Object.hasOwn(CROPS, this.guide.value);
    const stamp = this.stampCheck.checked;
    const frame = this.frameSelect.value;
    if (scale !== 1) {
      renderer.setPixelRatio(ratio * scale);
      this.view.resize?.();
    }
    try {
      this.view.render(0, true);
      const border = frameWidth(canvas.width, canvas.height, frame);
      if (!crop && !stamp && !border)
        return { source: canvas, width: canvas.width, height: canvas.height, scaled: scale !== 1 };
      const area = cropRect(canvas.width, canvas.height, crop ? this.guide.value : "none");
      const edge = frameWidth(area.width, area.height, frame);
      const out = document.createElement("canvas");
      out.width = area.width + edge * 2;
      out.height = area.height + edge * 2;
      const g = out.getContext("2d");
      if (edge) {
        g.fillStyle = PHOTO_FRAMES[frame].colour;
        g.fillRect(0, 0, out.width, out.height);
      }
      g.drawImage(canvas, area.x, area.y, area.width, area.height, edge, edge, area.width, area.height);
      if (stamp) {
        const text = stampText(this.place, Number(this.timeInput.value), this.captionInput.value, this.clockStyle);
        const size = Math.max(12, Math.round(area.height * 0.028));
        const at = stampAnchor(out.width, out.height, size, this.cornerSelect.value, edge);
        g.font = `600 ${size}px system-ui, sans-serif`;
        g.textBaseline = at.baseline;
        g.textAlign = at.align;
        g.shadowColor = "rgba(0, 0, 0, 0.75)";
        g.shadowBlur = size * 0.4;
        g.fillStyle = "rgba(255, 255, 255, 0.92)";
        g.fillText(text, at.x, at.y);
      }
      return { source: out, width: out.width, height: out.height, scaled: scale !== 1 };
    } finally {
      if (scale !== 1) {
        renderer.setPixelRatio(ratio);
        this.view.resize?.();
      }
    }
  }

  // Save, after the self-timer when one is set; pressing Save again during the countdown cancels.
  capture() {
    if (!this.active || this.captureButton.disabled) return;
    if (this.timer) return this.cancelTimer();
    const seconds = Number(this.timerSelect.value);
    if (!(seconds > 0)) return this.captureNow();
    const session = this.session;
    let left = seconds;
    const tickDown = () => {
      if (session !== this.session || !this.timer) return;
      if (left <= 0) {
        this.timer = null;
        this.captureButton.textContent = "Save photo";
        return this.captureNow();
      }
      this.status.textContent = t("photo.timer", { count: left });
      left--;
      this.timer.handle = setTimeout(tickDown, 1000);
    };
    this.timer = { handle: null };
    this.captureButton.textContent = "Cancel timer";
    tickDown();
  }

  // Keep the photo in the session strip (the newest first; the oldest is let go past GALLERY_SIZE).
  addToGallery(blob, name) {
    let url;
    try {
      url = URL.createObjectURL(blob);
    } catch {
      return null;
    }
    this.gallery.unshift({ url, name });
    for (const old of this.gallery.splice(GALLERY_SIZE)) URL.revokeObjectURL(old.url);
    this.renderGallery();
    return url;
  }

  // The strip of thumbnails: each saves its photo again, and its × lets the photo go.
  renderGallery() {
    this.galleryEl.hidden = !this.gallery.length;
    this.clearGallery.hidden = !this.gallery.length;
    this.galleryEl.replaceChildren(
      ...this.gallery.map((item, i) =>
        h(
          "span",
          { role: "listitem", class: "photo-thumb-item" },
          h(
            "a",
            { class: "photo-thumb", href: item.url, download: item.name, title: `Save ${item.name} again` },
            h("img", { src: item.url, alt: `Photo ${this.gallery.length - i}: ${item.name}` }),
          ),
          h(
            "button",
            {
              type: "button",
              class: "photo-thumb-remove",
              "aria-label": `Remove photo ${this.gallery.length - i}`,
              onclick: () => this.removePhoto(item.url),
            },
            "×",
          ),
        ),
      ),
    );
  }

  captureNow() {
    if (!this.active || this.captureButton.disabled) return;
    const session = this.session;
    this.captureButton.disabled = true;
    this.status.textContent = "Saving photo…";
    const failed = () => {
      this.captureButton.disabled = false;
      if (session === this.session) this.status.textContent = "This browser could not save the frame. Try again.";
    };
    try {
      const { source, width, height } = this.compose();
      const format = photoFormat(this.formatSelect.value);
      this.onShutter?.();
      source.toBlob(
        (blob) => {
          if (!blob?.size) return failed();
          this.captureButton.disabled = false;
          if (session !== this.session) return;
          let link;
          try {
            // (a browser that cannot write the chosen type hands back a PNG: name the file for what it is)
            const made = Object.entries(PHOTO_FORMATS).find(([, f]) => f.type === blob.type)?.[0] ?? "png";
            const name = photoFilename(this.place, new Date(), made === "jpeg" ? "jpg" : made);
            const url = this.addToGallery(blob, name);
            if (!url) return failed();
            link = h("a", { href: url, download: name });
            document.body.append(link);
            link.click();
            this.status.textContent = `Saved ${width} × ${height} photo (${fileSize(blob.size)}) as ${link.download}`;
          } catch {
            failed();
          } finally {
            link?.remove();
          }
        },
        format.type,
        format.quality,
      );
    } catch {
      failed();
    }
  }

  // Share the frame through the system's share sheet (where the browser can share files).
  share() {
    if (!this.active || this.shareButton.disabled || !canShareFiles()) return;
    const session = this.session;
    this.shareButton.disabled = true;
    const done = (message) => {
      this.shareButton.disabled = false;
      if (session === this.session && message) this.status.textContent = message;
    };
    try {
      const { source } = this.compose();
      source.toBlob((blob) => {
        if (!blob?.size) return done(t("photo.shareFailed"));
        const file = new File([blob], photoFilename(this.place), { type: "image/png" });
        if (!navigator.canShare({ files: [file] })) return done(t("photo.shareFailed"));
        navigator
          .share({ files: [file], title: stampText(this.place, Number(this.timeInput.value)) })
          .then(() => done(t("photo.shared")))
          .catch((err) => done(err?.name === "AbortError" ? "" : t("photo.shareFailed")));
      }, "image/png");
    } catch {
      done(t("photo.shareFailed"));
    }
  }
}
