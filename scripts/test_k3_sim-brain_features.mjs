// Node 22: node --experimental-default-type=module scripts/test_k3_sim-brain_features.mjs [--write|--print]
// What the registered features do in a drive and where they take part (static/js/sim/feature-activity.js,
// static/js/sim/feature-stages.js), the step's order (stepPlan in static/js/sim/step.js) and the scaffold
// for a new feature (static/js/sim/feature-scaffold.js): on a city drive and a bare one, on crafted
// options, and the generated stage table in docs/feature-interface.md (`--write` rewrites it, `--print`
// prints it).
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import assert from "./safe_assert.mjs";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const a = await import("../static/js/sim/feature-activity.js");
const s = await import("../static/js/sim/feature-stages.js");
const { featureScaffold, scaffoldProblem } = await import("../static/js/sim/feature-scaffold.js");
const { stepPlan } = await import("../static/js/sim/step.js");
const { FEATURES, SLOTS, recordProblem, registryProblem } = await import("../static/js/sim/features/index.js");
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { StepProfiler } = await import("../static/js/sim/step-profile.js");

if (process.argv.includes("--print")) {
  console.log(s.stageTableMarkdown());
  process.exit(0);
}

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

const city = drive(),
  twin = drive(),
  bare = drive({ city: false });
const watch = new a.FeatureWatch(city.world);
await run(city, 20, () => watch.note());
await run(twin, 20);
await run(bare, 10);

await test("featureActivity has one row per registered feature, on in a city drive and off in a bare one", () => {
  const rows = a.featureActivity(city.world, city.fleet);
  assert.deepEqual(
    rows.map((row) => row.key),
    FEATURES.map((f) => f.key),
  );
  const on = rows.filter((row) => row.on).length;
  assert.ok(on >= 25, `${on} features on in the city drive`);
  for (const row of rows) {
    assert.equal(typeof row.on, "boolean");
    if (row.seen !== null) assert.equal(row.seen, city.world[FEATURES.find((f) => f.key === row.key).seen]);
    if (row.metric) assert.equal(row.count, city.world.violations[row.metric] ?? null);
  }
  const off = a.featureActivity(bare.world, bare.fleet);
  assert.equal(
    off.filter((row) => row.on).length,
    0,
    JSON.stringify(off.filter((row) => row.on).map((row) => row.key)),
  );
  assert.throws(() => a.featureActivity({}), /requires a World/);
  console.log(`  on in the city drive: ${on} of ${rows.length}`);
});

await test("activeFeatures splits the keys into on, off and met, and reading them changes nothing", () => {
  const active = a.activeFeatures(city.world, city.fleet);
  assert.equal(active.on.length + active.off.length, FEATURES.length);
  assert.ok(active.seen.every((key) => FEATURES.some((f) => f.key === key && f.seen)));
  assert.equal(a.activeFeatures(bare.world, bare.fleet).on.length, 0);
  assert.equal(state(city), state(twin));
});

await test("offFeatureResidue finds nothing left behind by features that are off", () => {
  assert.deepEqual(a.offFeatureResidue(bare.world, bare.fleet), []);
  assert.deepEqual(a.offFeatureResidue(city.world, city.fleet), []);
  // (a feature that is off yet set its seen flag and counted is reported)
  const f = FEATURES.find((x) => x.seen && x.metric && !x.buildFleet);
  bare.world[f.seen] = true;
  bare.world.violations[f.metric.name] = 2;
  const residue = a.offFeatureResidue(bare.world, bare.fleet);
  assert.equal(residue.length, 1);
  assert.equal(residue[0].key, f.key);
  assert.deepEqual(residue[0].traces, ["seen flag set", `${f.metric.name} is 2`]);
  bare.world[f.seen] = false;
  bare.world.violations[f.metric.name] = 0;
});

await test("metricGates says which feature metrics a result would report, and flags a hidden count", () => {
  const gates = a.metricGates(city.world);
  assert.equal(gates.length, FEATURES.filter((f) => f.metric).length);
  assert.equal(gates.filter((g) => g.hidden).length, 0, JSON.stringify(gates.filter((g) => g.hidden)));
  for (const g of gates) assert.equal(typeof g.reported, "boolean");
  const shut = a.metricGates(bare.world).find((g) => g.gate !== "option");
  assert.equal(shut.reported, false);
  bare.world.violations[shut.metric] = 1;
  assert.equal(a.metricGates(bare.world).find((g) => g.metric === shut.metric).hidden, true);
  bare.world.violations[shut.metric] = 0;
});

await test("activityDifference names the features two drives differ in", () => {
  const cityRows = a.featureActivity(city.world, city.fleet);
  assert.deepEqual(a.activityDifference(cityRows, a.featureActivity(twin.world, twin.fleet)), []);
  const diff = a.activityDifference(cityRows, a.featureActivity(bare.world, bare.fleet));
  assert.ok(diff.length >= 25);
  assert.ok(diff.every((x) => ["on", "seen"].includes(x.field)));
  assert.ok(diff.some((x) => x.field === "on" && x.first === true && x.second === false));
  assert.throws(() => a.activityDifference(cityRows, null), /two featureActivity results/);
});

