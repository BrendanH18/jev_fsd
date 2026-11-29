// Feedback and assists around manual driving, kept out of main.js: the Controls and sound, Test
// controls and Accessibility settings, the driving keys (with the keyboard help kept in step), the
// steering wheel and tilt sources, haptic, sound, caption and screen-reader feedback for incidents,
// the speeding chime, spoken guidance and the spoken status. Display and input only: nothing here
// writes simulation state (the world is only read: the car, its road and what is near it).

import { $, h } from "../common.js";
import { accessibilitySettings } from "./a11y-settings.js";
import { Announcer, incidentsReadout, statusReadout } from "./announcer.js";
import { RangeRate, rearGap } from "./audio-cues.js";
import { Captions, soundCaption } from "./captions.js";
import {
  analogPedalsPreference,
  controlsSettings,
  readPadButtons,
  tiltPreference,
  touchActionsPreference,
  touchOpacityPreference,
  touchRangePreference,
  touchSizePreference,
} from "./controls-settings.js";
import { SpeedingCue } from "./drive-audio.js";
import { BUTTON, buttonName, getPedalLayout } from "./gamepad.js";
import { SHORTCUT_KEYS } from "./input.js";
import { InputMonitor } from "./input-monitor.js";
import { bindingKeys, bindingsPreference, copyBindings } from "./key-bindings.js";
import { Narrator } from "./narrator.js";
import { t } from "./strings.js";
import { TiltSteering } from "./tilt.js";
import { STEER_RANGES } from "./touch.js";
import { WheelInput, isWheel } from "./wheel.js";

// The physical and spoken feedback for a drive event: gamepad rumble (strength, ms), a phone
// vibration (ms), an impact sound (strength), an assertive announcement and a caption. Null for
// other events.
export function incidentFeedback(ev) {
  if (ev?.type === "collision") {
    const what = String(ev.kind || "object").replace(/_/g, " ");
    return { rumble: [1, 260], buzz: 120, impact: 1, say: t("incident.collision", { what }), caption: "collision" };
  }
  if (ev?.type === "kerb_strike")
    return { rumble: [0.45, 120], buzz: 50, impact: 0.35, say: t("incident.kerb"), caption: "kerb" };
  return null;
}

// The vehicles within earshot of the car (for the city's background hum). Read only.
export function trafficNear(world, radius = 80) {
  const ego = world?.ego;
  if (!ego || !Array.isArray(world.npcs)) return 0;
  let n = 0;
  for (const v of world.npcs) if (Math.abs(v.x - ego.x) < radius && Math.abs(v.y - ego.y) < radius) n++;
  return n;
}

// A second press of the status key within this long reads the drive's incidents.
export const STATUS_REPEAT_MS = 3000;

// Extra keyboard help rows (the static list in index.html covers the rest).
const HELP_ROWS = [
  ["K", "Read out speed, limit, street, heading, guidance and conditions; press again for the drive's incidents"],
  ["+ / −", "Zoom the focused driving view; double-click or double-tap recentres it"],
];
const GAMEPAD_ROWS = [
  ["Right stick", "Turn the 360° camera"],
  ["In dialogs", "D-pad or left stick moves, ← → change a value, A selects, B goes back"],
];
// Help rows that name pad buttons, relabelled for the pad in use: [buttons, text].
const PAD_ROWS = [
  [[BUTTON.LS, BUTTON.RS], "Click: read out the status / recentre the camera"],
  [[BUTTON.LB, BUTTON.RB], "In dialogs: previous / next tab"],
];
// The static help's Xbox names, and which button each one is.
const XBOX = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, View: 8, Menu: 9 };

