// The arena helpers added in the second-thousand batch (lab-arena): table facets, head-to-head and
// failure summaries, evaluation plans, setting an evaluation up again, totals, the attempt summary and
// the baseline CSV columns. Pure functions of saved results, checked without a server or a DOM.
// node --experimental-default-type=module scripts/test_k2_lab-arena_arena.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  SUMMARY_CSV_HEADERS,
  agentsOnDrive,
  baselineChanges,
  baselineChangesText,
  filterDecisions,
  flaggedByCheck,
  runDescription,
  sharedDrives,
  summaryCsvRows,
  agentTallies,
  arenaCsv,
  attemptSummary,
  baselineCsvColumns,
  evaluationPlan,
  evaluationPlanText,
  failureBreakdown,
  failureBreakdownText,
  filterArenaFacets,
  headToHead,
  headToHeadText,
  passSplit,
  readArenaFacets,
  readArenaPrefs,
  resultMaps,
  runSetup,
  splitDrives,
  tableTotals,
  timelineTypeCounts,
  writeArenaFacets,
  writeArenaPrefs,
} from "../static/js/lab/arena-view.js";
import { incidentCount } from "../static/js/lab/history.js";
import { arenaRetryPlan, makeArenaPlan } from "../static/js/lab/arena-plan.js";

const attempt = (brain, challenge, pass, extra = {}) => ({
  brain,
  challenge,
  pass,
  map: "toronto",
  failures: pass ? [] : ["collision"],
  collisions: pass ? 0 : 1,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  hard_brakes: 1,
  time_s: 30,
  mode: "lockstep",
  ...extra,
});

const run = {
  results: [
    attempt("rules", "four-way-stop", true),
    attempt("cautious", "four-way-stop", false),
    attempt("rules", "right-on-red", true, { map: "calgary" }),
    attempt("cautious", "right-on-red", true, { map: "calgary" }),
    attempt("rules", "flagger", false, { map: "ottawa", failures: ["red light", "collision"], red_lights: 1 }),
    attempt("cautious", "flagger", false, { map: "ottawa", stopped: true, failures: [] }),
  ],
};

test("Split verdicts are drives where one agent passed and another, not stopped, did not", () => {
  assert.deepEqual([...splitDrives(run.results)], ["four-way-stop|guarded"]);
  const facet = filterArenaFacets(run.results, { split: true });
  assert.deepEqual(
    facet.map((r) => `${r.brain}:${r.challenge}`),
    ["rules:four-way-stop", "cautious:four-way-stop"],
  );
  // the same drive on another track is a separate drive
  const tracks = [attempt("rules", "a", true), attempt("jev", "a", false, { track: "open" })];
  assert.equal(splitDrives(tracks).size, 0);
});

test("The map, failure and changed facets narrow the table and round-trip through the address", () => {
  assert.deepEqual(resultMaps(run.results), ["toronto", "calgary", "ottawa"]);
  assert.equal(filterArenaFacets(run.results, { map: "calgary" }).length, 2);
  // a stopped attempt carries no failure verdict
  assert.deepEqual(
    filterArenaFacets(run.results, { failure: "collision" }).map((r) => `${r.brain}:${r.challenge}`),
    ["cautious:four-way-stop", "rules:flagger"],
  );
  const changed = new Set([run.results[2]]);
  assert.deepEqual(filterArenaFacets(run.results, { changed }), [run.results[2]]);
  const params = new URLSearchParams("q=x");
  writeArenaFacets(params, { map: "calgary", failure: "red light", split: true, changed: false });
  assert.equal(params.toString(), "q=x&map=calgary&failure=red+light&split=1");
  assert.deepEqual(readArenaFacets(params), { map: "calgary", failure: "red light", split: true, changed: false });
  writeArenaFacets(params, { map: "", failure: "", split: false, changed: false });
  assert.equal(params.toString(), "q=x");
  assert.equal(readArenaFacets(new URLSearchParams(`map=${"m".repeat(300)}&split=yes`)).map.length, 100);
  assert.equal(readArenaFacets(new URLSearchParams("split=yes")).split, false);
});

