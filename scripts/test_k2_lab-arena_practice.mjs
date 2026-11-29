// The practice library, drive history and road test helpers added in the second-thousand batch
// (lab-arena): progress, option counts, recency, streaks and the "Published models" filter; history
// verdicts, personal bests, last tries, day groups, trends and summaries; and the examiner's sheet as
// text, its allowance, clean categories and directions. Pure functions; no server, no DOM.
// node --experimental-default-type=module scripts/test_k2_lab-arena_practice.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import {
  HISTORY_CSV_HEADERS,
  filterByWhen,
  historyCsvRows,
  historyFlags,
  historyNeighbours,
  sortHistory,
  dayGroups,
  filterByVerdict,
  filterHistory,
  historyVerdict,
  incidentFree,
  personalBests,
  previousAttempt,
  previousAttemptText,
  reportSummary,
  scoreTrend,
  verdictText,
} from "../static/js/lab/drive-history.js";
import {
  PROGRESS_CSV_HEADERS,
  activeFilters,
  nextChallenge,
  progressCsvRows,
  beatenChallenges,
  challengeCity,
  challengeFailures,
  filterChallenges,
  lastTriedText,
  libraryProgress,
  optionCountText,
  optionCounts,
  practiceStreak,
  sortRecentlyTried,
} from "../static/js/lab/practice.js";
import {
  bestComparison,
  cleanCategories,
  demeritShare,
  scriptProgress,
  sheetText,
} from "../static/js/lab/road-test-sheet.js";

const [first, second, third] = CHALLENGES;
const record = (c, completed, last_at, extra = {}) => ({
  [c.id]: { version: c.version || 1, attempts: 2, completed, best_score: completed ? 88 : null, last_at, ...extra },
});
const records = {
  ...record(first, true, "2026-11-27T10:00:00Z"),
  ...record(second, false, "2026-11-20T10:00:00Z"),
};
const NOW = Date.parse("2026-11-28T12:00:00Z");

test("Library progress counts untried, attempted and clean completions", () => {
  assert.deepEqual(libraryProgress(CHALLENGES, records), {
    total: CHALLENGES.length,
    untried: CHALLENGES.length - 2,
    attempted: 1,
    completed: 1,
  });
});

test("City, province and skill options count their challenges and your completions", () => {
  const cities = optionCounts(CHALLENGES, "city", records);
  const total = [...cities.values()].reduce((n, e) => n + e.total, 0);
  assert.equal(total, CHALLENGES.length);
  assert.equal(cities.get(challengeCity(first)).completed >= 1, true);
  assert.equal(optionCountText("Ottawa", { total: 8, completed: 0 }), "Ottawa (8)");
  assert.equal(optionCountText("Ottawa", { total: 8, completed: 3 }), "Ottawa (3/8)");
  assert.equal(optionCountText("Nowhere", undefined), "Nowhere");
  assert.equal(optionCounts(CHALLENGES, "weather").size, 0);
  const skills = optionCounts(CHALLENGES, "skill");
  assert.ok(skills.size > 1 && [...skills.keys()].every((k) => CHALLENGES.some((c) => c.difficulty === k)));
});

test("Last tried reads as today, yesterday, days ago or a date", () => {
  const day = 86_400_000;
  assert.equal(lastTriedText(new Date(NOW - 3600_000).toISOString(), NOW), "Last tried today");
  assert.equal(lastTriedText(new Date(NOW - day).toISOString(), NOW), "Last tried yesterday");
  assert.equal(lastTriedText(new Date(NOW - 5 * day).toISOString(), NOW), "Last tried 5 days ago");
  assert.match(lastTriedText(new Date(NOW - 30 * day).toISOString(), NOW), /^Last tried \S/);
  assert.equal(lastTriedText("not a date", NOW), null);
});

test("Recently tried sorts the newest attempt first and untried challenges last", () => {
  const sorted = sortRecentlyTried([third, second, first], records);
  assert.deepEqual(
    sorted.map((c) => c.id),
    [first.id, second.id, third.id],
  );
});

test("The practice streak counts days in a row ending today or yesterday", () => {
  const at = (days) => new Date(NOW - days * 86_400_000).toISOString();
  assert.equal(practiceStreak([at(0), at(1), at(2), at(4)], NOW), 3);
  assert.equal(practiceStreak([at(1), at(2)], NOW), 2);
  assert.equal(practiceStreak([at(2), at(3)], NOW), 0);
  assert.equal(practiceStreak([at(0), at(0)], NOW), 1);
  assert.equal(practiceStreak([], NOW), 0);
});

