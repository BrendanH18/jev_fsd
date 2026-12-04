// Offline helpers around a submission bundle (scripts/driver_submission.mjs): what it will add to the
// repository, how two bundles differ, a summary to paste into a pull request, a readiness checklist, a
// scan for things that should not be shared, and an audit of the published submissions. Nothing here
// replays a drive or needs a server; `verify` remains the proof (docs/agents.md).
import { createHash } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { canonicalJson } from "../static/js/brain/recording.js";
import { explainSuite, suiteDefinition } from "./canonical_suite.mjs";
import { isCommit, isSha256, parseArtifactJson, readArtifactBytes } from "./recording_artifacts.mjs";

export const PUBLISHED_FORMAT = "jev-published-submission/1";
// The verified 62-drive local submission of November 2026 added about 220 KiB (ROADMAP 10.3).
export const DEFAULT_SIZE_BUDGET_KIB = 1024;
const HANDLE = /^[a-z0-9][a-z0-9_-]{0,38}$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const kib = (bytes) => Number((bytes / 1024).toFixed(1));
const same = (a, b) => canonicalJson(a) === canonicalJson(b);

export const validHandle = (value) => typeof value === "string" && HANDLE.test(value);

// The handle a submitter most likely meant: "@Driving Team" gives "driving-team". Null when nothing
// usable is left.
export function suggestHandle(value) {
  const handle = String(value ?? "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .slice(0, 39);
  return validHandle(handle) ? handle : null;
}

export function handleProblem(value) {
  if (validHandle(value)) return null;
  const suggestion = suggestHandle(value);
  return `Use a submitter handle with 1–39 lowercase letters, digits, hyphens or underscores${
    suggestion && suggestion !== value ? ` (for example, ${suggestion})` : ""
  }.`;
}

// The closest known word to a mistyped one, or null.
export function nearestWord(word, words) {
  const distance = (a, b) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++)
        next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  };
  const [best] = words.map((other) => [distance(String(word), other), other]).sort((a, b) => a[0] - b[0]);
  return best && best[0] <= Math.max(2, Math.floor(String(word).length / 3)) ? best[1] : null;
}

// ---------------------------------------------------------------------------------------------
// Size: what publishing this bundle adds to the repository

// The two files `publish` writes, measured as it writes them: the tape gzipped and the report as
// indented JSON. Per drive, the recorded answers and their share of the tape before compression.
export function bundleSizes(bundle, { submitter = "submitter" } = {}) {
  const { recording, report } = bundle;
  const tapeText = `${JSON.stringify(recording)}\n`;
  const tape = gzipSync(tapeText, { level: 9 });
  const published = { format: PUBLISHED_FORMAT, submitter, recording_sha256: sha256(tape), report };
  const reportBytes = Buffer.byteLength(`${JSON.stringify(published, null, 1)}\n`);
  const drives = Object.entries(recording.drives ?? {}).map(([id, answers]) => ({
    id,
    requests: Object.keys(answers).length,
    answers: Object.values(answers).reduce((sum, queue) => sum + queue.length, 0),
    json_bytes: Buffer.byteLength(JSON.stringify(answers)),
  }));
  drives.sort((a, b) => b.json_bytes - a.json_bytes || a.id.localeCompare(b.id));
  const total = tape.length + reportBytes;
  return {
    tape_gz_bytes: tape.length,
    tape_json_bytes: Buffer.byteLength(tapeText),
    report_bytes: reportBytes,
    total_bytes: total,
    total_kib: kib(total),
    drives,
  };
}

export function sizeProblem(sizes, maxKib = DEFAULT_SIZE_BUDGET_KIB) {
  if (!Number.isFinite(maxKib) || maxKib <= 0) throw new RangeError("The size budget must be a number of KiB above 0.");
  return sizes.total_bytes > maxKib * 1024
    ? `Publishing adds ${sizes.total_kib} KiB, over the ${maxKib} KiB budget; the largest drive is ${sizes.drives[0]?.id ?? "none"}.`
    : null;
}

