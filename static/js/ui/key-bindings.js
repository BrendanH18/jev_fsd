// Remappable driving keys. Each driving control has a primary key and an optional second key; the
// defaults are WASD with the arrow keys and Space. Keys are stored as the lowercase `KeyboardEvent.key`
// the user's layout reports (ui/input.js honours the layout the same way), and every binding is
// validated on load, so a corrupt or hand-edited preference falls back to the defaults.

import { h } from "../common.js";
import { preference } from "./preferences.js";

export const DRIVE_ACTIONS = Object.freeze(["throttle", "brake", "left", "right", "hardBrake"]);
export const ACTION_LABELS = Object.freeze({
  throttle: "Accelerate",
  brake: "Brake and reverse",
  left: "Steer left",
  right: "Steer right",
  hardBrake: "Brake hard",
});
export const DEFAULT_BINDINGS = Object.freeze({
  throttle: Object.freeze(["w", "arrowup"]),
  brake: Object.freeze(["s", "arrowdown"]),
  left: Object.freeze(["a", "arrowleft"]),
  right: Object.freeze(["d", "arrowright"]),
  hardBrake: Object.freeze([" "]),
});
// Ready-made tables: the standard keys, the arrows alone (W A S D left free), and the number pad for
// driving with one hand on the right of the keyboard (8 4 5 6 with Num Lock on, 0 or Space to
// brake hard).
export const BINDING_PRESETS = Object.freeze({
  standard: Object.freeze({ label: "WASD and arrows", bindings: DEFAULT_BINDINGS }),
  arrows: Object.freeze({
    label: "Arrows only",
    bindings: Object.freeze({
      throttle: Object.freeze(["arrowup"]),
      brake: Object.freeze(["arrowdown"]),
      left: Object.freeze(["arrowleft"]),
      right: Object.freeze(["arrowright"]),
      hardBrake: Object.freeze([" "]),
    }),
  }),
  numpad: Object.freeze({
    label: "Number pad (one hand)",
    bindings: Object.freeze({
      throttle: Object.freeze(["8", "arrowup"]),
      brake: Object.freeze(["5", "arrowdown"]),
      left: Object.freeze(["4", "arrowleft"]),
      right: Object.freeze(["6", "arrowright"]),
      hardBrake: Object.freeze(["0", " "]),
    }),
  }),
});
// The preset a table matches, or null for a custom one.
export function matchBindingPreset(bindings) {
  for (const [name, preset] of Object.entries(BINDING_PRESETS))
    if (sameBindings(bindings, preset.bindings)) return name;
  return null;
}

// Keys a driving control may use besides single printable characters. Escape, Tab, Enter, the
// help keys and the function keys keep their meaning, so they can never be bound.
const NAMED_KEYS = new Set([
  " ",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "pageup",
  "pagedown",
  "insert",
  "delete",
]);
const RESERVED_CHARACTERS = new Set(["?", "/"]);
const NAMES = {
  " ": "Space",
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  home: "Home",
  end: "End",
  pageup: "Page Up",
  pagedown: "Page Down",
  insert: "Insert",
  delete: "Delete",
};
const SPOKEN = { "↑": "Up arrow", "↓": "Down arrow", "←": "Left arrow", "→": "Right arrow" };

// The lowercase key a binding stores, or null for a key no driving control may use.
export function normalizeKey(key) {
  if (typeof key !== "string" || !key) return null;
  const lower = key.toLowerCase();
  if (NAMED_KEYS.has(lower)) return lower;
  if ([...lower].length !== 1 || RESERVED_CHARACTERS.has(lower) || /\s/.test(lower)) return null;
  return lower;
}

export function keyLabel(key) {
  if (typeof key !== "string" || !key) return "None";
  return NAMES[key] ?? key.toUpperCase();
}

export const spokenKey = (key) => SPOKEN[keyLabel(key)] ?? keyLabel(key);

export function copyBindings(bindings = DEFAULT_BINDINGS) {
  return Object.fromEntries(DRIVE_ACTIONS.map((action) => [action, [...(bindings[action] || [])]]));
}

// Check a stored binding table. The result always has every action with one or two distinct, legal
// keys, no key on two actions and none that a one-key shortcut uses; anything else is an error and
// the defaults are returned instead.
export function validateBindings(raw, shortcutKeys = []) {
  const reserved = new Set(shortcutKeys);
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return { bindings: copyBindings(), errors: ["not a table"] };
  const seen = new Map();
  const bindings = {};
  for (const action of DRIVE_ACTIONS) {
    const keys = raw[action];
    if (!Array.isArray(keys) || keys.length < 1 || keys.length > 2) {
      errors.push(`${action}: needs one or two keys`);
      continue;
    }
    const list = [];
    for (const key of keys) {
      const normal = normalizeKey(key);
      if (normal !== key) errors.push(`${action}: ${JSON.stringify(key)} cannot be bound`);
      else if (reserved.has(key)) errors.push(`${action}: ${keyLabel(key)} is a shortcut`);
      else if (seen.has(key)) errors.push(`${action}: ${keyLabel(key)} is already ${seen.get(key)}`);
      else {
        seen.set(key, action);
        list.push(key);
      }
    }
    bindings[action] = list;
  }
  for (const extra of Object.keys(raw)) if (!DRIVE_ACTIONS.includes(extra)) errors.push(`unknown control ${extra}`);
  return errors.length ? { bindings: copyBindings(), errors } : { bindings, errors };
}

