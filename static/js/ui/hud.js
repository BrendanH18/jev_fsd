// Heads-up display: trip and nav card, pilot controls, instrument cluster, live decision card,
// incident counters and toast badges.

import { $, h, ms, usd, num, pct, percentile, copyText } from "../common.js";
import { SPEED_GRACE_MPS } from "../sim/drive-score.js";
import { pillarOf } from "../brain/registry.js";
import { FEATURES } from "../sim/features/index.js";
import { freeDriveOptions } from "../sim/free-drive.js";
import { getDeadZone, setDeadZone } from "./gamepad.js";
import { displaySource, noticeHoldMs, noticePriority, orderedProbabilities } from "./readouts.js";
import {
  HUD_DEFAULTS,
  SETTINGS_TABS,
  createStore,
  incidentCount,
  insightsSummary,
  routeProgress,
  tabAfter,
} from "./hud-layout.js";
import { bindHudLook } from "./hud-look.js";
import { SWITCH_LABELS, groupCount, groupSwitches, switchMatches, switchTip } from "./feature-groups.js";
import { NOTICE_LEVELS, NoticeLog, enqueue, formatStamp, logRows, noticeShown, takeNext } from "./notices.js";
import { HOLD_FOREVER_MS, NOTICE_TIMES, holdFor, isShouting, sentenceCase, waitingLabel } from "./notice-tools.js";
import { preference } from "./preferences.js";
import {
  clockPreference,
  formatDistanceIn,
  limitIn,
  overBy,
  restyleClock,
  setSpeedIn,
  spokenUnit,
  steadySpeed,
  unitLabel,
  unitsPreference,
} from "./units.js";
import {
  arrivalClock,
  compassPoint,
  etaSeconds,
  formatEta,
  limitChange,
  remainingLine,
  roundaboutAction,
  speedingLevel,
  thenLine,
  turnApproach,
  turnImminent,
} from "./guidance.js";

// How long a notice stays once the pointer that held it leaves.
const HOVER_RELEASE_MS = 1500;
// Backwards faster than this shows the cluster's R (a car settling at a stop rocks a few cm/s).
const REVERSE_MPS = 0.3;
// How long the cluster shows the previous limit beside a new one.
const LIMIT_WAS_MS = 4000;
// With no turn left, the guidance card says the destination is ahead inside this distance.
const DESTINATION_AHEAD_M = 150;

const TURN_ARROWS = {
  left: "↰",
  right: "↱",
  "slight left": "↖",
  "slight right": "↗",
  sharp_left: "↰",
  sharp_right: "↱",
  uturn: "↶",
  roundabout: "↻",
  none: "↑",
};
const TURN_ACTIONS = {
  left: "Turn left",
  right: "Turn right",
  "slight left": "Bear left",
  "slight right": "Bear right",
  sharp_left: "Turn sharply left",
  sharp_right: "Turn sharply right",
  uturn: "Make a U-turn",
};

const CORE_FEATURE_SWITCHES = [
  ["hazards", "Hidden hazards"],
  ["buses", "Transit buses"],
  ["roadside", "Roadside flashing lights"],
  ["workzones", "Work zones & flaggers"],
  ["outages", "Signal outages"],
  ["park", "Parallel park at destination"],
  ["closures", "Lane closures (zipper)"],
  ["cyclistpass", "Cyclist passing"],
  ["scramble", "Scramble crossings"],
  ["guards", "School crossing guards"],
  ["nightflash", "Night flashing signals"],
  ["buslanes", "Bus lanes"],
  ["pxo", "Pedestrian crossovers"],
  ["restrictions", "Turn restrictions"],
  ["highbeams", "High-beam dipping"],
  ["leftonred", "Left turn on red"],
  ["redturnsigns", "No-turn-on-red signs"],
  ["amberlights", "Amber-light dilemma"],
  ["followingdistance", "Grip-aware following"],
  ["emergency", "Emergency vehicles"],
  ["streetcars", "Streetcars"],
  ["trains", "Trains & level crossings"],
  ["schoolbuses", "School buses"],
  ["plows", "Snow plows"],
];

function formatSwitchLabel(key) {
  return key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (ch) => ch.toUpperCase());
}

export function freeDriveSwitchList() {
  const known = new Map(CORE_FEATURE_SWITCHES);
  // Dynamically discover every registered feature option from the feature registry and verify with freeDriveOptions.
  const probe = freeDriveOptions(new URLSearchParams());
  const activeKeys = new Set([...Object.keys(probe.world), ...Object.keys(probe.fleet)]);
  // (a feature's own query flag, as freeDriveOptions reads it: cyclist passing is `cyclistpass`, not
  // `passcyclists`, so no switch is listed twice or under a flag that changes nothing)
  for (const feature of FEATURES) {
    const flag = feature.flag ?? feature.key.toLowerCase();
    if (!known.has(flag) && activeKeys.has(feature.key)) {
      known.set(flag, SWITCH_LABELS[flag] ?? formatSwitchLabel(feature.key));
    }
  }
  return [...known.entries()];
}

