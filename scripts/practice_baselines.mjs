// Look up historical built-in driver references for authored practice drives.
import { fileURLToPath } from "node:url";
import { driveScores, SCORES_VERSION } from "../static/js/bench/scores.js";
import { LEGACY_SUITE, suiteVersion } from "../static/js/bench/suite-version.js";
import { mapFingerprint } from "../static/js/brain/recording.js";
import { challengeById } from "../static/js/lab/challenges.js";
import { checkResults } from "../static/js/lab/results.js";
import { SUITES } from "./canonical_suite.mjs";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";
import { readPreparedMap } from "./drive_lab_maps.mjs";

const FORMAT = "jev-practice-baseline/1";
const DATE = "2026-11-21";
const ROOT = new URL("../", import.meta.url);
const INDEX = "data/results.json";
const drives = Object.keys(SUITES.v1.arena.drives);
const baselines = ["rules", "cautious"].flatMap((driver) =>
  ["guarded", "open"].map((track) => ({
    id: `${driver}-${track}`,
    driver,
    track,
    source: `data/results/${DATE}/${driver}-${track === "guarded" ? "arena" : "open"}.json`,
  })),
);
const profiles = new Map([
  ["setup", "Authored setup and map compatibility"],
  ["pace", "Completion, elapsed time and pace"],
  ["audit", "Audited outcome and driving incidents"],
  ["scores", "Benchmark score and measurement basis"],
  ["decisions", "Decision counts, fallbacks and track flags"],
]);

const views = baselines.flatMap((baseline) =>
  drives.flatMap((drive) =>
    Array.from(profiles, ([profile, label]) => ({
      id: `${baseline.id}/${drive}/${profile}`,
      baseline: baseline.id,
      drive,
      profile,
      label,
    })),
  ),
);
const byId = new Map(views.map((view) => [view.id, view]));
const read = (path) => readJson(fileURLToPath(new URL(path, ROOT)));

export function practiceBaselineCatalog({ baseline, drive, profile } = {}) {
  for (const [field, value] of Object.entries({ baseline, drive, profile })) {
    if (value !== undefined && !views.some((view) => view[field] === value)) {
      throw new Error(`Unknown ${field} ${JSON.stringify(value)}. Use --list to see valid selectors.`);
    }
  }
  return views.filter(
    (view) =>
      (baseline === undefined || view.baseline === baseline) &&
      (drive === undefined || view.drive === drive) &&
      (profile === undefined || view.profile === profile),
  );
}

function loadBaseline(baseline, index) {
  const { driver, track, source } = baseline;
  const matches = index.rows.filter((row) => row.sources.includes(source));
  const [publication] = matches;
  const { summary, manifest, results, ...report } = read(source);
  if (
    matches.length !== 1 ||
    publication.driver !== driver ||
    publication.track !== track ||
    publication.date !== DATE ||
    suiteVersion(publication) !== LEGACY_SUITE ||
    suiteVersion(report) !== LEGACY_SUITE ||
    manifest?.driver !== driver ||
    manifest.track !== track ||
    manifest.suite?.kind !== "arena" ||
    manifest.suite.set !== "all" ||
    manifest.source_dirty !== false ||
    manifest.source_commit !== publication.manifest?.source_commit ||
    manifest.engine !== publication.engine ||
    summary?.brain !== driver ||
    (summary.track ?? "guarded") !== track ||
    summary.set !== "all" ||
    summary.engine !== manifest.engine
  )
    throw new Error(`${source}: baseline publication and report provenance disagree.`);

  const published = new Map(publication.drives?.map((drive) => [drive.id, drive]));
  const archived = new Map(results?.map((drive) => [drive.challenge, drive]));
  if (
    published.size !== drives.length ||
    archived.size !== drives.length ||
    results?.length !== drives.length ||
    summary.drives !== drives.length ||
    publication.total !== drives.length ||
    summary.passed !== publication.passed ||
    results.filter((drive) => drive.pass).length !== summary.passed
  )
    throw new Error(`${source}: baseline report and publication must contain every archived drive once.`);

  for (const id of drives) {
    const result = archived.get(id);
    const cell = published.get(id);
    const setup = manifest.suite.drives?.[id];
    const map = manifest.maps?.[result?.map];
    if (
      !result ||
      !cell ||
      (result.track ?? "guarded") !== track ||
      result.stopped !== false ||
      !Array.isArray(result.failures) ||
      !Number.isSafeInteger(setup?.seed) ||
      setup.map !== result.map ||
      (setup.version !== undefined && setup.version !== result.version) ||
      !map?.fingerprint ||
      map.fingerprint !== cell.map_sha ||
      map.pack_version !== result.pack ||
      ["map", "version", "pack", "pass", "time_s", "flagged_choices"].some((field) => result[field] !== cell[field])
    )
      throw new Error(`${source}: baseline report and publication disagree for ${id}.`);
  }
  return { archived, published, manifest };
}

function compareFields(archived, current) {
  return Object.fromEntries(
    Object.entries(archived).map(([field, recorded]) => {
      const authored = current[field] ?? null;
      const relation =
        recorded === null || authored === null ? "unavailable" : recorded === authored ? "match" : "changed";
      return [field, { recorded, authored, relation }];
    }),
  );
}

