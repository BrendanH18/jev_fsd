// Third-thousand batch, leaderboard and demo: the leaderboard's statistics (static/js/lab/results-stats.js)
// and your practice beside the models (static/js/lab/results-you.js), on a small hand-made matrix and
// on the committed results.
import assert from "./safe_assert.mjs";
import { readFileSync } from "node:fs";

const stats = await import("../static/js/lab/results-stats.js");
const you = await import("../static/js/lab/results-you.js");
const results = await import("../static/js/lab/results.js");

const pass = (time_s, extra = {}) => ({ pass: true, time_s, failures: [], ...extra });
const fail = (time_s, failures, extra = {}) => ({ pass: false, time_s, failures, ...extra });
const drivers = ["rules", "jev", "haiku"];
const rows = [
  {
    id: "a",
    map: "kits",
    cells: [
      pass(10, { s: 80, incident_counts: { collisions: 0, hard_brakes: 2 } }),
      pass(12, { s: 90 }),
      fail(20, ["collision"], { incident_counts: { collisions: 1, hard_brakes: 1 } }),
    ],
  },
  { id: "b", map: "kits", cells: [pass(30), fail(31, ["red light", "collision"]), fail(32, ["collision"])] },
  { id: "c", map: "ott", cells: [pass(5), pass(5, { incident_counts: { hard_brakes: 3 } }), pass(7)] },
  { id: "d", map: "ott", cells: [fail(40, ["stuck"]), null, pass(9)] },
  { id: "e", map: "ott", cells: [null, null, pass(1)] },
];

// The Wilson interval of a pass fraction.
{
  const interval = stats.passInterval(57, 62);
  assert.ok(interval.low > 0.82 && interval.low < 0.83, String(interval.low));
  assert.ok(interval.high > 0.96 && interval.high < 0.97, String(interval.high));
  const perfect = stats.passInterval(5, 5);
  assert.ok(Math.abs(perfect.high - 1) < 1e-9 && perfect.low > 0.56 && perfect.low < 0.57);
  assert.equal(stats.passInterval(0, 0), null);
  assert.equal(stats.passInterval(3, 2), null);
  assert.equal(stats.passInterval(1.5, 2), null);
  assert.equal(stats.passIntervalText({ passed: 57, total: 62 }), "95% interval 82 to 97% over 62 drives");
  assert.equal(stats.passIntervalText({ passed: 1, total: 1 }), "95% interval 21 to 100% over 1 drive");
  assert.equal(stats.passIntervalText(null), null);
}

// Competition ranks with ties.
{
  const f = (passed, total = 62) => ({ passed, total });
  const ranks = stats.rankDrivers([
    { id: "a", challenges: f(57), open: null },
    { id: "b", challenges: f(62), open: f(60) },
    { id: "c", challenges: f(62), open: f(61) },
    { id: "d", challenges: f(57), open: null },
    { id: "e", challenges: null, open: f(10) },
    { id: "f", challenges: null, open: null },
  ]);
  assert.deepEqual([...ranks].map(([id, entry]) => `${id}:${stats.rankText(entry)}`).sort(), [
    "a:=3",
    "b:#2",
    "c:#1",
    "d:=3",
    "e:#5",
  ]);
  assert.equal(ranks.has("f"), false);
  assert.equal(stats.rankText(undefined), "");
}

// What a pass cost.
assert.equal(stats.costPerPass({ cost_usd: 1.24, passed: 62 }), 0.02);
assert.equal(stats.costPerPass({ cost_usd: 0, passed: 5 }), null);
assert.equal(stats.costPerPass({ cost_usd: 2, passed: 0 }), null);
assert.equal(stats.costPerPass(null), null);
assert.equal(stats.smallMoneyText(0.02), "$0.02");
assert.equal(stats.smallMoneyText(0.0034), "$0.0034");
assert.equal(stats.smallMoneyText(0), "$0");
assert.equal(stats.smallMoneyText(Number.NaN), "n/a");

// Durations and per-driver time.
assert.equal(stats.durationText(42), "42 s");
assert.equal(stats.durationText(185), "3 min 05 s");
assert.equal(stats.durationText(3725), "1 h 02 min");
assert.equal(stats.durationText(-1), "n/a");
assert.deepEqual(
  stats.matrixTimes(rows, drivers).map((entry) => [entry.driver, entry.timed, entry.total_s, entry.median_s]),
  [
    ["rules", 4, 85, 20],
    ["jev", 3, 48, 12],
    ["haiku", 5, 69, 9],
  ],
);
assert.equal(stats.matrixTimes([], drivers)[0].median_s, null);

// The quickest passing driver of a row.
assert.deepEqual(
  rows.map((row) => stats.fastestIndex(row.cells)),
  [0, -1, -1, -1, -1],
);

// Failure reasons.
assert.deepEqual(stats.failureTally(rows), [
  { reason: "collision", count: 3, drives: 2 },
  { reason: "red light", count: 1, drives: 1 },
  { reason: "stuck", count: 1, drives: 1 },
]);
assert.equal(stats.failureTally(rows, 1).length, 1);

