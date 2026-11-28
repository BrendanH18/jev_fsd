// Run summaries, registry-derived audit fields and the Node runners' checks that need no server.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURE_METRICS } from "../static/js/sim/features/index.js";
import { AUDIT_FIELDS } from "./compare_repeats.mjs";
import {
  appendSummary,
  benchConditions,
  failureCounts,
  markdownCell,
  runSummaryMarkdown,
  SUMMARY_ROWS,
} from "./run_summary.mjs";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-500-reports-"));
const node = (script, ...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", join(scripts, script), ...args], {
    encoding: "utf8",
    timeout: 20_000,
    // (no server listens here: a check that needs one fails with a connection error instead)
    env: { ...process.env, PORT: "9" },
  });

try {
  // Markdown cells stay on one line and cannot break a table or inject markup.
  assert.equal(markdownCell("a|b\nc <d> & `e` *f* [g]"), "a&#124;b c &lt;d&gt; &amp; \\`e\\` \\*f\\* \\[g\\]");
  assert.equal(markdownCell(12.5), "12.5");

  const results = [
    { id: "s1-1", pass: true, arrived: true, failures: [], time_s: 40, distance_m: 500, progress: 1 },
    { id: "s1-2", pass: false, arrived: false, failures: ["timeout", "red light"], time_s: 120, progress: 0.4 },
    { id: "s1-3", pass: false, arrived: true, failures: ["red light"], time_s: 55, progress: 1 },
    {
      id: "s1-4",
      pass: false,
      arrived: false,
      failures: ["simulation error"],
      simulation_error: "boom|bad",
      progress: 0.1,
    },
  ];
  assert.deepEqual(failureCounts(results), [
    ["red light", 2],
    ["simulation error", 1],
    ["timeout", 1],
  ]);
  // A reason repeated within one drive counts once.
  assert.deepEqual(failureCounts([{ failures: ["x", "x"] }]), [["x", 1]]);

  const text = runSummaryMarkdown({
    title: "Benchmark: rules",
    conditions: ["kitsilano", "city", "dry"],
    results,
    drifted: ["s1-1"],
    suiteVersion: "v2",
  });
  assert.match(
    text,
    /^## Benchmark: rules\n\nkitsilano · city · dry\n\n1 of 4 routes passed · score [\d.]+ · suite v2/,
  );
  assert.match(text, /1 route did not replay as recorded\./);
  assert.match(text, /Failures: red light \(2\), simulation error \(1\), timeout \(1\)\./);
  assert.match(text, /\| Route \| Time \| Verdict \|/);
  assert.match(text, /\| s1-1 \| 40 s \| did not replay as recorded \|/);
  assert.match(text, /\| s1-2 \| 120 s \| timeout, red light \|/);
  assert.match(text, /\| s1-4 \| — \| simulation error; error: boom&#124;bad \|/);
  assert.equal(text.split("\n").filter((line) => line.startsWith("| s1-")).length, 4);

  const noted = runSummaryMarkdown({ title: "t", results: [results[0]], notes: ["Baseline x.json: 1 of 1 | same"] });
  assert.match(noted, /\n\nBaseline x\.json: 1 of 1 &#124; same\.\n/);

  // All passing: no failure line or table; arena drives are named by challenge.
  const clean = runSummaryMarkdown({
    title: "Arena: rules",
    results: [{ challenge: "flagger", pass: true, failures: [], time_s: 30 }],
    kind: "drive",
    idOf: (r) => r.challenge,
    stopped: "stopped before x: $0.10 of the budget left",
  });
  assert.match(clean, /1 of 1 drive passed/);
  assert.match(clean, /Stopped early: stopped before x: \$0\.10 of the budget left\./);
  assert.ok(!clean.includes("Failures:"));
  assert.ok(!clean.includes("| Drive |"));

  // Long failure lists are bounded.
  const many = Array.from({ length: SUMMARY_ROWS + 3 }, (_, i) => ({ id: `r${i}`, pass: false, failures: ["x"] }));
  const bounded = runSummaryMarkdown({ title: "t", results: many });
  assert.equal(bounded.split("\n").filter((line) => line.startsWith("| r")).length, SUMMARY_ROWS);
  assert.match(bounded, /3 more are listed in the job log\./);
  assert.throws(() => runSummaryMarkdown({ title: "t" }), /results array/);

  assert.deepEqual(benchConditions({ map: "kitsilano", seed: 1, weather: "fog", features: "city", hour: 23.5 }), [
    "kitsilano",
    "city",
    "fog",
    "seed 1",
    "hour 23.5",
  ]);
  assert.deepEqual(
    benchConditions({ map: "k", heldout: true, seeds: [101, 102], park: true, without: ["geese"], track: "open" }),
    ["k", "bare", "dry", "held-out seeds 101, 102", "parking", "without geese", "open track"],
  );

  const file = join(temp, "summary.md");
  writeFileSync(file, "# before\n");
  appendSummary(file, "## after\n");
  assert.equal(readFileSync(file, "utf8"), "# before\n## after\n");
  assert.throws(() => appendSummary(join(temp, "missing", "x.md"), "x"), /Cannot append the run summary/);

  // Every registered feature metric is compared across repeats, along with the core verdict fields.
  for (const { name } of FEATURE_METRICS) assert.ok(AUDIT_FIELDS.includes(name), name);
  for (const name of ["collisions", "at_fault", "red_lights", "stop_signs", "failed_to_yield", "off_road_s"])
    assert.ok(AUDIT_FIELDS.includes(name), name);
  assert.equal(new Set(AUDIT_FIELDS).size, AUDIT_FIELDS.length);

  // bench_node rejects an unknown name before it needs a server.
  for (const [option, value, message] of [
    ["--weather", "hail", /Unknown weather "hail": use one of dry, rain, fog, snow/],
    ["--features", "town", /Unknown features "town": use one of bare, city/],
    ["--track", "closed", /Unknown track "closed": use guarded or open/],
  ]) {
    const run = node("bench_node.mjs", option, value);
    assert.equal(run.status, 1, option);
    assert.match(run.stderr, message);
  }
  const listSummary = node("bench_node.mjs", "--list", "--summary", join(temp, "list.md"));
  assert.equal(listSummary.status, 1);
  assert.match(listSummary.stderr, /--list only plans the suite/);

  // arena_node's --start-at resumes a selection in set order and is checked like --only.
  const listed = (...args) => JSON.parse(node("arena_node.mjs", "--list", ...args).stdout).drives.map((d) => d.id);
  const all = listed();
  assert.ok(all.length > 3);
  assert.deepEqual(listed("--start-at", all[2]), all.slice(2));
  assert.deepEqual(listed("--start-at", all[1], "--limit", "1"), [all[1]]);
  const unknown = node("arena_node.mjs", "--list", "--start-at", "no-such-drive");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /No drive no-such-drive in challenges/);
  const blank = node("arena_node.mjs", "--list", "--start-at", " ");
  assert.equal(blank.status, 1);
  assert.match(blank.stderr, /--start-at needs a drive ID/);
  const arenaSummary = node("arena_node.mjs", "--list", "--summary", join(temp, "list.md"));
  assert.equal(arenaSummary.status, 1);
  assert.match(arenaSummary.stderr, /--list only lists drives/);

  // check_driver checks its own options before it needs a server.
  const agent = join(temp, "agent.mjs");
  const missing = node("check_driver.mjs", "--agent", join(temp, "none.mjs"), "--set", "compound");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--agent must name a readable module file/);
  writeFileSync(agent, "export default {};\n");
  const regressions = node("check_driver.mjs", "--agent", agent, "--check-regressions", "--no-baselines");
  assert.equal(regressions.status, 1);
  assert.match(regressions.stderr, /--check-regressions compares with Rules: drop --no-baselines/);
  const overlap = node("check_driver.mjs", "--agent", agent, "--only", "a,b", "--skip", "b");
  assert.equal(overlap.status, 1);
  assert.match(overlap.stderr, /both selected and skipped: b/);
  const summaryDir = node("check_driver.mjs", "--agent", agent, "--summary", join(temp, "absent", "s.md"));
  assert.equal(summaryDir.status, 1);
  assert.match(summaryDir.stderr, /no such file or directory/);
  assert.match(node("check_driver.mjs", "--help").stdout, /--summary <file>/);
  const set = node("check_driver.mjs", "--agent", agent, "--set", "nope");
  assert.equal(set.status, 1);
  assert.match(set.stderr, /use challenges, road-tests, all, or compound/);

  // Every option the two runners accept is in their --help.
  for (const script of ["bench_node.mjs", "arena_node.mjs"]) {
    const source = readFileSync(join(scripts, script), "utf8");
    const values = [...source.match(/const OPTIONS = \[([\s\S]*?)\];/)[1].matchAll(/"([a-z-]+)"/g)].map((m) => m[1]);
    const switches = [
      ...source.match(/parseOptions\(process\.argv\.slice\(2\), OPTIONS, \[([\s\S]*?)\]\)/)[1].matchAll(/"([a-z-]+)"/g),
    ].map((m) => m[1]);
    const help = node(script, "--help");
    assert.equal(help.status, 0, script);
    assert.ok(values.length > 10 && switches.length > 3, script);
    for (const option of [...values, ...switches])
      assert.ok(help.stdout.includes(`--${option}`), `${script} --${option}`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("500 tooling reports: ok");
