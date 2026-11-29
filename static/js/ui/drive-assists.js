// Feedback and assists around manual driving, kept out of main.js: the Controls and sound settings,
// the driving keys (with the keyboard help kept in step), haptic, sound and screen-reader feedback
// for incidents, the speeding chime and the spoken status. Display and input only: nothing here
// writes simulation state.

import { $, h } from "../common.js";
import { Announcer, statusReadout } from "./announcer.js";
import { SpeedingCue } from "./drive-audio.js";
import { controlsSettings, touchRangePreference } from "./controls-settings.js";
import { SHORTCUT_KEYS } from "./input.js";
import { bindingKeys, bindingsPreference, copyBindings } from "./key-bindings.js";
import { STEER_RANGES } from "./touch.js";

// The physical and spoken feedback for a drive event: gamepad rumble (strength, ms), a phone
// vibration (ms), an impact sound (strength) and an assertive announcement. Null for other events.
export function incidentFeedback(ev) {
  if (ev?.type === "collision") {
    const what = String(ev.kind || "object").replace(/_/g, " ");
    return { rumble: [1, 260], buzz: 120, impact: 1, say: `Collision with ${what}.` };
  }
  if (ev?.type === "kerb_strike") return { rumble: [0.45, 120], buzz: 50, impact: 0.35, say: "Kerb strike." };
  return null;
}

// Extra keyboard help rows (the static list in index.html covers the rest).
const HELP_ROWS = [
  ["K", "Read out speed, limit, guidance and conditions (screen readers)"],
  ["+ / −", "Zoom the focused driving view; double-click or double-tap recentres it"],
];
const GAMEPAD_ROWS = [
  ["Right stick", "Turn the 360° camera"],
  ["In dialogs", "D-pad or left stick moves, ← → change a value, A selects, B goes back"],
];

export class DriveAssists {
  constructor({ input, audio, getTouch = () => null, settingsRoot = $("#settings"), keysHelp = $("#keys-help") }) {
    Object.assign(this, { input, audio, getTouch });
    this.gamepad = null;
    this.announcer = new Announcer();
    this.speeding = new SpeedingCue();
    this.keyPreference = bindingsPreference(SHORTCUT_KEYS);
    input.setBindings(this.keyPreference.read());
    this.controls = controlsSettings({
      getBindings: () => input.bindings,
      setBindings: (bindings) => this.setBindings(bindings),
      shortcutKeys: SHORTCUT_KEYS,
      onTouchRange: (px) => this.getTouch()?.setRange(px),
      onAlertVolume: (value) => audio.setAlertVolume(value),
    });
    audio.setAlertVolume(this.controls.alertVolume());
    // Settings > Controls holds the section (hud.js would otherwise adopt a stray into Agents).
    const panel = settingsRoot?.querySelector('[data-settings-panel="controls"]');
    const footer = settingsRoot?.querySelector(".world-settings-footer");
    if (panel) panel.append(this.controls.el);
    else if (footer) footer.before(this.controls.el);
    else settingsRoot?.append(this.controls.el);
    this.extendHelp(keysHelp);
    this.showBindings();
  }

  // The touch steering slide the settings ask for (for TouchControls).
  touchRange() {
    return STEER_RANGES[touchRangePreference.read()];
  }

  setBindings(bindings) {
    this.input.setBindings(copyBindings(bindings));
    this.keyPreference.write(this.input.bindings);
    this.showBindings();
  }

  extendHelp(keysHelp) {
    const lists = keysHelp?.querySelectorAll("dl");
    if (!lists?.length) return;
    const rows = (items) =>
      items.flatMap(([keys, text]) => [
        h("dt", {}, ...keys.split(" / ").flatMap((k, i) => [i ? " / " : "", h("kbd", {}, k)])),
        h("dd", {}, text),
      ]);
    lists[0].append(...rows(HELP_ROWS));
    lists[lists.length - 1].append(...GAMEPAD_ROWS.flatMap(([keys, text]) => [h("dt", {}, keys), h("dd", {}, text)]));
  }

  // Keep the keyboard help's driving rows on the keys in use.
  showBindings() {
    const b = this.input.bindings;
    $("#keyboard-drive-keys")?.replaceChildren(...bindingKeys(b, ["throttle", "left", "brake", "right"]));
    $("#keyboard-hard-brake-keys")?.replaceChildren(...bindingKeys(b, ["hardBrake"]));
    this.controls.refreshKeys();
  }

  // Feedback for this step's drive events.
  events(events) {
    for (const ev of events || []) {
      const feedback = incidentFeedback(ev);
      if (!feedback) continue;
      if (this.controls.vibration()) {
        this.gamepad?.rumble(...feedback.rumble);
        this.getTouch()?.buzz(feedback.buzz);
      }
      this.audio.impact(feedback.impact);
      this.announcer.say(feedback.say, { assertive: true });
    }
  }

  // Once a frame: the speeding chime while driving by hand.
  frame({ speed, limit, manual, paused }) {
    if (paused) return;
    const chime = this.speeding.check(speed, limit, manual);
    if (chime && this.controls.speedingChime() && this.audio.enabled) this.audio.chime();
  }

  // The status key (K): read the driving status aloud.
  speakStatus(state) {
    this.announcer.say(statusReadout(state), { force: true });
  }
}
