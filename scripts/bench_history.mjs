// Inspect tracked benchmark reports under the same measured conditions.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";
import { comparableDrive, reportKind, runConditions } from "./compare_runs.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ARCHIVE = /^data\/runs\/\d{8}-\d{6}-[a-z0-9]+\.json$/;
const FINGERPRINT = /^[0-9a-f]{16}$/;
const METRICS = ["time_s", "distance_m", "min_gap_m", "min_ttc_s", "rms_jerk", "safety_brakes", "fallbacks"];
const MAX_BYTES = 8 * 1024 ** 2;
const same = (a, b) => canonicalJson(a ?? null) === canonicalJson(b ?? null);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

function revisionGit(args) {
  return execFileSync("git", args, { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], maxBuffer: MAX_BYTES });
}

function archiveAt(revision) {
  const commit = revisionGit(["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`])
    .toString()
    .trim();
  const files = revisionGit(["ls-tree", "-r", "--name-only", "-z", commit, "--", "data/runs/"])
    .toString()
    .split("\0")
    .filter((path) => ARCHIVE.test(path))
    .sort()
    .reverse();
  return { commit, files };
}

function evidence(report) {
  if (reportKind(report) !== "bench") throw new Error("Expected a saved benchmark report.");
  const { config, manifest, results } = report;
  if (
    config.heldout ||
    HELDOUT_SEEDS.includes(config.seed) ||
    (Array.isArray(config.seeds) && config.seeds.some((seed) => HELDOUT_SEEDS.includes(seed))) ||
    results.some((row) => row.heldout === true || HELDOUT_SEEDS.some((seed) => row.id.startsWith(`s${seed}-`)))
  )
    return { status: "held-out" };
  const suite = manifest?.suite;
  if (report.stopped || config.stopped || suite?.only || results.some((row) => row.stopped))
    return { status: "incomplete" };
  const { map, seed, count, brain, engine } = config;
  if (
    ![map, brain].every((value) => typeof value === "string" && value.trim()) ||
    !Number.isSafeInteger(seed) ||
    seed < 0 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    results.length !== count
  )
    return { status: "incomplete" };
  const rows = new Map();
  for (const row of results) {
    if (
      !row.id.trim() ||
      rows.has(row.id) ||
      typeof row.pass !== "boolean" ||
      !Array.isArray(row.failures) ||
      row.failures.some((reason) => typeof reason !== "string" || !reason.trim()) ||
      row.pass !== (row.failures.length === 0)
    )
      throw new Error("Expected distinct benchmark drives with consistent verdicts and failure lists.");
    rows.set(row.id, row);
  }
  if (!manifest) return { status: "unverified" };
  const mapSha = manifest.maps?.[map]?.fingerprint;
  const routeSha = suite?.route_sha;
  if (![mapSha, routeSha].every((value) => typeof value === "string" && FINGERPRINT.test(value)))
    return { status: "unverified" };
  const ids = [...rows.keys()].sort();
  const suiteIds = Array.isArray(suite.ids) ? [...suite.ids].sort() : null;
  const generated = Array.isArray(suite.generated_ids) ? [...suite.generated_ids].sort() : null;
  if (
    suite.kind !== "bench" ||
    !same(suite.config, config) ||
    !same(ids, suiteIds) ||
    !same(ids, generated) ||
    manifest.driver !== brain ||
    manifest.engine !== engine ||
    manifest.track !== (config.track ?? "guarded") ||
    manifest.suite_version !== report.suite_version
  )
    throw new Error("The benchmark manifest disagrees with its report.");
  if (
    typeof engine !== "string" ||
    !engine.trim() ||
    typeof manifest.engine_version !== "string" ||
    !manifest.engine_version.trim()
  )
    return { status: "unverified" };
  return {
    status: "fingerprinted",
    rows,
    conditions: {
      ...runConditions(report, "bench"),
      engine,
      engine_version: manifest.engine_version,
      suite_version: report.suite_version,
      map_fingerprint: mapSha,
      route_fingerprint: routeSha,
      driver_model: manifest.model ?? null,
      prompt_fingerprint: manifest.prompt_hash ?? null,
    },
    source: { commit: manifest.source_commit ?? null, dirty: manifest.source_dirty ?? null },
  };
}

function contextDifferences(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().filter((key) => !same(a[key], b[key]));
}

function readArchived(commit, path) {
  let bytes;
  try {
    bytes = revisionGit(["cat-file", "blob", `${commit}:${path}`]);
    const report = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const entry = evidence(report);
    if (entry.status === "held-out") return entry;
    return {
      path,
      sha256: hash(bytes),
      ...entry,
      ...(entry.rows ? { contentHash: hash(canonicalJson(report)) } : {}),
    };
  } catch (error) {
    return { path, status: "invalid", ...(bytes ? { sha256: hash(bytes) } : {}), detail: error.message };
  }
}

function scanArchive(revision) {
  const { commit, files } = archiveAt(revision);
  const entries = [];
  let heldOut = 0;
  for (const path of files) {
    const entry = readArchived(commit, path);
    if (entry.status === "held-out") heldOut++;
    else entries.push(entry);
  }
  return { commit, entries, heldOut };
}

export function benchmarkArchive(revision = "HEAD") {
  const { commit, entries, heldOut } = scanArchive(revision);
  const groups = new Map();
  const excluded = [];
  for (const { rows, contentHash: _contentHash, conditions, ...entry } of entries) {
    if (!rows) {
      excluded.push(entry);
      continue;
    }
    const driveIds = [...rows.keys()].sort();
    const key = canonicalJson({ conditions, driveIds });
    if (!groups.has(key)) groups.set(key, { conditions, drive_ids: driveIds, reports: [] });
    const { status: _status, ...report } = entry;
    groups.get(key).reports.push(report);
  }
  return {
    format: "jev-benchmark-archive/1",
    archive_commit: commit,
    held_out_files: heldOut,
    cohorts: [...groups.values()],
    excluded,
  };
}

function sample(row, path, reference) {
  return {
    path,
    pass: row.pass,
    failures: [...new Set(row.failures)].sort(),
    changed: !same(comparableDrive(row), comparableDrive(reference)),
    measurements: Object.fromEntries(METRICS.map((field) => [field, Number.isFinite(row[field]) ? row[field] : null])),
  };
}

function routeHistory(id, reference, matches, referencePath) {
  const archive = matches.map(({ path, rows }) => sample(rows.get(id), path, reference));
  const current = sample(reference, referencePath, reference);
  const reasons = new Map();
  for (const entry of archive) for (const reason of entry.failures) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  const archivedFailures = archive.filter((entry) => !entry.pass).length;
  return {
    id,
    reference: current,
    archive,
    archived_passes: archive.length - archivedFailures,
    archived_failures: archivedFailures,
    failure_frequency: Object.fromEntries([...reasons].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
    verdict_change:
      !archive.length || archive[0].pass === current.pass ? null : current.pass ? "recovered" : "regressed",
  };
}

export function benchmarkHistory(referencePath, { revision = "HEAD", id } = {}) {
  const referenceReport = readJson(referencePath, { maxBytes: MAX_BYTES });
  const reference = evidence(referenceReport);
  if (reference.status !== "fingerprinted")
    throw new Error(
      `A complete tuned benchmark reference with matching map and route fingerprints is required (${reference.status}).`,
    );
  const ids = id === undefined ? [...reference.rows.keys()] : [id];
  if (id !== undefined && !reference.rows.has(id)) throw new Error(`Unknown reference drive ${JSON.stringify(id)}.`);
  const { commit, entries, heldOut } = scanArchive(revision);
  const referenceHash = hash(canonicalJson(referenceReport));
  const referenceIds = [...reference.rows.keys()].sort();
  const matches = [];
  const inventory = [];
  for (const { rows, contentHash, conditions, ...entry } of entries) {
    if (!rows) inventory.push(entry);
    else if (contentHash === referenceHash) inventory.push({ ...entry, status: "reference-copy" });
    else {
      const differences = contextDifferences(reference.conditions, conditions);
      if (!same(referenceIds, [...rows.keys()].sort())) differences.push("drive_ids");
      if (differences.length) inventory.push({ ...entry, status: "different-conditions", differences });
      else {
        inventory.push({ ...entry, status: "matched" });
        matches.push({ path: entry.path, rows });
      }
    }
  }
  const drives = ids.map((drive) => routeHistory(drive, reference.rows.get(drive), matches, referencePath));
  return {
    format: "jev-benchmark-history/1",
    reference: { path: referencePath, canonical_sha256: referenceHash, source: reference.source },
    archive_commit: commit,
    conditions: reference.conditions,
    coverage: {
      archived_files: entries.length + heldOut,
      held_out_files: heldOut,
      matched_files: matches.length,
      drives: drives.length,
    },
    latest_match: matches[0]?.path ?? null,
    inventory,
    drives,
  };
}

function cli(argv) {
  const { help, args } = parseOptions(argv, ["reference", "revision", "drive"], ["check", "inventory"]);
  if (help) {
    console.log(
      "Usage: node --experimental-default-type=module scripts/bench_history.mjs (--inventory | --reference REPORT [--drive ID] [--check]) [--revision COMMIT]",
    );
    return 0;
  }
  if (args.inventory) {
    if (args.reference || args.drive || args.check) throw new Error("--inventory accepts only --revision.");
    console.log(JSON.stringify(benchmarkArchive(args.revision), null, 2));
    return 0;
  }
  if (!args.reference) throw new Error("--reference needs a saved, complete tuned benchmark report.");
  const report = benchmarkHistory(args.reference, { revision: args.revision, id: args.drive });
  console.log(JSON.stringify(report, null, 2));
  if (!args.check) return 0;
  if (!report.latest_match) return 2;
  return report.drives.some((drive) => drive.verdict_change === "regressed") ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = cli(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
