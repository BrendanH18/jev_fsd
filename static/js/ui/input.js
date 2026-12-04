// Keyboard and analog sources share the manual-drive path. The keyboard keeps the user's layout, and
// the driving keys can be remapped (ui/key-bindings.js).
//
// Two opt-in assists change only how keys become amounts (off, a key still drives exactly as 1):
// smooth steering ramps a held steering key to full lock over `steerRamp` seconds, and the sticky
// accelerator holds the throttle after one tap of an accelerator key until it is tapped again, a
// brake key is pressed, autopilot is switched or the drive is suspended. `lastDevice` names what
// drove last (the keyboard or a source's `kind`), and `describe()` reads every device at once.
import { DEFAULT_BINDINGS, DRIVE_ACTIONS, validateBindings } from "./key-bindings.js";

const SHORTCUTS = Object.freeze({
  j: "autopilot",
  c: "camera",
  r: "reset",
  p: "pause",
  q: "signalLeft",
  e: "signalRight",
  h: "horn",
  i: "inspector",
  v: "perception",
  t: "telemetry",
  m: "sound",
  x: "explorer",
  l: "lab",
  1: "brain1",
  2: "brain2",
  3: "brain3",
  o: "photo",
  k: "status",
  // (ui/hud-extras.js supplies these: the last notice again, Settings, the distance and time left,
  // cruise control and focus mode)
  b: "lastNotice",
  g: "settings",
  u: "tripStatus",
  z: "cruise",
  "[": "cruiseSlower",
  "]": "cruiseFaster",
  f: "focusMode",
  "?": "help",
  "/": "help",
  escape: "escape",
});
// The one-key shortcuts, which no driving key may take over: the keys above, and + = - _, which zoom
// the 360° camera before a driving key could see them (orbit-controls.js).
export const SHORTCUT_KEYS = Object.freeze([...Object.keys(SHORTCUTS), "+", "=", "-", "_"]);
// With letter and number shortcuts off, single-character keys (other than Space) go to the browser.
const characterKey = (key) => [...key].length === 1 && key !== " ";
const EDITOR = "input, textarea, select, [role='textbox'], [role='combobox'], [role='spinbutton']";
const CONTROL =
  "button, a[href], [role='button'], [role='radio'], [role='switch'], [role='tab'], [role='slider'], summary, [role^='menuitem'], [role='listbox'], [role='tree'], [role='grid'], [data-local-keys], #minimap, #panel-body";

const pathMatches = (event, selector) =>
  (event.composedPath?.() || [event.target]).some((node) => node?.closest?.(selector));
const editing = (event) =>
  pathMatches(event, EDITOR) || (event.composedPath?.() || [event.target]).some((node) => node?.isContentEditable);
const idle = () => ({ steer: 0, throttle: 0, brake: 0, hardBrake: false });

function amount(value, minimum = 0) {
  if (typeof value === "boolean") return Number(value);
  return Number.isFinite(value) ? Math.max(minimum, Math.min(1, value)) : 0;
}

