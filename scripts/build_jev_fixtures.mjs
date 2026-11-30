// node --experimental-default-type=module scripts/build_jev_fixtures.mjs [--check]
// Only common.js's optional CSRF lookup needs a DOM; generation makes no API calls.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = `Usage: node --experimental-default-type=module scripts/build_jev_fixtures.mjs [--check]
Rebuilds the committed Jev realism fixtures (static/tests/fixtures/jev/*.json) from the production
sensing, candidates and question wording, and names each file it changed.
  --check     write nothing; exit 1 when a fixture is missing, differs, or no case makes it
  -h, --help  show this help
JEV_FIXTURE_DIR=DIR reads and writes a copy of the fixtures in DIR instead.`;

const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const unknown = argv.filter((a) => a !== "--check");
if (unknown.length) {
  // A mistyped --check must never rewrite the committed fixtures.
  console.error(`build_jev_fixtures: unknown argument ${unknown[0]} (try --help)`);
  process.exit(2);
}
const checking = argv.includes("--check");

globalThis.document = { querySelector: () => null };
const { buildRealismCases } = await import("../static/tests/jev-fixtures.js");
// JEV_FIXTURE_DIR points the build at a copy (the tooling checks use one); the committed set is the default.
const directory =
  process.env.JEV_FIXTURE_DIR || fileURLToPath(new URL("../static/tests/fixtures/jev/", import.meta.url));
fs.mkdirSync(directory, { recursive: true });
let failures = 0;
const changed = [];
const made = new Set();
for (const fixture of buildRealismCases()) {
  const target = path.join(directory, `${fixture.name}.json`);
  made.add(`${fixture.name}.json`);
  const expected = `${JSON.stringify(fixture, null, 2)}\n`;
  const current = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
  if (current === expected) continue;
  if (checking) {
    console.error(`Stale fixture: ${fixture.name}${current === null ? " (missing)" : ""}`);
    failures++;
  } else {
    fs.writeFileSync(target, expected);
    changed.push(`${fixture.name}${current === null ? " (new)" : ""}`);
  }
}
// A fixture file no case makes any more: a renamed or removed case left it behind. --check, which writes
// nothing, fails on it; a rebuild removes it, but only a file shaped like a realism fixture (its `name`
// is its file name and it has the state, questions, local and expect objects), so a JEV_FIXTURE_DIR
// pointed at the wrong directory loses nothing else.
const isFixture = (file) => {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(directory, file), "utf8"));
    return (
      data?.name === file.replace(/\.json$/, "") &&
      ["state", "questions", "local", "expect"].every((key) => data[key] && typeof data[key] === "object")
    );
  } catch {
    return false;
  }
};
const leftovers = fs
  .readdirSync(directory)
  .filter((f) => f.endsWith(".json") && !made.has(f))
  .sort();
for (const file of leftovers) {
  if (checking) {
    console.error(`Stale fixture: ${file} (no case in static/tests/jev-fixtures.js makes it; delete it)`);
    failures++;
  } else if (isFixture(file)) {
    fs.unlinkSync(path.join(directory, file));
    console.error(`Removed left-over fixture: ${file} (no case in static/tests/jev-fixtures.js makes it)`);
  } else {
    console.error(`Left ${file} alone: no case makes it, and it is not a realism fixture`);
  }
}
if (checking) console.log(`${failures} stale fixture(s)`);
else
  console.log(
    changed.length
      ? `Rebuilt Jev realism fixtures; changed ${changed.length} of ${made.size}: ${changed.join(", ")}`
      : `Jev realism fixtures already up to date (${made.size})`,
  );
process.exitCode = failures ? 1 : 0;
