import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { challengeById } from "../static/js/lab/challenges.js";
import { arenaEvidence, arenaVerdictEvidence, evidenceCatalog, publishedEvidence } from "./arena_evidence.mjs";
import { activeSuite } from "./canonical_suite.mjs";
import { loadRepeatRuns } from "./compare_repeats.mjs";
import { artifactBytes, MAX_RECORDING_BYTES } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";

const dir = mkdtempSync(join(tmpdir(), "jev-arena-evidence-"));
const command = fileURLToPath(new URL("./arena_evidence.mjs", import.meta.url));
const node = ["--experimental-default-type=module", command];
const engine = "node v22.23.5";
const source = "a".repeat(40);
const right = "llm:fixture";
const tracks = { open: "open", guarded: "guarded" };
const conditions = activeSuite.arena.drives;
const ids = Object.keys(conditions);
const settings = { url: "https://example.net/v1", output_config: { effort: "low" } };

function repeat(driver, attempt, track = tracks.open) {
  const first = driver === "jev";
  return {
    format: "jev-model-recording/1",
    header: {
      driver,
      engine,
      recorded_at: `2026-11-27T0${attempt}:00:00Z`,
      suite_version: activeSuite.version,
      manifest: {
        format: "jev-run-manifest/2",
        source_commit: source,
        source_dirty: false,
        engine,
        engine_version: "12.4",
        track,
        driver,
        suite_version: activeSuite.version,
      },
      arena: { set: "all", ids, track },
      maps: activeSuite.maps,
    },
    results: Object.fromEntries(
      ids.map((challenge) => {
        const fog = challenge === "fog-junction";
        const pass = !fog || (first ? attempt === 1 : attempt === 2);
        const { weather, time } = challengeById(challenge);
        return [
          challenge,
          {
            ...conditions[challenge],
            challenge,
            suite_version: activeSuite.version,
            weather,
            time,
            track,
            car: "compact",
            mode: "lockstep",
            arrived: pass,
            pass,
            failures: pass ? [] : ["timeout"],
            progress: pass ? 1 : 0.5,
            time_s: 30,
            distance_m: 200,
            collisions: 0,
            at_fault: 0,
            red_lights: 0,
            stop_signs: 0,
            failed_to_yield: 0,
            off_road_s: 0,
            speeding_s: 0,
            safety_brakes: fog ? (first ? 1 : 2) : 0,
            hard_brakes: first ? 1 : 0,
            rms_jerk: first && attempt === 1 && challenge === "door-zone" ? null : 2,
            max_lat_accel: 2,
            min_ttc_s: null,
            min_headway_s: null,
            decisions: fog ? 10 : 30,
            model_decisions: 5,
            partial_decisions: 1,
            local_decisions: 5,
            fallback_decisions: 0,
            fallbacks: 0,
            ...(track === tracks.open ? { flagged_choices: fog ? 4 : 0 } : {}),
            calls: 5,
            cost_usd: 0.01,
          },
        ];
      }),
    ),
    drives: Object.fromEntries(
      ids.map((id) => [
        id,
        {
          queue: [
            {
              response: {
                meta: { model: first ? "jev-fixture" : "llm-fixture" },
                ...(first ? {} : { trace: { request: settings } }),
              },
            },
          ],
        },
      ]),
    ),
  };
}

function save(name, data) {
  const path = join(dir, `${name}.json`);
  writeFileSync(path, JSON.stringify(data));
  return path;
}

