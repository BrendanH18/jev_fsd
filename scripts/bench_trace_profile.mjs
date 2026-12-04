// Profiles how far two traces of the same drive drift apart, by window, signal and measure, so the
// first step at which they differ can be found without reading both traces.
import { angularDistance, traceDecisionDifference, validateTracePair } from "./bench_trace.mjs";
import { checkFiles, commaList, isMain, parseOptions, readJson, writeArtifact } from "./cli_tools.mjs";
import { HELDOUT_SEEDS } from "../static/js/bench/heldout.js";

const SIGNALS = {
  "ego-position": "metres",
  "ego-longitudinal": "metres",
  "ego-lateral": "metres",
  "ego-heading": "radians",
  "ego-speed": "metres/second",
  "traffic-position": "metres",
  "traffic-heading": "radians",
  "traffic-speed": "metres/second",
  "traffic-missing": "actors",
  "traffic-new": "actors",
};
const WINDOWS = ["all", "before-decision", "from-decision", "baseline-moving", "baseline-stopped"];
const MEASURES = {
  observed: "ticks",
  exceeded: "ticks",
  onset: "tick",
  longest: "ticks",
  peak: "signal units",
};
const DEFAULTS = { position: 1e-9, heading: 1e-9, speed: 1e-9, moving: 0.1 };
const USAGE = `Usage: node --experimental-default-type=module scripts/bench_trace_profile.mjs --baseline TRACE --current TRACE [options]
  --list                         list available view IDs without trace inputs
  --window ID[,ID]               select comparison windows
  --signal ID[,ID]               select drift signals
  --measure ID[,ID]              select measurements
  --position-tolerance METRES    default ${DEFAULTS.position}
  --heading-tolerance RADIANS    default ${DEFAULTS.heading}
  --speed-tolerance METRES/SEC   default ${DEFAULTS.speed}
  --moving-speed METRES/SEC      baseline movement threshold (default ${DEFAULTS.moving})
  --output FILE.json[.gz]        save JSON instead of printing it`;

function subset(option, selection, available) {
  if (selection == null) return available;
  for (const id of selection) {
    if (!available.includes(id)) throw new Error(`Unknown --${option} ${id}. Choose from ${available.join(", ")}.`);
  }
  return selection;
}

export function traceProfileViews({ windows, signals, measures } = {}) {
  return subset("window", windows, WINDOWS).flatMap((window) =>
    subset("signal", signals, Object.keys(SIGNALS)).flatMap((signal) =>
      subset("measure", measures, Object.keys(MEASURES)).map((measure) => ({
        id: `${window}/${signal}/${measure}`,
        window,
        signal,
        measure,
        unit: measure === "peak" ? SIGNALS[signal] : MEASURES[measure],
      })),
    ),
  );
}

function thresholdFor(signal, thresholds) {
  switch (SIGNALS[signal]) {
    case "metres":
      return thresholds.position;
    case "radians":
      return thresholds.heading;
    case "metres/second":
      return thresholds.speed;
    default:
      return 0;
  }
}

function refuseHeldout(trace) {
  const { settings, scenario } = trace?.inputs ?? {};
  const idSeed = typeof scenario?.id === "string" ? Number(/^s(\d+)-/.exec(scenario.id)?.[1]) : NaN;
  if (settings?.heldout || HELDOUT_SEEDS.includes(settings?.seed) || HELDOUT_SEEDS.includes(idSeed)) {
    throw new Error("Trace profiles require tuned drives. Held-out traces cannot be inspected.");
  }
}

function compareSources(baseline, current) {
  const fullCommit = (capture) =>
    typeof capture?.source_commit === "string" && /^[a-f0-9]{40}$/.test(capture.source_commit);
  let status = "unknown";
  if (fullCommit(baseline) && fullCommit(current)) {
    if (baseline.source_commit !== current.source_commit) status = "different";
    else if (baseline.source_dirty === false && current.source_dirty === false) status = "matched";
  }
  return { status, baseline: baseline ?? null, current: current ?? null };
}

function collectSamples(left, right) {
  const dx = right.ego.x - left.ego.x;
  const dy = right.ego.y - left.ego.y;
  const cos = Math.cos(left.ego.heading);
  const sin = Math.sin(left.ego.heading);
  const samples = {
    "ego-position": Math.hypot(dx, dy),
    "ego-longitudinal": Math.abs(dx * cos + dy * sin),
    "ego-lateral": Math.abs(dx * sin - dy * cos),
    "ego-heading": angularDistance(left.ego.heading, right.ego.heading),
    "ego-speed": Math.abs(left.ego.speed - right.ego.speed),
    "traffic-position": null,
    "traffic-heading": null,
    "traffic-speed": null,
    "traffic-missing": 0,
    "traffic-new": 0,
  };
  const witnesses = {};
  const currentActors = new Map(right.traffic.map((actor) => [actor.id, actor]));
  const keepMax = (signal, value, id) => {
    if (!Number.isFinite(value)) throw new Error(`Trace poses overflow for ${signal}.`);
    if (samples[signal] === null || value > samples[signal]) {
      samples[signal] = value;
      witnesses[signal] = id;
    }
  };
  for (const actor of left.traffic) {
    const current = currentActors.get(actor.id);
    if (current === undefined) {
      samples["traffic-missing"]++;
      continue;
    }
    currentActors.delete(actor.id);
    keepMax("traffic-position", Math.hypot(current.x - actor.x, current.y - actor.y), actor.id);
    keepMax("traffic-heading", angularDistance(actor.heading, current.heading), actor.id);
    keepMax("traffic-speed", Math.abs(current.speed - actor.speed), actor.id);
  }
  samples["traffic-new"] = currentActors.size;
  return { samples, witnesses };
}