export class DriveAssists {
  constructor({
    input,
    audio,
    getTouch = () => null,
    settingsRoot = $("#settings"),
    keysHelp = $("#keys-help"),
    blocked = () => false,
  }) {
    Object.assign(this, { input, audio, getTouch });
    this.pad = null;
    this.hooks = { blocked, badge: null, lost: null };
    this.announcer = new Announcer();
    this.captions = new Captions();
    this.narrator = new Narrator();
    this.speeding = new SpeedingCue();
    this.kerbStrikes = 0;
    this.lastStatusAt = -Infinity;
    this.wasAutopilot = null;
    this.wasFinished = false;
    this.lastSide = null;
    this.ranges = new Map();
    this.keyPreference = bindingsPreference(SHORTCUT_KEYS);
    input.setBindings(this.keyPreference.read());
    // A steering wheel and tilt steering are input sources of their own (ui/wheel.js, ui/tilt.js).
    this.wheel = input.addSource(
      new WheelInput({
        actions: input.actions,
        blocked: () => input.isBlocked() || this.hooks.blocked(),
        onConnect: (pad, { pedals }) => {
          const name =
            String(pad.id || "wheel")
              .split("(")[0]
              .trim()
              .slice(0, 32) || "wheel";
          this.hooks.badge?.(
            `STEERING WHEEL CONNECTED · ${name} · ${pedals ? "paddles indicate" : "set up its pedals in Settings › Controls"}`,
          );
        },
        onDisconnect: (_id, { driving }) => this.hooks.lost?.(driving, "STEERING WHEEL"),
      }),
    );
    this.tilt = input.addSource(new TiltSteering());
    if (tiltPreference.read()) this.tilt.enable(true);
    this.controls = controlsSettings({
      getBindings: () => input.bindings,
      setBindings: (bindings) => this.setBindings(bindings),
      shortcutKeys: SHORTCUT_KEYS,
      onTouchRange: (px) => this.getTouch()?.setRange(px),
      onAlertVolume: (value) => audio.setAlertVolume(value),
      onAmbienceVolume: (value) => audio.setAmbienceVolume?.(value),
      onPadButtons: (table) => this.pad?.setButtonActions(table),
      onTouch: () => this.applyTouch(),
      padFamily: () => this.pad?.family() ?? "xbox",
      wheel: this.wheel,
      tilt: this.tilt,
      testSound: () => !!audio.enabled && audio.test?.() !== false,
    });
    audio.setAlertVolume(this.controls.alertVolume());
    audio.setAmbienceVolume?.(this.controls.ambienceVolume());
    this.monitor = new InputMonitor({ describe: () => input.describe() });
    this.a11y = accessibilitySettings({
      systemMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null,
      onChange: (name) => this.applyAccessibility(name),
    });
    this.applyAccessibility();
    // Settings > Controls holds the sections (hud.js would otherwise adopt a stray into Agents).
    const panel = settingsRoot?.querySelector('[data-settings-panel="controls"]');
    const footer = settingsRoot?.querySelector(".world-settings-footer");
    const sections = [this.controls.el, this.monitor.el, this.a11y.el];
    if (panel) panel.append(...sections);
    else if (footer) footer.before(...sections);
    else settingsRoot?.append(...sections);
    this.extendHelp(keysHelp);
    this.showBindings();
    input.onDevice = () => this.monitor.update();
    this.autostart();
  }

  // The gamepad source (main.js creates it): wheels are left to the wheel source, and the saved
  // button table applies.
  get gamepad() {
    return this.pad;
  }
  set gamepad(pad) {
    this.pad = pad;
    if (!pad) return;
    pad.ignore = isWheel;
    pad.setButtonActions?.(readPadButtons());
  }

  // main.js's notices: `badge(text)` for a connection, `lost(driving, what)` when a device goes.
  connect({ badge, lost }) {
    Object.assign(this.hooks, { badge, lost });
  }

  // The touch steering slide the settings ask for (for TouchControls).
  touchRange() {
    return STEER_RANGES[touchRangePreference.read()];
  }

  // Apply the touch options to the controls once they exist (and whenever they change).
  applyTouch(touch = this.getTouch()) {
    if (!touch) return;
    touch.setAnalogPedals?.(analogPedalsPreference.read());
    touch.setSize?.(touchSizePreference.read());
    touch.setOpacity?.(touchOpacityPreference.read());
    touch.showActions?.(touchActionsPreference.read());
    touch.haptics = this.controls.vibration();
  }

