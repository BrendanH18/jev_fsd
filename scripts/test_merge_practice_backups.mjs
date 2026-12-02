import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { importPracticeBackup, PRACTICE_BACKUP_FORMAT } from "../static/js/lab/practice.js";
import { mergePracticeBackups } from "./merge_practice_backups.mjs";

const lastAt = "2026-12-01T10:00:00.000Z";
const practice = { version: 1, attempts: 3, completed: true, best_score: 90, last_at: lastAt };
const roadTest = {
  version: 1,
  attempts: 2,
  passes: 1,
  best: { pass: true, demerits: 2, fails: 0, at: lastAt },
  last_at: lastAt,
};
const first = { format: PRACTICE_BACKUP_FORMAT, practice: { "door-zone": practice }, road_tests: {} };
const second = {
  format: PRACTICE_BACKUP_FORMAT,
  practice: { "door-zone": { ...practice, stale_extension: true }, "right-on-red": { ...practice, attempts: 1 } },
  road_tests: { "road-test-kitsilano": roadTest },
};
const newer = {
  ...second,
  practice: { ...second.practice, "door-zone": { ...practice, version: 2, attempts: 1 } },
};
const inputs = (...data) => data.map((value, i) => ({ file: `input-${i + 1}.json`, data: value }));

test("imports disjoint records and normalizes duplicates without adding totals", () => {
  const { report, backup } = mergePracticeBackups(inputs(first, second));
  assert.equal(report.unresolved, 0);
  assert.deepEqual(report.sections.practice[0], { id: "door-zone", status: "identical", sources: [[1, 2]] });
  assert.equal(report.sections.road_tests[0].status, "unique");
  assert.deepEqual(backup.practice["door-zone"], practice);
  assert.deepEqual(backup.practice["right-on-red"], second.practice["right-on-red"]);
  const store = new Map();
  const restored = importPracticeBackup(backup, {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  });
  assert.deepEqual(restored.roadTests["road-test-kitsilano"], roadTest);
});

test("reports conflicting aggregates and only uses an explicitly selected backup", () => {
  const copies = inputs(first, second, newer);
  const { report, backup } = mergePracticeBackups(copies);
  assert.equal(backup, null);
  assert.equal(report.unresolved, 1);
  const difference = report.sections.practice[0];
  assert.equal(difference.status, "conflict");
  assert.deepEqual(difference.sources, [[1, 2], [3]]);
  assert.equal(difference.alternatives[1].record.version, 2);
  const selected = mergePracticeBackups(copies, new Map([["practice/door-zone", 3]]));
  assert.equal(selected.report.sections.practice[0].status, "chosen");
  assert.equal(selected.backup.practice["door-zone"].version, 2);
  assert.equal(selected.backup.practice["door-zone"].attempts, 1);
  assert.throws(() => mergePracticeBackups(copies, new Map([["practice/door-zone", 4]])), /Backup 4 does not contain/);
  assert.throws(() => mergePracticeBackups(copies, new Map([["practice/right-on-red", 2]])), /No conflict to resolve/);
  assert.throws(
    () => mergePracticeBackups(inputs(first, { ...second, road_tests: [] })),
    /input-2\.json.*record object/,
  );
});

test("CLI leaves unresolved output untouched and writes resolved native JSON", () => {
  const directory = mkdtempSync(join(tmpdir(), "jev-merge-progress-"));
  try {
    const script = fileURLToPath(new URL("./merge_practice_backups.mjs", import.meta.url));
    const left = join(directory, "first.json");
    const right = join(directory, "second.json");
    const output = join(directory, "output.json");
    writeFileSync(left, JSON.stringify(first));
    writeFileSync(right, JSON.stringify(newer));
    const run = (...args) =>
      spawnSync(
        process.execPath,
        ["--experimental-default-type=module", script, "--backups", `${left},${right}`, ...args],
        { encoding: "utf8" },
      );
    const unresolved = run("--output", output);
    assert.equal(unresolved.status, 1, unresolved.stderr);
    assert.equal(JSON.parse(unresolved.stdout).unresolved, 1);
    assert.equal(existsSync(output), false);
    assert.match(run("--output", left).stderr, /different files/);
    assert.match(run("--choose", "practice/door-zone=1,practice/door-zone=2").stderr, /only one backup/);
    const selected = run("--output", output, "--choose", "practice/door-zone=2");
    assert.equal(selected.status, 0, selected.stderr);
    const restored = JSON.parse(readFileSync(output, "utf8"));
    assert.equal(restored.format, PRACTICE_BACKUP_FORMAT);
    assert.equal(typeof restored.exported_at, "string");
    assert.equal(restored.practice["door-zone"].version, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
