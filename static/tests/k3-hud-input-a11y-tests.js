// Browser checks for the third-thousand HUD work (area 09): display units, the Trip tab and directions,
// notices, saved places and the minimap pointer, the settings search and backup, the help filter, voice
// guidance, the manual driving aids and the display choices. The page markup runs in a detached root,
// as in k2-hud-ui-tests.js, so the live HUD is untouched.
// Run on /tests, or: await import('/tests/k3-hud-input-a11y-tests.js').then(m => m.runK3HudTests())
import { Hud } from "../js/ui/hud.js";
import { HudExtras } from "../js/ui/hud-extras.js";
import { HUD_DEFAULTS, createStore } from "../js/ui/hud-layout.js";
import { Insights } from "../js/ui/insights.js";
import { Panel } from "../js/ui/panel.js";
import { PhotoMode } from "../js/ui/photo-mode.js";
import { Voice } from "../js/ui/voice.js";

const memoryStorage = () => {
  const map = new Map();
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
};
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runK3HudTests() {
  const results = [];
  const check = (name, ok, detail = "") => results.push({ name: `K3 HUD: ${name}`, ok: !!ok, detail });
  const bodyClasses = document.body.className;
  try {
    await runChecks(check);
  } catch (error) {
    check("the checks ran to the end", false, String(error?.stack || error));
  }
  document.body.className = bodyClasses;
  return results;
}

