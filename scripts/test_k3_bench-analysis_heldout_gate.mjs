// Checks for scripts/heldout_report.mjs and scripts/run_gate.mjs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { heldoutPlan } from "../static/js/bench/heldout.js";
import {
  freshTunedSeed,
  GAP_FORMAT,
  gapMarkdown,
  gapsMarkdown,
  gapText,
  heldoutGap,
  heldoutPairs,
  main as heldoutMain,
  usedSeeds,
} from "./heldout_report.mjs";
import {
  GATE_FORMAT,
  gateFrom,
  gateMarkdown,
  gateMeasures,
  gateReport,
  gateText,
  gateThresholds,
  main as gateMain,
  THRESHOLDS,
} from "./run_gate.mjs";
import { describeReport } from "./run_groups.mjs";
import assert from "./safe_assert.mjs";

const makeDrive = (id, { pass = true, failures = [], time_s = 80, rms_jerk = 1.2, collisions = 0, ...extra } = {}) => ({
  id,
  pass,
  arrived: pass,
  progress: pass ? 1 : 0.6,
  distance_m: 1000,
  time_s,
  stopped_s: 10,
  rms_jerk,
  hard_brakes: 0,
  max_lat_accel: 1.5,
  collisions,
  at_fault: collisions,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: pass ? 0 : 1,
  off_road_s: 0,
  min_ttc_s: 4.5,
  min_headway_s: 2.5,
  safety_brakes: 0,
  decisions: 100,
  fallbacks: 0,
  wall_ms: 1200,
  tags: { length_m: 1000, signals: 2, stops: 1, lefts: 1, rights: 1 },
  failures: pass ? [] : failures.length ? failures : ["failed_to_yield"],
  ...extra,
});

