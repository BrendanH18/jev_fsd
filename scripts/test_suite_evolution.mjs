import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { SUITES } from "./canonical_suite.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";
import { reviewArtifact } from "./suite_artifact_matrix.mjs";
import { preflightSuite, suiteTransition } from "./suite_evolution.mjs";

const write = (path, value) => writeFileSync(path, JSON.stringify(value));
const script = fileURLToPath(new URL("./suite_evolution.mjs", import.meta.url));
const run = (args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
    timeout: 10_000,
  });
const { v1, v2 } = SUITES;
const changedHash = "aaaaaaaaaaaaaaaa";

test("explains the source-only v1 to v2 transition using the frozen declarations", () => {
  const transition = suiteTransition(v1, v2);
  assert.equal(transition.classification, "source-only");
  assert.deepEqual(transition.categories, []);
  assert.notEqual(transition.defined_from.before, transition.defined_from.after);
  const output = run(["history"]);
  assert.equal(output.status, 0, output.stderr);
  assert.deepEqual(
    JSON.parse(output.stdout)
      .versions.slice(0, 2)
      .map((suite) => [
        suite.version,
        suite.arena_drives,
        suite.maps,
        suite.tuned_routes,
        suite.heldout.route_count,
        suite.weathers.length,
      ]),
    [
      ["v1", 62, 11, 12, 12, 4],
      ["v2", 62, 11, 12, 12, 4],
    ],
  );
});

test("separates input identity, roster and conditions while redacting held-out membership", () => {
  const draft = structuredClone(v2);
  draft.version = "v3";
  draft.maps.kitsilano = changedHash;
  draft.arena.drives["door-zone"].seed++;
  draft.arena.drives["new-drive"] = draft.arena.drives["goose-crossing"];
  delete draft.arena.drives["goose-crossing"];
  draft.bench.ids = [draft.bench.ids[1], draft.bench.ids[0], "test-added"];
  draft.bench.config.npcs++;
  draft.bench.weathers = ["snow", "fog", "dry"];
  draft.bench.route_sha = changedHash;
  draft.bench.heldout.seeds[0] = 987654321;
  const diff = suiteTransition(v2, draft);
  assert.deepEqual(diff.categories, ["input-identity", "roster", "conditions"]);
  assert.deepEqual(
    diff.input_identity.maps.map(({ field }) => field),
    ["kitsilano"],
  );
  assert.deepEqual(
    diff.input_identity.arena.map(({ id, fields }) => [id, fields[0].field]),
    [["door-zone", "seed"]],
  );
  assert.deepEqual(
    diff.input_identity.route_fingerprints.map(({ field }) => field),
    ["tuned"],
  );
  assert.deepEqual(diff.roster.arena, { added: ["new-drive"], removed: ["goose-crossing"] });
  assert.equal(diff.roster.tuned.reordered, true);
  assert.deepEqual(diff.roster.tuned.added, ["test-added"]);
  assert.equal(diff.roster.tuned.removed.length, 10);
  assert.deepEqual(
    diff.conditions.config.map(({ field }) => field),
    ["npcs"],
  );
  assert.deepEqual(diff.conditions.weathers, { added: [], removed: ["rain"] });
  assert.equal(diff.roster.heldout.changed, true);
  assert.deepEqual(diff.roster.heldout.before, diff.roster.heldout.after);
  assert.doesNotMatch(JSON.stringify(diff), /987654321/);
  const noChange = suiteTransition(v2, { ...v2, bench: { ...v2.bench, weathers: v2.bench.weathers.toReversed() } });
  assert.equal(noChange.classification, "no-change");
});

function benchReport({ definition = v2, label = definition.version } = {}) {
  const { bench, maps } = definition;
  const config = { ...bench.config, weather: "dry" };
  return {
    suite_version: label,
    config,
    manifest: {
      format: "jev-run-manifest/2",
      suite_version: label,
      source_commit: definition.defined_from,
      source_dirty: false,
      suite: { kind: "bench", config, ids: [...bench.ids], generated_ids: [...bench.ids], route_sha: bench.route_sha },
      maps: { [config.map]: { fingerprint: maps[config.map] } },
    },
    results: bench.ids.map((id) => ({ id, suite_version: label, pass: false })),
  };
}