test("The Published models filter keeps drives a model failed, or those you then beat", () => {
  const failed = new Map([
    [first.id, "Jev failed"],
    [second.id, "Claude Haiku failed"],
  ]);
  assert.deepEqual(
    filterChallenges(CHALLENGES, { ai: "model-failed" }, records, failed).map((c) => c.id),
    [first.id, second.id],
  );
  assert.deepEqual(
    filterChallenges(CHALLENGES, { ai: "beaten" }, records, failed).map((c) => c.id),
    [first.id],
  );
  assert.equal(filterChallenges(CHALLENGES, { ai: "model-failed" }, records, null).length, 0);
  assert.equal(filterChallenges(CHALLENGES, {}, records).length, CHALLENGES.length);
  assert.deepEqual(
    beatenChallenges(CHALLENGES, records, failed).map((c) => c.id),
    [first.id],
  );
});

const audit = { off_road_s: 0, collisions: 0, red_lights: 0, stop_signs: 0, failed_to_yield: 0, resets: 0 };
const drive = (over) => ({
  title: "Four-way stop",
  map: "Toronto",
  driver: "manual",
  status: "arrived",
  qualified: true,
  score: 80,
  grade: "B",
  distance_m: 400,
  elapsed_s: 40,
  max_kmh: 38,
  incidents: [],
  tips: ["Look further ahead."],
  started_at: "2026-11-27T10:00:00Z",
  config: { challenge: "four-way-stop" },
  ...audit,
  ...over,
});
const byId = (id) => CHALLENGES.find((c) => c.id === id) ?? null;

test("History verdicts come from the challenge's own audit", () => {
  const pass = historyVerdict(drive({}), byId, challengeFailures);
  assert.deepEqual(pass, { pass: true, failures: [] });
  const fail = historyVerdict(drive({ collisions: 1 }), byId, challengeFailures);
  assert.equal(fail.pass, false);
  assert.equal(verdictText(fail), "Failed: collision");
  assert.equal(historyVerdict(drive({ config: null }), byId, challengeFailures), null);
  // an older report without audit counters has no verdict
  assert.equal(historyVerdict({ config: { challenge: "four-way-stop" } }, byId, challengeFailures), null);
  const list = [drive({}), drive({ collisions: 1 }), drive({ config: null })];
  const verdictOf = (r) => historyVerdict(r, byId, challengeFailures);
  assert.equal(filterByVerdict(list, "pass", verdictOf).length, 1);
  assert.equal(filterByVerdict(list, "fail", verdictOf).length, 1);
  assert.equal(filterByVerdict(list, "", verdictOf).length, 3);
});

test("History search finds a drive by its challenge ID and grade", () => {
  const list = [drive({}), drive({ config: null, title: "Free drive", grade: "C" })];
  assert.equal(filterHistory(list, { query: "four-way-stop" }).length, 1);
  assert.equal(filterHistory(list, { query: "grade c" }).length, 1);
});

test("Personal bests mark the best score of a drive saved more than once", () => {
  const a = drive({ score: 70, started_at: "2026-11-25T10:00:00Z" });
  const b = drive({ score: 90, started_at: "2026-11-26T10:00:00Z" });
  const c = drive({ score: 90, started_at: "2026-11-27T10:00:00Z" });
  const solo = drive({ config: { challenge: "right-on-red" }, score: 99 });
  const bests = personalBests([c, b, a, solo]);
  assert.deepEqual([bests.has(a), bests.has(b), bests.has(c), bests.has(solo)], [false, true, false, false]);
});

test("The report compares with your latest earlier try at the same drive", () => {
  const old = drive({ score: 70, elapsed_s: 45.5, incidents: [{}, {}], started_at: "2026-11-20T10:00:00Z" });
  const older = drive({ score: 60, started_at: "2026-11-10T10:00:00Z" });
  const ai = drive({ driver: "rules", score: 99, started_at: "2026-11-21T10:00:00Z" });
  const now = drive({ score: 80, elapsed_s: 40, incidents: [{}] });
  const change = previousAttempt([now, ai, old, older], now);
  assert.equal(change.report, old);
  assert.deepEqual([change.score, change.elapsed_s, change.incidents], [10, -5.5, -1]);
  assert.match(
    previousAttemptText(change),
    /^Since your last try \(.+\): 10 points higher, 5\.5 s quicker, 1 fewer event\.$/,
  );
  assert.equal(previousAttempt([now], now), null);
  const same = previousAttempt([drive({}), drive({ started_at: "2026-11-01T00:00:00Z" })], drive({}));
  assert.match(previousAttemptText(same), /^Since your last try \(.+\): the same score\.$/);
});

