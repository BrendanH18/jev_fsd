// Review saved scenario-admission evidence without starting a simulator or calling a model.
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { presetOptions } from "../static/js/bench/options.js";
import { characterCount, QUESTION_CHAR_TARGET } from "../static/js/brain/model-contract.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { saveEvaluation, validateEvaluation } from "../static/js/lab/history.js";
import { DEFAULT_INPUT_TOKEN_TARGET } from "./audit_jev_tokens.mjs";
import { compareReports, reportKind } from "./compare_runs.mjs";
import { validateRepeatVerdict } from "./compare_repeats.mjs";
import { isMain, parseOptions } from "./cli_tools.mjs";
import { isCommit, isId, isRecord, isSha256, readArtifactBytes, readArtifactJson } from "./recording_artifacts.mjs";

const FORMAT = "jev-admission-evidence/1";
const SETUP_FORMAT = "jev-scenario-readiness/1";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const USAGE = "Usage: node --experimental-default-type=module scripts/admission_evidence.mjs --plan FILE [--check]";
const LIMIT = 6;
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const setEquals = (actual, expected) => same([...actual].sort(), [...expected].sort());
const missing = (reason) => ({ status: "missing", reason });

function collect(input, examine) {
  if (input === undefined || (Array.isArray(input) && !input.length)) return missing("No evidence supplied.");
  try {
    return examine(input);
  } catch (error) {
    return { status: "invalid", error: error.message };
  }
}

function finding(issues, pending, details) {
  return {
    status: issues.length ? "different" : pending.length ? "unconfirmed" : "matches",
    issues,
    pending,
    ...details,
  };
}

function setup(path) {
  const value = readArtifactJson(path);
  if (
    value?.format !== SETUP_FORMAT ||
    !["roster", "selected"].includes(value.scope) ||
    !Array.isArray(value.scenarios)
  )
    throw new Error(`${path}: expected a scenario readiness capture.`);
  const rows = new Map();
  for (const row of value.scenarios) {
    if (
      !isId(row?.id) ||
      !["challenge", "road-test", "compound"].includes(row.kind) ||
      !isRecord(row.config) ||
      !isId(row.config.map) ||
      !Number.isSafeInteger(row.config.seed) ||
      !Number.isSafeInteger(row.config.version) ||
      rows.has(row.id)
    )
      throw new Error(`${path}: invalid or repeated setup entry.`);
    rows.set(row.id, row);
  }
  return { value, rows, path };
}

function revision(report, capture, side, issues, pending) {
  const expected = capture?.value;
  if (!isCommit(expected?.source_commit) || expected.source_dirty !== false) {
    pending.push(`${side} setup capture needs a clean source commit.`);
    return;
  }
  const { source_commit: commit, source_dirty: dirty } = report.manifest ?? {};
  if (!isCommit(commit) || dirty !== false) pending.push(`${side} report has no clean source provenance.`);
  else if (commit !== expected.source_commit) issues.push(`${side} report revision differs from the setup capture.`);
}

function loadReport(path, kind) {
  const report = readArtifactJson(path);
  if (reportKind(report) !== kind || !report.results.length)
    throw new Error(`${path}: expected a nonempty ${kind} report.`);
  const keys = report.results.map((row) => (kind === "bench" ? row.id : row.challenge));
  if (new Set(keys).size !== keys.length || !keys.every(isId))
    throw new Error(`${path}: invalid or repeated drive ID.`);
  if (
    report.config?.heldout ||
    report.config?.seeds?.some?.((seed) => HELDOUT_SEEDS.includes(seed)) ||
    HELDOUT_SEEDS.includes(report.config?.seed) ||
    report.results.some(
      ({ heldout, id }) => heldout === true || HELDOUT_SEEDS.some((seed) => id?.startsWith(`s${seed}-`)),
    )
  )
    throw new Error("Held-out evidence is outside scenario admission scope.");
  if (
    report.stopped ||
    report.config?.stopped ||
    report.summary?.stopped ||
    report.results.some((row) => row.stopped || row.simulation_error || typeof row.pass !== "boolean")
  )
    throw new Error(`${path}: the run is stopped, errored or missing a verdict.`);
  for (const row of report.results) validateRepeatVerdict(row, path);
  return report;
}

