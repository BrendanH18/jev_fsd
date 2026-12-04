// Manual driving aids and the new keys (ui/manual-assists.js, ui/input.js, ui/gamepad.js), without
// a browser.
// node --experimental-default-type=module scripts/test_k3_hud-input-a11y_input.mjs
import { PAD_ACTION_LABELS, assignButton, validateButtonActions } from "../static/js/ui/gamepad.js";
import { Input, SHORTCUT_KEYS } from "../static/js/ui/input.js";
import {
  CRUISE_MIN_MPS,
  CRUISE_STEP_MPS,
  CruiseControl,
  LIMITER_BAND_MPS,
  ManualAssists,
  limitThrottle,
  speedSteer,
} from "../static/js/ui/manual-assists.js";
import assert from "./safe_assert.mjs";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;
function key(type, value) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { key: value });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

test("the speed limiter eases the accelerator off at the limit and leaves the rest alone", () => {
  const limit = 50 / 3.6;
  assert.equal(limitThrottle(1, 5, limit), 1);
  assert.equal(limitThrottle(0.6, limit + 0.3 - LIMITER_BAND_MPS, limit), 0.6);
  assert.equal(close(limitThrottle(1, limit + 0.3 - LIMITER_BAND_MPS / 2, limit), 0.5), true);
  assert.equal(limitThrottle(1, limit + 0.3, limit), 0);
  assert.equal(limitThrottle(1, limit + 5, limit), 0);
  // (no limit known, reversing and no accelerator: untouched)
  assert.equal(limitThrottle(1, 30, null), 1);
  assert.equal(limitThrottle(1, 30, 0), 1);
  assert.equal(limitThrottle(1, -3, limit), 1);
  assert.equal(limitThrottle(0, 30, limit), 0);
  assert.equal(limitThrottle(true, 5, limit), true);
});

test("steering turns less at speed: full lock to 8 m/s, 45% at 25 m/s and above", () => {
  assert.equal(speedSteer(1, 0), 1);
  assert.equal(speedSteer(1, 8), 1);
  assert.equal(close(speedSteer(1, 16.5), 0.725), true);
  assert.equal(close(speedSteer(1, 25), 0.45), true);
  assert.equal(close(speedSteer(1, 40), 0.45), true);
  assert.equal(close(speedSteer(0.5, -25), 0.225), true);
  assert.equal(speedSteer(1, NaN), 1);
  assert.equal(speedSteer(0, 30), 0);
});

test("cruise control holds its speed, yields to the accelerator and stops for the brake", () => {
  const cruise = new CruiseControl();
  assert.equal(cruise.active, false);
  assert.deepEqual(cruise.apply({ throttle: 0.4, brake: 0 }, 10), { throttle: 0.4, brake: 0 });
  assert.equal(cruise.set(2), null); // (too slow to hold)
  assert.equal(cruise.set(NaN), null);
  assert.equal(cruise.set(12), 12);
  assert.equal(cruise.active, true);
  // (under the set speed: accelerator; at it: a light hold; well over: no accelerator, light brake)
  assert.equal(cruise.apply({}, 8).throttle, 1);
  assert.equal(close(cruise.apply({}, 12).throttle, 0.12), true);
  assert.equal(cruise.apply({}, 12).brake, 0);
  assert.equal(cruise.apply({}, 13).throttle, 0);
  assert.equal(cruise.apply({}, 13).brake, 0);
  assert.equal(close(cruise.apply({}, 15).brake, 0.2), true);
  assert.equal(cruise.apply({}, 30).brake, 0.4);
  // (the accelerator held by hand overrides the hold and never brakes)
  assert.deepEqual(cruise.apply({ throttle: 0.9 }, 15), { throttle: 0.9, brake: 0 });
  // (a brake by hand cancels, and passes through)
  assert.deepEqual(cruise.apply({ throttle: 0, brake: 0.3 }, 12), { throttle: 0, brake: 0.3 });
  assert.equal(cruise.active, false);
  cruise.set(12);
  cruise.apply({ hardBrake: true }, 12);
  assert.equal(cruise.active, false);
  assert.equal(cruise.cancel(), false);
});

test("the set speed moves by 5 km/h a tap and never under the least it holds", () => {
  const cruise = new CruiseControl();
  assert.equal(cruise.adjust(1), null);
  cruise.set(10);
  assert.equal(close(cruise.adjust(1), 10 + CRUISE_STEP_MPS), true);
  assert.equal(close(cruise.adjust(-2), 10 - CRUISE_STEP_MPS), true);
  assert.equal(cruise.adjust(-20), CRUISE_MIN_MPS);
  assert.equal(close(CRUISE_STEP_MPS * 3.6, 5), true);
});

