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
import { appendFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { canonicalJson, comparableResult } from "../static/js/brain/recording.js";
import {
  commaList,
  isMain,
  jsonDifferences,
  parseOptions,
  readJson,
  wholeNumber,
  writeArtifact,
} from "./cli_tools.mjs";
import { markdownCell } from "./run_summary.mjs";

export const COMPARISON_FORMAT = "jev-run-comparison/1";
// Wall-clock measurements: they vary from run to run on the same tree.
export const TIMING_FIELDS = ["wall_ms", "latency_p50_ms", "latency_p95_ms"];
// Config keys that say when, where or by which build a run was made, not what was driven.
const PROVENANCE_CONFIG = ["engine", "started_at", "completed", "stopped", "map_label"];
const ARENA_PROVENANCE = ["engine"];

// "bench" (a seeded suite: results keyed by `id`, with a config), "arena" (challenges and road tests:
// keyed by `challenge`, with a summary naming the driver) or null for anything else.
export function reportKind(report) {
  if (!report || typeof report !== "object" || !Array.isArray(report.results)) return null;
  if (report.config && typeof report.config === "object" && report.results.every((r) => typeof r?.id === "string"))
    return "bench";
  if (
    report.summary &&
    typeof report.summary === "object" &&
    report.results.every((r) => typeof r?.challenge === "string")
  )
    return "arena";
  return null;
}

export const driveKey = (kind) => (kind === "arena" ? (result) => result.challenge : (result) => result.id);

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
    return { ...config, runtime: String(report.config.engine ?? "").split(" ")[0] || null };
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

// Compare two parsed reports. Returns the conditions that differ, the summary fields that differ and,
// for each drive, `same`, `changed` (with its first differences), `before` (only in the first run) or
// `after` (only in the second), plus the drives whose verdict changed.
export function compareReports(before, after, { ignore = [], fields = null, only = null, limit = 12 } = {}) {
  const kind = reportKind(before);
  const other = reportKind(after);
  if (!kind || !other) throw new Error(`Not a saved benchmark or arena report: ${!kind ? "the first" : "the second"}.`);
  if (kind !== other) throw new Error(`Cannot compare a ${kind} report with an ${other} report.`);
  const key = driveKey(kind);
  const a = runConditions(before, kind);
  const b = runConditions(after, kind);
  const conditions = [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((name) => !sameValue(a[name], b[name]))
    .sort();
  const sa = comparableSummary(before, kind);
  const sb = comparableSummary(after, kind);
  const summary = (only || fields ? [] : [...new Set([...Object.keys(sa), ...Object.keys(sb)])])
    .filter((name) => !sameValue(sa[name], sb[name]))
    .sort()
    .map((name) => ({ field: name, before: sa[name] ?? null, after: sb[name] ?? null }));
  // (`only` compares just these drives, by ID)
  const picked = (results) => (only ? results.filter((result) => only.includes(key(result))) : results);
  const saved = new Map(picked(before.results).map((result) => [key(result), result]));
  const driven = new Set(picked(after.results).map(key));
  const drives = picked(after.results).map((result) => {
    const id = key(result);
    if (!saved.has(id)) return { id, status: "after", pass: result.pass ?? null };
    const old = saved.get(id);
    const differences = jsonDifferences(
      comparableDrive(old, ignore, fields),
      comparableDrive(result, ignore, fields),
      canonicalJson,
      {
        limit,
      },
    );
    return {
      id,
      status: differences.length ? "changed" : "same",
      ...(old.pass !== result.pass ? { verdict: { before: old.pass ?? null, after: result.pass ?? null } } : {}),
      ...(differences.length ? { differences } : {}),
    };
  });
  for (const [id, result] of saved)
    if (!driven.has(id)) drives.push({ id, status: "before", pass: result.pass ?? null });
  const count = (status) => drives.filter((drive) => drive.status === status).length;
  const flips = drives.filter((drive) => drive.verdict);
  const labels = { before: before.suite_version ?? null, after: after.suite_version ?? null };
  return {
    format: COMPARISON_FORMAT,
    kind,
    conditions,
    engines: {
      before: kind === "bench" ? (before.config.engine ?? null) : (before.summary.engine ?? null),
      after: kind === "bench" ? (after.config.engine ?? null) : (after.summary.engine ?? null),
    },
    ...(labels.before !== labels.after ? { suite_versions: labels } : {}),
    summary,
    passed: {
      before: picked(before.results).filter((result) => result.pass).length,
      after: picked(after.results).filter((result) => result.pass).length,
    },
    wall_s: { before: wallSeconds(before), after: wallSeconds(after) },
    heldout: Boolean(before.config?.heldout || after.config?.heldout),
    same: count("same"),
    changed: count("changed"),
    only_before: count("before"),
    only_after: count("after"),
    newly_failing: flips.filter((drive) => drive.verdict.after === false).map((drive) => drive.id),
    newly_passing: flips.filter((drive) => drive.verdict.after === true).map((drive) => drive.id),
    identical: !conditions.length && !summary.length && count("same") === drives.length,
    drives,
  };
}

// The reports under a directory (by file name), or the one file given.
function reportFiles(directory) {
  return readdirSync(directory)
    .filter((name) => /\.json(?:\.gz)?$/.test(name) && statSync(join(directory, name)).isFile())
    .sort();
}

// Pair the reports of two directories by file name: [{ name, before, after }], plus the names found
// on one side only.
export function pairReports(beforeDir, afterDir) {
  const a = reportFiles(beforeDir);
  const b = new Set(reportFiles(afterDir));
  return {
    pairs: a
      .filter((name) => b.has(name))
      .map((name) => ({ name, before: join(beforeDir, name), after: join(afterDir, name) })),
    only_before: a.filter((name) => !b.has(name)),
    only_after: [...b].filter((name) => !a.includes(name)),
  };
}

const unit = (kind) => (kind === "arena" ? "drives" : "routes");
const verdicts = (c) => `${c.passed.before} → ${c.passed.after}`;

// One line per fact, for the terminal.
export function comparisonText(c, { name } = {}) {
  const lines = [`${name ? `${name}: ` : ""}${c.kind} runs ${c.identical ? "identical" : "differ"}`];
  if (c.conditions.length) lines.push(`  conditions differ: ${c.conditions.join(", ")}`);
  if (c.engines.before !== c.engines.after) lines.push(`  engines: ${c.engines.before} → ${c.engines.after}`);
  if (c.suite_versions) lines.push(`  suite labels: ${c.suite_versions.before} → ${c.suite_versions.after}`);
  if (c.heldout)
    lines.push("  held-out routes: report these apart and never debug against them (docs/rules-baseline.md)");
  if (c.wall_s.before !== null && c.wall_s.after !== null)
    lines.push(`  wall time (not compared): ${c.wall_s.before} s → ${c.wall_s.after} s`);
  lines.push(
    `  ${unit(c.kind)}: ${c.same} identical, ${c.changed} changed, ${c.only_before} only before, ${c.only_after} only after; passed ${verdicts(c)}`,
  );
  if (c.newly_failing.length) lines.push(`  newly failing: ${c.newly_failing.join(", ")}`);
  if (c.newly_passing.length) lines.push(`  newly passing: ${c.newly_passing.join(", ")}`);
  for (const field of c.summary)
    lines.push(`  summary ${field.field}: ${canonicalJson(field.before)} → ${canonicalJson(field.after)}`);
  for (const drive of c.drives.filter((d) => d.status !== "same")) {
    lines.push(`  ${drive.status} ${drive.id}`);
    for (const line of drive.differences ?? []) lines.push(`    ${line}`);
  }
  return `${lines.join("\n")}\n`;
}

const cellStatus = (c) =>
  c.identical
    ? "identical"
    : [
        c.conditions.length ? `conditions differ (${c.conditions.join(", ")})` : null,
        c.changed ? `${c.changed} changed` : null,
        c.only_before ? `${c.only_before} only before` : null,
        c.only_after ? `${c.only_after} only after` : null,
        c.summary.length ? `summary differs (${c.summary.map((s) => s.field).join(", ")})` : null,
      ]
        .filter(Boolean)
        .join("; ");

// A table with one row per compared pair, then each changed drive's first differences.
export function comparisonMarkdown(rows, { unpaired = [] } = {}) {
  const lines = ["| Run | Kind | Driven | Identical | Passed before → after | Result |", "|---|---|---:|---:|---|---|"];
  for (const { name, comparison: c, error } of rows) {
    if (error) {
      lines.push(`| ${markdownCell(name)} | — | — | — | — | ${markdownCell(error)} |`);
      continue;
    }
    lines.push(
      `| ${markdownCell(name)} | ${c.kind} | ${c.drives.length} | ${c.same} | ${verdicts(c)} | ${markdownCell(cellStatus(c))} |`,
    );
  }
  for (const name of unpaired) lines.push(`| ${markdownCell(name)} | — | — | — | — | on one side only |`);
  const details = rows.filter((row) => row.comparison && !row.comparison.identical);
  for (const { name, comparison: c } of details) {
    lines.push("", `**${markdownCell(name)}**`, "");
    if (c.newly_failing.length) lines.push(`- Newly failing: ${c.newly_failing.map(markdownCell).join(", ")}`);
    if (c.newly_passing.length) lines.push(`- Newly passing: ${c.newly_passing.map(markdownCell).join(", ")}`);
    for (const drive of c.drives.filter((d) => d.status !== "same"))
      lines.push(
        `- ${markdownCell(drive.id)} (${drive.status})${drive.differences?.length ? `: ${markdownCell(drive.differences.slice(0, 3).join("; "))}` : ""}`,
      );
  }
  return `${lines.join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/compare_runs.mjs [options] BEFORE AFTER",
  "  BEFORE AFTER            two saved reports (.json or .json.gz), or two directories of them paired by file name",
  "  --ignore <field,field>  leave these drive fields out as well as the timings",
  "  --fields <field,field>  compare only these drive fields (pass,failures for the verdicts alone)",
  "  --only <id,id>          compare only these routes or drives",
  "  --limit <N>             differences listed per drive (default 12)",
  "  --markdown              print a Markdown table instead of text",
  "  --json <path>           also write the comparison as JSON (jev-run-comparison/1)",
  "  --summary <path>        append the Markdown table to this file (for example GITHUB_STEP_SUMMARY)",
  "  --check                 exit 1 when any pair differs",
  "  --any-conditions        compare runs made under other conditions instead of refusing",
  "  --help, -h              show this help",
].join("\n");

const VALUED = ["ignore", "fields", "only", "limit", "json", "summary"];

// Options anywhere among the paths; an option's value is never a path.
export function splitArguments(argv) {
  const options = [];
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token.startsWith("--")) {
      options.push(token);
      if (VALUED.includes(token.slice(2)) && i + 1 < argv.length) options.push(argv[++i]);
    } else paths.push(token);
  }
  return { options, paths };
}

function main(argv) {
  const { options, paths } = splitArguments(argv);
  let parsed;
  try {
    parsed = parseOptions(options, VALUED, ["markdown", "check", "any-conditions"]);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (paths.length !== 2) {
    console.error("Give two reports or two directories: BEFORE AFTER. Use --help for usage.");
    return 2;
  }
  let ignore, limit, fields, only;
  try {
    ignore = commaList("ignore", args.ignore) ?? [];
    fields = commaList("fields", args.fields);
    only = commaList("only", args.only);
    limit = wholeNumber("limit", args.limit, 12, { min: 1 });
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  const dirs = paths.map((path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false);
  if (dirs[0] !== dirs[1]) {
    console.error("Give two report files or two directories, not one of each.");
    return 2;
  }
  let pairs, unpaired;
  if (dirs[0]) {
    const found = pairReports(paths[0], paths[1]);
    pairs = found.pairs;
    unpaired = [...found.only_before.map((n) => `${n} (before)`), ...found.only_after.map((n) => `${n} (after)`)];
    if (!pairs.length) {
      console.error(`No report in ${paths[0]} has a namesake in ${paths[1]}.`);
      return 2;
    }
  } else {
    pairs = [{ name: basename(paths[1]), before: paths[0], after: paths[1] }];
    unpaired = [];
  }
  const rows = pairs.map(({ name, before, after }) => {
    try {
      return { name, comparison: compareReports(readJson(before), readJson(after), { ignore, fields, only, limit }) };
    } catch (error) {
      return { name, error: error.message };
    }
  });
  if (args.markdown) process.stdout.write(comparisonMarkdown(rows, { unpaired }));
  else {
    for (const row of rows)
      process.stdout.write(
        row.error ? `${row.name}: ${row.error}\n` : comparisonText(row.comparison, { name: row.name }),
      );
    for (const name of unpaired) process.stdout.write(`${name}: on one side only\n`);
  }
  if (args.summary) appendFileSync(args.summary, `## Run comparison\n\n${comparisonMarkdown(rows, { unpaired })}\n`);
  if (args.json)
    writeArtifact(args.json, `${JSON.stringify({ format: COMPARISON_FORMAT, pairs: rows, unpaired }, null, 1)}\n`);
  const broken =
    rows.some((row) => row.error) || (!args["any-conditions"] && rows.some((row) => row.comparison?.conditions.length));
  if (broken) {
    if (rows.some((row) => row.comparison?.conditions.length) && !args["any-conditions"])
      console.error("Runs made under other conditions: pass --any-conditions to compare them anyway.");
    return 2;
  }
  if (args.check && (unpaired.length || rows.some((row) => !row.comparison.identical))) return 1;
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