const statuses = (row) => row.compatibility.map(({ status }) => status);
const aTape = (report) => ({
  format: "jev-model-recording/1",
  header: {
    suite_version: report.suite_version,
    suite_target: v2.version,
    bench: report.config,
    manifest: report.manifest,
  },
  results: Object.fromEntries(report.results.toReversed().map((row) => [row.id, row])),
});

test("matches reports and tapes across definitions without relabeling or reading verdicts", () => {
  const report = benchReport();
  const v3 = structuredClone(v2);
  v3.version = "v3";
  v3.bench.route_sha = changedHash;
  const definitions = { v1, v2, v3 };
  const review = reviewArtifact(report, definitions);
  assert.deepEqual(statuses(review), ["matches", "matches", "differs"]);
  assert.deepEqual(review.compatibility[2].fields, ["route_sha"]);
  assert.equal(review.declared, "v2");
  assert.deepEqual(review.label_issues, []);
  assert.equal(review.source_commit, v2.defined_from);
  const tape = aTape(report);
  assert.deepEqual(statuses(reviewArtifact(tape, definitions)), statuses(review));
  assert.deepEqual(reviewArtifact(tape, definitions).label_issues, []);
  const v1Report = benchReport({ definition: v1 });
  assert.deepEqual(statuses(reviewArtifact(v1Report, definitions)), statuses(review));
  assert.equal(reviewArtifact(v1Report, definitions).declared, "v1");
  report.results.reverse();
  assert.deepEqual(reviewArtifact(report, definitions).compatibility[0].fields, ["results.ids"]);
});

test("keeps unavailable evidence apart from declared mismatch and checks repeated labels", () => {
  const old = reviewArtifact({ results: [{ id: "legacy" }] }, SUITES);
  assert.equal(old.declared, "legacy");
  assert.deepEqual(statuses(old), ["unavailable", "unavailable"]);
  assert.deepEqual(old.label_issues, []);
  const legacyManifest = benchReport();
  delete legacyManifest.suite_version;
  delete legacyManifest.manifest.suite_version;
  legacyManifest.manifest.format = "jev-run-manifest/1";
  delete legacyManifest.manifest.suite.route_sha;
  for (const row of legacyManifest.results) delete row.suite_version;
  assert.deepEqual(reviewArtifact(legacyManifest, SUITES).compatibility[0], {
    version: "v1",
    status: "unavailable",
    fields: ["route_sha"],
  });
  legacyManifest.config.weather = "sandstorm";
  assert.deepEqual(reviewArtifact(legacyManifest, SUITES).compatibility[0], {
    version: "v1",
    status: "differs",
    fields: ["config.weather", "route_sha"],
  });
  const report = benchReport();
  report.suite_version = "v1";
  assert.equal(reviewArtifact(report, SUITES).label_issues.length, 2);
  const wrong = benchReport({ label: "v3" });
  wrong.manifest.suite.route_sha = changedHash;
  const v3 = { ...v2, version: "v3" };
  assert.deepEqual(reviewArtifact(wrong, { v1, v2, v3 }).label_issues, ["declared suite has no matching inputs"]);
  const partial = benchReport({ label: "custom" });
  partial.manifest.suite.only = true;
  const review = reviewArtifact(partial, SUITES);
  assert.deepEqual(review.label_issues, []);
  assert.deepEqual(review.compatibility[0].fields, ["manifest.suite.only"]);
  const tape = aTape(benchReport());
  tape.header.suite_target = "v1";
  assert.deepEqual(reviewArtifact(tape, SUITES).label_issues, ["suite_target disagrees with suite_version"]);
  delete tape.header.manifest;
  assert.ok(reviewArtifact(tape, SUITES).label_issues.includes("numbered suite needs a manifest"));
});

