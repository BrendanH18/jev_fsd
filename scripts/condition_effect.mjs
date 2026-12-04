// What a condition costs each driver: fog, rain or snow against dry roads, city features against bare
// streets, or the open track against the guarded one. Offline, from saved reports:
//
//   node --experimental-default-type=module scripts/condition_effect.mjs data/runs/
//   node --experimental-default-type=module scripts/condition_effect.mjs --by features --driver rules data/runs/
//
// It sets a driver's newest run under each value of the condition against its newest run without it,
// route by route, everything else being equal. Held-out runs are left out: they are read on their own.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { pairedDifference } from "../static/js/bench/stats.js";
import { rerunCommand } from "../static/js/bench/view-options.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { isMain, parseOptions } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import { appendText, driveScore, filterReports, loadReports, mapId, splitCli, writeJsonReport } from "./run_groups.mjs";
import { PROVENANCE, runTime, sourceCommit } from "./run_trend.mjs";

export const EFFECT_FORMAT = "jev-condition-effect/1";
// Each condition with the value the others are set against.
export const CONDITIONS = Object.freeze({ weather: "dry", features: "bare", track: "guarded" });

// The drives both runs hold, as pairs of results: the same ID and, for a benchmark, the same route.
function pairedDrives(base, entry) {
  const key = driveKey(entry.kind);
  const before = new Map(base.report.results.map((result) => [key(result), result]));
  return entry.report.results.flatMap((result) => {
    const old = before.get(key(result));
    return old && canonicalJson(old.tags ?? null) === canonicalJson(result.tags ?? null) ? [[old, result]] : [];
  });
}

// What driving `entry` instead of `base` did to the drives they share.
function effect(base, entry, value) {
  const pairs = pairedDrives(base, entry);
  const score = pairedDifference(
    pairs.map(([, result]) => driveScore(result)),
    pairs.map(([old]) => driveScore(old)),
  );
  const changed = (pass) =>
    pairs.filter(([old, result]) => old.pass !== pass && result.pass === pass).map(([, result]) => result);
  const id = driveKey(entry.kind);
  return {
    value,
    run: entry.name,
    drives: pairs.length,
    passed_without: pairs.filter(([old]) => old.pass).length,
    passed: pairs.filter(([, result]) => result.pass).length,
    score: score && { mean: score.mean, low: score.low, high: score.high },
    newly_failing: changed(false).map((result) => ({ id: id(result), failures: result.failures ?? [] })),
    newly_passing: changed(true).map(id),
    // (a change to the simulation between the two runs would be part of the difference)
    other_commit: sourceCommit(base) !== sourceCommit(entry),
  };
}

// The effect of condition `by` on every driver among `entries` (described reports), and the runs that
// another driver has under a value of the condition and this one lacks.
export function conditionEffects(entries, { by = "weather" } = {}) {
  if (!Object.hasOwn(CONDITIONS, by))
    throw new Error(`Unknown condition "${by}": use ${Object.keys(CONDITIONS).join(", ")}.`);
  const groups = new Map();
  const seen = new Map();
  for (const entry of entries) {
    const time = runTime(entry);
    if (entry.heldout || entry.stopped || !time) continue;
    const { [by]: value = CONDITIONS[by], brain: _brain, ...rest } = entry.conditions;
    const others = canonicalJson(
      Object.fromEntries(Object.entries(rest).filter(([name]) => !PROVENANCE.includes(name))),
    );
    const key = `${entry.driver}\n${others}`;
    if (!groups.has(key)) groups.set(key, { driver: entry.driver, others, runs: new Map() });
    const { runs } = groups.get(key);
    if (!runs.has(value) || runTime(runs.get(value)) < time) runs.set(value, entry);
    if (!seen.has(others)) seen.set(others, new Set());
    seen.get(others).add(value);
  }
  return [...groups.values()].map(({ driver, others, runs }) => {
    const base = runs.get(CONDITIONS[by]);
    const [any] = runs.values();
    const missing = [...seen.get(others)].filter((value) => !runs.has(value)).sort();
    return {
      driver,
      conditions: any.heading.filter((part) => !runs.has(part)),
      against: base?.name ?? null,
      effects: base
        ? [...runs]
            .filter(([value]) => value !== CONDITIONS[by])
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([value, entry]) => effect(base, entry, value))
            .filter((row) => row.drives)
        : [],
      missing: missing.map((value) => {
        const config = any.kind === "bench" ? { ...any.report.config, map: mapId(any.report.config.map) } : null;
        return { value, command: config && rerunCommand({ ...config, [by]: value }, []) };
      }),
    };
  });
}

const signed = (x) => `${x > 0 ? "+" : ""}${x.toFixed(1)}`;

export function effectsMarkdown(groups, by) {
  const numeric = ["Passed without", "Passed", "Score change"];
  return groups
    .map((group) => {
      const lines = [`## ${markdownCell(group.driver)}: ${group.conditions.map(markdownCell).join(" · ")}`, ""];
      if (group.effects.length)
        lines.push(
          markdownTable(
            [by, ...numeric, "95% interval", "Newly failing"],
            group.effects.map((row) => [
              row.value,
              `${row.passed_without} of ${row.drives}`,
              `${row.passed} of ${row.drives}`,
              row.score && signed(row.score.mean),
              row.score && `${signed(row.score.low)} to ${signed(row.score.high)}`,
              row.newly_failing.map(({ id, failures }) => `${id} (${failures.join(", ")})`).join("; "),
            ]),
            { numeric },
          ),
        );
      const commits = group.effects.filter((row) => row.other_commit).map((row) => row.value);
      if (commits.length) lines.push(`Not driven on the same commit as ${group.against}: ${commits.join(", ")}.`, "");
      for (const { value, command } of group.missing)
        lines.push(`No run with ${by} ${value}, which another driver has${command ? `: \`${command}\`` : "."}`, "");
      return lines.join("\n");
    })
    .join("\n");
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/condition_effect.mjs [options] REPORT [REPORT...]",
  "  REPORT              saved bench_node.mjs or arena_node.mjs --json reports, or a directory of them",
  "  --by <condition>    weather (against dry, the default), features (against bare) or track (against guarded)",
  "  --driver, --map, --weather, --features, --track, --suite <value>  keep only these reports",
  "  --json <path|->     save the effects as jev-condition-effect/1 (- for stdout, .gz to compress)",
  "  --summary <path>    append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --help, -h          show this help",
].join("\n");
const VALUED = ["by", "driver", "map", "weather", "features", "track", "suite", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const { help, args } = parseOptions(options, VALUED, []);
  if (help) {
    out(`${USAGE}\n`);
    return 0;
  }
  if (!paths.length) throw new Error("Name saved reports or a directory of them. Use --help for usage.");
  const by = args.by ?? "weather";
  const groups = conditionEffects(filterReports(loadReports(paths), args), { by }).filter(
    (group) => group.effects.length || group.missing.length,
  );
  if (!groups.length)
    throw new Error(`No driver has runs both with ${CONDITIONS[by]} and another ${by} that are otherwise alike.`);
  if (args.json) writeJsonReport(args.json, { format: EFFECT_FORMAT, by, groups });
  if (args.summary) appendText(args.summary, effectsMarkdown(groups, by));
  if (args.json !== "-") out(effectsMarkdown(groups, by));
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
