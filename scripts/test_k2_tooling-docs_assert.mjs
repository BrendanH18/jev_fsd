// scripts/safe_assert.mjs: node:assert/strict whose comparisons refuse a sim object or a large
// object graph before Node can print it, with same() for identity; everything else unchanged.
// node --experimental-default-type=module scripts/test_k2_tooling-docs_assert.mjs
import strict from "node:assert/strict";
import assert, { GRAPH_LIMIT, graphSize, same, unsafe } from "./safe_assert.mjs";

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};

class World {
  constructor() {
    this.t = 0;
    this.self = this;
  }
}
class Route {}

test("comparisons of primitives and small objects behave as node:assert/strict", () => {
  assert.equal(1, 1);
  assert.deepEqual({ a: [1, 2] }, { a: [1, 2] });
  assert.notEqual("a", "b");
  strict.throws(() => assert.equal(1, 2), strict.AssertionError);
  strict.throws(() => assert.deepEqual([1], [2]), strict.AssertionError);
  assert.ok(true);
  assert.throws(() => {
    throw new Error("x");
  });
  assert.match("abc", /b/);
  strict.equal(assert.AssertionError, strict.AssertionError);
  strict.equal(assert.strict, assert, "assert.strict is the same guarded assert");
});

test("a World, a Route or a graph over the limit is refused before the comparison, on either side", () => {
  const world = new World();
  for (const call of [
    () => assert.equal(world, world),
    () => assert.deepEqual({ t: 0 }, world),
    () => assert.notStrictEqual(new Route(), 1),
  ]) {
    strict.throws(
      call,
      (err) => err instanceof TypeError && /a (World|Route); a failure would print all of it/.test(err.message),
    );
  }
  const big = Array.from({ length: GRAPH_LIMIT + 5 }, (_, i) => ({ i }));
  strict.throws(
    () => assert.deepEqual(big, big),
    (err) => err instanceof TypeError && err.message.includes(`more than ${GRAPH_LIMIT} objects`),
  );
  // Primitive arrays and typed arrays stay comparable however long they are.
  const long = Array.from({ length: 50_000 }, (_, i) => i);
  assert.deepEqual(long, [...long]);
  assert.deepEqual(new Float64Array(10_000), new Float64Array(10_000));
});

test("graphSize counts objects once, through cycles, maps and sets, and stops past the limit", () => {
  const a = { b: { c: {} } };
  a.b.c.back = a;
  strict.equal(graphSize(a), 3);
  strict.equal(graphSize(new Map([[{}, new Set([{}, {}])]])), 5);
  strict.equal(graphSize(42), 0);
  const huge = Array.from({ length: 10 * GRAPH_LIMIT }, () => ({}));
  strict.ok(graphSize(huge, 10) <= 12, "the walk stops soon after the limit");
  strict.equal(unsafe({ id: 1 }), null);
});

test("same() passes the very same value and fails with class names and ids, not the objects", () => {
  const world = new World();
  same(world, world);
  same(Number.NaN, Number.NaN);
  const other = Object.assign(new World(), { id: "w2" });
  strict.throws(
    () => same(world, other),
    (err) =>
      err instanceof strict.AssertionError &&
      err.message === "expected the same value: got World, wanted World w2" &&
      err.actual === "World",
  );
  strict.throws(() => same(1, 2, "custom"), { message: "custom" });
});

console.log(`${checks} safe assert checks passed`);