function setupProfile(result, cell, manifest, authored, currentMap) {
  const current = authored ? currentMap(authored.map) : null;
  // Weather, time and parking requirements were not persisted by these historical reports.
  const identity = compareFields(
    {
      map: result.map,
      version: result.version,
      seed: manifest.suite.drives[result.challenge].seed,
      pack: result.pack,
      map_sha: cell.map_sha,
    },
    { map: authored?.map, version: authored ? (authored.version ?? 1) : null, seed: authored?.seed, ...current },
  );
  const relations = Object.values(identity).map(({ relation }) => relation);
  return {
    identity_status: relations.includes("changed")
      ? "changed"
      : relations.includes("unavailable")
        ? "incomplete"
        : "match",
    drive_identity: identity,
    authored_conditions: compareFields(
      { weather: result.weather ?? null, time: result.time ?? null, park: result.park ?? null },
      { weather: authored?.weather, time: authored?.time, park: authored ? Boolean(authored.park) : null },
    ),
  };
}

const measured = (value) => Number.isFinite(value) && value >= 0;
const per = (count, total, scale = 1) =>
  measured(count) && measured(total) && total > 0 ? Math.round((count * scale * 100) / total) / 100 : null;
const nullable = (value) => (measured(value) ? value : null);

function availableScore(result) {
  if (
    typeof result?.arrived !== "boolean" ||
    (!result.arrived && (!measured(result.progress) || result.progress > 1)) ||
    !["time_s", "distance_m", "rms_jerk", "hard_brakes", "max_lat_accel", "collisions", "safety_brakes"].every(
      (field) => measured(result[field]),
    ) ||
    !["min_ttc_s", "min_headway_s"].every((field) => result[field] === null || measured(result[field]))
  )
    return null;
  return driveScores(result);
}

function profileData(profile, result, cell, manifest, authored, currentMap) {
  switch (profile) {
    case "setup":
      return setupProfile(result, cell, manifest, authored, currentMap);
    case "pace":
      return {
        arrived: result.arrived ?? null,
        elapsed_s: result.time_s ?? null,
        distance_m: result.distance_m ?? null,
        average_kmh: per(result.distance_m, result.time_s, 3.6),
        reported_route_progress: result.progress ?? null,
        parked_within_kerb: result.parked ?? null,
      };
    case "audit":
      return {
        pass: result.pass,
        failures: result.failures,
        collisions: result.collisions ?? null,
        collisions_at_fault: result.at_fault ?? null,
        hard_brakes: result.hard_brakes ?? null,
        emergency_brake_interventions: result.safety_brakes ?? null,
        timed_clearance: Object.fromEntries(
          ["min_ttc_s", "min_headway_s"].map((field) => [
            field,
            { value: nullable(result[field]), recorded: Object.hasOwn(result, field) },
          ]),
        ),
      };
    case "scores":
      return {
        scores_version: SCORES_VERSION,
        archived_score: availableScore(result),
        archived_score_basis: "planner-snapshot-and-driven-distance",
        manual_comparison_method: null,
        manual_comparison_score: null,
      };
    case "decisions":
      return {
        decisions: result.decisions ?? null,
        decisions_per_minute: per(result.decisions, result.time_s, 60),
        rules_fallbacks: result.fallbacks ?? null,
        fallback_percent: per(result.fallbacks, result.decisions, 100),
        flagged_choices: result.flagged_choices ?? null,
        flagged_by_check: result.flagged_by_check ?? null,
        flagged_choices_per_1000_decisions: per(result.flagged_choices, result.decisions, 1000),
      };
    default:
      throw new Error(`Unknown profile ${JSON.stringify(profile)}.`);
  }
}

export function openPracticeBaselines() {
  const index = checkResults(read(INDEX));
  const cache = new Map();
  const mapCache = new Map();
  const currentMap = (map) => {
    if (!mapCache.has(map)) {
      const pack = readPreparedMap(map);
      mapCache.set(map, { pack: pack.pack_version, map_sha: mapFingerprint({ pack }) });
    }
    return mapCache.get(map);
  };
  return (id) => {
    const view = byId.get(id);
    if (!view) throw new Error(`Unknown view ${JSON.stringify(id)}. Use --list to find a view ID.`);
    const baseline = baselines.find(({ id }) => id === view.baseline);
    if (!cache.has(view.baseline)) cache.set(view.baseline, loadBaseline(baseline, index));
    const { archived, published, manifest } = cache.get(view.baseline);
    const authored = challengeById(view.drive);
    return {
      format: FORMAT,
      ...view,
      authored_title: authored?.title ?? null,
      provenance: {
        status: "historical",
        driver: baseline.driver,
        track: baseline.track,
        date: DATE,
        suite_version: LEGACY_SUITE,
        source_commit: manifest.source_commit,
        engine: manifest.engine,
        report: baseline.source,
        publication_index: INDEX,
      },
      evidence: profileData(
        view.profile,
        archived.get(view.drive),
        published.get(view.drive),
        manifest,
        authored,
        currentMap,
      ),
    };
  };
}

const USAGE = [
  "Usage: node scripts/practice_baselines.mjs --list [--baseline ID] [--drive ID] [--profile ID]",
  "       node scripts/practice_baselines.mjs --view BASELINE/DRIVE/PROFILE",
].join("\n");

if (isMain(import.meta.url)) {
  try {
    const { help, args } = parseOptions(process.argv.slice(2), ["baseline", "drive", "profile", "view"], ["list"]);
    const { list, view, ...filters } = args;
    if (help) console.log(USAGE);
    else {
      if (Boolean(list) === Boolean(view) || (view && Object.keys(filters).length)) throw new Error(USAGE);
      let output;
      if (list) {
        const ids = practiceBaselineCatalog(filters).map(({ id }) => id);
        output = { format: FORMAT, total: ids.length, views: ids };
      } else output = openPracticeBaselines()(view);
      console.log(JSON.stringify(output, null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
