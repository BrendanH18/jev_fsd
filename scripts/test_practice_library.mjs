import assert from "node:assert/strict";
import {
  PRACTICE_KEY,
  ROAD_TEST_KEY,
  PRACTICE_BACKUP_FORMAT,
  exportPracticeBackup,
  importPracticeBackup,
  previewPracticeBackup,
  resetPractice,
  saveRoadTest,
  readRoadTests,
  challengeCity,
  filterChallenges,
  practiceStatus,
  readPractice,
  practiceOutcome,
  savePractice,
  challengeFailures,
} from "../static/js/lab/practice.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`✓ ${name}`);
};
const challenge = {
  id: "rain-check",
  map: "montreal",
  seed: 42,
  weather: "rain",
  time: "night",
  version: 2,
  title: "Rain check",
  description: "A person crosses a wet Montréal street.",
  lesson: "Leave braking room.",
  street: "Rue Saint-Denis",
  difficulty: "Patience",
};
const vancouver = {
  ...challenge,
  id: "curb-merge",
  map: "kitsilano",
  title: "Joining the flow",
  weather: "dry",
  difficulty: "Anticipation",
};
const pleasant = {
  ...vancouver,
  id: "blind-corner",
  map: "mount_pleasant",
  title: "The blind corner",
  difficulty: "Sight lines",
};
const config = (c) => ({
  version: c.version || 1,
  challenge: c.id,
  map: c.map,
  seed: c.seed,
  weather: c.weather,
  time: c.time,
  traffic: 0,
  car: "compact",
  clock: 0,
});
const report = (c = challenge, overrides = {}) => ({
  config: config(c),
  driver: "manual",
  branched: false,
  modified: false,
  started_at: "2026-11-07T10:00:00Z",
  status: "arrived",
  score: 95,
  qualified: true,
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  resets: 0,
  ...overrides,
});
function storage(raw = null) {
  const data = new Map(raw === null ? [] : [[PRACTICE_KEY, raw]]);
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}
const record = (overrides) => ({
  version: 2,
  attempts: 1,
  completed: false,
  best_score: null,
  last_at: "2026-11-07T10:00:00Z",
  ...overrides,
});

