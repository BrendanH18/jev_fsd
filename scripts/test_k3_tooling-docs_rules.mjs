// The repository rules added in scripts/check_repo_more.mjs: each fires on a small tree that
// breaks it and stays quiet on one that keeps it, the checkout itself has no finding, and
// check_repo.mjs selects by group, filters to changed files, times its rules, keeps a baseline
// and writes a run summary.
// node --experimental-default-type=module scripts/test_k3_tooling-docs_rules.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { groupOf, newFindings, RULES, repo, run, selectGroups, summaryMarkdown } from "./check_repo.mjs";
import {
  attributePattern,
  GROUPS,
  markdownTables,
  openFence,
  readEditorconfig,
  tableCells,
} from "./check_repo_more.mjs";
import { cli, finish, REPO, tempTree, test } from "./check_support.mjs";
import assert from "./safe_assert.mjs";

const findings = async (name, files, options) =>
  (await RULES[name].fn(repo(tempTree(files, options)))).map((f) => `${f.file}:${f.line}: ${f.message}`);
const fires = async (name, files, pattern, options) => {
  const found = await findings(name, files, options);
  assert.ok(
    found.some((f) => pattern.test(f)),
    `${name} should match ${pattern}: ${found.join(" | ") || "nothing"}`,
  );
};
const quiet = async (name, files, options) => {
  const found = await findings(name, files, options);
  assert.equal(found.length, 0, `${name}: ${found.join(" | ")}`);
};

const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1";
const workflow = (body, { head = "on:\n  push:\npermissions:\n  contents: read\n" } = {}) => ({
  ".github/workflows/x.yml": `name: X\n${head}jobs:\n${body}`,
});
const JOB = `  build:
    name: Build
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
      - name: Run
        run: echo hello
`;

await test("workflow-yaml: a workflow that does not parse, or gives a key twice", async () => {
  await fires(
    "workflow-yaml",
    { ".github/workflows/x.yml": "name: X\non:\n  push:\njobs:\n  a:\n    name: A\n    name: B\n" },
    /x\.yml:7: the key name is given twice/,
  );
  await fires("workflow-yaml", { ".github/dependabot.yml": "version: 2\nupdates:\n\t- a\n" }, /a tab indents a line/);
  await fires("workflow-yaml", { ".github/workflows/x.yml": "# nothing\n" }, /holds no mapping/);
  await quiet("workflow-yaml", workflow(JOB));
});

await test("run-expressions: a $\u007b{ }} expression inside a run script", async () => {
  const pasted = JOB.replace(
    "run: echo hello",
    "run: |\n          echo start\n          echo $\u007b{ github.event.pull_request.title }}",
  );
  await fires(
    "run-expressions",
    workflow(pasted),
    /x\.yml:15: job build: \$\{\{ github\.event\.pull_request\.title \}\} is pasted into the script/,
  );
  await fires(
    "run-expressions",
    workflow(JOB.replace("echo hello", "echo $\u007b{ matrix.shard }}")),
    /x\.yml:13: job build/,
  );
  const through = JOB.replace(
    "run: echo hello",
    'env:\n          TITLE: $\u007b{ github.event.pull_request.title }}\n        run: echo "$TITLE"',
  );
  await quiet("run-expressions", workflow(through));
});

const GATE = `  gate:
    name: Passed
    needs: [build]
    if: always()
    runs-on: ubuntu-24.04
    steps:
      - run: echo "$RESULTS"
        env:
          RESULTS: \${{ toJSON(needs) }}
`;

await test("gate-needs: a job the gate does not wait for", async () => {
  const extra = `  extra:\n    name: Extra\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo x\n`;
  await fires(
    "gate-needs",
    workflow(JOB + extra + GATE),
    /x\.yml:\d+: the gate Passed does not wait for extra: add it to its needs/,
  );
  await quiet("gate-needs", workflow(JOB + GATE));
  const deploy = `  deploy:\n    name: Deploy\n    needs: gate\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo x\n`;
  await quiet("gate-needs", workflow(JOB + GATE + deploy));
});

