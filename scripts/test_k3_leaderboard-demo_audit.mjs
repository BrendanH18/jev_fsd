// Third-thousand batch, leaderboard and demo: the results file's consistency checks and inventories
// (static/js/lab/results-audit.js), the driver card (static/js/lab/results-driver.js) and the changes
// to lab/results.js (row errors that name the row, commit-pinned links, the replay port).
import assert from "./safe_assert.mjs";
import { readFileSync } from "node:fs";

const audit = await import("../static/js/lab/results-audit.js");
const driver = await import("../static/js/lab/results-driver.js");
const results = await import("../static/js/lab/results.js");

const committed = results.checkResults(
  JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8")),
);
const now = Date.parse("2026-12-03T12:00:00Z");

const base = () => ({
  format: results.RESULTS_FORMAT,
  maps: { kits: "Kitsilano" },
  drivers: {
    rules: { label: "Rules", kind: "rules", about: "code" },
    jev: { label: "Jev", kind: "jev", model: "jev-1" },
  },
  rows: [
    {
      driver: "jev",
      label: "Challenges",
      suite: "challenges",
      suite_version: "v2",
      track: "guarded",
      total: 2,
      passed: 1,
      date: "2026-11-21",
      sources: ["data/results/2026-11-21/jev.json", "data/recordings/jev.json.gz"],
      recording: "data/recordings/jev.json.gz",
      failed: [{ id: "b", failures: ["red light"] }],
      drives: [
        { id: "a", map: "kits", pass: true },
        { id: "b", map: "kits", pass: false },
      ],
      cost_usd: 0.5,
      driving_s: 120,
      km: 2,
      hard_brakes: 3,
      safety_brakes: 1,
      decisions: 100,
      model_decisions: 90,
      local_decisions: 8,
      fallback_decisions: 2,
      model_share: 0.9,
      local_share: 0.08,
      fallback_share: 0.02,
    },
    {
      driver: "jev",
      label: "Kitsilano, rain",
      suite: "city",
      suite_version: "v2",
      map: "kits",
      weather: "rain",
      total: 12,
      passed: 10,
      date: "2026-11-25",
      sources: ["data/runs/20261125-jev.json"],
      failed: [
        { id: "r3", failures: ["stuck"] },
        { id: "r7", failures: ["collision"] },
      ],
      cost_usd: 1.5,
      driving_s: 3600,
      km: 6,
      hard_brakes: 5,
      safety_brakes: 0,
    },
    {
      driver: "rules",
      label: "Kitsilano, rain",
      suite: "city",
      map: "kits",
      weather: "rain",
      total: 12,
      passed: 12,
      date: "2026-11-25",
      sources: ["data/runs/20261125-rules.json", "data/submissions/x/report.json", "docs/notes.md"],
      failed: [],
    },
  ],
});
const clean = results.checkResults(base());

// The consistency checks. A clean file has no warning; each fault is found by its code.
assert.deepEqual(audit.resultWarnings(clean, now), []);
const codes = (change) => {
  const data = base();
  change(data);
  return audit.resultWarnings(results.checkResults(data), now).map((warning) => warning.code);
};
assert.deepEqual(
  codes((data) => {
    data.rows[2].driver = "ghost";
  }),
  ["unknown_driver"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[1].map = "atlantis";
    data.rows[0].drives[0].map = "mars";
  }),
  ["unknown_map", "unknown_map"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[0].passed = 2;
  }),
  ["pass_count"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[0].total = 3;
  }),
  ["drive_count"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[0].failed = [{ id: "zz", failures: ["x"] }];
  }),
  ["failed_unlisted", "failure_unexplained"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[0].failed.push({ id: "a", failures: ["x"] });
  }),
  ["failed_passed"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[1].failed.push({ id: "r8", failures: ["x"] });
  }),
  ["failed_count"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[1].date = "2027-06-01";
  }),
  ["future_date"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[0].model_share = 0.5;
  }),
  ["decision_shares"],
);
assert.deepEqual(
  codes((data) => {
    data.rows[1].recording = "data/recordings/tape.mp4";
  }),
  ["recording_type"],
);
{
  const data = base();
  data.rows[2].driver = "ghost";
  const [warning] = audit.resultWarnings(results.checkResults(data), now);
  assert.equal(warning.row, 3);
  assert.equal(warning.message, "Row 3 (ghost, city) names a driver the file does not describe, so no table shows it.");
}
// The committed file: every warning it has is of a kind this check knows, and none hides a row.
{
  const warnings = audit.resultWarnings(committed);
  const hidden = warnings.filter((warning) => ["unknown_driver", "pass_count", "drive_count"].includes(warning.code));
  assert.deepEqual(
    hidden.map((warning) => warning.message),
    [],
  );
}

