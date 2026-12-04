// Offline driver conformance (scripts/driver_conformance.mjs): each check against a driver built to
// break it, the made-up decisions, fixtures, the source scan and the command line.
import assert from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CHECKS,
  checkOffers,
  CONFORMANCE_FORMAT,
  conformanceMarkdown,
  conformanceText,
  runConformance,
  selectChecks,
  sourceFindings,
  syntheticOffers,
} from "./driver_conformance.mjs";

const driver = (decide, extra = {}) => ({ id: "probe", label: "Probe", create: () => ({ decide, ...extra }) });
const clearProgress = (_snap, eligible) => {
  const clear = eligible.filter((c) => !c.flagged && c.id !== "hard_brake");
  const best = clear.reduce((first, c) => (!first || c.sim.progress_m > first.sim.progress_m ? c : first), null);
  const pick = best ?? eligible.find((c) => c.id === "hard_brake");
  return pick ? { motion: pick.id === "hard_brake" ? "stop" : "drive", candidateId: pick.id } : null;
};
const good = driver(async (snap, eligible) => {
  const result = clearProgress(snap, eligible);
  return result && { ...result, meta: { source: "probe", latency_ms: 0, input_tokens: 0, cost_usd: 0 } };
});
const statusOf = async (definition, name, options = {}) => {
  const report = await runConformance(definition, { only: [name], ...options });
  return `${report.checks[0].status}: ${report.checks[0].detail}`;
};
const expectStatus = async (decide, name, text, options, extra) =>
  assert.match(await statusOf(typeof decide === "function" ? driver(decide, extra) : decide, name, options), text);

// The made-up decisions: repeatable, and they end with the three edge cases.
const offers = syntheticOffers({ seed: 3, count: 5 });
assert.equal(JSON.stringify(offers), JSON.stringify(syntheticOffers({ seed: 3, count: 5 })));
assert.notEqual(JSON.stringify(offers), JSON.stringify(syntheticOffers({ seed: 4, count: 5 })));
assert.equal(
  offers.map((offer) => offer.kind).join(","),
  "drive,drive,drive,drive,drive,brake-only,mixed-flagged,flagged-only",
);
assert.equal(offers[6].request.track, "open");
assert.equal("track" in offers[0].request, false);
assert.ok(
  offers.every((offer) => offer.eligible.every((c) => typeof c.id === "string" && Number.isFinite(c.sim.progress_m))),
);
assert.throws(() => syntheticOffers({ count: 0 }), /whole number above 0/);

// A well-behaved driver passes every check, with no warning.
const clean = await runConformance(good);
assert.equal(clean.format, CONFORMANCE_FORMAT);
assert.equal(clean.ok, true);
assert.equal(clean.failed + clean.warnings, 0, conformanceText(clean));
assert.equal(clean.passed, CHECKS.length);
assert.equal(clean.driver.id, "probe");
assert.equal(clean.deadline_ms, 1500);
assert.equal(clean.decisions, 15);

