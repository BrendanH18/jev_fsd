// Third-thousand batch, leaderboard and demo: the leaderboard's text exports
// (static/js/lab/results-text.js) and the additions to its filters (static/js/lab/results-filters.js):
// the search syntax, marking what a search found, the filters in effect, hidden columns and row links.
import assert from "./safe_assert.mjs";

const text = await import("../static/js/lab/results-text.js");
const filters = await import("../static/js/lab/results-filters.js");

// Markdown tables.
assert.equal(
  text.markdownTable(
    ["Drive", "Rules"],
    [["Right on red", "✓ 12.0 s"], ["A | B\nsecond line", "✗ red light"], ["Short row"]],
  ),
  [
    "| Drive | Rules |",
    "| --- | --- |",
    "| Right on red | ✓ 12.0 s |",
    "| A \\| B second line | ✗ red light |",
    "| Short row |  |",
  ].join("\n"),
);
assert.equal(text.markdownTable(["#", "Name"], [[1, "x"]], ["r"]), "| # | Name |\n| ---: | --- |\n| 1 | x |");
assert.equal(
  text.markdownExport("Suite v2: summary", ["A"], [["1"]], {
    url: "https://example.test/results?x=1",
    note: "Two rows hidden.",
  }),
  "**Suite v2: summary**\n\n| A |\n| --- |\n| 1 |\n\nTwo rows hidden.\n\nSource: https://example.test/results?x=1\n",
);
assert.equal(text.markdownExport("T", ["A"], []), "**T**\n\n| A |\n| --- |\n");
assert.equal(text.markdownTable(["a\\b"], []), "| a\\\\b |\n| --- |");

// What every exported JSON file says about itself.
{
  const envelope = text.exportEnvelope("city", {
    version: "v2",
    url: "https://example.test/results",
    now: new Date("2026-12-03T10:00:00Z"),
    shown: 3,
    of: 15,
  });
  assert.deepEqual(envelope, {
    format: "jev-results-export/1",
    kind: "city",
    version: "v2",
    exported_at: "2026-12-03T10:00:00.000Z",
    source: "data/results.json",
    page: "https://example.test/results",
    rows_shown: 3,
    rows_available: 15,
  });
  assert.deepEqual(Object.keys(text.exportEnvelope("summary", { version: "legacy", now: new Date(0) })), [
    "format",
    "kind",
    "version",
    "exported_at",
    "source",
  ]);
}

// The replay commands as a script.
{
  const script = text.replayScript(
    [
      {
        driver: "jev",
        driverName: "Jev",
        label: "Challenges",
        track: "open",
        sourceCommit: "abc123",
        engine: "node v22.23.4",
        command: "node scripts/arena_node.mjs --replay data/recordings/a.json.gz --check replay",
      },
      {
        driver: "rules",
        label: "City\nsuite",
        track: "guarded",
        command: "node scripts/bench_node.mjs --replay b.json",
      },
    ],
    { title: "Published replays" },
  );
  assert.deepEqual(script.split("\n"), [
    "#!/usr/bin/env bash",
    "# Published replays: 2 recordings, replayed from the saved answers with no model call.",
    "# Start the server first (uv run server.py) and run this from the repository root.",
    "set -euo pipefail",
    "",
    "# Jev, Challenges, open track",
    "# recorded at abc123 on node v22.23.4",
    "node scripts/arena_node.mjs --replay data/recordings/a.json.gz --check replay",
    "",
    "# rules, City suite, guarded track",
    "node scripts/bench_node.mjs --replay b.json",
    "",
    'echo "Replayed 2 recordings."',
    "",
  ]);
  assert.match(text.replayScript([]), /0 recordings/);
  assert.match(
    text.replayScript([{ driver: "a", label: "b", track: "guarded", command: "true" }]),
    /Replayed 1 recording\./,
  );
}

// The port a replay command names.
assert.equal(text.replayPort("9001", false), 9001);
assert.equal(text.replayPort("", false), 8322);
assert.equal(text.replayPort("9001", true), 8322);
assert.equal(text.replayPort("70000", false), 8322);
assert.equal(text.replayPort("80a", false), 8322);

