// Your drive beside the published drivers', third-thousand additions (you-vs-models): where you stand
// on time and score, what the published verdicts say about the drive, shared failures, the open track,
// the other published drivers, duration bars, the score's parts, and the comparison as text and CSV.
// Published rows here are made up for the check; no server, no browser.
// node --experimental-default-type=module scripts/test_k3_you-vs-models_versus.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { blobs, copied } from "./k3_you-vs-models_dom.mjs";

const { driveScores } = await import("../static/js/bench/scores.js");
const { comparisonHeadline, listWords } = await import("../static/js/lab/drive-history.js");
const {
  VERSUS_CSV_HEADERS,
  deltaWords,
  difficultyText,
  durationBars,
  ordinal,
  otherDriverText,
  publishedDrive,
  runNote,
  scoreParts,
  scoreStandingText,
  sharedFailureText,
  standing,
  timeStandingText,
  versusCsvRows,
  versusModel,
  versusText,
} = await import("../static/js/lab/versus.js");
const { comparisonExtras } = await import("../static/js/ui/versus.js");

const METHOD = "driven-corridor-v1";
const inputs = (time_s) => ({
  method: METHOD,
  arrived: true,
  time_s,
  progress: 0.999,
  distance_m: 315,
  rms_jerk: 1.28,
  hard_brakes: 0,
  max_lat_accel: 1.49,
  collisions: 0,
  safety_brakes: 0,
  min_ttc_s: null,
  min_headway_s: null,
});
const drive = (pass, time_s, extra = {}) => ({
  id: "c1",
  map: "m",
  version: 1,
  pack: "6",
  map_sha: "abc",
  pass,
  time_s,
  ...extra,
});
const run = (driver, date, d, extra = {}) => ({ driver, suite: "challenges", date, drives: [d], failed: [], ...extra });
const data = {
  drivers: {
    rules: { label: "Rules", kind: "rules", model: null },
    jev: { label: "Jev", kind: "jev", model: "jev-1.14.0" },
    "llm:claude-haiku-5-5": { label: "Claude Haiku 5.5", kind: "llm", model: "claude-haiku-5-5" },
    "llm:other": { label: "Other Model", kind: "llm", model: "other-1" },
    "llm:absent": { label: "Absent", kind: "llm", model: "absent-1" },
  },
  rows: [
    run("rules", "2026-12-01", drive(true, 10), { suite_version: "custom" }),
    run("rules", "2026-11-21", drive(true, 60, { comparison_score_inputs: inputs(60) })),
    run("rules", "2026-11-11", drive(true, 61)),
    run("rules", "2026-11-20", drive(true, 62, { flagged_choices: 2 }), { suite: "open", track: "open" }),
    run("jev", "2026-11-11", drive(true, 64.5)),
    run("llm:claude-haiku-5-5", "2026-11-20", drive(false, 80), { failed: [{ id: "c1", failures: ["red light"] }] }),
    run("llm:other", "2026-11-12", drive(true, 70.4)),
    run("llm:absent", "2026-11-12", drive(true, 50, { map_sha: "another" })),
  ],
};
const config = { challenge: "c1", map: "m", version: 1, pack: "6", map_sha: "abc" };
const mine = inputs(58.2);
const you = { pass: true, time_s: 58.2, score: driveScores(mine).score, inputs: mine, reasons: [] };
const model = versusModel(data, config, you, METHOD);

test("Lists read as a sentence, in the headline too", () => {
  assert.equal(listWords(["A"]), "A");
  assert.equal(listWords(["A", "B"]), "A and B");
  assert.equal(listWords(["A", null, "B", "C"]), "A, B and C");
  const theirs = ["A", "B", "C"].map((label) => ({ label, pass: false }));
  assert.equal(
    comparisonHeadline(true, theirs),
    "You passed. 0 of 3 published drivers passed; you passed where A, B and C did not.",
  );
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "103rd",
  ]);
});

test("A published drive is the newest matching one on its track, never a custom run", () => {
  assert.equal(publishedDrive(data, "rules", config).run.date, "2026-11-21");
  assert.equal(publishedDrive(data, "rules", config, "open").drive.flagged_choices, 2);
  assert.equal(publishedDrive(data, "jev", config, "open"), null);
  assert.equal(publishedDrive(data, "llm:absent", config), null);
  assert.equal(publishedDrive(data, "rules", { ...config, map_sha: "" }), null);
  assert.deepEqual(publishedDrive(data, "llm:claude-haiku-5-5", config).failures, ["red light"]);
});

