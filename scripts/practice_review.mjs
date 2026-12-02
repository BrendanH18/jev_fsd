// Compare exported manual attempts with one another and with guarded Arena evidence.
import { fileURLToPath } from "node:url";
import { driveScores, SCORES_VERSION } from "../static/js/bench/scores.js";
import { suiteVersion } from "../static/js/bench/suite-version.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { challengeById, challengeConfig } from "../static/js/lab/challenges.js";
import { examine, EXAMINER_VERSION } from "../static/js/lab/examiner.js";
import { challengeFailures, practiceEligible } from "../static/js/lab/practice.js";
import { checkResults, compatibleChallengeDrive, driverDisplayName } from "../static/js/lab/results.js";
import { CHALLENGE_SCORE_METHOD } from "../static/js/lab/score-inputs.js";
import { SCORE_VERSION } from "../static/js/sim/drive-score.js";
import { checkFiles, commaList, isMain, parseOptions, readJson, writeArtifact } from "./cli_tools.mjs";

const FORMAT = "jev-practice-review/1";
const INDEX = fileURLToPath(new URL("../data/results.json", import.meta.url));
const DEFAULT_DRIVERS = ["rules", "cautious", "jev", "llm:claude-haiku-5-5"];
const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim().length > 0;
const measure = (value) => Number.isFinite(value) && value >= 0;
const nullable = (value) => (measure(value) ? value : null);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const at = (date) => (text(date) ? Date.parse(date) : NaN);

function collectReports(inputs) {
  const attempts = new Map();
  let received = 0;
  for (const { name, data } of inputs) {
    const reports = Array.isArray(data) ? data : [data];
    for (const [index, report] of reports.entries()) {
      const source = { file: name, entry: index + 1 };
      if (
        !record(report) ||
        report.model_version !== SCORE_VERSION ||
        ![report.title, report.map, report.driver, report.status].every(text) ||
        !Number.isFinite(at(report.started_at))
      )
        throw new Error(`${name}, entry ${source.entry}: expected a Drive Report (coaching format ${SCORE_VERSION}).`);
      received++;
      const serialized = canonicalJson(report);
      const key = text(report.recording_id) ? `recording:${report.recording_id}` : `legacy:${serialized}`;
      const existing = attempts.get(key);
      if (existing && serialized !== existing.serialized) {
        const first = existing.sources[0];
        throw new Error(
          `${name}, entry ${source.entry}: conflicting report for recording ${report.recording_id} in ${first.file}, entry ${first.entry}.`,
        );
      }
      if (existing) existing.sources.push(source);
      else attempts.set(key, { report, serialized, sources: [source] });
    }
  }
  return { received, attempts: Array.from(attempts.values()) };
}

function scored(inputs) {
  if (inputs == null) return { status: "unavailable", values: null };
  if (inputs.method !== CHALLENGE_SCORE_METHOD) return { status: "different-method", values: null };
  const measures = ["time_s", "distance_m", "rms_jerk", "max_lat_accel"];
  const counts = ["collisions", "hard_brakes", "safety_brakes"];
  const margins = ["min_ttc_s", "min_headway_s"];
  if (
    typeof inputs.arrived !== "boolean" ||
    !measure(inputs.progress) ||
    inputs.progress > 1 ||
    !measures.every((key) => measure(inputs[key])) ||
    !counts.every((key) => count(inputs[key])) ||
    !margins.every((key) => inputs[key] === null || measure(inputs[key]))
  )
    return { status: "incomplete-measurements", values: null };
  return {
    status: "measured",
    method: CHALLENGE_SCORE_METHOD,
    values: driveScores({
      arrived: inputs.arrived,
      progress: inputs.progress,
      ...Object.fromEntries([...measures, ...counts, ...margins].map((key) => [key, inputs[key]])),
    }),
  };
}

