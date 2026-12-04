// The challenge library's third-thousand additions (you-vs-models): practice at a glance (totals,
// milestones, activity, breakdowns, what to retry or refresh), your set against the published drivers',
// the library's smaller aids (search exclusion, relaxations, resume, readiness, backup errors, restore
// effect) and practice goals. Pure functions and a minimal DOM; published rows are made up.
// node --experimental-default-type=module scripts/test_k3_you-vs-models_library.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { blobs, copied } from "./k3_you-vs-models_dom.mjs";

const { CHALLENGES, COMPOUND_DRIVES } = await import("../static/js/lab/challenges.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const {
  PRACTICE_BACKUP_FORMAT,
  PRACTICE_KEY,
  challengeCity,
  filterChallenges,
  importPracticeBackup,
  previewPracticeBackup,
} = await import("../static/js/lab/practice.js");
const stats = await import("../static/js/lab/practice-stats.js");
const set = await import("../static/js/lab/versus-set.js");
const { goalCandidates, goalShare, makeGoal, suggestGoal } = await import("../static/js/lab/practice-goals.js");
const notes = await import("../static/js/lab/practice-notes.js");
const { dayLine, practiceSummary } = await import("../static/js/ui/practice-summary.js");

const [first, second, third, fourth] = CHALLENGES;
const NOW = Date.parse("2026-12-03T12:00:00Z");
const at = (daysAgo, hour = 12) => new Date(NOW - daysAgo * 86_400_000 + (hour - 12) * 3_600_000).toISOString();
const rec = (c, completed, attempts, last_at, best_score = completed ? 88 : null) => ({
  [c.id]: { version: c.version || 1, attempts, completed, best_score, last_at },
});
const records = {
  ...rec(first, true, 2, at(40), 93),
  ...rec(second, false, 5, at(3)),
  ...rec(third, false, 2, at(1)),
  ...rec(fourth, true, 1, at(2), 71),
};
const storage = (initial = {}) => {
  const entries = new Map(Object.entries(initial));
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: (key) => entries.delete(key),
  };
};

test("Totals count attempts, drives tried and completed, and the mean best clean score", () => {
  const totals = stats.practiceTotals(CHALLENGES, records);
  assert.deepEqual(totals, {
    total: CHALLENGES.length,
    attempts: 10,
    tried: 4,
    completed: 2,
    clean_rate: 0.5,
    mean_best: 82,
  });
  assert.equal(
    stats.practiceTotalsText(totals),
    "10 attempts on 4 challenges · 2 completed cleanly (50% of those tried) · mean best clean score 82/100",
  );
  assert.equal(stats.practiceTotalsText(stats.practiceTotals(CHALLENGES, {})), "No recorded manual attempts yet.");
  // (a record of an earlier authored version does not count)
  const old = { [first.id]: { ...records[first.id], version: (first.version || 1) + 1 } };
  assert.equal(stats.practiceTotals(CHALLENGES, old).tried, 0);
  assert.equal(stats.outdatedRecord(first, old), true);
  assert.equal(stats.outdatedRecord(first, records), false);
  assert.equal(stats.outdatedRecord(CHALLENGES.at(-1), records), false);
});

test("The next milestone, the cities completed and the grades are named", () => {
  assert.deepEqual(stats.nextMilestone(0, 60), { target: 1, remaining: 1, all: false });
  assert.deepEqual(stats.nextMilestone(7, 60), { target: 10, remaining: 3, all: false });
  assert.deepEqual(stats.nextMilestone(50, 60), { target: 60, remaining: 10, all: true });
  assert.equal(stats.nextMilestone(60, 60), null);
  assert.equal(stats.milestoneText(stats.nextMilestone(7, 60)), "Next milestone: 10 clean arrivals (3 to go)");
  assert.equal(stats.milestoneText(stats.nextMilestone(59, 60)), "1 clean arrival to complete every challenge");
  assert.equal(stats.milestoneText(null), "Every challenge completed cleanly.");
  const everything = Object.assign({}, ...CHALLENGES.map((c) => rec(c, true, 1, at(1))));
  const cities = stats.citiesCompleted(CHALLENGES, everything);
  assert.equal(cities.done.length, cities.total);
  assert.equal(cities.done.includes(challengeCity(first)), true);
  assert.deepEqual(stats.citiesCompleted(CHALLENGES, {}).done, []);
  assert.deepEqual(stats.gradeCounts(CHALLENGES, records), { A: 1, B: 0, C: 1, D: 0, E: 0 });
  assert.equal(stats.gradeCountsText(stats.gradeCounts(CHALLENGES, records)), "Best clean scores: 1 A, 1 C");
  assert.equal(stats.gradeCountsText(stats.gradeCounts(CHALLENGES, {})), null);
});