try {
  const plan = save("plan", {
    format: "jev-arena-repeat-plan/1",
    suite_version: activeSuite.version,
    track: "open",
    source_commit: source,
    engine,
    engine_version: "12.4",
    repeats_per_driver: 2,
    drivers: {
      jev: { model: "jev-fixture" },
      [right]: { model: "llm-fixture", provider_url: settings.url, effort: "low" },
    },
  });
  const a = repeat("jev", 1);
  const b = repeat("jev", 2);
  const c = repeat(right, 1);
  const d = repeat(right, 2);
  b.results["fog-junction"].failures.push("timeout");
  const paths = [save("c", c), save("b", b), save("d", d), save("a", a)];
  const invalid = structuredClone(a);
  invalid.results["fog-junction"].failures = ["timeout"];
  assert.throws(
    () => loadRepeatRuns([...paths.slice(0, 3), save("invalid", invalid)], plan),
    /invalid challenge result/,
  );
  invalid.results["fog-junction"].pass = false;
  invalid.results["fog-junction"].failures = [];
  assert.throws(
    () => loadRepeatRuns([...paths.slice(0, 3), save("invalid", invalid)], plan),
    /invalid challenge result/,
  );
  const groups = loadRepeatRuns(paths, plan);
  const catalog = evidenceCatalog();
  assert.equal(catalog.length, 250);
  assert.equal(new Set(catalog.map(({ id }) => id)).size, 250);
  assert.equal(evidenceCatalog(["fog", "rain"], ["pass-rate", "hard-brakes"]).length, 4);
  assert.throws(() => evidenceCatalog(["__proto__"]), /Unknown panel/);
  const report = arenaEvidence(groups, catalog, { planChecked: true });
  assert.equal(report.views.length, 250);
  assert.equal(report.plan_checked, true);
  assert.equal(report.provenance, "recording-manifests");
  assert.deepEqual(
    report.drivers.map(({ driver }) => driver),
    ["jev", right],
  );
  assert.match(report.drivers[0].recordings[0].recorded_at, /T01:00/);
  const view = (id) => report.views.find((entry) => entry.id === id);
  const byPanel = Object.fromEntries(report.panels.map(({ id, drives }) => [id, drives]));
  assert.equal(byPanel.all.length, 62);
  assert.equal(byPanel.challenges.length, 60);
  assert.equal(byPanel["road-tests"].length, 2);
  assert.equal(byPanel.parking.length, 3);
  assert.ok(byPanel.overnight.includes("after-midnight"));
  assert.ok(byPanel.judgment.includes("right-on-red"));
  for (const entry of report.views) {
    assert.ok(byPanel[entry.panel].length > 0);
    assert.ok(entry.matched_drives.length > 0, entry.id);
    assert.equal(entry.drivers[0].measurements, 2, entry.id);
    assert.equal(entry.drivers[1].measurements, 2, entry.id);
    assert.equal(entry.comparisons[0].available_pairings, 4, entry.id);
  }

  const pass = view("all/pass-rate");
  assert.deepEqual(pass.drivers[0].spread, { min: 98.38709677, mean: 99.19354839, median: 99.19354839, max: 100 });
  assert.equal(pass.comparisons[0].evidence, "repeated");
  assert.equal(pass.comparisons[0].tied, 2);
  assert.equal(pass.comparisons[0].left_above, 1);
  assert.equal(pass.comparisons[0].right_above, 1);
  assert.equal(pass.comparisons[0].range_relation, "same-bounds");
  assert.equal(pass.comparisons[0].influence[0].gap_without_drive, 0);
  const jerk = view("all/jerk");
  assert.equal(jerk.matched_drives.length, 61);
  assert.deepEqual(jerk.drivers[0].observations[0].missing_drives, ["door-zone"]);
  assert.deepEqual(jerk.drivers[1].observations[0].missing_drives, []);
  assert.equal(jerk.drivers[1].observations[0].denominator, 61);
  const flags = view("all/flags");
  const fogCount = byPanel.fog.length;
  assert.ok(fogCount >= 1);
  assert.equal(flags.drivers[0].observations[0].numerator, 4);
  assert.equal(flags.drivers[0].observations[0].denominator, 10 + 61 * 30);
  assert.equal(flags.drivers[0].observations[0].value, (4 / 1840) * 100);
  assert.equal(view("all/hard-brakes").drivers[0].spread.mean, 5);
  assert.equal(view("all/hard-brakes").comparisons[0].range_relation, "left-above");
  assert.notEqual(view("all/score").comparisons[0].influence[0].change_vs_full, 0);

  const verdicts = arenaVerdictEvidence(groups, { planChecked: true });
  assert.equal(verdicts.format, "jev-arena-verdict-evidence/1");
  assert.equal(verdicts.plan_checked, true);
  assert.equal(verdicts.drives.length, 62);
  assert.match(verdicts.drivers[0].recordings[0].content_sha, /^[0-9a-f]{64}$/);
  assert.deepEqual(verdicts, arenaVerdictEvidence(loadRepeatRuns([...paths].reverse(), plan), { planChecked: true }));
  const fogVerdict = verdicts.drives.find(({ id }) => id === "fog-junction");
  assert.equal(fogVerdict.drivers[0].verdict, "mixed");
  assert.deepEqual(fogVerdict.drivers[0].failure_reasons, [{ reason: "timeout", occurrences: 1 }]);
  assert.deepEqual(fogVerdict.drivers[0].observations[1], {
    repeat: 2,
    pass: false,
    failures: ["timeout"],
    decisions: 10,
    flagged_choices: 4,
    flags_per_100_decisions: 40,
    audits: { collisions: 0, at_fault: 0, red_lights: 0, stop_signs: 0, failed_to_yield: 0, off_road_s: 0 },
    safety_brakes: 1,
    fallbacks: 0,
  });
  assert.deepEqual(fogVerdict.pairs[0], {
    left: "jev",
    right,
    evidence: "repeated",
    both_passed: 1,
    both_failed: 1,
    left_only_passed: 1,
    right_only_passed: 1,
    direction: "reverses",
    unanimous_difference: false,
    pass_gap_percentage_points: 0,
  });
  const doorVerdict = verdicts.drives.find(({ id }) => id === "door-zone");
  assert.equal(doorVerdict.drivers[0].verdict, "always-passed");
  assert.equal(doorVerdict.pairs[0].direction, "tied");
  assert.equal(doorVerdict.pairs[0].both_passed, 4);
  assert.throws(() => arenaVerdictEvidence(groups, { drives: ["unknown-drive"] }), /Unknown drive/);

  const guarded = save("guarded", repeat("jev", 1, tracks.guarded));
  const small = arenaEvidence(loadRepeatRuns([guarded]), evidenceCatalog(["all"], ["flags", "pass-rate"]));
  assert.equal(small.views[0].matched_drives.length, 0);
  assert.equal(small.views[0].drivers[0].spread, null);
  assert.equal(small.views[0].drivers[0].evidence, "unmeasured");
  assert.equal(small.views[1].drivers[0].evidence, "observed");
  assert.deepEqual(small.views[1].comparisons, []);
  assert.throws(() => loadRepeatRuns([paths[0], guarded]), /same clean source/);
  assert.throws(() => loadRepeatRuns([paths[0], save("copy", c)]), /copies of the same recording/);

  const zero = repeat("jev", 1);
  for (const drive of Object.values(zero.results)) {
    drive.model_decisions = 0;
    drive.partial_decisions = 0;
  }
  zero.results["fog-junction"].decisions = 0;
  zero.results["fog-junction"].flagged_choices = 0;
  const zeroReport = arenaEvidence(
    loadRepeatRuns([save("unexposed", zero), paths[0]]),
    evidenceCatalog(["all"], ["partial-share"]),
  );
  assert.equal(zeroReport.views[0].matched_drives.length, 62);
  assert.equal(zeroReport.views[0].drivers[0].observations[0].denominator, 0);
  assert.equal(zeroReport.views[0].drivers[0].observations[0].exposed_drives, 0);
  assert.equal(zeroReport.views[0].comparisons[0].evidence, "unmeasured");
  assert.equal(zeroReport.views[0].comparisons[0].possible_pairings, 1);
  const zeroVerdict = arenaVerdictEvidence(loadRepeatRuns([save("no-exposure", zero)]), {
    drives: ["fog-junction"],
  });
  assert.equal(zeroVerdict.drives[0].drivers[0].verdict, "observed");
  assert.equal(zeroVerdict.drives[0].drivers[0].observations[0].flagged_choices, 0);
  assert.equal(zeroVerdict.drives[0].drivers[0].observations[0].flags_per_100_decisions, null);

  const listed = JSON.parse(execFileSync(process.execPath, [...node, "--list"], { encoding: "utf8" }));
  assert.deepEqual(listed, catalog);
  const bad = spawnSync(process.execPath, [...node, "--list", "--published"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /only accepts view selectors/);
  const markdown = execFileSync(
    process.execPath,
    [...node, "--plan", plan, "--panel", "road-tests", "--metric", "pass-rate", "--markdown", ...paths],
    { encoding: "utf8" },
  );
  assert.match(markdown, /road-tests\/pass-rate \| 2 \| jev \| 2 \| repeated/);
  assert.match(markdown, /\| jev \| llm:fixture \| 4 \| repeated \| 0 \/ 0 \/ 0 \| same-bounds/);
  assert.doesNotMatch(markdown, /example\.net|fixture\.json/);
  const verdictMarkdown = execFileSync(
    process.execPath,
    [...node, "--plan", plan, "--verdicts", "--drive", "fog-junction", "--markdown", ...paths],
    { encoding: "utf8" },
  );
  assert.match(verdictMarkdown, /fog-junction \| jev \| 1 \| 1 \| mixed \| timeout \(1\)/);
  assert.match(verdictMarkdown, /fog-junction \| jev \| llm:fixture \| 1 \| 1 \| 1 \| 1 \| repeated/);
  assert.doesNotMatch(verdictMarkdown, /door-zone/);
  const badMode = spawnSync(process.execPath, [...node, "--verdicts", "--metric", "score"], { encoding: "utf8" });
  assert.equal(badMode.status, 1);
  assert.match(badMode.stderr, /Use --verdicts with drive IDs/);

  // Boat may sync working files over a warm clone whose HEAD has an older results index.
  const checkout = join(dir, "publication");
  const index = join(checkout, "data/results.json");
  mkdirSync(join(checkout, "data/recordings"), { recursive: true });
  mkdirSync(join(checkout, "data/submissions/2026-11-20"), { recursive: true });
  const published = [
    "data/recordings/jev-open-2026-11-20.json.gz",
    "data/submissions/2026-11-20/claude-haiku-open-2026-11-20.json.gz",
  ].map((path) => join(checkout, path));
  const indexed = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));
  const original = "data/recordings/claude-haiku-open-2026-11-20.json.gz";
  const row = indexed.rows.find(({ recording }) => recording === original);
  const submitted = `submission:fixture:${row.driver}`;
  indexed.drivers[submitted] = { ...indexed.drivers[row.driver], submitter: "fixture" };
  Object.assign(row, {
    recording: "data/submissions/2026-11-20/claude-haiku-open-2026-11-20.json.gz",
    submitted_driver: row.driver,
    driver: submitted,
    submitter: "fixture",
  });
  copyFileSync(new URL("../data/recordings/jev-open-2026-11-20.json.gz", import.meta.url), published[0]);
  copyFileSync(new URL(`../${original}`, import.meta.url), published[1]);
  writeFileSync(index, JSON.stringify(indexed));
  const env = checkoutGitEnvironment();
  const git = (...args) => execFileSync("git", args, { cwd: checkout, env, stdio: "ignore" });
  git("init");
  git("add", "data");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Publish a tape");
  const publication = publishedEvidence(checkout);
  assert.throws(() => publication.readTape(paths[0]), /does not match a repository publication/);
  const historicalGroups = loadRepeatRuns(published, undefined, { published: publication });
  const historical = arenaEvidence(historicalGroups, evidenceCatalog(["all"], ["pass-rate", "flags"]), {
    published: true,
  });
  assert.equal(historical.provenance, "published-observations");
  assert.equal(historical.suite_version, "legacy");
  assert.match(historical.source_commit, /^[0-9a-f]{40}$/);
  assert.equal(historical.views[0].matched_drives.length, 62);
  assert.equal(historical.views[0].comparisons[0].evidence, "observed");
  assert.equal(historical.views[0].drivers[1].driver, submitted);
  assert.equal(historical.views[0].drivers[0].observations[0].numerator, 62);
  assert.equal(historical.views[0].drivers[1].observations[0].numerator, 61);
  assert.equal(historical.views[1].drivers[0].observations[0].numerator, 8);
  assert.equal(historical.views[1].drivers[1].observations[0].numerator, 216);
  const historicalVerdicts = arenaVerdictEvidence(historicalGroups, { published: true });
  assert.equal(historicalVerdicts.drives.length, 62);
  assert.equal(historicalVerdicts.provenance, "published-observations");
  const difference = historicalVerdicts.drives.find(({ pairs }) => pairs[0].unanimous_difference);
  assert.equal(difference.pairs[0].direction, "left");
  assert.equal(difference.pairs[0].evidence, "observed");
  assert.equal(difference.pairs[0].pass_gap_percentage_points, 100);

  const [tape] = published;
  const edited = publication.readTape(tape);
  edited.results["door-zone"].safety_brakes++;
  writeFileSync(tape, artifactBytes(tape, JSON.stringify(edited), MAX_RECORDING_BYTES));
  assert.throws(
    () => loadRepeatRuns([tape], undefined, { published: publication }),
    /differs from the committed publication/,
  );
  appendFileSync(index, "\n");
  assert.throws(() => publishedEvidence(checkout), /data\/results\.json differs from the committed publication/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Arena evidence: 250 views, shared repeat validation, matched exposure, and observed gaps passed.");