function eligibilityOf(challenge, report, differences) {
  if (!challenge) return report.config?.challenge ? "unknown-drive" : "free-drive";
  if (report.driver !== "manual") return "non-manual";
  if (report.branched === true) return "replay-branch";
  if (report.modified === true) return "modified";
  if (report.branched !== false || report.modified !== false) return "unknown-attempt-origin";
  if (differences.length) return "different-authored-setup";
  if (!["arrived", "finished"].includes(report.status)) return "unfinished";
  if (report.resets > 0) return "reset";
  return practiceEligible(challenge, report) ? "eligible" : "incomplete-audit";
}

function incidentLog(report) {
  if (!Array.isArray(report.incidents) || !report.incidents.every((incident) => text(incident?.type))) return null;
  const counts = new Map();
  const events = report.incidents.map((incident) => {
    counts.set(incident.type, (counts.get(incident.type) ?? 0) + 1);
    return {
      type: incident.type,
      message: text(incident.message) ? incident.message : null,
      at_s: nullable(incident.at_s),
      at_m: nullable(incident.at_m),
      count: count(incident.count) ? incident.count : null,
    };
  });
  return {
    events,
    retained_by_type: Object.fromEntries(counts),
  };
}

function describeAttempt({ report, sources }, number) {
  const challenge = challengeById(report.config?.challenge);
  const authored = challenge ? challengeConfig(challenge) : null;
  const differences = Object.entries(authored ?? {}).flatMap(([field, expected]) =>
    report.config?.[field] === expected ? [] : [{ field, expected, saved: report.config?.[field] ?? null }],
  );
  if (authored && authored.map !== report.map)
    differences.push({ field: "report.map", expected: authored.map, saved: report.map });
  const eligibility = eligibilityOf(challenge, report, differences);
  const eligible = eligibility === "eligible";
  const pack = text(report.config?.pack) ? report.config.pack : null;
  const fingerprint = report.config?.map_sha;
  const mapSha = text(fingerprint) && /^[a-f0-9]{16}$/.test(fingerprint) ? fingerprint : null;
  const comparison = !eligible ? "ineligible" : pack && mapSha ? "matched-setup" : "missing-map-identity";
  const audit = eligible ? challengeFailures(challenge, report) : null;
  const sheet = eligible && challenge.roadTest ? examine(challenge, report) : null;
  const incidents = incidentLog(report);
  return {
    number,
    sources,
    drive: report.config?.challenge ?? null,
    title: (eligible && challenge?.title) || report.title,
    map: report.map,
    driver: report.driver,
    started_at: report.started_at,
    status: report.status,
    eligibility,
    setup_differences: differences,
    comparison,
    config: authored && { ...authored, pack, map_sha: mapSha },
    benchmark_verdict: audit && { pass: audit.length === 0, failures: audit },
    examiner: sheet && {
      version: EXAMINER_VERSION,
      pass: sheet.pass,
      demerits: sheet.demerits,
      max_demerits: sheet.max_demerits,
      failures: sheet.fails.map(({ reason, category, remark }) => ({ reason, category, remark })),
    },
    coaching_score: report.qualified === true && measure(report.score) && report.score <= 100 ? report.score : null,
    corridor: eligible ? scored(report.benchmarkMetrics) : { status: "ineligible", values: null },
    elapsed_s: nullable(report.elapsed_s),
    arrived: report.status === "arrived",
    incident_counts: {
      collisions: count(report.collisions) ? report.collisions : null,
      hard_brakes: count(report.hard_brakes) ? report.hard_brakes : null,
      safety_brakes: count(report.benchmarkMetrics?.safety_brakes) ? report.benchmarkMetrics.safety_brakes : null,
    },
    incidents,
  };
}

