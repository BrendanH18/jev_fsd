// Run the drive lab's challenges and road tests under Node against a running local server, with any
// driver, as the arena does (lab/evaluation.js `evaluateChallenge`), and record or replay a model run.
// PORT=8331 uv run server.py, then:
// node --experimental-default-type=module scripts/arena_node.mjs --brain jev --record data/recordings/jev-challenges.json
// node --experimental-default-type=module scripts/arena_node.mjs --replay data/recordings/jev-challenges.json --check 1
// Options: --brain (rules, cautious, jev, decision:<name>, llm:<name>), --set (challenges, the default;
// road-tests; or all), --only id,id (just these), --port, --json out.json (a summary per drive, no
// decision trace), --check 1 (exit with status 1 if a drive fails or a replay differs), --check replay
// (require an exact replay regardless of the verdict), --record out.json and --replay rec.json
// (models and trusted local agents; docs/agents.md; a name
// ending .gz is gzipped), --reserve 0.5 (stop between drives once the server's budget runs low), --track
// open (the open track: road-rule checks flag manoeuvres instead of removing them, brain/tracks.js; a
// recording keeps its track), --agent local-path (load a trusted driver module),
// --browser-replay out.json (export a playable street view of one
// exact replay selected with --only), --comparison-json out.json (export driven-corridor
// measurements for exact guarded replays that do not already have them).
// Reports for other tools: --csv, --junit, --annotations, --evaluation (an export the arena page
// imports), --trace-dir (each drive's decision trace). Selection: --shard 2/4, --order reverse,
// --resume checkpoint.json. Stopping: --max-failures, --wall-limit, --max-cost, Ctrl-C (the report
// keeps the drives finished). Checks: --min-pass, --repeat (each drive again, results compared).
// Without a server: --sets, --explain <id>, --about, --list --group-by map. All of it is in
// docs/reference/arena-cli.md and --help.
//
// A recording here covers several maps, so its header keeps one map fingerprint per map
// (`header.maps`), and each drive's recorded result leaves out the decision trace and timeline,
// which are large, keeping `result_sha`, the hash of the whole comparable result, so a replay is
// still compared field for field (timings and optional comparison measurements aside).
import { pathToFileURL } from "node:url";
import { CUSTOM_SUITE, replaySuiteVersion, setRecordingSuiteVersion } from "../static/js/bench/suite-version.js";
import {
  benchPage,
  checkFiles,
  checkMode,
  commaList,
  jsonDifferences,
  parseOptions,
  readJson,
  wholeNumber,
  writeArtifact,
} from "./cli_tools.mjs";

import { MAX_RECORDING_BYTES, readRecordingJson, writeJsonArtifact, writeNewJson } from "./recording_artifacts.mjs";
import { progressText } from "../static/js/bench/progress.js";
import { arenaConditions, rerunSelection } from "./rerun_selection.mjs";
import {
  annotationLines,
  driveCsv,
  evaluationExport,
  explainDrive,
  failureLine,
  groupCounts,
  junitXml,
  listCsv,
  orderDrives,
  parseShard,
  positiveNumber,
  resumeState,
  setsOverview,
  shardSelection,
  slowestDrives,
  stopReason,
  tapeDriveRows,
  unknownDriveMessage,
} from "./arena_reports.mjs";

const OPTIONS = [
  "brain",
  "set",
  "only",
  "port",
  "json",
  "check",
  "record",
  "replay",
  "reserve",
  "track",
  "agent",
  "browser-replay",
  "comparison-json",
  "map",
  "region",
  "weather",
  "hazard",
  "difficulty",
  "query",
  "skip",
  "limit",
  "expect-drives",
  "start-at",
  "summary",
  "checkpoint",
  "baseline",
  "only-failed",
  "list-format",
  "csv",
  "junit",
  "evaluation",
  "trace-dir",
  "shard",
  "order",
  "resume",
  "max-failures",
  "min-pass",
  "wall-limit",
  "max-cost",
  "repeat",
  "slowest",
  "explain",
  "group-by",
];

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/arena_node.mjs [options]",
  "  --brain <id>                 driver id: rules, cautious, jev, decision:<name>, llm:<name>",
  "  --agent <path>               load a trusted local driver module",
  "  --set <name>                 challenges (default), road-tests, all (both: the active suite), or compound",
  "  --only <id,id>               run only selected drive ids",
  "  --track <guarded|open>       rule enforcement track (default: guarded)",
  "  --port <port>                local server port (default: PORT or 8331)",
  "  --json <path[.gz]>           write per-drive JSON report, compressed with a .gz suffix",
  "  --check <0|1|replay|submission|baseline>  exit 1 on failure, replay drift, submission mismatch or baseline difference",
  "  --baseline <path[.gz]>       compare each drive with a saved --json report by the same driver and track",
  "  --record <path[.gz]>         record model or local agent answers",
  "  --replay <path[.gz]>         replay from a recording",
  "  --reserve <usd>              stop recording when remaining budget falls below USD",
  "  --browser-replay <path>      export a playable replay for one drive (--replay + --only)",
  "  --comparison-json <path>     export driven-corridor score inputs for a guarded replay",
  "  --map <id,id>                restrict drives to these maps",
  "  --region <name,name>         restrict drives to these provinces",
  "  --weather <name,name>        restrict drives by authored weather",
  "  --hazard <id,id>             restrict drives by authored hazard",
  "  --difficulty <name,name>     restrict drives by difficulty",
  "  --query <text>               search drive ID, title, place and hazard",
  "  --skip <id,id>               exclude drive IDs",
  "  --only-failed <path[.gz]>    rerun only the drives a saved --json report (same driver, set and track) failed",
  "  --fail-fast                 stop after the first failed drive (the report is marked stopped)",
  "  --start-at <id>              start from this drive in set order, inclusive (resume a run)",
  "  --parking-only              select drives with destination parking",
  "  --limit <N>                 run at most N drives after filtering",
  "  --list                      list matching drives as JSON without a server",
  "  --quiet                     emit only the final JSON to stdout",
  "  --progress                  report drive starts to stderr",
  "  --expect-drives <N>         require exactly N selected drives (zero allowed with --list)",
  "  --summary <path>             append a Markdown summary of the run (for example, GITHUB_STEP_SUMMARY)",
  "  --checkpoint <path[.gz]>     save a partial per-drive report after each finished drive",
  "  --details                   include authored conditions in --list output",
  "  --list-format <json|markdown|ids|csv|count>  print --list as JSON (default), a Markdown table, one ID per line, CSV or the number of drives",
  "  --group-by <field>           with --list: count the selection by map, region, weather, hazard or difficulty",
  "  --sets                      list the sets with their drive counts (no server)",
  "  --explain <id>               print one drive's authored definition (no server)",
  "  --about                     print the evaluation engine, active suite and runtime (no server)",
  "  --shard <i/n>                run every n-th selected drive, starting at the i-th",
  "  --order <set|reverse|shuffle:SEED>  run order of the selected drives (default: set)",
  "  --resume <path[.gz]>         continue a run from its --checkpoint file, keeping the drives it finished",
  "  --max-failures <N>          stop once N drives have failed (the report is marked stopped)",
  "  --wall-limit <seconds>       start no further drive after this much wall time",
  "  --max-cost <usd>             start no further drive once the run has cost this much",
  "  --min-pass <N>              exit 1 when fewer than N drives pass",
  "  --repeat <N>                drive each drive N times and exit 1 when a repeat differs",
  "  --csv <path>                 write one CSV row per drive",
  "  --junit <path>               write a JUnit XML report, one test case per drive",
  "  --evaluation <path[.gz]>     write an export the arena page imports, decision traces included",
  "  --trace-dir <dir>            write each drive's full result, with its decision trace, to <dir>/<id>.json",
  "  --annotations               print GitHub Actions error annotations for failed drives",
  "  --breakdown                 report what failed across the run, most frequent first",
  "  --slowest <N>               report the N drives that took the longest to compute",
  "  --dry-run                   check the selection, driver, maps and recording, then stop before driving",
  "  --tape-info                 inspect answer counts for a recording without replaying",
  "  --tape-drives               with --tape-info: add each drive's verdict and answer counts",
  "  --help, -h                   show this help",
].join("\n");

