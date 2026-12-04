// Driving with a gamepad (the browser Gamepad API). Input only: the pad feeds the same manual-drive
// path as the keyboard (World.stepManual, through ui/input.js), with analog magnitudes from 0 to 1.
//
// Standard layout (Xbox names; a PlayStation pad's buttons sit in the same places):
//   left stick ←→, D-pad ←→   steer             RT, D-pad ↑   accelerate
//   LT, D-pad ↓               brake, then reverse when stopped
//   A  brake hard (held)      B  horn           X  camera      Y  autopilot on/off
//   LB / RB  left / right indicator             View  reset to lane      Menu  pause
// A pad without analog triggers (no buttons 6 and 7) accelerates with the left stick pushed up and
// brakes with it pulled down. The right stick turns the 360° camera.
//
// While a dialog or photo mode holds the drive, the pad moves through the controls instead: D-pad or
// left stick up and down move focus, left and right change a focused slider or list, A activates and
// B goes back (closes the dialog, leaves photo mode); LB and RB switch a dialog's tabs.
//
// The one-shot buttons can be remapped (setButtonActions); the clicks of the sticks read the status
// (left) and recentre the camera (right) by default. Settings can swap the triggers, scale or turn
// off rumble, and invert or speed up the right-stick camera. Buttons are named for the pad's family
// (Xbox, PlayStation, Nintendo), and steering wheels are left to ui/wheel.js.

export const STICK_DEAD_ZONE = 0.15;
const DEAD_ZONE_KEY = "jev-gamepad-dead-zone";
let stickDeadZone = STICK_DEAD_ZONE;
try {
  const saved = globalThis.localStorage?.getItem(DEAD_ZONE_KEY);
  if (saved?.trim() && Number.isFinite(Number(saved))) stickDeadZone = Math.max(0, Math.min(0.5, Number(saved)));
} catch {
  // Storage can be unavailable in private browsing.
}

export function getDeadZone() {
  return stickDeadZone;
}

export function setDeadZone(value) {
  if (!Number.isFinite(value)) return stickDeadZone;
  stickDeadZone = Math.max(0, Math.min(0.5, value));
  try {
    globalThis.localStorage?.setItem(DEAD_ZONE_KEY, String(stickDeadZone));
  } catch {
    // Retain the setting for this session.
  }
  return stickDeadZone;
}
// Stick steering response: "linear" maps travel straight to steering; "fine" softens the centre
// (precise small corrections) and still reaches full lock at full travel.
export const STEER_RESPONSES = Object.freeze(["linear", "fine"]);
const RESPONSE_KEY = "jev-gamepad-steer-response";
let steerResponse = "linear";
try {
  const saved = globalThis.localStorage?.getItem(RESPONSE_KEY);
  if (STEER_RESPONSES.includes(saved)) steerResponse = saved;
} catch {
  // Storage can be unavailable in private browsing.
}
export const getSteerResponse = () => steerResponse;
export function setSteerResponse(value) {
  if (!STEER_RESPONSES.includes(value)) return steerResponse;
  steerResponse = value;
  try {
    globalThis.localStorage?.setItem(RESPONSE_KEY, value);
  } catch {
    // Retain the setting for this session.
  }
  return steerResponse;
}
// Steering from a dead-zoned stick value (-1 to 1) under a response curve; odd, monotonic and
// exact at 0 and ±1.
export function steerCurve(v, response = steerResponse) {
  if (!Number.isFinite(v)) return 0;
  const a = Math.min(1, Math.abs(v));
  if (response !== "fine") return Math.sign(v) * a;
  return Math.sign(v) * (0.35 * a + 0.65 * a * a * a);
}
// Saved pad options: one localStorage entry each, validated on load.
function savedChoice(key, list, fallback) {
  let value = fallback;
  try {
    const saved = globalThis.localStorage?.getItem(key);
    if (list.includes(saved)) value = saved;
  } catch {
    // Storage can be unavailable in private browsing.
  }
  return {
    get: () => value,
    set(next) {
      if (!list.includes(next)) return value;
      value = next;
      try {
        globalThis.localStorage?.setItem(key, next);
      } catch {
        // Retain the setting for this session.
      }
      return value;
    },
  };
}
// Pedals: RT accelerates and LT brakes, or swapped for drivers who prefer the left hand on the throttle.
export const PEDAL_LAYOUTS = Object.freeze(["standard", "swapped"]);
const pedalLayout = savedChoice("jev-gamepad-pedals", PEDAL_LAYOUTS, "standard");
export const getPedalLayout = pedalLayout.get;
export const setPedalLayout = pedalLayout.set;
// Rumble strength: off, light, normal or strong (a scale on every effect's magnitude).
export const RUMBLE_LEVELS = Object.freeze({ off: 0, light: 0.5, normal: 1, strong: 1.5 });
const rumbleLevel = savedChoice("jev-gamepad-rumble", Object.keys(RUMBLE_LEVELS), "normal");
export const getRumbleLevel = rumbleLevel.get;
export const setRumbleLevel = rumbleLevel.set;
// The right-stick camera: normal or inverted vertical, and its turning speed.
export const LOOK_SPEEDS = Object.freeze({ slow: 0.5, normal: 1, fast: 1.8 });
const lookSpeed = savedChoice("jev-gamepad-look-speed", Object.keys(LOOK_SPEEDS), "normal");
export const getLookSpeed = lookSpeed.get;
export const setLookSpeed = lookSpeed.set;
const lookInvert = savedChoice("jev-gamepad-look-invert", ["normal", "inverted"], "normal");
export const getLookInvert = () => lookInvert.get() === "inverted";
export const setLookInvert = (on) => lookInvert.set(on ? "inverted" : "normal") === "inverted";

