// Inspect timed replay evidence without replaying the simulation or reading model answer queues.
import { suiteVersion } from "../static/js/bench/suite-version.js";
import { pathDistances, replayIndex, validatePublishedReplay } from "../static/js/ui/published-replay.js";
import { isMain, parseOptions, wholeNumber } from "./cli_tools.mjs";
import { isId, readArtifactJson } from "./recording_artifacts.mjs";

const FORMAT = "jev-decision-sequence-review/1";
const FRAME_PERIOD_S = 0.1; // browser_replay.mjs samples every six simulation steps at 60 Hz.
const ROUNDING_S = 0.001;
const CHOICE_FIELDS = ["id", "motion"];
const USAGE = `Review the timed choices, speed and events of an exported browser replay.

node --experimental-default-type=module scripts/review_decision_sequence.mjs --replay <file[.gz]>
  --against <file[.gz]>  compare on elapsed time for the same challenge, suite and initial route
  --at <seconds>         inspect a time on the replay clock
  --event <number>       inspect a one-based event number on the first replay instead of --at
  --radius <seconds>     seconds of context either side of the anchor (default 2)
  --limit <number>       most timeline markers and frame gaps shown per replay (default 30)
  --help                 show usage

Output is JSON. Without --at or --event, the anchor is the first observed choice disagreement,
flag, event or choice, in that order. The summary always covers the entire replay.
`;

const round = (value) => Number(value.toFixed(3));
const encodeChoice = ({ t, id, motion, flag }) => ({ t, id: id ?? null, motion, flag: flag ?? null });
const durationOf = ({ frames }) => frames.at(-1).t;
const latest = (items, t) => items[replayIndex(items, t)] ?? null;

function elapsedReplay(replay) {
  const start = replay?.frames?.[0]?.t;
  if (!Number.isFinite(start) || start <= 0) return replay;
  const shift = (items, earliest = -Infinity) =>
    Array.isArray(items)
      ? items.map((item) =>
          Number.isFinite(item?.t) ? { ...item, t: Math.max(earliest, round(item.t - start)) } : item,
        )
      : items;
  return {
    ...replay,
    frames: shift(replay.frames),
    choices: shift(replay.choices, 0),
    events: shift(replay.events, 0),
  };
}

function inspectInput(input) {
  // Signal cues can advance the simulation clock before the capture's first sample.
  const replay = elapsedReplay(input);
  validatePublishedReplay(replay);
  if (!isId(replay.challenge)) throw new Error("The replay needs a challenge ID.");
  const suite = suiteVersion(replay);
  if (typeof suite !== "string" || !/^(legacy|custom|v[1-9]\d*)$/.test(suite))
    throw new Error("The replay declares an unknown suite version label.");
  const duration = durationOf(replay);
  return {
    replay,
    recorded: input,
    duration,
    horizon: Math.max(duration, replay.choices.at(-1)?.t ?? 0, replay.events.at(-1)?.t ?? 0),
    distances: pathDistances(replay.frames),
    source: {
      challenge: replay.challenge,
      suite_version: suite,
      model: replay.model,
      recording: replay.source ?? null,
      result_sha: typeof replay.result_sha === "string" ? replay.result_sha : null,
    },
  };
}

function intervals(timeline, end) {
  const times = [0, ...new Set(timeline.filter((t) => t > 0 && t < end).sort((a, b) => a - b)), end];
  return times.slice(0, -1).map((from, index) => ({ from, to: times[index + 1] }));
}

function motionDwell(choices, duration) {
  const seconds = { drive: 0, stop: 0, reverse: 0, unknown: 0 };
  let stopStart = null;
  let longest = null;
  for (const { from, to } of intervals(
    choices.map(({ t }) => t),
    duration,
  )) {
    const motion = latest(choices, from)?.motion ?? "unknown";
    seconds[motion] += to - from;
    if (motion === "stop") {
      stopStart ??= from;
      const duration = round(to - stopStart);
      if (!longest || duration > longest.duration_s) longest = { from_s: stopStart, to_s: to, duration_s: duration };
    } else stopStart = null;
  }
  return {
    seconds_by_motion: Object.fromEntries(Object.entries(seconds).map(([motion, seconds]) => [motion, round(seconds)])),
    longest_stop: longest,
  };
}

