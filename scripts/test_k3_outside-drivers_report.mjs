// The saved-comparison report (scripts/driver_report.mjs), and that docs/agents.md still describes
// what the outside-driver tools do: every kit function, conformance check, template and submission
// command is documented, the one-path walkthrough runs its steps in order, and each troubleshooting
// message still exists in the code.
import assert from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import * as kit from "../static/js/agents/kit.js";
import {
  comparisonDelta,
  comparisonMarkdown,
  comparisonStanding,
  comparisonText,
  readComparison,
} from "./driver_comparison.mjs";
import { CHECKS } from "./driver_conformance.mjs";
import { templateNames } from "./driver_scaffold.mjs";

const drive = (id, pass, extra = {}) => ({ id, map: "kitsilano", pass, failures: pass ? [] : ["red_light"], ...extra });
const comparison = {
  agent: "/tmp/my-agent.mjs",
  set: "challenges",
  tracks: {
    guarded: {
      summary: { brain: "my-driver" },
      drives: [
        drive("door-zone", true, {
          rules: { pass: true },
          cautious: { pass: false, failures: ["timeout"] },
          published: { jev: { pass: true }, "llm:haiku": { pass: false, failures: ["collision"] } },
        }),
        drive("right-on-red", false, {
          rules: { pass: true },
          cautious: { pass: true },
          published: { jev: { pass: false } },
        }),
        {
          ...drive("flagger", false),
          failures: [],
          rules: { pass: false, failures: ["timeout"] },
          cautious: null,
          published: {},
        },
      ],
    },
    open: { summary: {}, drives: [drive("door-zone", true)] },
  },
};

// Standing: ahead, behind and ties against each other driver.
const standing = comparisonStanding(comparison.tracks.guarded);
assert.equal(`${standing.passed}/${standing.drives}`, "1/3");
assert.equal(
  JSON.stringify(standing.rules),
  '{"ahead":[],"behind":["right-on-red"],"both_pass":1,"both_fail":1,"unmatched":0}',
);
assert.equal(
  JSON.stringify(standing.cautious),
  '{"ahead":["door-zone"],"behind":["right-on-red"],"both_pass":0,"both_fail":0,"unmatched":1}',
);
assert.equal(Object.keys(standing.published).join(","), "jev,llm:haiku");
assert.equal(
  JSON.stringify(standing.published["llm:haiku"]),
  '{"ahead":["door-zone"],"behind":[],"both_pass":0,"both_fail":0,"unmatched":2}',
);
assert.equal(
  JSON.stringify(standing.failed),
  '[{"id":"right-on-red","failures":["red_light"]},{"id":"flagger","failures":[]}]',
);
assert.equal("rules" in comparisonStanding(comparison.tracks.open), false);

const text = comparisonText(comparison);
for (const line of [
  "/tmp/my-agent.mjs on challenges",
  "guarded track: passed 1 of 3",
  "  against Rules: ahead on 0, behind on 1, both pass 1, both fail 1",
  "  against the cautious starter: ahead on 1, behind on 1, both pass 0, both fail 0, 1 without a matching result",
  "  against jev: ahead on 0, behind on 0, both pass 1, both fail 1, 1 without a matching result",
  "  FAIL right-on-red: red_light",
  "  FAIL flagger",
  "  Rules passes, this driver fails: right-on-red",
  "open track: passed 1 of 1",
]) {
  assert.ok(text.split("\n").includes(line), line);
}
assert.equal(comparisonText(comparison, { track: "open" }).split("\n").length, 2);

const markdown = comparisonMarkdown(comparison);
for (const line of [
  "## Driver check: /tmp/my-agent.mjs on challenges",
  "### guarded track: 1 of 3 passed",
  "| Drive | This driver | Rules | Cautious | jev | llm:haiku |",
  "| door-zone | pass | pass | FAIL (timeout) | pass | FAIL (collision) |",
  "| right-on-red | FAIL (red_light) | pass | pass | FAIL | — |",
  "| flagger | FAIL | FAIL (timeout) | — | — | — |",
  "### open track: 1 of 1 passed",
  "| Drive | This driver |",
]) {
  assert.ok(markdown.split("\n").includes(line), line);
}
assert.equal(comparisonMarkdown(comparison, { track: "open" }).includes("guarded"), false);

