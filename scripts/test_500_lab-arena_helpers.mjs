// The drive lab, arena, leaderboard and demo helpers added in the 500-improvement batch (worker 06):
// pure functions of saved results, filters and the committed data, checked without a server or a DOM.
// node --experimental-default-type=module scripts/test_500_lab-arena_helpers.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  ARENA_CSV_EXTRA,
  ARENA_PREFS_KEY,
  arenaCsv,
  durationText,
  evaluationEta,
  medianPassTime,
  neighbourAttempt,
  readArenaPrefs,
  readArenaView,
  sortArenaRows,
  subsetLabel,
  writeArenaPrefs,
  writeArenaView,
} from "../static/js/lab/arena-view.js";
import {
  HISTORY_CSV_HEADERS,
  comparisonHeadline,
  driveKind,
  filterHistory,
  historyCsvRows,
  sortHistory,
} from "../static/js/lab/drive-history.js";
import { instructionDistance } from "../static/js/lab/examiner.js";
import { incidentCount } from "../static/js/lab/history.js";
import {
  LIBRARY_FILTERS_KEY,
  placesText,
  readLibraryFilters,
  surpriseChallenge,
  writeLibraryFilters,
} from "../static/js/lab/practice.js";
import { checkResults, modelFailures } from "../static/js/lab/results.js";
import { EvaluationTrace, MAX_TRACE_DECISIONS, compactDecision } from "../static/js/lab/trace.js";
import { csvText } from "../static/js/ui/export.js";
import { publishedReplayFor, publishedReplayOf, replaySelection } from "../static/js/ui/published-replay.js";

