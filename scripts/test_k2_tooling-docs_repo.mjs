// scripts/check_repo.mjs: each repository rule fires on a small tree that breaks it and stays
// quiet on one that keeps it, the CLI selects, lists and annotates, and the real checkout has no
// finding under any rule.
// node --experimental-default-type=module scripts/test_k2_tooling-docs_repo.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { constantValue, featureTable, locate, markdownParts, RULES, repo, run, splitArgs } from "./check_repo.mjs";

const SCRIPT = fileURLToPath(new URL("./check_repo.mjs", import.meta.url));
const REPO = fileURLToPath(new URL("..", import.meta.url));
let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

// A temporary git repository with these files committed (untracked: written after the commit).
function tree(files, untracked = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "k2-repo-"));
  const write = (all) => {
    for (const [file, text] of Object.entries(all)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
  };
  write(files);
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  write(untracked);
  return root;
}
const findings = async (name, files, untracked) => {
  const root = tree(files, untracked);
  try {
    return (await RULES[name].fn(repo(root))).map((f) => `${f.file}:${f.line}: ${f.message}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};
const fires = async (name, files, pattern, untracked) => {
  const found = await findings(name, files, untracked);
  assert.ok(
    found.some((f) => pattern.test(f)),
    `${name} should match ${pattern}: ${found.join(" | ") || "nothing"}`,
  );
};
const quiet = async (name, files, untracked) => {
  const found = await findings(name, files, untracked);
  assert.equal(found.length, 0, `${name}: ${found.join(" | ")}`);
};

await test("claude-md: a CLAUDE.md with instructions, or without an AGENTS.md beside it", async () => {
  await fires("claude-md", { "CLAUDE.md": "Always do X\n", "AGENTS.md": "" }, /holds only `@AGENTS.md`/);
  await fires(
    "claude-md",
    { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "", "sub/CLAUDE.md": "@AGENTS.md\n" },
    /sub\/AGENTS.md is missing/,
  );
  await quiet("claude-md", { "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "" });
});

await test("instructions-tracked: an ignored AGENTS.md or shared settings, or a tracked machine-local file", async () => {
  const base = {
    "AGENTS.md": "",
    "CLAUDE.md": "@AGENTS.md\n",
    "biome.jsonc": "{}",
    "pyproject.toml": "",
    "package.json": "{}",
  };
  await fires(
    "instructions-tracked",
    { ...base, ".gitignore": "AGENTS.md\n.claude/settings.local.json\n.claude/worktrees/\n" },
    /AGENTS.md.*\.gitignore rule/,
  );
  await fires(
    "instructions-tracked",
    { ...base, ".gitignore": ".claude/settings.local.json\n" },
    /\.claude\/worktrees\/x \(machine-local\) must be ignored/,
  );
  await quiet("instructions-tracked", { ...base, ".gitignore": ".claude/settings.local.json\n.claude/worktrees/\n" });
});

await test("python-test-names: a hyphen keeps unittest discover from importing a test", async () => {
  await fires("python-test-names", { "tests/test_k2_a-b.py": "" }, /never runs/);
  await quiet("python-test-names", { "tests/test_k2_a_b.py": "", "tests/helpers.py": "" });
});

await test("browser-tests-in-ci: a Playwright check no workflow runs", async () => {
  await fires(
    "browser-tests-in-ci",
    { "scripts/test_x_browser.py": "", ".github/workflows/demo.yml": "run: true\n" },
    /no workflow runs/,
  );
  await quiet("browser-tests-in-ci", {
    "scripts/test_x_browser.py": "",
    ".github/workflows/demo.yml": "run: python scripts/test_x_browser.py\n",
  });
});

await test("node-check-exit: an Autopilot, or bench/runner.js reached through another module, without process.exit", async () => {
  const runner = {
    "static/js/bench/runner.js": "export const run = 1;\n",
    "static/js/lab/evaluation.js": 'import { run } from "../bench/runner.js";\nexport const e = run;\n',
  };
  await fires(
    "node-check-exit",
    { ...runner, "scripts/test_a.mjs": "const a = new Autopilot(world);\n" },
    /builds an Autopilot/,
  );
  await fires(
    "node-check-exit",
    { ...runner, "scripts/test_b.mjs": 'import { e } from "../static/js/lab/evaluation.js";\n' },
    /MessageChannel/,
  );
  await quiet("node-check-exit", {
    ...runner,
    "scripts/test_b.mjs": 'import { e } from "../static/js/lab/evaluation.js";\nprocess.exit(0);\n',
  });
});

await test("sim-asserts: comparisons on a World, a route or a context's World; option objects and safe_assert pass", async () => {
  await fires(
    "sim-asserts",
    { "scripts/test_a.mjs": "assert.equal(world.laneClosures.world, world);\n" },
    /a failure prints its whole graph/,
  );
  await fires("sim-asserts", { "scripts/test_a.mjs": "assert.deepEqual(\n  route,\n  other,\n);\n" }, /test_a.mjs:1:/);
  await fires(
    "sim-asserts",
    { "scripts/test_a.mjs": "assert.equal(ctx.world.snowbanks.world, ctx.world);\n" },
    /sim object/,
  );
  await quiet("sim-asserts", {
    "scripts/test_a.mjs":
      'assert.equal(challenge.map, "calgary");\nassert.deepEqual(city.fleet, free.fleet);\nassert.ok(world);\nassert.equal(world.t, 3);\n',
    "scripts/test_b.mjs": 'import assert from "./safe_assert.mjs";\nassert.equal(world, other);\n',
  });
  assert.deepEqual(splitArgs('a, f(b, c), "x,y")', 0), ["a", " f(b, c)", ' "x,y"']);
});

await test("workflow-paths: a script a workflow runs that is not there", async () => {
  await fires("workflow-paths", { ".github/workflows/x.yml": "run: node scripts/gone.mjs\n" }, /scripts\/gone.mjs/);
  await quiet("workflow-paths", {
    ".github/workflows/x.yml": "run: node scripts/here.mjs scripts/test_*.mjs\n",
    "scripts/here.mjs": "",
  });
});

await test("tool-config: a second npm package, a non-Biome script, warnings allowed, or Biome reaching data/", async () => {
  const biome = '{ "files": { "includes": ["static/js/**/*.js"] } }';
  const pkg = (extra) =>
    JSON.stringify({
      scripts: { lint: "biome ci --error-on-warnings .", format: "biome check --write ." },
      devDependencies: { "@biomejs/biome": "2" },
      ...extra,
    });
  await quiet("tool-config", { "package.json": pkg(), "biome.jsonc": biome });
  await fires(
    "tool-config",
    { "package.json": pkg({ dependencies: { leftpad: "1" } }), "biome.jsonc": biome },
    /only npm package/,
  );
  await fires(
    "tool-config",
    {
      "package.json": pkg({ scripts: { lint: "biome ci .", format: "biome check --write .", test: "jest" } }),
      "biome.jsonc": biome,
    },
    /runs jest/,
  );
  await fires(
    "tool-config",
    { "package.json": pkg({ scripts: { lint: "biome ci .", format: "biome format" } }), "biome.jsonc": biome },
    /--error-on-warnings/,
  );
  await fires(
    "tool-config",
    { "package.json": pkg(), "biome.jsonc": '{ "files": { "includes": ["data/**/*.json"] } }' },
    /leaves out/,
  );
});

await test("node-version and python-version: a workflow off Node 22 or off the pinned Python", async () => {
  const boat = { "scripts/boat-check.sh": 'grep -q "^v22\\."\n' };
  await fires("node-version", { ...boat, ".github/workflows/x.yml": "node-version: '20'\n" }, /node-version 20/);
  await fires("node-version", { "scripts/boat-check.sh": "dist=latest-v24.x\n" }, /installs Node 24/);
  await quiet("node-version", {
    ...boat,
    ".github/workflows/x.yml": `node-version: '22'\nnode-version: ${"$"}{{ matrix.node }}\n`,
  });
  const py = {
    ".python-version": "3.12\n",
    "pyproject.toml": 'requires-python = ">=3.10"\ntarget-version = "py310"\n',
  };
  await fires("python-version", { ...py, ".github/workflows/x.yml": "python-version: '3.11'\n" }, /pins 3.12/);
  await fires(
    "python-version",
    { ...py, "pyproject.toml": 'requires-python = ">=3.11"\ntarget-version = "py310"\n' },
    /Ruff targets 3.10/,
  );
  await quiet("python-version", { ...py, ".github/workflows/x.yml": "python-version: '3.12'\n" });
});

await test("workflow-timeouts: a job with no timeout-minutes (a reusable workflow call is exempt)", async () => {
  const wf = (body) => ({ ".github/workflows/x.yml": `on: push\njobs:\n${body}` });
  await fires(
    "workflow-timeouts",
    wf("  build:\n    runs-on: ubuntu-24.04\n    steps: []\n"),
    /job build sets no timeout-minutes/,
  );
  await quiet(
    "workflow-timeouts",
    wf("  build:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n  call:\n    uses: ./.github/workflows/y.yml\n"),
  );
});

await test("reference-index: a reference page the index does not link", async () => {
  await fires(
    "reference-index",
    { "docs/reference/README.md": "- [A](a.md)\n", "docs/reference/a.md": "", "docs/reference/b.md": "" },
    /does not link b.md/,
  );
  await quiet("reference-index", { "docs/reference/README.md": "- [A](a.md#top)\n", "docs/reference/a.md": "" });
});

await test("doc-identifiers: a name placed in a file it is not in; flags and bare file names resolve too", async () => {
  const files = {
    "static/js/sim/npc.js": "export function trafficYield() {}\n",
    "scripts/tool.mjs": 'const names = ["only"];\n',
  };
  await fires(
    "doc-identifiers",
    { ...files, "docs/x.md": "Traffic (`geeseYield` in `sim/npc.js`) holds.\n" },
    /`geeseYield` is not in static\/js\/sim\/npc.js/,
  );
  await fires("doc-identifiers", { ...files, "docs/x.md": "See `run` (`sim/gone.js`).\n" }, /names no file/);
  await fires("doc-identifiers", { ...files, "docs/x.md": "`--never` in `scripts/tool.mjs`\n" }, /--never/);
  await quiet("doc-identifiers", {
    ...files,
    "docs/x.md":
      "Traffic (`trafficYield` in `npc.js`), `--only` in `scripts/tool.mjs`.\n```\n`gone` in `sim/npc.js`\n```\n",
    "docs/validation/old.md": "`gone` in `sim/npc.js`\n",
  });
});

await test("doc-paths: a missing path, and an uncommitted run or snapshot under the gitignored data directories", async () => {
  await fires("doc-paths", { "docs/x.md": "See `scripts/gone.mjs`.\n" }, /scripts\/gone.mjs does not exist/);
  await fires("doc-paths", { "docs/x.md": "See `data/snapshots/fresh.json`.\n" }, /is not committed/, {
    "data/snapshots/fresh.json": "{}",
  });
  await quiet("doc-paths", {
    "docs/x.md":
      "See `scripts/here.mjs`, `data/runs/20261111-1-rules` and `data/maps/` and `data/llm-endpoints.json`.\n",
    "scripts/here.mjs": "",
    "data/runs/20261111-1-rules.json": "{}",
    "data/maps/a.json": "{}",
  });
});

await test("doc-options: an option a documented command passes that the script never reads", async () => {
  const files = { "scripts/tool.mjs": 'parseOptions(argv, ["only", "json"]);\nif (a === "--check") {}\n' };
  await fires(
    "doc-options",
    { ...files, "docs/x.md": "Run `node scripts/tool.mjs --onyl x`.\n" },
    /does not read --onyl/,
  );
  await fires("doc-options", { ...files, "docs/x.md": "```sh\nnode scripts/tool.mjs --check --nope\n```\n" }, /--nope/);
  await quiet("doc-options", {
    ...files,
    "docs/x.md": "`node scripts/tool.mjs --only a --json -` and `scripts/tool.mjs --check -- node x.mjs --anything`\n",
  });
});

await test("pack-filenames: a pack name from another PACK_VERSION or one not committed", async () => {
  // (names built here, so this file holds no pack name of its own for the rule to find)
  const pack = (key, v) => `${key}.v${v}.pack.json`;
  const base = { "jev/osm/pack.py": 'PACK_VERSION = "6"\n', [`data/maps/${pack("0123456789ab", 6)}`]: "{}" };
  await fires(
    "pack-filenames",
    { ...base, "scripts/test_a.mjs": `"${pack("0123456789ab", 5)}"\n` },
    /v5 pack; PACK_VERSION is 6/,
  );
  await fires(
    "pack-filenames",
    { ...base, "tests/test_a.py": `"${pack("ffffffffffff", 6)}"\n` },
    /not a committed pack/,
  );
  await quiet("pack-filenames", { ...base, "scripts/test_a.mjs": `"${pack("0123456789ab", 6)}"\n` });
});

await test("fixtures-used: a fixture nothing reads", async () => {
  await fires(
    "fixtures-used",
    { "tests/fixtures/orphan.json": "{}", "tests/test_a.py": "" },
    /no test or script reads/,
  );
  await quiet("fixtures-used", {
    "tests/fixtures/cases.json": "{}",
    "tests/test_a.py": 'open("fixtures/cases.json")\n',
  });
});

await test("issue-templates: a template without front matter or its about line, and a chooser link to no file", async () => {
  await fires("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "Just text\n" }, /no front matter/);
  await fires("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "---\nname: A\n---\nBody\n" }, /no about/);
  await fires(
    "issue-templates",
    { ".github/ISSUE_TEMPLATE/config.yml": "contact_links:\n  - url: https://github.com/o/r/blob/main/docs/gone.md\n" },
    /docs\/gone.md, which does not exist/,
  );
  await quiet("issue-templates", { ".github/ISSUE_TEMPLATE/a.md": "---\nname: A\nabout: B\n---\nBody\n" });
});

await test("boat-check-docs and node-checks-docs: an option or variable development.md never mentions", async () => {
  const script = { "scripts/boat-check.sh": `x=${"$"}{JEV_BOAT_NEW:-}\n        --full)\n        --save|--status)\n` };
  await fires(
    "boat-check-docs",
    { ...script, "docs/reference/development.md": "--full --save --status\n" },
    /JEV_BOAT_NEW/,
  );
  await fires(
    "boat-check-docs",
    { ...script, "docs/reference/development.md": "--full JEV_BOAT_NEW\n" },
    /--save is not documented/,
  );
  const usage = { "scripts/node_checks.mjs": "const USAGE = `Usage\n  --jobs N  x\n  --quiet   y`;\n" };
  await fires(
    "node-checks-docs",
    { ...usage, "docs/reference/development.md": "--jobs\n" },
    /--quiet is not documented/,
  );
  await quiet("node-checks-docs", { ...usage, "docs/reference/development.md": "--jobs and --quiet\n" });
});

await test("challenge-docs: a challenge whose title the challenge list lacks", async () => {
  const mod = {
    "static/js/lab/challenges/zipper.js": 'export const challenge = { id: "zipper", title: "Take turns" };\n',
  };
  await fires("challenge-docs", { ...mod, "docs/challenges.md": "| **Other** |\n" }, /"Take turns"/);
  await quiet("challenge-docs", {
    ...mod,
    "docs/challenges.md": "| **Take turns** |\n",
    "static/js/lab/challenges/shared/kit.js": "",
  });
});

await test("env-example: a JEV_FSD_ or TYPESAFE_ variable the server reads that the template omits", async () => {
  const code = {
    "jev/config.py":
      'quiet = settings.get("JEV_FSD_QUIET")\nkey = os.environ.get("TYPESAFE_API_KEY")\nprefix = "JEV_FSD_LLM_KEY_"\n',
  };
  await fires(
    "env-example",
    { ...code, ".env.example": "TYPESAFE_API_KEY=\n" },
    /jev\/config.py:1: reads JEV_FSD_QUIET/,
  );
  await quiet("env-example", { ...code, ".env.example": "TYPESAFE_API_KEY=\n# JEV_FSD_QUIET=1\n" });
});

await test("dependabot: an ecosystem with a lock file but no updates, or updates without a cooldown", async () => {
  const locks = { "uv.lock": "", "package-lock.json": "{}", ".github/workflows/x.yml": "jobs: {}\n" };
  const entry = (eco, cool = true) =>
    `  - package-ecosystem: ${eco}\n    directory: /\n${cool ? "    cooldown:\n      default-days: 7\n" : ""}`;
  await fires(
    "dependabot",
    { ...locks, ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv")}` },
    /no npm updates/,
  );
  await fires(
    "dependabot",
    { ...locks, ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv", false)}${entry("npm")}` },
    /uv updates wait no cooldown/,
  );
  await quiet("dependabot", {
    ...locks,
    ".github/dependabot.yml": `updates:\n${entry("github-actions")}${entry("uv")}${entry("npm")}`,
  });
});