export const TRIGGER_DEAD_ZONE = 0.06;
// (a button counts as held past this much travel, so an analog trigger has a clean press edge)
export const PRESS_THRESHOLD = 0.5;
export const BUTTON = Object.freeze({
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  VIEW: 8,
  MENU: 9,
  LS: 10,
  RS: 11,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
});
// One-shot actions on a button's press edge, named as in ui/input.js's keyboard map.
export const BUTTON_ACTIONS = Object.freeze({
  [BUTTON.Y]: "autopilot",
  [BUTTON.X]: "camera",
  [BUTTON.B]: "horn",
  [BUTTON.LB]: "signalLeft",
  [BUTTON.RB]: "signalRight",
  [BUTTON.VIEW]: "reset",
  [BUTTON.MENU]: "pause",
  [BUTTON.LS]: "status",
  [BUTTON.RS]: "recenter",
});
// The buttons a driver may give another action (A holds the hard brake, the triggers and D-pad drive).
export const REMAPPABLE_BUTTONS = Object.freeze([
  BUTTON.B,
  BUTTON.X,
  BUTTON.Y,
  BUTTON.LB,
  BUTTON.RB,
  BUTTON.VIEW,
  BUTTON.MENU,
  BUTTON.LS,
  BUTTON.RS,
]);
export const PAD_ACTION_LABELS = Object.freeze({
  none: "Nothing",
  autopilot: "Autopilot on or off",
  camera: "Next camera",
  horn: "Horn",
  signalLeft: "Left indicator",
  signalRight: "Right indicator",
  reset: "Reset to lane",
  pause: "Pause",
  status: "Read out status",
  recenter: "Recentre camera",
  photo: "Photo mode",
  help: "Controls help",
  // (ui/hud-extras.js supplies these)
  cruise: "Cruise control",
  focusMode: "Focus mode",
  lastNotice: "Last notice again",
  tripStatus: "Read out distance and time left",
});
// A stored button table, checked: only remappable buttons, only known actions, each action on at
// most one button ("none" leaves a button free). Anything else falls back to the defaults.
export function validateButtonActions(raw) {
  const defaults = { ...BUTTON_ACTIONS };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { actions: defaults, errors: ["not a table"] };
  const errors = [];
  const actions = {};
  const used = new Set();
  for (const button of REMAPPABLE_BUTTONS) {
    const action = Object.hasOwn(raw, button) ? raw[button] : (BUTTON_ACTIONS[button] ?? "none");
    if (!Object.hasOwn(PAD_ACTION_LABELS, action)) errors.push(`button ${button}: unknown action ${String(action)}`);
    else if (action !== "none" && used.has(action)) errors.push(`button ${button}: ${action} is on two buttons`);
    else {
      if (action !== "none") used.add(action);
      actions[button] = action;
    }
  }
  for (const key of Object.keys(raw))
    if (!REMAPPABLE_BUTTONS.includes(Number(key))) errors.push(`button ${key} cannot be remapped`);
  return errors.length ? { actions: defaults, errors } : { actions, errors };
}
// A table with `action` on `button`; the button that had it before takes the old action (a swap).
export function assignButton(actions, button, action) {
  if (!REMAPPABLE_BUTTONS.includes(button) || !Object.hasOwn(PAD_ACTION_LABELS, action)) return actions;
  const next = { ...actions };
  const previous = next[button] ?? "none";
  if (action !== "none")
    for (const other of REMAPPABLE_BUTTONS) if (other !== button && next[other] === action) next[other] = previous;
  next[button] = action;
  return next;
}