await test("workflow-permissions: no top-level permissions, or write access granted to every job", async () => {
  await fires("workflow-permissions", workflow(JOB, { head: "on:\n  push:\n" }), /no top-level `permissions`/);
  await fires(
    "workflow-permissions",
    workflow(JOB, { head: "on:\n  push:\npermissions:\n  contents: write\n" }),
    /x\.yml:5: contents: write is granted to every job/,
  );
  await fires(
    "workflow-permissions",
    workflow(JOB, { head: "on:\n  push:\npermissions: write-all\n" }),
    /top-level permissions are write-all/,
  );
  await fires(
    "workflow-permissions",
    workflow(JOB.replace("    name: Build\n", "    name: Build\n    permissions: write-all\n")),
    /job build takes write-all/,
  );
  await quiet(
    "workflow-permissions",
    workflow(JOB.replace("    name: Build\n", "    name: Build\n    permissions:\n      pages: write\n")),
  );
  await quiet("workflow-permissions", workflow(JOB, { head: "on:\n  push:\npermissions: {}\n" }));
});

await test("schedule-spread: two benchmark workflows on one weekday, a schedule on the hour, an unreadable cron", async () => {
  const scheduled = (cron, script = "scripts/soak.mjs") =>
    `name: S\non:\n  schedule:\n    - cron: '${cron}'\npermissions: {}\njobs:\n  a:\n    name: A\n    steps:\n      - run: node ${script}\n`;
  await fires(
    "schedule-spread",
    {
      ".github/workflows/a.yml": scheduled("17 9 * * 1"),
      ".github/workflows/b.yml": scheduled("43 9 * * 1", "scripts/bench_node.mjs"),
    },
    /b\.yml:4: runs drives on the same weekday as \.github\/workflows\/a\.yml/,
  );
  await fires("schedule-spread", { ".github/workflows/a.yml": scheduled("0 9 * * 1") }, /fires on the hour/);
  await fires(
    "schedule-spread",
    { ".github/workflows/a.yml": scheduled("*/5 * * * *") },
    /is not five fields of numbers/,
  );
  await quiet("schedule-spread", {
    ".github/workflows/a.yml": scheduled("17 9 * * 1"),
    ".github/workflows/b.yml": scheduled("43 9 * * 4"),
    ".github/workflows/c.yml": scheduled("29 8 * * 1", "scripts/other.mjs"),
  });
});

await test("action-versions: one action pinned to two commits or two versions", async () => {
  const other = "a".repeat(40);
  const second = `  more:\n    name: More\n    steps:\n      - uses: actions/checkout@${other} # v7.0.2\n`;
  await fires(
    "action-versions",
    workflow(JOB + second),
    /x\.yml:\d+: actions\/checkout is v7\.0\.2 \(aaaaaaaaaaaa\) here and v7\.0\.1 \(3d3c42e5aac5\)/,
  );
  await fires("action-versions", workflow(JOB + second.replace(other, SHA)), /is v7\.0\.2 .* here and v7\.0\.1/);
  await quiet("action-versions", workflow(JOB + second.replace(other, SHA).replace("v7.0.2", "v7.0.1")));
});

await test("required-checks: an unnamed job, or a required check no job is named for", async () => {
  await fires("required-checks", workflow(JOB.replace("    name: Build\n", "")), /job build has no name/);
  const agents = {
    "AGENTS.md": "The main ruleset requires two checks: `Build` and `Demo checks passed` (`demo.yml`). More.\n",
  };
  const found = await findings("required-checks", { ...workflow(JOB), ...agents });
  assert.deepEqual(found.sort(), [
    'AGENTS.md:1: no workflow job is named "Demo checks passed", so the required check would never report',
    "AGENTS.md:1: there is no workflow demo.yml",
  ]);
  await quiet("required-checks", {
    ...workflow(JOB),
    "AGENTS.md": "The main ruleset requires one check: `Build` (`x.yml`).\n",
  });
});

