// Offline score attribution, distribution and study sample-size planner (bench/score-display.js and
// bench/stats.js): where a saved run lost points, which driving habit cost the most, what moved scores
// between two runs and how many drives a comparison needs before spending credits.
//
//   node --experimental-default-type=module scripts/score_report.mjs data/runs/20261127-091927-rules.json
//   node --experimental-default-type=module scripts/score_report.mjs --compare OTHER.json --markdown RUN.json
//   node --experimental-default-type=module scripts/score_report.mjs --plan-size 0.9,0.7
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import {
  paceParts,
  pacePartsText,
  partMeans,
  scoreDeltaParts,
  scoreDeltaText,
  routeKinds,
  scoreDistribution,
  scoreLoss,
  scoreLossText,
  scoreOutliers,
  scoreSpread,
  weakestPart,
  weakestPartText,
} from "../static/js/bench/score-display.js";
import { driverScores } from "../static/js/bench/scores.js";
import { countInterval, detectableRates, drivesNeeded, quantile } from "../static/js/bench/stats.js";
import { commaList, isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  loadReports,
  recordedTotal,
  requireSameRun,
  requireScores,
  requireWholeHeldout,
  splitCli,
  violationCount,
  writeJsonReport,
} from "./run_groups.mjs";

export const SCORE_REPORT_FORMAT = "jev-score-report/1";
const LOSS_KEYS = ["progress", "pace", "comfort", "margin"];
const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// How many drives it takes to separate two pass rates (5% two-sided test, 80% power), also as 12-route
// suites. The drives must be different ones, so each suite needs its own seed: driving the same routes
// again says little about the driver's pass rate.
export function planSampleSize(p1, p2) {
  const perDriver = drivesNeeded(p1, p2);
  return {
    p1,
    p2,
    difference_points: round(Math.abs(p1 - p2) * 100),
    drives_per_driver: perDriver,
    suites_of_12: perDriver === null ? null : Math.ceil(perDriver / 12),
  };
}

export function planSizeText(plan) {
  if (plan.drives_per_driver === null)
    return `Equal pass rates (${Math.round(plan.p1 * 100)}%): no sample size can separate them.\n`;
  return `${[
    `Separating ${Math.round(plan.p1 * 100)}% from ${Math.round(plan.p2 * 100)}% (${plan.difference_points} points, 5% two-sided, 80% power):`,
    `  different drives needed per driver: ${plan.drives_per_driver}`,
    `  12-route suites per driver, each with its own seed: ${plan.suites_of_12}`,
  ].join("\n")}\n`;
}

// What a number of drives of each driver can tell apart from a pass rate: the question --plan-size
// asks, the other way round.
export function detectText(rate, drives) {
  const { lower, higher } = detectableRates(rate, drives);
  const reached = [
    lower === null ? null : `${pct(lower)} or lower`,
    higher === null ? null : `${pct(higher)} or higher`,
  ].filter(Boolean);
  return `${drives} drives of each driver tell ${pct(rate)} apart from ${reached.join(" and from ") || "no other pass rate"}.\n`;
}

// What the planned drives would cost and take, from a saved run of the driver: its mean cost and wall
// time per drive times the drives needed. The cost is null when the run did not record it.
export function planCost(plan, entry) {
  const drives = entry.report.results.filter((result) => !result.stopped);
  if (plan.drives_per_driver === null || !drives.length) return null;
  const total = recordedTotal(drives, "cost_usd");
  return {
    driver: entry.driver,
    cost_usd: total === null ? null : round((total / drives.length) * plan.drives_per_driver, 2),
    wall_hours: Number.isFinite(entry.wall_s)
      ? round(((entry.wall_s / drives.length) * plan.drives_per_driver) / 3600)
      : null,
  };
}