// Pad families, from the browser's id (which names the device and usually its USB vendor).
export const PAD_FAMILIES = Object.freeze(["xbox", "playstation", "nintendo", "generic"]);
export function padFamily(pad) {
  const id = String(pad?.id || "").toLowerCase();
  // (Xbox first: its pads are also called "Wireless Controller", the name a PlayStation 4 pad has)
  if (/045e|xbox|xinput/.test(id)) return "xbox";
  if (/057e|nintendo|pro controller|joy-con/.test(id)) return "nintendo";
  if (/054c|playstation|dualsense|dualshock|wireless controller/.test(id)) return "playstation";
  return "generic";
}
// Button names by family, in the standard layout's positions (a Nintendo pad's bottom face button
// is B and its right one A).
const XBOX_NAMES = {
  0: "A",
  1: "B",
  2: "X",
  3: "Y",
  4: "LB",
  5: "RB",
  6: "LT",
  7: "RT",
  8: "View",
  9: "Menu",
  10: "LS",
  11: "RS",
};
export const BUTTON_NAMES = Object.freeze({
  xbox: XBOX_NAMES,
  generic: XBOX_NAMES,
  playstation: {
    0: "Cross",
    1: "Circle",
    2: "Square",
    3: "Triangle",
    4: "L1",
    5: "R1",
    6: "L2",
    7: "R2",
    8: "Create",
    9: "Options",
    10: "L3",
    11: "R3",
  },
  nintendo: { 0: "B", 1: "A", 2: "Y", 3: "X", 4: "L", 5: "R", 6: "ZL", 7: "ZR", 8: "−", 9: "+", 10: "LS", 11: "RS" },
});
export const buttonName = (button, family = "xbox") =>
  (BUTTON_NAMES[family] || XBOX_NAMES)[button] ?? `Button ${button}`;
export const IDLE = Object.freeze({ steer: 0, throttle: 0, brake: 0, hardBrake: false });

const clamp01 = (v) => Math.min(1, Math.max(0, v));

// A centred axis value with its dead zone removed and the rest rescaled to reach ±1, so a small
// drift reads 0 and full deflection still reads 1.
export function deadZone(v, zone = STICK_DEAD_ZONE) {
  if (!Number.isFinite(v)) return 0;
  if (!Number.isFinite(zone) || zone < 0 || zone >= 1) zone = STICK_DEAD_ZONE;
  const value = v;
  const a = Math.abs(value);
  if (a <= zone) return 0;
  return Math.sign(value) * Math.min(1, (a - zone) / (1 - zone));
}

// How far a button is pressed, 0 to 1: its analog value, or 1 when a digital button reports only
// `pressed`. (Very old browsers expose buttons as plain numbers.)
export function buttonValue(button) {
  if (typeof button === "boolean") return Number(button);
  if (button == null) return 0;
  if (typeof button === "number") return Number.isFinite(button) ? clamp01(button) : 0;
  const value = button.value;
  if (Number.isFinite(value) && value > 0) return clamp01(value);
  return Number(button.pressed === true);
}