test("Activity: today, the last seven days, the longest streak and a streak at risk", () => {
  const times = [at(0), at(0, 13), at(1), at(2), at(5), at(9), at(10), at(11), at(12)];
  const week = stats.weekActivity(times, NOW);
  assert.deepEqual(
    week.map((day) => day.count),
    [0, 1, 0, 0, 1, 1, 2],
  );
  assert.equal(week.at(-1).today, true);
  assert.equal(stats.weekActivityText(week), "Last 7 days: 5 manual challenge drives on 4 days");
  assert.equal(stats.weekActivityText(stats.weekActivity([], NOW)), "Last 7 days: no manual challenge drives");
  assert.equal(stats.longestStreak(times), 4);
  assert.equal(stats.longestStreak([]), 0);
  assert.equal(stats.streakAtRisk([at(1), at(2), at(3)], NOW), 3);
  assert.equal(stats.streakAtRisk([at(0), at(1), at(2)], NOW), 0);
  assert.equal(stats.streakAtRisk([at(1)], NOW), 0);
  const reports = [
    { driver: "manual", config: { challenge: first.id }, started_at: at(0), ok: true },
    { driver: "manual", config: { challenge: second.id }, started_at: at(0, 13), ok: false },
    { driver: "rules", config: { challenge: second.id }, started_at: at(0), ok: true },
    { driver: "manual", config: {}, started_at: at(0), ok: true },
    { driver: "manual", config: { challenge: first.id }, started_at: at(1), ok: true },
  ];
  const today = stats.todaySummary(reports, (r) => ({ pass: r.ok }), NOW);
  assert.deepEqual(today, { drives: 2, passed: 1 });
  assert.equal(stats.todaySummaryText(today), "Today: 2 manual challenge drives, 1 passed");
  assert.equal(stats.todaySummaryText({ drives: 0, passed: 0 }), null);
});

test("Progress is split by skill, weather, time, city and province", () => {
  for (const key of Object.keys(stats.BREAKDOWNS)) {
    const groups = stats.progressBy(CHALLENGES, records, key);
    assert.ok(groups.length > 0, key);
    const valued = (list) => list.filter((c) => stats.BREAKDOWNS[key].value(c)).length;
    assert.equal(
      groups.reduce((n, g) => n + g.completed, 0),
      valued([first, fourth]),
      key,
    );
    assert.equal(
      groups.reduce((n, g) => n + g.tried, 0),
      valued([first, second, third, fourth]),
      key,
    );
    // (most complete first)
    const shares = groups.map((g) => g.completed / g.total);
    assert.deepEqual(
      shares,
      [...shares].sort((a, b) => b - a),
      key,
    );
  }
  assert.equal(
    stats.progressBy(CHALLENGES, {}, "weather").reduce((n, g) => n + g.total, 0),
    CHALLENGES.length,
  );
  assert.deepEqual(stats.progressBy(CHALLENGES, records, "nothing"), []);
});