function benchmark(path, preset) {
  const report = loadReport(path, "bench");
  const { config, results } = report;
  if ((config.features ?? "bare") !== preset || config.brain !== "rules" || config.mode !== "lockstep")
    throw new Error(`${path}: expected a Rules lockstep ${preset} benchmark.`);
  const { suite } = report.manifest ?? {};
  const ids = results.map((row) => row.id);
  const count = config.count;
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count !== ids.length ||
    suite?.only ||
    (suite &&
      (suite.kind !== "bench" ||
        !same(suite.config, config) ||
        !Array.isArray(suite.generated_ids) ||
        !Array.isArray(suite.ids) ||
        !setEquals(suite.generated_ids, ids) ||
        !setEquals(suite.ids, ids)))
  )
    throw new Error(`${path}: the benchmark does not cover its full generated selection.`);
  return report;
}

function compactComparison(before, after, options) {
  const result = compareReports(before, after, { ...options, limit: LIMIT });
  return {
    identical: result.identical,
    counts: {
      same: result.same,
      changed: result.changed,
      before_only: result.only_before,
      after_only: result.only_after,
    },
    conditions: result.condition_values,
    summary: result.summary,
    changes: result.drives.filter(({ status }) => status !== "same"),
  };
}

function comparePair(pair, kind, context) {
  if (!isRecord(pair) || !isId(pair.before) || !isId(pair.after))
    throw new Error("A saved comparison needs before and after paths.");
  const { path, beforeSetup, afterSetup } = context;
  const issues = [];
  const pending = [];
  const reader = kind === "bare" ? (file) => benchmark(file, "bare") : (file) => loadReport(file, "arena");
  const before = reader(path(pair.before));
  const after = reader(path(pair.after));
  revision(before, beforeSetup, "Before", issues, pending);
  revision(after, afterSetup, "After", issues, pending);
  const beforeEngine = before.config?.engine ?? before.summary?.engine;
  const afterEngine = after.config?.engine ?? after.summary?.engine;
  if (![beforeEngine, afterEngine, before.manifest?.engine_version, after.manifest?.engine_version].every(isId))
    pending.push("The exact runtime is missing.");
  else if (beforeEngine !== afterEngine || before.manifest?.engine_version !== after.manifest?.engine_version)
    issues.push("The comparison runtime differs.");
  let required = null;
  if (kind === "bare") {
    const oldRoute = before.manifest?.suite?.route_sha;
    const newRoute = after.manifest?.suite?.route_sha;
    if (!oldRoute || !newRoute) pending.push("The saved route fingerprints are incomplete.");
    else if (oldRoute !== newRoute) issues.push("The saved route fingerprints differ.");
  } else {
    required =
      beforeSetup?.value.scope === "roster"
        ? [...beforeSetup.rows.values()].filter(({ kind }) => kind !== "compound").map(({ id }) => id)
        : null;
    if (!required?.length) pending.push("A full before setup roster is needed to prove coverage.");
    else {
      const left = new Set(before.results.map(({ challenge }) => challenge));
      const right = new Set(after.results.map(({ challenge }) => challenge));
      const absent = required.filter((id) => !left.has(id) || !right.has(id));
      if (absent.length) issues.push(`Existing drives missing from the parity comparison: ${absent.join(", ")}.`);
      for (const [report, roster, side] of [
        [before, beforeSetup, "Before"],
        [after, afterSetup, "After"],
      ]) {
        const mismatched = report.results.filter((row) => {
          if (!required.includes(row.challenge)) return false;
          const config = roster?.rows.get(row.challenge)?.config;
          return config && ["map", "seed", "version"].some((field) => row[field] !== config[field]);
        });
        if (mismatched.length)
          issues.push(
            `${side} report differs from the authored setup for: ${mismatched.map((row) => row.challenge).join(", ")}.`,
          );
      }
    }
  }
  const comparison = compactComparison(before, after, required?.length ? { only: required } : undefined);
  if (!comparison.identical) issues.push("Saved results or drive conditions differ.");
  return finding(issues, pending, {
    before: pair.before,
    after: pair.after,
    required_existing_drives: required?.length ?? null,
    comparison,
  });
}