const BULKY = ["decisions_trace", "events", "report"];

function replayResultDiffs(recorded, actual, rec, actualSha = null, maxDiffs = 12) {
  const stripMeta = (entry) => {
    const {
      result_sha: _sha,
      suite_version: _version,
      comparison_score_inputs: _comparison,
      ...rest
    } = rec.comparableResult(entry);
    return Object.fromEntries(Object.entries(rest).filter(([k]) => !BULKY.includes(k)));
  };
  const diffs = jsonDifferences(stripMeta(recorded), stripMeta(actual), rec.canonicalJson, { limit: maxDiffs });
  if (!diffs.length && recorded?.result_sha && actualSha && recorded.result_sha !== actualSha) {
    diffs.push(
      `result_sha: expected ${JSON.stringify(recorded.result_sha)}, actual ${JSON.stringify(actualSha)} (differs in bulky fields: ${BULKY.join(", ")})`,
    );
  }
  return diffs;
}

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
let parsed;
try {
  parsed = parseOptions(process.argv.slice(2), OPTIONS, [
    "list",
    "quiet",
    "progress",
    "parking-only",
    "details",
    "tape-info",
    "fail-fast",
    "annotations",
    "breakdown",
    "dry-run",
    "sets",
    "about",
    "tape-drives",
  ]);
} catch (error) {
  fail(error.message);
}
if (parsed.help) {
  console.log(USAGE);
  process.exit(0);
}
const args = parsed.args;
const say = args.quiet ? () => {} : console.log;
const FILTERS = ["map", "region", "weather", "hazard", "difficulty"];
let only, skip, limit, filters, expected;
let shard = null,
  maxFailures = null,
  minPass = null,
  wallLimit = null,
  maxCost = null,
  repeat = 1,
  slowest = null;
const order = args.order ?? "set";
const GROUPS = ["map", "region", "weather", "hazard", "difficulty"];
try {
  if (args.shard !== undefined) shard = parseShard(args.shard);
  orderDrives([], order);
  if (args["max-failures"] !== undefined)
    maxFailures = wholeNumber("max-failures", args["max-failures"], undefined, { min: 1 });
  if (args["min-pass"] !== undefined) minPass = wholeNumber("min-pass", args["min-pass"], undefined, { min: 0 });
  wallLimit = positiveNumber("wall-limit", args["wall-limit"]);
  maxCost = positiveNumber("max-cost", args["max-cost"]);
  if (args.repeat !== undefined) repeat = wholeNumber("repeat", args.repeat, undefined, { min: 2, max: 10 });
  if (args.slowest !== undefined) slowest = wholeNumber("slowest", args.slowest, undefined, { min: 1, max: 100 });
  if (args["group-by"] !== undefined && !GROUPS.includes(args["group-by"]))
    throw new Error(`--group-by needs one of ${GROUPS.join(", ")}.`);
  checkMode(args.check, ["0", "1", "replay", "submission", "baseline"]);
  only = commaList("only", args.only);
  skip = commaList("skip", args.skip);
  limit = wholeNumber("limit", args.limit, Number.MAX_SAFE_INTEGER, { min: 1 });
  if (args["expect-drives"] !== undefined)
    expected = wholeNumber("expect-drives", args["expect-drives"], undefined, { min: args.list ? 0 : 1 });
  filters = FILTERS.flatMap((name) => (args[name] ? [[name, commaList(name, args[name])]] : []));
  checkFiles(
    {
      replay: args.replay,
      agent: args.agent,
      baseline: args.baseline,
      "only-failed": args["only-failed"],
      resume: args.resume,
    },
    {
      record: args.record,
      json: args.json,
      csv: args.csv,
      junit: args.junit,
      evaluation: args.evaluation,
      "browser-replay": args["browser-replay"],
      "comparison-json": args["comparison-json"],
      summary: args.summary,
      checkpoint: args.checkpoint,
    },
  );
  if (args["start-at"] !== undefined && !args["start-at"].trim()) throw new Error("--start-at needs a drive ID.");
  if (args.query !== undefined && !args.query.trim()) throw new Error("--query needs search text.");
} catch (error) {
  fail(error.message);
}
let startAt = args["start-at"]?.trim();
if (args["only-failed"] && (only || args.replay))
  fail("--only-failed selects the drives itself: drop --only and --replay.");
if (args["fail-fast"] && (args.list || args["tape-info"])) fail("--fail-fast needs drives to run: drop --list.");
// (the modes that answer without a server take no other option)
for (const mode of ["sets", "about", "explain"])
  if (args[mode] !== undefined && Object.keys(args).length > 1) fail(`--${mode} takes no other option.`);
