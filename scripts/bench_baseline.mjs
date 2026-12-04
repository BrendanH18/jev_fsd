// Compare a benchmark run with a saved one under the same conditions (AGENTS.md: after a change to
// physics, traffic, planner or router, rerun suite seed 1 and compare with the newest committed run in
// data/runs/). Used by `bench_node.mjs --baseline FILE|newest`.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { markdownTable } from "../static/js/bench/report.js";
import { driverScores } from "../static/js/bench/scores.js";
import { isMain, jsonDifferences, readJson } from "./cli_tools.mjs";

export const RUNS = fileURLToPath(new URL("../data/runs/", import.meta.url));
const RUN_NAME = /^\d{8}-\d{6}-[a-z0-9]+\.json$/;
const runtime = (engine) => String(engine ?? "").split(" ")[0];

// The config keys whose values differ between two runs, ignoring the engine's version (which is
// reported apart: results are only comparable within one JavaScript engine, docs/rules-baseline.md).
export function conditionDifferences(baseline, config) {
  const keys = [...new Set([...Object.keys(baseline ?? {}), ...Object.keys(config ?? {})])].filter(
    (key) => key !== "engine",
  );
  const differ = keys.filter((key) => JSON.stringify(baseline?.[key]) !== JSON.stringify(config?.[key])).sort();
  if (runtime(baseline?.engine) !== runtime(config?.engine)) differ.push("engine");
  return differ;
}

function usable(run) {
  return (
    run?.config &&
    typeof run.config === "object" &&
    Array.isArray(run.results) &&
    run.results.length > 0 &&
    !run.stopped &&
    run.results.every((result) => typeof result?.id === "string")
  );
}

// The runs in `directory` that git tracks: data/runs/ is gitignored, so an ordinary local run lands
// there too, and only a committed run is the reference (as build_results.py's committed_runs). Null
// outside a git checkout (a release archive), where every run there is what was shipped.
function trackedRuns(directory) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--", "."], {
      cwd: directory,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new Set(
      out
        .toString()
        .split("\0")
        .filter(Boolean)
        .map((path) => basename(path)),
    );
  } catch {
    return null;
  }
}

// The newest complete saved run (by its timestamped name) with the same conditions, or null. Under
// data/runs/ (the default) only committed runs count; `committed: false` takes every run there.
export function findBaseline(config, { directory = RUNS, committed = directory === RUNS } = {}) {
  let files;
  try {
    files = readdirSync(directory);
  } catch {
    return null;
  }
  const tracked = committed ? trackedRuns(directory) : null;
  if (tracked) files = files.filter((name) => tracked.has(name));
  for (const file of files
    .filter((name) => RUN_NAME.test(name))
    .sort()
    .reverse()) {
    let run;
    try {
      run = readJson(join(directory, file));
    } catch {
      continue;
    }
    // (a partial run, `--only` and the like, is never the newest full baseline)
    if (usable(run) && !run.manifest?.suite?.only && !conditionDifferences(run.config, config).length)
      return { path: join(directory, file), run };
  }
  return null;
}

// When no saved run matches: the newest complete committed run that differs from `config` in the
// fewest conditions, with those conditions, so the message says what to change (or what is missing).
// Null when there is no complete run at all.
export function nearestBaseline(config, { directory = RUNS, committed = directory === RUNS } = {}) {
  let files;
  try {
    files = readdirSync(directory);
  } catch {
    return null;
  }
  const tracked = committed ? trackedRuns(directory) : null;
  if (tracked) files = files.filter((name) => tracked.has(name));
  let best = null;
  for (const file of files
    .filter((name) => RUN_NAME.test(name))
    .sort()
    .reverse()) {
    let run;
    try {
      run = readJson(join(directory, file));
    } catch {
      continue;
    }
    if (!usable(run) || run.manifest?.suite?.only) continue;
    const differ = conditionDifferences(run.config, config);
    if (!best || differ.length < best.differ.length) best = { path: join(directory, file), differ };
  }
  return best;
}