// Passes by group.
assert.deepEqual(
  stats.groupBreakdown(rows, drivers, (row) => row.map),
  [
    {
      key: "kits",
      rows: 2,
      cells: [
        { passed: 2, total: 2 },
        { passed: 1, total: 2 },
        { passed: 0, total: 2 },
      ],
    },
    {
      key: "ott",
      rows: 3,
      cells: [
        { passed: 1, total: 2 },
        { passed: 1, total: 1 },
        { passed: 3, total: 3 },
      ],
    },
  ],
);
assert.equal(stats.groupBreakdown(rows, drivers, () => null).length, 0);

// Incidents.
{
  const incidents = stats.incidentTotals(rows, drivers);
  assert.deepEqual(incidents.kinds, ["collisions", "hard_brakes"]);
  assert.deepEqual(incidents.drivers, [
    { driver: "rules", drives: 1, counts: { collisions: 0, hard_brakes: 2 } },
    { driver: "jev", drives: 1, counts: { hard_brakes: 3 } },
    { driver: "haiku", drives: 1, counts: { collisions: 1, hard_brakes: 1 } },
  ]);
  assert.equal(stats.incidentLabel("hard_brakes"), "hard brakes");
}

// Agreement.
assert.deepEqual(stats.consensus(rows), { all: 1, none: 0, split: 3, compared: 4 });

// Lone passes and failures.
assert.deepEqual(stats.uniqueOutcomes(rows, drivers), [
  { driver: "rules", onlyPass: ["b"], onlyFail: [] },
  { driver: "jev", onlyPass: [], onlyFail: [] },
  { driver: "haiku", onlyPass: [], onlyFail: ["a"] },
]);

// Head to head.
{
  const outcome = stats.headToHead(rows, 0, 1, (cell) => cell.s ?? null);
  assert.equal(outcome.shared, 3);
  assert.equal(outcome.both, 2);
  assert.equal(outcome.neither, 0);
  assert.deepEqual(outcome.onlyFirst, ["b"]);
  assert.deepEqual(outcome.onlySecond, []);
  assert.equal(outcome.score_delta, -10);
  assert.equal(outcome.scored, 1);
  assert.equal(outcome.time_delta_s, -1);
  assert.equal(
    stats.headToHeadText(outcome, "Rules", "Jev"),
    "3 shared drives · both passed 2 · only Rules passed 1 · only Jev passed 0 · neither passed 0 · mean score −10.0 for Rules · mean time −1.0 s for Rules.",
  );
  const none = stats.headToHead([rows[4]], 0, 1);
  assert.equal(stats.headToHeadText(none, "Rules", "Jev"), "Rules and Jev share no measured drive in the rows shown.");
}

// The compared pair in the address.
assert.equal(stats.pairParam("a", "b"), "a~b");
assert.equal(stats.pairParam("a", "a"), "");
assert.equal(stats.pairParam("", "b"), "");
assert.deepEqual(stats.readPair("a~b", ["a", "b"]), ["a", "b"]);
for (const bad of ["a~a", "a~c", "a~b~c", "a", null]) assert.equal(stats.readPair(bad, ["a", "b"]), null);

// What the open track changed.
{
  const guarded = {
    drivers: ["rules", "jev"],
    rows: [
      { id: "a", cells: [pass(1), pass(1)] },
      { id: "b", cells: [pass(1), fail(1, ["x"])] },
    ],
  };
  const open = {
    drivers: ["jev", "haiku"],
    rows: [
      { id: "a", cells: [fail(1, ["x"]), pass(1)] },
      { id: "b", cells: [pass(1), pass(1)] },
      { id: "z", cells: [pass(1), pass(1)] },
    ],
  };
  assert.deepEqual(stats.trackChanges(guarded, open), [{ driver: "jev", compared: 2, gained: ["b"], lost: ["a"] }]);
}

// The city grid by weather and by map.
{
  const run = (passed, total) => ({ passed, total });
  const grid = [
    { map: "kits", weather: "dry", cells: [run(12, 12), run(10, 12)] },
    { map: "kits", weather: "rain", cells: [run(11, 12), null] },
    { map: "ott", weather: "dry", cells: [run(2, 2), run(1, 2)] },
  ];
  const { weather, map } = stats.cityBreakdowns(grid, ["rules", "jev"]);
  assert.deepEqual(
    weather.map((group) => [group.key, group.rows, ...group.cells.map((cell) => `${cell.passed}/${cell.total}`)]),
    [
      ["dry", 2, "14/14", "11/14"],
      ["rain", 1, "11/12", "0/0"],
    ],
  );
  assert.deepEqual(
    map.map((group) => [group.key, ...group.cells.map((cell) => `${cell.passed}/${cell.total}`)]),
    [
      ["kits", "23/24", "10/12"],
      ["ott", "2/2", "1/2"],
    ],
  );
}

