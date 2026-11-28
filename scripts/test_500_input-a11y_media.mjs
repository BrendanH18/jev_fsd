// Audio mixing and cues (static/js/ui/drive-audio.js), photo-mode looks and guides (photo-mode.js),
// explorer grid keys (explorer.js), screen-reader readouts (announcer.js) and incident feedback
// (drive-assists.js), against a fake Web Audio graph.
//   node --experimental-default-type=module scripts/test_500_input-a11y_media.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.hidden = false;
document.querySelector = () => null;

const { DriveAudio, SpeedingCue, duckGain, perceivedGain, reversing, surfaceMix } = await import(
  "../static/js/ui/drive-audio.js"
);
const { FOV_RANGE, GUIDES, LOOK_PRESETS, LOOK_RANGES, clampFov, matchPreset } = await import(
  "../static/js/ui/photo-mode.js"
);
const { gridMove } = await import("../static/js/ui/explorer.js");
const { statusReadout } = await import("../static/js/ui/announcer.js");
const { incidentFeedback } = await import("../static/js/ui/drive-assists.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// Perceptual volume, ducking, surfaces and the reversing test.
near(perceivedGain(0.5), 0.25);
assert.equal(perceivedGain(1), 1);
assert.equal(perceivedGain(2), 1);
assert.equal(perceivedGain(-1), 0);
assert.equal(perceivedGain(NaN), 0);
assert.equal(duckGain(0), 1);
near(duckGain(0.1), 0.45);
near(duckGain(5), 0.45);
assert.equal(duckGain(undefined), 1);
assert.equal(surfaceMix("rain").wet, 1);
assert.equal(surfaceMix("snow").crunch, 1);
assert.ok(surfaceMix("snow").muffle < 1);
assert.deepEqual(surfaceMix("dry"), { wet: 0, muffle: 1, crunch: 0 });
assert.equal(reversing({ v: -1 }), true);
assert.equal(reversing({ v: -0.2 }), false);
assert.equal(reversing({ v: NaN }), false);

// The speeding chime sounds once per excursion over the limit and only by hand.
const cue = new SpeedingCue();
const limit = 50 / 3.6;
assert.equal(cue.check(limit * 1.05, limit), false, "5% over is tolerated");
assert.equal(cue.check(limit * 1.2, limit), true);
assert.equal(cue.check(limit * 1.3, limit), false, "once per excursion");
assert.equal(cue.check(limit * 1.02, limit), false, "still above the limit: not re-armed");
assert.equal(cue.check(limit * 0.9, limit), false);
assert.equal(cue.check(limit * 1.2, limit), true, "re-armed after dropping under");
assert.equal(new SpeedingCue().check(limit * 2, limit, false), false, "never under autopilot");
assert.equal(new SpeedingCue().check(3, 2), false, "at least 1 m/s over a low limit");
assert.equal(new SpeedingCue().check(20, undefined), false, "no limit, no chime");

// A fake Web Audio graph that records connections and parameter targets.
const nodes = [];
class Param {
  constructor(value = 0) {
    this.value = value;
    this.targets = [];
  }
  setTargetAtTime(value) {
    this.targets.push(value);
    this.value = value;
  }
  setValueAtTime(value) {
    this.value = value;
  }
  linearRampToValueAtTime(value) {
    this.peak = value;
  }
  exponentialRampToValueAtTime() {}
}
class Node {
  constructor(kind) {
    this.kind = kind;
    this.out = [];
    nodes.push(this);
  }
  connect(node) {
    this.out.push(node);
    return node;
  }
  disconnect() {
    this.out = [];
  }
}
class FakeContext {
  constructor() {
    this.state = "suspended";
    this.currentTime = 1;
    this.sampleRate = 100;
    this.destination = new Node("destination");
    this.suspends = 0;
  }
  createGain() {
    const n = new Node("gain");
    n.gain = new Param(1);
    return n;
  }
  createOscillator() {
    const n = new Node("oscillator");
    n.frequency = new Param(440);
    n.start = () => {};
    n.stop = () => {};
    return n;
  }
  createBiquadFilter() {
    const n = new Node("filter");
    n.frequency = new Param(350);
    n.Q = new Param(1);
    return n;
  }
  createBuffer(_channels, length) {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  }
  createBufferSource() {
    const n = new Node("source");
    n.start = () => {};
    n.stop = () => {};
    return n;
  }
  createDynamicsCompressor() {
    const n = new Node("compressor");
    for (const p of ["threshold", "knee", "ratio", "attack", "release"]) n[p] = new Param(0);
    return n;
  }
  async resume() {
    if (!this.refuse) this.state = "running";
  }
  async suspend() {
    this.suspends++;
    this.state = "suspended";
  }
  async close() {
    this.state = "closed";
  }
}
globalThis.window.AudioContext = FakeContext;
const soundButton = new EventTarget();
soundButton.attrs = new Map();
soundButton.setAttribute = (k, v) => soundButton.attrs.set(k, v);
const audio = new DriveAudio(soundButton);
await audio.toggle();
assert.equal(audio.enabled, true);
const c = audio.context;
const compressor = nodes.find((n) => n.kind === "compressor");
assert.ok(audio.master.out.includes(compressor) && compressor.out.includes(c.destination), "master → limiter → output");
assert.ok(audio.ambience.out.includes(audio.master) && audio.alerts.out.includes(audio.master), "two buses");
assert.ok(audio.motor.level.out.includes(audio.ambience), "the motor is ambience");
assert.ok(audio.sirenTone.level.out.includes(audio.alerts), "the siren is an alert");
near(audio.activeGain, 0.4);
audio.setVolume(0.5);
near(audio.activeGain, 0.1, 1e-9);
audio.setAlertVolume(0.5);
near(audio.alerts.gain.value, 0.25);

// Ducking under a near siren; snow crunch; reversing beeps once per period.
audio.siren(10, 0, false);
audio.update({ v: 10 }, "dry", false, false);
near(audio.ambience.gain.value, duckGain(audio.sirenLevel));
assert.ok(audio.ambience.gain.value < 1);
audio.siren(Infinity, 0, false);
audio.update({ v: 10 }, "snow", false, false);
assert.equal(audio.ambience.gain.value, 1);
assert.ok(audio.crunch.level.gain.value > 0, "snow crunches under the tyres");
const oscillators = () => nodes.filter((n) => n.kind === "oscillator").length;
let before = oscillators();
audio.update({ v: -1 }, "dry", false, false);
assert.equal(oscillators(), before + 1, "reversing starts the beeper");
audio.update({ v: -1 }, "dry", false, false);
assert.equal(oscillators(), before + 1, "within one period it beeps once");
c.currentTime = 2;
audio.update({ v: -1 }, "dry", false, false);
assert.equal(oscillators(), before + 2);
audio.update({ v: 1 }, "dry", false, false);
before = oscillators();
audio.chime();
assert.equal(oscillators(), before + 2, "a two-note chime");
const sources = () => nodes.filter((n) => n.kind === "source").length;
before = sources();
audio.impact(1);
assert.equal(sources(), before + 1, "an impact plays a noise burst");
const burst = nodes.filter((n) => n.kind === "gain").at(-2);
near(burst.gain.peak, 0.35);
audio.impact(0.35);
near(nodes.filter((n) => n.kind === "gain").at(-2).gain.peak, 0.35 * 0.35, 1e-9);

// Muting suspends the device after the fade; unmuting resumes it.
await audio.toggle();
assert.equal(audio.enabled, false);
await new Promise((resolve) => setTimeout(resolve, 700));
assert.equal(c.suspends, 1);
assert.equal(c.state, "suspended");
audio.update({ v: 0 }, "dry", false, false);
await new Promise((resolve) => setTimeout(resolve, 700));
assert.equal(c.suspends, 1, "per-frame updates do not suspend again");
await audio.toggle();
assert.equal(c.state, "running");
assert.equal(audio.enabled, true);

// The system stopping the device: resumed when possible, else the button offers to resume.
c.state = "interrupted";
c.onstatechange();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(c.state, "running");
assert.equal(audio.enabled, true);
c.refuse = true;
c.state = "interrupted";
c.onstatechange();
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(audio.enabled, false);
assert.equal(soundButton.textContent, "Resume sound");
assert.equal(soundButton.attrs.get("aria-pressed"), "false");
c.refuse = false;
await audio.toggle();
assert.equal(audio.enabled, true, "the button resumes it");
await audio.toggle();

// Photo looks: every preset is inside the slider ranges and recognised again.
for (const [name, preset] of Object.entries(LOOK_PRESETS)) {
  for (const [key, value] of Object.entries(preset.look)) {
    assert.ok(value >= LOOK_RANGES[key].min && value <= LOOK_RANGES[key].max, `${name}.${key}`);
  }
  assert.equal(matchPreset(preset.look), name);
}
assert.equal(matchPreset({ exposure: 0.4, contrast: 0, saturation: 0, vignette: 0 }), null);
assert.equal(matchPreset({}), "natural", "missing grades read as neutral");
assert.equal(Object.keys(GUIDES)[0], "none");
assert.equal(clampFov(0), 0);
assert.equal(clampFov("auto"), 0);
assert.equal(clampFov(5), FOV_RANGE.min);
assert.equal(clampFov(140), FOV_RANGE.max);
assert.equal(clampFov(54.6), 55);

// Explorer grid keys over a 3 + 2 layout.
const rects = [
  [0, 0],
  [100, 0],
  [200, 0],
  [0, 100],
  [100, 100],
].map(([left, top]) => ({ left, top, width: 90, height: 90 }));
assert.equal(gridMove(rects, 0, "ArrowRight"), 1);
assert.equal(gridMove(rects, 2, "ArrowRight"), 3, "right wraps into the next row in reading order");
assert.equal(gridMove(rects, 4, "ArrowRight"), 4);
assert.equal(gridMove(rects, 0, "ArrowLeft"), 0);
assert.equal(gridMove(rects, 1, "ArrowDown"), 4);
assert.equal(gridMove(rects, 2, "ArrowDown"), 4, "down from a column with no card below goes to the nearest");
assert.equal(gridMove(rects, 3, "ArrowUp"), 0);
assert.equal(gridMove(rects, 0, "ArrowUp"), 0);
assert.equal(gridMove(rects, 2, "Home"), 0);
assert.equal(gridMove(rects, 0, "End"), 4);
assert.equal(gridMove(rects, 0, "Enter"), 0);
assert.equal(gridMove([], 0, "End"), 0);

// The spoken status.
assert.equal(
  statusReadout({
    speedMps: 15,
    limitMps: 50 / 3.6,
    driver: "MANUAL",
    navDistance: "120 m",
    navText: "Turn left onto W 4th Ave",
    conditions: "Touring sedan · 14:30 · Rain · 180 m sight",
  }),
  "54 kilometres per hour, limit 50, over the limit. Manual driving. 120 m, Turn left onto W 4th Ave. Touring sedan, 14:30, Rain, 180 m sight.",
);
assert.equal(
  statusReadout({ speedMps: -2, paused: true, driver: "AUTOPILOT · RULES" }),
  "7 kilometres per hour in reverse. Paused. AUTOPILOT · RULES.",
);
assert.equal(statusReadout({}), "No driving status yet.");

// Incident feedback: collisions shake harder than kerb strikes; other events give none.
const crash = incidentFeedback({ type: "collision", kind: "parked_car" });
const kerb = incidentFeedback({ type: "kerb_strike" });
assert.equal(crash.say, "Collision with parked car.");
assert.ok(crash.rumble[0] > kerb.rumble[0] && crash.buzz > kerb.buzz && crash.impact > kerb.impact);
assert.equal(incidentFeedback({ type: "red_light" }), null);
assert.equal(incidentFeedback(null), null);

console.log(
  "Audio mixing and cues, photo looks and guides, explorer grid keys, status readout and incident feedback passed.",
);
process.exit(0);
