// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_determinism.mjs
// The replay and determinism guards (static/js/sim/determinism.js): World digests by part and their
// differences, twin drives that never part (and one that does, found at its step), and the guards that
// catch an unseeded random number or a wall-clock read.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const { drive, run, started } = await import("./k2_sim_brain_fixture.mjs");
const D = await import("../static/js/sim/determinism.js");
const { stepWorld } = await import("../static/js/sim/step.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

await test("two drives built alike digest alike, part by part", () => {
  const a = D.worldDigest(drive().world),
    b = D.worldDigest(drive().world);
  assert.deepEqual(Object.keys(a.parts), [...D.DIGEST_PARTS]);
  for (const part of D.DIGEST_PARTS) assert.match(a.parts[part], /^[0-9a-f]{16}$/);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.deepEqual(D.digestDiff(a, b), []);
  assert.equal(D.worldFingerprint(drive().world), a.fingerprint);
});

await test("a one-bit change shows in its own part and nowhere else", () => {
  const base = drive();
  const before = D.worldDigest(base.world);
  const nudge = (edit, part) => {
    const ctx = drive();
    edit(ctx.world);
    assert.deepEqual(D.digestDiff(before, D.worldDigest(ctx.world)), [part], part);
  };
  const ulp = (x) => x + Math.abs(x) * Number.EPSILON;
  nudge((w) => (w.ego.x = ulp(w.ego.x)), "ego");
  nudge((w) => (w.ego.signal = "left"), "ego");
  nudge((w) => (w.t = 1e-9), "clock");
  nudge((w) => (w.npcs[0].v = ulp(w.npcs[0].v) || 1e-12), "traffic");
  nudge((w) => w.npcs.reverse(), "traffic");
  nudge((w) => (w.parked.nextDoor = ulp(w.parked.nextDoor)), "parked");
  nudge((w) => (w.crowd.list[0].x = ulp(w.crowd.list[0].x)), "crowd");
  nudge((w) => w.violations.fallbacks++, "violations");
  nudge((w) => (w.route.hint += 1), "route");
  nudge((w) => {
    const f = Object.keys(w).find((k) => k.endsWith("Seen") && w[k] === false);
    w[f] = true;
  }, "features");
  // (-0 and 0 are different states: a sign that flips in a replay shows)
  nudge((w) => (w.ego.v = -0), "ego");
});

await test("the digest refuses what is not a World", () => {
  assert.throws(() => D.worldDigest(null), /requires a World/);
  assert.throws(() => D.worldDigest({}), /requires a World/);
  assert.throws(() => D.digestDiff({}, D.worldDigest(drive().world)), /compares two worldDigest results/);
});

await test("twin city drives never part over 8 s, digested every step", async () => {
  assert.equal(await D.twinDivergence(() => drive(), { steps: 480 }), null);
});

await test("a twin built differently is caught at the first step it parts, by part", async () => {
  let n = 0;
  // (the second twin's lead car starts a hair faster: it parts in the traffic first)
  const found = await D.twinDivergence(
    () => {
      const ctx = drive();
      if (n++ === 1) ctx.world.npcs[0].v += 1e-6;
      return ctx;
    },
    { steps: 120 },
  );
  assert.ok(found, "the divergence is found");
  assert.equal(found.step, 1);
  assert.ok(found.parts.includes("traffic"), found.parts.join(","));
  await assert.rejects(
    D.twinDivergence(() => drive(), { steps: 0 }),
    /positive count/,
  );
  const same = drive();
  await assert.rejects(
    D.twinDivergence(() => same, { steps: 1 }),
    /two separate drives/,
  );
});

await test("no step of a city drive, nor building one, draws from Math.random", async () => {
  const built = D.countRandomDraws(() => drive(), { strict: true });
  assert.equal(built.calls, 0);
  const guarded = await D.countRandomDraws(() => run(built.value, 4), { strict: true });
  assert.equal(guarded.calls, 0);
  assert.ok(guarded.value.world.t > 3.9);
});

await test("a bare drive with every feature off draws nothing from Math.random either", async () => {
  const { calls } = await D.countRandomDraws(() => run(drive({ city: false }), 3), { strict: true });
  assert.equal(calls, 0);
});

await test("the random guard counts, throws when strict, and always puts Math.random back", async () => {
  const original = Math.random;
  assert.equal(D.countRandomDraws(() => Math.random() + Math.random()).calls, 2);
  assert.throws(() => D.countRandomDraws(() => Math.random(), { strict: true }), /Math.random was read/);
  assert.equal(Math.random, original);
  await assert.rejects(
    D.countRandomDraws(async () => {
      throw new Error("inside");
    }),
    /inside/,
  );
  assert.equal(Math.random, original);
  assert.throws(() => D.countRandomDraws(7), /function to watch/);
  // overlapping guards on the same function are refused, so neither can leave the other's wrapper
  let finish;
  const first = D.countRandomDraws(() => new Promise((resolve) => (finish = resolve)));
  assert.throws(() => D.countRandomDraws(async () => 0), /already being watched/);
  finish(1);
  assert.equal((await first).value, 1);
  assert.equal(Math.random, original);
  assert.equal((await D.countRandomDraws(async () => 2)).value, 2, "once it finishes, a guard may start again");
});

await test("twin drives make the same decisions, fingerprint by fingerprint", async () => {
  const a = drive(),
    b = drive();
  const prints = [[], []];
  const last = [null, null];
  for (let k = 0; k < 6 * 60; k++) {
    for (const [i, ctx] of [a, b].entries()) {
      await run(ctx, 1 / 60);
      const d = ctx.autopilot.lastDecision;
      if (d && d !== last[i]) {
        prints[i].push(D.decisionFingerprint(d));
        last[i] = d;
      }
    }
  }
  assert.ok(prints[0].length > 8);
  assert.deepEqual(prints[0], prints[1]);
  const d = a.autopilot.lastDecision;
  const changed = { ...d, candidates: d.candidates.map((c, i) => (i ? c : { ...c, eligible: !c.eligible })) };
  assert.notEqual(D.decisionFingerprint(changed), D.decisionFingerprint(d));
  assert.throws(() => D.decisionFingerprint({}), /with its candidates/);
});

await test("a Rules drive reads no wall clock in its steps or decisions", async () => {
  const ctx = drive();
  const { calls } = await D.countWallClockReads(() => run(ctx, 4));
  assert.equal(calls, 0);
  // (stamped in sim ms: no later than now, and the same in a twin)
  const twin = await run(drive(), 4);
  assert.ok(ctx.autopilot.lastDecision.at <= ctx.world.t * 1000);
  assert.equal(ctx.autopilot.lastDecision.at, twin.autopilot.lastDecision.at);
  assert.equal(ctx.autopilot.executing.decidedAt, twin.autopilot.executing.decidedAt);
});

await test("stepping a World by hand reads no wall clock; the guard counts reads and restores both clocks", () => {
  const { world, fleet, autopilot } = drive();
  autopilot.setEnabled(false);
  const now = performance.now;
  const { calls } = D.countWallClockReads(() => {
    for (let k = 0; k < 120; k++)
      stepWorld({ world, fleet, autopilot, input: { throttle: 0.5 } }, 1 / 60, world.t * 1000);
  });
  assert.equal(calls, 0);
  assert.equal(D.countWallClockReads(() => Date.now() + performance.now()).calls, 2);
  assert.throws(() => D.countWallClockReads(() => Date.now(), { strict: true }), /the wall clock was read/);
  assert.equal(performance.now, now);
});

console.log(`${checks} determinism checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
