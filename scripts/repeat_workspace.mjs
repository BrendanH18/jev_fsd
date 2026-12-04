// Inventories the recording and report files beside a pinned Arena repeat plan, and with --verify
// checks their provenance and coverage.
import { lstatSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { canonicalJson } from "../static/js/brain/recording.js";
import { arenaReportDrive, parseArenaTape } from "./arena_tape.mjs";
import { authoredDrive } from "./canonical_suite.mjs";
import { isMain, parseOptions } from "./cli_tools.mjs";
import {
  checkRepeatModel,
  readPlan,
  repeatContentIdentity,
  repeatModel,
  validateRepeatMeasurements,
  validateRepeatVerdict,
} from "./compare_repeats.mjs";
import { readArtifactJson, readRecordingJson } from "./recording_artifacts.mjs";
import { runCost } from "./run_manifest.mjs";

const node = ["node", "--experimental-default-type=module"];
const arena = [...node, "scripts/arena_node.mjs"];
const usage = [
  "Usage: node scripts/repeat_workspace.mjs --plan FILE [--driver ID] [--verify] [--check] [--json]",
  "Inventory the recording and report files beside a pinned Arena repeat plan.",
  "--verify reads the artifacts and checks their provenance and coverage.",
  "--check requires every selected repeat to have a verified recording and report.",
].join("\n");

export function shellCommand(argv) {
  return argv.map((arg) => (/^[\w./:=+-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`)).join(" ");
}

export function workspacePaths(directory, plan) {
  return {
    comparison: join(directory, "repeat-report.json"),
    runs: Object.keys(plan.drivers).flatMap((driver) =>
      Array.from({ length: plan.repeats_per_driver }, (_, index) => {
        const repeat = index + 1;
        const prefix = join(directory, `${driver.replace(":", "-")}-${repeat}`);
        return { driver, repeat, tape: `${prefix}.tape.json.gz`, report: `${prefix}.report.json` };
      }),
    ),
  };
}

export function recordCommand(run, track, driveCount, port, reserve) {
  return [
    ...arena,
    "--port",
    port,
    "--set",
    "all",
    "--track",
    track,
    "--expect-drives",
    String(driveCount),
    "--brain",
    run.driver,
    "--reserve",
    String(reserve),
    "--record",
    run.tape,
    "--json",
    run.report,
  ];
}

function fileState(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return { state: "missing" };
  if (!stat.isFile()) return { state: "invalid", detail: "expected a regular file" };
  if (!stat.size) return { state: "invalid", detail: "file is empty" };
  return { state: "present", bytes: stat.size };
}

const same = (a, b) => canonicalJson(a) === canonicalJson(b);

function checkProvenance(manifest, engine, plan) {
  if (manifest.source_commit !== plan.source_commit || manifest.source_dirty !== false)
    throw new Error("source differs from the pinned clean checkout");
  if (engine !== plan.engine || manifest.engine !== plan.engine || manifest.engine_version !== plan.engine_version)
    throw new Error("Node or V8 differs from the plan");
}

function inspectTape(recording, path, plan, driver) {
  const { header, results } = recording;
  const { manifest, arena: conditions } = header;
  if (header.driver !== driver || manifest?.driver !== driver) throw new Error("driver differs from the repeat slot");
  if ((conditions.track ?? "guarded") !== plan.track || manifest.track !== plan.track)
    throw new Error("track differs from the plan");
  checkProvenance(manifest, header.engine, plan);
  const drives = Object.values(results);
  const expected = plan.suite.arena.drives;
  if (
    conditions.set !== "all" ||
    !same([...conditions.ids].sort(), Object.keys(expected).sort()) ||
    !same(header.maps, plan.suite.maps) ||
    drives.some((drive) => drive.mode !== "lockstep" || !same(authoredDrive(drive), expected[drive.challenge]))
  )
    throw new Error("drives or map fingerprints differ from the planned suite");
  const finished = drives.filter((drive) => !drive.stopped);
  const complete = finished.length === conditions.ids.length;
  if (complete && header.suite_version !== plan.suite_version) throw new Error("suite version differs from the plan");
  const cost = runCost(drives);
  if (manifest.cost_usd !== cost) throw new Error("manifest cost differs from the recorded drives");
  if (complete) {
    validateRepeatMeasurements(drives, path);
    checkRepeatModel({ ...repeatModel(recording, path), path, driver }, plan.drivers[driver]);
  } else for (const drive of finished) validateRepeatVerdict(drive, path);
  return {
    complete,
    finished: finished.length,
    cost,
    results,
  };
}

function inspectReport(path, plan, driver, tape) {
  const { suite_version, summary, manifest, stopped, results } = readArtifactJson(path);
  if (summary?.brain !== driver || manifest?.driver !== driver) throw new Error("driver differs from the repeat slot");
  if ((summary.track ?? "guarded") !== plan.track || manifest.track !== plan.track || summary.set !== "all")
    throw new Error("track or Arena set differs from the plan");
  checkProvenance(manifest, summary.engine, plan);
  if (!Array.isArray(results)) throw new Error("report is missing its drive results");
  const expected = plan.suite.arena.drives;
  const ids = new Set();
  let flags = 0;
  for (const row of results) {
    if (!row || !Object.hasOwn(expected, row.challenge) || ids.has(row.challenge) || typeof row.pass !== "boolean")
      throw new Error("drive results contain an unknown, duplicate, or invalid drive");
    ids.add(row.challenge);
    if (row.suite_version !== suite_version)
      throw new Error(`suite version for ${row.challenge} differs from the report`);
    if (!same(authoredDrive(row), expected[row.challenge]) || (row.track ?? "guarded") !== plan.track)
      throw new Error(`conditions for ${row.challenge} differ from the plan`);
    const recorded = tape?.results[row.challenge];
    if (tape && recorded?.pass !== row.pass) throw new Error(`verdict for ${row.challenge} differs from the recording`);
    if (plan.track === "open") {
      const count = row.flagged_choices ?? 0;
      if (!Number.isSafeInteger(count) || count < 0 || (recorded && count !== (recorded.flagged_choices ?? 0)))
        throw new Error(`flagged choices for ${row.challenge} are invalid or differ from the recording`);
      flags += count;
    }
    if (recorded) {
      const reportFields = arenaReportDrive(row);
      const tapeFields = arenaReportDrive(recorded);
      const fields = new Set([...Object.keys(reportFields), ...Object.keys(tapeFields)]);
      for (const field of fields)
        if (
          Object.hasOwn(reportFields, field) !== Object.hasOwn(tapeFields, field) ||
          !same(reportFields[field], tapeFields[field])
        )
          throw new Error(`${field} for ${row.challenge} differs from the recording`);
    }
    if (!row.stopped) validateRepeatVerdict(row, path);
  }
  if (
    (plan.track === "open" && summary.flagged_choices !== flags) ||
    summary.drives !== results.length ||
    summary.passed !== results.filter((row) => row.pass).length ||
    summary.cost_usd !== runCost(results) ||
    manifest.cost_usd !== summary.cost_usd ||
    (tape && (Object.keys(tape.results).length !== results.length || tape.cost !== summary.cost_usd))
  )
    throw new Error("summary totals disagree with the drive results or recording");
  const finished = results.filter((row) => !row.stopped).length;
  const complete = !stopped && finished === Object.keys(expected).length;
  if (complete && suite_version !== plan.suite_version) throw new Error("suite version differs from the plan");
  return { complete, finished, cost: summary.cost_usd };
}

function verify(file, inspect) {
  if (file.state !== "present") return;
  try {
    const { complete, finished, cost, results } = inspect();
    Object.assign(file, { state: complete ? "complete" : "partial", finished, cost_usd: cost });
    return results ? { results, cost } : undefined;
  } catch (error) {
    Object.assign(file, { state: "invalid", detail: error.message });
  }
}

function inventory(planPath, { driver, deep }) {
  const plan = readPlan(planPath);
  if (!plan.source_commit || !plan.engine || !plan.engine_version)
    throw new Error("--plan must be pinned to a source commit, Node and V8. Run preflight first.");
  if (driver && !Object.hasOwn(plan.drivers, driver)) throw new Error(`The plan does not include driver ${driver}.`);
  const { comparison, runs } = workspacePaths(dirname(planPath), plan);
  const comparisonFile = fileState(comparison);
  const selected = runs.filter((run) => !driver || run.driver === driver);
  const seen = new Map();
  const costs = new Map();
  const entries = selected.map((run) => {
    const tape = fileState(run.tape);
    const report = fileState(run.report);
    let identity;
    if (deep) {
      const inspected = verify(tape, () => {
        const recording = parseArenaTape(readRecordingJson(run.tape));
        identity = repeatContentIdentity(recording);
        return inspectTape(recording, run.tape, plan, run.driver);
      });
      verify(report, () => inspectReport(run.report, plan, run.driver, inspected));
      if (identity && tape.state !== "invalid") {
        const first = seen.get(identity);
        if (!first) seen.set(identity, run.tape);
        else {
          delete tape.cost_usd;
          Object.assign(tape, { state: "invalid", detail: `duplicate recording of ${first}` });
        }
      }
    }
    const cost = tape.cost_usd ?? report.cost_usd;
    const costKey = identity ?? run.tape;
    if (cost !== undefined && !costs.has(costKey)) costs.set(costKey, { cost_usd: cost });
    const replay = tape.state === "complete" ? [...arena, "--replay", run.tape, "--check", "replay"] : null;
    return {
      driver: run.driver,
      repeat: run.repeat,
      tape: { path: run.tape, ...tape },
      report: { path: run.report, ...report },
      replay,
    };
  });
  const compare =
    !driver && comparisonFile.state === "missing" && entries.every(({ tape }) => tape.state === "complete")
      ? [
          ...node,
          "scripts/compare_repeats.mjs",
          "--plan",
          planPath,
          "--json",
          comparison,
          ...runs.map((run) => run.tape),
        ]
      : null;
  return {
    suite_version: plan.suite_version,
    track: plan.track,
    drives_per_repeat: Object.keys(plan.suite.arena.drives).length,
    comparison: { path: comparison, ...comparisonFile },
    repeats: entries,
    collected_cost_usd: costs.size ? runCost([...costs.values()]) : null,
    compare,
  };
}

function printInventory(status) {
  console.log(`Arena ${status.suite_version}, ${status.track} track, ${status.drives_per_repeat} drives per repeat`);
  for (const { driver, repeat, tape, report, replay } of status.repeats) {
    const describe = (file) =>
      [
        file.state,
        file.finished === undefined ? null : `${file.finished}/${status.drives_per_repeat} drives`,
        file.detail,
      ]
        .filter(Boolean)
        .join(", ");
    console.log(`${driver} #${repeat}  tape [${describe(tape)}]  report [${describe(report)}]`);
    if (replay) console.log(`  ${shellCommand(replay)}`);
  }
  console.log(`Comparison report: ${status.comparison.state} (${status.comparison.path})`);
  if (status.collected_cost_usd !== null) console.log(`Collected spend: $${status.collected_cost_usd.toFixed(6)}`);
  if (status.compare) console.log(shellCommand(status.compare));
}

if (isMain(import.meta.url)) {
  try {
    const { args, help } = parseOptions(process.argv.slice(2), ["plan", "driver"], ["verify", "check", "json"]);
    if (help) console.log(usage);
    else {
      if (!args.plan) throw new Error("--plan needs a pinned repeat plan. Use --help for usage.");
      const status = inventory(realpathSync(args.plan), { driver: args.driver, deep: args.verify || args.check });
      if (args.json) console.log(JSON.stringify(status, null, 2));
      else printInventory(status);
      if (
        args.check &&
        status.repeats.some(({ tape, report }) => tape.state !== "complete" || report.state !== "complete")
      )
        process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
