// The drive report and its history, third-thousand additions (you-vs-models): values that never print
// as NaN, your record on a drive, this attempt against your best, category changes, the event tally
// and CSV, verdict counts, the practice filter, importing exported reports, new sort orders and keys;
// and scripts/practice_versus.mjs, your practice backup beside the published drivers offline.
// Pure functions and the script run as a command; no server, no browser.
// node --experimental-default-type=module scripts/test_k3_you-vs-models_history.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { parseArgs, versusCsv, versusMarkdown, versusReport, versusTable } from "./practice_versus.mjs";
import { CHALLENGES } from "../static/js/lab/challenges.js";
import { HISTORY_SORTS, personalBests, previousAttempt, sortHistory } from "../static/js/lab/drive-history.js";
import * as tools from "../static/js/lab/history-tools.js";
import { PRACTICE_BACKUP_FORMAT } from "../static/js/lab/practice.js";
import { cardCaption } from "../static/js/lab/share.js";

const drive = (started_at, score, elapsed_s, extra = {}) => ({
  driver: "manual",
  title: "Door zone",
  map: "Kitsilano",
  config: { challenge: "door-zone" },
  qualified: true,
  score,
  elapsed_s,
  started_at,
  ...extra,
});
const first = drive("2026-11-28T10:00:00Z", 70, 100, { ok: true });
const second = drive("2026-11-29T10:00:00Z", 85, 90, { ok: false });
const current = drive("2026-12-01T10:00:00Z", 80, 80, { ok: true });
const branch = drive("2026-11-30T10:00:00Z", 99, 60, { ok: true, branched: true });
const robot = drive("2026-11-30T11:00:00Z", 95, 70, { ok: true, driver: "rules" });
const other = drive("2026-11-30T12:00:00Z", 60, 50, {
  ok: true,
  title: "Snow stop",
  config: { challenge: "snow-stop" },
});
const history = [current, other, robot, branch, second, first];
const verdictOf = (r) => ({ pass: r.ok, failures: r.ok ? [] : ["red light"] });

test("A missing distance, time, speed or parking result prints a dash, never NaN", () => {
  assert.equal(tools.kmText(1234), "1.23 km");
  assert.equal(tools.kmText(Number.NaN), "— km");
  assert.equal(tools.clockText(75), "1:15");
  assert.equal(tools.clockText(undefined), "—");
  assert.equal(tools.peakText(52), "52 km/h peak");
  assert.equal(tools.peakText(null), "— km/h peak");
  assert.equal(tools.parkingText({ result: "parked", kerb_m: 0.24 }), " · parked, 24 cm from the kerb");
  assert.equal(tools.parkingText({ result: "parked" }), " · parked");
  assert.equal(tools.parkingText({ result: "not yet" }), "");
  assert.equal(tools.parkingText(null), "");
});

test("Your record on a drive counts only your own attempts at it as authored", () => {
  const record = tools.driveRecord(history, current, verdictOf);
  assert.deepEqual(record, { tries: 3, passed: 2, best: 85 });
  assert.equal(tools.driveRecordText(record), "Your saved drives of this one: 3 · 2 passed · best score 85");
  assert.equal(tools.driveRecord(history, other, verdictOf), null);
  assert.equal(
    tools.driveRecordText(tools.driveRecord(history, current)),
    "Your saved drives of this one: 3 · best score 85",
  );
  assert.equal(tools.driveRecordText(null), null);
});

test("This attempt is set against your best and your quickest clean arrival", () => {
  const change = tools.bestAttemptChange(history, current);
  assert.equal(change.best.started_at, second.started_at);
  assert.equal(tools.bestAttemptText(change), "5 points off your best score of this drive (85).");
  assert.equal(
    tools.bestAttemptText(tools.bestAttemptChange(history, { ...current, score: 86 })),
    "Your best score of this drive so far, 1 point above your earlier best of 85.",
  );
  assert.equal(
    tools.bestAttemptText(tools.bestAttemptChange(history, { ...current, score: 85 })),
    "Level with your best score of this drive (85).",
  );
  assert.equal(tools.bestAttemptChange(history, { ...current, qualified: false }), null);
  assert.equal(tools.bestAttemptChange(history, other), null);
  assert.equal(
    tools.quickestCleanText(tools.quickestClean(history, current, verdictOf)),
    "Your quickest clean arrival of this drive (1:20).",
  );
  assert.equal(
    tools.quickestCleanText(tools.quickestClean(history, first, verdictOf)),
    "Your quickest clean arrival of this drive is 1:20.",
  );
  // (the failed attempt is not a clean arrival; one clean arrival alone has nothing to compare)
  assert.equal(tools.quickestClean([second, first], second, verdictOf), null);
  assert.equal(tools.quickestCleanText(null), null);
});