// Read a named baseline and check it was run under these conditions.
export function readBaseline(path, config) {
  const run = readJson(path);
  if (!usable(run)) throw new Error(`${path} is not a complete saved benchmark run.`);
  const differ = conditionDifferences(run.config, config);
  if (differ.length) throw new Error(`${path} was run under other conditions (${differ.join(", ")}).`);
  return { path, run };
}

// Each driven route against the baseline's: `same`, `changed` (with the first differing fields) or
// `new` (the baseline did not drive it), then `missing` for a baseline route this run did not drive.
// `expected` limits the missing ones to a partial run's selection (null: a full run, all of them).
// Timings and diagnostics are left out by `comparable`.
export function baselineComparison({ path, run }, results, { comparable, canonicalJson, limit = 12, expected = null }) {
  const saved = new Map(run.results.map((result) => [result.id, result]));
  const driven = new Set(results.map((result) => result.id));
  const wanted = expected ? new Set(expected) : null;
  const missing = [...saved.keys()]
    .filter((id) => !driven.has(id) && (!wanted || wanted.has(id)))
    .map((id) => ({ id, status: "missing" }));
  const routes = results.map((result) => {
    if (!saved.has(result.id)) return { id: result.id, status: "new" };
    const differences = jsonDifferences(comparable(saved.get(result.id)), comparable(result), canonicalJson, {
      limit,
    });
    return differences.length ? { id: result.id, status: "changed", differences } : { id: result.id, status: "same" };
  });
  routes.push(...missing);
  const count = (status) => routes.filter((route) => route.status === status).length;
  // (the routes whose verdict moved, apart from the field-by-field list)
  const flipped = (pass) =>
    results
      .filter((result) => saved.has(result.id) && saved.get(result.id).pass === !pass && result.pass === pass)
      .map((result) => result.id);
  return {
    baseline: basename(path),
    newly_failing: flipped(false),
    newly_passing: flipped(true),
    baseline_engine: run.config.engine ?? null,
    same: count("same"),
    changed: count("changed"),
    new: count("new"),
    missing: count("missing"),
    routes,
  };
}

// List every complete baseline run in `directory` (newest first), with its key conditions,
// pass counts and display score. Under data/runs/ only tracked git files count by default.
export function listBaselines({ directory = RUNS, committed = directory === RUNS } = {}) {
  let files;
  try {
    files = readdirSync(directory);
  } catch {
    return [];
  }
  const tracked = committed ? trackedRuns(directory) : null;
  if (tracked) files = files.filter((name) => tracked.has(name));
  const out = [];
  for (const file of files
    .filter((name) => RUN_NAME.test(name))
    .sort()
    .reverse()) {
    let run;
    try {
      run = readJson(join(directory, file));
    } catch {
      continue;
    }
    if (!usable(run) || run.manifest?.suite?.only) continue;
    const c = run.config;
    const passed = run.results.filter((r) => r.pass).length;
    out.push({
      file,
      map: c.map ?? null,
      driver: c.brain ?? null,
      features: c.features ?? "bare",
      weather: c.weather ?? "dry",
      seed: c.seed ?? null,
      count: run.results.length,
      passed,
      score: driverScores(run.results).score,
      suite_version: run.suite_version ?? "legacy",
      engine: c.engine ?? null,
    });
  }
  return out;
}

export function baselinesMarkdown(rows) {
  return markdownTable(
    ["File", "Map", "Driver", "Preset", "Weather", "Seed", "Passed", "Score", "Suite", "Engine"],
    rows.map((row) => [
      row.file,
      row.map,
      row.driver,
      row.features,
      row.weather,
      row.seed,
      `${row.passed}/${row.count}`,
      row.score,
      row.suite_version,
      row.engine,
    ]),
    { numeric: ["Seed", "Passed", "Score"] },
  );
}

