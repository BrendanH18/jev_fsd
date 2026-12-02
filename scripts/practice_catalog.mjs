// Offline companion to the Drive Lab's browser library. No server or simulation step is needed.
import { challengeConfig } from "../static/js/lab/challenge-config.js";
import { CHALLENGES, COMPOUND_DRIVES, challengeScenario } from "../static/js/lab/challenges.js";
import {
  challengeCity,
  challengeNeighbourhood,
  challengeProvince,
  filterChallenges,
  importPracticeBackup,
  practiceStatus,
  roadTestRecord,
  roadTestStatus,
} from "../static/js/lab/practice.js";
import { ROAD_TESTS } from "../static/js/lab/road-tests.js";
import { driveLink } from "../static/js/lab/share.js";
import { cumulative } from "../static/js/map/mapdata.js";
import { csvText } from "../static/js/ui/export.js";
import { checkFiles, commaList, isMain, parseOptions, readJson, writeArtifact } from "./cli_tools.mjs";
import { load } from "./drive_lab_maps.mjs";

const DRIVES = [
  ...CHALLENGES.map((drive) => ({ kind: "challenge", drive })),
  ...ROAD_TESTS.map((drive) => ({ kind: "road-test", drive })),
  ...COMPOUND_DRIVES.map((drive) => ({ kind: "compound", drive })),
];
const BY_ID = new Map(DRIVES.map((entry) => [entry.drive.id, entry]));
const FILTERS = {
  kind: (entry) => entry.kind,
  map: ({ drive }) => drive.map,
  province: ({ drive }) => challengeProvince(drive),
  skill: ({ drive }) => drive.difficulty,
  hazard: ({ drive }) => drive.hazard,
  weather: ({ drive }) => drive.weather,
  time: ({ drive }) => drive.time,
};
const GROUPS = ["kind", "map", "province", "weather", "time"];
const FORMATS = ["text", "json", "csv"];
const STATUSES = ["untried", "attempted", "completed", "passed"];
const SORTS = ["library", "title", "recent", "least-practised"];
const MAX_BACKUP_BYTES = 4 * 1024 * 1024;
const DEFAULT_BASE = "http://localhost:8322/";
const HELP = `Usage: node --experimental-default-type=module scripts/practice_catalog.mjs [options]

Browse authored drives and inspect exported Drive Lab practice progress offline.
  --query TEXT          Search IDs, lessons, titles and places (all terms)
  --id ID[,ID...]       Choose exact drives in the given order
  --kind LIST           challenge, road-test or compound
  --map LIST            Map IDs such as kitsilano,toronto
  --province LIST       Province names as displayed in the Drive Lab
  --skill LIST          Difficulty labels such as Control
  --hazard LIST         Authored hazard IDs such as parking or road-test
  --weather LIST        Authored weather such as dry, fog, rain or snow
  --time LIST           Authored time labels or times (e.g. morning,17:00)
  --parking MODE        required or none
  --backup PATH         Browser practice backup (.json or .json.gz)
  --status LIST         untried, attempted, completed or passed
  --sort ORDER          library, title, recent or least-practised
  --group-by FIELD      Add progress totals by kind, map, province, weather or time
  --next                Recommend one unfinished drive from this selection
  --after ID            Recommend a different drive, preferring the same city
  --routes              Build and report initial routes from the bundled maps
  --details             Include lessons, progress details and launch links in text
  --base URL            App URL for launch links (default ${DEFAULT_BASE})
  --format FORMAT       text (default), json or csv
  --output PATH         Save the report atomically (otherwise standard output)

Values within a list are alternatives. Filters on separate options are combined.
Use text or JSON to include grouped totals or practice recommendations.
`;

function assertChoice(name, value, choices) {
  if (!choices.includes(value)) throw new Error(`--${name} value "${value}" must be one of ${choices.join(", ")}.`);
  return value;
}

function entryFor(id, option) {
  const entry = BY_ID.get(id);
  if (!entry) throw new Error(`--${option} has unknown drive ID "${id}".`);
  return entry;
}

