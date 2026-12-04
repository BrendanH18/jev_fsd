// The inventory check, the doc questions tool, the script index and its page, and the docs,
// issue template and workflow steps that put the changelog and the weekly triage to use.
// node --experimental-default-type=module scripts/test_k3_tooling-docs_docs.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RULES, repo } from "./check_repo.mjs";
import { cli, finish, REPO, tempTree, test } from "./check_support.mjs";
import { links, linksTo, orphans, outline, slug, stats } from "./doc_tools.mjs";
import { areaOf, checkInventory, namedChecks, parseInventory } from "./inventory_check.mjs";
import assert from "./safe_assert.mjs";
import { firstSentence, indexTable, opening, refreshIndex, scriptIndex } from "./script_index.mjs";
import { jobsOf, loadWorkflows } from "./workflow_tools.mjs";

const read = (file) => readFileSync(path.join(REPO, file), "utf8");
const codes = (result) => result.findings.map((f) => f.code);

// ---------------------------------------------------------------------------------------------
// Inventories

const entry = (n, text = `Tool number ${n} gained an option that prints its result as a table.`) =>
  `${n}. ${text} Validated by: \`scripts/test_k3_demo_a.mjs\`.`;
const inventory = (
  entries,
  tail = "## Check times\n\n- `scripts/test_k3_demo_a.mjs`: 4.2 s\n\n## Shared files touched\n\nNone.\n",
) => `# Demo area\n\nWhat the area gained, in one paragraph.\n\n${entries.join("\n")}\n\n${tail}`;

await test("inventory_check: numbering, the Validated by ending, em dashes, repeats and the count", () => {
  const good = checkInventory(inventory([entry(1), entry(2), entry(3)]), { count: 3 });
  assert.equal(good.entries, 3);
  assert.equal(good.findings.length, 0, JSON.stringify(good.findings));

  const gap = checkInventory(inventory([entry(1), entry(3)]));
  assert.deepEqual(codes(gap), ["numbering"]);
  assert.match(gap.findings[0].message, /entry 2 is numbered 3/);
  assert.equal(gap.findings[0].line, 6);

  const unvalidated = checkInventory(
    inventory([entry(1), "2. The second tool gained a mode that lists what it would do."]),
  );
  assert.deepEqual(codes(unvalidated), ["validated"]);

  const dash = checkInventory(
    inventory([entry(1), entry(2, "The second tool gained a mode — it lists what it would do.")]),
  );
  assert.deepEqual(codes(dash), ["dash"]);

  const repeat = checkInventory(
    inventory([
      entry(1, "The tool gained a mode that lists what it would do."),
      entry(2, "The tool gained a mode that lists what it would do."),
    ]),
  );
  assert.deepEqual(codes(repeat), ["duplicate"]);
  assert.match(repeat.findings[0].message, /entry 2 repeats entry 1/);

  const thin = checkInventory(inventory([entry(1, "Fixed it.")]));
  assert.deepEqual(codes(thin), ["thin"]);

  const short = checkInventory(inventory([entry(1), entry(2)]), { count: 100 });
  assert.deepEqual(codes(short), ["count"]);
  assert.match(short.findings[0].message, /2 entries, where the batch asks for exactly 100/);

  const bare = checkInventory("1. An entry that says what changed in the tool and where. Validated by: `x`.\n");
  assert.deepEqual(codes(bare).sort(), ["check-times", "intro", "shared-files", "title"]);

  // An entry may wrap over several lines; the continuation belongs to it.
  const wrapped = parseInventory(
    inventory(["1. The tool gained a mode that lists\n   what it would do. Validated by: `scripts/a.mjs`."]),
  );
  assert.equal(wrapped.entries.length, 1);
  assert.equal(wrapped.entries[0].validated, "`scripts/a.mjs`.");
  assert.equal(areaOf("docs/validation/third-thousand/10-tooling-docs.md"), "tooling-docs");
});