export function sizeText(sizes, { top = 5, maxKib = DEFAULT_SIZE_BUDGET_KIB } = {}) {
  const lines = [
    `Publishing adds ${sizes.total_kib} KiB to the repository (budget ${maxKib} KiB):`,
    `  tape   ${kib(sizes.tape_gz_bytes)} KiB gzipped (${kib(sizes.tape_json_bytes)} KiB as JSON)`,
    `  report ${kib(sizes.report_bytes)} KiB`,
    ...(sizes.drives.length ? [`Largest drives of ${sizes.drives.length}, before compression:`] : []),
    ...sizes.drives
      .slice(0, top)
      .map((drive) => `  ${drive.id}: ${kib(drive.json_bytes)} KiB, ${drive.answers} answers`),
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// Results: failures and who decided

export const failedDrives = (results) =>
  results
    .filter((drive) => !drive.pass)
    .map((drive) => ({ id: drive.challenge, map: drive.map ?? null, failures: drive.failures ?? [] }));

// Each failure reason with the number of drives it failed, most common first.
export function failureTally(results) {
  const counts = new Map();
  for (const drive of results)
    for (const reason of drive.pass ? [] : (drive.failures ?? [])) {
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
  return [...counts]
    .map(([reason, drives]) => ({ reason, drives }))
    .sort((a, b) => b.drives - a.drives || a.reason.localeCompare(b.reason));
}

// Who made the decisions across the whole submission, weighted by each drive's decision count:
// the driver itself, the harness locally, or Rules after a fallback. A drive that reports no
// shares (Rules reports none) is left out, and counted.
export function decisionShares(results) {
  const totals = { decisions: 0, model: 0, local: 0, fallback: 0 };
  let reporting = 0;
  for (const drive of results) {
    const decisions = drive.decisions;
    if (!Number.isFinite(drive.model_share) || !Number.isFinite(decisions) || decisions <= 0) continue;
    reporting++;
    totals.decisions += decisions;
    totals.model += drive.model_share * decisions;
    totals.local += (drive.local_share ?? 0) * decisions;
    totals.fallback += (drive.fallback_share ?? 0) * decisions;
  }
  const share = (value) => (totals.decisions ? Number((value / totals.decisions).toFixed(4)) : null);
  return {
    drives_reporting: reporting,
    drives_silent: results.length - reporting,
    decisions: totals.decisions,
    model_share: share(totals.model),
    local_share: share(totals.local),
    fallback_share: share(totals.fallback),
  };
}

const percent = (value) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);

export function sharesText(shares) {
  if (!shares.drives_reporting) return "No drive reports who made its decisions.";
  return `Decisions: ${shares.decisions} over ${shares.drives_reporting} drives; the driver ${percent(shares.model_share)}, local ${percent(shares.local_share)}, Rules fallback ${percent(shares.fallback_share)}${
    shares.drives_silent ? ` (${shares.drives_silent} drives report none)` : ""
  }.`;
}

// ---------------------------------------------------------------------------------------------
// Where the leaderboard will put it

// A complete run of a numbered suite ranks beside the other entries for that suite; anything else is
// listed under Custom runs. `why` gives the first reasons a run is custom.
export function placement(report) {
  const suite = explainSuite(report);
  const numbered = suiteDefinition(suite.declared) !== null && suite.declared === suite.eligible;
  return {
    section: numbered ? `suite ${suite.declared}` : "Custom runs",
    ranked: numbered,
    declared: suite.declared,
    eligible: suite.eligible,
    why: numbered ? [] : suite.issues.slice(0, 3).map((issue) => issue.path),
  };
}

// ---------------------------------------------------------------------------------------------
// Two bundles compared

const MANIFEST_FIELDS = [
  "driver",
  "model",
  "track",
  "suite_version",
  "source_commit",
  "engine",
  "engine_version",
  "prompt_hash",
];

// What changed from `before` to `after`: manifest fields, drives only one has, and every drive whose
// verdict or failure reasons moved. `regressions` passed before and fail now; `fixes` the reverse.
export function bundleDiff(before, after) {
  const fields = MANIFEST_FIELDS.filter(
    (field) => !same(before.report.manifest[field] ?? null, after.report.manifest[field] ?? null),
  ).map((field) => ({
    field,
    before: before.report.manifest[field] ?? null,
    after: after.report.manifest[field] ?? null,
  }));
  const index = (bundle) => new Map(bundle.report.results.map((drive) => [drive.challenge, drive]));
  const [a, b] = [index(before), index(after)];
  const changed = [];
  let unchanged = 0;
  for (const [id, drive] of a) {
    const other = b.get(id);
    if (!other) continue;
    if (drive.pass === other.pass && same(drive.failures ?? [], other.failures ?? [])) unchanged++;
    else
      changed.push({
        id,
        before: { pass: drive.pass, failures: drive.failures ?? [] },
        after: { pass: other.pass, failures: other.failures ?? [] },
      });
  }
  const passed = (bundle) => bundle.report.results.filter((drive) => drive.pass).length;
  return {
    comparable: !fields.some(({ field }) => field === "track" || field === "suite_version"),
    manifest: fields,
    removed: [...a.keys()].filter((id) => !b.has(id)),
    added: [...b.keys()].filter((id) => !a.has(id)),
    changed,
    regressions: changed.filter((drive) => drive.before.pass && !drive.after.pass).map((drive) => drive.id),
    fixes: changed.filter((drive) => !drive.before.pass && drive.after.pass).map((drive) => drive.id),
    unchanged,
    passed: { before: passed(before), after: passed(after) },
  };
}

export function diffText(diff) {
  const verdict = ({ pass, failures }) => (pass ? "PASS" : `FAIL (${failures.join(", ") || "no reason"})`);
  const lines = [
    `Passed ${diff.passed.before} before and ${diff.passed.after} after; ${diff.unchanged} drives unchanged.`,
    ...(diff.comparable
      ? []
      : ["The bundles differ in track or suite version, so their verdicts are not like for like."]),
    ...diff.manifest.map(
      ({ field, before, after }) => `  manifest ${field}: ${before ?? "none"} -> ${after ?? "none"}`,
    ),
    ...diff.changed.map((drive) => `  ${drive.id}: ${verdict(drive.before)} -> ${verdict(drive.after)}`),
    ...(diff.removed.length ? [`  only before: ${diff.removed.join(", ")}`] : []),
    ...(diff.added.length ? [`  only after: ${diff.added.join(", ")}`] : []),
    `${diff.regressions.length} regressions, ${diff.fixes.length} fixes.`,
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// A summary to paste into a pull request

export function submissionCard(bundle, { fileSha256, submitter, maxKib = DEFAULT_SIZE_BUDGET_KIB } = {}) {
  const { report } = bundle;
  const { manifest, results } = report;
  const passed = results.filter((drive) => drive.pass).length;
  const place = placement(report);
  const sizes = bundleSizes(bundle, submitter ? { submitter } : {});
  const shares = decisionShares(results);
  const failed = failedDrives(results);
  const cell = (value) => String(value).replaceAll("|", "\\|");
  return [
    `### Submission: ${cell(manifest.driver)}${manifest.model ? ` (${cell(manifest.model)})` : ""}`,
    "",
    "| | |",
    "|---|---|",
    ...(submitter ? [`| Submitter | @${cell(submitter)} |`] : []),
    `| Track | ${manifest.track ?? "guarded"} |`,
    `| Suite | ${place.declared} (leaderboard: ${place.section}) |`,
    `| Drives passed | ${passed} of ${results.length} |`,
    `| Who decided | ${cell(sharesText(shares))} |`,
    `| Cost | $${Number(manifest.cost_usd ?? 0).toFixed(6)} |`,
    `| Source | \`${manifest.source_commit}\`${manifest.source_dirty ? " (dirty)" : ""} |`,
    `| Runtime | ${cell(manifest.engine)} (V8 ${cell(manifest.engine_version ?? "unknown")}) |`,
    `| Repository growth | ${sizes.total_kib} KiB (budget ${maxKib} KiB) |`,
    ...(fileSha256 ? [`| Bundle SHA-256 | \`${fileSha256}\` |`] : []),
    "",
    ...(failed.length
      ? [
          "| Failed drive | Reasons |",
          "|---|---|",
          ...failed.map((drive) => `| ${cell(drive.id)} | ${cell(drive.failures.join(", ") || "none given")} |`),
          "",
        ]
      : ["Every drive passed.", ""]),
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Things that should not be shared

const PRIVATE = [
  ["api-key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["bearer-token", /\bBearer\s+[A-Za-z0-9._-]{24,}/],
  ["github-token", /\bgh[pousr]_[A-Za-z0-9]{30,}/],
  ["aws-key", /\bAKIA[0-9A-Z]{16}\b/],
  ["home-path", /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/],
  ["email", /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/],
];

// Strings in a bundle that look like a key, a token, a home folder or an e-mail address, with where
// each is. A sample shows only its first characters. At most `limit` findings.
export function privacyFindings(value, { limit = 20 } = {}) {
  const findings = [];
  const visit = (node, path) => {
    if (findings.length >= limit) return;
    if (typeof node === "string") {
      for (const [kind, pattern] of PRIVATE) {
        const found = node.match(pattern);
        if (found) {
          findings.push({ kind, path, sample: `${found[0].slice(0, 8)}…` });
          return;
        }
      }
    } else if (Array.isArray(node)) node.forEach((item, i) => visit(item, `${path}[${i}]`));
    else if (node !== null && typeof node === "object")
      for (const [key, item] of Object.entries(node)) {
        visit(key, `${path}.${key} (key)`);
        visit(item, path ? `${path}.${key}` : key);
      }
  };
  visit(value, "");
  return findings;
}

// ---------------------------------------------------------------------------------------------
// The readiness checklist

// Every item a maintainer will look at, each "pass", "fail" or "note", from the bundle alone.
// `current` (optional) is the checkout and runtime that would replay it: { source_commit,
// source_dirty, engine, engine_version }.
export function checklist(bundle, { current, maxKib = DEFAULT_SIZE_BUDGET_KIB } = {}) {
  const { report, recording } = bundle;
  const { manifest, results } = report;
  const items = [];
  const item = (name, status, detail) => items.push({ name, status, detail });
  item(
    "clean-source",
    isCommit(manifest.source_commit) && manifest.source_dirty === false ? "pass" : "fail",
    isCommit(manifest.source_commit) && manifest.source_dirty === false
      ? `recorded on commit ${manifest.source_commit.slice(0, 12)}`
      : "record on a clean checkout: keep the agent and all output outside it",
  );
  const stopped = results.filter((drive) => drive.stopped || drive.simulation_error).map((drive) => drive.challenge);
  item(
    "finished",
    report.stopped || stopped.length ? "fail" : "pass",
    report.stopped || stopped.length
      ? `the run stopped early${stopped.length ? ` (${stopped.join(", ")})` : ""}`
      : `all ${results.length} drives finished`,
  );
  const realtime = Object.entries(recording.results ?? {})
    .filter(([, drive]) => drive.mode !== "lockstep")
    .map(([id]) => id);
  item(
    "lockstep",
    realtime.length ? "fail" : "pass",
    realtime.length ? `not recorded in lockstep: ${realtime.join(", ")}` : "every drive was recorded in lockstep",
  );
  let place = null;
  try {
    place = placement(report);
    item(
      "suite",
      place.declared === "legacy" ? "fail" : place.ranked ? "pass" : "note",
      place.ranked
        ? `a complete ${place.declared} run: ranked with that suite`
        : place.declared === "legacy"
          ? "the report declares no suite: record it again with the current arena runner"
          : `listed under Custom runs${place.why.length ? ` (${place.why.join(", ")})` : ""}`,
    );
  } catch (error) {
    item("suite", "fail", error.message);
  }
  const shares = decisionShares(results);
  item(
    "own-decisions",
    !shares.drives_reporting ? "note" : shares.fallback_share > 0.5 ? "note" : "pass",
    !shares.drives_reporting
      ? "no drive reports who decided"
      : shares.fallback_share > 0.5
        ? `Rules made ${percent(shares.fallback_share)} of the decisions after fallbacks: the result is mostly Rules'`
        : `the driver made ${percent(shares.model_share)} of the decisions itself`,
  );
  const sizes = bundleSizes(bundle);
  const tooBig = sizeProblem(sizes, maxKib);
  item("size", tooBig ? "fail" : "pass", tooBig ?? `adds ${sizes.total_kib} KiB of ${maxKib} KiB allowed`);
  const privateFinds = privacyFindings(bundle, { limit: 5 });
  item(
    "privacy",
    privateFinds.length ? "fail" : "pass",
    privateFinds.length
      ? `found ${privateFinds.map((f) => `${f.kind} at ${f.path}`).join("; ")}`
      : "no key, token, home folder or e-mail address found",
  );
  if (current) {
    const mismatches = ["source_commit", "engine", "engine_version"].filter(
      (field) => current[field] !== manifest[field],
    );
    if (current.source_dirty) mismatches.push("source_dirty");
    item(
      "replay-here",
      mismatches.length ? "note" : "pass",
      mismatches.length
        ? `this checkout or runtime differs (${mismatches.join(", ")}): verify on ${manifest.engine} at the recorded commit`
        : "this checkout and runtime can replay it",
    );
  }
  return { items, ready: !items.some((entry) => entry.status === "fail"), placement: place };
}

export function checklistText({ items, ready }) {
  const mark = { pass: "[x]", fail: "[ ]", note: "[~]" };
  return [
    ...items.map((entry) => `${mark[entry.status]} ${entry.name}: ${entry.detail}`),
    ready ? "Ready to verify and send." : "Not ready: fix the unticked items first.",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// The published submissions

const DAY = /^(?!0000)\d{4}-\d{2}-\d{2}$/;
const validDay = (day) => DAY.test(day) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;

// Check every published submission under `directory` (data/submissions) without replaying it: the
// folder and file names, the report's format and handle, the tape beside it and its checksum, tapes
// with no report, and two publications of one driver, track and suite on one day.
export function auditSubmissions(directory) {
  const findings = [];
  const entries = [];
  const add = (file, message) => findings.push({ file, message });
  if (!statSync(directory, { throwIfNoEntry: false })) return { directory, submissions: entries, findings };
  if (!statSync(directory).isDirectory()) throw new Error(`${directory} is not a folder.`);
  for (const day of readdirSync(directory).sort()) {
    const dayPath = join(directory, day);
    if (!statSync(dayPath).isDirectory()) {
      add(day, "expected only dated folders here");
      continue;
    }
    if (!validDay(day)) add(day, "the folder is not a calendar date (YYYY-MM-DD)");
    const names = readdirSync(dayPath).sort();
    const seen = new Map();
    for (const name of names) {
      const file = `${day}/${name}`;
      if (name.endsWith(".json.gz")) {
        if (!names.includes(name.slice(0, -3))) add(file, "a tape with no report beside it");
        continue;
      }
      if (!name.endsWith(".json")) {
        add(file, "not a report (.json) or a tape (.json.gz)");
        continue;
      }
      if (!/^[a-z0-9][a-z0-9_-]*\.json$/.test(name)) add(file, "the name needs lowercase letters, digits, - or _");
      let published;
      try {
        published = parseArtifactJson(join(dayPath, name), readArtifactBytes(join(dayPath, name)));
      } catch (error) {
        add(file, `cannot be read: ${error.message}`);
        continue;
      }
      if (published?.format !== PUBLISHED_FORMAT) {
        add(file, `expected the format ${PUBLISHED_FORMAT}`);
        continue;
      }
      if (!validHandle(published.submitter)) add(file, "the submitter handle is not valid");
      const manifest = published.report?.manifest;
      const results = published.report?.results;
      if (!manifest || !Array.isArray(results)) {
        add(file, "the report has no manifest or results");
        continue;
      }
      let tapeOk = false;
      if (!names.includes(`${name}.gz`)) add(file, `its tape ${name}.gz is missing`);
      else if (!isSha256(published.recording_sha256)) add(file, "it has no tape checksum");
      else {
        const actual = sha256(readArtifactBytes(join(dayPath, `${name}.gz`)));
        tapeOk = actual === published.recording_sha256.toLowerCase();
        if (!tapeOk)
          add(file, `the tape's SHA-256 is ${actual}, not the ${published.recording_sha256} the report names`);
      }
      const key = `${manifest.driver}/${manifest.track ?? "guarded"}/${manifest.suite_version ?? "legacy"}`;
      if (seen.has(key)) add(file, `repeats ${seen.get(key)} (${key}) on the same day`);
      else seen.set(key, name);
      entries.push({
        file,
        date: day,
        submitter: published.submitter ?? null,
        driver: manifest.driver ?? null,
        track: manifest.track ?? "guarded",
        suite_version: manifest.suite_version ?? null,
        drives: results.length,
        passed: results.filter((drive) => drive?.pass === true).length,
        tape_verified: tapeOk,
      });
    }
  }
  return { directory, submissions: entries, findings };
}

export function auditText({ submissions, findings }) {
  return [
    ...submissions.map(
      (entry) =>
        `${entry.file}: ${entry.driver} by @${entry.submitter}, ${entry.track}, suite ${entry.suite_version ?? "none"}, ${entry.passed}/${entry.drives}, tape ${entry.tape_verified ? "verified" : "NOT verified"}`,
    ),
    ...findings.map((finding) => `PROBLEM ${finding.file}: ${finding.message}`),
    `${submissions.length} published submissions, ${findings.length} problems.`,
  ].join("\n");
}
