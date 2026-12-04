// Hold a saved run to stated thresholds, offline: a gate for a script or a CI step that already has
// the report and should not drive again.
//
//   node --experimental-default-type=module scripts/run_gate.mjs --min-passed 12 --min-score 60 RUN.json
//   node --experimental-default-type=module scripts/run_gate.mjs --gate gate.json --markdown runs/
//
// Thresholds on the command line override those in --gate FILE (a JSON object with the same names,
// underscores for dashes: {"min_pass_rate": 0.9, "max_fallback_share": 0.05}). A threshold on a
// number the report does not record (a model share for Rules, a cost for an offline driver) fails,
// so a gate cannot pass by measuring nothing. Scores are the display scores (bench/scores.js),
// computed when the gate runs.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { wilsonInterval } from "../static/js/bench/stats.js";
import { commaList, isMain, parseOptions, readJson } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  decisionShares,
  filterReports,
  loadReports,
  recordedTotal,
  requireSameRun,
  requireWholeHeldout,
  savedScores,
  splitCli,
  violationCount,
  writeJsonReport,
} from "./run_groups.mjs";

export const GATE_FORMAT = "jev-run-gate/1";
const round = (x, d = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// Each threshold: its name, whether it is a floor or a ceiling, what it measures and how to read it
// from a run's measures.
export const THRESHOLDS = Object.freeze([
  ["min-passed", "min", "drives passed", (m) => m.passed],
  ["min-pass-rate", "min", "pass rate (0 to 1)", (m) => m.pass_rate],
  ["min-pass-low", "min", "lower end of the pass rate's 95% interval (0 to 1)", (m) => m.pass_low],
  ["min-score", "min", "mean display score (0 to 100)", (m) => m.score],
  ["min-pace", "min", "mean pace score (0 to 100)", (m) => m.pace],
  ["min-comfort", "min", "mean comfort (0 to 100)", (m) => m.comfort],
  ["min-margin", "min", "mean margin kept (0 to 100)", (m) => m.margin],
  ["max-time-lost", "max", "mean time lost per kilometre (s/km)", (m) => m.time_lost_s_per_km],
  [
    "max-violations",
    "max",
    "audited violations (collisions, red lights, rolled stops, failures to yield)",
    (m) => m.violations,
  ],
  ["max-violations-per-km", "max", "audited violations per kilometre driven", (m) => m.violations_per_km],
  ["max-safety-brakes", "max", "emergency brakes by the safety filter", (m) => m.safety_brakes],
  ["max-fallback-share", "max", "share of decisions Rules made as fallbacks (0 to 1)", (m) => m.fallback_share],
  ["min-model-share", "min", "share of decisions the model made itself (0 to 1)", (m) => m.model_share],
  ["max-cost", "max", "cost in US dollars", (m) => m.cost_usd],
  ["max-flagged-choices", "max", "flagged choices taken on the open track", (m) => m.flagged_choices],
  ["max-flags-per-decision", "max", "flagged choices per decision on the open track", (m) => m.flags_per_decision],
]);
const NAMES = THRESHOLDS.map(([name]) => name);

// The numbers a gate reads from one described report (run_groups.mjs `describeReport`).
export function gateMeasures(entry) {
  const results = entry.report.results.filter((result) => !result.stopped);
  const passed = results.filter((result) => result.pass).length;
  const interval = wilsonInterval(passed, results.length);
  const scores = savedScores(results) ?? {};
  const km = recordedTotal(results, "distance_m") / 1000;
  const violations = violationCount(results);
  const decisions = recordedTotal(results, "decisions");
  const flagged = recordedTotal(results, "flagged_choices");
  return {
    drives: results.length,
    passed,
    pass_rate: interval.rate,
    pass_low: interval.low,
    score: scores.score,
    pace: scores.pace,
    comfort: scores.comfort,
    margin: scores.margin,
    time_lost_s_per_km: scores.time_lost_s_per_km,
    violations,
    // (arena results keep no distance: the rate is then unmeasured, not zero)
    violations_per_km: violations !== null && km > 0 ? round(violations / km, 2) : null,
    safety_brakes: recordedTotal(results, "safety_brakes"),
    ...decisionShares(results),
    cost_usd: round(recordedTotal(results, "cost_usd") ?? NaN, 6),
    flagged_choices: flagged,
    flags_per_decision: flagged !== null && decisions > 0 ? round(flagged / decisions, 4) : null,
  };
}

// Check a gate's thresholds ({ "min-score": 60, ... }) for unknown names and values that are not
// numbers of at least 0; returns them keyed by option name.
export function gateThresholds(given) {
  const out = {};
  for (const [key, value] of Object.entries(given)) {
    const name = key.replaceAll("_", "-");
    if (!NAMES.includes(name)) throw new Error(`Unknown threshold "${key}": use ${NAMES.join(", ")}.`);
    const number = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0)
      throw new Error(`--${name} needs a number of at least 0.`);
    out[name] = number;
  }
  return out;
}

