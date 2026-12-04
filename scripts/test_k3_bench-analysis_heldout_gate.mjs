// Checks for scripts/heldout_report.mjs and scripts/run_gate.mjs, on committed runs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import { asHeldout, printed, savedEntry, savedPath, savedRun } from "./bench_analysis_fixtures.mjs";
import { freshTunedSeed, heldoutGap, main as heldoutMain, usedSeeds } from "./heldout_report.mjs";
import { gateMeasures, gateReport, gateThresholds, main as gateMain, THRESHOLDS } from "./run_gate.mjs";
import { describeReport } from "./run_groups.mjs";
import assert from "./safe_assert.mjs";

// Rules passed 12 of 12 tuned routes in the dry city; Jev's 7 of 12 stand for its held-out run.
const RULES = "20261127-090850-rules";
const JEV = "20261203-233248-jev";
const jevHeldout = asHeldout(savedRun(JEV));
const asJev = (report) => ({ ...report, config: { ...report.config, brain: "jev" } });
const tuned = describeReport(asJev(savedRun(RULES)), "tuned.json");
const heldout = describeReport(jevHeldout, "heldout.json");

const dir = mkdtempSync(join(tmpdir(), "jev-k3-heldout-gate-"));
const save = (name, report) => {
  writeFileSync(join(dir, name), JSON.stringify(report));
  return join(dir, name);
};
try {
  // A run is held out by its seed, its seeds or its routes, with or without the held-out option.
  assert.equal(isHeldoutRun(savedRun(JEV)), false);
  assert.equal(isHeldoutRun({ config: { seed: 102 } }), true);
  assert.equal(isHeldoutRun({ config: { seed: 1 }, results: [{ id: "s103-2" }] }), true);

  // heldout_report: both pass rates, the test of the gap, the route mix and the driving measures.
  const gap = heldoutGap(tuned, heldout, { used: [1, 2] });
  assert.deepEqual([gap.tuned.passed, gap.heldout.passed], [12, 7]);
  assert.equal(gap.gap_points, 41.7);
  assert.ok(gap.p > 0.03 && gap.p < 0.05 && !gap.within_noise);
  assert.equal(gap.tuned.route_mix.length_m, gap.heldout.route_mix.length_m);
  assert.ok(gap.tuned.route_mix.length_m > 500 && gap.tuned.route_mix.signals > 0);
  const jerk = gap.measures.find((row) => row.label === "jerk");
  assert.ok(jerk.tuned > 0.5 && jerk.heldout < 0.4 && jerk.difference < 0);
  assert.match(gap.next[1], /--seed 3,/);
  const tunedPath = save("tuned.json", asJev(savedRun(RULES)));
  const heldoutPath = save("heldout.json", jevHeldout);
  for (const format of [[], ["--markdown"]]) {
    const { text } = printed(heldoutMain, [...format, tunedPath, heldoutPath]);
    assert.match(text, format.length ? /\| mean length\\?_m \| \d/ : /route mix \(tuned, held out\): length_m \d/);
    assert.match(text, format.length ? /\| jerk \| 0\.5\d* \| 0\.3/ : /driving measures .*jerk 5\d%, 3\d%/);
    for (const { id } of jevHeldout.results) assert.ok(!text.includes(id), `names held-out route ${id}`);
  }
  // Only the map's whole held-out set is read, also as the page saves it (the map by its pack's hash).
  const part = { ...jevHeldout, results: jevHeldout.results.slice(0, 6) };
  assert.throws(() => heldoutGap(tuned, describeReport(part, "part.json")), /only some of the held-out routes/);
  const fromPage = { ...jevHeldout, config: { ...jevHeldout.config, map: "623b012bc8b5" } };
  assert.equal(heldoutGap(tuned, describeReport(fromPage, "page.json")).heldout.passed, 7);
  assert.throws(() => heldoutGap(heldout, tuned), /the first report is the tuned run/);
  // A directory with several drivers: an overview, then each driver's two runs.
  const study = mkdtempSync(join(dir, "study-"));
  const put = (name, report) => writeFileSync(join(study, name), JSON.stringify(report));
  put("jev-tuned.json", asJev(savedRun(RULES)));
  put("jev-heldout.json", jevHeldout);
  put("rules-tuned.json", savedRun(RULES));
  put("rules-heldout.json", asHeldout(savedRun(RULES)));
  const both = printed(heldoutMain, ["--markdown", study]).text;
  assert.match(both, /^## Held-out gaps\n/);
  assert.match(both, /\| jev \| 12\/12 \| 7\/12 \| 41\.7 \|/);
  assert.match(both, /\| rules \| 12\/12 \| 12\/12 \| 0 \|/);
  assert.match(both, /## Held-out gap: rules/);
  assert.throws(() => heldoutMain([tunedPath]), /found 1 tuned and 0 held out/);
  for (const [option, limit, status] of [
    ["--max-gap", "41", 1],
    ["--max-gap", "42", 0],
    ["--max-score-drop", "6", 1],
    ["--max-score-drop", "7", 0],
  ])
    assert.equal(printed(heldoutMain, [option, limit, tunedPath, heldoutPath]).status, status, `${option} ${limit}`);
  // The seed to reproduce a failure on: not held out, and used by no saved run.
  assert.equal(freshTunedSeed(Array.from({ length: 100 }, (_, i) => i + 1)), 104);
  assert.ok(usedSeeds().includes(1));

  // run_gate: 16 thresholds. An unknown one, or a value below 0, is refused.
  assert.equal(THRESHOLDS.length, 16);
  assert.throws(() => gateThresholds({ nope: 1 }), /Unknown threshold/);
  assert.throws(() => gateThresholds({ "min-score": -1 }), /at least 0/);
  const jev = savedEntry(JEV);
  const measures = gateMeasures(jev);
  assert.deepEqual([measures.passed, measures.violations, measures.violations_per_km], [7, 4, 0.33]);
  assert.ok(measures.model_share > 0.5 && measures.cost_usd > 1.9 && measures.cost_usd < 2);
  const gate = (entry, thresholds, options) => gateReport(entry, gateThresholds(thresholds), options);
  assert.equal(gate(jev, { min_passed: 7, min_pace: 20, max_cost: 2, max_violations: 4 }).ok, true);
  for (const failing of [{ min_passed: 8 }, { max_cost: 1.9 }, { max_violations: 3 }, { min_pace: 60 }])
    assert.equal(gate(jev, failing).ok, false, Object.keys(failing)[0]);
  // A number the report does not hold fails: a model share for Rules, the red lights of an arena report whose
  // failures do not rule them out, and the scores of one that saved no distance or ride.
  const rules = savedEntry(RULES);
  const deepseek = savedEntry("2026-11-11/deepseek-arena");
  for (const [entry, threshold] of [
    [rules, { min_model_share: 0.1 }],
    [deepseek, { max_violations: 99 }],
    [deepseek, { min_score: 1 }],
  ]) {
    const held = gate(entry, threshold);
    assert.equal(held.ok, false);
    assert.equal(held.checks[0].value, null);
  }
  // (what an arena report does save is read: its model share, and no violations when every drive passed)
  assert.equal(gate(deepseek, { min_model_share: 0.9, max_fallback_share: 0.1 }).ok, true);
  assert.equal(gate(savedEntry("2026-11-11/rules-arena"), { max_violations: 0 }).ok, true);
  const stopped = describeReport({ ...savedRun(JEV), stopped: "budget" }, "stopped.json");
  assert.equal(gate(stopped, { min_passed: 1 }).ok, false);
  assert.equal(gate(stopped, { min_passed: 1 }, { allowStopped: true }).ok, true);
  assert.equal(gate(jev, {}, { requirePass: ["s1-3", "s1-4"] }).ok, true);
  assert.equal(gate(jev, {}, { requirePass: ["s1-1"] }).ok, false);
  assert.throws(() => gate(heldout, {}, { requirePass: ["s101-1"] }), /totals only/);

  // --gate FILE, which the command line overrides; --write-gate writes one that its reports meet.
  const file = save("gate.json", { min_passed: 12, max_cost: 1 });
  assert.equal(printed(gateMain, ["--gate", file, savedPath(RULES)]).status, 0);
  assert.equal(printed(gateMain, ["--gate", file, savedPath(JEV)]).status, 1);
  assert.equal(printed(gateMain, ["--gate", file, "--min-passed", "7", "--max-cost", "2", savedPath(JEV)]).status, 0);
  const written = join(dir, "written.json");
  assert.equal(gateMain(["--write-gate", written, savedPath(RULES), savedPath(JEV)]), 0);
  assert.equal(JSON.parse(readFileSync(written, "utf8")).min_passed, 7);
  assert.equal(printed(gateMain, ["--gate", written, savedPath(RULES), savedPath(JEV)]).status, 0);
  // The filters, which find a run saved by the page by its map's name as well.
  const picked = printed(gateMain, ["--min-passed", "7", "--driver", "jev", savedPath(RULES), savedPath(JEV)]);
  assert.match(picked.text, /^\S+jev\.json \(jev\): passed the gate\n {2}ok {3}min-passed: 7 \(at least 7\)\n$/);
  const pageRun = savedPath("20261022-092538-rules");
  assert.equal(printed(gateMain, ["--min-passed", "12", "--map", "kitsilano", pageRun]).status, 0);
  // --no-worse-than: the reference's results, never loosened by another threshold, on the same drives.
  const [old, worse] = [savedPath("20261114-210003-rules"), savedPath("20261112-190003-rules")];
  const noWorse = (...argv) => printed(gateMain, ["--no-worse-than", old, ...argv]).status;
  assert.equal(noWorse(old), 0);
  assert.equal(noWorse(worse), 1);
  assert.match(printed(gateMain, ["--no-worse-than", old, "--min-passed", "1", worse]).text, /FAIL min-passed: 11/);
  assert.throws(() => noWorse(savedPath(RULES)), /differ in their weather/);
  const few = savedRun("20261114-210003-rules");
  few.results = few.results.slice(0, 2);
  assert.throws(() => noWorse(save("few.json", few)), /differ in their drives/);
  assert.equal(noWorse("--any-conditions", save("few.json", few)), 1);
  // Held-out runs are gated on the whole set's totals.
  assert.throws(() => gateMain(["--min-passed", "1", save("part.json", part)]), /only some of the held-out routes/);
  assert.equal(printed(gateMain, ["--min-passed", "7", heldoutPath]).status, 0);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_heldout_gate: ok");