test("Failure breakdowns count each attempt once per failure, most frequent first", () => {
  assert.deepEqual(failureBreakdown(run.results), [
    ["collision", 2],
    ["red light", 1],
  ]);
  assert.equal(failureBreakdownText(run.results), "collision ×2 · red light");
  assert.equal(failureBreakdownText([attempt("rules", "a", true)]), "");
  assert.deepEqual(failureBreakdown([attempt("r", "a", false, { failures: ["collision", "collision"] })]), [
    ["collision", 1],
  ]);
});

test("Head to head counts the drives both agents finished", () => {
  assert.deepEqual(headToHead(run.results, "rules", "cautious"), { shared: 2, won: 1, lost: 0 });
  assert.deepEqual(headToHead(run.results, "cautious", "rules"), { shared: 2, won: 0, lost: 1 });
  const label = (id) => ({ rules: "Rules", cautious: "Cautious" })[id];
  assert.deepEqual(headToHeadText(run.results, "rules", ["rules", "cautious"], label), [
    "vs Cautious: passed 1 it failed, failed 0 it passed",
  ]);
  const same = [attempt("rules", "a", true), attempt("cautious", "a", true)];
  assert.deepEqual(headToHeadText(same, "rules", ["rules", "cautious"], label), ["vs Cautious: same verdict on all 1"]);
  assert.deepEqual(headToHeadText(same, "rules", ["rules", "jev"], label), []);
});

test("Pass splits keep challenges and road tests apart", () => {
  const rows = [attempt("rules", "a", true), attempt("rules", "test", false), attempt("rules", "test2", true)];
  assert.deepEqual(
    passSplit(rows, (id) => id.startsWith("test")),
    { challenges: { passed: 1, total: 1 }, roadTests: { passed: 1, total: 2 } },
  );
});

test("The evaluation plan multiplies drives by agents and counts the attempts that call a model", () => {
  const plan = evaluationPlan(12, ["rules", "llm:x", "jev"], (id) => id !== "rules");
  assert.deepEqual(plan, { drives: 12, agents: 3, attempts: 36, paid: 24 });
  assert.equal(
    evaluationPlanText(plan),
    "12 drives × 3 agents = 36 attempts · 24 attempts call a model and use your API budget",
  );
  assert.equal(evaluationPlanText(evaluationPlan(1, ["rules"])), "1 drive × 1 agent = 1 attempt · no model calls");
  assert.equal(evaluationPlanText(evaluationPlan(4, [])), "Select at least one agent.");
  assert.equal(evaluationPlanText(evaluationPlan(0, ["rules"])), "Choose at least one drive.");
});

test("A saved evaluation sets up again with its agents, clock, track and drives in run order", () => {
  assert.deepEqual(runSetup(run), {
    agents: ["rules", "cautious"],
    mode: "lockstep",
    track: "guarded",
    drives: ["four-way-stop", "right-on-red", "flagger"],
  });
  const open = { results: [attempt("jev", "a", true, { track: "open", mode: "realtime" })] };
  assert.deepEqual([runSetup(open).mode, runSetup(open).track], ["realtime", "open"]);
  assert.deepEqual(runSetup(null), { agents: [], mode: "lockstep", track: "guarded", drives: [] });
  assert.deepEqual(arenaRetryPlan(run, "failed").attempts, [
    ["four-way-stop", "cautious"],
    ["flagger", "rules"],
  ]);
  assert.equal(arenaRetryPlan({ results: [attempt("r", "a", true)] }, "failed"), null);
});

