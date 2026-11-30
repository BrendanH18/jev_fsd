// The input core (static/js/ui/input.js) and key tables (key-bindings.js): the last device used,
// removing a source, smooth keyboard steering, the sticky accelerator, the per-device description
// for the controls test (input-monitor.js), key presets and swapping keys between controls, with
// the analog invariant kept: with the assists off a key still drives exactly as 1.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_input.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
let dialog = false;
document.querySelector = () => (dialog ? { open: true } : null);

const { Input, SHORTCUT_KEYS } = await import("../static/js/ui/input.js");
const { BINDING_PRESETS, DEFAULT_BINDINGS, matchBindingPreset, rebind, validateBindings } = await import(
  "../static/js/ui/key-bindings.js"
);
const { monitorRows, pedalText, steerText } = await import("../static/js/ui/input-monitor.js");

const key = (type, value, options = {}) => {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { key: value }, options);
  window.dispatchEvent(event);
  return event;
};
const down = (k, o) => key("keydown", k, o);
const up = (k, o) => key("keyup", k, o);

let autopilots = 0;
const actions = { autopilot: () => autopilots++, shortcutsEnabled: () => true };
const input = new Input(actions);
let clock = 0;
input.now = () => clock;
const devices = [];
input.onDevice = (kind) => devices.push(kind);

// With the assists off a key is exactly 1, true and false exactly 1 and 0.
down("w");
assert.equal(input.throttle, 1);
assert.deepEqual(devices, ["keyboard"], "the keyboard is the last device");
up("w");
const fake = { kind: "gamepad", state: { steer: 0, throttle: 0, brake: 0, hardBrake: false } };
input.addSource(fake);
fake.state = { steer: true, throttle: false, brake: 0, hardBrake: false };
input.poll();
assert.equal(input.right, 1);
assert.equal(input.throttle, 0);
assert.deepEqual(devices, ["keyboard", "gamepad"], "a source that drives becomes the last device");
input.poll();
assert.equal(devices.length, 2, "the same device again is not news");
// describe(): every device's request and the combined controls.
down("a");
const d = input.describe();
assert.equal(d.keyboard.steer, -1);
assert.equal(d.sources[0].kind, "gamepad");
assert.equal(d.sources[0].state.steer, 1);
assert.equal(d.combined.steer, 0, "left key and right stick cancel");
assert.equal(d.lastDevice, "keyboard");
up("a");
assert.equal(monitorRows(d).length, 2);
assert.equal(monitorRows(null).length, 0);
// A source that can preview is read afresh: the controls test is open while the drive is blocked and
// the source's own state is idle.
const blockedWheel = {
  kind: "wheel",
  state: { steer: 0, throttle: 0, brake: 0, hardBrake: false },
  preview: () => ({ steer: -0.5, throttle: 0.4, brake: 0, hardBrake: false }),
};
input.addSource(blockedWheel);
const previewed = input.describe().sources.find((s) => s.kind === "wheel").state;
assert.equal(previewed.steer, -0.5);
assert.equal(previewed.throttle, 0.4);
assert.equal(input.removeSource(blockedWheel), true);
assert.equal(steerText(-0.35), "35% left");
assert.equal(steerText(0), "centred");
assert.equal(steerText(1), "100% right");
assert.equal(pedalText(0.5), "50%");
// removeSource lets go and stops polling it.
let released = 0;
fake.release = () => released++;
assert.equal(input.removeSource(fake), true);
assert.equal(released, 1);
assert.equal(input.removeSource(fake), false);
input.poll();
assert.equal(input.right, 0, "a removed source no longer steers");

// Smooth keyboard steering: ramps to full lock over the set time and back twice as fast.
assert.equal(input.setSteerRamp(0.5), 0.5);
input.poll();
down("d");
clock = 100;
input.poll();
assert.ok(Math.abs(input.right - 0.2) < 1e-9, `0.1 s of a 0.5 s ramp is 0.2 (${input.right})`);
clock = 400;
input.poll();
assert.ok(Math.abs(input.right - 0.7) < 1e-9, "a long frame steps at most a quarter second");
clock = 600;
input.poll();
assert.equal(input.right, 1, "full lock, and no further");
up("d");
clock = 700;
input.poll();
assert.ok(Math.abs(input.right - 0.6) < 1e-9, "centring is twice as fast");
down("a");
clock = 800;
input.poll();
assert.ok(Math.abs(input.right - 0.2) < 1e-9, "reversing the wheel passes through the centre");
clock = 1000;
input.poll();
assert.ok(input.left > 0 && input.right === 0);
dialog = true;
input.poll();
assert.equal(input.left, 0, "a dialog lets go at once");
dialog = false;
up("a");
assert.equal(input.setSteerRamp(0), 0);
down("a");
assert.equal(input.left, 1, "off again: the key is 1 at once");
up("a");
assert.equal(input.setSteerRamp(-3), 0);
assert.equal(input.setSteerRamp(9), 2, "capped at two seconds");
input.setSteerRamp(0);

