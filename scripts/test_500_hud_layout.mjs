// The HUD's layout store, docked-region attributes and readout helpers (ui/hud-layout.js), and the
// minimap's zoom and HiDPI helpers (render/minimap.js), without a browser.
// node --experimental-default-type=module scripts/test_500_hud_layout.mjs
import assert from "node:assert/strict";
import {
  HUD_DEFAULTS,
  INSIGHTS_TABS,
  SETTINGS_TABS,
  bindLayout,
  createStore,
  insightsSummary,
  layoutAttributes,
  replayState,
  routeProgress,
  tabAfter,
  watchReplayDeck,
} from "../static/js/ui/hud-layout.js";
import { FOLLOW_SPANS_M, minimapPixelRatio, scaleBar } from "../static/js/render/minimap.js";
import { noticeHoldMs } from "../static/js/ui/readouts.js";
import { api } from "../static/js/common.js";
import { ROUTE_TIMEOUT_MS, RouteRequest } from "../static/js/ui/route-request.js";

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log(`ok - ${name}`);
};

await test("the store notifies subscribers only when a value changes", () => {
  const store = createStore(HUD_DEFAULTS);
  const seen = [];
  store.subscribe((state, previous) => seen.push([state.insights, previous?.insights ?? null]));
  assert.equal(seen.length, 1); // (immediately, with no previous state)
  assert.equal(store.set({ insights: false }), false);
  assert.equal(store.set({ insights: true }), true);
  assert.equal(
    store.set((state) => ({ insights: !state.insights })),
    true,
  );
  assert.equal(store.set(null), false);
  assert.deepEqual(seen, [
    [false, null],
    [true, false],
    [false, true],
  ]);
});

await test("store states are frozen and subscribers can leave", () => {
  const store = createStore({ a: 1 });
  let calls = 0;
  const leave = store.subscribe(() => calls++, { immediate: false });
  assert.equal(Object.isFrozen(store.get()), true);
  store.set({ a: 2 });
  leave();
  store.set({ a: 3 });
  assert.equal(calls, 1);
  assert.equal(store.get().a, 3);
  assert.throws(() => store.subscribe(null), TypeError);
});

await test("layout attributes name every docked region and reject unknown replay states", () => {
  const closed = layoutAttributes(HUD_DEFAULTS);
  assert.deepEqual(Object.keys(closed).sort(), [
    "data-insights",
    "data-map",
    "data-replay",
    "data-settings",
    "data-touch",
    "data-trip",
  ]);
  assert.equal(closed["data-replay"], "none");
  const open = layoutAttributes({ ...HUD_DEFAULTS, settings: true, insights: true, replay: "controls", touch: true });
  assert.equal(open["data-settings"], "open");
  assert.equal(open["data-insights"], "open");
  assert.equal(open["data-replay"], "controls");
  assert.equal(open["data-touch"], "on");
  assert.equal(layoutAttributes({ replay: "sideways" })["data-replay"], "none");
});

await test("bindLayout writes only attributes that changed", () => {
  const attrs = new Map();
  let writes = 0;
  const root = {
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      writes++;
      attrs.set(name, value);
    },
  };
  const store = createStore(HUD_DEFAULTS);
  bindLayout(root, store);
  const initial = writes;
  assert.equal(initial, 6);
  store.set({ mapOverview: true });
  assert.equal(writes, initial + 1);
  assert.equal(attrs.get("data-map"), "overview");
});

await test("the replay deck's state follows its hidden flags, observed without polling", () => {
  const controls = { hidden: true };
  const deck = { hidden: true, querySelector: () => controls };
  assert.equal(replayState(null, null), "none");
  assert.equal(replayState(deck, controls), "none");
  let notify = null,
    options = null;
  class FakeObserver {
    constructor(fn) {
      notify = fn;
    }
    observe(_target, opts) {
      options = opts;
    }
    disconnect() {
      notify = null;
    }
  }
  const store = createStore(HUD_DEFAULTS);
  const stop = watchReplayDeck(deck, store, FakeObserver);
  assert.deepEqual(options.attributeFilter, ["hidden"]);
  assert.equal(options.subtree, true);
  deck.hidden = false;
  notify();
  assert.equal(store.get().replay, "deck");
  controls.hidden = false;
  notify();
  assert.equal(store.get().replay, "controls");
  stop();
  assert.equal(notify, null);
  assert.equal(typeof watchReplayDeck(null, store, FakeObserver), "function");
});

