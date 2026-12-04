// Checks for scripts/run_groups.mjs, scripts/run_spread.mjs, scripts/bench_repeat.mjs and scripts/driver_margin.mjs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { completeRepeat, main as repeatMain, repeatPlan, reservedOptions } from "./bench_repeat.mjs";
import {
  allMargins,
  driverMargin,
  MARGIN_FORMAT,
  main as marginMain,
  marginMarkdown,
  marginReasons,
  marginText,
  pairsMarkdown,
  perDriveMarkdown,
} from "./driver_margin.mjs";
import {
  describeReport,
  differingConditions,
  filterReports,
  groupByDriver,
  isHeldout,
  loadReports,
  matchedDrives,
  rangeText,
  splitCli,
  stopReason,
} from "./run_groups.mjs";
import {
  driveHistory,
  main as spreadMain,
  repeatSpread,
  SPREAD_FORMAT,
  spreadIssues,
  spreadMarkdown,
  spreadText,
} from "./run_spread.mjs";
import assert from "./safe_assert.mjs";

const makeDrive = (id, { pass = true, failures = [], time_s = 80, rms_jerk = 1.2, collisions = 0, ...extra } = {}) => ({
  id,
  pass,
  arrived: pass,
  progress: pass ? 1 : 0.7,
  distance_m: 800,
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
  wall_ms: 1500,
  tags: { length_m: 800, signals: 2, stops: 1, lefts: 1, rights: 1 },
  failures: pass ? [] : failures.length ? failures : ["failed_to_yield"],
  ...extra,
});

const makeBenchReport = ({ brain = "jev", results, weather = "dry", features = "city", track, seed = 1, ...rest }) => ({
  suite_version: "v2",
  config: {
    brain,
    map: "kitsilano",
    count: results.length,
    seed,
    npcs: 40,
    mode: "lockstep",
    weather,
    features,
    ...(track ? { track } : {}),
    pack: 3,
    engine: "node v22.23.5",
    ...rest.config,
  },
  summary: { pass_rate: results.filter((r) => r.pass).length / results.length },
  results,
  ...(rest.stopped ? { stopped: rest.stopped } : {}),
});

