// The arena page's readings added in the third-thousand batch (lab/arena-insights.js) and how the
// page is wired to them: outcome counts, the drives-by-agents matrix, hidden columns, the Markdown
// table, attempt links, decision tallies, the baseline diff, first divergence, estimates, setup
// links and the sample. Pure functions of saved results, checked without a server or a DOM.
// node --experimental-default-type=module scripts/test_k3_arena-replay_view.mjs
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import {
  ARENA_COLUMNS_KEY,
  ARENA_SETUP_KEYS,
  agentExtremes,
  arenaMarkdown,
  attemptDiff,
  attemptParam,
  choiceHistogram,
  choiceText,
  comparableAttempts,
  costPerPass,
  decisionsCsv,
  driveDifficulty,
  estimatePlanSeconds,
  eventsCsv,
  failureHelp,
  failuresHelp,
  findAttempt,
  finishNotice,
  firstDivergence,
  matchDrives,
  needsPaidConfirmation,
  outcomeCounts,
  readArenaSetup,
  readHiddenColumns,
  resultMatrix,
  sampleDrives,
  simRate,
  sourceCounts,
  tableTotalsExtra,
  tallyText,
  timelineMarks,
  writeArenaSetup,
  writeHiddenColumns,
} from "../static/js/lab/arena-insights.js";
import { makeArenaPlan } from "../static/js/lab/arena-plan.js";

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
  off_road_s: 0,
  hard_brakes: 1,
  decisions: 40,
  time_s: 30,
  cost_usd: 0,
  mode: "lockstep",
  ...extra,
});
const results = [
  attempt("rules", "door-zone", true),
  attempt("cautious", "door-zone", false),
  attempt("rules", "four-way-stop", true),
  attempt("cautious", "four-way-stop", true, { stopped: true, pass: false }),
  attempt("rules", "school-bus", false, { simulation_error: "boom", failures: ["simulation error"] }),
];
const storage = () => {
  const values = new Map();
  return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), values };
};

test("The notification of a finished evaluation says how it ended and what passed", () => {
  const plan = { attempts: [["a"], ["b"], ["c"]] };
  const results = [{ pass: true }, { pass: false }];
  assert.deepEqual(finishNotice({ status: "complete", plan: { attempts: plan.attempts.slice(1) }, results }), {
    title: "Evaluation complete",
    body: "1/2 passes",
  });
  assert.deepEqual(finishNotice({ status: "stopped", plan, results }), {
    title: "Evaluation stopped",
    body: "1/2 passes · 2 of 3 attempts driven",
  });
  assert.equal(finishNotice({ status: "error", plan, results: [] }).title, "Evaluation failed");
});

test("outcome counts tell passes, failures, stopped attempts and simulation errors apart", () => {
  assert.deepEqual(outcomeCounts(results), { pass: 2, fail: 1, stopped: 1, error: 1 });
  assert.deepEqual(outcomeCounts([]), { pass: 0, fail: 0, stopped: 0, error: 0 });
});

test("the matrix has a row per drive and track, a cell per agent, and marks split verdicts", () => {
  const matrix = resultMatrix([...results, attempt("rules", "door-zone", true, { track: "open" })]);
  assert.deepEqual(matrix.agents, ["rules", "cautious"]);
  assert.deepEqual(
    matrix.rows.map((row) => [row.challenge, row.track, row.split, row.cells.map((r) => (r ? r.pass : null))]),
    [
      ["door-zone", "guarded", true, [true, false]],
      ["four-way-stop", "guarded", false, [true, false]],
      ["school-bus", "guarded", false, [false, null]],
      ["door-zone", "open", false, [true, null]],
    ],
  );
});

test("hidden columns are remembered, never the first, and bad stored values are ignored", () => {
  const store = storage();
  assert.equal(writeHiddenColumns(new Set([4, 2]), store), true);
  assert.equal(store.values.get(ARENA_COLUMNS_KEY), "[2,4]");
  assert.deepEqual([...readHiddenColumns(11, store)], [2, 4]);
  store.setItem(ARENA_COLUMNS_KEY, '[0, 3, 99, -1, 2.5, "4"]');
  assert.deepEqual([...readHiddenColumns(11, store)], [3]);
  store.setItem(ARENA_COLUMNS_KEY, "{not json");
  assert.equal(readHiddenColumns(11, store).size, 0);
  assert.equal(
    writeHiddenColumns(new Set([1]), {
      setItem() {
        throw new Error("full");
      },
    }),
    false,
  );
});