function record(stats, value, actor, tick) {
  if (value === null) return;
  if (!Number.isFinite(value)) throw new Error("Trace poses overflow.");
  stats.observed++;
  if (stats.peak === null || value > stats.peak.value) {
    stats.peak = { value, tick, ...(actor === undefined ? {} : { actor }) };
  }
  if (value <= stats.threshold) return;
  stats.exceeded++;
  stats.onset ??= tick;
  if (stats.lastExceeded !== tick - 1) stats.streakStart = tick;
  stats.lastExceeded = tick;
  const ticks = tick - stats.streakStart + 1;
  if (ticks > (stats.longest?.ticks ?? 0)) stats.longest = { fromTick: stats.streakStart, toTick: tick, ticks };
}

export function profileTraceDrift(baseline, current, selection = {}, overrides = {}) {
  refuseHeldout(baseline);
  refuseHeldout(current);
  validateTracePair(baseline, current, true);
  const thresholds = { ...DEFAULTS, ...overrides };
  if (Object.values(thresholds).some((value) => !Number.isFinite(value) || value < 0)) {
    throw new Error("Profile thresholds must be finite nonnegative numbers.");
  }
  const views = traceProfileViews(selection);
  const windows = new Map();
  for (const { window, signal } of views) {
    if (!windows.has(window)) windows.set(window, new Map());
    const signals = windows.get(window);
    if (signals.has(signal)) continue;
    signals.set(signal, {
      threshold: thresholdFor(signal, thresholds),
      observed: 0,
      exceeded: 0,
      onset: null,
      longest: null,
      peak: null,
    });
  }
  const windowTicks = Object.fromEntries(WINDOWS.map((window) => [window, 0]));
  let firstDecisionDifference = null;
  const sharedTicks = Math.min(baseline.steps.length, current.steps.length);
  for (let tick = 0; tick < sharedTicks; tick++) {
    const left = baseline.steps[tick];
    const right = current.steps[tick];
    if (firstDecisionDifference === null) {
      const difference = traceDecisionDifference(left.decision, right.decision);
      if (difference) firstDecisionDifference = { tick, ...difference };
    }
    const phases = [
      "all",
      firstDecisionDifference === null ? "before-decision" : "from-decision",
      Math.abs(left.ego.speed) > thresholds.moving ? "baseline-moving" : "baseline-stopped",
    ];
    const { samples, witnesses } = collectSamples(left, right);
    for (const phase of phases) {
      windowTicks[phase]++;
      for (const [signal, stats] of windows.get(phase) ?? []) {
        record(stats, samples[signal], witnesses[signal], tick);
      }
    }
  }
  return {
    format: "jev-trace-profile/1",
    scenario: baseline.inputs.scenario.id,
    map_sha: baseline.inputs.map_sha ?? null,
    runtimes: [baseline.runtime ?? null, current.runtime ?? null],
    sourceComparison: compareSources(baseline.source, current.source),
    results: [baseline.result, current.result],
    sharedTicks,
    baselineOnlyTicks: baseline.steps.length - sharedTicks,
    currentOnlyTicks: current.steps.length - sharedTicks,
    firstDecisionDifference,
    windowTicks,
    thresholds,
    views: views.map((view) => {
      const stats = windows.get(view.window).get(view.signal);
      return { ...view, threshold: stats.threshold, observedTicks: stats.observed, value: stats[view.measure] };
    }),
  };
}

if (isMain(import.meta.url)) {
  try {
    const { help, args } = parseOptions(
      process.argv.slice(2),
      [
        "baseline",
        "current",
        "window",
        "signal",
        "measure",
        "output",
        "position-tolerance",
        "heading-tolerance",
        "speed-tolerance",
        "moving-speed",
      ],
      ["list"],
    );
    if (help) {
      console.log(USAGE);
    } else {
      const selection = {
        windows: commaList("window", args.window),
        signals: commaList("signal", args.signal),
        measures: commaList("measure", args.measure),
      };
      const overrides = {};
      for (const [key, option] of Object.entries({
        position: "position-tolerance",
        heading: "heading-tolerance",
        speed: "speed-tolerance",
        moving: "moving-speed",
      })) {
        if (args[option] === undefined) continue;
        overrides[key] = args[option].trim() ? Number(args[option]) : NaN;
      }
      if (args.list && (args.baseline || args.current || Object.keys(overrides).length)) {
        throw new Error("--list accepts view filters and --output.");
      }
      if (!args.list && (!args.baseline || !args.current)) throw new Error("Supply --baseline and --current.");
      if (args.output) {
        if (!/\.json(?:\.gz)?$/.test(args.output)) throw new Error("--output must end in .json or .json.gz.");
        checkFiles({ baseline: args.baseline }, { output: args.output });
        checkFiles({ current: args.current }, { output: args.output });
      }
      const report = args.list
        ? { format: "jev-trace-profile-catalog/1", views: traceProfileViews(selection) }
        : profileTraceDrift(readJson(args.baseline), readJson(args.current), selection, overrides);
      const output = `${JSON.stringify(report, null, 2)}\n`;
      if (args.output) writeArtifact(args.output, output, { gzip: args.output.endsWith(".gz") });
      else process.stdout.write(output);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