const dir = mkdtempSync(join(tmpdir(), "jev-k3-repeats-"));
try {
  // run_groups: splitCli, isHeldout, stopReason, describeReport, loadReports (.json, .json.gz, duplicate names, filterReports)
  assert.deepEqual(splitCli(["a.json", "--top", "5", "--markdown", "--", "--literal"], ["top"]), {
    options: ["--top", "5", "--markdown"],
    paths: ["a.json", "--literal"],
  });

  const heldReport = makeBenchReport({
    brain: "rules",
    seed: 101,
    results: [makeDrive("s101-1")],
  });
  assert.equal(isHeldout(heldReport), true);
  assert.equal(stopReason(makeBenchReport({ results: [makeDrive("s1-1")], stopped: "budget" })), "budget");
  assert.equal(stopReason(makeBenchReport({ results: [makeDrive("s1-1")] })), null);

  const subA = mkdtempSync(join(dir, "sub-a-"));
  const subB = mkdtempSync(join(dir, "sub-b-"));
  const r1 = makeBenchReport({
    brain: "jev",
    track: "open",
    results: [
      makeDrive("s1-1", {
        pass: true,
        flagged_choices: 2,
        model_decisions: 90,
        fallback_decisions: 10,
        cost_usd: 0.12,
        tokens: 1000,
      }),
      makeDrive("s1-2", {
        pass: false,
        failures: ["red_light"],
        red_lights: 1,
        flagged_choices: 3,
        model_decisions: 85,
        fallback_decisions: 15,
        cost_usd: 0.13,
        tokens: 1100,
      }),
      makeDrive("s1-3", {
        pass: true,
        time_s: 90,
        flagged_choices: 1,
        model_decisions: 95,
        fallback_decisions: 5,
        cost_usd: 0.11,
        tokens: 900,
      }),
    ],
  });
  const r2 = makeBenchReport({
    brain: "jev",
    track: "open",
    results: [
      makeDrive("s1-1", {
        pass: true,
        time_s: 84,
        flagged_choices: 1,
        model_decisions: 92,
        fallback_decisions: 8,
        cost_usd: 0.12,
        tokens: 1000,
      }),
      makeDrive("s1-2", {
        pass: false,
        failures: ["red_light"],
        red_lights: 1,
        flagged_choices: 4,
        model_decisions: 80,
        fallback_decisions: 20,
        cost_usd: 0.14,
        tokens: 1200,
      }),
      makeDrive("s1-3", {
        pass: false,
        failures: ["failed_to_yield"],
        time_s: 120,
        flagged_choices: 2,
        model_decisions: 90,
        fallback_decisions: 10,
        cost_usd: 0.12,
        tokens: 950,
      }),
    ],
  });
  const r3 = makeBenchReport({
    brain: "jev",
    track: "open",
    results: [
      makeDrive("s1-1", {
        pass: true,
        wall_ms: 9999,
        flagged_choices: 2,
        model_decisions: 90,
        fallback_decisions: 10,
        cost_usd: 0.12,
        tokens: 1000,
      }),
      makeDrive("s1-2", {
        pass: false,
        failures: ["red_light"],
        red_lights: 1,
        flagged_choices: 3,
        model_decisions: 85,
        fallback_decisions: 15,
        cost_usd: 0.13,
        tokens: 1100,
      }),
      makeDrive("s1-3", {
        pass: true,
        time_s: 90,
        flagged_choices: 1,
        model_decisions: 95,
        fallback_decisions: 5,
        cost_usd: 0.11,
        tokens: 900,
      }),
    ],
  });
  const p1 = join(subA, "same.json");
  const p2 = join(subB, "same.json");
  const p3 = join(dir, "rep3.json.gz");
  writeFileSync(p1, JSON.stringify(r1));
  writeFileSync(p2, JSON.stringify(r2));
  writeFileSync(p3, gzipSync(JSON.stringify(r3)));

  const loaded = loadReports([p1, p2, p3]);
  assert.equal(loaded.length, 3);
  assert.equal(loaded[0].name, "same.json");
  assert.equal(loaded[1].name, p2);
  assert.equal(loaded[0].content, loaded[2].content);
  assert.deepEqual(matchedDrives(loaded), ["s1-1", "s1-2", "s1-3"]);
  assert.deepEqual(differingConditions(loaded), []);
  assert.equal(groupByDriver(loaded).get("jev").length, 3);
  assert.equal(filterReports(loaded, { driver: "jev", track: "open", weather: "dry", suite: "v2" }).length, 3);
  assert.equal(filterReports(loaded, { weather: "rain" }).length, 0);
  assert.equal(rangeText({ min: 2, max: 2 }), "2");
  assert.equal(rangeText({ min: 1.5, max: 3.5 }, 1), "1.5 to 3.5");

  // run_spread: repeatSpread, separate metrics, varied/always_failed/identical, markdown/text/issues/CLI
  const spread = repeatSpread(loaded);
  assert.equal(spread.format, SPREAD_FORMAT);
  assert.equal(spread.repeats, 3);
  assert.equal(spread.drives.always_passed, 1);
  assert.equal(spread.drives.always_failed, 1);
  assert.equal(spread.drives.varied, 1);
  assert.equal(spread.varied[0].id, "s1-3");
  assert.equal(spread.always_failed[0].id, "s1-2");
  assert.equal(spread.identical_repeats.length, 1);
  assert.equal(spread.all_identical, false);
  assert.ok(spread.separate.flags_per_decision.mean > 0);
  assert.ok(spread.separate.audited_violations.min >= 1);
  assert.equal(spread.reasons[0].reason, "red_light");
  assert.equal(spread.reasons[0].every_repeat, true);
  assert.ok(spreadText(spread).includes("varied s1-3"));
  assert.ok(spreadMarkdown(spread).includes("## Repeat spread: jev"));
  assert.equal(spreadIssues(spread, { check: true }).length, 1);
  assert.equal(spreadIssues(spread, { maxScoreRange: 0.1 }).length, 1);

  // Held-out aggregate-only enforcement in run_spread
  const heldSpread = repeatSpread([describeReport(heldReport, "h1.json"), describeReport(heldReport, "h2.json")]);
  assert.equal(heldSpread.heldout, true);
  assert.deepEqual(heldSpread.varied, []);
  assert.deepEqual(heldSpread.always_failed, []);
  assert.deepEqual(heldSpread.widest_scores, []);
  assert.ok(spreadText(heldSpread).includes("held out: aggregate only"));

  // Condition mismatch & stopped refusal
  const rainEntry = describeReport(
    makeBenchReport({ brain: "jev", weather: "rain", results: [makeDrive("s1-1")] }),
    "rain.json",
  );
  assert.throws(() => repeatSpread([loaded[0], rainEntry]), /other conditions/);
  assert.equal(
    repeatSpread([loaded[0], rainEntry], { anyConditions: true }).differing_conditions.includes("weather"),
    true,
  );
  const stoppedEntry = describeReport(
    makeBenchReport({ brain: "jev", results: [makeDrive("s1-1")], stopped: "fail-fast" }),
    "stop.json",
  );
  assert.throws(() => repeatSpread([loaded[0], stoppedEntry]), /stopped early/);

  const spreadJsonOut = join(dir, "spread.json");
  const spreadSummaryOut = join(dir, "spread-summary.md");
  assert.equal(spreadMain(["--json", spreadJsonOut, "--summary", spreadSummaryOut, p1, p3]), 0);
  assert.equal(JSON.parse(readFileSync(spreadJsonOut, "utf8")).all_identical, true);
  assert.ok(readFileSync(spreadSummaryOut, "utf8").includes("## Repeat spread: jev"));
  assert.equal(spreadMain(["--check", p1, p2]), 1);
  assert.throws(() => spreadMain(["--min-repeats", "3", p1, p2]), /3 were declared/);
  assert.deepEqual(
    driveHistory(loaded, "s1-3").map((row) => row.pass),
    [true, false, true],
  );
  assert.equal(spreadMain(["--drive", "s1-3", p1, p2]), 0);
  assert.throws(() => driveHistory([describeReport(heldReport, "h.json")], "s101-1"), /aggregate only/);

  // bench_repeat: reservedOptions, repeatPlan, --dry-run, --resume, --json, --summary, heldout guard
  assert.deepEqual(reservedOptions(["--features", "city", "--json=x", "--check", "1"]), ["--json", "--check"]);
  assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded: ["--baseline", "newest"] }), /drop --baseline/);
  assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded: ["--heldout", "1"], resume: false }), /--resume/);

  const repDir = join(dir, "bench-repeats");
  const dryOut = [];
  assert.equal(
    repeatMain(["--repeats", "2", "--dir", repDir, "--dry-run", "--", "--features", "city"], {
      out: (text) => dryOut.push(text),
    }),
    0,
  );
  assert.equal(dryOut.length, 2);
  assert.ok(dryOut[0].includes("repeat-1.json"));

  const spawned = [];
  const repSpreadJson = join(dir, "rep-spread.json");
  const repSummary = join(dir, "rep-summary.md");
  const fakeSpawn = (_cmd, argv) => {
    const outFile = argv[argv.indexOf("--json") + 1];
    spawned.push(outFile);
    writeFileSync(outFile, JSON.stringify(r1));
    return { status: 0 };
  };
  const outLines = [];
  assert.equal(
    repeatMain(
      [
        "--repeats",
        "2",
        "--dir",
        repDir,
        "--check",
        "--json",
        repSpreadJson,
        "--summary",
        repSummary,
        "--",
        "--features",
        "city",
      ],
      { spawn: fakeSpawn, out: (t) => outLines.push(t) },
    ),
    0,
  );
  assert.equal(spawned.length, 2);
  assert.equal(completeRepeat(join(repDir, "repeat-1.json")), true);
  assert.equal(JSON.parse(readFileSync(repSpreadJson, "utf8")).all_identical, true);
  assert.ok(readFileSync(repSummary, "utf8").includes("## Repeat spread: jev"));

  // --resume skips already-complete repeats
  const spawnedResume = [];
  assert.equal(
    repeatMain(["--repeats", "3", "--dir", repDir, "--resume", "--", "--features", "city"], {
      spawn: (_cmd, argv) => {
        const outFile = argv[argv.indexOf("--json") + 1];
        spawnedResume.push(outFile);
        writeFileSync(outFile, JSON.stringify(r1));
        return { status: 0 };
      },
      out: () => {},
    }),
    0,
  );
  assert.equal(spawnedResume.length, 1);
  assert.ok(spawnedResume[0].endsWith("repeat-3.json"));

  // --until-varied stops once a verdict has varied: the third repeat differs, the fourth is not driven
  const untilDir = join(dir, "until");
  const attempts = [r1, r1, r2, r1];
  let driven = 0;
  repeatMain(["--repeats", "4", "--dir", untilDir, "--until-varied", "--", "--features", "city"], {
    spawn: (_cmd, argv) => {
      writeFileSync(argv[argv.indexOf("--json") + 1], JSON.stringify(attempts[driven++]));
      return { status: 0 };
    },
    out: () => {},
  });
  assert.equal(driven, 3);

  // --max-cost: each repeat costs $0.36, so a third would pass $1.00
  let paid = 0;
  const spend = {
    spawn: (_cmd, argv) => {
      paid++;
      writeFileSync(argv[argv.indexOf("--json") + 1], JSON.stringify(r1));
      return { status: 0 };
    },
    out: () => {},
  };
  repeatMain(["--repeats", "4", "--dir", join(dir, "paid"), "--max-cost", "1", "--", "--brain", "jev"], spend);
  assert.equal(paid, 2);

  // driver_margin: separation, overlap, reasons, all-pairs, --check-margin, --check-score-margin
  const rulesA = makeBenchReport({
    brain: "rules",
    track: "open",
    results: [
      makeDrive("s1-1", { pass: true, time_s: 72, rms_jerk: 0.8 }),
      makeDrive("s1-2", { pass: true, time_s: 75, rms_jerk: 0.9 }),
      makeDrive("s1-3", { pass: true, time_s: 74, rms_jerk: 0.8 }),
    ],
  });
  const rulesB = makeBenchReport({
    brain: "rules",
    track: "open",
    results: [
      makeDrive("s1-1", { pass: true, time_s: 73, rms_jerk: 0.8 }),
      makeDrive("s1-2", { pass: true, time_s: 75, rms_jerk: 0.9 }),
      makeDrive("s1-3", { pass: true, time_s: 74, rms_jerk: 0.8 }),
    ],
  });
  const cautiousA = makeBenchReport({
    brain: "cautious",
    track: "open",
    results: [
      makeDrive("s1-1", { pass: true, time_s: 130, rms_jerk: 4.0 }),
      makeDrive("s1-2", { pass: false, failures: ["timeout"], time_s: 160, rms_jerk: 4.2 }),
      makeDrive("s1-3", { pass: false, failures: ["timeout"], time_s: 150, rms_jerk: 4.1 }),
    ],
  });
  const cautiousB = makeBenchReport({
    brain: "cautious",
    track: "open",
    results: [
      makeDrive("s1-1", { pass: true, time_s: 128, rms_jerk: 4.0 }),
      makeDrive("s1-2", { pass: false, failures: ["timeout"], time_s: 158, rms_jerk: 4.2 }),
      makeDrive("s1-3", { pass: false, failures: ["timeout"], time_s: 148, rms_jerk: 4.1 }),
    ],
  });

  const mDir = mkdtempSync(join(dir, "margin-"));
  writeFileSync(join(mDir, "rules-1.json"), JSON.stringify(rulesA));
  writeFileSync(join(mDir, "rules-2.json"), JSON.stringify(rulesB));
  writeFileSync(join(mDir, "jev-1.json"), JSON.stringify(r1));
  writeFileSync(join(mDir, "jev-2.json"), JSON.stringify(r2));
  writeFileSync(join(mDir, "cautious-1.json"), JSON.stringify(cautiousA));
  writeFileSync(join(mDir, "cautious-2.json"), JSON.stringify(cautiousB));

  const byDriver = join(dir, "by-driver.json");
  assert.equal(spreadMain(["--by-driver", "--json", byDriver, mDir]), 0);
  assert.equal(JSON.parse(readFileSync(byDriver, "utf8")).drivers.length, 3);
  const mGroups = groupByDriver(loadReports([mDir]));
  const marginRJ = driverMargin(mGroups.get("rules"), mGroups.get("jev"));
  assert.equal(marginRJ.format, MARGIN_FORMAT);
  assert.equal(marginRJ.repeated, true);
  assert.equal(marginRJ.separated, true);
  assert.equal(marginRJ.passes.margin, 1);
  assert.equal(marginRJ.passes.higher, "rules");
  assert.equal(marginRJ.verdicts.unsettled, 1);
  assert.deepEqual(marginRJ.only_a, ["s1-2"]);
  const reasons = marginReasons(marginRJ);
  assert.ok(reasons.some((line) => line.includes("red_light")));
  assert.ok(reasons.some((line) => line.includes("fallbacks")));
  assert.equal(marginRJ.a.cost_per_pass, null);
  assert.equal(marginRJ.b.cost_per_pass, 0.2467);
  assert.ok(reasons.some((line) => line.startsWith("cost for each passed drive: jev $0.2")));
  assert.ok(marginText(marginRJ).includes("separated: rules passed at least 1 more"));
  assert.ok(marginMarkdown(marginRJ).includes("## rules against jev"));

  assert.equal(marginRJ.drives_needed, null);
  assert.ok(marginRJ.per_drive.length === 3 && marginRJ.per_drive[0].a.result === "PASS");
  assert.ok(perDriveMarkdown(marginRJ).includes("| rules | rules score | jev | jev score |"));
  // (one run each: no separation to claim, so the report says how many drives would show one)
  assert.ok(driverMargin(mGroups.get("rules").slice(0, 1), mGroups.get("cautious").slice(0, 1)).drives_needed > 0);

  const all = allMargins(mGroups);
  assert.equal(all.length, 3);
  assert.ok(pairsMarkdown(all).includes("## Driver margins"));

  const marginJsonOut = join(dir, "margin.json");
  assert.equal(
    marginMain([
      "--drivers",
      "rules,cautious",
      "--check-margin",
      "2",
      "--check-score-margin",
      "5",
      "--json",
      marginJsonOut,
      mDir,
    ]),
    0,
  );
  assert.equal(JSON.parse(readFileSync(marginJsonOut, "utf8")).passes.margin, 2);
  assert.equal(marginMain(["--drivers", "rules,jev", "--check-margin", "2", mDir]), 1);
  assert.equal(marginMain(["--drivers", "rules,jev", "--check-score-margin", "99", mDir]), 1);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_repeats: ok");
