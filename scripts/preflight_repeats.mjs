// Prepare the declared model comparison entirely offline.
import { lstatSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { activeSuite } from "./canonical_suite.mjs";
import { loopbackPort, parseOptions } from "./cli_tools.mjs";
import { readPlan } from "./compare_repeats.mjs";
import { isCommit, isId, writeNewJson } from "./recording_artifacts.mjs";
import { recordCommand, shellCommand, workspacePaths } from "./repeat_workspace.mjs";
import { source } from "./run_manifest.mjs";

const template = fileURLToPath(new URL("../docs/validation/arena-open-repeats-v2.json", import.meta.url));
const root = fileURLToPath(new URL("../", import.meta.url));
const usage = [
  "Usage: node --experimental-default-type=module scripts/preflight_repeats.mjs",
  "       --dir DIRECTORY --jev-model ID --reserve USD [--port PORT] [--dry-run] [--json]",
  "--dry-run lists the planned runs and checks output paths without writing the plan.",
  "--json emits run paths and command argument arrays for automation.",
].join("\n");

function prepare(args) {
  if (!args.dir) throw new Error("--dir must name an existing directory outside the checkout.");
  if (!isId(args["jev-model"])) throw new Error("--jev-model must give the resolved Jev model ID.");
  const reserve = Number(args.reserve);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(args.reserve ?? "") || !Number.isFinite(reserve) || reserve <= 0)
    throw new Error("--reserve needs a positive number of dollars in decimal notation.");
  const port = loopbackPort(args.port ?? "8331");
  if (!/^v22\.[0-9]+\.[0-9]+$/.test(process.version))
    throw new Error("Use the Node 22 release that will record the runs.");

  const { source_commit, source_dirty } = source();
  if (!isCommit(source_commit) || source_dirty) throw new Error("Prepare the repeats from a clean Git checkout.");

  const { suite, ...plan } = readPlan(template);
  if (suite.version !== activeSuite.version)
    throw new Error(`Update the repeat plan for active suite ${activeSuite.version}.`);
  const driveCount = Object.keys(suite.arena.drives).length;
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
  const { comparison, runs } = workspacePaths(directory, plan);
  const outputs = [planPath, comparison, ...runs.flatMap(({ tape, report }) => [tape, report])];
  for (const path of outputs) {
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`Output already exists: ${path}`);
  }
  const recordings = runs.map((run) => ({ ...run, argv: recordCommand(run, plan.track, driveCount, port, reserve) }));
  if (!args["dry-run"]) writeNewJson(planPath, plan, 2);
  if (args.json) {
    console.log(
      JSON.stringify(
        {
          plan_path: planPath,
          plan_written: !args["dry-run"],
          plan,
          comparison,
          drives_per_repeat: driveCount,
          total_drives: driveCount * recordings.length,
          recordings,
        },
        null,
        2,
      ),
    );
  } else console.log(recordings.map(({ argv }) => shellCommand(argv)).join("\n"));
}

try {
  const { args, help } = parseOptions(
    process.argv.slice(2),
    ["dir", "jev-model", "reserve", "port"],
    ["dry-run", "json"],
  );
  if (help) console.log(usage);
  else prepare(args);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