if (args.resume && (startAt || only || args["only-failed"] || args.replay || args.record || shard || order !== "set"))
  fail(
    "--resume continues a checkpoint in set order: drop --start-at, --only, --only-failed, --replay, --record, --shard and --order.",
  );
if (order !== "set" && (startAt || args.checkpoint))
  fail("--order changes the run order: drop --start-at and --checkpoint, which go by the set's order.");
if (repeat > 1 && (args.record || args.replay || args.reserve !== undefined))
  fail("--repeat drives each drive again: drop --record, --replay and --reserve.");
if (args.annotations && args.quiet) fail("--annotations prints to stdout: drop --quiet.");
if (args["tape-drives"] && !args["tape-info"]) fail("--tape-drives requires --tape-info.");
if (args["group-by"] && (!args.list || args["list-format"] || args.details))
  fail("--group-by needs --list without --list-format or --details.");
const partial = Boolean(
  only ||
    skip ||
    filters.length ||
    args.query ||
    args.limit ||
    args["parking-only"] ||
    startAt ||
    args["only-failed"] ||
    shard ||
    order !== "set" ||
    args.resume,
);
const RUN_ONLY = [
  "csv",
  "junit",
  "evaluation",
  "trace-dir",
  "annotations",
  "breakdown",
  "slowest",
  "repeat",
  "max-failures",
  "min-pass",
  "wall-limit",
  "max-cost",
  "dry-run",
  "resume",
];
if (args.list && RUN_ONLY.some((name) => args[name] !== undefined))
  fail("--list only lists drives. Drop driver, check and output options.");
if (
  args.list &&
  (args.agent ||
    args.brain ||
    args.record ||
    args.json ||
    args["browser-replay"] ||
    args["comparison-json"] ||
    args.summary ||
    args.checkpoint ||
    args.baseline ||
    args.reserve ||
    (args.check && args.check !== "0"))
)
  fail("--list only lists drives. Drop driver, check and output options.");

if (args.details && !args.list) fail("--details requires --list.");
if (
  args["list-format"] !== undefined &&
  (!args.list || !["json", "markdown", "ids", "csv", "count"].includes(args["list-format"]))
)
  fail("--list-format needs --list and json, markdown, ids, csv or count.");
if (args.details && ["ids", "csv", "count"].includes(args["list-format"]))
  fail("--details needs JSON or Markdown output.");
if (args["tape-info"]) {
  if (!args.replay || Object.keys(args).some((key) => !["replay", "tape-info", "tape-drives"].includes(key)))
    fail("--tape-info uses only --replay and --tape-drives.");
  try {
    const { parseArenaTape, tapeCounts } = await import("./arena_tape.mjs");
    const tape = parseArenaTape(readRecordingJson(args.replay));
    console.log(
      JSON.stringify({
        driver: tape.header.driver,
        planned: tape.header.arena.ids.length,
        remaining_ids: tape.header.arena.ids.filter((id) => !Object.hasOwn(tape.results, id)),
        track: tape.header.arena.track ?? "guarded",
        ...tapeCounts(tape),
        ...(args["tape-drives"] ? { per_drive: tapeDriveRows(tape) } : {}),
      }),
    );
    process.exit(0);
  } catch (error) {
    fail(`Cannot inspect ${args.replay}: ${error.message}`);
  }
}
if (args.record && args.replay) fail("Use --record or --replay, not both.");
if (args.agent && (args.brain || args.replay)) fail("--agent selects a local driver. Drop --brain and --replay.");
// --reserve 0.5: start no further drive once less than this many dollars of the server's budget
// (JEV_FSD_BUDGET_USD) are left, so a run that would outspend it stops between drives instead of
// spoiling the drive under way with budget fallbacks. With --record, the finished drives are kept.
const reserve = args.reserve === undefined ? null : Number(args.reserve);
if (reserve !== null && (!args.record || !Number.isFinite(reserve) || reserve <= 0))
  fail("--reserve needs --record and a positive number of dollars.");
const checkSubmission = args.check === "submission";
if (args.check === "baseline" && !args.baseline) fail("--check baseline requires --baseline.");
const checkReplay = args.check === "replay" || checkSubmission;
if (checkReplay && (!args.replay || args.reserve !== undefined))
  fail(`--check ${args.check} requires --replay without a budget reserve.`);
if (checkSubmission && (partial || args["browser-replay"] || args["comparison-json"]))
  fail("--check submission verifies the entire recording without replay exports.");
if (args["browser-replay"] && (!args.replay || only?.length !== 1))
  fail("--browser-replay needs --replay and exactly one drive selected with --only.");
const { lstatSync, statSync } = await import("node:fs");
const browserOutput = args["browser-replay"];
const comparisonOutput = args["comparison-json"];
if (comparisonOutput && !args.replay) fail("--comparison-json requires --replay.");
if (comparisonOutput && lstatSync(comparisonOutput, { throwIfNoEntry: false }))
  fail("--comparison-json must name a new file.");
if (args.agent && !statSync(args.agent, { throwIfNoEntry: false })?.isFile())
  fail(`--agent must name a readable module file: ${args.agent}`);
let replayJson = null;
if (args.replay) {
  try {
    replayJson = readRecordingJson(args.replay);
  } catch (error) {
    fail(`Cannot read the recording ${args.replay}: ${error.message}`);
  }
  if (typeof replayJson?.header?.driver !== "string" || !replayJson.header.arena)
    fail(`${args.replay} is not an arena recording.`);
  const given = ["brain", "set", "track"].filter((name) => args[name] !== undefined);
  if (given.length)
    fail(`The recording sets the driver and drives: drop ${given.map((name) => `--${name}`).join(", ")}.`);
  args.brain = replayJson.header.driver;
  if (replayJson.header.arena.track) args.track = replayJson.header.arena.track;
}
const track = String(args.track || "guarded");
if (!["guarded", "open"].includes(track)) fail(`Unknown track "${track}": use guarded or open.`);

if (comparisonOutput && track !== "guarded") fail("--comparison-json requires a guarded recording.");

