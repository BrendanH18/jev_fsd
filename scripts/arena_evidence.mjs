// Describe matched Arena evidence from saved recordings without replaying them or calling a model.
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { driveScores, SCORES_VERSION } from "../static/js/bench/scores.js";
import { CHALLENGES, challengeById } from "../static/js/lab/challenges.js";
import { checkResults } from "../static/js/lab/results.js";
import { parseHour } from "../static/js/sim/world-clock.js";
import { commaList, isMain } from "./cli_tools.mjs";
import { AUDIT_FIELDS, loadRepeatRuns } from "./compare_repeats.mjs";
import { MAX_RECORDING_BYTES, parseArtifactJson, readArtifactBytes } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";

const USAGE = [
  "Usage: node scripts/arena_evidence.mjs [--plan FILE | --published] [--panel IDS] [--metric IDS] [--markdown] RECORDING [...]",
  "       node scripts/arena_evidence.mjs --list [--panel IDS] [--metric IDS]",
  "       node scripts/arena_evidence.mjs --verdicts [--plan FILE | --published] [--drive IDS] [--markdown] RECORDING [...]",
].join("\n");
const challenges = new Set(CHALLENGES.map(({ id }) => id));

function authored(drive) {
  const current = challengeById(drive.challenge);
  return current &&
    current.map === drive.map &&
    current.seed === drive.seed &&
    (current.version ?? 1) === (drive.version ?? 1) &&
    current.weather === drive.weather &&
    current.time === drive.time
    ? current
    : null;
}

const PANELS = {
  all: { label: "All recorded Arena drives", matches: () => true },
  challenges: { label: "Standard challenges", matches: ({ challenge }) => challenges.has(challenge) },
  "road-tests": { label: "Road tests", matches: ({ challenge }) => challengeById(challenge)?.roadTest === true },
  parking: {
    label: "Authored parking finishes",
    matches: (drive) => authored(drive)?.park === true,
    needsAuthored: true,
  },
  dry: { label: "Dry weather", matches: ({ weather }) => weather === "dry" },
  rain: { label: "Rain", matches: ({ weather }) => weather === "rain" },
  fog: { label: "Fog", matches: ({ weather }) => weather === "fog" },
  snow: { label: "Snow", matches: ({ weather }) => weather === "snow" },
  overnight: {
    label: "Starts from 22:00 to 05:59",
    matches: ({ time }) => {
      const hour = parseHour(time, NaN);
      return hour >= 22 || hour < 6;
    },
  },
  judgment: {
    label: "Authored Judgement challenges",
    matches: (drive) => authored(drive)?.difficulty === "Judgement",
    needsAuthored: true,
  },
};

const measured = (value) => Number.isFinite(value) && value >= 0;
const fieldsPresent = (drive, fields) => fields.every((field) => measured(drive[field]));
const resultRate = (field) => (drive) => (typeof drive[field] === "boolean" ? [Number(drive[field]), 1] : null);
const scalar = (field) => (drive) => (measured(drive[field]) ? [drive[field], 1] : null);
const rate = (numerator, denominator) => (drive) =>
  fieldsPresent(drive, [numerator, denominator]) && (drive[denominator] > 0 || drive[numerator] === 0)
    ? [drive[numerator], drive[denominator]]
    : null;

const paceFields = ["time_s", "distance_m"];
const comfortFields = ["rms_jerk", "distance_m", "hard_brakes", "max_lat_accel"];
const marginFields = ["distance_m", "collisions", "safety_brakes"];
const hasProgress = (drive) =>
  typeof drive.arrived === "boolean" && (drive.arrived || (measured(drive.progress) && drive.progress <= 1));
const hasMargin = (drive) =>
  fieldsPresent(drive, marginFields) &&
  ["min_ttc_s", "min_headway_s"].every((field) => drive[field] === null || measured(drive[field]));