async function runChecks(check) {
  const html = await fetch("/").then((r) => r.text());
  const page = new DOMParser().parseFromString(html, "text/html");
  const root = document.createElement("div");
  root.append(page.querySelector("#hud"));
  const storage = memoryStorage();
  const layout = createStore(HUD_DEFAULTS);
  const htmlRoot = document.documentElement;
  const lookBefore = ["data-hud-scale", "data-hud-surface", "data-hud-theme"].map((n) => [n, htmlRoot.getAttribute(n)]);
  const hud = new Hud(root, { layout, storage });
  const insights = new Insights(root, layout, { storage });
  const $ = (id) => root.querySelector(`#${id}`);
  const change = (el, value) => {
    if (el.type === "checkbox") el.checked = value;
    else el.value = value;
    el.dispatchEvent(
      new Event(el.type === "range" || el.type === "search" || el.type === "text" ? "input" : "change", {
        bubbles: true,
      }),
    );
  };

  // Stand-ins for the parts of the app the extras talk to.
  const spoken = [];
  const synth = {
    pending: false,
    speak: (line) => spoken.push(line.text),
    cancel: () => {},
    getVoices: () => [{ name: "Zoe", lang: "en-CA" }],
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  const voice = new Voice({ synth, Utterance });
  const said = [];
  const announcer = { say: (text, options) => said.push([text, options]) };
  const captions = [];
  const input = {
    actions: {},
    assist: null,
    rawThrottle: 0,
    throttle: 0,
    onDevice: null,
    setAssist(assist) {
      this.assist = assist;
    },
  };
  const minimap = {
    expanded: false,
    collapsed: false,
    northUp: false,
    followSpan: 175,
    zoomed: [],
    zoomBy(step) {
      this.zoomed.push(step);
      this.followSpan = step < 0 ? 90 : 350;
    },
    setExpanded(on) {
      this.expanded = on;
    },
  };
  const destinations = [];
  let pauses = 0;
  const extras = new HudExtras({
    root,
    hud,
    insights,
    input,
    audio: {
      enabled: true,
      chimes: 0,
      turnChime() {
        this.chimes++;
      },
      setVoiceDuck() {},
    },
    minimap,
    map: { edges: new Map() },
    mapKey: "test-map",
    worldName: () => "Test Town",
    setDestination: (point) => destinations.push(point),
    togglePause: () => pauses++,
    announcer,
    captions: { show: (id, text) => captions.push([id, text]) },
    search: "",
    storage,
    voice,
  });

  const base = {
    ego: { x: 0, y: 0, v: 10, psi: 0 },
    road: { limit: 13.9, name: "Test Road" },
    nav: null,
    violations: {},
    decision: null,
    totals: { cost: 0 },
    paused: false,
    autopilot: false,
    hasRoute: false,
  };
  let t = 1e7;
  const update = (patch = {}, step = 1000) => {
    hud.lastUpdate = -Infinity;
    t += step;
    hud.update({ ...base, ...patch }, t);
  };
  const frame = (patch = {}) => extras.frame({ ...base, dt: 1 / 60, clockHour: 15.5, ...patch });

  // Units
  update({ ego: { v: 13.89, psi: 0 } });
  const kmh = $("speed").textContent;
  change($("speed-units"), "mph");
  update({ ego: { v: 13.89, psi: 0 } });
  check(
    "the cluster reads in mph when chosen, and names the unit",
    kmh === "50" &&
      $("speed").textContent === "31" &&
      root.querySelector("#speed-readout small").textContent.trim().toLowerCase() === "mph",
    `${kmh} / ${$("speed").textContent} / ${root.querySelector("#speed-readout small").textContent}`,
  );
  check("the limit sign reads in mph, rounded to 5", $("limit").textContent === "30", $("limit").textContent);
  update({ autopilot: true, target: 13.89 });
  check("the set speed reads in mph", $("set-speed").textContent === "SET 30", $("set-speed").textContent);
  const nav = { next_turn: "left", turn_in_m: 150, remaining_m: 3218.7, turn_street: "Yew Street" };
  update({ nav, hasRoute: true, clockHour: 15.5, routeLength: 4000 });
  const navText = root.querySelector(".nav-card").textContent;
  check("guidance distances read in feet and miles", /500 ft/.test(navText) && /2\.0 mi/.test(navText), navText);
  check("the unit choice is remembered", JSON.parse(storage.getItem("jev-fsd-ui-speed-units")) === "mph");
  change($("clock-style"), "12");
  update({ nav, hasRoute: true, clockHour: 15.5, routeLength: 4000 });
  check(
    "the arrival time follows the 12-hour clock",
    /^Arrive about \d{1,2}:\d{2} pm$/.test(root.querySelector(".nav-card").title),
    root.querySelector(".nav-card").title,
  );
  change($("clock-style"), "24");
  change($("speed-units"), "kmh");
  update({ ego: { v: 13.89, psi: 0 } });
  check(
    "switching back to km/h restores the cluster",
    $("speed").textContent === "50" && $("limit").textContent === "50",
  );

  // Guidance
  update({ nav: null, hasRoute: true });
  const card = root.querySelector(".nav-card");
  check(
    "losing the route shows Off route on the card",
    card.classList.contains("off-route") && /off route/i.test(card.textContent),
    card.textContent,
  );
  update({ nav: { next_turn: "none", remaining_m: 120 }, hasRoute: true });
  check(
    "the last stretch says the destination is ahead",
    /destination ahead/i.test(card.textContent) && !card.classList.contains("off-route"),
    card.textContent,
  );
  update({ nav: null, hasRoute: false });

  // Notices
  hud.expireBadge(true);
  hud.badgeQueue = [];
  hud.badge("RAN A RED LIGHT", "alert");
  const badge = hud.el.badge;
  check(
    "a notice in capitals is read to screen readers in sentence case",
    badge.querySelector("[aria-hidden='true']")?.textContent === "RAN A RED LIGHT" &&
      badge.querySelector(".sr-only")?.textContent === "Ran a red light",
    badge.innerHTML,
  );
  hud.badge("Weather: rain");
  hud.badge("Lane ends");
  check(
    "the notice counts those waiting behind it",
    badge.dataset.waiting === "+2" && badge.textContent === "RAN A RED LIGHTRan a red light",
    badge.textContent,
  );
  hud.expireBadge(true);
  hud.expireBadge(true);
  hud.expireBadge(true);
  const hiddenBefore = badge.hidden;
  input.actions.lastNotice();
  check("Y shows the last notice again", hiddenBefore && !badge.hidden, badge.textContent);
  hud.expireBadge(true);
  change($("notice-time"), "hold");
  hud.badge("Autopilot on");
  await tick(30);
  check(
    "the notice time is remembered, and Hold keeps a notice until dismissed",
    JSON.parse(storage.getItem("jev-fsd-ui-notice-time")) === "hold" && !badge.hidden && hud.badgeHold > 1e8,
  );
  hud.expireBadge(true);
  change($("notice-time"), "standard");
  change($("notice-position"), "top");
  check("the notice place sets where notices show", $("hud").dataset.noticePlace === "top");
  change($("notice-position"), "auto");

  // The notice log's tools
  layout.set({ insights: true, insightsTab: "log" });
  frame();
  const logRowsShown = () => [...$("notice-log").children].filter((row) => !row.hidden).length;
  const allRows = logRowsShown();
  change($("notice-log-filter"), "red light");
  frame();
  check(
    "the log filter keeps the matching notices",
    allRows >= 3 && logRowsShown() === 1,
    `${allRows} then ${logRowsShown()}`,
  );
  change($("notice-log-filter"), "");
  frame();
  check(
    "the log's summary counts notices and alerts",
    /\d+ notices · \d+ alert/.test($("notice-log-summary").textContent),
    $("notice-log-summary").textContent,
  );
  $("notice-log-save").click();
  check(
    "Save writes the log as a dated text file",
    /^notices-test-town-\d{8}-\d{4}\.txt$/.test(extras.lastSaved?.name ?? "") &&
      extras.lastSaved.text.includes("Ran a red light"),
    extras.lastSaved?.name,
  );
  layout.set({ insights: true, insightsTab: "incidents" });
  frame({ violations: { red_lights_run: 1 } });
  check(
    "the Incidents tab names the last incident",
    !$("last-incident").hidden && /^Last: Ran a red light/.test($("last-incident").textContent),
    $("last-incident").textContent,
  );

  // Trip tab
  layout.set({ insights: true, insightsTab: "trip" });
  for (let i = 0; i < 600; i++) frame({ violations: { red_lights_run: 1 } });
  const tripValue = (key) => root.querySelector(`[data-trip="${key}"]`)?.textContent;
  check(
    "the Trip tab shows the distance and the time driven",
    tripValue("distance") === "0.10 km" && tripValue("time") === "0:10",
    `${tripValue("distance")} ${tripValue("time")}`,
  );
  check(
    "the Trip tab shows the average and the top speed",
    tripValue("average") === "36 km/h" && tripValue("top") === "36 km/h",
  );
  check(
    "the odometer counts the same road",
    $("trip-odometer").textContent === "0.10 km",
    $("trip-odometer").textContent,
  );
  $("trip-copy").click();
  await tick();
  check(
    "Copy takes the trip as text",
    /^Trip · Test Town\nDistance: 0\.10 km/.test(extras.lastCopied ?? ""),
    extras.lastCopied,
  );
  layout.set({ insights: true, insightsTab: "incidents" });
  frame({ violations: { red_lights_run: 1 } });
  for (let i = 0; i < 1200; i++) frame({ violations: { red_lights_run: 1 } });
  check(
    "the incident rate shows once the car has gone 200 m",
    /incidents per km/.test($("incident-rate").textContent) && !$("incident-rate").hidden,
    $("incident-rate").textContent,
  );
  check(
    "the clean streak counts the road since the last incident",
    /^Clean for /.test($("clean-streak").textContent) && !$("clean-streak").hidden,
    $("clean-streak").textContent,
  );
  // (an incident while another tab shows: the streak starts where it happened, not when the tab opens)
  layout.set({ insights: true, insightsTab: "trip" });
  frame({ violations: { red_lights_run: 2 } });
  for (let i = 0; i < 600; i++) frame({ violations: { red_lights_run: 2 } });
  layout.set({ insights: true, insightsTab: "incidents" });
  frame({ violations: { red_lights_run: 2 } });
  check(
    "the clean streak starts at the incident, whichever tab was showing",
    /^Clean for 100 m since/.test($("clean-streak").textContent),
    $("clean-streak").textContent,
  );
  const rateBefore = $("incident-rate").textContent;
  layout.set({ insights: true, insightsTab: "trip" });
  $("trip-reset").click();
  check(
    "Reset starts the trip again",
    tripValue("distance") === "0.00 km" || tripValue("distance") === "0 m",
    tripValue("distance"),
  );
  layout.set({ insights: true, insightsTab: "incidents" });
  frame({ violations: { red_lights_run: 2 } });
  check(
    "a trip Reset leaves the incident rate and the clean streak alone",
    $("incident-rate").textContent === rateBefore && /^Clean for 100 m since/.test($("clean-streak").textContent),
    `${rateBefore} ${$("incident-rate").textContent} ${$("clean-streak").textContent}`,
  );
  layout.set({ insights: true, insightsTab: "trip" });

  // Directions
  const route = {
    length: 1200,
    turns: [
      { dir: "left", at_m: 240, street: "Yew Street" },
      { dir: "right", at_m: 900 },
    ],
  };
  said.length = 0;
  frame({ route, nav: { next_turn: "left", turn_in_m: 240, remaining_m: 1200 } });
  const steps = [...$("directions-list").children];
  check(
    "the Trip tab lists the route's turns and the arrival",
    steps.length === 3 && /Turn left onto Yew Street/.test(steps[0].textContent) && /Arrive/.test(steps[2].textContent),
    $("directions-list").textContent,
  );
  check("the step in hand is marked", steps[0].getAttribute("aria-current") === "step");
  frame({ route, nav: { next_turn: "right", turn_in_m: 400, remaining_m: 700 } });
  check(
    "a passed step is struck through and the next is in hand",
    steps[0].classList.contains("done") && steps[1].getAttribute("aria-current") === "step",
  );
  check(
    "the route summary gives the length, turns and time",
    /^1\.2 km · 2 turns · about \d+ min$/.test($("directions-summary").textContent),
    $("directions-summary").textContent,
  );
  check(
    "a new route is announced once",
    said.filter(([text]) => /^Route set: 1\.2 km, 2 turns/.test(text)).length === 1,
    JSON.stringify(said),
  );
  change($("speed-units"), "mph");
  frame({ route, nav: { next_turn: "right", turn_in_m: 400, remaining_m: 700 } });
  const inMiles = $("directions-summary").textContent;
  change($("speed-units"), "kmh");
  frame({ route, nav: { next_turn: "right", turn_in_m: 400, remaining_m: 700 } });
  check(
    "changing units lists the route again without announcing it again",
    /mi|ft/.test(inMiles) && said.filter(([text]) => /^Route set/.test(text)).length === 1,
    `${inMiles} ${JSON.stringify(said)}`,
  );
  $("directions-copy").click();
  await tick();
  check(
    "Copy takes the directions as numbered lines",
    /\n1\. In 240 m, turn left onto Yew Street\n/.test(extras.lastCopied ?? ""),
    extras.lastCopied,
  );

  // Minimap and places
  frame({ destination: [1000, 0] });
  const pointer = $("map-pointer");
  check(
    "a destination outside the map gets a pointer with its distance",
    !pointer.hidden && pointer.lastElementChild.textContent === "1.0 km" && Number.parseFloat(pointer.style.top) === 8,
    `${pointer.hidden} ${pointer.textContent} ${pointer.style.top}`,
  );
  frame({ destination: [20, 0] });
  check("a destination in view has no pointer", pointer.hidden);
  $("map-zoom-in").click();
  frame({ destination: [20, 0] });
  check(
    "the zoom buttons zoom the map and switch off at the end",
    minimap.zoomed[0] === -1 && $("map-zoom-in").disabled && !$("map-zoom-out").disabled,
  );
  minimap.expanded = true;
  frame({ destination: [20, 0] });
  const places = () => [...$("map-places-list").querySelectorAll("button")];
  check(
    "the full map lists recent destinations with their distance",
    !$("map-places").hidden && places().length === 2 && / · 20 m$/.test(places()[0].textContent),
    $("map-places-list").textContent,
  );
  $("map-places-pin").click();
  frame({ destination: [20, 0] });
  check(
    "a destination can be saved, and saved places come first",
    $("map-places-pin").getAttribute("aria-pressed") === "true" && places()[0].dataset.pinned === "true",
  );
  places()[1].click();
  check(
    "choosing a place sets it as the destination and closes the full map",
    destinations.length === 1 && destinations[0][0] === 1000 && minimap.expanded === false,
    JSON.stringify(destinations),
  );
  minimap.expanded = true;
  $("map-places-clear").click();
  frame({ destination: [20, 0] });
  check(
    "Clear forgets the recents and keeps saved places",
    places().length === 1 && places()[0].dataset.pinned === "true",
  );
  minimap.expanded = false;
  frame({ destination: null });

  // Settings: search, backup, help
  hud.toggleSettings(true);
  change($("settings-search"), "mph");
  const found = [...$("settings-search-results").querySelectorAll("button")];
  check(
    "the settings search finds a setting by an everyday word",
    found.length >= 1 && /^speed units/i.test(found[0].textContent),
    $("settings-search-results").textContent,
  );
  found[0]?.click();
  check(
    "choosing a result opens its tab and marks the setting",
    !root.querySelector('[data-settings-panel="controls"]').hidden &&
      $("speed-units").closest("label").classList.contains("setting-found") &&
      $("settings-search-results").hidden,
  );
  change($("settings-search"), "zzzz");
  check("a search with no match says so", /No setting matches/.test($("settings-search-results").textContent));
  change($("settings-search"), "");
  $("prefs-export").click();
  const backup = JSON.parse(extras.lastSaved.text);
  check(
    "Export saves every choice as one file",
    extras.lastSaved.name === "jev-fsd-settings.json" &&
      backup.kind === "jev-fsd-preferences" &&
      backup.preferences["speed-units"] === "kmh",
    extras.lastSaved.text.slice(0, 200),
  );
  const message = extras.importBackup(
    JSON.stringify({ kind: "jev-fsd-preferences", version: 1, preferences: { "speed-units": "mph", "BAD NAME": 1 } }),
  );
  check(
    "Import restores a backup and skips what is not a setting",
    message === "Imported 1 choice, skipped 1. Reloading…" &&
      JSON.parse(storage.getItem("jev-fsd-ui-speed-units")) === "mph",
    message,
  );
  check(
    "a file that is not a backup is refused with a reason",
    extras.importBackup("{}") === "The file is not a Jev FSD settings backup.",
  );
  $("prefs-reset").click();
  const armed = $("prefs-reset").textContent;
  const kept = storage.map.size;
  $("prefs-reset").click();
  const left = [...storage.map.keys()].sort().join(" ");
  check(
    "Reset all settings asks twice, then forgets every choice",
    armed === "Select again to reset" && kept > 2 && !storage.getItem("jev-fsd-ui-speed-units"),
    `${armed} ${kept}`,
  );
  check("a reset keeps the saved places", left.split(" ").includes("jev-fsd-ui-places"), left);
  hud.toggleSettings(false);
  const help = $("keys-help");
  change($("keys-filter"), "cruise");
  const helpRows = [...help.querySelectorAll("dt")].filter((row) => !row.hidden);
  check(
    "the help filter keeps the matching keys",
    helpRows.length >= 1 &&
      helpRows.length <= 3 &&
      helpRows.every((row) => /cruise/i.test(`${row.textContent} ${row.nextElementSibling.textContent}`)),
    String(helpRows.length),
  );
  change($("keys-filter"), "zzzz");
  check("a help filter with no match says so", !$("keys-no-match").hidden);
  change($("keys-filter"), "");
  check(
    "clearing the help filter shows every key again",
    $("keys-no-match").hidden && [...help.querySelectorAll("dt")].every((row) => !row.hidden),
  );

  // Voice
  change($("voice-guidance"), true);
  spoken.length = 0;
  captions.length = 0;
  const turn = (turnIn) => ({
    next_turn: "left",
    turn_in_m: turnIn,
    remaining_m: 600 + turnIn,
    turn_street: "Yew Street",
  });
  frame({ nav: turn(200) });
  frame({ nav: turn(190) });
  frame({ nav: turn(20) });
  check(
    "voice guidance says a turn ahead of time and again when near",
    spoken.length === 2 &&
      spoken[0] === "In 200 metres, turn left onto Yew Street" &&
      spoken[1] === "Turn left onto Yew Street",
    JSON.stringify(spoken),
  );
  check(
    "what the voice says is captioned",
    captions.some(([id, text]) => id === "voice" && text === "Voice: Turn left onto Yew Street"),
  );
  change($("voice-volume"), "50");
  change($("voice-rate"), "slow");
  check(
    "the voice's volume and rate follow their settings",
    voice.volume === 0.5 && voice.rate === 0.85 && $("voice-volume-value").textContent === "50%",
  );
  spoken.length = 0;
  frame({ nav: { next_turn: "none", remaining_m: 900 }, ego: { x: 0, y: 0, v: 10, psi: 0 } });
  input.actions.tripStatus();
  check(
    "U reads out the distance and time left, by voice too",
    /^900 m left, about \d+ min, arriving 15:3\d\.$/.test(spoken.at(-1) ?? "") && said.at(-1)[1]?.force === true,
    JSON.stringify(spoken),
  );
  change($("voice-alerts"), true);
  spoken.length = 0;
  hud.badge("COLLISION", "alert");
  frame();
  check("the voice reads alerts when chosen", spoken.includes("Collision"), JSON.stringify(spoken));
  hud.expireBadge(true);
  spoken.length = 0;
  $("voice-test").click();
  check("Test speaks a sample line", spoken.length === 1 && /^In 200 metres, turn left/.test(spoken[0]));
  change($("voice-alerts"), false);
  change($("voice-guidance"), false);
  spoken.length = 0;
  frame({ nav: turn(300) });
  frame({ nav: turn(30) });
  check("with voice guidance off nothing is spoken", spoken.length === 0);

  // Driving aids
  const audio = extras.audio;
  change($("turn-chime"), true);
  extras.chime({ next_turn: "right", turn_in_m: 110, remaining_m: 2010 }, 10, false);
  frame({ nav: { next_turn: "right", turn_in_m: 100, remaining_m: 2000 } });
  frame({ nav: { next_turn: "right", turn_in_m: 90, remaining_m: 1990 } });
  check(
    "the turn chime sounds once as a turn comes within reach",
    audio.chimes === 1 && captions.some(([id]) => id === "turn-chime"),
    String(audio.chimes),
  );
  change($("turn-chime"), false);
  check("with no aid on the input has no assist", input.assist === null);
  change($("speed-limiter"), true);
  input.rawThrottle = 1;
  input.throttle = 0.2;
  frame({ ego: { x: 0, y: 0, v: 14, psi: 0 } });
  check(
    "the speed limiter sets the assist and lights its lamp while it eases the accelerator",
    input.assist === extras.assists && !$("limiter-lamp").hidden,
  );
  input.throttle = 1;
  frame();
  check("the lamp goes out when the limiter is not holding back", $("limiter-lamp").hidden);
  change($("speed-limiter"), false);
  change($("speed-steer"), true);
  check("gentler steering at speed sets the assist", input.assist === extras.assists);
  frame({ ego: { x: 0, y: 0, v: 25, psi: 0 } });
  check("at speed the assist turns the wheel less", Math.abs(extras.assists.steer(1) - 0.45) < 1e-9);
  change($("speed-steer"), false);
  check("switching the aids off clears the assist", input.assist === null);
  hud.expireBadge(true);
  frame();
  input.actions.cruise();
  frame();
  check(
    "N sets cruise control at the car's speed and shows it in the cluster",
    extras.assists.cruise.active &&
      !$("cruise-speed").hidden &&
      $("cruise-speed").textContent === "CRUISE 36" &&
      input.assist === extras.assists,
    $("cruise-speed").textContent,
  );
  input.actions.cruiseFaster();
  frame();
  check(
    "9 raises the set speed by 5 km/h",
    $("cruise-speed").textContent === "CRUISE 41",
    $("cruise-speed").textContent,
  );
  input.actions.cruiseSlower();
  input.actions.cruiseSlower();
  frame();
  check("7 lowers it", $("cruise-speed").textContent === "CRUISE 31", $("cruise-speed").textContent);
  frame({ autopilot: true });
  check(
    "the autopilot taking over ends cruise control",
    !extras.assists.cruise.active && $("cruise-speed").hidden && input.assist === null,
  );
  hud.expireBadge(true);
  hud.badgeQueue = [];
  frame({ autopilot: true });
  input.actions.cruise();
  check(
    "cruise control is refused while the autopilot drives",
    !extras.assists.cruise.active && /drive by hand/.test(hud.el.badge.textContent),
    hud.el.badge.textContent,
  );
  hud.expireBadge(true);

  // Display choices
  change($("show-inputs"), true);
  frame({ controls: { steer: -0.5, throttle: 0.8, brake: 0 } });
  check(
    "the input bars show the steering and the pedals",
    !$("input-bars").hidden &&
      $("input-steer").style.getPropertyValue("--steer") === "-0.5" &&
      $("input-throttle").style.getPropertyValue("--amount") === "80%" &&
      /Steering 50% left, accelerator 80%, brake 0%/.test($("input-bars").getAttribute("aria-label")),
    $("input-bars").getAttribute("aria-label"),
  );
  change($("show-inputs"), false);
  change($("show-clock"), true);
  frame();
  check(
    "the cluster clock shows the world's time",
    !$("cluster-clock").hidden && $("cluster-clock").textContent === "15:30" && !$("cluster-extra").hidden,
    $("cluster-clock").textContent,
  );
  change($("show-fps"), true);
  extras.lastSlow = -Infinity;
  for (let i = 0; i < 30; i++) frame();
  check(
    "the frame rate shows when chosen",
    /^\d+ fps$/.test($("cluster-fps").textContent),
    $("cluster-fps").textContent,
  );
  change($("show-clock"), false);
  change($("show-fps"), false);
  check("the clock and frame rate hide together", $("cluster-extra").hidden);
  frame({ paused: true });
  check(
    "a drive by hand that is paused shows the paused card",
    !$("pause-veil").hidden && /Press P or select Resume/.test($("pause-veil-detail").textContent),
    $("pause-veil-detail").textContent,
  );
  $("pause-veil-resume").click();
  check("Resume on the card resumes the drive", pauses === 1);
  frame({ paused: true, autopilot: true });
  check("the paused card stays away while the autopilot drives", $("pause-veil").hidden);
  change($("pause-veil-setting"), false);
  frame({ paused: true });
  check("the paused card can be switched off", $("pause-veil").hidden);
  change($("pause-veil-setting"), true);
  change($("focus-pause"), true);
  frame();
  pauses = 0;
  window.dispatchEvent(new Event("blur"));
  frame({ paused: true });
  check(
    "a drive by hand pauses when the window loses focus, when chosen",
    pauses === 1 && /lost focus/.test($("pause-veil-detail").textContent),
    `${pauses} ${$("pause-veil-detail").textContent}`,
  );
  change($("focus-pause"), false);
  frame();
  window.dispatchEvent(new Event("blur"));
  check("and not otherwise", pauses === 1);
  change($("large-targets"), true);
  change($("strong-focus"), true);
  check(
    "larger buttons and the stronger focus ring mark the page",
    document.body.classList.contains("large-targets") && document.body.classList.contains("strong-focus"),
  );
  change($("large-targets"), false);
  change($("strong-focus"), false);
  change($("hud-opacity"), "60");
  check(
    "the HUD opacity fades the driving panels",
    $("hud").style.getPropertyValue("--hud-opacity") === "0.6" && $("hud-opacity-value").textContent === "60%",
  );
  change($("hud-opacity"), "100");
  change($("caption-position"), "top");
  change($("caption-size"), "larger");
  check(
    "captions move to the top and grow when chosen",
    document.body.classList.contains("captions-top") && document.body.classList.contains("captions-larger"),
  );
  change($("caption-position"), "bottom");
  change($("caption-size"), "standard");
  input.actions.focusMode();
  const focused = $("hud").dataset.focus === "true" && $("focus-mode").getAttribute("aria-pressed") === "true";
  input.actions.focusMode();
  check(
    "F turns focus mode on and off",
    focused && $("hud").dataset.focus === "false" && JSON.parse(storage.getItem("jev-fsd-ui-focus-mode")) === false,
  );
  hud.expireBadge(true);
  input.onDevice("gamepad");
  check("the trip card names the device last driven with", $("last-device").textContent === "Driving with: Gamepad");
  $("copy-report").click();
  await tick();
  check(
    "Copy report takes the place, the car and the page",
    /^Drive: Test Town\nCar: x 0\.0 m/.test(extras.lastCopied ?? "") && /\nPage: http/.test(extras.lastCopied),
    extras.lastCopied,
  );
  input.actions.settings();
  const opened = !hud.el.settings.hidden;
  input.actions.settings();
  check("G opens and closes Settings", opened && hud.el.settings.hidden);

  // Daylight theme
  change($("hud-theme"), "daylight");
  hud.look.setHour(12);
  const day = htmlRoot.getAttribute("data-hud-theme");
  hud.look.setHour(22);
  check(
    "the daylight theme is light by day and dark at night",
    day === "light" && htmlRoot.getAttribute("data-hud-theme") === "dark",
    `${day} ${htmlRoot.getAttribute("data-hud-theme")}`,
  );
  change($("hud-theme"), "dark");

  // Garage
  const rows = $("vehicle-details-rows");
  check(
    "the garage lists the vehicle's dimensions and turning circle",
    rows.children.length >= 8 && /Turning circle/.test(rows.textContent) && /Length\d\.\d\d m/.test(rows.textContent),
    rows.textContent,
  );
  const clicked = [];
  for (const button of root.querySelectorAll(".paint-option, .vehicle-option"))
    button.addEventListener("click", () => clicked.push([button.className, button.getAttribute("aria-pressed")]));
  $("garage-random").click();
  check(
    "Surprise me picks another paint and another vehicle",
    clicked.length === 2 &&
      clicked[0][0].includes("paint-option") &&
      clicked[1][0].includes("vehicle-option") &&
      clicked.every(([, pressed]) => pressed !== "true"),
    JSON.stringify(clicked),
  );

  // Pilot tab
  layout.set({ insights: true, insightsTab: "pilot" });
  hud.latencies = [120, 180, 150, 400, 220, 210];
  frame({ totals: { decisions: 40, tokens: 1000 }, violations: { fallbacks: 2 } });
  check(
    "the Pilot tab draws the latency trend and its totals",
    !$("latency-trend").hidden &&
      $("latency-spark").querySelector("polyline").getAttribute("points").split(" ").length === 6 &&
      $("latency-range").textContent === "120 ms to 400 ms" &&
      /5% fallbacks · 40 decisions/.test($("pilot-totals").textContent),
    `${$("latency-range").textContent} | ${$("pilot-totals").textContent}`,
  );

  // The rest of the display choices and tools
  for (let i = 0; i < 120; i++) frame();
  frame({ paused: true });
  check(
    "the paused card sums up the trip so far",
    /^[\d.]+ k?m in \d+:\d\d so far\. /.test($("pause-veil-detail").textContent),
    $("pause-veil-detail").textContent,
  );
  frame();
  check(
    "the voice list offers the browser's voices",
    $("voice-name").options.length === 2 && $("voice-name").options[1].value === "Zoe",
  );
  change($("keep-awake"), true);
  const awake = await extras.setKeepAwake(true);
  const asleep = await extras.setKeepAwake(false);
  check(
    "keeping the screen awake is remembered and let go when switched off",
    JSON.parse(storage.getItem("jev-fsd-ui-keep-awake")) === true &&
      typeof awake === "boolean" &&
      asleep === false &&
      extras.wakeLock === null,
  );
  change($("keep-awake"), false);
  check(
    "the full screen button shows where the browser allows it",
    $("fullscreen-toggle").hidden === !document.fullscreenEnabled,
  );
  check(
    "the Share button shows where the browser can share",
    $("share-drive-link").hidden === (typeof navigator.share !== "function"),
  );
  const flagStorage = memoryStorage();
  const flagged = new HudExtras({
    root,
    hud,
    storage: flagStorage,
    search: "?units=mph",
    voice: new Voice({ synth: null, Utterance: null }),
  });
  check(
    "a ?units=mph link sets the unit for the visit without saving it",
    flagged.units === "mph" && hud.units === "mph" && flagStorage.getItem("jev-fsd-ui-speed-units") === null,
  );
  hud.setUnits("kmh");

  // Inspector download
  const badges = [];
  const panelHud = { badge: (text) => badges.push(text) };
  const payload = Panel.prototype.tabPayload.call({ displayed: { state: { speed: 3 } }, displayedTab: "state" });
  const none = Panel.prototype.downloadJson.call({ displayed: null, hud: panelHud });
  check(
    "Download saves the inspector tab's data, and says so when there is none",
    payload?.speed === 3 && none === false && badges[0] === "No decision to download yet",
    JSON.stringify(badges),
  );

  // Photo mode
  const canvas = document.createElement("canvas");
  canvas.width = 1000;
  canvas.height = 500;
  canvas.toBlob = () => {};
  const view = {
    mode: "chase",
    look: { exposure: 0 },
    post: null,
    setCamera(mode) {
      this.mode = mode;
    },
    setLook(next) {
      Object.assign(this.look, next);
      return { ...this.look };
    },
    renderer: { domElement: canvas },
    render() {},
  };
  const photo = new PhotoMode({
    view,
    place: "Test",
    getHour: () => 15.5,
    setHour() {},
    getWeather: () => "dry",
    setWeather() {},
  });
  photo.lookPreference = { read: () => null, write: () => {} };
  try {
    photo.enter();
    check(
      "photo mode offers PNG, JPEG and WebP, a border, a stamp corner and a caption",
      photo.formatSelect.options.length === 3 &&
        photo.frameSelect.options.length === 3 &&
        photo.cornerSelect.options.length === 4 &&
        photo.captionInput.maxLength === 60,
    );
    photo.frameSelect.value = "none";
    const plain = photo.showSize();
    photo.frameSelect.value = "white";
    const framed = photo.showSize();
    check(
      "the size note gives the pixels a photo will save at, border included",
      plain.width === 1000 &&
        framed.width === 1036 &&
        photo.sizeNote.textContent === `Saves ${framed.width} × ${framed.height} px · ${framed.megapixels} MP`,
      photo.sizeNote.textContent,
    );
    photo.addToGallery(new Blob(["a"], { type: "image/png" }), "one.png");
    photo.addToGallery(new Blob(["b"], { type: "image/png" }), "two.png");
    const two = photo.galleryEl.children.length === 2 && !photo.clearGallery.hidden;
    photo.galleryEl.querySelector(".photo-thumb-remove").click();
    const one = photo.galleryEl.children.length === 1 && photo.gallery[0].name === "one.png";
    photo.clearGallery.click();
    check(
      "a photo can be removed from the strip, and Clear photos empties it",
      two && one && photo.gallery.length === 0 && photo.galleryEl.hidden && photo.clearGallery.hidden,
    );
  } finally {
    photo.exit();
    photo.panel.remove();
    photo.grid.remove();
    photo.reveal.remove();
  }

  hud.look?.reset?.();
  for (const [name, value] of lookBefore) {
    if (value === null) htmlRoot.removeAttribute(name);
    else htmlRoot.setAttribute(name, value);
  }
}
