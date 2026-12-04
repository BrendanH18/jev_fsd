// What the registered features are doing in one drive (sim/features/index.js; sim/registry-report.js says
// what the records declare, this says what a World and its fleet made of them): which are on, which have
// met the car, what their counters read and whether their metric is being reported, and option names a
// World or fleet would silently ignore. Read-only: no World is stepped and no random number drawn.
//
//   const a = await import(new URL("js/sim/feature-activity.js", document.baseURI));
//   console.table(a.featureActivity(window.__jev.world, window.__jev.fleet))

import { FEATURES, featureMetricEnabled } from "./features/index.js";
import { WEATHER } from "./weather.js";

// The options the World and the fleet take themselves, beside the registered features' (sim/world.js,
// sim/npc.js).
export const WORLD_CORE_OPTIONS = Object.freeze(["seed", "parked", "pedestrians", "weather", "vehicleSpec"]);
export const FLEET_CORE_OPTIONS = Object.freeze(["count", "bikes", "seed"]);

function requireWorld(world, what) {
  if (!world || typeof world !== "object" || !world.ego || !world.violations)
    throw new TypeError(`${what} requires a World`);
}
// As the registry decides whether a feature is on (sim/features/index.js `enabled`): a true option, or
// state that says it is enabled or holds something.
const isOn = (state) => state === true || Boolean(state?.enabled ?? state?.count > 0);
const flagOf = (f) => f.flag ?? f.key.toLowerCase();

// One row per registered feature, in registration order: whether it is on in the World and in the fleet,
// whether it has met the car (its seen flag), how many calls its audit is following, and its counter.
export function featureActivity(world, fleet = null) {
  requireWorld(world, "featureActivity");
  return FEATURES.map((f) => {
    const worldSide = !f.buildFleet || !!f.worldOption;
    const worldOn = worldSide ? isOn(world[f.property ?? f.key]) : null;
    const fleetOn = f.buildFleet ? (fleet ? isOn(fleet[f.key]) : null) : null;
    const calls = f.calls ? world[f.calls] : null;
    return {
      key: f.key,
      flag: flagOf(f),
      world: worldOn,
      fleet: fleetOn,
      on: worldOn === true || fleetOn === true,
      seen: f.seen ? world[f.seen] === true : null,
      calls: calls && typeof calls.size === "number" ? calls.size : null,
      metric: f.metric?.name ?? null,
      count: f.metric && Object.hasOwn(world.violations, f.metric.name) ? world.violations[f.metric.name] : null,
    };
  });
}

// The keys of the features that are on, and of those that have met the car.
export function activeFeatures(world, fleet = null) {
  const rows = featureActivity(world, fleet);
  return {
    on: rows.filter((r) => r.on).map((r) => r.key),
    off: rows.filter((r) => !r.on).map((r) => r.key),
    seen: rows.filter((r) => r.seen).map((r) => r.key),
  };
}

// "Off means untouched": the features that are off in this drive yet left a trace in it: a seen flag
// set, a call being followed or a counter above zero. An empty list is what the rule asks for.
export function offFeatureResidue(world, fleet = null) {
  const out = [];
  for (const row of featureActivity(world, fleet)) {
    if (row.on) continue;
    // (a fleet feature whose fleet was not given cannot be judged)
    const f = FEATURES.find((x) => x.key === row.key);
    if (f.buildFleet && !f.worldOption && fleet === null) continue;
    const traces = [];
    if (row.seen) traces.push("seen flag set");
    if (row.calls) traces.push(`${row.calls} call${row.calls > 1 ? "s" : ""} followed`);
    if (row.count) traces.push(`${row.metric} is ${row.count}`);
    if (traces.length) out.push({ key: row.key, traces });
  }
  return out;
}

// Each feature metric and its gate: whether a result would report it now (its feature has met the car,
// or its option reports for the whole drive), its counter, and `hidden` when the counter is above zero
// while the gate is shut, a count no report would show.
export function metricGates(world) {
  requireWorld(world, "metricGates");
  return FEATURES.filter((f) => f.metric).map((f) => {
    const reported = featureMetricEnabled(world, f);
    const value = Object.hasOwn(world.violations, f.metric.name) ? world.violations[f.metric.name] : null;
    return {
      metric: f.metric.name,
      feature: f.key,
      gate: f.metric.reportWhenEnabled ? "option" : (f.seen ?? null),
      reported,
      value,
      hidden: !reported && value > 0,
    };
  });
}

// Which features two drives differ in: on in one and off in the other, or met in one and not the other.
// The first thing to rule out when two runs of "the same" drive disagree.
export function activityDifference(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b))
    throw new TypeError("activityDifference compares two featureActivity results");
  const other = new Map(b.map((row) => [row.key, row]));
  const out = [];
  for (const row of a) {
    const peer = other.get(row.key);
    if (!peer) {
      out.push({ key: row.key, field: "registered", first: true, second: false });
      continue;
    }
    for (const field of ["on", "seen"])
      if (row[field] !== peer[field]) out.push({ key: row.key, field, first: row[field], second: peer[field] });
  }
  for (const row of b)
    if (!a.some((x) => x.key === row.key)) out.push({ key: row.key, field: "registered", first: false, second: true });
  return out;
}