// What the file holds.
{
  const digest = audit.resultsDigest(clean);
  assert.deepEqual(digest, {
    rows: 3,
    drivers: 2,
    maps: 1,
    drives: 26,
    sources: 6,
    recordings: 1,
    versions: { v2: 2, legacy: 1 },
    oldest: "2026-11-21",
    newest: "2026-11-25",
  });
  assert.equal(audit.digestText(digest), "3 runs · 26 drives · 2 drivers · 1 map · 6 source files · 1 recording");
  const real = audit.resultsDigest(committed);
  assert.equal(real.rows, committed.rows.length);
  assert.equal(
    Object.values(real.versions).reduce((sum, count) => sum + count, 0),
    committed.rows.length,
  );
}

// Runs per suite version, for the suite picker.
assert.deepEqual(
  [...audit.suiteRunCounts(clean)],
  [
    ["v2", 2],
    ["legacy", 1],
  ],
);

// Source kinds and how many runs cite each file.
assert.deepEqual(
  audit.sourceUsage(clean).map((entry) => `${entry.kind}:${entry.runs}:${entry.path}`),
  [
    "recording:1:data/recordings/jev.json.gz",
    "result:1:data/results/2026-11-21/jev.json",
    "run:1:data/runs/20261125-jev.json",
    "run:1:data/runs/20261125-rules.json",
    "submission:1:data/submissions/x/report.json",
    "other:1:docs/notes.md",
  ],
);
assert.deepEqual(Object.keys(audit.SOURCE_KINDS).sort(), ["other", "recording", "result", "run", "submission"]);
{
  const usage = audit.sourceUsage(committed);
  assert.equal(usage.length, new Set(committed.rows.flatMap((row) => row.sources)).size);
  assert.ok(usage.every((entry) => entry.runs >= 1 && entry.kind in audit.SOURCE_KINDS));
}

// Advice for a failed load.
assert.match(audit.loadErrorAdvice(new Error("anything"), false), /offline/);
assert.match(audit.loadErrorAdvice(new Error("Not a results file (jev-results/1).")), /build_results\.py/);
assert.match(audit.loadErrorAdvice(Object.assign(new Error("gone"), { status: 404 })), /missing from this site/);
assert.match(
  audit.loadErrorAdvice(new Error("Could not load bundled demo data results.json (HTTP 503).")),
  /Retry in a moment/,
);
assert.match(audit.loadErrorAdvice(new TypeError("Failed to fetch")), /connection/);
assert.match(audit.loadErrorAdvice(new Error("?")), /reload the page/);