test("A row's note gives the model version and the day it was published", () => {
  assert.equal(runNote(data, "jev", publishedDrive(data, "jev", config)), "jev-1.14.0 · published 2026-11-11");
  assert.equal(runNote(data, "rules", publishedDrive(data, "rules", config)), "published 2026-11-21");
  assert.equal(runNote(data, "jev", null), null);
  assert.deepEqual(
    model.rows.map((row) => row.note),
    ["published 2026-11-21", "jev-1.14.0 · published 2026-11-11", "claude-haiku-5-5 · published 2026-11-20"],
  );
});

test("A difference is put in words", () => {
  assert.equal(deltaWords(-3.2, "time", "Jev"), "3.2 s quicker than Jev");
  assert.equal(deltaWords(1.3, "time", "Jev"), "1.3 s slower than Jev");
  assert.equal(deltaWords(-4, "score", "Rules"), "4.0 points lower than Rules");
  assert.equal(deltaWords(1, "score", "Rules"), "1.0 point higher than Rules");
  assert.equal(deltaWords(0.01, "score", "Rules"), "level with Rules");
  assert.equal(deltaWords(Number.NaN, "time", "Jev"), null);
});

test("You are placed among the clean arrivals on time and among the measured on score", () => {
  assert.deepEqual(standing(50, [60, 40, null], true), { rank: 2, of: 3 });
  assert.deepEqual(standing(50, [50, 40]), { rank: 1, of: 3 });
  assert.equal(standing(null, [60]), null);
  assert.equal(standing(50, [null]), null);
  assert.equal(timeStandingText({ rank: 1, of: 3 }), "Quickest of the 3 clean arrivals");
  assert.equal(timeStandingText({ rank: 2, of: 4 }), "2nd quickest of the 4 clean arrivals");
  assert.equal(scoreStandingText({ rank: 3, of: 4 }), "3rd highest benchmark score of the 4 measured");
  assert.equal(timeStandingText(null), null);
  // (the failed published drive's time is left out; only Rules has a score to compare)
  assert.deepEqual(model.timeStanding, { rank: 1, of: 3 });
  assert.equal(model.scoreStanding.of, 2);
  const failed = versusModel(data, config, { ...you, pass: false, reasons: ["red light", "timeout"] }, METHOD);
  assert.equal(failed.timeStanding, null);
});

test("The published verdicts describe the drive, and a shared failure is named", () => {
  assert.equal(model.difficulty, "Rules and Jev passed this drive; Claude Haiku 5.5 did not.");
  assert.equal(difficultyText([{ pass: true }, { pass: true }]), "Every published driver listed passed this drive.");
  assert.equal(difficultyText([{ pass: false }, { pass: false }]), "No published driver listed passed this drive.");
  assert.equal(difficultyText([{ pass: true }, { pass: null }]), null);
  assert.deepEqual(model.shared, []);
  const failed = versusModel(data, config, { ...you, pass: false, reasons: ["red light", "timeout"] }, METHOD);
  assert.deepEqual(failed.shared, [{ label: "Claude Haiku 5.5", reasons: ["red light"] }]);
  assert.equal(sharedFailureText(failed.shared), "Failed the same way: Claude Haiku 5.5 (red light).");
  assert.equal(sharedFailureText([]), null);
});

test("The open track and the other published drivers are listed", () => {
  assert.deepEqual(model.open, [{ id: "rules", label: "Rules", text: "Rules passed with 2 flagged choices" }]);
  assert.deepEqual(
    model.others.map((o) => o.id),
    ["llm:other"],
  );
  assert.equal(otherDriverText(model.others[0]), "Other Model passed in 70.4 s");
  assert.equal(
    otherDriverText({ label: "X", match: { drive: { pass: false }, failures: ["collision"] } }),
    "X failed (collision)",
  );
});

