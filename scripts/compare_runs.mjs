// Compare two saved runs offline, drive by drive, on every field except timings and provenance: the
// before-and-after check a change to physics, traffic, the planner, the router or the benchmark needs
// (AGENTS.md "Checking work"). It reads `bench_node.mjs --json` and `arena_node.mjs --json` reports (or
// the /bench page's saved runs and exports), plain or gzipped, and never drives anything.
//
//   node --experimental-default-type=module scripts/compare_runs.mjs before/bare.json after/bare.json
//   node --experimental-default-type=module scripts/compare_runs.mjs --markdown --check before/ after/
//
// Two directories pair their reports by file name and give one row per pair, which is the table a
// before-and-after record shows. Timings (`wall_ms`, model latencies), run provenance (the manifest,
// the saved name and time, the engine's version, the started and completed marks) and suite labels
// are left out; everything a drive measured, its verdict included, is compared. Exit status: 0 when
// the runs compare (identical, or different without --check), 1 with --check and any difference,
// 2 when the inputs cannot be compared (unreadable, different kinds, or other run conditions without
// --any-conditions).
import { fstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, matchesGlob } from "node:path";
import { gunzipSync } from "node:zlib";
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import {
  meanScoreDelta,
  meanScoreDeltaText,
  scoreDeltaParts,
  scoreDeltaText,
} from "../static/js/bench/score-display.js";
import { signTest } from "../static/js/bench/stats.js";
import { canonicalJson, comparableResult } from "../static/js/brain/recording.js";
import {
  checkFiles,
  commaList,
  isMain,
  jsonDifferences,
  parseOptions,
  readJson,
  wholeNumber,
  writeArtifact,
} from "./cli_tools.mjs";
import { appendSummary, markdownCell } from "./run_summary.mjs";

export const COMPARISON_FORMAT = "jev-run-comparison/1";
// Wall-clock measurements: they vary from run to run on the same tree.
export const TIMING_FIELDS = ["wall_ms", "latency_p50_ms", "latency_p95_ms"];
// Config keys that say when, where or by which build a run was made, not what was driven.
const PROVENANCE_CONFIG = ["engine", "started_at", "completed", "stopped", "map_label"];
const ARENA_PROVENANCE = ["engine", "stopped"];
const ARENA_DRIVE_CONDITIONS = ["map", "pack", "seed", "version", "weather", "time", "car"];
const record = (value) => value && typeof value === "object" && !Array.isArray(value);

// "bench" (a seeded suite: results keyed by `id`, with a config), "arena" (challenges and road tests:
// keyed by `challenge`, with a summary naming the driver) or null for anything else.
export function reportKind(report) {
  if (!record(report) || !Array.isArray(report.results)) return null;
  if (("config" in report && !record(report.config)) || ("summary" in report && !record(report.summary))) return null;
  if (record(report.config) && report.results.every((r) => typeof r?.id === "string")) return "bench";
  if (record(report.summary) && report.results.every((r) => typeof r?.challenge === "string")) return "arena";
  return null;
}

export const driveKey = (kind) => (kind === "arena" ? (result) => result.challenge : (result) => result.id);

function indexedResults(report, key, side, heldout) {
  const results = new Map();
  for (const result of report.results) {
    const id = key(result);
    if (!id.trim()) throw new Error(`The ${side} report contains a blank drive ID.`);
    if (results.has(id)) {
      const detail = heldout ? "" : ` ${JSON.stringify(id)}`;
      throw new Error(`The ${side} report contains duplicate drive ID${detail}.`);
    }
    results.set(id, result);
  }
  return results;
}

// Why a report holds only part of its suite, or null for a complete one.
export function stopReason(report) {
  const marker = report.stopped || report.config?.stopped || report.summary?.stopped;
  if (typeof marker === "string") return marker;
  if (marker || report.results.some((result) => result.stopped)) return "run stopped early";
  return null;
}

// A drive's comparable fields: recording.js's comparableResult (no wall time, tape state, diagnostics
// or suite label) less the timings and any `ignore`d fields.
export function comparableDrive(result, ignore = [], fields = null) {
  const out = comparableResult(result);
  for (const key of [...TIMING_FIELDS, ...ignore]) delete out[key];
  // (`fields` keeps only these: a narrower check, such as the verdicts alone)
  if (fields) for (const key of Object.keys(out)) if (!fields.includes(key)) delete out[key];
  return out;
}