export class Hud {
  // `layout` is the HUD's layout store (ui/hud-layout.js); a detached HUD (ui-tests.js) gets its own.
  constructor(
    root = document,
    { layout = createStore(HUD_DEFAULTS), storage, navigate = (url) => location.assign(url) } = {},
  ) {
    const find = (selector) => $(selector, root);
    this.layout = layout;
    this.navigate = navigate;
    this.el = {
      cluster: find(".cluster"),
      speedDisplay: find(".speed"),
      mode: find("#drive-mode"),
      speedWarning: find("#speed-warning"),
      root: find("#hud"),
      speed: find("#speed"),
      limit: find("#limit"),
      limitSign: find("#limit-sign"),
      limitLabel: find("#limit-sign small"),
      limitWas: find("#limit-was"),
      speedUnit: find("#speed-readout small"),
      noticeTime: find("#notice-time"),
      setSpeed: find("#set-speed"),
      gear: find("#gear"),
      navApproach: find("#nav-approach"),
      navPick: find("#nav-pick"),
      navThen: find("#nav-then"),
      navResume: find("#nav-resume"),
      pauseWorld: find("#pause-world"),
      tripArrival: find("#trip-arrival"),
      mapToggle: find("#map-view-toggle"),
      street: find("#street"),
      streetHeading: find("#street-heading"),
      nav: find("#nav"),
      navCard: find("#nav-card"),
      navArrow: find("#nav-arrow"),
      navDistance: find("#nav-distance"),
      navRemaining: find("#nav-remaining"),
      navAnnounce: find("#nav-announce"),
      brainButtons: [...root.querySelectorAll("[data-brain]")],
      menus: { decision: find("#decision-menu-toggle"), llm: find("#llm-menu-toggle") },
      weather: find("#weather"),
      time: find("#time"),
      quality: find("#quality"),
      worldSeed: find("#world-seed"),
      randomizeSeed: find("#randomize-seed"),
      deadzone: find("#gamepad-deadzone"),
      deadzoneValue: find("#gamepad-deadzone-value"),
      featureSwitchesList: find("#feature-switches-list"),
      featureSwitchesAll: find("#feature-switches-all"),
      featureSwitchesNone: find("#feature-switches-none"),
      featureSwitchesApply: find("#feature-switches-apply"),
      featureSwitchesReset: find("#feature-switches-reset"),
      featureFilter: find("#feature-switches-filter"),
      featureNoMatch: find("#feature-switches-no-match"),
      featureFilterClear: find("#feature-switches-filter-clear"),
      autopilot: find("#autopilot"),
      autopilotLabel: find("#autopilot span"),
      settingsToggle: find("#settings-toggle"),
      settings: find("#settings"),
      settingsClose: find("#settings-close"),
      settingsTabs: [...root.querySelectorAll("[data-settings-tab]")],
      settingsPanels: [...root.querySelectorAll("[data-settings-panel]")],
      tripMore: find("#trip-more"),
      tripMoreToggle: find("#trip-more-toggle"),
      routeProgress: find("#route-progress"),
      insightsSummary: find("#insights-summary"),
      keysToggle: find("#keys-toggle"),
      keysHelp: find("#keys-help"),
      keysClose: find("#keys-close"),
      latency: find("#latency"),
      p50: find("#p50"),
      tokens: find("#tokens"),
      cost: find("#cost"),
      rate: find("#rate"),
      source: find("#source"),
      decisionAge: find("#decision-age"),
      motion: find("#decision-motion"),
      options: find("#decision-options"),
      collisions: find("#collisions"),
      reds: find("#reds"),
      stops: find("#stops"),
      yields: find("#yields"),
      offroad: find("#offroad"),
      safety: find("#safety"),
      fallbacks: find("#fallbacks"),
      badge: find("#badge"),
      mapNote: find("#map-note"),
      settingsSubtitle: find("#settings-subtitle"),
      copyLink: find("#copy-drive-link"),
      copyLinkStatus: find("#copy-drive-link-status"),
      noticeLevel: find("#notice-level"),
      noticeLog: find("#notice-log"),
      noticeLogEmpty: find("#notice-log-empty"),
      noticeLogClear: find("#notice-log-clear"),
      noticeLogCopy: find("#notice-log-copy"),
      noticeLogAlerts: find("#notice-log-alerts"),
      logCount: find("#insights-log-count"),
      logTab: find("#insights-tab-log"),
      incidentsCount: find("#insights-incidents-count"),
      incidentsClean: find("#incidents-clean"),
    };
    this.brain = "rules";
    this.latencies = [];
    this.decisionTimes = [];
    this.badgeTimer = null;
    this.badgePriority = 0;
    this.badgeQueue = [];
    this.badgeRepeat = 0;
    // Every notice reaches the log, stamped in drive time (main.js sets noticeTime to the world clock).
    this.noticeLog = new NoticeLog();
    const born = globalThis.performance?.now() ?? 0;
    this.noticeTime = () => ((globalThis.performance?.now() ?? 0) - born) / 1000;
    this.initNotices(storage);
    // (Settings > Controls > Display: km/h or mph, and a 24-hour or 12-hour clock; ui/units.js)
    this.units = unitsPreference(storage).read();
    this.clockStyle = clockPreference(storage).read();
    // (Settings > Controls > Display: HUD size, panels and theme on <html>)
    this.look = bindHudLook({
      selects: { scale: find("#hud-scale"), surface: find("#hud-surface"), theme: find("#hud-theme") },
      storage,
    });
    this.el.copyLink?.addEventListener("click", () => this.copyDriveLink());
    this.p50 = null;
    this.customTime = h("option", { value: "custom", disabled: true, hidden: true });
    this.el.time.append(this.customTime);
    this.lastUpdate = -Infinity;
    this.shownDecision = null;
    this.shownAutopilot = null;
    this._keysReturnFocus = null;
    this._settingsKeyboard = false;
    this.el.settingsToggle.addEventListener("click", (event) => {
      this._settingsKeyboard = event.detail === 0;
      this.toggleSettings();
    });
    this.el.settings.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.toggleSettings(false);
    });
    this.el.settingsClose?.addEventListener("click", () => this.toggleSettings(false));
    this.initSettingsTabs(storage);
    this.initTripMore(storage);
    this.el.keysToggle.addEventListener("click", () => this.toggleKeys());
    // (the ? button carries a dot until the shortcut help has been opened once)
    this.helpSeen = preference("help-seen", false, storage);
    this.el.keysToggle.classList.toggle("fresh", !this.helpSeen.read());
    // (paused, the guidance card offers Resume, the same as the Pause button)
    this.el.navResume?.addEventListener("click", () => this.el.pauseWorld?.click());
    // (with no destination, the guidance card offers the full map to pick one)
    this.el.navPick?.addEventListener("click", () => {
      if (this.el.mapToggle?.getAttribute("aria-expanded") !== "true") this.el.mapToggle?.click();
    });
    this.el.keysClose?.addEventListener("click", () => this.toggleKeys(false));
    this.el.randomizeSeed?.addEventListener("click", () => {
      if (!this.el.worldSeed || this.el.worldSeed.disabled) return;
      const seed = Math.floor(Math.random() * 2147483647) + 1;
      this.el.worldSeed.value = String(seed);
      this.el.worldSeed.dispatchEvent(new Event("change", { bubbles: true }));
    });
    if (this.el.deadzone) {
      const initial = Math.round(getDeadZone() * 100);
      this.el.deadzone.value = String(initial);
      if (this.el.deadzoneValue) this.el.deadzoneValue.textContent = `${initial}%`;
      this.el.deadzone.setAttribute("aria-valuetext", `${initial} percent`);
      this.el.deadzone.addEventListener("input", () => {
        const pctVal = Number(this.el.deadzone.value) || 0;
        const applied = setDeadZone(pctVal / 100);
        const shown = Math.round(applied * 100);
        if (this.el.deadzoneValue) this.el.deadzoneValue.textContent = `${shown}%`;
        this.el.deadzone.setAttribute("aria-valuetext", `${shown} percent`);
      });
    }
    if (this.el.featureSwitchesList) {
      this.initFeatureSwitches(new URLSearchParams(globalThis.location?.search || ""));
    }
  }

  // Settings > Features: the free-drive switches in groups, each with its count, a filter box, a mark on
  // every switch that differs from the running drive (and on the tab), Undo changes and Apply.
  initFeatureSwitches(params = new URLSearchParams()) {
    const container = this.el.featureSwitchesList;
    if (!container) return;
    const groups = groupSwitches(freeDriveSwitchList());
    container.replaceChildren(
      ...groups.map((group) =>
        h(
          "div",
          {
            class: "feature-group",
            role: "group",
            "aria-labelledby": `feature-group-${group.id}`,
            "data-feature-group": group.id,
          },
          h(
            "div",
            { class: "feature-group-title", id: `feature-group-${group.id}` },
            group.title,
            h("span", { class: "feature-group-count" }),
          ),
          ...group.items.map(([flag, label]) =>
            h(
              "label",
              // (the tooltip names the switch's own query flag, for links that turn a feature off)
              { class: "check", "data-switch": `${label} ${flag} ${group.title}`, title: switchTip(flag) },
              h("input", { type: "checkbox", "data-feature-flag": flag, checked: params.get(flag) !== "0" }),
              label,
            ),
          ),
        ),
      ),
    );
    const controls = [this.el.featureSwitchesAll, this.el.featureSwitchesNone, this.el.featureSwitchesApply];
    const boxes = () => [...container.querySelectorAll("[data-feature-flag]")];
    const featuresTab = this.el.settingsTabs.find((tab) => tab.dataset.settingsTab === "features");
    const sync = () => {
      const entries = boxes();
      const enabled = entries.filter((box) => box.checked).length;
      // (All on and All off judge the switches the filter shows)
      const shown = entries.filter((box) => !box.parentElement.hidden);
      const shownOn = shown.filter((box) => box.checked).length;
      const dirty = entries.some((box) => box.checked !== box.defaultChecked);
      if (controls[0]) controls[0].disabled = shownOn === shown.length;
      if (controls[1]) controls[1].disabled = shownOn === 0;
      if (controls[2]) controls[2].disabled = !dirty;
      if (this.el.featureSwitchesReset) this.el.featureSwitchesReset.disabled = !dirty;
      // (with a filter typed, how many switches it shows)
      const filtered = !!this.el.featureFilter?.value.trim();
      this.featureCount.textContent = `${enabled} of ${entries.length} enabled${filtered ? ` · ${shown.length} shown` : ""}${dirty ? " · apply to restart" : ""}`;
      for (const box of entries) box.parentElement.classList.toggle("changed", box.checked !== box.defaultChecked);
      for (const group of container.querySelectorAll("[data-feature-group]")) {
        const inside = [...group.querySelectorAll("[data-feature-flag]")];
        const count = group.querySelector(".feature-group-count");
        if (count) count.textContent = ` · ${groupCount(inside.filter((box) => box.checked).length, inside.length)}`;
      }
      // (the Features tab carries a dot while switches wait to be applied)
      if (featuresTab) featuresTab.dataset.pending = String(dirty);
    };
    const filter = () => {
      const query = this.el.featureFilter?.value ?? "";
      let shown = 0;
      for (const group of container.querySelectorAll("[data-feature-group]")) {
        let inGroup = 0;
        for (const label of group.querySelectorAll("[data-switch]")) {
          const match = switchMatches(query, label.dataset.switch);
          label.hidden = !match;
          if (match) inGroup++;
        }
        group.hidden = !inGroup;
        shown += inGroup;
      }
      if (this.el.featureNoMatch) this.el.featureNoMatch.hidden = shown > 0;
      const filtered = !!query.trim();
      for (const [button, all, some, allLabel, someLabel] of [
        [
          this.el.featureSwitchesAll,
          "All on",
          "Shown on",
          "All on, enable every free-drive feature",
          "Shown on, enable the switches the filter shows",
        ],
        [
          this.el.featureSwitchesNone,
          "All off",
          "Shown off",
          "All off, disable every free-drive feature",
          "Shown off, disable the switches the filter shows",
        ],
      ]) {
        if (!button) continue;
        setText(button, filtered ? some : all);
        button.setAttribute("aria-label", filtered ? someLabel : allLabel);
      }
      this.syncFeatureSwitches?.();
    };
    this.syncFeatureSwitches = sync;
    if (!this._featureSwitchesBound) {
      this.featureCount = h("p", { class: "muted", role: "status" });
      container.before(this.featureCount);
      container.addEventListener("change", () => this.syncFeatureSwitches());
      this._featureSwitchesBound = true;
      // (with a filter typed, All on and All off change only the switches it shows)
      const shownBoxes = () => boxes().filter((box) => !box.parentElement.hidden);
      this.el.featureSwitchesAll?.addEventListener("click", () => {
        for (const box of shownBoxes()) box.checked = true;
        this.syncFeatureSwitches();
      });
      this.el.featureSwitchesNone?.addEventListener("click", () => {
        for (const box of shownBoxes()) box.checked = false;
        this.syncFeatureSwitches();
      });
      this.el.featureSwitchesReset?.addEventListener("click", () => {
        for (const box of boxes()) box.checked = box.defaultChecked;
        this.syncFeatureSwitches();
      });
      this.el.featureFilter?.addEventListener("input", () => this.filterFeatureSwitches());
      // (Escape empties a filled filter box first, without closing Settings)
      this.el.featureFilter?.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !this.el.featureFilter.value) return;
        event.preventDefault();
        event.stopPropagation();
        this.el.featureFilter.value = "";
        this.filterFeatureSwitches();
      });
      this.el.featureFilterClear?.addEventListener("click", () => {
        this.el.featureFilter.value = "";
        this.filterFeatureSwitches();
        this.el.featureFilter.focus();
      });
      this.el.featureSwitchesApply?.addEventListener("click", () => {
        const entries = boxes();
        if (entries.every((box) => box.checked === box.defaultChecked)) return;
        const next = new URL(location.href);
        next.searchParams.delete("replay");
        next.searchParams.delete("challenge");
        next.searchParams.delete("explore");
        for (const box of entries) {
          const flag = box.dataset.featureFlag;
          if (box.checked) next.searchParams.delete(flag);
          else next.searchParams.set(flag, "0");
        }
        this.navigate(next);
      });
    }
    this.filterFeatureSwitches = filter;
    sync();
    filter();
  }

  show() {
    this.el.root.hidden = false;
  }

  // The speed unit the cluster, the limit sign and the guidance distances read in ("kmh" or "mph").
  setUnits(units) {
    if (units !== "kmh" && units !== "mph") return false;
    this.units = units;
    this.shownKmh = null;
    this.lastUpdate = -Infinity;
    if (this.el.speedUnit) setText(this.el.speedUnit, unitLabel(units));
    this.el.limitSign?.setAttribute("aria-label", `Speed limit in ${spokenUnit(units)}`);
    return true;
  }

  // "24" or "12": how arrival times read.
  setClockStyle(style) {
    if (style !== "24" && style !== "12") return false;
    this.clockStyle = style;
    this.lastUpdate = -Infinity;
    return true;
  }

  toggleSettings(force = this.el.settings.hidden) {
    if (force === !this.el.settings.hidden) return;
    if (!force && this.el.settings.contains(document.activeElement))
      this.el.settingsToggle.focus({ preventScroll: true });
    this.el.settings.hidden = !force;
    this.el.settingsToggle.setAttribute("aria-expanded", String(force));
    this.layout.set({ settings: force });
    if (force && this._settingsKeyboard) {
      const panel = this.settingsPanel(this.layout.get().settingsTab);
      (
        panel?.querySelector("select:not([disabled]), input:not([disabled]), button:not([disabled])") ||
        this.el.settingsTabs.find((tab) => tab.getAttribute("aria-selected") === "true")
      )?.focus();
    }
  }

  settingsPanel(name) {
    return this.el.settingsPanels.find((panel) => panel.dataset.settingsPanel === name) || null;
  }

  // Settings tabs: World, Garage, Controls, Agents and Features, with the last one used remembered. A
  // change made inside a hidden tab (a script, assistive technology) brings that tab forward first, so
  // focus and the result stay visible.
  initSettingsTabs(storage) {
    const tabs = this.el.settingsTabs;
    if (!tabs.length) return;
    this.settingsTab = preference("settings-tab", "world", storage, { valid: (v) => SETTINGS_TABS.includes(v) });
    for (const tab of tabs) {
      tab.addEventListener("click", () => this.selectSettingsTab(tab.dataset.settingsTab));
      tab.addEventListener("keydown", (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const visible = tabs.filter((t) => !t.hidden);
        const next = tabAfter(visible, tab, event.key);
        if (!next) return;
        event.preventDefault();
        event.stopPropagation();
        this.selectSettingsTab(next.dataset.settingsTab);
        next.focus();
      });
    }
    const reveal = (event) => {
      const panel = event.target?.closest?.("[data-settings-panel]");
      if (panel?.hidden) this.selectSettingsTab(panel.dataset.settingsPanel);
    };
    this.el.settings.addEventListener("change", reveal, true);
    this.el.settings.addEventListener("input", reveal, true);
    this.selectSettingsTab(this.settingsTab.read(), false);
  }

  selectSettingsTab(name, remember = true) {
    const tab = this.el.settingsTabs.find((t) => t.dataset.settingsTab === name && !t.hidden);
    if (!tab) return false;
    // (each tab keeps its scroll position, so switching away and back returns to the same place)
    this.settingsScroll ??= new Map();
    const current = this.settingsPanel(this.layout.get().settingsTab);
    if (current && !current.hidden) this.settingsScroll.set(current.dataset.settingsPanel, current.scrollTop);
    for (const t of this.el.settingsTabs) {
      const selected = t === tab;
      t.setAttribute("aria-selected", String(selected));
      t.tabIndex = selected ? 0 : -1;
    }
    for (const panel of this.el.settingsPanels) panel.hidden = panel.dataset.settingsPanel !== name;
    const next = this.settingsPanel(name);
    if (next) next.scrollTop = this.settingsScroll.get(name) ?? 0;
    this.layout.set({ settingsTab: name });
    if (remember) this.settingsTab?.write(name);
    return true;
  }

  // Hides a settings tab that does not apply (Features in a challenge); its panel cannot stay selected.
  setSettingsTabAvailable(name, available) {
    const tab = this.el.settingsTabs.find((t) => t.dataset.settingsTab === name);
    if (!tab) return;
    tab.hidden = !available;
    if (!available && this.layout.get().settingsTab === name) this.selectSettingsTab("world", false);
  }

  // The drive lab appends its agent controls to #settings (ui/lab.js); they belong on the Agents tab.
  adoptSettings(name = "agents") {
    const panel = this.settingsPanel(name);
    if (!panel) return 0;
    const strays = [...this.el.settings.children].filter((node) => !node.hasAttribute("data-settings-part"));
    panel.append(...strays);
    return strays.length;
  }

  // Settings > Controls > Reset HUD layout: every remembered region back to its first view.
  resetLayout() {
    this.toggleTripMore(false);
    this.selectSettingsTab("world");
    this.look?.reset();
  }

  // "Vancouver · Kitsilano · seed 1 · 40 traffic cars" under the Settings title.
  setSettingsSubtitle(text) {
    if (this.el.settingsSubtitle) setText(this.el.settingsSubtitle, text ? ` ${text}` : "");
  }

  // Settings > World > Copy drive link: the page's own URL carries the city, car, paint, weather and time.
  async copyDriveLink(href = globalThis.location?.href) {
    const status = this.el.copyLinkStatus;
    const copied = await copyText(String(href));
    if (status) setText(status, copied ? "Link copied" : "Copying is blocked here; copy the address bar instead");
    clearTimeout(this.copyLinkTimer);
    this.copyLinkTimer = setTimeout(() => status && setText(status, ""), 4000);
    return copied;
  }

  // The trip card keeps guidance, the pilot and the toolbar in view; the world conditions and the drive
  // lab's shortcuts fold behind More, remembered between visits.
  initTripMore(storage) {
    const { tripMore, tripMoreToggle } = this.el;
    if (!tripMore || !tripMoreToggle) return;
    this.tripMorePreference = preference("trip-more", false, storage);
    tripMoreToggle.addEventListener("click", () => this.toggleTripMore());
    this.toggleTripMore(this.tripMorePreference.read(), false);
  }

  toggleTripMore(force, remember = true) {
    const { tripMore, tripMoreToggle } = this.el;
    if (!tripMore) return;
    const open = force === undefined ? tripMore.hidden : !!force;
    if (!open && tripMore.contains(globalThis.document?.activeElement)) tripMoreToggle.focus({ preventScroll: true });
    tripMore.hidden = !open;
    tripMoreToggle.setAttribute("aria-expanded", String(open));
    setText(tripMoreToggle, open ? "Less" : "More");
    this.layout.set({ tripMore: open });
    if (remember) this.tripMorePreference?.write(open);
  }

  toggleKeys(force) {
    const wasOpen = !this.el.keysHelp.hidden;
    const open = force === undefined ? !wasOpen : !!force;
    this.el.keysHelp.hidden = !open;
    this.el.keysToggle.setAttribute("aria-expanded", String(open));
    if (open && !wasOpen) {
      if (this.el.keysToggle.classList.contains("fresh")) {
        this.el.keysToggle.classList.remove("fresh");
        this.helpSeen?.write(true);
      }
      this._keysReturnFocus = document.activeElement;
      this.el.keysClose?.focus?.({ preventScroll: true });
    } else if (!open && wasOpen) {
      const target = this._keysReturnFocus;
      this._keysReturnFocus = null;
      (target?.isConnected && target.getClientRects().length ? target : this.el.keysToggle).focus({
        preventScroll: true,
      });
    }
  }

  onBrainChange(fn) {
    for (const b of this.el.brainButtons) {
      b.addEventListener("click", () => fn(b.dataset.brain));
      b.addEventListener("keydown", (ev) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(ev.key)) return;
        if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
        ev.preventDefault();
        ev.stopPropagation();
        // Arrows skip hidden and unavailable drivers, so an unavailable Decision button does not trap focus on Rules.
        const buttons = this.el.brainButtons.filter(
            (button) => button === b || (!button.hidden && button.getAttribute("aria-disabled") !== "true"),
          ),
          i = buttons.indexOf(b);
        const next =
          ev.key === "Home"
            ? buttons[0]
            : ev.key === "End"
              ? buttons.at(-1)
              : buttons[(i + (["ArrowLeft", "ArrowUp"].includes(ev.key) ? -1 : 1) + buttons.length) % buttons.length];
        if (next !== b) fn(next.dataset.brain);
        buttons.find((button) => button.getAttribute("aria-checked") === "true")?.focus();
      });
    }
  }
  setBrain(name) {
    this.brain = name;
    const group = pillarOf(name); // Jev and every decision:<name> drive under Decision; every llm:<name> under LLM
    const shown = this.el.brainButtons.some((button) => !button.hidden && button.dataset.brain === group);
    for (const b of this.el.brainButtons) {
      const selected = !b.hidden && b.dataset.brain === group;
      b.setAttribute("aria-checked", String(selected));
      b.tabIndex = selected || (!shown && b.dataset.brain === "rules") ? 0 : -1;
    }
  }
  // The Decision and LLM buttons drive with the model named `label`. With no usable model they offer
  // setup instead; `menu: false` hides the ▾ (the public demo has no server to hold keys), and
  // `offered: false` hides the button too. An unavailable Decision button is skipped by arrow keys.
  setPillar(pillar, { label = "", available = false, offered = true, menu = offered } = {}) {
    const b = this.el.brainButtons.find((x) => x.dataset.brain === pillar);
    if (!b) return;
    const toggle = this.el.menus[pillar];
    b.hidden = !offered;
    if (toggle) toggle.hidden = !menu;
    this.setBrain(this.brain);
    b.classList.toggle("unavailable", !!label && !available);
    const key = pillar === "decision" ? "1" : "3";
    if (pillar === "decision") b.setAttribute("aria-disabled", String(!available));
    b.title =
      !menu && !available
        ? `${key} · decision models need the local app (uv run server.py)`
        : label
          ? `${key} · ${label}${available ? "" : pillar === "decision" && label === "Jev" ? " (needs a key)" : " (unavailable)"}${menu ? " · choose another with ▾" : ""}`
          : `${key} · connect your own model`;
  }
  setLlm(options) {
    this.setPillar("llm", options);
  }
  setDecision(options) {
    this.setPillar("decision", options);
  }
  onWeatherChange(fn) {
    this.el.weather.addEventListener("change", () => fn(this.el.weather.value));
  }
  setWeather(name) {
    this.el.weather.value = name;
  }
  onTimeChange(fn) {
    this.el.time.addEventListener("change", () => fn(this.el.time.value));
  }
  setTime(name) {
    const preset = [...this.el.time.options].some((option) => option !== this.customTime && option.value === name);
    this.customTime.hidden = preset;
    if (!preset) setText(this.customTime, name);
    this.el.time.value = preset ? name : "custom";
  }
  onQualityChange(fn) {
    this.el.quality.addEventListener("change", () => fn(this.el.quality.value));
  }
  setQuality(name) {
    this.el.quality.value = name;
    this.el.root.dataset.quality = name;
  }
  onAutopilotClick(fn) {
    this.el.autopilot.addEventListener("click", fn);
  }
  setAutopilot(on) {
    this.el.autopilot.setAttribute("aria-checked", String(on));
    setText(this.el.autopilotLabel, on ? "Autopilot on" : "Autopilot");
  }
  setMapNote(text, warning = "") {
    if (this.mapNoteText === text && this.mapNoteWarning === warning) return;
    this.mapNoteText = text;
    this.mapNoteWarning = warning;
    this.el.mapNote.replaceChildren(text, warning ? h("span", { class: "warn-text" }, ` · ${warning}`) : "");
  }

  recordDecision(meta = {}, now = performance.now()) {
    if (Number.isFinite(meta.latency_ms) && meta.latency_ms >= 0 && meta.source !== "local") {
      this.latencies.push(meta.latency_ms);
      if (this.latencies.length > 40) this.latencies.shift();
      this.p50 = percentile(this.latencies, 0.5);
    }
    this.decisionTimes.push(now);
    this.lastDecisionAt = now;
  }

  update(
    {
      ego,
      road,
      nav,
      violations,
      decision,
      totals,
      paused,
      autopilot,
      hasRoute,
      routeLength = null,
      score = null,
      target = null,
      clockHour = null,
      turns = null,
    },
    now = performance.now(),
  ) {
    if (now - this.lastUpdate < 100) return;
    this.lastUpdate = now;
    let expired = 0;
    while (this.decisionTimes[expired] <= now - 60000) expired++;
    if (expired) this.decisionTimes.splice(0, expired);
    const speed = Number.isFinite(ego.v) ? Math.abs(ego.v) : null;
    const limit = Number.isFinite(road?.limit) && road.limit > 0 ? road.limit : null;
    // (amber past the limit and its grace, red once more than 10 km/h over)
    const level = speedingLevel(speed, limit, SPEED_GRACE_MPS);
    const speeding = level !== "";
    if (this.el.speedWarning.hidden === speeding) this.el.speedWarning.hidden = !speeding;
    // (how far over, so the warning says by how much to slow down)
    if (speeding) setText(this.el.speedWarning, `Slow down · ${overBy(speed, limit, this.units)} over`);
    this.el.speedDisplay.classList.toggle("speeding", speeding);
    this.el.cluster.classList.toggle("speeding", speeding);
    this.el.speedDisplay.classList.toggle("well-over", level === "well-over");
    this.el.cluster.classList.toggle("well-over", level === "well-over");
    this.updateLimitChange(limit, now);
    // (the autopilot's set speed, under the mode, while it drives)
    if (this.el.setSpeed) {
      const set = autopilot && !paused ? setSpeedIn(target, this.units) : null;
      if (this.el.setSpeed.hidden !== (set === null)) this.el.setSpeed.hidden = set === null;
      if (set !== null) setText(this.el.setSpeed, `SET ${set}`);
    }
    setText(
      this.el.mode,
      paused
        ? "PAUSED"
        : autopilot
          ? `${this.brain.replace(/^(?:llm|decision):/, "").toUpperCase()} PILOT`
          : ego.v < -0.05
            ? "REVERSE"
            : "MANUAL",
    );
    setClass(this.el.mode, paused ? "paused" : autopilot ? "auto" : "");
    // (an R before the figure while the car rolls backwards: the figure itself is always positive)
    const reversing = Number.isFinite(ego.v) && ego.v < -REVERSE_MPS;
    if (this.el.gear && this.el.gear.hidden === reversing) this.el.gear.hidden = !reversing;
    // (the shown figure holds until the speed moves 0.7 km/h past it, so it does not flicker)
    this.shownKmh = steadySpeed(speed, this.shownKmh, this.units);
    setText(this.el.speed, this.shownKmh === null ? "–" : this.shownKmh);
    setText(this.el.limit, limit === null ? "–" : limitIn(limit, this.units));
    this.el.limitSign.classList.toggle("none", limit === null);
    // (in a school or playground zone in effect, the sign says which)
    setText(this.el.limitLabel, road?.zone ? (road.zone.kind === "school" ? "SCHOOL" : "PLAYGROUND") : "MAXIMUM");
    this.el.limitSign.classList.toggle("zone", !!road?.zone);
    const title = road?.zone
      ? `${road.zone.kind === "school" ? "School" : "Playground"} zone${road.zone.name ? `: ${road.zone.name}` : ""}`
      : limit === null
        ? "No posted speed limit is known here"
        : "Speed limit";
    if (this.el.limitSign.title !== title) this.el.limitSign.title = title;
    setText(this.el.street, road?.name || (road?.on_road === false ? "off road" : "unnamed road"));
    // (which way the car faces, beside the street name: "heading NE")
    if (this.el.streetHeading) {
      const point = Math.abs(ego.v ?? 0) > 0.5 || this.el.streetHeading.textContent ? compassPoint(ego.psi) : "";
      setText(this.el.streetHeading, point ? `heading ${point}` : "");
    }
    this.updateNav(nav, paused, hasRoute, { speed, limit, clockHour, routeLength, turns });
    this.updateProgress(nav && hasRoute ? nav.remaining_m : null, routeLength);
    if (this.el.insightsSummary) {
      const summary = insightsSummary(violations, score);
      setText(this.el.insightsSummary, summary);
      const hit = !summary.startsWith("No incidents");
      if (this.el.insightsSummary.classList.contains("hit") !== hit)
        this.el.insightsSummary.classList.toggle("hit", hit);
    }
    this.hasRoute = !!hasRoute;
    this.updateTitle(paused, !!nav?.arrived);
    // (the decision card rebuilds only while the drawer shows the Pilot tab; it catches up when opened)
    const layout = this.layout.get();
    const pilotShown = !!layout.insights && layout.insightsTab === "pilot";
    if (pilotShown) this.updateDecision(decision, autopilot);
    this.updateDecisionAge(pilotShown && autopilot && !paused ? now : null);
    setText(this.el.p50, this.p50 === null ? "–" : ms(this.p50));
    setText(this.el.cost, usd(totals.cost));
    setText(this.el.rate, String(this.decisionTimes.length));
    setText(this.el.fallbacks, violations.fallbacks || 0);
    this.counter(this.el.collisions, violations.collisions, "bad");
    this.counter(this.el.reds, violations.red_lights_run, "bad");
    this.counter(this.el.stops, violations.stop_signs_run);
    this.counter(this.el.yields, violations.failed_to_yield || 0);
    this.counter(this.el.offroad, Math.round(violations.off_road_s), "hit", " s");
    this.counter(this.el.safety, violations.safety_brakes);
    // (the Incidents tab counts what went wrong; with nothing, its panel says the drive is clean)
    const incidents = incidentCount(violations);
    if (this.el.incidentsCount) {
      if (this.el.incidentsCount.hidden !== !incidents) this.el.incidentsCount.hidden = !incidents;
      setText(this.el.incidentsCount, incidents ? String(Math.min(99, incidents)) : "");
    }
    if (this.el.incidentsClean && this.el.incidentsClean.hidden !== incidents > 0)
      this.el.incidentsClean.hidden = incidents > 0;
  }

  // A new posted limit pulses the sign and shows the old one under it for a few seconds ("was 50").
  updateLimitChange(limit, now) {
    const change = limitChange(this.shownLimit, limit);
    const previous = this.shownLimit;
    if (limit !== null) this.shownLimit = limit;
    if (change) {
      this.limitChangedAt = now;
      if (this.el.limitWas) setText(this.el.limitWas, `was ${limitIn(previous, this.units)}`);
      this.el.limitSign.classList.remove("limit-changed");
      void this.el.limitSign.offsetWidth; // (restart the pulse for a second change in a row)
      this.el.limitSign.classList.add("limit-changed");
    }
    const fresh = now - (this.limitChangedAt ?? -Infinity) < LIMIT_WAS_MS;
    if (!fresh && this.el.limitSign.classList.contains("limit-changed"))
      this.el.limitSign.classList.remove("limit-changed");
    if (this.el.limitWas && this.el.limitWas.hidden === fresh) this.el.limitWas.hidden = !fresh;
  }

  // The tab title says when the drive is paused or has arrived, so a background tab tells its state.
  updateTitle(paused, arrived) {
    const doc = globalThis.document;
    if (!doc || !this.el.root?.isConnected) return;
    const suffix = paused ? " (paused)" : arrived ? " (arrived)" : "";
    const base = doc.title.replace(/ \((?:paused|arrived)\)$/, "");
    if (doc.title !== base + suffix) doc.title = base + suffix;
  }

  // How long ago the pilot last decided, amber once it is more than 3 s old (a slow or stuck model).
  updateDecisionAge(now) {
    const el = this.el.decisionAge;
    if (!el) return;
    const at = this.lastDecisionAt;
    const age = now !== null && Number.isFinite(at) ? Math.max(0, (now - at) / 1000) : null;
    if (el.hidden !== (age === null)) el.hidden = age === null;
    if (age === null) return;
    setText(el, age < 10 ? `${age.toFixed(1)} s ago` : `${Math.round(age)} s ago`);
    if (el.classList.contains("stale") !== age > 3) el.classList.toggle("stale", age > 3);
  }

  // A thin bar along the cluster: how much of the route is behind the car.
  updateProgress(remaining, length) {
    const bar = this.el.routeProgress;
    if (!bar) return;
    const done = routeProgress(remaining, length);
    if (bar.hidden !== (done === null)) bar.hidden = done === null;
    if (done === null || bar.getAttribute("aria-valuenow") === String(done)) return;
    bar.setAttribute("aria-valuenow", String(done));
    bar.setAttribute("aria-valuetext", `${done}% of the route driven`);
    bar.style.setProperty("--progress", `${done}%`);
  }

  counter(el, value, severity = "hit", unit = "") {
    value = Number.isFinite(value) ? value : 0;
    setText(el, `${value}${unit}`);
    el.parentElement.classList.toggle(severity, value > 0);
  }

  updateNav(
    nav,
    paused,
    hasRoute,
    { speed = null, limit = null, clockHour = null, routeLength = null, turns = null } = {},
  ) {
    const { navCard, navArrow, navDistance, navRemaining, nav: detail } = this.el;
    // (distances in the chosen unit; metric keeps the wording it always had)
    const distance = (metres) => formatDistanceIn(metres, this.units);
    // (the whole route left and the time to go, with the arrival time on the card's tooltip)
    setText(navRemaining, remainingLine(nav, { speed, limit, format: distance }));
    const arrive =
      nav && !nav.arrived
        ? restyleClock(arrivalClock(clockHour, etaSeconds(nav.remaining_m, speed, limit)), this.clockStyle)
        : "";
    const title = arrive ? `Arrive about ${arrive}` : "";
    if (navCard.title !== title) navCard.title = title;
    // (the trip card's More section says it in words, with the time to go)
    if (this.el.tripArrival) {
      const eta = nav && !nav.arrived ? formatEta(etaSeconds(nav.remaining_m, speed, limit)) : "";
      // (and how much of the route is behind the car, in words for the cluster's hairline)
      const driven = nav && !nav.arrived ? routeProgress(nav.remaining_m, routeLength) : null;
      const line = arrive
        ? `Arrive about ${arrive}${eta ? ` · ${eta} to go` : ""}${driven !== null ? ` · ${driven}% driven` : ""}`
        : "";
      setText(this.el.tripArrival, line);
      if (this.el.tripArrival.hidden !== !line) this.el.tripArrival.hidden = !line;
    }
    let approach = null;
    let then = "";
    if (nav && !nav.arrived) {
      const turning = nav.next_turn && nav.next_turn !== "none";
      // (within 30 m, or three seconds at speed, the instruction says "Now")
      const imminent = turning && turnImminent(nav.turn_in_m, speed);
      setClass(navCard, imminent ? "nav-card imminent" : "nav-card");
      setText(navArrow, TURN_ARROWS[nav.next_turn] || "↑");
      setText(navDistance, distance(turning ? nav.turn_in_m : nav.remaining_m));
      // (with no turn left and the destination close, the card says it is ahead)
      const action = !turning
        ? nav.remaining_m <= DESTINATION_AHEAD_M
          ? "Destination ahead"
          : "Continue to destination"
        : nav.next_turn === "roundabout"
          ? roundaboutAction(nav.exit)
          : TURN_ACTIONS[nav.next_turn] || "Follow the route";
      const onto = turning && nav.turn_street ? ` onto ${nav.turn_street}` : "";
      setText(detail, `${imminent ? "Now · " : ""}${action}${onto}`);
      this.announceNav(`${action}${onto}`);
      approach = turning ? turnApproach(nav.turn_in_m) : null;
      // (a second turn close behind the next one is named under it: "Then turn right")
      if (turning && Number.isFinite(routeLength) && Number.isFinite(nav.remaining_m))
        then = thenLine(turns, routeLength - nav.remaining_m + nav.turn_in_m, undefined, distance);
    } else if (nav?.arrived) {
      setClass(navCard, "nav-card arrived");
      setText(navArrow, "✓");
      setText(navDistance, "Arrived");
      setText(
        detail,
        Number.isFinite(routeLength) && routeLength > 0
          ? `${distance(routeLength)} route complete · pick another on the map`
          : "Explore drives for another route",
      );
      this.announceNav("Arrived at the destination");
    } else {
      // (a route in hand with no guidance means the car has left it: more than 25 m from its line)
      const offRoute = !paused && hasRoute;
      setClass(navCard, offRoute ? "nav-card idle off-route" : "nav-card idle");
      if (offRoute) this.announceNav("Off route. Return to the highlighted route.");
      else this.announcedNav = null;
      setText(navArrow, paused ? "Ⅱ" : offRoute ? "↩" : "◎");
      setText(navDistance, paused ? "Paused" : hasRoute ? "Off route" : "No destination");
      setText(
        detail,
        paused
          ? "Select Resume to continue"
          : hasRoute
            ? "Return to the highlighted route"
            : "Choose a destination on the minimap or in Explore",
      );
    }
    // (with no route to follow, the card offers the full map to pick a destination)
    const pick = !nav && !hasRoute && !paused;
    if (this.el.navPick && this.el.navPick.hidden === pick) this.el.navPick.hidden = !pick;
    const resume = !nav && !!paused && !!this.el.pauseWorld;
    if (this.el.navResume && this.el.navResume.hidden === resume) this.el.navResume.hidden = !resume;
    if (this.el.navThen) {
      setText(this.el.navThen, then);
      if (this.el.navThen.hidden !== !then) this.el.navThen.hidden = !then;
    }
    // (a bar that fills over the last 300 m before the turn)
    const bar = this.el.navApproach;
    if (bar) {
      if (bar.hidden !== (approach === null)) bar.hidden = approach === null;
      if (approach !== null) bar.style.setProperty("--approach", String(approach));
    }
  }

  // Screen readers hear each new instruction once, not every distance update.
  announceNav(text) {
    if (!this.el.navAnnounce || this.announcedNav === text) return;
    this.announcedNav = text;
    setText(this.el.navAnnounce, text);
  }

  // The card only rebuilds when a new decision arrives or autopilot switches.
  updateDecision(decision, autopilot, hasRoute = !!this.hasRoute) {
    if (decision === this.shownDecision && autopilot === this.shownAutopilot && hasRoute === this.shownHasRoute) return;
    this.shownDecision = decision;
    this.shownAutopilot = autopilot;
    this.shownHasRoute = hasRoute;
    const { motion, options, source, latency, tokens } = this.el;
    if (!autopilot || !decision) {
      motion.className = "decision-motion off";
      motion.textContent = autopilot ? "Thinking…" : "Autopilot off";
      options.replaceChildren(
        h(
          "p",
          { class: "muted" },
          autopilot
            ? "Waiting for the first decision."
            : hasRoute
              ? "A route is set. Turn on the autopilot to see the pilot's options and their probabilities."
              : "Choose a drive or set a destination on the map to see the pilot's options and their probabilities.",
        ),
        // (with a route set, the empty card offers the autopilot itself)
        ...(!autopilot && hasRoute
          ? [
              h(
                "button",
                { type: "button", class: "chip-button", onclick: () => this.el.autopilot?.click() },
                "Turn on autopilot",
              ),
            ]
          : []),
      );
      source.textContent = "–";
      source.className = "source-tag";
      source.title = "";
      latency.textContent = "–";
      tokens.textContent = "–";
      return;
    }
    const m = decision.meta || {};
    const candidates = decision.candidates || [];
    const chosen = candidates.find((c) => c.id === decision.chosenId);
    motion.className = `decision-motion ${decision.motion === "stop" ? "stop" : ""}`;
    motion.textContent =
      decision.motion === "stop"
        ? decision.chosenId === "hard_brake"
          ? "Braking to stop"
          : "Holding still"
        : chosen
          ? `Driving · ${describe(chosen)}`
          : decision.motion === "drive"
            ? "Driving"
            : "Waiting for a manoeuvre";
    source.textContent = displaySource(m);
    source.className = `source-tag ${m.source === "rules_fallback" || m.fallback ? "fallback" : m.source === "jev" || m.live_call ? "live" : ""}`;
    source.title = String(m.error || m.fallback || m.endpoint || "");
    latency.textContent =
      m.source === "local" ? "local" : Number.isFinite(m.latency_ms) && m.latency_ms >= 0 ? ms(m.latency_ms) : "–";
    tokens.textContent = Number.isFinite(m.input_tokens) && m.input_tokens >= 0 ? num(m.input_tokens) : "–";

    const byId = new Map(candidates.map((c) => [c.id, c]));
    const fallback = m.source === "rules_fallback" || m.fallback;
    const probs = orderedProbabilities(fallback ? null : decision.answers?.vector?.probabilities).filter(([id]) =>
      byId.has(id),
    );
    let eligible = 0;
    let flagged = 0;
    for (const candidate of candidates) {
      if (candidate.flagged) flagged++;
      else if (candidate.eligible) eligible++;
    }
    const top = probs.slice(0, 5);
    const selected = probs.find(([id]) => id === decision.chosenId);
    if (selected && !top.includes(selected)) top.splice(4, 1, selected);
    const rows = top.map(([id, p]) => {
      const c = byId.get(id);
      const text = `${describe(c)}${c.flagged ? ` · flagged: ${String(c.reject || "road rule").replaceAll("_", " ")}` : ""}`;
      return h(
        "div",
        { class: `option ${id === decision.chosenId ? "chosen" : ""}`, title: `${text} (${id})` },
        h("i", { style: { width: `${p * 100}%` } }),
        h("span", {}, text),
        h("b", {}, pct(p)),
      );
    });
    if (!rows.length)
      rows.push(
        h(
          "p",
          { class: "muted" },
          m.source === "rules_fallback" || m.fallback
            ? `Rules fallback${chosen ? `: ${describe(chosen)}` : ": holding still"}. No model probabilities available.`
            : eligible === 0 && !flagged
              ? "No manoeuvre passed the safety checks."
              : eligible === 1 && !flagged && chosen?.eligible
                ? `Only one safe option: ${describe(chosen)}.`
                : "Resolved locally without model probabilities.",
        ),
      );
    options.replaceChildren(
      ...rows,
      h(
        "div",
        { class: "option-note" },
        `${eligible} of ${candidates.length} manoeuvres passed safety checks${flagged ? `, ${flagged} more offered flagged` : ""}${decision.flags?.length ? ` · ${decision.flags.join(", ")}` : ""}`,
      ),
    );
  }

  // A notice: shown at once unless a more important one is up, when it waits its turn (a short queue);
  // the same notice again while it shows counts up (×2) instead of restarting. Every notice is logged.
  badge(text, kind = "", holdMs = 900) {
    const message = String(text ?? "");
    const b = this.el.badge;
    const priority = noticePriority(kind);
    this.noticeLog.add(message, kind, this.noticeTime());
    this.renderNoticeLog();
    if (!noticeShown(kind, this.noticeLevelValue)) return;
    if (!b.hidden && message === this.badgeText && kind === this.badgeKind) {
      this.showBadge(message, kind, holdMs, this.badgeRepeat + 1);
      return;
    }
    if (!b.hidden && priority < this.badgePriority) {
      this.badgeQueue = enqueue(this.badgeQueue, { text: message, kind, holdMs, priority, at: performance.now() });
      this.showWaiting();
      return;
    }
    this.showBadge(message, kind, holdMs, 1);
  }

  showBadge(text, kind, holdMs, repeat = 1) {
    const b = this.el.badge;
    this.badgePriority = noticePriority(kind);
    this.badgeText = text;
    this.badgeKind = kind;
    this.badgeRepeat = repeat;
    // (a notice in capitals is shown as written and read to screen readers in sentence case, which
    // they say as words instead of spelling out)
    const body = isShouting(text)
      ? [h("span", { "aria-hidden": "true" }, text), h("span", { class: "sr-only" }, sentenceCase(text))]
      : [text];
    b.replaceChildren(...body, ...(repeat > 1 ? [h("span", { class: "badge-repeat" }, ` ×${repeat}`)] : []));
    setClass(b, `badge ${kind}`);
    this.showWaiting();
    // (a collision or a rule broken interrupts a screen reader; other notices wait their turn)
    const live = kind === "alert" ? "assertive" : "polite";
    if (b.getAttribute("aria-live") !== live) b.setAttribute("aria-live", live);
    b.hidden = false;
    clearTimeout(this.badgeTimer);
    // (Settings > Controls > notice time: longer, or until dismissed)
    this.badgeHold = holdFor(noticeHoldMs(text, holdMs), this.noticeTimeValue);
    if (!this.badgeHover && this.badgeHold < HOLD_FOREVER_MS)
      this.badgeTimer = setTimeout(() => this.expireBadge(), this.badgeHold);
  }

  // "+2" on the notice while others wait behind it.
  showWaiting() {
    const b = this.el.badge;
    const label = waitingLabel(this.badgeQueue.length);
    let mark = b.querySelector(".badge-waiting");
    if (!label) {
      mark?.remove();
      return;
    }
    if (!mark) {
      mark = h("span", { class: "badge-waiting", title: "More notices are waiting" });
      b.append(mark);
    }
    setText(mark, ` ${label}`);
  }

  // Shows the newest logged notice again (the B key), for one that went by too fast to read.
  repeatLast() {
    const entry = this.noticeLog.entries[0];
    if (!entry) return false;
    this.showBadge(entry.text, entry.kind, 2500, 1);
    return true;
  }

  // Hides the notice and shows the next waiting one. A notice that runs out while the tab is hidden
  // stays up for its full time once the tab is back, so switching away does not lose it; a click
  // (`dismissed`) ends it at once.
  expireBadge(dismissed = false) {
    const b = this.el.badge;
    clearTimeout(this.badgeTimer);
    if (!dismissed && globalThis.document?.hidden) {
      if (!this.badgeResume) {
        this.badgeResume = () => {
          if (document.hidden) return;
          document.removeEventListener("visibilitychange", this.badgeResume);
          this.badgeResume = null;
          if (!b.hidden) this.badgeTimer = setTimeout(() => this.expireBadge(), this.badgeHold);
        };
        document.addEventListener("visibilitychange", this.badgeResume);
      }
      return;
    }
    b.hidden = true;
    this.badgeText = null;
    const [next, rest] = takeNext(this.badgeQueue, performance.now());
    this.badgeQueue = rest;
    if (next) this.showBadge(next.text, next.kind, next.holdMs, 1);
  }

  // Settings > Controls > Notices, the log in the insights drawer and its Clear button.
  initNotices(storage) {
    this.noticeLevelSetting = preference("notices", "all", storage, { valid: (v) => NOTICE_LEVELS.includes(v) });
    this.noticeLevelValue = this.noticeLevelSetting.read();
    const select = this.el.noticeLevel;
    if (select) {
      select.value = this.noticeLevelValue;
      select.addEventListener("change", () => {
        if (!NOTICE_LEVELS.includes(select.value)) return;
        this.noticeLevelValue = select.value;
        this.noticeLevelSetting.write(select.value);
      });
    }
    this.noticeTimeSetting = preference("notice-time", "standard", storage, {
      valid: (v) => NOTICE_TIMES.includes(v),
    });
    this.noticeTimeValue = this.noticeTimeSetting.read();
    const time = this.el.noticeTime;
    if (time) {
      time.value = this.noticeTimeValue;
      time.addEventListener("change", () => {
        if (!NOTICE_TIMES.includes(time.value)) return;
        this.noticeTimeValue = time.value;
        this.noticeTimeSetting.write(time.value);
      });
    }
    this.el.badge?.addEventListener("click", () => {
      if (!this.el.badge.hidden) this.expireBadge(true);
    });
    // (Copy puts the whole log on the clipboard, oldest first, for a bug report or a note)
    this.el.noticeLogCopy?.addEventListener("click", async () => {
      const rows = logRows(this.noticeLog.entries, this.logAlertsOnly)
        .toReversed()
        .map((entry) => `${formatStamp(entry.t)}  ${entry.text}${entry.count > 1 ? ` ×${entry.count}` : ""}`);
      // (headed by the running world, as Settings names it, so a pasted log says which drive it was)
      const world = this.el.settingsSubtitle?.textContent.trim();
      const text = [`Notices · ${world || "Jev FSD drive"}`, ...rows].join("\n");
      this.lastCopiedLog = text;
      const copied = await copyText(text);
      setText(this.el.noticeLogCopy, copied ? "Copied" : "Blocked");
      clearTimeout(this.copyLogTimer);
      this.copyLogTimer = setTimeout(() => setText(this.el.noticeLogCopy, "Copy"), 2000);
    });
    // (Alerts only, remembered)
    this.logAlertsSetting = preference("notice-log-alerts", false, storage);
    this.logAlertsOnly = this.logAlertsSetting.read();
    if (this.el.noticeLogAlerts) {
      this.el.noticeLogAlerts.checked = this.logAlertsOnly;
      this.el.noticeLogAlerts.addEventListener("change", () => {
        this.logAlertsOnly = this.el.noticeLogAlerts.checked;
        this.logAlertsSetting.write(this.logAlertsOnly);
        this.renderNoticeLog(true);
      });
    }
    // (a pointer resting on a notice holds it on screen; it leaves a moment after the pointer does)
    this.el.badge?.addEventListener("pointerenter", () => {
      this.badgeHover = true;
      clearTimeout(this.badgeTimer);
    });
    this.el.badge?.addEventListener("pointerleave", () => {
      this.badgeHover = false;
      if (this.el.badge.hidden) return;
      clearTimeout(this.badgeTimer);
      if (this.badgeHold < HOLD_FOREVER_MS) this.badgeTimer = setTimeout(() => this.expireBadge(), HOVER_RELEASE_MS);
    });
    this.el.noticeLogClear?.addEventListener("click", () => {
      if (this.noticeLog.clear()) this.renderNoticeLog();
      // (the button disables itself, so focus moves to the log's tab)
      this.el.logTab?.focus({ preventScroll: true });
    });
    // (the log redraws while its tab shows, and opening it marks its alerts seen)
    this.layout.subscribe((state) => {
      const showing = state.insights && state.insightsTab === "log";
      if (showing !== this.logShowing) {
        this.logShowing = showing;
        if (showing) this.noticeLog.markSeen();
        this.renderNoticeLog(true);
      }
    });
  }

  renderNoticeLog(force = false) {
    const log = this.noticeLog;
    if (this.logShowing && log.unseen) log.markSeen();
    if (!force && log.version === this.renderedLogVersion) return;
    const { noticeLog: list, noticeLogEmpty: empty, noticeLogClear: clear, logCount: count } = this.el;
    if (count) {
      count.hidden = !log.unseen;
      setText(count, log.unseen ? String(Math.min(99, log.unseen)) : "");
    }
    // (Alerts only narrows the list, the empty state and Copy to collisions and rules broken)
    const rows = logRows(log.entries, this.logAlertsOnly);
    if (clear) clear.disabled = !log.entries.length;
    if (this.el.noticeLogCopy) this.el.noticeLogCopy.disabled = !rows.length;
    if (empty) {
      empty.hidden = rows.length > 0;
      this.logEmptyText ??= empty.textContent;
      const text = log.entries.length && this.logAlertsOnly ? "No alerts so far on this drive." : this.logEmptyText;
      if (empty.textContent !== text) empty.textContent = text;
    }
    // (the list itself only while its tab shows; it catches up when the tab opens)
    if (!list || (!this.logShowing && !force)) return;
    this.renderedLogVersion = log.version;
    list.replaceChildren(
      ...rows.map((entry) =>
        h(
          "li",
          { class: `notice-entry ${entry.kind}`.trim() },
          h("time", {}, formatStamp(entry.t)),
          h("span", {}, entry.text),
          ...(entry.count > 1 ? [h("b", {}, `×${entry.count}`)] : []),
        ),
      ),
    );
  }

  flash() {
    if (this.flashElement) return;
    const f = h("div", { class: "flash", "aria-hidden": "true" });
    this.flashElement = f;
    document.body.append(f);
    setTimeout(() => {
      f.remove();
      this.flashElement = null;
    }, 700);
  }
}

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const SPEED_VERBS = {
  target: "Target",
  faster: "Speed up to",
  slow: "Slow to",
  hold: "Hold",
  limit: "Limit",
  cautious: "Cautious",
};
// Candidate labels are written for the model in m/s; describe them for people in km/h.
export function describe(c) {
  const law = c.law || {};
  if (c.id === "hard_brake") return "Brake hard";
  if (law.stopAtRoute !== undefined) return c.speed ? capital(c.speed) : "Stop at the line";
  if (law.kind === "reverse") return "Reverse toward the road";
  if (law.kind === "steer") return c.steer ? `Creep ${c.steer}` : "Creep forward";
  if (c.change?.dir) {
    const label = `Change to ${c.change.dir} lane`;
    return Number.isFinite(law.vTarget) ? `${label} · ${Math.round(law.vTarget * 3.6)} km/h` : label;
  }
  if (!Number.isFinite(law.vTarget)) return c.id.replaceAll("_", " ");
  const nudge = Math.round(((law.offset || 0) - (law.center || 0)) * 10) / 10;
  const shift = nudge ? ` · ${Math.abs(nudge)} m ${nudge < 0 ? "left" : "right"}` : "";
  if (law.vTarget <= 0.05) return `Stop${shift}`;
  const kmh = Math.round(law.vTarget * 3.6);
  if (kmh < 2) return `Creep forward${shift}`;
  return `${SPEED_VERBS[c.id.split("_").at(-1)] || "Drive"} ${kmh} km/h${shift}`;
}

function setText(el, value) {
  const text = String(value);
  if (el.textContent !== text) el.textContent = text;
}
function setClass(el, value) {
  if (el.className !== value) el.className = value;
}
