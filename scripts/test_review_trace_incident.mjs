import { spawnSync } from "node:child_process";
import { linkSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeArtifact } from "./cli_tools.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";
import { reviewTraceIncident } from "./review_trace_incident.mjs";
import assert from "./safe_assert.mjs";

const actor = (id, x, y = 0) => ({ id, x, y, heading: 0, speed: 1 });
const choice = (count, motion, id, headlights) => ({ count, motion, choice: id, headlights });
const step = (speed, decision, traffic = []) => ({ ego: { x: 0, y: 0, heading: 0, speed }, traffic, decision });
const capture = {
  version: 1,
  source: { source_commit: "a".repeat(40), source_dirty: true },
  inputs: { settings: { map: "kitsilano", seed: 1 }, scenario: { id: "s1-1" }, map_sha: "a".repeat(16) },
  runtime: { name: "Node (V8)", version: "v22.23.5" },
  result: { pass: false, arrived: false, time_s: 0.1 },
  steps: [
    step(0, null, [actor("7", 6), actor(7, 2, -1)]),
    step(4, choice(1, "drive", "lane", "low"), [actor(7, 1, -1)]),
    step(3.9, choice(2, "stop", "brake", "low"), [actor("7", 7)]),
    step(2, choice(5, "stop", "brake", "high"), [actor(7, 4)]),
    step(0, null, [actor(7, 1)]),
    step(-0.2, choice(6, "reverse", "back")),
    step(-0.05, choice(4, "reverse", "back")),
  ],
};

const all = reviewTraceIncident(capture);
assert.equal(all.format, "jev-benchmark-trace-incident/1");
assert.equal(all.anchor.tick, 0);
assert.deepEqual(all.result, capture.result);
assert.deepEqual(all.runtime, capture.runtime);
assert.deepEqual(all.source, capture.source);
assert.deepEqual(all.captured, { first_tick: 0, last_tick: 6, samples: 7, tick_hz: 60 });
assert.deepEqual(all.incidents.counts, {
  "decision-change": 2,
  "decision-gap": 2,
  braking: 2,
  stopped: 3,
  "near-traffic": 2,
});
assert.deepEqual(all.decisions, {
  first_tick: 1,
  last_tick: 6,
  unknown_ticks: 2,
  unknown_spans_total: 2,
  unknown_spans: [
    { from_tick: 0, to_tick: 0, ticks: 1 },
    { from_tick: 4, to_tick: 4, ticks: 1 },
  ],
});
const firstChange = all.incidents.shown.find(({ id }) => id === "decision-change:1");
assert.deepEqual(firstChange.fields, ["motion", "choice"]);
assert.equal(firstChange.previous.choice, "lane");
assert.equal(firstChange.current.choice, "brake");
assert.deepEqual(all.incidents.shown.find(({ id }) => id === "decision-change:2").fields, ["headlights"]);
assert.equal(all.incidents.shown.find(({ id }) => id === "decision-gap:1").current_count, 5);
assert.equal(all.incidents.shown.find(({ id }) => id === "decision-gap:2").current_count, 4);

const brakes = reviewTraceIncident(capture, { incident: "braking:1", radius: 2, stride: 3, limit: 1 });
assert.deepEqual(brakes.anchor, { tick: 4, time_s: 0.066667, incident: "braking:1", focus_actor: null });
assert.deepEqual(brakes.incidents.shown[0], {
  from_tick: 2,
  to_tick: 4,
  ticks: 3,
  id: "braking:1",
  kind: "braking",
  anchor_tick: 4,
  extreme: { tick: 4, value: 120 },
});
assert.deepEqual(
  brakes.window.ticks.map(({ tick }) => tick),
  [2, 4, 5, 6],
);
assert.equal(brakes.window.captured_ticks, 5);
assert.equal(brakes.window.omitted_by_stride, 1);
assert.equal(brakes.window.ticks.find(({ tick }) => tick === 2).signed_speed_change_mps, -0.1);
assert.equal(brakes.window.ticks.find(({ tick }) => tick === 5).signed_speed_change_mps, -0.2);

