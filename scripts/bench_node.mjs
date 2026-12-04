// Run the production bench suite under Node against a running local server: the same suite builder,
// runner and metrics as /bench, without a browser. Results are for V8; compare them only with other
// V8 runs (see docs/rules-baseline.md).
// PORT=8331 uv run server.py, then:
// node --experimental-default-type=module scripts/bench_node.mjs --map calgary --count 2
// Options: --map (a preset id or W,S,E,N), --count, --seed, --npcs, --brain, --weather, --port,
// --features (bare, the default, with every opt-in feature off; or city, the free drive's: bench/runner.js),
// --track open (the open track: road-rule checks flag manoeuvres instead of removing them, brain/tracks.js),
// --park 1, --hour 23.5 (both presets), --without geese,ice (city), --cover 0 (city pairwise row),
// --diagnostics 1 (incident positions and actors), --only s1-1,s1-2 (run just these scenarios), --json out.json (write the full results) and --check 1
// (exit with status 1 if any route fails, as CI does).
// --prompt-audit out.json with --record or --replay reports request sizes without storing prompts.
// --trace out.json samples one tuned Rules drive; --trace-from reuses a capture's scenario.
// --reserve 0.5 stops a recording between drives when the server's remaining budget is less than $0.50.
// --heldout 1 runs the map's held-out routes (bench/heldout.js; never debug against them,
// docs/rules-baseline.md) instead of --seed/--count, and reports them as a held-out suite.
// Each drive's line ends with its score, and a `scores` line before the summary gives the driver's
// progress, pace, comfort, margin and time lost (bench/scores.js); neither is saved in the results.
// Model recordings (static/js/brain/recording.js, docs/agents.md; a name ending .gz is gzipped): --record out.json keeps every answer a
// model driver (--brain jev, decision:<name> or llm:<name>) gets, keyed by its request, with each drive's
// result; --replay rec.json drives again from those answers with no model call and no key, taking the
// driver, map and suite from the recording, and reports whether each drive played out as recorded
// (--check 1 also checks verdicts; --check replay checks replay fidelity alone).
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROUTE_ORDERS,
  routeCoverage,
  routeRanges,
  failureStop,
  routeSelectionSummary,
  SELECTION_OPTIONS,
  selectBenchRoutes,
  simulationSpeed,
} from "./bench_selection.mjs";
import { WEATHER } from "../static/js/sim/weather.js";
import { progressText } from "../static/js/bench/progress.js";
import { rerunSelection } from "./rerun_selection.mjs";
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

const OPTIONS = [
  "map",
  "count",
  "seed",
  "npcs",
  "brain",
  "weather",
  "features",
  "port",
  "only",
  "match",
  "order",
  "json",
  "check",
  "min-score",
  "park",
  "hour",
  "without",
  "cover",
  "diagnostics",
  "prompt-audit",
  "trace",
  "trace-from",
  "reserve",
  "record",
  "replay",
  "heldout",
  "track",
  "skip",
  "start-at",
  "limit",
  "checkpoint",
  "summary",
  "baseline",
  "only-failed",
  "list-format",
  "jobs",
  "max-failures",
  "max-minutes",
  ...SELECTION_OPTIONS,
];

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/bench_node.mjs [options]",
  "  --map <id|W,S,E,N>        map preset id or bbox (default: kitsilano)",
  "  --count <N>               number of routes (default: 12)",
  "  --seed <N>                suite seed (default: 1)",
  "  --npcs <N>                traffic car count (default: 40)",
  "  --brain <id>              driver id: rules, cautious, jev, decision:<name>, llm:<name>",
  "  --weather <name>          dry, fog, rain, snow (default: dry)",
  "  --features <bare|city>    feature preset (default: bare)",
  "  --track <guarded|open>    rule enforcement track (default: guarded)",
  "  --park <0|1>              enable destination parking",
  "  --hour <0..24>            simulated hour of day",
  "  --without <a,b>           disable city features",
  "  --cover <N>               city pairwise covering row index",
  "  --heldout <0|1>           run the map's held-out routes",
  "  --diagnostics <0|1>       include incident diagnostics",
  "  --only <id,id>            run only selected scenarios",
  "  --match <glob,glob>       select scenario IDs matching any glob pattern",
  "  --order <suite|longest|shortest>  route order before --limit (default: suite)",
  "  --port <port>             local server port (default: PORT or 8331)",
  "  --json <path[.gz]>        write full JSON report, compressed with a .gz suffix",
  "  --check <0|1|replay|baseline>  exit 1 on failure, replay drift, or a difference from --baseline",
  "  --min-score <N>           exit 1 if the run's mean display score is below N (0 to 100)",
  "  --score-breakdown         print score distribution, costliest habits and per-route weakest parts",
  "  --baseline <path|newest>  compare each route with a saved run under the same conditions",
  "  --record <path[.gz]>      record model answers",
  "  --replay <path[.gz]>      replay from a model recording",
  "  --reserve <usd>           stop recording when remaining budget falls below USD",
  "  --prompt-audit <path>     write prompt-size audit alongside --record/--replay",
  "  --trace <path[.gz]>       capture a single tuned Rules trace",
  "  --trace-from <path[.gz]>  reuse a trace's scenario",
  "  --skip <id,id>            exclude selected scenario IDs",
  "  --only-failed <path>      rerun only the routes a saved run under the same conditions failed",
  "  --fail-fast               stop after the first failed route (the report is marked stopped)",
  "  --max-failures <N>        stop after N failed routes (the report is marked stopped)",
  "  --max-minutes <N>         start no new route after N minutes of driving (the report is marked stopped)",
  "  --jobs <N>                drive up to N routes at once, each in its own process (default: 1)",
  "  --start-at <id>           start from this scenario, inclusive",
  "  --limit <N>              drive at most N selected scenarios",
  "  --min-length / --max-length <m>  select routes by length in metres",
  "  --min-signals / --max-signals <N>  select routes by signal count",
  "  --min-stops / --max-stops <N>      select routes by stop sign count",
  "  --min-lefts / --max-lefts <N>      select routes by left turns",
  "  --min-rights / --max-rights <N>    select routes by right turns",
  "  --checkpoint <path[.gz]>   save an explicitly partial report after each completed drive",
  "  --summary <path>          append a Markdown summary of the run (for example, GITHUB_STEP_SUMMARY)",
  "  --coverage                include generated, selected, completed and failed route coverage",
  "  --require-count           fail if suite generation returns fewer routes than requested",
  "  --progress-finish         emit route verdicts and suite planning progress to stderr",
  "  --list                   print the selected route IDs and tags without driving",
  "  --list-format <json|markdown|csv>  print --list as JSON (default), Markdown table or CSV",
  "  --quiet                  emit only the final JSON to stdout",
  "  --progress               report route starts to stderr",
  "  --help, -h                show this help",
].join("\n");