// How long ago, and the status line.
{
  const now = Date.parse("2026-12-03T12:00:00Z");
  assert.equal(stats.relativeDayText("2026-12-03", now), "today");
  assert.equal(stats.relativeDayText("2026-12-02", now), "yesterday");
  assert.equal(stats.relativeDayText("2026-11-21", now), "12 days ago");
  assert.equal(stats.relativeDayText("2026-08-01", now), "4 months ago");
  assert.equal(stats.relativeDayText("2023-12-01", now), "3 years ago");
  assert.equal(stats.relativeDayText("2026-12-10", now), "dated in the future");
  assert.equal(stats.relativeDayText("soon", now), null);
  assert.equal(stats.daysSince("2026-11-21", now), 12);
  assert.equal(
    stats.statusText(
      "Legacy results",
      [
        { driver: "a", date: "2026-11-11" },
        { driver: "b", date: "2026-11-21" },
        { driver: "a", date: "2026-11-21" },
      ],
      now,
    ),
    "Legacy results · 3 committed runs, 2026-11-11 to 2026-11-21 · 2 drivers · newest run 12 days ago.",
  );
  assert.equal(stats.statusText("Suite v9", [], now), "Suite v9 · 0 committed runs · 0 drivers.");
  assert.equal(
    stats.statusText("Suite v9", [{ driver: "a", date: "2026-12-03" }], now),
    "Suite v9 · 1 committed run, 2026-12-03 · 1 driver · newest run today.",
  );
}

// Your practice beside the models.
{
  const mine = { a: "completed", b: "attempted", c: "untried", d: "passed" };
  const status = (row) => mine[row.id] ?? null;
  const isModel = (index) => index > 0;
  const versus = you.youVersus(rows, status, isModel);
  assert.deepEqual(versus, { known: 4, done: 2, attempted: 1, untried: 1, beat: ["a"], unbeaten: ["b"] });
  assert.equal(
    you.youVersusText(versus),
    "You have completed 2 of 4 on this browser · 1 tried and not yet completed · of the 2 a published model failed, you have completed 1.",
  );
  assert.equal(you.youVersusText(you.youVersus(rows, () => null)), null);
  assert.deepEqual(
    rows.map((row) => you.beatModel(row, status, isModel)),
    [true, false, false, false, false],
  );
  // (Rules failed "d", but Rules is not a model: completing it beats no model)
  assert.equal(you.beatModel(rows[3], status), true);
  assert.deepEqual(you.nextToTry(rows, status), { id: "b", failed: 2, measured: 3, untried: false });
  assert.deepEqual(
    you.nextToTry(rows, (row) => (row.id === "b" ? "completed" : status(row))),
    { id: "c", failed: 0, measured: 3, untried: true },
  );
  assert.equal(
    you.nextToTry(rows, () => "completed"),
    null,
  );
}

// The committed results: every statistic runs on the published matrix and agrees with its own totals.
{
  const data = results.checkResults(JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8")));
  const version = results.defaultSuite(data);
  const matrix = results.challengeMatrix(data, "challenges", version);
  assert.ok(matrix.rows.length >= 60 && matrix.drivers.length >= 3);
  const agreement = stats.consensus(matrix.rows);
  assert.equal(agreement.all + agreement.none + agreement.split, agreement.compared);
  const byMap = stats.groupBreakdown(matrix.rows, matrix.drivers, (row) => row.map);
  assert.equal(
    byMap.reduce((sum, group) => sum + group.rows, 0),
    matrix.rows.length,
  );
  matrix.runs.forEach((run, index) => {
    assert.equal(
      byMap.reduce((sum, group) => sum + group.cells[index].passed, 0),
      run.passed,
      run.driver,
    );
  });
  const summary = results.summary(data, version);
  const ranks = stats.rankDrivers(summary.drivers);
  assert.ok([...ranks.values()].some((entry) => entry.rank === 1));
  const changes = stats.trackChanges(matrix, results.challengeMatrix(data, "open", version));
  // (Rules and the cautious agent keep to the unflagged manoeuvres: the open track changes nothing)
  for (const entry of changes.filter((change) => ["rules", "cautious"].includes(change.driver)))
    assert.equal(entry.gained.length + entry.lost.length, 0, entry.driver);
  const grid = results.cityGrid(data, version);
  const { weather } = stats.cityBreakdowns(grid.rows, grid.drivers);
  assert.ok(weather.some((group) => group.key === "dry"));
}

// The runs published since this browser last opened the page.
{
  const kept = new Map();
  const store = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  const run = (driver, file) => ({ driver, sources: [`data/runs/${file}.json`] });
  const before = { rows: [run("jev", "a"), run("rules", "b")] };
  const after = { rows: [...before.rows, run("jev", "c"), run("haiku", "d")] };
  assert.equal(you.newRuns(before, store).length, 0);
  assert.equal(you.newRuns(before, store).length, 0);
  const fresh = you.newRuns(after, store);
  assert.equal(
    you.newRunsText(fresh, (id) => id.toUpperCase()),
    "2 runs are new since your last visit: JEV, HAIKU.",
  );
  assert.equal(you.newRunsText(you.newRuns(after, store), String), null);
  assert.equal(you.newRuns(after, { getItem: () => "{broken" }).length, 0);
}

console.log("k3 leaderboard-demo stats: ok");
