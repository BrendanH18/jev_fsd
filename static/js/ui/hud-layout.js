// The HUD's docked layout (ROADMAP R3.3): one small reactive store holds which regions are open, and
// the stylesheet docks the regions by the data attributes it writes on #hud instead of measuring
// neighbours with `:has()` offsets. Pure functions here are checked under Node
// (scripts/test_500_hud_layout.mjs); the DOM parts take their observers as arguments.

export const HUD_DEFAULTS = Object.freeze({
  settings: false,
  settingsTab: "world",
  insights: false,
  insightsTab: "pilot",
  tripMore: false,
  replay: "none", // "none", "deck" (the recording strip) or "controls" (the full replay controls)
  mapOverview: false,
  touch: false,
});

export const SETTINGS_TABS = Object.freeze(["world", "garage", "controls", "agents", "features"]);
export const INSIGHTS_TABS = Object.freeze(["pilot", "incidents", "coach", "eyes", "log", "trip"]);

// A store with get, set and subscribe. set() merges a patch (or the result of patch(state)), notifies
// subscribers only when a value changed, and freezes every state so a subscriber cannot edit it.
export function createStore(initial = {}) {
  let state = Object.freeze({ ...initial });
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === "function" ? patch(state) : patch;
      if (!next || typeof next !== "object") return false;
      if (Object.entries(next).every(([key, value]) => Object.is(state[key], value))) return false;
      const previous = state;
      state = Object.freeze({ ...state, ...next });
      for (const listener of [...listeners]) listener(state, previous);
      return true;
    },
    subscribe(listener, { immediate = true } = {}) {
      if (typeof listener !== "function") throw new TypeError("A layout listener must be a function");
      listeners.add(listener);
      if (immediate) listener(state, null);
      return () => listeners.delete(listener);
    },
  };
}

// The attributes #hud carries for the stylesheet's docked regions (app.css, "Docked HUD regions").
export function layoutAttributes(state) {
  return {
    "data-settings": state.settings ? "open" : "closed",
    "data-insights": state.insights ? "open" : "closed",
    "data-replay": ["deck", "controls"].includes(state.replay) ? state.replay : "none",
    "data-touch": state.touch ? "on" : "off",
    "data-map": state.mapOverview ? "overview" : "follow",
    "data-trip": state.tripMore ? "more" : "compact",
  };
}

export function bindLayout(root, store) {
  return store.subscribe((state) => {
    for (const [name, value] of Object.entries(layoutAttributes(state)))
      if (root.getAttribute(name) !== value) root.setAttribute(name, value);
  });
}

// The drive lab owns the replay deck (ui/lab.js) and shows it by its hidden flags: the deck alone while
// recording, its controls too while reviewing.
export function replayState(deck, controls) {
  if (!deck || deck.hidden) return "none";
  return controls && !controls.hidden ? "controls" : "deck";
}

export function watchReplayDeck(deck, store, Observer = globalThis.MutationObserver) {
  const controls = deck?.querySelector?.(".replay-controls") || null;
  const sync = () => store.set({ replay: replayState(deck, controls) });
  sync();
  if (!deck || typeof Observer !== "function") return () => {};
  const observer = new Observer(sync);
  observer.observe(deck, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  return () => observer.disconnect();
}

// Where a key moves the selection in a tablist: arrows wrap, Home and End jump, other keys do nothing.
export function tabAfter(tabs, current, key) {
  const i = tabs.indexOf(current);
  if (i < 0 || !tabs.length) return null;
  if (key === "Home") return tabs[0];
  if (key === "End") return tabs.at(-1);
  if (key === "ArrowLeft" || key === "ArrowUp") return tabs[(i - 1 + tabs.length) % tabs.length];
  if (key === "ArrowRight" || key === "ArrowDown") return tabs[(i + 1) % tabs.length];
  return null;
}

// One line for the collapsed insights drawer: what went wrong so far, and the drive score once it counts.
export function insightsSummary(violations = {}, score = null) {
  const incidents = incidentCount(violations);
  const text = incidents ? `${incidents} incident${incidents === 1 ? "" : "s"}` : "No incidents";
  // (time off the road is not an incident, but it is worth knowing at a glance)
  const off = Number.isFinite(violations?.off_road_s) ? Math.round(violations.off_road_s) : 0;
  const parts = [text, ...(off > 0 ? [`${off} s off-road`] : [])];
  return Number.isFinite(score) ? `${parts.join(" · ")} · score ${Math.round(score)}` : parts.join(" · ");
}

// Collisions, red lights, missed stops and missed yields: the incidents the drawer counts.
export function incidentCount(violations = {}) {
  const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  return (
    count(violations?.collisions) +
    count(violations?.red_lights_run) +
    count(violations?.stop_signs_run) +
    count(violations?.failed_to_yield)
  );
}

// Route progress for the instrument cluster, in whole percent, or null without a route to measure.
export function routeProgress(remaining, length) {
  if (!Number.isFinite(remaining) || !Number.isFinite(length) || length <= 0) return null;
  return Math.round(Math.min(1, Math.max(0, 1 - remaining / length)) * 100);
}
