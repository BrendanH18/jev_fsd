// Exercise the collection path with invented geometry and answers; no held-out scenario is run.
import { spawnSync, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { aggregate } from "../static/js/bench/metrics.js";
import { driverScores } from "../static/js/bench/scores.js";
import { decisionResult } from "../static/js/brain/jev.js";
import { comparableResult, RECORDING_FORMAT } from "../static/js/brain/recording.js";
import { activeSuite } from "./canonical_suite.mjs";
import { benchRouteFingerprint, checkoutGitEnvironment } from "./run_manifest.mjs";
import assert from "./safe_assert.mjs";

const start = performance.now();
const temp = mkdtempSync(join(tmpdir(), "jev-heldout-study-"));
const repo = join(temp, "fixture-repo");
const directory = join(temp, "collection with spaces");
const haiku = "llm:claude-haiku-5-5";
const expected = activeSuite.bench.heldout;
const ids = expected.seeds.flatMap((seed) => Array.from({ length: expected.count }, (_, i) => `s${seed}-${i + 1}`));
const scenarios = ids.map((id, i) => ({ id, synthetic: i }));
const env = checkoutGitEnvironment();
const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
const run = (mode, ...args) => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-default-type=module", "scripts/heldout_study.mjs", mode, "--dir", directory, ...args],
    { cwd: repo, env, encoding: "utf8", timeout: 10_000 },
  );
  if (result.error) throw result.error;
  return result;
};
const prepare = (...args) => run("prepare", "--reserve", ".25", "--jev-model", "jev-fixture-version", ...args);
const report = (status, ...args) => {
  const result = run("report", ...args);
  assert.equal(result.status, status, result.stderr || result.stdout);
  assert.doesNotMatch(result.stdout + result.stderr, /s10[123]-\d|PRIVATE-(route|outcome|stop|prompt)/);
  return args.includes("--markdown") ? result.stdout : JSON.parse(result.stdout);
};
const save = (path, obj) => {
  const value = JSON.stringify(obj);
  writeFileSync(path, path.endsWith(".gz") ? gzipSync(value) : value);
};

function artifacts(plan, driver, count, { noModel = false } = {}) {
  const full = count === ids.length;
  const version = full ? activeSuite.version : "custom";
  const config = {
    ...activeSuite.bench.config,
    count: ids.length,
    seed: expected.seeds[0],
    seeds: expected.seeds,
    heldout: true,
    brain: driver,
    weather: "dry",
    pack: "6",
    bbox: [-123.17, 49.26, -123.15, 49.27],
    engine: plan.engine,
  };
  const model = driver === "jev" ? "jev-latest" : "claude-haiku-5-5";
  const manifest = {
    format: "jev-run-manifest/2",
    suite_version: version,
    track: "guarded",
    driver,
    model,
    source_commit: plan.source_commit,
    source_dirty: false,
    engine: plan.engine,
    engine_version: plan.engine_version,
    prompt_hash: "fedcab0234567890",
    suite: { kind: "bench", config, ids, generated_ids: ids, route_sha: plan.conditions.route_sha },
    maps: {
      kitsilano: {
        pack_version: "6",
        fingerprint: plan.conditions.map_sha,
        components: { fixture: "abcf120545679abc" },
      },
    },
  };
  const header = {
    driver,
    kind: driver === "jev" ? "jev" : "llm",
    model,
    suite_version: version,
    suite_target: plan.suite_version,
    seed: config.seed,
    preset: config.features,
    weather: config.weather,
    bench: config,
    map: "kitsilano",
    map_sha: plan.conditions.map_sha,
    engine: plan.engine,
    manifest,
  };
  const tape = { format: RECORDING_FORMAT, header, results: {}, drives: {}, scenarios: {} };
  const results = ids.slice(0, count).map((id, i) => {
    const pass = driver === "jev" ? i !== 0 : i > 1;
    const row = {
      id,
      suite_version: version,
      arrived: true,
      tags: { length_m: 530 },
      time_s: 89,
      distance_m: 530,
      rms_jerk: 1.1,
      max_lat_accel: 2,
      hard_brakes: 1,
      min_ttc_s: null,
      min_headway_s: 1.5,
      pass,
      failures: pass ? [] : ["PRIVATE-outcome"],
      ...(i === 0 ? { simulation_error: "PRIVATE-outcome" } : {}),
      decisions: 3,
      model_decisions: noModel ? 0 : 1,
      local_decisions: noModel ? 2 : 1,
      fallback_decisions: 1,
      partial_decisions: noModel ? 0 : i % 2,
      fallbacks: 1,
      collisions: 0,
      at_fault: 0,
      red_lights: 0,
      stop_signs: 0,
      failed_to_yield: pass ? 0 : 1,
      safety_brakes: i === 0 ? 2 : 0,
      calls: 1,
      cost_usd: 0.123456,
      tokens: 120,
      model_recording: { mode: "record", calls: 1, served: 0, missing: 0, drift: 0 },
      events: [{ detail: "PRIVATE-route" }],
    };
    const returned = plan.drivers[driver].model;
    const response = { meta: { model: returned }, trace: { response: { model: returned } } };
    if (driver === haiku) {
      response.answer = { motion: "drive" };
      response.trace.request = {
        url: plan.drivers[haiku].provider_url,
        output_config: { effort: "low" },
        messages: ["PRIVATE-prompt"],
      };
    } else {
      response.answers = { motion: { type: "choice", choice: "drive" } };
    }
    tape.drives[id] = { query: [noModel ? { timeout: true } : { response }] };
    tape.results[id] = { ...comparableResult(row), suite_version: version };
    tape.scenarios[id] = scenarios[i];
    return row;
  });
  const summary = aggregate(results);
  manifest.cost_usd = summary.cost_usd;
  return {
    tape,
    report: {
      config,
      manifest,
      results,
      summary,
      suite_version: version,
      ...(full ? {} : { stopped: "PRIVATE-stop" }),
    },
  };
}

