// Gamepad additions (static/js/ui/gamepad.js, focus-nav.js): pad families and their button names,
// remappable buttons with swaps, the stick clicks, swapped triggers, rumble strength, slide rumble,
// the camera stick's inversion and speed, wheels left to the wheel source, tab switching in dialogs
// and the raw axes for the controls test.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_gamepad.mjs
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
store.set("jev-gamepad-rumble", "bogus");
globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const g = await import("../static/js/ui/gamepad.js");
const {
  BUTTON,
  BUTTON_ACTIONS,
  GamepadInput,
  NAVIGATION,
  REMAPPABLE_BUTTONS,
  assignButton,
  buttonName,
  connectMessage,
  getRumbleLevel,
  lookDelta,
  padFamily,
  pickPad,
  readPad,
  setLookInvert,
  setLookSpeed,
  setPedalLayout,
  setRumbleLevel,
  validateButtonActions,
} = g;
const { switchTab } = await import("../static/js/ui/focus-nav.js");
const { isWheel } = await import("../static/js/ui/wheel.js");

const button = (value = 0) => ({ value, pressed: value >= 0.5 });
function pad({
  axes = [0, 0, 0, 0],
  buttons = {},
  id = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
  index = 0,
  mapping = "standard",
  extra = {},
} = {}) {
  return {
    id,
    index,
    mapping,
    connected: true,
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => buttons[i] ?? button(0)),
    ...extra,
  };
}

// Families from the browser's id, and their names for each button position.
assert.equal(padFamily(pad()), "xbox");
assert.equal(
  padFamily(pad({ id: "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)" })),
  "playstation",
);
assert.equal(padFamily(pad({ id: "054c-09cc-Wireless Controller" })), "playstation");
assert.equal(padFamily(pad({ id: "Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)" })), "nintendo");
assert.equal(padFamily(pad({ id: "8BitDo SN30 Pro" })), "generic");
assert.equal(padFamily(null), "generic");
assert.equal(buttonName(BUTTON.A, "playstation"), "Cross");
assert.equal(buttonName(BUTTON.RT, "playstation"), "R2");
assert.equal(buttonName(BUTTON.A, "nintendo"), "B", "a Nintendo pad's bottom button is B");
assert.equal(buttonName(BUTTON.B, "nintendo"), "A");
assert.equal(buttonName(BUTTON.Y, "xbox"), "Y");
assert.equal(buttonName(BUTTON.MENU, "generic"), "Menu");
assert.equal(buttonName(14, "xbox"), "Button 14");
// The connection notice speaks the pad's own names, and follows swapped triggers.
assert.equal(connectMessage(pad()), "GAMEPAD CONNECTED · Xbox Wireless Controller · RT go, LT brake, Y autopilot");
assert.match(
  connectMessage(pad({ id: "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c)" })),
  /R2 go, L2 brake, Triangle autopilot$/,
);

// A stored rumble level that is not a level falls back to normal.
assert.equal(getRumbleLevel(), "normal");

// The button table: defaults, validation and swaps.
assert.equal(BUTTON_ACTIONS[BUTTON.LS], "status", "left stick click reads the status");
assert.equal(BUTTON_ACTIONS[BUTTON.RS], "recenter", "right stick click recentres the camera");
assert.ok(
  !REMAPPABLE_BUTTONS.includes(BUTTON.A) && !REMAPPABLE_BUTTONS.includes(BUTTON.RT),
  "A and the triggers drive",
);
assert.deepEqual(validateButtonActions({}).errors, []);
assert.equal(validateButtonActions({}).actions[BUTTON.Y], "autopilot", "missing buttons keep their defaults");
for (const bad of [null, [], "x", { [BUTTON.Y]: "fly" }, { [BUTTON.A]: "horn" }, { [BUTTON.X]: "horn" }]) {
  const result = validateButtonActions(bad);
  assert.ok(result.errors.length > 0, `${JSON.stringify(bad)} is refused`);
  assert.equal(result.actions[BUTTON.B], "horn", "and the defaults stand");
}
const swapped = assignButton(validateButtonActions({}).actions, BUTTON.X, "horn");
assert.equal(swapped[BUTTON.X], "horn");
assert.equal(swapped[BUTTON.B], "camera", "B takes X's old action");
assert.deepEqual(validateButtonActions(swapped).errors, []);
const freed = assignButton(swapped, BUTTON.MENU, "none");
assert.equal(freed[BUTTON.MENU], "none");
assert.equal(assignButton(freed, BUTTON.A, "horn"), freed, "a driving button cannot take an action");

