// Inspect stored decision queues without starting a server or reconstructing a request.
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { suiteVersion } from "../static/js/bench/suite-version.js";
import { ModelRecording, canonicalJson, sameResult } from "../static/js/brain/recording.js";
import { parseArenaTape } from "./arena_tape.mjs";
import { checkMode, commaList, isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { LOCAL_RECORDING_FORMAT } from "./local_recording.mjs";
import { MAX_RECORDING_BYTES, isId, isRecord, parseArtifactJson, readRecordingJson } from "./recording_artifacts.mjs";

const USAGE = `Inspect saved decisions offline. Reports never include prompts, response bodies or error messages.

node --experimental-default-type=module scripts/inspect_tape.mjs --tape <file[.gz]|-> [--against <baseline[.gz]|->]
  --drive <id[,id...]>   limit the report to exact drive IDs
  --requests            show a bounded table of request queues or changed queues
  --request <key>       show one exact request key and each stored answer's disposition
  --limit <n>           show at most n queues or answers per drive (default 20)
  --json                emit the full report as JSON
  --check complete      require a known, complete drive plan in the selected scope
  --check same          require complete, matching tapes in the selected scope
  --help                show usage
`;

const same = (a, b) => (a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b));
const text = (value) => (typeof value === "string" ? value : null);
const flag = (value) => (typeof value === "boolean" ? value : null);
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
const dollars = (value) => (Number.isFinite(value) && value >= 0 ? value : null);

function openTape(raw) {
  const arena = raw?.format === LOCAL_RECORDING_FORMAT || raw?.header?.arena !== undefined;
  const tape = arena ? parseArenaTape(raw) : ModelRecording.parse(raw);
  const { header, results, drives } = tape;
  const config = arena ? header.arena : header.bench;
  if (!isRecord(config)) throw new Error("Expected an Arena or benchmark recording.");
  const manifest = header.manifest;
  const planned = arena ? config.ids : manifest?.suite?.ids;
  if (
    planned !== undefined &&
    (!Array.isArray(planned) || !planned.every(isId) || new Set(planned).size !== planned.length)
  )
    throw new Error("The recording's plan needs distinct, nonempty drive IDs.");
  const ids = [
    ...new Set([
      ...(planned ?? []),
      ...Object.keys(results),
      ...Object.keys(drives),
      ...Object.keys(tape.scenarios ?? {}),
    ]),
  ];
  const heldout =
    !arena &&
    (config.heldout === true ||
      [header.seed, config.seed, ...(Array.isArray(config.seeds) ? config.seeds : [])].some(
        (seed) => (typeof seed === "number" || typeof seed === "string") && HELDOUT_SEEDS.includes(Number(seed)),
      ) ||
      ids.some((id) => HELDOUT_SEEDS.includes(Number(/^s(\d+)-\d+$/.exec(id)?.[1]))));
  const fingerprints = arena ? header.maps : { [header.map ?? config.map ?? "map"]: header.map_sha };
  const maps = Object.fromEntries(Object.entries(fingerprints).map(([id, hash]) => [id, text(hash)]));
  return {
    tape,
    ids,
    planned: planned === undefined ? null : new Set(planned),
    expected: planned?.length ?? count(config.count),
    heldout,
    provenance: {
      kind: arena ? "arena" : "benchmark",
      tape_format: raw.format,
      driver: header.driver,
      model: text(header.model),
      suite: suiteVersion(header),
      track: text(config.track) ?? "guarded",
      engine: text(header.engine),
      engine_version: text(manifest?.engine_version),
      endpoint_timeout_s: Number.isFinite(header.endpoint?.timeout_s) ? header.endpoint.timeout_s : null,
      source_commit: text(manifest?.source_commit),
      source_dirty: flag(manifest?.source_dirty),
      recorded_at: text(header.recorded_at),
      prompt_hash: text(manifest?.prompt_hash ?? header.versions?.llm_prompt),
      maps,
    },
    conditions: arena
      ? { set: config.set }
      : Object.fromEntries(
          [
            "map",
            "bbox",
            "pack",
            "seed",
            "weather",
            "features",
            "mode",
            "npcs",
            "park",
            "hour",
            "without",
            "cover",
          ].map((name) => [name, config[name]]),
        ),
  };
}