async function connect() {
  const { base, token } = await benchPage(args.port ?? process.env.PORT ?? "8331").catch((error) =>
    fail(error.message),
  );
  // Drive metadata is safe to load first. Attach the session token only to the local API requests.
  globalThis.document = { querySelector: () => null };
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (path, opts) => {
    if (!String(path).startsWith("/")) return nativeFetch(path, { ...opts, redirect: "error" });
    const headers = new Headers(opts?.headers);
    headers.set("X-Jev-Token", token);
    return nativeFetch(base + path, { ...opts, headers, redirect: "error" });
  };
}

const { api } = await import("../static/js/common.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { challengeCity, challengeNeighbourhood, challengeProvince } = await import("../static/js/lab/practice.js");
const { searchMatches } = await import("../static/js/lab/results-filters.js");
const fieldOf = (drive, name) => (name === "region" ? challengeProvince(drive) : drive[name]);
const { agentDefinitions, registerAgent } = await import("../static/js/brain/registry.js");
const rec = await import("../static/js/brain/recording.js");
const { checkedLocalDefinition, LOCAL_RECORDING_FORMAT, LocalRecording } = await import("./local_recording.mjs");
const { ARENA_SETS, arenaReportDrive, parseArenaTape } = await import("./arena_tape.mjs");
let parsedTape;
if (replayJson) {
  try {
    parsedTape = parseArenaTape(replayJson);
  } catch (error) {
    fail(`Cannot replay ${args.replay}: ${error.message}`);
  }
}
const localTape = replayJson?.format === LOCAL_RECORDING_FORMAT || Boolean(args.agent && args.record);
if (localTape && (browserOutput || comparisonOutput)) fail("Replay exports currently require a model recording.");
const { activeSuite, arenaSuiteVersion, authoredDrive, definitionFor, submissionSuiteMatches } = await import(
  "./canonical_suite.mjs"
);
const { driverScores, driveScores } = await import("../static/js/bench/scores.js");
const capture = args["browser-replay"] ? (await import("./browser_replay.mjs")).captureBrowserReplay() : null;
const print = (text) => new Promise((resolve) => process.stdout.write(text, resolve));

// The modes that answer from the tree alone: what can be run, and what this checkout would run it with.
if (args.sets) {
  await print(`${JSON.stringify({ sets: setsOverview(ARENA_SETS) })}\n`);
  process.exit(0);
}
if (args.about) {
  const { EVALUATION_ENGINE_VERSION } = await import("../static/js/lab/evaluation.js");
  const { HISTORY_ENGINE_VERSION } = await import("../static/js/lab/history.js");
  await print(
    `${JSON.stringify({
      evaluation_engine: EVALUATION_ENGINE_VERSION,
      arena_history_engine: HISTORY_ENGINE_VERSION,
      active_suite: activeSuite.version,
      runtime: `node ${process.version}`,
      sets: setsOverview(ARENA_SETS),
    })}\n`,
  );
  process.exit(0);
}
if (args.explain !== undefined) {
  const every = [...ARENA_SETS.all, ...ARENA_SETS.compound];
  const drive = every.find((candidate) => candidate.id === args.explain);
  if (!drive)
    fail(
      unknownDriveMessage(
        [args.explain],
        every.map((candidate) => candidate.id),
        "any set",
      ),
    );
  const city = challengeCity(drive),
    area = challengeNeighbourhood(drive);
  await print(
    `${explainDrive(drive, { region: challengeProvince(drive), place: area && area !== city ? `${city}, ${area}` : city })}\n`,
  );
  process.exit(0);
}

let brain = String(args.brain || "rules");
const set = replayJson ? replayJson.header.arena.set : String(args.set || "challenges");
if (!Object.hasOwn(ARENA_SETS, set)) fail(`Unknown set "${set}": use ${Object.keys(ARENA_SETS).join(", ")}.`);
let drives = ARENA_SETS[set];
if (replayJson) {
  // (a recorded drive whose challenge is gone or renamed fails the replay rather than being skipped;
  // the recorded results, not the planned ids, so a recording stopped part way still replays)
  const gone = Object.keys(replayJson.results || {}).filter((id) => !drives.some((c) => c.id === id));
  if (gone.length) fail(`The recording has drives no longer in ${set}: ${gone.join(", ")}.`);
  drives = drives.filter((c) => c.id in replayJson.results);
}
// (a local agent is loaded first, so its id is the driver a saved report must match)
if (args.agent) {
  await connect();
  try {
    const { default: definition } = await import(pathToFileURL(args.agent).href);
    registerAgent(checkedLocalDefinition(definition));
    brain = definition.id;
  } catch (error) {
    fail(`Cannot load agent ${args.agent}: ${error.message}`);
  }
}
// (the failed drives of a saved report by this driver on this set and track, as --only)
if (args["only-failed"]) {
  try {
    only = rerunSelection(args["only-failed"], "arena", (report) => arenaConditions(report, { set, track, brain }));
  } catch (error) {
    fail(error.message);
  }
  if (!only.length) {
    console.error(`--only-failed: every drive in ${args["only-failed"]} passed; nothing to rerun.`);
    process.exit(0);
  }
  console.error(`--only-failed: rerunning ${only.join(", ")}`);
}
// (a checkpoint's finished drives are kept, and the run goes on from the drive it names)
let carried = [],
  remaining = null;
if (args.resume) {
  try {
    ({ next: startAt, remaining, carried } = resumeState(readJson(args.resume), { brain, set, track }));
  } catch (error) {
    fail(error.message);
  }
  console.error(`--resume: keeping ${carried.length} finished drives, starting at ${startAt}`);
}
const unknown = [...(only || []), ...(skip || []), ...(startAt ? [startAt] : [])].filter(
  (id) => !drives.some((c) => c.id === id),
);
if (unknown.length)
  fail(
    unknownDriveMessage(
      unknown,
      drives.map((c) => c.id),
      set,
    ),
  );
const excluded = only?.filter((id) => skip?.includes(id)) ?? [];
if (excluded.length) fail(`Drive IDs cannot be both selected and skipped: ${excluded.join(", ")}.`);
for (const [name, values] of filters) {
  const available = [...new Set(drives.map((drive) => fieldOf(drive, name)).filter(Boolean))].sort();
  const unknown = values.filter((value) => !available.includes(value));
  if (unknown.length)
    fail(`Unknown --${name} value ${unknown.join(", ")} in ${set}. Available: ${available.join(", ")}.`);
}
if (startAt) drives = drives.slice(drives.findIndex((drive) => drive.id === startAt));
drives = drives
  .filter(
    (drive) =>
      (!only || only.includes(drive.id)) &&
      !skip?.includes(drive.id) &&
      (!args["parking-only"] || drive.park) &&
      (!args.query ||
        searchMatches(args.query, [
          drive.id,
          drive.title,
          drive.map,
          challengeCity(drive),
          challengeNeighbourhood(drive),
          challengeProvince(drive),
          drive.hazard,
        ])) &&
      filters.every(([name, values]) => values.includes(fieldOf(drive, name))),
  )
  .slice(0, limit);
// (a resumed run never drives a drive its checkpoint finished, or one its selection left out)
if (carried.length) drives = drives.filter((drive) => !carried.some((done) => done.challenge === drive.id));
if (remaining) drives = drives.filter((drive) => remaining.includes(drive.id));
if (shard) drives = shardSelection(drives, shard);
drives = orderDrives(drives, order);
if (expected !== undefined && drives.length !== expected)
  fail(`Expected ${expected} selected drives, found ${drives.length}.`);
if (args.list && args["group-by"]) {
  const by = args["group-by"];
  await print(
    `${JSON.stringify({
      set,
      by,
      drives: drives.length,
      groups: groupCounts(drives, (drive) => fieldOf(drive, by)).map(([value, count]) => ({ value, count })),
    })}\n`,
  );
  process.exit(0);
}
if (args.list && args["list-format"] === "count") {
  await print(`${drives.length}\n`);
  process.exit(0);
}
if (args.list && args["list-format"] === "csv") {
  await print(
    listCsv(
      drives.map((drive) => ({
        id: drive.id,
        title: drive.title,
        map: drive.map,
        region: challengeProvince(drive),
        weather: drive.weather,
        hazard: drive.hazard,
        difficulty: drive.difficulty,
        park: Boolean(drive.park),
      })),
    ),
  );
  process.exit(0);
}
if (args.list && args["list-format"] === "ids") {
  await new Promise((resolve) => process.stdout.write(drives.map((drive) => `${drive.id}\n`).join(""), resolve));
  process.exit(0);
}
if (args.list && args["list-format"] === "markdown") {
  const { markdownTable } = await import("../static/js/bench/report.js");
  const headers = ["Drive", "Title", "Map", "Region", "Weather", "Hazard", "Difficulty", "Parks"];
  if (args.details) headers.push("Seed", "Time", "Version", "Limit s");
  const rows = drives.map((drive) => [
    drive.id,
    drive.title,
    drive.map,
    challengeProvince(drive),
    drive.weather,
    drive.hazard,
    drive.difficulty,
    drive.park ? "yes" : "no",
    ...(args.details ? [drive.seed, drive.time, drive.version, drive.limit_s ?? 180] : []),
  ]);
  await new Promise((resolve) =>
    process.stdout.write(markdownTable(headers, rows, { numeric: ["Seed", "Version", "Limit s"] }), resolve),
  );
  process.exit(0);
}
if (args.list) {
  await new Promise((resolve) =>
    process.stdout.write(
      `${JSON.stringify({
        set,
        drives: drives.map((drive) => {
          const { id, title, map, weather, hazard, difficulty, park } = drive;
          return {
            id,
            title,
            map,
            region: challengeProvince(drive),
            weather,
            hazard,
            difficulty,
            park: Boolean(park),
            ...(args.details
              ? { seed: drive.seed, time: drive.time, version: drive.version, limit_s: drive.limit_s ?? 180 }
              : {}),
          };
        }),
      })}\n`,
      resolve,
    ),
  );
  process.exit(0);
}
if (!drives.length) fail(replayJson ? "The recording has no matching drives." : "The selection leaves no drives.");
if (!args.agent) await connect();
if (/^(?:decision|llm):/.test(brain) && !replayJson) {
  const status = await api("/api/status");
  (await import("../static/js/brain/decision.js")).registerDecisionAgents(status.decision);
  (await import("../static/js/brain/llm.js")).registerLlmAgents(status.llm);
}
const selectedAgent = agentDefinitions().find((definition) => definition.id === brain);
if (!replayJson && !selectedAgent)
  fail(
    `Unknown brain "${brain}": use one of ${agentDefinitions()
      .map((d) => d.id)
      .join(", ")}.`,
  );
if (!replayJson && selectedAgent?.available === false)
  fail(`Driver "${brain}" is unavailable${selectedAgent.note ? `: ${selectedAgent.note}` : "."}`);
if (reserve !== null && localTape) fail("--reserve applies to model recordings.");
if ((args.record || args.replay) && !localTape && !rec.driverKind(brain))
  fail(`--record and --replay need a model or custom driver, not "${brain}".`);

// (read before driving: a saved --json report by this driver on this track, compared drive by drive)
let baseline = null;
if (args.baseline) {
  const { readJson } = await import("./cli_tools.mjs");
  try {
    baseline = readJson(args.baseline);
  } catch (error) {
    fail(error.message);
  }
  if (!Array.isArray(baseline?.results) || baseline.results.some((drive) => typeof drive?.challenge !== "string"))
    fail(`${args.baseline} is not a saved arena report.`);
  if (baseline.summary?.brain !== brain || (baseline.summary?.track ?? "guarded") !== track)
    fail(
      `${args.baseline} was driven by ${baseline.summary?.brain ?? "an unknown driver"} on the ${baseline.summary?.track ?? "guarded"} track, not ${brain} on the ${track} track.`,
    );
}

const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");

// The challenge maps, with every layer, as the app loads them.
const maps = {};
for (const id of new Set(drives.map((c) => c.map)))
  try {
    maps[id] = new MapData(await api(`/api/map?bbox=${encodeURIComponent(id)}`));
  } catch (error) {
    fail(`Cannot load Arena map ${id}: ${error.message}`);
  }
const shas = Object.fromEntries(Object.entries(maps).map(([id, map]) => [id, rec.mapFingerprint(map)]));

let recording = null;
const suite = { kind: "arena", set, drives: Object.fromEntries(drives.map((c) => [c.id, authoredDrive(c)])) };
const manifestModule =
  checkSubmission || (!replayJson && (args.record || (!args.agent && args.json)))
    ? await import("./run_manifest.mjs")
    : null;
let manifest = null;
if (replayJson) {
  recording = parsedTape;
  const changed = Object.keys(shas).filter((id) => recording.header.maps?.[id] !== shas[id]);
  if (changed.length)
    fail(`The map data of ${changed.join(", ")} has changed since this recording was made (a rebuilt pack or layer).`);
  if (checkSubmission) {
    const { verifySubmissionManifest } = await import("./submission_bundle.mjs");
    try {
      verifySubmissionManifest(
        recording,
        manifestModule.runManifest({
          driver: brain,
          model: recording.header.model,
          track,
          suite,
          maps,
          fingerprints: shas,
          local: localTape,
        }),
        drives.map((drive) => drive.id),
      );
    } catch (error) {
      fail(error.message);
    }
  }
} else if (manifestModule) {
  const definition = agentDefinitions().find((d) => d.id === brain);
  const endpoint = definition?.llm || definition?.decision;
  const model = localTape ? null : brain === "jev" ? (await api("/api/status")).decision?.jev?.model : endpoint?.model;
  manifest = manifestModule.runManifest({
    driver: brain,
    model,
    track,
    suite,
    maps,
    fingerprints: shas,
    local: localTape,
  });
  if (args.record) {
    const context = {
      arena: { set, ids: drives.map((c) => c.id), ...(track === "open" ? { track } : {}) },
      maps: shas,
      manifest,
      suite_version: CUSTOM_SUITE,
      suite_target: activeSuite.version,
    };
    recording = localTape
      ? new LocalRecording({ header: { driver: brain, model: null, engine: manifest.engine, ...context } })
      : new rec.ModelRecording({
          header: rec.recordingHeader({ driver: brain, brain: { endpoint }, model, ...context }),
        });
  }
}

// (--dry-run: the selection, the driver, the maps and any recording have all been checked by here)
if (args["dry-run"]) {
  await print(
    `${JSON.stringify({
      dry_run: true,
      brain,
      set,
      track,
      drives: drives.map((drive) => drive.id),
      maps: shas,
      attempts: drives.length * repeat,
      ...(carried.length ? { resumed: carried.length } : {}),
    })}\n`,
  );
  process.exit(0);
}
if (args["trace-dir"]) {
  const { mkdirSync } = await import("node:fs");
  try {
    mkdirSync(args["trace-dir"], { recursive: true });
  } catch (error) {
    fail(`Cannot create --trace-dir ${args["trace-dir"]}: ${error.message}`);
  }
}
// (Ctrl-C stops the run and writes the reports for the drives already finished: at once when the
// driver is waiting on a model, otherwise before the next drive; a second Ctrl-C quits at once)
const interrupt = new AbortController();
process.once("SIGINT", () => {
  interrupt.abort();
  console.error("Interrupted: stopping and writing the reports. Press Ctrl-C again to quit at once.");
});

const trimmed = (result) =>
  Object.fromEntries(Object.entries(rec.comparableResult(result)).filter(([k]) => !BULKY.includes(k)));
// Comparison inputs are display measurements. Their availability does not determine replay fidelity.
const resultSha = ({ comparison_score_inputs: _comparison, ...result }) =>
  rec.hashText(rec.canonicalJson(rec.comparableResult(result)));
const results = [],
  drifted = [],
  unstable = [],
  comparisons = {};
let budgetStop = null;
// (wall time, for the --progress estimate only)
const drivingSince = Date.now();
for (const [index, challenge] of drives.entries()) {
  // (a turn of the event loop, so a Ctrl-C that arrived during a drive that never waited is heard)
  await new Promise((resolve) => setImmediate(resolve));
  // (too many failures, the wall-time limit, the cost cap or Ctrl-C: the report keeps the drives so far)
  const reason = interrupt.signal.aborted
    ? `interrupted before ${challenge.id}`
    : stopReason(results, challenge.id, {
        maxFailures,
        wallLimit,
        maxCost,
        elapsedS: (Date.now() - drivingSince) / 1000,
      });
  if (reason) {
    budgetStop = reason;
    console.error(budgetStop);
    break;
  }
  if (reserve !== null) {
    const { budget_usd: budget, spent_usd: spent } = (await api("/api/status")).spend || {};
    // A zero budget disables the spend limit. Refuse to start a reserved run without a limit.
    if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent) || spent < 0)
      fail("--reserve needs a finite server spend limit.");
    const remaining = budget - spent;
    if (remaining < reserve) {
      budgetStop = `stopped before ${challenge.id}: $${remaining.toFixed(2)} of the budget left`;
      console.error(budgetStop);
      break;
    }
  }
  if (args.progress)
    console.error(
      `[${index + 1}/${drives.length}] Starting ${challenge.id} on ${challenge.map} · ${progressText(index, drives.length, Date.now() - drivingSince)}${index ? ` · ${results.filter((result) => result.pass).length} passed` : ""}`,
    );
  const tape = recording ? recording.tape(challenge.id, args.record ? "record" : "replay") : null;
  const recorded = replayJson?.results[challenge.id];
  const measureInputs = replayJson
    ? (checkSubmission && recorded.comparison_score_inputs) || (comparisonOutput && !recorded.comparison_score_inputs)
    : args.json || args.record;
  let scoreInputs;
  const r = await evaluateChallenge(maps[challenge.map], challenge, {
    brain,
    tape,
    track,
    signal: interrupt.signal,
    onStep: capture?.onStep,
    onScoreInputs: measureInputs
      ? (inputs) => {
          scoreInputs = inputs;
        }
      : null,
  });
  // (a drive cut short by Ctrl-C has no verdict: it is left out of every report and recording)
  if (interrupt.signal.aborted && r.stopped) {
    budgetStop = `interrupted during ${challenge.id}`;
    console.error(budgetStop);
    break;
  }
  if ((!recorded || checkSubmission) && scoreInputs) r.comparison_score_inputs = scoreInputs;
  if (args["trace-dir"])
    writeJsonArtifact(`${args["trace-dir"]}/${challenge.id}.json`, `${JSON.stringify(r, null, 1)}\n`);
  // (saved after every drive, so a run stopped part way keeps the drives it finished)
  results.push(r);
  if (args.record) {
    recording.results[challenge.id] = { ...trimmed(r), result_sha: resultSha(r) };
    manifest.cost_usd = manifestModule.runCost(Object.values(recording.results));
    setRecordingSuiteVersion(recording, partial ? CUSTOM_SUITE : arenaSuiteVersion({ ...suite, maps: shas }, results));
    writeJsonArtifact(args.record, recording.serialize(), MAX_RECORDING_BYTES);
  }
  if (replayJson) {
    const actualSha = resultSha(r);
    r.model_recording.same_result = recorded.result_sha === actualSha;
    if (r.model_recording.same_result === false) {
      for (const line of replayResultDiffs(recorded, r, rec, actualSha)) {
        console.error(`  drift ${challenge.id} ${line}`);
      }
    }
    if (
      checkSubmission &&
      rec.canonicalJson(recorded) !==
        rec.canonicalJson({ ...trimmed(r), result_sha: actualSha, suite_version: recording.header.suite_version })
    )
      fail(`The recorded results for ${challenge.id} differ from the replay.`);
    if (!r.model_recording.exact) {
      const { calls, served, missing, drift } = tape.stats;
      const remaining = Object.values(tape.remainingAnswers()).reduce((sum, count) => sum + count, 0);
      console.error(
        `  tape ${challenge.id}: calls=${calls} served=${served} missing=${missing} cancellation_drift=${drift} unused=${remaining}`,
      );
    }
    if (!r.model_recording.same_result || !r.model_recording.exact) drifted.push(challenge.id);
    else if (recorded.comparison_score_inputs) r.comparison_score_inputs = recorded.comparison_score_inputs;
    else if (scoreInputs) comparisons[challenge.id] = { result_sha: recorded.result_sha, score_inputs: scoreInputs };
    if (capture) {
      if (drifted.length) fail(`Cannot export ${challenge.id}: the replay differs from the recorded drive.`);
      const text = `${JSON.stringify(capture.finish(challenge, args.replay, recording, r))}\n`;
      writeJsonArtifact(browserOutput, text);
    }
  }
  if (args.checkpoint) {
    // (an explicitly partial report of the drives finished so far, so a stopped run keeps them;
    // resume with --start-at and the next drive's ID)
    const done = results.filter((result) => !result.stopped);
    writeJsonArtifact(
      args.checkpoint,
      JSON.stringify(
        {
          suite_version: CUSTOM_SUITE,
          stopped: "intermediate checkpoint",
          summary: {
            brain,
            set,
            ...(track === "open" ? { track } : {}),
            drives: carried.length + results.length,
            passed: [...carried, ...done].filter((result) => result.pass).length,
            planned: carried.length + drives.length,
            next: drives[index + 1]?.id ?? null,
            remaining: drives.slice(index + 1).map((drive) => drive.id),
            engine: `node ${process.version}`,
          },
          results: [...carried, ...results.map(arenaReportDrive)],
        },
        null,
        1,
      ),
    );
  }
  const shares =
    r.model_share !== undefined ? ` model=${r.model_share} local=${r.local_share} fallback=${r.fallback_share}` : "";
  say(
    `${challenge.id} ${r.pass ? "PASS" : "FAIL"} arrived=${r.arrived} t=${r.time_s} decisions=${r.decisions}${shares}${r.flagged_choices ? ` flagged=${r.flagged_choices}` : ""} cost=${r.cost_usd ?? 0}` +
      `${r.pass ? "" : ` failures=${(r.failures || []).join(",")}`}${r.simulation_error ? ` error=${JSON.stringify(r.simulation_error)}` : ""}` +
      `${r.model_recording ? ` rec=${JSON.stringify(r.model_recording)}` : ""} score=${driveScores(r).score}`,
  );
  // (--repeat: the same drive again; a repeat whose result differs is nondeterminism, and fails the run)
  for (let again = 2; again <= repeat && !r.stopped; again++) {
    const twin = await evaluateChallenge(maps[challenge.map], challenge, { brain, track, signal: interrupt.signal });
    if (twin.stopped) break;
    if (resultSha(twin) === resultSha(r)) continue;
    unstable.push(challenge.id);
    const lines = replayResultDiffs(r, twin, rec);
    for (const line of lines.length ? lines : ["differs in the decision trace, events or report"])
      console.error(`  repeat ${challenge.id} run ${again}: ${line}`);
    break;
  }
  // (--fail-fast: the report keeps the drives so far and says why it stopped, as a budget stop does)
  if (args["fail-fast"] && !r.pass && index < drives.length - 1) {
    budgetStop = `stopped after ${challenge.id} failed (--fail-fast)`;
    console.error(budgetStop);
    break;
  }
}
// (progress, pace, comfort, margin and time lost, computed for display only: bench/scores.js)
say(`scores ${JSON.stringify(driverScores(results.filter((r) => !r.stopped)))}`);
const passed = [...carried, ...results].filter((r) => r.pass).length;
const cost = [...carried, ...results].reduce((sum, r) => sum + (r.cost_usd || 0), 0);
const summary = {
  brain,
  set,
  ...(track === "open"
    ? { track, flagged_choices: [...carried, ...results].reduce((sum, r) => sum + (r.flagged_choices || 0), 0) }
    : {}),
  drives: carried.length + results.length,
  passed,
  cost_usd: Math.round(cost * 1e6) / 1e6,
  engine: `node ${process.version}`,
  ...(carried.length ? { resumed: carried.length } : {}),
  ...(repeat > 1 ? { repeat, unstable } : {}),
};
if (unstable.length)
  console.error(`${unstable.length} of ${results.length} drives differed when repeated: ${unstable.join(", ")}`);
