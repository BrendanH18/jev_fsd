// Small procedural soundscape: no audio downloads and no sound until the user enables it.
//
// Mixing: two buses feed a limiter. The ambience bus carries the motor, road, rain and tyre noise;
// the alert bus carries the horn, indicator ticks, siren, gong, reversing beeper, speeding chime and
// impacts, with its own volume so alerts stay audible over (or without) the engine. A nearby siren
// ducks the ambience. Volumes follow a perceptual (squared) curve, and the audio device is
// suspended while sound is off or the page is hidden, so a muted drive costs no audio processing.
//
// The engine runs through five gears with a load growl under throttle and a slow idle wobble; wind
// rises with speed; tyres squeal with the grip the car uses; the hood view hears the road muffled
// from inside the cabin. The siren shifts in pitch as it nears and recedes (Doppler), indicators
// tick and clack from their own side, and a parking sensor beeps faster as the gap behind closes.
// The arithmetic lives in ui/audio-cues.js.

import {
  RangeRate,
  cabinMix,
  dopplerRatio,
  engineFrequency,
  engineState,
  indicatorPan,
  parkingInterval,
  trafficHum,
  tyreSqueal,
  windGain,
} from "./audio-cues.js";

// The gain for a 0 to 1 volume setting: loudness is perceived roughly logarithmically, so a squared
// curve makes the slider's midpoint sound like half volume rather than nearly full.
export function perceivedGain(volume) {
  if (!Number.isFinite(volume)) return 0;
  const v = Math.max(0, Math.min(1, volume));
  return v * v;
}

// How far the ambience drops under a siren at `sirenLevel` (0 to the siren's 0.1 peak): down to
// 45% at the loudest, so the siren stands out without the engine vanishing.
export function duckGain(sirenLevel) {
  const level = Number.isFinite(sirenLevel) ? Math.max(0, Math.min(0.1, sirenLevel)) / 0.1 : 0;
  return 1 - 0.55 * level;
}

// How far the ambience drops while voice guidance speaks (ui/voice.js): to 40%, so the words carry
// over the engine and the road.
export const voiceDuck = (speaking) => (speaking ? 0.4 : 1);

// The turn chime's two notes, a falling fourth, as [frequency, seconds, delay].
export const TURN_CHIME = Object.freeze([
  [784, 0.16, 0],
  [587, 0.22, 0.13],
]);

// The reversing beeper: on while the car rolls backwards faster than 0.3 m/s.
export const REVERSE_SPEED = 0.3;
export const REVERSE_BEEP_S = 0.9;
export const reversing = (ego) => Number.isFinite(ego?.v) && ego.v < -REVERSE_SPEED;

// Road noise by surface: rain and fog wet it (louder hiss), snow muffles it (a lower, quieter
// rumble with a soft crunch from the tyres).
export function surfaceMix(weather) {
  if (weather === "rain") return { wet: 1, muffle: 1, crunch: 0 };
  if (weather === "fog") return { wet: 0.3, muffle: 1, crunch: 0 };
  if (weather === "snow") return { wet: 0, muffle: 0.55, crunch: 1 };
  return { wet: 0, muffle: 1, crunch: 0 };
}

const SUSPEND_AFTER_MS = 600;

export class DriveAudio {
  constructor(button) {
    this.button = button;
    this.enabled = false;
    this.context = null;
    this.volume = 1;
    this.alertVolume = 1;
    this.ambienceVolume = 1;
    this.mono = false;
    this.sirenRange = new RangeRate();
    this.nextSensorBeep = 0;
    this.sensorGap = null;
    this.onToggle = null;
    this.paused = false;
    this.activeGain = 0;
    this.sirenLevel = 0;
    this.nextReverseBeep = 0;
    button.addEventListener("click", () => this.toggle());
    document.addEventListener("visibilitychange", () => this.updateGain());
  }

  setVolume(value) {
    if (Number.isFinite(value)) this.volume = Math.max(0, Math.min(1, value));
    this.updateGain();
  }