await test("FeatureWatch records when each feature first met the car", () => {
  const report = watch.report();
  const seen = a.activeFeatures(city.world, city.fleet).seen;
  assert.deepEqual(
    report
      .filter((x) => x.seenAtS !== null)
      .map((x) => x.key)
      .sort(),
    [...seen].sort(),
  );
  for (const row of report) {
    const at = row.seenAtS ?? row.countedAtS;
    assert.ok(at > 0 && at <= city.world.t);
  }
  for (let i = 1; i < report.length; i++)
    assert.ok((report[i - 1].seenAtS ?? report[i - 1].countedAtS) <= (report[i].seenAtS ?? report[i].countedAtS));
  console.log(
    `  met in 20 s: ${report.map((x) => `${x.key} at ${(x.seenAtS ?? x.countedAtS).toFixed(1)} s`).join(", ") || "none"}`,
  );
});

await test("worldOptionIssues and fleetOptionIssues find the options a World or fleet would silently ignore", () => {
  const free = freeDriveOptions();
  assert.deepEqual(a.worldOptionIssues({ seed: 1, weather: "dry", ...free.world }), []);
  assert.deepEqual(a.fleetOptionIssues({ count: 16, seed: 1, ...free.fleet }), []);
  assert.deepEqual(a.worldOptionIssues(undefined), []);
  const potholes = FEATURES.find((f) => f.key === "potholes");
  assert.ok(potholes && !potholes.buildFleet);
  const [typo] = a.worldOptionIssues({ potholse: true });
  assert.equal(typo.option, "potholse");
  assert.equal(typo.suggestion, "potholes");
  assert.equal(typo.message, 'The World ignores "potholse": did you mean "potholes"?');
  const fleetOnly = FEATURES.find((f) => f.buildFleet && !f.worldOption);
  const [misplaced] = a.worldOptionIssues({ [fleetOnly.key]: true });
  assert.equal(misplaced.belongs_to, "the fleet");
  assert.equal(misplaced.message, `The World ignores "${fleetOnly.key}": it is an option of the fleet.`);
  assert.equal(a.fleetOptionIssues({ potholes: true })[0].belongs_to, "the World");
  assert.equal(a.fleetOptionIssues({ zzzzzzzzzz: 1 })[0].suggestion, null);
  assert.throws(() => a.worldOptionIssues("dry"), /options must be an object/);
  assert.ok(a.worldOptionNames().includes("stepOuts") && a.fleetOptionNames().includes("count"));
});

await test("worldOptionIssues reports a weather the World would drive dry", () => {
  for (const weather of ["dry", "rain", "fog", "snow", " Snow "])
    assert.deepEqual(a.worldOptionIssues({ weather }), []);
  const [issue] = a.worldOptionIssues({ weather: "fogg" });
  assert.equal(issue.option, "weather");
  assert.equal(issue.suggestion, "fog");
  assert.equal(issue.message, 'The World drives "fogg" as dry weather: did you mean "fog"?');
  assert.match(a.worldOptionIssues({ weather: 3 })[0].message, /weathers are dry, rain, fog, snow\./);
});

await test("stepPlan lists a step's stages and feature hooks in the order they run", async () => {
  const plan = stepPlan();
  const core = plan.filter((x) => x.feature === null).map((x) => x.stage);
  assert.deepEqual(core, ["challenge", "driver", "parked", "traffic", "crowd", "audit"]);
  const hooks = plan.filter((x) => x.feature !== null);
  const declared = FEATURES.reduce(
    (n, f) =>
      n +
      [f.stepBeforeTraffic, f.stepAfterTraffic]
        .filter((h) => h !== undefined)
        .reduce((k, h) => k + (Array.isArray(h) ? h.length : 1), 0),
    0,
  );
  assert.equal(hooks.length, declared);
  assert.ok(hooks.every((x) => FEATURES.some((f) => f.key === x.feature)));
  const order = [
    "first",
    "challenge",
    "driver",
    "parked",
    "afterParked",
    "afterMerge",
    "afterOutages",
    "stepOuts",
    "beforeTraffic",
    "traffic",
    "afterTraffic",
    "crowd",
    "audit",
  ];
  for (let i = 1; i < plan.length; i++) assert.ok(order.indexOf(plan[i].stage) >= order.indexOf(plan[i - 1].stage));
  // (the profiler names the same stages: a profiled drive's stages are all in the plan, the driver's by its name)
  const profiler = new StepProfiler();
  const profiled = drive();
  await run(profiled, 2, null, { profiler });
  const stages = new Set(plan.map((x) => x.stage));
  for (const row of profiler.report().stages) assert.ok(stages.has(row.stage) || row.stage === "autopilot", row.stage);
  console.log(`  ${plan.length} entries, ${hooks.length} feature hooks`);
});

