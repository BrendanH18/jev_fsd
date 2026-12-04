// The Node check runner and the shard planner: reproducing a CI shard, the per-check time budget,
// checks that outgrew the timing table, a timing table from several reports, the suggested shard
// count; and the helpers the tooling checks share (near(), the import graph's test-import finding,
// check_support's own behaviour).
// node --experimental-default-type=module scripts/test_k3_tooling-docs_runner.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cli, finish, REPO, run, tempTree, test, testCount } from "./check_support.mjs";
import { measuredTimes, plan, suggestShards, testFiles } from "./ci_shard.mjs";
import { buildGraph, check } from "./import_graph.mjs";
import { slowerThanTable } from "./node_checks.mjs";
import assert, { near } from "./safe_assert.mjs";

await test("node_checks --shard lists exactly the files CI's shard runs", () => {
  const expected = plan(testFiles(), measuredTimes(), 6);
  for (const shard of [0, 5]) {
    const listed = cli("node_checks.mjs", ["--shard", String(shard), "--shards", "6", "--list", "--order", "name"]);
    assert.equal(listed.status, 0, listed.stderr);
    assert.deepEqual(
      listed.stdout.trim().split("\n"),
      expected[shard].files.map((f) => `scripts/${f}`),
    );
    const planned = cli("ci_shard.mjs", ["--shards", "6", "--shard", String(shard)]);
    assert.equal(listed.stdout, planned.stdout);
  }
});

await test("node_checks --shard refuses a shard outside the count, half the pair, and another selection", () => {
  assert.match(
    cli("node_checks.mjs", ["--shard", "6", "--shards", "6", "--list"]).stderr,
    /--shard must be a decimal whole number from 0 to 5/,
  );
  assert.match(cli("node_checks.mjs", ["--shard", "1", "--list"]).stderr, /--shard and --shards go together/);
  assert.match(cli("node_checks.mjs", ["--shards", "6", "--list"]).stderr, /--shard and --shards go together/);
  assert.match(
    cli("node_checks.mjs", ["--shard", "0", "--shards", "6", "--since", "HEAD", "--list"]).stderr,
    /each choose the checks; use one/,
  );
  assert.match(
    cli("node_checks.mjs", ["--shard", "0", "--shards", "6", "scripts/test_ci_shard.mjs"]).stderr,
    /--shard cannot be combined with explicit check files/,
  );
});

const checks = tempTree({
  "test_fast.mjs": 'console.log("fast");\n',
  "test_slow.mjs": "await new Promise((resolve) => setTimeout(resolve, 1300));\n",
  "times.json": JSON.stringify({ seconds: { "test_fast.mjs": 0.1 } }),
});
const fast = path.join(checks, "test_fast.mjs");
const slow = path.join(checks, "test_slow.mjs");

await test("node_checks --max-seconds fails a passing check that takes longer than the budget", () => {
  const report = path.join(checks, "report.json");
  const over = cli("node_checks.mjs", ["--max-seconds", "1", "--jobs", "2", "--json", report, "--github", fast, slow]);
  assert.equal(over.status, 1, over.stdout + over.stderr);
  assert.match(over.stdout, /node-checks: 2 of 2 passed/);
  assert.match(over.stdout, /node-checks: over the 1 s budget:\n +1\.\d s {2}.*test_slow\.mjs/);
  assert.match(over.stdout, /^::error file=.*test_slow\.mjs::.*took 1\.\d s, over the 1 s budget$/m);
  const saved = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(saved.max_seconds, 1);
  assert.equal(saved.over_budget.length, 1);
  assert.match(saved.over_budget[0], /test_slow\.mjs$/);
  const within = cli("node_checks.mjs", ["--max-seconds", "30", "--jobs", "2", fast, slow]);
  assert.equal(within.status, 0, within.stdout + within.stderr);
  assert.doesNotMatch(within.stdout, /over the/);
  assert.match(
    cli("node_checks.mjs", ["--max-seconds", "0", fast]).stderr,
    /--max-seconds must be a decimal whole number at least 1/,
  );
  assert.match(
    cli("node_checks.mjs", ["--max-seconds", "5", "--repeat", "2", fast]).stderr,
    /cannot be combined with --repeat/,
  );
});

