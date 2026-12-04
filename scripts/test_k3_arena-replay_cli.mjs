// scripts/arena_node.mjs, third-thousand batch: the report helpers (scripts/arena_reports.mjs) as
// pure functions, the modes that answer without a server, and whole runs with Rules against a small
// stand-in server that serves the session page and the committed map packs: CSV, JUnit, evaluation
// export, traces, shards, order, repeat, checkpoint and resume, stop limits and the dry run.
// node --experimental-default-type=module scripts/test_k3_arena-replay_cli.mjs
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "./safe_assert.mjs";
import {
  DRIVE_CSV_HEADERS,
  annotationLines,
  driveCsv,
  evaluationExport,
  explainDrive,
  failureLine,
  groupCounts,
  junitXml,
  listCsv,
  orderDrives,
  parseShard,
  positiveNumber,
  resumeState,
  setsOverview,
  shardSelection,
  slowestDrives,
  stopReason,
  suggestIds,
  tapeDriveRows,
  unknownDriveMessage,
} from "./arena_reports.mjs";
import { ARENA_SETS } from "./arena_tape.mjs";
import { readPreparedMap } from "./drive_lab_maps.mjs";
import { validateEvaluation } from "../static/js/lab/history.js";

const script = fileURLToPath(new URL("./arena_node.mjs", import.meta.url));
const directory = mkdtempSync(join(tmpdir(), "k3-arena-cli-"));
const out = (name) => join(directory, name);

let checks = 0;
async function test(label, fn) {
  await fn();
  checks++;
  console.log(`✓ ${label}`);
}

const r = (challenge, pass, extra = {}) => ({
  challenge,
  map: "toronto",
  brain: "rules",
  mode: "lockstep",
  pass,
  stopped: false,
  arrived: pass,
  failures: pass ? [] : ["collision"],
  time_s: 30,
  decisions: 150,
  hard_brakes: 0,
  collisions: pass ? 0 : 1,
  cost_usd: 0,
  wall_ms: 1500,
  version: 1,
  ...extra,
});

await test("a shard is INDEX/COUNT, and the shards of a selection are disjoint and cover it in order", () => {
  assert.deepEqual(parseShard("2/4"), { index: 2, count: 4 });
  for (const bad of ["0/4", "5/4", "2", "2/65", "a/b", "1/0", undefined])
    assert.throws(() => parseShard(bad), /--shard needs INDEX\/COUNT/);
  const ids = Array.from({ length: 10 }, (_, i) => `d${i}`);
  const shards = [1, 2, 3].map((index) => shardSelection(ids, { index, count: 3 }));
  assert.deepEqual(shards[1], ["d1", "d4", "d7"]);
  assert.deepEqual(shards.flat().sort(), [...ids].sort());
  assert.equal(new Set(shards.flat()).size, 10);
});

await test("the run order is the set's, reversed, or the same shuffle for the same seed", () => {
  const ids = Array.from({ length: 12 }, (_, i) => `d${i}`);
  assert.deepEqual(orderDrives(ids), ids);
  assert.deepEqual(orderDrives(ids, "reverse"), [...ids].reverse());
  const shuffled = orderDrives(ids, "shuffle:7");
  assert.deepEqual(shuffled, orderDrives(ids, "shuffle:7"));
  assert.notDeepEqual(shuffled, ids);
  assert.notDeepEqual(shuffled, orderDrives(ids, "shuffle:8"));
  assert.deepEqual([...shuffled].sort(), [...ids].sort());
  for (const bad of ["shuffle", "shuffle:x", "random", "shuffle:-1"])
    assert.throws(() => orderDrives(ids, bad), /--order needs set, reverse or shuffle:SEED/);
});

await test("a mistyped drive ID gets the nearest known IDs", () => {
  const ids = ["four-way-stop", "right-on-red", "door-zone", "school-bus", "school-zone"];
  assert.deepEqual(suggestIds("four-way-stp", ids), ["four-way-stop"]);
  assert.deepEqual(suggestIds("school", ids), ["school-bus", "school-zone"]);
  assert.deepEqual(suggestIds("zebra", ids), []);
  assert.equal(
    unknownDriveMessage(["door-zon", "zebra"], ids, "challenges"),
    "No drive door-zon, zebra in challenges. Did you mean door-zone for door-zon?",
  );
});