function replayResultDiffs(recorded, actual, recordingModule, maxDiffs = 12) {
  return jsonDifferences(
    recordingModule.comparableResult(recorded),
    recordingModule.comparableResult(actual),
    recordingModule.canonicalJson,
    { limit: maxDiffs },
  );
}

process.on("uncaughtException", (error) => {
  console.error(`Benchmark error: ${error.message}`);
  process.exitCode = 1;
  process.stderr.write("", () => process.exit(1));
});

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
    "coverage",
    "require-count",
    "progress-finish",
    "fail-fast",
    "score-breakdown",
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
const integer = (name, fallback, min) => wholeNumber(name, args[name], fallback, { min });
// Every file this run may write (checked against its inputs, a baseline included).
const outputFiles = () => ({
  record: args.record,
  json: args.json,
  "prompt-audit": args["prompt-audit"],
  trace: args.trace,
  checkpoint: args.checkpoint,
  summary: args.summary,
});
let only, match, order, skip, limit, ranges, jobs, minScore, maxFailures, maxMinutes;
try {
  checkMode(args.check, ["0", "1", "replay", "baseline"]);
  only = commaList("only", args.only);
  match = commaList("match", args.match);
  order = args.order ?? "suite";
  if (!ROUTE_ORDERS.includes(order)) fail(`Unknown --order "${order}": use ${ROUTE_ORDERS.join(", ")}.`);
  if (only && match) fail("Choose either --only or --match.");
  skip = commaList("skip", args.skip);
  ranges = routeRanges(args);
  minScore = null;
  if (args["min-score"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["min-score"]) || Number(args["min-score"]) > 100)
      fail("--min-score needs a number from 0 to 100.");
    minScore = Number(args["min-score"]);
  }
  if (args["start-at"] !== undefined) {
    args["start-at"] = args["start-at"].trim();
    if (!args["start-at"]) fail("--start-at needs a scenario ID.");
  }
  if (only && skip && only.some((id) => skip.includes(id))) fail("--only and --skip overlap.");
  if (args.heldout === "1" && !args.replay && (args.seed !== undefined || args.count !== undefined))
    fail("--heldout sets the seeds and routes: drop --seed and --count.");
  if (args.brain !== undefined && !args.brain.trim()) fail("--brain needs a driver ID.");
  if (args.hour !== undefined && (!/^\d+(?:\.\d+)?$/.test(args.hour) || Number(args.hour) >= 24))
    fail("--hour must be a number from 0 inclusive to 24 exclusive.");
  if (args.without !== undefined) args.without = commaList("without", args.without).join(",");
  if (args.reserve !== undefined && !/^\d+(?:\.\d+)?$/.test(args.reserve))
    fail("--reserve needs a positive decimal dollar amount.");
  limit = integer("limit", Number.MAX_SAFE_INTEGER, 1);
  jobs = integer("jobs", 1, 1);
  // (--fail-fast is a limit of one failure)
  maxFailures = args["fail-fast"] ? 1 : integer("max-failures", Number.MAX_SAFE_INTEGER, 1);
  if (
    args["max-minutes"] !== undefined &&
    !(/^\d+(?:\.\d+)?$/.test(args["max-minutes"]) && Number(args["max-minutes"]) > 0)
  )
    fail("--max-minutes needs a number of minutes above 0.");
  maxMinutes = Number(args["max-minutes"] ?? Number.MAX_SAFE_INTEGER);
  for (const name of ["count", "seed", "npcs", "cover"])
    if (args[name] !== undefined) integer(name, 0, name === "count" ? 1 : 0);
  for (const name of ["park", "diagnostics", "heldout"])
    if (args[name] !== undefined && !["0", "1"].includes(args[name])) fail(`--${name} must be 0 or 1.`);
  checkFiles(
    {
      replay: args.replay,
      "trace-from": args["trace-from"],
      // (a named baseline is an input: no output may overwrite it; `newest` is checked once found)
      baseline: args.baseline === "newest" ? undefined : args.baseline,
      "only-failed": args["only-failed"],
    },
    outputFiles(),
  );
  // (checked again once the modules load; an unknown name fails here without needing a server)
  if (args.weather !== undefined && !Object.hasOwn(WEATHER, args.weather))
    fail(`Unknown weather "${args.weather}": use one of ${Object.keys(WEATHER).join(", ")}.`);
  if (args.features !== undefined && !["bare", "city"].includes(args.features))
    fail(`Unknown features "${args.features}": use one of bare, city.`);
  if (args.track !== undefined && !["guarded", "open"].includes(args.track))
    fail(`Unknown track "${args.track}": use guarded or open.`);
} catch (error) {
  fail(error.message);
}
if (
  args.list &&
  (args.record ||
    args.summary ||
    args.baseline ||
    args.trace ||
    args.json ||
    args.checkpoint ||
    args["prompt-audit"] ||
    args.reserve ||
    (args.check && args.check !== "0"))
)
  fail("--list only plans the suite. Drop drive and output options.");