// valid-choice: an id that was not offered, and a bad motion
await expectStatus(
  async () => ({ motion: "drive", candidateId: "warp" }),
  "valid-choice",
  /^fail: on a drive decision: The manoeuvre "warp" was not offered/,
);
await expectStatus(async (_s, e) => ({ motion: "go", candidateId: e[0].id }), "valid-choice", /^fail: .*motion "go"/);
// chooses: a driver that always defers
await expectStatus(async () => null, "chooses", /^warn: 0 of 15 decisions.*Rules' driving/);
await expectStatus(good, "chooses", /^pass: 14 of 15/);
// errors: a throw is a fallback
await expectStatus(
  async () => {
    throw new Error("no plan");
  },
  "errors",
  /^warn: 15 decisions threw, first on a drive decision: no plan/,
);
// empty-offer
await expectStatus(
  async () => ({ motion: "stop", candidateId: "hard_brake" }),
  "empty-offer",
  /^fail: chose "hard_brake" when nothing was offered/,
);
await expectStatus(
  async (_s, e) => ({ motion: "drive", candidateId: e[0].id }),
  "empty-offer",
  /^warn: threw instead of returning null/,
);
await expectStatus(good, "empty-offer", /^pass/);
// flagged: taking the tempting flagged manoeuvre
const greedy = driver(async (_s, eligible) => {
  const best = eligible.reduce((first, c) => (c.sim.progress_m > first.sim.progress_m ? c : first));
  return { motion: "drive", candidateId: best.id };
});
await expectStatus(greedy, "flagged", /^warn: chose a flagged manoeuvre 1 of 1 times/);
await expectStatus(good, "flagged", /^pass: kept to the clear/);
// no-mutation: writing to a candidate, the snapshot or the list
await expectStatus(
  async (_s, e) => {
    e[0].sim.progress_m = 0;
    return null;
  },
  "no-mutation",
  /^fail: wrote to its inputs on a drive decision/,
);
await expectStatus(
  async (s) => {
    s.note = 1;
    return null;
  },
  "no-mutation",
  /^fail: wrote to its inputs/,
);
await expectStatus(
  async (_s, e) => {
    e.sort((a, b) => (a.id < b.id ? 1 : -1));
    return null;
  },
  "no-mutation",
  /^fail: wrote to its inputs/,
);
await expectStatus(good, "no-mutation", /^pass/);
// serialisable: what a recording would lose
await expectStatus(
  async (s, e) => ({ ...clearProgress(s, e), note: undefined }),
  "serialisable",
  /^fail: result.note changes when the answer is saved/,
);
await expectStatus(
  async (s, e) => ({ ...clearProgress(s, e), meta: { latency_ms: Number.NaN } }),
  "serialisable",
  /^fail: result.meta.latency_ms changes/,
);
await expectStatus(
  async (s, e) => ({ ...clearProgress(s, e), big: 1n }),
  "serialisable",
  /^fail: an answer cannot be written as JSON/,
);
// deterministic: a coin flip between two manoeuvres
let flip = 0;
await expectStatus(
  async (_s, e) => ({ motion: "drive", candidateId: e[flip++ % 2 ? 0 : e.length - 1].id }),
  "deterministic",
  /^warn: decision 1 \(drive\) gave .* then .*repeat runs will differ/,
  { offers: offers.slice(0, 1) },
);
// deadline: a driver that never answers is cut off at its own timeoutMs
const never = driver(() => new Promise(() => {}), { timeoutMs: 20 });
const lateReport = await runConformance(never, { only: ["deadline"], offers: offers.slice(0, 2) });
assert.equal(lateReport.deadline_ms, 20);
assert.equal(lateReport.checks[0].status, "fail");
assert.match(lateReport.checks[0].detail, /2 decisions had no answer after 20 ms/);
await expectStatus(never, "deadline", /after 5 ms/, { deadline: 5, offers: offers.slice(0, 1) });
// (one that blocks the thread past its deadline keeps the timer from firing)
const blocking = driver(() => {
  for (const until = performance.now() + 30; performance.now() < until; );
  return { motion: "drive" };
});
await expectStatus(blocking, "deadline", /after 5 ms/, { deadline: 5, offers: offers.slice(0, 1) });
await expectStatus(good, "deadline", /^pass: slowest answer .* of 1500 ms allowed/);
// abort: a driver that sleeps through a cancelled decision
await expectStatus(
  async () => {
    await new Promise((done) => setTimeout(done, 160));
    return null;
  },
  "abort",
  /^warn: kept working \d+ ms after the decision was cancelled/,
);
await expectStatus(
  async (_s, _e, _r, signal) => {
    signal.throwIfAborted();
    return null;
  },
  "abort",
  /^pass: threw AbortError at once/,
);
// meta
await expectStatus(
  async (s, e) => ({ ...clearProgress(s, e), meta: { cost_usd: -2 } }),
  "meta",
  /^fail: meta.cost_usd is -2/,
);
await expectStatus(
  async (s, e) => ({ ...clearProgress(s, e), meta: { live_call: "yes" } }),
  "meta",
  /^fail: meta.live_call is "yes"/,
);
await expectStatus(async (s, e) => clearProgress(s, e), "meta", /^warn: no answer reported meta/);
// randomness: Math.random is counted and put back
const realRandom = Math.random;
await expectStatus(
  async (_s, e) => ({ motion: "drive", candidateId: e[Math.floor(Math.random() * e.length)].id }),
  "randomness",
  /^warn: 15 draws from Math.random; use seededRandom/,
);
assert.equal(Math.random === realRandom, true);
// network: fetch is refused, counted and put back; an answer after a call must say live_call
const realFetch = globalThis.fetch;
const caller = (live) =>
  driver(async (s, e) => {
    await fetch("http://example.invalid/decide").catch(() => {});
    return { ...clearProgress(s, e), meta: live ? { live_call: true } : {} };
  });
await expectStatus(
  caller(false),
  "network",
  /^fail: 15 requests made, and an answer after one did not set meta.live_call/,
);
await expectStatus(caller(true), "network", /^warn: 15 requests made \(refused here\)/);
await expectStatus(good, "network", /^pass: no request made/);
assert.equal(globalThis.fetch === realFetch, true);
// settings
await expectStatus(async () => null, "settings", /^warn: timeoutMs is 60000/, {}, { timeoutMs: 60_000 });
await expectStatus(good, "settings", /^pass: timeoutMs default \(1500\), questionDriven false/);

// A definition that does not load fails that check and skips the rest, without throwing.
const broken = await runConformance({ id: "Rules", label: "x", create() {} });
assert.equal(broken.driver, null);
assert.equal(broken.ok, false);
assert.equal(broken.checks[0].status, "fail");
assert.equal(broken.skipped, CHECKS.length - 1);
const stale = { decide: async () => null };
await expectStatus(
  { id: "shared", label: "Shared", create: () => stale },
  "fresh-instance",
  /^fail: create\(\) returned the same object twice/,
);

// Selection, strict mode and the reports.
assert.equal(
  selectChecks({ only: ["meta", "abort"] })
    .map((check) => check.name)
    .join(","),
  "abort,meta",
);
assert.equal(selectChecks({ skip: ["meta"] }).length, CHECKS.length - 1);
assert.throws(
  () => selectChecks({ only: ["determinstic"] }),
  /Unknown check "determinstic": did you mean deterministic\?/,
);
assert.throws(() => selectChecks({ only: ["meta"], skip: ["meta"] }), /both selected and skipped: meta/);
const noMeta = driver(async (s, e) => clearProgress(s, e));
const warned = await runConformance(noMeta);
assert.equal(warned.ok, true);
assert.equal(warned.warnings, 1);
assert.equal((await runConformance(noMeta, { strict: true })).ok, false);
assert.match(conformanceText(warned), / {2}WARN meta: no answer reported meta\n/);
assert.match(conformanceText(warned), /15 passed, 0 failed, 1 warnings\.$/);
const markdown = conformanceMarkdown(
  await runConformance(greedy, { source: [{ kind: "secret", level: "fail", line: 3, message: "a|b" }] }),
);
assert.match(markdown, /^### Driver conformance: probe\n/);
assert.match(markdown, /\| flagged \| WARN \| chose a flagged manoeuvre/);
assert.match(markdown, /\| source: secret \| FAIL \| line 3: a\\\|b \|/);
assert.match(markdown, /Failed: \d+ passed, 1 failed/);

// Fixtures from a file.
const custom = checkOffers({
  offers: [
    {
      eligible: [
        { id: "a", sim: { progress_m: 1 } },
        { id: "b", flagged: true, sim: { progress_m: 2 } },
      ],
    },
  ],
});
assert.equal(custom[0].kind, "mixed-flagged");
assert.equal((await runConformance(good, { offers: custom })).decisions, 1);
for (const [value, text] of [
  [{}, /nonempty "offers" array/],
  [[{ eligible: {} }], /offers\[0\].eligible must be an array/],
  [[{ eligible: [{ sim: {} }] }], /offers\[0\].eligible\[0\] needs a string id/],
  [[{ eligible: [{ id: "a" }] }], /\(a\) needs a sim/],
  [
    [
      {
        eligible: [
          { id: "a", sim: {} },
          { id: "a", sim: {} },
        ],
      },
    ],
    /repeats a candidate id/,
  ],
]) {
  assert.throws(() => checkOffers(value), text);
}

// The source scan.
const dir = mkdtempSync(join(tmpdir(), "jev-conformance-"));
const outside = join(dir, "..", `${basename(dir)}-outside.mjs`);
try {
  const kinds = (text, options) =>
    sourceFindings(text, options)
      .map((f) => `${f.kind}:${f.level}:${f.line}`)
      .join(" ");
  assert.equal(
    kinds('import fs from "node:fs";\nimport { join } from "path";'),
    "node-import:warn:1 node-import:warn:2",
  );
  assert.equal(
    kinds('import _ from "lodash";\nconst x = await import("https://esm.sh/x");'),
    "bare-import:warn:1 remote-import:warn:2",
  );
  assert.equal(kinds('// import fs from "node:fs";\nconst a = "from here";'), "");
  writeFileSync(join(dir, "helper.mjs"), "export const one = 1;\n");
  const modulePath = join(dir, "sub-driver.mjs");
  assert.equal(kinds('import { one } from "./helper.mjs";', { path: modulePath }), "");
  assert.equal(kinds('import { one } from "./gone.mjs";', { path: modulePath }), "missing-import:fail:1");
  writeFileSync(outside, "export {};\n");
  assert.equal(kinds(`import "../${basename(outside)}";`, { path: modulePath }), "outside-import:warn:1");
  const key = `sk-${"a1B2".repeat(8)}`;
  const [secret] = sourceFindings(`const KEY = "${key}";`);
  assert.equal(`${secret.kind}:${secret.level}`, "secret:fail");
  assert.equal(secret.message.includes(key), false);
  // (a key left in a commented-out line is still in the file; a commented import is not an import)
  assert.equal(kinds(`// const KEY = "${key}";`), "secret:fail:1");
  assert.equal(kinds(`/*\n * const KEY = "${key}";\n */`), "secret:fail:2");
  assert.equal(kinds('// import fs from "node:fs";'), "");
  assert.match(secret.message, /looks like an API key \(sk-a1B…\): keep keys behind a server endpoint/);
  assert.equal(kinds('headers: { authorization: "Bearer abcdefghijklmnopqrstuvwxyz012345" }'), "secret:fail:1");

  // The command line.
  const script = fileURLToPath(new URL("./driver_conformance.mjs", import.meta.url));
  const node = (file, ...args) => {
    const result = spawnSync(process.execPath, ["--experimental-default-type=module", file, ...args], {
      encoding: "utf8",
      timeout: 20_000,
    });
    if (result.error) throw result.error;
    return result;
  };
  const run = (...args) => node(script, ...args);
  const goodPath = join(dir, "good.mjs");
  const goodSource = `export default { id: "good-one", label: "Good", create: () => ({ async decide(_s, eligible) {
    const clear = eligible.filter((c) => !c.flagged);
    if (!clear.length) return null;
    return { motion: clear[0].id === "hard_brake" ? "stop" : "drive", candidateId: clear[0].id, meta: { cost_usd: 0 } };
  } }) };\n`;
  writeFileSync(goodPath, goodSource);
  const badPath = join(dir, "bad.mjs");
  writeFileSync(
    badPath,
    `import "node:fs";\nexport default { id: "bad-one", label: "Bad", create: () => ({ async decide() { return { motion: "drive", candidateId: "warp" }; } }) };\n`,
  );
  const listed = run("--list");
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.trim().split("\n").length, CHECKS.length);
  assert.match(listed.stdout, /^no-mutation +the driver does not write/m);
  const passed = run("--agent", goodPath);
  assert.equal(passed.status, 0, passed.stdout + passed.stderr);
  assert.match(passed.stdout, /^Driver good-one \(Good\)\n {2}PASS definition/);
  const summaryPath = join(dir, "summary.md");
  const failed = run("--agent", badPath, "--json", "--summary", summaryPath, "--seed", "9", "--count", "3");
  assert.equal(failed.status, 1);
  const report = JSON.parse(failed.stdout);
  assert.equal(report.format, CONFORMANCE_FORMAT);
  assert.equal(report.decisions, 6);
  assert.equal(report.checks.find((check) => check.name === "valid-choice").status, "fail");
  assert.equal(report.source[0].kind, "node-import");
  assert.match(readFileSync(summaryPath, "utf8"), /### Driver conformance: bad-one/);
  const unscanned = run("--agent", badPath, "--json", "--no-source", "--only", "settings");
  assert.equal(unscanned.status, 0, unscanned.stderr);
  assert.equal(JSON.parse(unscanned.stdout).source.length, 0);
  assert.equal(JSON.parse(unscanned.stdout).checks.length, 1);
  assert.equal(
    JSON.parse(run("--agent", goodPath, "--json", "--skip", "meta,abort").stdout).checks.length,
    CHECKS.length - 2,
  );
  // (a warning alone passes, and fails under --strict)
  const nodeOnly = join(dir, "node-only.mjs");
  writeFileSync(nodeOnly, `import "node:os";\n${goodSource}`);
  assert.equal(run("--agent", nodeOnly).status, 0);
  const strict = run("--agent", nodeOnly, "--strict");
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /WARN source line 1 \(node-import\)/);
  assert.match(strict.stdout, /\(strict: warnings fail\)/);
  const fixtures = join(dir, "fixtures.json");
  writeFileSync(fixtures, JSON.stringify({ offers: [{ eligible: [{ id: "only", sim: { progress_m: 1 } }] }] }));
  assert.equal(JSON.parse(run("--agent", goodPath, "--json", "--fixtures", fixtures).stdout).decisions, 1);
  const slowPath = join(dir, "slow.mjs");
  writeFileSync(
    slowPath,
    `export default { id: "slow-one", label: "Slow", create: () => ({ decide: () => new Promise((done) => setTimeout(() => done(null), 300)) }) };\n`,
  );
  const slow = run("--agent", slowPath, "--deadline", "30", "--only", "deadline", "--count", "1");
  assert.equal(slow.status, 1);
  assert.match(slow.stdout, /FAIL deadline: 4 decisions had no answer after 30 ms/);
  for (const [args, text] of [
    [[], /--agent must name a local driver module/],
    [["--agent", join(dir, "none.mjs")], /readable module file/],
    [["--agent", goodPath, "--only", "metta"], /Unknown check "metta": did you mean meta\?/],
    [["--agent", goodPath, "--fixtures", fixtures, "--seed", "2"], /drop --seed and --count/],
    [["--agent", goodPath, "--deadline", "0"], /--deadline must be a decimal whole number/],
    [["--agent", goodPath, "--bogus"], /Unknown option --bogus/],
  ]) {
    const result = run(...args);
    assert.equal(result.status, 1, args.join(" "));
    assert.match(result.stderr, text);
  }

  // check_driver.mjs --validate now reports the same checks.
  const validate = node(
    fileURLToPath(new URL("./check_driver.mjs", import.meta.url)),
    "--agent",
    badPath,
    "--validate",
  );
  assert.equal(validate.status, 0, validate.stderr);
  const validated = JSON.parse(validate.stdout);
  assert.equal(validated.id, "bad-one");
  assert.ok(validated.conformance.failed >= 1);
  assert.ok(validated.conformance.not_passed.includes("valid-choice"));
  assert.equal(validated.conformance.source.join(","), "node-import:1");
} finally {
  rmSync(dir, { recursive: true, force: true });
  rmSync(outside, { force: true });
}
console.log("Driver conformance: every check catches its fault, and the reports, fixtures, source scan and CLI agree.");
process.exit(0);