await test("group counts, the sets overview and a drive's explanation read from the definitions", () => {
  const drives = [
    { id: "a", title: "A", map: "toronto", weather: "dry", time: "noon", seed: 1, hazard: "door", park: true },
    { id: "b", title: "B", map: "toronto", weather: "snow", time: "night", seed: 2, version: 3, limit_s: 240 },
    { id: "c", title: "C", map: "calgary", weather: "dry", time: "noon", seed: 3 },
  ];
  assert.deepEqual(
    groupCounts(drives, (d) => d.map),
    [
      ["toronto", 2],
      ["calgary", 1],
    ],
  );
  assert.deepEqual(
    groupCounts(drives, (d) => d.hazard),
    [
      ["(none)", 2],
      ["door", 1],
    ],
  );
  assert.deepEqual(setsOverview({ all: drives, none: [] }), [
    { set: "all", drives: 3, maps: 2, parking: 1 },
    { set: "none", drives: 0, maps: 0, parking: 0 },
  ]);
  const text = explainDrive(
    { ...drives[1], description: "A narrow street.", lesson: "Wait.", roadTest: true },
    { region: "Ontario", place: "Toronto" },
  );
  assert.deepEqual(text.split("\n"), [
    "b: B",
    "  A narrow street.",
    "  Lesson: Wait.",
    "  Map: toronto (Toronto, Ontario)",
    "  Conditions: snow · night · seed 2 · version 3 · limit 240 s",
    "  Hazard: none · difficulty: unrated · road test",
    "  Options on: roadTest",
  ]);
  assert.equal(
    listCsv([{ id: "a", title: 'A, "quoted"', map: "toronto", region: "Ontario", weather: "dry", park: true }]),
    'id,title,map,region,weather,hazard,difficulty,park\r\na,"A, ""quoted""",toronto,Ontario,dry,,,yes\r\n',
  );
});

const mixed = [
  r("a", true),
  r("b", false, { failures: ["collision", "red light"], wall_ms: 4000, time_s: 20 }),
  r("c", false, { stopped: true, failures: [], wall_ms: 100 }),
  r("d", false, { failures: ["collision"], simulation_error: "boom <1>", wall_ms: 2500 }),
];

await test("the drive CSV has one row per drive with its verdict, failures and score", () => {
  const lines = driveCsv(mixed, (row) => (row.pass ? 90 : 10)).split("\r\n");
  assert.equal(lines[0].replace("﻿", ""), DRIVE_CSV_HEADERS.join(","));
  assert.equal(lines[1], "a,toronto,pass,,yes,30,150,0,0,,0,90,");
  assert.equal(lines[2], "b,toronto,fail,collision; red light,no,20,150,0,1,,0,10,");
  assert.match(lines[3], /^c,toronto,stopped,/);
  assert.match(lines[4], /^d,toronto,error,/);
  const replayed = driveCsv([r("a", true, { model_recording: { mode: "replay", exact: true, same_result: false } })]);
  assert.match(replayed.split("\r\n")[1], /,no$/);
});

await test("the JUnit report fails failed or drifted drives, skips stopped ones and escapes its text", () => {
  const xml = junitXml({ name: 'arena."x"', results: mixed, drifted: ["a"] });
  assert.match(
    xml,
    /<testsuite name="arena\.&quot;x&quot;" tests="4" failures="3" skipped="1" errors="0" time="8\.100">/,
  );
  assert.match(xml, /name="a" time="1\.500"><failure message="did not replay as recorded">/);
  assert.match(xml, /name="b"[^>]*><failure message="collision, red light">arrived=false time_s=20 decisions=150</);
  assert.match(xml, /name="c"[^>]*><skipped message="stopped before it finished"\/>/);
  assert.match(xml, /error=boom &lt;1&gt;</);
  assert.equal(junitXml({ name: "n", results: [r("a", true)] }).includes('name="a" time="1.500"/>'), true);
  // (a control character XML forbids is dropped)
  assert.equal(junitXml({ name: "n\u0001m", results: [] }).includes('name="nm"'), true);
});

await test("annotations, the failure line and the slowest drives summarise a run", () => {
  assert.deepEqual(annotationLines(mixed, ["a"], "Arena: x, y"), [
    "::error title=Arena%3A x%2C y%3A b failed::collision, red light (arrived=false, t=20 s)",
    "::error title=Arena%3A x%2C y%3A d failed::collision (arrived=false, t=30 s)",
    "::warning title=Arena%3A x%2C y%3A a drifted::The replay differs from the recording.",
  ]);
  assert.equal(failureLine(mixed), "collision ×2 · red light");
  assert.equal(failureLine([r("a", true)]), "");
  assert.deepEqual(slowestDrives(mixed, 2), [
    { challenge: "b", wall_s: 4, sim_s: 20, rate: 5 },
    { challenge: "d", wall_s: 2.5, sim_s: 30, rate: 12 },
  ]);
});

