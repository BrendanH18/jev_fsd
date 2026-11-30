// On-screen driving controls for touch screens. Input only: like the gamepad (ui/gamepad.js) they
// feed the keyboard's manual-drive path through ui/input.js, steering from -1 (full left) to 1.
//
// Left: a steering pad. Put a finger down anywhere on it and slide sideways; the wheel turns with the
// slide, up to full lock at STEER_RANGE_PX, and centres when the finger lifts. Right: the brake and
// accelerator pedals, held while pressed (the brake reverses once the car is stopped, as S does). In
// between, a row of the essential toggles. Every control tracks its own pointer, so steering and a
// pedal work together. Shown on coarse-pointer (touch) screens, or with ?touch=1 (?touch=0 hides
// them); photo mode hides them with the rest of the HUD.
//
// Options (Settings > Controls): analog pedals, where how high the finger sits on a pedal sets its
// travel; the controls' size and opacity; hiding the row of actions; and a light haptic detent as
// the steering crosses the centre or reaches full lock.

import { h } from "../common.js";

export const STEER_RANGE_PX = 90;
// The steering slide the settings offer: shorter turns the wheel faster.
export const STEER_RANGES = Object.freeze({ quick: 60, standard: STEER_RANGE_PX, gentle: 130 });
const IDLE = Object.freeze({ steer: 0, throttle: 0, brake: 0, hardBrake: false });

// Whether to show the controls: the ?touch= override, else whether the main pointer is coarse.
export function touchWanted(search = "", coarse = false) {
  const value = new URLSearchParams(search).get("touch");
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return !!coarse;
}

// The steering amount for a slide of dx pixels from where the finger came down.
export function steerFromDrag(dx, range = STEER_RANGE_PX) {
  if (!Number.isFinite(dx)) return 0;
  const travel = Number.isFinite(range) && range > 0 ? range : STEER_RANGE_PX;
  const value = dx / Math.max(1, travel);
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(-1, value));
}

// Where the slide is measured from after the finger reaches `x`: past full lock the anchor follows the
// finger, so sliding back steers back at once instead of first crossing the dead travel.
export function followAnchor(start, x, range = STEER_RANGE_PX) {
  if (!Number.isFinite(start) || !Number.isFinite(x)) return start;
  const travel = Number.isFinite(range) && range > 0 ? range : STEER_RANGE_PX;
  if (x - start > travel) return x - travel;
  if (start - x > travel) return x + travel;
  return start;
}

// Held steering keys on the focused pad: arrows steer half way (all the way with Shift), Home and End
// (the slider's minimum and maximum) steer to full lock.
export function keySteer(keys) {
  let value = 0;
  for (const amount of keys.values()) value += amount;
  return Math.min(1, Math.max(-1, value));
}
const STEER_KEYS = { ArrowLeft: -1, ArrowRight: 1, Home: -1, End: 1 };

// Analog pedal travel for a finger at `y` on a pedal spanning `top` to `bottom` (CSS pixels): a
// quarter at the bottom edge, full at the top.
export function pedalTravel(y, top, bottom) {
  if (!Number.isFinite(y) || !Number.isFinite(top) || !Number.isFinite(bottom) || bottom - top < 1) return 1;
  const u = (bottom - y) / (bottom - top);
  return Math.round(Math.max(0.25, Math.min(1, 0.25 + 0.75 * u)) * 100) / 100;
}

// Whether a steering change from `before` to `after` crosses a detent (the centre, or full lock).
export function detent(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return false;
  if ((before < 0 && after >= 0) || (before > 0 && after <= 0)) return before !== 0 && after !== before;
  return Math.abs(after) >= 1 && Math.abs(before) < 1;
}
export const TOUCH_SIZES = Object.freeze(["compact", "standard", "large"]);

// The toggles under the thumbs, named as in ui/input.js's keyboard map.
export const TOUCH_BUTTONS = Object.freeze([
  {
    action: "autopilot",
    label: "Auto",
    title: "Autopilot on or off (J)",
    name: "Auto, autopilot",
    key: "J",
    toggle: true,
  },
  { action: "signalLeft", label: "◀", title: "Left indicator (Q)", name: "Left indicator", key: "Q", toggle: true },
  { action: "signalRight", label: "▶", title: "Right indicator (E)", name: "Right indicator", key: "E", toggle: true },
  { action: "camera", label: "View", title: "Next camera (C)", name: "View, next camera", key: "C" },
  { action: "pause", label: "Pause", title: "Pause (P)", name: "Pause", key: "P", toggle: true },
  { action: "reset", label: "Reset", title: "Reset to lane (R)", name: "Reset to lane", key: "R" },
  { action: "horn", label: "Horn", title: "Horn (H)", name: "Horn", key: "H" },
]);