// Build a score attribution report for one described report (run_groups.mjs). When `compare` is also
// supplied, attributes per-drive score changes between `compare` (before) and `entry` (after).
// Held-out reports are kept strictly aggregate-only: no drive IDs are listed and `--only` is refused.
export function scoreReport(entry, { top = 10, only = null, compare = null, anyConditions = false } = {}) {
  if (entry.heldout && only) throw new Error("Held-out reports are aggregate only: drop --only.");
  requireWholeHeldout([entry]);
  requireScores(compare ? [entry, compare] : [entry]);
  const key = driveKey(entry.kind);
  const completed = entry.report.results.filter((result) => !result.stopped);
  let selected = completed;
  if (only) {
    const known = new Set(completed.map(key));
    const missing = only.filter((id) => !known.has(id));
    if (missing.length) throw new Error(`Unknown drive ID${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`);
    const wanted = new Set(only);
    selected = completed.filter((result) => wanted.has(key(result)));
  }
  const losses = selected.map((result) => ({ id: key(result), result, loss: scoreLoss(result) }));
  const meanLoss = Object.fromEntries(
    LOSS_KEYS.map((part) => [
      part,
      losses.length ? round(losses.reduce((sum, item) => sum + item.loss[part], 0) / losses.length) : null,
    ]),
  );
  const topLosses = entry.heldout
    ? []
    : [...losses]
        .sort((a, b) => b.loss.lost - a.loss.lost || a.id.localeCompare(b.id))
        .slice(0, top)
        .map(({ id, result, loss }) => ({
          id,
          pass: Boolean(result.pass),
          score: loss.score,
          lost: loss.lost,
          weakest: weakestPart(result),
          weakest_text: weakestPartText(result),
          loss_text: scoreLossText(result),
          pace: paceParts(result),
          pace_text: pacePartsText(result),
          loss,
        }));

  let comparison = null;
  if (compare) {
    if (compare.kind !== entry.kind) throw new Error("Benchmark and arena reports cannot be compared with each other.");
    if (compare.heldout || entry.heldout) throw new Error("Held-out reports are aggregate only: drop --compare.");
    if (!anyConditions) requireSameRun(entry, compare);
    const beforeById = new Map(
      compare.report.results.filter((result) => !result.stopped).map((result) => [key(result), result]),
    );
    const deltas = [];
    for (const result of selected) {
      const id = key(result);
      const before = beforeById.get(id);
      if (!before) continue;
      const parts = scoreDeltaParts(before, result);
      deltas.push({
        id,
        before_score: scoreLoss(before).score,
        after_score: scoreLoss(result).score,
        ...parts,
        text: scoreDeltaText(before, result),
      });
    }
    const meanDelta = Object.fromEntries(
      ["score", ...LOSS_KEYS].map((part) => [
        part,
        deltas.length ? round(deltas.reduce((sum, item) => sum + item[part], 0) / deltas.length) : null,
      ]),
    );
    comparison = {
      before: compare.name,
      matched: deltas.length,
      mean_delta: meanDelta,
      top_gains: [...deltas]
        .filter((d) => d.score > 0)
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        .slice(0, top),
      top_drops: [...deltas]
        .filter((d) => d.score < 0)
        .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
        .slice(0, top),
      drives: deltas,
    };
  }

  return {
    format: SCORE_REPORT_FORMAT,
    report: entry.name,
    kind: entry.kind,
    driver: entry.driver,
    conditions: entry.heading,
    heldout: entry.heldout,
    drives: selected.length,
    scores: driverScores(selected),
    spread: scoreSpread(selected),
    distribution: scoreDistribution(selected),
    mean_loss: meanLoss,
    habits: partMeans(selected),
    violations: violationRate(selected),
    answers: answerTime(selected),
    // (held-out routes are never named, nor told apart by kind)
    route_kinds: entry.heldout ? [] : routeKinds(selected),
    outliers: entry.heldout ? null : scoreOutliers(selected, key),
    close_calls: entry.heldout ? [] : closeCalls(selected, key).slice(0, top),
    top_losses: topLosses,
    ...(comparison ? { comparison } : {}),
  };
}