export const buttonHeld = (button) => buttonValue(button) >= PRESS_THRESHOLD || button?.pressed === true;

// A trigger's travel past its rest dead zone, or null when the pad has no such button.
export function triggerValue(pad, index) {
  const button = pad?.buttons?.[index];
  if (button == null) return null;
  return Math.max(0, deadZone(buttonValue(button), TRIGGER_DEAD_ZONE));
}

// The driving controls one pad gives now: steer -1 (full left) to 1 (full right), throttle and
// brake 0 to 1, and the held hard brake.
export function readPad(pad) {
  if (!pad || pad.connected === false) return { ...IDLE };
  const axes = pad.axes || [],
    buttons = pad.buttons || [];
  const held = (i) => buttonHeld(buttons[i]);
  const stickX = steerCurve(deadZone(axes[0], stickDeadZone)),
    stickY = deadZone(axes[1], stickDeadZone);
  const dpad = Number(held(BUTTON.RIGHT)) - Number(held(BUTTON.LEFT));
  const steer = Math.abs(stickX) >= Math.abs(dpad) ? stickX : dpad;
  const swapped = getPedalLayout() === "swapped";
  let throttle = triggerValue(pad, swapped ? BUTTON.LT : BUTTON.RT),
    brake = triggerValue(pad, swapped ? BUTTON.RT : BUTTON.LT);
  // (no analog triggers: the stick's vertical axis, up to accelerate, down to brake)
  if (throttle == null) throttle = Math.max(0, -stickY);
  if (brake == null) brake = Math.max(0, stickY);
  if (held(BUTTON.UP)) throttle = 1;
  if (held(BUTTON.DOWN)) brake = 1;
  return { steer, throttle, brake, hardBrake: held(BUTTON.A) };
}

// The buttons pressed now that were not held before (the press edges), and the held state to keep
// for the next poll.
export function pressedEdges(previous, buttons) {
  const now = Array.from(buttons || [], (b) => buttonHeld(b));
  const edges = [];
  now.forEach((on, i) => {
    if (on && !previous?.[i]) edges.push(i);
  });
  return { edges, held: now };
}

// The pad to drive with: the first connected one, preferring the standard layout.
export const padId = (pad) => `${pad.index ?? 0}:${pad.id ?? ""}`;

// What to tell the driver when a pad connects: its name, the main controls, and a warning when the
// browser does not know its layout (its buttons may not sit where the help says).
export function connectMessage(pad) {
  const name =
    String(pad?.id || "pad")
      .split("(")[0]
      .trim()
      .slice(0, 32) || "pad";
  const family = padFamily(pad);
  const n = (button) => buttonName(button, family);
  const [go, stop] = getPedalLayout() === "swapped" ? [BUTTON.LT, BUTTON.RT] : [BUTTON.RT, BUTTON.LT];
  const layout =
    pad?.mapping === "standard"
      ? `${n(go)} go, ${n(stop)} brake, ${n(BUTTON.Y)} autopilot`
      : "unknown layout, buttons may differ";
  return `GAMEPAD CONNECTED · ${name} · ${layout}`;
}

// The navigation a press edge asks for while the drive is held by a dialog or photo mode.
export const NAVIGATION = Object.freeze({
  [BUTTON.UP]: "previous",
  [BUTTON.DOWN]: "next",
  [BUTTON.LEFT]: "decrease",
  [BUTTON.RIGHT]: "increase",
  [BUTTON.A]: "activate",
  [BUTTON.B]: "back",
  [BUTTON.LB]: "previousTab",
  [BUTTON.RB]: "nextTab",
});
const NAV_REPEAT_DELAY_MS = 420;
const NAV_REPEAT_MS = 110;
// The left stick, pushed past this, navigates like the D-pad.
const NAV_STICK = 0.6;
function stickDirection(axes = []) {
  const x = Number.isFinite(axes[0]) ? axes[0] : 0,
    y = Number.isFinite(axes[1]) ? axes[1] : 0;
  if (Math.max(Math.abs(x), Math.abs(y)) < NAV_STICK) return null;
  if (Math.abs(y) >= Math.abs(x)) return y < 0 ? BUTTON.UP : BUTTON.DOWN;
  return x < 0 ? BUTTON.LEFT : BUTTON.RIGHT;
}

