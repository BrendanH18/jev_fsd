// Compare only the aggregate answers allowed in the public recording summaries.
import { fileURLToPath } from "node:url";
import { decisionProfile } from "../static/js/lab/decision-answers.js";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";

const FORMAT = "jev-recorded-decision-comparisons/1";
const ASSET = fileURLToPath(new URL("../static/data/recorded-decisions.json", import.meta.url));
const PAIRS = {
  "models-guarded": ["jev-guarded", "haiku-guarded"],
  "models-open": ["jev-open", "haiku-open"],
  "jev-tracks": ["jev-guarded", "jev-open"],
  "haiku-tracks": ["haiku-guarded", "haiku-open"],
};
const PROFILES = ["requests", "candidate", "motion", "answer-coverage", "candidate-diversity"];
const CONDITIONS = ["date", "engine", "suite_version", "source_commit"];
const USAGE = "Usage: node scripts/compare_recorded_decisions.mjs --list | --view COMPARISON/DRIVE/PROFILE";

function source({ id, driver, model, track, date, engine, suite_version, source_commit, report, recording }) {
  return { id, driver, model, track, date, engine, suite_version, source_commit, report, recording };
}

export function decisionComparisons(asset) {
  if (asset?.format !== "jev-recorded-decisions/1" || !Array.isArray(asset.publications))
    throw new Error("Unrecognized decision summary format.");
  const publications = new Map();
  for (const publication of asset.publications) {
    const drives = new Map(publication.drives.map((drive) => [drive.id, drive]));
    if (drives.size !== publication.drives.length || publications.has(publication.id))
      throw new Error(`Duplicate publication or drive ID in ${publication.id}.`);
    publications.set(publication.id, { source: source(publication), drives });
  }
  const views = new Map();
  for (const [comparison, ids] of Object.entries(PAIRS)) {
    const pair = ids.map((id) => publications.get(id));
    if (pair.some((publication) => !publication)) throw new Error(`Missing publication for ${comparison}.`);
    const [left, right] = pair;
    if (left.drives.size !== right.drives.size) throw new Error(`Drive rosters differ for ${comparison}.`);
    for (const driveId of [...left.drives.keys()].sort()) {
      const map = left.drives.get(driveId).map;
      if (!right.drives.has(driveId) || right.drives.get(driveId).map !== map)
        throw new Error(`Drive rosters differ for ${comparison}/${driveId}.`);
      for (const profile of PROFILES) {
        const id = `${comparison}/${driveId}/${profile}`;
        views.set(id, { comparison, drive: driveId, map, pair, profile });
      }
    }
  }
  return {
    list: () => ({ format: FORMAT, total: views.size, views: [...views.keys()] }),
    view(id) {
      const match = views.get(id);
      if (!match) throw new Error(`Unknown comparison view ${id}. Use --list to see the available views.`);
      const { comparison, drive, map, pair, profile } = match;
      const [{ source: left }, { source: right }] = pair;
      return {
        format: FORMAT,
        id,
        comparison,
        drive,
        map,
        profile,
        sources: { left, right },
        differing_publication_conditions: CONDITIONS.filter((field) => left[field] !== right[field]),
        ...decisionProfile(pair[0].drives.get(drive), pair[1].drives.get(drive), profile),
      };
    },
  };
}

function main(argv) {
  const { help, args } = parseOptions(argv, ["view"], ["list"]);
  if (help) {
    console.log(USAGE);
    return;
  }
  if (Boolean(args.list) === Boolean(args.view)) throw new Error(USAGE);
  const catalog = decisionComparisons(readJson(ASSET));
  console.log(JSON.stringify(args.list ? catalog.list() : catalog.view(args.view), null, 2));
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