test("History groups under day headings and draws its score trend oldest first", () => {
  const today = new Date(NOW).toISOString();
  const yesterday = new Date(NOW - 86_400_000).toISOString();
  const groups = dayGroups(
    [drive({ started_at: today }), drive({ started_at: today }), drive({ started_at: yesterday })],
    NOW,
  );
  assert.deepEqual(
    groups.map((g) => `${g.label}:${g.drives.length}`),
    ["Today:2", "Yesterday:1"],
  );
  assert.equal(dayGroups([drive({ started_at: "?" })], NOW)[0].label, "Undated");
  const trend = scoreTrend(
    [drive({ score: 100, started_at: today }), drive({ score: 0, started_at: yesterday }), drive({ qualified: false })],
    100,
    20,
  );
  assert.deepEqual(trend, { scores: [0, 100], points: "0.0,20.0 100.0,0.0" });
  assert.equal(scoreTrend([drive({})]), null);
  assert.equal(incidentFree([drive({}), drive({ incidents: [{}] }), drive({ incidents: undefined })]), 1);
});

test("A report summary is plain text with the verdict", () => {
  const text = reportSummary(drive({ elapsed_s: 75 }), { pass: false, failures: ["stop sign"] });
  assert.equal(
    text,
    [
      "Four-way stop · Toronto · manual",
      "Status: arrived · Failed: stop sign",
      "Score: 80/100 (grade B)",
      "Distance 0.40 km · time 1:15 · peak 38 km/h · 0 recorded events",
      "Tip: Look further ahead.",
    ].join("\n"),
  );
  assert.match(reportSummary(drive({ qualified: false, tips: [] })), /\nScore: practice, not graded\n/);
});

const sheet = {
  available: true,
  pass: false,
  demerits: 7,
  max_demerits: 10,
  fails: [{ reason: "red light" }],
  categories: [
    { label: "Right of way", fails: 1, demerits: 0, remarks: [{ kind: "fail", remark: "Ran a red light" }] },
    { label: "Signals", fails: 0, demerits: 2, remarks: [{ kind: "minor", points: 2, remark: "No signal" }] },
    { label: "Speed", fails: 0, demerits: 0, remarks: [] },
  ],
};

test("The examiner's sheet reads as text with its clean categories and allowance", () => {
  assert.deepEqual(cleanCategories(sheet), ["Speed"]);
  assert.equal(demeritShare(sheet), 0.7);
  assert.equal(demeritShare({ available: false }), null);
  assert.equal(
    sheetText({ title: "Kitsilano test", style: "Class 5" }, sheet, "today"),
    [
      "Kitsilano test · Class 5 · today",
      "Result: Fail · 7 of 10 demerits allowed",
      "Right of way:",
      "  FAIL Ran a red light",
      "Signals:",
      "  -2 No signal",
      "Clean: Speed",
    ].join("\n"),
  );
  assert.equal(sheetText({ title: "T", style: "S" }, { available: false }), "T · S\nResult unavailable.");
});

test("This attempt is set beside your recorded best in words", () => {
  const pass = { ...sheet, pass: true, fails: [], demerits: 3 };
  assert.equal(bestComparison(pass, { pass: false, demerits: 0, fails: 1 }), "Your first pass of this test.");
  assert.equal(bestComparison(sheet, { pass: true, demerits: 2, fails: 0 }), "Your best is a pass with 2 demerits.");
  assert.equal(bestComparison(pass, { pass: true, demerits: 5, fails: 0 }), "2 fewer demerits than your best.");
  assert.equal(bestComparison(pass, { pass: true, demerits: 3, fails: 0 }), "Level with your best on demerits.");
  assert.equal(
    bestComparison(sheet, { pass: false, demerits: 1, fails: 3 }),
    "2 fewer automatic failures than your best.",
  );
  assert.equal(bestComparison(sheet, null), null);
});

test("The banner says which direction is shown and the one after it", () => {
  const script = [{ text: "Move off." }, { text: "Turn left at the lights." }, { text: "Park on the right." }];
  assert.deepEqual(scriptProgress(script, script[1]), { position: 2, total: 3, next: "Park on the right." });
  assert.deepEqual(scriptProgress(script, script[2]), { position: 3, total: 3, next: null });
  assert.equal(scriptProgress(script, null), null);
  assert.equal(scriptProgress(script, { text: "elsewhere" }), null);
});