export class Input {
  constructor(actions = {}) {
    this.keys = new Set();
    this.physicalKeys = new Map();
    this.actions = actions;
    this.sources = [];
    this.analog = idle();
    this.blocked = false;
    this.windowFocused = true;
    this.samples = null;
    this.steerRamp = 0;
    this.keySteer = 0;
    this.sticky = false;
    this.latched = false;
    this.lastDevice = null;
    this.onDevice = null;
    this.assist = null;
    this.now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    this.lastPollAt = null;
    // (switching autopilot lets go of a held accelerator, or the next frame would take over again)
    if (typeof actions.autopilot === "function") {
      const autopilot = actions.autopilot;
      actions.autopilot = (...args) => {
        this.latched = false;
        return autopilot.apply(actions, args);
      };
    }
    this.setBindings(DEFAULT_BINDINGS);
    window.addEventListener("keydown", (event) => this.keyDown(event));
    window.addEventListener("keyup", (event) => this.keyUp(event));
    window.addEventListener("blur", () => {
      this.windowFocused = false;
      this.clear();
    });
    window.addEventListener("focus", () => {
      this.windowFocused = true;
    });
    window.addEventListener("pagehide", () => this.clear());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.clear();
    });
    document.addEventListener("focusin", (event) => {
      if (this.isBlocked() || editing(event) || pathMatches(event, CONTROL)) this.clearKeys();
    });
    document.addEventListener("compositionstart", () => this.clearKeys());
  }

  // Use a new driving-key table (validated: an invalid one leaves the current keys in place). Held
  // keys are released, since a held key may no longer drive what it did.
  setBindings(bindings) {
    const { bindings: valid, errors } = validateBindings(bindings, SHORTCUT_KEYS);
    if (errors.length && this.bindings) return false;
    this.bindings = valid;
    this.driveKeys = new Set(DRIVE_ACTIONS.flatMap((action) => valid[action]));
    this.clearKeys();
    return !errors.length;
  }

  held(action) {
    if (action === "throttle" && this.latched) return true;
    return this.bindings[action].some((key) => this.keys.has(key));
  }

  // Smooth keyboard steering: seconds from centre to full lock (0 or less: off).
  setSteerRamp(seconds) {
    this.steerRamp = Number.isFinite(seconds) && seconds > 0 ? Math.min(2, seconds) : 0;
    if (!this.steerRamp) this.keySteer = 0;
    return this.steerRamp;
  }

  // The sticky accelerator (see the top of this file).
  setSticky(on) {
    this.sticky = !!on;
    if (!this.sticky) this.latched = false;
    return this.sticky;
  }

  noteDevice(kind) {
    if (!kind || kind === this.lastDevice) return;
    this.lastDevice = kind;
    this.onDevice?.(kind);
  }

  // Move the ramped keyboard steering toward the held keys for `dt` seconds (back to centre twice
  // as fast as it turns, as a wheel self-centres).
  advanceKeySteer(dt) {
    if (!this.steerRamp) return;
    const target =
      Number(this.bindings.right.some((k) => this.keys.has(k))) -
      Number(this.bindings.left.some((k) => this.keys.has(k)));
    const returning = target === 0 || (this.keySteer !== 0 && Math.sign(target) !== Math.sign(this.keySteer));
    const rate = (returning ? 2 : 1) / this.steerRamp;
    const step = rate * Math.max(0, Math.min(0.25, dt));
    const delta = target - this.keySteer;
    this.keySteer = Math.abs(delta) <= step ? target : this.keySteer + Math.sign(delta) * step;
  }

  isBlocked() {
    return !this.windowFocused || document.hidden || !!document.querySelector("dialog[open]");
  }

  keyDown(event) {
    if (event.defaultPrevented || typeof event.key !== "string") return;
    if (event.isComposing || editing(event) || this.isBlocked()) {
      this.clearKeys();
      return;
    }
    const key = event.key.toLowerCase();
    // Shift is part of the layout (for example "?"); browser and OS chords keep their keys.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (characterKey(key) && this.actions.shortcutsEnabled?.() === false) return;
    if (this.driveKeys.has(key) && pathMatches(event, CONTROL)) return;
    if (!["escape", "?", "/"].includes(key) && pathMatches(event, "[data-local-keys]")) return;
    if (this.actions.interceptKey?.(key, event.repeat)) {
      event.preventDefault();
      return;
    }
    if (this.driveKeys.has(key)) {
      event.preventDefault();
      const physical = event.code && event.code !== "Unidentified" ? event.code : key;
      // An auto-repeat that survived a blur or a modal is not a fresh request to drive.
      if (event.repeat) return;
      if (this.sticky) {
        if (this.bindings.throttle.includes(key)) {
          this.latched = !this.latched;
          this.noteDevice("keyboard");
          return; // (the latch holds the throttle; the key itself does not)
        }
        if (this.bindings.brake.includes(key) || this.bindings.hardBrake.includes(key)) this.latched = false;
      }
      this.physicalKeys.set(physical, key);
      this.keys.add(key);
      this.noteDevice("keyboard");
      return;
    }
    if (key === "escape") this.latched = false;
    const action = Object.hasOwn(SHORTCUTS, key) && this.actions[SHORTCUTS[key]];
    if (typeof action !== "function") return;
    event.preventDefault();
    if (!event.repeat) action.call(this.actions);
  }

  // Keep exposed shortcut hints in sync with the same setting the dispatcher uses.
  refreshShortcutHints(root = document) {
    const enabled = this.actions.shortcutsEnabled?.() !== false;
    for (const element of root.querySelectorAll("[data-drive-shortcut]")) {
      if (enabled) element.setAttribute("aria-keyshortcuts", element.dataset.driveShortcut);
      else element.removeAttribute("aria-keyshortcuts");
    }
  }

  keyUp(event) {
    if (typeof event.key !== "string") return;
    const physical = event.code && event.code !== "Unidentified" ? event.code : event.key.toLowerCase();
    const key = this.physicalKeys.get(physical) ?? event.key.toLowerCase();
    this.physicalKeys.delete(physical);
    if (![...this.physicalKeys.values()].includes(key)) this.keys.delete(key);
  }

  clearKeys() {
    this.keys.clear();
    this.physicalKeys.clear();
    this.keySteer = 0;
    this.latched = false;
  }

  clear() {
    this.clearKeys();
    this.samples = null;
    this.analog = idle();
    for (const source of this.sources) source.release?.();
  }
  // Analog sources supply a state and optionally poll once per frame.
  addSource(source) {
    // (a malformed source would otherwise throw inside every frame's poll, or on release)
    if (!source || typeof source !== "object") throw new TypeError("An input source must be an object");
    for (const method of ["poll", "release", "stepped"])
      if (source[method] != null && typeof source[method] !== "function")
        throw new TypeError(`An input source's ${method} must be a function`);
    if (!this.sources.includes(source)) this.sources.push(source);
    this.samples = null;
    return source;
  }
  // Stop polling a source (a device unplugged, a control removed), letting go of it first.
  removeSource(source) {
    const index = this.sources.indexOf(source);
    if (index < 0) return false;
    source.release?.();
    this.sources.splice(index, 1);
    this.samples = null;
    this.analog = this.combine([]);
    return true;
  }
  poll() {
    const now = this.now();
    const dt = this.lastPollAt == null ? 0 : (now - this.lastPollAt) / 1000;
    this.lastPollAt = now;
    this.blocked = this.isBlocked();
    if (this.blocked) this.clearKeys();
    this.samples = this.sources.map((source) => {
      if (this.blocked) source.release?.();
      const state = source.poll ? source.poll() : source.state;
      // A source action (opening an overlay, for instance) can block the rest of this frame.
      this.blocked ||= this.isBlocked();
      return state;
    });
    if (this.blocked) this.clearKeys();
    else this.advanceKeySteer(dt);
    this.analog = this.combine(this.samples);
    if (!this.blocked)
      this.samples.forEach((state, i) => {
        if (
          state &&
          (amount(state.steer, -1) || amount(state.throttle) || amount(state.brake) || state.hardBrake === true)
        )
          this.noteDevice(this.sources[i].kind || "other");
      });
    return this.analog;
  }

  // Every device's request now, for the controls test in Settings: the keyboard, each source by
  // kind, and the combined controls the car receives. The test is open while the drive is blocked, so
  // a source that can (`preview()`) is read afresh rather than from its blocked, idle state.
  describe() {
    const keyboard = {
      steer: this.steerRamp ? this.keySteer : Number(this.held("right")) - Number(this.held("left")),
      throttle: Number(this.held("throttle")),
      brake: Number(this.held("brake")),
      hardBrake: this.held("hardBrake"),
    };
    const sources = this.sources.map((source, i) => {
      const s =
        (typeof source.preview === "function" ? source.preview() : null) ?? this.samples?.[i] ?? source.state ?? null;
      return {
        kind: source.kind || "other",
        state: s
          ? {
              steer: amount(s.steer, -1),
              throttle: amount(s.throttle),
              brake: amount(s.brake),
              hardBrake: s.hardBrake === true,
            }
          : { steer: 0, throttle: 0, brake: 0, hardBrake: false },
        raw: typeof source.raw === "function" ? source.raw() : null,
      };
    });
    return {
      keyboard,
      sources,
      combined: {
        steer: this.right - this.left,
        throttle: this.throttle,
        brake: this.brake,
        hardBrake: !!this.hardBrake,
      },
      lastDevice: this.lastDevice,
      latched: this.latched,
    };
  }
  combine(states) {
    const sum = idle();
    if (this.blocked) return sum;
    for (const s of states) {
      if (!s) continue;
      sum.steer += amount(s.steer, -1);
      sum.throttle = Math.max(sum.throttle, amount(s.throttle));
      sum.brake = Math.max(sum.brake, amount(s.brake));
      sum.hardBrake ||= s.hardBrake === true || s.hardBrake === 1;
    }
    sum.steer = Math.max(-1, Math.min(1, sum.steer));
    return sum;
  }
  // Only re-read a source whose one-step pulse was consumed. The rest keep their polled sample.
  stepped() {
    let changed = false;
    this.sources.forEach((source, i) => {
      if (!source.stepped?.()) return;
      changed = true;
      if (this.samples) this.samples[i] = source.state;
    });
    if (changed && this.samples) this.analog = this.combine(this.samples);
  }
  // What the keys and sources ask for, before any manual assist (ui/manual-assists.js) shapes it.
  get rawThrottle() {
    return Math.max(Number(this.held("throttle")), this.analog.throttle);
  }
  get rawBrake() {
    return Math.max(Number(this.held("brake")), this.analog.brake);
  }
  get rawLeft() {
    const keys = this.steerRamp ? Math.max(0, -this.keySteer) : Number(this.held("left"));
    return Math.max(keys, -this.analog.steer);
  }
  get rawRight() {
    const keys = this.steerRamp ? Math.max(0, this.keySteer) : Number(this.held("right"));
    return Math.max(keys, this.analog.steer);
  }
  // Opt-in manual assists: `{ pedals({ throttle, brake, hardBrake }), steer(amount) }`, or null. With
  // none set, the controls below are exactly what was asked for.
  setAssist(assist) {
    this.assist = assist && typeof assist.pedals === "function" && typeof assist.steer === "function" ? assist : null;
    return this.assist !== null;
  }
  shapedPedals() {
    return this.assist.pedals({ throttle: this.rawThrottle, brake: this.rawBrake, hardBrake: !!this.hardBrake });
  }
  get throttle() {
    return this.assist ? this.shapedPedals().throttle : this.rawThrottle;
  }
  get brake() {
    return this.assist ? this.shapedPedals().brake : this.rawBrake;
  }
  get left() {
    return this.assist ? this.assist.steer(this.rawLeft) : this.rawLeft;
  }
  get right() {
    return this.assist ? this.assist.steer(this.rawRight) : this.rawRight;
  }
  get hardBrake() {
    return this.held("hardBrake") || this.analog.hardBrake;
  }
  get anyDriving() {
    // (what the driver asks for: cruise control holding a speed is not the driver taking over)
    return !!(this.rawThrottle || this.rawBrake || this.rawLeft || this.rawRight || this.hardBrake);
  }
}
