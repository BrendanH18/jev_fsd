// Sound design (static/js/ui/audio-cues.js and drive-audio.js) against a fake Web Audio graph: the
// geared engine and its load growl, wind, tyre squeal, cabin muffling, Doppler on the siren, the
// parking sensor and its gap, relay ticks panned to their side, the handover, arrival, shutter and
// test cues, the ambience volume and mono output.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_audio.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.hidden = false;
document.querySelector = () => null;

const cues = await import("../static/js/ui/audio-cues.js");
const { DriveAudio } = await import("../static/js/ui/drive-audio.js");
const {
  GEAR_TOPS,
  IDLE_RPM,
  RangeRate,
  cabinMix,
  dopplerRatio,
  engineFrequency,
  engineState,
  indicatorPan,
  parkingInterval,
  rearGap,
  trafficHum,
  tyreSqueal,
  windGain,
} = cues;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// The geared engine: idle when stopped, rising within a gear, dropping on each upshift.
assert.deepEqual(engineState(0), { gear: 1, rpm: IDLE_RPM });
let previous = engineState(0);
for (let v = 0.25; v < 40; v += 0.25) {
  const now = engineState(v);
  if (now.gear === previous.gear) assert.ok(now.rpm >= previous.rpm, `rpm rises within gear ${now.gear}`);
  else {
    assert.equal(now.gear, previous.gear + 1, "gears go up one at a time");
    assert.ok(now.rpm < previous.rpm - 1000, `the upshift into ${now.gear} drops the rpm`);
  }
  previous = now;
}
assert.equal(engineState(GEAR_TOPS[3] + 5).gear, 5);
assert.ok(engineState(10, 1).rpm > engineState(10, 0).rpm, "throttle holds the gear longer");
assert.equal(engineState(-3).gear, 1, "reversing is first gear");
assert.ok(engineState(200).rpm <= 6000);
near(engineFrequency(3000), 200);
near(engineFrequency(IDLE_RPM), IDLE_RPM / 15);
assert.equal(engineFrequency(NaN), IDLE_RPM / 15);
// Wind, squeal, cabin and the city hum.
assert.equal(windGain(10), 0, "no wind under 40 km/h");
assert.ok(windGain(20) > 0 && windGain(30) > windGain(20) * 2, "wind grows faster than speed");
assert.ok(windGain(1000) <= 0.12);
assert.equal(tyreSqueal({ v: 10, slipping: 0, latAccel: 2, ax: 0 }), 0);
assert.ok(tyreSqueal({ v: 10, slipping: 0.6 }) > 0, "a slide squeals");
assert.ok(tyreSqueal({ v: 10, ax: -9 }) > 0, "hard braking squeals");
assert.equal(tyreSqueal({ v: 1, ax: -9 }), 0, "not at walking pace");
assert.ok(tyreSqueal({ slipping: 5, latAccel: 50 }) <= 0.16);
assert.ok(cabinMix(true).road < 1 && cabinMix(true).engine > 1 && cabinMix(false).road === 1);
assert.equal(trafficHum(0), 0);
assert.ok(trafficHum(9) > trafficHum(1) && trafficHum(1e6) <= 0.05);
// Doppler and the range tracker.
assert.ok(dopplerRatio(-20) > 1 && dopplerRatio(20) < 1 && dopplerRatio(0) === 1);
assert.ok(dopplerRatio(-1e6) <= 1.19 && dopplerRatio(1e6) >= 0.84);
assert.equal(dopplerRatio(NaN), 1);
const range = new RangeRate(1);
range.update(200, 0);
assert.equal(range.update(180, 1), -20);
assert.equal(range.trend(), "approaching");
assert.equal(range.update(180, 1), -20, "the same moment (paused) keeps the rate");
range.update(200, 2);
assert.equal(range.trend(), "leaving");
range.update(100, 10);
assert.equal(range.rate, 0, "a long gap starts afresh");
range.update(Infinity, 11);
assert.equal(range.distance, null);
// The parking sensor.
assert.equal(parkingInterval(2.5), null);
assert.equal(parkingInterval(0.3), 0);
assert.ok(parkingInterval(0.6) < parkingInterval(1.5), "faster as the gap closes");
near(parkingInterval(1.8), 0.6);
assert.equal(parkingInterval(NaN), null);
const ego = { x: 0, y: 0, psi: 0, spec: { rearOverhang: 0.9, width: 1.9 } };
assert.equal(rearGap(ego, []), null);
near(rearGap(ego, [{ x: -2, y: 0 }]), 1.1, 1e-9);
assert.equal(rearGap(ego, [{ x: -2, y: 3 }]), null, "beside, not behind");
assert.equal(rearGap(ego, [{ x: 3, y: 0 }]), null, "ahead is not behind");
// a parked car behind, facing the same way: its front bumper is the nearest part
const parked = { x: -6, y: 0, psi: 0, spec: { length: 4.5, width: 1.9, rearOverhang: 0.9 } };
near(rearGap(ego, [parked]), 6 - 0.9 - (4.5 - 0.9), 1e-9);
assert.equal(rearGap(ego, [{ ...parked, x: -9 }]), null, "beyond the sensor's range");
// turned round, the car's own frame is used
near(rearGap({ ...ego, psi: Math.PI }, [{ x: 2, y: 0 }]), 1.1, 1e-9);
assert.equal(indicatorPan("left"), -0.6);
assert.equal(indicatorPan("right"), 0.6);
assert.equal(indicatorPan(null), 0);