// Follows a drive for when each feature first met the car and when its counter first rose: call `note()`
// after every step. It reads the seen flags and counters and writes nothing.
export class FeatureWatch {
  #world;
  #firstSeen = new Map();
  #firstCount = new Map();

  constructor(world) {
    requireWorld(world, "FeatureWatch");
    this.#world = world;
  }
  note() {
    const world = this.#world;
    for (const f of FEATURES) {
      if (f.seen && world[f.seen] === true && !this.#firstSeen.has(f.key)) this.#firstSeen.set(f.key, world.t);
      if (f.metric && world.violations[f.metric.name] > 0 && !this.#firstCount.has(f.key))
        this.#firstCount.set(f.key, world.t);
    }
  }
  // The features that met the car or counted something, in the order they first did, with the sim times.
  report() {
    const keys = new Set([...this.#firstSeen.keys(), ...this.#firstCount.keys()]);
    return [...keys]
      .map((key) => ({
        key,
        seenAtS: this.#firstSeen.get(key) ?? null,
        countedAtS: this.#firstCount.get(key) ?? null,
      }))
      .sort((a, b) => (a.seenAtS ?? a.countedAtS) - (b.seenAtS ?? b.countedAtS) || a.key.localeCompare(b.key));
  }
}

function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return row[b.length];
}
function nearest(word, names) {
  let best = null,
    bestDistance = Infinity;
  for (const name of names) {
    const d = editDistance(word.toLowerCase(), name.toLowerCase());
    if (d < bestDistance) {
      best = name;
      bestDistance = d;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(word.length / 3)) ? best : null;
}

// Every option name a World takes: its own, each World-side feature's key and whatever a feature sets
// beside its own for a free drive (hidden hazards' `stepOuts`, say).
export function worldOptionNames() {
  const names = new Set(WORLD_CORE_OPTIONS);
  for (const f of FEATURES) {
    if (!f.buildFleet || f.worldOption) names.add(f.key);
    if (f.freeDriveExtra && !f.buildFleet) for (const name of Object.keys(f.freeDriveExtra(true))) names.add(name);
  }
  return [...names];
}
// Every option name the fleet takes: its own, each fleet feature's key and its free-drive extras.
export function fleetOptionNames() {
  const names = new Set(FLEET_CORE_OPTIONS);
  for (const f of FEATURES) {
    if (!f.buildFleet) continue;
    names.add(f.key);
    if (f.freeDriveExtra) for (const name of Object.keys(f.freeDriveExtra(true))) names.add(name);
  }
  return [...names];
}

function optionIssues(options, names, what, elsewhere) {
  if (options === undefined || options === null) return [];
  if (typeof options !== "object" || Array.isArray(options)) throw new TypeError(`${what} options must be an object`);
  const out = [];
  for (const name of Object.keys(options)) {
    if (names.includes(name)) continue;
    const meant = nearest(name, names);
    out.push({
      option: name,
      suggestion: meant,
      belongs_to: elsewhere.names.includes(name) ? elsewhere.what : null,
      message: elsewhere.names.includes(name)
        ? `${what} ignores "${name}": it is an option of ${elsewhere.what}.`
        : meant
          ? `${what} ignores "${name}": did you mean "${meant}"?`
          : `${what} ignores "${name}": no option has that name.`,
    });
  }
  return out;
}

// The names in a set of World options that no World reads. The World ignores them silently, so a
// misspelt feature option (`potholse: true`) leaves the feature off without a word. Each issue carries the
// nearest real name, or says the option belongs to the fleet.
export function worldOptionIssues(options) {
  const out = optionIssues(options, worldOptionNames(), "The World", { what: "the fleet", names: fleetOptionNames() });
  // (a weather the World does not know is driven dry, without a word: sim/weather.js setWeather)
  const weather = options?.weather;
  if (weather !== undefined) {
    const names = Object.keys(WEATHER);
    const key = typeof weather === "string" ? weather.trim().toLowerCase() : null;
    if (key === null || !names.includes(key)) {
      const meant = key === null ? null : nearest(key, names);
      out.push({
        option: "weather",
        suggestion: meant,
        belongs_to: null,
        message: `The World drives "${String(weather)}" as dry weather: ${meant ? `did you mean "${meant}"?` : `weathers are ${names.join(", ")}.`}`,
      });
    }
  }
  return out;
}
// The same for the traffic fleet's options.
export function fleetOptionIssues(options) {
  return optionIssues(options, fleetOptionNames(), "The fleet", { what: "the World", names: worldOptionNames() });
}
