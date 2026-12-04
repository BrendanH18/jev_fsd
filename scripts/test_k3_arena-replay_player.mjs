// The replay player's readings added in the third-thousand batch (ui/replay-tools.js) and how the
// player (ui/published-replay.js) is wired to them: motion bands, held times, stops, the drive in
// numbers, flag counts, the log search, typed times, the next event, nearby traffic, the scene in
// words, loop windows, exports, the paired time gap and remembered preferences.
// node --experimental-default-type=module scripts/test_k3_arena-replay_player.mjs
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import {
  REPLAY_PREFS_KEY,
  decisionLine,
  driveStats,
  flagCounts,
  flagCountsText,
  heldDurations,
  loopWindow,
  matchChoice,
  motionBands,
  nearbyTraffic,
  nextEvent,
  parseReplayTime,
  pastStop,
  pathCsv,
  readReplayPrefs,
  replayEventsCsv,
  sceneText,
  speedText,
  statsText,
  stopIntervals,
  timeGapAtDistance,
  writeReplayPrefs,
} from "../static/js/ui/replay-tools.js";
import { REPLAY_SPEEDS, pathDistances, validatePublishedReplay } from "../static/js/ui/published-replay.js";

// A car that drives east at 36 km/h for 4 s, stands for 3 s, then drives on for 3 s.
const speedAt = (t) => (t <= 4 ? 36 : t <= 7 ? 0 : 18);
const frames = [];
let x = 0;
for (let i = 0; i <= 20; i++) {
  const t = i * 0.5;
  if (i) x += (speedAt(t) / 3.6) * 0.5;
  frames.push({
    t,
    ego: { x, y: 0, psi: 0, speed: i === 9 ? 0 : speedAt(t) },
    traffic: i < 10 ? { a: { x: x + 12, y: 0, psi: 0 }, b: { x: x + 50, y: 5, psi: 0 } } : {},
    lights: i < 10 ? ["red"] : [],
  });
}
const choices = [
  { t: 0, motion: "drive", id: "keep_lane_target" },
  { t: 2, motion: "drive", id: "nudge_left", flag: "crosses the centre line" },
  { t: 4, motion: "stop", id: null },
  { t: 7, motion: "drive", id: "keep_lane_target", flag: "red light" },
  { t: 9, motion: "drive", id: "nudge_left", flag: "red light" },
];
const events = [
  { t: 4.2, message: "Hard brake" },
  { t: 8, message: "Authored hazard triggered" },
];

test("motion bands merge decisions with the same motion and cover the drive", () => {
  const bands = motionBands(choices, 10);
  assert.deepEqual(
    bands.map((band) => [band.motion, band.from, band.to, band.left, band.width]),
    [
      ["drive", 0, 4, 0, 40],
      ["stop", 4, 7, 40, 30],
      ["drive", 7, 10, 70, 30],
    ],
  );
  assert.deepEqual(motionBands([], 10), []);
  assert.deepEqual(motionBands(choices, 0), []);
  // (a decision logged just past the last frame gets no band)
  assert.equal(motionBands([...choices, { t: 10.02, motion: "stop" }], 10).length, 3);
});

test("each decision's held time runs to the next decision or the end of the drive", () => {
  assert.deepEqual(heldDurations(choices, 10), [2, 2, 3, 2, 1]);
  assert.deepEqual(heldDurations([{ t: 10.02 }], 10), [0]);
});

test("stops are the stretches the car stood for at least a second", () => {
  assert.deepEqual(stopIntervals(frames), [{ from: 4.5, to: 7, seconds: 2.5 }]);
  assert.deepEqual(stopIntervals(frames, 3), []);
  // (playback that skips the stops goes on from the end of the one it is in)
  const stops = stopIntervals(frames);
  assert.deepEqual(
    [4.4, 4.5, 6, 7, 9].map((t) => pastStop(stops, t)),
    [4.4, 7, 7, 7, 9],
  );
  const ending = frames.slice(0, 15);
  assert.deepEqual(stopIntervals(ending), [{ from: 4.5, to: 7, seconds: 2.5 }]);
});

test("the drive in numbers: distance, speeds, standing time and the hardest braking", () => {
  const stats = driveStats(frames);
  assert.equal(Math.round(stats.distance_m), 55);
  assert.equal(stats.duration_s, 10);
  assert.equal(Number(stats.mean_kmh.toFixed(1)), 19.8);
  assert.deepEqual(stats.top, { kmh: 36, t: 0.5 });
  assert.deepEqual([stats.stops, stats.stopped_s], [1, 2.5]);
  assert.deepEqual(stats.brake, { kmh_per_s: 72, t: 4.5 });
  assert.equal(
    statsText(stats),
    "55 m in 10.0 s · mean 20 km/h (26 km/h while moving) · top 36 km/h at 0.5 s · stood still 1 time, 2.5 s in all",
  );
  assert.match(statsText(stats, "mph"), /top 22 mph at 0\.5 s/);
  assert.match(statsText(driveStats(frames.slice(0, 8))), /never stood still for a second$/);
  assert.equal(speedText(-36, "mph"), "22 mph");
});

