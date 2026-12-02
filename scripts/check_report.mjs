// Triage saved Node check reports without rerunning checks or replaying their captured output.
import { statSync } from "node:fs";
import { posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFiles, commaList, isMain, parseOptions, readJson, wholeNumber, writeArtifact } from "./cli_tools.mjs";
import { checkSelection, isRepositoryCheck } from "./node_checks.mjs";

const USAGE = `Usage: node scripts/check_report.mjs --reports FILE[,FILE...] [options]
  --baseline FILE[,FILE...]  compare with another group of saved reports
  --match TEXT               only checks whose paths contain this text
  --status STATUS            all, passed, failed, flaky, skipped or absent (default all)
  --transition CHANGE        filter by the change from baseline
  --failure-mode KIND        filter by current exit, signal, timeout, interrupted, startup or unspecified failures
  --min-slowdown SECONDS      keep matched passing timings whose median increased by at least this much
  --sort ORDER               name, duration, change, clean-change or failures (default name)
  --limit N                  show at most N detail rows
  --json                     write machine-readable results to stdout
  --rerun-report FILE        save selected failures and skips for node_checks.mjs --rerun
  --focus-report FILE        save selected repository checks of any outcome for node_checks.mjs --selection
  --check                    exit 1 if any selected check failed`;

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const TRANSITIONS = ["unchanged", "added", "removed", "new_failure", "recovered", "status_changed"];
const FAILURE_KINDS = ["exit", "signal", "timeout", "interrupted", "startup", "unspecified"];
const root = fileURLToPath(new URL("../", import.meta.url));

function checkPath(label, saved, file) {
  const valid = (value) =>
    typeof value === "string" && value.trim() && [...value].every((char) => char >= " " && char !== "\x7f");
  if (!valid(label) || (saved !== undefined && !valid(saved))) throw new Error(`${file}: invalid check path.`);
  const name = posix.normalize(saved ?? label);
  if (posix.isAbsolute(name) && isRepositoryCheck(label) && name.endsWith(`/${label}`)) return label;
  return name;
}

function loadReport(file) {
  const report = readJson(file, { maxBytes: 128 * 1024 ** 2 });
  const { checks, skipped, skipped_paths: paths } = report ?? {};
  if (
    !Array.isArray(checks) ||
    !Array.isArray(skipped) ||
    (paths !== undefined && (!Array.isArray(paths) || paths.length !== skipped.length))
  ) {
    throw new Error(`${file}: expected a Node check report.`);
  }
  const entries = new Map();
  const add = (name, entry) => {
    if (entries.has(name)) throw new Error(`${file}: duplicate outcome for ${name}.`);
    entries.set(name, entry);
  };
  for (const check of checks) {
    if (!check || typeof check.ok !== "boolean" || !Number.isFinite(check.seconds) || check.seconds < 0)
      throw new Error(`${file}: expected pass status and a non-negative duration for each check.`);
    const { ok, seconds, timed_out, interrupted, signal, truncated, code, reason } = check;
    add(checkPath(check.file, check.path, file), {
      ok,
      seconds,
      timed_out,
      interrupted,
      signal,
      truncated,
      code,
      reason,
    });
  }
  skipped.forEach((label, i) => add(checkPath(label, paths?.[i], file), null));
  const setting = (value) => (typeof value === "string" && /^[\w.+-]+$/.test(value) ? value : null);
  const positiveInteger = (value) => (Number.isSafeInteger(value) && value > 0 ? value : null);
  const context = {
    workers: positiveInteger(report.workers),
    timeout_s: positiveInteger(report.timeout_s),
    node: setting(report.runtime?.node),
    v8: setting(report.runtime?.v8),
    platform: setting(report.runtime?.platform),
    arch: setting(report.runtime?.arch),
  };
  return { entries, context, contextKey: JSON.stringify(context) };
}

function durationRange(durations) {
  durations.sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  return {
    median_seconds: !durations.length
      ? null
      : durations.length % 2
        ? durations[middle]
        : durations[middle - 1] + (durations[middle] - durations[middle - 1]) / 2,
    min_seconds: durations[0] ?? null,
    max_seconds: durations.at(-1) ?? null,
  };
}

