// Reviewing a road test, third-thousand additions (you-vs-models): the category to work on first and
// advice for it, the marks in the order they happened, repeats the sheet does not mark, the sheet as
// CSV, your saved attempts and what recurs in them, and the route left while driving. The verdict stays
// the examiner's. Pure functions and a minimal DOM; no browser.
// node --experimental-default-type=module scripts/test_k3_you-vs-models_roadtest.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { Element, blobs, copied } from "./k3_you-vs-models_dom.mjs";

const { MAX_REPEAT, examine } = await import("../static/js/lab/examiner.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const review = await import("../static/js/lab/road-test-review.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { roadTestWarmUps } = await import("../static/js/lab/practice-stats.js");
const { examinerSheet } = await import("../static/js/ui/road-test.js");

const road = ROAD_TESTS[0];
const arrived = (extra = {}) => ({
  driver: "manual",
  status: "arrived",
  started_at: "2026-12-01T10:00:00Z",
  parking: { result: "parked", within_kerb: true },
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  resets: 0,
  incidents: [],
  config: { version: road.version || 1, challenge: road.id },
  ...extra,
});
const event = (type, at_s, at_m = at_s * 8) => ({ type, at_s, at_m, message: type });
const marked = arrived({
  red_lights: 1,
  incidents: [
    event("lane_position", 10),
    event("turn_no_signal", 5, 40),
    event("lane_position", 20),
    event("lane_position", 30),
    event("red_lights_run", 35, 300),
    event("lane_position", 40),
    event("lane_position", 50),
  ],
});
const sheet = examine(road, marked);
const clean = examine(road, arrived());

test("The fixtures are what the examiner marks: a fail, and one error repeated past its limit", () => {
  assert.equal(clean.pass, true);
  assert.equal(sheet.pass, false);
  assert.equal(sheet.fails.length, 1);
  assert.equal(sheet.minors.filter((m) => m.key === "lane_position").length, MAX_REPEAT);
});

test("The category to work on first has the fails, then the most demerits", () => {
  const weakest = review.weakestCategory(sheet);
  const failed = sheet.categories.find((c) => c.fails);
  assert.equal(weakest.key, failed.key);
  assert.equal(
    review.weakestCategoryText(weakest),
    `Work on first: ${failed.label} (1 fail, ${failed.demerits} demerit${failed.demerits === 1 ? "" : "s"})`,
  );
  assert.equal(review.weakestCategory(clean), null);
  assert.equal(review.weakestCategoryText(null), null);
  assert.equal(review.weakestCategory({ available: false }), null);
  const minorsOnly = examine(road, arrived({ incidents: marked.incidents.filter((i) => i.type === "lane_position") }));
  assert.equal(review.weakestCategory(minorsOnly).demerits, MAX_REPEAT);
  assert.match(review.weakestCategoryText(review.weakestCategory(minorsOnly)), /\(3 demerits\)$/);
});

test("Every category of the sheet has a line of advice", () => {
  for (const c of sheet.categories) assert.match(review.categoryAdvice(c.key), /\.$/, c.key);
  assert.equal(review.categoryAdvice("nothing"), null);
  assert.equal(review.categoryAdvice("constructor"), null);
});

test("The timed marks are listed in the order they happened", () => {
  const timeline = review.remarkTimeline(sheet);
  assert.deepEqual(
    timeline.map((entry) => entry.at_s),
    [5, 10, 20, 30, 35],
  );
  assert.deepEqual(
    timeline.map((entry) => entry.kind),
    ["minor", "minor", "minor", "minor", "fail"],
  );
  assert.equal(review.timelineLine(timeline[4]), `0:35 · 300 m · FAIL · ${sheet.fails[0].remark}`);
  assert.equal(review.timelineLine(timeline[0]), `0:05 · 40 m · −1 · ${timeline[0].remark}`);
  assert.deepEqual(review.remarkTimeline(clean), []);
});

test("Repeats past the marking limit are counted", () => {
  const repeats = review.unmarkedRepeats(sheet, marked);
  assert.deepEqual(
    repeats.map((r) => [r.key, r.extra]),
    [["lane_position", 2]],
  );
  assert.equal(
    review.unmarkedRepeatsText(repeats),
    `2 further repeats not marked (each error is marked at most ${MAX_REPEAT} times): lane position ×2.`,
  );
  assert.deepEqual(review.unmarkedRepeats(clean, arrived()), []);
  assert.equal(review.unmarkedRepeatsText([]), null);
});

test("The sheet exports as CSV rows, ending with the result", () => {
  const rows = review.sheetCsvRows(sheet);
  assert.equal(rows.length, sheet.fails.length + sheet.minors.length + 1);
  assert.equal(
    rows.every((row) => row.length === review.SHEET_CSV_HEADERS.length),
    true,
  );
  const fail = rows.find((row) => row[1] === "fail" && row[0] !== "Result");
  assert.deepEqual(fail.slice(2), [null, sheet.fails[0].remark, 35, 300]);
  assert.deepEqual(rows.at(-1), [
    "Result",
    "fail",
    sheet.demerits,
    `${sheet.max_demerits} demerits allowed`,
    null,
    null,
  ]);
  assert.deepEqual(review.sheetCsvRows(clean), [
    ["Result", "pass", 0, `${clean.max_demerits} demerits allowed`, null, null],
  ]);
  assert.deepEqual(review.sheetCsvRows({ available: false }), []);
});

const history = [
  arrived({ started_at: "2026-11-28T10:00:00Z", red_lights: 1, incidents: marked.incidents }),
  arrived({ started_at: "2026-11-30T10:00:00Z" }),
  marked,
  arrived({ started_at: "2026-12-02T10:00:00Z", driver: "rules" }),
  arrived({ started_at: "2026-12-02T11:00:00Z", branched: true }),
  arrived({ started_at: "2026-12-02T12:00:00Z", config: { version: 1, challenge: "another-drive" } }),
  { driver: "manual", config: { challenge: road.id }, started_at: "2026-12-02T13:00:00Z" },
];

test("Your saved attempts at the test are marked, newest first, and what recurs is named", () => {
  const attempts = review.sheetHistory(road, history, examine);
  assert.deepEqual(
    attempts.map((entry) => entry.report.started_at),
    ["2026-12-01T10:00:00Z", "2026-11-30T10:00:00Z", "2026-11-28T10:00:00Z"],
  );
  assert.equal(
    review.sheetHistoryText(attempts),
    `Your last 3 saved attempts, newest first: Fail (${sheet.demerits}), Pass (0), Fail (${sheet.demerits}).`,
  );
  const improved = [attempts[1], attempts[0]];
  assert.equal(
    review.sheetHistoryText(improved),
    `Your last 2 saved attempts, newest first: Pass (0), Fail (${sheet.demerits}). ${sheet.demerits} demerits fewer than the attempt before.`,
  );
  assert.equal(review.sheetHistoryText(attempts.slice(0, 1)), null);
  const recurring = review.recurringRemarks(attempts.map((entry) => entry.sheet));
  assert.deepEqual(
    new Set(recurring.map((r) => r.key)),
    new Set(["fail:red light", "minor:lane_position", "minor:turn_no_signal"]),
  );
  assert.equal(
    recurring.every((r) => r.count === 2),
    true,
  );
  assert.match(
    review.recurringRemarksText(recurring, 3),
    /^Marked on more than one of your last 3 saved attempts: .* \(2\)\.$/,
  );
  assert.equal(review.recurringRemarksText([], 3), null);
  assert.deepEqual(review.recurringRemarks([clean, clean]), []);
});

test("The banner says how much of the route is left", () => {
  assert.equal(review.routeRemainingText(1500, 300), "1.2 km to go");
  assert.equal(review.routeRemainingText(1000, 640), "350 m to go");
  assert.equal(review.routeRemainingText(1000, 960), null);
  assert.equal(review.routeRemainingText(Number.NaN, 10), null);
  assert.equal(review.routeRemainingText(1000, undefined), null);
});

test("The examiner's sheet draws the review, and exports and copies it", async () => {
  const node = examinerSheet(road, marked, () => new Element("li"), { history });
  assert.equal(node.attributes["data-result"], "fail");
  assert.equal(
    node.one("examiner-weakest").textContent,
    `${review.weakestCategoryText(review.weakestCategory(sheet))}.`,
  );
  assert.match(node.one("examiner-attempts").textContent, /^Your last 3 saved attempts, newest first: Fail/);
  assert.match(node.one("examiner-recurring").textContent, /^Marked on more than one of your last 3 saved attempts/);
  assert.equal(node.every("examiner-category-advice").length, sheet.categories.filter((c) => c.remarks.length).length);
  assert.match(node.one("examiner-repeats").textContent, /^2 further repeats not marked/);
  const timeline = node.one("examiner-timeline");
  assert.equal(timeline.all((n) => n.tag === "li").length, 5);
  assert.equal(timeline.find((n) => n.tag === "summary").textContent, "The 5 timed marks in the order they happened");
  assert.equal(timeline.every("examiner-timeline-fail").length, 1);
  const before = blobs.length;
  node.button("Export CSV").listeners.click();
  assert.equal(blobs.length, before + 1);
  assert.match(await blobs.at(-1).text(), /Category,Mark,Points,Remark,At s,At m\r\n/);
  await node.button("Copy sheet").listeners.click();
  const lines = copied.at(-1).split("\n");
  assert.equal(lines.at(-2), `${review.weakestCategoryText(review.weakestCategory(sheet))}.`);
  assert.match(lines.at(-1), /^2 further repeats not marked/);
});

test("A failed sheet links challenges on its own streets to warm up on, and a passed one does not", () => {
  const local = CHALLENGES.filter((c) => c.map === road.map);
  const done = (c, completed) => ({ [c.id]: { version: c.version || 1, attempts: 1, completed, best_score: null } });
  const records = { ...done(local[0], true), ...done(local[2], false) };
  const picked = roadTestWarmUps(road, CHALLENGES, records);
  assert.deepEqual(
    picked.map((c) => c.id),
    [local[2].id, local[1].id, local[3].id],
  );
  const warmUps = picked.map((c) => ({ title: c.title, href: `/?challenge=${c.id}` }));
  const failed = examinerSheet(road, marked, () => new Element("li"), { history, warmUps });
  assert.deepEqual(
    failed
      .one("examiner-warm-ups")
      .all((n) => n.tag === "a")
      .map((a) => [a.textContent, a.attributes.href]),
    warmUps.map((w) => [w.title, w.href]),
  );
  assert.equal(examinerSheet(road, arrived(), () => new Element("li"), { warmUps }).one("examiner-warm-ups"), null);
});

test("A clean sheet has no review lines, and a first attempt no history line", () => {
  const node = examinerSheet(road, arrived(), () => new Element("li"));
  assert.equal(node.attributes["data-result"], "pass");
  for (const name of [
    "examiner-weakest",
    "examiner-attempts",
    "examiner-recurring",
    "examiner-repeats",
    "examiner-timeline",
  ])
    assert.equal(node.one(name), null, name);
  assert.equal(node.every("examiner-category-advice").length, 0);
  assert.ok(node.button("Export CSV"));
});