test("city names group both Vancouver neighbourhoods and preserve accents", () => {
  assert.equal(challengeCity(challenge), "Montréal");
  assert.equal(challengeCity(vancouver), "Vancouver");
  assert.equal(challengeCity(pleasant), "Vancouver");
  assert.equal(filterChallenges([challenge, vancouver, pleasant], { city: "Vancouver" }).length, 2);
});
test("search ignores accents and case, and searches streets, cities, descriptions and lessons", () => {
  for (const query of ["MONTREAL", "saint-denis", "person crosses", "BRAKING ROOM"]) {
    assert.equal(filterChallenges([challenge], { query }).length, 1);
  }
  assert.equal(filterChallenges([challenge], { query: "rain saint-denis" }).length, 1);
  assert.equal(filterChallenges([challenge], { query: "nothing matches" }).length, 0);
});
test("all filters combine and blank filters preserve authored order", () => {
  const list = [challenge, vancouver, pleasant],
    records = { [challenge.id]: record() };
  const result = filterChallenges(
    list,
    { query: "rain", city: "Montréal", skill: "Patience", weather: "rain", progress: "attempted" },
    records,
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].id, challenge.id);
  assert.equal(filterChallenges(list, { city: "Vancouver", weather: "rain" }).length, 0);
  assert.equal(filterChallenges(list, { progress: "untried" }, records).length, 2);
  assert.equal(
    filterChallenges(list)
      .map((c) => c.id)
      .join(),
    list.map((c) => c.id).join(),
  );
});
test("practice status is versioned and completed progress remains distinct", () => {
  assert.equal(practiceStatus(challenge, {}), "untried");
  assert.equal(practiceStatus(challenge, { [challenge.id]: record({ version: 1 }) }), "untried");
  assert.equal(practiceStatus(challenge, { [challenge.id]: record() }), "attempted");
  assert.equal(practiceStatus(challenge, { [challenge.id]: record({ completed: true, best_score: 95 }) }), "completed");
});
test("only a clean arrival completes, independently of coaching qualification or score", () => {
  assert.equal(practiceOutcome(challenge, report(challenge, { qualified: false, score: 59 })), "completed");
  assert.equal(practiceOutcome(challenge, report(challenge, { status: "finished", score: 100 })), "attempted");
  assert.equal(practiceOutcome(challenge, report(challenge, { collisions: 1, score: 100 })), "attempted");
});
test("every existing failure policy blocks a clean completion", () => {
  for (const [key, value] of Object.entries({
    collisions: 1,
    red_lights: 1,
    amber_lights_run: 1,
    stop_signs: 1,
    failed_to_yield: 1,
    off_road_s: 1,
    plow_right_passes: 1,
    merge_cut_ins: 1,
    close_passes: 1,
    bus_lane_driving: 1.1,
    glare_seconds: 0.81,
    glare_speeding_seconds: 1.1,
    illegal_turns: 1,
    hump_hits: 1,
    pxo_early_goes: 1,
    crew_close_passes: 1,
    guard_violations: 1,
    contraflow_conflicts: 1,
    fresh_green_conflicts: 1,
    reversing_conflicts: 1,
    pothole_hits: 1,
    ball_warnings_ignored: 1,
    wildlife_conflicts: 1,
    ice_overspeed: 1,
    pedestrians_splashed: 1,
    parking_conflicts: 1,
    closure_entries: 1,
  })) {
    assert.equal(practiceOutcome(challenge, report(challenge, { [key]: value })), "attempted", key);
  }
  assert.equal(
    practiceOutcome(challenge, report(challenge, { off_road_s: 0.9, glare_seconds: 0.8, bus_lane_driving: 1 })),
    "completed",
  );
});
test("debrief verdicts share progress failures but remain available for AI and modified reports", () => {
  const failed = report(challenge, {
    driver: "rules",
    modified: true,
    score: 100,
    collisions: 1,
    red_lights: 1,
    pothole_hits: 1,
  });
  assert.equal(challengeFailures(challenge, failed).join(), "collision,red light,hit a pothole too fast");
  assert.equal(practiceOutcome(challenge, failed), null);
  assert.equal(challengeFailures(challenge, report(challenge, { driver: "rules", qualified: false })).length, 0);
  assert.equal(challengeFailures(challenge, report(challenge, { status: "finished" })).join(), "timeout");
  assert.equal(challengeFailures({ ...challenge, park: true }, report()).join(), "not parked");
  assert.equal(challengeFailures(challenge, report(challenge, { off_road_s: undefined })), null);
});
test("AI, mixed, replay, modified, reset and nonterminal drives earn no manual progress", () => {
  for (const overrides of [
    { driver: "rules" },
    { driver: "mixed" },
    { branched: true },
    { modified: true },
    { resets: 1 },
    { status: "active" },
    { status: "replaced" },
    { branched: undefined },
    { modified: undefined },
  ]) {
    assert.equal(practiceOutcome(challenge, report(challenge, overrides)), null);
  }
});
test("all authored conditions must match, and missing or invalid audit counters cannot pass", () => {
  for (const key of Object.keys(config(challenge))) {
    assert.equal(
      practiceOutcome(challenge, report(challenge, { config: { ...config(challenge), [key]: "changed" } })),
      null,
      key,
    );
  }
  assert.equal(practiceOutcome(challenge, report(challenge, { config: undefined })), null);
  for (const key of ["collisions", "red_lights", "stop_signs", "failed_to_yield", "off_road_s", "resets"]) {
    for (const value of [undefined, NaN, -1])
      assert.equal(practiceOutcome(challenge, report(challenge, { [key]: value })), null);
  }
});
test("parking challenges need a real parked result within the kerb limit", () => {
  const parking = { ...challenge, park: true };
  assert.equal(practiceOutcome(parking, report(parking)), "attempted");
  assert.equal(
    practiceOutcome(parking, report(parking, { parking: { result: "parked", within_kerb: false } })),
    "attempted",
  );
  assert.equal(
    practiceOutcome(parking, report(parking, { parking: { result: "stopped in lane", within_kerb: true } })),
    "attempted",
  );
  assert.equal(
    practiceOutcome(parking, report(parking, { parking: { result: "parked", within_kerb: true } })),
    "completed",
  );
});
test("compact progress survives report history eviction, retains best clean score and ignores duplicate reports", () => {
  const s = storage();
  savePractice(challenge, report(challenge, { status: "finished", score: 100 }), s);
  savePractice(challenge, report(challenge, { started_at: "2026-11-07T11:00:00Z", score: 80 }), s);
  savePractice(challenge, report(challenge, { started_at: "2026-11-07T11:00:00Z", score: 80 }), s);
  savePractice(challenge, report(challenge, { started_at: "2026-11-07T12:00:00Z", collisions: 1, score: 100 }), s);
  s.setItem("jev-fsd-drives-v1", "[]");
  const r = readPractice(s).records[challenge.id];
  assert.equal(r.attempts, 3);
  assert.equal(r.completed, true);
  assert.equal(r.best_score, 80);
  assert.equal(practiceStatus(challenge, readPractice(s).records), "completed");
  assert.equal(Object.keys(r).sort().join(), "attempts,best_score,completed,last_at,version");
});
test("a new authored version starts fresh without erasing other challenges", () => {
  const s = storage();
  savePractice(challenge, report(), s);
  savePractice(vancouver, report(vancouver), s);
  const changed = { ...challenge, version: 3 };
  savePractice(changed, report(changed, { status: "finished" }), s);
  const state = readPractice(s);
  assert.equal(state.records[challenge.id].attempts, 1);
  assert.equal(state.records[challenge.id].best_score, null);
  assert.equal(practiceStatus(changed, state.records), "attempted");
  assert.equal(practiceStatus(vancouver, state.records), "completed");
});
test("ineligible attempts never write or alter saved manual progress", () => {
  const s = storage();
  savePractice(challenge, report(), s);
  const before = s.getItem(PRACTICE_KEY);
  const result = savePractice(challenge, report(challenge, { driver: "rules" }), s);
  assert.equal(result.outcome, null);
  assert.equal(s.getItem(PRACTICE_KEY), before);
});
test("malformed storage is ignored and blocked storage returns usable in-memory progress", () => {
  for (const raw of ["{", "null", "[]", '{"rain-check":{"version":2}}']) {
    assert.equal(Object.keys(readPractice(storage(raw)).records).length, 0);
  }
  const mixed = storage(JSON.stringify({ good: record(), bad: record({ attempts: -1 }), array: [] }));
  assert.equal(Object.keys(readPractice(mixed).records).join(), "good");
  const blocked = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
  };
  assert.equal(readPractice(blocked).available, false);
  const result = savePractice(challenge, report(), blocked);
  assert.equal(result.available, false);
  assert.equal(result.outcome, "completed");
  assert.equal(practiceStatus(challenge, result.records), "completed");
});

