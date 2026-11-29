// Touch and tilt steering (static/js/ui/touch.js, tilt.js): analog pedal travel, the steering
// detent, the tilt angle for each screen orientation, the tilt dead zone and lock, levelling, the
// motion permission, and the tilt source's state.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_touch.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const { TOUCH_SIZES, detent, pedalTravel } = await import("../static/js/ui/touch.js");
const { TILT_DEAD_DEG, TILT_LOCK_DEG, TiltSteering, requestTilt, tiltAngle, tiltSteer } = await import(
  "../static/js/ui/tilt.js"
);
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// Analog pedals: a quarter at the bottom edge, full at the top, 1 when the size is unknown.
assert.equal(pedalTravel(100, 0, 100), 0.25);
assert.equal(pedalTravel(0, 0, 100), 1);
assert.equal(pedalTravel(50, 0, 100), 0.63);
assert.equal(pedalTravel(-40, 0, 100), 1, "above the pedal is full");
assert.equal(pedalTravel(140, 0, 100), 0.25, "below it is the least");
assert.equal(pedalTravel(NaN, 0, 100), 1);
assert.equal(pedalTravel(10, 0, 0), 1);
// The detent: crossing the centre or reaching full lock.
assert.equal(detent(-0.2, 0.1), true);
assert.equal(detent(0.3, 0), true);
assert.equal(detent(0, 0.3), false, "leaving the centre is not a crossing");
assert.equal(detent(0.8, 1), true);
assert.equal(detent(1, 1), false);
assert.equal(detent(0.2, 0.4), false);
assert.equal(detent(NaN, 1), false);
assert.deepEqual([...TOUCH_SIZES], ["compact", "standard", "large"]);

// Tilt: which angle steers in each orientation, positive to the right.
assert.equal(tiltAngle({ beta: 10, gamma: 20 }, 0), 20, "portrait: left-right tilt");
assert.equal(tiltAngle({ beta: 10, gamma: 20 }, 90), 10, "landscape: front-back tilt");
assert.equal(tiltAngle({ beta: 10, gamma: 20 }, 270), -10, "the other landscape flips it");
assert.equal(tiltAngle({ beta: 10, gamma: 20 }, 180), -20);
assert.equal(tiltAngle({ beta: 10, gamma: 20 }, -90), -10, "−90 is 270");
assert.equal(tiltAngle({}, 0), null);
// Dead zone, lock and level.
assert.equal(tiltSteer(TILT_DEAD_DEG), 0);
assert.equal(tiltSteer(-1), 0);
near(tiltSteer(TILT_LOCK_DEG), 1);
assert.equal(tiltSteer(90), 1);
assert.equal(tiltSteer(-90), -1);
near(tiltSteer(16), (16 - TILT_DEAD_DEG) / (TILT_LOCK_DEG - TILT_DEAD_DEG));
near(tiltSteer(25, 10), tiltSteer(15), 1e-12);
assert.equal(tiltSteer(NaN), 0);

// The permission: none needed, granted, refused or unavailable.
assert.equal(await requestTilt({}), "unavailable");
const Plain = () => {};
assert.equal(await requestTilt({ DeviceOrientationEvent: Plain }), "granted");
const Asking = () => {};
Asking.requestPermission = async () => "granted";
assert.equal(await requestTilt({ DeviceOrientationEvent: Asking }), "granted");
Asking.requestPermission = async () => "denied";
assert.equal(await requestTilt({ DeviceOrientationEvent: Asking }), "denied");
Asking.requestPermission = async () => {
  throw new Error("no gesture");
};
assert.equal(await requestTilt({ DeviceOrientationEvent: Asking }), "denied");

// The source: off until enabled, steers from orientation events, levels, lets go when disabled.
const win = new EventTarget();
let angle = 0;
const tilt = new TiltSteering({ win, screenAngle: () => angle });
assert.equal(tilt.kind, "tilt");
const orient = (beta, gamma) => win.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta, gamma }));
orient(0, 20);
assert.equal(tilt.state.steer, 0, "off: events are not even heard");
tilt.enable(true);
orient(0, 20);
assert.ok(tilt.state.steer > 0.6);
assert.equal(tilt.state.throttle, 0, "tilt only steers");
assert.equal(tilt.setLevel(), true);
assert.equal(tilt.state.steer, 0, "levelled where it is held");
orient(0, 5);
assert.ok(tilt.state.steer < 0, "tilting back from the level steers the other way");
angle = 90;
orient(25, 5);
assert.ok(tilt.state.steer > 0, "landscape reads the other axis");
assert.equal(tilt.raw().tilt, 25);
tilt.enable(false);
assert.equal(tilt.state.steer, 0);
assert.equal(tilt.setLevel(), false, "nothing to level from once off");

console.log("Analog pedals, detents, tilt angles, dead zone, lock, level, permission and the tilt source passed.");
process.exit(0);