if (args.record && args.replay) fail("Use --record or --replay, not both.");
if (args["list-format"] !== undefined && (!args.list || !["json", "markdown", "csv"].includes(args["list-format"])))
  fail("--list-format needs --list and json or markdown or csv.");
if (args.list && (args["min-score"] !== undefined || args["score-breakdown"]))
  fail("--list only plans the suite. Drop --min-score and --score-breakdown.");
if (args["only-failed"] && (only || match || args.replay || args.trace || args["trace-from"]))
  fail("--only-failed selects the routes itself: drop --only, --match, --replay and --trace.");
// (held-out routes are never rerun to debug them: docs/rules-baseline.md)
if (args["only-failed"] && args.heldout === "1") fail("--only-failed cannot rerun held-out routes.");
if (args["fail-fast"] && (args.trace || args.list))
  fail("--fail-fast needs a suite to drive: drop --trace and --list.");
if (args["fail-fast"] && args["max-failures"]) fail("Choose either --fail-fast or --max-failures.");
if ((args["max-failures"] || args["max-minutes"]) && (args.trace || args.list))
  fail("--max-failures and --max-minutes need a suite to drive: drop --trace and --list.");
if (args["trace-from"] && !args.trace) fail("--trace-from needs --trace.");
// (--jobs drives each route in a fresh bench_node process with --only; a recording, trace, checkpoint,
// budget reserve or --fail-fast follows one drive after another, so those keep to one process)
const serialOnly = [
  "record",
  "replay",
  "trace",
  "checkpoint",
  "reserve",
  "prompt-audit",
  "fail-fast",
  "max-failures",
  "max-minutes",
];
const serialGiven = serialOnly.filter((name) => args[name] !== undefined).map((name) => `--${name}`);
if (jobs > 1 && !args.list && serialGiven.length)
  fail(`--jobs drives routes in separate processes: drop it or ${serialGiven.join(", ")}.`);
if (args["trace-from"] && args["require-count"]) fail("--require-count requires suite generation.");
if (args.trace && args.checkpoint) fail("--checkpoint is unavailable with --trace.");
if (
  args.trace &&
  ((args.brain || "rules") !== "rules" || args.heldout === "1" || args.record || args.replay || args.json)
)
  fail("--trace needs a tuned Rules drive and writes its own JSON. Drop --record, --replay and --json.");
const reserve = args.reserve === undefined ? null : Number(args.reserve);
if (reserve !== null && (!args.record || !Number.isFinite(reserve) || reserve <= 0))
  fail("--reserve needs --record and a positive number of dollars.");
const auditPath = args["prompt-audit"];
const audit = auditPath ? await import("./prompt_audit.mjs") : null;
if (audit) {
  if (!args.record && !args.replay) fail("--prompt-audit needs --record or --replay.");
  audit.checkAuditPath(auditPath, [args.record, args.replay, args.json], fail);
}
if (args.check === "replay" && !args.replay) fail("--check replay requires --replay.");
if (args.check === "baseline" && !args.baseline) fail("--check baseline requires --baseline.");
if (args.baseline && (args.trace || args.replay))
  fail("--baseline compares a fresh drive: drop --trace and --replay (a replay checks itself).");
// A replay takes its driver, map and suite from the recording.
const SUITE_OPTIONS = [
  "map",
  "count",
  "seed",
  "npcs",
  "brain",
  "weather",
  "features",
  "park",
  "hour",
  "without",
  "cover",
  "heldout",
  "track",
];
// (read here, checked once the modules load: they need the page's token first)
let replayJson = null;
if (args.replay) {
  // (a recording may be gzipped: name it .json.gz)
  try {
    replayJson = readJson(args.replay);
  } catch (error) {
    fail(`Cannot read the recording ${args.replay}: ${error.message}`);
  }
  if (typeof replayJson?.header?.driver !== "string") fail(`${args.replay} is not a model recording.`);
  if (!replayJson.header.bench || typeof replayJson.header.bench !== "object" || Array.isArray(replayJson.header.bench))
    fail(`${args.replay} is not a benchmark recording.`);
  if (args["require-count"]) fail("--require-count requires suite generation.");
  if (replayJson.header.bench.mode && replayJson.header.bench.mode !== "lockstep")
    fail("Benchmark recordings require the lockstep clock.");
  const given = SUITE_OPTIONS.filter((name) => args[name] !== undefined);
  if (given.length)
    fail(`The recording sets the driver and suite: drop ${given.map((name) => `--${name}`).join(", ")}.`);
  const b = replayJson.header.bench;
  Object.assign(args, {
    map: b.map,
    count: String(b.count),
    seed: String(b.seed),
    npcs: String(b.npcs),
    brain: replayJson.header.driver,
    weather: b.weather,
    features: b.features || "bare",
    ...(b.park ? { park: "1" } : {}),
    ...(b.hour !== undefined ? { hour: String(b.hour) } : {}),
    ...(b.without?.length ? { without: b.without.join(",") } : {}),
    ...(b.cover !== undefined ? { cover: String(b.cover) } : {}),
    ...(b.heldout ? { heldout: "1" } : {}),
    ...(b.track ? { track: b.track } : {}),
  });
}
const port = String(args.port ?? process.env.PORT ?? "8331");
const { base, token } = await benchPage(port).catch((error) => fail(error.message));
globalThis.document = { querySelector: (sel) => (sel.includes("jev-csrf") ? { content: token } : null) };
const nativeFetch = globalThis.fetch;
globalThis.fetch = (path, opts) =>
  nativeFetch(String(path).startsWith("/") ? base + path : path, { ...opts, redirect: "error" });