function summarize({ replay, duration, distances, source }, limit) {
  const { choices, events, frames } = replay;
  const flags = new Map();
  const changes = { manoeuvre: 0, motion: 0 };
  for (const [i, choice] of choices.entries()) {
    if (choice.flag != null) flags.set(choice.flag, (flags.get(choice.flag) ?? 0) + 1);
    if (i && (choices[i - 1].id ?? null) !== (choice.id ?? null)) changes.manoeuvre++;
    if (i && choices[i - 1].motion !== choice.motion) changes.motion++;
  }
  const gaps = [];
  let peak = frames[0];
  for (const [i, frame] of frames.entries()) {
    if (Math.abs(frame.ego.speed) > Math.abs(peak.ego.speed)) peak = frame;
    if (i && round(frame.t - frames[i - 1].t) > FRAME_PERIOD_S + ROUNDING_S)
      gaps.push({ from_s: frames[i - 1].t, to_s: frame.t, duration_s: round(frame.t - frames[i - 1].t) });
  }
  return {
    source,
    outcome: { pass: replay.pass, duration_s: duration },
    samples: {
      frames: frames.length,
      choice_markers: choices.length,
      events: events.length,
      frame_gaps: { expected_period_s: FRAME_PERIOD_S, total: gaps.length, shown: gaps.slice(0, limit) },
    },
    choices: {
      changes,
      first: choices[0] ? encodeChoice(choices[0]) : null,
      last: choices.length ? encodeChoice(choices.at(-1)) : null,
      flag_occurrences: Object.fromEntries(flags),
      ...motionDwell(choices, duration),
    },
    movement: {
      distance_m: round(distances.at(-1)),
      peak_absolute_speed_kmh: Math.abs(peak.ego.speed),
      peak_at_s: peak.t,
    },
  };
}

function ensureComparable(left, right) {
  if (left.source.challenge !== right.source.challenge) throw new Error("The replay challenge IDs differ.");
  if (left.source.suite_version !== right.source.suite_version) throw new Error("The replay suite versions differ.");
  if (JSON.stringify(left.replay.route) !== JSON.stringify(right.replay.route))
    throw new Error("The replay initial routes differ.");
}

function compare(left, right) {
  ensureComparable(left, right);
  const end = Math.min(left.duration, right.duration);
  const leftChoices = left.replay.choices;
  const rightChoices = right.replay.choices;
  const times = [...leftChoices, ...rightChoices].map(({ t }) => t);
  const seconds = { same: 0, different: 0, unknown: 0 };
  const fields = { manoeuvre: 0, motion: 0 };
  let first = null;
  for (const { from, to } of intervals(times, end)) {
    const a = latest(leftChoices, from);
    const b = latest(rightChoices, from);
    if (!a || !b) {
      seconds.unknown += to - from;
      continue;
    }
    const changed = CHOICE_FIELDS.filter((field) => (a[field] ?? null) !== (b[field] ?? null));
    seconds[changed.length ? "different" : "same"] += to - from;
    if (changed.includes("id")) fields.manoeuvre += to - from;
    if (changed.includes("motion")) fields.motion += to - from;
    if (changed.length) {
      first ??= {
        at_s: from,
        changed: changed.map((field) => (field === "id" ? "manoeuvre" : field)),
        left: encodeChoice(a),
        right: encodeChoice(b),
      };
    }
  }
  const rounded = (counts) => Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, round(value)]));
  return {
    alignment: "elapsed replay time",
    matched: ["challenge", "suite_version", "initial_route"],
    overlap_s: end,
    seconds_by_agreement: rounded(seconds),
    seconds_different_by_field: rounded(fields),
    first_disagreement: first,
    nonoverlap_s: { left: round(left.duration - end), right: round(right.duration - end) },
    duration_difference_s: round(right.duration - left.duration),
  };
}

function frameAt({ replay, distances, duration }, t) {
  if (t > duration) return null;
  const index = replayIndex(replay.frames, t);
  const { ego, t: frameTime } = replay.frames[index];
  return {
    t: frameTime,
    age_s: round(t - frameTime),
    speed_kmh: ego.speed,
    distance_m: round(distances[index]),
  };
}