test("Coaching categories are compared with the last try", () => {
  const changes = tools.categoryChanges(
    { categories: { safety: 90, legality: 70, comfort: 80, control: 60 } },
    { categories: { safety: 78, legality: 75, comfort: 80 } },
  );
  assert.deepEqual(
    changes.map((c) => [c.key, c.diff]),
    [
      ["safety", 12],
      ["legality", -5],
    ],
  );
  assert.equal(tools.categoryChangesText(changes), "By category since your last try: Safety +12, Road rules −5.");
  assert.equal(tools.categoryChangesText([]), null);
  assert.deepEqual(tools.categoryChanges({}, { categories: {} }), []);
});

test("Recorded events are counted by kind and exported as CSV", () => {
  const report = {
    incidents: [
      { type: "hard_brake", at_s: 3, at_m: 20, message: "Braked hard" },
      { type: "late_stop", at_s: 9.5, at_m: 70, message: "Stopped late" },
      { type: "hard_brake", at_s: 12 },
      {},
    ],
  };
  const tally = tools.incidentTally(report);
  assert.deepEqual(
    tally.map((t) => [t.label, t.count]),
    [
      ["hard brake", 2],
      ["late stop", 1],
      ["other", 1],
    ],
  );
  assert.equal(tools.incidentTallyText(tally), "hard brake ×2 · late stop · other");
  assert.equal(tools.incidentTallyText(tools.incidentTally({})), null);
  assert.deepEqual(tools.INCIDENT_CSV_HEADERS, ["At s", "At m", "Type", "Message"]);
  assert.deepEqual(tools.incidentCsvRows(report), [
    [3, 20, "hard_brake", "Braked hard"],
    [9.5, 70, "late_stop", "Stopped late"],
    [12, null, "hard_brake", null],
    [null, null, null, null],
  ]);
});

test("The list counts verdicts, filters by practice and says how full it is", () => {
  const counts = tools.verdictCounts([current, second, first, { free: true }], (r) => (r.free ? null : verdictOf(r)));
  assert.deepEqual(counts, { pass: 2, fail: 1 });
  assert.equal(tools.verdictCountsText(counts), "2 passed, 1 failed");
  assert.equal(tools.verdictCountsText({ pass: 0, fail: 0 }), "—");
  const eligible = (r) => r.driver === "manual" && !r.branched;
  assert.equal(tools.filterByPractice(history, "counts", eligible).length, 4);
  assert.deepEqual(
    tools.filterByPractice(history, "other", eligible).map((r) => r.started_at),
    [robot.started_at, branch.started_at],
  );
  assert.equal(tools.filterByPractice(history, "", eligible).length, history.length);
  assert.equal(tools.capacityText(3, 20), "Your last 20 drives are kept on this device (3 saved).");
  assert.match(tools.capacityText(20, 20), /^All 20 places are in use: your next drive replaces the oldest\./);
  assert.equal(tools.activeHistoryFilters({ query: "x", practice: "counts", sort: "newest", city: "" }), 2);
  assert.equal(tools.activeHistoryFilters({}), 0);
});

test("Exported reports merge into the saved ones without duplicates, newest first, within the limit", () => {
  const saved = [{ started_at: "2026-12-02T10:00:00Z", title: "A" }];
  const result = tools.mergeHistory(
    saved,
    [
      { started_at: "2026-12-02T10:00:00Z", title: "A" },
      { started_at: "2026-11-30T10:00:00Z", title: "B" },
      { started_at: "2026-12-03T10:00:00Z", title: "C" },
      { started_at: "2026-12-03T11:00:00Z", title: "D", bad: true },
      { title: "no start" },
      null,
    ],
    (r) => !r.bad,
    2,
  );
  assert.deepEqual(
    result.reports.map((r) => r.title),
    ["C", "A"],
  );
  assert.deepEqual([result.added, result.duplicates, result.unreadable, result.dropped], [1, 1, 3, 1]);
  assert.equal(
    tools.mergeHistoryText(result),
    "Imported 1 drive · 1 already saved · 3 could not be read · 1 older than the saved limit left out. Practice progress is unchanged.",
  );
  assert.equal(
    tools.mergeHistoryText(tools.mergeHistory(saved, "not a list", () => true, 20)),
    "Imported 0 drives. Practice progress is unchanged.",
  );
});

