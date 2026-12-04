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
  scoreDistribution,
  scoreLoss,
  scoreLossText,
  scoreSpread,
  weakestPart,
  weakestPartText,
} from "../static/js/bench/score-display.js";
import { driverScores } from "../static/js/bench/scores.js";
import { drivesNeeded } from "../static/js/bench/stats.js";
import { commaList, isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import { appendText, loadReports, splitCli, writeJsonReport } from "./run_groups.mjs";

export const SCORE_REPORT_FORMAT = "jev-score-report/1";
const LOSS_KEYS = ["progress", "pace", "comfort", "margin"];
const round = (x, d = 1) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// Estimate sample sizes needed to separate two pass rates (5% two-sided test, 80% power) and express
// them as whole repeats of the 12-route city suite and the 62-drive arena suite.
export function planSampleSize(p1, p2) {
  const perDriver = drivesNeeded(p1, p2);
  return {
    p1,
    p2,
    difference_points: round(Math.abs(p1 - p2) * 100),
    drives_per_driver: perDriver,
    city_12_repeats: perDriver === null ? null : Math.ceil(perDriver / 12),
    arena_62_repeats: perDriver === null ? null : Math.ceil(perDriver / 62),
  };
}

export function planSizeText(plan) {
  if (plan.drives_per_driver === null)
    return `Equal pass rates (${Math.round(plan.p1 * 100)}%): no sample size can separate them.\n`;
  return `${[
    `Separating ${Math.round(plan.p1 * 100)}% from ${Math.round(plan.p2 * 100)}% (${plan.difference_points} points, 5% two-sided, 80% power):`,
    `  drives needed per driver: ${plan.drives_per_driver}`,
    `  12-route city suites per driver: ${plan.city_12_repeats}`,
    `  62-drive arena suites per driver: ${plan.arena_62_repeats}`,
  ].join("\n")}\n`;
}

// Build a score attribution report for one described report (run_groups.mjs). When `compare` is also
// supplied, attributes per-drive score changes between `compare` (before) and `entry` (after).
// Held-out reports are kept strictly aggregate-only: no drive IDs are listed and `--only` is refused.
export function scoreReport(entry, { top = 10, only = null, compare = null } = {}) {
  if (entry.heldout && only) throw new Error("Held-out reports are aggregate only: drop --only.");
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
    top_losses: topLosses,
    ...(comparison ? { comparison } : {}),
  };
}

const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");

export function scoreReportText(r) {
  const lines = [
    `${r.report} (${r.driver}): ${r.drives} ${r.kind === "arena" ? "drives" : "routes"}${r.heldout ? " (held out: aggregate only)" : ""}`,
    `  ${r.distribution.text}`,
    `  mean loss: progress ${r.mean_loss.progress ?? "—"} · pace ${r.mean_loss.pace ?? "—"} · comfort ${r.mean_loss.comfort ?? "—"} · margin ${r.mean_loss.margin ?? "—"}`,
  ];
  if (r.habits.length)
    lines.push(`  habits (lowest first): ${r.habits.map((h) => `${h.label} ${pct(h.mean)}`).join(", ")}`);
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
  "       node --experimental-default-type=module scripts/score_report.mjs --plan-size P1,P2",
  "  REPORT               saved bench_node.mjs or arena_node.mjs --json report (.json, .json.gz or -)",
  "  --compare <report>   attribute per-drive score changes from this baseline report to REPORT",
  "  --only <id,id>       focus on selected routes or challenges (refused for held-out reports)",
  "  --top <N>            list at most N largest point losses or score changes (default: 10)",
  "  --plan-size <p1,p2>  estimate drives per driver needed to separate pass rates p1 and p2 (0 to 1)",
  "  --markdown           print Markdown instead of plain text",
  "  --json <path|->      save jev-score-report/1 (- for stdout, .gz to compress)",
  "  --summary <path>     append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h           show this help",
].join("\n");
const VALUED = ["compare", "only", "top", "plan-size", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["markdown"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  if (args["plan-size"] !== undefined) {
    if (paths.length) throw new Error("--plan-size does not take saved reports.");
    const parts = args["plan-size"].split(",").map((s) => s.trim());
    if (parts.length !== 2 || parts.some((s) => !/^\d+(?:\.\d+)?$/.test(s)))
      throw new Error("--plan-size expects two numbers from 0 to 1, such as 0.9,0.7.");
    const plan = planSampleSize(Number(parts[0]), Number(parts[1]));
    if (args.json) writeJsonReport(args.json, plan);
    if (args.json !== "-") out(planSizeText(plan));
    return 0;
  }
  if (paths.length !== 1) throw new Error("Name one saved report. Use --help for usage.");
  const top = wholeNumber("top", args.top, 10, { min: 1 });
  const only = commaList("only", args.only);
  const [entry] = loadReports(paths);
  const [compare] = args.compare ? loadReports([args.compare]) : [null];
  const report = scoreReport(entry, { top, only, compare });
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