const { api } = await import("../static/js/common.js");
const { MapData } = await import("../static/js/map/mapdata.js");
const { buildSuite } = await import("../static/js/bench/scenarios.js");
const { runScenario, suiteOptions, FEATURE_PRESETS, benchmarkConfig } = await import("../static/js/bench/runner.js");
const { aggregate } = await import("../static/js/bench/metrics.js");
const { driveScores, driverScores } = await import("../static/js/bench/scores.js");
const { HELDOUT_SEEDS, heldoutPlan, buildHeldoutSuite, isHeldoutRun } = await import("../static/js/bench/heldout.js");
// (held-out routes are driven as they are and read in aggregate, whichever option asked for them)
if (isHeldoutRun({ config: { heldout: args.heldout === "1", seed: Number(args.seed) } })) {
  const given = ["match", "order", "score-breakdown", "max-failures", "max-minutes"].filter(
    (name) => args[name] !== undefined && args[name] !== "suite",
  );
  if (given.length) fail(`Held-out routes take no ${given.map((name) => `--${name}`).join(", ")}.`);
}
const { agentDefinitions } = await import("../static/js/brain/registry.js");
const recordingModule = await import("../static/js/brain/recording.js");
const { activeSuite, benchSuiteVersion } = await import("./canonical_suite.mjs");
const manifestModule = await import("./run_manifest.mjs");
let replaying = null;
if (replayJson)
  try {
    replaying = recordingModule.ModelRecording.parse(replayJson);
  } catch (error) {
    fail(`Cannot replay ${args.replay}: ${error.message}`);
  }

// The server falls back to its default map for a name or box it does not recognise, so check
// that the map it returned is the one asked for.
const maps = (await api("/api/maps")).maps;
// (a recording made on /bench names its map by the pack's cache key: replay it by its box)
const replayBbox = replayJson?.header?.bench?.bbox;
const preset = String(
  !maps.some((m) => m.id === args.map) && replayBbox ? replayBbox.join(",") : args.map || "kitsilano",
);
const known = maps.find((m) => m.id === preset);
const wanted = known ? known.bbox : preset.split(",").map((v) => (v.trim() ? Number(v) : NaN));
if (wanted.length !== 4 || wanted.some((v) => !Number.isFinite(v)))
  fail(`Unknown map "${preset}": use a preset id or W,S,E,N.`);
if (wanted[0] >= wanted[2] || wanted[1] >= wanted[3] || wanted.some((v, i) => Math.abs(v) > (i % 2 ? 90 : 180)))
  fail(`Invalid map bounds "${preset}": use ordered W,S,E,N coordinates within the world.`);
// The world and autopilot also fall back silently (to dry weather, to the previous driver), so an
// unknown weather or driver would run something else under the name asked for.
// (model endpoints configured on the server join the drivers, as on /bench)
let status = null;
if (/^(?:decision|llm):/.test(String(args.brain)) && !replaying) {
  status = await api("/api/status");
  (await import("../static/js/brain/decision.js")).registerDecisionAgents(status.decision);
  (await import("../static/js/brain/llm.js")).registerLlmAgents(status.llm);
}
const brains = agentDefinitions().map((d) => d.id);
if (!replaying && !brains.includes(String(args.brain || "rules")))
  fail(`Unknown brain "${args.brain}": use one of ${brains.join(", ")}.`);
if (!FEATURE_PRESETS.includes(String(args.features || "bare")))
  fail(`Unknown features "${args.features}": use one of ${FEATURE_PRESETS.join(", ")}.`);
if (!Object.hasOwn(WEATHER, String(args.weather || "dry")))
  fail(`Unknown weather "${args.weather}": use one of ${Object.keys(WEATHER).join(", ")}.`);
let options;
try {
  options = benchmarkConfig({
    features: args.features || "bare",
    park: args.park === "1",
    ...(args.hour !== undefined ? { hour: Number(args.hour) } : {}),
    without: args.without || [],
    ...(args.cover !== undefined ? { cover: integer("cover", 0, 0) } : {}),
    ...(args.track !== undefined ? { track: String(args.track) } : {}),
  });
} catch (error) {
  fail(error.message);
}
const heldout = args.heldout === "1";
// (a held-out run records its seeds; `seed` and `count` are the first seed and the number of routes)
const plan = heldout ? heldoutPlan(preset) : null;
const map = new MapData(await api(`/api/map?bbox=${encodeURIComponent(preset)}`));
if (
  map.routingBbox.length !== 4 ||
  map.routingBbox.some((v, i) => !Number.isFinite(v) || Math.abs(v - wanted[i]) > 1e-6)
)
  fail(`The server loaded ${map.routingBbox.join(",")} instead of "${preset}".`);
