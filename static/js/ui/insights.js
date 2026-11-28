// The insights drawer (ROADMAP R3.1): the pilot's decision and telemetry, the incident counters, the
// drive coach and AI eyes share one collapsible region under the minimap, so the default driving view
// keeps only the trip card, the minimap and the instrument cluster.

import { INSIGHTS_TABS, tabAfter } from "./hud-layout.js";
import { preference } from "./preferences.js";

export class Insights {
  constructor(root, layout, { storage } = {}) {
    this.root = root;
    this.layout = layout;
    this.region = root.querySelector("#insights");
    this.body = root.querySelector("#insights-body");
    this.headButton = root.querySelector("#insights-close");
    this.toolbarButton = root.querySelector("#insights-toggle");
    this.tabs = [...root.querySelectorAll("[data-insights-tab]")];
    this.panels = new Map([...root.querySelectorAll("[data-insights-panel]")].map((p) => [p.dataset.insightsPanel, p]));
    this.saved = preference("insights", "closed", storage, {
      valid: (value) => value === "closed" || INSIGHTS_TABS.includes(value),
    });
    const remembered = this.saved.read();
    layout.set(remembered === "closed" ? { insights: false } : { insights: true, insightsTab: remembered });
    for (const button of [this.headButton, this.toolbarButton].filter(Boolean))
      button.addEventListener("click", (event) => {
        this.keyboard = event.detail === 0;
        this.toggle();
      });
    for (const tab of this.tabs) {
      tab.addEventListener("click", () => this.select(tab.dataset.insightsTab));
      tab.addEventListener("keydown", (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const next = tabAfter(this.tabs, tab, event.key);
        if (!next) return;
        event.preventDefault();
        event.stopPropagation();
        this.select(next.dataset.insightsTab);
        next.focus();
      });
    }
    this.region?.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented || !this.layout.get().insights) return;
      event.preventDefault();
      event.stopPropagation();
      this.close();
    });
    this.unsubscribe = layout.subscribe((state, previous) => this.render(state, previous));
  }

  open(tab = this.layout.get().insightsTab) {
    this.layout.set({ insights: true, insightsTab: INSIGHTS_TABS.includes(tab) ? tab : "pilot" });
  }

  close() {
    this.layout.set({ insights: false });
  }

  // Without a tab, flips the drawer. With one, shows that tab, or closes the drawer when it already shows
  // it. `force` true shows it; false closes the drawer only if it shows that tab.
  toggle(tab, force) {
    const state = this.layout.get();
    const showing = state.insights && (!tab || state.insightsTab === tab);
    if (force === undefined ? !showing : force) this.open(tab);
    else if (showing) this.close();
  }

  select(tab) {
    if (INSIGHTS_TABS.includes(tab)) this.layout.set({ insights: true, insightsTab: tab });
  }

  get tab() {
    return this.layout.get().insightsTab;
  }

  render(state, previous) {
    const open = !!state.insights;
    if (this.body) this.body.hidden = !open;
    if (this.region) this.region.dataset.open = String(open);
    for (const button of [this.headButton, this.toolbarButton].filter(Boolean))
      button.setAttribute("aria-expanded", String(open));
    if (this.headButton) {
      this.headButton.textContent = open ? "Hide" : "Show";
      this.headButton.setAttribute("aria-label", open ? "Hide insights" : "Show insights");
    }
    for (const tab of this.tabs) {
      const selected = tab.dataset.insightsTab === state.insightsTab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    }
    for (const [name, panel] of this.panels) panel.hidden = name !== state.insightsTab;
    const saved = open ? state.insightsTab : "closed";
    if (saved !== this.lastSaved) this.lastSaved = this.saved.write(saved) ? saved : null;
    if (!previous) return;
    const focus = globalThis.document?.activeElement;
    if (!open && previous.insights && this.body?.contains(focus)) this.headButton?.focus({ preventScroll: true });
    else if (open && !previous.insights && this.keyboard)
      this.tabs.find((tab) => tab.dataset.insightsTab === state.insightsTab)?.focus({ preventScroll: true });
    this.keyboard = false;
  }

  // Moves a region another module built (the drive coach card, the AI eyes panel) into its tab.
  adopt(tab, element) {
    if (element && this.panels.has(tab)) this.panels.get(tab).append(element);
  }
}
