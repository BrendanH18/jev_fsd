import { copyText, h } from "../common.js";
import { REPORT_INCIDENT_TIME_TOLERANCE_S } from "../lab/playback.js";
import { interpolatePose } from "../sim/interpolate.js";

import { downloadBlob, downloadCsv, downloadJson } from "./export.js";
import { repositoryArtifact, repositoryArtifactUrl, suiteLabel } from "../lab/results.js";
import { LEGACY_SUITE, suiteVersion } from "../bench/suite-version.js";
import {
  REPLAY_UNITS,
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
  pathCsv,
  readReplayPrefs,
  replayEventsCsv,
  sceneText,
  speedIn,
  statsText,
  pastStop,
  stopIntervals,
  timeGapAtDistance,
  writeReplayPrefs,
} from "./replay-tools.js";

const SIZE = [1100, 600];
const SIGNALS = { red: "#ff7777", yellow: "#ffca66", green: "#80f2ad" };

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function streetView(canvas, replay) {
  const [width, height] = SIZE;
  const [left, bottom, right, top] = replay.bounds;
  const scale = Math.min(width / (right - left), height / (top - bottom));
  const screen = (x, y) => [
    width / 2 + (x - (left + right) / 2) * scale,
    height / 2 - (y - (bottom + top) / 2) * scale,
  ];
  const landscape = document.createElement("canvas");
  [landscape.width, landscape.height] = SIZE;
  const bg = landscape.getContext("2d");
  const view = canvas.getContext("2d");
  if (!bg || !view) throw new Error("2D canvas is unavailable");
  const path = (points) => {
    bg.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? bg.moveTo(...screen(x, y)) : bg.lineTo(...screen(x, y))));
  };

  bg.fillStyle = "#172932";
  bg.fillRect(0, 0, width, height);
  bg.fillStyle = "#263e46";
  for (const building of replay.buildings) {
    path(building);
    bg.fill();
  }
  bg.lineCap = "round";
  bg.lineJoin = "round";
  bg.strokeStyle = "#43545b";
  for (const { points, width: roadWidth } of replay.roads) {
    path(points);
    bg.lineWidth = roadWidth * scale;
    bg.stroke();
  }
  // On-canvas street labels when present on roads or replay.labels / replay.streets.
  const drawnLabels = new Set();
  const labelSources = [
    ...replay.roads
      .filter((r) => r.name && r.points?.length >= 2)
      .map((r) => {
        const mid = r.points[Math.floor(r.points.length / 2)];
        const prev = r.points[Math.max(0, Math.floor(r.points.length / 2) - 1)];
        const next = r.points[Math.min(r.points.length - 1, Math.floor(r.points.length / 2) + 1)];
        return { name: r.name, x: mid[0], y: mid[1], angle: Math.atan2(-(next[1] - prev[1]), next[0] - prev[0]) };
      }),
    ...(Array.isArray(replay.streets) ? replay.streets : []),
    ...(Array.isArray(replay.labels) ? replay.labels : []),
  ];
  if (labelSources.length) {
    bg.save();
    bg.font = "600 13px system-ui, sans-serif";
    bg.textAlign = "center";
    bg.textBaseline = "middle";
    for (const item of labelSources) {
      const name = item?.name || item?.label;
      if (!name || drawnLabels.has(name) || !Number.isFinite(item.x) || !Number.isFinite(item.y)) continue;
      drawnLabels.add(name);
      const [lx, ly] = screen(item.x, item.y);
      let angle = Number.isFinite(item.angle) ? item.angle : 0;
      if (angle > Math.PI / 2) angle -= Math.PI;
      if (angle < -Math.PI / 2) angle += Math.PI;
      bg.save();
      bg.translate(lx, ly);
      bg.rotate(angle);
      bg.lineWidth = 3;
      bg.strokeStyle = "rgba(23, 41, 50, 0.85)";
      bg.strokeText(name, 0, 0);
      bg.fillStyle = "#c8dde3";
      bg.fillText(name, 0, 0);
      bg.restore();
    }
    bg.restore();
  }
  bg.strokeStyle = "#91d6c644";
  bg.lineWidth = 3;
  bg.setLineDash([9, 7]);
  path(replay.route);
  bg.stroke();
  bg.setLineDash([]);
  const [goalX, goalY] = screen(...replay.route.at(-1));
  bg.fillStyle = "#90d8c7";
  bg.beginPath();
  bg.arc(goalX, goalY, 5, 0, 2 * Math.PI);
  bg.fill();

  function car(pose, colour, cues = null) {
    const [x, y] = screen(pose.x, pose.y);
    const length = Math.max(19, 4.4 * scale),
      carWidth = Math.max(10, 1.9 * scale);
    view.save();
    view.translate(x, y);
    view.rotate(-pose.psi);
    view.fillStyle = colour;
    view.beginPath();
    if (view.roundRect) view.roundRect(-length / 2, -carWidth / 2, length, carWidth, 3);
    else view.rect(-length / 2, -carWidth / 2, length, carWidth);
    view.fill();
    view.fillStyle = "#273c4a";
    view.fillRect(1, -carWidth / 2 + 2, 3, carWidth - 4);
    if (cues?.braking) {
      view.fillStyle = "#ff4545";
      view.fillRect(-length / 2 - 1, -carWidth / 2 + 1, 3, 3);
      view.fillRect(-length / 2 - 1, carWidth / 2 - 4, 3, 3);
    }
    if (cues?.signal && cues.blink) {
      const sy = cues.signal === "left" ? -carWidth / 2 - 1 : carWidth / 2 - 2;
      view.fillStyle = "#ffb833";
      view.beginPath();
      view.arc(length / 2 - 2, sy + 1.5, 2.5, 0, Math.PI * 2);
      view.arc(-length / 2 + 2, sy + 1.5, 2.5, 0, Math.PI * 2);
      view.fill();
    }
    view.restore();
  }

  return (frame, next, alpha, cues = null) => {
    view.drawImage(landscape, 0, 0);
    replay.signals.forEach(([x, y], i) => {
      view.beginPath();
      view.arc(...screen(x, y), 6, 0, 2 * Math.PI);
      view.fillStyle = Object.hasOwn(SIGNALS, frame.lights[i]) ? SIGNALS[frame.lights[i]] : "#81929a";
      view.fill();
      view.strokeStyle = "#172932";
      view.lineWidth = 2;
      view.stroke();
    });
    for (const [id, pose] of Object.entries(frame.traffic))
      car(interpolatePose(next?.traffic[id] || pose, pose, alpha), "#ededff");
    car(interpolatePose(next?.ego || frame.ego, frame.ego, alpha), "#83ebd0", cues);
  };
}