await test("inventory_check: an entry validated by a check that does not exist", () => {
  assert.deepEqual(namedChecks("`scripts/test_a.mjs` and `tests/test_b.py -k name`, with `test_c.mjs`."), [
    "scripts/test_a.mjs",
    "tests/test_b.py",
    "scripts/test_c.mjs",
  ]);
  const root = tempTree({
    "scripts/test_k3_demo_a.mjs": "",
    "inv/01-demo.md": inventory([
      entry(1),
      "2. The second tool gained a mode that lists what it would do. Validated by: `scripts/test_k3_demo_gone.mjs`.",
    ]),
  });
  const run = cli("inventory_check.mjs", [path.join(root, "inv/01-demo.md"), "--root", root]);
  assert.equal(run.status, 1);
  assert.match(
    run.stdout,
    /01-demo\.md:6: missing-check: entry 2 is validated by scripts\/test_k3_demo_gone\.mjs, which does not exist/,
  );
  const annotated = cli("inventory_check.mjs", [path.join(root, "inv/01-demo.md"), "--root", root, "--github"]);
  assert.match(annotated.stdout, /^::error file=.*01-demo\.md,line=6,title=inventory missing-check::/m);
  writeFileSync(path.join(root, "scripts/test_k3_demo_gone.mjs"), "");
  // The new file is the area's own check, so it must also be in Check times.
  const listed = cli("inventory_check.mjs", [path.join(root, "inv/01-demo.md"), "--root", root]);
  assert.equal(listed.status, 1);
  assert.match(listed.stdout, /check-times: scripts\/test_k3_demo_gone\.mjs is not listed with its measured seconds/);
});

await test("inventory_check: Check times lists every new Node check, each under the limit, five at most", () => {
  const files = (n) => Array.from({ length: n }, (_, i) => `scripts/test_k3_demo_${"abcdefgh"[i]}.mjs`);
  const options = (n) => ({
    area: "demo",
    listChecks: () => [...files(n), "scripts/test_k3_other_a.mjs", "scripts/tool.mjs"],
  });
  const times = (rows) => `## Check times\n\n${rows.join("\n")}\n\n## Shared files touched\n\nNone.\n`;

  const fine = checkInventory(
    inventory([entry(1)], times(["- `scripts/test_k3_demo_a.mjs`: 4.2 s", "- `scripts/test_k3_demo_b.mjs`: 29.9 s"])),
    options(2),
  );
  assert.equal(fine.findings.length, 0, JSON.stringify(fine.findings));

  // A table whose column is headed Seconds needs no unit in its cells; any other table does.
  const table = (heading, seconds) =>
    checkInventory(
      inventory([entry(1)], times([`| Check | ${heading} |`, "|---|---:|", `| \`${files(1)[0]}\` | ${seconds} |`])),
      options(1),
    );
  assert.deepEqual(codes(table("Seconds", "0.09")), []);
  assert.deepEqual(codes(table("Seconds", "31")), ["check-seconds"]);
  assert.ok(codes(table("Seconds", "fast")).includes("check-times"));
  assert.ok(codes(table("Time", "0.09")).includes("check-times"));
  assert.deepEqual(codes(table("Time", "0.09 s")), []);

  const unlisted = checkInventory(inventory([entry(1)], times(["- `scripts/test_k3_demo_a.mjs`: 4.2 s"])), options(2));
  assert.deepEqual(codes(unlisted), ["check-times"]);
  assert.match(unlisted.findings[0].message, /test_k3_demo_b\.mjs is not listed/);

  const untimed = checkInventory(inventory([entry(1)], times(["- `scripts/test_k3_demo_a.mjs`: fast"])), options(1));
  assert.ok(codes(untimed).includes("check-times"));

  const slow = checkInventory(inventory([entry(1)], times(["- `scripts/test_k3_demo_a.mjs`: 31 s"])), options(1));
  assert.deepEqual(codes(slow), ["check-seconds"]);
  const allowed = checkInventory(inventory([entry(1)], times(["- `scripts/test_k3_demo_a.mjs`: 31 s"])), {
    ...options(1),
    maxSeconds: 60,
  });
  assert.equal(allowed.findings.length, 0);

  const many = checkInventory(inventory([entry(1)], times(files(6).map((f) => `- \`${f}\`: 2 s`))), options(6));
  assert.deepEqual(codes(many), ["check-count"]);
  assert.match(many.findings[0].message, /6 new Node check files, where an area may add at most 5/);

  const empty = checkInventory(
    inventory([entry(1)], "## Check times\n\nNone.\n\n## Shared files touched\n"),
    options(0),
  );
  assert.deepEqual(codes(empty), ["shared-files"]);
});