const scorePart = (field, available) => (drive) => (available(drive) ? [driveScores(drive)[field], 1] : null);
const definition = (label, unit, sample, multiplier = 1) => ({ label, unit, sample, multiplier });
const METRICS = {
  "pass-rate": definition("Drive pass rate", "%", resultRate("pass"), 100),
  "arrival-rate": definition("Route arrival rate", "%", resultRate("arrived"), 100),
  score: definition(
    "Mean displayed drive score",
    "points",
    scorePart(
      "score",
      (drive) => hasProgress(drive) && hasMargin(drive) && fieldsPresent(drive, [...paceFields, ...comfortFields]),
    ),
  ),
  progress: definition("Route progress", "%", scorePart("progress", hasProgress), 100),
  pace: definition(
    "Pace score",
    "points",
    scorePart("pace", (drive) => hasProgress(drive) && fieldsPresent(drive, paceFields)),
  ),
  comfort: definition(
    "Comfort score",
    "points",
    scorePart("comfort", (drive) => fieldsPresent(drive, comfortFields)),
  ),
  margin: definition("Safety-margin score", "points", scorePart("margin", hasMargin)),
  "elapsed-time": definition("Elapsed simulation time per drive", "s/drive", scalar("time_s")),
  distance: definition("Vehicle distance per drive", "m/drive", scalar("distance_m")),
  collisions: definition("Collisions per drive", "events/drive", scalar("collisions")),
  "at-fault": definition("At-fault collisions per drive", "events/drive", scalar("at_fault")),
  "red-lights": definition("Red light violations per drive", "events/drive", scalar("red_lights")),
  "stop-signs": definition("Stop sign violations per drive", "events/drive", scalar("stop_signs")),
  "failed-to-yield": definition("Failures to yield per drive", "events/drive", scalar("failed_to_yield")),
  "off-road": definition("Off-road duration per drive", "s/drive", scalar("off_road_s")),
  speeding: definition("Speeding duration per drive", "s/drive", scalar("speeding_s")),
  "safety-brakes": definition(
    "Safety brake interventions per 100 decisions",
    "events/100 decisions",
    rate("safety_brakes", "decisions"),
    100,
  ),
  "hard-brakes": definition("Hard brakes per driven kilometre", "events/km", rate("hard_brakes", "distance_m"), 1000),
  jerk: definition("Mean drive RMS jerk", "m/s³", scalar("rms_jerk")),
  fallbacks: definition("Fallbacks per 100 decisions", "events/100 decisions", rate("fallbacks", "decisions"), 100),
  "model-share": definition(
    "Model share of classified decisions",
    "%",
    (drive) => {
      if (!fieldsPresent(drive, ["model_decisions", "local_decisions", "fallback_decisions"])) return null;
      return [drive.model_decisions, drive.model_decisions + drive.local_decisions + drive.fallback_decisions];
    },
    100,
  ),
  "partial-share": definition(
    "Partial model decisions",
    "%",
    (drive) =>
      drive.partial_decisions <= drive.model_decisions ? rate("partial_decisions", "model_decisions")(drive) : null,
    100,
  ),
  flags: definition(
    "Flagged choices per 100 decisions",
    "flags/100 decisions",
    (drive) => (drive.track === "open" ? rate("flagged_choices", "decisions")(drive) : null),
    100,
  ),
  calls: definition("Model calls per 100 decisions", "calls/100 decisions", rate("calls", "decisions"), 100),
  cost: definition("Recorded cost per drive", "USD/drive", scalar("cost_usd")),
};

function select(ids, catalog, name) {
  return (ids ?? Object.keys(catalog)).map((id) => {
    if (!Object.hasOwn(catalog, id)) throw new Error(`Unknown ${name} "${id}". Use --list to see available views.`);
    return [id, catalog[id]];
  });
}

export function evidenceCatalog(panelIds, metricIds) {
  const panels = select(panelIds, PANELS, "panel");
  const metrics = select(metricIds, METRICS, "metric");
  return panels.flatMap(([panel, { label }]) =>
    metrics.map(([metric, spec]) => ({
      id: `${panel}/${metric}`,
      panel,
      panel_label: label,
      metric,
      metric_label: spec.label,
      unit: spec.unit,
    })),
  );
}

