// The leaderboard summaries (lab/results-insights.js) and the published replay player's helpers
// (ui/published-replay.js) added in the second-thousand batch (lab-arena), on the committed
// data/results.json and the gallery's committed replays. No server, no DOM.
// node --experimental-default-type=module scripts/test_k2_lab-arena_results.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { challengeMatrix, checkResults, defaultSuite } from "../static/js/lab/results.js";
import {
  bestIndex,
  cityTotals,
  fractionPercentText,
  hardestDrives,
  matrixTotalText,
  matrixTotals,
  rowAgreement,
  rowAgreementText,
} from "../static/js/lab/results-insights.js";
import {
  REPLAY_SPEEDS,
  digitReplayTime,
  neighbourReplay,
  pathDistances,
  publishedReplayOf,
  publishedReplayUrl,
  replaySelection,
  stepReplaySpeed,
  validatePublishedReplay,
} from "../static/js/ui/published-replay.js";

const data = checkResults(JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8")));
const cell = (pass, extra = {}) => ({ pass, failures: pass ? [] : ["collision"], ...extra });

test("Only the run that supplied a gallery recording points to it", () => {
  const run = data.rows.find((r) => r.driver === "jev" && r.suite === "open" && r.recording);
  assert.equal(publishedReplayOf("flagger", "jev", run), "jev-flagger");
  assert.equal(publishedReplayOf("flagger", "jev", { ...run, suite_version: "v2" }), null);
  assert.equal(publishedReplayOf("flagger", "jev", { ...run, recording: "" }), null);
});

test("A different replay starts fresh while a moment URL keeps the selected playback settings", () => {
  const original = "https://example.org/demo/results.html?suite=legacy&at=5&speed=2&loop=1";
  const fresh = publishedReplayUrl(original, "jev-flagger");
  assert.equal(fresh.href, "https://example.org/demo/results.html?suite=legacy&replay=jev-flagger#replay-heading");
  const moment = publishedReplayUrl(fresh, "jev-flagger", { time: 4.2394, speed: 0.5, loop: true });
  assert.equal(moment.searchParams.get("at"), "4.239");
  assert.deepEqual(replaySelection(moment), { id: "jev-flagger", time: 4.239, speed: 0.5, loop: true });
});

test("A paired moment keeps both recordings and the leaderboard filters", () => {
  const url = "https://example.org/demo/results.html?suite=legacy";
  const moment = { time: 75.125, speed: 2, loop: true };
  for (const [id, compare] of [
    ["jev-flagger", "claude-haiku-flagger"],
    ["claude-haiku-flagger", "jev-flagger"],
  ]) {
    const pair = publishedReplayUrl(url, id, moment, compare);
    assert.deepEqual(replaySelection(pair), { id, compare, ...moment });
    assert.equal(pair.searchParams.get("suite"), "legacy");
    assert.equal(replaySelection(publishedReplayUrl(pair, id)).compare, undefined);
    for (const invalid of [id, "jev-unprotected-left", "unknown"]) {
      pair.searchParams.set("compare", invalid);
      assert.deepEqual(replaySelection(pair), { id, ...moment });
      assert.equal(publishedReplayUrl(pair, id, moment, invalid).searchParams.has("compare"), false);
    }
  }
});

test("Pass fractions carry their rounded percentage", () => {
  assert.equal(fractionPercentText({ passed: 57, total: 62 }), "57/62 · 92%");
  assert.equal(fractionPercentText({ passed: 0, total: 0 }), "0/0");
  assert.equal(fractionPercentText(null), "not run");
});

test("Each row says how many of the measured drivers passed it", () => {
  assert.deepEqual(rowAgreement({ cells: [cell(true), null, cell(false)] }), { measured: 2, passed: 1 });
  assert.equal(rowAgreementText({ cells: [cell(true), null, cell(false)] }), "1 of 2 drivers passed");
  assert.equal(rowAgreementText({ cells: [cell(true), cell(true)] }), "All 2 drivers passed");
  assert.equal(rowAgreementText({ cells: [cell(false), cell(false), cell(false)] }), "No driver passed");
  // (a row only one driver ran says nothing about agreement)
  assert.equal(rowAgreementText({ cells: [cell(true), null] }), null);
});

test("Footer totals count each driver's passes and mean score over the rows shown", () => {
  const rows = [
    { id: "a", cells: [cell(true, { s: 90 }), cell(false, { s: 40 })] },
    { id: "b", cells: [cell(true, { s: 70 }), null] },
  ];
  const totals = matrixTotals(rows, ["rules", "jev"], (c) => c?.s ?? null);
  assert.deepEqual(totals, [
    { driver: "rules", measured: 2, passed: 2, mean_score: 80, scored: 2, flagged: null },
    { driver: "jev", measured: 1, passed: 0, mean_score: 40, scored: 1, flagged: null },
  ]);
  assert.equal(matrixTotalText(totals[0]), "2/2 pass · mean score 80");
  assert.equal(matrixTotalText({ measured: 0 }), "not run");
  assert.equal(matrixTotalText({ measured: 3, passed: 1, mean_score: null }), "1/3 pass");
});

test("The hardest drives are those the most published drivers failed", () => {
  const rows = [
    { id: "easy", cells: [cell(true), cell(true)] },
    { id: "b", cells: [cell(false), cell(true)] },
    { id: "a", cells: [cell(false), cell(true)] },
    { id: "hard", cells: [cell(false), cell(false)] },
  ];
  assert.deepEqual(
    hardestDrives(rows, 2).map((r) => `${r.id}:${r.failed}/${r.measured}`),
    ["hard:2/2", "a:1/2"],
  );
  // on the committed results, every listed drive was failed by somebody, worst first
  const matrix = challengeMatrix(data, "challenges", defaultSuite(data));
  const worst = hardestDrives(matrix.rows, 5);
  assert.ok(worst.length > 0 && worst.length <= 5);
  for (let i = 1; i < worst.length; i++) assert.ok(worst[i - 1].failed >= worst[i].failed);
  assert.ok(worst.every((r) => r.failed > 0 && r.failed <= r.measured));
});

test("The player steps between its offered speeds, now up to 4×, and links may name them", () => {
  assert.deepEqual(REPLAY_SPEEDS.slice(-2), ["3", "4"]);
  assert.equal(stepReplaySpeed(1, 1), 1.5);
  assert.equal(stepReplaySpeed(1, -1), 0.5);
  assert.equal(stepReplaySpeed(4, 1), 4);
  assert.equal(stepReplaySpeed(0.25, -1), 0.25);
  // (a rate between two offered speeds goes to the next one in that direction)
  assert.equal(stepReplaySpeed(1.2, 1), 1.5);
  assert.equal(stepReplaySpeed(1.2, -1), 1);
  const url = new URL("http://x/results?replay=jev-flagger&speed=4&at=3");
  assert.deepEqual(replaySelection(url), { id: "jev-flagger", time: 3, speed: 4, loop: false });
  // (a moment copied with Loop on keeps it)
  assert.equal(replaySelection(new URL("http://x/results?replay=jev-flagger&loop=1")).loop, true);
  assert.equal(replaySelection(new URL("http://x/results?replay=jev-flagger&loop=yes")).loop, false);
  assert.equal(replaySelection(new URL("http://x/results?replay=unknown&loop=1")).loop, false);
});

test("Digit keys jump to tenths of the drive", () => {
  assert.equal(digitReplayTime(0, 50), 0);
  assert.equal(digitReplayTime(5, 50), 25);
  assert.equal(digitReplayTime(9, 50), 45);
  assert.equal(digitReplayTime(10, 50), null);
  assert.equal(digitReplayTime(3, 0), null);
});

test("Previous and next drive wrap around the gallery", () => {
  assert.equal(neighbourReplay("jev-right-on-red", -1), "jev-unprotected-left");
  assert.equal(neighbourReplay("jev-unprotected-left", 1), "jev-right-on-red");
  assert.equal(neighbourReplay("jev-right-on-red", 1), "claude-haiku-flagger");
  assert.equal(neighbourReplay("no-such-drive", 1), "jev-right-on-red");
});

test("Distance driven accumulates along the committed replay's poses", () => {
  const replay = validatePublishedReplay(
    JSON.parse(readFileSync(new URL("../static/replays/jev-flagger.json", import.meta.url), "utf8")),
  );
  const driven = pathDistances(replay.frames);
  assert.equal(driven.length, replay.frames.length);
  assert.equal(driven[0], 0);
  for (let i = 1; i < driven.length; i++) assert.ok(driven[i] >= driven[i - 1]);
  // a challenge drive covers tens to hundreds of metres
  assert.ok(driven.at(-1) > 20 && driven.at(-1) < 2000, String(driven.at(-1)));
  assert.deepEqual(
    [...pathDistances([{ ego: { x: 0, y: 0 } }, { ego: { x: 3, y: 4 } }, { ego: { x: 3, y: 4 } }])],
    [0, 5, 5],
  );
});

test("Open-track totals add each driver's flagged choices, and city totals sum routes", () => {
  const open = [
    { id: "a", cells: [cell(true, { flagged_choices: 2 }), cell(true)] },
    { id: "b", cells: [cell(false, { flagged_choices: 1 }), cell(true)] },
  ];
  const [jev, rules] = matrixTotals(open, ["jev", "rules"]);
  assert.deepEqual([jev.flagged, rules.flagged], [3, null]);
  assert.equal(matrixTotalText(jev), "1/2 pass · 3 flagged");
  const city = [
    {
      cells: [
        { passed: 12, total: 12 },
        { passed: 10, total: 12 },
      ],
    },
    { cells: [{ passed: 1, total: 2 }, null] },
  ];
  assert.deepEqual(cityTotals(city, ["rules", "jev"]), [
    { driver: "rules", cells: 2, passed: 13, total: 14 },
    { driver: "jev", cells: 1, passed: 10, total: 12 },
  ]);
});

test("The best summary cell is the one highest value, and none on a tie", () => {
  assert.equal(bestIndex([0.5, 0.9, null, 0.7]), 1);
  assert.equal(bestIndex([0.9, 0.9, 0.1]), -1);
  assert.equal(bestIndex([null, undefined]), -1);
  assert.equal(bestIndex([0.2]), 0);
});
