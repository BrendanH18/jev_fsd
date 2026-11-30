// Rerun what a saved run failed: `bench_node.mjs --only-failed RUN.json` and `arena_node.mjs
// --only-failed RUN.json` select the routes or drives a report failed, after checking the report was
// made under the conditions of the run about to start (so the IDs name the same routes).
import { readJson } from "./cli_tools.mjs";

// The IDs `report` failed, in its order: `id` for a benchmark run, `challenge` for an arena run.
export function failedIds(report, kind) {
  const key = kind === "arena" ? "challenge" : "id";
  if (!report || !Array.isArray(report.results) || report.results.some((r) => typeof r?.[key] !== "string"))
    throw new Error(`not a saved ${kind === "arena" ? "arena" : "benchmark"} report`);
  return report.results.filter((result) => result.pass === false).map((result) => result[key]);
}

// Read a report for --only-failed and return its failed IDs, refusing one made under other conditions:
// `differ(report)` lists the conditions that differ from this run's.
export function rerunSelection(path, kind, differ) {
  let report;
  try {
    report = readJson(path);
  } catch (error) {
    throw new Error(`--only-failed: ${error.message}`);
  }
  let ids;
  try {
    ids = failedIds(report, kind);
  } catch (error) {
    throw new Error(`--only-failed: ${path} is ${error.message}.`);
  }
  const conditions = differ(report);
  if (conditions.length)
    throw new Error(`--only-failed: ${path} was run under other conditions (${conditions.join(", ")}).`);
  return ids;
}

// The conditions an arena report was made under that differ from a run about to start: its set, its
// track and its driver. `brain` is the driver's id, a local agent's included, so a report by another
// driver (built in or local) is never rerun as this one's.
export function arenaConditions(report, { set, track, brain }) {
  const s = report?.summary || {};
  return [
    ...(s.set !== set ? ["set"] : []),
    ...((s.track ?? "guarded") !== track ? ["track"] : []),
    ...(s.brain !== brain ? ["driver"] : []),
  ];
}
