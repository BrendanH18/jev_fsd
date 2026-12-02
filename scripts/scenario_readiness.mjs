// Capture authored setup evidence without starting the simulator or a model.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { suiteVersion } from "../static/js/bench/suite-version.js";
import { canonicalJson, hashText, mapFingerprint } from "../static/js/brain/recording.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeConfig, challengeScenario } from "../static/js/lab/challenges.js";
import { checkResults } from "../static/js/lab/results.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { cumulative, MapData } from "../static/js/map/mapdata.js";
import { FEATURES, FEATURE_OPTIONS } from "../static/js/sim/features/index.js";
import { parseHour } from "../static/js/sim/world-clock.js";
import { activeSuite, authoredDrive, SUITES } from "./canonical_suite.mjs";
import { checkFiles, commaList, isMain, jsonDifferences, parseOptions, readJson, writeArtifact } from "./cli_tools.mjs";
import { readPreparedMap } from "./drive_lab_maps.mjs";
import { source } from "./run_manifest.mjs";

const FORMAT = "jev-scenario-readiness/1";
const ROOT = new URL("../", import.meta.url);
const RESULTS_PATH = "data/results.json";
const ROSTER = [
  ...CHALLENGES.map((drive) => ({ drive, kind: "challenge" })),
  ...ROAD_TESTS.map((drive) => ({ drive, kind: "road-test" })),
  ...COMPOUND_DRIVES.map((drive) => ({ drive, kind: "compound" })),
];
const EDITORIAL = ["title", "description", "lesson", "icon", "difficulty", "style", "region"];
const MAP_LAYERS = new Map([
  ["buslanes", "buslanes"],
  ["bridges", "bridges"],
  ["calming", "calming"],
  ["calmingGrid", "calming"],
  ["calmingSpans", "calming"],
  ["contraflow", "contraflow"],
  ["crosswalks", "crossings"],
  ["driveways", "driveways"],
  ["parks", "parks"],
  ["parkSpans", "parks"],
  ["pxos", "crossings"],
  ["rail", "rail"],
  ["redTurns", "restrictions"],
  ["restrictions", "restrictions"],
  ["scrambles", "scrambles"],
  ["transit", "transit"],
  ["zones", "zones"],
  ["zoneSpans", "zones"],
]);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const fingerprint = (value) => hashText(canonicalJson(value));
const round = (value) => Number(value.toFixed(3));

function servingMapMetadata() {
  // The canonical fingerprints include these two fields that the server and demo add to the pack.
  const code = `
import json
from jev.config import PRESET_BBOXES
from jev.maps import MAP_CATALOG
print(json.dumps({
    item["id"]: {"routing_bbox": PRESET_BBOXES[item["id"]], "utc_offset": item["utc_offset"]}
    for item in MAP_CATALOG
}))
`;
  return JSON.parse(execFileSync("python3", ["-c", code], { cwd: ROOT, encoding: "utf8" }));
}

function captureRecipe(map, drive) {
  const accessed = new Set();
  const view = new Proxy(map, {
    get(target, property, receiver) {
      if (MAP_LAYERS.has(property)) accessed.add(MAP_LAYERS.get(property));
      return Reflect.get(target, property, receiver);
    },
  });
  const { id, start, route, goal, tags, traffic_seed, ...placement } = challengeScenario(view, drive);
  const length = cumulative(route.polyline).at(-1);
  const goalOffset = Math.hypot(goal[0] - route.polyline.at(-1)[0], goal[1] - route.polyline.at(-1)[1]);
  const startLane = map.lane(start.edge, start.lane);
  const issues = [];
  if (id !== drive.id) issues.push("recipe-drive-id");
  if (traffic_seed !== drive.seed) issues.push("recipe-traffic-seed");
  if (!startLane || !Number.isFinite(start.s) || start.s < 0 || start.s > startLane.length)
    issues.push("start-station");
  if (!Number.isFinite(length) || length <= 100) issues.push("route-length");
  if (!Number.isFinite(goalOffset) || goalOffset > 5) issues.push("goal-route-offset");
  return {
    projection: {
      id,
      start,
      goal,
      traffic_seed,
      route: {
        edges: route.edges,
        lanes: route.lanes,
        turns: route.turns,
        start_s: route.start_s,
        goal_s: route.goal_s,
        points: route.polyline.length,
        geometry_fingerprint: fingerprint(route.polyline),
        length_m: round(length),
        goal_offset_m: round(goalOffset),
      },
      placement,
      tags,
    },
    layers_read: [...accessed]
      .sort()
      .map((key) => ({ layer: key, version: map.pack[key]?.[`${key}_version`] ?? null })),
    issues,
  };
}