test("backups require both record objects and consent before replacing saved progress", () => {
  const backup = { format: PRACTICE_BACKUP_FORMAT, practice: {}, road_tests: {} };
  const raw = JSON.stringify({ original: record() });
  const s = storage(raw);
  for (const key of ["practice", "road_tests"]) {
    for (const invalid of [null, [], 0, ""]) {
      assert.throws(() => importPracticeBackup({ ...backup, [key]: invalid }, s), /record object/);
    }
    const missing = { ...backup };
    delete missing[key];
    assert.throws(() => importPracticeBackup(missing, s), /record object/);
  }
  const cancelled = importPracticeBackup(backup, s, () => false);
  assert.equal(cancelled, null);
  assert.equal(s.getItem(PRACTICE_KEY), raw);
  assert.equal(s.getItem(ROAD_TEST_KEY), null);
  assert.equal(importPracticeBackup(backup, s, () => true).available, true);
  assert.equal(s.getItem(PRACTICE_KEY), "{}");
  assert.equal(s.getItem(ROAD_TEST_KEY), "{}");
});

test("a failed road-test write preserves both original storage values", () => {
  const backup = { format: PRACTICE_BACKUP_FORMAT, practice: { replacement: record() }, road_tests: {} };
  for (const original of [null, JSON.stringify({ original: record() })]) {
    const s = storage(original);
    const oldRoadTests = '{"old":{"version":1}}';
    s.setItem(ROAD_TEST_KEY, oldRoadTests);
    const write = s.setItem;
    s.setItem = (key, value) => {
      if (key === ROAD_TEST_KEY) throw new Error("Out of storage");
      write(key, value);
    };
    assert.throws(() => importPracticeBackup(backup, s, () => true), /Out of storage/);
    assert.equal(s.getItem(PRACTICE_KEY), original);
    assert.equal(s.getItem(ROAD_TEST_KEY), oldRoadTests);
  }
});

