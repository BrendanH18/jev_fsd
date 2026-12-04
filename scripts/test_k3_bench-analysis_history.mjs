// Checks for scripts/route_difficulty.mjs and scripts/run_trend.mjs.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { difficultyMarkdown, main as difficultyMain, routeDifficulty } from "./route_difficulty.mjs";
import { describeReport } from "./run_groups.mjs";
import { changingDrives, driveSince, main as trendMain, runTrends, trendMarkdown } from "./run_trend.mjs";
import assert from "./safe_assert.mjs";

const drive = (id, pass, length = 800) => ({
  id,
  pass,
  arrived: pass,
  progress: pass ? 1 : 0.5,
  distance_m: pass ? length : length / 2,
  time_s: 80,
  stopped_s: 5,
  collisions: 0,
  failures: pass ? [] : ["timeout"],
  tags: { length_m: length, signals: 1, stops: 0, lefts: 0, rights: 1 },
});
// `verdicts`: one letter per route, P or F; route 4 is the longest.
const report = (brain, verdicts, config = {}) => ({
  suite_version: "v2",
  config: { brain, map: "kitsilano", count: 4, seed: 1, mode: "lockstep", engine: "node v22.1.0", ...config },
  summary: {},
  results: [...verdicts].map((letter, i) => drive(`s1-${i + 1}`, letter === "P", 500 + 200 * i)),
});
const entry = (name, ...args) => describeReport(report(...args), name);

const dir = mkdtempSync(join(tmpdir(), "jev-k3-history-"));
const printed = (main, argv) => {
  let text = "";
  const status = main(argv, {
    out: (part) => {
      text += part;
    },
  });
  return { status, text };
};
try {
  // Route 2 alone separates the drivers; every driver passed 1 and 3 and failed 4.
  const entries = [entry("rules", "rules", "PPPF"), entry("jev-1", "jev", "PFPF"), entry("jev-2", "jev", "PFPF")];
  const d = routeDifficulty(entries);
  assert.equal(d.ranked[0].id, "s1-2");
  assert.equal(d.ranked[0].pass_gap, 1);
  assert.equal(d.telling, 1);
  assert.equal(d.all_passed, 2);
  assert.equal(d.all_failed, 1);
  assert.equal(d.hardest[0], "s1-4");
  assert.ok(d.tags.find((row) => row.tag === "length").correlation < 0);
  assert.ok(difficultyMarkdown(d).includes("| s1-2 | PASS "));
  assert.throws(() => routeDifficulty(entries.slice(1)), /at least two drivers/);
  assert.throws(() => routeDifficulty([entries[0], entry("r", "jev", "PPPP", { weather: "rain" })]), /weather/);
  assert.throws(
    () => routeDifficulty([entries[0], entry("h", "jev", "PPPP", { heldout: true, seeds: [101] })]),
    /held out/,
  );

  const save = (name, ...args) => {
    writeFileSync(join(dir, name), JSON.stringify(report(...args)));
    return join(dir, name);
  };
  const a = save("20261101-100000-rules.json", "rules", "PPPF");
  const jev = save("jev.json", "jev", "PFPF");
  assert.deepEqual(printed(difficultyMain, ["--slice", "1", a, jev]), { status: 0, text: "--only s1-2\n" });

  // A trend: the engine may differ between its runs, the weather may not; an undated report is left out.
  const b = save("20261103-100000-rules.json", "rules", "PPPP", { engine: "node v22.2.0" });
  const c = save("20261105-100000-rules.json", "rules", "PFPP");
  save("20261104-100000-rules.json", "rules", "FFFF", { weather: "rain" });
  const trends = runTrends(
    [c, a, b].map((path) => describeReport(JSON.parse(readFileSync(path, "utf8")), path.split("/").at(-1))),
  );
  assert.equal(trends.length, 1);
  assert.deepEqual(
    trends[0].runs.map((run) => [run.passed, run.change]),
    [
      [3, null],
      [4, 1],
      [3, -1],
    ],
  );
  const since = driveSince(trends[0], "s1-4");
  assert.equal(since.since, "20261103-100000-rules.json");
  assert.equal(since.verdicts, "FPP");
  assert.equal(driveSince(trends[0], "s1-1").always, true);
  assert.equal(driveSince({ ...trends[0], heldout: true }, "s1-1"), null);
  assert.deepEqual(
    changingDrives(trends[0]).map((d) => `${d.id} ${d.verdicts} ${d.changes}`),
    ["s1-2 PPF 1", "s1-4 FPP 1"],
  );
  assert.deepEqual(changingDrives({ ...trends[0], heldout: true }), []);
  assert.ok(trendMarkdown(trends[0], { drive: "s1-4" }).includes("s1-4 has passed since 20261103"));
  const all = printed(trendMain, ["--drive", "s1-2", "--check", dir]);
  assert.equal(all.status, 1);
  assert.ok(all.text.includes("s1-2 has failed (timeout) since 20261105"));
  assert.equal(printed(trendMain, ["--last", "2", a, b]).status, 0);
  assert.throws(() => trendMain([jev]), /No two of these reports/);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("test_k3_bench-analysis_history: ok");