const mean = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const decimal = (value) => Number(value.toFixed(8));
function summarize(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return {
    min: decimal(sorted[0]),
    mean: decimal(mean(sorted)),
    median: decimal((sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2),
    max: decimal(sorted.at(-1)),
  };
}

function aggregate(samples, multiplier, omit) {
  let numerator = 0;
  let denominator = 0;
  let exposedDrives = 0;
  for (const [id, [n, d]] of samples) {
    if (id === omit) continue;
    numerator += n;
    denominator += d;
    if (d > 0) exposedDrives++;
  }
  return {
    value: denominator ? (numerator / denominator) * multiplier : null,
    numerator: decimal(numerator),
    denominator: decimal(denominator),
    exposed_drives: exposedDrives,
  };
}

const numbers = (observations) => observations.map(({ value }) => value).filter(Number.isFinite);

function rangeRelation(left, right) {
  if (left.min > right.max) return "left-above";
  if (right.min > left.max) return "right-above";
  if (left.min === right.min && left.max === right.max) return "same-bounds";
  if (left.min === right.max || right.min === left.max) return "touch";
  return "overlap";
}

function influence(left, right, ids, multiplier, originalGap) {
  if (ids.length < 2) return [];
  return ids
    .map((id) => {
      const leftWithout = numbers(left.map((samples) => aggregate(samples, multiplier, id)));
      const rightWithout = numbers(right.map((samples) => aggregate(samples, multiplier, id)));
      const gap = mean(leftWithout) - mean(rightWithout);
      return {
        drive: id,
        gap_without_drive: decimal(gap),
        change_vs_full: decimal(gap - originalGap),
        reverses_sign: gap * originalGap < 0,
      };
    })
    .sort((a, b) => Math.abs(b.change_vs_full) - Math.abs(a.change_vs_full) || a.drive.localeCompare(b.drive))
    .slice(0, 5);
}

function compareObservations(left, right, source, ids, spec, metric) {
  const a = numbers(left.observations);
  const b = numbers(right.observations);
  const gaps = a.flatMap((value) => b.map((other) => value - other));
  const gap = summarize(gaps);
  const assessInfluence = metric === "pass-rate" || metric === "score";
  return {
    left: left.driver,
    right: right.driver,
    available_pairings: gaps.length,
    possible_pairings: left.observations.length * right.observations.length,
    evidence: !gap ? "unmeasured" : a.length < 2 || b.length < 2 ? "observed" : "repeated",
    gap,
    left_above: gaps.filter((value) => value > 0).length,
    tied: gaps.filter((value) => value === 0).length,
    right_above: gaps.filter((value) => value < 0).length,
    range_relation: gap
      ? rangeRelation({ min: Math.min(...a), max: Math.max(...a) }, { min: Math.min(...b), max: Math.max(...b) })
      : null,
    ...(assessInfluence && gap
      ? {
          influence: influence(
            source.get(left.driver),
            source.get(right.driver),
            ids,
            spec.multiplier,
            mean(a) - mean(b),
          ),
        }
      : {}),
  };
}

function measureView(view, grouped, ids) {
  const spec = METRICS[view.metric];
  const samples = new Map();
  const missingByRun = new Map();
  const excluded = new Set();
  for (const [driver, runs] of grouped) {
    samples.set(
      driver,
      runs.map((run) => {
        const missing = [];
        const present = new Map();
        for (const id of ids) {
          const sample = spec.sample(run.drives.get(id));
          if (sample === null) {
            missing.push(id);
            excluded.add(id);
          } else present.set(id, sample);
        }
        missingByRun.set(run, missing);
        return present;
      }),
    );
  }
  const matched = ids.filter((id) => !excluded.has(id));
  for (const rows of samples.values()) for (const row of rows) for (const id of excluded) row.delete(id);

  const drivers = [...grouped].map(([driver, runs]) => {
    const observations = runs.map((run, i) => ({
      repeat: i + 1,
      missing_drives: missingByRun.get(run),
      ...aggregate(samples.get(driver)[i], spec.multiplier),
    }));
    const observed = numbers(observations);
    return {
      driver,
      measurements: observed.length,
      evidence: !observed.length ? "unmeasured" : observed.length === 1 ? "observed" : "repeated",
      spread: summarize(observed),
      observations,
    };
  });
  const comparisons = drivers.flatMap((left, index) =>
    drivers.slice(index + 1).map((right) => compareObservations(left, right, samples, matched, spec, view.metric)),
  );
  return { ...view, matched_drives: matched, drivers, comparisons };
}

function orderedRuns(groups) {
  const ordered = [...groups].sort(([left], [right]) => left.localeCompare(right));
  return new Map(
    ordered.map(([driver, runs]) => [
      driver,
      [...runs]
        .sort(
          (a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at) || a.content_sha.localeCompare(b.content_sha),
        )
        .map((run) => ({ ...run, drives: new Map(run.results.map((drive) => [drive.challenge, drive])) })),
    ]),
  );
}

function evidenceProvenance(first, planChecked, published) {
  return {
    suite_version: first.suite_version,
    source_commit: first.source,
    engine: first.engine,
    engine_version: first.manifest?.engine_version ?? null,
    track: first.track,
    plan_checked: planChecked,
    provenance: published ? "published-observations" : "recording-manifests",
  };
}

export function arenaEvidence(groups, views, { planChecked = false, published = false } = {}) {
  const grouped = orderedRuns(groups);
  const first = grouped.values().next().value[0];
  const panelIds = new Set(views.map(({ panel }) => panel));
  const panels = [...panelIds].map((id) => ({
    id,
    label: PANELS[id].label,
    drives: first.results.filter(PANELS[id].matches).map(({ challenge }) => challenge),
    ...(PANELS[id].needsAuthored
      ? { unclassified_drives: first.results.filter((drive) => !authored(drive)).map(({ challenge }) => challenge) }
      : {}),
  }));
  const panelById = new Map(panels.map((panel) => [panel.id, panel]));
  return {
    format: "jev-arena-evidence/1",
    ...evidenceProvenance(first, planChecked, published),
    scores_version: SCORES_VERSION,
    panels,
    drivers: [...grouped].map(([driver, runs]) => ({
      driver,
      model: runs[0].model,
      recordings: runs.map(({ recorded_at }, i) => ({ repeat: i + 1, recorded_at })),
    })),
    views: views.map((view) => measureView(view, grouped, panelById.get(view.panel).drives)),
  };
}

function driveVerdicts(driver, runs, id) {
  const failureCounts = new Map();
  const observations = runs.map((run, index) => {
    const drive = run.drives.get(id);
    const failures = [...new Set(drive.failures)].sort();
    for (const reason of failures) failureCounts.set(reason, (failureCounts.get(reason) ?? 0) + 1);
    const flags = METRICS.flags.sample(drive);
    return {
      repeat: index + 1,
      pass: drive.pass,
      failures,
      decisions: drive.decisions ?? null,
      flagged_choices: drive.track === "open" ? (drive.flagged_choices ?? null) : null,
      flags_per_100_decisions: flags?.[1] ? decimal((flags[0] / flags[1]) * 100) : null,
      audits: Object.fromEntries(
        AUDIT_FIELDS.filter((field) => measured(drive[field])).map((field) => [field, drive[field]]),
      ),
      safety_brakes: drive.safety_brakes ?? null,
      fallbacks: drive.fallbacks ?? null,
    };
  });
  const passed = observations.filter(({ pass }) => pass).length;
  const failed = observations.length - passed;
  return {
    driver,
    passed,
    failed,
    verdict:
      observations.length === 1
        ? "observed"
        : failed === 0
          ? "always-passed"
          : passed === 0
            ? "always-failed"
            : "mixed",
    failure_reasons: [...failureCounts]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([reason, occurrences]) => ({ reason, occurrences })),
    observations,
  };
}