const failedMinimum = minPass !== null && passed < minPass;
if (failedMinimum) console.error(`${passed} drives passed: --min-pass needs ${minPass}.`);
const failureText = args.breakdown ? failureLine(results) : "";
if (args.breakdown) console.error(`failures: ${failureText || "none"}`);
if (slowest)
  for (const drive of slowestDrives(results, slowest))
    console.error(
      `slowest: ${drive.challenge} ${drive.wall_s} s wall (${drive.sim_s} s simulated${drive.rate ? `, ${drive.rate}× real time` : ""})`,
    );
if (manifest) manifest.cost_usd = summary.cost_usd;
const replayManifest = replayJson && recording.header.manifest;
const exactReplay =
  !partial &&
  !budgetStop &&
  drifted.length === 0 &&
  replayJson &&
  results.length === Object.keys(recording.results).length;
if (checkSubmission) {
  if (replayManifest.cost_usd !== summary.cost_usd) fail("The manifest cost differs from the replay.");
  const version = arenaSuiteVersion({ ...suite, maps: shas }, results, definitionFor(recording.header));
  if (!submissionSuiteMatches(recording.header.suite_version, version))
    fail("The recording declares a different suite version.");
}
if (checkReplay && replayManifest?.engine === summary.engine && exactReplay) manifest = replayManifest;
const suite_version = replayJson
  ? replaySuiteVersion(recording.header, exactReplay)
  : (args.agent && !args.record) || partial || budgetStop
    ? CUSTOM_SUITE
    : arenaSuiteVersion({ ...suite, maps: shas }, results);