// Why `key` cannot go in `slot` of `action`, or null when it can.
export function bindingConflict(bindings, action, slot, key, shortcutKeys = []) {
  const normal = normalizeKey(key);
  if (!normal) return { kind: "reserved", message: `${keyLabel(key)} cannot be used for driving.` };
  if (shortcutKeys.includes(normal))
    return {
      kind: "shortcut",
      message: `${keyLabel(normal)} is already a shortcut. Choose another key.`,
    };
  for (const other of DRIVE_ACTIONS) {
    const index = bindings[other]?.indexOf(normal) ?? -1;
    if (index < 0 || (other === action && index === slot)) continue;
    return {
      kind: "drive",
      action: other,
      message: `${keyLabel(normal)} already ${other === action ? "is the other key for" : "drives"} ${ACTION_LABELS[other].toLowerCase()}.`,
    };
  }
  return null;
}

// A new table with `key` in `slot` (0 or 1) of `action`, or `{ error }`. A null key clears the
// second slot; the first slot can never be empty.
// With `swap`, a key that already drives another control trades places with this slot's key (when
// that would leave a first key empty, the change is refused).
export function rebind(bindings, action, slot, key, shortcutKeys = [], { swap = false } = {}) {
  if (!DRIVE_ACTIONS.includes(action) || (slot !== 0 && slot !== 1)) return { error: "Unknown driving control." };
  const next = copyBindings(bindings);
  if (key == null) {
    if (slot === 0) return { error: "The first key cannot be empty." };
    next[action] = next[action].slice(0, 1);
    return { bindings: next };
  }
  const conflict = bindingConflict(bindings, action, slot, key, shortcutKeys);
  if (conflict?.kind === "drive" && swap) {
    const normal = normalizeKey(key);
    const otherSlot = next[conflict.action].indexOf(normal);
    const mine = next[action][slot] ?? null;
    if (mine == null && otherSlot === 0)
      return { error: `${keyLabel(normal)} is the only key for ${ACTION_LABELS[conflict.action].toLowerCase()}.` };
    if (mine == null) next[conflict.action].splice(otherSlot, 1);
    else next[conflict.action][otherSlot] = mine;
    if (slot === 1 && next[action].length < 1) next[action].push(normal);
    else next[action][Math.min(slot, next[action].length)] = normal;
    return { bindings: next, swapped: conflict.action };
  }
  if (conflict) return { error: conflict.message, conflict };
  const normal = normalizeKey(key);
  const keys = next[action];
  if (slot === 1 && !keys.length) keys.push(normal);
  else keys[Math.min(slot, keys.length)] = normal;
  return { bindings: next };
}

export const sameBindings = (a, b) =>
  DRIVE_ACTIONS.every((action) => (a[action] || []).join("\u0000") === (b[action] || []).join("\u0000"));

export function bindingsPreference(shortcutKeys, storage) {
  const stored = preference("driving-keys", {}, storage);
  return {
    read() {
      const raw = stored.read();
      if (!raw || !Object.keys(raw).length) return copyBindings();
      return validateBindings(raw, shortcutKeys).bindings;
    },
    write(bindings) {
      return sameBindings(bindings, DEFAULT_BINDINGS) ? stored.reset() : stored.write(copyBindings(bindings));
    },
  };
}

// The keyboard help's driving keys, first keys then second keys ("W A S D / ↑ ← ↓ →"), rebuilt as
// the bindings change.
export function bindingKeys(bindings, actions) {
  const slot = (n) => actions.map((action) => bindings[action][n]).filter((key) => key != null);
  return [slot(0), slot(1)]
    .filter((keys) => keys.length)
    .flatMap((keys, i) => [i ? " / " : "", ...keys.map((key) => h("kbd", {}, keyLabel(key)))]);
}

