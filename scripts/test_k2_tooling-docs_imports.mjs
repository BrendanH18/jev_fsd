// scripts/import_graph.mjs: the static reader (comments, strings, templates and regular
// expressions masked), resolution, the broken-import and headless-layer checks, cycles, unused
// exports, orphans, importers, import chains and the Node checks a change affects; and the real
// repository's graph: every import resolves and the headless layer is clean.
// node --experimental-default-type=module scripts/test_k2_tooling-docs_imports.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  affectedChecks,
  buildGraph,
  changedSince,
  check,
  cycles,
  dot,
  importers,
  layerBreaks,
  mask,
  orphans,
  parseModule,
  REPO,
  shortestPath,
  stats,
  unusedExports,
} from "./import_graph.mjs";

const SCRIPT = fileURLToPath(new URL("./import_graph.mjs", import.meta.url));
let checks = 0;
const test = (name, fn) => {
  fn();
  checks++;
  console.log(`✓ ${name}`);
};

function tree(files) {
  const root = mkdtempSync(path.join(tmpdir(), "k2-graph-"));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return root;
}

test("comments, strings, template text and regular expressions hide what looks like imports", () => {
  const source = [
    '// import { a } from "./gone.js";',
    '/* export const hidden = 1; import "./x.js" */',
    'const s = "import { b } from \\"./gone.js\\"";',
    // (a template literal with a substitution, spelled without one in this file)
    `const t = \`export function nope() {} ${"$"}{'x'} import("./gone.js")\`;`,
    'const re = /import "x"/g;',
    "const ratio = 4 / 2 / 1;",
    'import { real } from "./real.js";',
    "export const kept = ratio;",
  ].join("\n");
  const parsed = parseModule(source);
  assert.deepEqual(
    parsed.imports.map((i) => i.specifier),
    ["./real.js"],
  );
  assert.deepEqual([...parsed.exports], ["kept"]);
  assert.equal(parsed.imports[0].line, 7);
  const { code } = mask(source);
  assert.equal(code.split("\n").length, source.split("\n").length, "masking keeps every line");
});

test("every import and export form is read", () => {
  const parsed = parseModule(
    [
      'import def, { a, b as c } from "./one.js";',
      'import * as ns from "./two.js";',
      'import "./side.js";',
      'export { x, y as z } from "./three.js";',
      'export * from "./four.js";',
      'export * as all from "./five.js";',
      'const { Autopilot, step: go } = await import("./six.js");',
      'const lazy = () => import("./seven.js");',
      "export async function f() {}",
      "export function* g() {}",
      "export class K {}",
      "export const one = 1, two = (a, b) => a + b, three = [1, 2];",
      "export let { p, q: r } = obj;",
      "const local = 1;",
      "export { local, local as alias };",
      "export default local;",
    ].join("\n"),
  );
  const byFile = Object.fromEntries(parsed.imports.map((i) => [i.specifier, i]));
  assert.deepEqual(byFile["./one.js"].names, ["default", "a", "b"]);
  assert.equal(byFile["./two.js"].namespace, true);
  assert.deepEqual(byFile["./side.js"].names, []);
  assert.equal(byFile["./three.js"].kind, "reexport");
  assert.deepEqual(byFile["./three.js"].names, ["x", "y"]);
  assert.equal(byFile["./four.js"].kind, "star");
  assert.equal(byFile["./five.js"].namespace, true);
  assert.equal(byFile["./six.js"].kind, "dynamic");
  assert.deepEqual(byFile["./six.js"].names, ["Autopilot", "step"]);
  assert.deepEqual(byFile["./seven.js"].names, []);
  assert.deepEqual(
    [...parsed.exports].sort(),
    ["K", "alias", "all", "default", "f", "g", "local", "one", "p", "r", "three", "two", "x", "z"].sort(),
  );
});