// The right stick's camera turn this poll, in the orbit's pointer pixels for `dt` seconds.
export const LOOK_SPEED_PX = 520;
export function lookDelta(
  pad,
  dt,
  zone = stickDeadZone,
  { invert = getLookInvert(), speed = LOOK_SPEEDS[getLookSpeed()] } = {},
) {
  const axes = pad?.axes || [];
  if (!(dt > 0)) return null;
  const x = deadZone(axes[2], zone),
    y = deadZone(axes[3], zone);
  if (!x && !y) return null;
  const step = LOOK_SPEED_PX * (Number.isFinite(speed) && speed > 0 ? speed : 1) * Math.min(dt, 0.1);
  return { dx: x * Math.abs(x) * step, dy: (invert ? -1 : 1) * y * Math.abs(y) * step };
}

// Whether any of a pad's buttons is held.
const anyHeld = (pad) => Array.from(pad?.buttons || []).some((b) => buttonHeld(b));

export function pickPad(pads, current = null, ignore = null) {
  const live = Array.from(pads || []).filter((pad) => pad && pad.connected !== false && !ignore?.(pad));
  const standard = live.filter((pad) => pad.mapping === "standard");
  const candidates = standard.length ? standard : live;
  return candidates.find((pad) => padId(pad) === current) || candidates[0] || null;
}

// Polls the browser's gamepads once a frame (ui/input.js calls poll), keeps the driving state and
// fires the button actions on their press edges. `onConnect(pad)` / `onDisconnect(id, { driving })`
// fire as a pad appears or goes (`driving`: it was steering or on a pedal in the last two seconds);
// a pad appears in the poll once the browser exposes it (usually after its first button press).
// With several pads connected, pressing a button on another one hands it the drive.
// `navigate(action)` receives NAVIGATION while blocked; `look(dx, dy)` the right stick whenever
// `canLook()` allows.
export const DRIVING_RECENT_MS = 2000;
export class GamepadInput {
  constructor({
    actions = {},
    onConnect = null,
    onDisconnect = null,
    getPads = null,
    blocked = () => false,
    navigate = null,
    look = null,
    canLook = () => true,
    ignore = null,
    buttonActions = BUTTON_ACTIONS,
    now = () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  } = {}) {
    this.kind = "gamepad";
    this.ignore = ignore;
    this.buttonActions = validateButtonActions(buttonActions).actions;
    this.lastSlipRumble = -Infinity;
    this.actions = actions;
    this.onConnect = onConnect;
    this.onDisconnect = onDisconnect;
    this.getPads =
      getPads || (() => (typeof navigator !== "undefined" && navigator.getGamepads ? navigator.getGamepads() : []));
    this.blocked = blocked;
    this.navigate = navigate;
    this.look = look;
    this.canLook = canLook;
    this.now = now;
    this.state = { ...IDLE };
    this.pad = null; // the id of the pad in use
    this.held = [];
    this.waitForNeutral = false;
    this.resampleButtons = false;
    this.others = new Map(); // other pads' ids → whether any button was held at the last poll
    this.navHeld = null;
    this.wasBlocked = false;
    this.lastDriveAt = -Infinity;
    this.lastPoll = null;
  }

  // The pad's raw stick axes at the last poll (for the controls test), or null without a pad.
  raw() {
    return this.pad && this.rawAxes ? { axes: this.rawAxes.slice(0, 4) } : null;
  }

  // The controls the pad gives now, read without driving anything or firing an action, for the
  // controls test (which is open while the drive is blocked); null without a pad.
  preview() {
    if (!this.pad) return null;
    try {
      const pad = Array.from(this.getPads() || []).find((p) => p && p.connected !== false && padId(p) === this.pad);
      return pad ? readPad(pad) : null;
    } catch {
      return null;
    }
  }

