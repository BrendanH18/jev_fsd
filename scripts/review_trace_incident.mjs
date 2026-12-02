// Inspect observed episodes in one tuned benchmark capture without running the simulation.
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";
import { validateTracePair } from "./bench_trace.mjs";
import { checkFiles, isMain, parseOptions, wholeNumber, writeArtifact } from "./cli_tools.mjs";
import { readArtifactJson } from "./recording_artifacts.mjs";

const FORMAT = "jev-benchmark-trace-incident/1";
const HZ = 60;
const KINDS = ["decision-change", "decision-gap", "braking", "stopped", "near-traffic"];
const FIELDS = ["motion", "choice", "headlights"];
const DEFAULTS = { braking: 3, stopped: 0.1, near: 5, radius: 24, stride: 1, limit: 30 };
const USAGE = `Usage: node --experimental-default-type=module scripts/review_trace_incident.mjs --trace TRACE.json[.gz]
  --at TICK                  center the telemetry window on an absolute simulation tick
  --incident KIND:N          center on a one-based episode, for example braking:1
  --radius TICKS             show context on each side (default 24)
  --stride TICKS             sample the displayed window while keeping its bounds and anchor
  --limit ROWS               bound the incident and actor lists (default 30)
  --braking M/S²             speed-decrease threshold (default 3)
  --stopped M/S              standstill speed threshold (default 0.1)
  --near METRES              near-traffic position threshold (default 5)
  --actor ID                 focus traffic inspection on this exact string ID
  --actor-number ID          focus traffic inspection on this exact numeric ID
  --output FILE.json[.gz]    save JSON instead of printing it

Episode kinds: ${KINDS.join(", ")}. Without a selector the window starts at tick 0.
`;

function validateInput(trace) {
  const { settings, scenario } = trace?.inputs ?? {};
  const seeds = [settings?.seed, ...(Array.isArray(settings?.seeds) ? settings.seeds : [])];
  if (typeof scenario?.id === "string") seeds.push(/^s(\d+)-/.exec(scenario.id)?.[1]);
  if (
    settings?.heldout ||
    seeds.some((seed) => (typeof seed === "string" || typeof seed === "number") && HELDOUT_SEEDS.includes(Number(seed)))
  )
    throw new Error("Incident review requires a tuned benchmark trace.");
  // Reuse the capture schema applied by the comparator.
  validateTracePair(trace, trace, true);
}

function round(value) {
  if (!Number.isFinite(value)) throw new Error("A derived telemetry measurement exceeds the numeric range.");
  return Number(value.toFixed(6));
}
const time = (tick) => round(tick / HZ);
const delta = (before, after) => round(after - before);
const absSpeed = (step) => Math.abs(step.ego.speed);
const distance = (ego, actor) => Math.hypot(actor.x - ego.x, actor.y - ego.y);
const deceleration = (before, after) => (absSpeed(before) - absSpeed(after)) * HZ;
const idOrder = (a, b) => (a === b ? 0 : typeof a === typeof b ? (a < b ? -1 : 1) : typeof a === "number" ? -1 : 1);

function span(tick) {
  return { from_tick: tick, to_tick: tick, ticks: 1 };
}

function extend(run, tick) {
  run.to_tick = tick;
  run.ticks++;
}

function addSample(episodes, kind, tick, measurement, prefer, actor) {
  const last = episodes.get(kind).at(-1);
  const replacement = { tick, value: measurement, ...(actor === undefined ? {} : { actor }) };
  if (last?.to_tick === tick - 1) {
    extend(last, tick);
    if (prefer(measurement, last.extreme.value)) last.extreme = replacement;
  } else episodes.get(kind).push({ ...span(tick), extreme: replacement });
}

function decisionEpisode(episodes, before, after, tick) {
  if (!before || !after) return;
  const fields = FIELDS.filter((field) => (before[field] ?? null) !== (after[field] ?? null));
  if (fields.length) episodes.get("decision-change").push({ ...span(tick), fields, previous: before, current: after });
  const countChange = after.count - before.count;
  if (countChange < 0 || countChange > 1)
    episodes.get("decision-gap").push({ ...span(tick), previous_count: before.count, current_count: after.count });
}

function nearestActor(ego, traffic, focus) {
  let nearest = null;
  for (const actor of traffic) {
    if (focus !== undefined && actor.id !== focus) continue;
    const metres = distance(ego, actor);
    if (!Number.isFinite(metres)) throw new Error("Traffic separation overflows the recorded coordinate range.");
    if (nearest === null || metres < nearest.metres || (metres === nearest.metres && idOrder(actor.id, nearest.id) < 0))
      nearest = { id: actor.id, metres };
  }
  return nearest;
}