// What moved since an earlier comparison.
const earlier = structuredClone(comparison);
earlier.tracks.guarded.drives[0].pass = false;
earlier.tracks.guarded.drives[1].pass = true;
earlier.tracks.guarded.drives.pop();
earlier.tracks.guarded.drives.push(drive("old-drive", true));
delete earlier.tracks.open;
assert.equal(
  JSON.stringify(comparisonDelta(earlier, comparison)),
  '{"guarded":{"fixed":["door-zone"],"broken":["right-on-red"],"added":["flagger"],"removed":["old-drive"],"passed":{"before":2,"after":1}}}',
);
assert.throws(() => comparisonDelta({ ...earlier, set: "all" }, comparison), /different sets \(all, challenges\)/);
assert.throws(() => comparisonDelta({ set: "challenges", tracks: {} }, comparison), /share no track/);

// A wrong file says what is missing.
for (const [value, message] of [
  [null, /saved by check_driver.mjs --out/],
  [{ set: "challenges", tracks: {} }, /has no tracks/],
  [{ set: "challenges", tracks: { fast: { drives: [] } } }, /Unknown track "fast"/],
  [{ set: "challenges", tracks: { open: {} } }, /open track has no drives/],
  [
    { set: "challenges", tracks: { open: { drives: [{ id: "a" }] } } },
    /open track drive 1 needs an id and a boolean verdict/,
  ],
]) {
  assert.throws(() => readComparison(value), message);
}
assert.equal(readComparison(comparison) === comparison, true);

