// Plan the two held-out model runs and read their saved evidence without driving or replaying a route.
import { lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { heldoutPlan } from "../static/js/bench/heldout.js";
import { aggregate, DECIDED_BY } from "../static/js/bench/metrics.js";
import { driverScores, SCORES_VERSION } from "../static/js/bench/scores.js";
import { canonicalJson, ModelRecording, sameResult } from "../static/js/brain/recording.js";
import { activeSuite, benchSuiteIssues, suiteDefinition } from "./canonical_suite.mjs";
import { isMain, loopbackPort, parseOptions } from "./cli_tools.mjs";
import { providerOptions } from "./compare_repeats.mjs";
import {
  isCommit,
  isFingerprint,
  isId,
  isRecord,
  readArtifactJson,
  readRecordingJson,
  writeNewJson,
} from "./recording_artifacts.mjs";
import { benchRouteFingerprint, source } from "./run_manifest.mjs";

const usage = [
  "Usage: node --experimental-default-type=module scripts/heldout_study.mjs prepare --dir DIRECTORY --jev-model ID --reserve USD [--port PORT] [--dry-run]",
  "node --experimental-default-type=module scripts/heldout_study.mjs report --dir DIRECTORY [--markdown] [--check]",
  "prepare prints recording argument arrays. report reads the pinned plan and files beside it.",
].join("\n");
const root = fileURLToPath(new URL("../", import.meta.url));
const HAIKU = "llm:claude-haiku-5-5";
const drivers = ["jev", HAIKU];
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const counted = [
  "decisions",
  ...DECIDED_BY,
  "fallbacks",
  "safety_brakes",
  "collisions",
  "at_fault",
  "red_lights",
  "stop_signs",
  "failed_to_yield",
  "calls",
  "tokens",
];

class EvidenceError extends Error {}
function need(ok, message) {
  if (!ok) throw new EvidenceError(message);
}

function makePlan(definition, commit, engine, v8, jevModel) {
  need(
    isCommit(commit) && /^node v22\.\d+\.\d+$/.test(engine) && isId(v8),
    "A full source commit and exact Node 22 and V8 versions are required.",
  );
  need(isId(jevModel), "--jev-model must name the resolved Jev model.");
  const { config, heldout } = definition.bench;
  const { seeds, count } = heldoutPlan(config.map);
  need(
    config.map === "kitsilano" && config.features === "city" && same(seeds, heldout.seeds) && count === heldout.count,
    "The benchmark runner and frozen held-out definition disagree.",
  );
  return {
    format: "jev-heldout-study/1",
    suite_version: definition.version,
    source_commit: commit,
    engine,
    engine_version: v8,
    conditions: {
      map: config.map,
      features: config.features,
      weather: "dry",
      mode: config.mode,
      npcs: config.npcs,
      track: "guarded",
      heldout: true,
      drives: count * seeds.length,
      map_sha: definition.maps[config.map],
      route_sha: heldout.route_sha,
    },
    drivers: {
      jev: { model: jevModel },
      [HAIKU]: { model: "claude-haiku-5-5", provider_url: "https://api.anthropic.com/v1/messages", effort: "low" },
    },
  };
}

function outputPaths(directory, driver) {
  const stem = join(directory, driver === "jev" ? "jev" : "claude-haiku");
  return { tape: `${stem}.tape.json.gz`, report: `${stem}.report.json` };
}

function prepare(directory, args) {
  const fromRoot = relative(realpathSync(root), directory);
  need(
    isAbsolute(fromRoot) || fromRoot === ".." || fromRoot.startsWith(`..${sep}`),
    "Prepare the collection directory outside the checkout.",
  );
  const reserve = Number(args.reserve);
  need(
    /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(args.reserve ?? "") && Number.isFinite(reserve) && reserve > 0,
    "--reserve needs a positive per-drive reserve in USD.",
  );
  const reserveArg = args.reserve.replace(/^\./, "0.").replace(/\.$/, "");
  const port = loopbackPort(args.port ?? 8331);
  const revision = source();
  need(revision.source_dirty === false, "Prepare the held-out study from a clean Git checkout.");
  const plan = makePlan(
    activeSuite,
    revision.source_commit,
    `node ${process.version}`,
    process.versions.v8,
    args["jev-model"],
  );
  const planPath = join(directory, "heldout-plan.json");
  const { map, features, weather, npcs } = plan.conditions;
  const runs = drivers.map((driver) => {
    const { tape, report } = outputPaths(directory, driver);
    return {
      driver,
      tape,
      report,
      argv: [
        "node",
        "--experimental-default-type=module",
        "scripts/bench_node.mjs",
        "--heldout",
        "1",
        "--map",
        map,
        "--features",
        features,
        "--weather",
        weather,
        "--npcs",
        String(npcs),
        "--brain",
        driver,
        "--port",
        port,
        "--reserve",
        reserveArg,
        "--require-count",
        "--quiet",
        "--record",
        tape,
        "--json",
        report,
      ],
    };
  });
  for (const file of [planPath, ...runs.flatMap(({ tape, report }) => [tape, report])])
    need(
      !lstatSync(file, { throwIfNoEntry: false }),
      "A planned output already exists. Choose an unused study directory.",
    );
  if (!args["dry-run"]) writeNewJson(planPath, plan, 2);
  return { plan, plan_path: planPath, plan_written: !args["dry-run"], runs };
}

function inspectCollection(collection, plan, driver, definition) {
  const { manifest, config, results } = collection ?? {};
  const panel = manifest?.suite;
  const { conditions } = plan;
  need(
    isRecord(config) &&
      config.heldout === true &&
      config.weather === conditions.weather &&
      panel?.kind === "bench" &&
      !panel.only &&
      Array.isArray(results),
    "Expected an unfiltered dry held-out benchmark report.",
  );
  need(
    manifest.format === "jev-run-manifest/2" &&
      manifest.source_dirty === false &&
      manifest.source_commit === plan.source_commit &&
      manifest.engine === plan.engine &&
      manifest.engine_version === plan.engine_version &&
      config.engine === plan.engine,
    "Report source or runtime differs from the pinned clean checkout.",
  );
  need(
    config.brain === driver &&
      manifest.driver === driver &&
      isId(manifest.model) &&
      (driver === "jev" || manifest.model === plan.drivers[driver].model) &&
      isFingerprint(manifest.prompt_hash) &&
      manifest.track === conditions.track,
    "Driver, model, prompt or track differs from the study.",
  );
  need(
    same(config, panel.config) && Array.isArray(panel.ids) && same(panel.generated_ids, panel.ids),
    "Manifest and report describe different route selection or conditions.",
  );
  const map = manifest.maps?.[conditions.map];
  need(
    Object.keys(manifest.maps ?? {}).length === 1 &&
      isId(config.pack) &&
      map?.pack_version === config.pack &&
      isRecord(map.components) &&
      Object.keys(map.components).length > 0 &&
      Object.values(map.components).every(isFingerprint) &&
      Array.isArray(config.bbox) &&
      config.bbox.length === 4 &&
      config.bbox.every(Number.isFinite),
    "Map pack or component provenance is missing.",
  );
  // Membership of the full generated panel is checked even for a budget stop between drives.
  const issues = benchSuiteIssues({ ...panel, map_sha: map.fingerprint }, results, definition);
  need(
    issues.every(({ path }) => path === "results.ids"),
    "Report differs from the frozen held-out conditions, route order or fingerprints.",
  );
  const complete = results.length === conditions.drives;
  need(
    results.length <= conditions.drives && results.every((row, i) => row?.id === panel.ids[i] && !row.stopped),
    "Expected the completed drives to form a contiguous prefix.",
  );
  const version = complete ? definition.version : "custom";
  need(
    collection.suite_version === version &&
      manifest.suite_version === version &&
      results.every((row) => row.suite_version === version),
    "Collected suite labels disagree with coverage.",
  );
  need(
    results.every(
      (row) =>
        typeof row.pass === "boolean" &&
        typeof row.arrived === "boolean" &&
        Array.isArray(row.failures) &&
        row.pass === (row.failures.length === 0) &&
        (!row.pass || (row.arrived && !row.simulation_error)) &&
        counted.every((key) => isCount(row[key])) &&
        row.partial_decisions <= row.model_decisions &&
        Number.isFinite(row.cost_usd) &&
        row.cost_usd >= 0,
    ),
    "Expected original recorded verdicts, attribution, audit counts and usage.",
  );
  const summary = aggregate(results);
  need(manifest.cost_usd === summary.cost_usd, "Manifest spend disagrees with the recorded measurements.");
  return { complete, summary };
}

function inspectReport(report, complete, summary) {
  need(
    complete ? !report.stopped : isId(report.stopped),
    "An incomplete report must declare where collection stopped.",
  );
  need(
    report.results.every((r) => r.model_recording?.mode === "record"),
    "Expected an original recording report.",
  );
  const fields = [
    "scenarios",
    "pass_rate",
    "arrived_rate",
    ...counted,
    "cost_usd",
    "model_share",
    "local_share",
    "fallback_share",
  ];
  need(
    isRecord(report.summary) && fields.every((key) => report.summary[key] === summary[key]),
    "Run totals or spend disagree with the recorded measurements.",
  );
}

function tapeCollection(tape) {
  const { manifest, bench, suite_version } = tape.header;
  const ids = manifest?.suite?.ids;
  const count = Object.keys(tape.results).length;
  need(Array.isArray(ids) && count <= ids.length, "Expected a held-out panel in the recording manifest.");
  const prefix = ids.slice(0, count);
  need(
    prefix.every((id) => Object.hasOwn(tape.results, id)),
    "Expected recorded drives to form a contiguous prefix.",
  );
  return { manifest, config: bench, suite_version, results: prefix.map((id) => tape.results[id]) };
}

function observedModel(tape, expected) {
  let observed = null;
  let settings;
  const answerField = tape.header.driver === "jev" ? "answers" : "answer";
  const mismatch = "Recorded answer model or provider settings differ from the plan.";
  const unidentified = "Could not verify a model identity for every applied model decision.";
  for (const [id, queues] of Object.entries(tape.drives)) {
    const applied = tape.results[id].model_decisions;
    let identifiedReplies = 0;
    for (const answers of Object.values(queues))
      for (const outcome of answers) {
        if (!Object.hasOwn(outcome, "response")) continue;
        const reply = outcome.response;
        if (expected.provider_url) {
          const request = reply?.trace?.request;
          need(
            isRecord(request) &&
              request.url === expected.provider_url &&
              request.output_config?.effort === expected.effort,
            mismatch,
          );
          const options = providerOptions(request);
          need(settings === undefined || settings === options, mismatch);
          settings = options;
        }
        // Both adapters fall back to the requested model in meta when the provider omits its identity.
        const model = reply?.trace?.response?.model;
        const invalid = reply?.invalid;
        // The recorder preserves a rejected tick or epoch as null in a raw response.
        const wrongEcho = outcome.raw_response && (reply?.tick === null || reply?.epoch === null);
        const answer = reply?.[answerField];
        const hasAnswer = isRecord(answer) && !wrongEcho && (invalid == null || invalid === false || invalid === "");
        if (model == null || model === "") {
          // Jev can reject an empty reply or use local defaults. Only identified replies can cover the count.
          const emptyJev = answerField === "answers" && hasAnswer && Object.keys(answer).length === 0;
          need(applied === 0 || !hasAnswer || emptyJev, unidentified);
          continue;
        }
        need(model === expected.model && (reply.meta?.model == null || reply.meta.model === model), mismatch);
        observed = model;
        if (hasAnswer) identifiedReplies++;
      }
    need(identifiedReplies >= applied, unidentified);
  }
  return observed;
}

function inspectTape(tape, collection, plan, driver, complete, hasReport) {
  const { header } = tape;
  const { manifest, config, results } = collection;
  need(
    header.driver === driver &&
      header.model === manifest.model &&
      header.engine === plan.engine &&
      header.suite_target === plan.suite_version &&
      header.map === config.map &&
      header.preset === config.features &&
      header.seed === config.seed &&
      header.weather === config.weather &&
      header.map_sha === plan.conditions.map_sha &&
      same(header.bench, config) &&
      same(header.manifest, manifest),
    "Recording provenance disagrees with the report or plan.",
  );
  const ids = results.map((r) => r.id);
  const sorted = [...ids].sort();
  need(
    [tape.drives, tape.results, tape.scenarios].every((table) => same(Object.keys(table).sort(), sorted)),
    "Recording is missing part of the observed panel or contains extra drives.",
  );
  need(
    results.every(
      (r) =>
        tape.scenarios[r.id].id === r.id &&
        (!hasReport ||
          (sameResult(r, tape.results[r.id]) &&
            r.model_recording.calls ===
              Object.values(tape.drives[r.id]).reduce((n, answers) => n + answers.length, 0))),
    ),
    "Stored scenarios, answers or outcomes disagree with the report.",
  );
  if (complete)
    need(
      benchRouteFingerprint(ids.map((id) => tape.scenarios[id])) === plan.conditions.route_sha,
      "Recorded route geometry differs from the frozen panel.",
    );
  return observedModel(tape, plan.drivers[driver]);
}

function inventory(directory, driver, plan, definition) {
  const { tape, report } = outputPaths(directory, driver);
  const hasTape = Boolean(lstatSync(tape, { throwIfNoEntry: false }));
  const hasReport = Boolean(lstatSync(report, { throwIfNoEntry: false }));
  if (!hasReport && !hasTape) return { row: { driver, state: "missing" } };
  const recording = hasTape ? ModelRecording.parse(readRecordingJson(tape)) : null;
  const saved = hasReport ? readArtifactJson(report) : tapeCollection(recording);
  const { complete, summary } = inspectCollection(saved, plan, driver, definition);
  if (hasReport) inspectReport(saved, complete, summary);
  const observed = saved.results.length;
  const remaining = plan.conditions.drives - observed;
  const model = recording ? inspectTape(recording, saved, plan, driver, complete, hasReport) : null;
  if (!hasReport || (!hasTape && observed))
    return {
      row: { driver, state: hasReport ? "awaiting-recording" : "awaiting-report", observed, remaining, measures: null },
    };
  const passed = saved.results.filter((r) => r.pass).length;
  const { brain: _brain, ...conditions } = saved.config;
  // Even an aggregate for a one-drive prefix would reveal that route's outcome.
  const measures = complete
    ? {
        passed,
        failed: observed - passed,
        arrived: saved.results.filter((r) => r.arrived).length,
        score: panelScore(saved.results),
        ...Object.fromEntries(
          [...counted, "cost_usd", "model_share", "local_share", "fallback_share"].map((key) => [key, summary[key]]),
        ),
        simulation_errors: saved.results.filter((r) => r.simulation_error).length,
      }
    : null;
  return {
    row: {
      driver,
      state: complete ? "complete" : "stopped",
      observed,
      remaining,
      configured_model: saved.manifest.model,
      observed_model: model,
      prompt_hash: saved.manifest.prompt_hash,
      measures,
    },
    conditions: { config: conditions, maps: saved.manifest.maps },
    passes: saved.results.map((r) => r.pass),
  };
}

function panelScore(results) {
  const measured = (value) => Number.isFinite(value) && value >= 0;
  const inputs = ["time_s", "distance_m", "rms_jerk", "max_lat_accel", "hard_brakes"];
  const ready = results.every(
    (r) =>
      measured(r.tags?.length_m) &&
      (r.arrived || (measured(r.progress) && r.progress <= 1)) &&
      inputs.every((key) => measured(r[key])) &&
      [r.min_ttc_s, r.min_headway_s].every((value) => value === null || measured(value)),
  );
  return ready ? driverScores(results).score : null;
}

function report(directory) {
  const plan = readArtifactJson(join(directory, "heldout-plan.json"));
  const definition = suiteDefinition(plan?.suite_version);
  need(definition, "The plan must name a frozen suite.");
  const expected = makePlan(definition, plan.source_commit, plan.engine, plan.engine_version, plan.drivers?.jev?.model);
  need(same(plan, expected), "The saved study differs from the declared held-out plan.");
  const slots = drivers.map((driver) => {
    try {
      return inventory(directory, driver, plan, definition);
    } catch (error) {
      return {
        row: {
          driver,
          state: "invalid",
          reason: error instanceof EvidenceError ? error.message : "Could not read the saved recording or report.",
        },
      };
    }
  });
  const [jev, haiku] = slots;
  const sameConditions = !jev.conditions || !haiku.conditions || same(jev.conditions, haiku.conditions);
  const complete = sameConditions && slots.every(({ row }) => row.state === "complete");
  let paired = null;
  if (complete) {
    const both = jev.passes.filter((passed, i) => passed && haiku.passes[i]).length;
    const jevOnly = jev.row.measures.passed - both;
    const haikuOnly = haiku.row.measures.passed - both;
    paired = {
      both_passed: both,
      jev_only_passed: jevOnly,
      haiku_only_passed: haikuOnly,
      neither_passed: plan.conditions.drives - both - jevOnly - haikuOnly,
    };
  }
  return {
    plan,
    scores_version: SCORES_VERSION,
    complete,
    drivers: slots.map(({ row }) => row),
    paired,
    ...(sameConditions ? {} : { issue: "Collection conditions or map components differ between drivers." }),
  };
}

function markdown(result) {
  const { plan, drivers: rows, paired } = result;
  const lines = [
    `## Held-out Kitsilano city, dry (${plan.suite_version})`,
    "",
    `${plan.conditions.drives} planned drives per driver on \`${plan.source_commit}\`, ${plan.engine}, V8 ${plan.engine_version}.`,
    "",
    `| Driver | Collection | Observed | Passed | Arrived | Score v${result.scores_version} | Model decisions / classified | Local | Fallback decisions | Safety brakes | Recorded USD |`,
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const r of rows) {
    const m = r.measures;
    const counts = m ? `${m.model_decisions}/${m.model_decisions + m.local_decisions + m.fallback_decisions}` : "—";
    lines.push(
      `| ${r.driver} | ${r.state} | ${r.observed ?? "—"} | ${m?.passed ?? "—"} | ${m?.arrived ?? "—"} | ${m?.score ?? "—"} | ${counts} | ${m?.local_decisions ?? "—"} | ${m?.fallback_decisions ?? "—"} | ${m?.safety_brakes ?? "—"} | ${m?.cost_usd ?? "—"} |`,
    );
  }
  for (const r of rows) if (r.reason) lines.push("", `The ${r.driver} evidence is invalid. ${r.reason}`);
  if (result.issue) lines.push("", result.issue);
  if (paired)
    lines.push(
      "",
      `Both passed ${paired.both_passed} drives. Jev alone passed ${paired.jev_only_passed}, Claude Haiku alone passed ${paired.haiku_only_passed}, and both failed ${paired.neither_passed}.`,
    );
  return lines.join("\n");
}

if (isMain(import.meta.url)) {
  try {
    const [mode, ...argv] = process.argv.slice(2);
    if (mode === "--help" || mode === "-h") console.log(usage);
    else {
      need(mode === "prepare" || mode === "report", usage);
      const { args, help } =
        mode === "prepare"
          ? parseOptions(argv, ["dir", "jev-model", "reserve", "port"], ["dry-run"])
          : parseOptions(argv, ["dir"], ["markdown", "check"]);
      if (help) console.log(usage);
      else {
        need(
          isId(args.dir) && statSync(args.dir, { throwIfNoEntry: false })?.isDirectory(),
          "--dir must name an existing directory.",
        );
        const directory = realpathSync(args.dir);
        const result = mode === "prepare" ? prepare(directory, args) : report(directory);
        console.log(args.markdown ? markdown(result) : JSON.stringify(result, null, 2));
        if (mode === "report" && (result.issue || result.drivers.some((row) => row.state === "invalid")))
          process.exitCode = 2;
        else if (args.check && !result.complete) process.exitCode = 1;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
