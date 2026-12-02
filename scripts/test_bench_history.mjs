import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readJson } from "./cli_tools.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";

const fixture = fileURLToPath(new URL("../data/runs/20261201-144911-rules.json", import.meta.url));
const previous = "data/runs/20261127-090232-rules.json";
const checkout = fileURLToPath(new URL("../", import.meta.url));
const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    env: checkoutGitEnvironment(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

function archiveCheckout() {
  try {
    git(checkout, "cat-file", "-e", "HEAD:data/runs/20261201-144911-rules.json");
    return checkout;
  } catch {
    // Boat syncs the worker's index. Its warm checkout can have an older HEAD.
    const directory = mkdtempSync(join(tmpdir(), "jev-bench-archive-"));
    process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
    for (const tree of ["scripts", "static/js", "data/suites"]) {
      cpSync(join(checkout, tree), join(directory, tree), { recursive: true });
    }
    mkdirSync(join(directory, "data/runs"), { recursive: true });
    for (const file of git(checkout, "ls-files", "-z", "--", "data/runs/").split("\0").filter(Boolean)) {
      cpSync(join(checkout, file), join(directory, file));
    }
    git(directory, "init", "-q");
    git(directory, "add", "--", "data/runs");
    git(
      directory,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.net",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "Use the synchronized contents for archive checks",
    );
    return directory;
  }
}
const script = join(archiveCheckout(), "scripts/bench_history.mjs");
const { benchmarkArchive, benchmarkHistory } = await import(pathToFileURL(script));
const revision = "HEAD";
const history = benchmarkHistory(fixture, { revision });
const archive = benchmarkArchive(revision);
assert.match(history.archive_commit, /^[\da-f]{40}$/);
assert.equal(history.conditions.route_fingerprint, "dc0a9ee9357751d1");
assert.equal(history.coverage.drives, 2);
assert.equal(history.inventory.find((entry) => entry.path === previous)?.status, "matched");
assert.equal(history.inventory.find((entry) => fixture.endsWith(entry.path))?.status, "reference-copy");
assert.equal(history.drives[0].archive.find((row) => row.path === previous)?.changed, false);
assert.equal(history.drives[1].archive.find((row) => row.path === previous)?.changed, true);
assert.equal(history.drives[1].archive.find((row) => row.path === previous)?.measurements.time_s, 374.7);
assert.equal(history.drives[1].reference.measurements.time_s, 345.5);
assert.equal(
  history.inventory.some((entry) => entry.differences?.includes("map")),
  true,
);
assert.equal(
  history.inventory.some((entry) => entry.status === "held-out"),
  false,
);
assert.equal(archive.archive_commit, history.archive_commit);
assert.equal(archive.held_out_files, history.coverage.held_out_files);
const cohort = archive.cohorts.find(
  (group) =>
    group.conditions.route_fingerprint === history.conditions.route_fingerprint &&
    group.reports.some((report) => fixture.endsWith(report.path)),
);
assert.equal(
  cohort?.reports.some((report) => report.path === previous),
  true,
);
assert.deepEqual(cohort?.drive_ids, ["s1-1", "s1-2"]);
assert.throws(() => benchmarkHistory(fixture, { revision, id: "unknown" }), /Unknown reference drive/);

const temp = mkdtempSync(join(tmpdir(), "jev-bench-history-"));
try {
  const env = checkoutGitEnvironment();
  execFileSync("git", ["init", "-q", temp], { env });
  const foreign = spawnSync(
    process.execPath,
    ["--experimental-default-type=module", script, "--inventory", "--revision", revision],
    {
      env: { ...env, GIT_DIR: join(temp, ".git"), GIT_WORK_TREE: temp },
      encoding: "utf8",
    },
  );
  assert.equal(foreign.status, 0, foreign.stderr);
  assert.equal(JSON.parse(foreign.stdout).archive_commit, archive.archive_commit);

  const reference = readJson(fixture);
  const path = join(temp, "reference.json");
  const run = (...args) =>
    spawnSync(
      process.execPath,
      ["--experimental-default-type=module", script, "--reference", path, "--revision", revision, ...args],
      {
        encoding: "utf8",
      },
    );
  const save = () => writeFileSync(path, JSON.stringify(reference));
  Object.assign(reference.results[0], { pass: false, failures: ["timeout"], min_ttc_s: null });
  save();
  const check = run("--drive", "s1-1", "--check");
  assert.equal(check.status, 1, check.stderr);
  const { drives } = JSON.parse(check.stdout);
  assert.equal(drives.length, 1);
  assert.equal(drives[0].verdict_change, "regressed");
  assert.equal(drives[0].reference.measurements.min_ttc_s, null);
  assert.equal(drives[0].reference.failures[0], "timeout");

  reference.manifest.suite.route_sha = "aaaaaaaaaaaaaaaa";
  reference.manifest.maps.edmonton.fingerprint = "bbbbbbbbbbbbbbbb";
  reference.manifest.maps.edmonton.components.crossings = "cccccccccccccccc";
  save();
  const unmatched = run("--check");
  assert.equal(unmatched.status, 2, unmatched.stderr);
  const unmatchedHistory = JSON.parse(unmatched.stdout);
  assert.equal(unmatchedHistory.latest_match, null);
  const mismatch = unmatchedHistory.inventory.find((entry) => entry.path === previous);
  assert.equal(mismatch.condition_changes.route_fingerprint.reference, "aaaaaaaaaaaaaaaa");
  assert.equal(mismatch.condition_changes.route_fingerprint.archived, "dc0a9ee9357751d1");
  assert.deepEqual(mismatch.map_component_changes.crossings, {
    reference: "cccccccccccccccc",
    archived: "f23a62151771e398",
  });

  reference.config.seed = 101;
  save();
  const heldOut = run();
  assert.equal(heldOut.status, 2);
  assert.match(heldOut.stderr, /held-out/);
  assert.equal(heldOut.stdout, "");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(
  "Benchmark history distinguishes complete tuned matches, context changes, reference copies, and regressions.",
);