// The search syntax.
assert.deepEqual(filters.parseQuery('Rain -snow "right on red" -"road test" - Montréal'), {
  include: ["rain", "right on red", "-", "montreal"],
  exclude: ["snow", "road test"],
});
assert.deepEqual(filters.parseQuery("  "), { include: [], exclude: [] });
assert.deepEqual(filters.parseQuery('"unclosed phrase'), { include: ["unclosed phrase"], exclude: [] });
{
  const fields = ["Right on red", "right-on-red", "Montréal", "collision"];
  assert.equal(filters.queryMatches("montreal red", fields), true);
  assert.equal(filters.queryMatches('"on red"', fields), true);
  assert.equal(filters.queryMatches('"red on"', fields), false);
  assert.equal(filters.queryMatches("red -collision", fields), false);
  assert.equal(filters.queryMatches("red -snow", fields), true);
  assert.equal(filters.queryMatches('-"right on"', fields), false);
  assert.equal(filters.queryMatches("", fields), true);
  // (a hyphen inside a word is part of the word: challenge ids have them)
  assert.equal(filters.queryMatches("right-on-red", fields), true);
  assert.equal(filters.queryMatches("-snow", fields), true);
  // The older word search agrees wherever a query uses neither a quote nor a leading hyphen.
  for (const query of ["red", "RED montreal", "nothing here", "  right  "])
    assert.equal(filters.queryMatches(query, fields), filters.searchMatches(query, fields), query);
}
// The table filter uses the syntax.
{
  const rows = [
    { id: "a", cells: [{ pass: true }] },
    { id: "b", cells: [{ pass: false }] },
    { id: "ab", cells: [{ pass: true }] },
  ];
  const run = (query) =>
    filters
      .filterResultRows(
        rows,
        { ...filters.RESULTS_FILTERS, query },
        {
          drivers: ["x"],
          describe: (row) => [row.id, row.cells[0].pass ? "pass" : "collision"],
          failed: (cell) => !cell.pass,
        },
      )
      .map((row) => row.id);
  assert.deepEqual(run("a"), ["a", "ab"]);
  assert.deepEqual(run("a -ab"), ["a"]);
  assert.deepEqual(run("-collision"), ["a", "ab"]);
  assert.deepEqual(run('"collision"'), ["b"]);
}

// Marking what a search found.
assert.deepEqual(filters.highlightParts("Right on red", "red"), [
  { text: "Right on ", match: false },
  { text: "red", match: true },
]);
assert.deepEqual(filters.highlightParts("Montréal turn", "montreal"), [
  { text: "Montréal", match: true },
  { text: " turn", match: false },
]);
assert.deepEqual(filters.highlightParts("Red, red", "RED -blue"), [
  { text: "Red", match: true },
  { text: ", ", match: false },
  { text: "red", match: true },
]);
assert.deepEqual(filters.highlightParts("Plain", ""), [{ text: "Plain", match: false }]);
assert.deepEqual(filters.highlightParts("", "x"), [{ text: "", match: false }]);
assert.equal(
  filters
    .highlightParts("The unprotected left", "the left pro")
    .map((part) => part.text)
    .join(""),
  "The unprotected left",
);

// The filters in effect.
{
  const facets = {
    map: {
      label: "Filter by map",
      choices: [
        ["", "All maps"],
        ["ottawa", "Ottawa"],
      ],
    },
    issues: {
      label: "Result outcome",
      choices: [
        ["", "All outcomes"],
        ["fail", "Any failure"],
      ],
    },
    metric: {
      label: "Sort metric",
      choices: [
        ["", "Score"],
        ["duration", "Duration"],
      ],
    },
  };
  const state = { ...filters.RESULTS_FILTERS, query: " flagger ", map: "ottawa", issues: "fail", metric: "duration" };
  const active = filters.activeFilters(state, facets);
  assert.deepEqual(active, [
    { key: "query", label: 'Search "flagger"' },
    { key: "map", label: "Ottawa" },
    { key: "issues", label: "Any failure" },
  ]);
  assert.equal(filters.activeFiltersText(active), '3 filters on: Search "flagger", Ottawa, Any failure');
  assert.equal(filters.activeFiltersText(filters.activeFilters(filters.RESULTS_FILTERS, facets)), "");
  assert.equal(filters.activeFiltersText([{ key: "map", label: "Ottawa" }]), "1 filter on: Ottawa");
  // (a value its control does not offer is not reported)
  assert.deepEqual(filters.activeFilters({ ...filters.RESULTS_FILTERS, map: "atlantis" }, facets), []);
}

// Hidden driver columns in the address.
{
  const drivers = ["rules", "jev", "llm:haiku"];
  const read = (query) => [...filters.readHidden(new URLSearchParams(query), "challenges", drivers)];
  assert.deepEqual(read("challenges-hide=jev,ghost"), ["jev"]);
  assert.deepEqual(read("challenges-hide=llm%3Ahaiku,rules"), ["llm:haiku", "rules"]);
  assert.deepEqual(read("challenges-hide=rules,jev,llm%3Ahaiku"), []);
  assert.deepEqual(read("open-hide=jev"), []);
  const params = new URLSearchParams("keep=1");
  filters.writeHidden(params, "challenges", new Set(["llm:haiku", "rules"]), drivers);
  assert.equal(params.get("challenges-hide"), "rules,llm:haiku");
  assert.equal(params.get("keep"), "1");
  filters.writeHidden(params, "challenges", new Set(), drivers);
  assert.equal(params.has("challenges-hide"), false);
  filters.writeHidden(params, "challenges", new Set(drivers), drivers);
  assert.equal(params.has("challenges-hide"), false);
}

// Row links.
assert.equal(filters.rowAnchor("challenges", "door-zone"), "challenges-row-door-zone");
assert.equal(filters.rowAnchor("open", "a b/c"), "open-row-a-b-c");
assert.deepEqual(filters.readRowAnchor("#challenges-row-door-zone"), { section: "challenges", id: "door-zone" });
assert.deepEqual(filters.readRowAnchor("open-row-flagger"), { section: "open", id: "flagger" });
for (const hash of ["#city-row-kitsilano", "#challenges-heading", "#challenges-row-", "", null, "#challenges-row-a b"])
  assert.equal(filters.readRowAnchor(hash), null, String(hash));

console.log("k3 leaderboard-demo text: ok");
