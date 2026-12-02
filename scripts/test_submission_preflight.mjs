import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-submission-preflight-"));
const fixtureRepo = join(temp, "replay checkout");
const script = fileURLToPath(new URL("./driver_submission.mjs", import.meta.url));
const gitEnv = checkoutGitEnvironment();
const git = (...args) => execFileSync("git", args, { cwd: fixtureRepo, env: gitEnv, encoding: "utf8" }).trim();
const run = (...args) => {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    env: { ...gitEnv, GIT_WORK_TREE: temp, GIT_DIR: join(temp, ".git") },
    encoding: "utf8",
    timeout: 5000,
  });
  if (result.error) throw result.error;
  return result;
};
const save = (name, data) => {
  const file = join(temp, name);
  const bytes = Buffer.from(JSON.stringify(data));
  writeFileSync(file, name.endsWith(".gz") ? gzipSync(bytes) : bytes);
  return file;
};
const parsed = (result, status = 0) => {
  assert.equal(result.status, status, result.stderr);
  return JSON.parse(result.stdout);
};
const fails = (result, diagnostic) => {
  assert.equal(result.status, 1);
  assert.match(result.stderr, diagnostic);
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

try {
  mkdirSync(join(fixtureRepo, "scripts"), { recursive: true });
  writeFileSync(
    join(fixtureRepo, "scripts", "arena_node.mjs"),
    'throw new Error("preflight must not execute the runner");\n',
  );
  git("init", "-q");
  git("add", ".");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.net",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "Create test checkout",
  );
  const source = git("rev-parse", "HEAD");
  const fingerprint = "0123456789abcdef";
  const arena = { set: "challenges", ids: ["door-zone", "right-on-red"], track: "open" };
  const manifest = {
    format: "jev-run-manifest/2",
    source_commit: source,
    source_dirty: false,
    engine: `node ${process.version}`,
    engine_version: process.versions.v8,
    driver: "test-driver",
    model: null,
    track: arena.track,
    suite_version: "custom",
    prompt_hash: fingerprint,
    cost_usd: 0,
    suite: {
      kind: "arena",
      set: arena.set,
      drives: Object.fromEntries(arena.ids.map((id) => [id, { map: "kitsilano", seed: 1, version: 1 }])),
    },
    maps: { kitsilano: { fingerprint } },
  };
  const report = {
    manifest,
    suite_version: manifest.suite_version,
    summary: {
      brain: manifest.driver,
      set: arena.set,
      engine: manifest.engine,
      track: arena.track,
      drives: 2,
      passed: 1,
      flagged_choices: 1,
      cost_usd: 0,
    },
    results: arena.ids.map((challenge, i) => ({
      challenge,
      ...manifest.suite.drives[challenge],
      suite_version: manifest.suite_version,
      track: arena.track,
      pass: i === 0,
      failures: i === 0 ? [] : ["collision"],
      time_s: i + 10,
      flagged_choices: i,
    })),
  };
  const recording = {
    format: "jev-local-recording/1",
    header: {
      driver: manifest.driver,
      engine: manifest.engine,
      manifest,
      arena,
      suite_version: manifest.suite_version,
      maps: { kitsilano: fingerprint },
      behaviors: Object.fromEntries(arena.ids.map((id) => [id, { questionDriven: false, timeoutMs: null }])),
    },
    results: Object.fromEntries(
      report.results.map((row) => [row.challenge, { ...row, mode: "lockstep", result_sha: fingerprint }]),
    ),
    drives: {
      "door-zone": { first: [{ response: { answer: null } }] },
      "right-on-red": { second: [{ timeout: true }, { response: { failure: { message: "example failure" } } }] },
    },
  };
  const bundle = { format: "jev-submission/1", report, recording };
  const bundlePath = save("portable.json.gz", bundle);
  const reportPath = save("report.json", report);
  const tapePath = save("tape.json.gz", recording);
  const parts = ["--report", reportPath, "--recording", tapePath];
  const checkHere = ["--checkout", fixtureRepo, "--check", "--json"];
  const digestValue = digest(readFileSync(bundlePath));
  const preview = parsed(run("preflight", "--bundle", bundlePath, "--expect-sha256", digestValue, ...checkHere));
  assert.equal(preview.format, "jev-submission-preflight/1");
  assert.equal(preview.ready, true);
  assert.equal(preview.current.source_commit, source);
  assert.deepEqual(preview.issues, []);
  assert.equal(preview.tape.answers, 3);
  assert.equal(preview.tape.timeouts, 1);
  assert.equal(preview.tape.driver_failures, 1);
  assert.equal(preview.suite.declared, "custom");
  assert.equal(preview.suite.eligible, "custom");
  assert.ok(preview.suite.issues.some(({ path }) => path === "set"));
  assert.equal(preview.file_sha256, digestValue);
  const separate = parsed(run("preflight", ...parts, ...checkHere));
  assert.equal(separate.ready, true);
  assert.equal(separate.file_sha256, undefined);
  assert.equal(separate.drives, 2);
  assert.equal(separate.passed, 1);

  const selected = parsed(run("inspect", "--bundle", bundlePath, "--json", "--drive", "right-on-red,door-zone"));
  assert.deepEqual(
    selected.drive_details.map(({ challenge }) => challenge),
    ["right-on-red", "door-zone"],
  );
  assert.deepEqual(selected.drive_details[0].failures, ["collision"]);
  assert.equal(selected.drive_details[0].tape.timeouts, 1);
  assert.equal(selected.drive_details[0].tape.driver_failures, 1);
  assert.equal(selected.drive_details[1].tape.responses, 1);
  assert.equal(selected.drive_details[1].tape.timeouts, 0);
  fails(run("inspect", "--bundle", bundlePath, "--drive", "missing"), /No drive "missing"/);
  fails(run("inspect", "--bundle", bundlePath, "--drive", "door-zone,door-zone"), /duplicate items/);

  const packed = join(temp, "checked.json.gz");
  assert.equal(run("pack", ...parts, "--out", packed, "--check").status, 0);
  assert.deepEqual(readArtifactJson(packed), bundle);
  const forgedReport = structuredClone(report);
  forgedReport.results[0].time_s = 999;
  const forgedReportPath = save("forged-report.json", forgedReport);
  const invalidOutput = join(temp, "must-not-exist.json");
  fails(
    run("pack", "--check", "--out", invalidOutput, "--report", forgedReportPath, "--recording", tapePath),
    /door-zone\.time_s differs/,
  );
  assert.equal(existsSync(invalidOutput), false);

  const published = save("published.json", {
    format: "jev-published-submission/1",
    submitter: "fixture",
    recording_sha256: digest(readFileSync(tapePath)),
    report,
  });
  writeFileSync(`${published}.gz`, readFileSync(tapePath));
  assert.equal(parsed(run("preflight", "--bundle", published, ...checkHere)).tape_sha256_verified, true);
  fails(run("preflight", "--bundle", bundlePath, ...parts), /either --bundle/);
  fails(run("preflight", ...parts, "--expect-sha256", digestValue), /requires --bundle/);
  fails(run("preflight", "--bundle", bundlePath, "--expect-sha256", "0".repeat(64)), /File SHA-256 mismatch/);

  const withChanges = (change) => {
    const copy = structuredClone(bundle);
    change(copy);
    return save("variant.json", copy);
  };
  fails(
    run(
      "preflight",
      "--bundle",
      withChanges(({ report }) => report.results.reverse()),
      ...checkHere,
    ),
    /drive order differs/,
  );
  const reversedOrder = readArtifactJson(
    withChanges(({ report, recording }) => {
      report.results.reverse();
      recording.header.arena.ids.reverse();
    }),
  );
  const reversedParts = [
    "--report",
    save("reversed-report.json", reversedOrder.report),
    "--recording",
    save("reversed-tape.json", reversedOrder.recording),
  ];
  fails(run("pack", "--check", "--out", invalidOutput, ...reversedParts), /drive order differs/);
  assert.equal(existsSync(invalidOutput), false);
  const merged = withChanges(({ recording }) => recording.header.arena.ids.reverse());
  assert.equal(parsed(run("preflight", "--bundle", merged, ...checkHere)).ready, true);
  const mislabeled = (version) =>
    withChanges(({ report, recording }) => {
      for (const target of [
        report,
        recording.header,
        report.manifest,
        ...report.results,
        ...Object.values(recording.results),
      ]) {
        target.suite_version = version;
      }
    });
  fails(run("preflight", "--bundle", mislabeled("v2"), ...checkHere), /cannot be classified as v2: set differs/);
  fails(run("preflight", "--bundle", mislabeled("v999"), ...checkHere), /Unknown numbered suite v999/);
  fails(
    run("preflight", "--bundle", mislabeled("legacy"), ...checkHere),
    /must declare custom or a matching numbered suite/,
  );
  const legacy = readArtifactJson(mislabeled("legacy"));
  const legacyParts = [
    "--report",
    save("legacy-report.json", legacy.report),
    "--recording",
    save("legacy-tape.json", legacy.recording),
  ];
  fails(
    run("pack", "--check", "--out", invalidOutput, ...legacyParts),
    /must declare custom or a matching numbered suite/,
  );
  assert.equal(existsSync(invalidOutput), false);
  const wrongEngine = withChanges(({ report, recording }) => {
    report.manifest.engine = "node v22.0.0";
    report.summary.engine = report.manifest.engine;
    recording.header.engine = report.manifest.engine;
  });
  const runtime = parsed(run("preflight", "--bundle", wrongEngine, ...checkHere), 1);
  assert.equal(runtime.ready, false);
  assert.ok(runtime.issues.some((issue) => /Use Node v22\.0\.0/.test(issue)));

  const wrongSource = withChanges(({ report }) => {
    report.manifest.source_commit = "0".repeat(40);
  });
  fails(run("verify", "--bundle", wrongSource, "--checkout", fixtureRepo, "--port", "1"), /Check out 000000/);
  writeFileSync(join(fixtureRepo, "dirty.txt"), "fixture");
  const dirty = parsed(run("preflight", "--bundle", bundlePath, ...checkHere), 1);
  assert.equal(dirty.current.source_dirty, true);
  assert.match(dirty.issues[0], /uncommitted changes in this checkout/);
  assert.equal(run("preflight", "--bundle", bundlePath, "--checkout", fixtureRepo).status, 0);
  fails(
    run("verify", "--bundle", bundlePath, "--checkout", fixtureRepo, "--port", "1"),
    /uncommitted changes in this checkout/,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log("Submission preflight, selected tape evidence, checked packing and early replay readiness passed.");