test("Remembered arena choices keep the subset and individually chosen drives", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  writeArenaPrefs({ agents: ["rules"], mode: "lockstep", subset: "custom", drives: ["flagger", 7] }, storage);
  const prefs = readArenaPrefs(storage);
  assert.deepEqual([prefs.subset, prefs.drives], ["custom", ["flagger"]]);
  writeArenaPrefs({ agents: [] }, storage);
  assert.deepEqual([readArenaPrefs(storage).subset, readArenaPrefs(storage).drives], ["", []]);
});

test("Tallies, totals, event counts and the attempt summary describe what was run", () => {
  const label = (id) => id.toUpperCase();
  assert.equal(agentTallies(run.results, label), "RULES 2/3 · CAUTIOUS 1/3");
  const totals = tableTotals(run.results, incidentCount);
  assert.deepEqual(
    [totals.attempts, totals.passed, totals.finished, totals.incidents, totals.hard_brakes, totals.mean_time_s],
    [6, 3, 5, 4, 6, 30],
  );
  assert.equal(tableTotals([], incidentCount).mean_time_s, null);
  assert.deepEqual(timelineTypeCounts([{ type: "red_light" }, { type: "collision" }, { type: "red_light" }]), [
    ["collision", 1],
    ["red_light", 2],
  ]);
  const text = attemptSummary(
    {
      ...run.results[4],
      seed: 22042,
      weather: "dry",
      time: "afternoon",
      car: "sedan",
      version: 2,
      pack: "6",
      engine_version: "drive-lab-4",
    },
    { agent: label, challenge: (id) => `«${id}»` },
  );
  assert.equal(
    text,
    [
      "RULES on «flagger» (rules / flagger)",
      "Outcome: fail: red light, collision",
      "Time: 30 s · incidents: 2 · hard brakes: 1",
      "Conditions: ottawa · seed 22042 · dry · afternoon · sedan",
      "Clock: lockstep · track: guarded",
      "Versions: challenge v2 · map pack 6 · engine drive-lab-4",
    ].join("\n"),
  );
  assert.match(attemptSummary({ brain: "r", challenge: "c", stopped: true }), /Outcome: stopped/);
});

test("With a baseline, the CSV ends with the matched attempt's outcome and deltas", () => {
  const before = new Map([[run.results[0], { ...run.results[0], pass: false, time_s: 32.5, collisions: 2 }]]);
  const extra = baselineCsvColumns((r) => before.get(r), incidentCount);
  const csv = arenaCsv(run.results.slice(0, 2), [["Agent", (r) => r.brain]], extra);
  assert.deepEqual(csv.headers.slice(-5), [
    "Failures",
    "Baseline outcome",
    "Baseline time s",
    "Time delta s",
    "Incident delta",
  ]);
  assert.deepEqual(csv.rows[0].slice(-4), ["fail", 32.5, -2.5, -2]);
  assert.deepEqual(csv.rows[1].slice(-4), [null, null, null, null]);
});

test("The arena page has the new controls and the table a footer", () => {
  const page = readFileSync(new URL("../static/arena.html", import.meta.url), "utf8");
  for (const id of [
    "arena-plan",
    "arena-repeat",
    "arena-rerun-failed",
    "arena-filter-map",
    "arena-filter-failure",
    "arena-filter-split",
    "arena-filter-changed",
    "arena-copy-view",
    "arena-totals",
  ])
    assert.ok(page.includes(`id="${id}"`), id);
});

test("The summary export has one row per agent with its passes, incidents and failures", () => {
  const rows = summaryCsvRows(run.results, (id) => id.toUpperCase(), incidentCount);
  assert.equal(SUMMARY_CSV_HEADERS.length, rows[0].length);
  assert.deepEqual(rows[0], ["RULES", "rules", 3, 2, 0.667, 2, 3, 30, 0, "collision · red light"]);
  assert.deepEqual(rows[1].slice(0, 6), ["CAUTIOUS", "cautious", 3, 1, 0.333, 2]);
});