function readBackup(file) {
  if (!file) return { practice: {}, roadTests: {} };
  const storage = new Map();
  return importPracticeBackup(readJson(file, { maxBytes: MAX_BACKUP_BYTES }), {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  });
}

function getProgress({ kind, drive }, backup) {
  const test = kind === "road-test";
  const status = test ? roadTestStatus(drive, backup.roadTests) : practiceStatus(drive, backup.practice);
  const record = test
    ? roadTestRecord(drive, backup.roadTests)
    : status === "untried"
      ? null
      : backup.practice[drive.id];
  return { status, attempts: record?.attempts ?? 0, last_at: record?.last_at ?? null, ...(record ?? {}) };
}

function backupIssues(backup) {
  const issues = [];
  for (const [field, records] of [
    ["practice", backup.practice],
    ["road_tests", backup.roadTests],
  ]) {
    for (const [id, record] of Object.entries(records)) {
      const entry = BY_ID.get(id);
      if (!entry || (field === "road_tests") !== (entry.kind === "road-test")) {
        issues.push({ field, id, reason: entry ? "wrong-category" : "unknown-drive" });
      } else {
        const version = challengeConfig(entry.drive).version;
        if (record.version !== version)
          issues.push({ field, id, reason: "version-mismatch", saved: record.version, current: version });
      }
    }
  }
  return issues;
}

function describeRoute(drive, maps) {
  try {
    if (!maps.has(drive.map)) maps.set(drive.map, load(drive.map));
    const map = maps.get(drive.map);
    const { route, start, roadTest, parking } = challengeScenario(map, drive);
    const space = roadTest?.space ?? parking ?? null;
    const segments = route.edges.map((edge, i) => {
      const road = map.edges.get(edge);
      return { edge, street: road.name || null, lane_index: route.lanes[i], control: road.control?.type ?? null };
    });
    return {
      length_m: Math.round(cumulative(route.polyline).at(-1)),
      start: { edge: start.edge, lane_index: start.lane, distance_m: start.s },
      finish: { ...segments.at(-1), distance_m: route.goal_s },
      segments,
      signals: segments.filter((segment) => segment.control === "signal").length,
      stops: segments.filter((segment) => segment.control === "stop").length,
      turns: route.turns,
      parking: space && {
        edge: space.edge,
        street: map.edges.get(space.edge).name || null,
        from_m: space.a,
        to_m: space.b,
        length_m: Math.round((space.b - space.a) * 100) / 100,
      },
    };
  } catch (error) {
    throw new Error(`Cannot build the initial route for ${drive.id} on ${drive.map}: ${error.message}`, {
      cause: error,
    });
  }
}

function catalogRow(entry, base, maps) {
  const { drive, kind, progress } = entry;
  const config = challengeConfig(drive);
  return {
    id: drive.id,
    title: drive.title,
    kind,
    map: drive.map,
    city: challengeCity(drive),
    neighbourhood: challengeNeighbourhood(drive),
    province: challengeProvince(drive),
    difficulty: drive.difficulty,
    hazard: drive.hazard,
    weather: drive.weather,
    time: drive.time,
    parking_required: !!drive.park,
    street: drive.street ?? null,
    description: drive.description,
    lesson: drive.lesson,
    ...(kind === "road-test" && {
      examiner: { style: drive.style, max_demerits: drive.maxDemerits, time_limit_s: drive.limit_s },
    }),
    config,
    url: driveLink({ ...config, drive: "manual" }, base),
    progress,
    ...(maps && { route: describeRoute(drive, maps) }),
  };
}

function counts(rows) {
  const summary = { total: rows.length, untried: 0, attempted: 0, completed: 0, passed: 0 };
  for (const row of rows) summary[row.progress.status]++;
  return summary;
}

function groupCounts(rows, key) {
  const groups = Map.groupBy(rows, (row) => row[key]);
  return Array.from(groups, ([name, entries]) => ({ name, ...counts(entries) }));
}

function nextDrive(rows, after) {
  const current = after ? entryFor(after, "after").drive : null;
  for (const status of ["attempted", "untried"]) {
    const candidates = rows.filter((row) => row.id !== after && row.progress.status === status);
    const near = current && candidates.find((row) => row.city === challengeCity(current));
    const choice = near || candidates[0];
    if (choice) return { id: choice.id, title: choice.title, status, url: choice.url };
  }
  return null;
}

