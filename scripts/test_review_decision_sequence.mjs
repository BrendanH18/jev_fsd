import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { validatePublishedReplay } from "../static/js/ui/published-replay.js";
import { captureBrowserReplay } from "./browser_replay.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { reviewDecisionSequence } from "./review_decision_sequence.mjs";
import assert from "./safe_assert.mjs";

const replayPath = (id) => fileURLToPath(new URL(`../static/replays/${id}.json`, import.meta.url));
const jevPath = replayPath("jev-flagger");
const haikuPath = replayPath("claude-haiku-flagger");
const jev = readArtifactJson(jevPath);
const haiku = readArtifactJson(haikuPath);
const flagger = reviewDecisionSequence(jev, haiku);
assert.equal(flagger.format, "jev-decision-sequence-review/1");
assert.deepEqual(flagger.anchor, { t: 6.917, reason: "first_disagreement" });
assert.equal(flagger.comparison.first_disagreement.left.id, "keep_lane_stop");
assert.equal(flagger.comparison.first_disagreement.right.id, "stop_for_flagger");
assert.deepEqual(flagger.comparison.first_disagreement.changed, ["manoeuvre"]);
assert.equal(flagger.comparison.overlap_s, 56.15);
assert.equal(flagger.comparison.seconds_by_agreement.unknown, 0.017);
assert.deepEqual(flagger.comparison.nonoverlap_s, { left: 0, right: 123.85 });
assert.equal(flagger.comparison.duration_difference_s, 123.85);
assert.deepEqual(flagger.left.outcome, { pass: true, duration_s: 56.15 });
assert.deepEqual(flagger.right.outcome, { pass: false, duration_s: 180 });
assert.equal(flagger.left.source.result_sha, "037cff94081ae1bc");
assert.equal(flagger.right.source.result_sha, "a4599358446f908f");
assert.deepEqual(flagger.left.choices.flag_occurrences, {});
assert.deepEqual(flagger.right.choices.flag_occurrences, { runs_flagger_stop: 8 });
assert.equal(flagger.right.choices.longest_stop.to_s, 180);
assert.equal(flagger.left.window.anchor_frame.t, 6.9);
assert.equal(flagger.left.window.anchor_frame.age_s, 0.017);

const late = reviewDecisionSequence(jev, haiku, { at: 180 });
assert.equal(late.left.window.ended_before_anchor, true);
assert.equal(late.left.window.anchor_frame, null);
assert.equal(late.left.window.anchor_choice, null);
assert.equal(late.left.window.from_s, null);
assert.equal(late.right.window.ended_before_anchor, false);
assert.equal(late.right.window.anchor_frame.t, 180);
assert.equal(late.right.window.anchor_frame.speed_kmh, 0);
assert.equal(late.right.window.markers[0].message, "Time limit reached before arrival");
assert.equal(late.right.window.markers[0].latest_choice.id, "hold");
assert.equal(late.right.window.markers[0].next_choice, null);

const captures = [
  jev,
  haiku,
  readArtifactJson(replayPath("jev-right-on-red")),
  readArtifactJson(replayPath("jev-unprotected-left")),
];
const coverage = { frames: 0, choice_markers: 0, events: 0 };
for (const replay of captures) {
  const report = reviewDecisionSequence(replay).left;
  assert.equal(report.samples.frame_gaps.total, 0, replay.challenge);
  assert.equal(report.source.recording, replay.source);
  assert.equal(report.source.suite_version, replay.suite_version);
  assert.equal(report.choices.seconds_by_motion.unknown, 0.017);
  assert.ok(report.movement.distance_m > 0);
  assert.ok(report.movement.peak_absolute_speed_kmh > 0);
  assert.ok(
    Math.abs(Object.values(report.choices.seconds_by_motion).reduce((a, b) => a + b, 0) - report.outcome.duration_s) <
      1e-9,
  );
  for (const key of Object.keys(coverage)) coverage[key] += report.samples[key];
}
assert.deepEqual(coverage, { frames: 3312, choice_markers: 115, events: 23 });