function publishedFor(index, driver, config) {
  const label = driverDisplayName(index, driver);
  for (const run of index.rows) {
    const seed = run.manifest?.suite?.drives?.[config.challenge]?.seed;
    if (run.driver !== driver || (seed !== undefined && seed !== config.seed)) continue;
    const cell = compatibleChallengeDrive({ rows: [run] }, driver, config);
    if (!cell) continue;
    return {
      driver,
      label,
      status: "matched",
      benchmark_verdict: { pass: cell.pass, failures: cell.failures },
      elapsed_s: nullable(cell.time_s),
      arrived: cell.comparison_score_inputs?.arrived ?? cell.score_inputs?.arrived ?? null,
      incident_counts: cell.incident_counts ?? null,
      corridor: scored(cell.comparison_score_inputs),
      provenance: {
        date: run.date ?? null,
        model: run.model ?? null,
        track: run.track ?? "guarded",
        suite_version: suiteVersion(run),
        engine: run.manifest?.engine ?? run.engine ?? null,
        source_commit: run.manifest?.source_commit ?? run.replay_source_commit ?? null,
        sources: run.sources,
        recording: run.recording ?? null,
        authored_seed: seed ?? null,
      },
    };
  }
  return { driver, label, status: "no-matching-publication" };
}

function delta(left, right, precision = 1) {
  return measure(left) && measure(right) ? Number((left - right).toFixed(precision)) : null;
}

function comparisonDelta(attempt, baseline) {
  const ours = attempt.corridor.values;
  const theirs = baseline.corridor.values;
  return {
    elapsed_s: delta(attempt.elapsed_s, baseline.elapsed_s),
    arrival_context:
      baseline.arrived === null ? "unavailable" : attempt.arrived === baseline.arrived ? "same" : "different",
    incident_counts: Object.fromEntries(
      Object.entries(attempt.incident_counts).map(([key, value]) => [
        key,
        delta(value, baseline.incident_counts?.[key], 0),
      ]),
    ),
    corridor:
      ours &&
      theirs &&
      Object.fromEntries(
        Object.keys(ours).map((key) => [key, delta(ours[key], theirs[key], key === "progress" ? 3 : 1)]),
      ),
  };
}

function changeFrom(attempt, earlier) {
  if (!earlier) return null;
  const currentFailures = attempt.benchmark_verdict.failures;
  const earlierFailures = earlier.benchmark_verdict.failures;
  return {
    attempt: earlier.number,
    ...comparisonDelta(attempt, earlier),
    coaching_score: delta(attempt.coaching_score, earlier.coaching_score),
    examiner_demerits: delta(attempt.examiner?.demerits, earlier.examiner?.demerits, 0),
    resolved_failures: earlierFailures.filter((failure) => !currentFailures.includes(failure)),
    new_failures: currentFailures.filter((failure) => !earlierFailures.includes(failure)),
  };
}

function recurrence(attempts, keysFor) {
  const counts = new Map();
  for (const attempt of attempts)
    for (const key of new Set(keysFor(attempt))) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts]
    .sort(([keyA, a], [keyB, b]) => b - a || keyA.localeCompare(keyB, "en"))
    .map(([type, attempts]) => ({ type, attempts }));
}

function summarizeCohort(attempts, publications) {
  attempts.sort((a, b) => at(a.started_at) - at(b.started_at) || a.number - b.number);
  let previous = null;
  let last = null;
  for (const attempt of attempts) {
    if (last && at(last.started_at) < at(attempt.started_at)) previous = last;
    attempt.previous = changeFrom(attempt, previous);
    attempt.publication_deltas = publications
      .filter((baseline) => baseline.status === "matched")
      .map((baseline) => ({ driver: baseline.driver, delta: comparisonDelta(attempt, baseline) }));
    last = attempt;
  }
  const benchmarkPasses = attempts.filter((attempt) => attempt.benchmark_verdict.pass);
  const examinerPasses = attempts[0].examiner ? attempts.filter((attempt) => attempt.examiner.pass) : null;
  return {
    config: attempts[0].config,
    benchmark_passes: benchmarkPasses.length,
    first_benchmark_pass: benchmarkPasses[0]?.number ?? null,
    examiner_passes: examinerPasses?.length ?? null,
    first_examiner_pass: examinerPasses?.[0]?.number ?? null,
    attempts_with_incident_logs: attempts.filter(({ incidents }) => incidents !== null).length,
    audit_failure_frequency: recurrence(attempts, (attempt) => attempt.benchmark_verdict.failures),
    retained_incident_frequency: recurrence(attempts, (attempt) =>
      Object.keys(attempt.incidents?.retained_by_type ?? {}),
    ),
    publications,
    attempts,
  };
}

