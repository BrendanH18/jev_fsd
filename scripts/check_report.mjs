// Triage saved Node check reports without rerunning checks or replaying their captured output.
import { posix } from "node:path";
import { checkFiles, commaList, isMain, parseOptions, readJson, wholeNumber, writeArtifact } from "./cli_tools.mjs";

const USAGE = `Usage: node scripts/check_report.mjs --reports FILE[,FILE...] [options]
  --baseline FILE[,FILE...]  compare with another group of saved reports
  --match TEXT               only checks whose paths contain this text
  --status STATUS            all, passed, failed, flaky or skipped (default all)
  --sort ORDER               name, duration, change or failures (default name)
  --limit N                  show at most N detail rows
  --json                     write machine-readable results to stdout
  --rerun-report FILE        save selected failures and skips for node_checks.mjs --rerun
  --check                    exit 1 if any selected check failed`;

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function checkPath(label, saved, file) {
  const valid = (value) =>
    typeof value === "string" && value.trim() && [...value].every((char) => char >= " " && char !== "\x7f");
  if (!valid(label) || (saved !== undefined && !valid(saved))) throw new Error(`${file}: invalid check path.`);
  return posix.normalize(saved ?? label);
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
    const { ok, seconds, timed_out, interrupted, signal, truncated } = check;
    add(checkPath(check.file, check.path, file), { ok, seconds, timed_out, interrupted, signal, truncated });
  }
  skipped.forEach((label, i) => add(checkPath(label, paths?.[i], file), null));
  return entries;
}

function summarize(observations) {
  const durations = [];
  const summary = {
    passed: 0,
    failed: 0,
    skipped: 0,
    timed_out: 0,
    interrupted: 0,
    signaled: 0,
    truncated: 0,
    median_seconds: null,
    min_seconds: null,
    max_seconds: null,
  };
  for (const check of observations) {
    if (!check) {
      summary.skipped++;
      continue;
    }
    durations.push(check.seconds);
    if (check.ok) summary.passed++;
    else summary.failed++;
    if (check.timed_out === true) summary.timed_out++;
    if (check.interrupted === true) summary.interrupted++;
    if (typeof check.signal === "string" && check.signal) summary.signaled++;
    if (check.truncated === true) summary.truncated++;
  }
  if (durations.length) {
    durations.sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    summary.median_seconds =
      durations.length % 2
        ? durations[middle]
        : durations[middle - 1] + (durations[middle] - durations[middle - 1]) / 2;
    summary.min_seconds = durations[0];
    summary.max_seconds = durations.at(-1);
  }
  return summary;
}

function aggregate(files) {
  const checks = new Map();
  for (const file of files) {
    for (const [name, result] of loadReport(file)) {
      if (!checks.has(name)) checks.set(name, []);
      checks.get(name).push(result);
    }
  }
  return new Map([...checks].map(([name, observations]) => [name, summarize(observations)]));
}

function status(summary) {
  if (!summary) return "absent";
  if (summary.failed) return summary.passed ? "flaky" : "failed";
  return summary.passed ? "passed" : "skipped";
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

  const previous = baseline?.median_seconds ?? null;
  const next = current?.median_seconds ?? null;
  const delta = previous !== null && next !== null ? next - previous : null;
  const percent = previous > 0 && delta !== null ? (delta / previous) * 100 : null;
  return { transition, seconds_change: delta, percent_change: Number.isFinite(percent) ? percent : null };
}

const rankings = {
  name: () => 0,
  duration: (row) => row.current?.median_seconds ?? -1,
  change: (row) => row.comparison?.seconds_change ?? -Infinity,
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
    if (current) parts.push(`${current.passed} pass / ${current.failed} fail / ${current.skipped} skip`);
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
    console.log(parts.join("  "));
  }
  if (rows.length < selected) console.log(`Showing ${rows.length} of ${selected} checks.`);
}

function main(argv) {
  const { args, help } = parseOptions(
    argv,
    ["reports", "baseline", "match", "status", "sort", "limit", "rerun-report"],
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
  allowed("status", criterion, ["all", "passed", "failed", "flaky", "skipped"]);
  allowed("sort", order, Object.keys(rankings));
  if (order === "change" && !baseline) throw new Error("--sort change requires --baseline.");
  const limit = wholeNumber("limit", args.limit, Number.MAX_SAFE_INTEGER, { min: 1 });
  const inputs = Object.fromEntries([...reports, ...(baseline ?? [])].map((file, i) => [`report ${i + 1}`, file]));
  checkFiles(inputs, { "rerun-report": args["rerun-report"] });
  const current = aggregate(reports);
  const prior = aggregate(baseline ?? []);
  const names = new Set([...current.keys(), ...prior.keys()]);
  const counts = { passed: 0, failed: 0, flaky: 0, skipped: 0, absent: 0 };
  const selected = [];
  for (const file of names) {
    const now = current.get(file) ?? null;
    const outcome = status(now);
    if ((args.match && !file.includes(args.match)) || (criterion !== "all" && criterion !== outcome)) continue;
    counts[outcome]++;
    const old = prior.get(file) ?? null;
    selected.push({
      file,
      outcome,
      current: now,
      ...(baseline ? { baseline: old, comparison: compare(now, old) } : {}),
    });
  }
  const rank = rankings[order];
  selected.sort((a, b) => rank(b) - rank(a) || byName(a.file, b.file));
  if (args["rerun-report"]) {
    const failed = selected.filter((row) => row.current?.failed).map(({ file }) => file);
    const skipped = selected.filter((row) => row.outcome === "skipped").map(({ file }) => file);
    const external = [...failed, ...skipped].find((file) => !/^scripts\/test_[^/\\]+\.mjs$/.test(file));
    if (external) throw new Error(`Cannot export ${external}: rerun reports are limited to scripts/test_*.mjs.`);
    const plan = {
      checks: failed.map((file) => ({ file, path: file, ok: false })),
      skipped,
    };
    const output = args["rerun-report"];
    writeArtifact(output, `${JSON.stringify(plan)}\n`, { gzip: output.endsWith(".gz") });
  }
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