if (manifest && !replayJson) manifest.suite_version = suite_version;
for (const result of results) result.suite_version = suite_version;
if (args.json)
  writeJsonArtifact(
    args.json,
    JSON.stringify(
      {
        suite_version,
        ...(manifest ? { manifest } : {}),
        ...(budgetStop ? { stopped: budgetStop } : {}),
        summary,
        results: [...carried, ...results.map(arenaReportDrive)],
      },
      null,
      1,
    ),
  );
// (reports for other tools; each covers the drives this run drove)
try {
  if (args.csv)
    writeArtifact(
      args.csv,
      driveCsv(results, (r) => driveScores(r).score),
    );
  if (args.junit) writeArtifact(args.junit, junitXml({ name: `arena.${set}.${brain}.${track}`, results, drifted }));
  if (args.evaluation) {
    if (!results.length) console.error("--evaluation: no drive finished, so nothing was written.");
    else {
      const { validateEvaluation } = await import("../static/js/lab/history.js");
      const exported = evaluationExport(results, {
        planned: drives.map((drive) => drive.id),
        status: budgetStop ? "stopped" : undefined,
      });
      validateEvaluation(exported);
      writeJsonArtifact(args.evaluation, `${JSON.stringify(exported)}\n`);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
if (args.annotations)
  for (const line of annotationLines(results, drifted, `Arena ${set} (${brain})`)) console.log(line);
if (comparisonOutput) {
  try {
    writeNewJson(comparisonOutput, comparisons, 1);
  } catch (error) {
    if (error.code === "EEXIST") fail("--comparison-json must name a new file.");
    throw error;
  }
}
if (args.record && results.length) say(`recorded ${results.length} drives to ${args.record}`);
if (replayJson)
  say(
    drifted.length
      ? `replay: ${drifted.join(", ")} did not play out as recorded`
      : `replay: all ${results.length} drives played out as recorded`,
  );
// Each drive against the baseline's, on the fields the baseline saved (its suite label and the
// display-only comparison measurements aside).
let baselineNote = null;
let baselineDiffers = false;
if (baseline) {
  const saved = new Map(baseline.results.map((drive) => [drive.challenge, drive]));
  const moved = [];
  for (const r of results) {
    if (!saved.has(r.challenge)) {
      moved.push(r.challenge);
      console.error(`  baseline ${r.challenge} new`);
      continue;
    }
    const keys = Object.keys(saved.get(r.challenge)).filter(
      (key) => !["suite_version", "comparison_score_inputs"].includes(key),
    );
    const pick = (drive) => Object.fromEntries(keys.map((key) => [key, drive[key] ?? null]));
    const differences = jsonDifferences(pick(saved.get(r.challenge)), pick(r), rec.canonicalJson, { limit: 12 });
    if (!differences.length) continue;
    moved.push(r.challenge);
    console.error(`  baseline ${r.challenge} changed`);
    for (const line of differences) console.error(`    ${line}`);
  }
  // A baseline drive this run left out: every one in a full run, the selected ones in a partial run.
  const driven = new Set(results.map((r) => r.challenge));
  const selectedIds = new Set(drives.map((drive) => drive.id));
  const missing = [...saved.keys()].filter((id) => !driven.has(id) && (!partial || selectedIds.has(id)));
  for (const id of missing) console.error(`  baseline ${id} missing`);
  baselineDiffers = moved.length + missing.length > 0;
  baselineNote = `Baseline ${args.baseline.split(/[\\/]/).pop()}: ${results.length - moved.length} of ${results.length} drives identical${moved.length ? ` (${moved.join(", ")} differ)` : ""}${missing.length ? `; ${missing.length} baseline drives not driven (${missing.join(", ")})` : ""}`;
  console.error(baselineNote);
}
// (a resumed run's check covers the drives its checkpoint finished too)
const failed =
  args.check && !["0", "baseline"].includes(args.check) && !checkReplay
    ? [...new Set([...[...carried, ...results].filter((r) => !r.pass).map((r) => r.challenge), ...drifted])]
    : [];
if (failed.length)
  console.error(
    `${failed.length} of ${carried.length + results.length} drives failed${drifted.length ? " or did not replay as recorded" : ""}: ${failed.join(", ")}`,
  );
const failedReplay = checkReplay && drifted.length > 0;
if (args.summary) {
  const { appendSummary, runSummaryMarkdown } = await import("./run_summary.mjs");
  try {
    appendSummary(
      args.summary,
      runSummaryMarkdown({
        title: `${replayJson ? "Arena replay" : "Arena"}: ${brain}`,
        conditions: [
          set,
          `${track} track`,
          ...filters.map(([name, values]) => `${name} ${values.join(", ")}`),
          ...(args.query ? [`search ${args.query}`] : []),
          ...(args["parking-only"] ? ["parking drives"] : []),
          ...(args["only-failed"] ? [`failed drives of ${args["only-failed"].split(/[\\/]/).pop()}`] : []),
          ...(partial ? ["partial selection"] : []),
        ],
        results,
        kind: "drive",
        idOf: (result) => result.challenge,
        drifted,
        stopped: budgetStop,
        suiteVersion: suite_version,
        notes: [
          ...(track === "open" ? [`${summary.flagged_choices} flagged choices on the open track`] : []),
          ...(baselineNote ? [baselineNote] : []),
          ...(failureText ? [`Failures: ${failureText}`] : []),
          ...(carried.length ? [`Resumed from a checkpoint with ${carried.length} finished drives`] : []),
          ...(repeat > 1
            ? [
                unstable.length
                  ? `Repeated ${repeat} times: ${unstable.join(", ")} differed`
                  : `Repeated ${repeat} times: every drive came out the same`,
              ]
            : []),
        ],
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
process.stdout.write(`${JSON.stringify({ ...summary, suite_version })}\n`, () =>
  process.exit(
    failed.length ||
      failedReplay ||
      (args.check === "baseline" && baselineDiffers) ||
      budgetStop ||
      failedMinimum ||
      unstable.length ||
      process.exitCode
      ? 1
      : 0,
  ),
);
