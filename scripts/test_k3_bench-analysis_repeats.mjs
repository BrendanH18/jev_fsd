// Checks for scripts/run_spread.mjs, scripts/bench_repeat.mjs, scripts/driver_margin.mjs and
// scripts/driver_ranking.mjs, on committed runs.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { asHeldout, printed, savedEntry, savedPath, savedRun } from "./bench_analysis_fixtures.mjs";
import { completeRepeat, main as repeatMain, repeatPlan, reservedOptions } from "./bench_repeat.mjs";
import { allMargins, driverMargin, main as marginMain, marginReasons, marginText } from "./driver_margin.mjs";
import { driverRanking, main as rankingMain } from "./driver_ranking.mjs";
import { describeReport, groupByDriver, loadReports } from "./run_groups.mjs";
import { main as spreadMain, repeatSpread, spreadIssues, spreadText } from "./run_spread.mjs";
import assert from "./safe_assert.mjs";

// Rules in city rain on two commits: s1-12 failed on the first.
const RAIN = ["20261112-190003-rules", "20261114-210003-rules"];
// Rules in the dry city on three commits: 12 of 12 each time.
const DRY = ["20261112-190001-rules", "20261114-210001-rules", "20261121-075044-rules"];
// Jev passed 2 and 7 of 12 in the dry city, Claude Haiku 3 and 10.
const JEV = ["20261121-075524-jev", "20261203-233248-jev"];
const HAIKU = ["20261121-092730-llmclaudehaiku55", "20261204-002204-llmclaudehaiku55"];
const entries = (names) => names.map(savedEntry);
const paths = (names) => names.map(savedPath);
const heldout = (name) => describeReport(asHeldout(savedRun(name)), `heldout ${name}`);