test("checks generated and selected membership for custom benchmark manifests", () => {
  for (const [update, field] of [
    [{ ids: ["s1-1", "s1-1"], generated_ids: ["s1-1", "s1-1"] }, "ids"],
    [{ generated_ids: [] }, "generated_ids"],
    [{ ids: [...v2.bench.ids].reverse() }, "ids"],
    [{ ids: v2.bench.ids.slice(0, 1) }, "ids"],
  ]) {
    const report = benchReport({ label: "custom" });
    Object.assign(report.manifest.suite, update);
    const review = reviewArtifact(report, SUITES);
    assert.deepEqual(review.manifest_issues, [`manifest.suite.${field}`]);
    assert.deepEqual(statuses(review), ["unavailable", "unavailable"]);
  }
  const partial = benchReport({ label: "custom" });
  Object.assign(partial.manifest.suite, { ids: v2.bench.ids.slice(0, 1), only: true });
  assert.deepEqual(reviewArtifact(partial, SUITES).manifest_issues, []);
  const tape = aTape(benchReport({ label: "custom" }));
  tape.header.manifest.suite.ids = [{ toString: null }];
  assert.deepEqual(reviewArtifact(tape, SUITES).manifest_issues, ["manifest.suite.ids"]);
});

test("matches authored Arena membership and flags a tape result stored under another drive", () => {
  const manifest = {
    format: "jev-run-manifest/2",
    suite_version: v2.version,
    suite: { kind: "arena", set: "all", drives: v2.arena.drives },
    maps: Object.fromEntries(Object.entries(v2.maps).map(([id, fingerprint]) => [id, { fingerprint }])),
  };
  const results = Object.fromEntries(
    Object.entries(v2.arena.drives).map(([id, drive]) => [id, { ...drive, challenge: id, suite_version: v2.version }]),
  );
  const arena = { format: "jev-local-recording/1", header: { manifest, suite_version: v2.version }, results };
  assert.deepEqual(statuses(reviewArtifact(arena, SUITES)), ["matches", "matches"]);
  const altered = structuredClone(arena);
  altered.results["door-zone"].seed++;
  assert.deepEqual(reviewArtifact(altered, SUITES).compatibility[0].fields, ["results.door-zone.authored"]);
  altered.results["door-zone"].challenge = "fake-drive";
  assert.deepEqual(reviewArtifact(altered, SUITES).manifest_issues, ["results.keys"]);
  arena.header.arena = { set: "all", ids: Object.keys(results).slice(1) };
  assert.deepEqual(reviewArtifact(arena, SUITES).manifest_issues, ["header.arena.ids"]);
});

test("checks held-out aggregate manifest metadata without accessing route identities or tape results", () => {
  const report = benchReport();
  const { seeds, count, route_sha } = v2.bench.heldout;
  const total = seeds.length * count;
  Object.assign(report.config, { heldout: true, seeds, seed: seeds[0], count: total });
  const hidden = new Proxy(Array(total).fill("private-route-id"), {
    get(value, property) {
      assert.equal(property, "length");
      return value.length;
    },
  });
  Object.assign(report.manifest.suite, { ids: hidden, generated_ids: hidden, route_sha });
  const tape = aTape(report);
  for (const artifact of [tape, report])
    Object.defineProperty(artifact, "results", {
      get() {
        assert.fail("held-out result access");
      },
    });
  const review = reviewArtifact(tape, SUITES);
  assert.equal(review.kind, "held-out");
  assert.equal(review.scope, "manifest-only");
  assert.deepEqual(statuses(review), ["matches", "matches"]);
  assert.deepEqual(statuses(reviewArtifact(report, SUITES)), ["matches", "matches"]);
  tape.header.manifest.suite.ids = ["private-route-id"];
  const mismatch = reviewArtifact(tape, SUITES);
  assert.deepEqual(mismatch.compatibility[0].fields, ["ids.length", "manifest.suite.generated_ids"]);
  assert.doesNotMatch(JSON.stringify(mismatch), /private-route-id/);
});