test("Filter chips name every filter in use but the sort", () => {
  assert.deepEqual(
    activeFilters({ query: "rain", city: "Ottawa", sort: "title", ai: "beaten" }, (key, value) => `${key}=${value}`),
    [
      { key: "query", label: "“rain”" },
      { key: "city", label: "city=Ottawa" },
      { key: "ai", label: "ai=beaten" },
    ],
  );
  assert.deepEqual(activeFilters({ sort: "recent" }), []);
});

test("The progress CSV lists every challenge and road test with its status", () => {
  const rows = progressCsvRows(CHALLENGES, records, ROAD_TESTS, {});
  assert.equal(rows.length, CHALLENGES.length + ROAD_TESTS.length);
  assert.ok(rows.every((row) => row.length === PROGRESS_CSV_HEADERS.length));
  assert.deepEqual(rows[0], [
    "challenge",
    first.id,
    first.title,
    challengeCity(first),
    "completed",
    2,
    "yes",
    88,
    "2026-11-27T10:00:00Z",
  ]);
  assert.deepEqual(rows[1].slice(4, 8), ["attempted", 2, "no", null]);
  assert.deepEqual(rows[2].slice(4, 8), ["untried", 0, null, null]);
  assert.deepEqual(rows.at(-1).slice(0, 2), ["road-test", ROAD_TESTS.at(-1).id]);
});

test("Practise next prefers an attempted challenge in the same city, then any attempted, then untried", () => {
  const city = challengeCity(first);
  const sameCity = CHALLENGES.filter((c) => c.id !== first.id && challengeCity(c) === city);
  const elsewhere = CHALLENGES.find((c) => challengeCity(c) !== city);
  const attempted = (list) => Object.assign({}, ...list.map((c) => record(c, false, "2026-11-20T10:00:00Z")));
  if (sameCity.length) {
    const near = sameCity.at(-1);
    assert.equal(nextChallenge(CHALLENGES, first, attempted([elsewhere, near])).id, near.id);
  }
  assert.equal(nextChallenge(CHALLENGES, first, attempted([elsewhere])).id, elsewhere.id);
  // (with nothing attempted, an untried one, again in the same city first)
  const untried = nextChallenge(CHALLENGES, first, {});
  assert.ok(untried && untried.id !== first.id);
  if (sameCity.length) assert.equal(challengeCity(untried), city);
  const all = Object.assign({}, ...CHALLENGES.map((c) => record(c, true, "2026-11-20T10:00:00Z")));
  assert.equal(nextChallenge(CHALLENGES, first, all), null);
});

test("History filters by when, sorts by lowest score or most events, and steps between drives", () => {
  const at = (h) => new Date(NOW - h * 3600_000).toISOString();
  const list = [
    drive({ started_at: at(1), score: 90, incidents: [] }),
    drive({ started_at: at(24 * 3), score: 50, incidents: [{}, {}] }),
    drive({ started_at: at(24 * 20), score: 70, incidents: [{}] }),
    drive({ started_at: at(24 * 40), qualified: false }),
  ];
  assert.equal(filterByWhen(list, "today", NOW).length, 1);
  assert.equal(filterByWhen(list, "week", NOW).length, 2);
  assert.equal(filterByWhen(list, "month", NOW).length, 3);
  assert.equal(filterByWhen(list, "", NOW).length, 4);
  assert.deepEqual(
    sortHistory(list, "lowest").map((r) => r.score ?? null),
    [50, 70, 90, 80],
  );
  assert.deepEqual(
    sortHistory(list, "events").map((r) => r.incidents.length),
    [2, 1, 0, 0],
  );
  assert.deepEqual(historyNeighbours(list, list[1]), { previous: list[0], next: list[2], position: 2 });
  assert.deepEqual(historyNeighbours(list, drive({})), { previous: null, next: null, position: null });
  assert.deepEqual(historyFlags(drive({ branched: true, modified: true })), ["Replay branch", "Modified setup"]);
  assert.deepEqual(historyFlags(drive({})), []);
});

test("The history CSV ends with each challenge drive's verdict", () => {
  const verdictOf = (r) => historyVerdict(r, byId, challengeFailures);
  const rows = historyCsvRows([drive({}), drive({ collisions: 1 }), drive({ config: null })], byId, verdictOf);
  assert.equal(HISTORY_CSV_HEADERS.at(-1), "Verdict");
  assert.deepEqual(
    rows.map((row) => row.at(-1)),
    ["pass", "fail: collision", null],
  );
});