function speedChart(canvas, frames, duration, flaggedTimes) {
  const chart = document.createElement("canvas");
  const w = (chart.width = canvas.width);
  const ht = (chart.height = canvas.height);
  const ctx = chart.getContext("2d");
  const view = canvas.getContext("2d");
  if (!ctx || !view) return null;
  const peakSpeed = frames.reduce((max, f) => Math.max(max, Math.abs(f.ego.speed)), 0);
  const maxSpeed = Math.max(20, peakSpeed);
  const padX = 6,
    padY = 6;
  const xFor = (t) => padX + (t / duration) * (w - padX * 2);
  const yFor = (spd) => ht - padY - (Math.abs(spd) / maxSpeed) * (ht - padY * 2);

  // Subtle horizontal reference grid
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, yFor(maxSpeed / 2));
  ctx.lineTo(w - padX, yFor(maxSpeed / 2));
  ctx.stroke();

  // Flagged choice bands
  if (flaggedTimes.length) {
    ctx.strokeStyle = "rgba(255, 119, 119, 0.45)";
    for (const ft of flaggedTimes) {
      const fx = xFor(ft);
      ctx.beginPath();
      ctx.moveTo(fx, 2);
      ctx.lineTo(fx, ht - 2);
      ctx.stroke();
    }
  }

  // Speed curve
  ctx.strokeStyle = "#83d9c4";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  frames.forEach((f, i) => {
    const x = xFor(f.t),
      y = yFor(f.ego.speed || 0);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  ctx.fillStyle = "#8da3b1";
  ctx.font = "10px ui-monospace, monospace";
  ctx.fillText(`Peak ${Math.round(peakSpeed)} km/h`, padX + 2, 12);

  return {
    draw(time) {
      view.clearRect(0, 0, w, ht);
      view.drawImage(chart, 0, 0);
      const x = xFor(time);
      view.strokeStyle = "#ffffff";
      view.lineWidth = 1.5;
      view.beginPath();
      view.moveTo(x, 2);
      view.lineTo(x, ht - 2);
      view.stroke();
    },
    timeAt(fraction) {
      return clampReplayTime(((fraction * w - padX) / (w - 2 * padX)) * duration, duration);
    },
  };
}

const drives = [
  ["jev-right-on-red", "Jev · Right on red · Calgary", "right-on-red", "d068809918d0d0e7", "jev-latest"],
  ["claude-haiku-flagger", "Claude Haiku · Flagger · Ottawa", "flagger", "a4599358446f908f", "claude-haiku-5-5"],
  ["jev-flagger", "Jev · Flagger · Ottawa", "flagger", "037cff94081ae1bc", "jev-latest"],
  ["jev-unprotected-left", "Jev · The unprotected left · Ottawa", "unprotected-left", "6718f664d8f8681f", "jev-latest"],
];
// The gallery's drives of one challenge, as [id, title] pairs (the drive report links to them).
export function publishedReplayFor(challenge) {
  return drives.filter(([, , id]) => id === challenge).map(([id, title]) => [id, title]);
}

function sameChallenge(id, otherId) {
  const entry = drives.find(([value]) => value === id);
  return entry && drives.some(([value, , challenge]) => value === otherId && value !== id && challenge === entry[2]);
}

// The leaderboard's driver ids for the models the gallery recorded.
const GALLERY_DRIVERS = { "jev-latest": "jev", "claude-haiku-5-5": "llm:claude-haiku-5-5" };
const MODEL_NAMES = { "jev-latest": "Jev", "claude-haiku-5-5": "Claude Haiku" };
const GALLERY_RECORDINGS = {
  "jev-latest": "data/recordings/jev-open-2026-11-20.json.gz",
  "claude-haiku-5-5": "data/recordings/claude-haiku-open-2026-11-20.json.gz",
};
// The gallery replay of one leaderboard driver's open-track drive of a challenge, or null.
export function publishedReplayOf(challenge, driver, run) {
  return (
    drives.find(
      ([, , id, , model]) =>
        id === challenge &&
        GALLERY_DRIVERS[model] === driver &&
        (!run || (suiteVersion(run) === LEGACY_SUITE && run.recording === GALLERY_RECORDINGS[model])),
    )?.[0] ?? null
  );
}

// The playback rates the player offers; a shared link may name one of them.
export const REPLAY_SPEEDS = ["0.25", "0.5", "1", "1.5", "2", "3", "4"];

// The next slower or faster offered speed ([ and ] in the player), staying at the ends.
export function stepReplaySpeed(current, direction) {
  const speeds = REPLAY_SPEEDS.map(Number);
  const index = speeds.findIndex((s) => s >= current - 1e-9);
  const at = index < 0 ? speeds.length - 1 : index;
  const exact = Math.abs(speeds[at] - current) < 1e-9;
  const next = direction > 0 ? (exact ? at + 1 : at) : at - 1;
  return speeds[Math.max(0, Math.min(speeds.length - 1, next))];
}

// The time a digit key jumps to: 0 is the start, 5 halfway, 9 nine tenths of the drive.
export const digitReplayTime = (digit, duration) =>
  Number.isInteger(digit) && digit >= 0 && digit <= 9 && duration > 0 ? (duration * digit) / 10 : null;

// Distance driven up to each frame, in metres, from the recorded poses.
export function pathDistances(frames) {
  const out = new Float64Array(frames.length);
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].ego,
      b = frames[i].ego;
    out[i] = out[i - 1] + Math.hypot(b.x - a.x, b.y - a.y);
  }
  return out;
}

// The gallery drive before or after `id`, wrapping at the ends.
export function neighbourReplay(id, direction) {
  const index = drives.findIndex(([value]) => value === id);
  if (index < 0) return drives[0][0];
  return drives[(index + direction + drives.length) % drives.length][0];
}

const triggerLabels = {
  "right-on-red": "Cross traffic released",
  flagger: "Oncoming traffic enters the work zone",
  "unprotected-left": "Oncoming traffic released",
};

function eventLabel(replay, message) {
  return message === "Authored hazard triggered" ? triggerLabels[replay.challenge] || "Hazard begins" : message;
}

// Jev open-track exports. The map, versions and end time describe the recorded
// run, independent of the version of the currently installed challenge.
const recordedMaps = { ottawa: "c18b8436019517f5", calgary: "d8c3b4c3921cb359" };
const incidentDrives = new Map([
  ["flagger", { map: "ottawa", seed: 22042, end: 56.15 }],
  ["right-on-red", { map: "calgary", seed: 8042, end: 65.667 }],
  ["unprotected-left", { map: "ottawa", seed: 7042, end: 28.817 }],
]);

export function incidentDrive(config, incident) {
  const entry = incidentDrives.get(config?.challenge);
  if (
    !entry ||
    config.version !== 1 ||
    config.pack !== "6" ||
    entry.seed !== config.seed ||
    config.weather !== "dry" ||
    config.time !== "afternoon" ||
    entry.map !== config.map ||
    recordedMaps[config.map] !== config.map_sha ||
    !Number.isFinite(incident?.at_s) ||
    incident.at_s < 0 ||
    incident.at_s > entry.end + REPORT_INCIDENT_TIME_TOLERANCE_S
  )
    return null;
  return `jev-${config.challenge}`;
}

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) => typeof value === "string" && value.trim().length > 0;
const points = (values, minimum = 0) =>
  Array.isArray(values) &&
  values.length >= minimum &&
  values.every((xy) => Array.isArray(xy) && xy.length === 2 && xy.every(Number.isFinite));
const pose = (value) => record(value) && [value.x, value.y, value.psi].every(Number.isFinite);