// Run on its own: compare a saved report with the newest committed run under its conditions,
// offline, as `bench_node.mjs --baseline newest` would have after driving it, or list baselines.
//   node --experimental-default-type=module scripts/bench_baseline.mjs REPORT [--check] [--markdown|--json]
//   node --experimental-default-type=module scripts/bench_baseline.mjs --list [--markdown|--json]
export async function main(argv) {
  const flags = new Set(argv.filter((arg) => arg.startsWith("--") || arg === "-h"));
  const paths = argv.filter((arg) => !arg.startsWith("--") && arg !== "-h");
  const known = new Set(["--check", "--list", "--markdown", "--json", "--help", "-h"]);
  const unknown = [...flags].filter((flag) => !known.has(flag));
  if (flags.has("--help") || flags.has("-h") || unknown.length) {
    console.log(
      [
        "Usage: node --experimental-default-type=module scripts/bench_baseline.mjs REPORT [--check] [--markdown|--json]",
        "       node --experimental-default-type=module scripts/bench_baseline.mjs --list [--markdown|--json]",
      ].join("\n"),
    );
    return unknown.length ? 2 : 0;
  }
  if (flags.has("--markdown") && flags.has("--json")) {
    console.error("Choose either --markdown or --json.");
    return 2;
  }
  if (flags.has("--list")) {
    if (paths.length || flags.has("--check")) {
      console.error("--list takes no report path or --check.");
      return 2;
    }
    const rows = listBaselines();
    if (flags.has("--json")) console.log(JSON.stringify(rows, null, 2));
    else if (flags.has("--markdown")) process.stdout.write(baselinesMarkdown(rows));
    else
      for (const row of rows)
        console.log(
          `${row.file} · ${row.map} · ${row.driver} · ${row.features} · ${row.weather} · seed ${row.seed} · ${row.passed}/${row.count} · score ${row.score ?? "—"} · ${row.suite_version} · ${row.engine ?? "—"}`,
        );
    return 0;
  }
  if (paths.length !== 1) {
    console.log(
      "Usage: node --experimental-default-type=module scripts/bench_baseline.mjs REPORT [--check] [--markdown|--json]",
    );
    return 2;
  }
  const check = flags.has("--check");
  const report = readJson(paths[0]);
  if (!usable(report)) throw new Error(`${paths[0]} is not a complete saved benchmark run.`);
  const baseline = findBaseline(report.config);
  if (!baseline) {
    const near = nearestBaseline(report.config);
    console.error(
      `No complete committed run in ${RUNS} matches ${paths[0]}${near ? `; the nearest, ${basename(near.path)}, differs in ${near.differ.join(", ")}` : ""}.`,
    );
    return 2;
  }
  const { canonicalJson, comparableResult } = await import("../static/js/brain/recording.js");
  const comparison = baselineComparison(baseline, report.results, { comparable: comparableResult, canonicalJson });
  if (flags.has("--json")) console.log(JSON.stringify(comparison, null, 2));
  else if (flags.has("--markdown")) {
    process.stdout.write(
      markdownTable(
        ["Baseline", "Engine", "Identical", "Changed", "New", "Missing", "Newly failing", "Newly passing"],
        [
          [
            comparison.baseline,
            comparison.baseline_engine,
            comparison.same,
            comparison.changed,
            comparison.new,
            comparison.missing,
            comparison.newly_failing.join(", ") || null,
            comparison.newly_passing.join(", ") || null,
          ],
        ],
        { numeric: ["Identical", "Changed", "New", "Missing"] },
      ),
    );
  } else {
    console.log(`baseline ${comparison.baseline} (${comparison.baseline_engine ?? "unknown engine"})`);
    for (const route of comparison.routes.filter((route) => route.status !== "same")) {
      console.log(`  ${route.status} ${route.id}`);
      for (const line of route.differences ?? []) console.log(`    ${line}`);
    }
    console.log(
      `${comparison.same} of ${report.results.length} routes identical${comparison.changed ? `, ${comparison.changed} changed` : ""}${comparison.new ? `, ${comparison.new} not in the baseline` : ""}${comparison.missing ? `, ${comparison.missing} not driven` : ""}${comparison.newly_failing.length ? `; newly failing ${comparison.newly_failing.join(", ")}` : ""}${comparison.newly_passing.length ? `; newly passing ${comparison.newly_passing.join(", ")}` : ""}`,
    );
  }
  return check && comparison.changed + comparison.new + comparison.missing > 0 ? 1 : 0;
}

if (isMain(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 2;
    },
  );
