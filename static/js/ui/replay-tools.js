// Readings of a published browser replay (ui/published-replay.js) beyond its cursor: what the
// decisions held along the drive, a summary of the drive, the stops, the flags, the vehicles near
// the car, a time someone typed, a loop window, and exports. Pure functions of the replay's frames,
// choices and events; the player draws them. Speeds in a replay are km/h, distances metres.

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

// What motion was in force along the drive, as bands for a strip under the time slider: one band
// per run of decisions with the same motion, with its share of the drive.
export function motionBands(choices, duration) {
  if (!(duration > 0) || !choices.length) return [];
  const bands = [];
  for (const [index, choice] of choices.entries()) {
    const from = clamp(choice.t, 0, duration),
      to = clamp(choices[index + 1]?.t ?? duration, 0, duration);
    const last = bands.at(-1);
    if (last && last.motion === choice.motion) last.to = to;
    else bands.push({ motion: choice.motion, from, to });
  }
  return bands
    .filter((band) => band.to > band.from)
    .map((band) => ({
      ...band,
      left: (band.from / duration) * 100,
      width: ((band.to - band.from) / duration) * 100,
    }));
}

// How long each decision stayed in force: until the next decision, or the end of the drive.
export function heldDurations(choices, duration) {
  return choices.map((choice, index) => Math.max(0, (choices[index + 1]?.t ?? Math.max(duration, choice.t)) - choice.t));
}

// The stretches the car stood still (under 0.5 km/h) for at least `minimum` seconds.
export function stopIntervals(frames, minimum = 1) {
  const stops = [];
  let from = null;
  for (const [index, frame] of frames.entries()) {
    const still = Math.abs(frame.ego.speed) < 0.5;
    if (still && from === null) from = frame.t;
    if (from !== null && (!still || index === frames.length - 1)) {
      const to = still ? frame.t : frames[index - 1].t;
      if (to - from >= minimum) stops.push({ from, to, seconds: to - from });
      from = null;
    }
  }
  return stops;
}

// The drive in numbers: distance, mean and top speed, time standing, and the hardest braking
// between two frames (km/h lost per second), each with the time it happened.
export function driveStats(frames) {
  const duration = frames.at(-1).t;
  let distance = 0,
    top = { kmh: 0, t: 0 },
    brake = { kmh_per_s: 0, t: 0 },
    moving = 0;
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1],
      b = frames[i],
      dt = b.t - a.t;
    distance += Math.hypot(b.ego.x - a.ego.x, b.ego.y - a.ego.y);
    if (Math.abs(b.ego.speed) > top.kmh) top = { kmh: Math.abs(b.ego.speed), t: b.t };
    if (Math.abs(a.ego.speed) >= 0.5 || Math.abs(b.ego.speed) >= 0.5) moving += dt;
    const lost = dt > 0 ? (Math.abs(a.ego.speed) - Math.abs(b.ego.speed)) / dt : 0;
    if (lost > brake.kmh_per_s) brake = { kmh_per_s: lost, t: b.t };
  }
  const stops = stopIntervals(frames);
  return {
    duration_s: duration,
    distance_m: distance,
    mean_kmh: duration > 0 ? (distance / duration) * 3.6 : 0,
    moving_kmh: moving > 0 ? (distance / moving) * 3.6 : 0,
    top,
    brake,
    stops: stops.length,
    stopped_s: stops.reduce((sum, stop) => sum + stop.seconds, 0),
  };
}

// km/h, or mph for a reader who prefers it. The replay data stays in km/h.
export const REPLAY_UNITS = ["km/h", "mph"];
export const speedIn = (kmh, unit) => (unit === "mph" ? kmh * 0.621371 : kmh);
export const speedText = (kmh, unit = "km/h") => `${Math.round(speedIn(Math.abs(kmh), unit))} ${unit}`;