test("What to retry, refresh and resume", () => {
  assert.deepEqual(
    stats.stubbornChallenges(CHALLENGES, records).map((entry) => [entry.challenge.id, entry.attempts]),
    [
      [second.id, 5],
      [third.id, 2],
    ],
  );
  assert.deepEqual(
    stats.staleChallenges(CHALLENGES, records, NOW).map((entry) => [entry.challenge.id, entry.days]),
    [[first.id, 40]],
  );
  assert.equal(stats.resumeChallenge(CHALLENGES, records).id, third.id);
  assert.equal(stats.resumeChallenge(CHALLENGES, rec(first, true, 1, at(1))), null);
  assert.equal(
    stats.nextReason(second, null, records),
    "Suggested because you attempted it and have not completed it cleanly.",
  );
  assert.equal(stats.nextReason(CHALLENGES.at(-1), null, records), "Suggested because you have not tried it.");
  const neighbour = CHALLENGES.find((c) => c.id !== first.id && challengeCity(c) === challengeCity(first));
  assert.equal(
    stats.nextReason(neighbour, first, {}),
    `Suggested because you have not tried it, and it is in ${challengeCity(first)} too.`,
  );
  assert.equal(stats.nextReason(null, first, records), null);
});

test("Road tests: readiness from the local challenges, and a line per test", () => {
  const road = ROAD_TESTS.find((t) => CHALLENGES.some((c) => c.map === t.map));
  const local = CHALLENGES.filter((c) => c.map === road.map);
  const none = stats.roadTestReadiness(road, CHALLENGES, {});
  assert.deepEqual(none, { completed: 0, total: local.length });
  assert.equal(
    stats.roadTestReadinessText(road, none),
    `Warm-up: 0 of ${local.length} ${challengeCity(road)} challenges completed cleanly`,
  );
  const all = Object.assign({}, ...local.map((c) => rec(c, true, 1, at(1))));
  assert.equal(
    stats.roadTestReadinessText(road, stats.roadTestReadiness(road, CHALLENGES, all)),
    `Warm-up done: all ${local.length} ${challengeCity(road)} challenges completed cleanly`,
  );
  assert.equal(stats.roadTestReadiness({ map: "nowhere" }, CHALLENGES, {}), null);
  const taken = ROAD_TESTS[0];
  const saved = {
    [taken.id]: {
      version: taken.version || 1,
      attempts: 3,
      passes: 1,
      best: { pass: true, demerits: 4, fails: 0, at: at(2) },
      last_at: at(1),
    },
  };
  const lines = stats.roadTestLines(ROAD_TESTS, saved);
  assert.equal(lines[0], `${taken.title}: passed 1 of 3 attempts, best a pass with 4 demerits`);
  assert.equal(lines[1], `${ROAD_TESTS[1].title}: not taken yet`);
});

test("Search leaves out a term with a leading minus, and an empty result offers what to relax", () => {
  const all = filterChallenges(CHALLENGES, { query: "" }).length;
  const word = first.weather;
  const without = filterChallenges(CHALLENGES, { query: `-${word}` });
  assert.equal(without.length, all - filterChallenges(CHALLENGES, { query: word }).length);
  assert.equal(
    without.some((c) => c.weather === word),
    false,
  );
  // (a filter set that shows nothing: the city alone, or the impossible search alone, would show some)
  const filters = { query: "zzzz-not-a-word", city: challengeCity(first), progress: "completed" };
  assert.equal(filterChallenges(CHALLENGES, filters, records).length, 0);
  const relax = stats.relaxations(CHALLENGES, filters, records);
  assert.deepEqual(
    relax.map((entry) => entry.key),
    ["query"],
  );
  assert.equal(relax[0].count, filterChallenges(CHALLENGES, { ...filters, query: "" }, records).length);
  assert.deepEqual(stats.relaxations(CHALLENGES, {}, records), []);
});

