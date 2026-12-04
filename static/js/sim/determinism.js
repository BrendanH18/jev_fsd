// Replay and determinism guards. A seeded drive in lockstep must play out bit for bit the same every time:
// these tools say whether two Worlds are in the same state, where two twin drives first part, and whether
// a piece of code reaches for an unseeded random number or the wall clock. All of them only read: no World
// is stepped (but by `twinDivergence`, which steps the twins it builds), and no random stream is drawn from.
//
//   const url = new URL("js/sim/determinism.js", document.baseURI);
//   const d = await import(url); d.worldDigest(window.__jev.world)

import { FEATURES } from "./features/index.js";
import { stepWorld } from "./step.js";

// The parts of a World a digest covers, in order.
export const DIGEST_PARTS = Object.freeze([
  "clock",
  "ego",
  "route",
  "traffic",
  "parked",
  "doors",
  "crowd",
  "violations",
  "features",
]);

// A 64-bit FNV-style hash of a string, as 16 hex digits.
export function hashString(text) {
  // (a number or an object has no length: every one of them would hash to the same digits)
  if (typeof text !== "string") throw new TypeError("hashString takes a string");
  let a = 0x811c9dc5 ^ text.length,
    b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  a = Math.imul(a ^ (a >>> 16), 0x85ebca6b);
  a ^= a >>> 13;
  b = Math.imul(b ^ (b >>> 16), 0xc2b2ae35);
  b ^= b >>> 16;
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

// Numbers as JavaScript prints them (the shortest text that reads back as the same double), so a digest
// tells apart two values that differ in the last bit; -0 is kept apart from 0.
const num = (x) => (typeof x !== "number" ? String(x ?? null) : Object.is(x, -0) ? "-0" : String(x));
const pose = (o) => [num(o?.x), num(o?.y), num(o?.psi), num(o?.v)].join(",");

// What each part reads, as text. Ids keep their order: the order traffic is listed in is part of the state.
const PART_TEXT = {
  clock: (w) => [num(w.t), num(w.tick), JSON.stringify(w.clock ?? null), String(w.weather)].join("|"),
  ego: (w) => {
    const e = w.ego;
    return e
      ? [pose(e), num(e.delta), num(e.ax), num(e.vy), num(e.r), String(e.signal ?? null), String(!!e.highBeam)].join(
          "|",
        )
      : "none";
  },
  route: (w) => (w.route ? [num(w.route.pts?.length), num(w.route.hint), num(w.route.length)].join("|") : "none"),
  traffic: (w) => (w.npcs ?? []).map((n) => `${String(n.id)}:${n.kind ?? ""}:${pose(n)}`).join(";"),
  parked: (w) =>
    [
      (w.parked?.list ?? []).map((c) => `${String(c.id)}:${pose(c)}`).join(";"),
      (w.parked?.slots ?? [])
        .map(
          (s) => `${s.occupant?.id ?? "-"}/${s.reserved ? `${String(s.reserved.owner?.id ?? s.reserved.owner)}` : "-"}`,
        )
        .join(";"),
      num(w.parked?.nextDoor),
    ].join("|"),
  doors: (w) => (w.parked?.activeDoors ?? []).map((d) => `${String(d.owner?.id)}:${num(d.t)}`).join(";"),
  crowd: (w) => (w.crowd?.list ?? []).map((p) => `${String(p.id)}:${pose(p)}`).join(";"),
  violations: (w) =>
    Object.keys(w.violations ?? {})
      .sort()
      .map((k) => `${k}=${num(w.violations[k])}`)
      .join(";"),
  features: (w) =>
    FEATURES.map((f) => `${f.key}:${f.seen ? String(w[f.seen]) : "-"}:${f.calls ? num(w[f.calls]?.size) : "-"}`).join(
      ";",
    ),
};

// One hash per part of the World's state, and the `fingerprint` of all of them together.
export function worldDigest(world) {
  if (!world || typeof world !== "object" || !world.ego) throw new TypeError("worldDigest requires a World");
  const parts = {};
  for (const part of DIGEST_PARTS) parts[part] = hashString(PART_TEXT[part](world));
  return { tick: world.tick, t: world.t, parts, fingerprint: hashString(DIGEST_PARTS.map((p) => parts[p]).join("")) };
}

export const worldFingerprint = (world) => worldDigest(world).fingerprint;

// The parts two digests disagree on, in DIGEST_PARTS order (empty when the states match).
export function digestDiff(a, b) {
  if (!a?.parts || !b?.parts) throw new TypeError("digestDiff compares two worldDigest results");
  return DIGEST_PARTS.filter((part) => a.parts[part] !== b.parts[part]);
}

// A hash of what one decision did, to compare a replay's decisions with the original's one by one: its
// time, every manoeuvre's id, eligibility, rejection and predicted progress, what ran and how. Takes
// `autopilot.lastDecision` (or a decision handed to onDecision).
export function decisionFingerprint(decision) {
  if (!decision || !Array.isArray(decision.candidates))
    throw new TypeError("decisionFingerprint takes a decision with its candidates (autopilot.lastDecision)");
  const rows = decision.candidates.map(
    (c) => `${c.id}:${c.eligible ? 1 : 0}:${c.reject ?? ""}:${num(c.sim?.progress_m)}:${num(c.sim?.end_speed)}`,
  );
  return hashString([num(decision.at), String(decision.chosenId), String(decision.motion), ...rows].join("|"));
}

// Run `fn` and count its calls to Math.random, which no simulation code may make: every random number in
// a drive comes from a seeded stream. With `strict`, the first call throws instead, so its stack names the
// caller. Works for a function that returns a promise too.
export function countRandomDraws(fn, { strict = false } = {}) {
  return watch(fn, [[Math, "random"]], strict, "Math.random");
}

// Run `fn` and count how often it reads the wall clock (Date.now and performance.now). The simulation runs
// on sim time; a read inside a step can only be for a diagnostic, never for a decision.
export function countWallClockReads(fn, { strict = false } = {}) {
  const targets = [[Date, "now"]];
  if (globalThis.performance && typeof globalThis.performance.now === "function")
    targets.push([globalThis.performance, "now"]);
  return watch(fn, targets, strict, "the wall clock");
}

// The functions a guard is watching now. Guards on the same function never overlap: each one restores
// what it saw, so an asynchronous guard that finished first would hand the other's wrapper back.
const watching = new Map();
const watchedNames = (object) => {
  let names = watching.get(object);
  if (!names) watching.set(object, (names = new Set()));
  return names;
};

function watch(fn, targets, strict, what) {
  if (typeof fn !== "function") throw new TypeError("Pass the function to watch");
  if (targets.some(([object, name]) => watching.get(object)?.has(name)))
    throw new Error(`Determinism guard: ${what} is already being watched; let the other guard finish first`);
  for (const [object, name] of targets) watchedNames(object).add(name);
  const saved = targets.map(([object, name]) => object[name]);
  let calls = 0;
  targets.forEach(([object, name], i) => {
    object[name] = function watched(...args) {
      calls++;
      if (strict) throw new Error(`Determinism guard: ${what} was read during a guarded call`);
      return saved[i].apply(this, args);
    };
  });
  const restore = () =>
    targets.forEach(([object, name], i) => {
      object[name] = saved[i];
      watching.get(object)?.delete(name);
    });
  let result;
  try {
    result = fn();
  } catch (error) {
    restore();
    throw error;
  }
  if (result && typeof result.then === "function")
    return result.then(
      (value) => {
        restore();
        return { calls, value };
      },
      (error) => {
        restore();
        throw error;
      },
    );
  restore();
  return { calls, value: result };
}

// Build two drives with `build()` (each { world, fleet, autopilot }), step them side by side in lockstep for
// `steps` steps of `dt` seconds, and compare their digests every `every` steps: null when they stay the
// same, or the first step at which they part, with the parts that differ. A seeded drive must never part
// from its twin. (The twins share the global road grip, so build both with the same weather.)
export async function twinDivergence(build, { steps = 600, dt = 1 / 60, every = 1 } = {}) {
  if (typeof build !== "function") throw new TypeError("twinDivergence requires a function that builds a drive");
  if (!Number.isSafeInteger(steps) || steps < 1) throw new RangeError("twinDivergence steps must be a positive count");
  if (!Number.isSafeInteger(every) || every < 1) throw new RangeError("twinDivergence every must be a positive count");
  const twins = [build(), build()];
  if (twins[0]?.world === twins[1]?.world) throw new Error("twinDivergence needs two separate drives");
  for (let k = 1; k <= steps; k++) {
    for (const ctx of twins) {
      stepWorld(ctx, dt, ctx.world.t * 1000);
      if (ctx.autopilot?.firing) await ctx.autopilot.firing;
    }
    if (k % every && k !== steps) continue;
    const [a, b] = twins.map((ctx) => worldDigest(ctx.world));
    const parts = digestDiff(a, b);
    if (parts.length) return { step: k, t: a.t, parts };
  }
  return null;
}
