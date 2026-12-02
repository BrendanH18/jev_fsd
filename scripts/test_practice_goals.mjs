import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } from "../static/js/lab/challenges.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import {
  GOAL_KEY,
  eligibleDrives,
  goalCount,
  goalLimit,
  makeGoal,
  readGoal,
  storeGoal,
} from "../static/js/lab/practice-goals.js";
import {
  PRACTICE_KEY,
  ROAD_TEST_KEY,
  exportPracticeBackup,
  resetPractice,
  savePractice,
  saveRoadTest,
} from "../static/js/lab/practice.js";
import { DriveScore, HISTORY_KEY, readHistory, saveDrive } from "../static/js/sim/drive-score.js";

const drives = [...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS];
const goal = (objective, scope = "all", target = 1) => makeGoal(drives, { objective, scope, target });
const first = "2026-12-01T23:59:00Z";
const next = "2026-12-02T00:01:00Z";
function storage() {
  const entries = new Map();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
}
function report(drive, started_at = first, changes = {}) {
  const coach = new DriveScore(
    { ego: { v: 0 }, violations: {} },
    { title: drive.title, map: "Local map display name" },
  );
  return {
    ...coach.finish("arrived"),
    started_at,
    config: challengeConfig(drive),
    branched: false,
    modified: false,
    ...changes,
  };
}

test("objective scopes cover every authored drive and bound targets to achievable evidence", (t) => {
  assert.equal(eligibleDrives(drives, "days").length, drives.length);
  assert.deepEqual(
    eligibleDrives(drives, "passes").map((d) => d.id),
    ROAD_TESTS.map((d) => d.id),
  );
  assert.equal(goalLimit(drives, "clean", "all"), CHALLENGES.length + COMPOUND_DRIVES.length);
  for (const drive of drives) {
    assert.equal(goal("attempts", drive.id).version, drive.version || 1);
    assert.equal(goal(drive.roadTest ? "passes" : "clean", drive.id).scope, drive.id);
    assert.throws(() => goal(drive.roadTest ? "clean" : "passes", drive.id));
  }
  for (const [measure, scope, target] of [
    ["attempts", "unknown", 1],
    ["clean", "door-zone", 2],
    ["days", "all", 21],
    ["clean", "all", drives.length],
    ["attempts", "all", NaN],
    ["attempts", "all", 0],
    ["attempts", "all", 1.1],
  ])
    assert.throws(() => goal(measure, scope, target));
  t.diagnostic(
    `${CHALLENGES.length} challenges, ${COMPOUND_DRIVES.length} compound drives, ${ROAD_TESTS.length} road tests`,
  );
});

test("counts saved attempts, distinct clean drives and repeat examiner passes by authored version", () => {
  const s = storage();
  const door = challengeById("door-zone"),
    compound = COMPOUND_DRIVES[0],
    testDrive = ROAD_TESTS[0];
  savePractice(door, report(door), s);
  savePractice(door, report(door, next), s);
  savePractice(compound, report(compound, first, { collisions: 1 }), s);
  const sheet = { available: true, pass: true, demerits: 1, fails: [] };
  saveRoadTest(testDrive, report(testDrive), sheet, s);
  saveRoadTest(testDrive, report(testDrive, next), sheet, s);
  saveRoadTest(
    testDrive,
    report(testDrive, "2026-12-03T09:00:00Z"),
    { ...sheet, pass: false, fails: ["collision"] },
    s,
  );
  for (const [measure, scope, count] of [
    ["attempts", "all", 6],
    ["attempts", door.id, 2],
    ["attempts", compound.id, 1],
    ["clean", "all", 1],
    ["clean", compound.id, 0],
    ["passes", "all", 2],
    ["passes", testDrive.id, 2],
  ])
    assert.equal(goalCount(goal(measure, scope), drives, s), count);
  assert.equal(
    goalCount(
      goal("attempts"),
      drives.map((d) => ({ ...d, version: 90 })),
      s,
    ),
    0,
  );
});

test("counts UTC days from unchanged manual reports, using their authored map ID and bounded history", () => {
  const s = storage(),
    door = challengeById("door-zone"),
    road = ROAD_TESTS[0],
    compound = COMPOUND_DRIVES[0];
  const reports = [report(road, first), report(door, next), report(compound, "2026-12-02T02:01:00+02:00")];
  const extra = "2026-12-03T00:00:00Z";
  for (const change of [
    { modified: true },
    { branched: true },
    { driver: "rules" },
    { resets: 1 },
    { config: { ...challengeConfig(door), version: 99 } },
    { config: {} },
    { status: "active" },
  ])
    reports.push(report(door, extra, change));
  for (const r of reports) saveDrive(r, s);
  assert.equal(goalCount(goal("days"), drives, s), 2);
  assert.equal(goalCount(goal("days", door.id), drives, s), 1);
  assert.equal(goalCount(goal("days", compound.id), drives, s), 1);
  for (let i = 0; i < 20; i++) saveDrive(report(door, next), s);
  assert.equal(goalCount(goal("days"), drives, s), 1);
  assert.equal(goalCount(goal("days", road.id), drives, s), 0);
});

test("unreadable evidence reports unknown only for objectives depending on that collection", () => {
  const s = storage();
  s.setItem(PRACTICE_KEY, "{");
  assert.equal(goalCount(goal("attempts"), drives, s), null);
  assert.equal(goalCount(goal("passes"), drives, s), 0);
  s.setItem(ROAD_TEST_KEY, '{"broken":{}}');
  assert.equal(goalCount(goal("passes"), drives, s), null);
  s.setItem(HISTORY_KEY, JSON.stringify([report(ROAD_TESTS[0]), {}]));
  assert.equal(goalCount(goal("days"), drives, s), null);
  assert.equal(readHistory(s).length, 1);
  const blocked = {
    getItem() {
      throw Error("denied");
    },
  };
  for (const key of ["clean", "passes", "days", "attempts"]) assert.equal(goalCount(goal(key), drives, blocked), null);
  assert.match(readGoal(drives, blocked).problem, /unavailable/);
});

test("stores one small preference, rejects stale edits, preserves obsolete settings for explicit replacement", () => {
  const s = storage(),
    g = goal("attempts", "door-zone", 3);
  assert.equal(readGoal(drives, s).goal, null);
  assert.equal(storeGoal(g, null, s), true);
  const saved = readGoal(drives, s);
  assert.deepEqual(JSON.parse(saved.raw), { objective: "attempts", scope: "door-zone", target: 3, version: g.version });
  assert.deepEqual(saved.goal, g);
  assert.equal(storeGoal(null, null, s), false);
  assert.match(readGoal([], s).problem, /cannot be used/);
  assert.match(
    readGoal(
      drives.map((d) => ({ ...d, version: 100 })),
      s,
    ).problem,
    /cannot be used/,
  );
  assert.equal(s.getItem(GOAL_KEY), saved.raw);
  assert.equal(JSON.stringify(exportPracticeBackup(s)).includes("objective"), false);
  resetPractice(s);
  assert.equal(s.getItem(GOAL_KEY), saved.raw);
  for (const raw of ["{}", "{", "null", JSON.stringify({ ...g, objective: ["attempts"] })]) {
    s.setItem(GOAL_KEY, raw);
    assert.equal(readGoal(drives, s).goal, null);
    assert.equal(readGoal(drives, s).raw, raw);
  }
  assert.equal(storeGoal(null, readGoal(drives, s).raw, s), true);
  assert.equal(s.getItem(GOAL_KEY), null);
});
