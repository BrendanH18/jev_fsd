import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeSuite, authoredDrive } from "./canonical_suite.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";

const env = checkoutGitEnvironment();
const fixture = realpathSync(mkdtempSync(join(tmpdir(), "jev-repeat-preflight-")));
const worktree = join(fixture, "repo");
const otherRepo = join(fixture, "other-repo");
const output = join(fixture, "repeat outputs' fixture");
const gitEnv = { ...env, GIT_WORK_TREE: otherRepo, GIT_DIR: join(otherRepo, ".git") };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
const commit = (cwd) =>
  git(
    cwd,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.net",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-qm",
    "Fixture",
  );
const run = (script, ...args) => {
  const result = spawnSync(
    process.execPath,
    ["--experimental-default-type=module", join(worktree, "scripts", script), ...args],
    { cwd: worktree, env: gitEnv, encoding: "utf8", timeout: 10_000 },
  );
  if (result.error) throw result.error;
  return result;
};
const preflight = (directory = output, reserve = "0.5") =>
  run("./preflight_repeats.mjs", "--dir", directory, "--jev-model", "fixture-jev", "--reserve", reserve);
const fails = (result, error) => {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, error);
  assert.equal(result.stdout, "");
};

try {
  mkdirSync(worktree);
  mkdirSync(otherRepo);
  mkdirSync(output);
  for (const path of ["scripts", "static/js", "data/suites", "docs/validation/arena-open-repeats-v2.json"])
    cpSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), join(worktree, path), { recursive: true });
  git(worktree, "init", "-q");
  git(worktree, "add", ".");
  commit(worktree);
  git(otherRepo, "init", "-q");
  commit(otherRepo);
  assert.notEqual(git(worktree, "rev-parse", "HEAD"), git(otherRepo, "rev-parse", "HEAD"));
  const dirty = join(worktree, "untracked.txt");
  writeFileSync(dirty, "dirty");
  fails(preflight(), /clean Git checkout/);
  rmSync(dirty);
  fails(preflight(output, "0"), /positive number of dollars/);

  const planPath = join(output, "repeat-plan.json");
  const finalTape = join(output, "llm-claude-haiku-5-5-3.tape.json.gz");
  symlinkSync("missing.json", finalTape);
  fails(preflight(), /Output already exists: .*haiku-5-5-3\.tape/);
  rmSync(finalTape);
  const finalReport = join(output, "repeat-report.json");
  writeFileSync(finalReport, "existing report");
  fails(preflight(), /Output already exists: .*repeat-report/);
  rmSync(finalReport);
  assert.throws(() => readArtifactJson(planPath), /ENOENT/);

  const prepared = preflight();
  assert.equal(prepared.status, 0, prepared.stderr);
  const plan = readArtifactJson(planPath);
  assert.equal(plan.source_commit, git(worktree, "rev-parse", "HEAD"));
  assert.equal(plan.engine, `node ${process.version}`);
  assert.equal(plan.engine_version, process.versions.v8);
  assert.deepEqual(plan.drivers, {
    jev: { model: "fixture-jev" },
    "llm:claude-haiku-5-5": {
      model: "claude-haiku-5-5",
      provider_url: "https://api.anthropic.com/v1/messages",
      effort: "low",
    },
  });
  const shown = run("./compare_repeats.mjs", "--plan", planPath, "--show-plan");
  assert.equal(shown.status, 0, shown.stderr);
  const comparison = JSON.parse(shown.stdout);
  assert.equal(comparison.suite_version, activeSuite.version);
  assert.equal(comparison.total_drives, 372);

  const listed = run(
    "./arena_node.mjs",
    "--set",
    "all",
    "--track",
    "open",
    "--expect-drives",
    "62",
    "--list",
    "--details",
  );
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(
    Object.fromEntries(JSON.parse(listed.stdout).drives.map((drive) => [drive.id, authoredDrive(drive)])),
    activeSuite.arena.drives,
  );
  const commands = prepared.stdout.trimEnd().split("\n");
  assert.equal(commands.length, 6);
  const expectedRuns = Object.keys(plan.drivers).flatMap((driver) => [1, 2, 3].map((repeat) => [driver, repeat]));
  for (const [index, [driver, repeat]] of expectedRuns.entries()) {
    const prefix = join(output, `${driver.replace(":", "-")}-${repeat}`);
    // Pass the commands through a shell with a stub Node command. Never start the arena.
    const argv = execFileSync("sh", ["-c", `node() { printf '%s\\0' "$@"; }\n${commands[index]}`], {
      encoding: "utf8",
    }).split("\0");
    assert.deepEqual(argv.slice(0, -1), [
      "--experimental-default-type=module",
      "scripts/arena_node.mjs",
      "--port",
      "8331",
      "--set",
      "all",
      "--track",
      "open",
      "--expect-drives",
      "62",
      "--brain",
      driver,
      "--reserve",
      "0.5",
      "--record",
      `${prefix}.tape.json.gz`,
      "--json",
      `${prefix}.report.json`,
    ]);
  }
  fails(preflight(), /Output already exists: .*repeat-plan/);
  assert.deepEqual(readArtifactJson(planPath), plan);
  console.log("Offline repeat preflight pins provenance, lays out six recordings and refuses collisions.");
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