  // The alert bus's own level (0 to 1), on top of the master volume.
  setAlertVolume(value) {
    if (Number.isFinite(value)) this.alertVolume = Math.max(0, Math.min(1, value));
    if (this.alerts && this.context)
      this.alerts.gain.setTargetAtTime(perceivedGain(this.alertVolume), this.context.currentTime, 0.05);
  }

  // The ambience bus's own level (engine, road, wind, weather and the city), on top of the master.
  setAmbienceVolume(value) {
    if (Number.isFinite(value)) this.ambienceVolume = Math.max(0, Math.min(1, value));
  }

  // Mono output (for one-sided hearing): everything is mixed to one channel before the limiter, so
  // a cue panned to one side is heard in both ears.
  setMono(on) {
    this.mono = !!on;
    this.applyMono();
  }
  applyMono() {
    if (!this.master) return;
    try {
      this.master.channelCount = this.mono ? 1 : 2;
      this.master.channelCountMode = this.mono ? "explicit" : "max";
      this.master.channelInterpretation = "speakers";
    } catch {
      // an old implementation may refuse; stereo stays
    }
  }

  // A stereo panner into the alert bus, or the bus itself where panning is unavailable.
  pannedAlert(pan) {
    const c = this.context,
      bus = this.alerts || this.master;
    if (!pan || this.mono || typeof c.createStereoPanner !== "function") return { input: bus, dispose() {} };
    const panner = c.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    panner.connect(bus);
    return { input: panner, dispose: () => panner.disconnect() };
  }

  updateGain() {
    if (!this.master) return;
    const audible = this.enabled && !this.paused && !document.hidden;
    const gain = audible ? perceivedGain(this.volume) * 0.4 : 0;
    if (this.activeGain !== gain) {
      this.activeGain = gain;
      this.master.gain.setTargetAtTime(gain, this.context.currentTime, 0.08);
    }
    this.updateDevice();
  }