function failureMode(check) {
  if (check.timed_out === true) return { kind: "timeout", detail: null };
  if (check.interrupted === true) return { kind: "interrupted", detail: null };
  if (typeof check.signal === "string" && /^SIG[A-Z0-9]+$/.test(check.signal))
    return { kind: "signal", detail: check.signal };
  if (Number.isSafeInteger(check.code)) return { kind: "exit", detail: check.code };
  if (typeof check.reason === "string" && check.reason.startsWith("could not start:"))
    return { kind: "startup", detail: null };
  return { kind: "unspecified", detail: null };
}

function summarize(observations, reportCount) {
  const durations = [];
  const summary = {
    passed: 0,
    failed: 0,
    skipped: 0,
    timed_out: 0,
    interrupted: 0,
    signaled: 0,
    truncated: 0,
    selected_reports: observations.length,
    absent_reports: reportCount - observations.length,
  };
  const passing = new Map();
  const failures = new Map();
  for (const { check, context, contextKey } of observations) {
    if (!check) {
      summary.skipped++;
      continue;
    }
    durations.push(check.seconds);
    if (check.ok) {
      summary.passed++;
      if (check.timed_out !== true && check.interrupted !== true && !check.signal) {
        if (!passing.has(contextKey)) passing.set(contextKey, { context, durations: [] });
        passing.get(contextKey).durations.push(check.seconds);
      }
    } else {
      summary.failed++;
      const mode = failureMode(check);
      const key = JSON.stringify(mode);
      if (!failures.has(key)) failures.set(key, { ...mode, count: 0 });
      failures.get(key).count++;
    }
    if (check.timed_out === true) summary.timed_out++;
    if (check.interrupted === true) summary.interrupted++;
    if (typeof check.signal === "string" && check.signal) summary.signaled++;
    if (check.truncated === true) summary.truncated++;
  }
  return {
    ...summary,
    ...durationRange(durations),
    failure_modes: [...failures].sort(([a], [b]) => byName(a, b)).map(([, entry]) => entry),
    passing_timings: [...passing]
      .sort(([a], [b]) => byName(a, b))
      .map(([, { context, durations }]) => ({ context, samples: durations.length, ...durationRange(durations) })),
  };
}

function aggregate(files) {
  const checks = new Map();
  for (const file of files) {
    const { entries, context, contextKey } = loadReport(file);
    for (const [name, check] of entries) {
      if (!checks.has(name)) checks.set(name, []);
      checks.get(name).push({ check, context, contextKey });
    }
  }
  return new Map([...checks].map(([name, observations]) => [name, summarize(observations, files.length)]));
}

function status(summary) {
  if (!summary) return "absent";
  if (summary.failed) return summary.passed ? "flaky" : "failed";
  return summary.passed ? "passed" : "skipped";
}

function timingChange(previous, next) {
  const delta = previous !== null && next !== null ? next - previous : null;
  const percent = previous > 0 && delta !== null ? (delta / previous) * 100 : null;
  return { seconds_change: delta, percent_change: Number.isFinite(percent) ? percent : null };
}

function comparePassingTimings(current = [], baseline = []) {
  const byContext = (groups) => new Map(groups.map((group) => [JSON.stringify(group.context), group]));
  const left = byContext(current);
  const right = byContext(baseline);
  const matched = [];
  for (const [key, group] of left) {
    const prior = right.get(key);
    if (!prior) continue;
    matched.push({
      context: group.context,
      context_complete: Object.values(group.context).every((value) => value !== null),
      current_samples: group.samples,
      baseline_samples: prior.samples,
      current_median_seconds: group.median_seconds,
      baseline_median_seconds: prior.median_seconds,
      ...timingChange(prior.median_seconds, group.median_seconds),
    });
  }
  const unmatched = (side, other) =>
    [...side].reduce((total, [key, group]) => total + (other.has(key) ? 0 : group.samples), 0);
  return {
    matched,
    current_unmatched_samples: unmatched(left, right),
    baseline_unmatched_samples: unmatched(right, left),
  };
}

function failureModeChange(current = [], baseline = []) {
  const key = ({ kind, detail }) => JSON.stringify([kind, detail]);
  const currentKeys = new Set(current.map(key));
  const baselineKeys = new Set(baseline.map(key));
  return {
    added: current.filter((mode) => !baselineKeys.has(key(mode))),
    removed: baseline.filter((mode) => !currentKeys.has(key(mode))),
  };
}

