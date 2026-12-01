import assert from "node:assert/strict";
import {
  EVALUATION_SCHEMA,
  EVALUATION_HISTORY_KEY,
  validateEvaluation,
  readEvaluations,
  saveEvaluation,
  compareResult,
  conditionDifferences,
  summarizeResults,
  openEvaluationHistory,
} from "../static/js/lab/history.js";
import {
  arenaDrives,
  arenaOutcome,
  filterArenaResults,
  filterTimeline,
  timelineTypes,
} from "../static/js/lab/arena-view.js";
import { EvaluationTrace } from "../static/js/lab/trace.js";
import { makeArenaPlan } from "../static/js/lab/arena-plan.js";

const result = {
  challenge: "door-zone",
  version: 1,
  map: "kitsilano",
  pack: 5,
  seed: 1042,
  weather: "dry",
  time: "afternoon",
  car: "compact",
  brain: "rules",
  mode: "lockstep",
  engine_version: "drive-lab-2",
  limit_s: 180,
  arrived: true,
  stopped: false,
  pass: true,
  failures: [],
  time_s: 30,
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  hard_brakes: 1,
  latency_p50_ms: 0,
  cost_usd: 0,
  report: { model_version: 1, status: "arrived", score: 95, qualified: true, incidents: [] },
};
const run = {
  schema: EVALUATION_SCHEMA,
  challenge_version: 2,
  created_at: "2026-10-03T12:00:00Z",
  status: "complete",
  results: [result],
};
let checks = 0;
function test(label, fn) {
  fn();
  checks++;
  console.log(`✓ ${label}`);
}
const values = new Map(),
  storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) };