test("a concurrent road-test write survives a restore interrupted between collections", () => {
  const original = JSON.stringify({ original: record() });
  const s = storage(original);
  const preview = previewPracticeBackup({ format: PRACTICE_BACKUP_FORMAT, practice: {}, road_tests: {} }, s);
  const store = s.setItem;
  s.setItem = (key, value) => {
    store(key, value);
    if (key === PRACTICE_KEY) store(ROAD_TEST_KEY, "other tab");
  };
  assert.throws(() => preview.apply(() => true), /progress changed/);
  assert.equal(s.getItem(PRACTICE_KEY), original);
  assert.equal(s.getItem(ROAD_TEST_KEY), "other tab");
});

test("preview classifies normalized records without writing or exposing private fields", () => {
  const local = { same: record({ private_note: "hidden" }), remove: record(), replace: record(), invalid: {} };
  const s = storage(JSON.stringify(local));
  s.setItem(ROAD_TEST_KEY, "not valid JSON");
  const file = {
    format: PRACTICE_BACKUP_FORMAT,
    practice: { same: record(), add: record(), replace: record({ attempts: 3 }) },
    road_tests: {},
    owner: "secret",
  };
  const preview = previewPracticeBackup(file, s);
  assert.deepEqual(
    preview.practice.records.map(({ id, action }) => [id, action]),
    [
      ["add", "add"],
      ["remove", "remove"],
      ["replace", "replace"],
      ["same", "keep"],
    ],
  );
  assert.equal(preview.practice.unreadable, true);
  assert.equal(preview.roadTests.unreadable, true);
  assert.doesNotMatch(JSON.stringify(preview), /hidden|private_note|secret/);
  assert.equal(s.getItem(PRACTICE_KEY), JSON.stringify(local));
  assert.equal(s.getItem(ROAD_TEST_KEY), "not valid JSON");
  assert.equal(
    preview.apply(() => false),
    null,
  );
  assert.equal(s.getItem(ROAD_TEST_KEY), "not valid JSON");
});

test("a fresh preview is needed after another writer changes either store, even during consent", () => {
  const s = storage(JSON.stringify({ keep: record() }));
  const file = { format: PRACTICE_BACKUP_FORMAT, practice: {}, road_tests: {} };
  const preview = previewPracticeBackup(file, s);
  const changed = JSON.stringify({ later: record({ attempts: 4 }) });
  assert.throws(
    () =>
      preview.apply(() => {
        s.setItem(PRACTICE_KEY, changed);
        return true;
      }),
    /progress changed/,
  );
  assert.equal(s.getItem(PRACTICE_KEY), changed);
  assert.equal(preview.current(), false);
  assert.throws(
    () =>
      preview.apply(() => {
        throw new Error("Unexpected consent");
      }),
    /progress changed/,
  );
  const fresh = preview.refresh();
  assert.deepEqual(
    fresh.practice.records.map((r) => [r.id, r.before.attempts, r.action]),
    [["later", 4, "remove"]],
  );
  assert.equal(fresh.current(), true);
  fresh.apply(() => true);
  assert.deepEqual(readPractice(s).records, {});
});

