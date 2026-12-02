// Compare only the aggregate answers allowed in the public recording summaries.
import { fileURLToPath } from "node:url";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";

const FORMAT = "jev-recorded-decision-comparisons/1";
const ASSET = fileURLToPath(new URL("../static/data/recorded-decisions.json", import.meta.url));
const PAIRS = {
  "models-guarded": ["jev-guarded", "haiku-guarded"],
  "models-open": ["jev-open", "haiku-open"],
  "jev-tracks": ["jev-guarded", "jev-open"],
  "haiku-tracks": ["haiku-guarded", "haiku-open"],
};
const ANSWER_FIELDS = ["candidate", "motion", "headlights", "route"];
const PROFILES = ["requests", "candidate", "motion", "answer-coverage", "candidate-diversity"];
const DISPOSITIONS = ["responses", "timeouts", "cancelled", "errors"];
const CONDITIONS = ["date", "engine", "suite_version", "source_commit"];
const USAGE = "Usage: node scripts/compare_recorded_decisions.mjs --list | --view COMPARISON/DRIVE/PROFILE";

function source({ id, driver, model, track, date, engine, suite_version, source_commit, report, recording }) {
  return { id, driver, model, track, date, engine, suite_version, source_commit, report, recording };
}

const difference = (left, right) => (left === null || right === null ? null : right - left);
const percent = (count, total) => (count !== null && total > 0 ? (100 * count) / total : null);
const sum = (values) => values.reduce((total, value) => total + value, 0);

function row(value, leftCount, leftTotal, rightCount, rightTotal) {
  const left = { count: leftCount, share_pct: percent(leftCount, leftTotal) };
  const right = { count: rightCount, share_pct: percent(rightCount, rightTotal) };
  return {
    value,
    left,
    right,
    delta_count: difference(left.count, right.count),
    delta_percentage_points: difference(left.share_pct, right.share_pct),
  };
}

function measures(drive, profile) {
  if (profile === "requests") {
    return {
      count: drive.calls,
      counts: Object.fromEntries(DISPOSITIONS.map((field) => [field, drive[field]])),
      context: { driving_decisions: drive.decisions, fallbacks: drive.fallbacks },
    };
  }
  const counts = drive.choices[profile];
  const count = sum(Object.values(counts));
  return {
    count,
    counts,
    context: { recorded_replies: drive.responses, replies_with_answer_pct: percent(count, drive.responses) },
  };
}

const choiceIds = (left, right) => [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
const occurrences = (counts, key) => (Object.hasOwn(counts, key) ? counts[key] : 0);

function distribution(leftDrive, rightDrive, profile) {
  const left = measures(leftDrive, profile);
  const right = measures(rightDrive, profile);
  const requests = profile === "requests";
  const values = requests ? DISPOSITIONS : choiceIds(left.counts, right.counts);
  const count = (side, value) => (requests || side.count > 0 ? occurrences(side.counts, value) : null);
  return {
    denominator: requests ? "recorded calls" : "recorded replies with a recognized answer to this question",
    left: { denominator_count: left.count, ...left.context },
    right: { denominator_count: right.count, ...right.context },
    rows: values.map((value) => row(value, count(left, value), left.count, count(right, value), right.count)),
  };
}

function answerCoverage(left, right) {
  return {
    denominator: "recorded replies",
    left: { denominator_count: left.responses },
    right: { denominator_count: right.responses },
    rows: ANSWER_FIELDS.map((field) => ({
      ...row(
        field,
        sum(Object.values(left.choices[field])),
        left.responses,
        sum(Object.values(right.choices[field])),
        right.responses,
      ),
      recognized_choices: { left: left.choices[field], right: right.choices[field] },
    })),
  };
}

function mixStats(counts, total) {
  const values = Object.values(counts);
  const peak = Math.max(0, ...values);
  return {
    denominator_count: total,
    choices_observed: values.length,
    most_frequent_choices: Object.keys(counts)
      .filter((id) => counts[id] === peak)
      .sort(),
    top_share_pct: percent(peak, total),
    effective_choices: total ? 1 / sum(values.map((count) => (count / total) ** 2)) : null,
  };
}

function candidateDiversity(left, right) {
  const before = left.choices.candidate;
  const after = right.choices.candidate;
  const leftTotal = sum(Object.values(before));
  const rightTotal = sum(Object.values(after));
  const ids = choiceIds(before, after);
  return {
    denominator: "recorded replies with a recognized candidate answer",
    left: mixStats(before, leftTotal),
    right: mixStats(after, rightTotal),
    shared_choices: ids.filter((id) => Object.hasOwn(before, id) && Object.hasOwn(after, id)),
    mix_distance_pct:
      leftTotal && rightTotal
        ? 50 * sum(ids.map((id) => Math.abs(occurrences(before, id) / leftTotal - occurrences(after, id) / rightTotal)))
        : null,
  };
}

function compare(pair, driveId, profile) {
  const [left, right] = pair.map(({ drives }) => drives.get(driveId));
  if (profile === "answer-coverage") return answerCoverage(left, right);
  if (profile === "candidate-diversity") return candidateDiversity(left, right);
  return distribution(left, right, profile);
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
        ...compare(pair, drive, profile),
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