function coverage(input, ids) {
  const { tape, planned, expected } = input;
  const { results, drives } = tape;
  const present = (table, id) => Object.hasOwn(table ?? {}, id);
  const missing = [];
  const bench = input.provenance.kind === "benchmark";
  const totals = { finished: 0, passed: 0, failed: 0, unknown_verdict: 0, incomplete: 0, unexpected: 0 };
  for (const id of ids) {
    const found = present(drives, id) && present(results, id) && (!bench || present(tape.scenarios, id));
    if (planned && !planned.has(id)) totals.unexpected++;
    if (!found) {
      missing.push(id);
      totals.incomplete++;
      continue;
    }
    totals.finished++;
    if (results[id].pass === true) totals.passed++;
    else if (results[id].pass === false) totals.failed++;
    else totals.unknown_verdict++;
  }
  // Without explicit IDs, the planned count can verify the entire legacy benchmark only.
  const all = ids.length === input.ids.length;
  const target = planned ? ids.length - totals.unexpected : all ? expected : null;
  const unlisted = target == null ? null : Math.max(0, target - ids.length);
  const complete =
    target !== null &&
    target > 0 &&
    totals.passed + totals.failed === target &&
    totals.incomplete === 0 &&
    totals.unexpected === 0;
  return { ...totals, expected: target, complete, unlisted, ...(input.heldout ? {} : { missing }) };
}

function outcomeType(outcome, local) {
  if (outcome.timeout) return "timeout";
  if (outcome.cancelled) return "cancelled";
  if (outcome.error) return "transport_error";
  if (local && Object.hasOwn(outcome.response, "failure")) return "driver_failure";
  return "response";
}

function emptyStats() {
  return {
    requests: 0,
    answers: 0,
    responses: 0,
    timeouts: 0,
    cancellations: 0,
    transport_errors: 0,
    driver_failures: 0,
    repeated_queues: 0,
    variable_queues: 0,
    raw_responses: 0,
    http_statuses: {},
  };
}

const counter = {
  timeout: "timeouts",
  cancelled: "cancellations",
  transport_error: "transport_errors",
  driver_failure: "driver_failures",
  response: "responses",
};

function httpStatus(outcome) {
  const status = outcome.error?.status;
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : null;
}

function countAnswer(stats, outcome, type) {
  stats[counter[type]]++;
  if (outcome.raw_response) stats.raw_responses++;
  const status = httpStatus(outcome);
  if (status !== null) stats.http_statuses[status] = (stats.http_statuses[status] ?? 0) + 1;
}

function queueReport(queue, local, totals, limit = 0) {
  const stats = emptyStats();
  const outcomes = [];
  stats.requests = 1;
  stats.answers = queue.length;
  stats.repeated_queues = Number(queue.length > 1);
  stats.variable_queues = Number(queue.slice(1).some((answer) => !same(queue[0], answer)));
  for (const [index, outcome] of queue.entries()) {
    const type = outcomeType(outcome, local);
    countAnswer(stats, outcome, type);
    countAnswer(totals, outcome, type);
    if (index < limit) {
      const status = httpStatus(outcome);
      outcomes.push({
        occurrence: index + 1,
        type,
        ...(status !== null ? { http_status: status } : {}),
        ...(outcome.raw_response ? { raw_response: true } : {}),
      });
    }
  }
  for (const key of ["requests", "answers", "repeated_queues", "variable_queues"]) totals[key] += stats[key];
  return { ...stats, ...(limit > 0 ? { outcomes, omitted: queue.length - outcomes.length } : {}) };
}

