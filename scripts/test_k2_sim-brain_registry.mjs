// Node 22: node --experimental-default-type=module scripts/test_k2_sim-brain_registry.mjs [--write]
// The feature-registry tooling (static/js/sim/registry-report.js): the slot table, idle and shared slots,
// one record's hooks and card, lookups by any name a feature owns, metric and wording owners, the
// self-audit, the fingerprint, the generated hook table in docs/feature-interface.md (`--write` rewrites
// it), and the registry's clearer errors for a misspelt hook, slot, notice slot or build position.
import assert from "node:assert/strict";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
// (the core modules first, so every hook list the core runs has been asked for)
await import("../static/js/sim/world.js");
await import("../static/js/sim/npc.js");
await import("../static/js/sim/step.js");
await import("../static/js/brain/brain.js");
await import("../static/js/agents/cautious.js");
await import("../static/js/bench/metrics.js");
await import("../static/js/lab/examiner.js");
await import("../static/js/lab/trace.js");
const R = await import("../static/js/sim/registry-report.js");
const { FEATURES, SLOTS, hooks, hookOwners, recordsAt, announceFeatureNotices, buildFeatures } = await import(
  "../static/js/sim/features/index.js"
);
const { FLAG_TEXT, CORE_FLAG_TEXT } = await import("../static/js/brain/tracks.js");

let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};

test("the slot table lists every declared slot, with the features there in run order", () => {
  const table = R.slotTable();
  assert.deepEqual(
    table.map((row) => row.name),
    Object.keys(SLOTS),
  );
  for (const row of table) {
    assert.deepEqual(
      row.slots.map((s) => s.slot),
      [...SLOTS[row.name]],
    );
    if (row.data) continue;
    for (const { slot, features } of row.slots)
      assert.deepEqual(features, hookOwners(row.name, slot), `${row.name}@${slot}`);
  }
  const metric = table.find((row) => row.name === "metric");
  assert.equal(metric.data, true);
  const owners = metric.slots.flatMap((s) => s.features);
  assert.equal(owners.length, FEATURES.filter((f) => f.metric).length);
});

test("idle slots are those no record uses, and shared slots those two or more do", () => {
  const idle = R.idleSlots();
  const shared = R.sharedSlots();
  assert.ok(shared.length > 0);
  for (const { name, slot } of idle)
    assert.deepEqual(
      R.slotTable()
        .find((r) => r.name === name)
        .slots.find((s) => s.slot === slot).features,
      [],
    );
  for (const { features } of shared) assert.ok(features.length >= 2);
  // (in registration order, the order they run)
  const order = (key) => FEATURES.findIndex((f) => f.key === key);
  for (const { features } of shared)
    assert.deepEqual(
      features,
      [...features].sort((a, b) => order(a) - order(b)),
    );
});

test("a feature's hooks and position at each slot", () => {
  const hooksOf = R.featureHooks("geese");
  assert.ok(hooksOf.some((h) => h.name === "rulesStop" && h.slot === "end"));
  for (const h of hooksOf) assert.equal(h.position, R.hookPosition(h.name, h.slot, "geese"));
  assert.equal(R.hookPosition("rulesStop", "beforeSignal", "geese"), -1);
  assert.throws(() => R.featureHooks("goose"), /no feature "goose"; registered: highBeams/);
  assert.throws(() => R.hookPosition("rulesStop", "nowhere", "geese"), /no slot "nowhere" for rulesStop/);
});

test("a feature card says what one record declares", () => {
  const card = R.featureCard("passCyclists");
  assert.equal(card.flag, "cyclistpass");
  assert.equal(
    card.position,
    FEATURES.findIndex((f) => f.key === "passCyclists"),
  );
  assert.equal(card.metric?.name, "close_passes");
  const plows = R.featureCard("plows");
  assert.equal(plows.fleet, true);
  assert.equal(plows.seen, "plowsSeen");
  const geese = R.featureCard("geese");
  assert.equal(geese.view, true);
  assert.ok(geese.hooks > 3 && geese.slots.includes("rulesStop@end"));
  assert.doesNotThrow(() => JSON.stringify(FEATURES.map((f) => R.featureCard(f.key))));
});

