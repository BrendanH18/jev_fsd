// Sound captions (static/js/ui/captions.js) and spoken guidance (narrator.js): one line per sound
// that refreshes instead of stacking and goes once the sound stops, siren captions that say whether
// it is coming or going, and guidance said once per turn stage, limit change, handover, pause,
// indicator and drive end.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_captions.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const { CaptionQueue, MAX_CAPTIONS, soundCaption } = await import("../static/js/ui/captions.js");
const { Narrator, TURN_FAR_M, TURN_NEAR_M, turnInstruction } = await import("../static/js/ui/narrator.js");
const { incidentFeedback, trafficNear } = await import("../static/js/ui/drive-assists.js");
const { setLocale } = await import("../static/js/ui/strings.js");
setLocale("en-CA");

// The queue: a repeat refreshes its line and moves it last; lines expire; at most three show.
const q = new CaptionQueue();
assert.equal(q.show("horn", "Horn", 0, 900), true);
assert.equal(q.show("horn", "Horn", 100, 900), false, "the same text again changes nothing on screen");
assert.equal(q.list()[0].until, 1000, "but holds the line longer");
q.show("indicator", "Indicator ticking, left", 200);
q.show("horn", "Horn", 300, 900);
assert.deepEqual(
  q.list().map((c) => c.id),
  ["indicator", "horn"],
  "the latest sound is the last line",
);
assert.equal(q.expire(1199), false);
assert.equal(q.expire(1200), true);
assert.deepEqual(
  q.list().map((c) => c.id),
  ["indicator"],
);
for (const id of ["a", "b", "c", "d"]) q.show(id, id, 300);
assert.equal(q.list().length, MAX_CAPTIONS, "no more than three lines");
assert.ok(!q.list().some((c) => c.id === "indicator"), "the oldest line goes first");
assert.equal(q.show("", "x", 0), false);
assert.equal(q.show("x", "   ", 0), false);
assert.equal(q.show("x", "x", NaN), false);
assert.equal(q.clear(), true);
// Sound captions in words, rounded to 10 m.
assert.equal(soundCaption("siren", 123, "approaching"), "Siren approaching, 120 m");
assert.equal(soundCaption("siren", 88, "leaving"), "Siren moving away, 90 m");
assert.equal(soundCaption("siren", 40, ""), "Siren, 40 m");
assert.equal(soundCaption("gong", 51), "Warning bell, 50 m");
assert.equal(soundCaption("klaxon", 20), "Warning sound, 20 m", "a sound the catalog has no words for");
// Incident feedback carries its caption.
assert.equal(incidentFeedback({ type: "collision", kind: "parked_car" }).caption, "collision");
assert.equal(incidentFeedback({ type: "kerb_strike" }).caption, "kerb");
// Traffic within earshot, read only.
const world = {
  ego: { x: 0, y: 0 },
  npcs: [
    { x: 10, y: 5 },
    { x: 79, y: -79 },
    { x: 90, y: 0 },
  ],
};
assert.equal(trafficNear(world), 2);
assert.equal(trafficNear({}), 0);

// Turn instructions.
assert.equal(turnInstruction({ next_turn: "left", turn_street: "W 4th Ave" }), "turn left onto W 4th Ave");
assert.equal(turnInstruction({ next_turn: "slight right" }), "bear right");
assert.equal(turnInstruction({ next_turn: "roundabout", exit: 2 }), "take exit 2 at the roundabout");
assert.equal(turnInstruction({ next_turn: "roundabout" }), "take the roundabout");
assert.equal(turnInstruction({ next_turn: "none" }), "");
assert.equal(turnInstruction(null), "");
assert.equal(turnInstruction({ next_turn: "hook_turn" }), "hook turn", "an unknown kind is still said");

// The narrator: each turn twice, at 150 m and at 30 m, then quiet until the next step.
const n = new Narrator();
const say = (state) => n.frame(state).map((line) => line.text);
const nav = (d, dir = "left", street = "Main St") => ({
  next_turn: dir,
  turn_in_m: d,
  turn_street: street,
  arrived: false,
});
assert.deepEqual(say({ nav: nav(400), limitMps: 50 / 3.6, autopilot: false, paused: false, signal: null }), []);
assert.deepEqual(say({ nav: nav(TURN_FAR_M - 5) }), ["In 150 metres, turn left onto Main St"]);
assert.deepEqual(say({ nav: nav(100) }), [], "once per stage");
assert.deepEqual(say({ nav: nav(TURN_NEAR_M - 2) }), ["Turn left onto Main St now"]);
assert.deepEqual(say({ nav: nav(10) }), []);
assert.deepEqual(say({ nav: nav(20, "right", "Oak St") }), ["Turn right onto Oak St now"], "a new step is said");
assert.deepEqual(
  say({ nav: nav(140, "right", "Oak St") }),
  ["In 140 metres, turn right onto Oak St"],
  "the next turn of the same kind is new",
);
assert.deepEqual(say({ nav: { next_turn: "none", remaining_m: 2, arrived: true } }), ["You have arrived"]);
assert.deepEqual(say({ nav: { next_turn: "none", remaining_m: 2, arrived: true } }), []);
// Limits, handovers, pause, indicators, speeding, the end.
const m = new Narrator();
const lines = (state) => m.frame(state);
lines({ limitMps: 50 / 3.6, autopilot: false, paused: false, signal: null });
assert.deepEqual(lines({ limitMps: 50 / 3.6 }).length, 0, "the first limit is not said");
assert.deepEqual(
  lines({ limitMps: 30 / 3.6 }).map((l) => l.text),
  ["Speed limit 30"],
);
const handover = lines({ limitMps: 30 / 3.6, autopilot: true });
assert.deepEqual(
  handover.map((l) => [l.text, l.assertive]),
  [["Autopilot driving", true]],
  "a handover is said at once",
);
assert.deepEqual(
  lines({ limitMps: 30 / 3.6, autopilot: false, paused: true }).map((l) => l.text),
  ["You are driving", "Paused"],
);
assert.deepEqual(
  lines({ limitMps: 30 / 3.6, paused: false, signal: "left" }).map((l) => l.text),
  ["Resumed", "Left indicator on"],
);
assert.deepEqual(
  lines({ limitMps: 30 / 3.6, signal: null }).map((l) => l.text),
  ["Indicator off"],
);
assert.deepEqual(
  lines({ limitMps: 30 / 3.6, speeding: true }).map((l) => [l.text, l.assertive]),
  [["Over the limit", true]],
);
assert.deepEqual(
  lines({ limitMps: 30 / 3.6, finished: true }).map((l) => l.text),
  ["Drive finished"],
);
assert.deepEqual(lines({ limitMps: 30 / 3.6, finished: true }), [], "said once");
m.reset();
assert.deepEqual(
  lines({ limitMps: 60 / 3.6, autopilot: true, paused: true, signal: "right" }),
  [],
  "after a reset, the first frame says nothing",
);

console.log("Caption queue, sound captions, turn instructions and spoken guidance passed.");
process.exit(0);