await test("run-pipefail: a pipe in a script that does not set pipefail", async () => {
  await fires(
    "run-pipefail",
    workflow(JOB.replace("echo hello", "make | tee log.txt")),
    /x\.yml:13: job build: the script pipes without `set -o pipefail`/,
  );
  await quiet(
    "run-pipefail",
    workflow(JOB.replace("run: echo hello", "run: |\n          set -o pipefail\n          make | tee log.txt")),
  );
  await quiet("run-pipefail", workflow(JOB.replace("run: echo hello", "shell: bash\n        run: make | tee log.txt")));
  await quiet("run-pipefail", workflow(JOB.replace("echo hello", `echo "a | b" || true # x | y`)));
});

await test("artifact-names: a matrix job that uploads one artifact name from every leg", async () => {
  const matrix = (name, extra = "") => `  legs:
    name: Legs
    strategy:
      matrix:
        shard: [0, 1]
    env:
      LEG: leg-\${{ matrix.shard }}
    steps:
      - uses: actions/upload-artifact@${"b".repeat(40)} # v7.0.2
${extra}        with:
          name: ${name}
          path: out.json
`;
  await fires("artifact-names", workflow(matrix("report")), /job legs runs 2 legs and uploads "report" from each/);
  await quiet("artifact-names", workflow(matrix("report-$\u007b{ matrix.shard }}")));
  await quiet("artifact-names", workflow(matrix("$\u007b{ env.LEG }}")));
  await quiet("artifact-names", workflow(matrix("log-$\u007b{ strategy.job-index }}")));
  await quiet("artifact-names", workflow(matrix("hard", "        if: $\u007b{ matrix.shard == 1 }}\n")));
  await quiet("artifact-names", workflow(matrix("report").replace("        shard: [0, 1]\n", "        shard: [0]\n")));
});

await test("report-only-jobs: a continue-on-error job that no later job reads", async () => {
  const soft = JOB.replace("    name: Build\n", "    name: Build\n    continue-on-error: true\n");
  await fires("report-only-jobs", workflow(soft), /x\.yml:9: job build is report-only and no job waits for it/);
  await quiet("report-only-jobs", workflow(soft + GATE));
});

await test("shell-syntax: a shell script bash cannot parse", async () => {
  await fires(
    "shell-syntax",
    { "scripts/a.sh": "#!/usr/bin/env bash\nif true; then\n  echo x\n" },
    /scripts\/a\.sh:\d+: .*(unexpected end of file|syntax error)/,
  );
  await quiet("shell-syntax", { "scripts/a.sh": "#!/usr/bin/env bash\nif true; then\n  echo x\nfi\n" });
});

await test("json-syntax: a tracked JSON file that does not parse, outside data and vendored code", async () => {
  await fires("json-syntax", { "tests/fixtures/a.json": '{\n  "a": 1,\n}\n' }, /tests\/fixtures\/a\.json:3: not JSON/);
  await quiet("json-syntax", { "a.json": '\uFEFF{"a": 1}\n', "data/maps/x.json": "{", "static/vendor/x.json": "{" });
});