await test("a recording's drives are summarised without replaying it", () => {
  const rows = tapeDriveRows({
    results: { a: { pass: true, time_s: 30, cost_usd: 0.02 }, b: { pass: false, failures: ["timeout"] } },
    drives: { a: { q1: [{}, { timeout: true, error: "t" }], q2: [{ error: "bad" }] } },
  });
  assert.deepEqual(rows, [
    {
      challenge: "a",
      pass: true,
      failures: [],
      time_s: 30,
      requests: 2,
      answers: 3,
      timeouts: 1,
      errors: 1,
      cost_usd: 0.02,
    },
    {
      challenge: "b",
      pass: false,
      failures: ["timeout"],
      time_s: null,
      requests: 0,
      answers: 0,
      timeouts: 0,
      errors: 0,
      cost_usd: 0,
    },
  ]);
});

await test("a checkpoint resumes only for the same driver, set and track, and only with drives left", () => {
  const checkpoint = {
    stopped: "intermediate checkpoint",
    summary: { brain: "rules", set: "challenges", next: "b" },
    results: [{ challenge: "a", pass: true }],
  };
  const same = { brain: "rules", set: "challenges", track: "guarded" };
  const state = resumeState(checkpoint, same);
  assert.equal(state.next, "b");
  assert.equal(state.carried.length, 1);
  assert.throws(() => resumeState({ summary: {}, results: [] }, same), /needs a file written by --checkpoint/);
  assert.throws(
    () => resumeState(checkpoint, { ...same, brain: "cautious", track: "open" }),
    /differs in brain, track/,
  );
  assert.throws(
    () => resumeState({ ...checkpoint, summary: { ...checkpoint.summary, next: null } }, same),
    /nothing to resume/,
  );
  assert.throws(
    () => resumeState({ ...checkpoint, results: [{ challenge: "a" }] }, same),
    /without an ID or a verdict/,
  );
});

await test("a run stops before the next drive on too many failures, the wall limit or the cost cap", () => {
  const done = [r("a", false), r("b", true, { cost_usd: 0.3 }), r("c", false, { cost_usd: 0.3 })];
  assert.equal(stopReason(done, "d", {}), null);
  assert.equal(stopReason([], "a", { wallLimit: 1, elapsedS: 5 }), null);
  assert.equal(stopReason(done, "d", { maxFailures: 3, wallLimit: 60, maxCost: 1, elapsedS: 59 }), null);
  assert.equal(stopReason(done, "d", { maxFailures: 2 }), "stopped before d: 2 drives failed (--max-failures 2)");
  assert.match(stopReason(done, "d", { wallLimit: 60, elapsedS: 61.4 }), /61 s of wall time used \(--wall-limit 60\)/);
  assert.match(stopReason(done, "d", { maxCost: 0.5 }), /\$0\.6000 spent \(--max-cost 0\.5\)/);
  assert.equal(positiveNumber("max-cost", undefined), null);
  assert.equal(positiveNumber("max-cost", "0.25"), 0.25);
  for (const bad of ["0", "-1", "1e3", "abc", ""])
    assert.throws(() => positiveNumber("max-cost", bad), /--max-cost needs a positive number/);
});

await test("an evaluation export of Node results needs a finished drive and states its plan and status", () => {
  assert.throws(() => evaluationExport([]), /at least one finished drive/);
  const exported = evaluationExport([r("a", true), r("b", false)], {
    createdAt: "2026-10-01T00:00:00.000Z",
    planned: ["a", "b", "c"],
  });
  assert.equal(exported.status, "stopped");
  assert.equal(exported.suite_version, "custom");
  assert.deepEqual(exported.plan.attempts, [
    ["a", "rules"],
    ["b", "rules"],
    ["c", "rules"],
  ]);
  assert.equal(evaluationExport([r("a", true)]).status, "complete");
  assert.equal(evaluationExport([r("a", true, { track: "open" })]).plan.track, "open");
});

// A stand-in for server.py: the session page and the committed packs with every layer.
const served = new Map();
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname === "/bench") return response.end('<meta name="jev-csrf" content="k3-token">');
  if (url.pathname === "/api/map" && request.headers["x-jev-token"] === "k3-token") {
    const id = url.searchParams.get("bbox");
    if (!served.has(id)) served.set(id, JSON.stringify(readPreparedMap(id)));
    response.setHeader("Content-Type", "application/json");
    return response.end(served.get(id));
  }
  response.writeHead(404).end("{}");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = String(server.address().port);