let controlCount = 0;
const pointerEnds = ["pointerup", "pointercancel", "lostpointercapture"];
const modified = (event) => event.altKey || event.ctrlKey || event.metaKey || event.isComposing;

function releaseCapture(el, id) {
  if (typeof id === "number" && el.hasPointerCapture(id)) el.releasePointerCapture(id);
}

export class TouchControls {
  constructor({ root = document.body, actions = {}, range = STEER_RANGE_PX } = {}) {
    this.actions = actions;
    this.range = STEER_RANGE_PX;
    this.setRange(range);
    this.steerPointer = null;
    this.steerStart = 0;
    this.steer = 0;
    this.kind = "touch";
    this.pedals = { throttle: new Set(), brake: new Set(), hardBrake: new Set() };
    this.travel = { throttle: new Map(), brake: new Map() };
    this.analogPedals = false;
    this.haptics = false;
    const helpId = `touch-help-${++controlCount}`;
    const steerHelp = h(
      "span",
      { id: `${helpId}-steer`, hidden: true },
      "Drag sideways or hold a left or right arrow. Hold Shift with an arrow, or Home or End, for full steering. Release to centre.",
    );
    const pedalHelp = h(
      "span",
      { id: `${helpId}-pedal`, hidden: true },
      "Hold Space or Enter while focused, or press and hold with a pointer.",
    );
    this.knob = h("span", { class: "touch-steer-knob", "aria-hidden": "true" }, "◀ ▶");
    this.wheel = h(
      "div",
      {
        class: "touch-steer",
        role: "slider",
        tabindex: "0",
        "aria-label": "Steering",
        "aria-describedby": steerHelp.id,
        "aria-keyshortcuts": "ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Home End",
        "aria-valuetext": "Centred",
        "aria-valuemin": "-100",
        "aria-valuemax": "100",
        "aria-valuenow": "0",
      },
      h("span", { class: "touch-steer-track", "aria-hidden": "true" }),
      this.knob,
      h("span", { class: "touch-caption" }, "steer"),
    );
    this.pedalEls = {
      brake: h(
        "button",
        {
          class: "touch-pedal touch-brake",
          type: "button",
          "aria-label": "Brake and reverse",
          "aria-description": "Continues into reverse when held at a stop.",
          "aria-pressed": "false",
        },
        "Brake",
      ),
      throttle: h(
        "button",
        {
          class: "touch-pedal touch-throttle",
          type: "button",
          "aria-label": "Go, accelerator",
          "aria-pressed": "false",
        },
        "Go",
      ),
    };
    this.buttons = TOUCH_BUTTONS.map((b) =>
      h(
        "button",
        {
          type: "button",
          class: "touch-button",
          "data-action": b.action,
          title: b.title,
          "aria-label": b.name,
          "data-drive-shortcut": b.key,
          "aria-pressed": b.toggle ? "false" : null,
          onclick: () => {
            if (!this.el.hidden) this.actions[b.action]?.();
          },
        },
        b.label,
      ),
    );
    this.pedalEls.hardBrake = h(
      "button",
      { type: "button", class: "touch-button", "aria-label": "Hold hard brake", "aria-pressed": "false" },
      "Hard brake",
    );
    this.el = h(
      "div",
      { id: "touch-controls", class: "touch-controls", role: "group", "aria-label": "Touch driving controls" },
      steerHelp,
      pedalHelp,
      this.wheel,
      h(
        "div",
        { class: "touch-buttons", role: "group", "aria-label": "Touch driving actions" },
        this.buttons,
        this.pedalEls.hardBrake,
      ),
      h(
        "div",
        { class: "touch-pedals", role: "group", "aria-label": "Driving pedals" },
        this.pedalEls.brake,
        this.pedalEls.throttle,
      ),
    );
    this.el.addEventListener("contextmenu", (ev) => ev.preventDefault());
    this.bindSteering();
    for (const [name, el] of Object.entries(this.pedalEls)) {
      el.setAttribute("aria-describedby", pedalHelp.id);
      el.setAttribute("aria-keyshortcuts", "Space Enter");
      this.bindPedal(name, el);
      this.bindPedalKeys(name, el);
    }
    root.append(this.el);
  }

