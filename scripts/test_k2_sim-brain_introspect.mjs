// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_introspect.mjs
// Read-only views of a decision cycle (static/js/brain/introspect.js) and the debug overlay's data
// (static/js/brain/overlay-data.js) on a live city drive: candidate tables and words, rejection groups,
// offer summaries, alternatives, the speed target's reasons, snapshot briefs and differences, the
// question budget, predicted paths, stop marks, the leader link and the overlay frame. Reading them every
// decision leaves the drive exactly as its unread twin.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const I = await import("../static/js/brain/introspect.js");
const O = await import("../static/js/brain/overlay-data.js");
const { hazardFlags } = await import("../static/js/brain/sensors.js");
const { QUESTION_CHAR_TARGET } = await import("../static/js/brain/model-contract.js");
const { buildQuestions } = await import("../static/js/brain/state.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

const read = drive(),
  twin = drive();
const seen = { decisions: 0, rejected: 0, stops: 0, leaders: 0, binding: 0, frames: [] };
let lastSnap = null,
  lastSeq = null;
await run(read, 22, () => {
  const ap = read.autopilot;
  const d = ap.lastDecision;
  if (!d || d === lastSeq) return;
  lastSeq = d;
  seen.decisions++;
  const table = I.candidateTable(d.candidates, d.chosenId);
  assert.equal(table.length, d.candidates.length);
  assert.equal(table.filter((r) => r.status === "executed").length, d.chosenId ? 1 : 0);
  const groups = I.rejectionGroups(d.candidates);
  const summary = I.offerSummary(d.candidates);
  assert.equal(summary.total, d.candidates.length);
  assert.equal(summary.eligible + summary.flagged + summary.rejected + summary.unsimulated, summary.total);
  assert.equal(
    Object.values(groups.reasons).reduce((n, ids) => n + ids.length, 0),
    summary.rejected,
  );
  seen.rejected += summary.rejected;
  for (const c of d.candidates) assert.ok(I.explainCandidate(c).startsWith(`${c.id} is a ${c.law.kind} manoeuvre`));
  if (d.chosenId && d.candidates.some((c) => c.id === d.chosenId)) {
    const alts = I.alternatives(d.candidates, d.chosenId);
    assert.ok(alts.every((a) => a.id !== d.chosenId));
    for (let i = 1; i < alts.length; i++) assert.ok(alts[i - 1].progressM >= alts[i].progressM);
  }
  const snap = ap.snap;
  const brief = I.snapshotBrief(snap);
  assert.deepEqual(brief.hazards, hazardFlags(snap));
  assert.equal(brief.speedMps, Math.round(snap.ego.v * 100) / 100);
  const target = I.speedTargetBreakdown(snap);
  assert.deepEqual(target.reasons, snap.target.reasons);
  if (target.binding) {
    seen.binding++;
    assert.equal(target.binding, snap.target.reasons.at(-1));
  }
  if (lastSnap) {
    const diff = I.snapshotDiff(lastSnap, snap);
    assert.ok(diff.t && diff.tick, "time moves between decisions");
  }
  lastSnap = snap;
  const frame = O.overlayFrame(ap);
  JSON.stringify(frame);
  assert.equal(frame.paths.length, d.candidates.filter((c) => c.trace?.length > 1).length);
  for (const p of frame.paths) assert.equal(p.points.length, 31);
  seen.stops += frame.stops.length;
  if (frame.leader) seen.leaders++;
  for (let i = 1; i < frame.stops.length; i++) assert.ok(frame.stops[i - 1].s <= frame.stops[i].s);
  if (seen.frames.length < 3) seen.frames.push(frame);
});
await run(twin, 22);

await test("reading every decision leaves the drive exactly as its unread twin", () => {
  assert.equal(state(read), state(twin));
  assert.ok(seen.decisions > 30, `${seen.decisions} decisions read`);
});

await test("tables, words, groups, summaries and alternatives agree with the candidates", () => {
  assert.ok(seen.rejected > 0, "some manoeuvre was ruled out on the way");
  const c = {
    id: "lane_keep",
    law: { kind: "lane", vTarget: 8, stopAtRoute: 40, s0: 10 },
    sim: {
      progress_m: 20,
      end_speed: 7,
      min_gap_m: 3,
      min_clearance_m: 0.4,
      max_decel: 2,
      stays_on_road: true,
      collision: null,
    },
    reject: "runs_red",
    eligible: false,
  };
  const words = I.explainCandidate(c);
  assert.match(words, /lane_keep is a lane manoeuvre at up to 8.0 m\/s stopping 30.0 m on\./);
  assert.match(words, /closest gap ahead 3.0 m, side clearance 0.4 m, braking up to 2.0 m\/s²/);
  assert.match(words, /Ruled out: runs_red: it crosses the stop line where the signal requires the car to stop\./);
  assert.equal(I.candidateStatus({ id: "x", law: {} }), "unsimulated");
  assert.throws(() => I.candidateTable([{ id: 3 }]), /Manoeuvre 0 has no id or law/);
  assert.throws(() => I.alternatives([c], "missing"), /No manoeuvre "missing"/);
  assert.throws(() => I.explainCandidate(null), /one sampled manoeuvre/);
});

await test("the speed target names the reason that set it", () => {
  assert.ok(seen.binding > 0, "a reason held the target below the limit at some decision");
  const t = I.speedTargetBreakdown({ limit: 11, target: { v: 4, reasons: ["car ahead", "stop sign"] } });
  assert.deepEqual(t, {
    targetMps: 4,
    limitMps: 11,
    belowLimitMps: 7,
    reasons: ["car ahead", "stop sign"],
    binding: "stop sign",
  });
  assert.equal(I.speedTargetBreakdown({ limit: 11, target: { v: 11, reasons: ["school zone"] } }).binding, null);
  assert.throws(() => I.speedTargetBreakdown({}), /snapshot with a target/);
});

await test("snapshot differences go one level down and compare lists by length", () => {
  const a = { t: 1, ego: { x: 1, v: 2 }, traffic: [1, 2], route: {}, nav: null },
    b = { t: 2, ego: { x: 1, v: 3 }, traffic: [1], route: { other: true }, nav: { next_turn: "left" } };
  assert.deepEqual(I.snapshotDiff(a, b), {
    t: { from: 1, to: 2 },
    "ego.v": { from: 2, to: 3 },
    "traffic.length": { from: 2, to: 1 },
    nav: { from: null, to: "object" },
  });
  assert.throws(() => I.snapshotDiff(a, null), /two snapshots/);
});

await test("the question budget measures each question against the target", () => {
  const snap = read.autopilot.snap;
  const d = read.autopilot.lastDecision;
  const { questions } = buildQuestions(
    snap,
    d.candidates.filter((c) => c.eligible),
  );
  const budget = I.questionBudget(questions);
  assert.equal(budget.target, QUESTION_CHAR_TARGET);
  assert.equal(budget.questions.length, Object.keys(questions).length);
  for (const q of budget.questions) assert.equal(q.chars, [...questions[q.id].instructions].length);
  const long = I.questionBudget({ motion: { instructions: "x".repeat(4500), criteria: { stop: "s", drive: "d" } } });
  assert.deepEqual(long.questions[0], {
    id: "motion",
    chars: 4500,
    choices: 2,
    criteriaChars: 2,
    overTarget: true,
    overLimit: false,
  });
  assert.equal(long.headroom, -500);
  assert.throws(() => I.questionBudget([]), /questions a decision asked/);
});

await test("what lies ahead along the route: controls, turns and limits, nearest first", () => {
  const { route } = drive().world;
  const ahead = I.routeAhead(route, 0, { horizon: 1000 });
  assert.ok(ahead.controls.length > 0, "the route meets a control");
  for (let i = 1; i < ahead.controls.length; i++) assert.ok(ahead.controls[i - 1].inM <= ahead.controls[i].inM);
  assert.ok(ahead.remainingM > 300);
  assert.ok(ahead.controls.every((c) => c.kind && c.edge));
  assert.equal(I.routeAhead(route, 0, { horizon: 1000, count: 1 }).controls.length, 1);
  assert.throws(() => I.routeAhead(null, 0), /built route/);
  assert.throws(() => I.routeAhead(route, Number.NaN), /finite distance/);
  assert.throws(() => I.routeAhead(route, 0, { horizon: 0 }), /positive distance/);
});

await test("overlay data: paths, stops, the leader and the observed, JSON-ready", () => {
  assert.ok(seen.stops > 0, "some stop line lay ahead");
  const [frame] = seen.frames;
  assert.ok(frame.paths.some((p) => p.status === "executed"));
  assert.ok(frame.observed.every((o) => o.at && o.at.length === 2));
  assert.equal(O.overlayFrame({ snap: null }), null);
  const contact = O.candidatePaths([
    {
      id: "go",
      law: { kind: "lane" },
      trace: Array.from({ length: 31 }, (_, k) => [k, 0]),
      sim: { collision: { id: "npc_1", t: 1.2, kind: "crossing" } },
      eligible: false,
      reject: "collision",
    },
  ]);
  assert.deepEqual(contact[0].contact, { at: [12, 0], with: "npc_1", kind: "crossing" });
  assert.equal(contact[0].status, "rejected");
  assert.deepEqual(O.stopMarks({ ego: {}, route: null }), []);
  assert.throws(() => O.leaderLink(null), /sensing snapshot/);
  const link = O.leaderLink({
    ego: { x: 0, y: 0 },
    following: { id: "npc_3", kind: "car", gap_m: 7.456, closing_mps: 1.2, vehicle: { x: 12, y: 0.5 } },
  });
  assert.deepEqual(link, { id: "npc_3", kind: "car", from: [0, 0], to: [12, 0.5], gapM: 7.46, closingMps: 1.2 });
  assert.equal(O.leaderLink({ ego: {}, following: null }), null);
  assert.throws(() => O.candidatePaths(null), /list of sampled manoeuvres/);
});

console.log(`${checks} introspection checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