test("saved evaluations survive reload and retain original timestamps", () => {
  saveEvaluation(run, storage);
  assert.deepEqual(readEvaluations(storage), [run]);
});
test("an interrupted plan survives a round trip even without any results", () => {
  const plan = makeArenaPlan(["door-zone", "four-way-stop"], ["rules"], "lockstep", "guarded");
  for (const results of [[], [result]]) {
    const partial = { ...run, status: "stopped", plan, results };
    saveEvaluation(partial, storage);
    assert.deepEqual(readEvaluations(storage)[0], partial);
  }
  assert.throws(() => validateEvaluation({ ...run, plan }), /disagree with its attempt plan/);
  assert.throws(
    () => validateEvaluation({ ...run, status: "stopped", plan: { ...plan, attempts: [plan.attempts[1]] } }),
    /disagree with its attempt plan/,
  );
  assert.throws(
    () =>
      validateEvaluation({
        ...run,
        status: "stopped",
        plan: { ...plan, attempts: [plan.attempts[0], plan.attempts[0]] },
      }),
    /disagree with its attempt plan/,
  );
});
test("history is bounded and deleting one persisted run keeps the others", () => {
  for (let i = 0; i < 15; i++)
    saveEvaluation({ ...run, created_at: new Date(Date.UTC(2026, 9, 3, 12, i)).toISOString() }, storage);
  const history = readEvaluations(storage);
  assert.equal(history.length, 10);
  storage.setItem(EVALUATION_HISTORY_KEY, JSON.stringify(history.slice(1)));
  assert.equal(readEvaluations(storage).length, 9);
  assert.equal(readEvaluations(storage)[0].created_at, history[1].created_at);
});
test("corrupt or inaccessible storage does not break history reads", () => {
  assert.deepEqual(
    readEvaluations({
      getItem() {
        throw new Error("blocked");
      },
    }),
    [],
  );
  assert.deepEqual(readEvaluations({ getItem: () => '{"broken":true}' }), []);
  assert.deepEqual(readEvaluations({ getItem: () => JSON.stringify([run, { schema: "other" }]) }), [run]);
});
test("storage write failures are reported without destroying prior history", () => {
  assert.throws(
    () =>
      saveEvaluation(run, {
        getItem: () => "[]",
        setItem() {
          throw new Error("quota");
        },
      }),
    /quota/,
  );
});
test("a shared browser quota trims older evaluations before giving up", () => {
  const quota = {
    getItem: () => JSON.stringify([run, run]),
    setItem(_k, json) {
      if (JSON.parse(json).length > 1) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    },
  };
  assert.equal(saveEvaluation(run, quota).length, 1);
});
test("trimming history keeps the chosen baseline, dropping other older evaluations first", () => {
  const at = (m) => ({ ...run, created_at: new Date(Date.UTC(2026, 9, 3, 12, m)).toISOString() });
  const quota = {
    getItem: () => JSON.stringify([at(3), at(2), at(1)]),
    setItem(_k, json) {
      if (JSON.parse(json).length > 2) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    },
  };
  assert.deepEqual(
    saveEvaluation(at(4), quota, at(1)).map((r) => r.created_at),
    [at(4).created_at, at(1).created_at],
  );
  assert.deepEqual(
    saveEvaluation(at(4), quota).map((r) => r.created_at),
    [at(4).created_at, at(3).created_at],
  );
});
test("the local history run cap still leaves room for the chosen baseline", () => {
  const at = (m) => ({ ...run, created_at: new Date(Date.UTC(2026, 9, 3, 12, m)).toISOString() });
  const old = Array.from({ length: 10 }, (_, i) => at(10 - i));
  const store = { getItem: () => JSON.stringify(old), setItem() {} };
  const saved = saveEvaluation(at(11), store, old.at(-1));
  assert.deepEqual(
    saved.map((entry) => entry.created_at),
    [at(11), ...old.slice(0, 8), old.at(-1)].map((entry) => entry.created_at),
  );
});
test("a full-size new evaluation is saved beside a full-size baseline", () => {
  // (a run of every challenge with two drivers: some 1.1 million characters, mostly decision traces)
  const decisions = Array.from({ length: 600 }, (_, i) => ({
    id: i + 1,
    at_s: i * 0.2,
    chosen_id: "keep_lane_target",
    motion: "drive",
    source: "rules",
    error: null,
    context_recorded: false,
    flags: [],
    state: null,
    candidates: null,
  }));
  const big = (m) => ({
    ...run,
    created_at: new Date(Date.UTC(2026, 9, 3, 12, m)).toISOString(),
    results: Array.from({ length: 13 }, () => ({ ...result, decisions_trace: decisions, events: [] })),
  });
  const store = new Map(),
    roomy = { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) };
  assert.ok(JSON.stringify(big(1)).length > 1.1e6, "full size");
  saveEvaluation(big(1), roomy);
  assert.deepEqual(
    saveEvaluation(big(2), roomy, readEvaluations(roomy)[0]).map((r) => r.created_at),
    [big(2).created_at, big(1).created_at],
  );
});
test("untrusted pass labels cannot bypass the audited pass criteria", () => {
  assert.equal(validateEvaluation({ ...run, results: [{ ...result, collisions: 1 }] }).results[0].pass, false);
  assert.equal(
    validateEvaluation({
      ...run,
      results: [{ ...result, stopped: true, report: { ...result.report, status: "stopped" } }],
    }).results[0].pass,
    false,
  );
  assert.throws(() =>
    validateEvaluation({ ...run, results: [{ ...result, report: { ...result.report, status: "timeout" } }] }),
  );
});
test("malformed and unsupported imports are rejected before storage", () => {
  for (const bad of [
    { ...run, schema: "other" },
    { ...run, results: [] },
    { ...run, created_at: "oops" },
    { ...run, results: [{ ...result, cost_usd: -1 }] },
    { ...run, results: [{ ...result, mode: "fast" }] },
  ])
    assert.throws(() => validateEvaluation(bad));
});
test("comparison can use a different driver on identical conditions", () => {
  const match = compareResult({ ...result, brain: "my-agent" }, run, "rules");
  assert.deepEqual(match.before, result);
  assert.deepEqual(match.reasons, []);
});
test("a custom browser run can compare with a versionless baseline on the same conditions", () => {
  const custom = { ...result, suite_version: "custom" };
  assert.deepEqual(compareResult(custom, run, "rules"), { before: result, reasons: [] });
  const numbered = { ...result, suite_version: "v1" };
  assert.deepEqual(compareResult(custom, { ...run, results: [numbered] }, "rules").reasons, ["suite version"]);
  assert.deepEqual(
    compareResult({ ...numbered, suite_version: "v2" }, { ...run, results: [numbered] }, "rules").reasons,
    ["suite version"],
  );
});
test("every experiment condition mismatch prevents a delta", () => {
  for (const [key, value] of Object.entries({
    version: 2,
    pack: 6,
    seed: 11,
    map: "victoria",
    weather: "rain",
    time: "night",
    car: "pickup",
    mode: "realtime",
    engine_version: "other",
    limit_s: 60,
  })) {
    const comparison = compareResult({ ...result, [key]: value }, run, "rules");
    assert.equal(comparison.before, undefined, key);
    assert.ok(comparison.reasons.length, key);
  }
  assert.deepEqual(compareResult({ ...result, report: { ...result.report, model_version: 2 } }, run, "rules").reasons, [
    "scoring version",
  ]);
});
test("missing challenges, duplicates and stopped attempts cannot generate misleading comparisons", () => {
  assert.ok(
    compareResult({ ...result, challenge: "blind-crossing" }, run, "rules").reasons.includes(
      "challenge absent from baseline",
    ),
  );
  assert.ok(
    compareResult(result, { ...run, results: [result, result] }, "rules").reasons.includes(
      "duplicate baseline results",
    ),
  );
  assert.ok(compareResult({ ...result, stopped: true }, run, "rules").reasons.includes("stopped attempt"));
});
test("legacy exports remain readable and flag unknown simulation conditions", () => {
  const legacy = structuredClone(run);
  legacy.schema = "jev-agent-evaluation-v1";
  legacy.challenge_version = 1;
  delete legacy.results[0].engine_version;
  delete legacy.results[0].limit_s;
  const imported = validateEvaluation(legacy);
  assert.equal(imported.results.length, 1);
  assert.deepEqual(compareResult(result, imported, "rules").reasons, ["time limit", "simulation version"]);
});
test("summary reports pass rate, safety and measured costs; missing latency stays unknown", () => {
  const summary = summarizeResults([
    result,
    { ...result, pass: false, collisions: 2, cost_usd: 0.1, hard_brakes: 3, latency_p50_ms: null },
  ]);
  assert.deepEqual(summary, {
    count: 2,
    pass_rate: 0.5,
    incidents: 2,
    hard_brakes: 4,
    latency_p50_ms: 0,
    cost_usd: 0.1,
  });
  assert.equal(summarizeResults([{ ...result, latency_p50_ms: null }]).latency_p50_ms, null);
});
test("incident context is an immutable copy of the preceding executed decision", () => {
  const trace = new EvaluationTrace(),
    decision = {
      chosenId: "hold",
      motion: "stop",
      meta: { source: "rules" },
      flags: ["pedestrian"],
      state: { car: { speed: 5 } },
      candidates: [],
    };
  trace.event("safety", "Emergency brake", 0.5);
  trace.decision(decision, 1);
  trace.event("collisions", "Collision", 1.2);
  decision.state.car.speed = 99;
  assert.equal(trace.decisions[0].state.car.speed, 5);
  assert.equal(trace.events[0].decision_id, null);
  assert.equal(trace.events[1].decision_id, 1);
  assert.equal(trace.events[1].decision_age_s, 0.2);
  validateEvaluation({ ...run, results: [{ ...result, ...trace.export() }] });
});
test("malformed trace data and links to future decisions are rejected", () => {
  const trace = new EvaluationTrace();
  trace.decision({ motion: "stop", chosenId: "hold", meta: { source: "rules" }, candidates: [] }, 2);
  trace.event("collisions", "Collision", 3);
  const r = { ...result, ...trace.export() };
  assert.throws(() => validateEvaluation({ ...run, results: [{ ...r, events: [{ ...r.events[0], at_s: 1 }] }] }));
  assert.throws(() =>
    validateEvaluation({ ...run, results: [{ ...r, decisions_trace: [{ ...r.decisions_trace[0], flags: "bad" }] }] }),
  );
});
test("event-linked snapshots are retained while unassociated choices remain compact", () => {
  const trace = new EvaluationTrace(),
    decision = {
      chosenId: "hold",
      motion: "stop",
      meta: { source: "rules" },
      candidates: [],
      state: { car: { speed: 5 } },
    };
  trace.decision(decision, 1);
  trace.event("safety", "Emergency brake", 1.1);
  trace.decision(decision, 2);
  trace.decision(decision, 3);
  trace.event("arrived", "Arrived", 3.1);
  assert.equal(trace.decisions[0].state.car.speed, 5);
  assert.equal(trace.decisions[0].context_recorded, true);
  assert.equal(trace.decisions[1].state, undefined);
  assert.equal(trace.decisions[1].candidates, undefined);
  assert.equal(trace.decisions[1].context_recorded, undefined);
  assert.equal(trace.decisions[2].context_recorded, true);
  validateEvaluation({ ...run, results: [{ ...result, ...trace.export() }] });
});
test("a run of the same compact choice is folded into its first record, and events still link to theirs", () => {
  const trace = new EvaluationTrace(),
    make = (id, flags = []) => ({
      chosenId: id,
      motion: "drive",
      meta: { source: "rules" },
      flags,
      candidates: [{ id, eligible: true, law: { vTarget: 8 } }],
      state: { car: { speed: 8 } },
    });
  for (let k = 0; k < 5; k++) trace.decision(make("keep_lane_target", ["intersection"]), 1 + k * 0.25);
  trace.decision(make("keep_lane_target"), 2.5);
  trace.decision(make("stop_at_line", ["intersection"]), 2.75);
  trace.event("hard_brake", "Hard braking", 2.8, { count: 1 });
  trace.decision(make("stop_at_line", ["intersection"]), 3);
  trace.decision(make("stop_at_line", ["intersection"]), 3.25);
  const { decisions_trace: d } = trace.export();
  assert.deepEqual(
    d.map((x) => [x.id, x.chosen_id, x.repeats ?? 1]),
    [
      [1, "keep_lane_target", 5],
      [6, "keep_lane_target", 1],
      [7, "stop_at_line", 1],
      [8, "stop_at_line", 2],
    ],
  );
  assert.deepEqual(d[0], {
    id: 1,
    at_s: 1,
    chosen_id: "keep_lane_target",
    motion: "drive",
    source: "rules",
    flags: ["intersection"],
    repeats: 5,
    until_s: 2,
  });
  assert.deepEqual(d[1], { id: 6, at_s: 2.5, chosen_id: "keep_lane_target", motion: "drive", source: "rules" });
  assert.equal(d[2].context_recorded, true);
  assert.equal(d[2].state.car.speed, 8);
  assert.equal(d[2].candidates[0].target_mps, 8);
  assert.equal(trace.events[0].decision_id, 7);
  validateEvaluation({ ...run, results: [{ ...result, ...trace.export() }] });
  // (a record an event links to is never folded into the one before it, nor the next into it)
  assert.equal(d.filter((x) => x.context_recorded).length, 1);
});
test("v2 exports with full compact records still import; malformed v3 compact records do not", () => {
  const trace = new EvaluationTrace(),
    decision = { chosenId: "hold", motion: "stop", meta: { source: "rules" }, candidates: [], state: {} };
  trace.decision(decision, 1);
  trace.decision({ ...decision, chosenId: "go" }, 2);
  trace.event("arrived", "Arrived", 2.1);
  const v3 = { ...result, ...trace.export() };
  const v2 = {
    ...v3,
    decisions_trace: v3.decisions_trace.map((d) =>
      d.context_recorded ? d : { error: null, flags: [], context_recorded: false, state: null, candidates: null, ...d },
    ),
  };
  assert.equal(validateEvaluation({ ...run, schema: "jev-agent-evaluation-v2", results: [v2] }).results.length, 1);
  assert.equal(validateEvaluation({ ...run, results: [v2] }).results.length, 1);
  assert.throws(
    () => validateEvaluation({ ...run, schema: "jev-agent-evaluation-v2", results: [v3] }),
    /decision trace/,
  );
  const bad = (d0) => ({ ...run, results: [{ ...v3, decisions_trace: [d0, v3.decisions_trace[1]] }] });
  const c = v3.decisions_trace[0];
  for (const d0 of [
    { ...c, repeats: 1, until_s: 1 },
    { ...c, repeats: 3 },
    { ...c, repeats: 2, until_s: 0.5 },
    { ...c, state: {} },
    { ...c, flags: [] },
    { ...c, error: "" },
    { ...v3.decisions_trace[1], id: 1, repeats: 2, until_s: 2 },
  ])
    assert.throws(() => validateEvaluation(bad(d0)), /decision trace/);
});
test("later audited failures remain visible after the coaching incident log is full", () => {
  const trace = new EvaluationTrace(),
    world = {
      t: 1,
      violations: { collisions: 0, red_lights_run: 0, stop_signs_run: 0, failed_to_yield: 0, off_road_s: 0 },
    };
  const score = { hardBrakes: 100, incidents: Array(100).fill({ type: "hard_brake" }) };
  trace.measurements(world, score);
  world.t = 2;
  world.violations.collisions = 1;
  world.violations.off_road_s = 1;
  trace.measurements(world, score);
  trace.measurements(world, score);
  assert.equal(trace.events.filter((e) => e.type === "collisions").length, 1);
  assert.equal(trace.events.find((e) => e.type === "hard_brake").count, 100);
  assert.equal(trace.events.filter((e) => e.type === "off_road").length, 1);
});
test("simultaneous registered violations keep their trace labels and metric slot order", () => {
  const expected = [
    ["collisions", "Collision"],
    ["reversing_conflicts", "Squeezed past or failed to stop for a car backing out of a driveway"],
    ["pothole_hits", "Hit a pothole too fast"],
    ["ball_warnings_ignored", "Drove on past where a ball rolled out, too fast to stop for a child after it"],
    ["wildlife_conflicts", "Drove into or too close to geese crossing the road"],
    ["brake_checks", "Braked hard with a tailgater close behind, with nothing ahead calling for it"],
    ["ice_overspeed", "Crossed black ice too fast, or braked or steered hard on it"],
    ["snowbank_conflicts", "Entered a stretch narrowed by snowbanks while it was an oncoming car's turn"],
    ["pedestrians_splashed", "Splashed a pedestrian from a puddle at the kerb"],
    ["parking_conflicts", "Blocked or went round a car parallel parking ahead"],
    ["closure_entries", "Drove past a ROAD CLOSED barricade onto a closed block"],
    ["officer_violations", "Went on when a police officer directing traffic signalled stop"],
  ];
  const trace = new EvaluationTrace();
  const world = { t: 1, violations: Object.fromEntries(expected.toReversed().map(([key]) => [key, 2])) };
  trace.measurements(world, { hardBrakes: 0 });
  trace.measurements(world, { hardBrakes: 0 });
  assert.deepEqual(
    trace.events.map(({ type, message, at_s, count }) => [type, message, at_s, count]),
    expected.map(([key, message]) => [key, message, 1, 2]),
  );
});
test("trace limits explicitly label missing later context", () => {
  const trace = new EvaluationTrace();
  // (alternating choices, which do not fold together)
  for (let i = 0; i < 602; i++)
    trace.decision({ motion: "stop", chosenId: i % 2 ? "hold" : "wait", meta: { source: "rules" }, candidates: [] }, i);
  trace.event("timeout", "Time limit", 605);
  assert.equal(trace.decisions.length, 600);
  assert.equal(trace.events[0].decision_id, null);
  assert.equal(trace.export().trace_truncated, true);
});
// (the arena keeps history in IndexedDB, scripts/test_arena_storage.mjs; without it, as here in Node,
// it is the localStorage history above)
{
  const store = new Map(),
    history = await openEvaluationHistory({
      storage: { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) },
    });
  assert.equal(history.kind, "localStorage");
  await history.save(run);
  assert.deepEqual(await history.list(), [run]);
  assert.deepEqual(readEvaluations({ getItem: (k) => store.get(k) }), [run]);
  checks++;
  console.log("✓ without IndexedDB the arena's history is this localStorage history");
}
// Lab validation additions
const withResult = (override) => ({ ...run, results: [{ ...result, ...override }] });
const choices = [
  { id: "rain-drive", map: "montreal" },
  { id: "ice-drive", map: "halifax" },
];
const exams = [
  { id: "road-test-1", map: "montreal" },
  { id: "road-test-2", map: "toronto" },
];
const pool = (subset, includeRoadTests = false, selected = []) =>
  arenaDrives(choices, exams, { subset, includeRoadTests, selected: new Set(selected) }).map((c) => c.id);