test("The report gives its start, the trend its direction, and arrow keys step between reports", () => {
  assert.match(tools.startedText("2026-12-03T14:02:00Z"), /^Started .*2026/);
  assert.equal(tools.startedText("never"), null);
  assert.equal(tools.trendWords([50, 60, 70, 80]), "rising");
  assert.equal(tools.trendWords([80, 70, 50, 40]), "falling");
  assert.equal(tools.trendWords([70, 71]), "steady");
  assert.equal(tools.trendWords([70]), null);
  const key = (name, extra = {}) => ({ key: name, target: { tagName: "BODY" }, ...extra });
  assert.equal(tools.neighbourStep(key("ArrowLeft")), -1);
  assert.equal(tools.neighbourStep(key("ArrowRight")), 1);
  assert.equal(tools.neighbourStep(key("ArrowUp")), 0);
  assert.equal(tools.neighbourStep(key("ArrowRight", { altKey: true })), 0);
  assert.equal(tools.neighbourStep(key("ArrowRight", { target: { tagName: "INPUT" } })), 0);
  assert.equal(tools.neighbourStep(key("ArrowRight", { target: { isContentEditable: true } })), 0);
});

test("History sorts by shortest time and by drive name", () => {
  assert.equal(HISTORY_SORTS.quickest, "Shortest time");
  assert.equal(HISTORY_SORTS.title, "Drive name");
  const untimed = drive("2026-12-02T10:00:00Z", 50, undefined);
  assert.deepEqual(
    sortHistory([current, untimed, other, second], "quickest").map((r) => r.elapsed_s),
    [50, 80, 90, undefined],
  );
  assert.deepEqual(
    sortHistory(history, "title").map((r) => r.title),
    ["Door zone", "Door zone", "Door zone", "Door zone", "Door zone", "Snow stop"],
  );
  // (within one drive the saved, newest-first order is kept)
  assert.equal(sortHistory(history, "title")[0].started_at, current.started_at);
});

test("The last try and the personal best compare like with like", () => {
  // (a later replay takeover is not the last try of the drive as authored)
  assert.equal(previousAttempt(history, current).report.started_at, second.started_at);
  assert.equal(
    previousAttempt(history, { ...branch, started_at: "2026-12-02T10:00:00Z" }).report.started_at,
    branch.started_at,
  );
  // (the best of the drive as authored is the 95, not the takeover's 99)
  const bests = personalBests(history);
  assert.equal(bests.has(robot), true);
  assert.equal(bests.has(branch), false);
  assert.equal(bests.size, 1);
  const modified = drive("2026-12-02T10:00:00Z", 100, 40, { modified: true });
  assert.equal(personalBests([modified, ...history]).has(modified), false);
});

test("The score card carries the challenge verdict", () => {
  assert.equal(cardCaption(current, { pass: true, failures: [] }), "CLEAN ARRIVAL · CHALLENGE PASSED");
  assert.equal(cardCaption(robot, { pass: true, failures: [] }), "CHALLENGE PASSED");
  assert.equal(
    cardCaption(current, { pass: false, failures: ["red light", "timeout"] }),
    "CHALLENGE NOT PASSED · RED LIGHT, TIMEOUT",
  );
  assert.equal(cardCaption({ config: {} }, { pass: true, failures: [] }), null);
  assert.equal(cardCaption(current, null), null);
});