function driveReport(input, id, options) {
  const { tape } = input;
  const queue = tape.drives[id] ?? {};
  const local = tape.format === LOCAL_RECORDING_FORMAT;
  const behavior = local ? tape.header.behaviors[id] : null;
  const result = tape.results[id];
  const totals = emptyStats();
  const requests = [];
  if (options.request && Object.hasOwn(queue, options.request)) {
    requests.push({ key: options.request, ...queueReport(queue[options.request], local, totals, options.limit) });
  } else if (!options.request) {
    for (const key of Object.keys(queue).sort()) {
      const stats = queueReport(queue[key], local, totals);
      if (options.requests && requests.length < options.limit) requests.push({ key, ...stats });
    }
  }
  return {
    id,
    has_queue: Object.hasOwn(tape.drives, id),
    has_result: Object.hasOwn(tape.results, id),
    has_scenario: input.provenance.kind === "benchmark" ? Object.hasOwn(tape.scenarios, id) : null,
    pass: flag(result?.pass),
    cost_usd: dollars(result?.cost_usd),
    result_sha: text(result?.result_sha),
    ...(behavior
      ? { local_behavior: { question_driven: behavior.questionDriven, timeout_ms: behavior.timeoutMs } }
      : {}),
    totals,
    ...(options.request || options.requests ? { requests, omitted_requests: totals.requests - requests.length } : {}),
  };
}