  // Suspend the device shortly after sound goes off or the page hides (after the fade), and resume
  // it as soon as sound is wanted again.
  updateDevice() {
    const c = this.context;
    if (!c || typeof c.suspend !== "function") return;
    const wanted = this.enabled && !document.hidden;
    if (wanted) {
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
      if (this.suspended && c.state === "suspended") c.resume?.().catch?.(() => {});
      this.suspended = false;
      return;
    }
    if (c.state !== "running" || this.suspendTimer) return;
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.context !== c || (this.enabled && !document.hidden) || c.state !== "running") return;
      this.suspended = true;
      c.suspend().catch?.(() => {});
    }, SUSPEND_AFTER_MS);
  }

  // The system can stop the device under us (a phone call, a Bluetooth switch, iOS "interrupted").
  // Resume when we can; if it stays stopped, offer to resume by hand.
  deviceStateChanged() {
    const c = this.context;
    if (!c || !this.enabled || document.hidden || this.suspended || c.state === "running" || c.state === "closed")
      return;
    Promise.resolve(c.resume?.())
      .catch(() => {})
      .then(() => {
        if (this.context !== c || !this.enabled || c.state === "running" || this.suspended) return;
        this.enabled = false;
        this.button.textContent = "Resume sound";
        this.button.title = "The system paused audio. Select to resume.";
        this.button.setAttribute("aria-pressed", "false");
        this.updateGain();
      });
  }

  create() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) throw new Error("Audio is unavailable in this browser");
    const c = (this.context = new Context()),
      master = (this.master = c.createGain());
    master.gain.value = 0;
    // A limiter keeps a horn over a siren over the engine from clipping.
    const limiter = c.createDynamicsCompressor?.();
    if (limiter) {
      limiter.threshold.value = -10;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.2;
      master.connect(limiter);
      limiter.connect(c.destination);
    } else master.connect(c.destination);
    const ambience = (this.ambience = c.createGain());
    const alerts = (this.alerts = c.createGain());
    ambience.connect(master);
    alerts.gain.value = perceivedGain(this.alertVolume);
    alerts.connect(master);
    this.applyMono();
    c.onstatechange = () => this.deviceStateChanged();
    const makeTone = (type, frequency, gain) => {
      const oscillator = c.createOscillator(),
        level = c.createGain();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      level.gain.value = gain;
      oscillator.connect(level);
      level.connect(ambience);
      oscillator.start();
      return { oscillator, level };
    };
    this.motor = makeTone("sine", 65, 0.12);
    this.harmonic = makeTone("triangle", 130, 0.035);
    // the engine's load growl: a sawtooth through a low-pass that opens with the throttle
    const growl = c.createOscillator(),
      growlFilter = c.createBiquadFilter(),
      growlLevel = c.createGain();
    growl.type = "sawtooth";
    growl.frequency.value = 65;
    growlFilter.type = "lowpass";
    growlFilter.frequency.value = 300;
    growlLevel.gain.value = 0;
    growl.connect(growlFilter);
    growlFilter.connect(growlLevel);
    growlLevel.connect(ambience);
    growl.start();
    this.growl = { oscillator: growl, filter: growlFilter, level: growlLevel };
    // a slow wobble on the motor's pitch, so an idling car does not drone one pure tone
    const wobble = c.createOscillator(),
      wobbleDepth = c.createGain();
    wobble.frequency.value = 2.7;
    wobbleDepth.gain.value = 1.2;
    wobble.connect(wobbleDepth);
    wobbleDepth.connect(this.motor.oscillator.frequency);
    wobble.start();
    this.wobble = { oscillator: wobble, depth: wobbleDepth };
    const buffer = (this.noiseBuffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)),
      data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = c.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const filtered = (type, frequency) => {
      const filter = c.createBiquadFilter(),
        level = c.createGain();
      filter.type = type;
      filter.frequency.value = frequency;
      level.gain.value = 0;
      noise.connect(filter);
      filter.connect(level);
      level.connect(ambience);
      return { filter, level };
    };
    this.road = filtered("lowpass", 700);
    this.rain = filtered("highpass", 1800);
    this.tires = filtered("bandpass", 1600);
    this.crunch = filtered("bandpass", 420);
    this.crunch.filter.Q.value = 1.4;
    this.wind = filtered("bandpass", 480);
    this.wind.filter.Q.value = 0.5;
    this.hum = filtered("lowpass", 180);
    noise.start();
    // the parking sensor's continuous tone, for a gap under 0.4 m
    const sensor = c.createOscillator(),
      sensorLevel = c.createGain();
    sensor.frequency.value = 1500;
    sensorLevel.gain.value = 0;
    sensor.connect(sensorLevel);
    sensorLevel.connect(alerts);
    sensor.start();
    this.sensorTone = { oscillator: sensor, level: sensorLevel };
    // an emergency vehicle's siren: a square wave through a band-pass filter, swept up and down
    const siren = c.createOscillator(),
      band = c.createBiquadFilter(),
      level = c.createGain();
    siren.type = "square";
    siren.frequency.value = 700;
    band.type = "bandpass";
    band.frequency.value = 1100;
    band.Q.value = 0.7;
    level.gain.value = 0;
    siren.connect(band);
    band.connect(level);
    level.connect(alerts);
    siren.start();
    this.sirenTone = { oscillator: siren, level };
  }

  async toggle() {
    if (this.button.disabled) return;
    this.button.disabled = true;
    try {
      if (this.enabled) this.enabled = false;
      else {
        if (!this.context) this.create();
        clearTimeout(this.suspendTimer);
        this.suspendTimer = null;
        this.suspended = false;
        if (this.context.state !== "running") await this.context.resume();
        if (this.context.state !== "running") throw new Error("The audio device did not start");
        this.enabled = true;
        this.lastStrike = null;
      }
      this.button.title = "";
      this.button.textContent = this.enabled ? "Sound on" : "Sound off";
      this.button.setAttribute("aria-pressed", String(this.enabled));
      this.updateGain();
      this.onToggle?.(this.enabled);
    } catch (err) {
      const context = this.context;
      this.context = null;
      this.master = null;
      this.ambience = null;
      this.alerts = null;
      this.activeGain = 0;
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
      this.button.textContent = "Retry sound";
      this.button.title = err.message;
      this.button.setAttribute("aria-pressed", "false");
    } finally {
      this.button.disabled = false;
    }
  }

  // Once a frame. `scene` (all optional, read from the world by ui/drive-assists.js): `throttle`
  // 0 to 1, `rearGap` the parking sensor's gap in metres (null: nothing behind, undefined: no
  // sensor), `traffic` the vehicles within earshot.
  update(ego, weather, paused, hood, scene = {}) {
    this.paused = paused;
    this.updateGain();
    if (!this.enabled || paused || document.hidden || this.context?.state !== "running") {
      this.setSensorTone(false);
      return;
    }
    const t = this.context.currentTime,
      speed = Number.isFinite(ego.v) ? Math.abs(ego.v) : 0,
      { wet, muffle, crunch } = surfaceMix(weather),
      cabin = cabinMix(!!hood);
    const set = (param, value) => param?.setTargetAtTime(value, t, 0.08);
    const ax = Number.isFinite(ego.ax) ? ego.ax : 0;
    const throttle = Number.isFinite(scene.throttle) ? scene.throttle : Math.max(0, Math.min(1, ax / 3));
    const engine = engineState(speed, throttle);
    const pitch = engineFrequency(engine.rpm);
    set(this.motor.oscillator.frequency, pitch + Math.max(0, ax) * 2);
    set(this.harmonic.oscillator.frequency, pitch * 2);
    set(this.motor.level.gain, (0.08 + Math.min(speed / 100, 0.15)) * cabin.engine);
    if (this.growl) {
      set(this.growl.oscillator.frequency, pitch);
      set(this.growl.filter.frequency, 250 + 1400 * throttle);
      set(this.growl.level.gain, 0.012 + 0.03 * throttle);
    }
    set(this.road.level.gain, Math.min(0.3, speed * 0.008) * (1 + wet * 0.5) * muffle * cabin.road);
    set(this.road.filter.frequency, (350 + speed * 35) * (crunch ? 0.6 : 1) * cabin.cutoff);
    set(this.rain.level.gain, wet * (hood ? 0.11 : 0.07));
    set(this.crunch?.level.gain, crunch * Math.min(0.05, speed * 0.004) * cabin.road);
    set(this.tires.level.gain, tyreSqueal(ego) * cabin.tyres);
    set(this.wind?.level.gain, windGain(speed) * cabin.wind);
    set(this.wind?.filter.frequency, (380 + speed * 14) * cabin.cutoff);
    set(this.hum?.level.gain, trafficHum(scene.traffic));
    set(
      this.ambience?.gain,
      duckGain(this.sirenLevel) * voiceDuck(this.voiceSpeaking) * perceivedGain(this.ambienceVolume),
    );
    const interval = scene.rearGap === undefined || !reversing(ego) ? null : parkingInterval(scene.rearGap);
    this.sensorGap = interval == null ? null : scene.rearGap;
    this.setSensorTone(interval === 0);
    if (interval != null) {
      // the parking sensor takes over from the slow reversing beeper
      this.nextReverseBeep = 0;
      if (interval > 0 && t >= this.nextSensorBeep) {
        this.nextSensorBeep = t + interval;
        this.beep([1500], Math.min(0.08, interval * 0.5), 0.045);
      }
    } else if (reversing(ego)) {
      this.nextSensorBeep = 0;
      if (t >= this.nextReverseBeep) {
        this.nextReverseBeep = t + REVERSE_BEEP_S;
        this.beep([1050], 0.22, 0.05);
      }
    } else {
      this.nextReverseBeep = 0;
      this.nextSensorBeep = 0;
    }
  }

  setSensorTone(on) {
    if (!this.sensorTone || !this.context) return;
    const level = on ? 0.035 : 0;
    if (this.sensorTone.on === on) return;
    this.sensorTone.on = on;
    this.sensorTone.level.gain.setTargetAtTime(level, this.context.currentTime, 0.02);
  }

  // The siren of the nearest emergency vehicle `distance` m away (Infinity: none): a wail rising
  // from 650 to 1,350 Hz and back every 4 s, a fast yelp within 60 m, louder as it nears.
  siren(distance, t, paused) {
    if (!this.enabled || this.context?.state !== "running") return;
    const now = this.context.currentTime,
      near = Number.isFinite(distance) && !paused;
    const level = near ? 0.1 * Math.min(1, Math.max(0, 1 - distance / 260)) ** 2 : 0;
    this.sirenLevel = level;
    this.sirenTone.level.gain.setTargetAtTime(level, now, 0.1);
    if (!near) {
      if (!Number.isFinite(distance)) this.sirenRange.reset();
      return;
    }
    // (higher as it closes in, lower once it has passed)
    const shift = dopplerRatio(this.sirenRange.update(distance, t));
    const period = distance < 60 ? 0.35 : 4,
      u = (t % period) / period,
      sweep = u < 0.5 ? u * 2 : 2 - u * 2;
    this.sirenTone.oscillator.frequency.setTargetAtTime((650 + 700 * sweep) * shift, now, 0.02);
  }

  // A streetcar's gong `distance` m away while it rings (Infinity: none): a double strike every 1.2 s,
  // a bell's inharmonic partials, quieter farther off.
  gong(distance, t, paused) {
    if (!Number.isFinite(distance)) {
      this.lastStrike = null;
      return;
    }
    if (!this.enabled || paused || distance >= 250 || this.context?.state !== "running") return;
    const strike = Math.floor(t / 0.3);
    if (strike === this.lastStrike || strike % 4 > 1) return;
    this.lastStrike = strike;
    this.beep([1180, 2950, 4300], 0.5, 0.05 * Math.min(1, Math.max(0, 1 - distance / 250)) ** 2);
  }

  // The indicator relay: a sharp click as the lamp lights and a softer clack as it goes out, from
  // the indicated side.
  tick(side = null) {
    this.click(2600, 0.014, 0.05, indicatorPan(side));
  }
  tock(side = null) {
    this.click(1700, 0.012, 0.03, indicatorPan(side));
  }
  click(frequency, duration, volume, pan = 0) {
    if (!this.activeGain || this.context?.state !== "running") return;
    const c = this.context;
    if (!this.noiseBuffer) return this.beep([frequency / 3], duration * 3, volume / 2);
    const t = c.currentTime,
      source = c.createBufferSource(),
      filter = c.createBiquadFilter(),
      level = c.createGain(),
      out = this.pannedAlert(pan);
    source.buffer = this.noiseBuffer;
    filter.type = "bandpass";
    filter.frequency.value = frequency;
    filter.Q.value = 4;
    level.gain.setValueAtTime(volume, t);
    level.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    source.connect(filter);
    filter.connect(level);
    level.connect(out.input);
    source.start(t, Math.random());
    source.stop(t + duration + 0.02);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      level.disconnect();
      out.dispose();
    };
  }
  // Autopilot taking over (rising) or handing back (falling).
  handover(on) {
    if (on) {
      this.beep([660], 0.14, 0.05);
      this.beep([990], 0.18, 0.045, 0.11);
    } else {
      this.beep([990], 0.14, 0.05);
      this.beep([660], 0.2, 0.045, 0.11);
    }
  }
  // A drive's arrival: three rising notes.
  arrival() {
    this.beep([784], 0.16, 0.045);
    this.beep([988], 0.16, 0.045, 0.12);
    this.beep([1175], 0.3, 0.045, 0.24);
  }
  // Photo mode's shutter.
  shutter() {
    this.click(3200, 0.03, 0.06);
    setTimeout(() => this.click(2200, 0.04, 0.05), 70);
  }
  // A short sample of both buses, to set the volumes by ear.
  test() {
    if (!this.activeGain || this.context?.state !== "running") return false;
    this.chime();
    const c = this.context,
      t = c.currentTime;
    this.motor.level.gain.setTargetAtTime(0.2, t, 0.05);
    this.motor.level.gain.setTargetAtTime(0.08, t + 0.5, 0.2);
    return true;
  }
  horn() {
    this.beep([350, 440], 0.32, 0.14);
  }
  // Two soft falling notes: a turn is coming up (ui/hud-extras.js decides when).
  turnChime() {
    if (!this.activeGain || this.context?.state !== "running") return false;
    for (const [frequency, duration, delay] of TURN_CHIME) this.beep([frequency], duration, 0.05, delay);
    return true;
  }
  // Voice guidance started or stopped speaking: the ambience ducks under it.
  setVoiceDuck(on) {
    this.voiceSpeaking = !!on;
  }
  // A rising two-note chime: over the speed limit.
  chime() {
    if (!this.activeGain || this.context?.state !== "running") return;
    this.beep([880], 0.18, 0.06);
    this.beep([1320], 0.22, 0.05, 0.14);
  }
  // A thud for a collision (`strength` 1) or a knock for a kerb strike (smaller): a burst of
  // low-passed noise with a falling body tone.
  impact(strength = 1) {
    if (!this.activeGain || this.context?.state !== "running" || !this.noiseBuffer) return;
    const c = this.context,
      t = c.currentTime,
      s = Math.max(0.1, Math.min(1, Number(strength) || 0));
    const source = c.createBufferSource(),
      filter = c.createBiquadFilter(),
      level = c.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = "lowpass";
    filter.frequency.value = 260 + 500 * s;
    level.gain.setValueAtTime(0, t);
    level.gain.linearRampToValueAtTime(0.35 * s, t + 0.005);
    level.gain.exponentialRampToValueAtTime(0.0001, t + 0.18 + 0.25 * s);
    source.connect(filter);
    filter.connect(level);
    level.connect(this.alerts || this.master);
    source.start(t, Math.random());
    source.stop(t + 0.5);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      level.disconnect();
    };
    const body = c.createOscillator(),
      bodyLevel = c.createGain();
    body.frequency.setValueAtTime(90 + 40 * s, t);
    body.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    bodyLevel.gain.setValueAtTime(0.25 * s, t);
    bodyLevel.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    body.connect(bodyLevel);
    bodyLevel.connect(this.alerts || this.master);
    body.start(t);
    body.stop(t + 0.32);
    body.onended = () => {
      body.disconnect();
      bodyLevel.disconnect();
    };
  }
  beep(frequencies, duration, volume, delay = 0) {
    if (!this.activeGain || this.context?.state !== "running") return;
    const c = this.context,
      t = c.currentTime + delay;
    for (const frequency of frequencies) {
      const oscillator = c.createOscillator(),
        level = c.createGain();
      oscillator.frequency.value = frequency;
      level.gain.setValueAtTime(0, t);
      level.gain.linearRampToValueAtTime(volume, t + 0.01);
      level.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      oscillator.connect(level);
      level.connect(this.alerts || this.master);
      oscillator.start(t);
      oscillator.stop(t + duration);
      oscillator.onended = () => {
        oscillator.disconnect();
        level.disconnect();
      };
    }
  }
}

// The speeding chime's state: it sounds once on going more than 10% (and 1 m/s) over the limit while
// driving by hand, and re-arms only after dropping back under the limit.
export class SpeedingCue {
  constructor() {
    this.over = false;
  }
  // Whether to chime now, for speed `v` and limit `limit` (both m/s).
  check(v, limit, manual = true) {
    const speed = Number.isFinite(v) ? Math.abs(v) : 0;
    if (!manual || !(limit > 0)) {
      this.over = false;
      return false;
    }
    if (this.over) {
      if (speed <= limit) this.over = false;
      return false;
    }
    if (speed > limit * 1.1 && speed > limit + 1) {
      this.over = true;
      return true;
    }
    return false;
  }
}
