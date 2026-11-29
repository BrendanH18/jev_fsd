// Workflow settings added in the 500 batch: run summaries, artifact retention, serialized scheduled
// workflows and job names. (Pins, runners and the required gates are checked in test_5k_tooling_ci.mjs.)
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const workflows = fileURLToPath(new URL("../.github/workflows/", import.meta.url));
const read = (name) => readFileSync(join(workflows, name), "utf8");
const bench = read("bench.yml");
const demo = read("demo.yml");

// Each benchmark leg appends its route verdicts to the run summary.
assert.match(bench, /--json benchmark\.json\s+--summary "\$GITHUB_STEP_SUMMARY" --baseline newest\n/);
// (report-only: a difference from the committed run never fails a leg)
assert.doesNotMatch(bench, /--check baseline/);
// The hard city slice's legs go to the summary too, from its own report.
assert.match(
  bench,
  /name: Hard city slice summary\n\s+if: \$\{\{ !cancelled\(\) && matrix\.hard && hashFiles\('hard-city\.json'\) != '' \}\}/,
);
assert.match(bench, /scripts\/hard_city_report\.mjs --format markdown\s+--output hard-city\.md hard-city\.json/);
assert.match(bench, /cat hard-city\.md >> "\$GITHUB_STEP_SUMMARY"/);
// Every uploaded artifact has a bounded retention.
for (const name of readdirSync(workflows).filter((file) => file.endsWith(".yml"))) {
  const text = read(name);
  const uploads = text.split(/\n(?=\s+- uses: )/).filter((step) => /uses: actions\/upload-artifact@/.test(step));
  for (const step of uploads) assert.match(step, /retention-days: \d+/, `${name}: an upload without retention-days`);
}
// Scheduled workflows run one at a time and never cancel a run under way.
for (const name of ["soak.yml", "replay-drift.yml"])
  assert.match(
    read(name),
    /\nconcurrency:\n {2}group: \$\{\{ github\.workflow \}\}\n {2}cancel-in-progress: false\n/,
    name,
  );
// Every job has a display name, so the gates' "Required jobs did not pass" lines and the checks list
// name what failed. (A gate lists `needs` keys; the name is what the checks page shows.)
assert.match(demo, /\n {2}build:\n {4}name: Build the browser demo\n {4}needs: \[python, node, browser\]/);
for (const name of ["bench.yml", "demo.yml", "lint.yml", "soak.yml", "codeql.yml", "replay-drift.yml"]) {
  const text = read(name);
  const jobs = text.slice(text.indexOf("\njobs:\n"));
  for (const [, job, body] of jobs.matchAll(/\n {2}([\w-]+):\n((?: {4}.*\n|\n)*)/g))
    assert.match(body, /^ {4}name: /m, `${name}: job ${job} has no name`);
}
// The soak's parking and night legs put their own route verdicts in their job summaries.
assert.match(read("soak.yml"), /--check 1 --json run\.json \\\n\s+--summary "\$GITHUB_STEP_SUMMARY"/);
// Lint findings annotate the lines they are on.
const lint = read("lint.yml");
assert.match(lint, /run: uv run --locked ruff check --output-format=github\n/);
assert.match(lint, /run: npm run lint -- --reporter=github\n/);
// A failed benchmark leg or browser group keeps its whole server log.
assert.match(
  bench,
  /name: server-log-\$\{\{ matrix\.hard && 'hard-city' \|\| format\('\{0\}-\{1\}', matrix\.features, matrix\.weather\) \}\}/,
);
assert.match(demo, /name: server-log-browser-\$\{\{ strategy\.job-index \}\}/);
for (const text of [bench, demo])
  assert.match(text, /if: failure\(\) && hashFiles\('server\.log'\) != ''\n\s+with:\n\s+name: server-log-/);
// Dependabot proposes no release younger than a week, in every ecosystem it updates.
const dependabot = readFileSync(join(workflows, "..", "dependabot.yml"), "utf8");
const ecosystems = dependabot.split(/\n(?= {2}- package-ecosystem: )/).slice(1);
assert.equal(ecosystems.length, 3);
for (const block of ecosystems) assert.match(block, /\n {4}cooldown:\n {6}default-days: 7\n/, block.split("\n")[0]);
console.log("500 tooling CI: ok");