test("Keys, notes and the progress summary", () => {
  assert.equal(stats.librarySearchKey({ key: "/", target: { tagName: "BODY" } }), true);
  assert.equal(stats.librarySearchKey({ key: "/", target: { tagName: "INPUT" } }), false);
  assert.equal(stats.librarySearchKey({ key: "/", ctrlKey: true, target: {} }), false);
  assert.equal(stats.librarySearchKey({ key: "a", target: {} }), false);
  assert.equal(stats.driverNoteText("manual"), null);
  assert.equal(
    stats.driverNoteText("jev", "Jev"),
    "Drives by Jev are not recorded as your practice or as your road-test attempts.",
  );
  const text = stats.progressSummaryText({
    challenges: CHALLENGES,
    records,
    tests: ROAD_TESTS,
    testsPassed: 1,
    times: [at(1), at(2)],
    now: NOW,
  });
  const done = stats.citiesCompleted(CHALLENGES, records).done;
  assert.deepEqual(text.split("\n"), [
    `Drive lab practice: 2 of ${CHALLENGES.length} challenges completed cleanly`,
    "10 attempts on 4 challenges · 2 completed cleanly (50% of those tried) · mean best clean score 82/100",
    `1 of ${ROAD_TESTS.length} road tests passed`,
    ...(done.length ? [`Cities completed: ${done.join(", ")}`] : []),
    "Best clean scores: 1 A, 1 C",
    "Last 7 days: 2 manual challenge drives on 2 days",
    "Longest practice streak in the saved drives: 2 days",
  ]);
});

test("The wrong file is named when restoring, and a restore shows its effect on the totals", () => {
  const store = storage();
  const refuse = (data, pattern) => assert.throws(() => importPracticeBackup(data, store, () => true), pattern);
  refuse([{ started_at: at(1), title: "A drive" }], /exported drive history, not a practice backup/);
  refuse({ started_at: at(1), categories: {} }, /exported drive report, not a practice backup/);
  refuse(
    { format: "jev-practice-backup/2", practice: {}, road_tests: {} },
    /uses jev-practice-backup\/2, which this version cannot read/,
  );
  refuse({ format: "something" }, /Unsupported backup format/);
  refuse([], /must be a JSON object/);
  const saved = storage({
    [PRACTICE_KEY]: JSON.stringify({ ...rec(first, true, 2, at(40), 93), ...rec(second, false, 5, at(3)) }),
  });
  const backup = { format: PRACTICE_BACKUP_FORMAT, practice: { ...rec(second, true, 6, at(1), 80) }, road_tests: {} };
  const effect = stats.restoreEffect(previewPracticeBackup(backup, saved));
  assert.deepEqual(effect, {
    completed: { before: 1, after: 1 },
    passed: { before: 0, after: 0 },
    attempts: { before: 7, after: 6 },
  });
  assert.equal(
    stats.restoreEffectText(effect),
    "After restoring: challenges completed cleanly 1 (unchanged) · road tests passed 0 (unchanged) · recorded attempts 6 (now 7).",
  );
});

test("Today's drives are the same all day, marked when driven, and every challenge comes round", () => {
  const ids = (now, saved = {}) => stats.drivesOfTheDay(CHALLENGES, saved, now).map((d) => d.challenge.id);
  const midday = new Date(2026, 11, 3, 12).getTime();
  const today = ids(midday);
  assert.equal(new Set(today).size, 3);
  assert.deepEqual(ids(new Date(2026, 11, 3, 23, 30).getTime()), today);
  const seen = new Set();
  for (let day = 0; day < CHALLENGES.length / 3; day++) for (const id of ids(midday + day * 86_400_000)) seen.add(id);
  assert.equal(seen.size, CHALLENGES.length);
  const chosen = CHALLENGES.find((c) => c.id === today[1]);
  const driven = (last_at) =>
    stats.drivesOfTheDay(CHALLENGES, rec(chosen, false, 1, last_at), midday).map((d) => d.driven);
  assert.deepEqual(driven(new Date(midday).toISOString()), [false, true, false]);
  assert.deepEqual(driven(new Date(midday - 86_400_000).toISOString()), [false, false, false]);
  const line = dayLine({
    challenges: CHALLENGES,
    records: rec(chosen, false, 1, new Date(midday).toISOString()),
    link: (c) => `/?challenge=${c.id}`,
    now: midday,
  });
  assert.deepEqual(
    line.every("practice-summary-link").map((a) => a.attributes.href),
    today.map((id) => `/?challenge=${id}`),
  );
  assert.equal(line.textContent.includes(`${chosen.title} (driven today)`), true);
  assert.deepEqual(stats.drivesOfTheDay([], {}, midday), []);
});