const broken = {
  "static/index.html":
    '<script type="importmap">{"imports":{"three":"/vendor/three/build/three.module.js","three/addons/":"/vendor/three/examples/jsm/"}}</script><script type="module" src="/js/main.js"></script>',
  "static/vendor/three/build/three.module.js": "export const Mesh = 1;\n",
  "static/js/main.js":
    'import { helper } from "./lib.js";\nimport { gone } from "./lib.js";\nimport "./missing.js";\nimport x from "./nodefault.js";\nimport { fromStar } from "./barrel.js";\nimport data from "./data.json" with { type: "json" };\nimport * as THREE from "three";\nimport { Pass } from "three/addons/nope.js";\nimport left from "left-pad";\n',
  "static/js/lib.js": "export function helper() {}\nexport const unusedThing = 2;\n",
  "static/js/nodefault.js": "export const only = 1;\n",
  "static/js/barrel.js":
    'export * from "./inner.js";\nexport { only as renamed } from "./nodefault.js";\nexport { absent } from "./inner.js";\n',
  "static/js/inner.js": "export const fromStar = 1;\n",
  "static/js/data.json": "{}\n",
  "static/js/sim/world.js":
    'import { draw } from "../render/draw.js";\nimport { ok } from "../util.js";\nexport const World = 1;\n',
  "static/js/util.js": 'import { panel } from "./ui/panel.js";\nexport const ok = 1;\n',
  "static/js/ui/panel.js": "export const panel = 1;\n",
  "static/js/render/draw.js": 'import * as THREE from "three";\nexport const draw = 1;\n',
  "static/js/sim/feature.js": 'export default { view: () => import("../render/draw.js") };\n',
  "static/js/a.js": 'import { b } from "./b.js";\nexport const a = 1;\n',
  "static/js/b.js": 'import { a } from "./a.js";\nexport const b = 1;\n',
  "static/js/lonely.js": "export const nobody = 1;\n",
  "scripts/test_thing.mjs":
    'const { World } = await import("../static/js/sim/world.js");\nconst pack = "data/maps/abc123.v6.pack.json";\n',
  "scripts/test_other.mjs":
    'import { a } from "../static/js/a.js";\nimport feature from "../static/js/sim/feature.js";\n',
  "scripts/tool.mjs": 'import { gone } from "./nowhere.mjs";\n',
};

