import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { challengeById, challengeConfig } from "../static/js/lab/challenges.js";
import { challengeScoreInputs } from "../static/js/lab/score-inputs.js";
import { DriveScore, SCORE_VERSION } from "../static/js/sim/drive-score.js";
import { reviewPractice } from "./practice_review.mjs";
import assert from "./safe_assert.mjs";

const index = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));
const archivedRules = index.rows.find((row) => row.driver === "rules" && row.suite === "challenges");
const script = fileURLToPath(new URL("./practice_review.mjs", import.meta.url));
const firstAt = "2026-12-02T19:00:00Z";
const secondAt = "2026-12-02T19:10:00Z";

function reportFor(id, other = {}) {
  const drive = challengeById(id);
  const archived = archivedRules.drives.find((result) => result.id === id);
  return {
    model_version: SCORE_VERSION,
    title: drive.title,
    map: drive.map,
    driver: "manual",
    started_at: firstAt,
    status: "arrived",
    recording_id: id,
    config: { ...challengeConfig(drive), pack: archived.pack, map_sha: archived.map_sha },
    branched: false,
    modified: false,
    elapsed_s: 80,
    score: 91,
    qualified: true,
    off_road_s: 0,
    resets: 0,
    collisions: 0,
    red_lights: 0,
    stop_signs: 0,
    failed_to_yield: 0,
    hard_brakes: 2,
    incidents: [],
    ...(drive.park && { parking: { result: "parked", within_kerb: true } }),
    benchmarkMetrics: challengeScoreInputs(
      {
        arrived: true,
        time_s: 80,
        progress: 1,
        distance_m: 315,
        rms_jerk: 2,
        max_lat_accel: 3,
        collisions: 0,
        safety_brakes: 0,
        min_ttc_s: null,
        min_headway_s: null,
      },
      2,
    ),
    ...other,
  };
}

function review(attempts, results = index, options) {
  return reviewPractice([{ name: "history.json", data: attempts }], results, options);
}

test("joins every published guarded Rules drive to an exact-config report", (context) => {
  const attempts = archivedRules.drives.map(({ id }) => reportFor(id));
  const result = review(attempts);
  assert.equal(result.format, "jev-practice-review/1");
  assert.equal(result.coverage.matched_setup_attempts, 62);
  assert.equal(result.coverage.cohorts, 62);
  assert.equal(result.coverage.unmatched_attempts, 0);
  for (const cohort of result.cohorts) {
    const [rules, cautious, jev, claude] = cohort.publications;
    assert.equal(rules.status, "matched");
    assert.equal(cautious.status, "matched");
    assert.equal(rules.provenance.authored_seed, cohort.config.seed);
    assert.equal(rules.provenance.source_commit, archivedRules.manifest.source_commit);
    assert.equal(rules.provenance.track, "guarded");
    assert.ok(rules.provenance.sources.includes("data/results/2026-11-21/rules-arena.json"));
    const comparisons = new Map(cohort.attempts[0].publication_deltas.map(({ driver, delta }) => [driver, delta]));
    assert.equal(comparisons.get("rules").corridor, null); // Historical planner-based input stays separate.
    assert.equal("corridor" in cohort.attempts[0], true);
    for (const driver of [jev, claude].filter((candidate) => candidate.status === "matched")) {
      assert.ok(driver.provenance.recording.startsWith("data/recordings/"));
      assert.ok(driver.provenance.source_commit);
      if (driver.corridor.status === "measured")
        assert.ok(Number.isFinite(comparisons.get(driver.driver).corridor.score));
    }
  }
  assert.ok(result.coverage.published_pairs > 124);
  context.diagnostic(
    `${result.coverage.cohorts} guarded drive setups, ${result.coverage.published_pairs} published pairs`,
  );
});

test("reads the coaching snapshot used by the actual Drive Report exporter", () => {
  const { config, title } = reportFor("door-zone");
  const coach = new DriveScore({ ego: { v: 0 }, violations: {} }, { title, map: "Kitsilano" });
  const report = { ...coach.finish(), config, modified: false, branched: false, started_at: firstAt };
  const {
    cohorts: [cohort],
  } = review([report]);
  const [attempt] = cohort.attempts;
  assert.equal(attempt.map, "Kitsilano");
  assert.equal(attempt.config.map, config.map);
  assert.deepEqual(attempt.benchmark_verdict, { pass: false, failures: ["timeout"] });
  assert.equal(attempt.corridor.status, "unavailable");
  assert.equal(attempt.coaching_score, null);
});