function cityRun(file, { path, candidate, afterSetup }) {
  const report = benchmark(path(file), "city");
  const { config, results } = report;
  const issues = [];
  const pending = [];
  revision(report, afterSetup, "City", issues, pending);
  const features = candidate?.features?.filter(({ value }) => Boolean(value)) ?? [];
  if (!candidate) pending.push("The candidate's configured feature options need an after setup capture.");
  const { world, fleet } = presetOptions("city", config);
  const options = features.map(({ option, audit_metric }) => {
    const effective = (Object.hasOwn(fleet, option) ? fleet[option] : world[option]) ?? null;
    return {
      option,
      effective,
      excluded: !effective,
      measured_routes: audit_metric ? results.filter((drive) => Number.isFinite(drive[audit_metric])).length : null,
    };
  });
  const excluded = options.filter((option) => option.excluded);
  if (excluded.length)
    issues.push(`City excludes the candidate options: ${excluded.map(({ option }) => option).join(", ")}.`);
  if (config.cover !== undefined) issues.push("A covering row is not a full city configuration.");
  const failed = results.filter(({ pass }) => !pass).map(({ id, failures }) => ({ id, failures }));
  if (failed.length) issues.push("The city benchmark has failed drives.");
  return finding(issues, pending, {
    file,
    map: config.map,
    weather: config.weather,
    routes: results.length,
    passed: results.length - failed.length,
    failed,
    options,
  });
}

function savedModel(model, path) {
  if (!isRecord(model) || !isId(model.snapshot)) throw new Error("Model evidence needs a saved snapshot.");
  const snapshotPath = path(model.snapshot);
  const checked = spawnSync("python3", ["-B", "-S", "scripts/verify_jev.py", "--offline", "--json", snapshotPath], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 10_000,
  });
  if (checked.error) throw checked.error;
  const row = JSON.parse(checked.stdout).snapshots[0];
  if (checked.status !== 0 || row?.valid !== true) throw new Error(row?.error ?? "Offline snapshot validation failed.");
  const snapshot = readArtifactJson(snapshotPath);
  const digest = hash("sha256", readArtifactBytes(snapshotPath));
  const questions = Object.entries(snapshot.questions).map(([id, value]) => ({
    id,
    chars: characterCount(value.instructions),
  }));
  const issues = [];
  const pending = [];
  if (!Object.keys(snapshot.expect ?? {}).length) pending.push("The snapshot has no expected model answer.");
  if (questions.some(({ chars }) => chars >= QUESTION_CHAR_TARGET))
    issues.push("The snapshot reaches the question instruction ceiling.");
  let live = null;
  if (!model.live_log) pending.push("No saved live check log.");
  else {
    const lines = readArtifactBytes(path(model.live_log), 1024 * 1024)
      .toString("utf8")
      .split(/\r?\n/);
    const filename = basename(snapshotPath);
    const result = lines
      .find((line) => line.startsWith(`${filename} `))
      ?.slice(filename.length)
      .trim();
    const details = result?.match(/^(PASS|FAIL)\s+\d+\s+ms\s+(\d+)\s+tok\s+\$(\d+\.\d+)$/);
    const summary = lines
      .map((line) => line.match(/^1 snapshot\(s\), ([01]) failure\(s\), total cost \$\d+\.\d+, model (\S+)$/))
      .find(Boolean);
    if (!details || !summary) throw new Error("Expected a saved verify_jev.py log for this single snapshot.");
    const [, verdict, tokens, cost] = details;
    const input = Number(tokens);
    if (!Number.isSafeInteger(input)) throw new Error("The live log has an invalid input token count.");
    if (Number(summary[1]) !== Number(verdict === "FAIL"))
      throw new Error("The live log verdict disagrees with its summary.");
    live = { verdict, input_tokens: input || null, cost_usd: Number(cost), model: summary[2] };
    if (verdict === "FAIL") issues.push("The saved live check did not meet the expected answer.");
    if (!input) pending.push("The saved live check has no measured input usage.");
    else if (input >= DEFAULT_INPUT_TOKEN_TARGET)
      issues.push("The saved call reaches the decision input-token ceiling.");
    if (!isSha256(model.snapshot_sha256))
      pending.push("The live log needs the snapshot SHA-256 captured with the run.");
    else if (model.snapshot_sha256.toLowerCase() !== digest) issues.push("The live log's snapshot checksum differs.");
  }
  return finding(issues, pending, { snapshot: model.snapshot, sha256: digest, questions, notes: row.notes, live });
}