function trackPresence(history, id, tick) {
  const spans = history.get(id);
  if (!spans) history.set(id, [span(tick)]);
  else {
    const last = spans.at(-1);
    if (last.to_tick === tick - 1) extend(last, tick);
    else spans.push(span(tick));
  }
}

function collect(trace, options) {
  const episodes = new Map(KINDS.map((kind) => [kind, []]));
  const unknown = [];
  const history = new Map();
  const higher = (a, b) => a > b;
  const lower = (a, b) => a < b;
  let firstDecisionTick = null;
  let lastDecisionTick = null;
  for (const [tick, step] of trace.steps.entries()) {
    const prior = trace.steps[tick - 1];
    if (prior) {
      decisionEpisode(episodes, prior.decision, step.decision, tick);
      const braking = deceleration(prior, step);
      if (!Number.isFinite(braking)) throw new Error(`Speed change overflows at tick ${tick}.`);
      if (braking >= options.braking) addSample(episodes, "braking", tick, braking, higher);
    }
    if (absSpeed(step) <= options.stopped) addSample(episodes, "stopped", tick, absSpeed(step), lower);
    if (step.decision === null) {
      const current = unknown.at(-1);
      if (current?.to_tick === tick - 1) extend(current, tick);
      else unknown.push(span(tick));
    } else {
      firstDecisionTick ??= tick;
      lastDecisionTick = tick;
    }
    const closest = nearestActor(step.ego, step.traffic, options.actor);
    if (closest && closest.metres <= options.near)
      addSample(episodes, "near-traffic", tick, closest.metres, lower, closest.id);
    for (const { id } of step.traffic) trackPresence(history, id, tick);
  }
  return { episodes, unknown, history, firstDecisionTick, lastDecisionTick };
}

function incidents(episodes) {
  return [...episodes]
    .flatMap(([kind, runs]) =>
      runs.map(({ extreme, ...episode }, i) => ({
        ...episode,
        id: `${kind}:${i + 1}`,
        kind,
        anchor_tick: extreme?.tick ?? episode.from_tick,
        ...(extreme ? { extreme: { ...extreme, value: round(extreme.value) } } : {}),
      })),
    )
    .sort((a, b) => a.anchor_tick - b.anchor_tick || a.kind.localeCompare(b.kind));
}

function actorPresence(history, end, limit, focus) {
  const describe = (id, runs) => {
    const present = runs.reduce((total, run) => total + run.ticks, 0);
    const gaps = runs.slice(1, limit + 1).map((run, index) => {
      const from = runs[index].to_tick + 1;
      return { from_tick: from, to_tick: run.from_tick - 1, ticks: run.from_tick - from };
    });
    return {
      id,
      present_ticks: present,
      absent_ticks: end + 1 - present,
      first_tick: runs[0].from_tick,
      last_tick: runs.at(-1).to_tick,
      internal_gaps: runs.length - 1,
      gaps,
      spans: runs.slice(0, limit),
    };
  };
  return {
    actor_count: history.size,
    actors: [...history.keys()]
      .sort(idOrder)
      .slice(0, limit)
      .map((id) => describe(id, history.get(id))),
    ...(focus === undefined ? {} : { selected: describe(focus, history.get(focus)) }),
  };
}

function actorSample(steps, tick, id) {
  const { ego, traffic } = steps[tick];
  const actor = traffic.find((item) => item.id === id);
  if (!actor) return null;
  const dx = actor.x - ego.x;
  const dy = actor.y - ego.y;
  const cos = Math.cos(ego.heading);
  const sin = Math.sin(ego.heading);
  const metres = distance(ego, actor);
  const prior = steps[tick - 1];
  const before = prior?.traffic.find((item) => item.id === id);
  return {
    ...actor,
    distance_m: round(metres),
    forward_m: round(dx * cos + dy * sin),
    right_m: round(dx * sin - dy * cos),
    radial_closing_mps: before ? round((distance(prior.ego, before) - metres) * HZ) : null,
  };
}

function sampleWindow(steps, tick, radius, stride, actor) {
  const from = Math.max(0, tick - radius);
  const to = Math.min(steps.length - 1, tick + radius);
  const displayed = new Set([from, tick, to]);
  for (let index = from; index <= to; index += stride) displayed.add(index);
  const ticks = [...displayed]
    .sort((a, b) => a - b)
    .map((index) => {
      const { ego, decision, traffic } = steps[index];
      const previous = steps[index - 1];
      const closest = nearestActor(ego, traffic);
      return {
        tick: index,
        time_s: time(index),
        ego,
        signed_speed_change_mps: previous ? delta(previous.ego.speed, ego.speed) : null,
        decision,
        captured_actors: traffic.length,
        nearest_traffic: closest ? { id: closest.id, distance_m: round(closest.metres) } : null,
        ...(actor === undefined ? {} : { selected_actor: actorSample(steps, index, actor) }),
      };
    });
  return {
    from_tick: from,
    to_tick: to,
    captured_ticks: to - from + 1,
    omitted_by_stride: to - from + 1 - ticks.length,
    ticks,
  };
}