// The driver card.
{
  assert.equal(driver.driverCard(clean, "nobody"), null);
  assert.equal(driver.driverCard(clean, "toString"), null);
  const card = driver.driverCard(clean, "jev");
  assert.equal(card.info.label, "Jev");
  assert.deepEqual(
    card.runs.map((run) => [run.suite_name, run.suite_version, run.track, run.map, run.weather, run.passed, run.total]),
    [
      ["Challenges and road tests", "v2", "guarded", null, null, 1, 2],
      ["City suite", "v2", "guarded", "kits", "rain", 10, 12],
    ],
  );
  assert.equal(card.runs[0].source, "data/results/2026-11-21/jev.json");
  assert.deepEqual(card.totals, {
    runs: 2,
    drives: 14,
    passed: 11,
    cost_usd: 2,
    driving_s: 3720,
    km: 8,
    hard_brakes: 8,
    safety_brakes: 1,
    hard_brakes_per_km: 1,
    first: "2026-11-21",
    last: "2026-11-25",
  });
  assert.deepEqual(card.decisions, { total: 100, model: 90, local: 8, fallback: 2, runs: 1 });
  assert.equal(
    driver.decisionsText(card.decisions),
    "90 by the model (90%) · 8 answered locally (8%) · 2 fell back to Rules (2%)",
  );
  assert.equal(driver.decisionsText(null), null);
  assert.deepEqual(
    card.failures.map((failure) => [
      failure.id,
      failure.suite,
      failure.map,
      failure.weather,
      failure.reasons.join("+"),
    ]),
    [
      ["b", "challenges", null, null, "red light"],
      ["r3", "city", "kits", "rain", "stuck"],
      ["r7", "city", "kits", "rain", "collision"],
    ],
  );
  const rules = driver.driverCard(clean, "rules");
  assert.equal(rules.decisions, null);
  assert.equal(rules.totals.hard_brakes_per_km, null);
  assert.equal(rules.failures.length, 0);
  // The driver before and after, round the ends and past drivers with no run; and the runs as CSV.
  const three = { ...clean, drivers: { idle: {}, ...clean.drivers } };
  const ids = Object.keys(clean.drivers).filter((id) => clean.rows.some((row) => row.driver === id));
  assert.deepEqual(
    ids.map((id) => driver.neighbourDriver(three, id, 1)),
    [...ids.slice(1), ids[0]],
  );
  assert.equal(driver.neighbourDriver(three, ids[0], -1), ids.at(-1));
  assert.equal(driver.neighbourDriver(three, "idle", 1), null);
  const csv = driver.driverRunsCsv(card);
  assert.equal(csv.headers.length, csv.rows[0].length);
  assert.deepEqual(
    csv.rows.map((run) => ["suite", "map", "passed", "total"].map((key) => run[csv.headers.indexOf(key)])),
    [
      ["challenges", null, 1, 2],
      ["city", "kits", 10, 12],
    ],
  );
  // The card a link names.
  assert.equal(driver.readDriverParam(new URLSearchParams("driver=jev"), clean), "jev");
  assert.equal(driver.readDriverParam(new URLSearchParams("driver=ghost"), clean), null);
  assert.equal(driver.readDriverParam(new URLSearchParams(""), clean), null);
  // The committed file: every driver has a card whose totals add up to its rows.
  for (const id of Object.keys(committed.drivers)) {
    const real = driver.driverCard(committed, id);
    const rows = committed.rows.filter((row) => row.driver === id);
    assert.equal(real.totals.runs, rows.length, id);
    assert.equal(
      real.totals.drives,
      rows.reduce((sum, row) => sum + row.total, 0),
      id,
    );
    assert.equal(
      real.failures.length,
      rows.reduce((sum, row) => sum + (row.failed?.length ?? 0), 0),
      id,
    );
  }
}

// A row error names the row's driver and suite.
{
  const data = base();
  data.rows[1].passed = 99;
  assert.throws(() => results.checkResults(data), /Results row 2 \(jev, city\) has invalid pass counts\./);
  const nameless = base();
  nameless.rows[0].driver = "";
  assert.throws(() => results.checkResults(nameless), /Results row 1 has invalid driver\./);
}

// Links to source files can be pinned to the commit a demo was built from.
{
  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(results.repositoryRef(sha), sha);
  for (const bad of ["main", "abc", `${sha}0`, sha.toUpperCase(), "../../evil", null, 7])
    assert.equal(results.repositoryRef(bad), "main");
  assert.equal(
    results.repositoryArtifactUrl("data/runs/a b.json", sha),
    `https://github.com/BrendanH18/OpenStreetDrive/blob/${sha}/data/runs/a%20b.json`,
  );
  assert.equal(
    results.repositoryArtifactUrl("data/results.json"),
    "https://github.com/BrendanH18/OpenStreetDrive/blob/main/data/results.json",
  );
  // (used as a map callback, the index it is passed is not a ref)
  assert.ok(["a.json", "b.json"].map(results.repositoryArtifactUrl).every((url) => url.includes("/blob/main/")));
}

// The replay commands name the port they are given.
{
  const defaults = results.recordings(committed);
  assert.ok(defaults.length > 0 && defaults.every((row) => row.command.includes(" --port 8322 ")));
  const moved = results.recordings(committed, { port: 9000 });
  assert.ok(moved.every((row) => row.command.includes(" --port 9000 ") && !row.command.includes("8322")));
  assert.equal(moved.length, defaults.length);
}

console.log("k3 leaderboard-demo audit: ok");