const config = {
  brain: String(args.brain || "rules"),
  count: plan ? plan.seeds.length * plan.count : integer("count", 12, 1),
  seed: plan ? plan.seeds[0] : integer("seed", 1, 0),
  npcs: integer("npcs", 40, 0),
  mode: "lockstep",
  weather: String(args.weather || "dry"),
  ...options,
  ...(plan ? { heldout: true, seeds: plan.seeds } : {}),
  map: preset,
  bbox: map.routingBbox,
  pack: map.pack.pack_version,
  engine: args.trace && process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
};
if (args.trace && HELDOUT_SEEDS.includes(config.seed)) fail("--trace cannot use a held-out seed.");
// (the failed routes of a saved run under these conditions, as --only: the IDs name the same routes)
if (args["only-failed"]) {
  const { conditionDifferences } = await import("./bench_baseline.mjs");
  try {
    only = rerunSelection(args["only-failed"], "bench", (report) => {
      if (report.config?.heldout) throw new Error("--only-failed cannot rerun held-out routes.");
      // (when and where it ran aside: the page's start time and labels, the engine's version)
      const provenance = ["engine", "started_at", "completed", "stopped", "map_label"];
      return report.config
        ? conditionDifferences(report.config, config).filter((key) => !provenance.includes(key))
        : ["config"];
    });
  } catch (error) {
    fail(error.message);
  }
  if (!only.length) {
    console.error(`--only-failed: every route in ${args["only-failed"]} passed; nothing to rerun.`);
    process.exit(0);
  }
  console.error(`--only-failed: rerunning ${only.join(", ")}`);
}
// (found before driving, so a missing or mismatched baseline costs nothing)
let baseline = null;
if (args.baseline) {
  const { findBaseline, nearestBaseline, readBaseline, RUNS } = await import("./bench_baseline.mjs");
  try {
    baseline = args.baseline === "newest" ? findBaseline(config) : readBaseline(args.baseline, config);
  } catch (error) {
    fail(error.message);
  }
  // (with nothing to compare, only --check baseline fails: a report-only comparison skips itself; the
  // message names the nearest committed run and what differs, so the fix is plain)
  const near = !baseline && args.baseline === "newest" ? nearestBaseline(config) : null;
  const nearNote = near ? ` The nearest, ${near.path.split(/[\\/]/).pop()}, differs in ${near.differ.join(", ")}.` : "";
  if (!baseline && args.check === "baseline")
    fail(`No complete saved run in ${RUNS} matches these conditions.${nearNote}`);
  if (baseline && args.baseline === "newest") {
    try {
      checkFiles({ baseline: baseline.path }, outputFiles());
    } catch (error) {
      fail(error.message);
    }
  }
  if (baseline) console.error(`baseline: ${baseline.path} (${baseline.run.config.engine ?? "unknown engine"})`);
  else console.error(`baseline: no complete saved run in ${RUNS} matches these conditions; not comparing.${nearNote}`);
}
const features = config.features || "bare";
const driver = config.brain;
// (a model driver's calls share one rate limit and budget, so its drives stay one at a time)
if (jobs > 1 && recordingModule.driverKind(driver))
  fail(`--jobs drives offline drivers only, not the model driver "${driver}".`);
if (args.record && !recordingModule.driverKind(driver))
  fail(`--record needs a model driver (jev, decision:<name> or llm:<name>), not "${driver}".`);
let recording = replaying;
if (replaying)
  try {
    recordingModule.checkMap(replaying, map);
  } catch (error) {
    fail(error.message);
  }
// (a replay drives the recorded scenarios, so a router changed since cannot move them)
const mapSha = recordingModule.mapFingerprint(map);
const traceModule = args.trace ? await import("./bench_trace.mjs") : null;
const routing = {
  ...suiteOptions(features, options),
  ...(args["progress-finish"]
    ? {
        onRoute: ({ id, ready, count, attempt }) =>
          console.error(`[plan ${ready}/${count}] Found ${id} after ${attempt} attempts`),
      }
    : {}),
};
let suite;
if (args["trace-from"]) {
  try {
    suite = [traceModule.readTraceScenario(args["trace-from"], args.trace, config, mapSha)];
  } catch (error) {
    fail(error.message);
  }
} else {
  suite =
    replaying?.suite() ||
    (heldout
      ? await buildHeldoutSuite(map, preset, routing)
      : await buildSuite(map, { count: config.count, seed: config.seed, ...routing }));
}
if (!suite.length) fail(`No routable scenarios on "${preset}".`);
if (args["require-count"] && suite.length !== config.count)
  fail(`Expected ${config.count} scenarios on "${preset}"; generated ${suite.length}.`);
if (args["progress-finish"] && !replaying && !args["trace-from"] && suite.length < config.count)
  console.error(`Generated ${suite.length} of ${config.count} requested scenarios on "${preset}".`);
const partial = Boolean(only || match || order !== "suite" || skip || args["start-at"] || args.limit || ranges.length);
let selected;
try {
  selected = selectBenchRoutes(suite, { only, match, order, skip, limit, startAt: args["start-at"], ranges });
} catch (error) {
  fail(error.message);
}
if (args.list && args["list-format"] === "markdown") {
  const { markdownTable } = await import("../static/js/bench/report.js");
  const headers = ["Route", "Length m", "Signals", "Stops", "Lefts", "Rights"];
  const rows = selected.map(({ id, tags }) => [id, tags.length_m, tags.signals, tags.stops, tags.lefts, tags.rights]);
  const totals = routeSelectionSummary(selected);
  const footer = `\n${totals.routes} routes · ${totals.total_km} km total (mean ${totals.mean_length_m ?? "—"} m) · ${totals.signals} signals · ${totals.stops} stops · ${totals.lefts} lefts · ${totals.rights} rights\n`;
  await new Promise((resolve) =>
    process.stdout.write(`${markdownTable(headers, rows, { numeric: headers.slice(1) })}${footer}`, resolve),
  );
  process.exit(0);
}
if (args.list && args["list-format"] === "csv") {
  const lines = [
    "id,length_m,signals,stops,lefts,rights",
    ...selected.map(
      ({ id, tags }) => `${id},${tags.length_m},${tags.signals},${tags.stops},${tags.lefts},${tags.rights}`,
    ),
  ];
  await new Promise((resolve) => process.stdout.write(`${lines.join("\n")}\n`, resolve));
  process.exit(0);
}
if (args.list) {
  await new Promise((resolve) =>
    process.stdout.write(
      `${JSON.stringify({
        config,
        scenarios: selected.map(({ id, tags }) => ({ id, tags })),
        ...(args.coverage
          ? { coverage: routeCoverage(suite, selected, []), route_summary: routeSelectionSummary(selected) }
          : {}),
      })}\n`,
      resolve,
    ),
  );
  process.exit(0);
}
if (args.trace && selected.length !== 1) fail("--trace needs exactly one scenario; select it with --only.");
const suiteMetadata = {
  kind: "bench",
  config,
  // (in suite order, whatever order --order drives them in)
  ids: suite.filter((sc) => selected.includes(sc)).map((sc) => sc.id),
  generated_ids: suite.map((sc) => sc.id),
  route_sha: manifestModule.benchRouteFingerprint(suite),
  ...(partial ? { only: true } : {}),
};
const trace = traceModule?.captureTrace(config, mapSha, selected[0]);
let manifest = null;
if (!replaying && (args.json || args.record)) {
  const definition = agentDefinitions().find((d) => d.id === driver);
  const endpoint = definition?.llm || definition?.decision;
  const model = driver === "jev" ? (status || (await api("/api/status"))).decision?.jev?.model : endpoint?.model;
  manifest = manifestModule.runManifest({
    driver,
    model,
    track: config.track || "guarded",
    suite: suiteMetadata,
    maps: { [preset]: map },
    fingerprints: { [preset]: mapSha },
  });
  if (args.record)
    recording = new recordingModule.ModelRecording({
      header: recordingModule.recordingHeader({
        driver,
        brain: { endpoint },
        model,
        map: preset,
        map_sha: manifest.maps[preset].fingerprint,
        seed: config.seed,
        preset: features,
        weather: config.weather,
        bench: config,
        manifest,
        suite_version: CUSTOM_SUITE,
        suite_target: activeSuite.version,
      }),
    });
}
const results = [],
  drifted = [];