// The drives' total wall time in seconds, when every drive has one: reported beside the comparison
// (a speed change is worth seeing) but never part of it.
export function wallSeconds(report) {
  const times = report.results.map((result) => result.wall_ms);
  return times.length && times.every(Number.isFinite) ? Math.round(times.reduce((a, b) => a + b, 0) / 100) / 10 : null;
}

// The conditions that decide what a run drove, for the condition check.
export function runConditions(report, kind = reportKind(report)) {
  if (kind === "bench") {
    const config = { ...report.config };
    for (const key of PROVENANCE_CONFIG) delete config[key];
    return {
      ...config,
      track: config.track ?? "guarded",
      runtime: String(report.config.engine ?? "").split(" ")[0] || null,
    };
  }
  const summary = { ...report.summary };
  for (const key of [...ARENA_PROVENANCE, "drives", "passed", "cost_usd", "flagged_choices", "planned", "next"])
    delete summary[key];
  return {
    ...summary,
    track: summary.track ?? "guarded",
    runtime: String(report.summary.engine ?? "").split(" ")[0] || null,
  };
}

// The summary fields a run aggregated from its drives (the engine aside).
function comparableSummary(report, kind) {
  const summary = { ...(report.summary || {}) };
  if (kind === "arena") for (const key of ARENA_PROVENANCE) delete summary[key];
  return summary;
}

const sameValue = (a, b) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
const knownVerdict = (row) => (typeof row.pass === "boolean" && !row.stopped ? row.pass : null);

// Whether the drives whose verdict changed (`flips`) lean one way by more than chance: the sign test on
// the newly failing against the newly passing. Null when no verdict changed.
function verdictChange(flips) {
  const failing = flips.filter(({ verdict }) => verdict.before === true && verdict.after === false).length;
  const passing = flips.filter(({ verdict }) => verdict.before === false && verdict.after === true).length;
  return failing + passing ? { newly_failing: failing, newly_passing: passing, p: signTest(failing, passing) } : null;
}
const verdictChangeText = ({ newly_failing: failing, newly_passing: passing, p }) =>
  `${failing} newly failing against ${passing} newly passing: ${
    p < 0.05 ? "more one-sided than chance" : "could be chance"
  } (sign-test p ${p})`;

