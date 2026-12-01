import assert from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { linkSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJson, writeArtifact } from "./cli_tools.mjs";

const dir = mkdtempSync(join(tmpdir(), "jev-check-report-"));
try {
  const cli = (...args) => spawnSync(process.execPath, ["scripts/check_report.mjs", ...args], { encoding: "utf8" });
  const run = (name, checks, skipped = [], paths) => {
    const file = join(dir, name);
    writeArtifact(file, JSON.stringify({ checks, skipped, skipped_paths: paths }), { gzip: file.endsWith(".gz") });
    return file;
  };
  const check = (file, seconds, extra = {}) => ({ file, ok: true, seconds, ...extra });
  const fail = (file, seconds, extra = {}) => check(file, seconds, { ok: false, ...extra });
  const flaky = "scripts/test_flaky.mjs";
  const failed = "scripts/test_failed.mjs";
  const slow = "scripts/test_slow.mjs";
  const recovered = "scripts/test_recovered.mjs";
  const skipped = "scripts/test_skipped.mjs";
  const added = "scripts/test_added.mjs";
  const removed = "scripts/test_removed.mjs";
  const a = run(
    "a.json",
    [
      check("display name for flaky check", 3, { path: flaky }),
      fail(failed, 7, { timed_out: true, signal: "SIGKILL", truncated: true, output: "hidden stdout" }),
      check(slow, 6),
      check(recovered, 0),
      check(added, 1),
    ],
    ["display only"],
    [skipped],
  );
  const b = run(
    "b.json.gz",
    [fail(flaky, 1, { interrupted: true, signal: "SIGINT" }), fail(failed, 5), check(slow, 4)],
    [recovered],
  );
  const c = run("baseline.json", [
    check(flaky, 1),
    check(failed, 2),
    check(slow, 2),
    fail(recovered, 0),
    check(removed, 1),
  ]);
  const reports = ["--reports", `${a},${b}`];
  const json = (...args) => {
    const result = cli(...reports, "--json", ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes("hidden stdout"));
    return JSON.parse(result.stdout);
  };

  const all = json("--baseline", c);
  assert.deepEqual(all.counts, { passed: 3, failed: 1, flaky: 1, skipped: 1, absent: 1 });
  const row = (name) => all.rows.find(({ file }) => name === file);
  assert.equal(row(flaky).current.interrupted, 1);
  assert.equal(row(flaky).current.signaled, 1);
  assert.equal(row(failed).current.timed_out, 1);
  assert.equal(row(failed).current.truncated, 1);
  assert.equal(row(failed).current.failed, 2);
  assert.equal(row(recovered).current.skipped, 1);
  assert.equal(row(slow).current.median_seconds, 5);
  assert.equal(row(slow).current.min_seconds, 4);
  assert.equal(row(slow).current.max_seconds, 6);
  assert.equal(row(slow).comparison.seconds_change, 3);
  assert.equal(row(slow).comparison.percent_change, 150);
  assert.equal(row(failed).comparison.transition, "new_failure");
  assert.equal(row(flaky).comparison.transition, "new_failure");
  assert.equal(row(recovered).comparison.transition, "recovered");
  assert.equal(row(recovered).comparison.percent_change, null);
  assert.equal(row(added).comparison.transition, "added");
  assert.equal(row(removed).comparison.transition, "removed");
  assert.equal(row(skipped).current.median_seconds, null);
  assert.deepEqual(
    json("--match", "flaky", "--status", "flaky").rows.map(({ file }) => file),
    [flaky],
  );
  assert.equal(json("--sort", "duration", "--limit", "1").rows[0].file, failed);
  assert.equal(json("--sort", "failures", "--limit", "1").rows[0].file, failed);
  assert.equal(json("--baseline", c, "--sort", "change", "--limit", "1").rows[0].file, failed);
  assert.equal(json("--limit", "1").selected_checks, 6);

  const plan = join(dir, "retry.json.gz");
  json("--limit", "1", "--rerun-report", plan);
  assert.deepEqual(readJson(plan), {
    checks: [
      { file: failed, path: failed, ok: false },
      { file: flaky, path: flaky, ok: false },
    ],
    skipped: [skipped],
  });
  assert.equal(cli(...reports, "--rerun-report", a).status, 2);
  const alias = join(dir, "same-inode.json");
  linkSync(a, alias);
  assert.equal(cli(...reports, "--rerun-report", alias).status, 2);
  const text = cli(...reports, "--baseline", c, "--check", "--limit", "2");
  assert.equal(text.status, 1);
  assert.match(text.stdout, /Showing 2 of 7 checks/);
  assert.equal(cli(...reports, "--check", "--status", "passed").status, 0);
  assert.equal(cli(...reports, "--sort", "change").status, 2);

  const duplicate = run("duplicate.json", [check(flaky, 1)], [flaky]);
  assert.match(cli("--reports", duplicate).stderr, /duplicate outcome/);
  const invalid = run("invalid.json", [check(flaky, -1)]);
  assert.match(cli("--reports", invalid).stderr, /non-negative duration/);

  // Cover the real runner's report and confirm that its --rerun reader consumes the export.
  const pass = join(dir, "pass.mjs");
  writeFileSync(pass, "process.exitCode = 0;\n");
  const genuine = join(dir, "genuine.json.gz");
  const runner = (...args) => spawnSync(process.execPath, ["scripts/node_checks.mjs", ...args], { encoding: "utf8" });
  assert.equal(runner("--json", genuine, "--", pass).status, 0);
  assert.equal(JSON.parse(cli("--reports", genuine, "--json", "--check").stdout).counts.passed, 1);
  const external = run("external-test-path.json", [fail("scripts/test_bench_options.mjs", 1, { path: pass })]);
  const externalReport = cli("--reports", external, "--json");
  assert.equal(externalReport.status, 0, externalReport.stderr);
  assert.equal(JSON.parse(externalReport.stdout).rows[0].file, pass);
  assert.match(cli("--reports", external, "--rerun-report", plan).stderr, /limited to scripts/);
  const simulated = run("real-test-path.json", [fail("scripts/test_bench_options.mjs", 1)]);
  const retry = join(dir, "runner-retry.json");
  assert.equal(cli("--reports", simulated, "--rerun-report", retry).status, 0);
  const rerun = runner("--list", "--rerun", retry);
  assert.equal(rerun.status, 0, rerun.stderr);
  assert.match(rerun.stdout, /scripts\/test_bench_options\.mjs/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