test("deduplicates overlapping history and single reports, preserves their sources and rejects conflicts", () => {
  const first = reportFor("door-zone");
  const legacy = reportFor("door-zone", { recording_id: undefined, started_at: secondAt });
  const reordered = Object.fromEntries(Object.entries(first).reverse());
  const result = reviewPractice(
    [
      { name: "original.json", data: first },
      { name: "history.json", data: [legacy, reordered, { ...legacy }] },
    ],
    index,
  );
  assert.equal(result.coverage.received, 4);
  assert.equal(result.coverage.duplicates, 2);
  assert.deepEqual(
    result.cohorts[0].attempts.map((a) => a.sources.length),
    [2, 2],
  );
  assert.deepEqual(result.cohorts[0].attempts[0].sources, [
    { file: "original.json", entry: 1 },
    { file: "history.json", entry: 2 },
  ]);
  assert.throws(() => review([first, { ...first, score: first.score - 1 }]), /entry 2: conflicting.*entry 1/);
});

test("reports changed setups and excluded attempts without publishing their deltas", () => {
  const original = reportFor("door-zone");
  const mutations = [
    [
      { config: { ...original.config, map: "different-map", version: 99, weather: "snow" } },
      "different-authored-setup",
    ],
    [{ config: { ...original.config, challenge: "retired-drive" } }, "unknown-drive"],
    [{ config: { ...original.config, challenge: undefined } }, "free-drive"],
    [{ branched: true }, "replay-branch"],
    [{ modified: true }, "modified"],
    [{ branched: undefined }, "unknown-attempt-origin"],
    [{ driver: "rules" }, "non-manual"],
    [{ status: "error" }, "unfinished"],
    [{ resets: 1 }, "reset"],
    [{ off_road_s: undefined }, "incomplete-audit"],
  ];
  const rows = mutations.map(([mutation], i) => ({ ...original, ...mutation, recording_id: String(i) }));
  const { unmatched, cohorts } = review(rows);
  assert.equal(cohorts.length, 0);
  assert.deepEqual(
    unmatched.map(({ eligibility }) => eligibility),
    mutations.map(([, eligibility]) => eligibility),
  );
  assert.deepEqual(unmatched[0].setup_differences, [
    { field: "version", expected: 1, saved: 99 },
    { field: "map", expected: original.config.map, saved: "different-map" },
    { field: "weather", expected: challengeById("door-zone").weather, saved: "snow" },
  ]);
  assert.ok(unmatched.every((row) => row.benchmark_verdict === null && !Object.hasOwn(row, "publication_deltas")));
});

test("separates map identities and handles missing identity and measurements explicitly", () => {
  const first = reportFor("door-zone");
  const second = reportFor("door-zone", {
    recording_id: "different-map",
    started_at: secondAt,
    config: { ...first.config, map_sha: "ffffffffffffffff" },
  });
  const missing = { ...first, recording_id: "missing", config: { ...first.config, map_sha: null } };
  const { cohorts, unmatched } = review([first, second, missing]);
  assert.equal(cohorts.length, 2);
  assert.ok(cohorts.every((cohort) => cohort.attempts[0].previous === null));
  assert.ok(cohorts[1].publications.every((publication) => publication.status === "no-matching-publication"));
  assert.equal(unmatched[0].eligibility, "eligible");
  assert.equal(unmatched[0].comparison, "missing-map-identity");
  assert.equal(unmatched[0].benchmark_verdict.pass, true);

  const metrics = first.benchmarkMetrics;
  const variants = [undefined, { ...metrics, method: "planner" }, { ...metrics, min_ttc_s: undefined }, metrics];
  const result = review(
    variants.map((benchmarkMetrics, i) => ({ ...first, recording_id: String(i), benchmarkMetrics })),
  );
  assert.deepEqual(
    result.cohorts[0].attempts.map(({ corridor }) => corridor.status),
    ["unavailable", "different-method", "incomplete-measurements", "measured"],
  );
});

