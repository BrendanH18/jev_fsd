// The HUD's look, chosen in Settings > Controls > Display: its size, whether panels are see-through and
// its theme (dark, light, or the system's). The choices are remembered display preferences and live as
// data attributes on <html> for hud.css. Pure parts are checked under Node
// (scripts/test_k2_hud-ui_look.mjs).

import { preference } from "./preferences.js";

export const HUD_SCALES = Object.freeze(["compact", "standard", "large"]);
export const HUD_SURFACES = Object.freeze(["glass", "solid"]);
export const HUD_THEMES = Object.freeze(["dark", "light", "system", "daylight"]);
export const LOOK_DEFAULTS = Object.freeze({ scale: "standard", surface: "glass", theme: "dark" });
// (the browser toolbar colour for each resolved theme: app.css's and hud.css's --bg)
export const THEME_COLOURS = Object.freeze({ dark: "#0b0e13", light: "#eef2f7" });

// "daylight" follows the world's clock: light panels by day, dark from dusk to dawn.
export function resolveTheme(choice, prefersLight = false, daylight = false) {
  if (choice === "light" || choice === "dark") return choice;
  if (choice === "daylight") return daylight ? "light" : "dark";
  return choice === "system" && prefersLight ? "light" : "dark";
}

// Whether the world's hour (0 to 24) is by day: from 07:00 to before 19:00.
export const isDaylight = (hour) => Number.isFinite(hour) && hour >= 7 && hour < 19;

export function lookAttributes({ scale, surface, theme }, prefersLight = false, daylight = false) {
  return {
    "data-hud-scale": HUD_SCALES.includes(scale) ? scale : LOOK_DEFAULTS.scale,
    "data-hud-surface": HUD_SURFACES.includes(surface) ? surface : LOOK_DEFAULTS.surface,
    "data-hud-theme": resolveTheme(theme, prefersLight, daylight),
  };
}

const VALID = { scale: HUD_SCALES, surface: HUD_SURFACES, theme: HUD_THEMES };
const lightQuery = (matchMedia) =>
  (matchMedia ?? globalThis.matchMedia)?.call?.(globalThis, "(prefers-color-scheme: light)") ?? null;
const lookPreferences = (storage) =>
  Object.fromEntries(
    Object.keys(VALID).map((name) => [
      name,
      preference(`hud-${name}`, LOOK_DEFAULTS[name], storage, { valid: (v) => VALID[name].includes(v) }),
    ]),
  );

// Sets the look's attributes on `root` and the page's theme-color and color-scheme to match.
function applyLook(root, look, prefersLight, daylight = false) {
  const attributes = lookAttributes(look, prefersLight, daylight);
  for (const [name, value] of Object.entries(attributes))
    if (root.getAttribute(name) !== value) root.setAttribute(name, value);
  const colour = THEME_COLOURS[attributes["data-hud-theme"]];
  const meta = root.ownerDocument?.querySelector?.('meta[name="theme-color"]');
  if (meta && meta.getAttribute("content") !== colour) meta.setAttribute("content", colour);
  const scheme = root.ownerDocument?.querySelector?.('meta[name="color-scheme"]');
  if (scheme && scheme.getAttribute("content") !== attributes["data-hud-theme"])
    scheme.setAttribute("content", attributes["data-hud-theme"]);
  return attributes;
}

// The remembered look applied once, without binding anything: start.js calls it before the app loads,
// so the loading page and the first HUD frame already wear the chosen theme and size (no dark flash
// before a light HUD). Returns the attributes it set, or null without a root.
export function applyStoredLook({ storage, root = globalThis.document?.documentElement, matchMedia } = {}) {
  if (!root) return null;
  const prefs = lookPreferences(storage);
  const look = Object.fromEntries(Object.entries(prefs).map(([name, pref]) => [name, pref.read()]));
  return applyLook(root, look, !!lightQuery(matchMedia)?.matches);
}

// Binds the three selects to their preferences and applies them to `root` (document.documentElement).
// Returns { reset, get } for Reset HUD layout and the tests.
export function bindHudLook({ selects = {}, storage, root = globalThis.document?.documentElement, matchMedia } = {}) {
  const valid = VALID;
  const prefs = lookPreferences(storage);
  const look = Object.fromEntries(Object.entries(prefs).map(([name, pref]) => [name, pref.read()]));
  const media = lightQuery(matchMedia);
  let daylight = false;
  const apply = () => {
    if (!root) return;
    applyLook(root, look, !!media?.matches, daylight);
    for (const [name, select] of Object.entries(selects))
      if (select && select.value !== look[name]) select.value = look[name];
  };
  for (const [name, select] of Object.entries(selects)) {
    select?.addEventListener("change", () => {
      if (!valid[name].includes(select.value)) return;
      look[name] = select.value;
      prefs[name].write(select.value);
      apply();
    });
  }
  media?.addEventListener?.("change", () => look.theme === "system" && apply());
  apply();
  return {
    get: () => ({ ...look }),
    // The world's hour, for the theme that follows its daylight; returns whether the look changed.
    setHour(hour) {
      const day = isDaylight(hour);
      if (day === daylight) return false;
      daylight = day;
      if (look.theme !== "daylight") return false;
      apply();
      return true;
    },
    reset() {
      for (const [name, pref] of Object.entries(prefs)) {
        pref.reset();
        look[name] = LOOK_DEFAULTS[name];
      }
      apply();
    },
  };
}