// The collisions, red lights, stop signs and failures to yield of `results` per kilometre driven, with
// the 95% interval that so few events leave. Null when the report does not record them all.
export function violationRate(results) {
  const count = violationCount(results);
  const km = recordedTotal(results, "distance_m") / 1000;
  if (count === null || !(km > 0)) return null;
  const { low, high } = countInterval(count);
  return { count, km: round(km, 2), per_km: round(count / km, 2), low: round(low / km, 2), high: round(high / km, 2) };
}
const violationText = (v) =>
  `${v.count} violation${v.count === 1 ? "" : "s"} in ${v.km} km: ${v.per_km} per km (95% interval ${v.low} to ${v.high})`;

// Whether a model would keep up in real time: its median answer against how often the drives asked for a
// decision. Lockstep, where the simulation waits for each answer, hides it. Null for a driver that made no calls.
export function answerTime(results) {
  const answer = quantile(
    results.filter((result) => result.calls > 0).map((result) => result.latency_p50_ms),
    0.5,
  );
  const every = (recordedTotal(results, "time_s") * 1000) / recordedTotal(results, "decisions");
  if (answer === null || !(every > 0 && Number.isFinite(every))) return null;
  return { median_ms: Math.round(answer), decision_every_ms: Math.round(every), keeps_up: answer <= every };
}
const answerText = (a) =>
  `answers take ${(a.median_ms / 1000).toFixed(2)} s against a decision every ${(a.decision_every_ms / 1000).toFixed(2)} s: ${a.keeps_up ? "fast enough" : "too slow"} for real time`;

// The drives that passed although something nearly went wrong: the emergency brake took over, or a
// collision was less than a second and a half away. The shortest time to a collision comes first.
export function closeCalls(results, idOf) {
  return results
    .filter((result) => result.pass && !result.stopped)
    .map((result) => ({
      id: idOf(result),
      min_ttc_s: result.min_ttc_s ?? null,
      safety_brakes: result.safety_brakes || 0,
    }))
    .filter((row) => row.safety_brakes > 0 || (row.min_ttc_s !== null && row.min_ttc_s < 1.5))
    .sort(
      (a, b) =>
        (a.min_ttc_s ?? Infinity) - (b.min_ttc_s ?? Infinity) ||
        b.safety_brakes - a.safety_brakes ||
        a.id.localeCompare(b.id),
    );
}
const closeCallText = (row) =>
  [
    row.min_ttc_s === null ? null : `${row.min_ttc_s} s to a collision`,
    row.safety_brakes ? `${row.safety_brakes} emergency brake${row.safety_brakes === 1 ? "" : "s"}` : null,
  ]
    .filter(Boolean)
    .join(", ");
const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");