  // Use another button table (validated: an invalid one keeps the defaults).
  setButtonActions(table) {
    const { actions, errors } = validateButtonActions(table);
    this.buttonActions = actions;
    return !errors.length;
  }

  // The family of the pad in use, for button names in the help ("xbox" before one connects).
  family() {
    if (!this.pad) return "xbox";
    try {
      const pad = Array.from(this.getPads() || []).find((p) => p && padId(p) === this.pad);
      return padFamily(pad);
    } catch {
      return "xbox";
    }
  }

  // A light, rate-limited rumble while the tyres slide (`slipping` 0 to 1 from the vehicle model).
  slide(slipping) {
    if (!(slipping > 0.15)) return false;
    const now = this.now();
    if (now - this.lastSlipRumble < 160) return false;
    this.lastSlipRumble = now;
    return this.rumble(Math.min(0.6, 0.15 + 0.5 * slipping), 150);
  }

  // Shake the pad in use: `strength` 0 to 1 for `ms` milliseconds, scaled by the rumble setting.
  // Returns whether it could.
  rumble(strength, ms = 120) {
    const amount = Math.max(0, Math.min(1, (Number(strength) || 0) * RUMBLE_LEVELS[getRumbleLevel()]));
    if (!amount || !this.pad) return false;
    let pad = null;
    try {
      pad = Array.from(this.getPads() || []).find((p) => p && padId(p) === this.pad);
    } catch {
      return false;
    }
    const duration = Math.max(10, Math.min(1000, Number(ms) || 120));
    try {
      const actuator = pad?.vibrationActuator;
      if (actuator?.playEffect) {
        const effect = actuator.effects?.includes?.("trigger-rumble") && !actuator.effects?.includes?.("dual-rumble");
        const played = actuator.playEffect(effect ? "trigger-rumble" : "dual-rumble", {
          duration,
          strongMagnitude: amount,
          weakMagnitude: Math.min(1, amount * 0.6 + 0.2),
          ...(effect ? { leftTrigger: amount, rightTrigger: amount } : {}),
        });
        played?.catch?.(() => {});
        return true;
      }
      const haptic = pad?.hapticActuators?.[0];
      if (haptic?.pulse) {
        haptic.pulse(amount, duration)?.catch?.(() => {});
        return true;
      }
    } catch {
      // A pad can refuse an effect; driving carries on.
    }
    return false;
  }

  // D-pad (or left stick) navigation while blocked: press edges, then a repeat while held.
  // A direction already held as the drive became blocked (it was steering) waits for a release.
  navigateFrom(pad, edges, entering = false) {
    if (!this.navigate) return;
    const now = this.now();
    if (entering) {
      const buttons = pad.buttons || [];
      const held = [BUTTON.UP, BUTTON.DOWN, BUTTON.LEFT, BUTTON.RIGHT].find((i) => buttonHeld(buttons[i]));
      const direction = held ?? stickDirection(pad.axes);
      this.navHeld = direction == null ? null : { button: direction, next: Infinity };
      return;
    }
    for (const i of edges) {
      if (NAVIGATION[i] == null || i === BUTTON.UP || i === BUTTON.DOWN || i === BUTTON.LEFT || i === BUTTON.RIGHT)
        continue;
      this.navigate(NAVIGATION[i]);
    }
    const buttons = pad.buttons || [];
    const dpad = [BUTTON.UP, BUTTON.DOWN, BUTTON.LEFT, BUTTON.RIGHT].find((i) => buttonHeld(buttons[i]));
    const direction = dpad ?? stickDirection(pad.axes);
    if (direction == null) {
      this.navHeld = null;
      return;
    }
    if (this.navHeld?.button !== direction) {
      this.navHeld = { button: direction, next: now + NAV_REPEAT_DELAY_MS };
      this.navigate(NAVIGATION[direction]);
    } else if (now >= this.navHeld.next) {
      this.navHeld.next = now + NAV_REPEAT_MS;
      this.navigate(NAVIGATION[direction]);
    }
  }