function sortEntries(entries, sort) {
  const title = (a, b) =>
    a.drive.title.localeCompare(b.drive.title, "en") || a.drive.id.localeCompare(b.drive.id, "en");
  const triedAt = ({ progress }) => (progress.last_at ? Date.parse(progress.last_at) : -Infinity);
  if (sort === "title") entries.sort(title);
  if (sort === "recent") entries.sort((a, b) => triedAt(b) - triedAt(a) || title(a, b));
  if (sort === "least-practised") entries.sort((a, b) => a.progress.attempts - b.progress.attempts || title(a, b));
}

function reportFor(args) {
  const base = new URL(args.base ?? DEFAULT_BASE);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password)
    throw new Error("--base must be an HTTP(S) app URL without credentials.");
  const backup = readBackup(args.backup);
  const exact = commaList("id", args.id);
  const filters = Object.entries(FILTERS).flatMap(([key, get]) => {
    const values = commaList(key, args[key]);
    if (!values) return [];
    const choices = [...new Set(DRIVES.map(get))];
    for (const value of values) assertChoice(key, value, choices);
    return [{ values, get }];
  });
  const statuses = commaList("status", args.status);
  for (const status of statuses ?? []) assertChoice("status", status, STATUSES);
  if (args.parking) assertChoice("parking", args.parking, ["required", "none"]);
  const sort = assertChoice("sort", args.sort ?? "library", SORTS);
  const source = exact?.map((id) => entryFor(id, "id")) ?? DRIVES;
  const search = args.query
    ? new Set(
        filterChallenges(
          source.map((entry) => entry.drive),
          { query: args.query },
        ),
      )
    : null;
  const entries = source
    .filter(
      (entry) =>
        (!search || search.has(entry.drive)) &&
        filters.every(({ values, get }) => values.includes(get(entry))) &&
        (!args.parking || !!entry.drive.park === (args.parking === "required")),
    )
    .map((entry) => ({ ...entry, progress: getProgress(entry, backup) }))
    .filter(({ progress }) => !statuses || statuses.includes(progress.status));

  sortEntries(entries, sort);
  const maps = args.routes ? new Map() : null;
  const rows = entries.map((entry) => catalogRow(entry, base, maps));
  const report = { format: "jev-practice-catalog/1", summary: counts(rows), rows, backup_issues: backupIssues(backup) };
  if (args["group-by"]) {
    const by = assertChoice("group-by", args["group-by"], GROUPS);
    report.groups = { by, counts: groupCounts(rows, by) };
  }
  if (args.next || args.after) report.next = nextDrive(rows, args.after);
  return report;
}

function progressLine(progress) {
  const parts = [`${progress.attempts} attempts`];
  if (progress.best_score != null) parts.push(`best score ${progress.best_score}`);
  if (progress.best) {
    const best = progress.best;
    parts.push(
      `${progress.passes} passes`,
      `best ${best.pass ? "pass" : "fail"}, ${best.demerits} demerits, ${best.fails} fails`,
    );
  }
  if (progress.last_at) parts.push(`last tried ${progress.last_at}`);
  return parts.join(" · ");
}

function rowLines(row, details) {
  const condition = `${row.neighbourhood}, ${row.city} · ${row.weather} · ${row.time}`;
  const lines = [`${row.id} · ${row.title} · ${row.kind} · ${condition} · ${row.progress.status}`];
  if (row.route) {
    const route = row.route;
    const path = route.segments.map(({ street, edge, lane_index }) => `${street ?? edge} [${edge}/${lane_index}]`);
    const turns = route.turns.map(
      ({ dir, at_m, street }) => `${dir} at ${Math.round(at_m)} m${street ? ` onto ${street}` : ""}`,
    );
    lines.push(
      `  ${route.length_m} m · ${route.signals} signals · ${route.stops} stops`,
      `  Start ${route.start.distance_m.toFixed(1)} m along ${route.start.edge} lane ${route.start.lane_index}, finish ${route.finish.distance_m.toFixed(1)} m along ${route.finish.edge} lane ${route.finish.lane_index}`,
      `  ${path.join(" → ")}`,
    );
    if (turns.length) lines.push(`  ${turns.join(" · ")}`);
    if (route.parking)
      lines.push(`  ${route.parking.length_m} m parking gap on ${route.parking.street ?? route.parking.edge}`);
  }
  if (details) {
    lines.push(
      `  ${row.description}`,
      `  Lesson. ${row.lesson}`,
      `  ${progressLine(row.progress)}`,
      `  Drive. ${row.url}`,
    );
    if (row.examiner)
      lines.push(
        `  ${row.examiner.style} · up to ${row.examiner.max_demerits} demerits · ${row.examiner.time_limit_s} s`,
      );
  }
  return lines;
}