test("The challenges shown copy as one titled link per line", () => {
  assert.equal(
    stats.challengeLinks([first, second], (c) => `https://example.test/?challenge=${c.id}`),
    [first, second].map((c) => `${c.title}: https://example.test/?challenge=${c.id}`).join("\n"),
  );
});

test("A note on a challenge is kept, trimmed, replaced and removed, apart from practice progress", () => {
  const store = storage({ [PRACTICE_KEY]: "untouched" });
  assert.deepEqual(notes.readNotes(store), {});
  assert.equal(notes.saveNote(first.id, "  Cover the brake\n past the vans. ", store), true);
  assert.equal(notes.saveNote(second.id, "x".repeat(notes.NOTE_LIMIT + 50), store), true);
  assert.equal(notes.readNotes(store)[first.id], "Cover the brake past the vans.");
  assert.equal(notes.readNotes(store)[second.id].length, notes.NOTE_LIMIT);
  notes.saveNote(first.id, " ", store);
  assert.deepEqual(Object.keys(notes.readNotes(store)), [second.id]);
  assert.equal(store.getItem(PRACTICE_KEY), "untouched");
  assert.deepEqual(notes.readNotes(storage({ [notes.NOTES_KEY]: "{broken" })), {});
  const full = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(notes.saveNote(first.id, "text", full), false);
});

// ---- Your set against the published drivers ----

const cells = (...passes) => passes.map((pass, i) => ({ id: ["rules", "jev"][i], label: ["Rules", "Jev"][i], pass }));
const verdicts = new Map([
  [first.id, cells(true, true)],
  [second.id, cells(true, false)],
  [third.id, cells(false, false)],
  [fourth.id, cells(true, false)],
  [CHALLENGES[4].id, cells(true, true)],
]);

test("Published verdicts come from the guarded challenge run of the leaderboard's suite", () => {
  const run = (driver, passes, extra = {}) => ({
    driver,
    suite: "challenges",
    date: "2026-11-20",
    drives: passes.map((pass, i) => ({ id: CHALLENGES[i].id, map: CHALLENGES[i].map, pass })),
    failed: [],
    ...extra,
  });
  const data = {
    drivers: { rules: { label: "Rules", kind: "rules" }, jev: { label: "Jev", kind: "jev" } },
    rows: [
      run("rules", [true, true, false]),
      run("jev", [true, false, false]),
      run("jev", [false, false, false], { suite: "open", track: "open" }),
    ],
  };
  const map = set.publishedVerdicts(data);
  assert.equal(map.size, 3);
  assert.deepEqual(map.get(second.id), [
    { id: "rules", label: "Rules", pass: true, time_s: null },
    { id: "jev", label: "Jev", pass: false, time_s: null },
  ]);
  assert.deepEqual(set.versusSetDrivers(map), [
    { id: "rules", label: "Rules" },
    { id: "jev", label: "Jev" },
  ]);
});

test("The time to beat is the quickest published pass", () => {
  const timed = (label, pass, time_s) => ({ id: label.toLowerCase(), label, pass, time_s });
  assert.equal(
    set.timeToBeatText([timed("Rules", true, 61.72), timed("Jev", false, 40), timed("Haiku", true, 58.4)]),
    "Time to beat: 58.4 s (Haiku)",
  );
  assert.equal(set.timeToBeatText([timed("Jev", false, 40), timed("Rules", true, null)]), null);
  assert.equal(set.timeToBeatText(undefined), null);
});