function compare(current, baseline) {
  const before = status(baseline);
  const after = status(current);
  let transition = "unchanged";
  if (before === "absent") transition = "added";
  else if (after === "absent") transition = "removed";
  else if (before === "passed" && current.failed) transition = "new_failure";
  else if (baseline.failed && after === "passed") transition = "recovered";
  else if (before !== after) transition = "status_changed";

  return {
    transition,
    ...timingChange(baseline?.median_seconds ?? null, current?.median_seconds ?? null),
    passing_timing: comparePassingTimings(current?.passing_timings, baseline?.passing_timings),
    failure_mode_change: current && baseline ? failureModeChange(current.failure_modes, baseline.failure_modes) : null,
  };
}

const rankings = {
  name: () => 0,
  duration: (row) => row.current?.median_seconds ?? -1,
  change: (row) => row.comparison?.seconds_change ?? -Infinity,
  "clean-change": (row) =>
    Math.max(-Infinity, ...(row.comparison?.passing_timing.matched ?? []).map(({ seconds_change }) => seconds_change)),
  failures: (row) => row.current?.failed ?? -1,
};

function allowed(option, value, choices) {
  if (!choices.includes(value)) throw new Error(`--${option} must be one of ${choices.join(", ")}.`);
}

function showText(result) {
  const { counts, rows, selected_checks: selected } = result;
  console.log(
    `${selected} checks · ${counts.passed} passed · ${counts.failed} failed · ${counts.flaky} flaky · ${counts.skipped} skipped` +
      (result.baseline_reports ? ` · ${counts.absent} absent from current reports` : ""),
  );
  for (const row of rows) {
    const { file, outcome, current, comparison } = row;
    const parts = [outcome.padEnd(7), file];
    if (current) {
      parts.push(`${current.passed} pass / ${current.failed} fail / ${current.skipped} skip`);
      if (current.absent_reports) parts.push(`not selected in ${current.absent_reports} current reports`);
    }
    if (current?.median_seconds != null) {
      parts.push(`median ${current.median_seconds.toFixed(3)} s`);
      if (current.min_seconds !== current.max_seconds)
        parts.push(`range ${current.min_seconds.toFixed(3)}–${current.max_seconds.toFixed(3)} s`);
    }
    for (const key of ["timed_out", "interrupted", "signaled", "truncated"]) {
      if (current?.[key]) parts.push(`${current[key]} ${key.replace("_", " ")}`);
    }
    if (comparison?.transition && comparison.transition !== "unchanged") parts.push(comparison.transition);
    if (comparison?.seconds_change != null) {
      const delta = comparison.seconds_change;
      const percent = comparison.percent_change;
      parts.push(
        `Δ ${delta >= 0 ? "+" : ""}${delta.toFixed(3)} s${percent == null ? "" : ` (${percent.toFixed(1)}%)`}`,
      );
    }
    if (comparison?.passing_timing.matched.length) {
      const change = rankings["clean-change"](row);
      parts.push(`matched passing Δ ${change >= 0 ? "+" : ""}${change.toFixed(3)} s`);
    }
    if (comparison?.passing_timing.current_unmatched_samples || comparison?.passing_timing.baseline_unmatched_samples) {
      const { current_unmatched_samples, baseline_unmatched_samples } = comparison.passing_timing;
      parts.push(`${current_unmatched_samples} current / ${baseline_unmatched_samples} baseline unmatched timings`);
    }
    if (comparison?.failure_mode_change?.added.length || comparison?.failure_mode_change?.removed.length)
      parts.push("failure modes changed");
    console.log(parts.join("  "));
  }
  if (rows.length < selected) console.log(`Showing ${rows.length} of ${selected} checks.`);
}

