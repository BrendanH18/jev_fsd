// The /bench page's logic outside the page: route searches with comparisons and exclusions, the
// per-route comparison with a saved run, the rerun option, the progress estimate, the conditions
// line, download names, the shared CSV columns and the score explanations (bench/scores.js).
import assert from "node:assert/strict";
import { COLUMNS, CSV_EXTRA, csvTable, fmt, ROUTE_TAGS, routeLabel } from "../static/js/bench/columns.js";
import {
  comfortParts,
  comfortScore,
  driveScores,
  marginParts,
  marginScore,
  ramp,
  scorePartsText,
  scoresText,
} from "../static/js/bench/scores.js";
import {
  benchmarkDownloadName,
  onlyOption,
  progressText,
  rerunCommand,
  routeChanges,
  routeMatches,
  runConditionsText,
} from "../static/js/bench/view-options.js";

const tags = { length_m: 900, signals: 3, stops: 1, lefts: 2, rights: 0 };
const result = {
  id: "s1-2",
  pass: false,
  arrived: true,
  failures: ["red light", "collision"],
  time_s: 120,
  distance_m: 900,
  collisions: 1,
  min_ttc_s: 1.5,
  tags,
};
const scenario = { id: "s1-2", tags };

// Searches: words, excluded words and comparisons on tags, measurements and display scores.
assert.ok(routeMatches("red", scenario, result));
assert.ok(!routeMatches("-red", scenario, result));
assert.ok(routeMatches("-timeout", scenario, result));
assert.ok(routeMatches("signals>=3 length>800 lefts=2", scenario, result));
assert.ok(!routeMatches("signals>3", scenario, result));
assert.ok(routeMatches("ttc<2 collisions!=0", scenario, result));
assert.ok(routeMatches("margin<1", scenario, result), "a collision zeroes the margin");
assert.ok(routeMatches("score<=100 time>=120", scenario, result));
assert.ok(!routeMatches("lane_rms_m<1", scenario, result), "a field the route lacks never matches");
assert.ok(!routeMatches("score<50", scenario), "a pending route has no score");
assert.ok(routeMatches("signals=3", scenario), "a pending route still has its tags");
assert.ok(routeMatches("-", { id: "a-" }, null), "a lone minus sign is an ordinary word");
assert.ok(routeMatches("  ", scenario, result));

// The comparison with a saved run, route by route.
const changes = routeChanges(
  [{ ...result }, { id: "s1-3", pass: true, time_s: 50, distance_m: 600, tags }, { id: "s1-9", pass: true }],
  [
    { id: "s1-2", pass: true, score: 70 },
    { id: "s1-3", pass: false, score: null },
  ],
);
assert.equal(changes.get("s1-2").status, "newly failing");
assert.equal(changes.get("s1-2").was, "PASS");
assert.equal(changes.get("s1-2").score_delta, Math.round((driveScores(result).score - 70) * 10) / 10);
assert.equal(changes.get("s1-3").status, "newly passing");
assert.equal(changes.get("s1-3").score_delta, null);
assert.equal(changes.get("s1-9").status, "new");
assert.equal(routeChanges([{ id: "a", pass: true }], [{ id: "a", pass: true, score: 0 }]).get("a").status, "same");
assert.equal(routeChanges([{ id: "a", pass: true }], null).get("a").status, "new");

assert.equal(onlyOption(["s1-2", "s1-5"]), "--only s1-2,s1-5");
assert.equal(onlyOption([]), null);
assert.equal(progressText(0, 12, 0), "0 of 12 done · 0 s elapsed");
assert.equal(progressText(4, 12, 72_000), "4 of 12 done · 1 min 12 s elapsed · about 2 min 24 s left");
assert.equal(progressText(12, 12, 30_000), "12 of 12 done · 30 s elapsed");

