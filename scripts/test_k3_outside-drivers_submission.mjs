// Offline submission tools (scripts/submission_tools.mjs and the new driver_submission.mjs commands):
// unpack, size, summary, diff, checklist, audit, doctor, the publish dry run and the clearer messages.
// Every bundle here is made up; nothing is replayed and no server runs.
import assert from "./safe_assert.mjs";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { suiteDefinition } from "./canonical_suite.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";
import {
  auditSubmissions,
  bundleDiff,
  bundleSizes,
  checklist,
  decisionShares,
  failureTally,
  handleProblem,
  nearestWord,
  placement,
  privacyFindings,
  PUBLISHED_FORMAT,
  sizeProblem,
  suggestHandle,
} from "./submission_tools.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-k3-submission-"));
const repoRoot = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const fixtureRepo = join(temp, "checkout");
const script = fileURLToPath(new URL("./driver_submission.mjs", import.meta.url));
const gitEnv = checkoutGitEnvironment();
const git = (...args) => execFileSync("git", args, { cwd: fixtureRepo, env: gitEnv, encoding: "utf8" }).trim();
const run = (...args) => {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    cwd: repoRoot,
    env: gitEnv,
    encoding: "utf8",
    timeout: 20_000,
  });
  if (result.error) throw result.error;
  return result;
};
const ok = (result) => {
  assert.equal(result.status, 0, result.stderr + result.stdout);
  return result.stdout.replace(/\n$/, "");
};
const fails = (result, text) => {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, text);
};
const save = (name, data) => {
  const file = join(temp, name);
  const bytes = Buffer.from(JSON.stringify(data));
  writeFileSync(file, name.endsWith(".gz") ? gzipSync(bytes) : bytes);
  return file;
};
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fingerprint = "0123456789abcdef";

