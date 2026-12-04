// Tools over saved arena evaluations (lab/history.js): bundles of several runs, compressed
// exports, finding a copy already saved, trends and changed verdicts across saved runs, choosing a
// baseline, merging and narrowing evaluations, and storage readouts. Pure functions of validated
// evaluations, except the two that read a file or ask the browser about storage.
import { conditionDifferences, MAX_IMPORT_BYTES, MAX_SAVED_RUNS, validateEvaluation } from "./history.js";

export const BUNDLE_SCHEMA = "jev-agent-evaluation-bundle-v1";

// Every saved run in one file, newest first as the history lists them.
export function evaluationBundle(runs, exportedAt = new Date().toISOString()) {
  return { schema: BUNDLE_SCHEMA, exported_at: exportedAt, runs: runs.map((run) => validateEvaluation(run)) };
}

// The evaluations a parsed file holds: a bundle's runs, or the one evaluation of a plain export.
// Each is validated; a bundle names the run that fails.
export function evaluationsOf(value) {
  if (value?.schema !== BUNDLE_SCHEMA) return [validateEvaluation(value)];
  if (!Array.isArray(value.runs) || !value.runs.length) throw new Error("The bundle holds no evaluations.");
  if (value.runs.length > MAX_SAVED_RUNS)
    throw new Error(`A bundle can hold at most ${MAX_SAVED_RUNS} evaluations; this one has ${value.runs.length}.`);
  return value.runs.map((run, index) => {
    try {
      return validateEvaluation(run);
    } catch (error) {
      throw new Error(`Evaluation ${index + 1} of the bundle: ${error.message}`, { cause: error });
    }
  });
}

async function streamBytes(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw new Error(`The file expands to more than ${limit / (1024 * 1024)} MiB.`);
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// The JSON in a chosen or dropped file: plain, or gzip-compressed (told by its first two bytes, not
// its name). The size limit applies to the file and to what it expands to.
export async function readEvaluationFile(file, limit = MAX_IMPORT_BYTES) {
  if (file.size > limit) throw new Error(`Choose an export no larger than ${limit / (1024 * 1024)} MiB.`);
  const magic = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  let text = null;
  if (magic[0] === 0x1f && magic[1] === 0x8b) {
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (typeof DecompressionStream !== "function")
      throw new Error("This browser cannot read a compressed export. Decompress the .gz file first.");
    try {
      bytes = await streamBytes(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), limit);
    } catch (error) {
      if (/expands/.test(error.message)) throw error;
      throw new Error("The compressed export is damaged.", { cause: error });
    }
    text = new TextDecoder("utf-8").decode(bytes);
  }
  try {
    return JSON.parse(text ?? (await file.text()));
  } catch (error) {
    throw new Error("The file is not JSON.", { cause: error });
  }
}