  bindSteering() {
    const end = (ev) => {
      if (ev.pointerId !== this.steerPointer) return;
      this.steerPointer = null;
      this.setSteer(0);
    };
    this.wheel.addEventListener("pointerdown", (ev) => {
      if (this.el.hidden || ev.button !== 0 || this.steerPointer != null) return;
      ev.preventDefault();
      this.steerPointer = ev.pointerId;
      this.steerKeys.clear();
      this.setSteer(0);
      this.steerStart = ev.clientX;
      try {
        this.wheel.setPointerCapture(ev.pointerId);
      } catch {
        /* synthetic pointers have no capture */
      }
    });
    const keys = new Map();
    const syncKeys = () => this.setSteer(keySteer(keys));
    for (const type of ["keydown", "keyup"]) {
      this.wheel.addEventListener(type, (ev) => {
        if (!Object.hasOwn(STEER_KEYS, ev.key)) return;
        // A modified press is the browser's; a release always clears the held key.
        if (type === "keydown" && (this.el.hidden || modified(ev))) return;
        ev.preventDefault();
        if (this.steerPointer != null) return;
        if (type === "keydown" && ev.repeat && !keys.has(ev.key)) return;
        const full = ev.shiftKey || ev.key === "Home" || ev.key === "End";
        if (type === "keydown") keys.set(ev.key, STEER_KEYS[ev.key] * (full ? 1 : 0.5));
        else keys.delete(ev.key);
        syncKeys();
      });
    }
    this.wheel.addEventListener("blur", () => {
      keys.clear();
      if (this.steerPointer == null) this.setSteer(0);
    });
    this.steerKeys = keys;
    this.wheel.addEventListener("pointermove", (ev) => {
      if (ev.pointerId !== this.steerPointer) return;
      if (ev.pointerType === "mouse" && !(ev.buttons & 1)) {
        end(ev);
        return;
      }
      this.steerStart = followAnchor(this.steerStart, ev.clientX, this.range);
      this.setSteer(steerFromDrag(ev.clientX - this.steerStart, this.range));
    });
    for (const type of pointerEnds) this.wheel.addEventListener(type, end);
    this.wheel.addEventListener("pointerleave", (ev) => {
      if (!this.wheel.hasPointerCapture(ev.pointerId)) end(ev);
    });
  }

  bindPedal(name, el) {
    const held = this.pedals[name];
    const travel = this.travel[name];
    // (how high on `pedal` the finger sits)
    const measure = (ev, pedal = name) => {
      const map = this.travel[pedal];
      if (!map) return;
      const rect = this.pedalEls[pedal].getBoundingClientRect?.();
      map.set(ev.pointerId, rect ? pedalTravel(ev.clientY, rect.top, rect.bottom) : 1);
    };
    const release = (ev) => {
      travel?.delete(ev.pointerId);
      if (held.delete(ev.pointerId)) this.showPedal(name);
    };
    el.addEventListener("pointerdown", (ev) => {
      if (this.el.hidden || ev.button !== 0) return;
      ev.preventDefault();
      measure(ev);
      held.add(ev.pointerId);
      try {
        el.setPointerCapture(ev.pointerId);
      } catch {
        /* synthetic pointers have no capture */
      }
      this.showPedal(name);
    });
    for (const type of pointerEnds) el.addEventListener(type, release);
    el.addEventListener("pointerleave", (ev) => {
      if (!el.hasPointerCapture(ev.pointerId)) release(ev);
    });
    // A finger slid from one pedal onto the other moves to it, as a foot would.
    el.addEventListener("pointermove", (ev) => {
      if (!held.has(ev.pointerId) || (name !== "brake" && name !== "throttle")) return;
      const other = name === "brake" ? "throttle" : "brake";
      const under = document.elementFromPoint?.(ev.clientX, ev.clientY);
      if (!under || !this.pedalEls[other].contains(under)) {
        measure(ev);
        if (this.analogPedals) this.showPedal(name);
        return;
      }
      travel?.delete(ev.pointerId);
      measure(ev, other);
      held.delete(ev.pointerId);
      this.pedals[other].add(ev.pointerId);
      releaseCapture(el, ev.pointerId);
      try {
        this.pedalEls[other].setPointerCapture(ev.pointerId);
      } catch {
        /* synthetic pointers have no capture */
      }
      this.showPedal(name);
      this.showPedal(other);
    });
  }

  bindPedalKeys(name, el) {
    const held = this.pedals[name];
    for (const type of ["keydown", "keyup"]) {
      el.addEventListener(type, (ev) => {
        if (ev.key !== " " && ev.key !== "Enter") return;
        if (type === "keydown" && (this.el.hidden || modified(ev))) return;
        ev.preventDefault();
        if (type === "keydown" && ev.repeat) return;
        if (type === "keydown") held.add(ev.key);
        else held.delete(ev.key);
        this.showPedal(name);
      });
    }
    el.addEventListener("click", (ev) => {
      if (this.el.hidden || ev.detail !== 0 || modified(ev)) return;
      held.add("activate");
      this.showPedal(name);
    });
    el.addEventListener("blur", () => {
      for (const key of [" ", "Enter", "activate"]) held.delete(key);
      this.showPedal(name);
    });
  }