// A remapped table fires its actions; the stick clicks fire theirs.
let clock = 0;
const fired = [];
const actions = Object.fromEntries(Object.keys(g.PAD_ACTION_LABELS).map((name) => [name, () => fired.push(name)]));
let pads = [pad()];
const input = new GamepadInput({ getPads: () => pads, actions, now: () => clock });
input.poll();
assert.equal(input.setButtonActions(swapped), true);
const tap = (b) => {
  pads = [pad({ buttons: { [b]: button(1) } })];
  input.poll();
  pads = [pad()];
  input.poll();
};
tap(BUTTON.X);
tap(BUTTON.B);
tap(BUTTON.LS);
tap(BUTTON.RS);
assert.deepEqual(fired, ["horn", "camera", "status", "recenter"]);
assert.equal(input.setButtonActions({ [BUTTON.Y]: "bogus" }), false, "an invalid table keeps the defaults");
tap(BUTTON.X);
assert.equal(fired.at(-1), "camera");
assert.equal(input.family(), "xbox");
assert.deepEqual(input.raw().axes, [0, 0, 0, 0]);
// The controls test reads the pad afresh (it is open while the drive is blocked): full right stick.
pads = [pad({ axes: [1, 0, 0, 0] })];
assert.equal(input.preview().steer, 1);
pads = [pad()];
assert.equal(new GamepadInput({ getPads: () => [] }).preview(), null, "no pad, nothing to preview");

// Swapped triggers: LT accelerates, RT brakes.
const both = pad({ buttons: { [BUTTON.RT]: button(0.8), [BUTTON.LT]: button(0.3) } });
const standard = readPad(both);
setPedalLayout("swapped");
const flipped = readPad(both);
assert.ok(flipped.throttle < standard.throttle && flipped.brake > standard.brake);
assert.equal(Math.round(flipped.brake * 100), Math.round(standard.throttle * 100));
assert.match(connectMessage(pad()), /LT go, RT brake/);
assert.equal(setPedalLayout("sideways"), "swapped", "an unknown layout is refused");
setPedalLayout("standard");
assert.equal(store.get("jev-gamepad-pedals"), "standard", "the layout is saved");

// Rumble strength scales every effect, and off sends none.
const effects = [];
pads = [pad({ extra: { vibrationActuator: { effects: ["dual-rumble"], playEffect: (_type, o) => effects.push(o) } } })];
input.poll();
input.poll();
setRumbleLevel("light");
assert.equal(input.rumble(0.8, 100), true);
assert.ok(Math.abs(effects.at(-1).strongMagnitude - 0.4) < 1e-9);
setRumbleLevel("strong");
input.rumble(0.5, 100);
assert.ok(Math.abs(effects.at(-1).strongMagnitude - 0.75) < 1e-9);
setRumbleLevel("off");
assert.equal(input.rumble(1, 100), false, "off: no rumble");
setRumbleLevel("normal");
// Slide rumble: only past a light slip, at most every 160 ms.
const count = effects.length;
assert.equal(input.slide(0.1), false);
clock = 1000;
assert.equal(input.slide(0.6), true);
clock = 1100;
assert.equal(input.slide(0.6), false, "rate-limited");
clock = 1200;
assert.equal(input.slide(0.6), true);
assert.equal(effects.length, count + 2);

// The camera stick: inverted vertical and its speed.
const look = pad({ axes: [0, 0, 1, 1] });
const plain = lookDelta(look, 0.05);
setLookInvert(true);
assert.ok(lookDelta(look, 0.05).dy === -plain.dy && lookDelta(look, 0.05).dx === plain.dx);
setLookInvert(false);
setLookSpeed("fast");
assert.ok(Math.abs(lookDelta(look, 0.05).dx - plain.dx * 1.8) < 1e-9);
setLookSpeed("normal");
assert.ok(Math.abs(lookDelta(look, 0.05, 0.15, { speed: 0.5 }).dx - plain.dx * 0.5) < 1e-9);

// Wheels are left to the wheel source: the pad source neither picks nor drives with one.
const wheel = pad({ id: "G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)", index: 1, mapping: "" });
assert.equal(isWheel(wheel), true);
assert.equal(pickPad([wheel, pad({ index: 2 })], null, isWheel).index, 2);
assert.equal(pickPad([wheel], null, isWheel), null);
const padOnly = new GamepadInput({ getPads: () => [wheel], ignore: isWheel, now: () => clock });
padOnly.poll();
assert.equal(padOnly.pad, null, "a lone wheel is not a gamepad");

// LB and RB switch a dialog's tabs.
assert.equal(NAVIGATION[BUTTON.LB], "previousTab");
assert.equal(NAVIGATION[BUTTON.RB], "nextTab");
const clicks = [];
const tab = (name, selected) => ({
  name,
  disabled: false,
  getAttribute: (a) => (a === "aria-selected" ? String(selected) : null),
  closest: () => null,
  getClientRects: () => [1],
  click: () => clicks.push(name),
  focus: () => {},
});
globalThis.getComputedStyle = () => ({ visibility: "visible" });
const tabs = [tab("world", false), tab("controls", true), tab("agents", false)];
const root = { querySelector: () => ({ querySelectorAll: () => tabs }) };
assert.equal(switchTab(root, 1).name, "agents");
assert.equal(switchTab(root, -1).name, "world");
assert.deepEqual(clicks, ["agents", "world"]);
assert.equal(switchTab({ querySelector: () => null }, 1), null, "no tab list, no switch");

console.log("Pad families and names, button remapping, stick clicks, triggers, rumble, look, wheels and tabs passed.");
process.exit(0);
