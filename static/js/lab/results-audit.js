// Consistency checks and inventories of a results file that checkResults (lab/results.js) accepts:
// things that are valid JSON of the right shape and still wrong, such as a row the page can never
// show. The leaderboard lists them under Sources (ui/results-widgets.js); Node checks them in
// scripts/test_k3_leaderboard-demo_audit.mjs. Nothing here changes a result.
import { suiteVersion } from "../bench/suite-version.js";

const rowName = (row, index) => `Row ${index + 1} (${row.driver}, ${row.suite})`;

// [{ code, row, message }] for every inconsistency found; an empty list for a clean file.
export function resultWarnings(data, now = Date.now()) {
  const warnings = [];
  const warn = (code, index, message) => warnings.push({ code, row: index + 1, message });
  const maps = data.maps ?? {};
  data.rows.forEach((row, index) => {
    const name = rowName(row, index);
    if (!Object.hasOwn(data.drivers, row.driver))
      warn("unknown_driver", index, `${name} names a driver the file does not describe, so no table shows it.`);
    const rowMaps = [row.map, ...(row.drives ?? []).map((drive) => drive.map)].filter((map) => typeof map === "string");
    const missing = [...new Set(rowMaps.filter((map) => !Object.hasOwn(maps, map)))];
    if (missing.length)
      warn("unknown_map", index, `${name} uses a map missing from the catalog: ${missing.join(", ")}.`);
    if (Array.isArray(row.drives)) {
      const passed = row.drives.filter((drive) => drive.pass).length;
      if (row.drives.length !== row.total)
        warn("drive_count", index, `${name} reports ${row.total} drives and lists ${row.drives.length}.`);
      if (passed !== row.passed) warn("pass_count", index, `${name} reports ${row.passed} passes and lists ${passed}.`);
      const verdicts = new Map(row.drives.map((drive) => [drive.id, drive.pass]));
      for (const failure of row.failed ?? []) {
        if (!verdicts.has(failure.id))
          warn("failed_unlisted", index, `${name} explains a failure of "${failure.id}", which it does not list.`);
        else if (verdicts.get(failure.id))
          warn("failed_passed", index, `${name} explains a failure of "${failure.id}", which it lists as a pass.`);
      }
      const explained = new Set((row.failed ?? []).map((failure) => failure.id));
      const unexplained = row.drives
        .filter((drive) => !drive.pass && !explained.has(drive.id))
        .map((drive) => drive.id);
      if (unexplained.length)
        warn("failure_unexplained", index, `${name} gives no reason for failing: ${unexplained.join(", ")}.`);
    } else if (Array.isArray(row.failed) && row.failed.length > row.total - row.passed) {
      warn("failed_count", index, `${name} explains ${row.failed.length} failures of ${row.total - row.passed}.`);
    }
    if (row.date && Date.parse(row.date) > now + 86_400_000)
      warn("future_date", index, `${name} is dated ${row.date}, which is in the future.`);
    const shares = [row.model_share, row.local_share, row.fallback_share];
    if (shares.every(Number.isFinite) && Math.abs(shares.reduce((sum, share) => sum + share, 0) - 1) > 0.002)
      warn("decision_shares", index, `${name} has decision shares that do not add up to 1.`);
    if (row.recording && !row.sources.includes(row.recording) && !/\.json(?:\.gz)?$/.test(row.recording))
      warn("recording_type", index, `${name} names a recording that is not a JSON tape: ${row.recording}.`);
  });
  return warnings;
}

// What the file holds, for the line above the source list.
export function resultsDigest(data) {
  const versions = new Map();
  for (const row of data.rows) versions.set(suiteVersion(row), (versions.get(suiteVersion(row)) ?? 0) + 1);
  const dates = data.rows
    .map((row) => row.date)
    .filter(Boolean)
    .sort();
  return {
    rows: data.rows.length,
    drivers: Object.keys(data.drivers).length,
    maps: Object.keys(data.maps ?? {}).length,
    drives: data.rows.reduce((sum, row) => sum + (row.total || 0), 0),
    sources: new Set(data.rows.flatMap((row) => row.sources)).size,
    recordings: new Set(data.rows.map((row) => row.recording).filter(Boolean)).size,
    versions: Object.fromEntries(versions),
    oldest: dates[0] ?? null,
    newest: dates.at(-1) ?? null,
  };
}
export function digestText(digest) {
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  return [
    plural(digest.rows, "run"),
    plural(digest.drives, "drive"),
    plural(digest.drivers, "driver"),
    plural(digest.maps, "map"),
    plural(digest.sources, "source file"),
    plural(digest.recordings, "recording"),
  ].join(" · ");
}

// How many runs each suite version holds, for the suite picker's option labels.
export function suiteRunCounts(data) {
  const counts = new Map();
  for (const row of data.rows) counts.set(suiteVersion(row), (counts.get(suiteVersion(row)) ?? 0) + 1);
  return counts;
}

// The kind of a source file, from where the repository keeps it.
export const SOURCE_KINDS = {
  recording: "Recordings",
  result: "Published reports",
  submission: "Submissions",
  run: "Benchmark runs",
  other: "Other files",
};
export function sourceKind(path) {
  if (path.startsWith("data/recordings/")) return "recording";
  if (path.startsWith("data/results/")) return "result";
  if (path.startsWith("data/submissions/")) return "submission";
  if (path.startsWith("data/runs/")) return "run";
  return "other";
}

// Every source file with its kind and the number of runs that cite it, sorted by path.
export function sourceUsage(data) {
  const uses = new Map();
  for (const row of data.rows) for (const path of new Set(row.sources)) uses.set(path, (uses.get(path) ?? 0) + 1);
  return [...uses]
    .map(([path, runs]) => ({ path, kind: sourceKind(path), runs }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

// What to tell a visitor when the results cannot be loaded, from the error the loader threw.
export function loadErrorAdvice(error, online = true) {
  const message = String(error?.message ?? error ?? "");
  if (!online) return "This device is offline. Reconnect and retry.";
  if (/Not a results file|invalid|Invalid|unsupported/.test(message))
    return "The results file is not in the format this page reads. Rebuild it with scripts/build_results.py.";
  if (error?.status === 404 || /HTTP 404/.test(message))
    return "The results file is missing from this site. Rebuild the demo or restart the local server.";
  if (error?.status >= 500 || /HTTP 5\d\d/.test(message)) return "The server failed to answer. Retry in a moment.";
  if (error?.name === "TypeError" || /download|fetch|network/i.test(message))
    return "The download did not finish. Check the connection and retry.";
  return "Retry, and reload the page if it keeps failing.";
}