function diffQueues(before, after, local, options) {
  const keys = options.request
    ? [options.request]
    : [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const totals = {
    unchanged_queues: 0,
    added_queues: 0,
    removed_queues: 0,
    changed_queues: 0,
    added_occurrences: 0,
    removed_occurrences: 0,
    changed_types: 0,
    changed_values: 0,
  };
  const requests = [];
  for (const key of keys) {
    const earlier = Object.hasOwn(before, key) ? before[key] : [];
    const later = Object.hasOwn(after, key) ? after[key] : [];
    const common = Math.min(earlier.length, later.length);
    const added = later.length - common;
    const removed = earlier.length - common;
    let changed_types = 0;
    let changed_values = 0;
    let first = null;
    for (let index = 0; index < common; index++) {
      const expected = outcomeType(earlier[index], local);
      const actual = outcomeType(later[index], local);
      if (expected !== actual) changed_types++;
      else if (!same(earlier[index], later[index])) changed_values++;
      else continue;
      first ??= { occurrence: index + 1, before: expected, after: actual };
    }
    if (!added && !removed && !first) {
      if (common) totals.unchanged_queues++;
      continue;
    }
    const change = !earlier.length ? "added_queues" : !later.length ? "removed_queues" : "changed_queues";
    totals[change]++;
    totals.added_occurrences += added;
    totals.removed_occurrences += removed;
    totals.changed_types += changed_types;
    totals.changed_values += changed_values;
    if ((options.requests || options.request) && requests.length < options.limit) {
      first ??= {
        occurrence: common + 1,
        before: earlier[common] ? outcomeType(earlier[common], local) : null,
        after: later[common] ? outcomeType(later[common], local) : null,
      };
      requests.push({ key, change, added, removed, changed_types, changed_values, first });
    }
  }
  return {
    ...totals,
    ...(options.requests || options.request
      ? {
          requests,
          omitted_requests: totals.added_queues + totals.removed_queues + totals.changed_queues - requests.length,
        }
      : {}),
  };
}

function differences(baseline, input, ids, options) {
  const before = baseline.tape;
  const after = input.tape;
  const local = after.format === LOCAL_RECORDING_FORMAT;
  const changedContext = [];
  for (const field of [
    "driver",
    "model",
    "track",
    "engine",
    "engine_version",
    "endpoint_timeout_s",
    "prompt_hash",
    "maps",
    "suite",
  ])
    if (!same(baseline.provenance[field], input.provenance[field])) changedContext.push(field);
  for (const key of new Set([...Object.keys(baseline.conditions), ...Object.keys(input.conditions)]))
    if (!same(baseline.conditions[key], input.conditions[key])) changedContext.push(key);
  const drives = ids.map((id) => {
    const previous = before.results[id];
    const current = after.results[id];
    const queues = diffQueues(before.drives[id] ?? {}, after.drives[id] ?? {}, local, options);
    const result_matches = previous && current ? storedResultMatches(previous, current, input.provenance.kind) : null;
    const beforeScenario = before.scenarios?.[id] ?? before.header.manifest?.suite?.drives?.[id];
    const afterScenario = after.scenarios?.[id] ?? after.header.manifest?.suite?.drives?.[id];
    const scenario_matches =
      beforeScenario === undefined && afterScenario === undefined ? null : same(beforeScenario, afterScenario);
    const driver_behavior_matches = local ? same(before.header.behaviors[id], after.header.behaviors[id]) : null;
    const before_verdict = flag(previous?.pass);
    const after_verdict = flag(current?.pass);
    return { id, result_matches, scenario_matches, driver_behavior_matches, before_verdict, after_verdict, ...queues };
  });
  const matching =
    changedContext.length === 0 &&
    drives.every(
      (row) =>
        row.result_matches === true &&
        row.scenario_matches !== false &&
        row.driver_behavior_matches !== false &&
        row.added_queues + row.removed_queues + row.changed_queues === 0,
    );
  return { matching, changed_context: changedContext, drives };
}

function storedResultMatches(before, after, kind) {
  if (kind === "benchmark") return sameResult(before, after);
  // Arena's result fingerprint excludes display-only comparison measurements.
  const { comparison_score_inputs: _previous, ...previous } = before;
  const { comparison_score_inputs: _current, ...current } = after;
  return sameResult(previous, current);
}

function reportFor(input, ids, options) {
  return {
    provenance: input.provenance,
    heldout: input.heldout,
    coverage: coverage(input, ids),
    ...(input.heldout ? {} : { drives: ids.map((id) => driveReport(input, id, options)) }),
  };
}

function inspect(value, against, options) {
  const input = openTape(value);
  const baseline = against === undefined ? null : openTape(against);
  if ((input.heldout || baseline?.heldout) && (baseline || options.drive || options.request || options.requests))
    throw new Error("Held-out tapes allow aggregate coverage only.");
  if (
    baseline &&
    (baseline.provenance.kind !== input.provenance.kind ||
      baseline.provenance.tape_format !== input.provenance.tape_format)
  )
    throw new Error("Comparison requires recordings from the same suite and tape families.");
  const known = new Set([...input.ids, ...(baseline?.ids ?? [])]);
  const ids = options.drive ?? [...known];
  for (const id of ids) if (!known.has(id)) throw new Error(`Unknown drive ${JSON.stringify(id)}.`);
  if (
    options.request &&
    !ids.some((id) => [input, baseline].some((side) => Object.hasOwn(side?.tape.drives[id] ?? {}, options.request)))
  )
    throw new Error(`Unknown request ${JSON.stringify(options.request)} in selected drives.`);
  const report = reportFor(input, ids, options);
  if (baseline) {
    report.baseline = reportFor(baseline, ids, { ...options, requests: false, request: undefined });
    report.comparison = differences(baseline, input, ids, options);
  }
  return report;
}

async function readInput(path) {
  if (path !== "-") return readRecordingJson(path);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > MAX_RECORDING_BYTES) throw new Error("stdin exceeds the recording size limit.");
    chunks.push(chunk);
  }
  const buffer = Buffer.concat(chunks, bytes);
  const gzip = buffer[0] === 0x1f && buffer[1] === 0x8b;
  return parseArtifactJson(gzip ? "stdin.gz" : "stdin", buffer, MAX_RECORDING_BYTES);
}