test("the Markdown table escapes pipes and line breaks and shows a dash for a missing value", () => {
  assert.equal(
    arenaMarkdown(
      ["Agent", "Outcome"],
      [
        ["Rules", "pass"],
        ["a|b", "red light\n collision"],
        ["x", null],
      ],
    ),
    "| Agent | Outcome |\n| --- | --- |\n| Rules | pass |\n| a\\|b | red light collision |\n| x | — |\n",
  );
});

test("an attempt link names the agent, drive and track and finds the attempt again", () => {
  const open = attempt("my agent~1", "door-zone", true, { track: "open" });
  const all = [...results, open];
  assert.equal(attemptParam(results[1]), "cautious~door-zone~guarded");
  assert.equal(findAttempt(all, attemptParam(open)) === open, true);
  assert.equal(findAttempt(all, attemptParam(results[1])) === results[1], true);
  for (const bad of ["", "rules~door-zone", "rules~nowhere~guarded", "%E0%A4%A~door-zone~guarded", null])
    assert.equal(findAttempt(all, bad), null);
});

const trace = [
  { id: 1, at_s: 0, until_s: 1.8, repeats: 10, chosen_id: "keep_lane_target", motion: "drive", source: "rules" },
  { id: 11, at_s: 2, chosen_id: null, motion: "hold", source: "local", flags: ["a", "b"], error: "late" },
  { id: 12, at_s: 2.2, until_s: 3, repeats: 5, chosen_id: "nudge_left", motion: "drive", source: "rules" },
];

test("a trace is tallied by choice and by who answered, counting folded repeats", () => {
  assert.deepEqual(
    choiceHistogram(trace).map(({ key, count }) => [key, count]),
    [
      ["keep_lane_target", 10],
      ["nudge_left", 5],
      ["hold", 1],
    ],
  );
  assert.deepEqual(
    sourceCounts(trace).map(({ key, count }) => [key, count]),
    [
      ["rules", 15],
      ["local", 1],
    ],
  );
  assert.equal(tallyText(choiceHistogram(trace), 2), "keep lane target 63% (10) · nudge left 31% (5) · 1 more");
  assert.equal(tallyText([]), "");
});

test("the decisions and events CSV rows keep every decision and event in order", () => {
  const decisions = decisionsCsv(trace);
  assert.equal(decisions.headers.length, 9);
  assert.deepEqual(decisions.rows[1], [11, 2, null, 1, "local", "hold", null, "a; b", "late"]);
  assert.deepEqual(decisions.rows[0].slice(0, 4), [1, 0, 1.8, 10]);
  const events = eventsCsv([
    { at_s: 4, type: "hard_brake", message: "Hard brake", count: 2, decision_id: 12, decision_age_s: 0.4 },
    { at_s: 9, type: "collision", message: "Collision" },
  ]);
  assert.deepEqual(events.rows, [
    [4, "hard_brake", "Hard brake", 2, 12, 0.4],
    [9, "collision", "Collision", 1, null, null],
  ]);
});

test("timeline marks sit at each event's share of the drive and stay inside the strip", () => {
  const marks = timelineMarks(
    [
      { at_s: 5, type: "hard_brake", message: "Hard brake", count: 2 },
      { at_s: 40, type: "collision", message: "Collision" },
    ],
    20,
  );
  assert.deepEqual(
    marks.map((mark) => [mark.index, mark.left, mark.label]),
    [
      [0, 12.5, "5 s · Hard brake ×2"],
      [1, 100, "40 s · Collision"],
    ],
  );
  assert.deepEqual(timelineMarks([], 20), []);
  assert.equal(timelineMarks([{ at_s: 0, type: "x", message: "m" }], 0)[0].left, 0);
});

test("an attempt beside its baseline lists each measurement, the change, and failures that came or went", () => {
  const before = attempt("rules", "door-zone", false, {
    time_s: 41.5,
    hard_brakes: 3,
    failures: ["collision", "timeout"],
  });
  const now = attempt("rules", "door-zone", false, { time_s: 30, hard_brakes: 3, failures: ["red light", "timeout"] });
  const diff = attemptDiff(now, before);
  assert.deepEqual(diff.outcome, { before: "fail", after: "fail" });
  assert.deepEqual(diff.added, ["red light"]);
  assert.deepEqual(diff.removed, ["collision"]);
  assert.equal(diff.rows.find((row) => row.label === "Time").delta, -11.5);
  assert.equal(diff.rows.find((row) => row.label === "Hard brakes").delta, 0);
  assert.equal(diff.changed, 1);
  // (a field one side lacks is left out, not shown as a change from nothing)
  assert.equal(
    diff.rows.some((row) => row.label === "Flagged choices"),
    false,
  );
});