// The sticky accelerator: one tap holds, a second lets go; a brake, Escape, autopilot or blur too.
input.setSticky(true);
down("w");
up("w");
assert.equal(input.throttle, 1, "held after the key is up");
assert.equal(input.describe().latched, true);
down("w");
up("w");
assert.equal(input.throttle, 0, "a second tap lets go");
down("arrowup");
up("arrowup");
down("s");
assert.equal(input.throttle, 0, "braking lets go");
assert.equal(input.brake, 1);
up("s");
down("w");
up("w");
down("Escape");
assert.equal(input.throttle, 0, "Escape lets go");
down("w");
up("w");
actions.autopilot();
assert.equal(autopilots, 1);
assert.equal(input.throttle, 0, "switching autopilot lets go, so the next frame does not take over again");
down("w");
up("w");
window.dispatchEvent(new Event("blur"));
assert.equal(input.throttle, 0, "a blur lets go");
window.dispatchEvent(new Event("focus"));
down("w", { repeat: true });
assert.equal(input.throttle, 0, "an auto-repeat does not latch");
input.setSticky(false);
down("w");
assert.equal(input.throttle, 1);
up("w");
assert.equal(input.throttle, 0, "off: the key drives only while held");

// Key presets validate, and a table names its preset.
for (const [name, preset] of Object.entries(BINDING_PRESETS)) {
  assert.deepEqual(validateBindings(preset.bindings, SHORTCUT_KEYS).errors, [], `${name} is a legal table`);
  assert.equal(matchBindingPreset(preset.bindings), name);
}
assert.equal(matchBindingPreset(DEFAULT_BINDINGS), "standard");
const custom = rebind(DEFAULT_BINDINGS, "throttle", 0, "z", SHORTCUT_KEYS).bindings;
assert.equal(matchBindingPreset(custom), null);
input.setBindings(BINDING_PRESETS.numpad.bindings);
down("8");
assert.equal(input.throttle, 1, "the number pad drives");
up("8");
input.setBindings(DEFAULT_BINDINGS);
// Swapping a key that another control already has.
const refused = rebind(DEFAULT_BINDINGS, "throttle", 0, "a", SHORTCUT_KEYS);
assert.equal(refused.conflict.kind, "drive");
const swap = rebind(DEFAULT_BINDINGS, "throttle", 0, "a", SHORTCUT_KEYS, { swap: true });
assert.equal(swap.swapped, "left");
assert.deepEqual(swap.bindings.throttle, ["a", "arrowup"]);
assert.deepEqual(swap.bindings.left, ["w", "arrowleft"], "steer left takes W");
assert.deepEqual(validateBindings(swap.bindings, SHORTCUT_KEYS).errors, []);
// into an empty second slot: the other control gives the key up (it keeps its first key)
const arrowsOnly = BINDING_PRESETS.arrows.bindings;
const moved = rebind(DEFAULT_BINDINGS, "brake", 1, "arrowleft", SHORTCUT_KEYS, { swap: true });
assert.deepEqual(moved.bindings.left, ["a", "arrowdown"], "a filled slot trades");
const intoEmpty = rebind(arrowsOnly, "throttle", 1, "arrowdown", SHORTCUT_KEYS, { swap: true });
assert.ok(intoEmpty.error, "a swap that would empty a first key is refused");
assert.equal(
  rebind(DEFAULT_BINDINGS, "throttle", 0, "c", SHORTCUT_KEYS, { swap: true }).conflict.kind,
  "shortcut",
  "shortcuts never swap",
);

console.log("Last device, removeSource, smooth steering, sticky accelerator, description, presets and swaps passed.");
process.exit(0);