await test("inventory_check --batch totals the areas and holds each to the count", () => {
  const root = tempTree({
    "scripts/test_k3_demo_a.mjs": "",
    "batch/01-first.md": inventory([entry(1), entry(2)]),
    "batch/02-second.md": inventory([entry(1), entry(2)]),
    "batch/README.md": "# Batch\n",
    "batch/BRIEF.md": "# Brief\n",
  });
  const batch = path.join(root, "batch");
  const good = cli("inventory_check.mjs", [
    "--batch",
    batch,
    "--count",
    "2",
    "--areas",
    "2",
    "--root",
    root,
    "--json",
    "-",
  ]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /01-first\.md\s+2 entries\n02-second\.md\s+2 entries\ntotal\s+4 entries in 2 areas/);
  assert.match(good.stderr, /2 inventories, 4 entries, no findings/);
  const json = JSON.parse(good.stdout.slice(good.stdout.indexOf("{")));
  assert.equal(json.total, 4);
  assert.deepEqual(
    json.inventories.map((i) => i.area),
    ["first", "second"],
  );

  const areas = cli("inventory_check.mjs", ["--batch", batch, "--areas", "10", "--root", root]);
  assert.equal(areas.status, 1);
  assert.match(areas.stdout, /2 area inventories, where the batch has 10/);
  const count = cli("inventory_check.mjs", ["--batch", batch, "--count", "3", "--root", root]);
  assert.equal(count.status, 1);
  assert.match(count.stderr, /2 findings/);

  assert.equal(cli("inventory_check.mjs", []).status, 2);
  assert.equal(cli("inventory_check.mjs", ["--batch", batch, path.join(batch, "01-first.md")]).status, 2);
  assert.equal(cli("inventory_check.mjs", [path.join(batch, "01-first.md"), "--areas", "2"]).status, 2);
  assert.equal(cli("inventory_check.mjs", ["--batch", path.join(root, "nowhere")]).status, 2);
  assert.equal(cli("inventory_check.mjs", ["--colour", "x"]).status, 2);
  assert.match(cli("inventory_check.mjs", ["--help"]).stdout, /^Usage: node scripts\/inventory_check\.mjs/);
});

// ---------------------------------------------------------------------------------------------
// The script index

const TOOLS = {
  "scripts/alpha.mjs":
    "// Prints the alpha table. It reads `data/` and\n// writes nothing.\n//\n//   node scripts/alpha.mjs --list\nimport x from 'y';\n",
  "scripts/beta.py":
    '#!/usr/bin/env python3\n# /// script\n# dependencies = []\n# ///\n"""Builds the beta pack from a download.\n\nLonger notes.\n"""\nimport sys\n',
  "scripts/gamma.sh":
    "#!/usr/bin/env bash\n# Runs the gamma checks in a sandbox | and stops it.\n# Usage: scripts/gamma.sh [--full]\nset -e\n",
  "scripts/delta.mjs": "import fs from 'node:fs';\n// not an opening comment\n",
  "scripts/test_alpha.mjs": "// A check, which the index leaves out.\n",
  "scripts/notes.json": "{}\n",
  "scripts/lib/inner.mjs": "// A module in a directory, which the index leaves out.\n",
};
const PAGE = "# Scripts\n\nIntro.\n\n<!-- scripts:start -->\n<!-- scripts:end -->\n\nAfter.\n";

await test("script_index reads each tool's opening comment or docstring and leaves the checks out", () => {
  assert.equal(
    opening(TOOLS["scripts/alpha.mjs"], "scripts/alpha.mjs"),
    "Prints the alpha table. It reads `data/` and writes nothing.",
  );
  assert.equal(opening(TOOLS["scripts/beta.py"], "scripts/beta.py"), "Builds the beta pack from a download.");
  assert.equal(
    opening(TOOLS["scripts/gamma.sh"], "scripts/gamma.sh"),
    "Runs the gamma checks in a sandbox | and stops it.",
  );
  assert.equal(opening(TOOLS["scripts/delta.mjs"], "scripts/delta.mjs"), "");
  assert.equal(firstSentence("Prints the alpha table. It reads `data/`."), "Prints the alpha table.");
  assert.equal(firstSentence("Runs a | b and stops."), "Runs a / b and stops.");
  assert.equal(
    firstSentence("Reads version 1.2 of the file (see docs). Then more."),
    "Reads version 1.2 of the file (see docs).",
  );
  assert.equal(firstSentence("The modes are:"), "The modes are.");
  assert.ok(firstSentence("word ".repeat(100)).length <= 220);

  const root = tempTree(TOOLS);
  const index = scriptIndex(root);
  assert.deepEqual(
    index.map((row) => row.file),
    ["scripts/alpha.mjs", "scripts/beta.py", "scripts/delta.mjs", "scripts/gamma.sh"],
  );
  const table = indexTable(index);
  assert.match(
    table,
    /^\| Script \| What it does \|\n\|---\|---\|\n\| `scripts\/alpha\.mjs` \| Prints the alpha table\. \|/,
  );
  assert.match(table, /\| `scripts\/delta\.mjs` \| No description at the top of the file\. \|/);
  assert.equal(refreshIndex("no markers", index), null);
  const fresh = refreshIndex(PAGE, index);
  assert.ok(fresh.startsWith("# Scripts\n\nIntro.\n\n<!-- scripts:start -->\n| Script |"));
  assert.ok(fresh.endsWith("<!-- scripts:end -->\n\nAfter.\n"));
  assert.equal(refreshIndex(fresh, index), fresh);
});