function verdictPair(left, right) {
  const both_passed = left.passed * right.passed;
  const both_failed = left.failed * right.failed;
  const left_only_passed = left.passed * right.failed;
  const right_only_passed = left.failed * right.passed;
  const total = both_passed + both_failed + left_only_passed + right_only_passed;
  const direction =
    left_only_passed && right_only_passed
      ? "reverses"
      : left_only_passed
        ? "left"
        : right_only_passed
          ? "right"
          : "tied";
  return {
    left: left.driver,
    right: right.driver,
    evidence: left.observations.length > 1 && right.observations.length > 1 ? "repeated" : "observed",
    both_passed,
    both_failed,
    left_only_passed,
    right_only_passed,
    direction,
    unanimous_difference: left_only_passed === total || right_only_passed === total,
    pass_gap_percentage_points: decimal(((left_only_passed - right_only_passed) / total) * 100),
  };
}

export function arenaVerdictEvidence(groups, { drives, planChecked = false, published = false } = {}) {
  const grouped = orderedRuns(groups);
  const first = grouped.values().next().value[0];
  const ids = drives ?? [...first.drives.keys()];
  const comparisons = [...ids].sort().map((id) => {
    if (!first.drives.has(id)) throw new Error(`Unknown drive "${id}" in the matched recordings.`);
    const drivers = [...grouped].map(([driver, runs]) => driveVerdicts(driver, runs, id));
    return {
      id,
      drivers,
      pairs: drivers.flatMap((left, index) => drivers.slice(index + 1).map((right) => verdictPair(left, right))),
    };
  });
  return {
    format: "jev-arena-verdict-evidence/1",
    ...evidenceProvenance(first, planChecked, published),
    drivers: [...grouped].map(([driver, runs]) => ({
      driver,
      model: runs[0].model,
      recordings: runs.map(({ recorded_at, content_sha }, i) => ({ repeat: i + 1, recorded_at, content_sha })),
    })),
    drives: comparisons,
  };
}

