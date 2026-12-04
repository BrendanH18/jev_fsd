// Checks for scripts/route_difficulty.mjs, scripts/run_trend.mjs and scripts/condition_effect.mjs, on committed runs.
import { asHeldout, printed, savedEntry, savedPath, savedRun } from "./bench_analysis_fixtures.mjs";
import { conditionEffects, main as effectMain } from "./condition_effect.mjs";
import { main as difficultyMain, routeDifficulty } from "./route_difficulty.mjs";
import { describeReport } from "./run_groups.mjs";
import { changingDrives, driveSince, fadingDrives, main as trendMain, newReasons, runTrends } from "./run_trend.mjs";
import assert from "./safe_assert.mjs";

const entries = (names) => names.map(savedEntry);
const paths = (names) => names.map(savedPath);

// route_difficulty: six of the twelve dry city routes tell Rules, Jev and Claude Haiku apart.
const DRIVERS = ["20261127-090850-rules", "20261203-233248-jev", "20261204-002204-llmclaudehaiku55"];
const difficulty = routeDifficulty(entries(DRIVERS));
assert.equal(difficulty.ranked[0].id, "s1-1");
assert.equal(difficulty.hardest[0], "s1-1");
assert.deepEqual([difficulty.telling, difficulty.all_passed, difficulty.all_failed], [6, 6, 0]);
const ranked = printed(difficultyMain, paths(DRIVERS)).text;
assert.match(ranked, /\| s1-1 \| PASS 74\.7 \| FAIL 28\.2 \| FAIL 23\.8 \| 50\.9 \|/);
assert.match(ranked, /Score against route tags \(rank correlation\): signals .*length .*stop signs/);
const slice = printed(difficultyMain, ["--slice", "2", ...paths(DRIVERS)]);
assert.deepEqual(slice, { status: 0, text: "--only s1-1,s1-9\n" });
assert.throws(() => routeDifficulty(entries(DRIVERS.slice(0, 1))), /at least two drivers/);
assert.throws(() => routeDifficulty(entries([DRIVERS[0], "20261111-172002-cautious"])), /weather/);
// (a model run saved by the page names its endpoint, which is no other condition)
const page = savedRun(DRIVERS[1]);
page.config = { ...page.config, endpoint: "https://example.com/v1" };
assert.equal(routeDifficulty([savedEntry(DRIVERS[0]), describeReport(page, "page")]).drives, 12);
const held = DRIVERS.map((name) => describeReport(asHeldout(savedRun(name)), name));
assert.throws(() => routeDifficulty(held), /held out/);

// run_trend: Rules in city rain, whose s1-12 failed once.
const RAIN = ["20261110-190301-rules", "20261111-130208-rules", "20261112-190003-rules", "20261114-210003-rules"];
const [rain, ...others] = runTrends(entries([...RAIN].reverse()));
assert.equal(others.length, 0);
assert.deepEqual(
  rain.runs.map((run) => [run.passed, run.change]),
  [
    [12, null],
    [12, 0],
    [11, -1],
    [12, 1],
  ],
);
assert.deepEqual(changingDrives(rain), [{ id: "s1-12", verdicts: "PPFP", changes: 2 }]);
assert.equal(driveSince(rain, "s1-12").since, "20261114-210003-rules");
assert.equal(driveSince(rain, "s1-1").always, true);
// The drives that still pass but score less than they did.
assert.deepEqual(
  fadingDrives(rain).map((drive) => drive.id),
  ["s1-3", "s1-12", "s1-6"],
);
// A failure reason the driver never had before, and --check on the run that brought it.
const failed = runTrends(entries(RAIN.slice(0, 3)))[0];
assert.deepEqual(newReasons(failed), ["braked hard with a tailgater close behind"]);
const worse = printed(trendMain, ["--drive", "s1-12", "--check", ...paths(RAIN.slice(0, 3))]);
assert.equal(worse.status, 1);
assert.match(worse.text, /s1-12 has failed \(braked hard with a tailgater close behind\) since 20261112-190003/);
assert.match(worse.text, /Failures seen for the first time: braked hard with a tailgater close behind/);
assert.equal(printed(trendMain, ["--check", ...paths(RAIN)]).status, 0);
// The commits a verdict changed between, when both runs record theirs.
const [before, after] = [savedRun(DRIVERS[1]), savedRun(DRIVERS[1])];
before.saved_at = "2026-12-01T10:00:00Z";
before.manifest = { ...before.manifest, source_commit: "0123456789abcdef" };
before.results = before.results.map((result) => ({ ...result, pass: true, failures: [] }));
const [jev] = runTrends([describeReport(after, "after"), describeReport(before, "before")]);
assert.equal(driveSince(jev, "s1-1").commits, `01234567..${after.manifest.source_commit.slice(0, 8)}`);
// Other routes are another trend: two different drives are no regression, and neither is another suite version.
const only = (name, id) => {
  const report = savedRun(name);
  return describeReport({ ...report, results: report.results.filter((result) => result.id === id) }, name);
};
assert.equal(runTrends([only(RAIN[2], "s1-1"), only(RAIN[3], "s1-12")]).length, 2);
assert.equal(runTrends(entries(["20261121-075044-rules", "20261127-090850-rules"])).length, 2);
// Held-out runs: the totals of the whole set only.
const heldTrend = runTrends(RAIN.slice(1, 3).map((name) => describeReport(asHeldout(savedRun(name)), name)))[0];
assert.equal(heldTrend.runs.at(-1).change, -1);
assert.equal(driveSince(heldTrend, "s101-1"), null);
assert.deepEqual([changingDrives(heldTrend), fadingDrives(heldTrend), newReasons(heldTrend)], [[], [], []]);
assert.deepEqual(runTrends([only(RAIN[2], "s1-1")].map((e) => ({ ...e, heldout: true }))), []);

// condition_effect: what snow costs the cautious agent, and the runs the other drivers lack.
const WEATHER = ["20261111-172000-cautious", "20261111-172003-cautious", "20261121-075524-jev"];
const [cautious, model] = conditionEffects(entries(WEATHER));
assert.equal(cautious.against, "20261111-172000-cautious");
const [snow] = cautious.effects;
assert.deepEqual([snow.value, snow.drives, snow.passed_without, snow.passed], ["snow", 12, 10, 6]);
assert.ok(snow.newly_failing.some((drive) => drive.id === "s1-4" && drive.failures.includes("collision")));
assert.equal(model.missing[0].value, "snow");
assert.match(model.missing[0].command, /bench_node\.mjs --map kitsilano --brain jev --features city --weather snow/);
const text = printed(effectMain, paths(WEATHER)).text;
assert.match(text, /\| snow \| 10 of 12 \| 6 of 12 \| [+-][\d.]+ \|/);
assert.match(text, /No run with weather snow, which another driver has: `node /);
// (bare against city: only the ten routes that are the same in both)
const features = conditionEffects(entries(["20261127-090234-rules", "20261127-090850-rules"]), { by: "features" });
assert.equal(`${features[0].effects[0].value} ${features[0].effects[0].drives}`, "city 10");
assert.deepEqual(conditionEffects(WEATHER.map((name) => describeReport(asHeldout(savedRun(name)), name))), []);
assert.throws(() => effectMain(paths(WEATHER.slice(0, 1))), /No driver has runs/);

console.log("test_k3_bench-analysis_history: ok");