const traffic = reviewTraceIncident(capture, { actor: 7, at: 2, radius: 3 });
assert.equal(traffic.traffic.actor_count, 2);
assert.deepEqual(
  traffic.traffic.actors.map(({ id }) => id),
  [7, "7"],
);
assert.deepEqual(traffic.traffic.selected, {
  id: 7,
  present_ticks: 4,
  absent_ticks: 3,
  first_tick: 0,
  last_tick: 4,
  internal_gaps: 1,
  gaps: [{ from_tick: 2, to_tick: 2, ticks: 1 }],
  spans: [
    { from_tick: 0, to_tick: 1, ticks: 2 },
    { from_tick: 3, to_tick: 4, ticks: 2 },
  ],
});
assert.equal(traffic.window.ticks[2].selected_actor, null);
assert.deepEqual(traffic.window.ticks[2].nearest_traffic, { id: "7", distance_m: 7 });
assert.equal(traffic.window.ticks[2].captured_actors, 1);
assert.equal(traffic.window.ticks[3].selected_actor.radial_closing_mps, null);
assert.equal(traffic.window.ticks[4].selected_actor.radial_closing_mps, 180);
assert.equal(traffic.window.ticks[1].selected_actor.right_m, 1);
assert.equal(traffic.window.ticks[1].selected_actor.forward_m, 1);
assert.equal(traffic.window.ticks[1].selected_actor.distance_m, Number(Math.SQRT2.toFixed(6)));

const near = reviewTraceIncident(capture, { incident: "near-traffic:2", radius: 0 });
assert.equal(near.anchor.tick, 4);
assert.equal(near.anchor.focus_actor, 7);
assert.equal(near.window.ticks[0].selected_actor.distance_m, 1);
const stringTraffic = reviewTraceIncident(capture, { actor: "7", at: 2, radius: 0 });
assert.equal(stringTraffic.traffic.selected.id, "7");
assert.equal(stringTraffic.traffic.selected.present_ticks, 2);
assert.equal(stringTraffic.window.ticks[0].selected_actor.distance_m, 7);

assert.equal(reviewTraceIncident(capture, { braking: 150, near: 0 }).incidents.counts.braking, 0);
assert.equal(reviewTraceIncident(capture, { stopped: 0 }).incidents.counts.stopped, 2);
assert.throws(() => reviewTraceIncident(capture, { at: 7 }), /last captured tick/);
assert.throws(() => reviewTraceIncident(capture, { incident: "near-traffic:20" }), /Unknown incident/);
assert.throws(() => reviewTraceIncident(capture, { actor: "missing" }), /is absent/);
for (const inputs of [
  { ...capture.inputs, settings: { heldout: true } },
  { ...capture.inputs, settings: { seeds: ["101"] } },
  { ...capture.inputs, scenario: { id: "s103-2" } },
])
  assert.throws(() => reviewTraceIncident({ ...capture, inputs, steps: null }), /requires a tuned benchmark/);
const bad = structuredClone(capture);
bad.steps[3].traffic.push({ ...bad.steps[3].traffic[0] });
assert.throws(() => reviewTraceIncident(bad), /duplicate traffic actor 7/);

const script = fileURLToPath(new URL("./review_trace_incident.mjs", import.meta.url));
const cli = (...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], {
    encoding: "utf8",
    timeout: 5000,
  });
const directory = mkdtempSync(join(tmpdir(), "jev-trace-incident-"));
try {
  const input = join(directory, "trace.json.gz");
  const output = join(directory, "review.json.gz");
  const alias = join(directory, "trace-alias.json.gz");
  writeArtifact(input, JSON.stringify(capture), { gzip: true });
  linkSync(input, alias);
  const run = cli("--trace", input, "--actor-number", "7", "--at", "2", "--radius", "3", "--output", output);
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readArtifactJson(output), JSON.parse(JSON.stringify(traffic)));
  const linked = cli("--trace", input, "--output", alias);
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /need different files/);
  assert.match(cli("--trace", input, "--at", "2", "--incident", "stopped:1").stderr, /Choose one/);
  assert.match(cli("--trace", input, "--actor", "7", "--actor-number", "7").stderr, /Choose one/);
  assert.match(cli("--trace", input, "--stride", "0").stderr, /at least 1/);
  assert.match(cli("--trace", input, "--braking", "0").stderr, /positive/);
} finally {
  rmSync(directory, { recursive: true, force: true });
}

console.log(
  "Reviewed absolute tick windows, five incident types, decision and actor gaps, and compressed trace reports.",
);
