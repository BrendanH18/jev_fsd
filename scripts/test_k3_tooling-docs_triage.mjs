// scripts/workflow_tools.mjs reads the workflows (YAML subset, matrix legs, schedules, actions,
// gates, leg commands) and scripts/triage.mjs turns a soak summary and benchmark reports into the
// week's triage items, with history against last week's triage.
// node --experimental-default-type=module scripts/test_k3_tooling-docs_triage.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cli, finish, REPO, tempTree, test } from "./check_support.mjs";
import { execFileSync } from "node:child_process";
import assert from "./safe_assert.mjs";
import {
  benchItems,
  boatCommand,
  FORMAT,
  firstStep,
  itemId,
  readFailureLine,
  soakItems,
  soakRunItems,
  soakLegs,
  triage,
  triageIssue,
  triageMarkdown,
  triageRoadmap,
  triageText,
} from "./triage.mjs";
import {
  actionUses,
  expandMatrix,
  gates,
  jobsOf,
  legCommand,
  lineOf,
  loadWorkflows,
  matrixLegs,
  namedLegs,
  parseYaml,
  readCron,
  refreshDoc,
  schedule,
  triggers,
  workflowMap,
  workflowTable,
} from "./workflow_tools.mjs";

const YAML = `name: Sample
# a comment
on:
  push:
    branches: [main]
  pull_request:
  schedule:
    - cron: '43 9 * * 4' # Thursdays
permissions: {}
jobs:
  build:
    name: Build \${{ matrix.os }} # trailing
    runs-on: ubuntu-24.04
    timeout-minutes: 10
    strategy:
      matrix:
        shard: [0, 1]
        include:
          - { shard: 1, extra: 'a, b' }
    env:
      LEG: leg-\${{ matrix.shard }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      # between steps
      - name: Folded
        run: >
          node a.mjs
          --flag "it's"
      - name: Literal
        run: |
          echo "a: b"

          echo done
  gate:
    name: Passed
    needs: [build]
    if: always()
    steps:
      - run: echo "$RESULTS"
        env:
          RESULTS: \${{ toJSON(needs) }}
`;

await test("the YAML reader reads mappings, sequences, flow collections, quotes and comments", () => {
  const doc = parseYaml(YAML);
  assert.equal(doc.name, "Sample");
  assert.deepEqual(doc.on.push.branches, ["main"]);
  assert.equal(doc.on.pull_request, null);
  assert.equal(doc.on.schedule[0].cron, "43 9 * * 4");
  assert.deepEqual(doc.permissions, {});
  assert.equal(doc.jobs.build.name, `Build \${{ matrix.os }}`);
  assert.equal(doc.jobs.build["timeout-minutes"], 10);
  assert.deepEqual(doc.jobs.build.strategy.matrix.shard, [0, 1]);
  assert.deepEqual(doc.jobs.build.strategy.matrix.include, [{ shard: 1, extra: "a, b" }]);
  assert.equal(doc.jobs.build.steps.length, 3);
  assert.equal(doc.jobs.build.steps[0].with["persist-credentials"], false);
  assert.deepEqual(doc.jobs.gate.needs, ["build"]);
  assert.equal(doc.jobs.gate.steps[0].env.RESULTS, `\${{ toJSON(needs) }}`);
});

await test("the YAML reader folds > blocks, keeps | blocks, and knows each key's line", () => {
  const doc = parseYaml(YAML);
  assert.equal(doc.jobs.build.steps[1].run, 'node a.mjs --flag "it\'s"\n');
  assert.equal(doc.jobs.build.steps[2].run, 'echo "a: b"\n\necho done\n');
  assert.equal(lineOf(doc, "name"), 1);
  assert.equal(lineOf(doc.jobs.build, "runs-on"), 13);
  assert.equal(lineOf(doc.jobs.build.steps[0], "uses"), 23);
  assert.equal(lineOf(doc.jobs.build.steps, 1), 27);
  assert.equal(lineOf({}, "missing"), 1);
});