export function validatePublishedReplay(replay) {
  const require = (valid, field) => {
    if (!valid) throw new Error(`Replay data is incomplete or invalid (${field})`);
  };
  require(replay?.format === "jev-browser-replay/1", "format");
  const { bounds, route, roads, buildings, signals, frames, choices, events } = replay;
  require(text(replay.model), "recorded model");
  require(typeof replay.pass === "boolean", "verdict");
  require(replay.source == null || repositoryArtifact(replay.source), "recording path");
  require(Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite), "map bounds");
  const dx = bounds[2] - bounds[0],
    dy = bounds[3] - bounds[1];
  require(Number.isFinite(dx) && dx > 0 && Number.isFinite(dy) && dy > 0, "map dimensions");
  require(points(route, 2), "route");
  require(Array.isArray(roads) && roads.every((road) => points(road?.points, 2)), "road geometry");
  require(roads.every((road) => Number.isFinite(road.width) && road.width > 0), "road widths");
  require(Array.isArray(buildings) && buildings.every((building) => points(building, 3)), "building geometry");
  require(points(signals), "signal locations");
  require(Array.isArray(frames) && frames.length >= 2, "frame count");
  require(frames[0]?.t === 0, "first frame time");
  for (const [i, frame] of frames.entries()) {
    require(Number.isFinite(frame?.t) && (!i || frame.t > frames[i - 1].t), `frame ${i + 1} time`);
    require(pose(frame.ego), `frame ${i + 1} driven vehicle`);
    require(Number.isFinite(frame.ego.speed), `frame ${i + 1} speed`);
    require(record(frame.traffic) && Object.values(frame.traffic).every(pose), `frame ${i + 1} traffic`);
    require(Array.isArray(frame.lights) &&
      frame.lights.length === signals.length &&
      frame.lights.every(text), `frame ${i + 1} lights`);
  }
  // Events can be rounded independently of the last frame.
  const end = frames.at(-1).t + REPORT_INCIDENT_TIME_TOLERANCE_S;
  const validTimes = (items) =>
    Array.isArray(items) &&
    items.every(
      (item, i) => Number.isFinite(item?.t) && item.t >= 0 && item.t <= end && (!i || item.t >= items[i - 1].t),
    );
  require(validTimes(choices), "decision times");
  require(choices.every((choice) => ["drive", "stop", "reverse"].includes(choice.motion)), "decision motion");
  require(choices.every((choice) => choice.id == null || text(choice.id)), "manoeuvre ID");
  require(choices.every((choice) => choice.flag == null || text(choice.flag)), "flag reason");
  require(validTimes(events), "event times");
  require(events.every((event) => text(event.message)), "event message");
  return replay;
}

const clampReplayTime = (value, duration) => (Number.isFinite(value) ? Math.max(0, Math.min(value, duration)) : 0);