try {
  mkdirSync(join(fixtureRepo, "scripts"), { recursive: true });
  writeFileSync(join(fixtureRepo, "scripts", "arena_node.mjs"), 'throw new Error("never run here");\n');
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
    "Fixture",
  );
  const commit = git("rev-parse", "HEAD");

  // A two-drive custom bundle: door-zone passes, right-on-red fails with a collision.
  function makeBundle({ passes = [true, false], dirty = false, track = "open", note = null } = {}) {
    const arena = { set: "challenges", ids: ["door-zone", "right-on-red"], track };
    const manifest = {
      format: "jev-run-manifest/2",
      source_commit: commit,
      source_dirty: dirty,
      engine: `node ${process.version}`,
      engine_version: process.versions.v8,
      driver: "test-driver",
      model: null,
      track,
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
    const shares = [
      { decisions: 10, model_share: 0.8, local_share: 0.2, fallback_share: 0 },
      { decisions: 30, model_share: 0.5, local_share: 0.1, fallback_share: 0.4 },
    ];
    const results = arena.ids.map((challenge, i) => ({
      challenge,
      ...manifest.suite.drives[challenge],
      suite_version: "custom",
      track,
      pass: passes[i],
      failures: passes[i] ? [] : ["collision"],
      time_s: i + 10,
      ...(track === "open" ? { flagged_choices: 0 } : {}),
      ...shares[i],
    }));
    const report = {
      manifest,
      suite_version: "custom",
      summary: {
        brain: manifest.driver,
        set: arena.set,
        engine: manifest.engine,
        track,
        drives: 2,
        passed: passes.filter(Boolean).length,
        ...(track === "open" ? { flagged_choices: 0 } : {}),
        cost_usd: 0,
      },
      results,
    };
    const recording = {
      format: "jev-local-recording/1",
      header: {
        driver: manifest.driver,
        engine: manifest.engine,
        manifest,
        arena,
        suite_version: "custom",
        maps: { kitsilano: fingerprint },
        behaviors: Object.fromEntries(arena.ids.map((id) => [id, { questionDriven: false, timeoutMs: null }])),
      },
      results: Object.fromEntries(
        results.map((row) => [row.challenge, { ...row, mode: "lockstep", result_sha: fingerprint }]),
      ),
      drives: {
        "door-zone": { first: [{ response: { answer: note } }] },
        "right-on-red": { second: [{ timeout: true }, { response: { failure: { message: "example failure" } } }] },
      },
    };
    return { format: "jev-submission/1", report, recording };
  }
  const bundle = makeBundle();
  const reportPath = save("report.json", bundle.report);
  const tapePath = save("tape.json.gz", bundle.recording);

  // pack: the checksum to quote, and a plain message when the file is already there
  const bundlePath = join(temp, "bundle.json.gz");
  const packed = ok(run("pack", "--recording", tapePath, "--report", reportPath, "--out", bundlePath, "--check"));
  const bundleSha = digest(readFileSync(bundlePath));
  assert.match(packed, /^Packed 2 drives to .*bundle\.json\.gz\.\n/);
  assert.ok(packed.includes(`SHA-256: ${bundleSha} (${readFileSync(bundlePath).length} bytes)`));
  ok(run("inspect", "--bundle", bundlePath, "--expect-sha256", bundleSha));
  fails(
    run("pack", "--recording", tapePath, "--report", reportPath, "--out", bundlePath),
    /--out .*bundle\.json\.gz already exists \(EEXIST\): name a new file\./,
  );

  // unpack: the two parts come back as they went in
  const [tapeOut, reportOut] = [join(temp, "out-tape.json.gz"), join(temp, "out-report.json")];
  assert.match(
    ok(run("unpack", "--bundle", bundlePath, "--recording", tapeOut, "--report", reportOut)),
    /Unpacked 2 drives/,
  );
  assert.equal(JSON.stringify(readArtifactJson(tapeOut)), JSON.stringify(bundle.recording));
  assert.equal(JSON.stringify(readArtifactJson(reportOut)), JSON.stringify(bundle.report));
  fails(
    run("unpack", "--bundle", bundlePath, "--recording", tapeOut, "--report", reportOut),
    /already exists \(EEXIST\)/,
  );
  fails(run("unpack", "--bundle", bundlePath, "--recording", "x.json", "--report", "x.json"), /need different files/);
  fails(run("unpack", "--bundle", bundlePath), /unpack needs --recording/);

  // inspect --failures and --shares
  const inspected = JSON.parse(ok(run("inspect", "--bundle", bundlePath, "--json", "--failures", "--shares")));
  assert.equal(
    JSON.stringify(inspected.failed_drives),
    '[{"id":"right-on-red","map":"kitsilano","failures":["collision"]}]',
  );
  assert.equal(JSON.stringify(inspected.failure_tally), '[{"reason":"collision","drives":1}]');
  assert.equal(
    JSON.stringify(inspected.decision_shares),
    '{"drives_reporting":2,"drives_silent":0,"decisions":40,"model_share":0.575,"local_share":0.125,"fallback_share":0.3}',
  );
  const inspectText = ok(run("inspect", "--bundle", bundlePath, "--failures", "--shares"));
  assert.match(inspectText, /^Failed right-on-red \(kitsilano\): collision$/m);
  assert.match(inspectText, /^Failure reasons: collision ×1$/m);
  assert.match(inspectText, /^Decisions: 40 over 2 drives; the driver 57\.5%, local 12\.5%, Rules fallback 30\.0%\.$/m);
  assert.equal("failed_drives" in JSON.parse(ok(run("inspect", "--bundle", bundlePath, "--json"))), false);
  assert.equal(decisionShares([{ pass: true }]).model_share, null);
  assert.equal(decisionShares([{ decisions: 4, model_share: 1 }, { pass: true }]).drives_silent, 1);
  assert.equal(
    JSON.stringify(
      failureTally([
        { pass: false, failures: ["red_light", "collision"] },
        { pass: false, failures: ["collision"] },
        { pass: true, failures: [] },
      ]),
    ),
    '[{"reason":"collision","drives":2},{"reason":"red_light","drives":1}]',
  );

  // size: what publishing adds, against a budget
  const sizes = bundleSizes(bundle);
  assert.equal(sizes.total_bytes, sizes.tape_gz_bytes + sizes.report_bytes);
  assert.equal(sizes.drives.map((drive) => drive.id).join(","), "right-on-red,door-zone");
  assert.equal(sizes.drives[0].answers, 2);
  const sized = JSON.parse(ok(run("size", "--bundle", bundlePath, "--json")));
  assert.equal(sized.format, "jev-submission-size/1");
  assert.equal(sized.budget_kib, 1024);
  assert.equal(sized.total_bytes, sizes.total_bytes);
  assert.match(
    ok(run("size", "--bundle", bundlePath)),
    /^Publishing adds [\d.]+ KiB to the repository \(budget 1024 KiB\):\n {2}tape /,
  );
  const bulky = makeBundle({ note: { text: Array.from({ length: 400 }, (_, i) => digest(String(i))).join("") } });
  const bulkyPath = save("bulky.json.gz", bulky);
  const over = run("size", "--bundle", bulkyPath, "--max-kib", "4", "--check");
  assert.equal(over.status, 1, over.stdout);
  assert.match(over.stdout, /over the 4 KiB budget; the largest drive is door-zone\./);
  assert.equal(run("size", "--bundle", bulkyPath, "--max-kib", "4").status, 0);
  assert.equal(run("size", "--bundle", bulkyPath, "--check").status, 0);
  fails(run("size", "--bundle", bundlePath, "--max-kib", "0"), /--max-kib must be a whole number of KiB above 0/);
  assert.equal(sizeProblem({ total_bytes: 10, total_kib: 0, drives: [] }, 1), null);
  assert.throws(() => sizeProblem(sizes, -1), /above 0/);

  // summary: a card for a pull request
  const card = ok(run("summary", "--bundle", bundlePath, "--submitter", "driving-team"));
  for (const line of [
    "### Submission: test-driver",
    "| Submitter | @driving-team |",
    "| Track | open |",
    "| Suite | custom (leaderboard: Custom runs) |",
    "| Drives passed | 1 of 2 |",
    `| Bundle SHA-256 | \`${bundleSha}\` |`,
    `| Source | \`${commit}\` |`,
    "| right-on-red | collision |",
  ]) {
    assert.ok(card.includes(line), line);
  }
  assert.match(card, /\| Repository growth \| [\d.]+ KiB \(budget 1024 KiB\) \|/);
  assert.equal(ok(run("summary", "--bundle", bundlePath)).includes("Submitter"), false);
  const cardPath = join(temp, "card.md");
  assert.match(ok(run("summary", "--bundle", bundlePath, "--out", cardPath)), /Summary written/);
  assert.match(readFileSync(cardPath, "utf8"), /^### Submission: test-driver\n/);
  fails(run("summary", "--bundle", bundlePath, "--out", cardPath), /already exists \(EEXIST\)/);
  fails(run("summary", "--bundle", bundlePath, "--out", join(temp, "card.txt")), /must end in \.md/);
  fails(run("summary", "--bundle", bundlePath, "--submitter", "@Driving Team"), /\(for example, driving-team\)/);
  const allPassPath = save("all-pass.json.gz", makeBundle({ passes: [true, true] }));
  assert.match(ok(run("summary", "--bundle", allPassPath)), /Every drive passed\./);

  // diff: what moved between two bundles
  const afterPath = save("after.json.gz", makeBundle({ passes: [false, true] }));
  const moved = JSON.parse(ok(run("diff", "--bundle", bundlePath, "--against", afterPath, "--json")));
  assert.equal(moved.format, "jev-submission-diff/1");
  assert.equal(moved.regressions.join(","), "door-zone");
  assert.equal(moved.fixes.join(","), "right-on-red");
  assert.equal(moved.unchanged, 0);
  assert.equal(moved.comparable, true);
  const movedText = ok(run("diff", "--bundle", bundlePath, "--against", afterPath));
  assert.match(movedText, /^ {2}door-zone: PASS -> FAIL \(collision\)$/m);
  assert.match(movedText, /1 regressions, 1 fixes\.$/);
  assert.equal(run("diff", "--bundle", bundlePath, "--against", afterPath, "--check").status, 1);
  const sameRun = run("diff", "--bundle", bundlePath, "--against", bundlePath, "--check");
  assert.match(ok(sameRun), /Passed 1 before and 1 after; 2 drives unchanged\.\n0 regressions, 0 fixes\./);
  assert.equal(run("diff", "--bundle", bundlePath, "--against", allPassPath, "--check").status, 0);
  const guarded = makeBundle({ track: "guarded" });
  const crossTrack = bundleDiff(bundle, guarded);
  assert.equal(crossTrack.comparable, false);
  assert.equal(crossTrack.manifest.map((entry) => entry.field).join(","), "track");
  const shorter = structuredClone(bundle);
  shorter.report.results.pop();
  assert.equal(bundleDiff(bundle, shorter).removed.join(","), "right-on-red");
  assert.equal(bundleDiff(shorter, bundle).added.join(","), "right-on-red");
  fails(run("diff", "--bundle", bundlePath), /diff needs --against/);

  // checklist: every item a maintainer looks at
  const list = JSON.parse(ok(run("checklist", "--bundle", bundlePath, "--checkout", fixtureRepo, "--json", "--check")));
  assert.equal(list.format, "jev-submission-checklist/1");
  assert.equal(list.ready, true);
  assert.equal(
    list.items.map((item) => `${item.name}=${item.status}`).join(" "),
    "clean-source=pass finished=pass lockstep=pass suite=note own-decisions=pass size=pass privacy=pass replay-here=pass",
  );
  assert.match(list.items[3].detail, /^listed under Custom runs \(set/);
  assert.equal(list.placement.section, "Custom runs");
  const here = ok(run("checklist", "--bundle", bundlePath));
  assert.match(here, /^\[~\] replay-here: this checkout or runtime differs \(source_commit/m);
  assert.match(here, /^\[x\] clean-source: recorded on commit /m);
  assert.match(here, /Ready to verify and send\.$/);
  const dirtyPath = save("dirty.json.gz", makeBundle({ dirty: true, note: { contact: "driver@example.org" } }));
  const notReady = run("checklist", "--bundle", dirtyPath, "--check");
  assert.equal(notReady.status, 1, notReady.stdout);
  assert.match(notReady.stdout, /^\[ \] clean-source: record on a clean checkout/m);
  assert.match(
    notReady.stdout,
    /^\[ \] privacy: found email at recording\.drives\.door-zone\.first\[0\]\.response\.answer\.contact$/m,
  );
  assert.match(notReady.stdout, /Not ready: fix the unticked items first\.\n$/);
  assert.equal(run("checklist", "--bundle", dirtyPath).status, 0);
  const mostlyRules = structuredClone(bundle);
  for (const row of mostlyRules.report.results)
    Object.assign(row, { model_share: 0.1, local_share: 0, fallback_share: 0.9 });
  assert.match(
    checklist(mostlyRules).items.find((item) => item.name === "own-decisions").detail,
    /Rules made 90\.0% of the decisions/,
  );
  assert.equal(checklist(bundle, { maxKib: 0.001 }).ready, false);
  const realtime = structuredClone(bundle);
  realtime.recording.results["door-zone"].mode = "realtime";
  assert.match(checklist(realtime).items[2].detail, /not recorded in lockstep: door-zone/);

  // placement: a complete numbered suite ranks; anything else is a custom run
  const v2 = suiteDefinition("v2");
  const v2Report = {
    suite_version: "v2",
    manifest: {
      suite: { kind: "arena", set: "all", drives: v2.arena.drives },
      maps: Object.fromEntries(Object.entries(v2.maps).map(([id, sha]) => [id, { fingerprint: sha }])),
    },
    results: Object.entries(v2.arena.drives).map(([challenge, drive]) => ({ challenge, ...drive, pass: true })),
  };
  assert.equal(
    JSON.stringify(placement(v2Report)),
    '{"section":"suite v2","ranked":true,"declared":"v2","eligible":"v2","why":[]}',
  );
  const partial = { ...v2Report, results: v2Report.results.slice(1) };
  assert.equal(placement(partial).section, "Custom runs");
  assert.equal(placement(partial).why.length, 1);
  assert.equal(placement(bundle.report).ranked, false);

  // privacy: what should not leave the machine
  const finds = privacyFindings({
    a: `sk-${"x9".repeat(15)}`,
    b: ["/home/alex/agents/mine.mjs"],
    c: { d: "write to someone@example.com" },
    e: "C:\\Users\\Sam\\agent.mjs",
    f: "Bearer abcdefghijklmnopqrstuvwxyz0123",
    g: "nothing here, and an @handle is fine",
  });
  assert.equal(
    finds.map((f) => `${f.kind}@${f.path}`).join(" "),
    "api-key@a home-path@b[0] email@c.d home-path@e bearer-token@f",
  );
  assert.equal(finds[0].sample, "sk-x9x9x…");
  assert.equal(privacyFindings(["a@b.co", "c@d.co", "e@f.co"], { limit: 2 }).length, 2);
  assert.equal(privacyFindings(bundle).length, 0);

  // publish --dry-run: every check before the replay, and nothing written
  const target = "data/submissions/2026-12-03/k3-dry-run.json";
  const dry = ok(run("publish", "--bundle", bundlePath, "--submitter", "driving-team", "--out", target, "--dry-run"));
  assert.match(dry, /^Dry run: nothing written and no replay run\.\nWould write .*k3-dry-run\.json \(\d+ bytes\)\n/);
  assert.match(dry, /k3-dry-run\.json\.gz \(\d+ bytes\) for @driving-team\./);
  assert.match(dry, /replays all 2 drives first/);
  assert.equal(existsSync(join(repoRoot, "data", "submissions", "2026-12-03")), false);
  fails(
    run("publish", "--bundle", dirtyPath, "--submitter", "driving-team", "--out", target, "--dry-run"),
    /must name a clean source commit/,
  );
  fails(
    run("publish", "--bundle", bundlePath, "--submitter", "driving-team", "--out", "pilot.json", "--dry-run"),
    /under data\/submissions\/YYYY-MM-DD/,
  );
  fails(
    run("publish", "--bundle", bundlePath, "--submitter", "@Driving Team", "--out", target, "--dry-run"),
    /Use a submitter handle with 1–39 lowercase letters, digits, hyphens or underscores \(for example, driving-team\)\./,
  );

  // handles
  for (const [given, suggestion] of [
    ["@Driving Team", "driving-team"],
    ["  Mixed_Case-7 ", "mixed_case-7"],
    ["--x--", "x"],
    ["@@@", null],
    ["ok-handle", "ok-handle"],
  ]) {
    assert.equal(suggestHandle(given), suggestion);
  }
  assert.equal(handleProblem("ok-handle"), null);
  assert.match(handleProblem("@@@"), /underscores\.$/);

  // audit: the published submissions, without replaying them
  const store = join(temp, "submissions");
  const day = join(store, "2026-11-23");
  mkdirSync(day, { recursive: true });
  const publishAs = (name, source, overrides = {}) => {
    const tape = gzipSync(`${JSON.stringify(source.recording)}\n`);
    writeFileSync(join(day, `${name}.gz`), tape);
    const published = {
      format: PUBLISHED_FORMAT,
      submitter: "driving-team",
      recording_sha256: digest(tape),
      report: source.report,
      ...overrides,
    };
    writeFileSync(join(day, name), JSON.stringify(published));
  };
  publishAs("my-driver-open.json", bundle);
  const cleanAudit = JSON.parse(ok(run("audit", "--dir", store, "--json")));
  assert.equal(cleanAudit.format, "jev-submission-audit/1");
  assert.equal(cleanAudit.findings.length, 0);
  assert.equal(
    JSON.stringify(cleanAudit.submissions),
    '[{"file":"2026-11-23/my-driver-open.json","date":"2026-11-23","submitter":"driving-team","driver":"test-driver","track":"open","suite_version":"custom","drives":2,"passed":1,"tape_verified":true}]',
  );
  assert.match(ok(run("audit", "--dir", store)), /tape verified\n1 published submissions, 0 problems\.$/);
  publishAs("again.json", bundle); // the same driver, track and suite on the same day
  publishAs("forged.json", guarded, { recording_sha256: "0".repeat(64) });
  publishAs("shouty.json", makeBundle({ track: "guarded", passes: [true, true] }), { submitter: "Driving Team" });
  writeFileSync(join(day, "orphan.json.gz"), gzipSync("{}"));
  writeFileSync(join(day, "notes.txt"), "x");
  writeFileSync(join(day, "other.json"), JSON.stringify({ format: "something-else" }));
  writeFileSync(
    join(day, "lonely.json"),
    JSON.stringify({ format: PUBLISHED_FORMAT, submitter: "a", report: bundle.report }),
  );
  mkdirSync(join(store, "2026-02-30"));
  writeFileSync(join(store, "stray.json"), "{}");
  const messy = run("audit", "--dir", store);
  assert.equal(messy.status, 1, messy.stderr);
  for (const line of [
    "PROBLEM 2026-02-30: the folder is not a calendar date (YYYY-MM-DD)",
    "PROBLEM stray.json: expected only dated folders here",
    "PROBLEM 2026-11-23/orphan.json.gz: a tape with no report beside it",
    "PROBLEM 2026-11-23/notes.txt: not a report (.json) or a tape (.json.gz)",
    "PROBLEM 2026-11-23/other.json: expected the format jev-published-submission/1",
    "PROBLEM 2026-11-23/lonely.json: its tape lonely.json.gz is missing",
    "PROBLEM 2026-11-23/shouty.json: the submitter handle is not valid",
    "PROBLEM 2026-11-23/my-driver-open.json: repeats again.json (test-driver/open/custom) on the same day",
  ]) {
    assert.ok(messy.stdout.includes(line), line);
  }
  assert.match(
    messy.stdout,
    /PROBLEM 2026-11-23\/forged\.json: the tape's SHA-256 is [0-9a-f]{64}, not the 0{64} the report names/,
  );
  assert.equal(
    auditSubmissions(store).submissions.find((entry) => entry.file.endsWith("forged.json")).tape_verified,
    false,
  );
  assert.match(ok(run("audit", "--dir", join(temp, "nowhere"))), /^0 published submissions, 0 problems\.$/m);
  assert.throws(() => auditSubmissions(reportPath), /is not a folder/);
  ok(run("audit")); // this checkout's own data/submissions, if any, is sound

  // doctor: the machine, before recording or verifying
  const major = Number(process.versions.node.split(".")[0]);
  const healthy = run("doctor", "--checkout", fixtureRepo, "--json");
  const doctor = JSON.parse(healthy.stdout);
  assert.equal(doctor.format, "jev-submission-doctor/1");
  assert.equal(doctor.items.map((item) => item.name).join(","), "node,checkout,runner");
  assert.equal(doctor.items[0].ok, major === 22);
  assert.equal(doctor.items[1].ok, true);
  assert.equal(doctor.items[1].detail, `clean at ${commit.slice(0, 12)}`);
  assert.equal(doctor.items[2].ok, true);
  assert.equal(healthy.status, doctor.ok ? 0 : 1);
  writeFileSync(join(fixtureRepo, "untracked.txt"), "x");
  const unclean = run("doctor", "--checkout", fixtureRepo, "--port", "1");
  assert.equal(unclean.status, 1);
  assert.match(unclean.stdout, /^FIX {2}checkout: .* has uncommitted or untracked files/m);
  assert.match(unclean.stdout, /^FIX {2}server: Cannot reach the Jev server at http:\/\/127\.0\.0\.1:1\/bench/m);
  assert.match(unclean.stdout, /Fix the items marked FIX first\.\n$/);
  const bare = run("doctor", "--checkout", temp);
  assert.match(bare.stdout, /^FIX {2}checkout: .* is not the top of a git checkout$/m);
  assert.match(bare.stdout, /^FIX {2}runner: no Arena runner at /m);

  // Commands: a near miss is named, and each command has its own help
  fails(
    run("verfy", "--bundle", bundlePath),
    /^Submission could not be processed: Unknown command "verfy": did you mean verify\?\nUsage: /,
  );
  fails(run("zzzzzz"), /Unknown command "zzzzzz"\.\nUsage: /);
  assert.equal(nearestWord("chekclist", ["checklist", "size"]), "checklist");
  assert.equal(nearestWord("zzzzzz", ["checklist", "size"]), null);
  const usage = ok(run("help"));
  assert.equal(usage, ok(run("--help")));
  for (const command of [
    "pack",
    "unpack",
    "inspect",
    "checklist",
    "size",
    "summary",
    "diff",
    "preflight",
    "verify",
    "publish",
    "audit",
    "doctor",
  ])
    assert.match(usage, new RegExp(`^  ${command}(?: |$)`, "m"), command);
  const sizeHelp = ok(run("help", "size"));
  assert.equal(sizeHelp.trim().split("\n").length, 2);
  assert.match(sizeHelp, /^Usage: .*\n {2}size --bundle /);
  assert.equal(ok(run("size", "--help")), sizeHelp);
  assert.equal(ok(run("help", "preflight")).trim().split("\n").length, 3);
  fails(run("help", "sise"), /Unknown command "sise": did you mean size\?/);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(
  "Submission tools: unpack, size, summary, diff, checklist, audit, doctor and the dry run agree with the bundle.",
);
process.exit(0);