const synthetic = {
  ...jev,
  choices: [
    { t: 0.05, id: "slow", motion: "drive" },
    { t: 0.2, id: "hold", motion: "stop", flag: "flag" },
    { t: 0.2, motion: "stop" },
    { t: 0.4, id: "reverse", motion: "reverse" },
  ],
  frames: jev.frames.slice(0, 6).filter(({ t }) => t !== 0.3),
  events: [
    { t: 0.02, message: "Starts before a choice" },
    { t: 0.2, message: "First event at the stop" },
    { t: 0.2, message: "Second event at the stop" },
    { t: 0.53, message: "Rounded after final frame" },
  ],
};
const single = reviewDecisionSequence(synthetic);
assert.deepEqual(single.anchor, { t: 0.2, reason: "first_flag" });
assert.deepEqual(single.left.samples.frame_gaps.shown, [{ from_s: 0.2, to_s: 0.4, duration_s: 0.2 }]);
assert.deepEqual(single.left.choices.seconds_by_motion, { drive: 0.15, stop: 0.2, reverse: 0.1, unknown: 0.05 });
assert.deepEqual(single.left.choices.longest_stop, { from_s: 0.2, to_s: 0.4, duration_s: 0.2 });
assert.deepEqual(single.left.choices.changes, { manoeuvre: 3, motion: 2 });
assert.deepEqual(single.left.choices.flag_occurrences, { flag: 1 });
assert.equal(single.left.window.anchor_choice.id, null);
const selected = reviewDecisionSequence(synthetic, undefined, { event: 3, radius: 0, limit: 1 });
assert.deepEqual(selected.anchor, { t: 0.2, reason: "requested_event", event_number: 3 });
assert.equal(selected.left.window.total_markers, 4);
assert.equal(selected.left.window.omitted_markers, 3);
assert.equal(selected.left.window.markers[0].message, "Second event at the stop");
assert.equal(selected.left.window.markers[0].latest_choice.id, null);
assert.equal(selected.left.window.markers[0].next_choice.id, "reverse");
const sameTime = reviewDecisionSequence(synthetic, undefined, { event: 3, radius: 0 });
assert.deepEqual(
  sameTime.left.window.markers.map(({ kind, number }) => [kind, number]),
  [
    ["choice", 2],
    ["choice", 3],
    ["event", 2],
    ["event", 3],
  ],
);
const early = reviewDecisionSequence(synthetic, undefined, { event: 1, radius: 0 });
assert.equal(early.left.window.anchor_choice, null);
assert.equal(early.left.window.markers[0].latest_choice, null);
assert.equal(early.left.window.markers[0].next_choice.id, "slow");
const roundedEnd = reviewDecisionSequence(synthetic, undefined, { event: 4, radius: 0 });
assert.equal(roundedEnd.left.window.markers[0].t, 0.53);
assert.equal(roundedEnd.left.window.markers[0].frame, null);
const inGap = reviewDecisionSequence(synthetic, undefined, { at: 0.35 });
assert.equal(inGap.left.window.anchor_frame.t, 0.2);
assert.equal(inGap.left.window.anchor_frame.age_s, 0.15);

const shift = (items) => items.map((item) => ({ ...item, t: Number((item.t + 23).toFixed(3)) }));
const offset = {
  ...synthetic,
  frames: shift(synthetic.frames),
  choices: shift(synthetic.choices),
  events: shift(synthetic.events),
};
assert.deepEqual(reviewDecisionSequence(offset), single);
assert.deepEqual(reviewDecisionSequence(offset, undefined, { event: 4, radius: 0 }), roundedEnd);
assert.equal(reviewDecisionSequence(offset, synthetic).comparison.first_disagreement, null);
assert.equal(offset.frames[0].t, 23);
const earlyMarkers = {
  ...offset,
  choices: [{ ...offset.choices[0], t: 22.99 }, ...offset.choices.slice(1)],
  events: [{ ...offset.events[0], t: 22.98 }, { ...offset.events[1], t: 22.995 }, ...offset.events.slice(2)],
};
const earlyOffset = reviewDecisionSequence(earlyMarkers, undefined, { event: 1 }).left;
assert.equal(earlyOffset.window.markers[0].kind, "event");
const firstEvent = earlyOffset.window.markers.find(({ kind, number }) => kind === "event" && number === 1);
assert.equal(firstEvent.t, 0);
assert.equal(firstEvent.latest_choice, null);
assert.equal(firstEvent.next_choice.id, "slow");
assert.equal(firstEvent.next_choice.t, 0);
assert.equal(earlyOffset.window.anchor_choice, null);
const secondEvent = earlyOffset.window.markers.find(({ kind, number }) => kind === "event" && number === 2);
assert.equal(secondEvent.latest_choice.id, "slow");