function setupComparison(current, reference) {
  const fields = Object.entries(reference).map(([key, frozen]) => {
    const authored = current[key] ?? null;
    const saved = frozen ?? null;
    return {
      field: key,
      authored,
      reference: saved,
      status: authored === null || saved === null ? "unavailable" : authored === saved ? "match" : "changed",
    };
  });
  return {
    status: fields.some((field) => field.status === "changed")
      ? "different-setup"
      : fields.some((field) => field.status === "unavailable")
        ? "incomplete"
        : "matching-setup",
    fields,
  };
}

function suiteRoster(drive, current) {
  return Object.values(SUITES).map((suite) => {
    const reference = suite.arena.drives[drive.id];
    if (!reference) return { version: suite.version, status: "outside-roster" };
    return {
      version: suite.version,
      ...setupComparison(current, { ...reference, map_fingerprint: suite.maps[reference.map] }),
    };
  });
}

function publicationsFor(drive, current, index) {
  return index.rows.flatMap((run) => {
    if (!["challenges", "open", "pilot"].includes(run.suite)) return [];
    const entry = run.drives.find((item) => item.id === drive.id);
    if (!entry) return [];
    const reference = run.manifest?.suite?.drives?.[drive.id];
    return [
      {
        driver: run.driver,
        suite: run.suite,
        track: run.track ?? (run.suite === "open" ? "open" : "guarded"),
        date: run.date ?? null,
        suite_version: suiteVersion(run),
        source_commit: run.manifest?.source_commit ?? run.replay_source_commit ?? null,
        sources: run.sources,
        ...setupComparison(current, {
          map: entry.map,
          seed: reference?.seed ?? entry.seed,
          version: entry.version,
          pack: entry.pack,
          map_fingerprint: entry.map_sha,
          ...(entry.weather !== undefined && { weather: entry.weather }),
          ...(entry.time !== undefined && { time: entry.time }),
        }),
      },
    ];
  });
}

function registeredOptions(drive) {
  return FEATURES.filter((feature) => Boolean(drive[feature.key]) || (feature.key === "hazards" && drive.hidden)).map(
    (feature) => ({
      option: feature.key,
      value: feature.key === "hazards" ? drive.hidden || drive.hazards : drive[feature.key],
      accepts_world_option: FEATURE_OPTIONS.includes(feature.key),
      creates_fleet_state: Boolean(feature.buildFleet),
      audit_metric: feature.metric?.name ?? null,
      failure_reason: feature.metric?.failure ?? feature.verdict?.failure ?? null,
    }),
  );
}