export function statsText(stats, unit = "km/h") {
  return [
    `${Math.round(stats.distance_m)} m in ${stats.duration_s.toFixed(1)} s`,
    `mean ${speedText(stats.mean_kmh, unit)} (${speedText(stats.moving_kmh, unit)} while moving)`,
    `top ${speedText(stats.top.kmh, unit)} at ${stats.top.t.toFixed(1)} s`,
    stats.stops
      ? `stood still ${stats.stops} time${stats.stops === 1 ? "" : "s"}, ${stats.stopped_s.toFixed(1)} s in all`
      : "never stood still for a second",
  ].join(" · ");
}

// What the flagged choices were flagged for, most frequent first.
export function flagCounts(choices) {
  const counts = new Map();
  for (const choice of choices) if (choice.flag) counts.set(choice.flag, (counts.get(choice.flag) ?? 0) + 1);
  return [...counts].sort(([a, m], [b, n]) => n - m || a.localeCompare(b));
}
export const flagCountsText = (counts) => counts.map(([flag, n]) => (n > 1 ? `${flag} ×${n}` : flag)).join(" · ");

// Whether a logged decision has every word of a search: its manoeuvre, motion or flag reason.
export function matchChoice(choice, query) {
  const terms = String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!terms.length) return true;
  const text = [choice.id, choice.motion, choice.flag].filter(Boolean).join(" ").replaceAll("_", " ").toLowerCase();
  return terms.every((term) => text.includes(term.replaceAll("_", " ")));
}

// A time someone typed: seconds ("83.5"), minutes and seconds ("1:23.5") or a share of the drive
// ("50%"). Null when it is none of these; a time past the end is the end.
export function parseReplayTime(text, duration) {
  const value = String(text ?? "").trim();
  let seconds = null;
  let match = /^(\d+(?:\.\d+)?)\s*s?$/.exec(value);
  if (match) seconds = Number(match[1]);
  else if ((match = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(value))) seconds = Number(match[1]) * 60 + Number(match[2]);
  else if ((match = /^(\d+(?:\.\d+)?)\s*%$/.exec(value)) && Number(match[1]) <= 100)
    seconds = (duration * Number(match[1])) / 100;
  return seconds === null || !Number.isFinite(seconds) ? null : clamp(seconds, 0, duration);
}

// The next recorded event after the cursor and how far off it is; null after the last.
export function nextEvent(events, time) {
  const event = events.find((item) => item.t > time);
  return event ? { in_s: event.t - time, t: event.t, message: event.message } : null;
}

// The vehicles around the car in one frame: how many within `radius` metres of it (centre to
// centre) and the distance to the nearest.
export function nearbyTraffic(frame, radius = 30) {
  let nearest = Infinity,
    within = 0;
  for (const other of Object.values(frame.traffic)) {
    const distance = Math.hypot(other.x - frame.ego.x, other.y - frame.ego.y);
    if (distance < nearest) nearest = distance;
    if (distance <= radius) within++;
  }
  return { total: Object.keys(frame.traffic).length, within, nearest_m: Number.isFinite(nearest) ? nearest : null };
}

// One frame in words, for a reader who cannot see the map.
export function sceneText(frame, { unit = "km/h", radius = 30 } = {}) {
  const near = nearbyTraffic(frame, radius);
  const speed = Math.abs(frame.ego.speed) < 0.5 ? "standing still" : `moving at ${speedText(frame.ego.speed, unit)}`;
  const traffic =
    near.nearest_m === null
      ? "no other vehicle recorded"
      : near.within
        ? `${near.within} vehicle${near.within === 1 ? "" : "s"} within ${radius} m, the nearest ${Math.round(near.nearest_m)} m away`
        : `no vehicle within ${radius} m, the nearest ${Math.round(near.nearest_m)} m away`;
  const lights = frame.lights.length ? `; approach light ${frame.lights[0]}` : "";
  return `At ${frame.t.toFixed(1)} s the car is ${speed}; ${traffic}${lights}.`;
}