test("A card's published tally, and the order hardest for published drivers first", () => {
  assert.equal(set.publishedTallyText(set.publishedTally(verdicts.get(first.id))), "All 2 published drivers passed");
  assert.equal(set.publishedTallyText(set.publishedTally(verdicts.get(second.id))), "1 of 2 published drivers passed");
  assert.equal(
    set.publishedTallyText(set.publishedTally(verdicts.get(third.id))),
    "No published driver passed (2 tried)",
  );
  assert.equal(set.publishedTally(undefined), null);
  assert.equal(set.publishedTallyText(null), null);
  assert.equal(set.failedByText(verdicts.get(second.id)), "Failed by Jev");
  assert.equal(set.failedByText(verdicts.get(first.id)), null);
  const order = set.sortByPublishedPasses(CHALLENGES.slice(0, 6), verdicts).map((c) => c.id);
  assert.equal(order[0], third.id);
  assert.deepEqual(new Set(order.slice(1, 3)), new Set([second.id, fourth.id]));
  // (a challenge nobody has published a drive of goes last)
  assert.equal(order.at(-1), CHALLENGES[5].id);
});

test("Head-to-head, what to catch up on and what nobody has passed", () => {
  const versus = set.headToHead(CHALLENGES, records, verdicts);
  const jev = versus.find((entry) => entry.id === "jev");
  assert.deepEqual(
    [jev.drives, jev.theirs, jev.yours, jev.both, jev.onlyYou, jev.onlyThem, jev.neither, jev.untried],
    [5, 2, 2, 1, 1, 0, 2, 1],
  );
  assert.equal(
    set.headToHeadText(jev),
    "Jev: on the 4 you have tried, you are ahead by 1 (both clean 1, only you 1, only Jev 0, neither 2)",
  );
  const rules = versus.find((entry) => entry.id === "rules");
  assert.match(set.headToHeadText(rules), /Rules is ahead by 1 /);
  assert.equal(
    set.headToHeadText({ label: "Jev", drives: 5, untried: 5, onlyYou: 0, onlyThem: 0 }),
    "Jev: you have not tried any of its 5 drives yet",
  );
  // (attempted ones first, then untried, in the library's order)
  assert.deepEqual(
    set.catchUp(CHALLENGES, records, verdicts, "rules").map((c) => c.id),
    [second.id, CHALLENGES[4].id],
  );
  assert.deepEqual(
    set.catchUp(CHALLENGES, records, verdicts, "jev").map((c) => c.id),
    [CHALLENGES[4].id],
  );
  assert.deepEqual(
    set.unbeaten(CHALLENGES, records, verdicts).map((c) => c.id),
    [third.id],
  );
});

test("The set exports as CSV: your status and attempts, then a column per driver", () => {
  const rows = set.versusSetRows(CHALLENGES.slice(0, 6), records, verdicts);
  const table = set.versusSetCsv(rows, set.versusSetDrivers(verdicts));
  assert.deepEqual(table.headers, ["Challenge ID", "Title", "You", "Your attempts", "Rules", "Jev"]);
  assert.deepEqual(table.rows[0], [first.id, first.title, "clean", 2, "pass", "pass"]);
  assert.deepEqual(table.rows[1], [second.id, second.title, "attempted", 5, "pass", "fail"]);
  assert.deepEqual(table.rows[5], [CHALLENGES[5].id, CHALLENGES[5].title, "untried", 0, "", ""]);
});

// ---- Practice goals ----

test("A goal has a share reached, a suggestion from the saved progress and the drives that move it", () => {
  assert.equal(goalShare(3, 10), 0.3);
  assert.equal(goalShare(12, 10), 1);
  assert.equal(goalShare(null, 10), null);
  const drives = [...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS];
  assert.deepEqual(suggestGoal(drives, storage()), makeGoal(drives, { objective: "clean", scope: "all", target: 1 }));
  const store = storage({ [PRACTICE_KEY]: JSON.stringify(records) });
  assert.deepEqual(suggestGoal(drives, store), makeGoal(drives, { objective: "clean", scope: "all", target: 5 }));
  assert.equal(suggestGoal(drives, storage({ [PRACTICE_KEY]: "not json" })), null);
  const goal = makeGoal(drives, { objective: "clean", scope: "all", target: 5 });
  const next = goalCandidates(goal, drives, store).map((d) => d.id);
  assert.equal(next.length, 3);
  assert.deepEqual(next.slice(0, 2), [second.id, third.id]);
  assert.equal(next.includes(first.id), false);
  const passes = makeGoal(drives, { objective: "passes", scope: "all", target: 2 });
  assert.deepEqual(
    goalCandidates(passes, drives, store).map((d) => d.id),
    ROAD_TESTS.slice(0, 3).map((t) => t.id),
  );
  assert.deepEqual(
    goalCandidates(makeGoal(drives, { objective: "attempts", scope: "all", target: 5 }), drives, store),
    [],
  );
  assert.deepEqual(goalCandidates(null, drives, store), []);
});