test("check names unresolved files, missing names and defaults, stars, bare names and vendored files", () => {
  const root = tree(broken);
  try {
    const graph = buildGraph(root);
    const found = check(graph).map((f) => `${f.file}:${f.line}:${f.rule}`);
    for (const expected of [
      "static/js/main.js:2:missing-export",
      "static/js/main.js:3:unresolved",
      "static/js/main.js:4:missing-default",
      "static/js/main.js:8:unresolved",
      "static/js/main.js:9:bare-specifier",
      "static/js/barrel.js:3:missing-export",
      "scripts/tool.mjs:1:unresolved",
    ])
      assert.ok(found.includes(expected), `expected ${expected} in ${found.join(", ")}`);
    // Names through `export *`, a JSON default and the mapped "three" all resolve.
    assert.ok(!found.some((f) => f.startsWith("static/js/main.js:5:")), "fromStar comes through export *");
    assert.ok(!found.some((f) => f.startsWith("static/js/main.js:6:")), "a JSON module's default");
    assert.ok(!found.some((f) => f.startsWith("static/js/main.js:7:")), "three resolves through the import map");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the headless layer: a simulation module may not reach the renderer, the UI or three, except dynamically", () => {
  const root = tree(broken);
  try {
    const graph = buildGraph(root);
    const breaks = layerBreaks(graph).map((f) => f.message);
    assert.ok(
      breaks.some((m) => m.includes("imports static/js/render/draw.js")),
      breaks.join("\n"),
    );
    assert.ok(
      breaks.some((m) => m.includes("reaches static/js/ui/panel.js through static/js/util.js")),
      breaks.join("\n"),
    );
    assert.ok(!breaks.some((m) => m.includes("feature.js")), "a feature view's dynamic import is allowed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("cycles, unused exports, orphans, importers and the shortest chain", () => {
  const root = tree(broken);
  try {
    const graph = buildGraph(root);
    const found = cycles(graph);
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].modules, ["static/js/a.js", "static/js/b.js"]);
    assert.deepEqual(found[0].loop, ["static/js/a.js", "static/js/b.js", "static/js/a.js"]);
    const unused = unusedExports(graph).map((u) => `${u.file}#${u.name}`);
    assert.ok(unused.includes("static/js/lib.js#unusedThing"));
    assert.ok(!unused.includes("static/js/lib.js#helper"));
    assert.ok(!unused.includes("static/js/inner.js#fromStar"), "a name used through a star is used");
    assert.deepEqual(orphans(graph), ["static/js/lonely.js"]);
    const up = importers(graph, "static/js/ui/panel.js");
    assert.deepEqual(up.direct, ["static/js/util.js"]);
    assert.deepEqual(up.all, ["scripts/test_thing.mjs", "static/js/sim/world.js", "static/js/util.js"]);
    assert.deepEqual(
      shortestPath(graph, "scripts/test_thing.mjs", (t) => t === "static/js/ui/panel.js"),
      ["scripts/test_thing.mjs", "static/js/sim/world.js", "static/js/util.js", "static/js/ui/panel.js"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("affected checks: by import, by a named data file, and a changed check itself", () => {
  const root = tree(broken);
  try {
    const graph = buildGraph(root);
    const pick = (files) => affectedChecks(graph, files).map((a) => `${a.file}=${a.reason}`);
    assert.deepEqual(pick(["static/js/ui/panel.js"]), ["scripts/test_thing.mjs=imports static/js/ui/panel.js"]);
    assert.deepEqual(pick(["data/maps/abc123.v6.pack.json"]), [
      "scripts/test_thing.mjs=names data/maps/abc123.v6.pack.json",
    ]);
    assert.deepEqual(pick(["scripts/test_other.mjs"]), ["scripts/test_other.mjs=changed"]);
    assert.deepEqual(pick(["README.md"]), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("check catches a case-only mismatch, suggests a missing extension and keeps browser modules inside static/", () => {
  const root = tree({
    "static/js/main.js":
      'import { a } from "./Lib.js";\nimport { b } from "./other";\nimport cfg from "../../data/cfg.json" with { type: "json" };\n',
    "static/js/lib.js": "export const a = 1;\n",
    "static/js/other.js": "export const b = 1;\n",
    "data/cfg.json": "{}\n",
    "scripts/test_urls.mjs":
      'const a = new URL("../data/", import.meta.url);\nconst b = new URL("../data/gone.json", import.meta.url);\nconst c = new URL(`../data/$' +
      '{x}`, import.meta.url);\nconst d = new URL("https://example.com/");\n',
  });
  try {
    const found = check(buildGraph(root)).map((f) => `${f.line}:${f.rule}:${f.message}`);
    assert.ok(
      found.some((f) => f.startsWith("1:unresolved:") && f.includes("differs in case from static/js/lib.js")),
      found.join("\n"),
    );
    assert.ok(
      found.some((f) => f.startsWith("2:unresolved:") && f.includes("did you mean static/js/other.js?")),
      found.join("\n"),
    );
    assert.ok(
      found.some((f) => f.startsWith("3:unserved:") && f.includes("data/cfg.json")),
      found.join("\n"),
    );
    const urls = found.filter((f) => f.includes(":missing-url:"));
    assert.equal(urls.length, 1, urls.join("\n"));
    assert.ok(urls[0].startsWith("2:missing-url:") && urls[0].includes("data/gone.json"), urls[0]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--stats counts modules per directory and ranks imports; --dot draws the directory graph", () => {
  const root = tree(broken);
  try {
    const graph = buildGraph(root);
    const s = stats(graph, 3);
    assert.equal(s.modules, graph.modules.size);
    assert.equal(s.areas["static/js/sim"], 2);
    assert.equal(s.areas.scripts, 3);
    assert.ok(s.most_imported.length <= 3);
    assert.ok(s.most_imported.every((r) => r.file.startsWith("static/")));
    const text = dot(graph);
    assert.ok(text.startsWith("digraph imports {"));
    assert.ok(text.includes('"static/js/sim" -> "static/js/render" [label="1"];'), text);
    assert.ok(!text.includes('"static/js/sim" -> "static/js/sim"'), "no edge within a directory");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: REPO, encoding: "utf8" });

test("the CLI: help, one mode at a time, --to only with --why, --github only with --check", () => {
  const help = cli("--help");
  assert.equal(help.status, 0);
  for (const option of [
    "--stats",
    "--dot",
    "--check",
    "--cycles",
    "--unused",
    "--orphans",
    "--importers",
    "--why",
    "--to",
    "--affected",
    "--since",
    "--json",
    "--github",
  ])
    assert.ok(help.stdout.includes(option), `help lists ${option}`);
  for (const [args, message] of [
    [[], "Choose one mode"],
    [["--check", "--cycles"], "Choose one mode"],
    [["--why", "scripts/import_graph.mjs"], "--why needs --to"],
    [["--cycles", "--to", "x"], "--to goes with --why"],
    [["--cycles", "--github"], "--github goes with --check"],
    [["--importers", "README.md"], "is not a module"],
  ]) {
    const run = cli(...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.ok(run.stderr.includes(message), `${args.join(" ")}: ${run.stderr}`);
  }
});

// The real repository.
const graph = buildGraph(REPO);

test("the repository: every import resolves, every imported name exists and the headless layer is clean", () => {
  const found = check(graph);
  assert.equal(found.length, 0, found.map((f) => `${f.file}:${f.line}: ${f.rule}: ${f.message}`).join("\n"));
  assert.ok(graph.modules.size > 600, `${graph.modules.size} modules read`);
});

test("the repository: every module under static/js is reached from a page, a test or a script", () => {
  assert.deepEqual(orphans(graph), []);
});

test("the repository: the simulation reaches the benchmark runner's World, and a vehicle change reaches the replay check", () => {
  const chain = shortestPath(graph, "static/js/bench/runner.js", (t) => t === "static/js/sim/world.js");
  assert.ok(chain && chain.length >= 2);
  const affected = affectedChecks(graph, ["static/js/sim/vehicle.js"]).map((a) => a.file);
  assert.ok(affected.includes("scripts/test_replay.mjs"));
  assert.ok(affected.includes("scripts/test_vehicle_models.mjs"));
  assert.ok(!affected.includes("scripts/test_ci_shard.mjs"), "the shard planner check never loads the simulation");
});

test("the CLI's --check, --json and --github on the repository", () => {
  const run = cli("--check");
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.ok(run.stderr.includes("every import resolves"));
  const out = cli("--affected", "static/js/sim/vehicle.js", "--json", "-");
  assert.equal(out.status, 0);
  const json = JSON.parse(out.stdout.slice(out.stdout.indexOf("{")));
  assert.equal(json.mode, "affected");
  assert.ok(json.result.some((r) => r.file === "scripts/test_replay.mjs"));
});

test("--since lists the checks for a branch's changes, committed and not", () => {
  const root = tree(broken);
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("-c", "user.email=k2@example.invalid", "-c", "user.name=k2", "add", ".");
    git("-c", "user.email=k2@example.invalid", "-c", "user.name=k2", "commit", "-qm", "base");
    git("checkout", "-qb", "work");
    writeFileSync(path.join(root, "static/js/ui/panel.js"), "export const panel = 2;\n");
    writeFileSync(path.join(root, "static/js/fresh.js"), "export const fresh = 1;\n");
    assert.deepEqual(changedSince(root, "main"), ["static/js/fresh.js", "static/js/ui/panel.js"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

assert.ok(readFileSync(SCRIPT, "utf8").includes("HEADLESS_ROOTS"));
console.log(`${checks} import graph checks passed`);
