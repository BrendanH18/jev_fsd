import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { CHALLENGES, COMPOUND_DRIVES, challengeById } from "../static/js/lab/challenges.js";
import { PRACTICE_BACKUP_FORMAT } from "../static/js/lab/practice.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import assert from "./safe_assert.mjs";

const script = fileURLToPath(new URL("./practice_catalog.mjs", import.meta.url));
const catalogSize = CHALLENGES.length + ROAD_TESTS.length + COMPOUND_DRIVES.length;

function run(...args) {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  return result;
}

function ok(...args) {
  const result = run(...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const json = (...args) => JSON.parse(ok("--format", "json", ...args));

function tempDir(ctx) {
  const directory = mkdtempSync(join(tmpdir(), "jev-practice-catalog-"));
  ctx.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

const at = "2026-11-29T18:00:00Z";
const attempted = { attempts: 2, completed: false, best_score: null, last_at: at };
const completed = { ...attempted, completed: true, best_score: 86, attempts: 3 };
const roadTestProgress = {
  attempts: 5,
  passes: 2,
  best: { pass: true, demerits: 4, fails: 0, at },
  last_at: at,
};

function backupFor(ctx) {
  const directory = tempDir(ctx);
  const withVersion = (id, record, version) => ({
    version: version ?? challengeById(id)?.version ?? 1,
    ...record,
  });
  const backup = {
    format: PRACTICE_BACKUP_FORMAT,
    exported_at: at,
    practice: {
      "door-zone": withVersion("door-zone", completed),
      "fog-junction": withVersion("fog-junction", attempted),
      "blind-crossing": withVersion("blind-crossing", attempted),
      "rush-hour": withVersion("rush-hour", completed, 99),
      "retired-drive": withVersion("retired-drive", completed),
      "road-test-toronto": withVersion("road-test-toronto", completed),
    },
    road_tests: { "road-test-kitsilano": withVersion("road-test-kitsilano", roadTestProgress) },
  };
  const file = join(directory, "backup.json.gz");
  writeFileSync(file, gzipSync(JSON.stringify(backup)));
  return { directory, backup, file };
}

test("catalog discovery uses all registries and emits authored links and examiner criteria", () => {
  const all = json();
  assert.equal(all.format, "jev-practice-catalog/1");
  assert.equal(all.summary.untried, catalogSize);
  assert.equal(new Set(all.rows.map((row) => row.id)).size, catalogSize);
  assert.deepEqual([...new Set(all.rows.map((row) => row.kind))], ["challenge", "road-test", "compound"]);
  assert.equal(all.rows.filter((row) => row.kind === "road-test").length, ROAD_TESTS.length);
  const { rows } = json("--id=road-test-toronto,rush-hour,door-zone", "--base", "https://example.com/demo/?old=1#old");
  assert.deepEqual(
    rows.map((row) => row.id),
    ["road-test-toronto", "rush-hour", "door-zone"],
  );
  assert.equal(rows[0].examiner.max_demerits, ROAD_TESTS[1].maxDemerits);
  assert.equal(rows[0].examiner.time_limit_s, ROAD_TESTS[1].limit_s);
  assert.equal(rows[0].examiner.style, ROAD_TESTS[1].style);
  for (const row of rows) {
    assert.ok(row.lesson.length > 0);
    assert.equal(row.config.seed, challengeById(row.id).seed);
    const url = new URL(row.url);
    assert.equal(url.pathname, "/demo/");
    assert.equal(url.hash, "");
    assert.equal(url.searchParams.has("old"), false);
    assert.equal(url.searchParams.get("challenge"), row.id);
    assert.equal(url.searchParams.get("drive"), "manual");
  }
});

test("list filters intersect, match unaccented lesson searches and support parking selection", () => {
  const found = json(
    "--query",
    "montreal potholes",
    "--province",
    "Québec",
    "--weather",
    "rain,snow",
    "--kind",
    "challenge",
  );
  assert.deepEqual(
    found.rows.map((row) => row.id),
    ["pothole-season"],
  );
  const conditions = json("--time", "17:00,morning", "--map", "kitsilano", "--kind", "road-test,compound");
  assert.deepEqual(
    conditions.rows.map((row) => row.id),
    ["road-test-kitsilano", "rush-hour"],
  );
  assert.deepEqual(
    json("--parking", "required", "--kind", "road-test").rows.map((row) => row.id),
    ROAD_TESTS.map((drive) => drive.id),
  );
  assert.equal(json("--parking", "none", "--kind", "road-test").summary.total, 0);
  assert.deepEqual(
    json("--hazard", "parking", "--skill", "Control").rows.map((row) => row.id),
    ["parallel-park"],
  );
});

test("valid backups retain current progress and identify records that cannot apply", (ctx) => {
  const { file } = backupFor(ctx);
  const { rows, summary, backup_issues } = json("--backup", file, "--id", "door-zone,road-test-kitsilano,rush-hour");
  assert.deepEqual(summary, { total: 3, untried: 1, attempted: 0, completed: 1, passed: 1 });
  assert.equal(rows[0].progress.best_score, 86);
  assert.equal(rows[0].progress.last_at, at);
  assert.equal(rows[0].progress.attempts, 3);
  assert.equal(rows[1].progress.passes, 2);
  assert.deepEqual(rows[1].progress.best, roadTestProgress.best);
  assert.equal(rows[2].progress.attempts, 0);
  assert.deepEqual(backup_issues, [
    { field: "practice", id: "rush-hour", reason: "version-mismatch", saved: 99, current: 1 },
    { field: "practice", id: "retired-drive", reason: "unknown-drive" },
    { field: "practice", id: "road-test-toronto", reason: "wrong-category" },
  ]);
});

test("progress selection, summaries, ordering and recommendations share the selected drives", (ctx) => {
  const { file } = backupFor(ctx);
  const { rows, groups, next } = json(
    "--backup",
    file,
    "--id",
    "fog-junction,blind-crossing,door-zone,rush-hour,road-test-kitsilano",
    "--status",
    "attempted,untried",
    "--sort",
    "least-practised",
    "--group-by",
    "kind",
    "--after",
    "door-zone",
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ["rush-hour", "blind-crossing", "fog-junction"],
  );
  assert.deepEqual(groups, {
    by: "kind",
    counts: [
      { name: "compound", total: 1, untried: 1, attempted: 0, completed: 0, passed: 0 },
      { name: "challenge", total: 2, untried: 0, attempted: 2, completed: 0, passed: 0 },
    ],
  });
  assert.equal(next.id, "blind-crossing");
  const sameCity = json("--backup", file, "--id", "fog-junction,blind-crossing", "--after", "door-zone");
  assert.equal(sameCity.rows[0].id, "fog-junction");
  assert.equal(sameCity.next.id, "blind-crossing");
  assert.equal(json("--backup", file, "--id", "door-zone", "--next").next, null);
  const recent = json("--backup", file, "--id", "rush-hour,blind-crossing", "--sort", "recent");
  assert.deepEqual(
    recent.rows.map((row) => row.id),
    ["blind-crossing", "rush-hour"],
  );
});

test("published definitions all resolve an initial route against the bundled maps", () => {
  const { rows } = json("--routes");
  assert.equal(rows.length, catalogSize);
  for (const { id, route } of rows) {
    assert.ok(route.length_m > 0, id);
    assert.equal(route.segments[0].edge, route.start.edge, id);
    assert.equal(route.segments.at(-1).edge, route.finish.edge, id);
    assert.ok(Array.isArray(route.turns));
    assert.ok(Number.isInteger(route.signals) && Number.isInteger(route.stops), id);
  }
  const routeOf = (id) => rows.find((row) => row.id === id).route;
  assert.equal(routeOf("parallel-park").parking.length_m, 6.8);
  assert.equal(routeOf("road-test-kitsilano").parking.length_m, 7.2);
  assert.ok(routeOf("road-test-kitsilano").turns.some((turn) => turn.dir === "left"));
  assert.ok(routeOf("rush-hour").segments.some(({ street }) => street === "West 4th Avenue"));
});

test("CSV and detailed text work as standalone reports", (ctx) => {
  const { directory, file } = backupFor(ctx);
  const output = join(directory, "drives.csv");
  const result = run(
    "--format",
    "csv",
    "--id",
    "road-test-kitsilano",
    "--backup",
    file,
    "--routes",
    "--output",
    output,
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /retired-drive · unknown-drive/);
  const csv = readFileSync(output, "utf8");
  assert.ok(csv.startsWith("\uFEFFid,title,kind,"));
  assert.match(
    csv,
    /best_road_test,style,max_demerits,time_limit_s,length_m,signals,stops,start,finish,segments,turns,parking\r\n/,
  );
  assert.match(csv, /road-test-kitsilano,Kitsilano road test/);
  const details = ok("--id", "road-test-kitsilano", "--backup", file, "--routes", "--details");
  for (const phrase of ["Lesson.", "best pass, 4 demerits", "Class 5-style road test", "parking gap", "drive=manual"]) {
    assert.ok(details.includes(phrase), phrase);
  }
});

test("invalid selectors and backups fail before any output write", (ctx) => {
  const { directory, backup } = backupFor(ctx);
  const invalid = join(directory, "invalid.json");
  const output = join(directory, "existing.json");
  writeFileSync(invalid, JSON.stringify({ ...backup, road_tests: { "road-test-toronto": { attempts: -1 } } }));
  writeFileSync(output, "existing file");
  const result = run("--backup", invalid, "--output", output, "--format", "json");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid entry for "road-test-toronto"/);
  assert.equal(readFileSync(output, "utf8"), "existing file");
  assert.equal(run("--backup", invalid, "--output", invalid).status, 1);
  assert.equal(run("--id", "not-an-authored-drive").status, 1);
  assert.equal(run("--weather", "blizzard").status, 1);
  assert.equal(run("--base", "file:///tmp").status, 1);
  assert.equal(run("--base", "https://user:secret@example.test/").status, 1);
  assert.equal(run("--format", "csv", "--group-by", "kind").status, 1);
  assert.match(ok("--help"), /--routes/);
});
