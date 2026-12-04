// Read a comparison saved by check_driver.mjs --out again, without a server or a drive: the standing
// against Rules, the cautious starter and the published drivers, a Markdown table, and what moved
// since an earlier comparison of the same driver (docs/agents.md).
import { appendFileSync } from "node:fs";
import { isMain, parseOptions } from "./cli_tools.mjs";
import {
  comparisonDelta,
  comparisonMarkdown,
  comparisonStanding,
  comparisonText,
  deltaText,
  readComparison,
} from "./driver_comparison.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";

const usage = `Usage: node --experimental-default-type=module scripts/driver_report.mjs --comparison FILE[.gz] [options]
  --comparison FILE     a comparison written by check_driver.mjs --out
  --track NAME          show only the guarded or the open track
  --markdown            print one Markdown table per track
  --json                print the standing as JSON
  --summary FILE        append the Markdown tables (for example, GITHUB_STEP_SUMMARY)
  --against FILE        an earlier comparison of the same driver: print what moved since
  --check-regressions   exit 1 when the driver fails a drive Rules passes
  --check-broken        with --against: exit 1 when a drive that passed before fails now
  -h, --help            show this help`;

function main(argv) {
  const { help, args } = parseOptions(
    argv,
    ["comparison", "track", "summary", "against"],
    ["markdown", "json", "check-regressions", "check-broken"],
  );
  if (help) {
    console.log(usage);
    return 0;
  }
  if (!args.comparison) throw new Error("--comparison must name a saved comparison. Use --help for usage.");
  if (args.track !== undefined && args.track !== "guarded" && args.track !== "open")
    throw new Error(`Unknown --track "${args.track}": use guarded or open.`);
  if (args["check-broken"] && !args.against)
    throw new Error("--check-broken compares with an earlier run: add --against.");
  if (args.markdown && args.json) throw new Error("Choose --markdown or --json, not both.");
  const comparison = readComparison(readArtifactJson(args.comparison));
  if (args.track && !comparison.tracks[args.track])
    throw new Error(`The comparison has no ${args.track} track (it has ${Object.keys(comparison.tracks).join(", ")}).`);
  const options = { track: args.track };
  const tracks = Object.entries(comparison.tracks).filter(([name]) => !args.track || name === args.track);
  const standing = Object.fromEntries(tracks.map(([name, entry]) => [name, comparisonStanding(entry)]));
  let delta = null;
  if (args.against) {
    delta = comparisonDelta(readComparison(readArtifactJson(args.against)), comparison);
    if (args.track) delta = Object.fromEntries(Object.entries(delta).filter(([name]) => name === args.track));
  }
  if (args.summary) appendFileSync(args.summary, `${comparisonMarkdown(comparison, options)}\n`);
  if (args.json)
    console.log(JSON.stringify({ format: "jev-driver-report/1", set: comparison.set, standing, delta }, null, 2));
  else {
    console.log(args.markdown ? comparisonMarkdown(comparison, options) : comparisonText(comparison, options));
    if (delta) console.log(`Since ${args.against}:\n${deltaText(delta)}`);
  }
  const regressed = args["check-regressions"] && Object.values(standing).some((s) => s.rules?.behind.length);
  if (args["check-regressions"] && !Object.values(standing).some((s) => s.rules))
    throw new Error("--check-regressions needs a comparison saved with the Rules baseline (without --no-baselines).");
  const broken = args["check-broken"] && Object.values(delta).some((d) => d.broken.length);
  return regressed || broken ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    console.error(`Driver report could not be made: ${error.message}`);
    process.exit(1);
  }
}
