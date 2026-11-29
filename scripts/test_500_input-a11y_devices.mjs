// Gamepad, touch and pointer polish (static/js/ui/gamepad.js, touch.js, orbit-controls.js,
// focus-nav.js): steering response, pad handover, rumble, dialog navigation, the right-stick camera,
// the disconnect report, the touch slide and keys, and double taps.
//   node --experimental-default-type=module scripts/test_500_input-a11y_devices.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const {
  BUTTON,
  GamepadInput,
  NAVIGATION,
  STEER_RESPONSES,
  connectMessage,
  lookDelta,
  readPad,
  setSteerResponse,
  getSteerResponse,
  steerCurve,
} = await import("../static/js/ui/gamepad.js");
const { followAnchor, keySteer, steerFromDrag, STEER_RANGES } = await import("../static/js/ui/touch.js");
const { TapTracker } = await import("../static/js/ui/orbit-controls.js");
const { activate, adjust, stepIndex } = await import("../static/js/ui/focus-nav.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const button = (value = 0) => ({ value, pressed: value >= 0.5 });
function pad({
  axes = [0, 0, 0, 0],
  buttons = {},
  id = "Pad (STANDARD GAMEPAD)",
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

// Steering response: odd, monotonic, exact at the ends; "fine" is softer near the centre.
assert.deepEqual([...STEER_RESPONSES], ["linear", "fine"]);
for (const response of STEER_RESPONSES) {
  near(steerCurve(0, response), 0);
  near(steerCurve(1, response), 1);
  near(steerCurve(-1, response), -1);
  let previous = -Infinity;
  for (let v = -1; v <= 1.0001; v += 0.02) {
    const out = steerCurve(v, response);
    assert.ok(out >= previous - 1e-12);
    near(steerCurve(-v, response), -out);
    previous = out;
  }
}
assert.ok(steerCurve(0.3, "fine") < 0.3 * 0.5, "fine centre halves small corrections");
assert.equal(steerCurve(NaN, "fine"), 0);
assert.equal(setSteerResponse("bogus"), "linear", "an unknown response keeps the current one");
assert.equal(setSteerResponse("fine"), "fine");
assert.equal(getSteerResponse(), "fine");
const fineSteer = readPad(pad({ axes: [0.5, 0, 0, 0] })).steer;
assert.equal(readPad(pad({ buttons: { [BUTTON.RIGHT]: button(1) } })).steer, 1, "the D-pad still steers fully");
setSteerResponse("linear");
assert.ok(fineSteer < readPad(pad({ axes: [0.5, 0, 0, 0] })).steer, "the response curve reaches readPad");

// The connect message warns about pads whose layout the browser does not know.
assert.equal(
  connectMessage(pad({ id: "Xbox Controller (STANDARD GAMEPAD Vendor: 045e)" })),
  "GAMEPAD CONNECTED · Xbox Controller · RT go, LT brake, Y autopilot",
);
assert.match(connectMessage(pad({ mapping: "" })), /unknown layout, buttons may differ/);
assert.equal(connectMessage(null), "GAMEPAD CONNECTED · pad · unknown layout, buttons may differ");

// Handover: a second pad takes over on a fresh button press, never on its first appearance.
let clock = 0;
const now = () => clock;
let pads = [pad({ index: 0 })];
const connects = [];
const disconnects = [];
let horn = 0;
const g = new GamepadInput({
  getPads: () => pads,
  now,
  actions: { horn: () => horn++ },
  onConnect: (p, info) => connects.push([p.index, !!info?.switched]),
  onDisconnect: (id, info) => disconnects.push([id, info.driving]),
});
g.poll();
assert.equal(g.pad, "0:Pad (STANDARD GAMEPAD)");
pads = [pads[0], pad({ index: 1, buttons: { [BUTTON.B]: button(1) } })];
g.poll();
assert.equal(g.pad.startsWith("0:"), true, "a pad appearing with a button down does not take over");
pads = [pads[0], pad({ index: 1 })];
g.poll();
pads = [pads[0], pad({ index: 1, buttons: { [BUTTON.B]: button(1) } })];
g.poll();
assert.equal(g.pad.startsWith("1:"), true, "pressing a button on the other pad hands it the drive");
assert.equal(connects.at(-1).join(), "1,true");
assert.equal(horn, 0, "the press that claims the pad fires nothing");
assert.equal(disconnects.length, 0, "the first pad is still connected, so no disconnect");
pads = [pad({ index: 0, buttons: { [BUTTON.A]: button(1) } }), pad({ index: 1 })];
g.poll();
assert.equal(g.pad.startsWith("1:"), true, "a button held on the old pad through the handover does not claim it back");
// A pad without the standard layout cannot claim the drive while a standard one is connected
// (pickPad would hand it straight back on the next poll).
pads = [pads[0], pads[1], pad({ index: 2, id: "Raw pad", mapping: "" })];
g.poll();
pads = [pads[0], pads[1], pad({ index: 2, id: "Raw pad", mapping: "", buttons: { [BUTTON.A]: button(1) } })];
g.poll();
assert.equal(g.pad.startsWith("1:"), true, "a raw-layout pad does not take over from a standard one");
pads = [pads[0], pads[1], pad({ index: 2, id: "Raw pad", mapping: "" })];
g.poll();
pads = [pads[0], pads[1]];
g.poll();

// Disconnect report: whether the lost pad was driving in the last two seconds.
pads = [pad({ index: 1, axes: [0.9, 0, 0, 0] })];
g.poll();
g.poll();
assert.ok(g.state.steer > 0);
clock = 1500;
pads = [];
g.poll();
assert.equal(disconnects.at(-1)[1], true, "a pad steering 1.5 s ago was driving");
pads = [pad({ index: 2 })];
g.poll();
clock = 9000;
pads = [];
g.poll();
assert.equal(disconnects.at(-1)[1], false, "an idle pad was not");

// Rumble: dual-rumble where offered, trigger rumble on pads with only that, nothing when idle.
const effects = [];
const actuator = (list) => ({
  effects: list,
  playEffect: (type, params) => {
    effects.push([type, params.strongMagnitude, params.duration]);
    return Promise.resolve("complete");
  },
});
pads = [pad({ index: 3, extra: { vibrationActuator: actuator(["dual-rumble", "trigger-rumble"]) } })];
g.poll();
assert.equal(g.rumble(2, 5000), true);
assert.equal(effects.at(-1).join(), "dual-rumble,1,1000", "strength and duration are clamped");
assert.equal(g.rumble(0), false, "no strength, no rumble");
pads = [pad({ index: 3, extra: { vibrationActuator: actuator(["trigger-rumble"]) } })];
assert.equal(g.rumble(0.5, 100), true);
assert.equal(effects.at(-1)[0], "trigger-rumble");
pads = [pad({ index: 3, extra: { vibrationActuator: { playEffect: () => Promise.reject(new Error("busy")) } } })];
assert.equal(g.rumble(0.5), true, "a refused effect does not throw");
pads = [pad({ index: 3 })];
assert.equal(g.rumble(0.5), false, "a pad without an actuator reports it could not");

// Navigation while blocked: edges, repeat after a delay, and a direction held on entry waits.
let blocked = false;
const nav = [];
const looks = [];
let lookAllowed = true;
clock = 0;
pads = [pad({ index: 4 })];
const n = new GamepadInput({
  getPads: () => pads,
  now,
  blocked: () => blocked,
  navigate: (action) => nav.push(action),
  look: (dx, dy) => looks.push([dx, dy]),
  canLook: () => lookAllowed,
});
n.poll();
pads = [pad({ index: 4, buttons: { [BUTTON.DOWN]: button(1) } })];
n.poll();
blocked = true;
n.poll();
assert.equal(nav.length, 0, "a D-pad held as the dialog opened does not navigate");
pads = [pad({ index: 4 })];
n.poll();
pads = [pad({ index: 4, buttons: { [BUTTON.DOWN]: button(1) } })];
clock = 100;
n.poll();
assert.equal(nav.join(), "next");
clock = 300;
n.poll();
assert.equal(nav.length, 1, "no repeat before the delay");
clock = 600;
n.poll();
clock = 720;
n.poll();
assert.equal(nav.join(), "next,next,next", "held, it repeats");
pads = [pad({ index: 4, buttons: { [BUTTON.A]: button(1) } })];
n.poll();
pads = [pad({ index: 4, buttons: { [BUTTON.B]: button(1) } })];
n.poll();
pads = [pad({ index: 4, axes: [-0.9, 0.1, 0, 0] })];
n.poll();
assert.equal(nav.slice(3).join(), "activate,back,decrease", "A, B and the left stick navigate");
assert.equal(NAVIGATION[BUTTON.UP], "previous");
assert.equal(n.state.steer, 0, "nothing drives while blocked");

// The right stick turns the camera, scaled by frame time, only when allowed.
blocked = false;
pads = [pad({ index: 4, axes: [0, 0, 1, 0] })];
clock = 1000;
n.poll();
clock = 1016;
n.poll();
assert.ok(looks.length >= 1 && looks.at(-1)[0] > 0 && looks.at(-1)[1] === 0);
near(lookDelta(pad({ axes: [0, 0, 1, 0] }), 0.5).dx, lookDelta(pad({ axes: [0, 0, 1, 0] }), 0.1).dx, 1e-9);
assert.equal(lookDelta(pad({ axes: [0, 0, 0.05, 0.05] }), 0.016), null, "drift inside the dead zone does nothing");
assert.equal(lookDelta(pad({ axes: [0, 0, 1, 0] }), 0), null);
const count = looks.length;
lookAllowed = false;
clock = 1032;
n.poll();
assert.equal(looks.length, count, "no camera turn while a dialog holds the drive");

// Navigation through Input.poll, which releases every source on each blocked frame.
{
  const { Input } = await import("../static/js/ui/input.js");
  let dialogOpen = false;
  document.querySelector = (selector) => (dialogOpen && selector === "dialog[open]" ? { open: true } : null);
  const input = new Input({});
  const moves = [];
  pads = [pad({ index: 5 })];
  input.addSource(
    new GamepadInput({ getPads: () => pads, now, blocked: () => input.isBlocked(), navigate: (a) => moves.push(a) }),
  );
  input.poll();
  dialogOpen = true;
  input.poll();
  pads = [pad({ index: 5, buttons: { [BUTTON.DOWN]: button(1) } })];
  input.poll();
  pads = [pad({ index: 5, buttons: { [BUTTON.B]: button(1) } })];
  input.poll();
  assert.equal(moves.join(), "next,back", "the per-frame release while blocked does not swallow navigation");
  dialogOpen = false;
  document.querySelector = () => null;
}

// Touch steering: the anchor follows past full lock; keys hold half or full lock.
assert.equal(followAnchor(100, 150, 90), 100);
assert.equal(followAnchor(100, 250, 90), 160);
assert.equal(followAnchor(100, -40, 90), 50);
assert.equal(steerFromDrag(250 - followAnchor(100, 250, 90), 90), 1);
assert.equal(steerFromDrag(200 - followAnchor(100, 250, 90), 90), 40 / 90, "sliding back steers back at once");
assert.equal(followAnchor(NaN, 5, 90), NaN);
assert.equal(keySteer(new Map([["ArrowLeft", -0.5]])), -0.5);
assert.equal(
  keySteer(
    new Map([
      ["Home", -1],
      ["ArrowLeft", -0.5],
    ]),
  ),
  -1,
);
assert.equal(
  keySteer(
    new Map([
      ["End", 1],
      ["ArrowLeft", -0.5],
    ]),
  ),
  0.5,
);
assert.deepEqual(Object.values(STEER_RANGES), [60, 90, 130]);

// Double taps: two quick, still taps close together; drags, slow presses and pinches are not.
const taps = new TapTracker();
const tap = (id, x, t, move = 0) => {
  taps.start(id, x, 0, t);
  if (move) taps.move(id, x + move, 0);
  return taps.end(id, x + move, 0, t + 80, 0);
};
assert.equal(tap(1, 10, 0), false);
assert.equal(tap(2, 12, 200), true);
assert.equal(tap(3, 10, 1000), false);
assert.equal(tap(4, 10, 1600), false, "too slow");
assert.equal(tap(5, 10, 2000, 40), false);
assert.equal(tap(6, 10, 2200), false, "a drag breaks the pair");
taps.start(7, 0, 0, 3000);
assert.equal(taps.end(7, 0, 0, 3600, 0), false, "a long press is not a tap");
assert.equal(tap(8, 10, 4000), false);
taps.cancel(9);
assert.equal(tap(10, 10, 4200), false, "a cancelled gesture breaks the pair");

// Focus stepping wraps both ways and starts from the right end.
assert.equal(stepIndex(-1, 1, 4), 0);
assert.equal(stepIndex(-1, -1, 4), 3);
assert.equal(stepIndex(3, 1, 4), 0);
assert.equal(stepIndex(0, -1, 4), 3);
assert.equal(stepIndex(0, 1, 0), -1);

// Left and right change a focused list or slider by one step, firing input and change.
{
  const fired = [];
  // (descriptors, not Object.assign, so a getter such as a slider's value stays live)
  const control = (props) =>
    Object.defineProperties(
      {
        dispatchEvent(ev) {
          fired.push(ev.type);
          return true;
        },
      },
      Object.getOwnPropertyDescriptors(props),
    );
  const select = control({
    tagName: "SELECT",
    multiple: false,
    options: [{}, { disabled: true }, {}],
    selectedIndex: 0,
  });
  assert.equal(adjust(select, 1), true);
  assert.equal(select.selectedIndex, 2, "a disabled option is skipped");
  assert.equal(adjust(select, 1), true);
  assert.equal(select.selectedIndex, 2, "the last option stays put");
  assert.equal(fired.join(), "input,change");
  let value = 5;
  const range = control({
    tagName: "INPUT",
    type: "range",
    get value() {
      return String(value);
    },
    stepUp() {
      value = Math.min(10, value + 1);
    },
    stepDown() {
      value = Math.max(0, value - 1);
    },
  });
  fired.length = 0;
  assert.equal(adjust(range, -1), true);
  assert.equal(value, 4);
  value = 10;
  adjust(range, 1);
  assert.equal(fired.join(), "input,change", "no events when the value cannot move");
  assert.equal(adjust(control({ tagName: "BUTTON" }), 1), false, "a button has no value: focus moves instead");
  let clicks = 0;
  assert.equal(activate(control({ tagName: "BUTTON", click: () => clicks++ })), true);
  assert.equal(activate(control({ tagName: "INPUT", type: "range", click: () => clicks++ })), false);
  assert.equal(clicks, 1, "A presses buttons, not sliders");
}

console.log("Gamepad response, handover, rumble, navigation and look, touch slide and keys, and double taps passed.");