  applyAccessibility(name = null) {
    const v = this.a11y.values;
    if (!name || name === "captions") this.captions.setEnabled(v.captions);
    if (!name || name === "mono") this.audio.setMono?.(v.mono);
    if (!name || name === "sticky") this.input.setSticky?.(v.sticky);
    if (!name || name === "steerRamp") this.input.setSteerRamp?.(this.a11y.steerRamp());
    if (!name || name === "guidance") this.narrator.reset();
    if (name === "motion") this.onMotionChange?.();
  }

  // Whether the interface should hold still (for the camera motion default in main.js).
  reducedMotion() {
    return this.a11y.reducedMotion();
  }

  // Turn sound on at the first key press or tap when the setting asks (browsers need a gesture).
  // The sound key and button are left alone: they toggle sound themselves.
  autostart() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const start = (ev) => {
      if (!this.controls.autostart()) return;
      const key = typeof ev.key === "string" ? ev.key.toLowerCase() : "";
      if (key === "m" || ev.target?.closest?.("#drive-sound")) return;
      window.removeEventListener("keydown", start, true);
      window.removeEventListener("pointerdown", start, true);
      if (!this.audio.enabled) void this.audio.toggle();
    };
    window.addEventListener("keydown", start, true);
    window.addEventListener("pointerdown", start, true);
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
    const pad = lists[lists.length - 1];
    pad.append(...GAMEPAD_ROWS.flatMap(([keys, text]) => [h("dt", {}, keys), h("dd", {}, text)]));
    pad.append(
      ...PAD_ROWS.flatMap(([buttons, text]) => [
        h(
          "dt",
          {},
          ...buttons.flatMap((b, i) => [i ? " / " : "", h("kbd", { "data-pad-button": String(b) }, buttonName(b))]),
        ),
        h("dd", {}, text),
      ]),
      h("dt", {}, "Steering wheel"),
      h(
        "dd",
        {},
        "Steer and use the pedals; the paddles work the indicators. Set up the pedals in Settings › Controls.",
      ),
    );
    // (the static rows name Xbox buttons: mark them so they follow the pad in use)
    for (const kbd of pad.querySelectorAll("kbd:not([data-pad-button])"))
      if (Object.hasOwn(XBOX, kbd.textContent)) kbd.dataset.padButton = String(XBOX[kbd.textContent]);
    this.padHelp = pad;
    this.labelPad("xbox");
  }

  // Name the help's pad buttons for a family, with the triggers as the pedal setting has them.
  labelPad(family) {
    this.padFamily = family;
    const swapped = getPedalLayout() === "swapped";
    for (const kbd of this.padHelp?.querySelectorAll("kbd[data-pad-button]") || []) {
      let button = Number(kbd.dataset.padButton);
      if (swapped && (button === BUTTON.LT || button === BUTTON.RT))
        button = button === BUTTON.LT ? BUTTON.RT : BUTTON.LT;
      const name = buttonName(button, family);
      if (kbd.textContent !== name) kbd.textContent = name;
    }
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
      if (ev.type === "kerb_strike") this.kerbStrikes++;
      if (this.controls.vibration()) {
        this.pad?.rumble(...feedback.rumble);
        this.getTouch()?.buzz(feedback.buzz);
      }
      this.audio.impact(feedback.impact);
      this.captions.show(feedback.caption, t(`caption.${feedback.caption}`), 1500);
      this.announcer.say(feedback.say, { assertive: true });
    }
  }

  // A new drive: incident counts start again.
  resetDrive() {
    this.kerbStrikes = 0;
    this.lastStatusAt = -Infinity;
  }

  // The horn: plays with sound on and is captioned either way. Returns whether it sounded.
  horn() {
    this.captions.show("horn", t("caption.horn"), 900);
    if (!this.audio.enabled) return false;
    this.audio.horn();
    return true;
  }

  // The indicator relay, as the lamp lights (`on`) and goes out.
  blink(on, side) {
    if (on) this.lastSide = side;
    if (this.audio.enabled) {
      if (on) this.audio.tick(side);
      else this.audio.tock?.(this.lastSide);
    }
  }

  // A feature's sound this frame: `name` from its record, `distance` m (Infinity: none) at sim time
  // `t`; the caption says whether it is coming or going.
  sound(name, distance, t) {
    if (!this.captions.enabled) return;
    if (!this.ranges.has(name)) this.ranges.set(name, new RangeRate(0.2));
    const range = this.ranges.get(name);
    if (!Number.isFinite(distance) || distance >= 260) {
      range.reset();
      return this.captions.drop(`sound:${name}`);
    }
    range.update(distance, t);
    this.captions.show(`sound:${name}`, soundCaption(name, distance, range.trend()), 1200);
  }

  // Photo mode's shutter.
  shutter() {
    this.captions.show("shutter", t("caption.shutter"), 900);
    if (this.audio.enabled) this.audio.shutter?.();
  }

  // What the sounds need from the world this frame (read only): the gap behind while reversing
  // with the sensor on, and the traffic within earshot.
  soundScene(world, throttle) {
    const ego = world?.ego;
    const scene = { throttle, traffic: trafficNear(world) };
    if (ego && this.controls.parkingSensor() && Number.isFinite(ego.v) && ego.v < -0.1) {
      let near = [];
      try {
        near = world.obstaclesNear(ego.x, ego.y, 8);
      } catch {
        near = [];
      }
      scene.rearGap = rearGap(ego, near);
    }
    this.scene = scene;
    return scene;
  }

  // Once a frame: the speeding chime while driving by hand, spoken guidance, captions for the
  // ongoing sounds, rumble while sliding, the controls test and the pad's button names.
  frame({
    speed,
    limit,
    manual,
    paused,
    ego = null,
    signal = null,
    nav = null,
    autopilot = false,
    finished = false,
    reversing = false,
  }) {
    const chime = !paused && this.speeding.check(speed, limit, manual);
    if (chime && this.controls.speedingChime()) {
      if (this.audio.enabled) this.audio.chime();
      this.captions.show("chime", t("caption.chime"), 1200);
    }
    if (this.wasAutopilot != null && autopilot !== this.wasAutopilot) {
      if (this.audio.enabled) this.audio.handover?.(autopilot);
      this.captions.show("autopilot", t(autopilot ? "caption.autopilot.on" : "caption.autopilot.off"), 1300);
    }
    this.wasAutopilot = autopilot;
    if (finished && !this.wasFinished) {
      if (this.audio.enabled) this.audio.arrival?.();
      this.captions.show("arrival", t("caption.arrival"), 1600);
    }
    this.wasFinished = finished;
    if (this.a11y.values.guidance) {
      const lines = this.narrator.frame({ nav, limitMps: limit, autopilot, paused, signal, finished, speeding: chime });
      for (const line of lines) this.announcer.say(line.text, { assertive: line.assertive });
    }
    if (this.captions.enabled) {
      if (signal && !paused) this.captions.show("indicator", t(`caption.indicator.${signal}`), 1000);
      const gap = this.audio.sensorGap ?? this.scene?.rearGap;
      if (reversing && !paused) {
        if (Number.isFinite(gap) && gap <= 1.8)
          this.captions.show(
            "reverse",
            gap <= 0.4 ? t("caption.parking.close") : t("caption.parking", { distance: Math.round(gap * 10) / 10 }),
            700,
          );
        else this.captions.show("reverse", t("caption.reverse"), 1000);
      }
      if (ego && !paused && ego.slipping > 0.3) this.captions.show("tyres", t("caption.tyres"), 700);
      this.captions.tick();
    }
    if (ego && manual && !paused && this.controls.vibration()) this.pad?.slide(ego.slipping);
    const touch = this.getTouch();
    if (touch) touch.haptics = this.controls.vibration();
    const family = this.pad?.family() ?? "xbox";
    if (family !== this.padFamily || getPedalLayout() !== this.pedalLayout) {
      this.pedalLayout = getPedalLayout();
      this.labelPad(family);
      this.controls.refreshPad?.();
    }
    this.monitor.update();
  }

  // The status key (K): read the driving status aloud; a second press soon after reads the
  // drive's incidents.
  speakStatus(state, now = Date.now()) {
    const again = now - this.lastStatusAt < STATUS_REPEAT_MS;
    this.lastStatusAt = again ? -Infinity : now;
    this.announcer.say(again ? incidentsReadout(state.violations, this.kerbStrikes) : statusReadout(state), {
      force: true,
    });
  }
}
