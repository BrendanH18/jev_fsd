// Prepare the declared model comparison entirely offline.
import { lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { activeSuite } from "./canonical_suite.mjs";
import { parseOptions } from "./cli_tools.mjs";
import { readPlan } from "./compare_repeats.mjs";
import { isCommit, isId, writeNewJson } from "./recording_artifacts.mjs";
import { source } from "./run_manifest.mjs";

const template = fileURLToPath(new URL("../docs/validation/arena-open-repeats-v2.json", import.meta.url));
const root = fileURLToPath(new URL("../", import.meta.url));
const usage =
  "Usage: node --experimental-default-type=module scripts/preflight_repeats.mjs --dir DIRECTORY --jev-model ID --reserve USD";

function shellWord(value) {
  return /^[\w./:=+-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

function prepare(args) {
  if (!args.dir) throw new Error("--dir must name an existing directory outside the checkout.");
  if (!isId(args["jev-model"])) throw new Error("--jev-model must give the resolved Jev model ID.");
  const reserve = Number(args.reserve);
  if (!Number.isFinite(reserve) || reserve <= 0) throw new Error("--reserve needs a positive number of dollars.");
  if (!/^v22\.[0-9]+\.[0-9]+$/.test(process.version))
    throw new Error("Use the Node 22 release that will record the runs.");

  const { source_commit, source_dirty } = source();
  if (!isCommit(source_commit) || source_dirty) throw new Error("Prepare the repeats from a clean Git checkout.");

  const { suite, ...plan } = readPlan(template);
  if (suite.version !== activeSuite.version)
    throw new Error(`Update the repeat plan for active suite ${activeSuite.version}.`);
  const driveCount = String(Object.keys(suite.arena.drives).length);
  plan.source_commit = source_commit;
  plan.engine = `node ${process.version}`;
  plan.engine_version = process.versions.v8;
  plan.drivers.jev.model = args["jev-model"];

  const directory = realpathSync(args.dir);
  const fromRoot = relative(realpathSync(root), directory);
  if (!isAbsolute(fromRoot) && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`))
    throw new Error("--dir must be outside the checkout to keep the source clean.");
  if (!statSync(directory).isDirectory()) throw new Error("--dir must name an existing directory.");

  const planPath = join(directory, "repeat-plan.json");
  const outputs = [planPath, join(directory, "repeat-report.json")];
  const commands = [];
  for (const driver of Object.keys(plan.drivers)) {
    for (let repeat = 1; repeat <= plan.repeats_per_driver; repeat++) {
      const prefix = join(directory, `${driver.replace(":", "-")}-${repeat}`);
      const tape = `${prefix}.tape.json.gz`;
      const report = `${prefix}.report.json`;
      outputs.push(tape, report);
      commands.push(
        [
          "node",
          "--experimental-default-type=module",
          "scripts/arena_node.mjs",
          "--port",
          "8331",
          "--set",
          "all",
          "--track",
          plan.track,
          "--expect-drives",
          driveCount,
          "--brain",
          driver,
          "--reserve",
          String(reserve),
          "--record",
          tape,
          "--json",
          report,
        ]
          .map(shellWord)
          .join(" "),
      );
    }
  }
  for (const path of outputs) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`Output already exists: ${path}`);
  }
  writeNewJson(planPath, plan, 2);
  console.log(commands.join("\n"));
}

try {
  const { args, help } = parseOptions(process.argv.slice(2), ["dir", "jev-model", "reserve"]);
  if (help) console.log(usage);
  else prepare(args);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
