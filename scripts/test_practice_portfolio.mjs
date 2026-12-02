import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeConfig } from "../static/js/lab/challenges.js";
import { importPracticeBackup, PRACTICE_BACKUP_FORMAT } from "../static/js/lab/practice.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { DriveScore } from "../static/js/sim/drive-score.js";
import { createPracticePortfolio, parseGoals, portfolioMarkdown } from "./practice_portfolio.mjs";
import assert from "./safe_assert.mjs";

const script = fileURLToPath(new URL("./practice_portfolio.mjs", import.meta.url));
const first = "2026-11-30T23:45:00Z";
const sameDay = "2026-11-30T23:50:00Z";
const next = "2026-12-02T19:05:00Z";

function nativeReport(id, started_at = first, { finish = "arrived", ...updates } = {}) {
  const drive = challengeById(id);
  const coach = new DriveScore(
    { ego: { v: 0 }, violations: {} },
    { title: "private destination", map: "private map display label" },
  );
  coach.distance = 160;
  coach.elapsed = 20;
  coach.incident("private type", "private incident message", { vehicle: "private vehicle", coordinates: [49, -123] });
  if (drive.park) coach.noteArrival({ parked: true, within_kerb: true, kerb_m: 0.18 });
  return {
    ...coach.finish(finish),
    config: { ...challengeConfig(drive), map_sha: "private fingerprint", private_url: "https://private.example" },
    started_at,
    modified: false,
    branched: false,
    recording_id: "private replay ID",
    practice: { outcome: "private browser state", saved: true },
    coaching_notes: "private notes",
    ...updates,
  };
}

test("shareable output follows chronology and reveals authored names without copying raw report content", () => {
  const a = nativeReport("door-zone");
  const b = nativeReport("fog-junction", sameDay, { finish: "finished" });
  const c = nativeReport("door-zone", next);
  const snapshot = createPracticePortfolio([c, b, a, { ...a }]);
  assert.equal(snapshot.format, "jev-practice-portfolio/1");
  assert.equal(snapshot.attempts, 3);
  assert.equal(snapshot.days, 2);
  assert.deepEqual(snapshot.timeline, [
    {
      day: 1,
      attempts: [
        { number: 1, drive: "door-zone", kind: "challenge", outcome: "clean" },
        { number: 2, drive: "fog-junction", kind: "challenge", outcome: "attempted" },
      ],
    },
    { day: 2, attempts: [{ number: 3, drive: "door-zone", kind: "challenge", outcome: "clean" }] },
  ]);
  assert.equal(snapshot.drives[0].days, 2);
  assert.equal(snapshot.drives[0].first_success, 1);
  const markdown = portfolioMarkdown(snapshot);
  assert.match(markdown, /Practice day 1\n\n1\. The door zone · Clean completion/);
  for (const output of [JSON.stringify(snapshot), markdown]) {
    assert.doesNotMatch(output, /private|2026-1[12]|recording_id|coordinates|fingerprint|coaching_score|-123/);
  }
});

test("goals distinguish repeated clean drives, daily practice and examiner passes", () => {
  const reports = [
    nativeReport("door-zone"),
    nativeReport("door-zone", sameDay, { finish: "finished" }),
    nativeReport("door-zone", next),
    nativeReport("road-test-kitsilano", first, { wrong_way_s: 2 }),
    nativeReport("road-test-kitsilano", sameDay),
    nativeReport("fog-junction", next),
  ];
  const goals = parseGoals(
    "door-zone:attempts:4,door-zone:clean:2,all:days:2,road-test-kitsilano:passed,parallel-park:clean",
  );
  const result = createPracticePortfolio(reports, { goals });
  assert.deepEqual(
    result.goals.map(({ observed, remaining, reached_on }) => [observed, remaining, reached_on]),
    [
      [3, 1, null],
      [2, 0, 5],
      [2, 0, 5],
      [1, 0, 4],
      [0, 1, null],
    ],
  );
  assert.equal(result.timeline[0].attempts[1].outcome, "attempted");
  assert.match(portfolioMarkdown(result), /Clean challenges · 2\/2 · reached on attempt 5/);
  assert.throws(() => parseGoals("door-zone:passed"), /Use "clean"/);
  assert.throws(() => parseGoals("road-test-kitsilano:clean"), /Use "passed"/);
  assert.throws(() => parseGoals("all:days:1,all:days:2"), /Set only one target/);
  assert.throws(() => parseGoals("all:days:0"), /at least 1/);
});