// A JSON payload gzip-compressed for download, or null where the browser cannot compress.
export async function gzipJson(payload) {
  if (typeof CompressionStream !== "function") return null;
  const text = `${JSON.stringify(payload)}\n`;
  const bytes = await streamBytes(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")), Infinity);
  return new Blob([bytes], { type: "application/gzip" });
}

// (a run's identity leaves out its name, which can change after it is saved)
const identity = (run) => JSON.stringify({ ...run, label: undefined });

// Where an evaluation is already saved, or -1: the same run whatever it has since been named.
export function findSavedCopy(saved, run) {
  const key = identity(run);
  return saved.findIndex((other) => other.created_at === run.created_at && identity(other) === key);
}

const finishedRows = (run) => run.results.filter((r) => !r.stopped);

// Each agent's passes in every saved run that has it, oldest first.
export function passRateTrend(saved) {
  const byAgent = new Map();
  const oldestFirst = [...saved].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  for (const run of oldestFirst) {
    const agents = new Map();
    for (const r of finishedRows(run)) {
      const tally = agents.get(r.brain) ?? { passed: 0, total: 0 };
      tally.total++;
      if (r.pass) tally.passed++;
      agents.set(r.brain, tally);
    }
    for (const [brain, tally] of agents) {
      if (!byAgent.has(brain)) byAgent.set(brain, []);
      byAgent.get(brain).push({ created_at: run.created_at, ...tally });
    }
  }
  return [...byAgent].map(([brain, points]) => ({ brain, points }));
}

// "58/60 → 59/60 → 60/60", the last eight runs at most.
export const trendText = (points) =>
  `${points.length > 8 ? "… → " : ""}${points
    .slice(-8)
    .map((point) => `${point.passed}/${point.total}`)
    .join(" → ")}`;

// Drives whose verdict changed between two saved runs made under the same conditions by the same
// agent: nondeterminism on the lockstep clock, or a real change in the code between the runs.
// Newest change first; each names the two runs.
export function verdictFlips(saved) {
  const oldestFirst = [...saved].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const last = new Map();
  const flips = [];
  for (const run of oldestFirst)
    for (const r of finishedRows(run)) {
      if (r.simulation_error) continue;
      const key = JSON.stringify([r.brain, r.challenge, r.track ?? "guarded"]);
      const before = last.get(key);
      if (before && before.r.pass !== r.pass && !conditionDifferences(r, before.r).length)
        flips.push({
          brain: r.brain,
          challenge: r.challenge,
          mode: r.mode,
          from: { created_at: before.run.created_at, pass: before.r.pass },
          to: { created_at: run.created_at, pass: r.pass, failures: r.failures ?? [] },
        });
      last.set(key, { r, run });
    }
  return flips.reverse();
}

// The saved run to compare an evaluation with: another run, on the same clock and track, that shares
// the most (agent, drive) pairs with it; the newest of equals. -1 when none shares any.
export function suggestBaseline(run, saved) {
  if (!run?.results?.length) return -1;
  const pair = (r) => JSON.stringify([r.brain, r.challenge, r.mode, r.track ?? "guarded"]);
  const mine = new Set(run.results.map(pair));
  let best = -1,
    bestShared = 0,
    bestTime = -Infinity;
  saved.forEach((other, index) => {
    if (other === run || findSavedCopy([other], run) === 0) return;
    const shared = new Set(other.results.map(pair).filter((key) => mine.has(key))).size;
    const time = Date.parse(other.created_at);
    if (shared > bestShared || (shared === bestShared && shared > 0 && time > bestTime)) {
      best = index;
      bestShared = shared;
      bestTime = time;
    }
  });
  return best;
}

// Why a saved run would not compare with an evaluation run now: an older challenge set, or results
// saved under another engine label. An empty list means it compares.
export function runStaleness(run, { challengeVersion, engineVersion }) {
  const reasons = [];
  if (run.challenge_version !== challengeVersion)
    reasons.push(`challenge set ${run.challenge_version}, now ${challengeVersion}`);
  const engines = [...new Set(run.results.map((r) => r.engine_version).filter(Boolean))];
  if (engines.length && !engines.includes(engineVersion))
    reasons.push(`simulation ${engines.join(" / ")}, now ${engineVersion}`);
  return reasons;
}

// Two evaluations as one, for a table of agents that were run apart: every attempt of both, the
// newer run's where both have the same agent on the same drive. They must share a clock, a track
// and a suite label, as one evaluation does.
export function mergeEvaluations(a, b) {
  const [older, newer] = Date.parse(a.created_at) <= Date.parse(b.created_at) ? [a, b] : [b, a];
  const setup = (run) =>
    JSON.stringify([
      run.schema,
      [...new Set(run.results.map((r) => r.mode))],
      [...new Set(run.results.map((r) => r.track ?? "guarded"))],
      run.suite_version ?? null,
    ]);
  if (older.results.length && newer.results.length && setup(older) !== setup(newer))
    throw new Error("Only evaluations in the same format, on the same decision clock, track and suite, can be merged.");
  const key = (r) => JSON.stringify([r.challenge, r.brain]);
  const replaced = new Set(newer.results.map(key));
  return validateEvaluation({
    schema: newer.schema,
    ...(newer.suite_version === undefined ? {} : { suite_version: newer.suite_version }),
    challenge_version: Math.max(older.challenge_version, newer.challenge_version),
    created_at: newer.created_at,
    label: "Merged evaluation",
    status: older.status === "complete" && newer.status === "complete" ? "complete" : "stopped",
    results: [...older.results.filter((r) => !replaced.has(key(r))), ...newer.results],
  });
}

// An evaluation narrowed to some of its attempts (the rows a table shows, one agent's attempts),
// still a valid export: its plan keeps only those attempts.
export function subsetEvaluation(run, keep) {
  const results = run.results.filter(keep);
  if (!results.length) throw new Error("No attempts to export.");
  const kept = new Set(results.map((r) => JSON.stringify([r.challenge, r.brain])));
  return validateEvaluation({
    ...run,
    status: run.status === "complete" && results.some((r) => r.stopped) ? "stopped" : run.status,
    ...(run.plan
      ? { plan: { ...run.plan, attempts: run.plan.attempts.filter((pair) => kept.has(JSON.stringify(pair))) } }
      : {}),
    results,
  });
}

export function bytesText(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// "3 of 20 evaluations saved · 4.2 MB of 200.0 MB · in this browser's database"
export function usageText(usage) {
  const where =
    usage.kind === "indexedDB"
      ? "in this browser's database"
      : "in this browser's small fallback store (a private window, or storage is blocked)";
  return `${usage.runs} of ${usage.limit_runs} evaluations saved · ${bytesText(usage.bytes)} of ${bytesText(usage.limit_bytes)} · ${where}`;
}

// What to say when the next save would evict the oldest run: the history is at its run limit, or
// nine tenths of its room is used. Empty while there is room.
export function usageWarning(usage) {
  if (usage.runs >= usage.limit_runs)
    return `The history is full: the next evaluation saved replaces the oldest of the ${usage.limit_runs}. Export the runs to keep.`;
  if (usage.limit_bytes > 0 && usage.bytes / usage.limit_bytes >= 0.9)
    return "The history is nearly out of room: the next evaluation saved may replace the oldest. Export the runs to keep.";
  return "";
}

// Asks the browser not to evict this site's storage under pressure, and reports what it holds.
// Never throws: a browser without the Storage API answers { supported: false }.
export async function requestPersistence(storage = globalThis.navigator?.storage) {
  if (!storage?.persist) return { supported: false, persisted: false };
  try {
    const persisted = (await storage.persisted?.()) || (await storage.persist());
    const estimate = (await storage.estimate?.()) ?? {};
    return {
      supported: true,
      persisted: Boolean(persisted),
      usage: estimate.usage ?? null,
      quota: estimate.quota ?? null,
    };
  } catch {
    return { supported: true, persisted: false, usage: null, quota: null };
  }
}
export function persistenceText(result) {
  if (!result.supported) return "This browser does not say whether it keeps saved evaluations.";
  const room =
    Number.isFinite(result.usage) && Number.isFinite(result.quota)
      ? ` The site uses ${bytesText(result.usage)} of the ${bytesText(result.quota)} the browser allows it.`
      : "";
  return `${result.persisted ? "The browser will keep saved evaluations until you delete them." : "The browser may still clear saved evaluations when storage runs low; export the ones that matter."}${room}`;
}

// A saved run in the page address (`run`), by the time it was made, and back again.
export const savedRunParam = (run) => run?.created_at ?? "";
export function findRunByParam(saved, value) {
  if (!value) return -1;
  return saved.findIndex((run) => run.created_at === value);
}