// Latest item at or before the cursor, with the last of any same-time events.
export function replayIndex(items, time) {
  let low = 0,
    high = items.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (items[mid].t <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function replayMoment(items, time, direction, wrap = false) {
  if (direction < 0) return items.findLast((item) => item.t < time)?.t ?? (wrap ? items.at(-1)?.t : null) ?? null;
  return items[replayIndex(items, time) + 1]?.t ?? (wrap ? items[0]?.t : null) ?? null;
}

const agreementLabels = {
  pending: "Awaiting both choices",
  same: "Choices match",
  manoeuvre: "Manoeuvre differs",
  motion: "Motion differs",
  both: "Manoeuvre and motion differ",
};

function choiceAgreement(left, right) {
  if (!left || !right) return "pending";
  const differentId = (left.id ?? null) !== (right.id ?? null);
  if (left.motion !== right.motion) return differentId ? "both" : "motion";
  return differentId ? "manoeuvre" : "same";
}

// Compare the latest retained choice on each clock. Repeated flags do not split an interval.
export function pairedChoiceIntervals(left, right) {
  if (
    left.challenge !== right.challenge ||
    suiteVersion(left) !== suiteVersion(right) ||
    JSON.stringify(left.route) !== JSON.stringify(right.route)
  )
    throw new Error("The recordings need the same challenge, suite and initial route for comparison");
  const end = Math.min(left.frames.at(-1).t, right.frames.at(-1).t);
  const times = new Set([0, end]);
  for (const choices of [left.choices, right.choices]) {
    for (const { t } of choices) if (t < end) times.add(t);
  }
  const ordered = [...times].sort((a, b) => a - b);
  const differences = [];
  let different = 0;
  let unknown = 0;
  for (let i = 0; i + 1 < ordered.length; i++) {
    const t = ordered[i];
    const to = ordered[i + 1];
    const a = left.choices[replayIndex(left.choices, t)];
    const b = right.choices[replayIndex(right.choices, t)];
    const agreement = choiceAgreement(a, b);
    if (agreement === "pending") unknown += to - t;
    else if (agreement !== "same") {
      different += to - t;
      const previous = differences.at(-1);
      if (previous?.to === t) previous.to = to;
      else differences.push({ t, to });
    }
  }
  return { end, different, unknown, differences };
}

export function replaySelection(url) {
  const id = url.searchParams.get("replay");
  const compare = url.searchParams.get("compare");
  const time = url.searchParams.get("at");
  const valid = drives.some(([value]) => value === id);
  const speed = url.searchParams.get("speed");
  return {
    id: valid ? id : drives[0][0],
    ...(sameChallenge(id, compare) ? { compare } : {}),
    time: valid && /^(?:\d+(?:\.\d+)?)$/.test(time ?? "") && Number.isFinite(Number(time)) ? Number(time) : 0,
    speed: valid && REPLAY_SPEEDS.includes(speed) ? Number(speed) : 1,
    // (a link copied with Loop on plays the moment on repeat)
    loop: valid && url.searchParams.get("loop") === "1",
  };
}

export function publishedReplayUrl(url, id, moment = null, compare = null) {
  const target = new URL(url);
  target.hash = "replay-heading";
  target.searchParams.set("replay", id);
  if (sameChallenge(id, compare)) target.searchParams.set("compare", compare);
  else target.searchParams.delete("compare");
  if (moment) target.searchParams.set("at", moment.time.toFixed(3));
  else target.searchParams.delete("at");
  if (moment && moment.speed !== 1) target.searchParams.set("speed", String(moment.speed));
  else target.searchParams.delete("speed");
  if (moment?.loop) target.searchParams.set("loop", "1");
  else target.searchParams.delete("loop");
  return target;
}

export async function loadPublishedDrive(id, signal) {
  const entry = drives.find(([candidate]) => candidate === id);
  if (!entry) throw new Error("Unknown published replay");
  const [, , challenge, resultSha, model] = entry;
  const response = await fetch(new URL(`../../replays/${id}.json`, import.meta.url), { signal });
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  const replay = validatePublishedReplay(
    await response.json().catch((error) => {
      if (signal?.aborted) throw error;
      throw new Error("Replay response is not valid JSON", { cause: error });
    }),
  );
  signal?.throwIfAborted();
  if (replay.challenge !== challenge || replay.result_sha !== resultSha || replay.model !== model)
    throw new Error("Replay does not match the selected drive");
  return replay;
}

export function mountPublishedReplay(root) {
  if (!root) return;
  const current = () => replaySelection(new URL(location.href));
  const select = h(
    "select",
    { "aria-label": "Published drive" },
    ...drives.map(([value, title]) => h("option", { value }, title)),
  );
  const player = h("div");
  const actions = h("div", { class: "published-replay-bar" });
  let selectionKey;
  let refreshLinks;
  // (the gallery's previous and next drives, wrapping, as choosing one in the list does)
  const neighbour = (direction) =>
    h(
      "button",
      {
        type: "button",
        class: "chip-button",
        "aria-label": direction < 0 ? "Previous published drive" : "Next published drive",
        onclick: () => {
          select.value = neighbourReplay(select.value, direction);
          select.onchange();
        },
      },
      direction < 0 ? "← Previous drive" : "Next drive →",
    );
  const toolbar = h("div", { class: "published-replay-bar" }, neighbour(-1), select, neighbour(1), actions);
  root.replaceChildren(toolbar, player);
  let request;
  async function load({ id, compare, time, speed, loop }, focus = false) {
    request?.abort();
    request = new AbortController();
    const { signal } = request;
    refreshLinks = null;
    actions.replaceChildren();
    player.setAttribute("aria-busy", "true");
    player.replaceChildren(h("p", { role: "status" }, "Loading replay…"));
    try {
      const [replay, other] = await Promise.all(
        (compare ? [id, compare] : [id]).map((value) => loadPublishedDrive(value, signal)),
      );
      if (signal.aborted || !root.isConnected) return;
      const controls = showDrive(player, replay, undefined, time, speed, loop, other);
      signal.addEventListener("abort", controls.pause, { once: true });
      const moment = () => ({ time: controls.time(), speed: controls.speed(), loop: controls.looping() });
      const fallback = h("textarea", {
        readonly: true,
        hidden: true,
        class: "results-share-value",
        "aria-label": "Link to replay moment",
      });
      const feedback = h("span", { "aria-live": "polite" });
      const playbackActions = [
        h(
          "button",
          {
            type: "button",
            class: "chip-button",
            onclick: async () => {
              const url = publishedReplayUrl(location.href, id, moment(), compare);
              const copied = await copyText(url.href);
              if (signal.aborted) return;
              fallback.hidden = copied;
              feedback.textContent = copied ? "Replay link copied." : "Copy the selected link.";
              if (!copied) {
                fallback.value = url.href;
                fallback.select();
                fallback.focus();
              }
            },
          },
          "Copy link to this moment",
        ),
        !other &&
          h(
            "button",
            { type: "button", class: "chip-button", onclick: () => downloadJson(`${id}-replay.json`, replay) },
            "Download replay JSON",
          ),
        !other && replay.choices.length
          ? h(
              "button",
              {
                type: "button",
                class: "chip-button",
                onclick: () =>
                  downloadCsv(
                    `${id}-decisions.csv`,
                    ["Time (s)", "Motion", "Manoeuvre", "Flag"],
                    replay.choices.map((choice) => [choice.t, choice.motion, choice.id, choice.flag]),
                  ),
              },
              "Download decisions CSV",
            )
          : null,
        !other && replay.source
          ? h(
              "a",
              { href: repositoryArtifactUrl(replay.source), target: "_blank", rel: "noopener" },
              "Source recording",
            )
          : null,
        fallback,
        feedback,
      ];
      actions.append(...playbackActions.filter(Boolean));
      const links = [];
      const addLink = (title, nextId, partner) => {
        const url = () => publishedReplayUrl(location.href, nextId, moment(), partner);
        const refresh = () => {
          link.href = url().href;
        };
        const link = h(
          "a",
          {
            href: url().href,
            onfocus: refresh,
            oncontextmenu: refresh,
            onpointerdown: refresh,
            onclick: (event) => {
              refresh();
              if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              navigate(link.href);
              select.focus();
            },
          },
          title,
        );
        links.push(refresh);
        actions.append(link);
      };
      if (other) {
        addLink(`Watch ${MODEL_NAMES[replay.model]} alone`, id);
        addLink(`Watch ${MODEL_NAMES[other.model]} alone`, compare);
      } else {
        for (const [otherId, title] of publishedReplayFor(replay.challenge)) {
          if (otherId !== id) addLink(`Compare: ${title}`, id, otherId);
        }
      }
      refreshLinks = () => links.forEach((refresh) => refresh());
      if (focus && document.activeElement === document.body) controls.focus();
    } catch (error) {
      if (!signal.aborted) {
        const retry = h(
          "button",
          { type: "button", class: "chip-button", onclick: () => load({ id, compare, time, speed, loop }, true) },
          "Retry replay",
        );
        player.replaceChildren(
          h("p", { role: "status" }, `Could not load the browser replay. ${error.message}.`),
          retry,
        );
        if (compare) {
          const alone = publishedReplayUrl(location.href, id, { time, speed, loop });
          player.append(h("a", { href: alone.href }, "Open single replay"));
        }
        if (focus && document.activeElement === document.body) retry.focus();
      }
    } finally {
      if (!signal.aborted) player.removeAttribute("aria-busy");
    }
  }
  const navigate = (url) => {
    history.pushState(history.state, "", url);
    fromUrl();
  };
  select.onchange = () => navigate(publishedReplayUrl(location.href, select.value));
  const fromUrl = (force = false) => {
    const selection = current();
    const key = JSON.stringify(selection);
    if (!force && key === selectionKey) return;
    selectionKey = key;
    select.value = selection.id;
    return load(selection);
  };
  const updateCompareLinks = () => {
    refreshLinks?.();
  };
  window.addEventListener("popstate", () => {
    updateCompareLinks();
    fromUrl();
  });
  window.addEventListener("results-view-change", updateCompareLinks);
  window.addEventListener("published-replay-navigation", () => fromUrl(true));
  return fromUrl();
}

function replayView(replay, paired, unitOf = () => REPLAY_UNITS[0]) {
  const { frames } = replay;
  const duration = frames.at(-1).t;
  const driven = pathDistances(frames);
  const canvas = h("canvas", {
    class: "published-replay-stage",
    width: SIZE[0],
    height: SIZE[1],
    role: "img",
    "aria-label": "Overhead street map of the recorded drive",
  });
  const draw = streetView(canvas, replay);
  const readout = h("span", { class: "published-replay-readout" });
  const event = h("p", { class: "results-note", role: "status" });
  const choice = h("p", { class: "results-note" });
  function egoCues(index, selected, time) {
    const frame = frames[index];
    const prev = frames[Math.max(0, index - 1)];
    const dt = Math.max(0.05, frame.t - prev.t);
    const decelKmhPerS = (prev.ego.speed - frame.ego.speed) / dt;
    const braking =
      decelKmhPerS > 5 || selected?.id === "hard_brake" || (selected?.motion === "stop" && frame.ego.speed > 0.5);
    let signal = frame.ego.signal || null;
    if (!signal) {
      const look = frames[Math.max(index, replayIndex(frames, frame.t + 1.5))];
      const dPsi = wrapAngle((look?.ego.psi ?? frame.ego.psi) - frame.ego.psi);
      if (dPsi > 0.28 || /left/.test(selected?.id || "")) signal = "left";
      else if (dPsi < -0.28 || /right/.test(selected?.id || "")) signal = "right";
    }
    return { braking, signal, blink: time % 0.8 < 0.45 };
  }

  let sample;
  function render(at) {
    const time = clampReplayTime(at, duration);
    // A shorter recording holds its last frame until the shared clock returns to it.
    if (time === sample?.time) return sample;
    const selectedIndex = replayIndex(replay.choices, time);
    const ended = time >= duration;
    const index = replayIndex(frames, time);
    const frame = frames[index],
      next = frames[index + 1];
    const alpha = next ? (time - frame.t) / (next.t - frame.t) : 0;
    const selected = selectedIndex >= 0 ? replay.choices[selectedIndex] : null;
    draw(frame, next, alpha, egoCues(index, selected, time));
    const speed = frame.ego.speed + ((next?.ego.speed ?? frame.ego.speed) - frame.ego.speed) * alpha;
    const metres = driven[index] + ((next ? driven[index + 1] : driven[index]) - driven[index]) * alpha;
    const unit = unitOf();
    const roundedSpeed = Math.round(speedIn(speed, unit));
    readout.textContent = `${time.toFixed(1)} / ${duration.toFixed(1)} s · ${Math.abs(roundedSpeed)} ${unit}${roundedSpeed < 0 ? " reversing" : ""} · ${Math.round(metres)} m driven${frame.lights.length ? ` · Approach light ${frame.lights[0]}` : ""}${paired && ended ? " · Finished" : ""}`;
    choice.textContent = selected
      ? `Decision ${selectedIndex + 1} of ${replay.choices.length} · Chosen: ${selected.id || selected.motion} · ${selected.motion}${selected.flag ? ` · Flagged: ${selected.flag}` : ""}`
      : "Awaiting first decision";
    const latest =
      replay.events[replayIndex(replay.events, ended ? duration + REPORT_INCIDENT_TIME_TOLERANCE_S : time)]?.message;
    const message = eventLabel(replay, latest) || "Drive started";
    if (message !== event.textContent) event.textContent = message;
    sample = { time, selectedIndex, selected, speed, metres, frame };
    return sample;
  }
  // (a changed speed unit redraws the same moment)
  const refresh = () => {
    const time = sample?.time ?? 0;
    sample = undefined;
    return render(time);
  };

  const verdict = h(
    "p",
    { class: "results-note" },
    `${replay.model} · Open track · ${replay.pass ? "Pass" : "Fail"}${replay.suite_version ? ` · ${suiteLabel(replay.suite_version)}` : ""}`,
  );
  return { canvas, choice, event, readout, verdict, render, refresh, driven };
}

const seconds = (value) => `${Number(value.toFixed(3))} s`;

function pairedReview(left, right, seek, unitOf) {
  const { end, different, unknown, differences } = pairedChoiceIntervals(left, right);
  const names = [left, right].map((r) => MODEL_NAMES[r.model] || r.model);
  const events = [left, right]
    .flatMap((r, i) =>
      r.events.map(({ t, message }) => ({
        t,
        seekTo: Math.min(t, r.frames.at(-1).t),
        label: `${names[i]} · ${eventLabel(r, message)}`,
      })),
    )
    .sort((a, b) => a.t - b.t);
  const picker = h(
    "select",
    {
      "aria-label": "Comparison moment",
      disabled: !events.length && !differences.length,
    },
    differences.length
      ? h(
          "optgroup",
          { label: "Choice differences" },
          differences.map(({ t, to }) => h("option", { value: t }, `Choices differ · ${seconds(t)} to ${seconds(to)}`)),
        )
      : null,
    events.length
      ? h(
          "optgroup",
          { label: "Recorded events" },
          events.map(({ t, seekTo, label }) => h("option", { value: seekTo }, `${seconds(t)} · ${label}`)),
        )
      : null,
  );
  const current = h("p", { class: "published-comparison-cursor results-note" });
  // (how far apart in time the two cars passed the point the one behind has reached)
  const gapLine = h("p", { class: "published-comparison-gap results-note" });
  const paths = [left, right].map((r) => ({ frames: r.frames, driven: pathDistances(r.frames) }));
  const root = h(
    "div",
    { class: "published-comparison", role: "group", "aria-label": "Replay comparison" },
    h("h3", {}, "Compare recorded drives"),
    h(
      "p",
      { class: "results-note" },
      `Shared footage: ${seconds(end)} · Choices differ for ${seconds(different)} · Match for ${seconds(end - different - unknown)} · Awaiting both choices for ${seconds(unknown)}`,
    ),
    events.length || differences.length
      ? h(
          "div",
          { class: "published-replay-bar" },
          picker,
          h(
            "button",
            { class: "chip-button", type: "button", onclick: () => seek(Number(picker.value)) },
            "Jump to moment",
          ),
        )
      : null,
    current,
    gapLine,
  );
  function gap(delta, verb, unit, action, equal) {
    const value = Number(Math.abs(delta).toFixed(1));
    return value ? `${names[delta > 0 ? 0 : 1]} ${verb} ${value} ${unit} ${action}` : equal;
  }
  return {
    root,
    render(time, a, b) {
      if (time > end) {
        const shorter = left.frames.at(-1).t === end ? names[0] : names[1];
        current.textContent = `Shared footage ended at ${seconds(end)} when ${shorter} finished.`;
        gapLine.textContent = "";
        return;
      }
      const apart = timeGapAtDistance(paths[0], paths[1], time);
      gapLine.textContent =
        apart === null || Math.abs(apart) < 0.05
          ? ""
          : `${names[apart > 0 ? 0 : 1]} reached this point ${Math.abs(apart).toFixed(1)} s earlier`;
      const unit = unitOf();
      const faster = speedIn(Math.abs(a.speed) - Math.abs(b.speed), unit);
      const speed = gap(faster, "is", unit, "faster", "Same speed");
      const distance = gap(a.metres - b.metres, "drove", "m", "farther", "Same distance driven");
      current.textContent = `${agreementLabels[choiceAgreement(a.selected, b.selected)]} · ${speed} · ${distance}`;
    },
  };
}

export function showDrive(
  root,
  replay,
  alignedTime,
  initialTime = 0,
  initialSpeed = 1,
  initialLoop = false,
  other = null,
) {
  const { frames } = replay;
  // (the reader's speed unit and playback speed are remembered in this browser)
  const prefs = readReplayPrefs(REPLAY_SPEEDS);
  const unitOf = () => prefs.unit;
  const primary = replayView(replay, !!other, unitOf);
  const secondary = other ? replayView(other, true, unitOf) : null;
  const duration = Math.max(frames.at(-1).t, other?.frames.at(-1).t ?? 0);
  const interactive = alignedTime === undefined;
  const detailed = interactive && !other;
  // (a link's own speed wins; otherwise the speed last chosen here)
  if (interactive && initialSpeed === 1 && prefs.speed) initialSpeed = prefs.speed;
  const flaggedChoices = replay.choices.filter((c) => c.flag);
  const flaggedTimes = flaggedChoices.map((c) => c.t);
  const sharedReadout = other ? h("span", { class: "published-replay-clock" }) : null;
  const comparison = other ? pairedReview(replay, other, seek, unitOf) : null;
  const play = h("button", { class: "chip-button", type: "button", disabled: duration <= 0 }, "Play replay");
  const scrub = h("input", {
    type: "range",
    min: 0,
    max: duration,
    step: 0.001,
    value: 0,
    "aria-label": "Replay time",
  });
  const speedSelect = h(
    "select",
    { "aria-label": "Playback speed" },
    REPLAY_SPEEDS.map((value) => h("option", { value, selected: Number(value) === initialSpeed || null }, `${value}×`)),
  );
  const loop = h("input", { type: "checkbox", "aria-label": "Loop playback", checked: initialLoop === true });
  const sparkline = detailed
    ? h("canvas", {
        class: "published-replay-sparkline",
        width: 720,
        height: 48,
        role: "img",
        "aria-label": "Ego vehicle speed over time",
        title: "Click to seek along speed chart",
      })
    : null;
  const chart = sparkline ? speedChart(sparkline, frames, duration, flaggedTimes) : null;
  // (what the drive held in numbers, the stops, and the line that follows the cursor)
  const stats = detailed ? driveStats(frames) : null;
  const statsLine = stats ? h("span", {}, statsText(stats, prefs.unit)) : null;
  const stops = detailed ? stopIntervals(frames) : [];
  const skipStops = detailed && !other && stops.length ? h("input", { type: "checkbox" }) : null;
  const flagged = flagCounts(replay.choices);
  const context = detailed ? h("p", { class: "published-replay-context results-note" }) : null;
  const loopHere = h(
    "button",
    { class: "chip-button", type: "button", "aria-pressed": "false", onclick: () => toggleWindow() },
    "Loop around here",
  );
  let loopSpan = null;
  let time = 0,
    speedRate = REPLAY_SPEEDS.includes(String(initialSpeed)) ? initialSpeed : 1,
    startedAt = 0,
    animation = null,
    activeChoiceIndex = -1;

  const held = detailed ? heldDurations(replay.choices, frames.at(-1).t) : [];
  const logItems = detailed
    ? replay.choices.map((c, idx) => {
        const li = h(
          "li",
          { class: c.flag ? "flagged" : "" },
          h(
            "button",
            {
              type: "button",
              onclick: () => {
                seek(c.t);
              },
            },
            h("span", { class: "log-time" }, `${c.t.toFixed(1)}s`),
            h("span", {}, `${c.id || c.motion} · ${c.motion}`),
            h("span", { class: "log-held" }, `held ${held[idx].toFixed(1)} s`),
            c.flag ? h("span", { class: "log-flag" }, c.flag) : null,
          ),
        );
        li.dataset.index = String(idx);
        return li;
      })
    : [];
  const logList = interactive && logItems.length ? h("ol", { class: "published-replay-log" }, ...logItems) : null;
  // (the decision log can show the flagged choices alone)
  // (aria-live rather than a status role: the player's one status is the event line)
  const logCount = h("span", { class: "results-note", "aria-live": "polite" });
  // (the flagged-only box and the search narrow the log together)
  const filterLog = () => {
    let shown = 0;
    for (const [idx, li] of logItems.entries()) {
      li.hidden =
        (flaggedOnly.checked && !li.classList.contains("flagged")) ||
        !matchChoice(replay.choices[idx], logSearch.value);
      if (!li.hidden) shown++;
    }
    logCount.textContent =
      flaggedOnly.checked || logSearch.value.trim() ? `Showing ${shown} of ${replay.choices.length} decisions` : "";
  };
  const flaggedOnly = h("input", { type: "checkbox", disabled: !flaggedChoices.length, onchange: filterLog });
  const logSearch = h("input", {
    type: "search",
    class: "published-replay-log-search",
    placeholder: "Search decisions",
    "aria-label": "Search the decision log",
    oninput: filterLog,
  });
  const logFilter = logList
    ? h(
        "div",
        { class: "published-replay-bar published-replay-log-filter" },
        h("label", {}, flaggedOnly, " Flagged decisions only"),
        logSearch,
        logCount,
      )
    : null;

  function render(at) {
    time = clampReplayTime(at, duration);
    const sample = primary.render(time);
    const { selectedIndex } = sample;
    if (secondary) comparison.render(time, sample, secondary.render(time));
    if (sharedReadout) sharedReadout.textContent = `${time.toFixed(1)} / ${duration.toFixed(1)} s`;
    scrub.value = time;
    scrub.setAttribute("aria-valuetext", `${time.toFixed(1)} of ${duration.toFixed(1)} seconds`);
    chart?.draw(time);
    if (context) {
      const upcoming = nextEvent(replay.events, time);
      const near = nearbyTraffic(sample.frame);
      context.textContent = [
        upcoming
          ? `Next event in ${upcoming.in_s.toFixed(1)} s: ${eventLabel(replay, upcoming.message)}`
          : "No further recorded event",
        near.nearest_m === null
          ? "no other vehicle recorded"
          : `${near.within} vehicle${near.within === 1 ? "" : "s"} within 30 m, nearest ${Math.round(near.nearest_m)} m`,
        loopSpan ? `looping ${loopSpan.from.toFixed(1)} to ${loopSpan.to.toFixed(1)} s` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (logList && selectedIndex !== activeChoiceIndex) {
      if (activeChoiceIndex >= 0 && logItems[activeChoiceIndex]) {
        logItems[activeChoiceIndex].classList.remove("active");
        logItems[activeChoiceIndex].firstElementChild.removeAttribute("aria-current");
      }
      activeChoiceIndex = selectedIndex;
      if (activeChoiceIndex >= 0 && logItems[activeChoiceIndex]) {
        const li = logItems[activeChoiceIndex];
        li.classList.add("active");
        li.firstElementChild.setAttribute("aria-current", "step");
        const item = li.getBoundingClientRect();
        const sheet = logList.getBoundingClientRect();
        if (!logList.contains(document.activeElement) && (item.top < sheet.top || item.bottom > sheet.bottom))
          logList.scrollTop += item.top - sheet.top - (logList.clientHeight - item.height) / 2;
      }
    }
    return time >= duration;
  }
  function pauseOnHide() {
    if (document.hidden) pause();
  }
  function pause() {
    document.removeEventListener("visibilitychange", pauseOnHide);
    if (animation !== null) cancelAnimationFrame(animation);
    animation = null;
    play.textContent = time >= duration ? "Play again" : "Play replay";
  }
  function advance(now) {
    // (a paired review plays both cars, and the other one may be moving)
    if (skipStops?.checked && !loopSpan) {
      const at = ((now - startedAt) / 1000) * speedRate;
      startedAt -= ((pastStop(stops, at) - at) * 1000) / speedRate;
    }
    if (!root.contains(primary.canvas) || !root.isConnected || document.hidden) pause();
    else if (loopSpan && ((now - startedAt) / 1000) * speedRate >= loopSpan.to) {
      // (a loop window plays its few seconds again and again)
      render(loopSpan.from);
      startedAt = now - (loopSpan.from * 1000) / speedRate;
      animation = requestAnimationFrame(advance);
    } else if (render(((now - startedAt) / 1000) * speedRate)) {
      // (looping restarts from the first frame instead of stopping at the end)
      if (loop.checked && duration > 0) {
        render(0);
        startedAt = now;
        animation = requestAnimationFrame(advance);
      } else pause();
    } else animation = requestAnimationFrame(advance);
  }
  function togglePlay() {
    if (animation !== null) pause();
    else {
      if (time >= duration) render(0);
      startedAt = performance.now() - (time * 1000) / speedRate;
      play.textContent = "Pause replay";
      document.addEventListener("visibilitychange", pauseOnHide);
      animation = requestAnimationFrame(advance);
    }
  }
  function stepTime(delta) {
    seek(time + delta);
  }
  function seek(to) {
    if (to === null) return;
    // (seeking outside the loop window ends it)
    if (loopSpan && (to < loopSpan.from || to > loopSpan.to)) setWindow(null);
    render(to);
    pause();
  }
  function setWindow(next) {
    loopSpan = next;
    loopHere.textContent = loopSpan ? "Stop looping here" : "Loop around here";
    loopHere.setAttribute("aria-pressed", String(Boolean(loopSpan)));
  }
  const toggleWindow = () => {
    if (loopSpan) {
      setWindow(null);
      render(time);
      return;
    }
    const next = loopWindow(time, duration);
    if (!next) return;
    setWindow(next);
    render(next.from);
    if (animation === null) togglePlay();
    else startedAt = performance.now() - (time * 1000) / speedRate;
  };
  const stepFrame = (dir) => seek(replayMoment(frames, time, dir));
  const remember = () => writeReplayPrefs({ unit: prefs.unit, speed: speedRate });
  const toolStatus = h("span", { class: "results-note", "aria-live": "polite" });
  const copyDecision = async () => {
    const index = replayIndex(replay.choices, time);
    if (index < 0) {
      toolStatus.textContent = "No decision yet at this moment.";
      return;
    }
    const line = decisionLine(replay, index, held[index]);
    toolStatus.textContent = (await copyText(line)) ? "Decision copied." : line;
  };
  const describe = () => {
    toolStatus.textContent = sceneText(frames[Math.max(0, replayIndex(frames, time))], { unit: prefs.unit });
  };
  const goTo = h("input", {
    type: "text",
    class: "published-replay-goto",
    inputmode: "decimal",
    placeholder: "1:05 or 40%",
    "aria-label": "Go to time",
  });
  const goToForm = h(
    "form",
    {
      class: "published-replay-goto-form",
      onsubmit: (ev) => {
        ev.preventDefault();
        const to = parseReplayTime(goTo.value, duration);
        if (to === null) toolStatus.textContent = "Enter seconds (83.5), minutes and seconds (1:23) or a share (40%).";
        else {
          toolStatus.textContent = "";
          seek(to);
        }
      },
    },
    goTo,
    h("button", { class: "chip-button", type: "submit" }, "Go to time"),
  );
  const unitSelect = h(
    "select",
    {
      "aria-label": "Speed unit",
      onchange: () => {
        prefs.unit = unitSelect.value;
        remember();
        primary.refresh();
        secondary?.refresh();
        if (statsLine) statsLine.textContent = statsText(stats, prefs.unit);
        render(time);
      },
    },
    REPLAY_UNITS.map((unit) => h("option", { value: unit, selected: unit === prefs.unit || null }, unit)),
  );
  const stepDecision = (dir) => seek(replayMoment(replay.choices, time, dir));
  const changeSpeed = (dir) => {
    speedRate = stepReplaySpeed(speedRate, dir);
    speedSelect.value = String(speedRate);
    remember();
    if (animation !== null) startedAt = performance.now() - (time * 1000) / speedRate;
  };
  // (the frame as drawn, as a PNG named for the drive and moment)
  const saveFrame = () =>
    primary.canvas.toBlob((blob) => {
      if (blob) downloadBlob(`${replay.challenge}-${replay.model}-${time.toFixed(1)}s.png`, blob);
    }, "image/png");
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else primary.canvas.requestFullscreen?.()?.catch?.(() => {});
  };
  const stepFlag = (dir) => seek(replayMoment(flaggedChoices, time, dir, true));
  const stepEvent = (dir) => seek(replayMoment(replay.events, time, dir));

  play.onclick = togglePlay;
  speedSelect.onchange = () => {
    speedRate = Number(speedSelect.value) || 1;
    remember();
    if (animation !== null) startedAt = performance.now() - (time * 1000) / speedRate;
  };
  scrub.oninput = () => {
    seek(Number(scrub.value));
  };
  if (chart) {
    sparkline.addEventListener("click", (ev) => {
      const rect = sparkline.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      seek(chart.timeAt(frac));
    });
  }

  const markerButtons = detailed
    ? [
        ...replay.events.map((e) => {
          const isHazard = e.message === "Authored hazard triggered";
          const label = eventLabel(replay, e.message);
          return h("button", {
            type: "button",
            class: `published-replay-marker${isHazard ? " marker-hazard" : ""}`,
            style: { left: `${duration > 0 ? (clampReplayTime(e.t, duration) / duration) * 100 : 0}%` },
            title: `${e.t.toFixed(1)} s · ${label}`,
            "aria-label": `Jump to ${label} at ${e.t.toFixed(1)} seconds`,
            onclick: () => seek(e.t),
          });
        }),
        ...flaggedChoices.map((c) =>
          h("button", {
            type: "button",
            class: "published-replay-marker marker-flag",
            style: { left: `${duration > 0 ? (clampReplayTime(c.t, duration) / duration) * 100 : 0}%` },
            title: `${c.t.toFixed(1)} s · Flagged: ${c.flag}`,
            "aria-label": `Jump to flagged choice at ${c.t.toFixed(1)} seconds`,
            onclick: () => seek(c.t),
          }),
        ),
      ]
    : [];

  function stepButtons(label, items, step) {
    return [-1, 1].map((direction) =>
      h(
        "button",
        { class: "chip-button", type: "button", disabled: !items.length, onclick: () => step(direction) },
        `${direction < 0 ? "Prev" : "Next"} ${label}`,
      ),
    );
  }

  const controls = interactive
    ? h(
        "div",
        { class: "published-replay-controls" },
        h(
          "div",
          { class: "published-replay-bar" },
          play,
          speedSelect,
          h("button", { class: "chip-button", type: "button", onclick: () => seek(0) }, "Start"),
          h("button", { class: "chip-button", type: "button", onclick: () => seek(duration) }, "End"),
          h("button", { class: "chip-button", type: "button", onclick: () => stepTime(-1) }, "−1 s"),
          h("button", { class: "chip-button", type: "button", onclick: () => stepTime(1) }, "+1 s"),
          detailed
            ? [
                stepButtons("decision", replay.choices, stepDecision),
                stepButtons("event", replay.events, stepEvent),
                stepButtons("flag", flaggedChoices, stepFlag),
                stepButtons("frame", frames, stepFrame),
              ]
            : null,
        ),
        h(
          "div",
          { class: "published-replay-track" },
          scrub,
          markerButtons.length ? h("div", { class: "published-replay-markers" }, ...markerButtons) : null,
          detailed
            ? h(
                "div",
                { class: "published-replay-motion", "aria-hidden": "true" },
                motionBands(replay.choices, duration).map((band) =>
                  h("span", {
                    class: `motion-${band.motion}`,
                    style: { left: `${band.left}%`, width: `${band.width}%` },
                    title: `${band.motion} · ${band.from.toFixed(1)} to ${band.to.toFixed(1)} s`,
                  }),
                ),
              )
            : null,
        ),
        // (after the time slider, which stays the player's first input)
        h(
          "div",
          { class: "published-replay-bar" },
          other ? sharedReadout : primary.readout,
          h("label", { class: "published-replay-loop" }, loop, "Loop"),
          skipStops ? h("label", { class: "published-replay-loop" }, skipStops, "Skip stops") : null,
          detailed ? h("button", { class: "chip-button", type: "button", onclick: saveFrame }, "Save frame") : null,
          detailed && document.fullscreenEnabled
            ? h("button", { class: "chip-button", type: "button", onclick: fullscreen }, "Full screen")
            : null,
          unitSelect,
        ),
        detailed
          ? h(
              "div",
              { class: "published-replay-bar published-replay-tools" },
              goToForm,
              loopHere,
              h("button", { class: "chip-button", type: "button", onclick: describe }, "Describe this moment"),
              replay.choices.length
                ? h("button", { class: "chip-button", type: "button", onclick: copyDecision }, "Copy decision")
                : null,
              h(
                "button",
                {
                  class: "chip-button",
                  type: "button",
                  onclick: () => {
                    const { headers, rows } = pathCsv(frames);
                    downloadCsv(`${replay.challenge}-${replay.model}-path.csv`, headers, rows);
                  },
                },
                "Download path CSV",
              ),
              replay.events.length
                ? h(
                    "button",
                    {
                      class: "chip-button",
                      type: "button",
                      onclick: () => {
                        const { headers, rows } = replayEventsCsv(replay.events, (m) => eventLabel(replay, m));
                        downloadCsv(`${replay.challenge}-${replay.model}-events.csv`, headers, rows);
                      },
                    },
                    "Download events CSV",
                  )
                : null,
              toolStatus,
            )
          : null,
      )
    : primary.readout;

  function panel(view, model) {
    const name = MODEL_NAMES[model];
    return h(
      "section",
      { class: "published-replay-driver", "aria-label": name },
      h("h3", {}, name),
      view.verdict,
      view.canvas,
      view.readout,
      view.choice,
      view.event,
    );
  }

  const wrapper = h(
    "div",
    {
      class: "published-replay-player",
      tabindex: interactive ? "0" : null,
      onkeydown: interactive
        ? (ev) => {
            if (
              ev.altKey ||
              ev.ctrlKey ||
              ev.metaKey ||
              ev.defaultPrevented ||
              ev.target?.matches?.("select, input, textarea")
            )
              return;
            if (ev.key === " " && ev.target?.tagName !== "BUTTON") {
              ev.preventDefault();
              togglePlay();
            } else if (ev.key === "ArrowLeft") {
              ev.preventDefault();
              stepTime(ev.shiftKey ? -5 : -1);
            } else if (ev.key === "ArrowRight") {
              ev.preventDefault();
              stepTime(ev.shiftKey ? 5 : 1);
            } else if (ev.target === wrapper && (ev.key === "Home" || ev.key === "End")) {
              ev.preventDefault();
              seek(ev.key === "Home" ? 0 : duration);
            } else if ((ev.key === "," || ev.key === ".") && detailed && replay.choices.length) {
              // (the previous or next logged decision, as the Prev and Next decision buttons do)
              ev.preventDefault();
              stepDecision(ev.key === "," ? -1 : 1);
            } else if ((ev.key === "<" || ev.key === ">") && detailed) {
              // (one recorded frame back or on)
              ev.preventDefault();
              stepFrame(ev.key === "<" ? -1 : 1);
            } else if ((ev.key === "e" || ev.key === "E") && detailed && replay.events.length) {
              ev.preventDefault();
              stepEvent(ev.key === "E" ? -1 : 1);
            } else if ((ev.key === "f" || ev.key === "F") && detailed && flaggedChoices.length) {
              ev.preventDefault();
              stepFlag(ev.key === "F" ? -1 : 1);
            } else if (ev.key === "l" || ev.key === "L") {
              ev.preventDefault();
              loop.checked = !loop.checked;
            } else if (ev.key === "g" && detailed) {
              ev.preventDefault();
              goTo.focus();
            } else if (ev.key === "[" || ev.key === "]") {
              ev.preventDefault();
              changeSpeed(ev.key === "[" ? -1 : 1);
            } else if (/^[0-9]$/.test(ev.key) && !ev.shiftKey) {
              ev.preventDefault();
              seek(digitReplayTime(Number(ev.key), duration));
            }
          }
        : null,
    },
    other ? controls : primary.verdict,
    comparison?.root,
    detailed
      ? h(
          "p",
          { class: "results-note" },
          `${flaggedChoices.length} flagged choices in ${replay.choices.length} logged decisions`,
        )
      : null,
    detailed && flagged.length
      ? h("p", { class: "published-replay-flags results-note" }, `Flagged for: ${flagCountsText(flagged)}`)
      : null,
    detailed
      ? h(
          "p",
          { class: "published-replay-stats results-note" },
          statsLine,
          " ",
          h("button", { class: "chip-button", type: "button", onclick: () => seek(stats.top.t) }, "Go to top speed"),
          " ",
          h(
            "button",
            {
              class: "chip-button",
              type: "button",
              disabled: !(stats.brake.kmh_per_s > 0),
              title: `${stats.brake.kmh_per_s.toFixed(1)} km/h lost per second`,
              onclick: () => seek(stats.brake.t),
            },
            "Go to hardest braking",
          ),
        )
      : null,
    detailed && stops.length
      ? h(
          "details",
          { class: "published-replay-stops" },
          h("summary", {}, `Stops (${stops.length})`),
          h(
            "ul",
            {},
            stops.map((stop) =>
              h(
                "li",
                {},
                h(
                  "button",
                  { type: "button", class: "chip-button", onclick: () => seek(stop.from) },
                  `${stop.from.toFixed(1)} to ${stop.to.toFixed(1)} s · ${stop.seconds.toFixed(1)} s`,
                ),
              ),
            ),
          ),
        )
      : null,
    other
      ? h("div", { class: "published-replay-pair" }, panel(primary, replay.model), panel(secondary, other.model))
      : primary.canvas,
    h(
      "p",
      { class: "published-replay-legend results-note" },
      "Driven car in mint (red tail = braking, amber = signal) · Traffic in white · Dashed line for the planned route",
    ),
    interactive
      ? h(
          "p",
          { class: "published-replay-keys results-note" },
          other
            ? "With the player focused, Space plays or pauses both drives. Use ← and → to step a second, or hold Shift to step five."
            : "Keys with the player focused: Space plays or pauses, ← and → step a second (Shift for five), comma and full stop step between decisions, [ and ] change the speed, 0 to 9 jump to that tenth of the drive, Home and End jump to the ends, e and f go to the next event and flag (Shift for the previous), < and > step one frame, l turns looping on or off, g goes to a typed time.",
        )
      : null,
    other ? null : controls,
    chart ? sparkline : null,
    other ? null : primary.choice,
    other ? null : primary.event,
    context,
    logFilter,
    logList,
  );

  root.replaceChildren(wrapper);
  render(alignedTime ?? initialTime);
  pause();
  return {
    pause,
    render,
    time: () => time,
    speed: () => speedRate,
    looping: () => loop.checked,
    focus: () => play.focus(),
  };
}