// A window to loop around a moment: `before` seconds ahead of it to `after` seconds past it, kept
// inside the drive. Null when the drive is too short to loop.
export function loopWindow(time, duration, before = 3, after = 3) {
  if (!(duration > 0)) return null;
  const from = clamp(time - before, 0, duration),
    to = clamp(time + after, 0, duration);
  return to - from >= 0.5 ? { from, to } : null;
}
// The playback time inside a loop window: past its end wraps to its start.
export function wrapInWindow(time, window) {
  if (!window) return time;
  const length = window.to - window.from;
  if (time < window.from) return window.from;
  return time < window.to ? time : window.from + ((time - window.from) % length);
}

// The path as spreadsheet rows: one per frame, with the distance driven so far.
export function pathCsv(frames) {
  let distance = 0;
  return {
    headers: ["Time (s)", "X (m)", "Y (m)", "Heading (rad)", "Speed (km/h)", "Driven (m)", "Vehicles"],
    rows: frames.map((frame, index) => {
      if (index) distance += Math.hypot(frame.ego.x - frames[index - 1].ego.x, frame.ego.y - frames[index - 1].ego.y);
      return [
        frame.t,
        frame.ego.x,
        frame.ego.y,
        frame.ego.psi,
        frame.ego.speed,
        Number(distance.toFixed(2)),
        Object.keys(frame.traffic).length,
      ];
    }),
  };
}
export function replayEventsCsv(events, label = (message) => message) {
  return { headers: ["Time (s)", "Event"], rows: events.map((event) => [event.t, label(event.message)]) };
}

// One logged decision as a line of text, for pasting into an issue.
export function decisionLine(replay, index, held) {
  const choice = replay.choices[index];
  if (!choice) return "";
  return `${replay.challenge} · ${replay.model} · decision ${index + 1} of ${replay.choices.length} at ${choice.t.toFixed(1)} s: ${choice.id || "no manoeuvre"} (${choice.motion})${Number.isFinite(held) ? `, held ${held.toFixed(1)} s` : ""}${choice.flag ? `, flagged: ${choice.flag}` : ""}`;
}

// In a paired review: how many seconds apart the two cars reached the distance the one behind has
// driven. Positive when the left car was there first. Null before either has moved.
export function timeGapAtDistance(left, right, time) {
  const reach = (drive, metres) => {
    const at = drive.driven.findIndex((value) => value >= metres);
    if (at <= 0) return at === 0 ? drive.frames[0].t : null;
    const a = drive.driven[at - 1],
      b = drive.driven[at];
    const alpha = b > a ? (metres - a) / (b - a) : 0;
    return drive.frames[at - 1].t + (drive.frames[at].t - drive.frames[at - 1].t) * alpha;
  };
  const metresAt = (drive) => {
    let low = 0;
    while (low + 1 < drive.frames.length && drive.frames[low + 1].t <= time) low++;
    const next = drive.frames[low + 1];
    const alpha = next ? clamp((time - drive.frames[low].t) / (next.t - drive.frames[low].t), 0, 1) : 0;
    return drive.driven[low] + ((next ? drive.driven[low + 1] : drive.driven[low]) - drive.driven[low]) * alpha;
  };
  const metres = Math.min(metresAt(left), metresAt(right));
  if (!(metres > 0.5)) return null;
  const a = reach(left, metres),
    b = reach(right, metres);
  return a === null || b === null ? null : b - a;
}

// The reader's player preferences, kept in this browser: speed unit and playback speed.
export const REPLAY_PREFS_KEY = "jev-fsd-replay-prefs-v1";
export function readReplayPrefs(speeds, storage) {
  try {
    const raw = JSON.parse((storage ?? globalThis.localStorage)?.getItem(REPLAY_PREFS_KEY) || "{}");
    return {
      unit: REPLAY_UNITS.includes(raw?.unit) ? raw.unit : REPLAY_UNITS[0],
      speed: speeds.map(Number).includes(raw?.speed) ? raw.speed : null,
    };
  } catch {
    return { unit: REPLAY_UNITS[0], speed: null };
  }
}
export function writeReplayPrefs(prefs, storage) {
  try {
    (storage ?? globalThis.localStorage)?.setItem(REPLAY_PREFS_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}