test("the assists work as one filter, and with everything off they pass input through", () => {
  const state = { limiter: false, speedSteer: false, speed: 20, limit: 50 / 3.6 };
  const assists = new ManualAssists(() => state);
  assert.deepEqual(assists.pedals({ throttle: 0.7, brake: 0.2 }), { throttle: 0.7, brake: 0.2 });
  assert.equal(assists.steer(0.8), 0.8);
  state.limiter = true;
  assert.equal(assists.pedals({ throttle: 1, brake: 0 }).throttle, 0);
  state.speedSteer = true;
  assert.equal(assists.steer(1) < 0.75, true);
  // (cruise under the limiter: the limiter still closes the accelerator past the limit)
  state.speed = 10;
  assists.cruise.set(20);
  assert.equal(assists.pedals({ throttle: 0, brake: 0 }).throttle, 1);
  state.speed = 15;
  assert.equal(assists.pedals({ throttle: 0, brake: 0 }).throttle, 0);
  assert.deepEqual(new ManualAssists().pedals({ throttle: 0.3, brake: 0 }), { throttle: 0.3, brake: 0 });
});

const fired = [];
const action = (name) => () => fired.push(name);
const input = new Input({
  lastNotice: action("lastNotice"),
  settings: action("settings"),
  tripStatus: action("tripStatus"),
  cruise: action("cruise"),
  cruiseSlower: action("cruiseSlower"),
  cruiseFaster: action("cruiseFaster"),
  focusMode: action("focusMode"),
});

test("Y, G, U, N, F, 7 and 9 are one-key shortcuts", () => {
  const keys = ["y", "g", "u", "n", "7", "9", "f"];
  for (const k of keys) assert.equal(SHORTCUT_KEYS.includes(k), true, k);
  for (const k of keys) {
    assert.equal(key("keydown", k), true, k);
    key("keyup", k);
  }
  assert.deepEqual(fired, [
    "lastNotice",
    "settings",
    "tripStatus",
    "cruise",
    "cruiseSlower",
    "cruiseFaster",
    "focusMode",
  ]);
  // (capitals, as with Caps Lock on, reach the same actions)
  key("keydown", "N");
  key("keyup", "N");
  assert.equal(fired.at(-1), "cruise");
  // (Z and B stay free for driving keys, and the brackets for photo mode)
  for (const k of ["z", "b", "[", "]"]) assert.equal(SHORTCUT_KEYS.includes(k), false, k);
});

test("with no assist set the controls are exactly what was asked for", () => {
  assert.equal(input.assist, null);
  key("keydown", "w");
  key("keydown", "a");
  assert.equal(input.throttle, 1);
  assert.equal(input.left, 1);
  assert.equal(input.rawThrottle, 1);
  assert.equal(input.anyDriving, true);
  key("keyup", "w");
  key("keyup", "a");
  assert.equal(input.throttle, 0);
  assert.equal(input.anyDriving, false);
  assert.equal(input.setAssist({ pedals: () => ({}) }), false); // (not a whole assist: refused)
  assert.equal(input.assist, null);
});

test("an assist shapes what the car receives, and the raw request still shows what the driver asked", () => {
  const state = { limiter: true, speedSteer: true, speed: 25, limit: 50 / 3.6 };
  const assists = new ManualAssists(() => state);
  assert.equal(input.setAssist(assists), true);
  key("keydown", "w");
  key("keydown", "d");
  assert.equal(input.rawThrottle, 1);
  assert.equal(input.throttle, 0); // (over the limit: the limiter has closed the accelerator)
  assert.equal(close(input.right, 0.45), true);
  assert.equal(input.rawRight, 1);
  key("keyup", "w");
  key("keyup", "d");
  // (cruise holding a speed is not the driver driving: the autopilot is not taken over)
  state.limiter = false;
  state.speed = 10;
  assists.cruise.set(14);
  assert.equal(input.throttle, 1);
  assert.equal(input.rawThrottle, 0);
  assert.equal(input.anyDriving, false);
  // (the brake pedal cancels cruise and reaches the car whole)
  key("keydown", "s");
  assert.equal(input.brake, 1);
  assert.equal(assists.cruise.active, false);
  assert.equal(input.anyDriving, true);
  key("keyup", "s");
  assert.equal(input.setAssist(null), false);
  assert.equal(input.throttle, 0);
});

test("a pad button can be given cruise control, focus mode, the last notice and the trip readout", () => {
  for (const name of ["cruise", "focusMode", "lastNotice", "tripStatus"])
    assert.equal(typeof PAD_ACTION_LABELS[name], "string", name);
  const { actions } = validateButtonActions(null);
  const button = Number(Object.keys(actions)[0]);
  const changed = assignButton(actions, button, "cruise");
  assert.equal(changed[button], "cruise");
  assert.equal(validateButtonActions(changed).errors.length, 0);
  assert.equal(validateButtonActions({ ...changed, [button]: "warp" }).errors.length > 0, true);
});

console.log(`${passed} checks passed`);
process.exit(0);