// Compare two parsed reports. Returns the conditions that differ, the summary fields that differ and,
// for each drive, `same`, `changed` (with its first differences), `before` (only in the first run) or
// `after` (only in the second), plus the drives whose verdict changed.
export function compareReports(
  before,
  after,
  { ignore = [], fields = null, only = null, match = null, exclude = null, limit = 12, scoreDeltas = false } = {},
) {
  const kind = reportKind(before);
  const other = reportKind(after);
  if (!kind || !other) throw new Error(`Not a saved benchmark or arena report: ${!kind ? "the first" : "the second"}.`);
  if (kind !== other) throw new Error(`Cannot compare a ${kind} report with an ${other} report.`);
  const key = driveKey(kind);
  const heldout = isHeldoutRun(before) || isHeldoutRun(after);
  const withScores = scoreDeltas && !heldout;
  const originalBefore = indexedResults(before, key, "before", heldout);
  const originalAfter = indexedResults(after, key, "after", heldout);
  const selected = Boolean(only || match || exclude);
  if (heldout && selected) throw new Error("Held-out runs require a whole-run comparison.");
  const keep = (id) =>
    (!only || only.includes(id)) &&
    (!match || match.some((pattern) => matchesGlob(id, pattern))) &&
    !exclude?.includes(id);
  const saved = selected ? new Map([...originalBefore].filter(([id]) => keep(id))) : originalBefore;
  const driven = selected ? new Map([...originalAfter].filter(([id]) => keep(id))) : originalAfter;
  const declaredIds = (report) => {
    const suite = report.manifest?.suite;
    const ids = kind === "arena" && record(suite?.drives) ? Object.keys(suite.drives) : suite?.ids;
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  };
  const missingDeclared = (report, rows) => declaredIds(report).filter((id) => keep(id) && !rows.has(id)).length;
  const missing_declared = missingDeclared(before, saved) + missingDeclared(after, driven);
  const everyId = new Set([
    ...originalBefore.keys(),
    ...originalAfter.keys(),
    ...declaredIds(before),
    ...declaredIds(after),
  ]);
  const filtered_out = selected ? [...everyId].filter((id) => !keep(id)).length : 0;
  const a = runConditions(before, kind);
  const b = runConditions(after, kind);
  const conditions = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((name) => !sameValue(a[name], b[name]))
    .sort();
  const condition_values = conditions.map((field) => ({ field, before: a[field] ?? null, after: b[field] ?? null }));
  const sa = comparableSummary(before, kind);
  const sb = comparableSummary(after, kind);
  const summary = (selected || fields ? [] : [...new Set([...Object.keys(sa), ...Object.keys(sb)])])
    .filter((name) => !sameValue(sa[name], sb[name]))
    .sort()
    .map((name) => ({ field: name, before: sa[name] ?? null, after: sb[name] ?? null }));
  const drive_conditions = [];
  let matchedVerdicts = 0;
  const drives = [...driven].map(([id, result]) => {
    const old = saved.get(id);
    const afterVerdict = knownVerdict(result);
    if (!old) return { id, status: "after", pass: afterVerdict };
    const beforeVerdict = knownVerdict(old);
    if (beforeVerdict !== null && afterVerdict !== null) matchedVerdicts++;
    if (kind === "arena") {
      const changed = ARENA_DRIVE_CONDITIONS.filter((name) => !sameValue(old[name], result[name]));
      if (changed.length) {
        drive_conditions.push({
          id,
          values: changed.map((field) => ({ field, before: old[field] ?? null, after: result[field] ?? null })),
        });
      }
    }
    const differences = jsonDifferences(
      comparableDrive(old, ignore, fields),
      comparableDrive(result, ignore, fields),
      canonicalJson,
      {
        limit,
      },
    );
    const scoreDelta =
      withScores && differences.length ? { ...scoreDeltaParts(old, result), text: scoreDeltaText(old, result) } : null;
    return {
      id,
      status: differences.length ? "changed" : "same",
      ...(beforeVerdict !== afterVerdict ? { verdict: { before: beforeVerdict, after: afterVerdict } } : {}),
      ...(scoreDelta ? { score_delta: scoreDelta } : {}),
      ...(differences.length ? { differences } : {}),
    };
  });
  for (const [id, result] of saved)
    if (!driven.has(id)) drives.push({ id, status: "before", pass: knownVerdict(result) });
  const count = (status) => drives.filter((drive) => drive.status === status).length;
  const flips = drives.filter((drive) => drive.verdict);
  const labels = { before: before.suite_version ?? null, after: after.suite_version ?? null };
  const stopped = { before: stopReason(before), after: stopReason(after) };
  const scoreChange = withScores
    ? meanScoreDelta(
        [...driven]
          .filter(([id, result]) => saved.has(id) && !result.stopped && !saved.get(id).stopped)
          .map(([id, result]) => [saved.get(id), result]),
      )
    : null;
  return {
    format: COMPARISON_FORMAT,
    kind,
    conditions,
    condition_values: heldout ? [] : condition_values,
    drive_conditions: heldout ? [] : drive_conditions,
    differing_drive_conditions: drive_conditions.length,
    engines: {
      before: kind === "bench" ? (before.config.engine ?? null) : (before.summary.engine ?? null),
      after: kind === "bench" ? (after.config.engine ?? null) : (after.summary.engine ?? null),
    },
    ...(labels.before !== labels.after ? { suite_versions: labels } : {}),
    summary: heldout ? [] : summary,
    passed: {
      before: [...saved.values()].filter((result) => knownVerdict(result) === true).length,
      after: [...driven.values()].filter((result) => knownVerdict(result) === true).length,
    },
    verdict_pairs: matchedVerdicts,
    ...(missing_declared ? { missing_declared } : {}),
    ...(filtered_out ? { filtered_out } : {}),
    ...(stopped.before || stopped.after
      ? { stopped: heldout ? { before: Boolean(stopped.before), after: Boolean(stopped.after) } : stopped }
      : {}),
    wall_s: { before: wallSeconds(before), after: wallSeconds(after) },
    heldout,
    same: count("same"),
    changed: count("changed"),
    only_before: count("before"),
    only_after: count("after"),
    newly_failing: heldout
      ? []
      : flips.filter(({ verdict }) => verdict.before === true && verdict.after === false).map(({ id }) => id),
    newly_passing: heldout
      ? []
      : flips.filter(({ verdict }) => verdict.before === false && verdict.after === true).map(({ id }) => id),
    ...(scoreChange ? { score_change: scoreChange, verdict_change: verdictChange(flips) } : {}),
    identical: !conditions.length && !drive_conditions.length && !summary.length && count("same") === drives.length,
    drives: heldout ? [] : drives,
  };
}