await test("doc-constants: a documented value that differs from the constant's one definition", async () => {
  const code = {
    "static/js/lab/history.js":
      "export const MAX_SAVED_RUNS = 20;\nexport const MAX_SAVED_BYTES = 200 * 1024 * 1024;\nconst TWICE = 1;\n",
    "scripts/x.mjs": "const TWICE = 2;\n",
  };
  await fires(
    "doc-constants",
    { ...code, "docs/x.md": "The newest `MAX_SAVED_RUNS` (25) runs.\n" },
    /is 20 in the code, not 25/,
  );
  await fires(
    "doc-constants",
    { ...code, "docs/x.md": "Within 100 MiB `MAX_SAVED_BYTES`.\n" },
    /is 200 MiB in the code, not 100 MiB/,
  );
  await quiet("doc-constants", {
    ...code,
    "docs/x.md": "`MAX_SAVED_RUNS` (20) within `MAX_SAVED_BYTES` (200 MiB); `TWICE` (3) has two definitions.\n",
  });
  assert.equal(constantValue("9 * 1024 * 1024"), 9437184);
  assert.equal(constantValue("1_000"), 1000);
  assert.equal(constantValue("process.exit()"), null);
});

await test("doc-url-flags: a URL parameter no browser code reads", async () => {
  const app = {
    "static/js/main.js": 'params.get("challenge");\n',
    "static/js/sim/features/geese.js": 'export default {\n  key: "geese",\n};\n',
    "static/js/sim/features/scrambles.js": 'export default {\n  key: "scrambles",\n  flag: "scramble",\n};\n',
  };
  await fires("doc-url-flags", { ...app, "docs/x.md": "Open `/?geeze=0`.\n" }, /no URL parameter geeze/);
  await quiet("doc-url-flags", {
    ...app,
    "docs/x.md":
      "`/?challenge=zipper&geese=0&scramble=0`, `https://example.com/?q=1` and `GET /api/v1/models?output_modalities=x`\n",
  });
});