  // The slide for full lock, in CSS pixels (STEER_RANGES).
  setRange(px) {
    if (Number.isFinite(px) && px >= 30 && px <= 300) this.range = px;
    return this.range;
  }

  // A short vibration on phones that have one (navigator.vibrate), only while the controls show.
  buzz(ms = 40) {
    if (this.el?.hidden || typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return false;
    try {
      return navigator.vibrate(Math.max(5, Math.min(400, Number(ms) || 40))) !== false;
    } catch {
      return false;
    }
  }

  // Analog pedals (see the top of this file); off, a held pedal is always fully pressed.
  setAnalogPedals(on) {
    this.analogPedals = !!on;
    for (const name of ["throttle", "brake"]) this.showPedal(name);
  }
  setSize(size) {
    const value = TOUCH_SIZES.includes(size) ? size : "standard";
    for (const name of TOUCH_SIZES)
      document.body.classList.toggle(`touch-${name}`, name === value && name !== "standard");
    return value;
  }
  setOpacity(percent) {
    const value = Number.isFinite(percent) ? Math.max(40, Math.min(100, Math.round(percent))) : 100;
    this.el.style.setProperty("--touch-opacity", String(value / 100));
    return value;
  }
  showActions(on) {
    this.el.querySelector(".touch-buttons")?.classList.toggle("touch-actions-hidden", !on);
  }

  // How far a pedal is pressed now: 1 for a key or an assistive press, else its fingers' travel.
  pedalAmount(name) {
    const held = this.pedals[name];
    if (!held.size) return 0;
    if (!this.analogPedals || !this.travel[name]) return 1;
    let amount = 0;
    for (const id of held) amount = Math.max(amount, typeof id === "number" ? (this.travel[name].get(id) ?? 1) : 1);
    return amount;
  }

  setSteer(value) {
    if (this.haptics && detent(this.steer, value)) this.buzz(8);
    this.steer = value;
    this.wheel.style.setProperty("--steer", value.toFixed(3));
    const percent = Math.round(value * 100);
    this.wheel.setAttribute("aria-valuenow", String(percent));
    this.wheel.setAttribute(
      "aria-valuetext",
      percent === 0 ? "Centred" : `${Math.abs(percent)}% ${percent < 0 ? "left" : "right"}`,
    );
    this.wheel.classList.toggle("active", value !== 0 || this.steerPointer != null);
  }
  showPedal(name) {
    const on = this.pedals[name].size > 0;
    this.pedalEls[name].classList.toggle("active", on);
    this.pedalEls[name].setAttribute("aria-pressed", String(on));
    if (this.travel[name]) this.pedalEls[name].style.setProperty("--pedal", String(on ? this.pedalAmount(name) : 0));
  }
  // Let go of everything (the page lost focus, or a dialog opened over the controls).
  release() {
    if (this.steerPointer != null || this.steerKeys.size || this.steer) {
      const pointer = this.steerPointer;
      this.steerPointer = null;
      releaseCapture(this.wheel, pointer);
      this.steerKeys.clear();
      this.setSteer(0);
    }
    for (const [name, held] of Object.entries(this.pedals)) {
      if (!held.size) continue;
      for (const id of held) releaseCapture(this.pedalEls[name], id);
      held.clear();
      this.travel[name]?.clear();
      this.showPedal(name);
    }
  }
  setAutopilot(on) {
    if (this.autopilotOn === !!on) return;
    this.autopilotOn = !!on;
    this.setPressed("autopilot", on);
    this.el.classList.toggle("autopilot", !!on);
  }
  setPressed(action, on) {
    const button = this.buttons.find((b) => b.dataset.action === action);
    const pressed = String(Boolean(on));
    if (button && button.getAttribute("aria-pressed") !== pressed) button.setAttribute("aria-pressed", pressed);
  }
  // The controls' driving state, the same shape as a gamepad's (ui/gamepad.js readPad).
  get state() {
    if (this.el.hidden) return { ...IDLE };
    return {
      steer: this.steer,
      throttle: this.pedalAmount("throttle"),
      brake: this.pedalAmount("brake"),
      hardBrake: this.pedals.hardBrake.size > 0,
    };
  }
  // An assistive activation stays pressed until a physics step has read it (Input.stepped).
  stepped() {
    let consumed = false;
    for (const [name, held] of Object.entries(this.pedals)) {
      if (!held.delete("activate")) continue;
      consumed = true;
      this.showPedal(name);
    }
    return consumed;
  }
}