const dir = mkdtempSync(join(tmpdir(), "jev-k3-repeats-"));
try {
  // run_spread: the drives whose verdict varied, and the pass rate's interval.
  const rain = repeatSpread(entries(RAIN));
  assert.equal(rain.varied[0].id, "s1-12");
  assert.equal(`${rain.passed.min} ${rain.passed.max}`, "11 12");
  assert.ok(rain.score.range > 1 && rain.score.range < 1.2);
  assert.match(spreadText(rain), /varied s1-12: passed 1 of 2 · braked hard with a tailgater close behind \(1\)/);
  // (three repeats of twelve routes are twelve routes: the interval is as wide as one run's)
  const dry = repeatSpread(entries(DRY));
  assert.equal(dry.pass_rate.n, 12);
  assert.equal(dry.pass_rate.low, repeatSpread(entries(DRY.slice(0, 1))).pass_rate.low);
  // Identical repeats are pointed out, and only those.
  const copy = join(dir, "copy.json.gz");
  writeFileSync(copy, gzipSync(JSON.stringify(savedRun(JEV[0]))));
  const copied = repeatSpread(loadReports([savedPath(JEV[0]), copy]));
  assert.equal(copied.all_identical, true);
  assert.match(spreadText(copied), /every repeat played out identically/);
  assert.deepEqual(repeatSpread(entries(JEV)).identical_repeats, []);
  // --check and --max-score-range fail on a difference, and on a single run, which shows none.
  assert.equal(spreadMain(["--check", ...paths(RAIN)]), 1);
  assert.equal(spreadMain(["--check", ...paths(DRY)]), 0);
  assert.equal(spreadMain(["--max-score-range", "1", ...paths(RAIN)]), 1);
  assert.equal(spreadMain(["--max-score-range", "2", ...paths(RAIN)]), 0);
  assert.equal(spreadMain(["--check", savedPath(DRY[0])]), 1);
  assert.equal(spreadIssues(repeatSpread(entries(DRY.slice(0, 1))), { maxScoreRange: 5 }).length, 1);
  const drivers = printed(spreadMain, ["--by-driver", ...paths([...JEV, ...HAIKU])]).text;
  assert.ok(/^jev: 2 repeats/m.test(drivers) && /^llm:claude-haiku-5-5: 2 repeats/m.test(drivers));
  assert.throws(() => repeatSpread(entries([DRY[0], RAIN[0]])), /other conditions \(weather\)/);
  assert.throws(() => repeatSpread(entries([DRY[0], JEV[0]])), /one driver/);
  // Held-out runs, told by their seeds alone, are read whole and in aggregate.
  const held = repeatSpread([heldout(RAIN[0]), heldout(RAIN[1])]);
  assert.equal(held.drives.varied, 1);
  assert.deepEqual([held.varied, held.always_failed], [[], []]);
  const part = asHeldout(savedRun(RAIN[0]));
  part.results = part.results.slice(0, 2);
  assert.throws(() => repeatSpread([describeReport(part, "part")]), /only some of the held-out routes/);

  // bench_repeat: the options it cannot repeat with, and held-out routes by option or by seed.
  assert.deepEqual(reservedOptions(["--features", "city", "--json=x", "--min-score", "50"]), ["--json", "--min-score"]);
  for (const option of ["--max-failures", "--max-minutes", "--baseline"])
    assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded: [option, "1"] }), new RegExp(`drop ${option}`));
  for (const forwarded of [["--heldout", "1"], ["--seed", "101"], ["--seed=103"]])
    for (const resume of [true, false])
      assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded, resume }), /Held-out routes are not repeated/);
  assert.equal(repeatPlan({ repeats: 2, dir, forwarded: ["--heldout", "0", "--seed", "2"] }).length, 2);

  // It drives each repeat, saves it and prints the spread. `reports` stand for what the runner saves.
  const repeat = (folder, reports, argv) => {
    let driven = 0;
    const spawn = (_command, args) => {
      writeFileSync(args[args.indexOf("--json") + 1], JSON.stringify(reports[driven++ % reports.length]));
      return { status: 0 };
    };
    let text = "";
    const out = (part) => {
      text += part;
    };
    const status = repeatMain(["--dir", join(dir, folder), ...argv], { spawn, out });
    return { status, text, driven };
  };
  const [jevA, jevB] = JEV.map(savedRun);
  const city = ["--", "--brain", "jev", "--features", "city"];
  const plan = repeat("study", [jevA], ["--repeats", "2", "--dry-run", ...city]);
  assert.equal(plan.driven, 0);
  assert.match(plan.text, /^node .*bench_node\.mjs --brain jev --features city --json .*repeat-1\.json\n/);
  const study = repeat("study", [jevA, jevB], ["--repeats", "2", "--check", ...city]);
  assert.equal(`${study.status} ${study.driven}`, "1 2");
  assert.match(study.text, /^jev: 2 repeats of 12 routes/);
  assert.equal(completeRepeat(join(dir, "study", "repeat-2.json")), true);
  // --resume drives only what is missing, and only into a study with the same options.
  assert.equal(repeat("study", [jevB], ["--repeats", "3", "--resume", ...city]).driven, 1);
  assert.throws(
    () => repeat("study", [jevB], ["--repeats", "4", "--resume", "--", "--brain", "jev"]),
    /not \["--brain"/,
  );
  assert.throws(() => repeat("study", [jevB], ["--repeats", "4", ...city]), /already holds repeats/);
  // --until-varied stops at the first changed verdict; --max-cost before the third $2.45 run passes $6.
  assert.equal(repeat("until", [jevA, jevA, jevB, jevA], ["--repeats", "4", "--until-varied", ...city]).driven, 3);
  assert.equal(repeat("paid", [jevA], ["--repeats", "4", "--max-cost", "6", ...city]).driven, 2);
  assert.equal(repeat("one", [jevA], ["--repeats", "4", "--max-cost", "3", "--check", ...city]).status, 1);

  // driver_margin: Rules' 12 of 12 twice against Jev's 2 and 7.
  const apart = driverMargin(entries(DRY.slice(0, 2)), entries(JEV));
  assert.equal(apart.separated, true);
  assert.equal(apart.passes.margin, 5);
  assert.match(marginText(apart), /separated: rules passed at least 5 more of 12 drives/);
  assert.equal(apart.verdicts.only_a, 4);
  assert.equal(apart.verdicts.unsettled, 7);
  assert.equal(apart.verdicts.p, 0.125);
  const why = marginReasons(apart).join("\n");
  assert.match(why, /rules alone passed 4 drives, which jev failed with .*collision \(2\)/);
  assert.match(why, /the widest gap in driving measures is/);
  // Jev against Claude Haiku: not separated, with the paired score difference, effect size and rank correlation.
  const close = driverMargin(entries(JEV), entries(HAIKU));
  assert.equal(close.separated, false);
  const { paired, effect_size: effect, rank_correlation: rank } = close.score;
  assert.ok(paired.low < paired.mean && paired.mean < paired.high && Math.abs(paired.mean) < 1);
  assert.ok(effect > 0 && effect < 0.1 && rank > 0.4 && rank < 0.5);
  assert.match(marginText(close), /per-drive difference .* \(95% interval -.* to .*\)/);
  assert.match(marginText(close), /effect size of the repeats' scores 0\.\d+ · they find some of the same drives hard/);
  assert.ok(close.drives_needed > 100);
  assert.match(marginReasons(close).join("\n"), /about \d+ different drives of each driver: this set has 12/);
  // (Haiku costs more a run and passed two more drives on average)
  assert.equal(close.extra_pass_cost.extra_passes, 2);
  assert.match(marginReasons(close).join("\n"), /each drive llm:claude-haiku-5-5 passed beyond jev's costs \$2\./);
  // A page-saved model run names its endpoint and can still be compared; arena reports save only shares.
  const page = savedRun(JEV[0]);
  page.config = { ...page.config, endpoint: "https://example.com/v1" };
  assert.equal(driverMargin(entries(DRY.slice(0, 1)), [describeReport(page, "page")]).drives, 12);
  const arena = savedRun("2026-11-11/deepseek-arena");
  arena.results = arena.results.map((result) => ({ ...result, fallback_share: 0.3 }));
  const rulesArena = entries(["2026-11-11/rules-arena"]);
  const old = driverMargin(rulesArena, [describeReport(arena, "arena")]);
  assert.match(marginReasons(old).join("\n"), /Rules decided 30% of llm:deepseek's decisions as fallbacks/);
  assert.equal(old.score.difference, null);
  // The command line: every pair with an overview first, each drive, and the margins to hold.
  const all = printed(marginMain, ["--all-pairs", "--per-drive", ...paths([...DRY, ...JEV, ...HAIKU])]);
  assert.match(all.text, /^## Driver margins\n[\s\S]*\| rules against jev \| 12 \| yes, rules ahead \| 5 \|/);
  assert.match(all.text, /\| s1-1 \| PASS \| [\d.]+ \| FAIL \| [\d.]+ \|/);
  assert.equal(allMargins(groupByDriver(entries([...DRY, ...JEV, ...HAIKU]))).length, 3);
  const pair = paths([...DRY, ...JEV]);
  assert.equal(printed(marginMain, ["--check-margin", "5", ...pair]).status, 0);
  assert.equal(printed(marginMain, ["--check-margin", "6", ...pair]).status, 1);
  assert.equal(printed(marginMain, ["--check-score-margin", "3", ...pair]).status, 0);
  assert.equal(printed(marginMain, ["--check-score-margin", "30", ...pair]).status, 1);

  // driver_ranking: the order, how sure it is, what the cost buys and what the score's weights decide.
  const ranking = driverRanking(entries(["20261127-090850-rules", JEV[1], HAIKU[1]]));
  const [first, second, third] = ranking.drivers;
  assert.deepEqual([first.driver, second.driver, third.driver], ["rules", "llm:claude-haiku-5-5", "jev"]);
  assert.ok(first.first_share > 0.9 && first.first_share < 1);
  assert.ok(Math.abs(first.first_share + second.first_share + third.first_share - 1) < 0.01);
  assert.deepEqual([first.beaten_by, third.beaten_by], [null, "rules"]);
  assert.deepEqual(ranking.reordered_by, []);
  const rankText = printed(rankingMain, paths(["20261127-090850-rules", JEV[1]])).text;
  assert.match(rankText, /jev costs more than rules and does no better/);
  assert.match(rankText, /The order by score stays the same if pace, comfort or margin counts twice/);
  // (in snow the cautious agent scores higher than Rules, unless pace counts twice)
  const snow = driverRanking(entries(["20261114-210004-rules", "20261111-172003-cautious"]));
  assert.deepEqual(snow.score_order, ["cautious", "rules"]);
  assert.deepEqual(snow.reordered_by, [{ part: "pace", order: ["rules", "cautious"] }]);
  assert.throws(() => driverRanking(entries(["2026-11-11/rules-arena", "2026-11-11/deepseek-arena"])), /no scores/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_repeats: ok");