// Settings rows to rebind the driving keys. Activate a key button, then press the new key: Escape
// cancels, Backspace or Delete clears an optional second key. Results are read out in `status`.
export function drivingKeysSettings({ getBindings, setBindings, shortcutKeys = [] }) {
  const status = h("p", { class: "binding-status muted", role: "status", "aria-live": "polite" });
  const rows = new Map();
  let capturing = null;
  const label = (action, slot) => {
    const key = getBindings()[action][slot];
    return key == null ? "Add key" : keyLabel(key);
  };
  const refresh = () => {
    for (const [action, buttons] of rows) {
      buttons.forEach((button, slot) => {
        const key = getBindings()[action][slot];
        button.textContent = label(action, slot);
        button.setAttribute(
          "aria-label",
          `${ACTION_LABELS[action]}, ${slot ? "second" : "first"} key: ${key == null ? "none" : spokenKey(key)}. Activate to change.`,
        );
        button.setAttribute("aria-pressed", "false");
        button.classList.toggle("empty", key == null);
      });
    }
  };
  let pendingSwap = null;
  const stop = (message) => {
    capturing = null;
    pendingSwap = null;
    refreshAll();
    if (message != null) status.textContent = message;
  };
  const start = (action, slot, button) => {
    capturing = { action, slot, button };
    button.textContent = "Press a key…";
    button.setAttribute("aria-pressed", "true");
    status.textContent = `Press the new key for ${ACTION_LABELS[action].toLowerCase()}. Escape cancels${slot ? ", Backspace clears it" : ""}.`;
  };
  const keydown = (ev, action, slot) => {
    if (!capturing || capturing.action !== action || capturing.slot !== slot) return;
    if (ev.key === "Tab" || ev.isComposing) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.repeat || ["Shift", "Control", "Alt", "Meta"].includes(ev.key)) return;
    if (ev.key === "Escape") return stop("Key change cancelled.");
    const clear = ev.key === "Backspace" || (ev.key === "Delete" && slot === 1);
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return stop("Keys with Ctrl, Alt or Command stay with the browser.");
    const pressed = clear ? null : normalizeKey(ev.key);
    const swap = pressed != null && pendingSwap === pressed;
    const result = rebind(getBindings(), action, slot, clear ? null : ev.key, shortcutKeys, { swap });
    if (result.conflict?.kind === "drive") {
      // (keep listening: the same key again swaps the two controls' keys)
      pendingSwap = pressed;
      status.textContent = `${result.error} Press ${spokenKey(pressed)} again to swap, or another key.`;
      return;
    }
    if (result.error) return stop(result.error);
    setBindings(result.bindings);
    const key = result.bindings[action][slot];
    stop(
      result.swapped
        ? `Swapped: ${ACTION_LABELS[action]} ${spokenKey(key)}, ${ACTION_LABELS[result.swapped].toLowerCase()} ${spokenKey(result.bindings[result.swapped][0])}${result.bindings[result.swapped][1] ? ` and ${spokenKey(result.bindings[result.swapped][1])}` : ""}.`
        : key == null
          ? `${ACTION_LABELS[action]} now uses only ${spokenKey(result.bindings[action][0])}.`
          : `${ACTION_LABELS[action]}: ${spokenKey(key)}.`,
    );
  };
  const table = h(
    "div",
    { class: "binding-rows", role: "group", "aria-label": "Driving keys" },
    DRIVE_ACTIONS.map((action) => {
      const buttons = [0, 1].map((slot) =>
        h("button", {
          type: "button",
          class: "chip-button binding-key",
          "data-binding": `${action}:${slot}`,
          "data-local-keys": "",
          onclick: (ev) => {
            if (capturing?.button === ev.currentTarget) return stop("Key change cancelled.");
            if (capturing) stop();
            start(action, slot, ev.currentTarget);
          },
          onkeydown: (ev) => keydown(ev, action, slot),
          onblur: () => {
            if (capturing?.action === action && capturing.slot === slot) stop("");
          },
        }),
      );
      rows.set(action, buttons);
      return h("div", { class: "binding-row" }, h("span", { class: "binding-action" }, ACTION_LABELS[action]), buttons);
    }),
  );
  const reset = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        setBindings(copyBindings());
        stop("Driving keys reset to WASD, the arrow keys and Space.");
      },
    },
    "Reset driving keys",
  );
  const preset = h(
    "select",
    {
      class: "binding-preset",
      "aria-label": "Driving key preset",
      onchange: (ev) => {
        const chosen = BINDING_PRESETS[ev.target.value];
        if (!chosen) return;
        setBindings(copyBindings(chosen.bindings));
        stop(`Driving keys set to ${chosen.label}.`);
      },
    },
    Object.entries(BINDING_PRESETS).map(([name, p]) => h("option", { value: name }, p.label)),
    h("option", { value: "custom", disabled: true }, "Custom"),
  );
  const baseRefresh = refresh;
  const refreshAll = () => {
    baseRefresh();
    preset.value = matchBindingPreset(getBindings()) ?? "custom";
  };
  refreshAll();
  return {
    el: h("div", { class: "binding-settings" }, table, h("div", { class: "binding-footer" }, preset, reset), status),
    refresh: refreshAll,
  };
}