await test("node_checks --budget keeps the shortest checks whose measured times fit", () => {
  const times = path.join(checks, "budget-times.json");
  writeFileSync(times, JSON.stringify({ seconds: { "test_fast.mjs": 1, "test_slow.mjs": 9 } }));
  const list = (budget) =>
    cli("node_checks.mjs", ["--budget", budget, "--times", times, "--list", "--order", "input", slow, fast]);
  assert.match(list("5").stdout, /^\S*test_fast\.mjs\n$/);
  assert.match(list("5").stderr, /1 of 2 checks fit in 5 s; the rest are left out/);
  assert.match(list("10").stdout, /test_slow\.mjs\n.*test_fast\.mjs\n/);
  writeFileSync(times, JSON.stringify({ seconds: { "test_fast.mjs": 7, "test_slow.mjs": 9 } }));
  assert.match(list("5").stderr, /No selected check is estimated at 5 s or less/);
});

await test("the run summary names checks that take over twice their time in the timing table", () => {
  const result = (name, seconds, ok = true) => ({ file: `/x/${name}`, label: `scripts/${name}`, seconds, ok });
  const table = { "test_a.mjs": 2, "test_b.mjs": 10, "test_c.mjs": 0.5, "test_d.mjs": 3 };
  const drifted = slowerThanTable(
    [
      result("test_a.mjs", 9),
      result("test_b.mjs", 19),
      result("test_c.mjs", 4),
      result("test_d.mjs", 40, false),
      result("test_new.mjs", 50),
    ],
    table,
  );
  assert.deepEqual(drifted, [{ label: "scripts/test_a.mjs", seconds: 9, table: 2 }]);
  assert.deepEqual(slowerThanTable([result("test_a.mjs", 9)], undefined), []);
  const summary = path.join(checks, "summary.md");
  const times = path.join(checks, "drift-times.json");
  writeFileSync(times, JSON.stringify({ seconds: { "test_fast.mjs": 0.1, "test_slow.mjs": 0.1 } }));
  writeFileSync(path.join(checks, "test_slower.mjs"), "await new Promise((resolve) => setTimeout(resolve, 5300));\n");
  writeFileSync(times, JSON.stringify({ seconds: { "test_fast.mjs": 0.1, "test_slower.mjs": 0.2 } }));
  const ran = cli("node_checks.mjs", [
    "--times",
    times,
    "--summary",
    summary,
    "--jobs",
    "2",
    fast,
    path.join(checks, "test_slower.mjs"),
  ]);
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  assert.match(
    readFileSync(summary, "utf8"),
    /Over twice their time in the timing table, so worth measuring again: .*test_slower\.mjs \(5\.\d s, table 0\.2 s\)\./,
  );
});

await test("ci_shard --from-run takes several reports and prints one new timing table", () => {
  const dir = tempTree({
    "test_a.mjs": "",
    "test_b.mjs": "",
    "test_c.mjs": "",
    "times.json": JSON.stringify({ seconds: { "test_a.mjs": 1, "test_b.mjs": 1, "test_gone.mjs": 9 } }),
    "shard0.json": JSON.stringify({ checks: [{ file: "scripts/test_a.mjs", ok: true, seconds: 4.5 }] }),
    "shard1.json": JSON.stringify({
      checks: [
        { file: "scripts/test_b.mjs", ok: false, seconds: 99 },
        { file: "scripts/test_c.mjs", ok: true, seconds: 2.5 },
      ],
    }),
  });
  const args = ["--shards", "2", "--directory", dir, "--times", path.join(dir, "times.json")];
  const table = cli("ci_shard.mjs", [
    ...args,
    "--from-run",
    `${path.join(dir, "shard0.json")},${path.join(dir, "shard1.json")}`,
    "--timings",
  ]);
  assert.equal(table.status, 0, table.stderr);
  assert.deepEqual(JSON.parse(table.stdout).seconds, {
    "test_a.mjs": 4.5,
    "test_b.mjs": 1,
    "test_c.mjs": 2.5,
    "test_gone.mjs": 9,
  });
  const one = cli("ci_shard.mjs", [...args, "--from-run", path.join(dir, "shard0.json"), "--timings"]);
  assert.equal(JSON.parse(one.stdout).seconds["test_c.mjs"], undefined);
  assert.equal(
    cli("ci_shard.mjs", [
      ...args,
      "--from-run",
      `${path.join(dir, "shard0.json")},${path.join(dir, "missing.json")}`,
      "--timings",
    ]).status,
    2,
  );
});