function render(report) {
  const { provenance, coverage, heldout, drives, baseline, comparison } = report;
  const show = JSON.stringify;
  const lines = [
    `${heldout ? "Held-out " : ""}${provenance.kind} recording for ${show(provenance.driver)} (${show(provenance.track)}, ${show(provenance.suite)})`,
    `${coverage.finished}/${coverage.expected ?? "?"} finished · ${coverage.passed} passed · ${coverage.failed} failed · ${coverage.unknown_verdict} unknown verdicts`,
    `Coverage ${coverage.complete ? "complete" : "unverified"} · ${coverage.incomplete} incomplete · ${coverage.unexpected} unexpected`,
  ];
  if (provenance.source_commit)
    lines.push(`Source ${show(provenance.source_commit)}${provenance.source_dirty ? " (dirty)" : ""}`);
  if (provenance.engine) lines.push(`Engine ${show(provenance.engine)}`);
  for (const [id, hash] of Object.entries(provenance.maps))
    if (hash) lines.push(`Map ${show(id)} fingerprint ${show(hash)}`);
  for (const row of drives ?? []) {
    const { totals } = row;
    const result = row.pass === null ? "unknown" : row.pass ? "pass" : "fail";
    lines.push(
      `${show(row.id)} ${result} · ${totals.answers} answers in ${totals.requests} queues · ${totals.timeouts} timeouts · ${totals.cancellations} cancellations · ${totals.transport_errors} transport errors · ${totals.driver_failures} driver failures`,
    );
    const missing = [
      !row.has_queue && "decision table",
      !row.has_result && "result",
      row.has_scenario === false && "scenario",
    ].filter(Boolean);
    if (missing.length) lines.push(`  Missing ${missing.join(", ")}`);
    for (const request of row.requests ?? []) {
      lines.push(`  ${show(request.key)} ${request.answers} answers${request.variable_queues ? " (varying)" : ""}`);
      for (const answer of request.outcomes ?? [])
        lines.push(
          `    ${answer.occurrence}. ${answer.type}${answer.http_status ? ` (HTTP ${answer.http_status})` : ""}${answer.raw_response ? " (raw)" : ""}`,
        );
      if (request.omitted) lines.push(`    … ${request.omitted} more answers`);
    }
    if (row.omitted_requests) lines.push(`  … ${row.omitted_requests} more queues`);
  }
  if (comparison) {
    lines.push(`Baseline coverage ${baseline.coverage.finished}/${baseline.coverage.expected ?? "?"} finished`);
    lines.push(`Comparison ${comparison.matching ? "matching" : "different"}`);
    if (comparison.changed_context.length) lines.push(`Changed context ${comparison.changed_context.join(", ")}`);
    for (const row of comparison.drives) {
      const status = row.result_matches === null ? "unavailable" : row.result_matches ? "matches" : "differs";
      const scenario = row.scenario_matches === false ? " · scenario differs" : "";
      const behavior = row.driver_behavior_matches === false ? " · driver behavior differs" : "";
      lines.push(
        `  ${show(row.id)} ${row.added_queues} added · ${row.removed_queues} removed · ${row.changed_queues} changed queues · result ${status}${scenario}${behavior}`,
      );
      for (const request of row.requests ?? [])
        lines.push(
          `    ${show(request.key)} occurrence ${request.first.occurrence} ${request.first.before ?? "absent"} → ${request.first.after ?? "absent"}`,
        );
      if (row.omitted_requests) lines.push(`    … ${row.omitted_requests} more changed queues`);
    }
  }
  return lines.join("\n");
}

async function main(argv) {
  const { help, args } = parseOptions(
    argv,
    ["tape", "against", "drive", "request", "limit", "check"],
    ["json", "requests"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  if (!args.tape) throw new Error("--tape is required. Use --help for usage.");
  if (args.tape === "-" && args.against === "-") throw new Error("Read only one recording from stdin.");
  if (args.request && args.requests) throw new Error("Choose --request or --requests.");
  checkMode(args.check, ["complete", "same"]);
  if (args.check === "same" && (!args.against || args.request))
    throw new Error("--check same needs --against and compares all queues in the selected drives.");
  const options = {
    ...args,
    drive: commaList("drive", args.drive),
    limit: wholeNumber("limit", args.limit, 20, { min: 1 }),
  };
  const value = await readInput(args.tape);
  const against = args.against ? await readInput(args.against) : undefined;
  const report = inspect(value, against, options);
  console.log(args.json ? JSON.stringify(report, null, 2) : render(report));
  const complete = report.coverage.complete && (report.baseline?.coverage.complete ?? true);
  if (args.check === "same" && (!report.comparison?.matching || !complete)) return 1;
  if (args.check === "complete" && !complete) return 1;
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`inspect_tape: ${error.message}\n`);
    process.exitCode = 2;
  }
}
