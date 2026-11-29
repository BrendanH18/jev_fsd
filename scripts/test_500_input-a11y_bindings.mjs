// Remappable driving keys (static/js/ui/key-bindings.js) and the keyboard path through them
// (ui/input.js): validation, conflicts, persistence, the analog invariants and source guards.
//   node --experimental-default-type=module scripts/test_500_input-a11y_bindings.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const {
  DEFAULT_BINDINGS,
  DRIVE_ACTIONS,
  bindingConflict,
  bindingsPreference,
  copyBindings,
  keyLabel,
  normalizeKey,
  rebind,
  sameBindings,
  spokenKey,
  validateBindings,
} = await import("../static/js/ui/key-bindings.js");
const { Input, SHORTCUT_KEYS } = await import("../static/js/ui/input.js");

// Keys a binding may hold.
assert.equal(normalizeKey("W"), "w");
assert.equal(normalizeKey("ArrowUp"), "arrowup");
assert.equal(normalizeKey(" "), " ");
assert.equal(normalizeKey("Home"), "home");
assert.equal(normalizeKey("é"), "é", "a layout's own letters can drive");
for (const reserved of ["Escape", "Tab", "Enter", "?", "/", "F5", "Shift", "Dead", "Unidentified", "", null, 3])
  assert.equal(normalizeKey(reserved), null, `${String(reserved)} is never a driving key`);
assert.equal(keyLabel(" "), "Space");
assert.equal(keyLabel("arrowleft"), "←");
assert.equal(keyLabel("k"), "K");
assert.equal(spokenKey("arrowleft"), "Left arrow");

// The defaults validate, and every shortcut is reserved from them.
assert.equal(validateBindings(DEFAULT_BINDINGS, SHORTCUT_KEYS).errors.length, 0);
assert.ok(SHORTCUT_KEYS.includes("k"), "the status readout key is a shortcut");
for (const key of ["+", "=", "-", "_"]) {
  const zoomKey = validateBindings({ ...DEFAULT_BINDINGS, throttle: [key] }, SHORTCUT_KEYS);
  assert.ok(zoomKey.errors.length > 0, `${key} zooms the 360° camera, so no driving key may take it`);
}
for (const action of DRIVE_ACTIONS)
  for (const key of DEFAULT_BINDINGS[action]) assert.ok(!SHORTCUT_KEYS.includes(key), `${key} is not a shortcut`);

// Corrupt tables fall back to the defaults with a reason each.
const fallback = (raw) => {
  const result = validateBindings(raw, SHORTCUT_KEYS);
  return { same: sameBindings(result.bindings, DEFAULT_BINDINGS), errors: result.errors.length };
};
for (const raw of [
  null,
  [],
  "w",
  { ...copyBindings(), throttle: [] },
  { ...copyBindings(), throttle: ["w", "x", "y"] },
]) {
  const { same, errors } = fallback(raw);
  assert.ok(same && errors > 0);
}
assert.ok(fallback({ ...copyBindings(), brake: ["w"] }).errors > 0, "one key cannot drive two controls");
assert.ok(fallback({ ...copyBindings(), brake: ["c"] }).errors > 0, "a shortcut cannot drive");
assert.ok(fallback({ ...copyBindings(), brake: ["Escape"] }).errors > 0, "unnormalised or reserved keys are refused");
assert.ok(fallback({ ...copyBindings(), extra: ["z"] }).errors > 0, "unknown controls are refused");
assert.ok(fallback({ ...copyBindings(), hardBrake: [" ", " "] }).errors > 0, "a key cannot fill both slots");

// Conflicts name what holds the key.
const defaults = copyBindings();
assert.equal(bindingConflict(defaults, "throttle", 0, "c", SHORTCUT_KEYS).kind, "shortcut");
assert.equal(bindingConflict(defaults, "throttle", 0, "s", SHORTCUT_KEYS).kind, "drive");
assert.equal(bindingConflict(defaults, "throttle", 0, "s", SHORTCUT_KEYS).action, "brake");
assert.match(bindingConflict(defaults, "throttle", 0, "arrowup", SHORTCUT_KEYS).message, /other key/);
assert.equal(bindingConflict(defaults, "throttle", 1, "arrowup", SHORTCUT_KEYS), null, "re-pressing a slot's own key");
assert.equal(bindingConflict(defaults, "throttle", 0, "Tab", SHORTCUT_KEYS).kind, "reserved");