const promptSizes = {};
let budgetStop = null;
const completedVersion = () =>
  !partial && !budgetStop && !trace ? benchSuiteVersion({ ...suiteMetadata, map_sha: mapSha }, results) : CUSTOM_SUITE;
// (wall time, for the --progress estimate only)
const drivingSince = Date.now();
const routeLine = (r) => {
  const hits = r.events
    .filter((e) => e.type === "collision")
    .map((e) => `${e.with}:${e.kind}@${e.t}`)
    .join(" ");
  return `${r.id} ${r.pass ? "PASS" : "FAIL"} arrived=${r.arrived} t=${r.time_s} coll=${r.collisions}/${r.at_fault} off=${r.off_road_s} dl=${r.deadlocks} safety=${r.safety_brakes} lc=${r.lane_changes ?? "-"} ${hits}${r.pass ? "" : ` failures=${r.failures.join(",")}`}${r.simulation_error ? ` error=${JSON.stringify(r.simulation_error)}` : ""}${r.model_recording ? ` model=${JSON.stringify(r.model_recording)}` : ""} score=${driveScores(r).score}`;
};
// --jobs: each route in a fresh bench_node process under the same conditions with --only, up to `jobs`
// at a time, longest route first (or in --order's order) so the processes finish together. Each drive starts from a fresh
// world either way, so a route's result is the one a single run gives; they come back in suite order.
async function driveInProcesses(routes) {
  const directory = await mkdtemp(join(tmpdir(), "jev-bench-jobs-"));
  const shared = [...SUITE_OPTIONS, "diagnostics"]
    .filter((name) => args[name] !== undefined)
    .map((name) => `--${name}=${args[name]}`);
  const queue = routes.map((sc, index) => ({ sc, index }));
  if (!args.order) queue.sort((a, b) => (b.sc.tags?.length_m ?? 0) - (a.sc.tags?.length_m ?? 0) || a.index - b.index);
  const driven = new Array(routes.length);
  let started = 0,
    finished = 0,
    error = null;
  const drive = async ({ sc, index }) => {
    const path = join(directory, `${index}.json`);
    const command = [
      ...process.execArgv,
      fileURLToPath(import.meta.url),
      ...shared,
      `--port=${port}`,
      `--only=${sc.id}`,
      `--json=${path}`,
      "--quiet",
    ];
    if (args.progress)
      console.error(
        `[${++started}/${routes.length}] Starting ${sc.id} · ${progressText(finished, routes.length, Date.now() - drivingSince)}`,
      );
    const stderr = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, command, { stdio: ["ignore", "ignore", "pipe"] });
      let tail = "";
      child.stderr.on("data", (chunk) => {
        tail = (tail + chunk).slice(-4000);
      });
      child.on("error", reject);
      child.on("close", (code, signal) =>
        code === 0 ? resolve(tail) : reject(new Error(`${sc.id}: bench_node exited ${signal ?? code}. ${tail.trim()}`)),
      );
    });
    const report = JSON.parse(await readFile(path, "utf8"));
    if (report.results?.length !== 1 || report.results[0].id !== sc.id)
      throw new Error(`${sc.id}: its process reported ${report.results?.length ?? 0} drives. ${stderr.trim()}`);
    // (a process that loaded another map, such as the real pack after this run fell back to the synthetic grid)
    if (report.manifest?.maps?.[preset]?.fingerprint !== mapSha)
      throw new Error(`${sc.id}: its process drove a different map from this run's. ${stderr.trim()}`);
    driven[index] = report.results[0];
    finished++;
    if (args["progress-finish"])
      console.error(
        `[${finished}/${routes.length}] Finished ${sc.id} (${driven[index].pass ? "pass" : "fail"} in ${driven[index].time_s}s)`,
      );
  };
  // (after a failure no new drive starts; the ones under way finish before the error is reported)
  const worker = async () => {
    while (!error && queue.length)
      await drive(queue.shift()).catch((e) => {
        error ??= e;
      });
  };
  try {
    await Promise.all(Array.from({ length: Math.min(jobs, routes.length) }, worker));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  if (error) throw error;
  return driven;
}
const parallel = jobs > 1 && selected.length > 1;
if (parallel) {
  let driven;
  try {
    driven = await driveInProcesses(selected);
  } catch (error) {
    fail(`--jobs: ${error.message}`);
  }
  for (const r of driven) {
    results.push(r);
    say(routeLine(r));
  }
}
// (written beside the destination and renamed over it, so a run killed while saving keeps the last save)
for (const [index, sc] of (parallel ? [] : selected).entries()) {
  if (reserve !== null) {
    const { budget_usd: budget, spent_usd: spent } = (await api("/api/status")).spend || {};
    // A zero budget disables the spend limit. Refuse to start a reserved run without a limit.
    if (!Number.isFinite(budget) || budget <= 0 || !Number.isFinite(spent) || spent < 0)
      fail("--reserve needs a finite server spend limit.");
    const remaining = budget - spent;
    if (remaining < reserve) {
      budgetStop = `stopped before ${sc.id}: $${remaining.toFixed(2)} of the budget left`;
      console.error(budgetStop);
      break;
    }
  }
  if (Date.now() - drivingSince >= maxMinutes * 60_000) {
    budgetStop = `stopped before ${sc.id}: ${maxMinutes} minutes of driving were up (--max-minutes)`;
    console.error(budgetStop);
    break;
  }
  if (args.progress)
    console.error(
      `[${index + 1}/${selected.length}] Starting ${sc.id} · ${progressText(index, selected.length, Date.now() - drivingSince)}`,
    );
  const prompt = audit?.promptAudit();
  const tape = recording
    ? recording.tape(sc.id, args.record ? "record" : "replay", { onRequest: prompt?.observe })
    : null;
  const r = await runScenario(map, sc, {
    brain: config.brain,
    npcs: config.npcs,
    mode: config.mode,
    weather: config.weather,
    ...options,
    diagnostics: args.diagnostics === "1",
    tape,
    onStep: trace?.sample,
  });
  if (trace) {
    if (r.simulation_error) fail(`Cannot capture a complete trace: ${r.simulation_error}`);
    trace.write(args.trace, r);
  }
  // (saved after every drive, so a run stopped part way keeps the drives it finished)
  results.push(r);
  if (args.record) {
    recording.keepResult(sc.id, r, sc);
    manifest.cost_usd = manifestModule.runCost(Object.values(recording.results));
    setRecordingSuiteVersion(recording, completedVersion());
    writeArtifact(args.record, recording.serialize(), { gzip: args.record.endsWith(".gz") });
  }
  // (a replay matches when every call was answered from the recording and the drive's result is the
  // recorded one, timings aside)
  if (replaying) {
    const recorded = replaying.results[sc.id];
    r.model_recording.same_result = recorded ? recordingModule.sameResult(r, recorded) : null;
    // (a drive the recording has no result for cannot be checked: drift too)
    if (r.model_recording.same_result !== true || !r.model_recording.exact) drifted.push(r.id);
    if (r.model_recording.same_result === false) {
      for (const line of replayResultDiffs(recorded, r, recordingModule)) {
        console.error(`  drift ${r.id} ${line}`);
      }
    }
  }
  if (prompt) {
    audit.checkAuditPath(auditPath, [args.record, args.replay, args.json], fail);
    promptSizes[sc.id] = prompt.result();
    writeArtifact(auditPath, `${JSON.stringify(promptSizes, null, 2)}\n`);
  }
  if (args.checkpoint) {
    checkFiles(
      { replay: args.replay },
      { checkpoint: args.checkpoint, record: args.record, json: args.json, audit: auditPath },
    );
    const checkpoint = {
      suite_version: CUSTOM_SUITE,
      config: { ...config, stopped: true, completed: results.length },
      stopped: "intermediate checkpoint",
      summary: aggregate(results),
      coverage: routeCoverage(suite, selected, results),
      results: results.map((result) => ({ ...result, suite_version: CUSTOM_SUITE })),
    };
    writeArtifact(args.checkpoint, `${JSON.stringify(checkpoint, null, 1)}\n`, {
      gzip: args.checkpoint.endsWith(".gz"),
    });
  }
  if (args["progress-finish"])
    console.error(`[${index + 1}/${selected.length}] Finished ${r.id} (${r.pass ? "pass" : "fail"} in ${r.time_s}s)`);
  say(routeLine(r));
  // (the report keeps the drives so far and says why it stopped, as a budget stop does)
  const failed = failureStop(results, selected.length, { maxFailures, failFast: Boolean(args["fail-fast"]) });
  if (failed) {
    budgetStop = failed;
    console.error(budgetStop);
    break;
  }
}
// (--order sets the order of driving; the report keeps the suite's)
const place = new Map(suite.map((sc, index) => [sc.id, index]));
results.sort((a, b) => place.get(a.id) - place.get(b.id));
const drivenS = results.reduce((total, r) => total + r.time_s, 0);
const wallS = (Date.now() - drivingSince) / 1000;
const speed = simulationSpeed(drivenS, wallS);
if (speed) say(speed);
const summary = aggregate(results);
const coverage = args.coverage ? { coverage: routeCoverage(suite, selected, results) } : {};
const replayProvenance = replaying?.header.manifest;
const replayDate = replaying?.header.recorded_at;
const replayManifest =
  replaying &&
  !partial &&
  !drifted.length &&
  results.length === Object.keys(replaying.results).length &&
  replayProvenance?.source_dirty === false &&
  replayProvenance.engine === config.engine &&
  replayProvenance.engine_version === process.versions.v8 &&
  replayProvenance.cost_usd === summary.cost_usd &&
  replayProvenance.suite?.kind === "bench" &&
  recordingModule.canonicalJson(replayProvenance.suite.config) === recordingModule.canonicalJson(config) &&
  recordingModule.canonicalJson(replayProvenance.suite.ids) === recordingModule.canonicalJson(suiteMetadata.ids) &&
  Number.isFinite(Date.parse(replayDate))
    ? replayProvenance
    : null;