function historyStorage(file, { path, candidate, afterSetup }) {
  const value = readArtifactJson(path(file));
  const runs = (Array.isArray(value) ? value : [value]).map(validateEvaluation);
  if (!runs.length || runs.length > 2 || runs.some(({ status }) => status !== "complete"))
    throw new Error("Provide one or two complete Arena history exports.");
  const issues = [];
  const pending = [];
  if (!candidate || afterSetup.value.scope !== "roster")
    pending.push("A full after setup roster is needed to check storage coverage.");
  const expected = [...(afterSetup?.rows.values() ?? [])].filter(({ kind }) => kind === candidate?.kind);
  for (const run of runs) {
    const indexed = new Map(run.results.map((row) => [`${row.challenge}/${row.brain}`, row]));
    if (indexed.size !== run.results.length) issues.push("The history export repeats a drive/driver pair.");
    const unmatched = expected.filter(({ id, config }) =>
      ["rules", "cautious"].some((brain) => {
        const row = indexed.get(`${id}/${brain}`);
        return (
          !row?.pass ||
          !row.decisions_trace?.length ||
          row.simulation_error ||
          row.map !== config.map ||
          row.seed !== config.seed ||
          row.version !== config.version
        );
      }),
    );
    if (unmatched.length)
      issues.push(`Storage entries missing matching authored attempts: ${unmatched.map(({ id }) => id).join(", ")}.`);
  }
  const pair = runs.length === 1 ? [runs[0], runs[0]] : runs;
  const serialized = JSON.stringify(pair);
  const bytes = Math.max(serialized.length * 2, Buffer.byteLength(serialized));
  let raw = "[]";
  const storage = {
    getItem: () => raw,
    setItem: (_key, value) => {
      raw = value;
    },
  };
  try {
    for (const run of pair) saveEvaluation(run, storage);
    if (JSON.parse(raw).length !== pair.length) issues.push("The fallback history dropped an entry to fit its budget.");
  } catch (error) {
    issues.push(error.message);
  }
  return finding(issues, pending, {
    file,
    bytes,
    measured_entries: pair.length,
    exported_entries: runs.length,
    attempts: pair.map(({ results }) => results.length),
  });
}

function inspect(plan, planPath) {
  if (plan?.format !== FORMAT || !isId(plan.drive)) throw new Error(`Expected ${FORMAT} and a candidate drive ID.`);
  const path = (file) => {
    if (!isId(file)) throw new Error("Evidence paths must be nonempty file names.");
    return resolve(dirname(planPath), file);
  };
  const beforeSetup = plan.before_setup === undefined ? null : setup(path(plan.before_setup));
  const afterSetup = plan.after_setup === undefined ? null : setup(path(plan.after_setup));
  const candidate = afterSetup?.rows.get(plan.drive);
  const oldCandidate = beforeSetup?.rows.get(plan.drive);
  const setupIssues = [];
  const setupPending = [];
  if (!candidate) setupPending.push("The after setup capture needs the candidate drive.");
  if (beforeSetup?.value.scope !== "roster") setupPending.push("The before setup capture needs the full roster.");
  if (oldCandidate) setupIssues.push("The candidate ID already exists in the before setup.");
  if (
    candidate &&
    beforeSetup &&
    beforeSetup.value.source_dirty === false &&
    afterSetup.value.source_dirty === false &&
    isCommit(beforeSetup.value.source_commit) &&
    beforeSetup.value.source_commit === afterSetup.value.source_commit
  )
    setupIssues.push("Before and after captures name the same clean revision.");
  if (candidate?.issues?.length) setupIssues.push("The after capture reported static setup issues.");
  const context = { path, beforeSetup, afterSetup, candidate };
  const many = (list, run) => {
    if (list === undefined) return [missing("No evidence supplied.")];
    if (!Array.isArray(list)) return [{ status: "invalid", error: "Expected a list of evidence inputs." }];
    return list.length ? list.map((item) => collect(item, run)) : [missing("No evidence supplied.")];
  };
  return {
    format: FORMAT,
    drive: plan.drive,
    setup: finding(setupIssues, setupPending, { before: plan.before_setup ?? null, after: plan.after_setup ?? null }),
    bare: many(plan.bare, (pair) => comparePair(pair, "bare", context)),
    arena: many(plan.arena, (pair) => comparePair(pair, "arena", context)),
    city: many(plan.city, (file) => cityRun(file, context)),
    model: collect(plan.model, (model) => savedModel(model, path)),
    storage: collect(plan.storage, (file) => historyStorage(file, context)),
    manual_review: [
      "lesson novelty",
      "feature interface and core-file diff",
      "live evidence provenance and authorization",
    ],
  };
}

if (isMain(import.meta.url)) {
  try {
    const { args, help } = parseOptions(process.argv.slice(2), ["plan"], ["check"]);
    if (help) console.log(USAGE);
    else {
      if (!args.plan) throw new Error(USAGE);
      const report = inspect(readArtifactJson(args.plan), args.plan);
      console.log(JSON.stringify(report, null, 2));
      if (
        args.check &&
        [report.setup, ...report.bare, ...report.arena, ...report.city, report.model, report.storage].some(
          ({ status }) => status !== "matches",
        )
      )
        process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