test("A report lists every other saved drive of the same one and compares measurement by measurement", () => {
  // (the report just driven is in the history as a saved copy of itself)
  const saved = history.map((r) => ({ ...r }));
  const others = tools.otherAttempts(saved, current);
  assert.deepEqual(
    others.map((r) => r.started_at),
    [robot, branch, second, first].map((r) => r.started_at),
  );
  assert.deepEqual(tools.driveRecord(saved, current, verdictOf), { tries: 3, passed: 2, best: 85 });
  assert.match(tools.attemptLabel(robot), / · rules$/);
  assert.match(tools.attemptLabel(branch), / · you · replay branch$/);
  assert.match(tools.attemptLabel({ driver: "manual" }), /^Undated · you$/);
  const rows = tools.attemptRows(
    { ...current, max_kmh: 48, incidents: [{}], categories: { safety: 90 } },
    { ...second, max_kmh: 52, incidents: [{}], categories: { safety: 78 } },
    verdictOf,
  );
  const row = (label) => {
    const found = rows.find((r) => r.label === label);
    return [found.mine, found.theirs, found.change];
  };
  assert.deepEqual(row("Challenge"), ["Passed", "Failed", ""]);
  assert.deepEqual(row("Score"), ["80", "85", "−5"]);
  assert.deepEqual(row("Time (s)"), ["80.0", "90.0", "−10.0"]);
  assert.deepEqual(row("Peak speed (km/h)"), ["48", "52", "−4"]);
  assert.deepEqual(row("Events"), ["1", "1", "same"]);
  assert.deepEqual(row("Safety"), ["90", "78", "+12"]);
  assert.deepEqual(row("Control"), ["—", "—", ""]);
});

test("The drives listed add up to a distance and a time", () => {
  const driven = (distance_m, elapsed_s) => ({ distance_m, elapsed_s });
  assert.equal(
    tools.drivenText([driven(8200, 2400), driven(4100, 1320), driven(Number.NaN, null)]),
    "12.3 km in 1 h 2 min",
  );
  assert.equal(tools.drivenText([driven(500, 90)]), "0.5 km in 2 min");
  assert.equal(tools.drivenText([]), "—");
});

// ---- scripts/practice_versus.mjs ----

const [c1, c2] = CHALLENGES;
const backup = {
  format: PRACTICE_BACKUP_FORMAT,
  exported_at: "2026-12-03T10:00:00.000Z",
  practice: {
    [c1.id]: {
      version: c1.version || 1,
      attempts: 2,
      completed: true,
      best_score: 90,
      last_at: "2026-12-01T10:00:00Z",
    },
    [c2.id]: {
      version: c2.version || 1,
      attempts: 4,
      completed: false,
      best_score: null,
      last_at: "2026-12-02T10:00:00Z",
    },
  },
  road_tests: {},
};
// (made-up rows in the published file's shape, with a real row's sources so the results check takes them)
const committed = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));
const run = (driver, passes) => ({
  driver,
  label: driver,
  suite: "challenges",
  total: passes.length,
  passed: passes.filter(Boolean).length,
  sources: committed.rows[0].sources,
  date: "2026-11-20",
  drives: passes.map((pass, i) => ({ id: CHALLENGES[i].id, map: CHALLENGES[i].map, pass })),
  failed: [],
});
const results = {
  format: "jev-results/1",
  about: "",
  maps: {},
  drivers: { rules: { label: "Rules", kind: "rules" }, jev: { label: "Jev", kind: "jev" } },
  rows: [run("rules", [true, true, false]), run("jev", [false, true, false])],
};

test("The offline comparison lists every challenge with your status and each driver's verdict", () => {
  const report = versusReport(backup, results);
  assert.equal(report.rows.length, CHALLENGES.length);
  assert.equal(report.completed, 1);
  assert.deepEqual(
    report.drivers.map((d) => d.id),
    ["rules", "jev"],
  );
  assert.deepEqual(report.rows[0].drivers, { rules: true, jev: false });
  assert.deepEqual(
    report.unbeaten.map((c) => c.id),
    [CHALLENGES[2].id],
  );
  const table = versusTable(report).split("\n");
  assert.match(table[0], /^Challenge +You +Rules +Jev$/);
  assert.match(table[2], /clean \(2\) +pass +fail$/);
  assert.match(table[3], /attempted \(4\) +pass +pass$/);
  assert.equal(
    table.includes(`${CHALLENGES.length} of ${CHALLENGES.length} challenges shown; you have completed 1 cleanly.`),
    true,
  );
  assert.equal(
    table.some((line) => line.startsWith("Jev: on the 2 you have tried, you are level")),
    true,
  );
  assert.deepEqual(
    versusReport(backup, results, { only: "ahead" }).rows.map((row) => row.id),
    [c1.id],
  );
  assert.deepEqual(
    versusReport(backup, results, { only: "behind" }).rows.map((row) => row.id),
    [c2.id],
  );
  assert.equal(versusReport(backup, results, { only: "untried" }).rows.length, CHALLENGES.length - 2);
  const jevOnly = versusReport(backup, results, { drivers: ["jev"] });
  assert.deepEqual(
    jevOnly.drivers.map((d) => d.id),
    ["jev"],
  );
  assert.match(versusCsv(jevOnly), /Challenge ID,Title,You,Your attempts,Jev\r\n/);
  assert.throws(
    () => versusReport(backup, results, { drivers: ["nobody"] }),
    /no published guarded challenge run by nobody; the drivers are rules, jev/,
  );
});

