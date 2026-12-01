import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { profileTraceDrift, traceProfileViews } from "./bench_trace_profile.mjs";
import { writeArtifact } from "./cli_tools.mjs";

const actor = (id, x = 0, speed = 0, heading = 0) => ({ id, x, y: 0, heading, speed });
const step = (overrides = {}) => ({
  ego: { x: 0, y: 0, heading: 0, speed: 0 },
  traffic: [],
  decision: null,
  ...overrides,
});
const decision = (choice = "lane") => ({ count: 1, motion: "drive", choice });
const trace = (steps) => ({
  version: 1,
  inputs: { scenario: { id: "s1-1" }, settings: { seed: 1 }, map_sha: "test-map" },
  result: { pass: true, arrived: true, time_s: 1 },
  steps,
});
const baseline = trace([
  step({ traffic: [actor(7), actor("7")] }),
  step({ ego: { x: 1, y: 0, heading: 0, speed: 1 }, traffic: [actor(7), actor(8)], decision: decision() }),
  step({ ego: { x: 1, y: 0, heading: Math.PI, speed: 0.1 }, traffic: [actor(8)], decision: decision() }),
  step({ ego: { x: 1, y: 0, heading: Math.PI / 2, speed: -2 }, decision: decision() }),
  step({ decision: decision() }),
  step(),
]);
const current = trace([
  step({ traffic: [actor("7", 0, 6), actor(7, 3)] }),
  step({
    ego: { x: 4, y: -4, heading: 2 * Math.PI, speed: 2 },
    traffic: [actor(7, 4, 1), actor(9)],
    decision: decision(),
  }),
  step({
    ego: { x: 2, y: 0, heading: -Math.PI + 0.02, speed: 0.1 },
    traffic: [actor("8", 9)],
    decision: decision("brake"),
  }),
  step({ ego: { x: 3, y: 0, heading: Math.PI / 2, speed: -1 }, decision: decision("brake") }),
  step({ decision: decision("brake") }),
]);
const catalog = traceProfileViews();
assert.equal(catalog.length, 250);
assert.equal(new Set(catalog.map(({ id }) => id)).size, 250);
assert.equal(catalog.filter(({ window }) => window === "baseline-moving").length, 50);
assert.equal(catalog.filter(({ signal }) => signal === "traffic-speed").length, 25);
assert.equal(catalog.filter(({ measure }) => measure === "longest").length, 50);

const report = profileTraceDrift(baseline, current, {}, { position: 1, heading: 0.01, speed: 1 });
const lookup = new Map(report.views.map(({ id, value, threshold }) => [id, { value, threshold }]));
const read = (id) => lookup.get(id).value;
assert.deepEqual(
  [...lookup.keys()],
  catalog.map(({ id }) => id),
);
assert.deepEqual(report.windowTicks, {
  all: 5,
  "before-decision": 2,
  "from-decision": 3,
  "baseline-moving": 2,
  "baseline-stopped": 3,
});
assert.equal(report.sharedTicks, 5);
assert.deepEqual(report.sourceComparison, { status: "unknown", baseline: null, current: null });
assert.equal(report.baselineOnlyTicks, 1);
assert.equal(report.currentOnlyTicks, 0);
assert.deepEqual(report.firstDecisionDifference, { tick: 2, path: "decision.choice", left: "lane", right: "brake" });
assert.deepEqual(read("all/ego-position/peak"), { value: 5, tick: 1 });
assert.deepEqual(read("all/ego-longitudinal/peak"), { value: 3, tick: 1 });
assert.deepEqual(read("from-decision/ego-lateral/peak"), { value: 2, tick: 3 });
assert.equal(read("before-decision/ego-heading/peak").value, 0);
assert.ok(Math.abs(read("from-decision/ego-heading/peak").value - 0.02) < 1e-12);
assert.equal(read("from-decision/ego-heading/onset"), 2);
assert.equal(read("baseline-moving/ego-position/exceeded"), 2);
assert.deepEqual(read("baseline-moving/ego-position/longest"), { fromTick: 1, toTick: 1, ticks: 1 });
assert.equal(read("all/ego-speed/exceeded"), 0);
assert.equal(read("all/traffic-position/observed"), 2);
assert.equal(read("from-decision/traffic-position/observed"), 0);
assert.equal(read("from-decision/traffic-position/peak"), null);
assert.equal(read("all/traffic-position/onset"), 0);
assert.deepEqual(read("all/traffic-position/longest"), { fromTick: 0, toTick: 1, ticks: 2 });
assert.deepEqual(read("all/traffic-position/peak"), { value: 4, tick: 1, actor: 7 });
assert.deepEqual(read("all/traffic-speed/peak"), { value: 6, tick: 0, actor: "7" });
assert.equal(read("all/traffic-missing/exceeded"), 2);
assert.equal(read("all/traffic-new/exceeded"), 2);
assert.equal(lookup.get("all/traffic-new/exceeded").threshold, 0);

