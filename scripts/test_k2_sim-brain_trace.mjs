// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_trace.mjs
// The decision trace's new readings (static/js/brain/decision-trace.js) on a traced city drive and on a
// crafted export: a timeline, the difference between two decisions, runs of one manoeuvre, the decision
// in effect at a time, why a manoeuvre was not taken, hazard spans, close calls, near-ties, CSV, reloading
// an export, the richer explanation and summary, and filters that refuse a misspelt name.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const { DecisionTrace, TRACE_FILTERS, TRACE_CSV_COLUMNS } = await import("../static/js/brain/decision-trace.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

const traced = drive(),
  twin = drive();
const trace = traced.autopilot.startDecisionTrace(400);
await run(traced, 25);
await run(twin, 25);
const all = trace.entries();

await test("a traced drive plays out as its untraced twin", () => {
  assert.equal(state(traced), state(twin));
  assert.ok(all.length > 30, `${all.length} decisions`);
});

await test("the timeline has one line per decision, saying when, who, what and why", () => {
  const lines = trace.timeline();
  assert.equal(lines.length, all.length);
  assert.match(lines[0], /^#1 \d+\.\d\d s rules: \S+ \((drive|stop); local, rules; \d+ offered\)/);
  const hazardous = all.findIndex((e) => e.hazards.length);
  if (hazardous >= 0) assert.ok(lines[hazardous].includes(`[${all[hazardous].hazards.join(", ")}]`));
  assert.equal(trace.timeline({ motion: "stop" }).length, all.filter((e) => e.motion === "stop").length);
});

await test("holds cover every decision in runs of one manoeuvre, matching the switches", () => {
  const holds = trace.holds();
  assert.equal(
    holds.reduce((n, h) => n + h.decisions, 0),
    all.length,
  );
  assert.equal(holds.length, trace.switches().length + 1);
  for (let i = 1; i < holds.length; i++) {
    assert.notEqual(holds[i].executedId, holds[i - 1].executedId);
    assert.equal(holds[i].from, holds[i - 1].to + 1);
  }
});

await test("diff names what changed between two decisions, and nothing between one and itself", () => {
  const [sw] = trace.switches();
  assert.ok(sw, "the drive switched manoeuvre at least once");
  const d = trace.diff(sw.sequence - 1, sw.sequence);
  assert.deepEqual(d.executed, { from: sw.from, to: sw.to });
  assert.ok(d.elapsedMs > 0);
  const same = trace.diff(3, 3);
  assert.equal(same.executed, null);
  assert.deepEqual(same.rejections, {});
  assert.deepEqual(same.hazards, { added: [], removed: [] });
  assert.equal(trace.diff(1, 99999), null);
  assert.throws(() => trace.diff(1.5, 2), /whole number/);
});

await test("at() gives the decision in effect at a sim time", () => {
  const mid = all[Math.floor(all.length / 2)];
  assert.equal(trace.at(mid.simMs).sequence, mid.sequence);
  assert.equal(trace.at(mid.simMs + 1).sequence, mid.sequence);
  assert.equal(trace.at(-1), null);
  assert.throws(() => trace.at(Number.NaN), /finite/);
});

await test("whyNot tallies a manoeuvre's fate across the drive", () => {
  const counts = new Map();
  for (const e of all) for (const p of e.predictions) if (p.rejectedBy) counts.set(p.id, (counts.get(p.id) ?? 0) + 1);
  const [id, rejected] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const why = trace.whyNot(id);
  assert.equal(
    Object.values(why.rejectedBy).reduce((n, x) => n + x, 0),
    rejected,
  );
  assert.equal(why.predicted, all.filter((e) => e.predictions.some((p) => p.id === id)).length);
  assert.ok(why.lastRejected.sequence > 0);
  const kept = all[0].executedId;
  assert.ok(trace.whyNot(kept).executed > 0);
  assert.equal(trace.whyNot("no_such_move").predicted, 0);
  assert.throws(() => trace.whyNot(""), /manoeuvre id/);
});

await test("hazard spans cover each hazard's decisions exactly", () => {
  const spans = trace.hazardSpans();
  const tally = trace.summarize().hazards;
  for (const [hazard, n] of Object.entries(tally))
    assert.equal(
      spans.filter((s) => s.hazard === hazard).reduce((k, s) => k + s.decisions, 0),
      n,
      hazard,
    );
  for (const s of spans) assert.ok(s.to >= s.from && s.endMs >= s.startMs);
});

await test("close calls and narrow margins pick out what their thresholds say", () => {
  const close = trace.closeCalls({ gapM: 1e9 });
  const ran = (e) => e.predictions.find((x) => x.id === e.executedId);
  const expected = all.filter((e) => {
    const p = ran(e);
    return p && (p.minGapM !== null || (p.clearanceM !== null && p.clearanceM < 0.5));
  });
  assert.deepEqual(
    close.map((c) => c.sequence),
    expected.map((e) => e.sequence),
  );
  assert.deepEqual(trace.closeCalls({ gapM: -1e9, clearanceM: -1 }), []);
  assert.throws(() => trace.closeCalls({ gapM: Number.NaN }), /finite/);
  const narrow = trace.narrowMargins({ margin: 1e9 });
  assert.equal(narrow.length, all.filter((e) => e.policy?.standing?.margin != null).length);
  for (const n of trace.narrowMargins({ margin: 0 })) assert.ok(n.tied || n.margin === 0);
  assert.throws(() => trace.narrowMargins({ margin: -1 }), /nonnegative/);
});

await test("the summary counts ties and hazards", () => {
  const summary = trace.summarize();
  assert.equal(summary.ties, all.filter((e) => e.policy?.standing?.tied).length);
  assert.equal(
    Object.values(summary.hazards).reduce((n, x) => n + x, 0),
    all.reduce((n, e) => n + e.hazards.length, 0),
  );
});

await test("CSV has a header and one row per decision", () => {
  const csv = trace.toCSV().trimEnd().split("\n");
  assert.equal(csv[0], TRACE_CSV_COLUMNS.join(","));
  assert.equal(csv.length, all.length + 1);
  assert.ok(csv[1].startsWith("1,"));
});

await test("an export reloads into a trace that reads the same", () => {
  const copy = DecisionTrace.fromExport(trace.export());
  assert.deepEqual(copy.entries(), all);
  // (and from JSON, as saved to a file: the same readings, -0 read back as 0)
  const saved = DecisionTrace.fromExport(JSON.parse(JSON.stringify(trace.export())));
  assert.equal(saved.size, all.length);
  assert.deepEqual(saved.timeline(), trace.timeline());
  assert.deepEqual(copy.summarize(), trace.summarize());
  assert.equal(copy.explain(5), trace.explain(5));
  assert.equal(copy.capacity, 400);
  assert.throws(() => DecisionTrace.fromExport({ format: "other" }), /Not a decision trace export/);
  assert.throws(() => DecisionTrace.fromExport({ format: "jev-decision-trace", version: 2, entries: [] }), /version 2/);
  const bad = trace.export();
  bad.entries[2].sequence = 1;
  assert.throws(() => DecisionTrace.fromExport(bad), /entry 2 has no sequence after/);
  const shapeless = trace.export();
  delete shapeless.entries[0].predictions;
  assert.throws(() => DecisionTrace.fromExport(shapeless), /entry 0 \(decision 1\) has no predictions list/);
  const over = { ...trace.export(), capacity: 2 };
  assert.throws(() => DecisionTrace.fromExport(over), /more entries than its capacity/);
});

await test("explain adds the executed prediction, the local answers, the route and path hazards", () => {
  const text = trace.explain(all[0].sequence);
  assert.match(text, /Predicted: -?\d+\.\d m on, ending at \d+\.\d m\/s/);
  const crafted = trace.export();
  Object.assign(crafted.entries[0], {
    pathHazard: { id: "npc_4", in_s: 1.2, kind: "rear_end" },
    resolvedLocally: ["vector"],
    route: { offered: ["a", "b"], requested: "b", installed: "b", disposition: "selected" },
    headlights: { requested: null, applied: "low", defaulted: true },
  });
  const words = DecisionTrace.fromExport(crafted).explain(1);
  assert.match(words, /predicted to meet npc_4 in 1.2 s \(rear_end\)/);
  assert.match(words, /Answered locally: vector\./);
  assert.match(words, /Route: the driver chose one of the routes on offer \(asked for b\), installed b\./);
  assert.match(words, /Headlights: low \(left to the default\)\./);
});

await test("compare finds where a replay's decisions part from the original's", async () => {
  const again = drive();
  const replay = again.autopilot.startDecisionTrace(400);
  await run(again, 25);
  assert.equal(trace.compare(replay), null);
  assert.equal(trace.compare(trace.export()), null);
  const altered = trace.export();
  altered.entries[7].executedId = "something_else";
  assert.deepEqual(trace.compare(altered), {
    index: 7,
    sequence: all[7].sequence,
    otherSequence: all[7].sequence,
    field: "executedId",
    mine: all[7].executedId,
    theirs: "something_else",
  });
  const shorter = trace.export();
  shorter.entries.pop();
  assert.deepEqual(trace.compare(shorter), { index: all.length - 1, lengths: [all.length, all.length - 1] });
  assert.throws(() => trace.compare({}), /Not a decision trace export/);
});

await test("filters refuse a misspelt name, a bad time and a reversed window", () => {
  assert.ok(TRACE_FILTERS.includes("executed"));
  assert.throws(() => trace.entries({ hazzard: "pedestrian" }), /no filter "hazzard"/);
  assert.throws(() => trace.summarize({ sinceMs: "0" }), /sinceMs must be a finite time/);
  assert.throws(() => trace.timeline({ sinceMs: 10, untilMs: 5 }), /sinceMs is after untilMs/);
  assert.throws(() => trace.entries([]), /filters must be an object/);
  assert.equal(trace.entries(null).length, all.length);
  assert.equal(trace.entries({ sinceMs: all[3].simMs, untilMs: all[3].simMs }).length, 1);
});

console.log(`${checks} decision trace checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
