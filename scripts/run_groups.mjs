// Shared by the offline tools that read several saved reports at once (run_spread.mjs,
// driver_margin.mjs, heldout_report.mjs, run_gate.mjs): find the reports, say what each one is and
// check that a set of them was made under the same conditions. Nothing here drives or replays.
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { savedRunHeading } from "../static/js/bench/report.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { readJson, writeArtifact } from "./cli_tools.mjs";
import { comparableDrive, driveKey, reportKind, runConditions, wallSeconds } from "./compare_runs.mjs";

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

// Whether a report holds held-out routes: its config says so, it names a held-out seed, or a route
// ID carries one (bench/heldout.js). Such a report is only ever reported in aggregate.
export function isHeldout(report, kind = reportKind(report)) {
  const config = report.config ?? report.summary ?? {};
  const seeds = Array.isArray(config.seeds) ? config.seeds : [];
  const key = driveKey(kind);
  return Boolean(
    config.heldout ||
      HELDOUT_SEEDS.some((seed) => config.seed === seed || seeds.includes(seed)) ||
      report.results.some(
        (result) =>
          result.heldout === true || HELDOUT_SEEDS.some((seed) => String(key(result)).startsWith(`s${seed}-`)),
      ),
  );
}

// Why a report holds only part of its suite, or null for a complete one.
export function stopReason(report) {
  const marker = report.stopped || report.config?.stopped || report.summary?.stopped;
  if (typeof marker === "string") return marker;
  if (marker || report.results.some((result) => result.stopped)) return "run stopped early";
  return null;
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
    conditions: runConditions(report, kind),
    heading: savedRunHeading(report)?.conditions ?? [],
    heldout: isHeldout(report, kind),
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