async function scenarioDetails({ drive, kind }, definitions, index, readMap) {
  const config = challengeConfig(drive);
  const teaching = Object.fromEntries(
    EDITORIAL.filter((key) => Object.hasOwn(drive, key)).map((key) => [key, drive[key]]),
  );
  const definition = Object.fromEntries(Object.entries(drive).filter(([key]) => !EDITORIAL.includes(key)));
  const module_path = kind === "road-test" ? "static/js/lab/road-tests.js" : `static/js/lab/challenges/${drive.id}.js`;
  const issues = [];
  const peers = definitions.filter(({ drive: other }) => other.id !== drive.id && other.hazard === drive.hazard);
  const repeatedLesson = definitions.filter(
    ({ drive: other }) => other.id !== drive.id && other.lesson === drive.lesson,
  );
  let mapIdentity = null;
  let recipe = null;
  try {
    const { map, fingerprint: mapHash } = readMap(drive.map);
    mapIdentity = { pack: map.pack.pack_version, map_fingerprint: mapHash };
    recipe = captureRecipe(map, drive);
    const repeated = captureRecipe(map, drive);
    recipe.deterministic = canonicalJson(recipe.projection) === canonicalJson(repeated.projection);
    if (!recipe.deterministic) issues.push("recipe-varied");
    issues.push(...recipe.issues);
  } catch (error) {
    issues.push("recipe-build-failed");
    recipe = { error: error.message };
  }
  const current = { ...authoredDrive(drive), ...mapIdentity, weather: config.weather, time: config.time };
  const suites = suiteRoster(drive, current);
  const active = suites.find(({ version }) => version === activeSuite.version);
  if (active.status === "different-setup" || active.status === "incomplete") issues.push("canonical-setup");
  if (kind !== "compound" && active.status === "outside-roster") issues.push("outside-canonical-roster");
  const module = await import(new URL(module_path, ROOT));
  return {
    id: drive.id,
    kind,
    teaching,
    definition,
    config,
    local_start_hour: parseHour(config.time, NaN),
    map: mapIdentity,
    features: registeredOptions(drive),
    module: {
      path: module_path,
      file_fingerprint: hashText(readFileSync(new URL(module_path, ROOT), "utf8")),
      implements_install: typeof (module.install ?? module.installRoadTest) === "function",
      implements_step: typeof module.step === "function",
    },
    related_scenarios: peers.map(({ drive: other }) => ({ id: other.id, map: other.map, lesson: other.lesson })),
    repeated_lesson: repeatedLesson.map(({ drive: other }) => other.id),
    suites,
    publications: publicationsFor(drive, current, index),
    recipe,
    issues,
  };
}

export async function captureReadiness(index, { ids = null, loadMap, roster = ROSTER } = {}) {
  checkResults(index);
  const byId = new Map(roster.map((entry) => [entry.drive.id, entry]));
  const chosen = ids
    ? ids.map((id) => {
        const entry = byId.get(id);
        if (!entry) throw new Error(`Unknown authored drive: ${id}.`);
        return entry;
      })
    : roster;
  const mapMetadata = loadMap ? null : servingMapMetadata();
  const maps = new Map();
  const readMap = (id) => {
    if (!maps.has(id)) {
      const map = loadMap ? loadMap(id) : new MapData({ ...readPreparedMap(id), ...mapMetadata[id] });
      maps.set(id, { map, fingerprint: mapFingerprint(map) });
    }
    return maps.get(id);
  };
  const scenarios = await Promise.all(chosen.map((entry) => scenarioDetails(entry, roster, index, readMap)));
  const missing = ids ? [] : Object.keys(activeSuite.arena.drives).filter((id) => !byId.has(id));
  return {
    format: FORMAT,
    scope: ids ? "selected" : "roster",
    active_suite: activeSuite.version,
    ...source(),
    coverage: {
      scenarios: scenarios.length,
      maps: maps.size,
      canonical_members: scenarios.filter((row) =>
        row.suites.some(({ version, status }) => version === activeSuite.version && status !== "outside-roster"),
      ).length,
      archived_rows: scenarios.reduce((sum, row) => sum + row.publications.length, 0),
      deterministic_recipes: scenarios.filter((row) => row.recipe.deterministic).length,
    },
    missing_from_registry: missing,
    scenarios,
    admission: {
      lesson_novelty: "requires-review",
      feature_interface: "requires-source-diff",
      bare_and_existing_arena: "requires-matched-saved-runs",
      city: "requires-city-result",
      saved_model_case: "requires-offline-and-approved-live-evidence",
      arena_storage: "requires-measurement",
    },
  };
}