function main(argv) {
  const { args, help } = parseOptions(
    argv,
    [
      "reports",
      "baseline",
      "match",
      "status",
      "sort",
      "limit",
      "rerun-report",
      "focus-report",
      "transition",
      "failure-mode",
      "min-slowdown",
    ],
    ["json", "check"],
  );
  if (help) {
    console.log(USAGE);
    return 0;
  }
  const reports = commaList("reports", args.reports);
  if (!reports) throw new Error("--reports needs at least one saved Node check report.");
  const baseline = commaList("baseline", args.baseline);
  const criterion = args.status ?? "all";
  const order = args.sort ?? "name";
  allowed("status", criterion, ["all", "passed", "failed", "flaky", "skipped", "absent"]);
  allowed("sort", order, Object.keys(rankings));
  if (["change", "clean-change"].includes(order) && !baseline) throw new Error(`--sort ${order} requires --baseline.`);
  if (args.transition && !baseline) throw new Error("--transition requires --baseline.");
  if (args.transition) allowed("transition", args.transition, TRANSITIONS);
  if (args["failure-mode"]) allowed("failure-mode", args["failure-mode"], FAILURE_KINDS);
  const slowdown = args["min-slowdown"];
  const threshold = slowdown === undefined ? null : Number(slowdown);
  if (
    slowdown !== undefined &&
    (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(slowdown) || !Number.isFinite(threshold) || threshold <= 0)
  )
    throw new Error("--min-slowdown needs a positive decimal number of seconds.");
  if (threshold !== null && !baseline) throw new Error("--min-slowdown requires --baseline.");
  const limit = wholeNumber("limit", args.limit, Number.MAX_SAFE_INTEGER, { min: 1 });
  const inputs = Object.fromEntries([...reports, ...(baseline ?? [])].map((file, i) => [`report ${i + 1}`, file]));
  const outputs = { "rerun-report": args["rerun-report"], "focus-report": args["focus-report"] };
  checkFiles(inputs, outputs);
  const current = aggregate(reports);
  const prior = aggregate(baseline ?? []);
  const names = new Set([...current.keys(), ...prior.keys()]);
  const counts = { passed: 0, failed: 0, flaky: 0, skipped: 0, absent: 0 };
  const selected = [];
  for (const file of names) {
    const now = current.get(file) ?? null;
    const outcome = status(now);
    if ((args.match && !file.includes(args.match)) || (criterion !== "all" && criterion !== outcome)) continue;
    if (args["failure-mode"] && !now?.failure_modes.some(({ kind }) => kind === args["failure-mode"])) continue;
    const old = prior.get(file) ?? null;
    const comparison = baseline ? compare(now, old) : null;
    if (args.transition && comparison?.transition !== args.transition) continue;
    if (
      threshold !== null &&
      !comparison?.passing_timing.matched.some(({ seconds_change }) => seconds_change >= threshold)
    )
      continue;
    counts[outcome]++;
    selected.push({
      file,
      outcome,
      current: now,
      ...(baseline ? { baseline: old, comparison } : {}),
    });
  }
  const rank = rankings[order];
  selected.sort((a, b) => rank(b) - rank(a) || byName(a.file, b.file));
  const artifactPlans = [];
  if (args["rerun-report"]) {
    const failed = selected.filter((row) => row.current?.failed).map(({ file }) => file);
    const skipped = selected.filter((row) => row.outcome === "skipped").map(({ file }) => file);
    const external = [...failed, ...skipped].find((file) => !isRepositoryCheck(file));
    if (external) throw new Error(`Cannot export ${external}: rerun reports are limited to scripts/test_*.mjs.`);
    const plan = {
      checks: failed.map((file) => ({ file, path: file, ok: false })),
      skipped,
    };
    artifactPlans.push([args["rerun-report"], plan]);
  }
  if (args["focus-report"]) {
    const { files } = checkSelection(selected.map(({ file }) => file));
    const available = files.filter((file) => {
      if (statSync(resolve(root, file), { throwIfNoEntry: false })?.isFile()) return true;
      console.error(`Skipping unavailable check: ${file}`);
      return false;
    });
    if (!available.length) throw new Error("No selected check files are available in this checkout.");
    artifactPlans.push([args["focus-report"], checkSelection(available)]);
  }
  if (artifactPlans.length) {
    for (const { file } of selected) if (isRepositoryCheck(file)) checkFiles({ check: resolve(root, file) }, outputs);
  }
  for (const [output, plan] of artifactPlans)
    writeArtifact(output, `${JSON.stringify(plan)}\n`, { gzip: output.endsWith(".gz") });
  const result = {
    reports: reports.length,
    baseline_reports: baseline?.length ?? 0,
    counts,
    selected_checks: selected.length,
    rows: selected.slice(0, limit),
  };
  if (args.json) console.log(JSON.stringify(result));
  else showText(result);
  return args.check && (counts.failed || counts.flaky) ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`check_report: ${error.message}`);
    process.exitCode = 2;
  }
}
