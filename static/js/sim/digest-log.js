// Tools for comparing a drive with itself somewhere else: on another JavaScript engine, in another
// process, or replayed later. sim/determinism.js compares two Worlds that are both in memory; these keep a
// compact log of a drive's state that can be saved, carried to the other side and compared there, and
// name the first value that differs. All of them only read.
//
//   const { DigestLog } = await import(new URL("js/sim/digest-log.js", document.baseURI));
//   const log = new DigestLog({ every: 30 }); // then, after every stepWorld: log.note(world)
//   JSON.stringify(log.export())               // and on the other engine: compareDigestLogs(a, b)

import { DIGEST_PARTS, worldDigest } from "./determinism.js";

export const DIGEST_LOG_FORMAT = "jev-digest-log";
export const DIGEST_LOG_VERSION = 1;

// The exact bits of a double as 16 hex digits, and back: two engines that print a number differently, or
// that differ in the last bit, show it here. -0 and 0 differ; every NaN reads back as NaN.
export function floatHex(value) {
  if (typeof value !== "number") throw new TypeError("floatHex takes a number");
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return view.getUint32(0).toString(16).padStart(8, "0") + view.getUint32(4).toString(16).padStart(8, "0");
}
export function hexFloat(hex) {
  if (typeof hex !== "string" || !/^[0-9a-f]{16}$/i.test(hex))
    throw new TypeError("hexFloat takes the 16 hex digits floatHex gives");
  const view = new DataView(new ArrayBuffer(8));
  view.setUint32(0, Number.parseInt(hex.slice(0, 8), 16));
  view.setUint32(4, Number.parseInt(hex.slice(8), 16));
  return view.getFloat64(0);
}

// How many units in the last place two doubles are apart (0 when equal, Infinity across zero's sign for
// values of opposite sign, or when either is not finite): 1 is the smallest difference two engines can show.
export function ulpDistance(a, b) {
  if (typeof a !== "number" || typeof b !== "number") throw new TypeError("ulpDistance takes two numbers");
  if (Object.is(a, b) || a === b) return 0;
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.sign(a) * Math.sign(b) < 0) return Infinity;
  const bits = (x) => BigInt(`0x${floatHex(Math.abs(x))}`);
  const d = bits(a) - bits(b);
  const n = d < 0n ? -d : d;
  return n > BigInt(Number.MAX_SAFE_INTEGER) ? Infinity : Number(n);
}

// The values behind each part of a World's digest, named, in a fixed order: what `firstDifference`
// compares. Numbers stay numbers; everything else is text.
const pose = (prefix, o) => [
  [`${prefix}.x`, o?.x],
  [`${prefix}.y`, o?.y],
  [`${prefix}.psi`, o?.psi],
  [`${prefix}.v`, o?.v],
];
const PART_VALUES = {
  clock: (w) => [
    ["t", w.t],
    ["tick", w.tick],
    ["clock", JSON.stringify(w.clock ?? null)],
    ["weather", String(w.weather)],
  ],
  ego: (w) => [
    ...pose("ego", w.ego),
    ["ego.delta", w.ego?.delta],
    ["ego.ax", w.ego?.ax],
    ["ego.vy", w.ego?.vy],
    ["ego.r", w.ego?.r],
  ],
  route: (w) => [
    ["route.points", w.route?.pts?.length ?? null],
    ["route.hint", w.route?.hint ?? null],
    ["route.length", w.route?.length ?? null],
  ],
  traffic: (w) => [
    ["traffic.count", (w.npcs ?? []).length],
    ...(w.npcs ?? []).flatMap((n, i) => [[`traffic[${i}].id`, String(n.id)], ...pose(`traffic[${i}:${n.id}]`, n)]),
  ],
  parked: (w) => [
    ["parked.count", (w.parked?.list ?? []).length],
    ...(w.parked?.list ?? []).flatMap((c, i) => [
      [`parked[${i}].id`, String(c.id)],
      ...pose(`parked[${i}:${c.id}]`, c),
    ]),
  ],
  doors: (w) => [
    ["doors.count", (w.parked?.activeDoors ?? []).length],
    ...(w.parked?.activeDoors ?? []).map((d, i) => [`doors[${i}:${String(d.owner?.id)}].t`, d.t]),
  ],
  crowd: (w) => [
    ["crowd.count", (w.crowd?.list ?? []).length],
    ...(w.crowd?.list ?? []).flatMap((p, i) => [[`crowd[${i}].id`, String(p.id)], ...pose(`crowd[${i}:${p.id}]`, p)]),
  ],
  violations: (w) =>
    Object.keys(w.violations ?? {})
      .sort()
      .map((k) => [`violations.${k}`, w.violations[k]]),
  features: () => [],
};

// One part of a World's state as named values: `partValues(world, "traffic")`.
export function partValues(world, part) {
  if (!world || typeof world !== "object" || !world.ego) throw new TypeError("partValues requires a World");
  if (!DIGEST_PARTS.includes(part))
    throw new RangeError(`partValues: no part "${String(part)}"; parts: ${DIGEST_PARTS.join(", ")}`);
  return PART_VALUES[part](world).map(([name, value]) => ({ name, value: value === undefined ? null : value }));
}