// ---- The panel ----

test("Practice at a glance draws the totals, the week, the breakdowns and you against the published drivers", async () => {
  const reports = [
    { driver: "manual", config: { challenge: second.id }, started_at: at(0) },
    { driver: "manual", config: { challenge: third.id }, started_at: at(1) },
    { driver: "manual", config: { challenge: third.id }, started_at: at(2) },
  ];
  const node = practiceSummary({
    challenges: CHALLENGES,
    records,
    tests: ROAD_TESTS,
    testRecords: {},
    testsPassed: 0,
    reports,
    verdictOf: () => ({ pass: false }),
    verdicts,
    link: (c) => `?challenge=${c.id}`,
    now: NOW,
  });
  assert.equal(node.tag, "details");
  assert.match(node.one("practice-summary-totals").textContent, /^10 attempts on 4 challenges/);
  assert.equal(node.one("practice-summary-milestone").textContent, "Next milestone: 5 clean arrivals (3 to go)");
  assert.equal(node.one("practice-summary-today").textContent, "Today: 1 manual challenge drive, 0 passed");
  assert.equal(node.one("practice-summary-week").textContent, "Last 7 days: 3 manual challenge drives on 3 days");
  assert.equal(node.every("practice-week-day").length, 7);
  assert.equal(node.every("practice-week-day").at(-1).has("today"), true);
  assert.equal(node.one("practice-summary-streak").textContent, "Longest practice streak in the saved drives: 3 days");
  assert.equal(node.one("practice-summary-grades").textContent, "Best clean scores: 1 A, 1 C");
  assert.equal(node.one("practice-summary-tests").children.length, ROAD_TESTS.length);
  assert.deepEqual(
    node.every("practice-breakdown").map((section) => section.attributes["data-breakdown"]),
    ["skill", "weather", "time"],
  );
  assert.equal(
    node.one("practice-summary-stubborn").find((n) => n.tag === "a").attributes.href,
    `?challenge=${second.id}`,
  );
  assert.match(node.one("practice-summary-stale").textContent, /\(40 days ago\)/);
  const versus = node.one("practice-versus");
  assert.deepEqual(
    versus.all((n) => n.tag === "li").map((li) => li.attributes["data-driver"]),
    ["rules", "jev"],
  );
  assert.equal(versus.one("practice-catch-up").textContent, `. Catch up on ${second.title}, ${CHALLENGES[4].title}`);
  assert.equal(node.one("practice-unbeaten").textContent.endsWith(third.title), true);
  await node.button("Copy summary").listeners.click();
  assert.match(copied.at(-1), /^Drive lab practice: 2 of /);
  assert.equal(node.one("practice-summary-status").textContent, "Summary copied.");
  const before = blobs.length;
  node.button("Export you against them (CSV)").listeners.click();
  assert.equal(blobs.length, before + 1);
  assert.match(await blobs.at(-1).text(), /Challenge ID,Title,You,Your attempts,Rules,Jev\r\n/);
});

test("Before the published results arrive the panel leaves the comparison out", () => {
  const node = practiceSummary({ challenges: CHALLENGES, records: {}, link: (c) => c.id, now: NOW });
  assert.equal(node.one("practice-versus"), null);
  assert.equal(node.button("Export you against them (CSV)"), null);
  assert.equal(node.one("practice-summary-totals").textContent, "No recorded manual attempts yet.");
  assert.equal(node.one("practice-summary-today"), null);
});
