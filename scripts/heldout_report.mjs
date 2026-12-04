// A driver's held-out result beside its tuned one, in aggregate (ROADMAP 7.6 and 4.4), offline: it
// reads two saved bench_node.mjs --json reports per driver and drives nothing.
//
//   node --experimental-default-type=module scripts/heldout_report.mjs tuned.json heldout.json
//   node --experimental-default-type=module scripts/heldout_report.mjs --markdown --max-gap 20 runs/
//
// The held-out policy (docs/rules-baseline.md) is built in: no held-out route is ever named, only
// counts, rates and means are printed, and when the held-out set does worse the report says what to
// do next (record it, reproduce the failure on a fresh tuned seed, fix it there) and names a seed
// that is neither held out nor already used by a committed run.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { partMeans } from "../static/js/bench/score-display.js";
import { driverScores } from "../static/js/bench/scores.js";
import { fisherExact, wilsonInterval } from "../static/js/bench/stats.js";
import { isMain, parseOptions, readJson } from "./cli_tools.mjs";
import {
  appendText,
  differingConditions,
  groupByDriver,
  loadReports,
  requireWholeHeldout,
  splitCli,
  writeJsonReport,
} from "./run_groups.mjs";

export const GAP_FORMAT = "jev-heldout-gap/1";
const RUNS = fileURLToPath(new URL("../data/runs/", import.meta.url));
const TAGS = ["length_m", "signals", "stops", "lefts", "rights"];
const SCORES = ["score", "progress", "pace", "comfort", "margin", "time_lost_s_per_km"];
const round = (x, d = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// The smallest suite seed above 0 that is neither held out nor in `used`: where to reproduce a
// held-out failure without tuning against the held-out routes.
export function freshTunedSeed(used = []) {
  const taken = new Set([...HELDOUT_SEEDS, ...used]);
  let seed = 1;
  while (taken.has(seed)) seed++;
  return seed;
}

// The suite seeds the saved runs under `directory` were made with (unreadable files are skipped).
export function usedSeeds(directory = RUNS) {
  const seeds = new Set();
  let names = [];
  try {
    names = readdirSync(directory).filter((name) => /\.json(?:\.gz)?$/.test(name));
  } catch {
    return [];
  }
  for (const name of names) {
    try {
      const config = readJson(`${directory}/${name}`).config;
      for (const seed of [config?.seed, ...(Array.isArray(config?.seeds) ? config.seeds : [])])
        if (Number.isSafeInteger(seed)) seeds.add(seed);
    } catch {
      // (not a run this tool can read: it claims no seed)
    }
  }
  return [...seeds].sort((a, b) => a - b);
}

// One side's aggregate: routes, passes with their interval, scores, failure reasons, the mix of
// routes and who decided. No route is named.
function side(entry) {
  const results = entry.report.results;
  const passed = results.filter((result) => result.pass).length;
  const reasons = {};
  for (const result of results)
    for (const reason of new Set(result.failures || [])) reasons[reason] = (reasons[reason] || 0) + 1;
  const scores = driverScores(results);
  const mix = Object.fromEntries(
    TAGS.map((tag) => {
      const values = results.map((result) => result.tags?.[tag]).filter(Number.isFinite);
      return [tag, values.length ? round(values.reduce((a, b) => a + b, 0) / values.length, 1) : null];
    }),
  );
  return {
    report: entry.name,
    routes: results.length,
    ...wilsonInterval(passed, results.length),
    scores: Object.fromEntries(SCORES.map((key) => [key, scores[key]])),
    failures: Object.entries(reasons)
      .sort(([a, m], [b, n]) => n - m || a.localeCompare(b))
      .map(([reason, count]) => ({ reason, count })),
    route_mix: mix,
    parts: partMeans(results),
  };
}

// The driving measures behind comfort and margin (0 to 1, higher is better) that both sets have, the one
// the held-out routes did worst on first.
function measureGaps(tuned, heldout) {
  const before = new Map(tuned.parts.map((row) => [row.part, row.mean]));
  return heldout.parts
    .filter((row) => before.has(row.part))
    .map((row) => ({
      label: row.label,
      tuned: before.get(row.part),
      heldout: row.mean,
      difference: round(row.mean - before.get(row.part)),
    }))
    .sort((a, b) => a.difference - b.difference || a.label.localeCompare(b.label));
}

// Compare a tuned run with a held-out run of the same driver. Both are described reports
// (run_groups.mjs). The held-out report must be the map's complete held-out set and the tuned one
// must hold no held-out route; the two must otherwise share their conditions unless `anyConditions`.
export function heldoutGap(tuned, heldout, { anyConditions = false, used = [] } = {}) {
  for (const entry of [tuned, heldout])
    if (entry.kind !== "bench")
      throw new Error(`${entry.name} is not a benchmark report: held-out routes are benchmark suites.`);
  if (tuned.heldout) throw new Error(`${tuned.name} holds held-out routes: the first report is the tuned run.`);
  if (!heldout.heldout) throw new Error(`${heldout.name} is not a held-out run (bench_node.mjs --heldout 1).`);
  const stopped = [tuned, heldout].filter((entry) => entry.stopped);
  if (stopped.length)
    throw new Error(`${stopped.map((entry) => entry.name).join(", ")} stopped early: the gap needs complete runs.`);
  if (tuned.driver !== heldout.driver)
    throw new Error(`The reports are of different drivers (${tuned.driver} and ${heldout.driver}).`);
  requireWholeHeldout([heldout]);
  // (the suite's own identity differs by design: the seeds, the count and the held-out mark)
  const differ = differingConditions([tuned, heldout], ["seed", "seeds", "count", "heldout"]);
  if (differ.length && !anyConditions)
    throw new Error(
      `The runs were made under other conditions (${differ.join(", ")}): pass --any-conditions to compare them anyway.`,
    );
  const a = side(tuned);
  const b = side(heldout);
  const gap = round((a.rate - b.rate) * 100, 1);
  const p = fisherExact(a.passed, a.n, b.passed, b.n);
  const overlap = a.low <= b.high && b.low <= a.high;
  const next = [];
  if (b.passed < b.n) {
    next.push(
      "Record the held-out failures as they are; do not replay, debug or tune against a held-out route",
      `Reproduce each failure on a fresh tuned seed (for example --seed ${freshTunedSeed(used)}, which no committed run or held-out set uses) and fix it there`,
      "Rerun the held-out set once, after the fix, and report it apart from the tuned suites",
    );
  }
  return {
    format: GAP_FORMAT,
    driver: tuned.driver,
    conditions: heldout.heading.filter((part) => tuned.heading.includes(part)),
    differing_conditions: differ,
    tuned: a,
    heldout: b,
    gap_points: gap,
    p,
    intervals_overlap: overlap,
    within_noise: p >= 0.05,
    verdict:
      gap <= 0
        ? `the held-out routes did no worse than the tuned ones (${b.passed}/${b.n} against ${a.passed}/${a.n})`
        : p >= 0.05
          ? `the held-out pass rate is ${gap} points lower, which ${a.n + b.n} routes cannot tell from chance (p ${p})`
          : `the held-out pass rate is ${gap} points lower, more than chance explains (p ${p})`,
    scores: SCORES.map((key) => ({
      score: key,
      tuned: a.scores[key],
      heldout: b.scores[key],
      difference:
        Number.isFinite(a.scores[key]) && Number.isFinite(b.scores[key])
          ? round(b.scores[key] - a.scores[key], 3)
          : null,
    })),
    measures: measureGaps(a, b),
    next,
  };
}

// Pair each driver's tuned and held-out report among `entries`; a driver without exactly one of each
// is an error that names what it has.
export function heldoutPairs(entries, options) {
  const gaps = [];
  for (const [driver, reports] of groupByDriver(entries)) {
    const held = reports.filter((entry) => entry.heldout);
    const tuned = reports.filter((entry) => !entry.heldout);
    if (held.length !== 1 || tuned.length !== 1)
      throw new Error(
        `${driver} needs one tuned and one held-out report: found ${tuned.length} tuned and ${held.length} held out.`,
      );
    gaps.push(heldoutGap(tuned[0], held[0], options));
  }
  return gaps;
}

const pct = (x) => (Number.isFinite(x) ? `${Math.round(x * 100)}%` : "—");
const rate = (s) => `${s.passed}/${s.n} (${pct(s.rate)}, 95% interval ${pct(s.low)} to ${pct(s.high)})`;
const reasons = (rows) => rows.map((row) => `${row.reason} (${row.count})`).join(", ") || "none";

export function gapText(g) {
  const lines = [
    `${g.driver}: ${g.verdict}`,
    `  tuned    ${rate(g.tuned)} · score ${g.tuned.scores.score ?? "—"} · failures: ${reasons(g.tuned.failures)}`,
    `  held out ${rate(g.heldout)} · score ${g.heldout.scores.score ?? "—"} · failures: ${reasons(g.heldout.failures)}`,
    `  route mix (tuned, held out): ${TAGS.map((tag) => `${tag} ${g.tuned.route_mix[tag] ?? "—"}, ${g.heldout.route_mix[tag] ?? "—"}`).join(" · ")}`,
    `  driving measures (tuned, held out): ${g.measures.map((row) => `${row.label} ${pct(row.tuned)}, ${pct(row.heldout)}`).join(" · ")}`,
  ];
  if (g.differing_conditions.length) lines.push(`  conditions differ: ${g.differing_conditions.join(", ")}`);
  for (const step of g.next) lines.push(`  next: ${step}`);
  return `${lines.join("\n")}\n`;
}

export function gapMarkdown(g) {
  const out = [`## Held-out gap: ${markdownCell(g.driver)}`, ""];
  if (g.conditions.length) out.push(g.conditions.map(markdownCell).join(" · "), "");
  out.push(`${markdownCell(g.verdict[0].toUpperCase() + g.verdict.slice(1))}.`, "");
  out.push(
    markdownTable(
      ["Suite", "Routes", "Passed", "Pass rate", "95% interval", "Score", "Failures"],
      [
        ["tuned", g.tuned],
        ["held out", g.heldout],
      ].map(([name, s]) => [
        name,
        s.n,
        s.passed,
        pct(s.rate),
        `${pct(s.low)} to ${pct(s.high)}`,
        s.scores.score,
        reasons(s.failures),
      ]),
      { numeric: ["Routes", "Passed", "Pass rate", "Score"] },
    ),
  );
  out.push(
    markdownTable(
      ["Measure", "Tuned", "Held out", "Difference"],
      [
        ...g.scores.map((row) => [row.score, row.tuned, row.heldout, row.difference]),
        ...TAGS.map((tag) => [`mean ${tag}`, g.tuned.route_mix[tag], g.heldout.route_mix[tag], null]),
        ...g.measures.map((row) => [row.label, row.tuned, row.heldout, row.difference]),
      ],
      { numeric: ["Tuned", "Held out", "Difference"] },
    ),
  );
  if (g.next.length)
    out.push("What to do next:", "", ...g.next.map((step, i) => `${i + 1}. ${markdownCell(step)}.`), "");
  out.push("Held-out routes are reported in aggregate and apart from the tuned suites; none is named here.", "");
  return `${out.join("\n")}\n`;
}

// One row per driver, for several drivers at once.
export function gapsMarkdown(gaps) {
  return `## Held-out gaps\n\n${markdownTable(
    ["Driver", "Tuned", "Held out", "Gap (points)", "p", "Within chance"],
    gaps.map((g) => [
      g.driver,
      `${g.tuned.passed}/${g.tuned.n}`,
      `${g.heldout.passed}/${g.heldout.n}`,
      g.gap_points,
      g.p,
      g.within_noise ? "yes" : "no",
    ]),
    { numeric: ["Gap (points)", "p"] },
  )}`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/heldout_report.mjs [options] TUNED HELDOUT",
  "       node --experimental-default-type=module scripts/heldout_report.mjs [options] DIRECTORY",
  "  TUNED, HELDOUT     a driver's saved tuned run and its held-out run (bench_node.mjs --json; .gz allowed);",
  "                     with more reports or a directory, each driver's two reports are paired",
  "  --markdown         print Markdown instead of plain lines",
  "  --json <path|->    save the gaps as jev-heldout-gap/1 (- for stdout, .gz to compress)",
  "  --summary <path>   append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --max-gap <points>        exit 1 when a held-out pass rate is more than this many points below the tuned one",
  "  --max-score-drop <points> exit 1 when a held-out display score is more than this many points below the tuned one",
  "  --runs <directory>        where to look for seeds already used (default: data/runs)",
  "  --any-conditions   compare runs made under other conditions anyway",
  "  --help, -h         show this help",
].join("\n");
const VALUED = ["json", "summary", "max-gap", "max-score-drop", "runs"];

export function main(argv) {
  const { options, paths } = splitCli(argv, VALUED);
  const parsed = parseOptions(options, VALUED, ["markdown", "any-conditions"]);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  const { args } = parsed;
  if (!paths.length)
    throw new Error("Name a tuned and a held-out report, or a directory of them. Use --help for usage.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  let maxGap = null;
  if (args["max-gap"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["max-gap"])) throw new Error("--max-gap needs a number of percentage points.");
    maxGap = Number(args["max-gap"]);
  }
  let maxScoreDrop = null;
  if (args["max-score-drop"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["max-score-drop"]))
      throw new Error("--max-score-drop needs a number of score points.");
    maxScoreDrop = Number(args["max-score-drop"]);
  }
  const gaps = heldoutPairs(loadReports(paths), {
    anyConditions: Boolean(args["any-conditions"]),
    used: usedSeeds(args.runs ?? RUNS),
  });
  const markdown = (gaps.length > 1 ? `${gapsMarkdown(gaps)}\n` : "") + gaps.map(gapMarkdown).join("\n");
  if (args.json) writeJsonReport(args.json, gaps.length === 1 ? gaps[0] : { format: GAP_FORMAT, drivers: gaps });
  if (args.summary) appendText(args.summary, markdown);
  if (args.json !== "-") process.stdout.write(args.markdown ? markdown : gaps.map(gapText).join("\n"));
  if (maxGap === null && maxScoreDrop === null) return 0;
  let failed = false;
  if (maxGap !== null) {
    for (const g of gaps.filter((g) => g.gap_points > maxGap)) {
      console.error(
        `heldout_report: ${g.driver}'s held-out pass rate is ${g.gap_points} points below its tuned one (limit ${maxGap}).`,
      );
      failed = true;
    }
  }
  if (maxScoreDrop !== null) {
    for (const g of gaps) {
      const diff = g.scores.find((row) => row.score === "score")?.difference;
      if (diff === null || diff === undefined) {
        console.error(`heldout_report: ${g.driver} has no display score to check against --max-score-drop.`);
        failed = true;
      } else if (-diff > maxScoreDrop) {
        console.error(
          `heldout_report: ${g.driver}'s held-out display score is ${(-diff).toFixed(1)} points below its tuned one (limit ${maxScoreDrop}).`,
        );
        failed = true;
      }
    }
  }
  return failed ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