await test("script_index --write refreshes the page, --check fails a stale one, --missing lists tools with no description", () => {
  const root = tempTree({ ...TOOLS, "docs/reference/scripts.md": PAGE });
  const stale = cli("script_index.mjs", ["--check", "--root", root]);
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /out of date; run node scripts\/script_index\.mjs --write/);
  const write = cli("script_index.mjs", ["--write", "--root", root]);
  assert.equal(write.status, 0, write.stderr);
  assert.match(
    readFileSync(path.join(root, "docs/reference/scripts.md"), "utf8"),
    /\| `scripts\/gamma\.sh` \| Runs the gamma checks in a sandbox \/ and stops it\. \|/,
  );
  assert.equal(cli("script_index.mjs", ["--check", "--root", root]).status, 0);
  const missing = cli("script_index.mjs", ["--missing", "--root", root]);
  assert.equal(missing.stdout, "scripts/delta.mjs\n");
  assert.match(missing.stderr, /1 of 4 scripts open with no description/);
  const json = JSON.parse(
    cli("script_index.mjs", ["--root", root, "--json", "-"]).stdout.split("\n").slice(6).join("\n"),
  );
  assert.equal(json.length, 4);
  assert.equal(cli("script_index.mjs", ["--write", "--check"]).status, 2);
  assert.equal(cli("script_index.mjs", ["--write", "--root", tempTree(TOOLS)]).status, 2);
});

await test("script_index --find lists the tools that hold every word, with the options to use", () => {
  const root = tempTree({
    "scripts/flaky.mjs":
      "// Runs checks many times.\nconst USAGE = `Usage: x\n  --repeat N  name the flaky checks\n  --quiet  say less`;\n",
    "scripts/other.mjs": "// Draws a map.\n",
  });
  const found = cli("script_index.mjs", ["--root", root, "--find", "Flaky checks"]);
  assert.equal(found.status, 0, found.stderr);
  assert.equal(found.stdout, "scripts/flaky.mjs: Runs checks many times.\n    --repeat N  name the flaky checks\n");
  const none = cli("script_index.mjs", ["--root", root, "--find", "flaky map"]);
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no tool mentions "flaky map"/);
  assert.match(cli("script_index.mjs", ["--find", "flaky"]).stdout, /scripts\/node_checks\.mjs: /);
});

await test("docs/reference/scripts.md lists every tool with a description", () => {
  const index = scriptIndex(REPO);
  assert.ok(index.length > 40, `${index.length} tools`);
  const page = read("docs/reference/scripts.md");
  assert.equal(refreshIndex(page, index), page, "run node scripts/script_index.mjs --write");
  const missing = index.filter((row) => !row.about).map((row) => row.file);
  assert.deepEqual(missing, [], "these tools open with no description");
  for (const tool of [
    "scripts/changelog.mjs",
    "scripts/triage.mjs",
    "scripts/workflow_tools.mjs",
    "scripts/boat-check.sh",
    "scripts/fetch_map.py",
  ])
    assert.ok(page.includes(`| \`${tool}\` |`), tool);
  assert.ok(!page.includes("| `scripts/test_"), "the checks are not listed");
});

await test("script-index: the generated script table is stale or unmarked", async () => {
  const run = async (files) =>
    (await RULES["script-index"].fn(repo(tempTree(files)))).map((f) => `${f.file}:${f.line}: ${f.message}`);
  const fresh = refreshIndex(PAGE, scriptIndex(tempTree(TOOLS)));
  assert.deepEqual(await run({ ...TOOLS, "docs/reference/scripts.md": fresh }), []);
  assert.deepEqual(await run(TOOLS), []);
  const stale = await run({ ...TOOLS, "scripts/epsilon.mjs": "// A new tool.\n", "docs/reference/scripts.md": fresh });
  assert.equal(stale.length, 1);
  assert.match(
    stale[0],
    /^docs\/reference\/scripts\.md:5: the script table is out of date; run node scripts\/script_index\.mjs --write$/,
  );
  const unmarked = await run({ ...TOOLS, "docs/reference/scripts.md": "# Scripts\n" });
  assert.match(unmarked[0], /has no <!-- scripts:start --> and <!-- scripts:end --> markers/);
});

// ---------------------------------------------------------------------------------------------
// Questions about the docs

