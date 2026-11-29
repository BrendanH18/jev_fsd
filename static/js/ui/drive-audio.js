// Small procedural soundscape: no audio downloads and no sound until the user enables it.
//
// Mixing: two buses feed a limiter. The ambience bus carries the motor, road, rain and tyre noise;
// the alert bus carries the horn, indicator ticks, siren, gong, reversing beeper, speeding chime and
// impacts, with its own volume so alerts stay audible over (or without) the engine. A nearby siren
// ducks the ambience. Volumes follow a perceptual (squared) curve, and the audio device is
// suspended while sound is off or the page is hidden, so a muted drive costs no audio processing.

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
    noise.start();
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

  update(ego, weather, paused, hood) {
    this.paused = paused;
    this.updateGain();
    if (!this.enabled || paused || document.hidden || this.context?.state !== "running") return;
    const t = this.context.currentTime,
      speed = Number.isFinite(ego.v) ? Math.abs(ego.v) : 0,
      { wet, muffle, crunch } = surfaceMix(weather);
    const set = (param, value) => param?.setTargetAtTime(value, t, 0.08);
    set(this.motor.oscillator.frequency, 55 + speed * 6 + Math.max(0, Number.isFinite(ego.ax) ? ego.ax : 0) * 8);
    set(this.harmonic.oscillator.frequency, 110 + speed * 12);
    set(this.motor.level.gain, 0.08 + Math.min(speed / 100, 0.15));
    set(this.road.level.gain, Math.min(0.3, speed * 0.008) * (1 + wet * 0.5) * muffle);
    set(this.road.filter.frequency, (350 + speed * 35) * (crunch ? 0.6 : 1));
    set(this.rain.level.gain, wet * (hood ? 0.11 : 0.07));
    set(this.crunch?.level.gain, crunch * Math.min(0.05, speed * 0.004));
    set(
      this.tires.level.gain,
      Math.min(0.16, Math.max(0, Math.abs(Number.isFinite(ego.latAccel) ? ego.latAccel : 0) - 4) * 0.02),
    );
    set(this.ambience?.gain, duckGain(this.sirenLevel));
    if (reversing(ego)) {
      if (t >= this.nextReverseBeep) {
        this.nextReverseBeep = t + REVERSE_BEEP_S;
        this.beep([1050], 0.22, 0.05);
      }
    } else this.nextReverseBeep = 0;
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
    if (!near) return;
    const period = distance < 60 ? 0.35 : 4,
      u = (t % period) / period,
      sweep = u < 0.5 ? u * 2 : 2 - u * 2;
    this.sirenTone.oscillator.frequency.setTargetAtTime(650 + 700 * sweep, now, 0.02);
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

  tick() {
    this.beep([850], 0.045, 0.025);
  }
  horn() {
    this.beep([350, 440], 0.32, 0.14);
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