// The first value on which two Worlds differ, part by part in digest order: its part and name, both
// values, their bits and how many units in the last place apart they are. Null when every value matches.
export function firstDifference(a, b) {
  for (const part of DIGEST_PARTS) {
    const va = partValues(a, part),
      vb = partValues(b, part);
    const n = Math.max(va.length, vb.length);
    for (let i = 0; i < n; i++) {
      const x = va[i],
        y = vb[i];
      if (x && y && x.name === y.name && Object.is(x.value, y.value)) continue;
      const numbers = typeof x?.value === "number" && typeof y?.value === "number";
      return {
        part,
        name: x?.name ?? y?.name,
        other_name: x && y && x.name !== y.name ? y.name : undefined,
        first: x ? x.value : undefined,
        second: y ? y.value : undefined,
        first_bits: numbers ? floatHex(x.value) : undefined,
        second_bits: numbers ? floatHex(y.value) : undefined,
        ulps: numbers ? ulpDistance(x.value, y.value) : undefined,
      };
    }
  }
  return null;
}

// How much a World holds, by kind: traffic by vehicle kind, parked cars, open doors, people walking and
// crossing, and the counters above zero. For telling a quiet drive from a busy one, and for a bug report.
export function worldCensus(world) {
  if (!world || typeof world !== "object" || !world.ego) throw new TypeError("worldCensus requires a World");
  const traffic = {};
  for (const n of world.npcs ?? []) {
    const kind = String(n.kind ?? n.spec?.kind ?? "car");
    traffic[kind] = (traffic[kind] ?? 0) + 1;
  }
  const people = world.crowd?.list ?? [];
  const counters = {};
  for (const [name, value] of Object.entries(world.violations ?? {})) if (value) counters[name] = value;
  return {
    t: world.t,
    tick: world.tick,
    weather: world.weather ?? null,
    traffic_total: (world.npcs ?? []).length,
    traffic,
    parked: (world.parked?.list ?? []).length,
    parking_slots: (world.parked?.slots ?? []).length,
    open_doors: (world.parked?.activeDoors ?? []).length,
    people: people.length,
    route_m: Number.isFinite(world.route?.length) ? world.route.length : null,
    counters,
  };
}

// A drive's fingerprints at a fixed cadence: one whole-state hash every `every` steps, and with `parts`
// each part's hash too, so a difference names the part. A minute of driving at every 30 steps is 120 hashes.
export class DigestLog {
  #every;
  #parts;
  #entries = [];
  #steps = 0;

  constructor({ every = 30, parts = false } = {}) {
    if (!Number.isInteger(every) || every < 1) throw new RangeError("DigestLog every must be a whole number of steps");
    this.#every = every;
    this.#parts = !!parts;
  }
  get every() {
    return this.#every;
  }
  get size() {
    return this.#entries.length;
  }

  // Call after each step. Returns the entry it recorded, or null on the steps in between.
  note(world) {
    this.#steps++;
    if (this.#steps % this.#every) return null;
    const digest = worldDigest(world);
    const entry = { step: this.#steps, tick: digest.tick, fingerprint: digest.fingerprint };
    if (this.#parts) entry.parts = { ...digest.parts };
    this.#entries.push(entry);
    return { ...entry };
  }

  entries() {
    return this.#entries.map((e) => ({ ...e, ...(e.parts ? { parts: { ...e.parts } } : {}) }));
  }

  export(label = {}) {
    if (!label || typeof label !== "object" || Array.isArray(label))
      throw new TypeError("DigestLog.export takes an object of labels (engine, seed and so on)");
    return {
      format: DIGEST_LOG_FORMAT,
      version: DIGEST_LOG_VERSION,
      every: this.#every,
      label: { ...label },
      entries: this.entries(),
    };
  }
}

function logEntries(log) {
  const data = log instanceof DigestLog ? log.export() : log;
  if (!data || typeof data !== "object" || data.format !== DIGEST_LOG_FORMAT)
    throw new TypeError(`Not a digest log (its format is not "${DIGEST_LOG_FORMAT}")`);
  if (data.version !== DIGEST_LOG_VERSION)
    throw new RangeError(
      `Digest log version ${String(data.version)} is not supported (this reads ${DIGEST_LOG_VERSION})`,
    );
  if (!Array.isArray(data.entries) || !Number.isInteger(data.every))
    throw new TypeError("A digest log needs its cadence and its entries");
  return data;
}

// Where two digest logs (a DigestLog or its export) part: the last step they agree at, the first they do
// not and, when both carry part hashes, the parts that differ there. Null when they agree as far as both
// go; `compared` on the result says how many entries that was. Logs kept at different cadences are refused.
export function compareDigestLogs(a, b) {
  const la = logEntries(a),
    lb = logEntries(b);
  if (la.every !== lb.every)
    throw new RangeError(`Digest logs kept every ${la.every} and every ${lb.every} steps cannot be compared`);
  const n = Math.min(la.entries.length, lb.entries.length);
  let agreed = null;
  for (let i = 0; i < n; i++) {
    const x = la.entries[i],
      y = lb.entries[i];
    if (x.step !== y.step) throw new RangeError(`Digest logs are out of step at entry ${i}`);
    if (x.fingerprint !== y.fingerprint || x.tick !== y.tick)
      return {
        index: i,
        step: x.step,
        last_agreed_step: agreed,
        parts: x.parts && y.parts ? DIGEST_PARTS.filter((p) => x.parts[p] !== y.parts[p]) : null,
        compared: i + 1,
      };
    agreed = x.step;
  }
  return null;
}

// How far two digest logs were compared: the entries both hold and the step that reaches.
export function digestLogOverlap(a, b) {
  const la = logEntries(a),
    lb = logEntries(b);
  const n = Math.min(la.entries.length, lb.entries.length);
  return {
    entries: n,
    step: n ? la.entries[n - 1].step : 0,
    first_only: la.entries.length - n,
    second_only: lb.entries.length - n,
  };
}