await test("ci_shard --suggest gives the fewest shards that keep the slowest under a budget", () => {
  const files = ["test_a.mjs", "test_b.mjs", "test_c.mjs", "test_d.mjs"];
  const times = { "test_a.mjs": 50, "test_b.mjs": 40, "test_c.mjs": 30, "test_d.mjs": 20 };
  assert.deepEqual(suggestShards(files, times, 140), {
    shards: 1,
    slowest_seconds: 140,
    total_seconds: 140,
    longest: { file: "test_a.mjs", seconds: 50 },
  });
  assert.equal(suggestShards(files, times, 70).shards, 2);
  assert.equal(suggestShards(files, times, 69).shards, 3);
  assert.equal(suggestShards(files, times, 50).shards, 3);
  assert.equal(suggestShards(files, times, 49).shards, null);
  const dir = tempTree({
    "test_a.mjs": "",
    "test_b.mjs": "",
    "times.json": JSON.stringify({ seconds: { "test_a.mjs": 50, "test_b.mjs": 40 } }),
  });
  const args = ["--directory", dir, "--times", path.join(dir, "times.json")];
  assert.equal(
    cli("ci_shard.mjs", [...args, "--suggest", "60"]).stdout,
    "2 shards: the slowest is estimated at 50 s (90 s of checks in 2 files)\n",
  );
  assert.equal(
    cli("ci_shard.mjs", [...args, "--suggest", "45"]).stdout,
    "No shard count fits 45 s: test_a.mjs alone takes 50 s.\n",
  );
  assert.equal(JSON.parse(cli("ci_shard.mjs", [...args, "--suggest", "90", "--json"]).stdout).shards, 1);
  assert.match(
    cli("ci_shard.mjs", [...args, "--suggest", "60", "--shards", "2"]).stderr,
    /--suggest works out the shard count itself/,
  );
  const real = cli("ci_shard.mjs", ["--suggest", "600"]);
  assert.equal(real.status, 0, real.stderr);
  assert.match(real.stdout, /^\d+ shards?: the slowest is estimated at \d+ s \(\d+ s of checks in \d+ files\)$/m);
});

await test("near() compares numbers within a tolerance and reports the difference", () => {
  near(0.1 + 0.2, 0.3);
  near(10, 10.4, 0.5);
  assert.throws(() => near(10, 11, 0.5, "speed"), /speed: expected 10 to be within 0\.5 of 11; it is 1 away/);
  assert.throws(() => near(Number.NaN, 1), /the actual value must be a finite number, not NaN/);
  assert.throws(() => near(1, "1"), /the expected value must be a finite number/);
  assert.throws(() => near(1, 1, Number.POSITIVE_INFINITY), /the tolerance value must be a finite number/);
});

await test("import_graph --check reports app code that imports a browser test module", () => {
  const files = {
    "static/index.html": '<script type="module" src="js/main.js"></script>',
    "static/js/main.js": 'import { helper } from "../tests/helper.js";\nexport const x = helper;\n',
    "static/tests/helper.js": "export const helper = 1;\n",
    "static/tests/run.js": 'import { x } from "../js/main.js";\nexport const y = x;\n',
  };
  const found = check(buildGraph(tempTree(files))).filter((f) => f.rule === "test-import");
  assert.deepEqual(
    found.map((f) => `${f.file}:${f.line}: ${f.message}`),
    [
      "static/js/main.js:1: app code imports the test module static/tests/helper.js; move what it needs into static/js/",
    ],
  );
  const clean = { ...files, "static/js/main.js": "export const x = 1;\n" };
  assert.equal(check(buildGraph(tempTree(clean))).filter((f) => f.rule === "test-import").length, 0);
  assert.equal(check(buildGraph(REPO)).filter((f) => f.rule === "test-import").length, 0);
});

await test("check_support: a repeated test name and an empty check file are errors, and trees are removed", async () => {
  await assert.rejects(
    () => test("near() compares numbers within a tolerance and reports the difference", () => {}),
    /two tests are named/,
  );
  assert.equal(testCount(), 9);
  const script = path.join(
    tempTree({
      "empty.mjs": `import { finish } from ${JSON.stringify(path.join(REPO, "scripts/check_support.mjs"))};\nfinish();\n`,
    }),
    "empty.mjs",
  );
  const empty = cli(script);
  assert.notEqual(empty.status, 0);
  assert.match(empty.stderr, /no test ran/);
  const failing = path.join(
    tempTree({
      "fail.mjs": `import { tempTree, test } from ${JSON.stringify(path.join(REPO, "scripts/check_support.mjs"))};\nconsole.log(tempTree({ "a.txt": "x" }));\nawait test("it fails", () => { throw new Error("boom"); });\n`,
    }),
    "fail.mjs",
  );
  const failed = cli(failing);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /✗ it fails/);
  const made = failed.stdout.trim().split("\n")[0];
  assert.equal(run("test", ["-e", made]).status, 1, "the tree of a failed check is removed too");
  const echoed = run("bash", ["-c", 'echo "$GREETING"; exit 3'], { env: { GREETING: "hello" } });
  assert.deepEqual([echoed.status, echoed.stdout], [3, "hello\n"]);
});

finish();