export function reviewPractice(inputs, index, { drives = null, drivers = DEFAULT_DRIVERS } = {}) {
  checkResults(index);
  for (const driver of drivers)
    if (!Object.hasOwn(index.drivers, driver)) throw new Error(`Unknown published driver: ${driver}.`);
  const collection = collectReports(inputs);
  const groups = new Map();
  const unmatched = [];
  let selected = 0;
  for (const [i, attempt] of collection.attempts.entries()) {
    if (drives && !drives.includes(attempt.report.config?.challenge)) continue;
    const row = describeAttempt(attempt, i + 1);
    selected++;
    if (row.comparison !== "matched-setup") {
      unmatched.push(row);
      continue;
    }
    const key = JSON.stringify(row.config);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  const cohorts = Array.from(groups.values(), (attempts) =>
    summarizeCohort(
      attempts,
      drivers.map((driver) => publishedFor(index, driver, attempts[0].config)),
    ),
  );
  return {
    format: FORMAT,
    benchmark_score_formula_version: SCORES_VERSION,
    results_index: "data/results.json",
    coverage: {
      received: collection.received,
      duplicates: collection.received - collection.attempts.length,
      selected,
      matched_setup_attempts: selected - unmatched.length,
      unmatched_attempts: unmatched.length,
      cohorts: cohorts.length,
      published_pairs: cohorts.reduce(
        (total, cohort) => total + cohort.attempts.reduce((sum, attempt) => sum + attempt.publication_deltas.length, 0),
        0,
      ),
    },
    cohorts,
    unmatched,
  };
}

const USAGE = `Usage: node --experimental-default-type=module scripts/practice_review.mjs --reports FILE[,FILE...] [options]

  --reports FILES    Drive Report or Drive History exports (.json or .json.gz)
  --drive IDS        Only these authored drive IDs, separated by commas
  --driver IDS       Published drivers, separated by commas
                     Default: ${DEFAULT_DRIVERS.join(", ")}
  --output PATH      Save JSON atomically (use .gz to compress)

The report uses the committed results index. Deltas show the newer or manual
value minus its baseline. Unknown measurements remain null.
`;

if (isMain(import.meta.url)) {
  try {
    const { help, args } = parseOptions(process.argv.slice(2), ["reports", "drive", "driver", "output"]);
    if (help) console.log(USAGE.trimEnd());
    else {
      const files = commaList("reports", args.reports);
      if (!files) throw new Error("Supply --reports with at least one browser export. Use --help for usage.");
      checkFiles(
        { "results-index": INDEX, ...Object.fromEntries(files.map((file, i) => [`reports-${i + 1}`, file])) },
        { output: args.output },
      );
      const drives = commaList("drive", args.drive);
      for (const drive of drives ?? []) if (!challengeById(drive)) throw new Error(`Unknown authored drive: ${drive}.`);
      const drivers = commaList("driver", args.driver) ?? DEFAULT_DRIVERS;
      const report = reviewPractice(
        files.map((name) => ({ name, data: readJson(name, { maxBytes: MAX_INPUT_BYTES }) })),
        readJson(INDEX),
        { drives, drivers },
      );
      const output = `${JSON.stringify(report, null, 2)}\n`;
      if (args.output) writeArtifact(args.output, output, { gzip: args.output.endsWith(".gz") });
      else process.stdout.write(output);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