// Hold one described report to `thresholds`. A stopped run fails unless `allowStopped`; a held-out
// run is gated like any other (the gate reads aggregates only).
export function gateReport(entry, thresholds, { allowStopped = false, requirePass = [] } = {}) {
  const measures = gateMeasures(entry);
  const checks = THRESHOLDS.filter(([name]) => thresholds[name] !== undefined).map(([name, kind, , read]) => {
    const value = read(measures);
    const limit = thresholds[name];
    const ok = value !== null && value !== undefined && (kind === "min" ? value >= limit : value <= limit);
    return { threshold: name, limit, value: value ?? null, ok };
  });
  if (entry.stopped && !allowStopped)
    checks.unshift({ threshold: "complete", limit: null, value: entry.stopped, ok: false });
  if (requirePass.length) {
    if (entry.heldout) throw new Error("--require-pass names routes: a held-out run is gated on its totals only.");
    const passed = new Set(entry.report.results.filter((result) => result.pass).map(driveKey(entry.kind)));
    const missing = requirePass.filter((id) => !passed.has(id));
    checks.push({
      threshold: "require-pass",
      limit: requirePass,
      value: missing.length ? `${missing.join(", ")} did not pass` : "all passed",
      ok: !missing.length,
    });
  }
  return {
    report: entry.name,
    driver: entry.driver,
    kind: entry.kind,
    heldout: entry.heldout,
    ok: checks.every((check) => check.ok),
    measures,
    checks,
  };
}

// The thresholds a written gate holds a later run to.
const WRITTEN = ["min-passed", "min-score", "max-time-lost", "max-violations", "max-safety-brakes"];

// Thresholds every one of `entries` meets: the worst value among them for each measure in WRITTEN, so
// a later run has to do at least as well as the worst of these repeats.
export function gateFrom(entries) {
  const measures = entries.map(gateMeasures);
  return Object.fromEntries(
    THRESHOLDS.filter(([name]) => WRITTEN.includes(name))
      .map(([name, kind, , read]) => {
        const values = measures.map(read);
        return [name.replaceAll("-", "_"), values.some((v) => v == null) ? null : Math[kind](...values)];
      })
      .filter(([, limit]) => limit !== null),
  );
}

// Both sets of thresholds at once: the stricter limit of each.
export function strictest(a, b) {
  const out = { ...a, ...b };
  for (const [name, kind] of THRESHOLDS)
    if (a[name] !== undefined && b[name] !== undefined)
      out[name] = kind === "min" ? Math.max(a[name], b[name]) : Math.min(a[name], b[name]);
  return out;
}

const value = (check) =>
  check.threshold === "complete" ? check.value : check.value === null ? "not recorded" : String(check.value);
const limit = (check) =>
  check.threshold === "complete"
    ? "a complete run"
    : check.threshold === "require-pass"
      ? check.limit.join(", ")
      : `${check.threshold.startsWith("min") ? "at least" : "at most"} ${check.limit}`;

export function gateText(gates) {
  const lines = [];
  for (const gate of gates) {
    lines.push(`${gate.report} (${gate.driver}): ${gate.ok ? "passed the gate" : "FAILED the gate"}`);
    for (const check of gate.checks)
      lines.push(`  ${check.ok ? "ok  " : "FAIL"} ${check.threshold}: ${value(check)} (${limit(check)})`);
  }
  return `${lines.join("\n")}\n`;
}