const capture = captureBrowserReplay();
const captureRoute = {
  pts: [
    [0, 0],
    [20, 0],
  ],
  turns: [],
};
const world = {
  t: 23.123,
  tick: 1387,
  route: captureRoute,
  ego: { center: [0, 0], psi: 0, v: 0 },
  map: { edges: new Map(), pack: {} },
};
const captureContext = {
  world,
  scenario: { start: { edge: "edge" }, route: captureRoute },
  fleet: { vehicles: [] },
  autopilot: { lastDecision: null },
};
capture.onStep(captureContext);
world.t += 0.017;
world.tick = 1388;
captureContext.autopilot.lastDecision = { candidates: [], motion: "drive", chosenId: "keep_lane" };
capture.onStep(captureContext);
world.t = 23.223;
world.tick = 1392;
capture.onStep(captureContext);
const exported = capture.finish(
  { id: "left-on-red" },
  fileURLToPath(new URL("../data/recordings/stub-llm-kitsilano-s1.json", import.meta.url)),
  { header: { model: "fixture" }, results: { "left-on-red": { result_sha: "0123456789abcdef" } } },
  { pass: true, events: [{ at_s: 23.223, message: "Finished" }] },
);
validatePublishedReplay(exported);
assert.deepEqual(
  exported.frames.map(({ t }) => t),
  [0, 0.1],
);
assert.equal(exported.choices[0].t, 0.017);
assert.equal(exported.events[0].t, 0.1);
assert.equal(world.t, 23.223);

const noChoices = reviewDecisionSequence(synthetic, { ...synthetic, choices: [], events: [] });
assert.equal(noChoices.comparison.first_disagreement, null);
assert.deepEqual(noChoices.comparison.seconds_by_agreement, { same: 0, different: 0, unknown: 0.5 });
assert.deepEqual(noChoices.right.choices.seconds_by_motion, { drive: 0, stop: 0, reverse: 0, unknown: 0.5 });

const compareMotion = reviewDecisionSequence(synthetic, {
  ...synthetic,
  choices: synthetic.choices.map((choice) => ({ ...choice, motion: "drive", flag: undefined })),
});
assert.deepEqual(compareMotion.comparison.first_disagreement.changed, ["motion"]);
assert.deepEqual(compareMotion.comparison.seconds_by_agreement, { same: 0.15, different: 0.3, unknown: 0.05 });
assert.deepEqual(compareMotion.comparison.seconds_different_by_field, { manoeuvre: 0, motion: 0.3 });
const compareFlag = reviewDecisionSequence(synthetic, {
  ...synthetic,
  choices: synthetic.choices.map((choice) => ({ ...choice, flag: undefined })),
});
assert.equal(compareFlag.comparison.first_disagreement, null);
assert.deepEqual(compareFlag.comparison.seconds_by_agreement, { same: 0.45, different: 0, unknown: 0.05 });

assert.throws(() => reviewDecisionSequence({ format: "jev-model-recording/1" }), /invalid \(format\)/);
assert.throws(() => reviewDecisionSequence({ ...jev, choices: [...jev.choices].reverse() }), /decision times/);
assert.throws(() => reviewDecisionSequence(jev, { ...haiku, challenge: "another" }), /challenge IDs differ/);
assert.throws(() => reviewDecisionSequence(jev, { ...haiku, suite_version: "v2" }), /suite versions differ/);
assert.throws(
  () =>
    reviewDecisionSequence(jev, {
      ...haiku,
      route: [
        [0, 0],
        [1, 1],
      ],
    }),
  /initial routes differ/,
);
assert.throws(() => reviewDecisionSequence(jev, { ...haiku, suite_version: 2 }), /unknown suite version label/);
assert.throws(() => reviewDecisionSequence(jev, haiku, { at: 181 }), /past the end/);
assert.throws(() => reviewDecisionSequence(jev, haiku, { event: 7 }), /no event 7/);

const script = fileURLToPath(new URL("./review_decision_sequence.mjs", import.meta.url));
const cli = (...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
const result = cli("--replay", jevPath, "--against", haikuPath);
assert.equal(result.status, 0, result.stderr);
assert.deepEqual(JSON.parse(result.stdout), flagger);
assert.equal(cli("--help").status, 0);
assert.match(cli("--replay", jevPath, "--at", "7", "--event", "1").stderr, /Choose one/);
assert.match(cli("--replay", jevPath, "--at", "0.0001").stderr, /three decimal places/);
assert.match(cli("--replay", jevPath, "--limit", "0").stderr, /at least 1/);
const directory = mkdtempSync(join(tmpdir(), "jev-decision-review-"));
try {
  const compressed = join(directory, "replay.json.gz");
  writeFileSync(compressed, gzipSync(JSON.stringify(synthetic)));
  const event = cli("--replay", compressed, "--event", "3", "--limit", "1", "--radius", "0");
  assert.equal(event.status, 0, event.stderr);
  assert.deepEqual(JSON.parse(event.stdout), selected);
} finally {
  rmSync(directory, { recursive: true, force: true });
}

console.log(
  `Reviewed 4 timed replays and 1 pair with ${coverage.frames} frames, ${coverage.choice_markers} choice markers and ${coverage.events} events.`,
);
