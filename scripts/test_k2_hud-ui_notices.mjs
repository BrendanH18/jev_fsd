// HUD notices (ui/notices.js): the waiting queue, which notice comes next, the Important-only level and
// the insights log, without a browser.
// node --experimental-default-type=module scripts/test_k2_hud-ui_notices.mjs
import assert from "node:assert/strict";
import {
  LOG_MAX,
  NOTICE_LEVELS,
  NoticeLog,
  QUEUE_MAX,
  STALE_MS,
  enqueue,
  formatStamp,
  logRows,
  noticeShown,
  takeNext,
} from "../static/js/ui/notices.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};
const item = (text, priority = 0, at = 0) => ({ text, kind: "", holdMs: 900, priority, at });

test("a repeated waiting notice moves to the back, and a full queue drops its oldest", () => {
  let queue = [];
  queue = enqueue(queue, item("a", 0, 1));
  queue = enqueue(queue, item("b", 0, 2));
  queue = enqueue(queue, item("a", 0, 3));
  assert.deepEqual(
    queue.map((q) => [q.text, q.at]),
    [
      ["b", 2],
      ["a", 3],
    ],
  );
  for (const t of ["c", "d", "e"]) queue = enqueue(queue, item(t, 0, 4));
  assert.equal(queue.length, QUEUE_MAX);
  assert.deepEqual(
    queue.map((q) => q.text),
    ["c", "d", "e"],
  );
});

test("the next notice is the most important, newest first, and stale ones are dropped", () => {
  const queue = [item("old", 2, 0), item("info", 0, 5000), item("safety", 2, 6000), item("stop", 1, 6500)];
  const [next, rest] = takeNext(queue, 7000);
  assert.equal(next.text, "safety");
  assert.deepEqual(
    rest.map((q) => q.text),
    ["info", "stop"],
  );
  const [late, none] = takeNext([item("x", 0, 0)], STALE_MS + 1);
  assert.equal(late, null);
  assert.deepEqual(none, []);
  assert.deepEqual(takeNext([], 0), [null, []]);
});

test("Important only keeps alerts, safety notices and stops on screen", () => {
  assert.deepEqual([...NOTICE_LEVELS], ["all", "important"]);
  assert.equal(noticeShown("", "all"), true);
  assert.equal(noticeShown("", "important"), false);
  for (const kind of ["alert", "safety", "stop"]) assert.equal(noticeShown(kind, "important"), true);
  // (an unknown level shows everything)
  assert.equal(noticeShown("", "loud"), true);
});

test("log stamps read as minutes and seconds, with hours past the hour", () => {
  assert.equal(formatStamp(0), "0:00");
  assert.equal(formatStamp(65.9), "1:05");
  assert.equal(formatStamp(3725), "1:02:05");
  assert.equal(formatStamp(-1), "–");
  assert.equal(formatStamp(Number.NaN), "–");
});

test("the log keeps the newest notices first, merges quick repeats and caps its length", () => {
  const log = new NoticeLog();
  assert.equal(log.add("  ", "", 0), null);
  log.add("Weather: rain", "", 1);
  log.add("Collision", "alert", 2);
  log.add("Collision", "alert", 4);
  assert.equal(log.entries.length, 2);
  assert.deepEqual([log.entries[0].text, log.entries[0].count, log.entries[0].t], ["Collision", 2, 4]);
  // (the same text after the merge window, or of another kind, is a new row)
  log.add("Collision", "alert", 20);
  log.add("Collision", "", 21);
  assert.equal(log.entries.length, 4);
  for (let i = 0; i < LOG_MAX + 5; i++) log.add(`n${i}`, "", 30 + i * 10);
  assert.equal(log.entries.length, LOG_MAX);
  assert.equal(log.entries[0].text, `n${LOG_MAX + 4}`);
});

test("alerts count as unseen until the log is looked at, and clearing empties it", () => {
  const log = new NoticeLog();
  log.add("Ran a red light", "alert", 1);
  log.add("Paused", "", 2);
  log.add("Kerb strike", "alert", 3);
  assert.equal(log.unseen, 2);
  const version = log.version;
  assert.equal(log.markSeen(), true);
  assert.equal(log.unseen, 0);
  assert.equal(log.markSeen(), false);
  assert.ok(log.version > version);
  assert.equal(log.clear(), true);
  assert.equal(log.entries.length, 0);
  assert.equal(log.clear(), false);
});

test("Alerts only lists just the alerts, newest first, without copying the log", () => {
  const log = new NoticeLog();
  log.add("Weather: rain", "", 1);
  log.add("Collision", "alert", 2);
  log.add("Stop", "stop", 3);
  log.add("Ran a red light", "alert", 4);
  assert.deepEqual(
    logRows(log.entries, true).map((e) => e.text),
    ["Ran a red light", "Collision"],
  );
  assert.equal(logRows(log.entries, false), log.entries);
  assert.deepEqual(logRows(null, true), []);
});

console.log(`${passed} passed`);