await test("portable-paths: a symbolic link, a case-only twin, a name Windows refuses", async () => {
  await fires(
    "portable-paths",
    { "docs/Readme.md": "", "docs/README.md": "" },
    /differs from docs\/R(eadme|EADME)\.md only by case/,
  );
  await fires("portable-paths", { "docs/a:b.md": "" }, /"a:b\.md" is not a file name Windows accepts/);
  await fires("portable-paths", { "docs/aux.md": "" }, /"aux\.md" is not a file name/);
  await fires("portable-paths", { "docs/trailing ": "" }, /is not a file name Windows accepts/);
  const root = tempTree({ "a.txt": "x" });
  symlinkSync("a.txt", path.join(root, "link.txt"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  const found = (await RULES["portable-paths"].fn(repo(root))).map((f) => `${f.file}: ${f.message}`);
  assert.equal(found.length, 1);
  assert.match(found[0], /^link\.txt: a symbolic link/);
  await quiet("portable-paths", { "docs/a.md": "", "docs/b-c_d.md": "" });
});

const EDITOR =
  "root = true\n\n[*]\nend_of_line = lf\nindent_style = space\n\n[*.{js,mjs}]\nindent_size = 2\nmax_line_length = 120\n\n[*.py]\nindent_size = 4\nmax_line_length = 120\n";
const TOOLS = {
  "biome.jsonc": '{ "formatter": { "indentWidth": 2, "lineWidth": 120 } }',
  "pyproject.toml": "[tool.ruff]\nline-length = 120\n",
};

await test("editorconfig: missing, not the root, or disagreeing with Biome or Ruff", async () => {
  await fires("editorconfig", TOOLS, /no tracked \.editorconfig/);
  await fires(
    "editorconfig",
    { ...TOOLS, ".editorconfig": EDITOR.replace("root = true\n", "") },
    /`root = true` is missing/,
  );
  await fires(
    "editorconfig",
    { ...TOOLS, ".editorconfig": EDITOR.replace("max_line_length = 120\n\n[*.py]", "max_line_length = 100\n\n[*.py]") },
    /\*\.mjs: max_line_length is 100 but biome\.jsonc uses 120/,
  );
  await fires(
    "editorconfig",
    { ...TOOLS, ".editorconfig": EDITOR.replace("indent_size = 4", "indent_size = 2") },
    /\*\.py: indent_size is 2 but Ruff's formatter uses 4/,
  );
  await fires(
    "editorconfig",
    { ...TOOLS, ".editorconfig": EDITOR, "pyproject.toml": "[tool.ruff]\nline-length = 100\n" },
    /\*\.py: max_line_length is 120 but pyproject\.toml's Ruff settings uses 100/,
  );
  await fires(
    "editorconfig",
    { ...TOOLS, ".editorconfig": EDITOR.replace("end_of_line = lf\n", "") },
    /end_of_line = lf is not set/,
  );
  await quiet("editorconfig", { ...TOOLS, ".editorconfig": EDITOR });
  const config = readEditorconfig(EDITOR);
  assert.equal(config.root, true);
  assert.deepEqual(
    config.sections.map((s) => s.glob),
    ["*", "*.{js,mjs}", "*.py"],
  );
});

await test("generated-attributes: an unmarked generated tree, or a pattern that matches nothing", async () => {
  const tree = { "data/maps/a.v6.pack.json": "{}", "static/vendor/three/build/three.module.js": "", "uv.lock": "" };
  await fires("generated-attributes", tree, /no tracked \.gitattributes/);
  await fires(
    "generated-attributes",
    { ...tree, ".gitattributes": "data/maps/** linguist-generated\nuv.lock linguist-generated\n" },
    /static\/vendor\/three\/build is generated or vendored but not marked/,
  );
  const all = "static/vendor/** linguist-vendored\ndata/maps/** linguist-generated\nuv.lock linguist-generated\n";
  await fires(
    "generated-attributes",
    { ...tree, ".gitattributes": `${all}data/old/** linguist-generated\n` },
    /\.gitattributes:4: data\/old\/\*\* matches no tracked file/,
  );
  await quiet("generated-attributes", { ...tree, ".gitattributes": `# comment\n${all}` });
  // A single generated file is asked for only when it is there, whatever else its directory holds.
  await fires(
    "generated-attributes",
    { ...tree, "data/results.json": "{}", ".gitattributes": all },
    /data\/results\.json is generated or vendored but not marked/,
  );
  assert.ok(attributePattern("static/vendor/**").test("static/vendor/three/a/b.js"));
  assert.ok(attributePattern("*.gz").test("data/recordings/a.json.gz"));
  assert.ok(!attributePattern("data/*.json").test("data/maps/a.json"));
  assert.ok(attributePattern("uv.lock").test("uv.lock"));
});

await test("changelog: the changelog's structure is a repository rule", async () => {
  const good =
    "# Changelog\n\n## Unreleased\n\n## 0.4.0 (26 November 2026)\n\n- Ship the first thing people asked for.\n";
  await fires(
    "changelog",
    { "CHANGELOG.md": good.replace("## Unreleased\n\n", "") },
    /CHANGELOG\.md:1: there is no `## Unreleased` section/,
  );
  await fires(
    "changelog",
    { "CHANGELOG.md": good, "pyproject.toml": '[project]\nversion = "0.5.0"\n' },
    /CHANGELOG\.md:5: the newest release is 0\.4\.0 but pyproject\.toml's version is 0\.5\.0/,
  );
  await quiet("changelog", { "CHANGELOG.md": good, "pyproject.toml": '[project]\nversion = "0.4.0"\n' });
  await quiet("changelog", { "README.md": "# R\n" });
});

await test("doc-tables: a table row with more or fewer cells than its header", async () => {
  assert.deepEqual(tableCells("| a | `x | y` | b \\| c |"), ["a", "`x | y`", "b \\| c"]);
  assert.deepEqual(tableCells("a | b"), ["a", "b"]);
  assert.deepEqual(tableCells("| a | ` | b |"), ["a", "`", "b"]);
  const page =
    "# T\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 1 | 2 | 3 |\n| only |\n\ntext | with a bar\n\n```\n| x | y |\n|---|---|\n| 1 |\n```\n";
  assert.deepEqual(markdownTables(page)[0], {
    line: 3,
    columns: 2,
    rows: [
      { line: 5, cells: 2 },
      { line: 6, cells: 3 },
      { line: 7, cells: 1 },
    ],
  });
  const found = await findings("doc-tables", { "docs/a.md": page });
  assert.deepEqual(found, [
    "docs/a.md:6: this row has 3 cells and the table's header has 2; GitHub drops or blanks the difference (write a literal bar as \\|)",
    "docs/a.md:7: this row has 1 cell and the table's header has 2; GitHub drops or blanks the difference (write a literal bar as \\|)",
  ]);
  await quiet("doc-tables", { "docs/a.md": "# T\n\n| A | B |\n|:--|--:|\n| `a|b` | c \\| d |\n" });
});

await test("doc-fences: a code fence that never closes", async () => {
  assert.equal(openFence("a\n```sh\nx\n```\nb\n"), 0);
  assert.equal(openFence("a\n```sh\nx\n"), 2);
  assert.equal(openFence("~~~~\n```\n~~~~\n"), 0);
  assert.equal(openFence("```\n```` not a close\n"), 1);
  await fires(
    "doc-fences",
    { "docs/validation/a.md": "# A\n\n```\ncode\n" },
    /docs\/validation\/a\.md:3: this code fence never closes/,
  );
  await quiet("doc-fences", { "docs/a.md": "# A\n\n```\ncode\n```\n" });
});

await test("doc-http-links: an http link to another machine", async () => {
  await fires(
    "doc-http-links",
    { "docs/a.md": "# A\n\nSee [it](http://example.org/x) and <http://example.com>.\n" },
    /docs\/a\.md:3: http:\/\/example\.org\/x is an http link; use https/,
  );
  await quiet("doc-http-links", {
    "docs/a.md":
      "# A\n\n[app](http://localhost:8322/bench) [b](http://127.0.0.1:8322) `http://example.org` [c](https://example.org)\n",
  });
});

await test("console-imports: a path no page serves, or a module that is not there", async () => {
  await fires(
    "console-imports",
    { "docs/a.md": '# A\n\n`await import("/static/js/sim/a.js")`\n', "static/js/sim/a.js": "" },
    /docs\/a\.md:3: no page serves \/static\/js\/sim\/a\.js; import\(new URL\("js\/sim\/a\.js", document\.baseURI\)\)/,
  );
  await fires(
    "console-imports",
    { "static/js/sim/a.js": '//   await import(new URL("js/sim/b.js", document.baseURI));\n' },
    /static\/js\/sim\/a\.js:1: there is no static\/js\/sim\/b\.js to import/,
  );
  await quiet("console-imports", {
    "docs/a.md": '# A\n\n`await import(new URL("js/sim/a.js", document.baseURI))` in [it](../static/js/sim/a.js)\n',
    "static/js/sim/a.js": "",
  });
});

await test("empty-checks: a test file with no test, a Node check with no assertion", async () => {
  await fires(
    "empty-checks",
    { "tests/test_a.py": "import unittest\n\nclass A(unittest.TestCase):\n    pass\n" },
    /tests\/test_a\.py:1: defines no `def test/,
  );
  await fires(
    "empty-checks",
    { "scripts/test_a.mjs": 'console.log("fine");\n' },
    /scripts\/test_a\.mjs:1: asserts nothing/,
  );
  await quiet("empty-checks", {
    "tests/test_a.py": "class A:\n    def test_one(self):\n        pass\n",
    "tests/helpers.py": "",
    "scripts/test_a.mjs": 'import assert from "node:assert/strict";\nassert.ok(true);\n',
  });
});

await test("tool-usage: an option a script parses and its usage text leaves out", async () => {
  const tool = (usage) =>
    `const USAGE = \`Usage: x\n${usage}\`;\nconst { args } = parseOptions(argv, ["json", "since"], ["list"]);\n`;
  await fires(
    "tool-usage",
    { "scripts/x.mjs": tool("  --json PATH\n  --list\n") },
    /scripts\/x\.mjs:\d+: --since is parsed but the usage text does not mention it/,
  );
  await fires(
    "tool-usage",
    { "scripts/x.mjs": tool("  --json PATH\n  --since-then\n  --list\n") },
    /--since is parsed/,
  );
  await quiet("tool-usage", { "scripts/x.mjs": tool("  --json PATH\n  --since REF\n  --list\n") });
  await quiet("tool-usage", { "scripts/test_x.mjs": tool("") });
});

await test("ci-doc: the generated workflow table of the CI page is stale or unmarked", async () => {
  const tree = workflow(JOB);
  await fires(
    "ci-doc",
    { ...tree, "docs/reference/ci.md": "# CI\n\n<!-- workflows:start -->\nold\n<!-- workflows:end -->\n" },
    /ci\.md:3: the workflow table is out of date; run node scripts\/workflow_tools\.mjs --doc --write/,
  );
  await fires("ci-doc", { ...tree, "docs/reference/ci.md": "# CI\n" }, /has no <!-- workflows:start -->/);
  await quiet("ci-doc", tree);
});

await test("the checkout has no finding under any rule, and every rule belongs to one group", async () => {
  const mine = Object.values(GROUPS).flat();
  assert.equal(new Set(mine).size, mine.length, "a rule is in two groups");
  for (const name of Object.keys(RULES)) assert.ok(groupOf(name), `${name} is in no group`);
  for (const name of mine) assert.ok(RULES[name], `group lists the unknown rule ${name}`);
  const found = await run(REPO);
  assert.deepEqual(
    found.map((f) => `${f.file}:${f.line}: ${f.rule}: ${f.message}`),
    [],
  );
});

await test("check_repo --group runs one group's rules, and --list names each rule's group", () => {
  assert.deepEqual(
    selectGroups("tests"),
    GROUPS.tests.filter((n) => RULES[n]).sort((a, b) => Object.keys(RULES).indexOf(a) - Object.keys(RULES).indexOf(b)),
  );
  assert.throws(() => selectGroups("nope"), /Unknown group nope; the groups are ci, docs, tests, repo/);
  const list = cli("check_repo.mjs", ["--list"]);
  assert.match(list.stdout, /^gate-needs +ci +each gate job/m);
  assert.match(list.stdout, /^doc-tables +docs +every row/m);
  const repoGroup = cli("check_repo.mjs", ["--group", "repo"]);
  assert.equal(repoGroup.status, 0, repoGroup.stdout + repoGroup.stderr);
  assert.match(repoGroup.stderr, new RegExp(`check_repo: ${GROUPS.repo.length} rules, no findings`));
  const both = cli("check_repo.mjs", ["--group", "ci", "--rule", "doc-*"]);
  assert.equal(both.status, 2);
  assert.match(both.stderr, /No rule is in both --rule and --group/);
});

await test("check_repo --changed and --since keep only findings in the changed files", () => {
  const some = cli("check_repo.mjs", ["--rule", "doc-tables,doc-fences", "--changed", "docs/agents.md,README.md"]);
  assert.equal(some.status, 0, some.stdout);
  assert.match(some.stderr, /2 rules, no findings in 2 changed files/);
  const piped = cli("check_repo.mjs", ["--rule", "doc-fences", "--changed", "-"], { input: "docs/agents.md\n" });
  assert.match(piped.stderr, /in 1 changed file$/m);
  const since = cli("check_repo.mjs", ["--rule", "doc-fences", "--since", "HEAD"]);
  assert.equal(since.status, 0, since.stderr);
  assert.match(since.stderr, /no findings in \d+ changed files?/);
  assert.match(
    cli("check_repo.mjs", ["--since", "no-such-ref"]).stderr,
    /Cannot list the files changed since no-such-ref/,
  );
  assert.match(cli("check_repo.mjs", ["--since", "HEAD", "--changed", "a"]).stderr, /use one/);
});

await test("check_repo --timings prints each rule's time, slowest first", () => {
  const timed = cli("check_repo.mjs", ["--rule", "doc-fences,json-syntax,shell-syntax", "--timings"]);
  assert.equal(timed.status, 0, timed.stderr);
  const rows = timed.stderr.split("\n").filter((l) => / ms {2}/.test(l));
  assert.equal(rows.length, 4);
  assert.match(rows.at(-1), /^ *\d+ ms {2}total$/);
  const ms = rows.slice(0, 3).map((l) => Number(/(\d+) ms/.exec(l)[1]));
  assert.ok(ms[0] >= ms[1] && ms[1] >= ms[2]);
});

await test("a baseline excuses the findings it holds, by rule, file and message, and no others", () => {
  const a = { rule: "r", file: "f.md", line: 3, message: "m" };
  assert.deepEqual(newFindings([a], [{ ...a, line: 9 }]), []);
  assert.deepEqual(newFindings([a, { ...a, line: 5 }], [a]), [{ ...a, line: 5 }]);
  assert.deepEqual(newFindings([a], [{ ...a, message: "other" }]), [a]);
  const root = tempTree({});
  const saved = path.join(root, "baseline.json");
  const save = cli("check_repo.mjs", ["--rule", "doc-fences", "--save-baseline", saved]);
  assert.equal(save.status, 0, save.stderr);
  assert.match(save.stderr, /saved 0 findings as the baseline/);
  assert.equal(JSON.parse(readFileSync(saved, "utf8")).format, "jev-repo-baseline/1");
  assert.equal(cli("check_repo.mjs", ["--rule", "doc-fences", "--baseline", saved]).status, 0);
  writeFileSync(saved, "{}");
  assert.match(
    cli("check_repo.mjs", ["--rule", "doc-fences", "--baseline", saved]).stderr,
    /is not a jev-repo-baseline\/1 file/,
  );
});

await test("check_repo --summary appends a Markdown table of rules and findings", () => {
  const md = summaryMarkdown(
    ["doc-tables", "doc-fences"],
    [{ rule: "doc-tables", file: "docs/a.md", line: 4, message: "a | b" }],
  );
  assert.match(
    md,
    /^## Repository rules\n\n1 finding from 2 rules\.\n\n\| Rule \| Group \| Findings \|\n\|---\|---\|---\|\n\| doc-tables \| docs \| 1 \|\n/,
  );
  assert.match(md, /\| docs\/a\.md:4 \| doc-tables \| a \\\| b \|/);
  const root = tempTree({ "summary.md": "before\n" });
  const out = path.join(root, "summary.md");
  const ran = cli("check_repo.mjs", ["--rule", "doc-fences", "--summary", out]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(readFileSync(out, "utf8"), "before\n## Repository rules\n\n1 rule, no findings.\n");
});

finish();