export function gateMarkdown(gates) {
  const failed = gates.filter((gate) => !gate.ok).length;
  return `## Run gate\n\n${failed ? `${failed} of ${gates.length} reports failed the gate.` : `All ${gates.length} reports passed the gate.`}\n\n${markdownTable(
    ["Report", "Driver", "Threshold", "Value", "Required", "Result"],
    gates.flatMap((gate) =>
      gate.checks.map((check) => [
        gate.report,
        gate.driver,
        check.threshold,
        value(check),
        limit(check),
        check.ok ? "ok" : "FAIL",
      ]),
    ),
  )}${gates.some((gate) => !gate.checks.length) ? `\n${markdownCell("No threshold was given: nothing was checked.")}\n` : ""}`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_gate.mjs [thresholds] [options] REPORT [REPORT...]",
  "  REPORT                saved bench_node.mjs or arena_node.mjs --json reports (.json or .json.gz) or a directory",
  ...THRESHOLDS.map(([name, , what]) => `  --${`${name} <N>`.padEnd(26)}${what}`),
  "  --gate <file>             a JSON object of thresholds (underscores for dashes); the command line overrides it",
  "  --require-pass <id,id>    these routes or challenges must pass",
  "  --no-worse-than <report>  also hold the reports to what this saved report reached",
  "  --any-conditions          with --no-worse-than, allow a reference of other conditions or drives",
  "  --write-gate <file>       write a --gate file of thresholds the given reports all meet, and stop",
  "  --driver <id>             gate only reports of this driver",
  "  --map <id>                gate only reports on this map",
  "  --weather <name>          gate only reports in this weather",
  "  --features <bare|city>    gate only reports with this feature preset",
  "  --track <guarded|open>    gate only reports on this track",
  "  --suite <version>         gate only reports with this suite version (for example v2 or legacy)",
  "  --allow-stopped           gate a run that stopped early on the drives it finished",
  "  --markdown            print Markdown instead of plain lines",
  "  --json <path|->       save the result as jev-run-gate/1 (- for stdout, .gz to compress)",
  "  --summary <path>      append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h            show this help",
].join("\n");
const FILTERS = ["driver", "map", "weather", "features", "track", "suite"];
const VALUED = [...NAMES, ...FILTERS, "gate", "require-pass", "no-worse-than", "write-gate", "json", "summary"];

export function main(argv) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["allow-stopped", "any-conditions", "markdown"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (!paths.length) throw new Error("Name at least one saved report. Use --help for usage.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  let fromFile = {};
  if (args.gate) {
    fromFile = readJson(args.gate);
    if (!fromFile || typeof fromFile !== "object" || Array.isArray(fromFile))
      throw new Error(`${args.gate} must hold a JSON object of thresholds.`);
  }
  const reference = args["no-worse-than"] ? loadReports([args["no-worse-than"]]) : [];
  if (reference.some((entry) => entry.stopped)) throw new Error(`${reference[0].name} stopped early.`);
  // (a looser threshold given beside it never loosens what the reference reached)
  const thresholds = strictest(reference.length ? gateThresholds(gateFrom(reference)) : {}, {
    ...gateThresholds(fromFile),
    ...gateThresholds(
      Object.fromEntries(NAMES.filter((name) => args[name] !== undefined).map((name) => [name, args[name]])),
    ),
  });
  const requirePass = commaList("require-pass", args["require-pass"]) ?? [];
  if (!Object.keys(thresholds).length && !requirePass.length && !args["write-gate"])
    throw new Error(`Give at least one threshold: ${NAMES.map((name) => `--${name}`).join(", ")}.`);
  const loaded = loadReports(paths);
  const selected = filterReports(loaded, {
    driver: args.driver,
    map: args.map,
    weather: args.weather,
    features: args.features,
    track: args.track,
    suite: args.suite,
  });
  if (!selected.length) throw new Error("No loaded report matches the requested filters.");
  requireWholeHeldout([...selected, ...reference]);
  if (reference.length && !args["any-conditions"]) for (const entry of selected) requireSameRun(entry, reference[0]);
  if (args["write-gate"]) {
    const stopped = selected.filter((entry) => entry.stopped);
    if (stopped.length) throw new Error(`${stopped.map((entry) => entry.name).join(", ")} stopped early.`);
    const gate = gateFrom(selected);
    writeJsonReport(args["write-gate"], gate);
    console.error(`Wrote ${Object.keys(gate).length} thresholds from ${selected.length} reports.`);
    return 0;
  }
  const gates = selected.map((entry) =>
    gateReport(entry, thresholds, { allowStopped: Boolean(args["allow-stopped"]), requirePass }),
  );
  if (args.json)
    writeJsonReport(args.json, { format: GATE_FORMAT, thresholds, ok: gates.every((gate) => gate.ok), reports: gates });
  if (args.summary) appendText(args.summary, gateMarkdown(gates));
  if (args.json !== "-") process.stdout.write(args.markdown ? gateMarkdown(gates) : gateText(gates));
  return gates.every((gate) => gate.ok) ? 0 : 1;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
