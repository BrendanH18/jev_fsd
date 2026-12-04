// Shared by the offline tools that read several saved reports at once (run_spread.mjs,
// driver_margin.mjs, heldout_report.mjs, run_gate.mjs): find the reports, say what each one is and
// check that a set of them was made under the same conditions. Nothing here drives or replays.
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { isHeldoutRun, isWholeHeldoutSet } from "../static/js/bench/heldout.js";
import { decidedByTotals } from "../static/js/bench/metrics.js";
import { savedRunHeading } from "../static/js/bench/report.js";
import { driverScores } from "../static/js/bench/scores.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { readJson, writeArtifact } from "./cli_tools.mjs";
import { comparableDrive, driveKey, reportKind, runConditions, stopReason, wallSeconds } from "./compare_runs.mjs";
import { names as packs } from "./drive_lab_maps.mjs";

// Options anywhere among the paths: `valued` options take the next token, `--` ends the options.
export function splitCli(argv, valued) {
  const options = [];
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--") {
      paths.push(...argv.slice(i + 1));
      break;
    }
    if (token === "-h" || (token.startsWith("--") && token.length > 2)) {
      options.push(token);
      const next = argv[i + 1];
      if (valued.includes(token.slice(2)) && next !== undefined && !next.startsWith("--")) options.push(argv[++i]);
    } else paths.push(token);
  }
  return { options, paths };
}

// The bundled map a pack hash stands for: the benchmark page saves the hash, the runners the preset id.
const MAPS = new Map(Object.entries(packs).map(([id, hash]) => [hash, id]));
export const mapId = (map) => MAPS.get(map) ?? map;

// `runConditions` written one way whichever tool saved the report: a preset id instead of its pack's
// hash (and then no bounds, which the preset decides), and the defaults older reports left out.
function conditionsOf(report, kind) {
  const conditions = runConditions(report, kind);
  if (kind !== "bench") return conditions;
  const out = { ...conditions, map: mapId(conditions.map), features: conditions.features ?? "bare" };
  if (out.map in packs) delete out.bbox;
  return out;
}

// What one saved report is: its kind, driver, conditions, whether it is held out or stopped, and a
// hash of everything its drives measured (timings and provenance aside), equal for two reports
// whose drives played out identically.
export function describeReport(report, name) {
  const kind = reportKind(report);
  if (!kind || !report.results.length) throw new Error(`${name} is not a saved benchmark or arena report.`);
  const key = driveKey(kind);
  const ids = report.results.map(key);
  if (new Set(ids).size !== ids.length) throw new Error(`${name} repeats a drive ID.`);
  return {
    name,
    report,
    kind,
    driver: String((kind === "bench" ? report.config.brain : report.summary.brain) ?? "unknown"),
    conditions: conditionsOf(report, kind),
    heading: (savedRunHeading(report)?.conditions ?? []).map(mapId),
    heldout: isHeldoutRun(report),
    stopped: stopReason(report),
    wall_s: wallSeconds(report),
    content: canonicalJson(report.results.map((result) => [key(result), comparableDrive(result)])),
  };
}

// The saved reports named by `paths`: a file (.json or .json.gz), `-` for stdin, or a directory,
// which stands for the reports in it by file name. Each comes back described (describeReport).
export function loadReports(paths) {
  const files = paths.flatMap((path) =>
    path !== "-" && statSync(path, { throwIfNoEntry: false })?.isDirectory()
      ? readdirSync(path)
          .filter((name) => /\.json(?:\.gz)?$/.test(name) && statSync(join(path, name)).isFile())
          .sort()
          .map((name) => join(path, name))
      : [path],
  );
  const names = new Set();
  return files.map((path) => {
    let name = path === "-" ? "stdin" : basename(path);
    // (two directories may hold a file of the same name: keep the names apart)
    if (names.has(name)) name = path;
    names.add(name);
    return describeReport(path === "-" ? readStdin() : readJson(path), name);
  });
}

function readStdin() {
  try {
    const bytes = readFileSync(0);
    const json = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch (error) {
    throw new Error(`Cannot read stdin: ${error.message}`, { cause: error });
  }
}

// The conditions that differ anywhere among `entries` (described reports), by name. `ignore` leaves
// conditions out: the driver for a comparison between drivers, the seeds for tuned against held out.
export function differingConditions(entries, ignore = []) {
  const keys = new Set(entries.flatMap((entry) => Object.keys(entry.conditions)));
  const differ = [];
  for (const key of [...keys].sort()) {
    if (ignore.includes(key)) continue;
    const values = new Set(entries.map((entry) => canonicalJson(entry.conditions[key] ?? null)));
    if (values.size > 1) differ.push(key);
  }
  return differ;
}

// The conditions that follow from the choice of driver: the page saves a model's name and address.
export const DRIVER_CONDITIONS = ["brain", "model", "driver", "endpoint"];

// Refuse to hold `entry` against `reference` (two described reports, of any drivers) when they drove
// other conditions or other drives.
export function requireSameRun(entry, reference) {
  const differ =
    entry.kind === reference.kind ? differingConditions([entry, reference], DRIVER_CONDITIONS) : ["kind of report"];
  const ids = ({ kind, report }) => report.results.map(driveKey(kind)).sort().join("\n");
  if (ids(entry) !== ids(reference)) differ.push("drives");
  if (differ.length)
    throw new Error(
      `${entry.name} and ${reference.name} differ in their ${differ.join(", ")}: pass --any-conditions to compare them anyway.`,
    );
}

// The described reports grouped by driver, in order of first appearance.
export function groupByDriver(entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (!groups.has(entry.driver)) groups.set(entry.driver, []);
    groups.get(entry.driver).push(entry);
  }
  return groups;
}