await test("featureStages files every hook and field of a record under a stage", () => {
  assert.deepEqual(s.unfiledHooks(), []);
  for (const name of Object.keys(SLOTS)) assert.ok(s.FEATURE_STAGES.includes(s.stageOfHook(name)));
  assert.equal(s.stageOfHook("sense"), "sensing");
  assert.equal(s.stageOfHook("trafficYield"), "traffic");
  assert.equal(s.stageOfHook("aHookNobodyHas"), "other");
  const potholes = s.featureStages("potholes");
  assert.ok(potholes.sensing >= 3 && potholes.audit >= 2 && potholes.display >= 1, JSON.stringify(potholes));
  assert.equal(potholes.other, undefined);
  assert.throws(() => s.featureStages("nope"), /No registered feature has the key "nope"/);
  assert.throws(() => s.stageOfHook(""), /hook's name/);
});

await test("featureStageMatrix and featuresAtStage say who takes part where", () => {
  const matrix = s.featureStageMatrix();
  assert.equal(matrix.length, FEATURES.length);
  for (const row of matrix) {
    assert.deepEqual(Object.keys(row), ["key", ...s.FEATURE_STAGES]);
    assert.equal(row.other, 0, `${row.key} has a hook filed under "other"`);
    assert.ok(
      s.FEATURE_STAGES.some((stage) => row[stage] > 0),
      row.key,
    );
  }
  const audit = s.featuresAtStage("audit");
  assert.ok(audit.length >= 25);
  for (let i = 1; i < audit.length; i++) assert.ok(audit[i - 1].hooks >= audit[i].hooks);
  assert.ok(s.featuresAtStage("step").length >= 5);
  assert.throws(() => s.featuresAtStage("physics"), /No stage "physics"; stages: step, sensing/);
});

await test("the stage table in docs/feature-interface.md is the one the records give", () => {
  const path = new URL("../docs/feature-interface.md", import.meta.url);
  const page = fs.readFileSync(path, "utf8");
  const table = s.stageTableMarkdown();
  const start = page.indexOf(s.STAGE_TABLE_START),
    end = page.indexOf(s.STAGE_TABLE_END);
  assert.ok(start >= 0 && end > start, "the page has the stage-table markers");
  const current = page.slice(start + s.STAGE_TABLE_START.length, end).trim();
  if (process.argv.includes("--write")) {
    fs.writeFileSync(path, `${page.slice(0, start + s.STAGE_TABLE_START.length)}\n${table}\n${page.slice(end)}`);
    console.log("  wrote the stage table");
  } else assert.equal(current, table, "the stage table is out of date: rerun this script with --write");
  assert.equal(table.split("\n").length, FEATURES.length + 2);
});

await test("featureScaffold writes a record that loads and passes the registry's rules", async () => {
  const spec = {
    key: "fallenBranches",
    title: "Fallen branches",
    metric: "branch_hits",
    failure: "drove over a fallen branch",
  };
  assert.equal(scaffoldProblem(spec), null);
  const scaffold = featureScaffold(spec);
  const [path] = Object.keys(scaffold.files);
  assert.equal(path, "static/js/sim/features/fallen-branches.js");
  assert.equal(scaffold.flag, "fallenbranches");
  assert.equal(scaffold.registration, 'import fallenBranches from "./fallen-branches.js";');
  assert.equal(scaffold.checklist.length, 8);
  assert.ok(scaffold.checklist[4].includes("scripts/test_fallen_branches.mjs"));
  // (the generated source is a module whose default export is a valid record, alone and beside the others)
  const loaded = await import(`data:text/javascript,${encodeURIComponent(scaffold.files[path])}`);
  const record = loaded.default;
  assert.equal(record.key, "fallenBranches");
  assert.equal(recordProblem(record), null);
  assert.equal(registryProblem([...FEATURES, record]), null);
  const built = record.build(null, { enabled: true });
  assert.equal(built.enabled, true);
  assert.equal(record.build(null, { enabled: undefined }).enabled, false);
  assert.equal(record.metric.name, "branch_hits");
});

await test("featureScaffold refuses names that cannot make a feature", () => {
  assert.equal(scaffoldProblem({ key: "x" }), "a scaffold needs a title");
  assert.match(
    scaffoldProblem({ key: "Fallen-Branches", title: "t", metric: "m", failure: "f" }),
    /camelCase option name/,
  );
  // (an option a registered feature already has, and a metric one already reports)
  assert.match(
    scaffoldProblem({ key: "potholes", title: "Potholes again", metric: "new_hits", failure: "new failure" }),
    /already belongs to potholes/,
  );
  assert.match(
    scaffoldProblem({ key: "sinkholes", title: "Sinkholes", metric: "pothole_hits", failure: "fell in a sinkhole" }),
    /metric "pothole_hits" already belongs to potholes/,
  );
  assert.throws(
    () => featureScaffold({ key: "potholes", title: "t", metric: "m", failure: "f" }),
    /^Error: featureScaffold: /,
  );
  assert.equal(scaffoldProblem(null), "a scaffold takes { key, title, metric, failure }");
});

console.log(`${checks} checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