function countLine(summary) {
  return `${summary.total} drives · ${summary.untried} untried · ${summary.attempted} attempted · ${summary.completed} completed · ${summary.passed} passed`;
}

function issueLine(issue) {
  const suffix =
    issue.reason === "version-mismatch" ? ` (saved version ${issue.saved}, current version ${issue.current})` : "";
  return `Backup ${issue.field}/${issue.id} · ${issue.reason}${suffix}`;
}

function formatText(report, details) {
  const lines = [countLine(report.summary), ...report.rows.flatMap((row) => rowLines(row, details))];
  if (report.groups) {
    for (const group of report.groups.counts) lines.push(`${report.groups.by} ${group.name} · ${countLine(group)}`);
  }
  if (Object.hasOwn(report, "next")) {
    lines.push(
      report.next
        ? `Practise next. ${report.next.title} (${report.next.id}) · ${report.next.url}`
        : "No unfinished drive matches this selection.",
    );
  }
  return `${lines.concat(report.backup_issues.map(issueLine)).join("\n")}\n`;
}

function formatCsv(report, routes) {
  const fields = [
    "id",
    "title",
    "kind",
    "map",
    "city",
    "neighbourhood",
    "province",
    "difficulty",
    "hazard",
    "weather",
    "time",
    "parking_required",
    "street",
    "description",
    "lesson",
    "url",
  ];
  const configFields = ["version", "seed"];
  const progressFields = ["status", "attempts", "passes", "best_score", "last_at"];
  const examinerFields = ["style", "max_demerits", "time_limit_s"];
  const routeFields = ["length_m", "signals", "stops", "start", "finish", "segments", "turns", "parking"];
  return csvText(
    [
      ...fields,
      ...configFields,
      ...progressFields,
      "best_road_test",
      ...examinerFields,
      ...(routes ? routeFields : []),
    ],
    report.rows.map((row) => [
      ...fields.map((key) => row[key]),
      ...configFields.map((key) => row.config[key]),
      ...progressFields.map((key) => row.progress[key]),
      row.progress.best && JSON.stringify(row.progress.best),
      ...examinerFields.map((key) => row.examiner?.[key]),
      ...(routes
        ? routeFields.map((key) => {
            const value = row.route[key];
            return value && typeof value === "object" ? JSON.stringify(value) : value;
          })
        : []),
    ]),
  );
}

function main(argv) {
  const { args, help } = parseOptions(
    argv,
    [
      ...Object.keys(FILTERS),
      "query",
      "id",
      "parking",
      "backup",
      "status",
      "sort",
      "group-by",
      "after",
      "base",
      "format",
      "output",
    ],
    ["details", "next", "routes"],
  );
  if (help) return process.stdout.write(HELP);
  const format = assertChoice("format", args.format ?? "text", FORMATS);
  if (format === "csv" && (args["group-by"] || args.next || args.after))
    throw new Error("--group-by, --next and --after need text or JSON output.");
  checkFiles({ backup: args.backup }, { output: args.output });
  const report = reportFor(args);
  let content;
  if (format === "text") content = formatText(report, args.details);
  if (format === "json") content = `${JSON.stringify(report, null, 2)}\n`;
  if (format === "csv") {
    content = formatCsv(report, args.routes);
    for (const issue of report.backup_issues) console.error(issueLine(issue));
  }
  if (args.output) writeArtifact(args.output, content);
  else process.stdout.write(content);
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