test("Durations become bars and the score its parts", () => {
  assert.deepEqual(
    model.bars.map((bar) => [bar.label, bar.time_s, bar.pass]),
    [
      ["You", 58.2, true],
      ["Rules", 60, true],
      ["Jev", 64.5, true],
      ["Claude Haiku 5.5", 80, false],
    ],
  );
  assert.equal(model.bars.at(-1).share, 1);
  assert.equal(model.bars[0].share, 58.2 / 80);
  assert.deepEqual(durationBars([{ label: "You", time_s: 10 }]), []);
  const parts = scoreParts(mine);
  assert.deepEqual(Object.keys(parts), ["progress", "pace", "comfort", "margin"]);
  assert.equal(parts.progress, 100);
  assert.equal(scoreParts(null), null);
  assert.deepEqual(model.you.parts, parts);
  assert.equal(model.rows[1].parts, null);
  // (no shared method, no score or parts on either side)
  const plain = versusModel(data, config, you, null);
  assert.equal(plain.rows[0].score, null);
  assert.equal(plain.you.parts, null);
});

test("The comparison is copied as text and exported as CSV", () => {
  const lines = versusText("Door zone", model).split("\n");
  assert.equal(lines[0], "Door zone: your drive beside the published drivers");
  assert.equal(lines[1], `You: pass, 58.2 s, score ${you.score.toFixed(1)}`);
  assert.equal(lines[3], "Jev: pass, 64.5 s");
  assert.equal(lines[4], "Claude Haiku 5.5: fail, 80.0 s (red light)");
  assert.equal(lines[5], "Other Model passed in 70.4 s (also published)");
  assert.equal(lines[6], "Open track: Rules passed with 2 flagged choices");
  assert.equal(lines[7], "Quickest of the 3 clean arrivals.");
  assert.equal(lines.at(-1), model.difficulty);
  const rows = versusCsvRows(data, model);
  assert.equal(VERSUS_CSV_HEADERS.length, 9);
  assert.equal(
    rows.every((row) => row.length === 9),
    true,
  );
  assert.deepEqual(rows[0].slice(0, 4), ["You", "manual", "pass", "58.2"]);
  assert.deepEqual(rows[2], ["Rules", "open", "pass", "62.0", null, "", 2, null, "2026-11-20"]);
  assert.deepEqual(rows[4], [
    "Claude Haiku 5.5",
    "guarded",
    "fail",
    "80.0",
    "",
    "red light",
    null,
    "claude-haiku-5-5",
    "2026-11-20",
  ]);
  assert.deepEqual(rows[5], ["Other Model", "guarded", "pass", "70.4", null, "", null, "other-1", "2026-11-12"]);
  const missing = versusModel({ ...data, rows: data.rows.filter((r) => r.driver !== "jev") }, config, you, METHOD);
  assert.equal(versusCsvRows(data, missing).find((row) => row[0] === "Jev")[2], "no matching published drive");
  assert.match(versusText("Door zone", missing), /Jev: no matching published drive/);
});

test("The comparison's extras are drawn under the table, with working Copy and Export", async () => {
  const node = comparisonExtras(data, model, { title: "Door zone", slug: "c1" });
  assert.equal(
    node.one("comparison-standing").textContent,
    `Quickest of the 3 clean arrivals · ${scoreStandingText(model.scoreStanding)}.`,
  );
  assert.equal(node.one("comparison-difficulty").textContent, model.difficulty);
  assert.equal(node.one("comparison-shared"), null);
  assert.equal(node.one("comparison-open").textContent, "On the open track: Rules passed with 2 flagged choices.");
  assert.equal(node.one("comparison-others").textContent, "Also published: Other Model passed in 70.4 s.");
  const bars = node.every("comparison-bar");
  assert.equal(bars.length, 4);
  assert.equal(bars.filter((bar) => bar.has("failed")).length, 1);
  assert.equal(bars[0].find((n) => n.tag === "i").style.width, "73%");
  assert.equal(node.one("comparison-parts").all((n) => n.tag === "li").length, 2);
  // (no extra table rows or headers: the browser suite counts the table's own)
  assert.equal(node.all((n) => ["table", "tbody", "th", "a"].includes(n.tag)).length, 0);
  await node.button("Copy comparison").listeners.click();
  assert.equal(copied.at(-1), versusText("Door zone", model));
  assert.equal(node.one("comparison-copy-status").textContent, "Comparison copied.");
  const before = blobs.length;
  node.button("Export CSV").listeners.click();
  assert.equal(blobs.length, before + 1);
  const csv = await blobs.at(-1).text();
  assert.match(csv, /^﻿?Driver,Track,Verdict,Duration s,Benchmark score,Failures,Flagged choices,Model,Published\r\n/);
  assert.match(csv, /Rules,open,pass,62\.0,,,2,,2026-11-20/);
  assert.equal(node.one("comparison-copy-status").textContent, "Comparison exported as CSV.");
});
