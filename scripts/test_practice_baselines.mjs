import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { driveScores } from "../static/js/bench/scores.js";
import { openPracticeBaselines, practiceBaselineCatalog } from "./practice_baselines.mjs";

const catalog = practiceBaselineCatalog();
const view = openPracticeBaselines();

test("each of the 1,240 practice baseline views resolves to evidence for its archived run", () => {
  const ids = catalog.map(({ id }) => id);
  const reports = new Map();
  assert.equal(ids.length, 1240);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of catalog) {
    const result = view(item.id);
    assert.equal(result.id, item.id);
    assert.equal(result.profile, item.profile);
    assert.equal(result.drive, item.drive);
    assert.equal(result.provenance.status, "historical");
    assert.equal(result.provenance.suite_version, "legacy");
    const path = result.provenance.report;
    if (!reports.has(path)) {
      const report = JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
      reports.set(path, { ...report, drives: new Map(report.results.map((row) => [row.challenge, row])) });
    }
    const report = reports.get(path);
    const stored = report.drives.get(item.drive);
    assert.ok(stored);
    assert.equal(result.provenance.source_commit, report.manifest.source_commit);
    assert.equal(result.provenance.track, report.manifest.track);
    const evidence = result.evidence;
    switch (item.profile) {
      case "setup":
        assert.equal(evidence.drive_identity.map.recorded, stored.map);
        assert.equal(evidence.drive_identity.version.recorded, stored.version);
        assert.equal(evidence.drive_identity.seed.recorded, report.manifest.suite.drives[item.drive].seed);
        assert.equal(evidence.drive_identity.map_sha.recorded, report.manifest.maps[stored.map].fingerprint);
        break;
      case "pace":
        assert.equal(evidence.elapsed_s, stored.time_s);
        assert.equal(evidence.reported_route_progress, stored.progress);
        assert.equal(evidence.arrived, stored.arrived);
        break;
      case "audit":
        assert.deepEqual(evidence.failures, stored.failures);
        assert.equal(evidence.pass, stored.pass);
        assert.equal(evidence.collisions_at_fault, stored.at_fault);
        assert.equal(evidence.emergency_brake_interventions, stored.safety_brakes);
        break;
      case "scores":
        assert.deepEqual(evidence.archived_score, driveScores(stored));
        assert.equal(evidence.manual_comparison_method, null);
        assert.equal(evidence.manual_comparison_score, null);
        break;
      case "decisions":
        assert.deepEqual(evidence.flagged_by_check, stored.flagged_by_check ?? null);
        assert.equal(evidence.flagged_choices, stored.flagged_choices ?? null);
        assert.equal(evidence.rules_fallbacks, stored.fallbacks);
        assert.equal(evidence.decisions, stored.decisions);
        break;
      default:
        assert.fail(`Unexpected profile ${item.profile}`);
    }
  }
  assert.equal(reports.size, 4);
});

test("setup distinguishes conditions missing from the archive and identifies current map changes", () => {
  const { drive_identity, authored_conditions, identity_status } = view("rules-guarded/door-zone/setup").evidence;
  assert.deepEqual(drive_identity.seed, { recorded: 1042, authored: 1042, relation: "match" });
  assert.deepEqual(authored_conditions.weather, { recorded: null, authored: "dry", relation: "unavailable" });
  assert.match(drive_identity.map_sha.authored, /^[0-9a-f]{16}$/);
  const sameMap = drive_identity.map_sha.recorded === drive_identity.map_sha.authored;
  assert.equal(drive_identity.map_sha.relation, sameMap ? "match" : "changed");
  assert.equal(identity_status, sameMap ? "match" : "changed");
  const road = view("cautious-open/road-test-kitsilano/setup");
  assert.equal(road.authored_title, "Kitsilano road test");
  assert.deepEqual(road.evidence.authored_conditions.park, { recorded: null, authored: true, relation: "unavailable" });
});

test("selected profiles explain what was measured, with zero distinct from no observation", () => {
  const pace = view("rules-guarded/door-zone/pace").evidence;
  assert.equal(pace.average_kmh, 18.38);
  assert.equal(pace.parked_within_kerb, null);
  const audit = view("rules-guarded/fog-junction/audit").evidence;
  assert.deepEqual(audit.timed_clearance.min_ttc_s, { value: null, recorded: true });
  assert.equal(audit.emergency_brake_interventions, 0);
  const guarded = view("rules-guarded/door-zone/decisions").evidence;
  const open = view("rules-open/door-zone/decisions").evidence;
  assert.equal(guarded.decisions_per_minute, 190.6);
  assert.equal(guarded.fallback_percent, 0);
  assert.equal(guarded.flagged_choices_per_1000_decisions, null);
  assert.equal(open.flagged_choices_per_1000_decisions, 0);
});

test("CLI catalog selectors, view lookup and errors are available from any working directory", () => {
  const script = fileURLToPath(new URL("./practice_baselines.mjs", import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", cwd: "/tmp" });
  const list = run("--list", "--baseline", "cautious-open", "--drive", "road-test-kitsilano");
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(JSON.parse(list.stdout), {
    format: "jev-practice-baseline/1",
    total: 5,
    views: ["setup", "pace", "audit", "scores", "decisions"].map(
      (profile) => `cautious-open/road-test-kitsilano/${profile}`,
    ),
  });
  const found = run("--view", "rules-open/door-zone/decisions");
  assert.equal(found.status, 0, found.stderr);
  assert.equal(JSON.parse(found.stdout).evidence.flagged_choices, 0);
  const invalid = run("--list", "--profile", "bogus");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Unknown profile "bogus"/);
  const missing = run("--view", "bogus");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Unknown view "bogus"/);
});
