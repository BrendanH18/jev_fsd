// node:assert/strict for Node checks, made safe for the simulation's object graphs.
//
//   import assert, { same } from "./safe_assert.mjs";
//
// A failing comparison on a World, Route, MapData or vehicle makes Node print the whole object
// graph, which has used 70 to 200 GB of memory (AGENTS.md, Gotchas). This assert is node:assert/strict
// with one change: its comparisons (equal, deepEqual, notEqual, ... ) refuse, before comparing, a
// value that is a sim object or an object graph of more than GRAPH_LIMIT objects, with a TypeError
// that says what to compare instead. Everything else (ok, throws, rejects, match, the
// AssertionError class) is node:assert/strict itself. `same(a, b)` checks that two values are the
// very same object and, when they are not, says so without printing either.
import strict from "node:assert/strict";

export const GRAPH_LIMIT = 2000;

// The classes a failing comparison must never print, by constructor name.
export const SIM_CLASSES = new Set([
  "World",
  "Route",
  "MapData",
  "NpcFleet",
  "Autopilot",
  "Vehicle",
  "Pedestrians",
  "Recorder",
]);

const COMPARISONS = new Set([
  "equal",
  "notEqual",
  "strictEqual",
  "notStrictEqual",
  "deepEqual",
  "notDeepEqual",
  "deepStrictEqual",
  "notDeepStrictEqual",
  "partialDeepStrictEqual",
]);

// How many objects `value` reaches (itself included), counting no further than `limit + 1`.
export function graphSize(value, limit = GRAPH_LIMIT) {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return 0;
  const seen = new Set();
  const stack = [value];
  while (stack.length && seen.size <= limit) {
    const v = stack.pop();
    if (v === null || (typeof v !== "object" && typeof v !== "function") || seen.has(v)) continue;
    seen.add(v);
    if (ArrayBuffer.isView(v)) continue; // typed arrays print bounded
    if (v instanceof Map) {
      for (const [k, x] of v) stack.push(k, x);
      continue;
    }
    if (v instanceof Set) {
      for (const x of v) stack.push(x);
      continue;
    }
    for (const key of Object.keys(v)) {
      let x;
      try {
        x = v[key];
      } catch {
        continue;
      }
      stack.push(x);
    }
  }
  return seen.size;
}

const simClass = (value) => {
  if (value === null || typeof value !== "object") return null;
  const name = value.constructor?.name;
  return name && SIM_CLASSES.has(name) ? name : null;
};

// Why a value is unsafe to compare, or null.
export function unsafe(value, limit = GRAPH_LIMIT) {
  const cls = simClass(value);
  if (cls) return `a ${cls}`;
  const size = graphSize(value, limit);
  return size > limit ? `an object graph of more than ${limit} objects` : null;
}

function guard(name, fn) {
  return function guarded(actual, expected, ...rest) {
    for (const [side, value] of [
      ["actual", actual],
      ["expected", expected],
    ]) {
      const why = unsafe(value);
      if (why)
        throw new TypeError(
          `assert.${name}: the ${side} value is ${why}; a failure would print all of it. Compare ids, counts or booleans, or use same() for identity.`,
        );
    }
    return fn.call(strict, actual, expected, ...rest);
  };
}

const describe = (value) => {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return String(value);
  return `${value.constructor?.name ?? "Object"}${value.id !== undefined ? ` ${String(value.id)}` : ""}`;
};

// `a` and `b` are the very same value (Object.is), reported by class name and id alone.
export function same(actual, expected, message) {
  if (Object.is(actual, expected)) return;
  throw new strict.AssertionError({
    message: message ?? `expected the same value: got ${describe(actual)}, wanted ${describe(expected)}`,
    actual: describe(actual),
    expected: describe(expected),
    operator: "same",
  });
}

// `actual` is within `tolerance` of `expected` (both finite numbers). The failure gives the
// difference, which assert.ok(Math.abs(a - b) < t) hides.
export function near(actual, expected, tolerance = 1e-9, message) {
  for (const [name, value] of [
    ["actual", actual],
    ["expected", expected],
    ["tolerance", tolerance],
  ])
    if (typeof value !== "number" || !Number.isFinite(value))
      throw new TypeError(`near: the ${name} value must be a finite number, not ${describe(value)}`);
  const difference = Math.abs(actual - expected);
  if (difference <= tolerance) return;
  throw new strict.AssertionError({
    message: `${message ? `${message}: ` : ""}expected ${actual} to be within ${tolerance} of ${expected}; it is ${difference} away`,
    actual,
    expected,
    operator: "near",
  });
}

const assert = new Proxy(strict, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (prop === "strict") return assert;
    return typeof prop === "string" && COMPARISONS.has(prop) && typeof value === "function"
      ? guard(prop, value)
      : value;
  },
});

export default assert;