await test("the YAML reader refuses what it does not read instead of guessing", () => {
  assert.throws(() => parseYaml("a: 1\na: 2\n"), /line 2: the key a is given twice/);
  assert.throws(() => parseYaml("a:\n\tb: 1\n"), /a tab indents a line/);
  assert.throws(() => parseYaml("a: &x 1\n"), /anchors, aliases and tags/);
  assert.throws(() => parseYaml("a: [1,\n  2]\n"), /must close on its line/);
  assert.throws(() => parseYaml("a: 'open\n"), /unclosed quote/);
  assert.throws(() => parseYaml("a: 1\n---\nb: 2\n"), /multi-document/);
  assert.throws(() => parseYaml("a:\n  b: 1\n    c: 2\n"), /unexpected indentation/);
  assert.equal(parseYaml("# only a comment\n"), null);
});

const real = loadWorkflows(REPO);
const byName = (name) => real.find((w) => path.basename(w.file) === name);

await test("every workflow in the repository and dependabot.yml parse", () => {
  assert.deepEqual(
    real.map((w) => path.basename(w.file)),
    ["bench.yml", "codeql.yml", "demo.yml", "lint.yml", "replay-drift.yml", "soak.yml"],
  );
  for (const w of real) assert.ok(Object.keys(w.doc.jobs).length > 0, w.file);
  assert.equal(byName("lint.yml").doc.jobs.lint.name, "Lint and format");
  assert.deepEqual(byName("demo.yml").doc.jobs["demo-passed"].needs, ["python", "node", "browser", "build"]);
  const dependabot = parseYaml(readFileSync(path.join(REPO, ".github/dependabot.yml"), "utf8"));
  assert.deepEqual(
    dependabot.updates.map((u) => u["package-ecosystem"]),
    ["github-actions", "uv", "npm"],
  );
  assert.deepEqual(dependabot.updates[0].groups["github-actions"].patterns, ["*"]);
});

await test("matrix legs multiply lists, drop excludes, and extend or add includes as GitHub does", () => {
  assert.deepEqual(matrixLegs({}), [{}]);
  assert.deepEqual(matrixLegs({ strategy: { matrix: { a: [1, 2], b: ["x"] } } }), [
    { a: 1, b: "x" },
    { a: 2, b: "x" },
  ]);
  assert.deepEqual(matrixLegs({ strategy: { matrix: { a: [1, 2], exclude: [{ a: 1 }] } } }), [{ a: 2 }]);
  assert.deepEqual(matrixLegs({ strategy: { matrix: { a: [1, 2], include: [{ a: 2, extra: "e" }, { a: 9 }] } } }), [
    { a: 1 },
    { a: 2, extra: "e" },
    { a: 9 },
  ]);
  assert.deepEqual(matrixLegs({ strategy: { matrix: { include: [{ label: "one" }, { label: "two" }] } } }), [
    { label: "one" },
    { label: "two" },
  ]);
  assert.equal(matrixLegs(byName("soak.yml").doc.jobs.soak).length, 8);
  assert.equal(matrixLegs(byName("demo.yml").doc.jobs.node).length, 6);
  assert.equal(matrixLegs(byName("bench.yml").doc.jobs.suite).length, 6);
  assert.equal(expandMatrix(`soak-\${{ matrix.shard }} \${{ github.sha }}`, { shard: 3 }), `soak-3 \${{ github.sha }}`);
});

await test("cron expressions become a weekday and a UTC time, and schedules sort into week order", () => {
  assert.equal(readCron("43 9 * * 4").text, "Thursday at 09:43 UTC");
  assert.equal(readCron("5 0 * * *").text, "every day at 00:05 UTC");
  assert.deepEqual(readCron("0 6 * * 1,3").days, [1, 3]);
  assert.equal(readCron("*/5 * * * *"), null);
  assert.equal(readCron("61 9 * * 4"), null);
  const week = schedule(real);
  assert.deepEqual(
    week.filter((s) => !s.file.endsWith("codeql.yml")).map((s) => [path.basename(s.file), s.text]),
    [
      ["bench.yml", "Monday at 09:17 UTC"],
      ["replay-drift.yml", "Tuesday at 09:34 UTC"],
      ["soak.yml", "Thursday at 09:43 UTC"],
    ],
  );
  assert.deepEqual(triggers(byName("soak.yml")), ["Thursday at 09:43 UTC", "manual run"]);
  assert.deepEqual(triggers(byName("lint.yml")), ["push to main", "pull request", "manual run"]);
});