const DOCS = {
  "README.md": "# Project\n\nSee [the guide](docs/guide.md) and [setup](docs/guide.md#set-up-the-app).\n",
  "docs/guide.md":
    '# Guide\n\n## Set up the app\n\nRead [the other page](other.md#notes), [this page\'s notes](#notes) and <a href="other.md">other</a>.\n\n```sh\n# Not a heading\n[not a link](nowhere.md)\n```\n\n## Notes\n\n## Notes\n\n## `code` and [a link](other.md), really?\n',
  "docs/other.md":
    "# Other\n\n## Notes\n\nBack to [the guide](guide.md#set-up-the-app) and [a site](https://example.com/x.md). `[code](guide.md)`\n",
  "docs/alone.md": "# Alone\n\nLinks [out](guide.md) but nothing links here.\n",
  "docs/deep/README.md": '# Deep\n\n[up](../guide.md "title")\n',
};

await test("doc_tools --links-to lists every link to a page or to one heading, and refuses an anchor the page lacks", () => {
  const root = tempTree(DOCS);
  assert.deepEqual(
    linksTo(root, "docs/guide.md").map((l) => `${l.from}:${l.line}`),
    ["README.md:3", "README.md:3", "docs/alone.md:3", "docs/deep/README.md:3", "docs/other.md:5"],
  );
  assert.deepEqual(
    linksTo(root, "docs/guide.md", "set-up-the-app").map((l) => l.from),
    ["README.md", "docs/other.md"],
  );
  // A link on the page to its own heading counts for the heading, not for the page.
  assert.deepEqual(
    linksTo(root, "docs/guide.md", "notes").map((l) => l.from),
    ["docs/guide.md"],
  );
  assert.deepEqual(
    links(DOCS["docs/guide.md"], "docs/guide.md").map((l) => `${l.file}#${l.anchor}`),
    ["docs/other.md#notes", "docs/guide.md#notes", "docs/other.md#null", "docs/other.md#null"],
  );

  const page = cli("doc_tools.mjs", ["--links-to", "docs/other.md", "--root", root]);
  assert.equal(page.status, 0, page.stderr);
  assert.equal(page.stdout, "docs/guide.md:5: other.md#notes\ndocs/guide.md:5: other.md\ndocs/guide.md:16: other.md\n");
  assert.match(page.stderr, /3 links to docs\/other\.md/);
  const heading = cli("doc_tools.mjs", ["--links-to", "docs/other.md#notes", "--root", root, "--json", "-"]);
  assert.match(heading.stderr, /1 link to docs\/other\.md#notes/);
  assert.equal(JSON.parse(heading.stdout.slice(heading.stdout.indexOf("["))).length, 1);
  const wrong = cli("doc_tools.mjs", ["--links-to", "docs/guide.md#set-up", "--root", root]);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /docs\/guide\.md has no heading with the anchor #set-up; it has #set-up-the-app/);
  assert.equal(cli("doc_tools.mjs", ["--links-to", "docs/gone.md", "--root", root]).status, 2);
});

await test("doc_tools --retarget lists and rewrites the links to a renamed heading or a moved page", () => {
  const root = tempTree({
    "docs/new.md": "# New\n\n## Fresh name\n\n[here](#old-name)\n",
    "docs/sub/a.md": "# A\n\n[x](../new.md#old-name) and [y](../new.md#fresh-name) and [z](../old.md#part)\n",
    "README.md": "# R\n\n[x](docs/new.md#old-name)\n",
  });
  const run = (...args) => cli("doc_tools.mjs", ["--root", root, ...args]);
  const rename = ["--retarget", "docs/new.md#old-name", "--to", "docs/new.md#fresh-name"];
  const planned = run(...rename);
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.stdout, /^README\.md:3: docs\/new\.md#old-name -> docs\/new\.md#fresh-name$/m);
  assert.match(planned.stdout, /^docs\/new\.md:5: #old-name -> #fresh-name$/m);
  assert.match(planned.stderr, /would rewrite 3 links/);
  const text = (file) => readFileSync(path.join(root, file), "utf8");
  assert.match(text("README.md"), /#old-name/);
  assert.match(run(...rename, "--write").stderr, /rewrote 3 links/);
  assert.match(text("README.md"), /\(docs\/new\.md#fresh-name\)/);
  // a moved page: each link keeps its own anchor
  run("--retarget", "docs/old.md", "--to", "docs/new.md", "--write");
  assert.match(text("docs/sub/a.md"), /\[z\]\(\.\.\/new\.md#part\)/);
  assert.match(run("--retarget", "docs/old.md", "--to", "docs/none.md").stderr, /There is no page docs\/none\.md/);
  assert.match(
    run("--retarget", "docs/old.md", "--to", "docs/new.md#gone").stderr,
    /docs\/new\.md has no heading with the anchor #gone/,
  );
});

await test("doc_tools --orphans lists the pages under docs/ that no other page links to", () => {
  const root = tempTree(DOCS);
  assert.deepEqual(orphans(root), ["docs/alone.md", "docs/deep/README.md"]);
  const list = cli("doc_tools.mjs", ["--orphans", "--root", root]);
  assert.equal(list.status, 0);
  assert.equal(list.stdout, "docs/alone.md\ndocs/deep/README.md\n");
  assert.equal(cli("doc_tools.mjs", ["--orphans", "--check", "--root", root]).status, 1);
  const linked = tempTree({
    ...DOCS,
    "docs/guide.md": `${DOCS["docs/guide.md"]}\n[alone](alone.md) [deep](deep/README.md)\n`,
  });
  const clean = cli("doc_tools.mjs", ["--orphans", "--check", "--root", linked]);
  assert.equal(clean.status, 0);
  assert.match(clean.stderr, /every page under docs\/ is linked from another page/);
  assert.equal(cli("doc_tools.mjs", ["--stats", "--check", "--root", root]).status, 2);
  assert.equal(cli("doc_tools.mjs", ["--orphans", "--stats", "--root", root]).status, 2);
  assert.equal(cli("doc_tools.mjs", []).status, 2);
});

await test("doc_tools --outline prints a page's headings with the anchors GitHub gives them", () => {
  assert.equal(slug("Set up the app"), "set-up-the-app");
  assert.equal(slug("`code` and [a link](other.md), really?"), "code-and-a-link-really");
  assert.equal(slug("Résumé: step_1 (v2.0)"), "résumé-step_1-v20");
  assert.deepEqual(
    outline(DOCS["docs/guide.md"]).map((h) => `${h.level} ${h.anchor} ${h.line}`),
    ["1 guide 1", "2 set-up-the-app 3", "2 notes 12", "2 notes-1 14", "2 code-and-a-link-really 16"],
  );
  const root = tempTree(DOCS);
  const out = cli("doc_tools.mjs", ["--outline", "docs/guide.md", "--root", root]);
  assert.equal(out.status, 0);
  assert.match(
    out.stdout,
    /^Guide {2}#guide {2}\(line 1\)\n {2}Set up the app {2}#set-up-the-app {2}\(line 3\)\n {2}Notes {2}#notes {2}\(line 12\)\n {2}Notes {2}#notes-1/,
  );
  // The anchors the tools and docs of this batch point at exist.
  const anchors = new Set(outline(read("docs/reference/development.md")).map((h) => h.anchor));
  for (const anchor of [
    "changelog-and-releases",
    "weekly-triage",
    "repository-rules",
    "writing-a-repository-rule",
    "shared-parts-of-tooling-checks",
  ])
    assert.ok(anchors.has(anchor), anchor);
  const ci = new Set(outline(read("docs/reference/ci.md")).map((h) => h.anchor));
  for (const anchor of ["the-workflows", "required-checks", "the-week", "when-a-run-fails"])
    assert.ok(ci.has(anchor), anchor);
});

await test("doc_tools --stats counts pages, words and links, longest pages first", () => {
  const root = tempTree(DOCS);
  const s = stats(root);
  assert.equal(s.pages, 5);
  assert.equal(s.links, 9);
  assert.equal(s.longest[0].file, "docs/guide.md");
  assert.equal(
    s.words,
    s.longest.reduce((sum, r) => sum + r.words, 0),
  );
  const out = cli("doc_tools.mjs", ["--stats", "--root", root]);
  assert.match(
    out.stdout,
    /^5 pages, \d+ words, 9 links to repository files\nLongest:\n\s+\d+ words {2}docs\/guide\.md/,
  );
  const real = stats(REPO);
  assert.ok(real.pages > 100 && real.links > 1000, `${real.pages} pages, ${real.links} links`);
});

// ---------------------------------------------------------------------------------------------
// The docs, the issue template and the workflow steps

await test("the development guide documents the changelog tool, the triage tool and every repository rule", () => {
  const page = read("docs/reference/development.md");
  const section = (title) => {
    const from = page.indexOf(`\n## ${title}\n`);
    assert.ok(from >= 0, title);
    const to = page.indexOf("\n## ", from + 4);
    return page.slice(from, to < 0 ? undefined : to);
  };
  const options = (script) =>
    [
      ...new Set([...cli(script, ["--help"]).stdout.matchAll(/^ +(?:-h, )?(--[a-z][a-z-]*)/gm)].map((m) => m[1])),
    ].filter((o) => o !== "--help");
  const changelog = section("Changelog and releases");
  for (const option of options("changelog.mjs")) assert.ok(changelog.includes(option), `changelog.mjs ${option}`);
  const triage = section("Weekly triage");
  for (const option of options("triage.mjs")) assert.ok(triage.includes(option), `triage.mjs ${option}`);
  assert.ok(triage.includes("ISSUE_TEMPLATE/weekly-triage.md"));
  const rules = section("Repository rules");
  for (const name of Object.keys(RULES)) assert.ok(rules.includes(`\`${name}\``), `the rules table leaves out ${name}`);
  for (const option of options("check_repo.mjs")) assert.ok(rules.includes(option), `check_repo.mjs ${option}`);
  assert.ok(rules.includes("### Writing a repository rule") && rules.includes("### Shared parts of tooling checks"));
  for (const name of ["tempTree", "finish()", "cli(", "near("]) assert.ok(rules.includes(name), name);
  const questions = section("Questions about the docs and the scripts");
  for (const script of ["doc_tools.mjs", "script_index.mjs", "inventory_check.mjs"])
    for (const option of options(script).filter(
      (o) => !["--root", "--json", "--github", "--prefix", "--max-checks", "--max-seconds"].includes(o),
    ))
      assert.ok(questions.includes(option), `${script} ${option}`);
  const plan = section("Plan Node checks");
  for (const option of ["--shard I --shards N", "--max-seconds S", "--from-run a.json,b.json", "--suggest S"])
    assert.ok(plan.includes(option), option);
});

await test("the contributing guide and the reference index lead to the changelog, the CI page and the script index", () => {
  const contributing = read("CONTRIBUTING.md");
  assert.match(contributing, /one line under\s+`Unreleased` in `CHANGELOG\.md`/);
  assert.ok(contributing.includes("node scripts/changelog.mjs --pr-line --base main"));
  for (const target of [
    "docs/reference/development.md#changelog-and-releases",
    "docs/reference/ci.md#when-a-run-fails",
    "docs/reference/scripts.md",
  ])
    assert.ok(contributing.includes(`(${target})`), target);
  const index = read("docs/reference/README.md");
  assert.ok(index.includes("(ci.md)") && index.includes("(scripts.md)"));
  assert.ok(linksTo(REPO, "docs/reference/ci.md").length >= 3);
  assert.ok(linksTo(REPO, "docs/reference/development.md", "weekly-triage").length >= 1);
});

await test("the weekly triage issue template carries its front matter and the command that writes its body", () => {
  const text = read(".github/ISSUE_TEMPLATE/weekly-triage.md");
  assert.match(text, /^---\nname: Weekly triage\nabout: .+\ntitle: "Weekly triage: week of "\n/);
  assert.ok(
    text.includes(
      "node scripts/triage.mjs --soak soak-summary.json --previous last-week/triage.json --run RUN_URL --format issue",
    ),
  );
  assert.ok(text.includes("triage-issue.md") && text.includes("--format roadmap") && text.includes("held-out"));
  const options = new Set(cli("triage.mjs", ["--help"]).stdout.match(/--[a-z][a-z-]*/g));
  for (const option of text.match(/--[a-z][a-z-]*/g)) assert.ok(options.has(option), `triage.mjs has no ${option}`);
});

const workflows = loadWorkflows(REPO);
const steps = (file, id) => {
  const workflow = workflows.find((w) => w.file.endsWith(file));
  const found = jobsOf(workflow).find((j) => j.id === id);
  assert.ok(found, `${file} has no job ${id}`);
  return found.job.steps;
};
const named = (list, name) => {
  const step = list.find((s) => s.name === name);
  assert.ok(step, `no step named ${name}`);
  return step;
};

await test("workflow_tools --doc --write refreshes the CI page's workflow table and --check fails a stale one", () => {
  const workflow =
    "name: Demo\non:\n  push:\npermissions:\n  contents: read\njobs:\n  build:\n    name: Build\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - run: echo hello\n";
  const root = tempTree({
    ".github/workflows/demo.yml": workflow,
    "docs/reference/ci.md": "# CI\n\n<!-- workflows:start -->\n<!-- workflows:end -->\n\nAfter.\n",
  });
  const stale = cli("workflow_tools.mjs", ["--doc", "--check", "--root", root]);
  assert.equal(stale.status, 1, stale.stderr);
  assert.equal(cli("workflow_tools.mjs", ["--doc", "--write", "--root", root]).status, 0);
  const page = readFileSync(path.join(root, "docs/reference/ci.md"), "utf8");
  assert.match(
    page,
    /<!-- workflows:start -->\n\| Workflow \|.*\n\|---.*\n\| \[Demo\]\(\.\.\/\.\.\/\.github\/workflows\/demo\.yml\) \| push to any branch \| Build \| 1 \| 5 min \| — \|\n<!-- workflows:end -->\n\nAfter\.\n$/,
  );
  assert.equal(cli("workflow_tools.mjs", ["--doc", "--check", "--root", root]).status, 0);
  writeFileSync(
    path.join(root, ".github/workflows/demo.yml"),
    workflow.replace("timeout-minutes: 5", "timeout-minutes: 9"),
  );
  assert.equal(cli("workflow_tools.mjs", ["--doc", "--check", "--root", root]).status, 1);
  // The checkout's page is current.
  assert.equal(cli("workflow_tools.mjs", ["--doc", "--check"]).status, 0);
});

await test("the Lint job tells a pull request whether it needs a changelog line, without failing", () => {
  const lint = steps("lint.yml", "lint");
  const step = named(lint, "Changelog line");
  assert.equal(step.if, "github.event_name == 'pull_request'");
  assert.equal(step["continue-on-error"], true);
  assert.equal(step.run.trim(), "node scripts/changelog.mjs --pr-line --base HEAD^1 --github");
  // The merge commit's first parent is the base, so the checkout needs two commits.
  assert.equal(lint[0].with["fetch-depth"], 2);
  assert.equal(lint[0].with["persist-credentials"], false);
  // The step's own command reports and exits 0 on a change that needs a line and has none.
  const root = tempTree(
    { "CHANGELOG.md": "# Changelog\n\n## Unreleased\n\n- Added a thing.\n", "static/a.js": "1\n" },
    { git: true },
  );
  writeFileSync(path.join(root, "static/a.js"), "2\n");
  const run = cli(
    "changelog.mjs",
    ["--pr-line", "--base", "HEAD", "--github", "--file", path.join(root, "CHANGELOG.md")],
    { cwd: root },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^::warning /m);
});

await test("the Lint job writes the repository rules' findings to the run summary", () => {
  const step = named(steps("lint.yml", "lint"), "Check repository rules");
  assert.match(step.run.replace(/\s+/g, " "), /check_repo\.mjs --github --summary "\$GITHUB_STEP_SUMMARY"/);
});

await test("the soak summary job writes the week's triage to the run summary and the artifact", () => {
  const summary = steps("soak.yml", "summary");
  const node = summary.findIndex((s) => /^actions\/setup-node@[0-9a-f]{40}$/.test(s.uses ?? ""));
  const step = named(summary, "Weekly triage");
  assert.ok(node >= 0 && node < summary.indexOf(step), "Node is set up before the triage");
  assert.equal(String(summary[node].with["node-version"]), "22");
  assert.equal(step["continue-on-error"], true);
  assert.ok(!step.run.includes("$\u007b{"), "the run address comes through env");
  assert.match(step.env.RUN_URL, /github\.run_id/);
  assert.match(
    step.run,
    /triage\.mjs --soak soak-summary\.json --run "\$RUN_URL" --format markdown \\\n\s+--json triage\.json >> "\$GITHUB_STEP_SUMMARY"/,
  );
  assert.match(step.run, /--format issue > triage-issue\.md/);
  const upload = summary.find((s) => /^actions\/upload-artifact@/.test(s.uses ?? ""));
  assert.equal(upload.with.name, "soak-summary");
  for (const file of ["soak-summary.json", "triage.json", "triage-issue.md"])
    assert.ok(upload.with.path.includes(file), file);
  assert.ok(summary.indexOf(upload) > summary.indexOf(step), "the artifact is uploaded after the triage is written");
});

await test("the soak summary job says each week whether a release is due", () => {
  const step = named(steps("soak.yml", "summary"), "Release due");
  assert.equal(step.run.trim(), "node scripts/changelog.mjs --due --github");
  assert.equal(step["continue-on-error"], true);
  const due = cli("changelog.mjs", ["--due", "--github", "--today", "2027-03-01"]);
  assert.equal(due.status, 0);
  assert.match(due.stdout, /^::warning /m);
});

await test("a failed benchmark leg writes its failed routes and their Boat commands to the run summary", () => {
  const suite = steps("bench.yml", "suite");
  const bench = named(suite, "Triage of the failed routes");
  assert.match(bench.if, /failure\(\) && !matrix\.hard && hashFiles\('benchmark\.json'\) != ''/);
  assert.equal(
    bench.run.trim(),
    'node scripts/triage.mjs --bench benchmark.json --format issue >> "$GITHUB_STEP_SUMMARY"',
  );
  const hard = named(suite, "Triage of the hard slice's failed routes");
  assert.match(hard.if, /failure\(\) && matrix\.hard && hashFiles\('hard-city\.json'\) != ''/);
  assert.equal(
    hard.run.trim(),
    'node scripts/triage.mjs --hard hard-city.json --format issue >> "$GITHUB_STEP_SUMMARY"',
  );
  for (const step of [bench, hard]) assert.equal(step["continue-on-error"], true);
});

finish();
