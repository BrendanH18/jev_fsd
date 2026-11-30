// The Node runners' new options that need no server: --only-failed (and its held-out refusal),
// --fail-fast, --list-format markdown, and their help. arena_node.mjs --list works offline, so its
// --only-failed selection is checked end to end.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "jev-k2-runners-"));
const node = (script, ...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", join(scripts, script), ...args], {
    encoding: "utf8",
    timeout: 30_000,
    // (no server listens here: a check that needs one fails with a connection error instead)
    env: { ...process.env, PORT: "9" },
  });

try {
  // Both runners document every new option.
  for (const script of ["bench_node.mjs", "arena_node.mjs"]) {
    const help = node(script, "--help").stdout;
    for (const option of ["--only-failed", "--fail-fast", "--list-format"])
      assert.ok(help.includes(option), `${script} ${option}`);
  }

  // bench_node: refusals that need no server.
  for (const [args, message] of [
    [["--only-failed", "x.json", "--only", "s1-1"], /--only-failed selects the routes itself/],
    [["--only-failed", "x.json", "--heldout", "1"], /--only-failed cannot rerun held-out routes/],
    [["--fail-fast", "--trace", "t.json"], /--fail-fast needs a suite to drive/],
    [["--list-format", "markdown"], /--list-format needs --list/],
    [["--list", "--list-format", "yaml"], /--list-format needs --list and json or markdown/],
  ]) {
    const run = node("bench_node.mjs", ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }

  // arena_node: --list-format markdown, offline.
  let run = node("arena_node.mjs", "--list", "--list-format", "markdown", "--set", "road-tests");
  assert.equal(run.status, 0, run.stderr);
  const lines = run.stdout.trim().split("\n");
  assert.equal(lines[0], "| Drive | Title | Map | Region | Weather | Hazard | Difficulty | Parks |");
  assert.equal(lines[1], "|---|---|---|---|---|---|---|---|");
  assert.equal(lines.length, 4, "two road tests");
  const ids = JSON.parse(node("arena_node.mjs", "--list", "--set", "road-tests").stdout).drives.map((d) => d.id);
  assert.ok(lines[2].startsWith(`| ${ids[0]} |`));
  run = node(
    "arena_node.mjs",
    "--list",
    "--list-format",
    "markdown",
    "--details",
    "--only",
    ids[0],
    "--set",
    "road-tests",
  );
  assert.match(
    run.stdout,
    /\| Seed \| Time \| Version \| Limit s \|\n\|---\|---\|---\|---\|---\|---\|---\|---\|---:\|---\|---:\|---:\|\n/,
  );
  assert.equal(node("arena_node.mjs", "--list-format", "markdown").status, 1);

  // arena_node --only-failed: the failed drives of a saved report by this driver, set and track.
  const all = JSON.parse(node("arena_node.mjs", "--list", "--set", "all").stdout).drives.map((d) => d.id);
  const report = (summary, failed) => ({
    suite_version: "v2",
    summary: {
      brain: "rules",
      set: "all",
      drives: all.length,
      passed: all.length - failed.length,
      cost_usd: 0,
      engine: "node v22",
      ...summary,
    },
    results: all.map((challenge) => ({
      challenge,
      pass: !failed.includes(challenge),
      failures: failed.includes(challenge) ? ["collision"] : [],
    })),
  });
  writeFileSync(join(temp, "arena.json"), JSON.stringify(report({}, [all[3], all[1]])));
  run = node("arena_node.mjs", "--list", "--set", "all", "--only-failed", join(temp, "arena.json"));
  assert.equal(run.status, 0, run.stderr);
  // (in set order, whatever order the report listed them in)
  assert.deepEqual(
    JSON.parse(run.stdout).drives.map((d) => d.id),
    [all[1], all[3]],
  );
  assert.match(run.stderr, /--only-failed: rerunning/);
  writeFileSync(join(temp, "open.json"), JSON.stringify(report({ track: "open" }, [all[0]])));
  run = node("arena_node.mjs", "--list", "--set", "all", "--only-failed", join(temp, "open.json"));
  assert.equal(run.status, 1);
  assert.match(run.stderr, /other conditions \(track\)/);
  run = node("arena_node.mjs", "--list", "--set", "challenges", "--only-failed", join(temp, "arena.json"));
  assert.match(run.stderr, /other conditions \(set\)/);
  writeFileSync(join(temp, "clean.json"), JSON.stringify(report({}, [])));
  run = node("arena_node.mjs", "--list", "--set", "all", "--only-failed", join(temp, "clean.json"));
  assert.equal(run.status, 0);
  assert.match(run.stderr, /every drive in .* passed; nothing to rerun/);
  assert.equal(run.stdout, "");
  run = node("arena_node.mjs", "--list", "--only-failed", join(temp, "arena.json"), "--only", all[0]);
  assert.match(run.stderr, /--only-failed selects the drives itself/);
  assert.match(node("arena_node.mjs", "--list", "--fail-fast").stderr, /--fail-fast needs drives to run/);
  writeFileSync(join(temp, "bench.json"), JSON.stringify({ config: {}, results: [{ id: "s1-1", pass: false }] }));
  run = node("arena_node.mjs", "--list", "--set", "all", "--only-failed", join(temp, "bench.json"));
  assert.match(run.stderr, /is not a saved arena report/);
  console.log("k2 bench-results runners: ok");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