await test("action uses carry their commit, version comment and line", () => {
  const uses = actionUses([{ file: ".github/workflows/x.yml", text: YAML, doc: parseYaml(YAML) }]);
  assert.deepEqual(uses, [
    {
      file: ".github/workflows/x.yml",
      line: 23,
      job: "build",
      step: 0,
      action: "actions/checkout",
      ref: "3d3c42e5aac5ba805825da76410c181273ba90b1",
      version: "v7.0.1",
      pinned: true,
    },
  ]);
  const all = actionUses(real);
  assert.ok(all.length > 20);
  assert.ok(
    all.every((u) => u.pinned && /^v\d+\.\d+\.\d+$/.test(u.version)),
    "every action is pinned with a version comment",
  );
});

await test("gate jobs are found with the jobs they wait for and those they miss", () => {
  const sample = { file: "x.yml", doc: parseYaml(YAML) };
  assert.deepEqual(gates(sample), [{ id: "gate", name: "Passed", needs: ["build"], missing: [] }]);
  const loose = parseYaml(YAML.replace("needs: [build]", "needs: []"));
  assert.deepEqual(gates({ doc: loose })[0].missing, ["build"]);
  assert.deepEqual(
    real.flatMap((w) => gates(w).map((g) => [g.name, g.missing.join(",")])),
    [
      ["Benchmark passed", ""],
      ["Demo checks passed", ""],
    ],
  );
});

await test("a leg's command is the workflow's, with the leg's env written in", () => {
  const legs = namedLegs(byName("soak.yml"));
  assert.equal(legs.length, 12);
  const shard = legs.find((l) => l.leg === "soak-3");
  assert.equal(
    shard.command,
    "node --experimental-default-type=module scripts/soak.mjs --port 8381 --maps kitsilano,toronto,calgary,victoria --seeds 1,2,3 --count 2 --shard 3 --shards 8 --json soak.json",
  );
  const park = legs.find((l) => l.leg === "city dry parking");
  assert.equal(
    park.command,
    "node --experimental-default-type=module scripts/bench_node.mjs --port 8381 --features city --weather dry --park 1 --check 1 --json run.json",
  );
  assert.equal(legs.find((l) => l.leg === "city fog 23h30").env.OPTIONS, "--hour 23.5");
  assert.equal(legCommand("echo hello", {}), null);
  assert.equal(
    legCommand('node scripts/bench_node.mjs --weather "$W" --x $Y --z "$UNKNOWN"', { W: "light rain", Y: "2" }),
    "node scripts/bench_node.mjs --weather 'light rain' --x 2 --z \"$UNKNOWN\"",
  );
});

await test("the workflow map and its Markdown table list every job with legs, limits and needs", () => {
  const map = workflowMap(real);
  const soak = map.find((w) => w.file.endsWith("soak.yml"));
  assert.deepEqual(
    soak.jobs.map((j) => [j.id, j.legs, j.timeout_minutes, j.report_only]),
    [
      ["soak", 8, 60, true],
      ["park-night", 4, 60, true],
      ["summary", 1, 5, false],
    ],
  );
  const table = workflowTable(real);
  assert.match(table, /^\| Workflow \| Runs on \| Job \| Legs \| Limit \| Waits for \|/);
  assert.match(table, /\| Demo checks passed \(required\) \| 1 \| 5 min \| python, node, browser, build/);
  assert.match(
    table,
    /\| \[City interaction soak\]\(\.\.\/\.\.\/\.github\/workflows\/soak\.yml\) \| Thursday at 09:43 UTC; manual run \|/,
  );
  assert.match(table, /\| `suite` \| 6 \| varies \|/);
  const page = "# CI\n\n<!-- workflows:start -->\nold\n<!-- workflows:end -->\ntail\n";
  assert.equal(refreshDoc(page, real), `# CI\n\n<!-- workflows:start -->\n${table}\n<!-- workflows:end -->\ntail\n`);
  assert.equal(refreshDoc("# CI\n", real), null);
  assert.equal(jobsOf(byName("lint.yml")).length, 1);
});