const memory = () => {
  const store = new Map();
  return {
    store,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
};

test("Arena filters and sort round-trip through the page address and reject unknown values", () => {
  const params = new URLSearchParams();
  writeArenaView(params, { query: "flagger", agent: "rules", verdict: "fail", track: "open", sort: 4, direction: -1 });
  assert.equal(params.toString(), "q=flagger&agent=rules&outcome=fail&track=open&sort=4&dir=desc");
  const view = readArenaView(params, 11);
  assert.deepEqual(
    [view.query, view.agent, view.verdict, view.track, view.sort, view.direction],
    ["flagger", "rules", "fail", "open", 4, -1],
  );
  const bad = readArenaView(new URLSearchParams(`outcome=maybe&track=closed&sort=11&dir=up&q=${"x".repeat(500)}`), 11);
  assert.deepEqual([bad.verdict, bad.track, bad.sort, bad.direction, bad.query.length], ["", "", null, 1, 160]);
  assert.equal(readArenaView(new URLSearchParams("sort=-1"), 11).sort, null);
  assert.equal(readArenaView(new URLSearchParams("sort=1.5"), 11).sort, null);
  // clearing a filter removes its parameter, and an unsorted table keeps no direction
  writeArenaView(params, { query: "", agent: "", verdict: "", track: "", sort: null, direction: -1 });
  assert.equal(params.toString(), "");
});

test("Arena sorting keeps missing values last, natural text order and recorded order for ties", () => {
  const rows = [{ v: "Drive 10" }, { v: null }, { v: "Drive 2" }, { v: "Drive 2", tie: true }];
  const up = sortArenaRows(rows, (r) => r.v, 1);
  assert.deepEqual(
    up.map((r) => `${r.v}${r.tie ? "*" : ""}`),
    ["Drive 2", "Drive 2*", "Drive 10", "null"],
  );
  const down = sortArenaRows(rows, (r) => r.v, -1);
  assert.deepEqual(
    down.map((r) => `${r.v}${r.tie ? "*" : ""}`),
    ["Drive 10", "Drive 2", "Drive 2*", "null"],
  );
  assert.deepEqual(
    sortArenaRows([{ n: 3 }, { n: -1 }, { n: 2 }], (r) => r.n, 1).map((r) => r.n),
    [-1, 2, 3],
  );
});

test("Arena CSV keeps the table's columns first, then identifiers and conditions", () => {
  const columns = [
    ["Agent / challenge", (r) => `${r.brain} · ${r.challenge}`],
    ["Track", (r) => r.track ?? "guarded"],
  ];
  const result = {
    brain: "rules",
    challenge: "flagger",
    map: "ottawa",
    seed: 22042,
    weather: "dry",
    time: "afternoon",
    mode: "lockstep",
    failures: ["collision", "red light"],
  };
  const csv = arenaCsv([result, { brain: "x", challenge: "y" }], columns);
  assert.deepEqual(csv.headers.slice(0, 2), ["Agent / challenge", "Track"]);
  assert.equal(csv.headers.length, 2 + ARENA_CSV_EXTRA.length);
  assert.deepEqual(csv.rows[0], [
    "rules · flagger",
    "guarded",
    "rules",
    "flagger",
    "ottawa",
    22042,
    "dry",
    "afternoon",
    "lockstep",
    "collision; red light",
  ]);
  assert.deepEqual(csv.rows[1].slice(4), [null, null, null, null, null, null]);
});

test("Arena progress estimates the remaining time only once an attempt has finished", () => {
  assert.equal(evaluationEta(0, 10, 5000), null);
  assert.deepEqual(evaluationEta(2, 10, 4000), { elapsed_s: 4, remaining_s: 16 });
  assert.equal(evaluationEta(3, 2, 1000), null);
  assert.deepEqual(
    [durationText(4.4), durationText(65), durationText(3725), durationText(NaN)],
    ["4 s", "1 min 05 s", "1 h 02 min", "—"],
  );
});

test("Arena summaries report the median clean arrival and step between attempts", () => {
  const rows = [
    { pass: true, time_s: 30 },
    { pass: true, time_s: 10 },
    { pass: false, time_s: 1 },
    { pass: true, stopped: true, time_s: 2 },
    { pass: true, time_s: 20 },
    { pass: true, time_s: 40 },
  ];
  assert.equal(medianPassTime(rows), 25);
  assert.equal(medianPassTime(rows.slice(0, 3)), 20);
  assert.equal(medianPassTime([{ pass: false, time_s: 3 }]), null);
  const [a, b, c] = rows;
  assert.equal(neighbourAttempt([a, b, c], a, -1), c);
  assert.equal(neighbourAttempt([a, b, c], c, 1), a);
  assert.equal(neighbourAttempt([a], a, 1), null);
  assert.equal(neighbourAttempt([a, b], c, 1), null);
});

test("Arena subsets name the place, and saved preferences keep only valid choices", () => {
  const challenges = [{ map: "ottawa", city: "Ottawa" }];
  assert.equal(
    subsetLabel("ottawa", challenges, (c) => c.city),
    "Ottawa",
  );
  assert.equal(
    subsetLabel("old-town", challenges, (c) => c.city),
    "old town",
  );
  const storage = memory();
  assert.equal(readArenaPrefs(storage), null);
  assert.equal(writeArenaPrefs({ agents: ["rules"], mode: "realtime", track: "open", roadTests: true }, storage), true);
  // (the subset and drives were added in the second-thousand batch: scripts/test_k2_lab-arena_arena.mjs)
  assert.deepEqual(readArenaPrefs(storage), {
    agents: ["rules"],
    mode: "realtime",
    track: "open",
    roadTests: true,
    subset: "",
    drives: [],
  });
  storage.setItem(ARENA_PREFS_KEY, JSON.stringify({ agents: ["rules", 7], mode: "warp", track: 1, roadTests: "yes" }));
  assert.deepEqual(readArenaPrefs(storage), {
    agents: ["rules"],
    mode: "lockstep",
    track: "guarded",
    roadTests: false,
    subset: "",
    drives: [],
  });
  storage.setItem(ARENA_PREFS_KEY, "{");
  assert.equal(readArenaPrefs(storage), null);
  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(readArenaPrefs(blocked), null);
  assert.equal(writeArenaPrefs({}, blocked), false);
});

test("Check that CSV cells keep formula-like text inert, quote separators and start with a byte-order mark", () => {
  const text = csvText(
    ["A", "B"],
    [
      ["=SUM(1)", -3],
      [' "quoted", text', "+1"],
      [null, "line\nbreak"],
    ],
  );
  assert.ok(text.startsWith("﻿A,B\r\n"));
  const lines = text.slice(1).split("\r\n");
  assert.equal(lines[1], "'=SUM(1),-3");
  assert.equal(lines[2], `" ""quoted"", text",'+1`);
  assert.equal(lines[3], ',"line\nbreak"');
  assert.ok(text.endsWith("\r\n"));
});

test("Beat-the-AI badges come from the published model failures, not a fixed list", () => {
  const data = checkResults(JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8")));
  const failures = modelFailures(data);
  // the three published model failures the library once listed by hand
  assert.deepEqual([...failures.keys()].sort(), ["double-parked", "flagger", "on-your-bumper"]);
  assert.equal(failures.get("flagger"), "Claude Haiku 5.5 failed this challenge on the open track");
  assert.equal(failures.get("on-your-bumper"), "Claude Haiku 5.5 failed this challenge on the guarded track");
  assert.equal(failures.get("double-parked"), "DeepSeek V4.1 Flash failed this challenge on the guarded track");
  // Rules and the built-in agents never earn a badge
  const rulesFail = structuredClone(data);
  rulesFail.rows.find((r) => r.driver === "rules" && r.suite === "challenges").drives[0].pass = false;
  assert.equal(modelFailures(rulesFail).size, 3);
  assert.equal(modelFailures({ format: "jev-results/1", drivers: {}, rows: [] }).size, 0);
});

test("The library footer counts the bundled places, and Surprise me prefers untried drives", () => {
  assert.equal(
    placesText([
      { id: "a", city: "Toronto" },
      { id: "b", city: "Toronto" },
      { id: "c", city: "Ottawa" },
    ]),
    "3 neighbourhoods · 2 Canadian cities",
  );
  assert.equal(placesText([{ id: "a", city: "Halifax" }]), "1 neighbourhood · 1 Canadian city");
  assert.equal(placesText([]), null);
  assert.equal(placesText(undefined), null);
  const drives = [{ id: "one" }, { id: "two" }, { id: "three" }];
  const at = "2026-11-24T00:00:00Z";
  const records = {
    one: { version: 1, attempts: 1, completed: true, best_score: 90, last_at: at },
    two: { version: 1, attempts: 2, completed: false, best_score: null, last_at: at },
  };
  assert.equal(surpriseChallenge(drives, records, () => 0.99).id, "three");
  assert.equal(surpriseChallenge(drives.slice(0, 2), records, () => 0).id, "two");
  const done = { two: { ...records.one } };
  assert.equal(surpriseChallenge([{ id: "two" }], done, () => 0.5).id, "two");
  assert.equal(surpriseChallenge([], {}), null);
});

test("The library's filters survive a reload in the same tab and ignore unknown keys", () => {
  const storage = memory();
  assert.deepEqual(Object.values(readLibraryFilters(storage)), ["", "", "", "", "", "", "", "", ""]);
  assert.equal(writeLibraryFilters({ query: "rain", city: "Ottawa", sort: "score", extra: "x" }, storage), true);
  const back = readLibraryFilters(storage);
  assert.deepEqual([back.query, back.city, back.sort, back.extra], ["rain", "Ottawa", "score", undefined]);
  storage.setItem(LIBRARY_FILTERS_KEY, JSON.stringify({ query: 5, city: "y".repeat(400) }));
  assert.deepEqual([readLibraryFilters(storage).query, readLibraryFilters(storage).city.length], ["", 160]);
  storage.setItem(LIBRARY_FILTERS_KEY, "not json");
  assert.equal(readLibraryFilters(storage).query, "");
});

test("Drive history filters road tests apart, sorts and exports every saved drive", () => {
  const byId = (id) => ({ "road-test-annex": { roadTest: true }, flagger: {} })[id] ?? null;
  const history = [
    { title: "Free drive", map: "Kitsilano", driver: "manual", status: "arrived", started_at: "2026-11-03T10:00:00Z" },
    {
      title: "Road test",
      map: "Annex",
      driver: "manual",
      status: "arrived",
      qualified: true,
      score: 70,
      grade: "C",
      distance_m: 2500,
      elapsed_s: 312.04,
      max_kmh: 51,
      incidents: [{}, {}],
      config: { challenge: "road-test-annex" },
      started_at: "2026-11-02T10:00:00Z",
    },
    {
      title: "Flagger",
      map: "Ottawa",
      driver: "rules",
      status: "timeout",
      qualified: true,
      score: 90,
      distance_m: 400,
      config: { challenge: "flagger" },
      started_at: "2026-11-01T10:00:00Z",
      modified: true,
    },
  ];
  assert.deepEqual(
    history.map((r) => driveKind(r, byId)),
    ["free", "road-test", "challenge"],
  );
  const titles = (list) => list.map((r) => r.title);
  assert.deepEqual(titles(filterHistory(history, { type: "challenge" }, byId)), ["Road test", "Flagger"]);
  assert.deepEqual(titles(filterHistory(history, { type: "road-test" }, byId)), ["Road test"]);
  assert.deepEqual(titles(filterHistory(history, { type: "free" }, byId)), ["Free drive"]);
  assert.deepEqual(titles(filterHistory(history, { query: "otTAWA timeout" }, byId)), ["Flagger"]);
  assert.deepEqual(titles(sortHistory(history, "oldest")), ["Flagger", "Road test", "Free drive"]);
  assert.deepEqual(titles(sortHistory(history, "score")), ["Flagger", "Road test", "Free drive"]);
  assert.deepEqual(titles(sortHistory(history, "distance")), ["Road test", "Flagger", "Free drive"]);
  assert.deepEqual(titles(sortHistory(history, "unknown")), titles(history));
  const rows = historyCsvRows(history, byId);
  assert.equal(rows[1].length, HISTORY_CSV_HEADERS.length);
  assert.deepEqual(rows[1], [
    "2026-11-02T10:00:00Z",
    "Road test",
    "road-test",
    "road-test-annex",
    "Annex",
    "manual",
    "arrived",
    70,
    "C",
    "2.50",
    "312.0",
    51,
    2,
    "no",
    "no",
    // (the verdict column, added in the second-thousand batch, is empty without a verdict function)
    null,
  ]);
  assert.deepEqual(rows[0].slice(7, 13), [null, null, null, null, null, null]);
  assert.equal(rows[2][13], "yes");
});

test("The same-drive comparison headline sets your verdict beside the published drivers'", () => {
  const theirs = [
    { label: "Rules", pass: true },
    { label: "Jev", pass: false },
    { label: "Claude Haiku 5.5", pass: null },
  ];
  assert.equal(
    comparisonHeadline(true, theirs),
    "You passed. 1 of 2 published drivers passed; you passed where Jev did not.",
  );
  assert.equal(comparisonHeadline(false, theirs), "You did not pass. 1 of 2 published drivers passed.");
  assert.equal(comparisonHeadline(null, []), "Your verdict is unavailable. No published driver has this drive yet.");
  assert.equal(
    comparisonHeadline(true, [{ label: "Rules", pass: true }]),
    "You passed. 1 of 1 published driver passed.",
  );
});

test("Gallery replays are found by challenge and leaderboard driver, and links keep a listed speed", () => {
  assert.deepEqual(
    publishedReplayFor("flagger").map(([id]) => id),
    ["claude-haiku-flagger", "jev-flagger"],
  );
  assert.deepEqual(publishedReplayFor("door-zone"), []);
  assert.equal(publishedReplayOf("flagger", "jev"), "jev-flagger");
  assert.equal(publishedReplayOf("flagger", "llm:claude-haiku-5-5"), "claude-haiku-flagger");
  assert.equal(publishedReplayOf("right-on-red", "llm:claude-haiku-5-5"), null);
  assert.equal(publishedReplayOf("flagger", "rules"), null);
  const url = (query) => new URL(`https://example.test/results?${query}`);
  assert.equal(replaySelection(url("replay=jev-flagger&speed=0.5")).speed, 0.5);
  // (3× and 4× joined the offered speeds in the second-thousand batch)
  assert.equal(replaySelection(url("replay=jev-flagger&speed=3")).speed, 3);
  assert.equal(replaySelection(url("replay=jev-flagger&speed=5")).speed, 1);
  assert.equal(replaySelection(url("replay=unknown&speed=2")).speed, 1);
});

test("The examiner's distance cue counts down to a manoeuvre in 10 m steps", () => {
  const turn = { kind: "turn", at: 300 };
  assert.equal(instructionDistance(turn, 150), 150);
  assert.equal(instructionDistance(turn, 156), 140);
  assert.equal(instructionDistance(turn, 290), 10);
  assert.equal(instructionDistance(turn, 295), null);
  assert.equal(instructionDistance({ kind: "start", at: 25 }, 0), null);
  assert.equal(instructionDistance({ kind: "zone", at: 200 }, 0), null);
  assert.equal(instructionDistance(turn, NaN), null);
  assert.equal(instructionDistance(null, 0), null);
});

test("Check that compact decision records keep only the choice, its source and any error or flags", () => {
  const full = {
    id: 3,
    at_s: 1.25,
    chosen_id: "lane_keep",
    motion: "drive",
    source: "model",
    error: null,
    flags: [],
    context_recorded: false,
    state: { speed: 5 },
    candidates: [{ id: "lane_keep" }],
  };
  assert.deepEqual(Object.keys(compactDecision(full)), ["id", "at_s", "chosen_id", "motion", "source"]);
  const repeated = compactDecision({
    ...full,
    headlights: "low",
    error: "timeout",
    flags: ["x"],
    repeats: 4,
    until_s: 2,
  });
  assert.deepEqual(
    [repeated.headlights, repeated.error, repeated.flags, repeated.repeats, repeated.until_s],
    ["low", "timeout", ["x"], 4, 2],
  );
  assert.equal(compactDecision({ ...full, repeats: 1, until_s: 9 }).repeats, undefined);
});

test("Check that an evaluation trace marks itself truncated past its decision limit", () => {
  const trace = new EvaluationTrace();
  for (let i = 0; i <= MAX_TRACE_DECISIONS; i++)
    trace.decision({ chosenId: `lane_${i}`, motion: "drive", meta: { source: "rules" }, candidates: [] }, i / 10);
  const out = trace.export();
  assert.equal(out.trace_truncated, true);
  assert.equal(out.decisions_trace.length, MAX_TRACE_DECISIONS);
  assert.equal(out.decisions_trace.at(-1).chosen_id, `lane_${MAX_TRACE_DECISIONS - 1}`);
  const short = new EvaluationTrace();
  short.decision({ chosenId: "a", motion: "drive", meta: { source: "rules" } }, 0);
  short.decision({ chosenId: "a", motion: "drive", meta: { source: "rules" } }, 0.25);
  assert.equal(short.export().trace_truncated, false);
  assert.equal(short.export().decisions_trace[0].repeats, 2);
});

test("Check that the incident count sums only collisions, red lights, missed stops and failures to yield", () => {
  assert.equal(
    incidentCount({ collisions: 1, red_lights: 2, stop_signs: 3, failed_to_yield: 4, hard_brakes: 50, off_road_s: 9 }),
    10,
  );
  assert.equal(incidentCount({ collisions: 0, red_lights: 0, stop_signs: 0, failed_to_yield: 0 }), 0);
});

test("The demo names a missing saved run and filters its list by driver, as the local server does", async () => {
  const storage = memory();
  globalThis.localStorage = storage;
  const { demoApi } = await import("../static/js/demo/api.js");
  await demoApi("/api/bench/save", { config: { brain: "rules" }, summary: {}, results: [] });
  await demoApi("/api/bench/save", { config: { brain: "cautious" }, summary: {}, results: [] });
  await assert.rejects(demoApi("/api/bench/runs?name=demo-0"), /No saved run named demo-0 on this browser/);
  const all = (await demoApi("/api/bench/runs?summary=1")).runs;
  assert.equal(all.length, 2);
  const rules = (await demoApi("/api/bench/runs?summary=1&driver=rules")).runs;
  assert.deepEqual(
    rules.map((r) => r.config.brain),
    ["rules"],
  );
  assert.equal((await demoApi("/api/bench/runs?driver=jev")).runs.length, 0);
});