test("The comparison prints as a Markdown table with its summary as a list", () => {
  const report = versusReport(backup, results, { only: "tried" });
  const lines = versusMarkdown({
    ...report,
    rows: [{ ...report.rows[0], title: "Left | right" }, ...report.rows.slice(1)],
  }).split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "| Challenge | You | Rules | Jev |",
    "| --- | --- | --- | --- |",
    "| Left \\| right | clean (2) | pass | fail |",
  ]);
  assert.equal(lines[4], "");
  assert.match(lines[5], /^- 2 of \d+ challenges shown; you have completed 1 cleanly\.$/);
  assert.equal(parseArgs(["b.json", "--markdown"]).format, "markdown");
});

test("The script's options are checked before anything is read", () => {
  assert.equal(parseArgs(["b.json", "--only", "tried", "--csv", "--driver", "jev"]).format, "csv");
  assert.deepEqual(parseArgs(["b.json", "--driver", "jev", "--driver", "rules"]).drivers, ["jev", "rules"]);
  assert.throws(() => parseArgs([]), /give the practice backup/);
  assert.throws(() => parseArgs(["a.json", "b.json"]), /give one backup file/);
  assert.throws(
    () => parseArgs(["a.json", "--only", "sometimes"]),
    /--only takes one of tried, untried, ahead, behind/,
  );
  assert.throws(() => parseArgs(["a.json", "--json", "--csv"]), /choose one of --json, --csv and --markdown/);
  assert.throws(() => parseArgs(["a.json", "--driver"]), /--driver needs a value/);
  assert.throws(() => parseArgs(["a.json", "--loud"]), /unknown option --loud/);
});

test("Run as a command it reads a backup and the committed results, and exits 2 on misuse", () => {
  const dir = mkdtempSync(join(tmpdir(), "k3-versus-"));
  const file = join(dir, "backup.json");
  writeFileSync(file, JSON.stringify(backup));
  const script = new URL("./practice_versus.mjs", import.meta.url).pathname;
  const cli = (...args) =>
    spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], { encoding: "utf8" });
  const json = cli(file, "--json", "--only", "tried");
  assert.equal(json.status, 0, json.stderr.slice(0, 400));
  const report = JSON.parse(json.stdout);
  assert.deepEqual(
    report.rows.map((row) => [row.id, row.you, row.attempts]),
    [
      [c1.id, "completed", 2],
      [c2.id, "attempted", 4],
    ],
  );
  assert.equal(report.challenges, CHALLENGES.length);
  assert.equal(
    report.drivers.some((d) => d.id === "rules"),
    true,
  );
  assert.equal(report.head_to_head.length, report.drivers.length);
  const text = cli(file, "--only", "tried");
  assert.equal(text.status, 0);
  assert.match(text.stdout, /^Challenge +You +/);
  assert.match(text.stdout, /2 of \d+ challenges shown; you have completed 1 cleanly\./);
  const none = cli();
  assert.equal(none.status, 2);
  assert.match(
    none.stderr,
    /practice_versus: give the practice backup[^\n]*\nusage: practice_versus\.mjs BACKUP\.json/,
  );
  assert.equal(none.stdout, "");
  const missing = cli(join(dir, "nothing.json"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /cannot read the backup .*ENOENT/);
  const wrong = join(dir, "history.json");
  writeFileSync(wrong, JSON.stringify([{ started_at: "2026-12-01T10:00:00Z", title: "A drive" }]));
  const refused = cli(wrong);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /exported drive history, not a practice backup/);
});