// Rebinding returns a new table and never leaves the first slot empty.
const zqsd = rebind(rebind(defaults, "throttle", 0, "Z", SHORTCUT_KEYS).bindings, "left", 0, "q", SHORTCUT_KEYS);
assert.equal(zqsd.error, "Q is already a shortcut. Choose another key.");
const azerty = rebind(defaults, "throttle", 0, "Z", SHORTCUT_KEYS).bindings;
assert.equal(azerty.throttle.join(), "z,arrowup");
assert.equal(defaults.throttle.join(), "w,arrowup", "the old table is untouched");
assert.equal(rebind(defaults, "hardBrake", 1, "b", SHORTCUT_KEYS).bindings.hardBrake.join(), " ,b");
assert.equal(rebind(azerty, "throttle", 1, null, SHORTCUT_KEYS).bindings.throttle.join(), "z");
assert.ok(rebind(azerty, "throttle", 0, null, SHORTCUT_KEYS).error);
assert.ok(rebind(azerty, "fly", 0, "f", SHORTCUT_KEYS).error);

// Persistence: defaults clear the stored entry; a tampered entry reads as the defaults.
const entries = new Map();
const storage = {
  getItem: (key) => entries.get(key) ?? null,
  setItem: (key, value) => entries.set(key, value),
  removeItem: (key) => entries.delete(key),
};
const prefs = bindingsPreference(SHORTCUT_KEYS, storage);
assert.ok(sameBindings(prefs.read(), DEFAULT_BINDINGS));
assert.equal(prefs.write(azerty), true);
assert.equal(prefs.read().throttle[0], "z");
prefs.write(copyBindings());
assert.equal(entries.size, 0, "saving the defaults removes the stored keys");
entries.set("jev-fsd-ui-driving-keys", JSON.stringify({ ...azerty, brake: ["z"] }));
assert.ok(sameBindings(prefs.read(), DEFAULT_BINDINGS), "a conflicting stored table is not used");

// Input drives with the remapped keys, and the old ones stop driving.
function key(type, value, options = {}) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { key: value }, options);
  window.dispatchEvent(event);
  return event.defaultPrevented;
}
let statusReads = 0;
const input = new Input({ status: () => statusReads++ });
assert.equal(input.setBindings(azerty), true);
assert.equal(key("keydown", "Z", { code: "KeyW" }), true);
assert.equal(input.throttle, 1);
key("keyup", "z", { code: "KeyW" });
assert.equal(input.throttle, 0);
assert.equal(key("keydown", "w", { code: "KeyW" }), false, "an unbound old key no longer drives");
assert.equal(input.throttle, 0);
key("keyup", "w", { code: "KeyW" });
key("keydown", "ArrowUp");
assert.equal(input.setBindings(copyBindings()), true);
assert.equal(input.throttle, 0, "changing keys releases anything held");
key("keyup", "ArrowUp");
assert.equal(input.setBindings({ throttle: ["c"] }), false, "an invalid table is refused");
assert.equal(input.bindings.throttle[0], "w", "and the keys in use stay");
assert.equal(key("keydown", "k"), true);
assert.equal(statusReads, 1, "K reads the driving status");

// Analog invariant: a boolean from any source drives exactly as 1 and 0.
const boolInput = new Input({});
boolInput.addSource({ state: { steer: true, throttle: true, brake: false, hardBrake: true } });
boolInput.poll();
assert.equal(boolInput.throttle, 1);
assert.equal(boolInput.brake, 0);
assert.equal(boolInput.right, 1);
assert.equal(boolInput.hardBrake, true);
const numInput = new Input({});
numInput.addSource({ state: { steer: 1, throttle: 1, brake: 0, hardBrake: 1 } });
numInput.poll();
assert.equal(
  [numInput.throttle, numInput.brake, numInput.right, numInput.hardBrake].join(),
  [boolInput.throttle, boolInput.brake, boolInput.right, boolInput.hardBrake].join(),
  "true and 1 drive identically",
);

// Malformed sources are refused when added, not on every frame.
assert.throws(() => boolInput.addSource(null), TypeError);
assert.throws(() => boolInput.addSource(7), TypeError);
assert.throws(() => boolInput.addSource({ poll: "yes" }), /poll must be a function/);
assert.throws(() => boolInput.addSource({ state: {}, release: 1 }), /release must be a function/);
assert.equal(boolInput.sources.length, 1);

console.log("Driving key bindings, remapped keyboard input and input source guards passed.");