await test("workflow_tools --job prints a job's steps as a script with one leg's values", () => {
  const root = tempTree({
    ".github/workflows/a.yml": `name: A
on:
  push:
env:
  SEED: 1
jobs:
  test:
    name: Test
    runs-on: ubuntu-24.04
    strategy:
      matrix:
        shard: [0, 1]
    steps:
      - uses: actions/checkout@abc
      - name: Check
        env:
          SHARD: \${{ matrix.shard }}
          TOKEN: \${{ secrets.TOKEN }}
          WORDS: it's two
        run: |
          echo "$SHARD of $SEED $WORDS"
  other:
    name: Other
    runs-on: ubuntu-24.04
    steps:
      - run: echo other
`,
  });
  const job = (...args) => cli("workflow_tools.mjs", ["--root", root, "--job", ...args]);
  const script = job("a.yml:test", "--leg", "1");
  assert.equal(script.status, 0, script.stderr);
  assert.match(script.stdout, /GitHub runs this action/);
  assert.match(script.stdout, /^export SHARD=1$/m);
  assert.match(script.stdout, /^# TOKEN comes from GitHub: /m);
  // (the printed script runs as it is)
  assert.equal(execFileSync("bash", ["-c", script.stdout], { encoding: "utf8" }), "1 of 1 it's two\n");
  assert.match(job("a.yml").stderr, /Name one of the jobs of a\.yml: a\.yml:test, a\.yml:other/);
  assert.match(job("a.yml:test", "--leg", "2").stderr, /--leg is a whole number from 0 to 1/);
  // a job of the real workflows, with CI's own shard value
  assert.match(cli("workflow_tools.mjs", ["--job", "demo.yml:node", "--leg", "2"]).stdout, /^export SHARD=2$/m);
});

await test("the workflow CLI prints the map, schedule, actions, legs and gates", () => {
  const map = cli("workflow_tools.mjs", ["--map"]);
  assert.equal(map.status, 0, map.stderr);
  assert.match(map.stdout, /^\.github\/workflows\/soak\.yml: City interaction soak$/m);
  assert.match(map.stdout, /^ {2}demo-passed: 1 leg, 5 min limit, after python, node, browser, build, required$/m);
  assert.match(map.stdout, /^ {2}soak: 8 legs, 60 min limit, report-only$/m);
  const when = cli("workflow_tools.mjs", ["--schedule", "--format", "markdown"]);
  assert.match(when.stdout, /\| Thursday at 09:43 UTC \| City interaction soak \| `43 9 \* \* 4` \|/);
  const actions = cli("workflow_tools.mjs", ["--actions"]);
  assert.match(actions.stdout, /^actions\/checkout +v\d+\.\d+\.\d+ +[0-9a-f]{12} {2}\d+ uses in /m);
  assert.doesNotMatch(actions.stdout, /more than one commit|not pinned/);
  const legs = cli("workflow_tools.mjs", ["--legs", "soak.yml"]);
  assert.match(legs.stdout, /^ {2}city fog 23h30\n {4}node .*--weather fog --hour 23\.5 --check 1/m);
  const required = cli("workflow_tools.mjs", ["--required", "--format", "json"]);
  assert.deepEqual(
    JSON.parse(required.stdout).map((g) => g.name),
    ["Benchmark passed", "Demo checks passed"],
  );
  assert.match(cli("workflow_tools.mjs", ["--legs", "nope.yml"]).stderr, /no workflow nope\.yml; there are bench\.yml/);
  assert.equal(cli("workflow_tools.mjs", ["--map", "--schedule"]).status, 2);
  assert.match(cli("workflow_tools.mjs", ["--map", "--write"]).stderr, /--write and --check go with --doc/);
  const empty = tempTree({ "readme.txt": "" });
  assert.match(cli("workflow_tools.mjs", ["--map", "--root", empty]).stderr, /no workflows under/);
});

// ---------------------------------------------------------------------------------------------
// Triage

const SUMMARY = {
  format: "jev-soak-summary/1",
  legs: [
    { leg: "soak-0", status: "passed", routes: 6, failures: [] },
    {
      leg: "soak-3",
      status: "failed",
      routes: 6,
      failures: [
        "city/toronto/seed-2 s2-1: failed to yield, collision",
        "pairs-04/kitsilano/seed-1 harness error: timed out after 1200000 ms",
      ],
    },
    { leg: "city dry parking", status: "failed", routes: 12, failures: ["s1-7: timeout", "s1-9: failed to yield"] },
    { leg: "city fog 23h30", status: "missing", detail: "no result (setup failed, timed out or was cancelled)" },
    {
      leg: "soak-5",
      status: "failed",
      routes: 4,
      failures: ["skipped configurations (2): a, b", "city/calgary/seed-1 s1-2: simulation error"],
    },
  ],
};

await test("soak failure lines become drive, harness and coverage items", () => {
  assert.deepEqual(readFailureLine("city/toronto/seed-2 s2-1: failed to yield, collision"), {
    kind: "drive",
    config: "city/toronto/seed-2",
    route: "s2-1",
    reasons: ["failed to yield", "collision"],
  });
  assert.deepEqual(readFailureLine("s1-7: timeout"), {
    kind: "drive",
    config: null,
    route: "s1-7",
    reasons: ["timeout"],
  });
  assert.equal(readFailureLine("city/x/seed-1 harness error: boom: bang").kind, "harness");
  assert.deepEqual(readFailureLine("city/x/seed-1 stopped: time limit").reasons, ["stopped: time limit"]);
  assert.equal(readFailureLine("skipped configurations (2): a, b").kind, "coverage");
  assert.equal(readFailureLine("harness marked the leg failed without route details").kind, "harness");
  const items = soakItems(SUMMARY, soakLegs());
  assert.deepEqual(
    items.map((i) => [i.kind, i.leg, i.route]),
    [
      ["drive", "soak-3", "s2-1"],
      ["harness", "soak-3", null],
      ["drive", "city dry parking", "s1-7"],
      ["drive", "city dry parking", "s1-9"],
      ["coverage", "city fog 23h30", null],
      ["coverage", "soak-5", null],
      ["drive", "soak-5", "s1-2"],
    ],
  );
  assert.throws(() => soakItems({ format: "other", legs: [] }), /expected a jev-soak-summary\/1 file/);
});

await test("each item carries the Boat command that reruns its configuration or route", () => {
  const items = soakItems(SUMMARY, soakLegs());
  assert.equal(
    items[0].reproduce,
    'scripts/boat-check.sh -- "PORT=8381 uv run --locked server.py > server.log 2>&1 & bash .github/workflows/wait-for-local-server.sh 8381 /bench \\$! && node --experimental-default-type=module scripts/soak.mjs --port 8381 --maps kitsilano,toronto,calgary,victoria --seeds 1,2,3 --count 2 --shard 3 --shards 8 --only city/toronto/seed-2"',
  );
  assert.match(
    items[2].reproduce,
    /scripts\/bench_node\.mjs --port 8381 --features city --weather dry --park 1 --check 1 --only s1-7"$/,
  );
  assert.match(items[4].reproduce, /--weather fog --hour 23\.5 --check 1"$/);
  assert.equal(soakItems(SUMMARY)[0].reproduce, null);
  assert.equal(boatCommand(null), null);
  assert.match(
    boatCommand("node x.mjs --port 9000 --json out.json", { only: "a b" }),
    /PORT=9000 .* 9000 \/bench .*node x\.mjs --port 9000 --only 'a b'"$/,
  );
});

await test("benchmark reports give one item per failed route, with a command for Rules drives only", () => {
  const report = {
    config: { brain: "rules", map: "kitsilano", features: "city", weather: "fog", seed: 1, count: 12 },
    results: [
      { id: "s1-1", pass: true, failures: [] },
      { id: "s1-4", pass: false, failures: ["red light", "red light"] },
      { id: "s1-6", pass: false, failures: [], simulation_error: "TypeError: x" },
    ],
  };
  const items = benchItems(report);
  assert.deepEqual(
    items.map((i) => [i.leg, i.route, i.reasons.join("+")]),
    [
      ["kitsilano, city world, fog", "s1-4", "red light"],
      ["kitsilano, city world, fog", "s1-6", "simulation error+failed"],
    ],
  );
  assert.match(
    items[0].reproduce,
    /bench_node\.mjs --port 8331 --map kitsilano --features city --weather fog --seed 1 --count 12 --check 1 --only s1-4"$/,
  );
  const live = benchItems({
    ...report,
    config: { ...report.config, brain: "jev", hour: 23.5, park: true },
    stopped: "budget",
  });
  assert.equal(live[0].reproduce, null);
  assert.equal(live[0].leg, "kitsilano, city world, fog, parking, hour 23.5");
  assert.deepEqual(live.at(-1).reasons, ["stopped: budget"]);
  assert.throws(() => benchItems({ results: [] }, "x.json"), /x\.json: expected a benchmark report/);
});

await test("the hard city slice's soak report gives items per configuration, each with its rerun command", () => {
  const report = {
    runs: [
      {
        id: "hard/fog-night",
        results: [
          { id: "s1-3", pass: false, failures: ["collision"] },
          { id: "s1-5", pass: true, failures: [] },
        ],
      },
      { id: "hard/snow", harness_error: "timed out", results: [] },
      { id: "hard/rain", results: [{ id: "s1-8", pass: true, failures: [], simulation_error: "RangeError: x" }] },
    ],
  };
  const items = soakRunItems(report);
  assert.deepEqual(
    items.map((i) => [i.kind, i.config, i.route, i.reasons.join("+")]),
    [
      ["drive", "hard/fog-night", "s1-3", "collision"],
      ["harness", "hard/snow", null, "harness error: timed out"],
      ["drive", "hard/rain", "s1-8", "simulation error"],
    ],
  );
  assert.match(items[0].reproduce, /scripts\/soak\.mjs --port 8331 --mode hard --only hard\/fog-night"$/);
  assert.equal(items[0].leg, "hard city slice");
  assert.throws(() => soakRunItems({ results: [] }), /expected a soak report with a runs array/);
  const root = tempTree({ "hard.json": JSON.stringify(report) });
  const ran = cli("triage.mjs", ["--hard", path.join(root, "hard.json"), "--format", "issue"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /\*\*hard city slice \/ hard\/fog-night \/ s1-3\*\* \(open\): collision/);
});

await test("item ids are stable across weeks and leg order, and ignore a drive's changing reasons", () => {
  const a = { kind: "drive", leg: "soak-3", config: "c", route: "s1-1", reasons: ["timeout"] };
  assert.equal(itemId(a), itemId({ ...a, reasons: ["collision"] }));
  assert.notEqual(itemId(a), itemId({ ...a, route: "s1-2" }));
  assert.notEqual(itemId({ ...a, kind: "harness" }), itemId({ ...a, kind: "harness", reasons: ["other"] }));
  assert.match(itemId(a), /^[0-9a-f]{10}$/);
  const forward = triage(soakItems(SUMMARY))
    .items.map((i) => i.id)
    .sort();
  const backward = triage(soakItems({ ...SUMMARY, legs: [...SUMMARY.legs].reverse() }))
    .items.map((i) => i.id)
    .sort();
  assert.deepEqual(forward, backward);
});

await test("each item names a first step for its kind of failure", () => {
  assert.match(firstStep(["simulation error", "collision"]), /A step threw/);
  assert.match(firstStep(["collision"]), /A collision/);
  assert.match(firstStep(["timeout"]), /stopped making progress/);
  assert.match(firstStep(["stuck"]), /stopped making progress/);
  assert.match(firstStep(["no result"]), /harness, not a drive/);
  assert.match(firstStep(["failed to yield"]), /road-rule audit/);
});

const week1 = triage(soakItems(SUMMARY, soakLegs()), { week: "2026-12-03" });

await test("the first triage lists every item as open, counted by kind, with shared reasons grouped", () => {
  assert.equal(week1.format, FORMAT);
  assert.deepEqual(week1.counts, {
    items: 7,
    drive: 4,
    harness: 1,
    coverage: 2,
    new: 0,
    recurring: 0,
    flaky: 0,
    overdue: 0,
    fixed: 0,
  });
  assert.ok(week1.items.every((i) => i.status === "open" && i.weeks === 1 && i.first_seen === "2026-12-03"));
  assert.deepEqual(week1.groups[0], {
    reason: "failed to yield",
    items: week1.items.filter((i) => i.reasons.includes("failed to yield")).map((i) => i.id),
    legs: 2,
  });
  assert.deepEqual(
    week1.items.map((i) => i.kind),
    ["drive", "drive", "drive", "drive", "harness", "coverage", "coverage"],
  );
});

await test("against last week's triage, items are new, recurring, overdue, flaky or fixed", () => {
  const next = {
    ...SUMMARY,
    legs: [
      SUMMARY.legs[0],
      { ...SUMMARY.legs[1], failures: ["city/toronto/seed-2 s2-1: collision", "city/toronto/seed-3 s3-2: stuck"] },
      { leg: "city dry parking", status: "passed", routes: 12, failures: [] },
    ],
  };
  const week2 = triage(soakItems(next), { previous: week1, week: "2026-12-10" });
  assert.deepEqual(week2.counts, {
    items: 2,
    drive: 2,
    harness: 0,
    coverage: 0,
    new: 1,
    recurring: 1,
    flaky: 0,
    overdue: 0,
    fixed: 6,
  });
  const kept = week2.items.find((i) => i.route === "s2-1");
  assert.deepEqual([kept.status, kept.weeks, kept.first_seen, kept.overdue], ["recurring", 2, "2026-12-03", false]);
  assert.equal(week2.items[0].status, "new");
  assert.ok(week2.fixed.some((i) => i.route === "s1-7"));
  const week3 = triage(soakItems(next), { previous: week2, week: "2026-12-17" });
  const old = week3.items.find((i) => i.route === "s2-1");
  assert.deepEqual([old.weeks, old.overdue], [3, true]);
  assert.equal(week3.items[0].id, old.id, "an overdue item sorts first");
  assert.equal(triage(soakItems(next), { previous: week2, overdue: 5 }).counts.overdue, 0);
  const back = triage(soakItems(SUMMARY), { previous: week2, week: "2026-12-17" });
  const again = back.items.find((i) => i.route === "s1-7");
  assert.deepEqual([again.status, again.flaky, again.first_seen], ["flaky", true, "2026-12-03"]);
  assert.equal(back.counts.flaky, 6);
});

await test("the text, Markdown, issue and roadmap forms carry the items", () => {
  const text = triageText(week1);
  assert.match(text, /^Weekly triage for 2026-12-03: 7 items \(4 drive, 1 harness, 2 coverage\)$/m);
  assert.match(
    text,
    /\[open\] drive: soak-3 \/ city\/toronto\/seed-2 \/ s2-1\n {2}why: failed to yield, collision\n {2}first: A collision/,
  );
  assert.match(text, /Shared reasons \(one cause is likely\):\n {2}failed to yield: 2 routes in 2 legs/);
  const md = triageMarkdown(week1);
  assert.match(
    md,
    /^## Weekly triage\n\n7 items: 4 drive, 1 harness, 2 coverage\.\n\n\| Item \| Status \| Where \| Why \|/,
  );
  assert.match(triageMarkdown(triage([])), /Nothing to triage: every leg passed\./);
  const issue = triageIssue(week1, { run: "https://github.com/o/r/actions/runs/1" });
  assert.match(
    issue,
    /^# Weekly triage, 2026-12-03: 7 items\n\nFrom \[this run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/1\)\./,
  );
  assert.match(
    issue,
    /- \[ \] `[0-9a-f]{10}` \*\*city dry parking \/ s1-7\*\* \(open\): timeout\n {2}- First step: .*\n {2}- Reproduce on Boat:\n {4}```sh\n {4}scripts\/boat-check\.sh -- /,
  );
  assert.match(issue, /## Shared reasons\n\n- failed to yield: `/);
  const roadmap = triageRoadmap(week1).split("\n");
  assert.equal(roadmap.length, 4);
  assert.match(roadmap[0], /^- \[ \] .*: .* \(weekly triage, 2026-12-03, item [0-9a-f]{10}\)\.$/);
});

await test("the triage CLI reads summaries and reports, saves its JSON and compares with last week", () => {
  const root = tempTree({
    "soak.json": JSON.stringify(SUMMARY),
    "bench.json": JSON.stringify({
      config: { brain: "rules", weather: "snow", features: "city" },
      results: [{ id: "s1-2", pass: false, failures: ["stuck"] }],
    }),
  });
  const soak = path.join(root, "soak.json");
  const saved = path.join(root, "triage.json");
  const first = cli("triage.mjs", [
    "--soak",
    soak,
    "--bench",
    path.join(root, "bench.json"),
    "--week",
    "2026-12-03",
    "--json",
    saved,
  ]);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /^Weekly triage for 2026-12-03: 8 items \(5 drive, 1 harness, 2 coverage\)/);
  assert.match(first.stdout, /drive: kitsilano, city world, snow \/ s1-2/);
  assert.equal(JSON.parse(readFileSync(saved, "utf8")).items.length, 8);
  const second = cli("triage.mjs", [
    "--soak",
    soak,
    "--previous",
    saved,
    "--week",
    "2026-12-10",
    "--format",
    "markdown",
    "--check",
    "new",
  ]);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /Since 2026-12-03: 0 new, 7 recurring, 0 flaky, 0 overdue, 1 fixed\./);
  assert.match(second.stdout, /No longer failing: kitsilano, city world, snow \/ s1-2\./);
  assert.equal(cli("triage.mjs", ["--soak", soak, "--check", "any"]).status, 1);
  assert.equal(
    cli("triage.mjs", ["--soak", soak, "--previous", saved, "--overdue", "2", "--check", "overdue"]).status,
    1,
  );
  const only = cli("triage.mjs", ["--soak", soak, "--only", "harness", "--format", "json"]);
  assert.deepEqual(JSON.parse(only.stdout).counts.items, 1);
  const issue = cli("triage.mjs", [
    "--soak",
    soak,
    "--format",
    "issue",
    "--run",
    "https://github.com/o/r/actions/runs/9",
  ]);
  assert.match(issue.stdout, /From \[this run\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/9\)/);
});

await test("the triage CLI refuses inputs it cannot read", () => {
  const root = tempTree({ "bad.json": "{}", "soak.json": JSON.stringify(SUMMARY) });
  assert.match(
    cli("triage.mjs", []).stderr,
    /Name a soak summary \(--soak\), benchmark reports \(--bench\) or the hard city slice/,
  );
  const bad = cli("triage.mjs", ["--soak", path.join(root, "bad.json")]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /bad\.json: expected a jev-soak-summary\/1 file/);
  const soak = path.join(root, "soak.json");
  assert.match(
    cli("triage.mjs", ["--soak", soak, "--previous", path.join(root, "bad.json")]).stderr,
    /is not a jev-triage\/1 file/,
  );
  assert.match(cli("triage.mjs", ["--soak", soak, "--check", "new"]).stderr, /--check new needs --previous/);
  assert.match(cli("triage.mjs", ["--soak", soak, "--week", "today"]).stderr, /--week is a date/);
  assert.match(cli("triage.mjs", ["--soak", soak, "--run", "http://x"]).stderr, /--run is an https address/);
  assert.match(cli("triage.mjs", ["--soak", soak, "--format", "html"]).stderr, /--format must be/);
  writeFileSync(path.join(root, "x"), "");
  assert.equal(cli("triage.mjs", ["--help"]).status, 0);
});

finish();