test("Run a road-tests-only Arena evaluation without running any short challenges", () => {
  assert.deepEqual(pool("road-tests"), ["road-test-1", "road-test-2"]);
  assert.deepEqual(pool("road-tests", true), ["road-test-1", "road-test-2"]);
});
test("Check that city selections honor the optional road-test setting", () => {
  assert.deepEqual(pool("montreal", true), ["rain-drive", "road-test-1"]);
  assert.deepEqual(pool("montreal"), ["rain-drive"]);
});
test("Check that an individual-drive selection can combine road tests and challenges in authored order", () => {
  assert.deepEqual(pool("custom", false, ["road-test-2", "what", "ice-drive"]), ["ice-drive", "road-test-2"]);
  assert.deepEqual(pool("custom", true, []), []);
});
const mixedResults = [
  { ...result, challenge: "rain-drive", map: "montreal" },
  { ...result, challenge: "rain-drive", map: "montreal", brain: "cautious", track: "open", pass: false },
  { ...result, challenge: "ice-drive", map: "halifax", track: "open", stopped: true, pass: false },
  { ...result, challenge: "ice-drive", map: "halifax", simulation_error: "tire error", pass: false },
];
const labels = {
  challenge: (id) => (id === "rain-drive" ? "Rue Sainte-Catherine" : "Over the ice"),
  agent: (id) => (id === "rules" ? "Rule follower" : "Cautious starter"),
};
const filtered = (options) => filterArenaResults(mixedResults, options, labels);
test("Search Arena attempts by multiple accent-insensitive terms across map, challenge and driver", () => {
  assert.deepEqual(filtered({ query: "SAINTÉ  montreal cautious " }), [mixedResults[1]]);
  assert.deepEqual(filtered({ query: "ice follower" }), mixedResults.slice(2));
});
test("Search Arena titles with either straight or typographic punctuation", () => {
  const names = { ...labels, challenge: () => "L’hôtel – detour" };
  assert.deepEqual(filterArenaResults(mixedResults, { query: "l'hotel - detour" }, names), mixedResults);
});
test("Filter Arena rows by track while preserving older guarded results", () => {
  assert.deepEqual(filtered({ track: "guarded" }), [mixedResults[0], mixedResults[3]]);
  assert.deepEqual(filtered({ track: "open" }), mixedResults.slice(1, 3));
  assert.deepEqual(filtered({ track: "open", verdict: "fail", agent: "cautious" }), [mixedResults[1]]);
});
test("Distinguish a simulation error from a driving failure in Arena verdicts and filters", () => {
  assert.deepEqual(mixedResults.map(arenaOutcome), ["pass", "fail", "stopped", "error"]);
  assert.deepEqual(filtered({ verdict: "error" }), [mixedResults[3]]);
});
test("Filter Arena incident timelines by event type without reordering their entries", () => {
  const events = [
    { type: "collision", at_s: 12 },
    { type: "fallback", at_s: 14 },
    { type: "collision", at_s: 18 },
  ];
  assert.deepEqual(timelineTypes(events), ["collision", "fallback"]);
  assert.deepEqual(
    filterTimeline(events, "collision").map((e) => e.at_s),
    [12, 18],
  );
  assert.equal(filterTimeline(events, "").length, 3);
});
test("Reject invalid map-pack versions while reading older named versions", () => {
  for (const pack of ["", -1, 0.5, Infinity, {}])
    assert.throws(() => validateEvaluation(withResult({ pack })), /invalid evaluation result/);
  assert.equal(validateEvaluation(withResult({ pack: "5" })).results[0].pack, "5");
});
test("Reject impossible coaching model versions on imported results", () => {
  for (const model_version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(
      () => validateEvaluation(withResult({ report: { ...result.report, model_version } })),
      /invalid evaluation result/,
    );
});
test("Reject oversized repeat counts that cannot represent an exact count", () => {
  const choice = {
    id: 1,
    at_s: 0,
    chosen_id: "wait",
    motion: "stop",
    source: "rules",
    repeats: Number.MAX_SAFE_INTEGER + 1,
    until_s: 1,
  };
  assert.throws(() => validateEvaluation(withResult({ decisions_trace: [choice] })), /invalid decision trace/);
});
test("Reject nontext errors in event-linked decision records", () => {
  const trace = new EvaluationTrace();
  trace.decision({ chosenId: "wait", motion: "stop" }, 1);
  trace.event("collision", "Collision", 2);
  const stored = trace.export();
  stored.decisions_trace[0].error = {};
  assert.throws(() => validateEvaluation(withResult(stored)), /invalid decision trace/);
});
test("Validate a full incident timeline indexed by stable decision IDs", () => {
  const trace = new EvaluationTrace();
  for (let i = 0; i < 600; i++) {
    trace.decision({ chosenId: "wait", motion: "stop" }, i);
    trace.event("collision", "Collision", i);
  }
  for (let i = 600; i < 1000; i++) trace.event("collision", "Collision", i);
  const stored = trace.export();
  assert.equal(validateEvaluation(withResult(stored)).results[0].events.length, 1000);
  stored.events[0].decision_id = 600;
  assert.throws(() => validateEvaluation(withResult(stored)), /invalid incident timeline/);
});
test("Decline to compare attempts interrupted by a simulation error", () => {
  const bad = { ...result, simulation_error: "simulation halted" };
  assert.deepEqual(compareResult(result, { results: [bad] }, result.brain).reasons, ["simulation error"]);
  assert.deepEqual(compareResult(bad, run, result.brain).reasons, ["simulation error"]);
});
test("Check that absent conditions block comparison even when both exports omit them", () => {
  const noCar = { ...result, car: undefined };
  assert.deepEqual(conditionDifferences(noCar, noCar), ["vehicle"]);
});
test("Check that comparison reports the closest mismatch if several baseline attempts differ", () => {
  const wrongConditions = { ...result, seed: 4, map: "toronto" };
  const nearest = { ...result, mode: "realtime" };
  assert.deepEqual(compareResult(result, { results: [wrongConditions, nearest] }, "rules").reasons, ["decision clock"]);
});
test("Check that lockstep timing exports keep zero latency distinct from unmeasured latency", () => {
  const first = validateEvaluation(withResult({ latency_p50_ms: null })).results[0];
  const second = validateEvaluation(withResult({ latency_p50_ms: 0 })).results[0];
  assert.equal(first.latency_p50_ms, null);
  assert.equal(summarizeResults([first, second]).latency_p50_ms, 0);
});
test("Check that an unknown imported run status becomes imported without changing its timestamp", () => {
  const loaded = validateEvaluation({ ...run, status: "unknown" });
  assert.equal(loaded.status, "imported");
  assert.equal(loaded.created_at, run.created_at);
});
test("Check that an interrupted result remains in the attempt denominator", () => {
  const stopped = { ...result, stopped: true };
  assert.equal(summarizeResults([result, stopped]).pass_rate, 0.5);
});
test("Check that timeline exports clip an extended event message to the import limit", () => {
  const trace = new EvaluationTrace();
  trace.event("warning", "a".repeat(300), 1);
  const saved = validateEvaluation(withResult(trace.export()));
  assert.equal(saved.results[0].events[0].message.length, 240);
});
test("Check that a capped event timeline keeps its previous full decision context intact", () => {
  const trace = new EvaluationTrace();
  trace.decision({ chosenId: "wait", motion: "stop" }, 0);
  for (let i = 0; i < 1000; i++) trace.event("warning", "Warning", i);
  trace.decision({ chosenId: "hold", motion: "stop" }, 1000);
  trace.event("more", "Exceeded limit", 1001);
  const stored = trace.export();
  assert.equal(stored.events.length, 1000);
  assert.equal(stored.decisions_trace[0].context_recorded, true);
  assert.equal(stored.decisions_trace[1].context_recorded, undefined);
  assert.equal(stored.trace_truncated, true);
});
test("Check that previewing a compact trace does not prevent its latest decision from gaining context", () => {
  const trace = new EvaluationTrace();
  trace.decision({ chosenId: "wait", motion: "stop", state: { limit_kmh: 30 } }, 1);
  const before = trace.export();
  assert.equal(before.decisions_trace[0].state, undefined);
  trace.event("warning", "Warning", 2);
  const after = trace.export();
  assert.equal(after.decisions_trace[0].state.limit_kmh, 30);
  assert.equal(after.events[0].decision_id, after.decisions_trace[0].id);
});
test("Check that different fallback reasons remain distinguishable in the compact decision trace", () => {
  const trace = new EvaluationTrace();
  for (const [at, error] of ["timed out", "bad answer"].entries())
    trace.decision({ chosenId: "keep_lane", motion: "drive", meta: { source: "rules_fallback", error } }, at);
  assert.deepEqual(
    trace.export().decisions_trace.map((d) => d.error),
    ["timed out", "bad answer"],
  );
});
test("Check that identical manoeuvres with different hazard warnings do not fold together", () => {
  const trace = new EvaluationTrace();
  trace.decision({ chosenId: "keep_lane", motion: "drive", flags: ["cyclist"] }, 1);
  trace.decision({ chosenId: "keep_lane", motion: "drive", flags: ["pothole"] }, 2);
  assert.deepEqual(
    trace.export().decisions_trace.map((d) => d.flags),
    [["cyclist"], ["pothole"]],
  );
});
test("Check that compact traces preserve who made a decision when the manoeuvre stays the same", () => {
  const trace = new EvaluationTrace();
  for (const [at, source] of ["rules", "model", "rules_fallback"].entries())
    trace.decision({ chosenId: "wait", motion: "stop", meta: { source } }, at);
  assert.deepEqual(
    trace.export().decisions_trace.map((d) => d.source),
    ["rules", "model", "rules_fallback"],
  );
});
test("Check that an incident before the first decision has no invented age or decision ID", () => {
  const trace = new EvaluationTrace();
  trace.event("collision", "Collision", 0.01);
  const event = trace.export().events[0];
  assert.deepEqual([event.decision_id, event.decision_age_s], [null, null]);
});
test("Check that consecutive measurements report only newly observed hard braking", () => {
  const trace = new EvaluationTrace();
  const world = { t: 1, violations: {} };
  trace.measurements(world, { hardBrakes: 2 });
  trace.measurements(world, { hardBrakes: 2 });
  trace.measurements(world, { hardBrakes: 3 });
  assert.deepEqual(
    trace.events.map(({ type, count }) => [type, count]),
    [
      ["hard_brake", 2],
      ["hard_brake", 1],
    ],
  );
});
test("Check that the off-road threshold records exactly one evaluation event", () => {
  const trace = new EvaluationTrace();
  for (const off_road_s of [0.9, 1, 1.1])
    trace.measurements({ t: off_road_s, violations: { off_road_s } }, { hardBrakes: 0 });
  assert.deepEqual(
    trace.events.map(({ type, at_s }) => [type, at_s]),
    [["off_road", 1]],
  );
});
// End lab validation additions

console.log(`${checks} arena history checks passed`);