  // Another connected pad whose button has just gone down, which then takes over the drive.
  claimant(pads) {
    let claim = null;
    const seen = new Set();
    // pickPad keeps to standard layouts while one is connected, so only such a pad may claim then.
    const standardLive = pads.some(
      (pad) => pad && pad.connected !== false && pad.mapping === "standard" && !this.ignore?.(pad),
    );
    for (const pad of pads) {
      if (!pad || pad.connected === false || this.ignore?.(pad)) continue;
      const id = padId(pad);
      seen.add(id);
      if (id === this.pad) continue;
      const held = anyHeld(pad);
      // (a pad seen for the first time with a button down does not take over: it may be stuck;
      // nor does any pad before one is in use, when pickPad chooses)
      const eligible = !standardLive || pad.mapping === "standard";
      if (this.pad && held && eligible && this.others.get(id) === false && !claim) claim = pad;
      this.others.set(id, held);
    }
    for (const id of this.others.keys()) if (!seen.has(id)) this.others.delete(id);
    return claim;
  }
  release() {
    this.state = { ...IDLE };
    this.waitForNeutral = true;
    this.resampleButtons = true;
  }
  poll() {
    let pad = null;
    let pads = [];
    const now = this.now();
    const dt = this.lastPoll == null ? 0 : Math.max(0, (now - this.lastPoll) / 1000);
    this.lastPoll = now;
    try {
      pads = Array.from(this.getPads() || []).filter((p) => p && p.connected !== false && !this.ignore?.(p));
      pad = this.claimant(pads) || pickPad(pads, this.pad);
    } catch {
      pad = null;
    }
    const id = pad ? padId(pad) : null;
    if (id !== this.pad) {
      const before = this.pad;
      const stillThere = !!before && pads.some((p) => padId(p) === before);
      this.pad = id;
      this.others.delete(id);
      if (before && stillThere) this.others.set(before, true);
      this.waitForNeutral ||= this.blocked() || before !== null;
      this.resampleButtons = false;
      this.navHeld = null;
      this.held = pad ? pressedEdges([], pad.buttons).held : [];
      const driving = now - this.lastDriveAt < DRIVING_RECENT_MS;
      this.lastDriveAt = -Infinity;
      if (before && !stillThere && this.onDisconnect) this.onDisconnect(before, { driving });
      if (pad && this.onConnect) this.onConnect(pad, { switched: !!stillThere });
      this.state = { ...IDLE };
      return this.state; // (the buttons already held as it appears fire nothing)
    }
    if (!pad) {
      this.state = { ...IDLE };
      return this.state;
    }
    this.rawAxes = Array.from(pad.axes || []);
    const { edges, held } = pressedEdges(this.held, pad.buttons);
    const resample = this.resampleButtons;
    this.resampleButtons = false;
    this.held = held;
    if (this.look && this.canLook()) {
      const turn = lookDelta(pad, dt);
      if (turn) this.look(turn.dx, turn.dy);
    }
    if (this.blocked()) {
      // (Input releases every source on each blocked frame, so a release does not mean "entering")
      const entering = !this.wasBlocked;
      this.wasBlocked = true;
      this.waitForNeutral = true;
      this.state = { ...IDLE };
      this.navigateFrom(pad, entering ? [] : edges, entering);
      return this.state;
    }
    this.wasBlocked = false;
    this.navHeld = null;
    const state = readPad(pad);
    if (this.waitForNeutral) {
      this.waitForNeutral = !!(state.steer || state.throttle || state.brake || state.hardBrake);
      if (this.waitForNeutral) return this.state;
    }
    this.state = state;
    if (state.steer || state.throttle || state.brake || state.hardBrake) this.lastDriveAt = now;
    if (resample) return state;
    for (const i of edges) {
      const name = this.buttonActions[i];
      if (name && typeof this.actions[name] === "function") this.actions[name]();
      if (this.blocked()) {
        this.release();
        break;
      }
    }
    return this.state;
  }
}