const suite_version = replaying ? replaySuiteVersion(replaying.header, replayManifest !== null) : completedVersion();
for (const result of results) result.suite_version = suite_version;
// (computed for display only: bench/scores.js)
const finalScores = driverScores(results);
say(`${heldout ? "held-out " : ""}scores ${JSON.stringify(finalScores)}`);
if (args["score-breakdown"]) {
  const { partMeans, scoreDistribution, scoreLossText, weakestPartText } = await import(
    "../static/js/bench/score-display.js"
  );
  const dist = scoreDistribution(results);
  const habits = partMeans(results);
  say(`score distribution: ${dist.text}`);
  if (habits.length) say(`driving habits: ${habits.map((h) => `${h.label} ${Math.round(h.mean * 100)}%`).join(", ")}`);
  for (const r of results) {
    const weak = weakestPartText(r);
    say(`  ${r.id}: ${scoreLossText(r)}${weak ? ` (weakest ${weak})` : ""}`);
  }
}
const failedMinScore = minScore !== null && (finalScores.score === null || finalScores.score < minScore);
if (failedMinScore)
  console.error(`mean display score ${finalScores.score ?? "unmeasured"} is below --min-score ${minScore}`);
if (heldout)
  say(
    `held-out suite (seeds ${config.seeds.join(", ")}): ${results.filter((r) => r.pass).length}/${results.length} passed; report apart from the tuned suites and never debug against it (docs/rules-baseline.md)`,
  );