const trafficOnly = profileTraceDrift(baseline, current, {
  windows: ["from-decision"],
  signals: ["traffic-position"],
  measures: ["exceeded"],
});
assert.equal(trafficOnly.windowTicks["from-decision"], 3);
assert.equal(trafficOnly.views[0].observedTicks, 0);
assert.equal(trafficOnly.views[0].value, 0);

const cleanSource = { source_commit: "a".repeat(40), source_dirty: false };
const metadataStatus = (left, right) =>
  profileTraceDrift({ ...baseline, source: left }, { ...current, source: right }).sourceComparison.status;
assert.equal(metadataStatus(cleanSource, cleanSource), "matched");
assert.equal(metadataStatus(cleanSource, { ...cleanSource, source_commit: "b".repeat(40) }), "different");
assert.equal(metadataStatus(cleanSource, { ...cleanSource, source_dirty: true }), "unknown");
assert.equal(metadataStatus(cleanSource, undefined), "unknown");

const same = profileTraceDrift(baseline, baseline, { signals: ["ego-position"], measures: ["exceeded"] });
assert.equal(same.firstDecisionDifference, null);
assert.equal(same.windowTicks["before-decision"], 6);
assert.equal(same.windowTicks["from-decision"], 0);
assert.ok(same.views.every(({ value }) => value === 0));
const bad = structuredClone(current);
bad.inputs.map_sha = "other-map";
assert.throws(() => profileTraceDrift(baseline, bad), /inputs differ at map_sha/);
bad.inputs.scenario.id = "s101-1";
assert.throws(() => profileTraceDrift(baseline, bad), /Held-out traces/);
bad.inputs = baseline.inputs;
delete bad.steps[0].ego.heading;
assert.throws(() => profileTraceDrift(baseline, bad), /ego pose/);
assert.throws(() => profileTraceDrift(baseline, current, {}, { position: -1 }), /finite nonnegative/);
assert.throws(() => traceProfileViews({ signals: ["extra"] }), /Unknown --signal/);

const directory = mkdtempSync(join(tmpdir(), "jev-trace-profile-"));
const cli = (...args) =>
  spawnSync(
    process.execPath,
    ["--experimental-default-type=module", fileURLToPath(new URL("bench_trace_profile.mjs", import.meta.url)), ...args],
    {
      encoding: "utf8",
    },
  );
try {
  const left = join(directory, "left.json");
  const right = join(directory, "right.json.gz");
  writeArtifact(left, JSON.stringify(baseline));
  writeArtifact(right, JSON.stringify(current), { gzip: true });
  const result = cli(
    "--baseline",
    left,
    "--current",
    right,
    "--signal",
    "ego-position",
    "--window",
    "all",
    "--measure",
    "peak",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(result.stdout).views.map(({ id, value }) => [id, value]),
    [["all/ego-position/peak", { value: 5, tick: 1 }]],
  );
  const listing = cli("--list", "--signal", "traffic-new,traffic-missing", "--window", "all");
  assert.equal(listing.status, 0, listing.stderr);
  assert.equal(JSON.parse(listing.stdout).views.length, 10);
  assert.equal(cli("--baseline", left, "--current", right, "--output", left).status, 2);
  assert.equal(cli("--list", "--moving-speed", "1").status, 2);
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log("Benchmark trace profiles cover 250 drift views with separate comparison denominators.");