test("first divergence is the first time two traces have different choices in force", () => {
  const other = [
    { at_s: 0, until_s: 2.4, repeats: 13, chosen_id: "keep_lane_target", motion: "drive" },
    { at_s: 2.6, chosen_id: "nudge_left", motion: "drive" },
  ];
  const split = firstDivergence(trace, other);
  assert.equal(split.at_s, 2);
  assert.equal(choiceText(split.mine), "no manoeuvre (hold)");
  assert.equal(choiceText(split.theirs), "keep lane target (drive)");
  assert.equal(firstDivergence(trace, trace), null);
  assert.equal(firstDivergence(trace, []), null);
  assert.equal(firstDivergence(undefined, other), null);
});

test("an agent's cost per pass and its extremes come from its own attempts", () => {
  const rows = [
    attempt("llm", "a", true, { cost_usd: 0.03, time_s: 20 }),
    attempt("llm", "b", true, { cost_usd: 0.05, time_s: 55 }),
    attempt("llm", "c", false, { cost_usd: 0.04, collisions: 3 }),
  ];
  assert.equal(Number(costPerPass(rows).toFixed(4)), 0.06);
  assert.equal(costPerPass(results), null);
  assert.equal(costPerPass([rows[2]]), null);
  const extremes = agentExtremes(rows, (r) => r.collisions);
  assert.equal(extremes.slowest.challenge, "b");
  assert.equal(extremes.most.challenge, "c");
  assert.equal(agentExtremes([rows[0]], (r) => r.collisions).most, null);
});

test("drive difficulty names the drives no agent passed and those every agent passed", () => {
  const difficulty = driveDifficulty(results);
  assert.deepEqual(difficulty, { drives: 3, none: ["school-bus"], all: ["four-way-stop"] });
});

test("the time estimate uses the latest saved wall time of each planned attempt on the same clock", () => {
  const saved = [
    { created_at: "2026-10-02T10:00:00.000Z", results: [attempt("rules", "a", true, { wall_ms: 2000 })] },
    {
      created_at: "2026-10-01T10:00:00.000Z",
      results: [
        attempt("rules", "a", true, { wall_ms: 9000 }),
        attempt("rules", "b", true, { wall_ms: 4000 }),
        attempt("rules", "c", true, { wall_ms: 99000, mode: "realtime" }),
      ],
    },
  ];
  const plan = makeArenaPlan(["a", "b", "c"], ["rules"], "lockstep", "guarded");
  assert.deepEqual(estimatePlanSeconds(plan, saved), { seconds: 9, known: 2, total: 3 });
  assert.equal(estimatePlanSeconds(makeArenaPlan(["z"], ["rules"], "lockstep", "guarded"), saved), null);
  assert.deepEqual(simRate({ wall_ms: 2000, time_s: 30 }), { wall_s: 2, rate: 15 });
  assert.equal(simRate({ time_s: 30 }), null);
});

test("the drive search matches every word against title, ID, map, place, hazard and conditions", () => {
  const drives = [
    { id: "door-zone", title: "Door zone", map: "kitsilano", hazard: "door", weather: "dry", time: "afternoon" },
    { id: "rue-etroite", title: "Rue étroite", map: "montreal", hazard: "narrow", weather: "snow", time: "night" },
  ];
  const place = (drive) => (drive.map === "montreal" ? "Montréal" : "Vancouver");
  const ids = (query) => matchDrives(drives, query, place).map((drive) => drive.id);
  assert.deepEqual(ids("  "), ["door-zone", "rue-etroite"]);
  assert.deepEqual(ids("ETROITE snow"), ["rue-etroite"]);
  assert.deepEqual(ids("montreal"), ["rue-etroite"]);
  assert.deepEqual(ids("vancouver door"), ["door-zone"]);
  assert.deepEqual(ids("door snow"), []);
});

test("a setup link round-trips agents, clock, track and drives and tolerates a damaged one", () => {
  const params = writeArenaSetup(new URLSearchParams("q=door"), {
    agents: ["rules", "cautious"],
    mode: "realtime",
    track: "open",
    drives: ["door-zone", "four-way-stop"],
  });
  assert.equal(params.get("q"), "door");
  assert.equal(
    ARENA_SETUP_KEYS.every((key) => params.has(key)),
    true,
  );
  assert.deepEqual(readArenaSetup(new URLSearchParams(params.toString())), {
    agents: ["rules", "cautious"],
    drives: ["door-zone", "four-way-stop"],
    mode: "realtime",
    track: "open",
  });
  assert.equal(readArenaSetup(new URLSearchParams("setup_agents=rules")), null);
  assert.equal(readArenaSetup(new URLSearchParams("setup_agents=,&setup_drives=a")), null);
  const odd = readArenaSetup(new URLSearchParams("setup_agents=rules,rules, ,x&setup_drives=a&setup_clock=fast"));
  assert.deepEqual(odd, { agents: ["rules", "x"], drives: ["a"], mode: "lockstep", track: "guarded" });
});