test("The run description names when, who, how many drives, the clock and the track", () => {
  const text = runDescription({ ...run, created_at: "2026-11-28T10:00:00Z", status: "stopped" }, (id) => `«${id}»`);
  assert.match(
    text,
    /^Evaluated .+ · 2 agents \(«rules», «cautious»\) · 3 drives · lockstep clock · guarded track · stopped$/,
  );
  assert.equal(runDescription({ results: [] }), "");
});

test("Open-track flags by check and the decision filter pick out what to inspect", () => {
  assert.deepEqual(flaggedByCheck({ flagged_by_check: { red_light: 1, stop_sign: 3, zero: 0 } }), [
    ["stop_sign", 3],
    ["red_light", 1],
  ]);
  assert.deepEqual(flaggedByCheck({}), []);
  const trace = [
    { id: 1, source: "model", chosen_id: "a", candidates: [{ id: "a", eligible: true, reject: "red_light" }] },
    { id: 2, source: "rules_fallback", error: "timeout", chosen_id: "b" },
    { id: 3, source: "model", chosen_id: "c", candidates: [{ id: "c", eligible: true }] },
  ];
  assert.deepEqual(
    filterDecisions(trace, "fallback").map((d) => d.id),
    [2],
  );
  assert.deepEqual(
    filterDecisions(trace, "flagged").map((d) => d.id),
    [1],
  );
  assert.equal(filterDecisions(trace, "").length, 3);
});

test("Against a baseline, outcomes are counted as now passing, now failing or unchanged", () => {
  const pass = { pass: true },
    fail = { pass: false };
  const changes = baselineChanges([
    { r: pass, before: fail },
    { r: fail, before: pass },
    { r: pass, before: pass },
    { r: pass, before: null },
    { r: { pass: false, stopped: true }, before: pass },
  ]);
  assert.deepEqual(changes, { improved: 1, regressed: 1, same: 1 });
  assert.equal(baselineChangesText(changes), "1 now passes, 1 now fails, 1 unchanged.");
  assert.equal(baselineChangesText({ improved: 2, regressed: 0, same: 0 }), "2 now pass, 0 now fail, 0 unchanged.");
  assert.equal(baselineChangesText({ improved: 0, regressed: 0, same: 0 }), "");
  assert.equal(sharedDrives(run, { results: [attempt("x", "flagger", true), attempt("y", "other", true)] }), 1);
  assert.equal(sharedDrives(run, null), 0);
});

test("Resume takes exactly the unfinished pairs from a saved schedule", () => {
  const stopped = {
    results: [
      attempt("rules", "a", true),
      attempt("cautious", "a", true),
      attempt("rules", "b", false),
      attempt("cautious", "b", false, { stopped: true }),
    ],
  };
  assert.deepEqual(arenaRetryPlan(stopped, "unfinished").attempts, [["b", "cautious"]]);
  const plan = makeArenaPlan(["a", "b", "c"], ["rules", "cautious"], "lockstep", "guarded");
  assert.deepEqual(arenaRetryPlan({ ...stopped, plan }, "unfinished").attempts, [
    ["b", "cautious"],
    ["c", "rules"],
    ["c", "cautious"],
  ]);
  assert.deepEqual(arenaRetryPlan({ ...stopped, plan }, "all"), plan);
  assert.equal(arenaRetryPlan({ results: [] }, "unfinished"), null);
  assert.equal(
    arenaRetryPlan({ results: [attempt("rules", "a", true), attempt("rules", "b", true, { mode: "realtime" })] }),
    null,
  );
  assert.match(runDescription({ ...stopped, plan, status: "stopped" }), /3\/6 attempts finished/);
});

test("Your drives list how the agents shown did on the same drive", () => {
  assert.equal(
    agentsOnDrive(run.results, "four-way-stop", (id) => id),
    "rules passed · cautious failed",
  );
  assert.equal(
    agentsOnDrive(run.results, "flagger", (id) => id),
    "rules failed",
  );
  assert.equal(agentsOnDrive(run.results, "nowhere"), "");
});
