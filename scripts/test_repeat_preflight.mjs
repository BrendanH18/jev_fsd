import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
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
  fails(preflight(output, "0x10"), /positive number of dollars in decimal notation/);
  fails(
    run("./preflight_repeats.mjs", "--dir", output, "--jev-model", "fixture", "--reserve", "1", "--port", "0"),
    /local server port/,
  );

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

  const preview = run(
    "./preflight_repeats.mjs",
    "--dir",
    output,
    "--jev-model",
    "fixture-jev",
    "--reserve",
    ".25",
    "--port",
    "9444",
    "--dry-run",
    "--json",
  );
  assert.equal(preview.status, 0, preview.stderr);
  const previewJson = JSON.parse(preview.stdout);
  assert.equal(previewJson.plan_written, false);
  assert.equal(previewJson.plan_path, planPath);
  assert.equal(previewJson.total_drives, 372);
  assert.equal(previewJson.recordings.length, 6);
  const previewCommand = previewJson.recordings[0].argv;
  assert.equal(previewCommand[previewCommand.indexOf("--port") + 1], "9444");
  assert.equal(previewCommand[previewCommand.indexOf("--reserve") + 1], "0.25");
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

  const status = (...args) => {
    const result = run("./repeat_workspace.mjs", "--plan", planPath, "--json", ...args);
    return { code: result.status, data: JSON.parse(result.stdout) };
  };
  const empty = status();
  assert.equal(empty.code, 0);
  assert.equal(empty.data.repeats.length, 6);
  assert.ok(empty.data.repeats.every(({ tape, report }) => tape.state === "missing" && report.state === "missing"));
  assert.equal(empty.data.compare, null);
  assert.equal(empty.data.collected_cost_usd, null);
  assert.equal(status("--check").code, 1);
  fails(run("./repeat_workspace.mjs", "--plan", planPath, "--driver", "rules"), /does not include driver/);
  fails(
    run("./repeat_workspace.mjs", "--plan", join(worktree, "docs/validation/arena-open-repeats-v2.json")),
    /must be pinned/,
  );

  const fixtureRun = (slot, count = 62, tapeOnly = false, modify = () => {}) => {
    const { tape, report, driver, repeat } = slot;
    const ids = Object.keys(activeSuite.arena.drives);
    const version = count === ids.length ? plan.suite_version : "custom";
    const manifest = {
      driver,
      track: plan.track,
      suite_version: version,
      engine: plan.engine,
      engine_version: plan.engine_version,
      source_commit: plan.source_commit,
      source_dirty: false,
      cost_usd: count * 0.001,
    };
    const results = ids.slice(0, count).map((challenge, index) => ({
      challenge,
      mode: "lockstep",
      track: plan.track,
      suite_version: version,
      pass: index > 0,
      cost_usd: 0.001,
      failures: index === 0 ? ["collision"] : [],
      time_s: 25.5,
      safety_brakes: 0,
      comparison_score_inputs: { distance_m: 25 },
      ...activeSuite.arena.drives[challenge],
    }));
    const settings = plan.drivers[driver];
    const response = {
      meta: { model: settings.model },
      ...(settings.provider_url
        ? { trace: { request: { url: settings.provider_url, output_config: { effort: settings.effort } } } }
        : {}),
    };
    const recording = {
      format: "jev-model-recording/1",
      header: {
        driver,
        arena: { set: "all", track: plan.track, ids },
        manifest,
        engine: plan.engine,
        suite_version: version,
        maps: { ...activeSuite.maps },
        recorded_at: `2026-11-30T00:0${repeat}:00Z`,
      },
      results: Object.fromEntries(results.map((row) => [row.challenge, row])),
      drives: Object.fromEntries(results.map((row) => [row.challenge, { answer: [{ response }] }])),
    };
    const summary = {
      suite_version: version,
      manifest: structuredClone(manifest),
      summary: {
        brain: driver,
        track: plan.track,
        set: "all",
        engine: plan.engine,
        drives: count,
        passed: count - 1,
        flagged_choices: 0,
        cost_usd: count * 0.001,
      },
      results: structuredClone(results),
    };
    modify(recording, summary);
    writeFileSync(tape, gzipSync(JSON.stringify(recording)));
    if (!tapeOnly) writeFileSync(report, JSON.stringify(summary));
  };
  const slots = previewJson.recordings;
  fixtureRun(slots[0]);
  fixtureRun(slots[1], 1, true);
  fixtureRun(slots[2], 62, true);
  fixtureRun(slots[3]);
  rmSync(slots[3].tape);
  writeFileSync(slots[4].tape, "");
  symlinkSync("missing.json", slots[5].tape);
  const collected = status("--verify");
  assert.deepEqual(
    collected.data.repeats.map(({ tape, report }) => [tape.state, report.state]),
    [
      ["complete", "complete"],
      ["partial", "missing"],
      ["complete", "missing"],
      ["missing", "complete"],
      ["invalid", "missing"],
      ["invalid", "missing"],
    ],
  );
  assert.equal(collected.data.collected_cost_usd, 0.187);
  assert.equal(collected.data.repeats[1].tape.finished, 1);
  assert.deepEqual(collected.data.repeats[2].replay.slice(-4), ["--replay", slots[2].tape, "--check", "replay"]);
  assert.equal(collected.data.repeats[4].tape.detail, "file is empty");
  assert.equal(collected.data.repeats[5].tape.detail, "expected a regular file");
  assert.equal(status("--driver", "jev").data.repeats.length, 3);
  const labelled = run("./repeat_workspace.mjs", "--plan", planPath, "--verify");
  assert.equal(labelled.status, 0, labelled.stderr);
  assert.match(labelled.stdout, /tape \[partial, 1\/62 drives\] {2}report \[missing\]/);
  assert.match(labelled.stdout, /Collected spend: \$0\.187000/);

  const diagnostic = (modify, part, message) => {
    fixtureRun(slots[0], 62, false, modify);
    assert.match(status("--verify", "--driver", "jev").data.repeats[0][part].detail, message);
  };
  diagnostic(
    (recording) => {
      recording.header.manifest.driver = "jev-other";
    },
    "tape",
    /driver differs/,
  );
  diagnostic(
    (recording) => {
      recording.header.manifest.track = "guarded";
    },
    "tape",
    /track differs/,
  );
  diagnostic(
    (recording) => {
      recording.header.manifest.source_dirty = true;
    },
    "tape",
    /pinned clean checkout/,
  );
  diagnostic(
    (recording) => {
      recording.header.manifest.engine_version = "0";
    },
    "tape",
    /Node or V8/,
  );
  diagnostic(
    (recording) => {
      delete recording.header.maps.kitsilano;
    },
    "tape",
    /map/,
  );
  diagnostic(
    (_recording, summary) => {
      summary.results[0].pass = true;
    },
    "report",
    /verdict for .* differs/,
  );
  diagnostic(
    (_recording, summary) => {
      summary.results[0].failures = [];
    },
    "report",
    /failures for .* differs/,
  );
  fixtureRun(slots[0], 62, false, (recording, summary) => {
    const first = summary.results[0];
    first.pass = true;
    recording.results[first.challenge].pass = true;
    summary.summary.passed++;
  });
  const badVerdicts = status("--check", "--driver", "jev");
  assert.equal(badVerdicts.code, 1);
  assert.equal(badVerdicts.data.compare, null);
  assert.match(badVerdicts.data.repeats[0].tape.detail, /inconsistent verdict/);
  assert.match(badVerdicts.data.repeats[0].report.detail, /inconsistent verdict/);
  diagnostic(
    (_recording, summary) => {
      summary.results[0].time_s += 0.5;
    },
    "report",
    /time_s for .* differs/,
  );
  diagnostic(
    (_recording, summary) => {
      delete summary.results[0].safety_brakes;
    },
    "report",
    /safety_brakes for .* differs/,
  );
  diagnostic(
    (_recording, summary) => {
      summary.results[0].comparison_score_inputs.distance_m++;
    },
    "report",
    /comparison_score_inputs for .* differs/,
  );
  diagnostic(
    (recording) => {
      recording.header.manifest.cost_usd = 0;
    },
    "tape",
    /manifest cost differs/,
  );
  diagnostic(
    (_recording, summary) => {
      summary.summary.passed = 0;
    },
    "report",
    /summary totals disagree/,
  );

  diagnostic(
    (_recording, summary) => {
      summary.summary.flagged_choices = 1;
    },
    "report",
    /summary totals disagree/,
  );
  diagnostic(
    (recording) => {
      const first = Object.values(recording.drives)[0].answer[0];
      first.response.meta.model = "wrong-model";
    },
    "tape",
    /model and provider settings/,
  );
  diagnostic(
    (_recording, summary) => {
      summary.results[0].suite_version = "v1";
    },
    "report",
    /suite version for .* differs from the report/,
  );
  diagnostic(
    (recording) => {
      Object.values(recording.results)[0].simulation_error = "test step failure";
    },
    "tape",
    /ended with a simulation error/,
  );
  rmSync(slots[5].tape);
  for (const slot of slots) fixtureRun(slot);
  copyFileSync(slots[0].tape, slots[1].tape);
  copyFileSync(slots[0].report, slots[1].report);
  const duplicate = status("--check");
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.data.repeats[1].tape.detail, /duplicate recording/);
  assert.equal(duplicate.data.collected_cost_usd, 0.31);
  assert.equal(duplicate.data.compare, null);
  fixtureRun(slots[1]);
  fixtureRun(slots[3], 62, false, (recording) => {
    for (const drive of Object.values(recording.drives))
      drive.answer[0].response.trace.request.output_config.effort = "high";
  });
  copyFileSync(slots[3].tape, slots[4].tape);
  copyFileSync(slots[3].report, slots[4].report);
  const wrongProvider = status("--check");
  assert.equal(wrongProvider.code, 1);
  for (const entry of wrongProvider.data.repeats.slice(3, 5)) {
    assert.match(entry.tape.detail, /model and provider settings/);
    assert.equal(entry.report.state, "complete");
  }
  assert.equal(wrongProvider.data.collected_cost_usd, 0.31);
  rmSync(slots[3].report);
  assert.equal(status("--check").data.collected_cost_usd, 0.31);
  fixtureRun(slots[3]);
  fixtureRun(slots[4]);
  const ready = status("--check");
  assert.equal(ready.code, 0);
  assert.deepEqual(
    ready.data.compare.slice(-6),
    slots.map((slot) => slot.tape),
  );
  assert.equal(ready.data.collected_cost_usd, 0.372);
  const compared = run("./compare_repeats.mjs", ...ready.data.compare.slice(3));
  assert.equal(compared.status, 0, compared.stderr);
  assert.equal(readArtifactJson(finalReport).drivers.length, 2);
  assert.equal(status().data.comparison.state, "present");
  assert.equal(status("--check").data.compare, null);
  console.log("Offline repeat planning and collection checks passed.");
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