test("findFeature resolves a key, URL flag, World property, seen flag, metric or sound", () => {
  assert.equal(R.findFeature("geese"), "geese");
  assert.equal(R.findFeature("cyclistpass"), "passCyclists");
  assert.equal(R.findFeature("scramble"), "scrambles");
  assert.equal(R.findFeature("plowsSeen"), "plows");
  assert.equal(R.findFeature("close_passes"), "passCyclists");
  assert.equal(R.findFeature("nothing_like_it"), null);
  assert.equal(R.findFeature(""), null);
  assert.equal(R.findFeature(7), null);
});

test("metric and wording owners", () => {
  const metrics = R.metricOwners();
  assert.equal(metrics.close_passes.feature, "passCyclists");
  assert.equal(Object.keys(metrics).length, FEATURES.filter((f) => f.metric).length);
  const words = R.flagTextOwners();
  for (const [id, key] of Object.entries(words)) {
    assert.ok(Object.hasOwn(FEATURES.find((f) => f.key === key).flagText, id));
    assert.equal(FLAG_TEXT[id], FEATURES.find((f) => f.key === key).flagText[id]);
  }
  // (the core's own wording is kept apart, and FLAG_TEXT is the two together in the old order)
  assert.ok(Object.isFrozen(CORE_FLAG_TEXT));
  assert.deepEqual(Object.keys(FLAG_TEXT).slice(0, Object.keys(CORE_FLAG_TEXT).length), Object.keys(CORE_FLAG_TEXT));
});

test("free-drive flags: one per feature, the fleet's and the World's", () => {
  const flags = R.freeDriveFlags();
  assert.equal(flags.length, FEATURES.length);
  assert.equal(new Set(flags.map((f) => f.flag)).size, flags.length);
  assert.deepEqual(
    flags.find((f) => f.key === "emergency"),
    { key: "emergency", flag: "emergency", world: false, fleet: true },
  );
});

test("the registry audit is clean on the loaded core, and finds what it checks for", () => {
  const audit = R.registryAudit();
  assert.deepEqual(audit.issues, [], JSON.stringify(audit.issues));
  assert.equal(audit.features, FEATURES.length);
  // (a page that has not loaded the sensing yet has not asked for its lists: those hooks read as unrequested)
  const partial = R.registryAudit({ requested: [] });
  assert.ok(partial.issues.length > 50 && partial.issues.every((i) => i.code === "unrequested_hook"));
  assert.ok(partial.issues.some((i) => i.feature === "geese" && i.name === "rulesStop" && i.slot === "end"));
});

test("the fingerprint is a stable 16-digit hash", () => {
  const a = R.registryFingerprint();
  assert.match(a, /^[0-9a-f]{16}$/);
  assert.equal(R.registryFingerprint(), a);
});

test("docs/feature-interface.md carries the current hook table", () => {
  const path = new URL("../docs/feature-interface.md", import.meta.url);
  const page = fs.readFileSync(path, "utf8");
  const table = R.hookTableMarkdown();
  const start = page.indexOf(R.HOOK_TABLE_START),
    end = page.indexOf(R.HOOK_TABLE_END);
  assert.ok(start >= 0 && end > start, "the page has the hook-table markers");
  const current = page.slice(start, end + R.HOOK_TABLE_END.length);
  if (process.argv.includes("--write")) {
    fs.writeFileSync(path, page.replace(current, table));
    console.log("  (rewrote the hook table)");
    console.log(table);
  } else assert.equal(current, table, "the hook table is out of date: rerun this script with --write");
  for (const { name, slot } of R.sharedSlots())
    assert.ok(table.includes(`\`${name}\``) && table.includes(`\`${slot}\``));
});

test("misspelt hooks, slots, notice slots and build positions name what is there", () => {
  assert.throws(
    () => hooks("sense", "nowhere"),
    /no slot "nowhere" for sense; its slots are beforeLaneState, afterRightHook/,
  );
  assert.throws(() => hooks("sence", "end"), /no hook has that name \(did you mean sense\?\)/);
  assert.throws(() => hooks("constructor"), /no slot "end" for constructor; no hook has that name/);
  assert.throws(() => recordsAt("metric", "typo"), /no slot "typo" for metric; its slots are afterRedLights/);
  assert.throws(
    () => announceFeatureNotices("toString", {}, {}, {}, new Map(), {}),
    /no notice slot "toString"; notice slots: first, afterCrosswalk/,
  );
  assert.throws(
    () => buildFeatures({}, {}, 0, {}, "late"),
    /unknown build position "late"; positions: "early", "afterSpawn" or none/,
  );
});

console.log(`${checks} registry tooling checks passed`);