export function reviewTraceIncident(trace, options = {}) {
  validateInput(trace);
  options = { ...DEFAULTS, ...options };
  if (options.at !== undefined && options.incident !== undefined) throw new Error("Choose one of --at and --incident.");
  const end = trace.steps.length - 1;
  if (options.at !== undefined && options.at > end) throw new Error(`--at exceeds the last captured tick (${end}).`);
  const { episodes, unknown, history, firstDecisionTick, lastDecisionTick } = collect(trace, options);
  if (options.actor !== undefined && !history.has(options.actor))
    throw new Error(`Traffic actor ${JSON.stringify(options.actor)} is absent from this capture.`);
  const found = incidents(episodes);
  const selected = options.incident === undefined ? null : found.find(({ id }) => id === options.incident);
  if (options.incident !== undefined && !selected)
    throw new Error(`Unknown incident ${options.incident} in this capture.`);
  const tick = selected?.anchor_tick ?? options.at ?? 0;
  const actor = options.actor ?? selected?.extreme?.actor;
  const shown = found.slice(0, options.limit);
  if (selected && shown.length && !shown.some(({ id }) => id === selected.id)) shown[shown.length - 1] = selected;
  return {
    format: FORMAT,
    scenario: trace.inputs.scenario.id,
    settings: trace.inputs.settings ?? null,
    map_sha: trace.inputs.map_sha ?? null,
    runtime: trace.runtime ?? null,
    source: trace.source ?? null,
    result: trace.result,
    captured: { first_tick: 0, last_tick: end, samples: trace.steps.length, tick_hz: HZ },
    thresholds: { braking_mps2: options.braking, stopped_mps: options.stopped, near_m: options.near },
    anchor: { tick, time_s: time(tick), incident: selected?.id ?? null, focus_actor: actor ?? null },
    incidents: {
      total: found.length,
      counts: Object.fromEntries([...episodes].map(([kind, runs]) => [kind, runs.length])),
      shown,
    },
    decisions: {
      first_tick: firstDecisionTick,
      last_tick: lastDecisionTick,
      unknown_ticks: unknown.reduce((sum, item) => sum + item.ticks, 0),
      unknown_spans_total: unknown.length,
      unknown_spans: unknown.slice(0, options.limit),
    },
    traffic: actorPresence(history, end, options.limit, actor),
    window: sampleWindow(trace.steps, tick, options.radius, options.stride, actor),
  };
}

function numeric(value, option, defaultValue) {
  if (value === undefined) return defaultValue;
  const parsed = value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(parsed) || parsed < 0 || (option === "braking" && parsed === 0))
    throw new Error(`--${option} needs a ${option === "braking" ? "positive" : "nonnegative"} finite number.`);
  return parsed;
}

function actorId(args) {
  const raw = args["actor-number"];
  if (raw === undefined) return args.actor;
  if (args.actor !== undefined) throw new Error("Choose one of --actor and --actor-number.");
  if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)))
    throw new Error("--actor-number needs a safe integer ID.");
  return Number(raw);
}

function main(argv) {
  const { help, args } = parseOptions(argv, [
    "trace",
    "at",
    "incident",
    "radius",
    "stride",
    "limit",
    "braking",
    "stopped",
    "near",
    "actor",
    "actor-number",
    "output",
  ]);
  if (help) {
    console.log(USAGE);
    return;
  }
  if (!args.trace) throw new Error("--trace is required. Use --help for usage.");
  if (args.output) {
    if (!/\.json(?:\.gz)?$/.test(args.output)) throw new Error("--output must end in .json or .json.gz.");
    checkFiles({ trace: args.trace }, { output: args.output });
  }
  const options = {
    actor: actorId(args),
    at: args.at === undefined ? undefined : wholeNumber("at", args.at, 0),
    incident: args.incident,
    radius: wholeNumber("radius", args.radius, DEFAULTS.radius, { max: 10000 }),
    stride: wholeNumber("stride", args.stride, DEFAULTS.stride, { min: 1 }),
    limit: wholeNumber("limit", args.limit, DEFAULTS.limit, { max: 10000 }),
    braking: numeric(args.braking, "braking", DEFAULTS.braking),
    stopped: numeric(args.stopped, "stopped", DEFAULTS.stopped),
    near: numeric(args.near, "near", DEFAULTS.near),
  };
  const report = reviewTraceIncident(readArtifactJson(args.trace), options);
  const output = `${JSON.stringify(report, null, 2)}\n`;
  if (args.output) writeArtifact(args.output, output, { gzip: args.output.endsWith(".gz") });
  else process.stdout.write(output);
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