// Keep only the described reports matching any supplied condition filters (driver, map, weather,
// features, track, suite). Useful when pointing an offline tool at a shared directory such as data/runs/.
export function filterReports(entries, { driver, map, weather, features, track, suite } = {}) {
  return entries.filter((entry) => {
    const c = entry.conditions || {};
    if (driver !== undefined && entry.driver !== driver) return false;
    if (map !== undefined && c.map !== map) return false;
    if (weather !== undefined && (c.weather ?? "dry") !== weather) return false;
    if (features !== undefined && (c.features ?? "bare") !== features) return false;
    if (track !== undefined && (c.track ?? "guarded") !== track) return false;
    if (suite !== undefined && (entry.report.suite_version ?? "legacy") !== suite) return false;
    return true;
  });
}

// Held-out results are read only as a map's whole set (docs/rules-baseline.md): a part of it would
// single out routes.
export const partialHeldout = (entry) =>
  entry.heldout && !isWholeHeldoutSet(entry.report.results, entry.conditions.map);
export function requireWholeHeldout(entries) {
  for (const entry of entries)
    if (partialHeldout(entry))
      throw new Error(`${entry.name} holds only some of the held-out routes: they are read as the map's whole set.`);
}

const sum = (results, field) => results.reduce((total, result) => total + (Number(result[field]) || 0), 0);
// The total of a field over `results`, or null when any of them did not record it.
export const recordedTotal = (results, field) =>
  results.length && results.every((result) => Number.isFinite(result[field])) ? sum(results, field) : null;

// The display scores of saved `results`, or null when they do not record what a score is made of: arena
// reports before 21 November 2026 saved no distance or ride measurements, which would otherwise score as
// a car that never moved and never jerked.
export function savedScores(results) {
  const recorded = (field) => results.some((result) => Number.isFinite(result[field]));
  return ["distance_m", "rms_jerk", "max_lat_accel"].every(recorded) ? driverScores(results) : null;
}
export function requireScores(entries) {
  for (const entry of entries)
    if (!savedScores(entry.report.results))
      throw new Error(`${entry.name} records no scores: it has no distance or ride measurements.`);
}
export const driveScore = (result) => savedScores([result])?.score ?? null;

// The audited violations a pass forbids, by the failure each one gives.
const VIOLATIONS = {
  collisions: "collision",
  red_lights: "red light",
  stop_signs: "stop sign",
  failed_to_yield: "failed to yield",
};
// How many audited violations `results` hold. Arena reports save most of them only as a failure, which
// tells none from some but not how many: the count is then null, never 0.
export function violationCount(results) {
  let total = 0;
  for (const result of results)
    for (const [field, failure] of Object.entries(VIOLATIONS)) {
      if (Number.isFinite(result[field])) total += result[field];
      else if (!result.pass && (!Array.isArray(result.failures) || result.failures.includes(failure))) return null;
    }
  return total;
}

// Who made the decisions of `results`: the model's and the fallbacks' shares, or nulls for a driver
// that records neither. Arena reports save each drive's shares without the counts behind them.
export function decisionShares(results) {
  const counted = decidedByTotals(results);
  if (counted.model_share !== undefined)
    return { model_share: counted.model_share, fallback_share: counted.fallback_share };
  const shared = results.filter((result) => Number.isFinite(result.model_share) && result.decisions > 0);
  const decisions = sum(shared, "decisions");
  const share = (field) =>
    decisions
      ? Math.round((shared.reduce((total, result) => total + result[field] * result.decisions, 0) / decisions) * 1000) /
        1000
      : null;
  return { model_share: share("model_share"), fallback_share: share("fallback_share") };
}

// The drive IDs every one of `entries` holds, in the first report's order.
export function matchedDrives(entries) {
  if (!entries.length) return [];
  const sets = entries.map((entry) => new Set(entry.report.results.map(driveKey(entry.kind))));
  return [...sets[0]].filter((id) => sets.every((set) => set.has(id)));
}

// Write an analysis as JSON: to stdout for `-`, gzipped for a name ending .gz, else as text.
export function writeJsonReport(file, value) {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (file === "-") process.stdout.write(text);
  else writeArtifact(file, text, { gzip: file.endsWith(".gz") });
}

export function appendText(file, text) {
  try {
    appendFileSync(file, text);
  } catch (error) {
    throw new Error(`Cannot append to ${file}: ${error.message}`, { cause: error });
  }
}

// A number with a fixed number of decimals, or a dash for none.
export const shown = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : "—");
// "12" for a range of one value, "9 to 12" otherwise.
export const rangeText = (stats, digits = 0) =>
  !stats
    ? "—"
    : stats.min === stats.max
      ? shown(stats.min, digits)
      : `${shown(stats.min, digits)} to ${shown(stats.max, digits)}`;