await test("tab keys wrap with arrows and jump with Home and End", () => {
  const tabs = ["a", "b", "c"];
  assert.equal(tabAfter(tabs, "a", "ArrowLeft"), "c");
  assert.equal(tabAfter(tabs, "c", "ArrowRight"), "a");
  assert.equal(tabAfter(tabs, "b", "ArrowDown"), "c");
  assert.equal(tabAfter(tabs, "b", "Home"), "a");
  assert.equal(tabAfter(tabs, "a", "End"), "c");
  assert.equal(tabAfter(tabs, "a", "Enter"), null);
  assert.equal(tabAfter(tabs, "z", "ArrowRight"), null);
  assert.deepEqual([...SETTINGS_TABS], ["world", "garage", "controls", "agents", "features"]);
  assert.deepEqual([...INSIGHTS_TABS], ["pilot", "incidents", "coach", "eyes", "log", "trip"]);
});

await test("the drawer summary counts incidents and shows a qualified score", () => {
  assert.equal(insightsSummary({}), "No incidents");
  assert.equal(insightsSummary({ collisions: 1 }), "1 incident");
  assert.equal(insightsSummary({ collisions: 1, failed_to_yield: 2, stop_signs_run: Number.NaN }), "3 incidents");
  assert.equal(insightsSummary({ red_lights_run: -4 }, 91.6), "No incidents · score 92");
  assert.equal(insightsSummary(undefined, null), "No incidents");
});

await test("route progress is a clamped whole percentage, or null without a route", () => {
  assert.equal(routeProgress(250, 1000), 75);
  assert.equal(routeProgress(1200, 1000), 0);
  assert.equal(routeProgress(-5, 1000), 100);
  assert.equal(routeProgress(10, 0), null);
  assert.equal(routeProgress(null, 1000), null);
});

await test("the minimap's scale bar picks a round length near a quarter of the view", () => {
  const bar = scaleBar(175 / 220, 220);
  assert.equal(bar.metres, 50);
  assert.ok(Math.abs(bar.px - 50 / (175 / 220)) < 1e-9);
  assert.equal(scaleBar(350 / 220, 220).metres, 100);
  assert.equal(scaleBar(0, 220), null);
  assert.deepEqual([...FOLLOW_SPANS_M], [90, 175, 350]);
});

await test("the minimap backing store follows the pixel ratio, capped", () => {
  assert.equal(minimapPixelRatio(undefined), 1);
  assert.equal(minimapPixelRatio(0.5), 1);
  assert.equal(minimapPixelRatio(2), 2);
  assert.equal(minimapPixelRatio(4), 3);
  assert.equal(minimapPixelRatio(Number.NaN), 1);
});

await test("notices stay up long enough to read, never shorter than asked", () => {
  assert.equal(noticeHoldMs("PAUSED", 700), 840);
  assert.equal(noticeHoldMs("GAMEPAD CONNECTED", 3500), 3500);
  assert.equal(noticeHoldMs("Could not start the suggested drive. No route here. Choose another street.", 2500), 3480);
  assert.equal(noticeHoldMs("word ".repeat(80), 900), 8000);
  assert.equal(noticeHoldMs("", 900), 900);
  assert.equal(noticeHoldMs(null, Number.NaN), 900);
});

// A fetch that answers only when aborted, as a stalled server would.
const stalled = async (_path, { signal }) =>
  new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
globalThis.document ??= { querySelector: () => null };

await test("a request with a timeout fails with a message once the time is up", async () => {
  globalThis.fetch = stalled;
  await assert.rejects(api("/api/route", {}, { timeoutMs: 5 }), /took too long to answer/);
});

await test("the caller's own cancellation still wins over the timeout, silently", async () => {
  globalThis.fetch = stalled;
  const controller = new AbortController();
  const reason = new DOMException("cancelled", "AbortError");
  const pending = api("/api/route", {}, { signal: controller.signal, timeoutMs: 1000 });
  controller.abort(reason);
  await assert.rejects(pending, (error) => error === reason);
  const early = new AbortController();
  early.abort(reason);
  await assert.rejects(api("/api/route", {}, { signal: early.signal, timeoutMs: 1000 }), (error) => error === reason);
});

await test("a request that answers in time is unchanged by its timeout", async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: 1 }) });
  assert.equal((await api("/api/status", undefined, { timeoutMs: 1000 })).ok, 1);
});

await test("route lookups ask for the routing timeout and report it", async () => {
  let asked = null;
  let shown = "";
  const routes = new RouteRequest({
    request: async (_path, _payload, options) => {
      asked = options.timeoutMs;
      throw new Error("The simulator took too long to answer. Try again.");
    },
    payload: () => ({}),
    install: () => {},
    show: (text) => {
      shown = text;
    },
  });
  assert.equal(await routes.choose([1, 2]), false);
  assert.equal(asked, ROUTE_TIMEOUT_MS);
  assert.equal(shown, "Routing failed. The simulator took too long to answer. Try again.");
});

console.log(`${passed} HUD layout checks passed`);