await test("doc-options: a documented command that runs a script that is not there", async () => {
  await fires(
    "doc-options",
    { "docs/x.md": "```sh\nnode scripts/renamed_tool.mjs --x\n```\n" },
    /runs scripts\/renamed_tool.mjs, which does not exist/,
  );
});

await test("executable-scripts: a shell script without its #! line or its executable bit", async () => {
  const root = tree({ "scripts/a.sh": "#!/usr/bin/env bash\necho a\n", "scripts/b.sh": "echo b\n" });
  try {
    execFileSync("git", ["update-index", "--chmod=+x", "scripts/a.sh"], { cwd: root });
    const found = (await RULES["executable-scripts"].fn(repo(root))).map((f) => `${f.file}: ${f.message}`);
    assert.deepEqual(found, [
      "scripts/b.sh: starts without a #! line",
      "scripts/b.sh: is not executable (git mode 100644); git update-index --chmod=+x scripts/b.sh",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("browser-groups: a --group the browser check does not have", async () => {
  const script = {
    "scripts/test_browser_pages.py":
      'GROUPS = ["pages", "practice"]\nparser.add_argument("--group", choices=(*GROUPS, "ui"), help="x")\n',
  };
  await fires(
    "browser-groups",
    { ...script, ".github/workflows/demo.yml": "script: scripts/test_browser_pages.py --group parking\n" },
    /--group parking is not a group/,
  );
  await quiet("browser-groups", {
    ...script,
    ".github/workflows/demo.yml": "script: scripts/test_browser_pages.py --group pages\n",
    "docs/x.md": "`scripts/test_browser_pages.py --group ui`\n",
  });
});

await test("line-endings, large-files, no-secrets and gitignore-secrets", async () => {
  await fires("line-endings", { "docs/x.md": "one\r\ntwo\r\n" }, /docs\/x.md:1: has CRLF/);
  await quiet("line-endings", { "docs/x.md": "one\ntwo\n", "data/maps/x.json": "{}\r\n" });
  await fires("large-files", { "scripts/blob.json": "x".repeat(5 * 1024 * 1024 + 1) }, /is 5.0 MiB/);
  await quiet("large-files", { "data/maps/big.json": "x".repeat(5 * 1024 * 1024 + 1) });
  // (the key shapes are put together here, so this file holds none for the rule to find)
  const key = ["sk", "ant", "api03", "x".repeat(24)].join("-");
  await fires("no-secrets", { "docs/x.md": `export ANTHROPIC_API_KEY=${key}\n` }, /looks like an Anthropic API key/);
  await fires("no-secrets", { ".env": "TYPESAFE_API_KEY=x\n" }, /an environment file is committed/);
  await quiet("no-secrets", {
    ".env.example": "TYPESAFE_API_KEY=\n",
    "docs/x.md": "Set `ANTHROPIC_API_KEY` in .env.\n",
  });
  await fires("gitignore-secrets", { ".gitignore": "*.pem\n" }, /\.env would be committable/);
  await fires("gitignore-secrets", { ".gitignore": ".env\n.env.*\n*.pem\n*.key\n" }, /\.env\.example is ignored/);
  await quiet("gitignore-secrets", { ".gitignore": ".env\n.env.*\n!.env.example\n*.pem\n*.key\n" });
});

await test("doc-titles: a page without its # title, or with two", async () => {
  await fires("doc-titles", { "docs/x.md": "Some text\n# Late title\n" }, /does not open with/);
  await quiet("doc-titles", {
    "README.md": '<div align="center">\n\n# Project\n\n</div>\n',
    "CLAUDE.md": "@AGENTS.md\n",
  });
  await fires("doc-titles", { "docs/x.md": "# One\n\n# Two\n" }, /has 2 level-1 headings/);
  await quiet("doc-titles", { "docs/x.md": "<!-- note -->\n# Title\n\n```\n# not a heading\n```\n## Part\n" });
});

await test("challenge-count: a count of challenges, or of challenges and road tests, the registry does not have", async () => {
  const registry = {
    "static/js/lab/challenges.js": "export const CHALLENGES = Array.from({ length: 12 }, (_, i) => i);\n",
    "static/js/lab/road-tests.js": "export const ROAD_TESTS = [1];\n",
  };
  await fires(
    "challenge-count",
    { ...registry, "docs/x.md": "Sixty challenges are in the lab.\n" },
    /the registry has 12 challenges/,
  );
  await fires(
    "challenge-count",
    { ...registry, "docs/x.md": "the 12 challenges and road tests\n" },
    /12 challenges and 1 road tests/,
  );
  await quiet("challenge-count", {
    ...registry,
    "docs/x.md":
      "All 12 challenges, the 13 challenges and road tests, the 12 challenges and both road tests; Rules passed 11 challenges.\n",
  });
});

await test("helpers: the feature table reader, Markdown fences and docs' abbreviated paths", () => {
  const rows = featureTable(
    "| Feature | Option | Flag | Module | Shared test | Benchmark metric | Seen |\n|---|---|---|---|---|---|---|\n| [Geese](x.md) | geese | geese | geese.js | geeseConflict | wildlife_conflicts | geeseSeen |\n",
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].option, "geese");
  assert.equal(rows[0].seen, "geeseSeen");
  const parts = markdownParts("a\n```\nb\n```\nc <!-- d -->\n");
  assert.equal(parts.prose.split("\n").length, 6);
  assert.ok(!parts.prose.includes("b") && parts.code.includes("b") && !parts.prose.includes("d"));
  // A comment that spans lines is blanked to its end, and the text after it is prose again.
  const spanning = markdownParts("e <!-- f\ng\nh --> i <!-- j --> k\nl\n");
  assert.deepEqual(spanning.prose.split("\n"), ["e ", "", " i  k", "l", ""]);
  // A marker in a code span is text: the prose after it stays.
  const quoted = markdownParts("Use `<!--` here.\nmore prose\n");
  assert.deepEqual(quoted.prose.split("\n"), ["Use `<!--` here.", "more prose", ""]);
  const r = repo(REPO);
  assert.equal(locate(r, "sim/vehicle.js"), "static/js/sim/vehicle.js");
  assert.equal(locate(r, "boat-check.sh"), "scripts/boat-check.sh");
  assert.equal(locate(r, "nowhere-at-all.js"), null);
});

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8" });

await test("the CLI: --list, --rule selection, unknown rules, --github annotations and --json", async () => {
  const list = cli("--list");
  assert.equal(list.status, 0);
  for (const name of Object.keys(RULES)) assert.ok(list.stdout.includes(name), `--list names ${name}`);
  const pattern = cli("--rule", "doc-*,feature-table", "--json", "-");
  assert.equal(pattern.status, 0, pattern.stderr);
  const ran = Number(/(\d+) rules, no findings/.exec(pattern.stderr)?.[1]);
  assert.equal(ran, Object.keys(RULES).filter((n) => n.startsWith("doc-")).length + 1, pattern.stderr);
  assert.ok(!pattern.stderr.includes("MODULE_TYPELESS_PACKAGE_JSON"), "the registry import's type warning stays out");
  const unknown = cli("--rule", "nope");
  assert.equal(unknown.status, 2);
  assert.ok(unknown.stderr.includes("Unknown rule nope"));
  const one = cli("--rule", "claude-md,python-test-names", "--json", "-");
  assert.equal(one.status, 0, one.stdout + one.stderr);
  assert.deepEqual(JSON.parse(one.stdout), []);
  assert.ok(one.stderr.includes("2 rules, no findings"));
  const root = tree({ "CLAUDE.md": "Rules here\n", "AGENTS.md": "" });
  try {
    const found = await run(root, ["claude-md"]);
    assert.equal(found.length, 1);
    assert.equal(found[0].rule, "claude-md");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test("the required Lint job runs the import graph and the repository rules with annotations", () => {
  const lint = readFileSync(path.join(REPO, ".github/workflows/lint.yml"), "utf8");
  assert.match(lint, /run: node scripts\/import_graph\.mjs --check --github\n/);
  assert.match(lint, /run: >?\s+node --experimental-default-type=module scripts\/check_repo\.mjs --github\n/);
});

await test("the repository: no finding under any rule", async () => {
  const found = await run(REPO);
  assert.equal(found.length, 0, found.map((f) => `${f.file}:${f.line}: ${f.rule}: ${f.message}`).join("\n"));
});

console.log(`${checks} repository rule checks passed`);
// The feature-table rule loads the registry, whose modules keep no handle open, but end here anyway.
process.exit(0);