// A fake Web Audio graph that records nodes and parameter targets.
const nodes = [];
class Param {
  constructor(value = 0) {
    this.value = value;
  }
  setTargetAtTime(value) {
    this.value = value;
  }
  setValueAtTime(value) {
    this.value = value;
  }
  linearRampToValueAtTime() {}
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
  createStereoPanner() {
    const n = new Node("panner");
    n.pan = new Param(0);
    return n;
  }
  createDynamicsCompressor() {
    const n = new Node("compressor");
    for (const p of ["threshold", "knee", "ratio", "attack", "release"]) n[p] = new Param(0);
    return n;
  }
  async resume() {
    this.state = "running";
  }
  async suspend() {
    this.state = "suspended";
  }
  async close() {
    this.state = "closed";
  }
}
globalThis.window.AudioContext = FakeContext;
const button = new EventTarget();
button.setAttribute = () => {};
const audio = new DriveAudio(button);
const toggles = [];
audio.onToggle = (on) => toggles.push(on);
await audio.toggle();
assert.deepEqual(toggles, [true], "the toggle callback hears sound going on");
const c = audio.context;
assert.ok(audio.growl.level.out.length && audio.wind.level.out.includes(audio.ambience), "growl and wind are ambience");
assert.ok(audio.sensorTone.level.out.includes(audio.alerts), "the parking tone is an alert");
assert.ok(audio.wobble.depth.out.includes(audio.motor.oscillator.frequency), "the idle wobble moves the motor's pitch");