test("a paid evaluation needs confirming from twenty paid attempts", () => {
  assert.equal(needsPaidConfirmation(19), false);
  assert.equal(needsPaidConfirmation(20), true);
  assert.equal(needsPaidConfirmation(Number.NaN), false);
  assert.equal(needsPaidConfirmation(3, 3), true);
});

test("a failure's tooltip says what it means, with a general line for one it does not know", () => {
  assert.match(failureHelp("red light"), /stop line on red/);
  assert.match(failureHelp("something new"), /road-rule audit/);
  assert.equal(failuresHelp(["timeout", "collision"]).split("\n").length, 2);
  assert.equal(failuresHelp(undefined), "");
});

test("a sample is the same for the same seed, keeps the list's order and never exceeds the list", () => {
  const ids = Array.from({ length: 30 }, (_, i) => `drive-${String(i).padStart(2, "0")}`);
  const first = sampleDrives(ids, 10, 7);
  assert.deepEqual(first, sampleDrives(ids, 10, 7));
  assert.equal(first.length, 10);
  assert.deepEqual(first, [...first].sort());
  assert.notDeepEqual(first, sampleDrives(ids, 10, 8));
  assert.deepEqual(sampleDrives(ids.slice(0, 3), 10, 1), ids.slice(0, 3));
  assert.deepEqual(sampleDrives(ids, 0, 1), []);
});

test("the totals row adds flagged choices only where the track reports them, and a mean score", () => {
  const rows = [attempt("a", "x", true, { flagged_choices: 2 }), attempt("a", "y", true, { flagged_choices: 3 })];
  assert.deepEqual(
    tableTotalsExtra(rows, (r) => (r.challenge === "x" ? 80 : 90)),
    { flagged: 5, mean_score: 85 },
  );
  assert.deepEqual(
    tableTotalsExtra(results, () => null),
    { flagged: null, mean_score: null },
  );
});

test("comparable attempts are those the baseline holds for the same agent, drive, clock and track", () => {
  const baseline = { results: [...results, attempt("rules", "merge", true, { track: "open" })] };
  const plan = makeArenaPlan(["door-zone", "four-way-stop", "merge"], ["rules", "cautious"], "lockstep", "guarded");
  // (the stopped cautious attempt and the open-track merge do not count)
  assert.equal(comparableAttempts(plan, baseline), 3);
  assert.equal(comparableAttempts(plan, null), 0);
  assert.equal(comparableAttempts({ ...plan, mode: "realtime" }, baseline), 0);
});

test("the arena page has each new control, and arena.js wires it", () => {
  const html = readFileSync(new URL("../static/arena.html", import.meta.url), "utf8");
  const page = readFileSync(new URL("../static/js/lab/arena.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../static/css/arena.css", import.meta.url), "utf8");
  for (const id of [
    "arena-drive-filter",
    "arena-custom-shown",
    "arena-sample",
    "arena-estimate",
    "arena-copy-setup",
    "arena-delete-all",
    "arena-export-gz",
    "arena-export-all",
    "arena-usage",
    "arena-persist",
    "arena-rename-form",
    "arena-suggest-baseline",
    "arena-merge",
    "arena-stale",
    "arena-difficulty",
    "arena-trend",
    "arena-copy-markdown",
    "arena-export-shown",
    "arena-reset-sort",
    "arena-matrix-toggle",
    "arena-column-choices",
    "arena-outcome-chips",
    "arena-matrix-wrap",
  ]) {
    assert.equal(html.includes(`id="${id}"`), true, `arena.html has #${id}`);
    assert.equal(page.includes(`#${id}`), true, `arena.js uses #${id}`);
  }
  assert.match(html, /id="arena-import"[^>]*\bmultiple\b/);
  for (const index of [1, 5, 10]) assert.equal(css.includes(`table.hide-col-${index} `), true);
  assert.match(css, /@media print/);
  // (run, attempt and matrix are kept in the address, and a setup link is applied once)
  for (const text of [
    'searchParams.set("run"',
    'searchParams.set("attempt"',
    'searchParams.set("matrix"',
    "applyLinkedSetup()",
    "onProgress:",
    "usageWarning(usage)",
    "importRun(event.target.files)",
    "importRun(files)",
    "· took ${durationText(",
    "needsPaidConfirmation(",
  ])
    assert.equal(page.includes(text), true, text);
});