const config = { map: "kitsilano", brain: "rules", count: 12, seed: 1, npcs: 40, mode: "lockstep", weather: "dry" };
assert.equal(
  runConditionsText({ suite_version: "v2", config: { ...config, features: "city", engine: "node v22.23.5" } }),
  "kitsilano · rules · city · dry · seed 1 · 12 routes · 40 traffic cars · guarded track · suite v2 · node v22.23.5",
);
assert.match(
  runConditionsText({
    config: {
      ...config,
      map_label: "Kitsilano, Vancouver",
      heldout: true,
      seeds: [101, 102],
      park: true,
      hour: 23.5,
      without: ["ice"],
      cover: 2,
      mode: "realtime",
      track: "open",
    },
  }),
  /^Kitsilano, Vancouver · rules · bare · dry · held-out seeds 101, 102 · 12 routes · 40 traffic cars · open track · parking · hour 23\.5 · without ice · covering row 2 · realtime clock · suite legacy$/,
);
assert.equal(runConditionsText({}), "");
// Download names tell apart runs that differ only in excluded features or traffic.
assert.equal(
  benchmarkDownloadName({ ...config, without: ["ice", "geese"] }, "csv"),
  "jev-benchmark-kitsilano-rules-bare-dry-s1-without-geese-ice.csv",
);
assert.equal(
  benchmarkDownloadName({ ...config, npcs: 0 }, "md"),
  "jev-benchmark-kitsilano-rules-bare-dry-s1-traffic-0.md",
);
assert.equal(benchmarkDownloadName(config, "json"), "jev-benchmark-kitsilano-rules-bare-dry-s1.json");

// The shared CSV: the route, its tags, progress and pace beside the page's columns.
const { headers, rows } = csvTable([result]);
assert.deepEqual(headers.slice(0, 11), ["id", "pass", "failures", "simulation_error", ...ROUTE_TAGS, ...CSV_EXTRA]);
assert.deepEqual(
  headers.slice(11),
  COLUMNS.map(([key]) => key),
);
assert.deepEqual(rows[0].slice(0, 9), ["s1-2", false, "red light, collision", undefined, 900, 3, 1, 2, 0]);
assert.equal(rows[0][headers.indexOf("score")], driveScores(result).score);
assert.deepEqual(csvTable([{ challenge: "flagger", pass: true }]).rows[0].slice(0, 2), ["flagger", true]);
assert.equal(routeLabel("s1-2", tags), "s1-2 · 900 m · 3sig 1stop 2L 0R");
assert.equal(routeLabel("flagger", undefined), "flagger");
assert.equal(fmt(null, 1), "–");
assert.equal(fmt(0.5, "pct"), "50%");
assert.equal(new Set(COLUMNS.map(([key]) => key)).size, COLUMNS.length);

// Score explanations: the parts give the same scores, and unmeasured parts show as dashes.
for (const r of [
  result,
  {
    distance_m: 2000,
    rms_jerk: 3,
    hard_brakes: 2,
    max_lat_accel: 4,
    min_ttc_s: 2.5,
    min_headway_s: 1,
    safety_brakes: 1,
  },
  {},
]) {
  const c = comfortParts(r);
  assert.equal(comfortScore(r), 100 * (0.4 * c.jerk + 0.3 * c.hard_brakes + 0.3 * c.lateral));
  const m = marginParts(r);
  if (!(r.collisions > 0)) assert.equal(marginScore(r), 100 * (0.4 * m.ttc + 0.3 * m.headway + 0.3 * m.safety_brakes));
  assert.equal(c.jerk, ramp(Number.isFinite(r.rms_jerk) ? r.rms_jerk : 0, 1, 6));
}
assert.match(
  scorePartsText(result),
  /^comfort: jerk 100%, hard brakes 100%, lateral 100% · margin: 0 after a collision$/,
);
assert.match(scorePartsText({ min_ttc_s: 2.5 }), /margin: time to collision 50%, headway 100%, safety brakes 100%$/);
assert.equal(
  scoresText({ score: null, progress: null, pace: 3 }),
  "score – · progress – · pace 3 · comfort – · margin – · lost – s/km",
);
assert.ok(scoresText(driveScores(result)).startsWith(`score ${driveScores(result).score} · progress 100%`));
// The rerun command carries the run's conditions; a held-out run has none.
assert.equal(
  rerunCommand({ ...config, features: "city", weather: "fog", track: "open", hour: 23.5, without: ["ice"] }, [
    "s1-2",
    "s1-5",
  ]),
  "node --experimental-default-type=module scripts/bench_node.mjs --map kitsilano --features city --weather fog --seed 1 --count 12 --track open --hour 23.5 --without ice --only s1-2,s1-5",
);
assert.equal(
  rerunCommand({ ...config, brain: "cautious", npcs: 0, park: true, cover: 3 }, ["s1-1"]),
  "node --experimental-default-type=module scripts/bench_node.mjs --map kitsilano --brain cautious --seed 1 --count 12 --npcs 0 --park 1 --cover 3 --only s1-1",
);
assert.equal(rerunCommand({ ...config, heldout: true, seeds: [101] }, ["s101-1"]), null);
console.log("k2 bench-results view: ok");
