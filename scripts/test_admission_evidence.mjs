import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EVALUATION_SCHEMA } from "../static/js/lab/history.js";

const dir = mkdtempSync(join(tmpdir(), "jev-admission-evidence-"));
const script = fileURLToPath(new URL("./admission_evidence.mjs", import.meta.url));
const save = (file, value) => {
  writeFileSync(join(dir, file), JSON.stringify(value));
  return file;
};
const run = (details = {}, status = 0) => {
  const plan = save("plan.json", { format: "jev-admission-evidence/1", drive: "new-drive", ...details });
  const result = spawnSync(
    process.execPath,
    ["--experimental-default-type=module", script, "--plan", join(dir, plan), "--check"],
    {
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  if (result.error) throw result.error;
  assert.equal(result.status, status, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
};

try {
  const before = "a".repeat(40);
  const after = "b".repeat(40);
  const runtime = "node v22.23.5";
  const recorded = (commit) => ({ source_commit: commit, source_dirty: false, engine_version: "12.4" });
  const old = { id: "old-drive", kind: "challenge", config: { map: "kitsilano", seed: 1, version: 1 } };
  const candidate = {
    id: "new-drive",
    kind: "challenge",
    config: { map: "kitsilano", seed: 2, version: 1 },
    features: [{ option: "geese", value: true, audit_metric: "wildlife_conflicts" }],
    issues: [],
  };
  const capture = (commit, scenarios, scope = "roster") => ({
    format: "jev-scenario-readiness/1",
    scope,
    source_commit: commit,
    source_dirty: false,
    scenarios,
  });
  const before_setup = save("before-setup.json", capture(before, [old]));
  const after_setup = save("after-setup.json", capture(after, [old, candidate]));
  const bench = (commit, features) => {
    const config = {
      features,
      brain: "rules",
      mode: "lockstep",
      count: 2,
      seed: 1,
      map: "kitsilano",
      weather: "dry",
      engine: runtime,
    };
    const ids = ["s1-1", "s1-2"];
    return {
      config,
      manifest: {
        ...recorded(commit),
        suite: { kind: "bench", config, ids, generated_ids: ids, route_sha: "0123456789abcdef" },
      },
      results: ids.map((id) => ({ id, pass: true, failures: [], time_s: 22, wall_ms: 50 })),
    };
  };
  const beforeBare = bench(before, "bare");
  const afterBare = bench(after, "bare");
  afterBare.results[0].wall_ms = 92;
  const bare = [{ before: save("before-bare.json", beforeBare), after: save("after-bare.json", afterBare) }];
  const arena = (commit, rows) => ({
    manifest: recorded(commit),
    summary: { brain: "rules", engine: runtime, set: "all", drives: rows.length, passed: rows.length },
    results: rows.map(({ id, config }) => ({ challenge: id, ...config, pass: true, failures: [], time_s: 32 })),
  });
  const before_arena = save("before-arena.json", arena(before, [old]));
  const after_arena = save("after-arena.json", arena(after, [old, candidate]));
  const cityReport = bench(after, "city");
  cityReport.results[0].wildlife_conflicts = 0;
  const city = [save("city.json", cityReport)];
  const snapshot = "saved-model-case.json";
  copyFileSync(
    fileURLToPath(new URL("../static/tests/fixtures/jev/mid_block_at.json", import.meta.url)),
    join(dir, snapshot),
  );
  const snapshot_sha256 = hash("sha256", readFileSync(join(dir, snapshot)));
  const liveLog = (tokens, pass = true) => {
    const file = "saved-live.log";
    writeFileSync(
      join(dir, file),
      `${snapshot}  ${pass ? "PASS" : "FAIL"}  100 ms  ${tokens} tok  $0.000120\n1 snapshot(s), ${pass ? 0 : 1} failure(s), total cost $0.00012, model jev-fixture\n`,
    );
    return file;
  };
  const model = { snapshot, snapshot_sha256, live_log: liveLog(2850) };
  const history = {
    schema: EVALUATION_SCHEMA,
    challenge_version: 2,
    created_at: "2026-10-03T12:00:00Z",
    status: "complete",
    results: [old, candidate].flatMap(({ id, config }) =>
      ["rules", "cautious"].map((brain) => ({
        challenge: id,
        ...config,
        brain,
        pack: 6,
        weather: "dry",
        time: "afternoon",
        car: "compact",
        mode: "lockstep",
        engine_version: "drive-lab-2",
        limit_s: 180,
        arrived: true,
        stopped: false,
        pass: true,
        failures: [],
        time_s: 32,
        collisions: 0,
        red_lights: 0,
        stop_signs: 0,
        failed_to_yield: 0,
        off_road_s: 0,
        hard_brakes: 1,
        latency_p50_ms: 0,
        cost_usd: 0,
        decisions_trace: [
          {
            id: 1,
            at_s: 0,
            source: "rules",
            motion: "drive",
            chosen_id: null,
            flags: [],
            error: null,
            context_recorded: false,
            state: null,
            candidates: null,
          },
        ],
        report: { model_version: 1, status: "arrived", score: 95, qualified: true, incidents: [] },
      })),
    ),
  };
  const storage = save("history.json", history);
  const evidence = {
    before_setup,
    after_setup,
    bare,
    arena: [{ before: before_arena, after: after_arena }],
    city,
    model,
    storage,
  };
  const complete = run(evidence);
  assert.equal(complete.bare[0].comparison.counts.same, 2);
  assert.equal(complete.arena[0].comparison.counts.same, 1);
  assert.equal(complete.arena[0].required_existing_drives, 1);
  assert.equal(complete.city[0].passed, 2);
  assert.equal(complete.city[0].options[0].measured_routes, 1);
  assert.equal(complete.model.live.input_tokens, 2850);
  assert.ok(complete.model.questions[0].chars > 0);
  assert.equal(complete.storage.measured_entries, 2);
  assert.equal(complete.storage.exported_entries, 1);
  assert.deepEqual(complete.storage.attempts, [4, 4]);
  assert.ok(complete.storage.bytes > 0);
  assert.deepEqual(complete.manual_review, [
    "lesson novelty",
    "feature interface and core-file diff",
    "live evidence provenance and authorization",
  ]);

  const partial = run({}, 1);
  assert.equal(partial.city[0].status, "missing");
  assert.equal(partial.model.status, "missing");
  assert.equal(partial.storage.status, "missing");
  assert.equal(partial.setup.status, "unconfirmed");
  const badArena = save("partial-arena.json", arena(after, [candidate]));
  const bad = run({ ...evidence, arena: [{ before: before_arena, after: badArena }] }, 1);
  assert.match(bad.arena[0].issues[0], /Existing drives missing .*old-drive/);
  const changedBare = structuredClone(afterBare);
  changedBare.results[1].time_s++;
  const changed = run(
    { ...evidence, bare: [{ before: bare[0].before, after: save("changed-bare.json", changedBare) }] },
    1,
  );
  assert.equal(changed.bare[0].comparison.counts.changed, 1);
  assert.match(changed.bare[0].comparison.changes[0].differences[0], /time_s/);
  const excludes = bench(after, "city");
  excludes.config.without = ["geese"];
  const failed = bench(after, "city");
  failed.results[0].pass = false;
  failed.results[0].failures = ["red light"];
  const mixed = run({ ...evidence, city: [save("excludes.json", excludes), save("fails.json", failed)] }, 1);
  assert.match(mixed.city[0].issues[0], /excludes.*geese/);
  assert.deepEqual(mixed.city[1].failed, [{ id: "s1-1", failures: ["red light"] }]);
  const schools = save(
    "schools-setup.json",
    capture(after, [
      old,
      {
        ...candidate,
        features: [{ option: "schoolBuses", value: 1, audit_metric: null }],
      },
    ]),
  );
  const atNight = bench(after, "city");
  atNight.config.hour = 20;
  const schoolHours = run({ ...evidence, after_setup: schools, city: [...city, save("city-night.json", atNight)] }, 1);
  assert.ok(schoolHours.city[0].options[0].effective > 0);
  assert.equal(schoolHours.city[0].options[0].excluded, false);
  assert.equal(schoolHours.city[1].options[0].effective, 0);
  assert.match(schoolHours.city[1].issues[0], /excludes.*schoolBuses/);
  const contradiction = bench(after, "city");
  contradiction.results[0].failures = ["collision"];
  const inconsistent = run({ ...evidence, city: [save("contradiction.json", contradiction)] }, 1);
  assert.equal(inconsistent.city[0].status, "invalid");
  assert.match(inconsistent.city[0].error, /s1-1 has an inconsistent verdict/);
  const withoutRuntime = [structuredClone(beforeBare), structuredClone(afterBare)];
  for (const report of withoutRuntime) delete report.manifest.engine_version;
  const incompleteRuntime = run(
    {
      ...evidence,
      bare: [{ before: save("bare-old.json", withoutRuntime[0]), after: save("bare-new.json", withoutRuntime[1]) }],
    },
    1,
  );
  assert.equal(incompleteRuntime.bare[0].status, "unconfirmed");
  assert.match(incompleteRuntime.bare[0].pending[0], /exact runtime is missing/);
  const heldout = bench(after, "city");
  heldout.config.seed = 101;
  heldout.results[0].id = "s101-1";
  const refused = run({ ...evidence, city: [save("heldout.json", heldout)] }, 1);
  assert.match(refused.city[0].error, /outside scenario admission scope/);
  assert.doesNotMatch(JSON.stringify(refused.city), /s101-1/);

  const over = run({ ...evidence, model: { ...model, live_log: liveLog(5500) } }, 1);
  assert.match(over.model.issues[0], /input-token ceiling/);
  const unbound = run({ ...evidence, model: { snapshot, live_log: liveLog(2800) } }, 1);
  assert.equal(unbound.model.status, "unconfirmed");
  assert.match(unbound.model.pending[0], /SHA-256/);
  const failedLive = run(
    { ...evidence, model: { ...model, live_log: liveLog(2800, false), snapshot_sha256: "c".repeat(64) } },
    1,
  );
  assert.equal(failedLive.model.live.verdict, "FAIL");
  assert.match(failedLive.model.issues.join(" "), /expected answer.*checksum differs/);
  const large = structuredClone(history);
  large.results[0].extra = "x".repeat(2_500_000);
  const largeHistory = run(
    { ...evidence, model: { ...model, live_log: liveLog(2800) }, storage: save("large.json", large) },
    1,
  );
  assert.match(largeHistory.storage.issues[0], /fallback history dropped an entry/);
  const withoutTrace = structuredClone(history);
  delete withoutTrace.results[0].decisions_trace;
  const sparse = run({ after_setup, storage: save("sparse.json", withoutTrace) }, 1);
  assert.match(sparse.storage.issues[0], /missing matching authored attempts.*old-drive/);
  const wrongRevision = run({ after_setup, city: [save("old-city.json", bench(before, "city"))] }, 1);
  assert.match(wrongRevision.city[0].issues[0], /revision differs/);
  const sameRevision = run(
    { before_setup, after_setup: save("same-setup.json", capture(before, [old, candidate])) },
    1,
  );
  assert.match(sameRevision.setup.issues[0], /same clean revision/);

  const archivedCity = fileURLToPath(new URL("../data/runs/20261201-144628-rules.json", import.meta.url));
  const archive = run({ city: [archivedCity] }, 1);
  assert.equal(archive.city[0].status, "unconfirmed");
  assert.equal(archive.city[0].passed, 2);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(
  "Saved scenario evidence checks parity, city coverage, model budgets and Arena history without running a drive.",
);