test("flag reasons are counted, most frequent first", () => {
  assert.deepEqual(flagCounts(choices), [
    ["red light", 2],
    ["crosses the centre line", 1],
  ]);
  assert.equal(flagCountsText(flagCounts(choices)), "red light ×2 · crosses the centre line");
  assert.equal(flagCountsText(flagCounts([])), "");
});

test("the log search matches every word against manoeuvre, motion and flag", () => {
  const hits = (query) =>
    choices.map((choice, index) => (matchChoice(choice, query) ? index : null)).filter((i) => i !== null);
  assert.deepEqual(hits(""), [0, 1, 2, 3, 4]);
  assert.deepEqual(hits("nudge"), [1, 4]);
  assert.deepEqual(hits("NUDGE_LEFT red"), [4]);
  assert.deepEqual(hits("stop"), [2]);
  assert.deepEqual(hits("keep lane light"), [3]);
  assert.deepEqual(hits("zebra"), []);
});

test("a typed time is seconds, minutes and seconds or a share of the drive", () => {
  assert.equal(parseReplayTime("83.5", 120), 83.5);
  assert.equal(parseReplayTime(" 12 s ", 120), 12);
  assert.equal(parseReplayTime("1:23.5", 120), 83.5);
  assert.equal(parseReplayTime("0:07", 120), 7);
  assert.equal(parseReplayTime("50%", 120), 60);
  assert.equal(parseReplayTime("500", 120), 120);
  for (const bad of ["", "abc", "1:75", "-4", "120%", "1:2:3", null]) assert.equal(parseReplayTime(bad, 120), null);
});

test("the next event and the traffic near the car are read at the cursor", () => {
  assert.deepEqual(nextEvent(events, 0), { in_s: 4.2, t: 4.2, message: "Hard brake" });
  assert.equal(nextEvent(events, 4.2).message, "Authored hazard triggered");
  assert.equal(nextEvent(events, 8), null);
  assert.deepEqual(nearbyTraffic(frames[2]), { total: 2, within: 1, nearest_m: 12 });
  assert.deepEqual(nearbyTraffic(frames[2], 60), { total: 2, within: 2, nearest_m: 12 });
  assert.deepEqual(nearbyTraffic(frames[12]), { total: 0, within: 0, nearest_m: null });
});

test("a frame is described in words for a reader who cannot see the map", () => {
  assert.equal(
    sceneText(frames[2]),
    "At 1.0 s the car is moving at 36 km/h; 1 vehicle within 30 m, the nearest 12 m away; approach light red.",
  );
  assert.equal(sceneText(frames[12]), "At 6.0 s the car is standing still; no other vehicle recorded.");
  assert.match(
    sceneText(frames[2], { unit: "mph", radius: 5 }),
    /22 mph; no vehicle within 5 m, the nearest 12 m away/,
  );
});

test("a loop window stays inside the drive and needs half a second", () => {
  assert.deepEqual(loopWindow(5, 10), { from: 2, to: 8 });
  assert.deepEqual(loopWindow(1, 10), { from: 0, to: 4 });
  assert.deepEqual(loopWindow(9.5, 10, 1, 1), { from: 8.5, to: 10 });
  assert.equal(loopWindow(0, 0.3), null);
  assert.equal(loopWindow(5, 0), null);
});

test("the path, the events and one decision export as rows and a line", () => {
  const path = pathCsv(frames);
  assert.equal(path.headers.length, 7);
  assert.equal(path.rows.length, frames.length);
  assert.deepEqual(path.rows[0], [0, 0, 0, 0, 36, 0, 2]);
  assert.deepEqual(path.rows[2], [1, 10, 0, 0, 36, 10, 2]);
  assert.equal(path.rows.at(-1)[5], 55);
  assert.deepEqual(replayEventsCsv(events, (m) => (m === "Hard brake" ? m : "Hazard begins")).rows, [
    [4.2, "Hard brake"],
    [8, "Hazard begins"],
  ]);
  const replay = { challenge: "flagger", model: "jev-latest", choices };
  assert.equal(
    decisionLine(replay, 1, 2),
    "flagger · jev-latest · decision 2 of 5 at 2.0 s: nudge_left (drive), held 2.0 s, flagged: crosses the centre line",
  );
  assert.equal(decisionLine(replay, 2), "flagger · jev-latest · decision 3 of 5 at 4.0 s: no manoeuvre (stop)");
  assert.equal(decisionLine(replay, 9), "");
});

