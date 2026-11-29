// Compare a benchmark run with a saved one under the same conditions (AGENTS.md: after a change to
// physics, traffic, planner or router, rerun suite seed 1 and compare with the newest committed run in
// data/runs/). Used by `bench_node.mjs --baseline FILE|newest`.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { jsonDifferences, readJson } from "./cli_tools.mjs";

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
  return {
    baseline: basename(path),
    baseline_engine: run.config.engine ?? null,
    same: count("same"),
    changed: count("changed"),
    new: count("new"),
    missing: count("missing"),
    routes,
  };
}