const cli = (...args) =>
  new Promise((resolve) => {
    execFile(
      process.execPath,
      ["--experimental-default-type=module", script, ...args],
      { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }),
    );
  });
const json = (text) => JSON.parse(text.trim().split("\n").at(-1));

try {
  await test("--sets, --about and --explain answer without a server", async () => {
    const [sets, about, explain, typo, extra] = await Promise.all([
      cli("--sets"),
      cli("--about"),
      cli("--explain", "four-way-stop"),
      cli("--explain", "four-way-stp"),
      cli("--sets", "--list"),
    ]);
    assert.equal(sets.status, 0, sets.stderr);
    const overview = Object.fromEntries(JSON.parse(sets.stdout).sets.map((set) => [set.set, set.drives]));
    assert.equal(overview.challenges, ARENA_SETS.challenges.length);
    assert.equal(overview.all, ARENA_SETS.all.length);
    const info = JSON.parse(about.stdout);
    assert.equal(typeof info.evaluation_engine, "string");
    assert.equal(info.arena_history_engine, "drive-lab-4");
    assert.equal(info.runtime, `node ${process.version}`);
    assert.equal(info.sets.length, 4);
    assert.equal(explain.status, 0, explain.stderr);
    assert.match(explain.stdout, /^four-way-stop: .+\n/);
    assert.match(explain.stdout, /\n {2}Map: toronto \(Toronto[^)]*Ontario\)\n/);
    assert.match(explain.stdout, /seed 9042/);
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /No drive four-way-stp in any set\. Did you mean four-way-stop for four-way-stp\?/);
    assert.equal(extra.status, 1);
    assert.match(extra.stderr, /--sets takes no other option/);
  });

  await test("--list counts, groups, shards, orders and writes CSV without a server", async () => {
    const [count, groups, csv, shard, reverse, typo] = await Promise.all([
      cli("--list", "--list-format", "count", "--map", "toronto"),
      cli("--list", "--group-by", "map"),
      cli("--list", "--list-format", "csv", "--limit", "2"),
      cli("--list", "--list-format", "ids", "--shard", "2/3"),
      cli("--list", "--list-format", "ids", "--order", "reverse", "--limit", "3"),
      cli("--list", "--only", "four-way-stp"),
    ]);
    const toronto = ARENA_SETS.challenges.filter((drive) => drive.map === "toronto").length;
    assert.equal(count.stdout, `${toronto}\n`);
    const grouped = JSON.parse(groups.stdout);
    assert.equal(grouped.by, "map");
    assert.equal(grouped.drives, ARENA_SETS.challenges.length);
    assert.equal(
      grouped.groups.reduce((sum, group) => sum + group.count, 0),
      grouped.drives,
    );
    assert.equal(grouped.groups.find((group) => group.value === "toronto").count, toronto);
    const rows = csv.stdout.split("\r\n");
    assert.equal(rows[0], "id,title,map,region,weather,hazard,difficulty,park");
    assert.equal(rows.length, 4);
    assert.equal(rows[1].split(",")[0], ARENA_SETS.challenges[0].id);
    assert.deepEqual(
      shard.stdout.trim().split("\n"),
      ARENA_SETS.challenges.filter((_, index) => index % 3 === 1).map((drive) => drive.id),
    );
    assert.deepEqual(
      reverse.stdout.trim().split("\n"),
      ARENA_SETS.challenges
        .slice(0, 3)
        .map((drive) => drive.id)
        .reverse(),
    );
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /Did you mean four-way-stop for four-way-stp\?/);
  });

  await test("options that cannot work together, or have a bad value, are refused before anything runs", async () => {
    const cases = [
      [["--shard", "5/4"], /--shard needs INDEX\/COUNT/],
      [["--order", "sideways"], /--order needs set, reverse or shuffle:SEED/],
      [["--repeat", "1"], /--repeat must be a decimal whole number from 2 to 10/],
      [["--list", "--group-by", "seed"], /--group-by needs one of map, region, weather, hazard, difficulty/],
      [["--group-by", "map"], /--group-by needs --list/],
      [["--list", "--csv", out("x.csv")], /--list only lists drives/],
      [["--list", "--dry-run"], /--list only lists drives/],
      [["--order", "reverse", "--start-at", "four-way-stop"], /--order changes the run order/],
      [["--repeat", "2", "--record", out("tape.json")], /--repeat drives each drive again/],
      [["--annotations", "--quiet"], /--annotations prints to stdout/],
      [["--tape-drives"], /--tape-drives requires --tape-info/],
      [["--max-cost", "0"], /--max-cost needs a positive number/],
      [["--wall-limit", "soon"], /--wall-limit needs a positive number/],
      [["--max-failures", "0"], /--max-failures must be a decimal whole number at least 1/],
      [["--list", "--list-format", "xml"], /json, markdown, ids, csv or count/],
    ];
    const runs = await Promise.all(cases.map(([args]) => cli(...args, "--port", "1")));
    runs.forEach((run, index) => {
      assert.equal(run.status, 1, cases[index][0].join(" "));
      assert.match(run.stderr, cases[index][1]);
    });
    const help = await cli("--help");
    for (const option of [
      "--csv",
      "--junit",
      "--evaluation",
      "--trace-dir",
      "--shard",
      "--resume",
      "--repeat",
      "--sets",
    ])
      assert.equal(help.stdout.includes(option), true, option);
  });

  await test("--dry-run checks the selection, the driver and the maps, then stops before driving", async () => {
    const [dry, unknown] = await Promise.all([
      cli("--only", "four-way-stop,right-on-red", "--dry-run", "--repeat", "3", "--port", port),
      cli("--only", "four-way-stop", "--dry-run", "--brain", "nobody", "--port", port),
    ]);
    assert.equal(dry.status, 0, dry.stderr);
    const plan = JSON.parse(dry.stdout);
    assert.deepEqual(
      [plan.dry_run, plan.brain, plan.set, plan.track, plan.attempts],
      [true, "rules", "challenges", "guarded", 6],
    );
    assert.deepEqual([...plan.drives].sort(), ["four-way-stop", "right-on-red"]);
    assert.deepEqual(Object.keys(plan.maps).sort(), ["calgary", "toronto"]);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /Unknown brain "nobody"/);
  });

  const lastTwo = ARENA_SETS.challenges.slice(-2).map((drive) => drive.id);
  await test("a run writes CSV, JUnit, an importable evaluation and traces, and checks --min-pass", async () => {
    const [run, repeat, stopped] = await Promise.all([
      cli(
        ...["--only", "four-way-stop,right-on-red", "--port", port, "--progress", "--breakdown", "--annotations"],
        ...["--slowest", "1", "--min-pass", "3", "--csv", out("run.csv"), "--junit", out("run.xml")],
        ...["--evaluation", out("run.evaluation.json"), "--trace-dir", out("traces"), "--json", out("run.json")],
      ),
      cli("--only", "four-way-stop", "--repeat", "2", "--port", port, "--quiet"),
      cli(
        ...["--start-at", lastTwo[0], "--wall-limit", "0.001", "--checkpoint", out("checkpoint.json")],
        ...["--port", port, "--quiet"],
      ),
    ]);
    const summary = json(run.stdout);
    assert.deepEqual([summary.brain, summary.drives, summary.passed], ["rules", 2, 2]);
    // (both drives pass, and --min-pass 3 still fails the run)
    assert.equal(run.status, 1);
    assert.match(run.stderr, /2 drives passed: --min-pass needs 3\./);
    assert.match(run.stderr, /failures: none/);
    assert.match(run.stderr, /slowest: \S+ [\d.]+ s wall \([\d.]+ s simulated, [\d.]+× real time\)/);
    assert.match(run.stderr, /\[2\/2\] Starting \S+ on \S+ · .* · 1 passed/);
    assert.equal(run.stdout.includes("::error"), false);
    const csv = readFileSync(out("run.csv"), "utf8").split("\r\n");
    assert.equal(csv.length, 4);
    assert.match(csv[1], /^(four-way-stop,toronto|right-on-red,calgary),pass,,yes,/);
    const xml = readFileSync(out("run.xml"), "utf8");
    assert.match(xml, /<testsuite name="arena\.challenges\.rules\.guarded" tests="2" failures="0" skipped="0"/);
    const evaluation = validateEvaluation(JSON.parse(readFileSync(out("run.evaluation.json"), "utf8")));
    assert.equal(evaluation.status, "complete");
    assert.equal(evaluation.results.length, 2);
    assert.equal(evaluation.results[0].decisions_trace.length > 0, true);
    assert.deepEqual(readdirSync(out("traces")).sort(), ["four-way-stop.json", "right-on-red.json"]);
    const traced = JSON.parse(readFileSync(out("traces/four-way-stop.json"), "utf8"));
    assert.equal(traced.challenge, "four-way-stop");
    assert.equal(Array.isArray(traced.decisions_trace), true);
    const report = JSON.parse(readFileSync(out("run.json"), "utf8"));
    assert.equal("resumed" in report.summary, false);
    assert.equal("repeat" in report.summary, false);

    // (--repeat: Rules on the lockstep clock comes out the same twice)
    assert.equal(repeat.status, 0, repeat.stderr);
    const repeated = json(repeat.stdout);
    assert.deepEqual([repeated.repeat, repeated.unstable.length, repeated.drives], [2, 0, 1]);

    // (--wall-limit: the first drive runs, the next does not start, and the checkpoint names it)
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, new RegExp(`stopped before ${lastTwo[1]}: \\d+ s of wall time used`));
    const checkpoint = JSON.parse(readFileSync(out("checkpoint.json"), "utf8"));
    assert.equal(checkpoint.summary.next, lastTwo[1]);
    assert.deepEqual(checkpoint.summary.remaining, [lastTwo[1]]);
    assert.deepEqual(
      checkpoint.results.map((drive) => drive.challenge),
      [lastTwo[0]],
    );
  });

  await test("--resume keeps a checkpoint's finished drives, drives the rest and checks them all", async () => {
    // (the same checkpoint, with its finished drive failed: --check 1 counts it)
    const checkpoint = JSON.parse(readFileSync(out("checkpoint.json"), "utf8"));
    const [drive] = checkpoint.results;
    writeFileSync(
      out("failed.json"),
      JSON.stringify({ ...checkpoint, results: [{ ...drive, pass: false, failures: ["red light"] }] }),
    );
    // (a checkpoint of a selection resumes that selection, not the rest of the set)
    const selected = { ...checkpoint.summary, next: "four-way-stop", remaining: ["four-way-stop"] };
    writeFileSync(out("selected.json"), JSON.stringify({ ...checkpoint, summary: selected }));
    const [narrowed, resumed, failed, refused, other] = await Promise.all([
      cli("--resume", out("selected.json"), "--port", port, "--quiet"),
      cli("--resume", out("checkpoint.json"), "--port", port, "--quiet", "--json", out("resumed.json")),
      cli("--resume", out("failed.json"), "--check", "1", "--port", port, "--quiet"),
      cli("--resume", out("checkpoint.json"), "--only", "four-way-stop", "--port", port),
      cli("--resume", out("checkpoint.json"), "--brain", "cautious", "--port", port),
    ]);
    assert.equal(json(narrowed.stdout).drives, 2, narrowed.stderr);
    assert.match(resumed.stderr, new RegExp(`--resume: keeping 1 finished drives, starting at ${lastTwo[1]}`));
    const summary = json(resumed.stdout);
    assert.deepEqual([summary.drives, summary.resumed], [2, 1]);
    const report = JSON.parse(readFileSync(out("resumed.json"), "utf8"));
    assert.deepEqual(
      report.results.map((drive) => drive.challenge),
      lastTwo,
    );
    assert.equal(failed.status, 1);
    assert.equal(failed.stderr.includes(`1 of 2 drives failed: ${lastTwo[0]}`), true, failed.stderr);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /--resume continues a checkpoint in set order/);
    assert.equal(other.status, 1);
    assert.match(other.stderr, /this run differs in brain/);
  });

  await test("Ctrl-C stops the run, keeps the finished drives in the report and exits with status 1", async () => {
    const child = spawn(
      process.execPath,
      [
        "--experimental-default-type=module",
        script,
        ...["--only", "four-way-stop,right-on-red,door-zone", "--port", port, "--progress", "--quiet"],
        ...["--json", out("interrupted.json")],
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "",
      sent = false;
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (!sent && stderr.includes("[2/3] Starting")) {
        sent = true;
        child.kill("SIGINT");
      }
    });
    const status = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(sent, true);
    assert.equal(status, 1, stderr);
    assert.match(stderr, /Interrupted: stopping and writing the reports/);
    const report = JSON.parse(readFileSync(out("interrupted.json"), "utf8"));
    assert.match(report.stopped, /^interrupted (during|before) /);
    assert.equal(report.results.length >= 1 && report.results.length < 3, true);
    assert.equal(
      report.results.every((drive) => typeof drive.pass === "boolean" && drive.stopped !== true),
      true,
    );
  });
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  rmSync(directory, { recursive: true, force: true });
}

console.log(`${checks} checks passed`);