export function scoreReportText(r) {
  const lines = [
    `${r.report} (${r.driver}): ${r.drives} ${r.kind === "arena" ? "drives" : "routes"}${r.heldout ? " (held out: aggregate only)" : ""}`,
    `  ${r.distribution.text}`,
    `  mean loss: progress ${r.mean_loss.progress ?? "—"} · pace ${r.mean_loss.pace ?? "—"} · comfort ${r.mean_loss.comfort ?? "—"} · margin ${r.mean_loss.margin ?? "—"}`,
  ];
  if (r.habits.length)
    lines.push(`  habits (lowest first): ${r.habits.map((h) => `${h.label} ${pct(h.mean)}`).join(", ")}`);
  if (r.violations) lines.push(`  ${violationText(r.violations)}`);
  if (r.answers) lines.push(`  ${answerText(r.answers)}`);
  for (const row of r.close_calls) lines.push(`  close call ${row.id}: passed with ${closeCallText(row)}`);
  for (const row of r.route_kinds)
    lines.push(`  ${row.group}: ${row.passed} of ${row.n} passed · score ${row.score ?? "—"}`);
  if (r.outliers?.drives.length)
    lines.push(
      `  unusual scores (outside ${r.outliers.low} to ${r.outliers.high}): ${r.outliers.drives.map((d) => `${d.id} ${d.score}`).join(", ")}`,
    );
  for (const row of r.top_losses)
    lines.push(
      `  ${row.id} (${row.pass ? "PASS" : "FAIL"}) score ${row.score} · ${row.loss_text}${row.weakest_text ? ` · weakest ${row.weakest_text}` : ""}${row.pace_text ? ` · ${row.pace_text}` : ""}`,
    );
  if (r.comparison) {
    const d = r.comparison.mean_delta;
    lines.push(
      `  vs ${r.comparison.before} (${r.comparison.matched} matched): mean score ${d.score >= 0 ? "+" : ""}${d.score} (progress ${d.progress}, pace ${d.pace}, comfort ${d.comfort}, margin ${d.margin})`,
    );
    for (const row of r.comparison.top_drops) lines.push(`    drop ${row.id}: ${row.text}`);
    for (const row of r.comparison.top_gains) lines.push(`    gain ${row.id}: ${row.text}`);
  }
  return `${lines.join("\n")}\n`;
}