test("walks earlier comparable attempts and measures recurring audit and retained coaching events", () => {
  const first = reportFor("door-zone", {
    status: "finished",
    stop_signs: 1,
    elapsed_s: 75,
    score: 70,
    incidents: [
      { type: "stop_signs_run", count: 1, at_s: 25, at_m: 98, message: "Missed stop" },
      { type: "hard_brake", at_s: 40 },
      { type: "hard_brake", at_s: 57 },
    ],
  });
  const second = reportFor("door-zone", {
    recording_id: "next",
    started_at: secondAt,
    elapsed_s: 82.5,
    incidents: [{ type: "hard_brake", at_s: 42 }],
  });
  const tied = { ...second, recording_id: "same-time" };
  const {
    cohorts: [cohort],
  } = review([second, tied, first]);
  assert.deepEqual(
    cohort.attempts.map(({ number }) => number),
    [3, 1, 2],
  );
  assert.equal(cohort.benchmark_passes, 2);
  assert.equal(cohort.first_benchmark_pass, 1);
  assert.deepEqual(cohort.audit_failure_frequency, [
    { type: "stop sign", attempts: 1 },
    { type: "timeout", attempts: 1 },
  ]);
  assert.deepEqual(cohort.retained_incident_frequency, [
    { type: "hard_brake", attempts: 3 },
    { type: "stop_signs_run", attempts: 1 },
  ]);
  assert.equal(cohort.attempts[0].incidents.events[0].at_m, 98);
  assert.equal(cohort.attempts[0].incidents.retained_by_type.hard_brake, 2);
  for (const attempt of cohort.attempts.slice(1)) {
    assert.equal(attempt.previous.attempt, 3);
    assert.equal(attempt.previous.elapsed_s, 7.5);
    assert.equal(attempt.previous.arrival_context, "different");
    assert.equal(attempt.previous.coaching_score, 21);
    assert.deepEqual(attempt.previous.resolved_failures, ["timeout", "stop sign"]);
    assert.deepEqual(attempt.previous.new_failures, []);
  }
});

test("keeps road-test examiner results separate from benchmark verdicts and measures progress in demerits", () => {
  const first = reportFor("road-test-kitsilano", {
    wrong_way_s: 2,
    incidents: [{ type: "examiner_late_stop" }],
  });
  const second = reportFor("road-test-kitsilano", {
    recording_id: "passed",
    started_at: secondAt,
    qualified: false,
  });
  const {
    cohorts: [cohort],
  } = review([second, first]);
  assert.equal(cohort.benchmark_passes, 2);
  assert.equal(cohort.examiner_passes, 1);
  assert.equal(cohort.first_examiner_pass, 1);
  assert.equal(cohort.attempts[0].examiner.pass, false);
  assert.ok(cohort.attempts[0].examiner.failures.some((failure) => failure.reason === "wrong way"));
  assert.equal(cohort.attempts[1].coaching_score, null);
  assert.equal(cohort.attempts[1].previous.coaching_score, null);
  assert.equal(
    cohort.attempts[1].previous.examiner_demerits,
    cohort.attempts[1].examiner.demerits - cohort.attempts[0].examiner.demerits,
  );
});

test("uses the newest eligible guarded publication, rejecting changes in conditions and custom runs", () => {
  const report = reportFor("door-zone");
  const matching = archivedRules.drives.find(({ id }) => id === "door-zone");
  const alternatives = [
    { ...archivedRules, track: "open", date: "2026-12-01" },
    { ...archivedRules, suite_version: "custom", date: "2026-11-30" },
    { ...archivedRules, drives: [{ ...matching, map_sha: "ffffffffffffffff" }], date: "2026-11-29" },
    {
      ...archivedRules,
      manifest: { suite: { drives: { "door-zone": { seed: report.config.seed + 1 } } } },
      date: "2026-11-28",
    },
    archivedRules,
  ];
  const { cohorts } = review([report], { ...index, rows: alternatives }, { drivers: ["rules"] });
  assert.equal(cohorts[0].publications[0].provenance.date, archivedRules.date);
});

test("command works from another directory with mixed exports, filtering and atomic gzip output", (ctx) => {
  const directory = mkdtempSync(join(tmpdir(), "jev-practice-review-"));
  ctx.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = reportFor("door-zone");
  const history = [original, reportFor("fog-junction")];
  const output = join(directory, "review.json.gz");
  writeFileSync(join(directory, "original.json"), JSON.stringify(original));
  writeFileSync(join(directory, "history.json.gz"), gzipSync(JSON.stringify(history)));
  const run = (...args) =>
    spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
      cwd: directory,
      encoding: "utf8",
    });
  const files = ["--reports", "history.json.gz,original.json"];
  const result = run(...files, "--drive", "door-zone", "--driver", "rules", "--output", output);
  assert.equal(result.status, 0, result.stderr);
  const saved = JSON.parse(gunzipSync(readFileSync(output)));
  assert.equal(saved.coverage.selected, 1);
  assert.equal(saved.coverage.duplicates, 1);
  assert.equal(saved.coverage.published_pairs, 1);
  assert.equal(result.stdout, "");
  assert.match(run(...files, "--output", "original.json").stderr, /different files/);
  assert.match(run(...files, "--driver", "missing").stderr, /Unknown published driver/);
  assert.match(run(...files, "--drive", "missing").stderr, /Unknown authored drive/);
});