export function publishedEvidence(directory = fileURLToPath(new URL("../", import.meta.url))) {
  const root = realpathSync(directory);
  const env = checkoutGitEnvironment();
  const git = (args, input) =>
    execFileSync("git", args, { cwd: root, env, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
  const head = git(["rev-parse", "--verify", "HEAD"]);
  function readCommitted(file, max) {
    const bytes = readArtifactBytes(resolve(root, file), max);
    if (git(["hash-object", "--stdin", "--no-filters"], bytes) !== git(["rev-parse", "--verify", `${head}:${file}`])) {
      throw new Error(`${file} differs from the committed publication.`);
    }
    return parseArtifactJson(file, bytes, max);
  }
  const { rows } = checkResults(readCommitted("data/results.json"));
  const tapeRows = (path) =>
    rows.filter(
      (row) => /^data\/(?:recordings|submissions)\//.test(row.recording ?? "") && path === resolve(root, row.recording),
    );
  const readTape = (path) => {
    const [row] = tapeRows(realpathSync(path));
    if (!row) throw new Error(`${path} does not match a repository publication.`);
    return readCommitted(row.recording, MAX_RECORDING_BYTES);
  };
  const identify = (run) => {
    const path = realpathSync(run.path);
    const matches = tapeRows(path).filter(
      (row) =>
        (row.submitted_driver ?? row.driver) === run.driver &&
        row.engine === run.engine &&
        (row.track ?? "guarded") === run.track,
    );
    if (matches.length !== 1) return null;
    const row = matches[0];
    const results = new Map((row.drives ?? []).map((drive) => [drive.id, drive]));
    if (
      results.size !== run.results.length ||
      row.total !== run.results.length ||
      row.passed !== run.passed ||
      run.results.some((drive) => {
        const published = results.get(drive.challenge);
        return (
          published?.pass !== drive.pass ||
          published.map !== drive.map ||
          (published.map_sha != null && published.map_sha !== run.maps?.[drive.map]) ||
          (published.version ?? 1) !== (drive.version ?? 1) ||
          published.time_s !== drive.time_s
        );
      })
    )
      return null;
    return { source: row.replay_source_commit ?? row.manifest?.source_commit, driver: row.driver };
  };
  return { readTape, identify };
}

const cell = (value) =>
  String(value)
    .replace(/[\r\n]+/g, " ")
    .replaceAll("|", "&#124;");
const spreadText = (value) => (value ? `${value.min} / ${value.median} / ${value.max}` : "—");
function evidenceMarkdown(report) {
  return [
    `# Arena evidence, ${cell(report.suite_version)} · ${report.track} track`,
    "",
    "Ranges show observed minimum / median / maximum. Gaps are left minus right across all available repeat pairs.",
    "",
    "| View | Matched drives | Driver | Measured repeats | Evidence | Range |",
    "| --- | ---: | --- | ---: | --- | --- |",
    ...report.views.flatMap((view) =>
      view.drivers.map(
        ({ driver, measurements, evidence, spread }) =>
          `| ${view.id} | ${view.matched_drives.length} | ${cell(driver)} | ${measurements} | ${evidence} | ${spreadText(spread)} |`,
      ),
    ),
    "",
    "| View | Left | Right | Measured pairs | Evidence | Gap | Relation |",
    "| --- | --- | --- | ---: | --- | --- | --- |",
    ...report.views.flatMap(({ id, comparisons }) =>
      comparisons.map(
        ({ left, right, available_pairings, evidence, gap, range_relation }) =>
          `| ${id} | ${cell(left)} | ${cell(right)} | ${available_pairings} | ${evidence} | ${spreadText(gap)} | ${range_relation ?? "—"} |`,
      ),
    ),
    "",
  ].join("\n");
}

function verdictMarkdown(report) {
  return [
    `# Arena verdicts, ${cell(report.suite_version)} · ${report.track} track`,
    "",
    "Each row compares every repeat on the left with every repeat on the right for the same drive.",
    "",
    "| Drive | Driver | Passed | Failed | Verdict | Failure occurrences |",
    "| --- | --- | ---: | ---: | --- | --- |",
    ...report.drives.flatMap(({ id, drivers }) =>
      drivers.map(({ driver, passed, failed, verdict, failure_reasons }) => {
        const reasons = failure_reasons.map(({ reason, occurrences }) => `${cell(reason)} (${occurrences})`).join(", ");
        return `| ${cell(id)} | ${cell(driver)} | ${passed} | ${failed} | ${verdict} | ${reasons || "—"} |`;
      }),
    ),
    "",
    "| Drive | Left | Right | Both passed | Both failed | Left only passed | Right only passed | Evidence |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | --- |",
    ...report.drives.flatMap(({ id, pairs }) =>
      pairs.map(
        ({ left, right, both_passed, both_failed, left_only_passed, right_only_passed, evidence }) =>
          `| ${cell(id)} | ${cell(left)} | ${cell(right)} | ${both_passed} | ${both_failed} | ${left_only_passed} | ${right_only_passed} | ${evidence} |`,
      ),
    ),
    "",
  ].join("\n");
}

if (isMain(import.meta.url)) {
  try {
    const { positionals: paths, values } = parseArgs({
      options: {
        plan: { type: "string" },
        panel: { type: "string" },
        metric: { type: "string" },
        drive: { type: "string" },
        verdicts: { type: "boolean" },
        markdown: { type: "boolean" },
        list: { type: "boolean" },
        published: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
    if (values.help) console.log(USAGE);
    else {
      if (values.drive !== undefined && !values.verdicts) throw new Error("--drive requires --verdicts.");
      if (values.verdicts && (values.list || values.panel !== undefined || values.metric !== undefined))
        throw new Error("Use --verdicts with drive IDs, or use panel and metric views.");
      const views = values.verdicts
        ? []
        : evidenceCatalog(commaList("panel", values.panel), commaList("metric", values.metric));
      const drives = commaList("drive", values.drive);
      if (values.list) {
        if (paths.length || values.plan || values.markdown || values.published)
          throw new Error("--list only accepts view selectors.");
        console.log(JSON.stringify(views, null, 2));
      } else {
        if (!paths.length) throw new Error(USAGE);
        if (values.plan !== undefined && !values.plan.trim()) throw new Error("--plan needs a file path.");
        if (values.plan && values.published) throw new Error("Use either --plan or --published.");
        const groups = loadRepeatRuns(paths, values.plan, {
          published: values.published ? publishedEvidence() : undefined,
        });
        if ([...groups.values()].some((runs) => runs.some((run) => !run.lockstep)))
          throw new Error("Arena evidence requires lockstep recordings with matching drive tracks.");
        const options = { planChecked: Boolean(values.plan), published: values.published };
        const report = values.verdicts
          ? arenaVerdictEvidence(groups, { ...options, drives })
          : arenaEvidence(groups, views, options);
        const markdown = values.verdicts ? verdictMarkdown : evidenceMarkdown;
        console.log(values.markdown ? markdown(report) : JSON.stringify(report, null, 2));
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