export function scoreReportMarkdown(r) {
  const unit = r.kind === "arena" ? "Drive" : "Route";
  const out = [`## Score attribution: ${markdownCell(r.driver)} (${markdownCell(r.report)})`, ""];
  if (r.conditions.length) out.push(r.conditions.map(markdownCell).join(" · "), "");
  out.push(`${markdownCell(r.distribution.text)}.`, "");
  out.push(
    markdownTable(
      ["Component", "Mean points lost"],
      LOSS_KEYS.map((key) => [key, r.mean_loss[key]]),
      { numeric: ["Mean points lost"] },
    ),
  );
  if (r.habits.length)
    out.push(
      markdownTable(
        ["Driving measure", "Mean (0 to 100%)"],
        r.habits.map((h) => [h.label, pct(h.mean)]),
        { numeric: ["Mean (0 to 100%)"] },
      ),
    );
  if (r.violations) out.push(`${violationText(r.violations)}.`, "");
  if (r.answers) out.push(`${answerText(r.answers)[0].toUpperCase()}${answerText(r.answers).slice(1)}.`, "");
  if (r.close_calls.length)
    out.push(
      "Passed, but close:",
      "",
      markdownTable(
        [unit, "What nearly went wrong"],
        r.close_calls.map((row) => [row.id, closeCallText(row)]),
      ),
    );
  if (r.route_kinds.length)
    out.push(
      markdownTable(
        ["Routes", "Passed", "Pass rate", "95% interval", "Score"],
        r.route_kinds.map((row) => [
          row.group,
          `${row.passed} of ${row.n}`,
          pct(row.rate),
          `${pct(row.low)} to ${pct(row.high)}`,
          row.score,
        ]),
        { numeric: ["Passed", "Pass rate", "Score"] },
      ),
    );
  if (r.outliers?.drives.length)
    out.push(
      `Unusual scores (outside ${r.outliers.low} to ${r.outliers.high}): ${r.outliers.drives.map((d) => `${markdownCell(d.id)} ${d.score}`).join(", ")}.`,
      "",
    );
  if (r.top_losses.length)
    out.push(
      "Largest point losses:",
      "",
      markdownTable(
        [unit, "Score", "Weakest part", "Loss breakdown", "Pace"],
        r.top_losses.map((row) => [row.id, row.score, row.weakest_text || null, row.loss_text, row.pace_text || null]),
        { numeric: ["Score"] },
      ),
    );
  if (r.comparison) {
    const changes = [...r.comparison.top_drops, ...r.comparison.top_gains];
    if (changes.length)
      out.push(
        `Largest score changes against ${markdownCell(r.comparison.before)}:`,
        "",
        markdownTable(
          [unit, "Before", "After", "Attribution"],
          changes.map((row) => [row.id, row.before_score, row.after_score, row.text]),
          { numeric: ["Before", "After"] },
        ),
      );
  }
  if (r.heldout) out.push("Held-out routes are reported in aggregate only; none is named here.", "");
  return `${out.join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/score_report.mjs [options] REPORT",
  "       node --experimental-default-type=module scripts/score_report.mjs --plan-size P1,P2 | --detect P,DRIVES",
  "  REPORT               saved bench_node.mjs or arena_node.mjs --json report (.json, .json.gz or -)",
  "  --compare <report>   attribute per-drive score changes from this baseline report to REPORT",
  "  --any-conditions     compare runs made under other conditions or of other drives anyway",
  "  --only <id,id>       focus on selected routes or challenges (refused for held-out reports)",
  "  --top <N>            list at most N largest point losses or score changes (default: 10)",
  "  --plan-size <p1,p2>  estimate drives per driver needed to separate pass rates p1 and p2 (0 to 1)",
  "  --detect <p,drives>  say which pass rates that many drives of each driver can tell apart from p",
  "  --cost-from <report>  with --plan-size, price the plan from a saved run of the driver (cost and wall time)",
  "  --markdown           print Markdown instead of plain text",
  "  --json <path|->      save jev-score-report/1 (- for stdout, .gz to compress)",
  "  --summary <path>     append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h           show this help",
].join("\n");
const VALUED = ["compare", "only", "top", "plan-size", "detect", "cost-from", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["markdown", "any-conditions"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  if (args.detect !== undefined) {
    const [rate, drives, ...rest] = args.detect.split(",").map((part) => part.trim());
    if (rest.length || paths.length || !(rate && Number(rate) >= 0 && Number(rate) <= 1) || !/^[1-9]\d*$/.test(drives))
      throw new Error("--detect expects a pass rate from 0 to 1 and a number of drives, such as 0.9,12.");
    out(detectText(Number(rate), Number(drives)));
    return 0;
  }
  if (args["plan-size"] !== undefined) {
    if (paths.length) throw new Error("--plan-size does not take saved reports.");
    const parts = args["plan-size"].split(",").map((s) => s.trim());
    if (parts.length !== 2 || parts.some((s) => !/^\d+(?:\.\d+)?$/.test(s)))
      throw new Error("--plan-size expects two numbers from 0 to 1, such as 0.9,0.7.");
    const plan = planSampleSize(Number(parts[0]), Number(parts[1]));
    const cost = args["cost-from"] ? planCost(plan, loadReports([args["cost-from"]])[0]) : null;
    if (args.json) writeJsonReport(args.json, cost ? { ...plan, cost } : plan);
    if (args.json !== "-")
      out(
        planSizeText(plan) +
          (cost
            ? `  at ${cost.driver}'s saved rate: ${cost.cost_usd === null ? "no recorded cost" : `$${cost.cost_usd.toFixed(2)}`}${cost.wall_hours === null ? "" : ` and ${cost.wall_hours} hours`} per driver\n`
            : ""),
      );
    return 0;
  }
  if (args["cost-from"]) throw new Error("--cost-from prices a --plan-size.");
  if (paths.length !== 1) throw new Error("Name one saved report. Use --help for usage.");
  const top = wholeNumber("top", args.top, 10, { min: 1 });
  const only = commaList("only", args.only);
  const [entry] = loadReports(paths);
  const [compare] = args.compare ? loadReports([args.compare]) : [null];
  const report = scoreReport(entry, { top, only, compare, anyConditions: Boolean(args["any-conditions"]) });
  if (args.json) writeJsonReport(args.json, report);
  if (args.summary) appendText(args.summary, scoreReportMarkdown(report));
  if (args.json !== "-") out(args.markdown ? scoreReportMarkdown(report) : scoreReportText(report));
  return 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