const dir = mkdtempSync(join(tmpdir(), "jev-k3-heldout-gate-"));
try {
  // freshTunedSeed & usedSeeds
  assert.equal(freshTunedSeed([1, 2, 3]), 4);
  assert.equal(freshTunedSeed(Array.from({ length: 100 }, (_, i) => i + 1)), 104);

  const plan = heldoutPlan("kitsilano");
  const heldoutIds = plan.seeds.flatMap((seed) => Array.from({ length: plan.count }, (_, i) => `s${seed}-${i + 1}`));
  const tunedResults = Array.from({ length: 12 }, (_, i) => makeDrive(`s1-${i + 1}`, { pass: true, time_s: 75 }));
  const heldoutResults = heldoutIds.map((id, i) =>
    makeDrive(id, { pass: i < 8, failures: i < 8 ? [] : ["failed_to_yield"], time_s: i < 8 ? 85 : 150, rms_jerk: 4 }),
  );
  const tunedReport = {
    suite_version: "v2",
    config: {
      brain: "rules",
      map: "kitsilano",
      count: 12,
      seed: 1,
      npcs: 40,
      mode: "lockstep",
      weather: "dry",
      features: "city",
      pack: 3,
      engine: "node v22.23.5",
    },
    summary: { pass_rate: 1 },
    results: tunedResults,
  };
  const heldoutReport = {
    suite_version: "v2",
    config: {
      brain: "rules",
      map: "kitsilano",
      count: heldoutResults.length,
      seed: plan.seeds[0],
      seeds: plan.seeds,
      heldout: true,
      npcs: 40,
      mode: "lockstep",
      weather: "dry",
      features: "city",
      pack: 3,
      engine: "node v22.23.5",
    },
    summary: { pass_rate: 8 / 12 },
    results: heldoutResults,
  };

  const runsDir = join(dir, "runs");
  const studyDir = join(dir, "study");
  const tunedPath = join(studyDir, "tuned.json");
  const heldoutPath = join(studyDir, "heldout.json");
  writeFileSync(join(dir, "seed2.json"), JSON.stringify({ config: { seed: 2 }, results: [] }));
  assert.deepEqual(usedSeeds(dir), [2]);
  assert.deepEqual(usedSeeds(runsDir), []);

  const tunedEntry = describeReport(tunedReport, "tuned.json");
  const heldoutEntry = describeReport(heldoutReport, "heldout.json");

  const gap = heldoutGap(tunedEntry, heldoutEntry, { used: [1, 2] });
  assert.equal(gap.format, GAP_FORMAT);
  assert.equal(gap.tuned.passed, 12);
  assert.equal(gap.heldout.passed, 8);
  assert.ok(gap.gap_points > 33 && gap.gap_points < 34);
  assert.equal(gap.next.length, 3);
  assert.ok(gap.next[1].includes("--seed 3"));

  // Never names any held-out route ID in text or Markdown
  const text = gapText(gap);
  const md = gapMarkdown(gap);
  for (const id of heldoutIds) {
    assert.ok(!text.includes(id), `text leaked held-out route ${id}`);
    assert.ok(!md.includes(id), `markdown leaked held-out route ${id}`);
  }
  assert.ok(md.includes("none is named here"));
  assert.ok(gapsMarkdown([gap]).includes("## Held-out gaps"));

  // Refuses incomplete held-out set, swapped order, different drivers
  const partialHeld = describeReport({ ...heldoutReport, results: heldoutResults.slice(0, 6) }, "partial-heldout.json");
  assert.throws(() => heldoutGap(tunedEntry, partialHeld), /complete held-out set/);
  assert.throws(() => heldoutGap(heldoutEntry, tunedEntry), /holds held-out routes/);
  assert.throws(() => heldoutPairs([tunedEntry]), /found 1 tuned and 0 held out/);

  // CLI: --max-gap, --max-score-drop, --json, --summary
  const { mkdirSync } = await import("node:fs");
  mkdirSync(studyDir, { recursive: true });
  writeFileSync(tunedPath, JSON.stringify(tunedReport));
  writeFileSync(heldoutPath, JSON.stringify(heldoutReport));
  const gapJson = join(dir, "gap.json");
  const gapSum = join(dir, "gap.md");
  assert.equal(heldoutMain(["--json", gapJson, "--summary", gapSum, "--runs", dir, tunedPath, heldoutPath]), 0);
  assert.equal(JSON.parse(readFileSync(gapJson, "utf8")).driver, "rules");
  assert.ok(readFileSync(gapSum, "utf8").includes("## Held-out gap: rules"));
  assert.equal(heldoutMain(["--max-gap", "20", "--runs", dir, tunedPath, heldoutPath]), 1);
  assert.equal(heldoutMain(["--max-gap", "40", "--runs", dir, tunedPath, heldoutPath]), 0);
  assert.equal(heldoutMain(["--max-score-drop", "5", "--runs", dir, tunedPath, heldoutPath]), 1);
  assert.equal(heldoutMain(["--max-score-drop", "60", "--runs", dir, tunedPath, heldoutPath]), 0);

  // run_gate: all 16 thresholds, fail-closed on unrecorded metrics, --gate FILE + CLI override, filters
  assert.equal(THRESHOLDS.length, 16);
  const parsedThresholds = gateThresholds({ min_pass_rate: 0.9, "max-flags-per-decision": "0.05", min_pace: 50 });
  assert.deepEqual(parsedThresholds, { "min-pass-rate": 0.9, "max-flags-per-decision": 0.05, "min-pace": 50 });
  assert.throws(() => gateThresholds({ nope: 1 }), /Unknown threshold/);
  assert.throws(() => gateThresholds({ "min-score": -1 }), /at least 0/);

  const modelReport = {
    suite_version: "v2",
    config: {
      brain: "jev",
      map: "kitsilano",
      count: 2,
      seed: 1,
      npcs: 40,
      mode: "lockstep",
      weather: "dry",
      features: "city",
      track: "open",
      pack: 3,
      engine: "node v22.23.5",
    },
    summary: { pass_rate: 1 },
    results: [
      makeDrive("s1-1", {
        pass: true,
        time_s: 75,
        model_decisions: 95,
        fallback_decisions: 5,
        cost_usd: 0.15,
        flagged_choices: 2,
      }),
      makeDrive("s1-2", {
        pass: true,
        time_s: 80,
        model_decisions: 98,
        fallback_decisions: 2,
        cost_usd: 0.2,
        flagged_choices: 1,
      }),
    ],
  };
  const modelEntry = describeReport(modelReport, "model.json");
  const measures = gateMeasures(modelEntry);
  assert.equal(measures.passed, 2);
  assert.equal(measures.pass_rate, 1);
  assert.ok(measures.pace > 80);
  assert.ok(measures.time_lost_s_per_km < 15);
  assert.equal(measures.flagged_choices, 3);
  assert.equal(measures.flags_per_decision, 0.015);
  assert.equal(measures.cost_usd, 0.35);

  // Passing gate
  const passGate = gateReport(
    modelEntry,
    gateThresholds({
      min_passed: 2,
      min_pace: 80,
      max_time_lost: 20,
      max_flags_per_decision: 0.02,
      min_model_share: 0.9,
      max_fallback_share: 0.05,
      max_cost: 0.5,
    }),
  );
  assert.equal(passGate.ok, true);
  assert.ok(gateText([passGate]).includes("passed the gate"));
  assert.ok(gateMarkdown([passGate]).includes("All 1 reports passed the gate."));

  // Fail-closed on unrecorded metric (Rules has no model_share)
  const rulesGate = gateReport(tunedEntry, gateThresholds({ min_model_share: 0.5 }));
  assert.equal(rulesGate.ok, false);
  assert.equal(rulesGate.checks[0].value, null);
  assert.ok(gateText([rulesGate]).includes("not recorded"));

  // Stopped run fails unless allowStopped
  const stoppedEntry = describeReport({ ...modelReport, stopped: "fail-fast" }, "stopped.json");
  assert.equal(gateReport(stoppedEntry, gateThresholds({ min_passed: 1 })).ok, false);
  assert.equal(gateReport(stoppedEntry, gateThresholds({ min_passed: 1 }), { allowStopped: true }).ok, true);

  // --require-pass names drives; --write-gate thresholds are ones the report itself meets
  assert.equal(gateReport(modelEntry, {}, { requirePass: ["s1-1", "s1-2"] }).ok, true);
  assert.equal(gateReport(modelEntry, {}, { requirePass: ["s1-1", "s1-9"] }).ok, false);
  assert.throws(() => gateReport(heldoutEntry, {}, { requirePass: ["x"] }), /totals only/);
  const written = gateThresholds(gateFrom([modelEntry, tunedEntry]));
  assert.ok(Object.keys(written).length >= 4);
  for (const entry of [modelEntry, tunedEntry]) assert.equal(gateReport(entry, written).ok, true);

  const reference = join(dir, "reference.json");
  writeFileSync(reference, JSON.stringify(modelReport));
  assert.equal(gateMain(["--no-worse-than", reference, reference]), 0);
  assert.equal(gateMain(["--no-worse-than", reference, "--min-passed", "3", reference]), 1);

  // CLI: --gate FILE overridden by CLI, directory filtering (--driver, --track)
  const gateDir = join(dir, "gate-runs");
  mkdirSync(gateDir, { recursive: true });
  writeFileSync(join(gateDir, "rules.json"), JSON.stringify(tunedReport));
  writeFileSync(join(gateDir, "jev.json"), JSON.stringify(modelReport));
  const gateFile = join(dir, "policy.json");
  writeFileSync(gateFile, JSON.stringify({ min_score: 99, max_violations: 0 }));
  const gateOut = join(dir, "gate-out.json");
  assert.equal(
    gateMain([
      "--gate",
      gateFile,
      "--min-score",
      "60",
      "--driver",
      "jev",
      "--track",
      "open",
      "--json",
      gateOut,
      gateDir,
    ]),
    0,
  );
  const gateJson = JSON.parse(readFileSync(gateOut, "utf8"));
  assert.equal(gateJson.format, GATE_FORMAT);
  assert.equal(gateJson.reports.length, 1);
  assert.equal(gateJson.reports[0].driver, "jev");
  assert.equal(gateJson.ok, true);
  assert.equal(gateMain(["--gate", gateFile, "--driver", "jev", gateDir]), 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_heldout_gate: ok");