// The reports under a directory (by file name), or the one file given.
function reportFiles(directory) {
  return readdirSync(directory)
    .filter((name) => /\.json(?:\.gz)?$/.test(name) && statSync(join(directory, name)).isFile())
    .sort();
}

// Prefer exact file names, then pair their plain/gzip counterparts.
export function pairReports(beforeDir, afterDir) {
  const a = reportFiles(beforeDir);
  const b = new Set(reportFiles(afterDir));
  const names = new Map(a.filter((name) => b.delete(name)).map((name) => [name, name]));
  for (const name of a) {
    if (names.has(name)) continue;
    const counterpart = name.endsWith(".gz") ? name.slice(0, -3) : `${name}.gz`;
    if (b.delete(counterpart)) names.set(name, counterpart);
  }
  return {
    pairs: a
      .filter((name) => names.has(name))
      .map((name) => ({ name, before: join(beforeDir, name), after: join(afterDir, names.get(name)) })),
    only_before: a.filter((name) => !names.has(name)),
    only_after: [...b],
  };
}

const unit = (kind) => (kind === "arena" ? "drives" : "routes");
const verdicts = (c) => `${c.passed.before} → ${c.passed.after}`;
const shown = (c) => c.same + c.changed + c.only_before + c.only_after;
const changeText = ({ field, before, after }) => `${field}: ${canonicalJson(before)} → ${canonicalJson(after)}`;
const stoppedText = (side, marker) => `Stopped (${side}): ${marker === true ? "run stopped early" : marker}`;

// One line per fact, for the terminal.
export function comparisonText(c, { name, summaryOnly = false } = {}) {
  const lines = [`${name ? `${name}: ` : ""}${c.kind} runs ${c.identical ? "identical" : "differ"}`];
  if (c.heldout && c.conditions.length) lines.push(`  conditions differ: ${c.conditions.join(", ")}`);
  for (const change of c.condition_values) lines.push(`  condition ${changeText(change)}`);
  if (c.engines.before !== c.engines.after) lines.push(`  engines: ${c.engines.before} → ${c.engines.after}`);
  if (c.suite_versions) lines.push(`  suite labels: ${c.suite_versions.before} → ${c.suite_versions.after}`);
  if (c.heldout)
    lines.push("  held-out routes: report these apart and never debug against them (docs/rules-baseline.md)");
  if (c.wall_s.before !== null && c.wall_s.after !== null)
    lines.push(`  wall time (not compared): ${c.wall_s.before} s → ${c.wall_s.after} s`);
  lines.push(
    `  ${unit(c.kind)}: ${c.same} identical, ${c.changed} changed, ${c.only_before} only before, ${c.only_after} only after; passed ${verdicts(c)}`,
  );
  for (const [side, marker] of Object.entries(c.stopped ?? {}))
    if (marker) lines.push(`  ${stoppedText(side, marker)}`);
  if (c.score_change) lines.push(`  ${meanScoreDeltaText(c.score_change)}`);
  if (c.verdict_change) lines.push(`  ${verdictChangeText(c.verdict_change)}`);
  if (summaryOnly) return `${lines.join("\n")}\n`;
  for (const condition of c.drive_conditions)
    lines.push(`  conditions for ${condition.id}: ${condition.values.map(changeText).join(", ")}`);
  if (c.newly_failing.length) lines.push(`  newly failing: ${c.newly_failing.join(", ")}`);
  if (c.newly_passing.length) lines.push(`  newly passing: ${c.newly_passing.join(", ")}`);
  for (const field of c.summary)
    lines.push(`  summary ${field.field}: ${canonicalJson(field.before)} → ${canonicalJson(field.after)}`);
  for (const drive of c.drives.filter((d) => d.status !== "same" || d.verdict)) {
    lines.push(`  ${drive.status} ${drive.id}`);
    if (drive.verdict) lines.push(`    ${changeText({ field: "verdict", ...drive.verdict })}`);
    if (drive.score_delta) lines.push(`    score: ${drive.score_delta.text}`);
    for (const line of drive.differences ?? []) lines.push(`    ${line}`);
  }
  return `${lines.join("\n")}\n`;
}

