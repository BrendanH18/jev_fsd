// Developer CLIs: every Node tool in scripts/ answers --help with its usage and exit 0 (and writes
// nothing); node_checks.mjs picks the checks a change affects; build_jev_fixtures.mjs refuses a
// mistyped option instead of rebuilding, names the fixtures it changed and finds fixtures no case
// makes any more.
// node --experimental-default-type=module scripts/test_k2_tooling-docs_cli.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = fileURLToPath(new URL(".", import.meta.url));
const REPO = path.resolve(SCRIPTS, "..");
const FIXTURES = path.join(REPO, "static/tests/fixtures/jev");
let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};
const node = (args, env = {}) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", ...args], {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: 120_000,
  });

// The command-line tools: scripts that read their own arguments when run.
const CLIS = readdirSync(SCRIPTS)
  .filter((f) => f.endsWith(".mjs") && !f.startsWith("test_"))
  .filter((f) => f !== "cli_tools.mjs") // the shared option parser, not a command
  .filter((f) => /process\.argv|parseArgs\(/.test(readFileSync(path.join(SCRIPTS, f), "utf8")))
  .sort();

test(`every Node CLI in scripts/ (${CLIS.length}) prints its usage for --help and exits 0`, () => {
  assert.ok(CLIS.length >= 12, `found ${CLIS.length}`);
  for (const file of [
    "build_jev_fixtures.mjs",
    "render_parity.mjs",
    "node_checks.mjs",
    "import_graph.mjs",
    "check_repo.mjs",
  ])
    assert.ok(CLIS.includes(file), `${file} is a CLI`);
  const before = readdirSync(FIXTURES).map((f) => readFileSync(path.join(FIXTURES, f), "utf8"));
  for (const file of CLIS) {
    const run = node([path.join("scripts", file), "--help"]);
    assert.equal(run.status, 0, `${file} --help exited ${run.status}: ${run.stderr.slice(0, 300)}`);
    assert.ok(/usage/i.test(run.stdout), `${file} --help prints a usage line: ${run.stdout.slice(0, 200)}`);
  }
  const after = readdirSync(FIXTURES).map((f) => readFileSync(path.join(FIXTURES, f), "utf8"));
  assert.ok(before.length === after.length && before.every((t, i) => t === after[i]), "--help rewrote no fixture");
});

test("build_jev_fixtures.mjs refuses an unknown argument rather than rewriting the fixtures", () => {
  const run = node(["scripts/build_jev_fixtures.mjs", "--chek"]);
  assert.equal(run.status, 2);
  assert.ok(run.stderr.includes("unknown argument --chek"));
});

test("build_jev_fixtures.mjs --check finds a changed and a left-over fixture; a rebuild names what it changed", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "k2-fixtures-"));
  try {
    cpSync(FIXTURES, dir, { recursive: true });
    const [first] = readdirSync(dir).sort();
    writeFileSync(path.join(dir, first), "{}\n");
    // (a left-over realism fixture, and a file of another kind that a rebuild must leave alone)
    const leftover = { name: "zz_removed_case", state: {}, questions: {}, local: {}, expect: {} };
    writeFileSync(path.join(dir, "zz_removed_case.json"), `${JSON.stringify(leftover)}\n`);
    writeFileSync(path.join(dir, "zz_notes.json"), "{}\n");
    const check = node(["scripts/build_jev_fixtures.mjs", "--check"], { JEV_FIXTURE_DIR: dir });
    assert.equal(check.status, 1, check.stdout + check.stderr);
    assert.ok(check.stderr.includes(`Stale fixture: ${first.replace(/\.json$/, "")}`), check.stderr);
    assert.ok(check.stderr.includes("Stale fixture: zz_removed_case.json (no case"), check.stderr);
    assert.ok(check.stdout.includes("3 stale fixture(s)"));
    const build = node(["scripts/build_jev_fixtures.mjs"], { JEV_FIXTURE_DIR: dir });
    assert.equal(build.status, 0, build.stderr);
    assert.ok(build.stdout.includes(`changed 1 of`), build.stdout);
    assert.ok(build.stdout.includes(first.replace(/\.json$/, "")), build.stdout);
    assert.ok(build.stderr.includes("Removed left-over fixture: zz_removed_case.json"), build.stderr);
    assert.ok(!existsSync(path.join(dir, "zz_removed_case.json")), "a rebuild removes what no case makes");
    assert.ok(existsSync(path.join(dir, "zz_notes.json")), "and leaves a file that is not a fixture");
    assert.ok(build.stderr.includes("Left zz_notes.json alone"), build.stderr);
    rmSync(path.join(dir, "zz_notes.json"));
    const after = node(["scripts/build_jev_fixtures.mjs", "--check"], { JEV_FIXTURE_DIR: dir });
    assert.equal(after.status, 0, after.stdout + after.stderr);
    assert.equal(readFileSync(path.join(dir, first), "utf8"), readFileSync(path.join(FIXTURES, first), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("node_checks.mjs --affected lists the checks a change reaches, and nothing for an unrelated file", () => {
  const list = node(["scripts/node_checks.mjs", "--list", "--affected", "static/js/sim/vehicle.js"]);
  assert.equal(list.status, 0, list.stderr);
  const files = list.stdout.trim().split("\n");
  assert.ok(files.includes("scripts/test_vehicle_models.mjs"), list.stdout.slice(0, 400));
  assert.ok(!files.includes("scripts/test_ci_shard.mjs"));
  // (a name put together here, so no check's source names it)
  const unread = `docs/${["zz", "unread.md"].join("-")}`;
  const none = node(["scripts/node_checks.mjs", "--list", "--affected", unread]);
  assert.equal(none.status, 0);
  assert.ok(none.stdout.includes("no Node check reaches the 1 changed file"), none.stdout);
  assert.ok(
    list.stderr.includes("node-checks: scripts/test_vehicle_models.mjs: imports static/js/sim/vehicle.js"),
    list.stderr.slice(0, 400),
  );
  const own = node(["scripts/node_checks.mjs", "--list", "--affected", "scripts/test_ci_shard.mjs"]);
  assert.ok(own.stdout.trim().split("\n").includes("scripts/test_ci_shard.mjs"));
  assert.ok(own.stderr.includes("scripts/test_ci_shard.mjs: changed"));
  const piped = spawnSync(process.execPath, ["scripts/node_checks.mjs", "--list", "--affected", "-"], {
    cwd: REPO,
    encoding: "utf8",
    input: "static/js/sim/vehicle.js\nscripts/test_ci_shard.mjs\n",
  });
  assert.equal(piped.status, 0, piped.stderr);
  const pipedFiles = piped.stdout.trim().split("\n");
  assert.ok(pipedFiles.includes("scripts/test_vehicle_models.mjs") && pipedFiles.includes("scripts/test_ci_shard.mjs"));
  const since = node(["scripts/node_checks.mjs", "--list", "--since", "HEAD"]);
  assert.equal(since.status, 0, since.stderr);
});

test("node_checks.mjs refuses --affected or --since with --rerun or explicit files", () => {
  for (const args of [
    ["--affected", "x.js", "--rerun", "r.json"],
    ["--affected", "x.js", "--since", "main"],
    ["--since", "main", "scripts/test_ci_shard.mjs"],
  ]) {
    const run = node(["scripts/node_checks.mjs", ...args]);
    assert.equal(run.status, 2, args.join(" "));
    assert.ok(/each choose the checks|cannot be combined/.test(run.stderr), run.stderr);
  }
});

test("node_checks.mjs --repeat names a check whose verdict changes between rounds", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "k2-repeat-"));
  try {
    const counter = path.join(dir, "count");
    writeFileSync(
      path.join(dir, "flaky.mjs"),
      `import fs from "node:fs";\nconst n = Number(fs.existsSync(process.env.K2_COUNTER) ? fs.readFileSync(process.env.K2_COUNTER, "utf8") : 0) + 1;\nfs.writeFileSync(process.env.K2_COUNTER, String(n));\nprocess.exit(n % 2 ? 0 : 1);\n`,
    );
    writeFileSync(path.join(dir, "steady.mjs"), "process.exit(0);\n");
    const run = node(
      [
        "scripts/node_checks.mjs",
        "--repeat",
        "2",
        "--jobs",
        "1",
        path.join(dir, "flaky.mjs"),
        path.join(dir, "steady.mjs"),
      ],
      {
        K2_COUNTER: counter,
      },
    );
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.ok(run.stdout.includes("round 2 of 2"));
    assert.ok(
      /flaky \(passed in some rounds, failed in others\):\n\s+\S*flaky\.mjs: 1 passed, 1 failed/.test(run.stdout),
      run.stdout,
    );
    assert.ok(!/steady\.mjs: \d+ passed, \d+ failed/.test(run.stdout));
    const steady = node(["scripts/node_checks.mjs", "--repeat", "2", path.join(dir, "steady.mjs")]);
    assert.equal(steady.status, 0);
    assert.ok(steady.stdout.includes("every check passed in every round"));
    const bad = node(["scripts/node_checks.mjs", "--repeat", "2", "--list"]);
    assert.equal(bad.status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

console.log(`${checks} developer CLI checks passed`);