// Lab validation additions
test("Search the library by published drive ID and authored conditions as well as descriptive text", () => {
  const day = { ...pleasant, time: "afternoon" };
  const snow = { ...vancouver, weather: "snow" };
  const all = [challenge, day, snow];
  for (const [query, id] of [
    ["mount pleasant", day.id],
    ["quebec", challenge.id],
    ["curb-merge", snow.id],
    ["patience night", challenge.id],
    ["snow", snow.id],
  ]) {
    assert.deepEqual(
      filterChallenges(all, { query }).map((c) => c.id),
      [id],
      query,
    );
  }
});
test("Treat two spellings of the latest practice timestamp as one attempt", () => {
  const s = storage();
  savePractice(challenge, report(), s);
  savePractice(challenge, report(challenge, { started_at: "2026-11-07T05:00:00-05:00" }), s);
  assert.equal(readPractice(s).records[challenge.id].attempts, 1);
});
test("Keep the latest practice timestamp when recording an older report", () => {
  const s = storage();
  savePractice(challenge, report(), s);
  savePractice(challenge, report(challenge, { started_at: "2026-11-06T10:00:00Z" }), s);
  assert.equal(readPractice(s).records[challenge.id].last_at, report().started_at);
});
test("Treat two spellings of the latest road-test timestamp as one attempt", () => {
  const s = storage();
  const sheet = { available: true, pass: true, demerits: 0, fails: [] };
  saveRoadTest(challenge, report(), sheet, s);
  saveRoadTest(challenge, report(challenge, { started_at: "2026-11-07T10:00:00.000Z" }), sheet, s);
  assert.equal(readRoadTests(s).records[challenge.id].passes, 1);
});
test("Prefer the earlier road-test attempt when verdict and marks tie", () => {
  const s = storage();
  const sheet = { available: true, pass: true, demerits: 2, fails: [] };
  const older = "2026-11-06T10:00:00Z";
  saveRoadTest(challenge, report(), sheet, s);
  saveRoadTest(challenge, report(challenge, { started_at: older }), sheet, s);
  assert.equal(readRoadTests(s).records[challenge.id].best.at, older);
});
test("Keep the last road-test date independent of a newly saved best attempt", () => {
  const s = storage();
  const sheet = { available: true, pass: true, demerits: 2, fails: [] };
  saveRoadTest(challenge, report(), sheet, s);
  saveRoadTest(challenge, report(challenge, { started_at: "2026-11-06T10:00:00Z" }), { ...sheet, demerits: 0 }, s);
  const saved = readRoadTests(s).records[challenge.id];
  assert.equal(saved.last_at, report().started_at);
  assert.equal(saved.best.demerits, 0);
});
test("Preserve practice progress when the road-test half of a reset fails", () => {
  const raw = JSON.stringify({ [challenge.id]: record() });
  const s = storage(raw);
  const remove = s.removeItem;
  s.removeItem = (key) => {
    if (key === ROAD_TEST_KEY) throw new Error("Blocked");
    remove(key);
  };
  s.setItem(ROAD_TEST_KEY, '{"old":{}}');
  assert.equal(resetPractice(s).available, false);
  assert.equal(s.getItem(PRACTICE_KEY), raw);
  assert.equal(s.getItem(ROAD_TEST_KEY), '{"old":{}}');
});
test("Round-trip a mixed practice and road-test backup into a clean profile", () => {
  const source = storage();
  const target = storage();
  savePractice(challenge, report(), source);
  saveRoadTest(vancouver, report(vancouver), { available: true, pass: true, demerits: 1, fails: [] }, source);
  const backup = JSON.parse(JSON.stringify(exportPracticeBackup(source)));
  const restored = importPracticeBackup(backup, target);
  assert.deepEqual([restored.practiceCount, restored.roadTestCount], [1, 1]);
  assert.deepEqual(readPractice(target), readPractice(source));
  assert.deepEqual(readRoadTests(target), readRoadTests(source));
});
test("Keep unrelated app settings when clearing both progress stores", () => {
  const s = storage(JSON.stringify({ [challenge.id]: record() }));
  s.setItem(ROAD_TEST_KEY, '{"old":{}}');
  s.setItem("preferred-weather", "rain");
  assert.equal(resetPractice(s).available, true);
  assert.equal(s.getItem(PRACTICE_KEY), null);
  assert.equal(s.getItem(ROAD_TEST_KEY), null);
  assert.equal(s.getItem("preferred-weather"), "rain");
});
// End lab validation additions

console.log(`${passed} practice library checks passed`);