const cellStatus = (c) =>
  [
    c.identical ? "identical" : null,
    c.heldout ? "held-out" : null,
    c.conditions.length ? `conditions differ (${c.conditions.join(", ")})` : null,
    c.differing_drive_conditions ? `conditions differ for ${c.differing_drive_conditions} drives` : null,
    c.changed ? `${c.changed} changed` : null,
    c.only_before ? `${c.only_before} only before` : null,
    c.only_after ? `${c.only_after} only after` : null,
    c.summary.length ? `summary differs (${c.summary.map((s) => s.field).join(", ")})` : null,
    ...Object.entries(c.stopped ?? {}).flatMap(([side, marker]) => (marker ? [stoppedText(side, marker)] : [])),
  ]
    .filter(Boolean)
    .join("; ");

// A table with one row per compared pair, then each changed drive's first differences.
export function comparisonMarkdown(rows, { unpaired = [], summaryOnly = false } = {}) {
  const lines = ["| Run | Kind | Driven | Identical | Passed before → after | Result |", "|---|---|---:|---:|---|---|"];
  for (const { name, comparison: c, error } of rows) {
    if (error) {
      lines.push(`| ${markdownCell(name)} | — | — | — | — | ${markdownCell(error)} |`);
      continue;
    }
    lines.push(
      `| ${markdownCell(name)} | ${c.kind} | ${shown(c)} | ${c.same} | ${verdicts(c)} | ${markdownCell(cellStatus(c))} |`,
    );
  }
  for (const name of unpaired) lines.push(`| ${markdownCell(name)} | — | — | — | — | on one side only |`);
  const details = summaryOnly ? [] : rows.filter((row) => row.comparison && !row.comparison.identical);
  for (const { name, comparison: c } of details) {
    if (
      !c.condition_values.length &&
      !c.drive_conditions.length &&
      !c.drives.some((d) => d.status !== "same" || d.verdict)
    )
      continue;
    lines.push("", `**${markdownCell(name)}**`, "");
    for (const change of c.condition_values) lines.push(`- Condition ${markdownCell(changeText(change))}`);
    for (const condition of c.drive_conditions)
      lines.push(
        `- Conditions for ${markdownCell(condition.id)}: ${markdownCell(condition.values.map(changeText).join(", "))}`,
      );
    if (c.newly_failing.length) lines.push(`- Newly failing: ${c.newly_failing.map(markdownCell).join(", ")}`);
    if (c.newly_passing.length) lines.push(`- Newly passing: ${c.newly_passing.map(markdownCell).join(", ")}`);
    if (c.score_change) lines.push(`- Score change: ${meanScoreDeltaText(c.score_change)}`);
    if (c.verdict_change) lines.push(`- Verdicts: ${verdictChangeText(c.verdict_change)}`);
    for (const drive of c.drives.filter((d) => d.status !== "same" || d.verdict)) {
      const detail = [
        ...(drive.verdict ? [changeText({ field: "verdict", ...drive.verdict })] : []),
        ...(drive.score_delta ? [`score ${drive.score_delta.text}`] : []),
        ...(drive.differences ?? []),
      ];
      lines.push(
        `- ${markdownCell(drive.id)} (${drive.status})${detail.length ? `: ${markdownCell(detail.join("; "))}` : ""}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/compare_runs.mjs [options] BEFORE AFTER",
  "  BEFORE AFTER            two saved reports (.json or .json.gz), or two directories of them paired by file name",
  "                          use - for a single report from stdin; use -- before literal paths",
  "  --ignore <field,field>  leave these drive fields out as well as the timings",
  "  --fields <field,field>  compare only these drive fields (pass,failures for the verdicts alone)",
  "  --only <id,id>          compare only these routes or drives",
  "  --match <glob,glob>     compare IDs matching any of these glob patterns",
  "  --exclude <id,id>       omit these IDs",
  "  --limit <N>             differences listed per drive (default 12)",
  "  --markdown              print a Markdown table instead of text",
  "  --json <path>           also write JSON (gzip for .gz); use - for JSON on stdout",
  "  --summary <path>        append the Markdown table to this file (for example GITHUB_STEP_SUMMARY)",
  "  --summary-only         omit per-drive details from text and Markdown",
  "  --score-deltas          add the mean score change, what moved each score and whether the verdict changes could be chance",
  "  --fail-on-score-drop <N>  exit 1 when any drive's score fell by more than N points",
  "  --check                 exit 1 when any pair differs",
  "  --check-regressions     exit 1 only for a pass becoming a fail; exit 2 for incomplete verdict coverage",
  "  --any-conditions        compare runs made under other conditions instead of refusing",
  "  --help, -h              show this help",
].join("\n");

const VALUED = ["ignore", "fields", "only", "match", "exclude", "limit", "json", "summary", "fail-on-score-drop"];
const SWITCHES = ["markdown", "summary-only", "score-deltas", "check", "check-regressions", "any-conditions"];

// Options anywhere among the paths; an option's value is never a path.
export function splitArguments(argv) {
  const options = [];
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      paths.push(...argv.slice(i + 1));
      break;
    }
    if (token === "-h" || token.startsWith("--")) {
      options.push(token);
      const next = argv[i + 1];
      if (VALUED.includes(token.slice(2)) && next && next !== "-h" && !next.startsWith("--")) options.push(argv[++i]);
    } else paths.push(token);
  }
  return { options, paths };
}

function finiteNumbers(key, value) {
  if (typeof value === "number" && !Number.isFinite(value))
    throw new Error(`JSON number is out of range at ${JSON.stringify(key)}.`);
  return value;
}

function readReport(file) {
  if (file !== "-") return readJson(file, { reviver: finiteNumbers });
  try {
    const bytes = readFileSync(0);
    const json = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json), finiteNumbers);
  } catch (error) {
    throw new Error(`Cannot read stdin: ${error.message}`, { cause: error });
  }
}

function comparisonStatus(rows, unpaired, args, selectors) {
  if (rows.some((row) => row.error)) return 2;
  const comparisons = rows.map((row) => row.comparison);
  if (selectors.only || selectors.match || selectors.exclude) {
    const ids = new Set(comparisons.flatMap((c) => c.drives.map((drive) => drive.id)));
    const missing = selectors.only?.filter((id) => !selectors.exclude?.includes(id) && !ids.has(id)) ?? [];
    if (missing.length) throw new Error(`Selected IDs absent from the compared reports: ${missing.join(", ")}.`);
    if (!ids.size) throw new Error("No drives match the selection.");
  }
  if (!args["any-conditions"] && comparisons.some((c) => c.conditions.length || c.differing_drive_conditions))
    throw new Error("Runs made under other conditions: pass --any-conditions to compare them anyway.");
  if (args["check-regressions"]) {
    if (
      unpaired.length ||
      comparisons.some(
        (c) => c.heldout || c.stopped || c.missing_declared || !c.verdict_pairs || c.verdict_pairs !== shown(c),
      )
    ) {
      throw new Error("--check-regressions requires paired, complete verdicts from tuned runs.");
    }
    return comparisons.some((c) => c.newly_failing.length) ? 1 : 0;
  }
  if (args["fail-on-score-drop"] !== undefined) {
    const limit = Number(args["fail-on-score-drop"]);
    if (
      unpaired.length ||
      comparisons.some(
        (c) => c.heldout || c.stopped || c.missing_declared || c.filtered_out || c.score_change?.drives !== shown(c),
      )
    )
      throw new Error("--fail-on-score-drop requires every drive of two complete, tuned runs.");
    const dropped = rows.filter((row) => row.comparison.score_change?.exact_max_drop > limit + 1e-9);
    for (const row of dropped)
      console.error(
        `${row.name}: a drive's score fell by ${Number(row.comparison.score_change.exact_max_drop.toFixed(3))} points (at most ${limit}).`,
      );
    if (dropped.length) return 1;
  }
  return args.check && (unpaired.length || comparisons.some((c) => !c.identical)) ? 1 : 0;
}

function compareCommand(argv) {
  const { options, paths } = splitArguments(argv);
  const parsed = parseOptions(options, VALUED, SWITCHES);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (paths.length !== 2) throw new Error("Give two reports or two directories: BEFORE AFTER. Use --help for usage.");
  if (paths.every((path) => path === "-")) throw new Error("Only one report can come from stdin.");
  if (args.only && args.match) throw new Error("Choose either --only or --match.");
  if (args.check && args["check-regressions"]) throw new Error("Choose either --check or --check-regressions.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  if (args["fail-on-score-drop"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["fail-on-score-drop"]))
      throw new Error("--fail-on-score-drop needs a number of points.");
    if (args["check-regressions"]) throw new Error("Choose either --check-regressions or --fail-on-score-drop.");
  }
  const selectors = {
    ignore: commaList("ignore", args.ignore) ?? [],
    fields: commaList("fields", args.fields),
    only: commaList("only", args.only),
    match: commaList("match", args.match),
    exclude: commaList("exclude", args.exclude),
    limit: wholeNumber("limit", args.limit, 12, { min: 1 }),
    scoreDeltas: Boolean(args["score-deltas"] || args["fail-on-score-drop"]),
  };
  const dirs = paths.map((path) => path !== "-" && statSync(path, { throwIfNoEntry: false })?.isDirectory());
  if (Boolean(dirs[0]) !== Boolean(dirs[1]))
    throw new Error("Give two report files or two directories, not one of each.");
  let pairs, unpaired, inputs;
  if (dirs[0]) {
    const found = pairReports(paths[0], paths[1]);
    pairs = found.pairs;
    unpaired = [...found.only_before.map((n) => `${n} (before)`), ...found.only_after.map((n) => `${n} (after)`)];
    if (!pairs.length) throw new Error(`No report in ${paths[0]} has a namesake in ${paths[1]}.`);
    inputs = [
      ...pairs.flatMap(({ before, after }) => [before, after]),
      ...found.only_before.map((name) => join(paths[0], name)),
      ...found.only_after.map((name) => join(paths[1], name)),
    ];
  } else {
    pairs = [{ name: paths[1] === "-" ? "stdin" : basename(paths[1]), before: paths[0], after: paths[1] }];
    unpaired = [];
    inputs = paths.filter((path) => path !== "-");
  }
  const outputs = { json: args.json === "-" ? undefined : args.json, summary: args.summary };
  if (outputs.json || outputs.summary) {
    checkFiles({}, outputs);
    for (const input of inputs) checkFiles({ input }, outputs);
    if (paths.includes("-")) {
      const input = fstatSync(0);
      if (input.isFile()) {
        for (const [name, path] of Object.entries(outputs)) {
          const output = path && statSync(path, { throwIfNoEntry: false });
          if (output && input.dev === output.dev && input.ino === output.ino)
            throw new Error(`--${name} and stdin need different files.`);
        }
      }
    }
  }
  const rows = pairs.map(({ name, before, after }) => {
    try {
      return { name, comparison: compareReports(readReport(before), readReport(after), selectors) };
    } catch (error) {
      return { name, error: error.message };
    }
  });
  const summaryOnly = args["summary-only"];
  const json = () => `${JSON.stringify({ format: COMPARISON_FORMAT, pairs: rows, unpaired }, null, 1)}\n`;
  if (args.json === "-") process.stdout.write(json());
  else if (args.markdown) process.stdout.write(comparisonMarkdown(rows, { unpaired, summaryOnly }));
  else {
    for (const row of rows)
      process.stdout.write(
        row.error ? `${row.name}: ${row.error}\n` : comparisonText(row.comparison, { name: row.name, summaryOnly }),
      );
    for (const name of unpaired) process.stdout.write(`${name}: on one side only\n`);
  }
  if (outputs.summary)
    appendSummary(outputs.summary, `## Run comparison\n\n${comparisonMarkdown(rows, { unpaired, summaryOnly })}\n`);
  if (outputs.json) writeArtifact(outputs.json, json(), { gzip: outputs.json.endsWith(".gz") });
  return comparisonStatus(rows, unpaired, args, selectors);
}

function main(argv) {
  try {
    return compareCommand(argv);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