// Engine pitch follows the gears; the growl opens with the throttle; wind and hum.
audio.update({ v: 5.9 }, "dry", false, false, { throttle: 0 });
const topOfFirst = audio.motor.oscillator.frequency.value;
audio.update({ v: 6.1 }, "dry", false, false, { throttle: 0 });
assert.ok(audio.motor.oscillator.frequency.value < topOfFirst - 40, "the upshift drops the motor's pitch");
audio.update({ v: 10 }, "dry", false, false, { throttle: 1, traffic: 9 });
const open = audio.growl.filter.frequency.value;
assert.ok(audio.hum.level.gain.value > 0, "traffic nearby hums");
audio.update({ v: 10 }, "dry", false, false, { throttle: 0 });
assert.ok(audio.growl.filter.frequency.value < open, "lifting off dulls the growl");
audio.update({ v: 30 }, "dry", false, false);
const outside = { road: audio.road.level.gain.value, wind: audio.wind.level.gain.value };
assert.ok(outside.wind > 0, "wind at speed");
audio.update({ v: 30 }, "dry", false, true);
assert.ok(
  audio.road.level.gain.value < outside.road && audio.wind.level.gain.value < outside.wind,
  "the cabin muffles",
);
audio.update({ v: 10, slipping: 0.7 }, "dry", false, false);
assert.ok(audio.tires.level.gain.value > 0, "a slide squeals");
// The ambience volume scales the bus (on top of the siren duck).
audio.setAmbienceVolume(0.5);
audio.update({ v: 10 }, "dry", false, false);
near(audio.ambience.gain.value, 0.25);
audio.setAmbienceVolume(1);
// Mono folds everything to one channel before the limiter, and panned cues stay centred.
audio.setMono(true);
assert.equal(audio.master.channelCount, 1);
assert.equal(audio.master.channelCountMode, "explicit");
let panners = nodes.filter((n) => n.kind === "panner").length;
audio.tick("left");
assert.equal(nodes.filter((n) => n.kind === "panner").length, panners, "mono needs no panner");
audio.setMono(false);
assert.equal(audio.master.channelCount, 2);
audio.tick("left");
const panner = nodes.filter((n) => n.kind === "panner").at(-1);
assert.ok(panner && panner.pan.value < 0 && panner.out.includes(audio.alerts), "the left indicator ticks on the left");
panners = nodes.filter((n) => n.kind === "panner").length;
audio.tock("right");
assert.ok(nodes.filter((n) => n.kind === "panner").at(-1).pan.value > 0, "and clacks on the right for the right");

// The siren's pitch: higher approaching than receding at the same point of the wail.
audio.siren(200, 0, false);
audio.siren(150, 1, false);
const approaching = audio.sirenTone.oscillator.frequency.value;
audio.siren(Infinity, 2, false);
audio.siren(150, 4, false);
audio.siren(200, 5, false);
const leaving = audio.sirenTone.oscillator.frequency.value;
assert.ok(approaching > leaving, `approaching ${approaching} > leaving ${leaving}`);
audio.siren(Infinity, 6, false);

// The parking sensor: beeps by gap while reversing, a continuous tone close up, the reversing
// beeper without a sensor reading.
const oscillators = () => nodes.filter((n) => n.kind === "oscillator").length;
let before = oscillators();
c.currentTime = 10;
audio.update({ v: -1 }, "dry", false, false, { rearGap: 1.5 });
assert.equal(oscillators(), before + 1, "a beep");
assert.equal(audio.sensorGap, 1.5);
c.currentTime = 10.1;
audio.update({ v: -1 }, "dry", false, false, { rearGap: 1.5 });
assert.equal(oscillators(), before + 1, "not before its interval");
c.currentTime = 10.7;
audio.update({ v: -1 }, "dry", false, false, { rearGap: 1.5 });
assert.equal(oscillators(), before + 2, "after it");
audio.update({ v: -1 }, "dry", false, false, { rearGap: 0.2 });
assert.ok(audio.sensorTone.level.gain.value > 0, "a steady tone when very close");
audio.update({ v: -1 }, "dry", false, false, { rearGap: null });
assert.equal(audio.sensorTone.level.gain.value, 0);
assert.equal(audio.sensorGap, null, "nothing behind: the reversing beeper instead");
audio.update({ v: 2 }, "dry", false, false, { rearGap: 0.2 });
assert.equal(audio.sensorTone.level.gain.value, 0, "only while reversing");
// The cues: handover, arrival, shutter and the test sample.
before = oscillators();
audio.handover(true);
audio.handover(false);
assert.equal(oscillators(), before + 4, "two notes each way");
audio.arrival();
assert.equal(oscillators(), before + 7, "three rising notes");
const sources = () => nodes.filter((n) => n.kind === "source").length;
const s0 = sources();
audio.shutter();
assert.equal(sources(), s0 + 1, "the shutter's first click");
assert.equal(audio.test(), true);
await audio.toggle();
assert.equal(audio.test(), false, "no test sample with sound off");
assert.deepEqual(toggles, [true, false]);
audio.update({ v: -1 }, "dry", false, false, { rearGap: 0.2 });
assert.equal(audio.sensorTone.level.gain.value, 0, "sound off silences the tone");

console.log(
  "Engine, wind, squeal, cabin, Doppler, parking sensor, panned relay, cues, ambience volume and mono passed.",
);
process.exit(0);