if (args.json) {
  audit?.checkAuditPath(auditPath, [args.record, args.replay, args.json], fail);
  const saved = {
    suite_version,
    config,
    summary,
    ...coverage,
    results,
    ...(budgetStop ? { stopped: budgetStop } : {}),
  };
  if (manifest) {
    manifest.suite_version = suite_version;
    manifest.cost_usd = summary.cost_usd;
  }
  const reportManifest = manifest || replayManifest;
  if (reportManifest) {
    const savedAt = replayManifest ? new Date(replayDate).toISOString() : new Date().toISOString();
    const name = manifestModule.benchRunName(savedAt, driver);
    Object.assign(saved, { name, saved_at: savedAt, manifest: reportManifest });
  }
  writeArtifact(args.json, JSON.stringify(saved, null, 1), { gzip: args.json.endsWith(".gz") });
}
if (args.record && results.length) say(`recorded ${results.length} drives to ${args.record}`);
// The runner's MessageChannel would keep Node alive; exit once the summary has been written out.
if (replaying)
  say(
    drifted.length
      ? `replay: ${drifted.join(", ")} did not play out as recorded`
      : `replay: all ${results.length} drives played out as recorded`,
  );
const failed =
  args.check && !["0", "replay", "baseline"].includes(args.check)
    ? [...new Set([...results.filter((r) => !r.pass).map((r) => r.id), ...drifted])]
    : [];
if (failed.length)
  console.error(
    `${failed.length} of ${results.length} routes failed${drifted.length ? " or did not replay as recorded" : ""}: ${failed.join(", ")}`,
  );
const failedReplay = args.check === "replay" && drifted.length > 0;
let baselineDiffers = false;
let baselineNote = null;
if (baseline) {
  const { baselineComparison } = await import("./bench_baseline.mjs");
  const comparison = baselineComparison(baseline, results, {
    comparable: recordingModule.comparableResult,
    canonicalJson: recordingModule.canonicalJson,
    expected: partial ? selected.map((scenario) => scenario.id) : null,
  });
  for (const route of comparison.routes.filter((route) => route.status !== "same")) {
    console.error(`  baseline ${route.id} ${route.status}`);
    for (const line of route.differences ?? []) console.error(`    ${line}`);
  }
  const changed = comparison.routes.filter((route) => route.status !== "same").map((route) => route.id);
  baselineNote =
    `Baseline ${comparison.baseline}: ${comparison.same} of ${results.length} routes identical` +
    `${comparison.changed ? `, ${comparison.changed} changed` : ""}${comparison.new ? `, ${comparison.new} not in the baseline` : ""}` +
    `${comparison.missing ? `, ${comparison.missing} in the baseline but not driven` : ""}` +
    `${changed.length ? ` (${changed.join(", ")})` : ""}` +
    `${comparison.newly_failing.length ? `; newly failing ${comparison.newly_failing.join(", ")}` : ""}` +
    `${comparison.newly_passing.length ? `; newly passing ${comparison.newly_passing.join(", ")}` : ""}` +
    `${comparison.baseline_engine !== config.engine ? `; baseline engine ${comparison.baseline_engine}, this run ${config.engine}` : ""}`;
  console.error(baselineNote);
  baselineDiffers = comparison.changed + comparison.new + comparison.missing > 0;
}
const failedBaseline = args.check === "baseline" && baselineDiffers;
if (args.summary) {
  const { appendSummary, benchConditions, runSummaryMarkdown } = await import("./run_summary.mjs");
  try {
    appendSummary(
      args.summary,
      runSummaryMarkdown({
        title: `${heldout ? "Held-out benchmark" : replaying ? "Benchmark replay" : "Benchmark"}: ${driver}`,
        conditions: benchConditions(config),
        results,
        drifted,
        stopped: budgetStop,
        suiteVersion: suite_version,
        notes: [
          ...(heldout
            ? ["Held-out routes: report them apart and never debug against them (docs/rules-baseline.md)"]
            : []),
          ...(summary.flagged_choices !== undefined
            ? [`${summary.flagged_choices} flagged choices on the open track`]
            : []),
          ...(baselineNote ? [baselineNote] : []),
          ...(args["only-failed"] ? [`Rerunning the routes ${args["only-failed"].split(/[\\/]/).pop()} failed`] : []),
        ],
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
process.stdout.write(`${JSON.stringify({ suite_version, config, summary, ...coverage })}\n`, () =>
  process.exit(
    failed.length || failedReplay || failedBaseline || failedMinScore || budgetStop || process.exitCode ? 1 : 0,
  ),
);
