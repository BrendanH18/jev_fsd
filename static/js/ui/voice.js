// Voice guidance: the browser's own speech (the Web Speech API, no download and no service) says
// each turn ahead of time and again as it comes up, the arrival, and a new route's length, for
// drivers who would rather listen than read the card. It is separate from spoken guidance for
// screen readers (ui/narrator.js), which writes to live regions. Display only: nothing here
// writes simulation state. The pure parts are checked under Node
// (scripts/test_k3_hud-input-a11y_media.mjs).

import { stepAction } from "./directions.js";
import { formatDistanceIn } from "./units.js";

export const VOICE_RATES = Object.freeze({ slow: 0.85, normal: 1, fast: 1.25 });
// A turn is called out once inside this distance (or eight seconds away at speed) and once when near.
export const CALL_FAR_M = 250;
export const CALL_NEAR_M = 35;

const spoken = (distance) =>
  distance.replace(/ km$/, " kilometres").replace(/ mi$/, " miles").replace(/ m$/, " metres").replace(/ ft$/, " feet");

// What to say for a turn: "In 200 metres, turn left onto Yew Street", or just the turn when near.
export function turnCall(nav, stage, units = "kmh") {
  if (!nav?.next_turn || nav.next_turn === "none") return "";
  const action = stepAction({ dir: nav.next_turn, exit: nav.exit, street: nav.turn_street });
  if (stage === "near") return action;
  return `In ${spoken(formatDistanceIn(nav.turn_in_m, units))}, ${action.charAt(0).toLowerCase()}${action.slice(1)}`;
}

// Decides what to say from each frame's guidance, each line once: a turn when it comes within the
// far distance, again when near, the destination when it is close, and the arrival.
export class VoiceCues {
  constructor() {
    this.reset();
  }

  reset() {
    this.turn = null;
    this.stage = "";
    this.arrived = false;
    this.closing = false;
  }

  frame(nav, { speed = 0, units = "kmh" } = {}) {
    if (!nav) {
      this.turn = null;
      this.stage = "";
      return [];
    }
    if (nav.arrived) {
      if (this.arrived) return [];
      this.arrived = true;
      return ["You have arrived."];
    }
    this.arrived = false;
    const turning = nav.next_turn && nav.next_turn !== "none" && Number.isFinite(nav.turn_in_m);
    if (!turning) {
      this.turn = null;
      this.stage = "";
      const close = Number.isFinite(nav.remaining_m) && nav.remaining_m <= 120;
      const say = close && !this.closing;
      this.closing = close;
      return say ? ["Your destination is ahead."] : [];
    }
    this.closing = false;
    // (the same turn keeps its place along the route: remaining minus the distance to the turn)
    const key = `${nav.next_turn}:${Math.round((nav.remaining_m - nav.turn_in_m) / 5)}`;
    if (key !== this.turn) {
      this.turn = key;
      this.stage = "";
    }
    const far = Math.max(CALL_FAR_M, Math.abs(speed) * 8);
    const near = Math.max(CALL_NEAR_M, Math.abs(speed) * 3);
    if (nav.turn_in_m <= near && this.stage !== "near") {
      this.stage = "near";
      return [turnCall(nav, "near", units)];
    }
    if (nav.turn_in_m <= far && this.stage === "") {
      this.stage = "far";
      return [turnCall(nav, "far", units)];
    }
    return [];
  }
}

// The voices to offer: those for the page's language first, then the rest, by name.
export function sortVoices(voices, lang = "en") {
  const base = String(lang || "en")
    .toLowerCase()
    .split("-")[0];
  const mine = (voice) =>
    String(voice.lang ?? "")
      .toLowerCase()
      .startsWith(base);
  return [...(voices ?? [])].sort(
    (a, b) => Number(mine(b)) - Number(mine(a)) || String(a.name).localeCompare(String(b.name)),
  );
}

// Speaks lines through the browser. `available` is false where the browser has no speech; a new
// line replaces one still waiting, so guidance never falls behind the car.
export class Voice {
  constructor({ synth = globalThis.speechSynthesis, Utterance = globalThis.SpeechSynthesisUtterance } = {}) {
    this.synth = synth ?? null;
    this.Utterance = Utterance ?? null;
    this.enabled = false;
    this.rate = VOICE_RATES.normal;
    this.voiceName = "";
    this.volume = 1;
    this.speaking = false;
    this.onSpeaking = null;
  }

  get available() {
    return !!this.synth && typeof this.Utterance === "function";
  }

  setEnabled(on) {
    this.enabled = !!on && this.available;
    if (!this.enabled) this.stop();
    return this.enabled;
  }

  setRate(name) {
    this.rate = VOICE_RATES[name] ?? VOICE_RATES.normal;
    return this.rate;
  }

  voices() {
    return this.available ? sortVoices(this.synth.getVoices?.() ?? [], globalThis.document?.documentElement?.lang) : [];
  }

  say(text) {
    const message = String(text ?? "").trim();
    if (!this.enabled || !message) return false;
    const line = new this.Utterance(message);
    line.rate = this.rate;
    line.volume = this.volume;
    const voice = this.voiceName ? this.voices().find((v) => v.name === this.voiceName) : null;
    if (voice) line.voice = voice;
    const mark = (on) => {
      if (this.speaking === on) return;
      this.speaking = on;
      this.onSpeaking?.(on);
    };
    line.onstart = () => mark(true);
    line.onend = () => mark(false);
    line.onerror = () => mark(false);
    if (this.synth.pending) this.synth.cancel();
    this.synth.speak(line);
    return true;
  }

  stop() {
    this.synth?.cancel?.();
    if (this.speaking) {
      this.speaking = false;
      this.onSpeaking?.(false);
    }
  }
}