test("artifact CLI handles gzip and returns failure for genuine label drift", (context) => {
  const root = mkdtempSync(join(tmpdir(), "jev-suite-review-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const report = join(root, "report.json");
  const tape = join(root, "tape.json.gz");
  write(report, benchReport());
  writeFileSync(tape, gzipSync(JSON.stringify(aTape(benchReport()))));
  const good = run(["artifacts", "--check", report, tape]);
  assert.equal(good.status, 0, good.stderr);
  assert.deepEqual(
    JSON.parse(good.stdout).map(({ artifact }) => artifact),
    ["report", "tape"],
  );
  write(report, { ...benchReport(), suite_version: "v1" });
  const bad = run(["artifacts", "--check", report, tape]);
  assert.equal(bad.status, 1, bad.stderr);
  assert.equal(JSON.parse(bad.stdout).length, 2);
});

test("preflights drafts and detects drift between Git, definitions and the active registry", (context) => {
  const root = mkdtempSync(join(tmpdir(), "jev-suite-preflight-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const env = checkoutGitEnvironment();
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  git("init", "-q");
  git("config", "user.name", "Suite Test");
  git("config", "user.email", "test@example.com");
  const commit = (message) => {
    git("commit", "-qm", message, "--allow-empty");
    return git("rev-parse", "HEAD");
  };
  const former = { ...v1, defined_from: commit("former source") };
  const active = { ...v2, defined_from: commit("current source") };
  const directory = join(root, "data", "suites");
  mkdirSync(directory, { recursive: true });
  write(join(directory, "v1.json"), former);
  write(join(directory, "v2.json"), active);
  git("add", "data/suites");
  const base = commit("freeze published inputs");
  const options = { root, base, active, definitions: { v1: former, v2: active } };
  const next = structuredClone(active);
  Object.assign(next, { version: "v3", defined_from: commit("successor source") });
  assert.deepEqual(preflightSuite(options).issues, []);
  const valid = preflightSuite({ ...options, draft: next });
  assert.deepEqual(valid.issues, []);
  assert.equal(valid.transition.classification, "source-only");
  const sameSource = { ...next, defined_from: active.defined_from };
  assert.match(preflightSuite({ ...options, draft: sameSource }).issues[0], /Git commit descended/);

  const malformed = structuredClone(next);
  malformed.version = "v4";
  malformed.bench.ids.reverse();
  malformed.bench.heldout.seeds.push(malformed.bench.config.seed);
  malformed.maps.kitsilano = "truncated";
  assert.deepEqual(preflightSuite({ ...options, draft: malformed }).issues, [
    "Draft: version must be v3",
    "Draft: maps need map IDs and fingerprints",
    "Draft: bench.ids must list the ordered generated IDs for bench.config.seed and count",
    "Draft: bench.heldout.seeds needs distinct seeds apart from the tuned seed",
  ]);
  assert.match(
    preflightSuite({ ...options, draft: { ...next, defined_from: former.defined_from } }).issues[0],
    /Git commit descended/,
  );
  next.arena.drives["door-zone"].seed++;
  assert.deepEqual(preflightSuite({ ...options, draft: next }).issues, [
    "arena.drives.door-zone.version did not advance with the authored inputs",
  ]);
  next.arena.drives["door-zone"].version++;
  write(join(directory, "v3.json"), next);
  assert.deepEqual(preflightSuite(options).issues, [
    "Numbered files and the Node registry disagree",
    "The Node active suite must be the newest numbered definition",
    "data/suites/v3.json disagrees with the Node registry entry",
  ]);
  const installed = { ...options, active: next, definitions: { ...options.definitions, v3: next } };
  assert.deepEqual(preflightSuite(installed).issues, []);
  writeFileSync(join(directory, "v1.json"), JSON.stringify(former, null, 2));
  rmSync(join(directory, "v2.json"));
  assert.deepEqual(preflightSuite(installed).issues.slice(0, 2), [
    "data/suites/v1.json changes a published definition",
    "data/suites/v2.json is missing",
  ]);
});