test("in a pair, the time gap is how much earlier one car reached where the other is", () => {
  const steady = Array.from({ length: 21 }, (_, i) => ({ t: i * 0.5, ego: { x: i * 2.5, y: 0, psi: 0, speed: 18 } }));
  const left = { frames, driven: pathDistances(frames) },
    right = { frames: steady, driven: pathDistances(steady) };
  assert.equal(timeGapAtDistance(left, right, 0), null);
  // (at 4 s the steady car has driven 20 m, which the first car passed at 2 s)
  assert.equal(Number(timeGapAtDistance(left, right, 4).toFixed(2)), 2);
  // (at 10 s the first car has 55 m; the steady car has 50 m, which the first passed at 9 s)
  assert.equal(Number(timeGapAtDistance(left, right, 10).toFixed(2)), 1);
  assert.equal(Number(timeGapAtDistance(right, left, 4).toFixed(2)), -2);
});

test("player preferences are remembered and a damaged store falls back to the defaults", () => {
  const values = new Map();
  const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  assert.deepEqual(readReplayPrefs(REPLAY_SPEEDS, storage), { unit: "km/h", speed: null });
  assert.equal(writeReplayPrefs({ unit: "mph", speed: 2 }, storage), true);
  assert.deepEqual(readReplayPrefs(REPLAY_SPEEDS, storage), { unit: "mph", speed: 2 });
  values.set(REPLAY_PREFS_KEY, JSON.stringify({ unit: "knots", speed: 7 }));
  assert.deepEqual(readReplayPrefs(REPLAY_SPEEDS, storage), { unit: "km/h", speed: null });
  values.set(REPLAY_PREFS_KEY, "{broken");
  assert.deepEqual(readReplayPrefs(REPLAY_SPEEDS, storage), { unit: "km/h", speed: null });
  assert.equal(
    writeReplayPrefs(
      {},
      {
        setItem() {
          throw new Error("full");
        },
      },
    ),
    false,
  );
});

test("every published replay reads cleanly through the new tools", () => {
  const directory = new URL("../static/replays/", import.meta.url);
  const files = readdirSync(directory).filter((name) => name.endsWith(".json"));
  assert.equal(files.length > 0, true);
  for (const name of files) {
    const replay = validatePublishedReplay(JSON.parse(readFileSync(new URL(name, directory), "utf8")));
    const duration = replay.frames.at(-1).t;
    const stats = driveStats(replay.frames);
    assert.equal(stats.distance_m > 10 && stats.top.kmh > 5 && stats.top.t <= duration, true, name);
    const bands = motionBands(replay.choices, duration);
    const covered = bands.reduce((sum, band) => sum + band.width, 0);
    assert.equal(covered <= 100.0001 && (replay.choices.length === 0 || covered > 50), true, name);
    assert.equal(
      heldDurations(replay.choices, duration).every((held) => held >= 0),
      true,
      name,
    );
    assert.equal(
      stopIntervals(replay.frames).every((stop) => stop.to <= duration && stop.seconds >= 1),
      true,
      name,
    );
    assert.equal(pathCsv(replay.frames).rows.length, replay.frames.length);
    assert.match(sceneText(replay.frames[0]), /^At 0\.0 s the car is /);
    assert.equal(
      flagCounts(replay.choices).reduce((sum, [, n]) => sum + n, 0),
      replay.choices.filter((choice) => choice.flag).length,
    );
  }
});

test("the player draws each tool and binds its keys", () => {
  const player = readFileSync(new URL("../static/js/ui/published-replay.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../static/css/results.css", import.meta.url), "utf8");
  for (const text of [
    "published-replay-motion",
    "published-replay-stats",
    "published-replay-flags",
    "published-replay-stops",
    "published-replay-context",
    "published-comparison-gap",
    "log-held",
    '"Go to time"',
    '"Loop around here"',
    '"Describe this moment"',
    '"Copy decision"',
    '"Download path CSV"',
    '"Download events CSV"',
    '"Go to top speed"',
    '"Go to hardest braking"',
    '"aria-label": "Speed unit"',
    '"aria-label": "Search the decision log"',
    'stepButtons("frame", frames, stepFrame)',
    'ev.key === "e"',
    'ev.key === "f"',
    'ev.key === "l"',
    'ev.key === "g"',
    'ev.key === "<"',
  ])
    assert.equal(player.includes(text), true, text);
  for (const rule of [".published-replay-motion", ".log-held", ".published-replay-goto"])
    assert.equal(css.includes(rule), true, rule);
});