// The command.
const dir = mkdtempSync(join(tmpdir(), "jev-driver-report-"));
const script = fileURLToPath(new URL("./driver_report.mjs", import.meta.url));
const run = (...args) => {
  const result = spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });
  if (result.error) throw result.error;
  return result;
};
const fails = (result, message) => {
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, message);
};
try {
  const saved = join(dir, "comparison.json.gz");
  writeFileSync(saved, gzipSync(JSON.stringify(comparison)));
  const before = join(dir, "before.json");
  writeFileSync(before, JSON.stringify(earlier));
  const plain = run("--comparison", saved);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(plain.stdout, `${text}\n`);
  assert.equal(run("--comparison", saved, "--markdown").stdout, `${markdown}\n`);
  assert.equal(
    run("--comparison", saved, "--track", "open").stdout,
    "/tmp/my-agent.mjs on challenges\nopen track: passed 1 of 1\n",
  );
  const asJson = JSON.parse(run("--comparison", saved, "--json", "--against", before).stdout);
  assert.equal(asJson.format, "jev-driver-report/1");
  assert.equal(asJson.standing.guarded.rules.behind.join(","), "right-on-red");
  assert.equal(asJson.delta.guarded.broken.join(","), "right-on-red");
  const summary = join(dir, "summary.md");
  assert.equal(run("--comparison", saved, "--summary", summary, "--track", "guarded").status, 0);
  assert.match(readFileSync(summary, "utf8"), /^## Driver check: .*\n\n### guarded track: 1 of 3 passed\n/);
  assert.equal(readFileSync(summary, "utf8").includes("open track"), false);
  const since = run("--comparison", saved, "--against", before);
  assert.match(
    since.stdout,
    /\nSince .*before\.json:\nguarded track: passed 2 before, 1 after\n {2}fixed: door-zone\n {2}broken: right-on-red\n/,
  );
  assert.equal(since.status, 0);
  assert.equal(run("--comparison", saved, "--against", before, "--check-broken").status, 1);
  assert.equal(run("--comparison", before, "--against", before, "--check-broken").status, 0);
  assert.equal(run("--comparison", saved, "--check-regressions").status, 1);
  assert.equal(run("--comparison", before, "--check-regressions").status, 1); // door-zone fails there, and Rules passes it
  const aheadOnly = structuredClone(comparison);
  aheadOnly.tracks.guarded.drives[1].pass = true;
  const ahead = join(dir, "ahead.json");
  writeFileSync(ahead, JSON.stringify(aheadOnly));
  assert.equal(run("--comparison", ahead, "--check-regressions").status, 0);
  fails(
    run("--comparison", saved, "--track", "open", "--check-regressions"),
    /needs a comparison saved with the Rules baseline/,
  );
  fails(run(), /--comparison must name a saved comparison/);
  fails(run("--comparison", saved, "--track", "fast"), /Unknown --track "fast": use guarded or open/);
  fails(run("--comparison", before, "--track", "open"), /has no open track \(it has guarded\)/);
  fails(run("--comparison", saved, "--markdown", "--json"), /not both/);
  fails(run("--comparison", saved, "--check-broken"), /add --against/);
  fails(run("--comparison", summary), /Driver report could not be made: /);
  assert.match(run("--help").stdout, /--check-regressions/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// docs/agents.md against the code.
const docs = readFileSync(new URL("../docs/agents.md", import.meta.url), "utf8");
const section = (heading) => {
  const start = docs.indexOf(`\n### ${heading}\n`);
  assert.ok(start >= 0, `docs/agents.md has no section "${heading}"`);
  const end = docs.slice(start + 1).search(/\n##+ /);
  return docs.slice(start, end < 0 ? undefined : start + 1 + end);
};
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

// Every function the kit exports is in its table (constants aside).
const kitDocs = section("The driver kit");
for (const [name, value] of Object.entries(kit))
  if (typeof value === "function")
    assert.ok(kitDocs.includes(`\`${name}\``), `the kit section does not mention ${name}`);
// Every conformance check and source finding is in its section.
const conformanceDocs = section("Check the contract offline");
for (const check of CHECKS) assert.ok(conformanceDocs.includes(`\`${check.name}\``), `conformance: ${check.name}`);
const conformanceSource = read("./driver_conformance.mjs");
for (const [, kind] of conformanceSource.matchAll(/add\(\s*"([a-z-]+)",\s*"(?:warn|fail)"/g))
  assert.ok(conformanceDocs.includes(`\`${kind}\``), `source finding: ${kind}`);
for (const flag of conformanceSource.match(/^ {2}(--[a-z-]+)/gm).map((line) => line.trim()))
  assert.ok(conformanceDocs.includes(flag), `conformance flag ${flag}`);
// Every template.
const templateDocs = section("Starter templates");
for (const name of templateNames()) assert.ok(templateDocs.includes(`| \`${name}\` |`), `template ${name}`);
for (const flag of ["--template", "--list-templates", "--print", "--id"]) assert.ok(templateDocs.includes(flag), flag);
// Every submission command is documented somewhere, and each offline one in the tools table.
const submissionSource = read("./driver_submission.mjs");
const commands = [...submissionSource.matchAll(/^ {2}([a-z]+): \{\s*required: /gm)].map(([, name]) => name);
assert.equal(commands.length, 12);
for (const command of commands)
  assert.match(
    docs,
    new RegExp(`(?:driver_submission\\.mjs|\\| \`|^ {2})\\s*${command}\\b|\`${command}[ \`]`, "m"),
    command,
  );
const toolDocs = section("Submission tools");
for (const command of ["doctor", "checklist", "size", "summary", "diff", "unpack", "inspect", "publish", "audit"])
  assert.ok(toolDocs.includes(`| \`${command}`), `tools table: ${command}`);
for (const flag of ["--max-kib", "--dry-run", "--failures", "--shares", "--against", "--dir", "help COMMAND"])
  assert.ok(toolDocs.includes(flag), flag);
// The report command's flags.
const reportSource = read("./driver_report.mjs");
for (const flag of reportSource.match(/^ {2}(--[a-z-]+)/gm).map((line) => line.trim()))
  assert.ok(section("Check a local driver on both tracks").includes(flag), `report flag ${flag}`);
// The one path, in order.
const path = section("From a scaffold to a verified bundle");
const steps = [
  "driver_submission.mjs doctor",
  "check_driver.mjs --scaffold",
  "--validate",
  "driver_conformance.mjs --agent",
  "check_driver.mjs --port",
  "arena_node.mjs --port",
  "driver_submission.mjs pack --check",
  "driver_submission.mjs checklist",
  "driver_submission.mjs verify",
  "driver_submission.mjs summary",
];
let at = -1;
for (const step of steps) {
  const next = path.indexOf(step, at + 1);
  assert.ok(next > at, `the walkthrough is missing or misorders: ${step}`);
  at = next;
}
// Each troubleshooting message is still one the tools print.
const code = [
  "./check_driver.mjs",
  "./driver_conformance.mjs",
  "./driver_scaffold.mjs",
  "./driver_submission.mjs",
  "./local_recording.mjs",
  "./submission_bundle.mjs",
  "./submission_tools.mjs",
  "../static/js/agents/kit.js",
]
  .map(read)
  .join("\n");
const messages = [...section("Troubleshooting a driver or a submission").matchAll(/^\| `([^`]+)` \|/gm)].map(
  ([, m]) => m,
);
assert.equal(messages.length, 12);
for (const message of messages) assert.ok(code.includes(message), `no tool prints "${message}" any more`);
console.log("Driver report: standing, tables and deltas match the saved comparison, and the docs match the tools.");
process.exit(0);