try {
  mkdirSync(repo);
  mkdirSync(directory);
  for (const path of ["scripts", "static/js", "data/suites"])
    cpSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(repo, path), { recursive: true });
  // Give the isolated frozen suite the synthetic scenario fingerprint. Never generate held-out routes for a test.
  const definition = structuredClone(activeSuite);
  definition.bench.heldout.route_sha = benchRouteFingerprint(scenarios);
  save(join(repo, `data/suites/${definition.version}.json`), definition);
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.net",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "Fixture",
  );
  const dirty = join(repo, "untracked.txt");
  writeFileSync(dirty, "fixture");
  assert.match(prepare().stderr, /clean Git checkout/);
  rmSync(dirty);
  const preview = prepare("--dry-run", "--port", "8912");
  assert.equal(preview.status, 0, preview.stderr);
  const prep = JSON.parse(preview.stdout);
  assert.equal(prep.plan_written, false);
  assert.equal(prep.plan.source_commit, git("rev-parse", "HEAD"));
  assert.equal(prep.plan.conditions.drives, ids.length);
  assert.equal(prep.plan.engine_version, process.versions.v8);
  assert.equal(prep.runs.length, 2);
  for (const run of prep.runs) {
    const value = (flag) => run.argv[run.argv.indexOf(flag) + 1];
    assert.equal(value("--brain"), run.driver);
    assert.equal(value("--reserve"), "0.25");
    assert.equal(value("--heldout"), "1");
    assert.equal(value("--port"), "8912");
    assert.ok(run.argv.includes("--require-count") && run.argv.includes("--quiet"));
    assert.ok(!run.argv.includes("--only") && !run.argv.includes("--replay") && !run.argv.includes("--check"));
  }
  const smallReserve = run("prepare", "--reserve", "0.0000001", "--jev-model", "jev-fixture-version", "--dry-run");
  assert.equal(smallReserve.status, 0, smallReserve.stderr);
  for (const { argv } of JSON.parse(smallReserve.stdout).runs)
    assert.equal(argv[argv.indexOf("--reserve") + 1], "0.0000001");
  assert.equal(prepare().status, 0);
  assert.equal(prepare().status, 2);
  const plan = JSON.parse(readFileSync(prep.plan_path));
  const [j, h] = prep.runs;
  assert.equal(report(1, "--check").drivers[0].state, "missing");
  const empty = artifacts(plan, "jev", 0);
  save(j.report, empty.report);
  assert.equal(report(0).drivers[0].state, "stopped");
  assert.equal(report(0).drivers[0].measures, null);
  const partial = artifacts(plan, "jev", 3);
  save(j.report, partial.report);
  assert.equal(report(0).drivers[0].state, "awaiting-recording");
  save(j.tape, partial.tape);
  const incomplete = report(1, "--check");
  assert.equal(incomplete.paired, null);
  assert.equal(incomplete.drivers[0].observed, 3);
  assert.equal(incomplete.drivers[0].remaining, ids.length - 3);
  assert.equal(incomplete.drivers[0].measures, null);
  rmSync(j.report);
  const checkpoint = report(1, "--check").drivers[0];
  assert.equal(checkpoint.state, "awaiting-report");
  assert.equal(checkpoint.observed, 3);
  assert.equal(checkpoint.remaining, ids.length - 3);
  assert.equal(checkpoint.measures, null);
  writeFileSync(j.tape, "incomplete gzip");
  assert.equal(report(2).drivers[0].state, "invalid");
  const interrupted = artifacts(plan, "jev", 3).tape;
  interrupted.header.manifest.source_commit = "b".repeat(40);
  save(j.tape, interrupted);
  assert.match(report(2).drivers[0].reason, /source or runtime/);
  interrupted.header.manifest.source_commit = plan.source_commit;
  for (const table of [interrupted.drives, interrupted.results, interrupted.scenarios]) delete table[ids[1]];
  save(j.tape, interrupted);
  assert.match(report(2).drivers[0].reason, /prefix/);
  const fullJ = artifacts(plan, "jev", ids.length),
    fullH = artifacts(plan, haiku, ids.length);
  save(j.report, fullJ.report);
  save(j.tape, fullJ.tape);
  save(h.tape, fullH.tape);
  const waiting = report(1, "--check").drivers[1];
  assert.equal(waiting.state, "awaiting-report");
  assert.equal(waiting.remaining, 0);
  assert.equal(waiting.measures, null);
  save(h.report, fullH.report);
  const full = report(0, "--check");
  assert.equal(full.complete, true);
  assert.equal(full.drivers[0].configured_model, "jev-latest");
  assert.equal(full.drivers[0].observed_model, "jev-fixture-version");
  assert.deepEqual(full.paired, {
    both_passed: ids.length - 2,
    jev_only_passed: 1,
    haiku_only_passed: 0,
    neither_passed: 1,
  });
  const { measures } = full.drivers[0];
  assert.equal(measures.safety_brakes, 2);
  assert.equal(measures.partial_decisions, 6);
  assert.equal(measures.score, driverScores(fullJ.report.results).score);
  assert.equal(measures.simulation_errors, 1);
  assert.equal(measures.arrived, ids.length);
  assert.equal(measures.failed, 1);
  assert.equal(measures.fallback_decisions, ids.length);
  assert.equal(measures.model_share, 0.333);
  assert.equal(measures.cost_usd, 1.481472);
  assert.match(report(0, "--markdown"), /Both passed 10/);

  const invalid = (mutate, pattern) => {
    const pair = artifacts(plan, "jev", ids.length);
    mutate(pair);
    save(j.report, pair.report);
    save(j.tape, pair.tape);
    const rejected = report(2);
    assert.equal(rejected.paired, null);
    assert.match(rejected.drivers[0].reason, pattern);
  };
  invalid(({ report }) => {
    report.config.heldout = false;
  }, /unfiltered dry held-out/);
  invalid(({ report }) => {
    report.manifest.suite.only = true;
  }, /unfiltered dry held-out/);
  invalid(({ report }) => {
    report.manifest.source_dirty = true;
  }, /source or runtime/);
  invalid(({ report }) => {
    report.config.weather = "rain";
  }, /unfiltered dry held-out/);
  invalid(({ report }) => {
    report.manifest.suite.route_sha = activeSuite.bench.route_sha;
  }, /frozen held-out/);
  invalid(({ report }) => {
    report.results[1].id = ids[0];
  }, /contiguous prefix/);
  invalid(({ report }) => {
    report.suite_version = "custom";
  }, /suite labels/);
  invalid(({ report }) => {
    delete report.results[0].model_decisions;
  }, /attribution/);
  invalid(({ report }) => {
    report.summary.cost_usd = 0;
  }, /spend/);
  invalid(({ tape }) => {
    tape.scenarios[ids[0]] = { id: ids[0], synthetic: "changed" };
  }, /geometry/);
  invalid(({ tape }) => {
    tape.results[ids[0]].pass = true;
  }, /outcomes/);
  invalid(({ tape }) => {
    tape.drives[ids[0]].query.push({ cancelled: true });
  }, /answers/);
  invalid(({ tape }) => {
    tape.drives[ids[0]].query[0].response.meta.model = "another-model";
  }, /model or provider/);
  invalid(({ tape }) => {
    delete tape.drives[ids[0]].query[0].response.trace.response.model;
  }, /model identity/);
  invalid(({ tape }) => {
    tape.drives[ids[0]].query = ["PRIVATE-route"];
  }, /Could not read/);

  const failedCalls = artifacts(plan, "jev", ids.length, { noModel: true });
  delete failedCalls.report.results[0].rms_jerk;
  delete failedCalls.tape.results[ids[0]].rms_jerk;
  save(j.report, failedCalls.report);
  save(j.tape, failedCalls.tape);
  assert.equal(report(0, "--check").drivers[0].observed_model, null);
  assert.equal(report(0).drivers[0].measures.model_share, 0);
  assert.equal(report(0).drivers[0].measures.score, null);
  const optionalJev = artifacts(plan, "jev", ids.length);
  const optionalRow = optionalJev.report.results[1];
  const { response: optionalReply } = optionalJev.tape.drives[optionalRow.id].query[0];
  optionalReply.answers = {};
  const optionalRequest = {
    local: { vector: { type: "choice", choice: "keep_lane" } },
    questions: { route: { criteria: { main: "Keep the route", detour: "Take the detour" } } },
  };
  const decision = decisionResult(optionalReply, optionalRequest, [{ id: "keep_lane" }], optionalReply.meta);
  assert.equal(decision.candidateId, "keep_lane");
  assert.equal(decision.routeId, null);
  save(j.report, optionalJev.report);
  save(j.tape, optionalJev.tape);
  assert.equal(report(0, "--check").drivers[0].observed_model, "jev-fixture-version");
  delete optionalReply.trace.response.model;
  save(j.tape, optionalJev.tape);
  assert.match(report(2).drivers[0].reason, /model identity/);
  const rejectedJev = artifacts(plan, "jev", ids.length);
  const jevRow = rejectedJev.report.results[0];
  const jevReplies = rejectedJev.tape.drives[jevRow.id].query;
  jevReplies.push({ response: { answers: {}, meta: jevReplies[0].response.meta } });
  jevRow.model_recording.calls = jevReplies.length;
  save(j.report, rejectedJev.report);
  save(j.tape, rejectedJev.tape);
  assert.match(report(2).drivers[0].reason, /model identity/);
  jevReplies[1].raw_response = true;
  jevReplies[1].response.tick = null;
  save(j.tape, rejectedJev.tape);
  assert.equal(report(0, "--check").drivers[0].observed_model, "jev-fixture-version");
  save(j.report, failedCalls.report);
  save(j.tape, failedCalls.tape);
  const wrongEffort = artifacts(plan, haiku, ids.length);
  wrongEffort.tape.drives[ids[0]].query[0].response.trace.request.output_config.effort = "high";
  save(h.tape, wrongEffort.tape);
  assert.match(report(2).drivers[1].reason, /model or provider/);
  const aliasOnly = artifacts(plan, haiku, ids.length);
  delete aliasOnly.tape.drives[ids[0]].query[0].response.trace.response.model;
  save(h.tape, aliasOnly.tape);
  assert.match(report(2).drivers[1].reason, /model identity/);
  const unused = artifacts(plan, haiku, ids.length, { noModel: true });
  unused.tape.drives[ids[0]].query = aliasOnly.tape.drives[ids[0]].query;
  save(h.report, unused.report);
  save(h.tape, unused.tape);
  assert.equal(report(0, "--check").drivers[1].observed_model, null);
  unused.tape.drives[ids[0]].query[0].response.trace.request.url = "https://example.invalid/messages";
  save(h.tape, unused.tape);
  assert.match(report(2).drivers[1].reason, /model or provider/);
  const twoDecisions = artifacts(plan, haiku, ids.length);
  const first = twoDecisions.report.results[0];
  first.model_decisions = 2;
  first.local_decisions = 0;
  first.calls = 2;
  first.model_recording.calls = 2;
  twoDecisions.tape.results[first.id] = { ...comparableResult(first), suite_version: first.suite_version };
  twoDecisions.report.summary = aggregate(twoDecisions.report.results);
  const replies = twoDecisions.tape.drives[first.id].query;
  replies.push(structuredClone(replies[0]));
  save(h.report, twoDecisions.report);
  save(h.tape, twoDecisions.tape);
  assert.equal(report(0, "--check").drivers[1].state, "complete");
  const { response } = replies[0];
  for (const rejected of [
    { response: { ...response, invalid: "PRIVATE-outcome" } },
    { response: { ...response, answer: null } },
    { raw_response: true, response: { ...response, tick: null } },
  ]) {
    replies[1] = rejected;
    save(h.tape, twoDecisions.tape);
    assert.match(report(2).drivers[1].reason, /model identity/);
  }
  const otherMap = artifacts(plan, haiku, ids.length);
  otherMap.report.manifest.maps.kitsilano.components.fixture = "bbcddedcbaa91234";
  save(h.report, otherMap.report);
  save(h.tape, otherMap.tape);
  assert.match(report(2).issue, /map components differ/);

  // A real published, tuned run is never accepted for this study, even as a partial attempt.
  cpSync(fileURLToPath(new URL("../data/runs/20261121-075524-jev.json", import.meta.url)), j.report);
  assert.match(report(2).drivers[0].reason, /held-out benchmark/);
  console.log(
    `Held-out study preparation, 12-pair fixture, stopped and missing collections, aggregate-only reporting and real tuned-run rejection passed in ${((performance.now() - start) / 1000).toFixed(1)} s.`,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