test("calendar months and grade detail are opt-in and date filters use inclusive UTC days", () => {
  const noGrade = nativeReport("door-zone", "2026-12-01T01:00:00+02:00", { qualified: false });
  const withGrade = nativeReport("road-test-toronto", next);
  const data = [withGrade, noGrade];
  const selected = createPracticePortfolio(data, {
    since: "2026-11-30",
    until: "2026-11-30",
    months: true,
    scores: true,
  });
  assert.equal(selected.attempts, 1);
  assert.equal(selected.timeline[0].month, "2026-11");
  assert.equal(selected.timeline[0].attempts[0].coaching_score, null);
  const full = createPracticePortfolio(data, { months: true, scores: true });
  assert.equal(full.timeline[1].month, "2026-12");
  assert.equal(full.timeline[1].attempts[0].coaching_score, withGrade.score);
  assert.equal(full.timeline[1].attempts[0].examiner_demerits, 0);
  assert.match(portfolioMarkdown(full), /Practice day 2 · 2026-12/);
  assert.doesNotMatch(JSON.stringify(full), /2026-12-02|private/);
});

test("eligible archive records cover all authored drive kinds and round-trip the native importer", (context) => {
  const drives = [...CHALLENGES, ...COMPOUND_DRIVES, ...ROAD_TESTS];
  const data = drives.map(({ id }) => nativeReport(id));
  const shareable = createPracticePortfolio(data);
  const backup = createPracticePortfolio(data, { backup: true });
  assert.equal(shareable.drives.length, drives.length);
  assert.equal(shareable.days, 1);
  assert.equal(backup.format, PRACTICE_BACKUP_FORMAT);
  const stored = new Map();
  const imported = importPracticeBackup(backup, {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value),
  });
  assert.equal(imported.practiceCount, CHALLENGES.length + COMPOUND_DRIVES.length);
  assert.equal(imported.roadTestCount, ROAD_TESTS.length);
  assert.equal(imported.roadTests["road-test-toronto"].best.at, first);
  assert.equal(imported.practice["rush-hour"].completed, true);
  assert.doesNotMatch(JSON.stringify(backup), /private/);
  context.diagnostic(`${drives.length} native snapshot shapes accepted by the browser backup importer`);
});

test("excludes mixed drivers and changed, reset, replay and old authored attempts from both formats", () => {
  const original = nativeReport("door-zone");
  const data = [
    { ...original, driver: "mixed" },
    { ...original, branched: true },
    { ...original, modified: true },
    { ...original, resets: 1 },
    { ...original, config: { ...original.config, map: "different-map" } },
    { ...original, config: { ...original.config, version: 99 } },
    { ...original, config: { challenge: "private place" } },
    { ...original, config: { map: "kitsilano" } },
  ];
  assert.equal(createPracticePortfolio(data).attempts, 0);
  assert.deepEqual(createPracticePortfolio(data, { backup: true }).practice, {});
  assert.throws(() => createPracticePortfolio({ format: "some-archive" }), /is not a Drive Report/);
});

test("CLI reads a gzipped browser export and produces filtered Markdown or importable plain JSON", (context) => {
  const directory = mkdtempSync(join(tmpdir(), "jev-practice-portfolio-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const source = join(directory, "drive-history.json.gz");
  const destination = join(directory, "progress.json");
  writeFileSync(source, gzipSync(JSON.stringify([nativeReport("door-zone"), nativeReport("road-test-toronto", next)])));
  const run = (...args) =>
    spawnSync(process.execPath, ["--experimental-default-type=module", script, "--history", source, ...args], {
      encoding: "utf8",
    });
  const markdown = run("--drive", "door-zone", "--goal", "door-zone:clean");
  assert.equal(markdown.status, 0, markdown.stderr);
  assert.match(markdown.stdout, /The door zone/);
  assert.doesNotMatch(markdown.stdout, /Toronto/);
  const backup = run("--format", "backup", "--since", "2026-12-01", "--output", destination);
  assert.equal(backup.status, 0, backup.stderr);
  assert.equal(JSON.parse(readFileSync(destination, "utf8")).road_tests["road-test-toronto"].passes, 1);
  assert.match(run("--output", source).stderr, /different files/);
  assert.match(run("--since", "2026-02-30").stderr, /calendar day/);
  assert.match(run("--since", "2026-12-02", "--until", "2026-11-27").stderr, /on or before/);
});
