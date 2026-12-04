// The driver scaffold (scripts/driver_scaffold.mjs, through check_driver.mjs): every starter template
// loads, keeps the driver contract and does what its description says, and the command's messages
// say what to do next.
import assert from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runConformance, sourceFindings } from "./driver_conformance.mjs";
import {
  defaultLabel,
  nextSteps,
  scaffoldText,
  suggestDriverId,
  TEMPLATES,
  templateNames,
} from "./driver_scaffold.mjs";

const dir = mkdtempSync(join(tmpdir(), "jev-scaffold-"));
const script = fileURLToPath(new URL("./check_driver.mjs", import.meta.url));
const check = (...args) => {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });
  if (result.error) throw result.error;
  return result;
};
const fails = (result, text) => {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, text);
};
const c = (id, sim = {}, extra = {}) => ({
  id,
  sim: { progress_m: 10, end_speed: 8, min_gap_m: 6, lane_err_end: 0, ...sim },
  ...extra,
});
const brake = c("hard_brake", { progress_m: 1, end_speed: 0 });

try {
  assert.equal(templateNames().join(","), "progress,scored,stateful,question-driven,remote");

  // --list-templates
  const listed = check("--list-templates");
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.trim().split("\n").length, 5);
  assert.match(listed.stdout, /^stateful +remembers its last choice/m);
  fails(check("--list-templates", "--agent", "x.mjs"), /takes no other option/);

  // Every template: written by the command, loads, validates and keeps the offline contract.
  const drivers = {};
  for (const name of templateNames()) {
    const path = join(dir, `${name}-pilot.mjs`);
    const made = check("--scaffold", path, "--template", name);
    assert.equal(made.status, 0, made.stderr);
    assert.equal(readFileSync(path, "utf8"), scaffoldText(name, `${name}-pilot`, defaultLabel(`${name}-pilot`)));
    assert.equal(sourceFindings(readFileSync(path, "utf8"), { path }).length, 0, name);
    const { default: definition } = await import(pathToFileURL(path).href);
    assert.equal(definition.id, `${name}-pilot`);
    const report = await runConformance(definition);
    assert.equal(report.failed, 0, `${name}: ${JSON.stringify(report.checks.filter((x) => x.status === "fail"))}`);
    if (name !== "remote") {
      assert.equal(report.checks.find((x) => x.name === "chooses").status, "pass", name);
      assert.equal(report.checks.find((x) => x.name === "flagged").status, "pass", name);
    }
    drivers[name] = definition;
  }
  const ask = (instance, eligible, snap = { limit: 13.9, target: { v: 9 } }, request = { questions: {} }, signal) =>
    instance.decide(snap, eligible, request, signal);

  // scored: the cost prefers the target speed and clearance over raw progress, and reports meta
  const scored = drivers.scored.create();
  const pick = await ask(scored, [
    c("fast_close", { progress_m: 30, end_speed: 13, min_gap_m: 1 }),
    c("on_target", { progress_m: 20, end_speed: 9, min_gap_m: 6 }),
    brake,
  ]);
  assert.equal(pick.candidateId, "on_target");
  assert.equal(pick.meta.source, "scored-pilot");
  assert.equal(await ask(scored, [c("only", {}, { flagged: true })]), null);

  // stateful: keeps its previous choice within the margin, and each create() starts fresh
  const stateful = drivers.stateful.create();
  assert.equal((await ask(stateful, [c("a", { progress_m: 10 }), c("b", { progress_m: 9 })])).candidateId, "a");
  assert.equal((await ask(stateful, [c("a", { progress_m: 10 }), c("b", { progress_m: 11.5 })])).candidateId, "a");
  assert.equal((await ask(stateful, [c("a", { progress_m: 10 }), c("b", { progress_m: 13 })])).candidateId, "b");
  const fresh = drivers.stateful.create();
  assert.equal((await ask(fresh, [c("a", { progress_m: 10 }), c("b", { progress_m: 11.5 })])).candidateId, "b");
  assert.equal((await ask(fresh, [brake])).motion, "stop");

  // question-driven: asked only for questions, and answers the motion question
  const questioned = drivers["question-driven"].create();
  assert.equal(questioned.questionDriven, true);
  const stoppedOffer = [c("stop_at_line", { progress_m: 3, end_speed: 0 })];
  assert.equal((await ask(questioned, stoppedOffer, {}, { questions: { motion: {} } })).motion, "stop");
  assert.equal((await ask(questioned, stoppedOffer, {}, { questions: { vector: {} } })).motion, "drive");
  assert.equal((await ask(questioned, [c("go")], {}, { questions: { motion: {} } })).motion, "drive");

  // remote: posts the offer, marks the call, and a failed call still carries its measurements
  const remote = drivers.remote.create();
  assert.equal(remote.timeoutMs, 5000);
  const realFetch = globalThis.fetch;
  try {
    let posted;
    globalThis.fetch = async (url, options) => {
      posted = { url, body: JSON.parse(options.body), signal: options.signal };
      return { ok: true, json: async () => ({ candidate: "b" }) };
    };
    const signal = new AbortController().signal;
    const answer = await ask(remote, [c("a"), c("b")], {}, { state: { speed: 3 } }, signal);
    assert.equal(answer.candidateId, "b");
    assert.equal(answer.meta.live_call, true);
    assert.ok(answer.meta.latency_ms >= 0);
    assert.equal(posted.body.options.join(","), "a,b");
    assert.equal(posted.body.state.speed, 3);
    assert.equal(posted.signal === signal, true);
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    await assert.rejects(ask(remote, [c("a")], {}, {}), (error) => {
      assert.match(error.message, /HTTP 503/);
      assert.equal(error.meta.live_call, true);
      return true;
    });
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ candidate: "zzz" }) });
    await assert.rejects(ask(remote, [c("a")], {}, {}), /chose "zzz", which was not offered/);
    globalThis.fetch = async () => {
      throw Object.assign(new Error("cancelled"), { name: "AbortError" });
    };
    await assert.rejects(ask(remote, [c("a")], {}, {}), (error) => error.name === "AbortError" && !error.meta);
  } finally {
    globalThis.fetch = realFetch;
  }

  // The default template is still the progress starter, and an unknown one names the choices.
  const plain = join(dir, "new-driver.mjs");
  const created = check("--scaffold", plain);
  assert.equal(created.status, 0, created.stderr);
  assert.equal(readFileSync(plain, "utf8"), TEMPLATES.progress.text("new-driver", "New driver"));
  fails(
    check("--scaffold", join(dir, "x.mjs"), "--template", "fancy"),
    /Unknown --template "fancy": use progress, scored, stateful, question-driven, remote\./,
  );
  assert.equal(existsSync(join(dir, "x.mjs")), false);

  // What to run next, and a readable default label.
  assert.match(created.stdout, /^Created .*new-driver\.mjs\nNext:\n/);
  for (const step of nextSteps(plain)) assert.ok(created.stdout.includes(step), step);
  assert.equal(nextSteps(plain).length, 3);
  assert.match(nextSteps(plain)[1], /driver_conformance\.mjs --agent /);
  const validated = check("--agent", plain, "--validate");
  assert.equal(validated.status, 0, validated.stderr);
  assert.equal(JSON.parse(validated.stdout).label, "New driver");
  assert.equal(defaultLabel("my-driver_v2"), "My driver v2");
  assert.equal(defaultLabel("x"), "X");

  // An existing file, a missing folder and a file name that is not an id each say what to do.
  fails(
    check("--scaffold", plain),
    /new-driver\.mjs already exists \(EEXIST\): choose another path, or delete it first\./,
  );
  fails(check("--scaffold", join(dir, "missing", "a.mjs")), /The folder .*missing does not exist: create it first\./);
  fails(
    check("--scaffold", join(dir, "My Driver v2.mjs")),
    /A local driver id needs .* Pass --id my-driver-v2 to keep this file name\./,
  );
  assert.equal(existsSync(join(dir, "My Driver v2.mjs")), false);
  const named = check("--scaffold", join(dir, "My Driver v2.mjs"), "--id", "my-driver-v2");
  assert.equal(named.status, 0, named.stderr);
  fails(check("--scaffold", join(dir, "b.mjs"), "--id", "Bad Id"), /^A local driver id needs[^P]*$/);
  for (const [name, id] of [
    ["My Driver v2.mjs", "my-driver-v2"],
    ["2fast.js", "fast"],
    ["__x__", "x__"],
    ["rules.mjs", "rules"],
    ["???", "my-driver"],
    [`${"a".repeat(60)}.mjs`, "a".repeat(40)],
  ]) {
    assert.equal(suggestDriverId(name), id);
  }

  // --print writes nothing and prints the module, with an id made from the file name.
  const printed = check("--scaffold", join(dir, "Printed One.mjs"), "--template", "stateful", "--print");
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout, scaffoldText("stateful", "printed-one"));
  assert.equal(existsSync(join(dir, "Printed One.mjs")), false);
  assert.equal(
    check("--scaffold", plain, "--print", "--id", "other", "--label", "Other one").stdout,
    scaffoldText("progress", "other", "Other one"),
  );
  fails(check("--print", "--agent", plain), /require --scaffold, as do --template and --print/);
  fails(check("--template", "scored", "--agent", plain), /require --scaffold/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Driver scaffold: five templates load and keep the contract, and the command explains itself.");
process.exit(0);