function captureById(capture) {
  if (
    capture?.format !== FORMAT ||
    !["selected", "roster"].includes(capture.scope) ||
    !Array.isArray(capture.scenarios)
  )
    throw new Error(`Expected a scenario readiness capture (${FORMAT}).`);
  const rows = new Map();
  for (const scenario of capture.scenarios) {
    const id = scenario?.id;
    if (
      typeof id !== "string" ||
      !id ||
      rows.has(id) ||
      !record(scenario.definition) ||
      !record(scenario.teaching) ||
      !Number.isSafeInteger(scenario.config?.version) ||
      !record(scenario.recipe) ||
      !record(scenario.module)
    )
      throw new Error(`Invalid or duplicate scenario in capture: ${id ?? "(unknown)"}.`);
    rows.set(id, scenario);
  }
  return rows;
}

export function compareReadiness(before, after) {
  const oldRows = captureById(before);
  const newRows = captureById(after);
  const bothRosters = before.scope === "roster" && after.scope === "roster";
  const ids = bothRosters ? [...new Set([...newRows.keys(), ...oldRows.keys()])] : [...newRows.keys()];
  return ids.map((id) => {
    const former = oldRows.get(id);
    const current = newRows.get(id);
    if (!former) return { id, status: before.scope === "roster" ? "added" : "not-captured" };
    if (!current) return { id, status: "removed" };
    const values = (row) => ({
      kind: row.kind,
      definition: row.definition,
      config: row.config,
      teaching: row.teaching,
      map: row.map,
      features: row.features,
      recipe: row.recipe,
      module: row.module,
    });
    const differences = jsonDifferences(values(former), values(current), canonicalJson, { limit: 24 });
    const lowerVersion = current.config.version < former.config.version;
    const sameVersion = current.config.version === former.config.version;
    const authoredChange =
      current.kind !== former.kind ||
      canonicalJson(current.definition) !== canonicalJson(former.definition) ||
      canonicalJson(current.config) !== canonicalJson(former.config);
    const mapChanged = canonicalJson(current.map) !== canonicalJson(former.map);
    const geometryChanged =
      canonicalJson(current.recipe.projection ?? null) !== canonicalJson(former.recipe.projection ?? null);
    const version_review = lowerVersion
      ? "version-regressed"
      : sameVersion && (authoredChange || (!mapChanged && geometryChanged))
        ? "authored-change-with-same-version"
        : mapChanged
          ? "check-map-impact"
          : null;
    return { id, status: differences.length ? "changed" : "unchanged", version_review, differences };
  });
}

const USAGE = `Usage: node --experimental-default-type=module scripts/scenario_readiness.mjs [options]

  --drive IDS       Inspect selected authored drive IDs, separated by commas
  --against FILE    Compare with a prior scenario-readiness capture
  --output FILE     Save JSON atomically (use .gz to compress)
  --check           Fail on a static setup issue or an authored change carrying the same version

Without --drive the report covers the current registry. No drive is simulated.
`;

if (isMain(import.meta.url)) {
  try {
    const { help, args } = parseOptions(process.argv.slice(2), ["drive", "against", "output"], ["check"]);
    if (help) console.log(USAGE.trimEnd());
    else {
      const indexPath = fileURLToPath(new URL(RESULTS_PATH, ROOT));
      checkFiles({ against: args.against, index: indexPath }, { output: args.output });
      const ids = commaList("drive", args.drive);
      const current = await captureReadiness(readJson(indexPath), { ids });
      if (args.against) current.comparison = compareReadiness(readJson(args.against, { maxBytes: 16 << 20 }), current);
      const output = `${JSON.stringify(current, null, 2)}\n`;
      if (args.output) writeArtifact(args.output, output, { gzip: args.output.endsWith(".gz") });
      else process.stdout.write(output);
      const changedVersion = current.comparison?.some(
        (row) =>
          row.version_review === "authored-change-with-same-version" || row.version_review === "version-regressed",
      );
      if (
        args.check &&
        (current.scenarios.some((row) => row.issues.length) || current.missing_from_registry.length || changedVersion)
      )
        process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