function windowAt(input, anchor, radius, limit, eventNumber) {
  const { duration, horizon, replay, recorded } = input;
  const from = Math.max(0, round(anchor - radius));
  const to = Math.min(horizon, round(anchor + radius));
  const choices = replay.choices;
  // Markers from before the first frame share elapsed zero, but retain their recorded order.
  const eventChoice = (index) => replayIndex(recorded.choices, recorded.events[index].t);
  const recordedTime = ({ kind, number }) => (kind === "choice" ? recorded.choices : recorded.events)[number - 1].t;
  const markers = [];
  if (from <= to) {
    for (const [i, choice] of choices.entries())
      if (choice.t >= from && choice.t <= to) markers.push({ kind: "choice", number: i + 1, ...encodeChoice(choice) });
    for (const [i, event] of replay.events.entries()) {
      if (event.t < from || event.t > to) continue;
      const at = eventChoice(i);
      const next = choices[at + 1];
      markers.push({
        kind: "event",
        number: i + 1,
        t: event.t,
        message: event.message,
        latest_choice: at < 0 ? null : encodeChoice(choices[at]),
        next_choice: next ? encodeChoice(next) : null,
      });
    }
  }
  // Keep the nearest markers when the radius is busy, then restore chronological order.
  const requested = (marker) => Number(marker.kind === "event" && marker.number === eventNumber);
  markers.sort(
    (a, b) => requested(b) - requested(a) || round(Math.abs(a.t - anchor)) - round(Math.abs(b.t - anchor)) || a.t - b.t,
  );
  const selected = markers
    .slice(0, limit)
    .sort(
      (a, b) => a.t - b.t || recordedTime(a) - recordedTime(b) || a.kind.localeCompare(b.kind) || a.number - b.number,
    );
  let atAnchor = null;
  if (anchor <= duration)
    atAnchor = eventNumber === undefined ? latest(choices, anchor) : choices[eventChoice(eventNumber - 1)];
  return {
    from_s: from <= to ? from : null,
    to_s: from <= to ? to : null,
    ended_before_anchor: anchor > duration,
    anchor_choice: atAnchor ? encodeChoice(atAnchor) : null,
    anchor_frame: frameAt(input, anchor),
    total_markers: markers.length,
    omitted_markers: markers.length - selected.length,
    markers: selected.map((marker) => ({ ...marker, frame: frameAt(input, marker.t) })),
  };
}

function chooseAnchor(left, right, comparison, at, event) {
  if (event !== undefined) {
    const marker = left.replay.events[event - 1];
    if (!marker) throw new Error(`The first replay has no event ${event}.`);
    return { t: marker.t, reason: "requested_event", event_number: event };
  }
  if (at !== undefined) {
    if (at > Math.max(left.horizon, right?.horizon ?? 0))
      throw new Error("--at is past the end of the replay evidence.");
    return { t: at, reason: "requested_time" };
  }
  if (comparison?.first_disagreement) return { t: comparison.first_disagreement.at_s, reason: "first_disagreement" };
  const sides = right ? [left, right] : [left];
  const stages = [
    ["first_flag", (side) => side.replay.choices.find(({ flag }) => flag != null)],
    ["first_event", (side) => side.replay.events[0]],
    ["first_choice", (side) => side.replay.choices[0]],
  ];
  for (const [reason, find] of stages) {
    const times = sides.map((side) => find(side)?.t ?? Infinity);
    const t = Math.min(...times);
    if (Number.isFinite(t)) return { t, reason };
  }
  return { t: 0, reason: "start" };
}

export function reviewDecisionSequence(raw, against, { at, event, radius = 2, limit = 30 } = {}) {
  const left = inspectInput(raw);
  const right = against === undefined ? null : inspectInput(against);
  const comparison = right && compare(left, right);
  const anchor = chooseAnchor(left, right, comparison, at, event);
  return {
    format: FORMAT,
    anchor,
    left: { ...summarize(left, limit), window: windowAt(left, anchor.t, radius, limit, event) },
    ...(right && {
      comparison,
      right: { ...summarize(right, limit), window: windowAt(right, anchor.t, radius, limit) },
    }),
  };
}

function seconds(name, raw, fallback) {
  if (raw === undefined) return fallback;
  const value = /^\d+(?:\.\d{1,3})?$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(value))
    throw new Error(`--${name} needs nonnegative seconds with at most three decimal places.`);
  return value;
}

function main(argv) {
  const { help, args } = parseOptions(argv, ["replay", "against", "at", "event", "radius", "limit"]);
  if (help) {
    console.log(USAGE);
    return;
  }
  if (!args.replay) throw new Error("--replay is required. Use --help for usage.");
  if (args.at !== undefined && args.event !== undefined) throw new Error("Choose one of --at and --event.");
  const options = {
    at: seconds("at", args.at),
    event: args.event === undefined ? undefined : wholeNumber("event", args.event, 1, { min: 1 }),
    radius: seconds("radius", args.radius, 2),
    limit: wholeNumber("limit", args.limit, 30, { min: 1 }),
  };
  const replay = readArtifactJson(args.replay);
  const against = args.against === undefined ? undefined : readArtifactJson(args.against);
  console.log(JSON.stringify(reviewDecisionSequence(replay, against, options), null, 2));
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
