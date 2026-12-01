// Compare raw City interaction soak shards without rerunning any routes.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { checkMode, commaList, isMain, parseOptions, readJson } from "./cli_tools.mjs";
import { classifyResults, soakPlan } from "./soak.mjs";

const { benchmarkConfig } = await import("../static/js/bench/options.js");

const SHARDS = 8;
const BUDGET = 32 * 1024 ** 2;
const FORMAT = "jev-soak-history/1";
const REPORT_NAMES = ["soak.json", "soak.json.gz"];
const ROUTE_TAGS = ["length_m", "signals", "stops", "lefts", "rights"];
const TASKS = Array.from({ length: SHARDS }, (_, shard) =>
  soakPlan({ shard, shards: SHARDS }).map((task) => ({ ...task, shard })),
).flat();
const VIEWS = {
  "artifact-coverage": "Which weeks supplied readable shard and configuration evidence",
  "route-coverage": "Which planned drives have a recorded result each week",
  "drive-verdicts": "Passing and failing drives under the full benchmark verdict",
  "harness-errors": "Configurations that stopped or failed outside the simulation",
  "simulation-errors": "Drives that threw a simulation error",
  "deadlocks-and-timeouts": "Drives that deadlocked or failed to arrive",
  collisions: "Drives that collided and their recorded collision counts",
  "rule-audits": "Drives that received each non-collision audit verdict",
  "recurring-failures": "Comparable repeated route-and-reason pairs across the supplied weeks",
  "latest-changes": "Comparable route and reason changes between the two latest supplied weeks",
};

function expectedRoutes(task) {
  return Array.from({ length: task.count }, (_, i) => `s${task.seed}-${i + 1}`);
}

function compareValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function parseShard(file) {
  const data = readJson(file, { maxBytes: BUDGET });
  if (
    data?.schema !== 1 ||
    data.shards !== SHARDS ||
    !Number.isInteger(data.shard) ||
    data.shard < 0 ||
    data.shard >= SHARDS ||
    !Array.isArray(data.runs) ||
    !Array.isArray(data.skipped ?? [])
  )
    throw new Error(`Expected a schema-1 soak shard from the ${SHARDS}-shard weekly plan: ${file}`);
  if (data.heldout || data.slice) throw new Error("Only tuned weekly soak shards can be used.");
  const runs = new Map();
  const skipped = new Set();
  for (const run of data.runs) {
    if (
      !run ||
      typeof run.id !== "string" ||
      !run.id.trim() ||
      runs.has(run.id) ||
      run.id.startsWith("heldout/") ||
      run.heldout ||
      run.config?.heldout
    )
      throw new Error("Expected distinct IDs for tuned configurations.");
    runs.set(run.id, run);
  }
  for (const id of data.skipped ?? []) {
    if (typeof id !== "string" || !id.trim() || id.startsWith("heldout/") || runs.has(id) || skipped.has(id))
      throw new Error("Expected distinct skipped configuration IDs that did not run.");
    skipped.add(id);
  }
  return { shard: data.shard, runs, skipped };
}

function filesIn(directory) {
  return REPORT_NAMES.map((name) => join(directory, name)).filter((file) => statSync(file, { throwIfNoEntry: false }));
}

function loadShards(path) {
  const shards = new Map();
  const add = (files, expected) => {
    if (!files.length) return;
    try {
      if (files.length > 1) throw new Error("Multiple soak files claim the same artifact.");
      const shard = parseShard(files[0]);
      if (expected !== undefined && expected !== shard.shard)
        throw new Error("The reported shard index differs from the artifact directory.");
      if (shards.has(shard.shard)) throw new Error("Multiple artifacts claim the same shard.");
      shards.set(shard.shard, shard);
    } catch (error) {
      if (expected === undefined) throw error;
      shards.set(expected, { error: error.message });
    }
  };
  if (!statSync(path).isDirectory()) add([path]);
  else {
    add(filesIn(path));
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const shard = /^soak-([0-7])$/.exec(entry.name)?.[1];
      if (shard !== undefined && entry.isDirectory()) add(filesIn(join(path, entry.name)), Number(shard));
    }
  }
  return shards;
}

function routeEvidence(records, expected) {
  if (!Array.isArray(records) || !records.length) throw new Error("Expected recorded route results.");
  const routes = new Map();
  let unexpected = 0;
  const ids = new Set();
  for (const record of records) {
    const { id, arrived, collisions, deadlocks, failures, pass, simulation_error: error, tags } = record ?? {};
    if (typeof id !== "string" || !id.trim() || ids.has(id)) throw new Error("Repeated or missing route ID.");
    ids.add(id);
    if (!expected.includes(id)) {
      unexpected++;
      continue;
    }
    if (
      typeof arrived !== "boolean" ||
      typeof pass !== "boolean" ||
      !Number.isSafeInteger(collisions) ||
      collisions < 0 ||
      !Number.isSafeInteger(deadlocks) ||
      deadlocks < 0 ||
      !Array.isArray(failures) ||
      failures.some((reason) => typeof reason !== "string" || !reason.trim()) ||
      pass !== (failures.length === 0) ||
      (error !== undefined && (typeof error !== "string" || !error.trim()))
    )
      throw new Error(`Malformed route result: ${id}`);
    if (record.stopped) continue;
    const values = ROUTE_TAGS.map((name) => tags?.[name]);
    const profile = values.every((value) => Number.isFinite(value) && value >= 0) ? values : null;
    routes.set(id, {
      id,
      pass,
      arrived,
      collisions,
      deadlocks,
      failures: [...new Set(failures)].sort(),
      simulation_error: error,
      profile,
    });
  }
  return { routes, unexpected };
}

function observed(date, shards, task) {
  const shard = shards.get(task.shard);
  if (!shard) return { date, status: "missing_artifact" };
  if (shard.error) return { date, status: "unreadable_artifact", detail: shard.error };
  const run = shard.runs.get(task.id);
  if (!run) return { date, status: shard.skipped.has(task.id) ? "skipped" : "absent" };
  if (run.harness_error || run.stopped) return { date, status: "harness_error", stopped: Boolean(run.stopped) };
  const config = run.config;
  if (!config || typeof config !== "object" || Array.isArray(config))
    return { date, status: "incompatible", differences: ["config"] };
  const expected = {
    map: task.map,
    seed: task.seed,
    count: task.count,
    weather: "dry",
    brain: "rules",
    mode: "lockstep",
    npcs: 40,
    track: "guarded",
    hour: 15.5,
    park: false,
    without: [],
    ...benchmarkConfig({ features: "city", cover: task.options.cover }),
  };
  const actual = { track: "guarded", hour: 15.5, park: false, without: [], ...config };
  const differences = Object.entries(expected)
    .filter(([key, value]) => !compareValue(actual[key], value))
    .map(([key]) => key);
  if (task.options.cover === undefined && actual.cover !== undefined) differences.push("cover");
  if (typeof config.engine !== "string" || !config.engine.startsWith("node ")) differences.push("engine");
  if (differences.length) return { date, status: "incompatible", differences };
  try {
    const fingerprint = run.fingerprints;
    if (fingerprint && ![fingerprint.map, fingerprint.routes].every((value) => /^[a-f0-9]{16}$/.test(value ?? "")))
      throw new Error("Invalid map or route fingerprint.");
    const context = {
      engine: config.engine,
      pack: config.pack ?? null,
      bbox: config.bbox ?? null,
      suite_version: run.suite_version ?? null,
      map: fingerprint?.map ?? null,
      routes: fingerprint?.routes ?? null,
    };
    return { date, status: "reported", context, ...routeEvidence(run.results, expectedRoutes(task)) };
  } catch (error) {
    return { date, status: "incompatible", detail: error.message };
  }
}

function recurringFailures(reported) {
  const groups = new Map();
  for (const { date, context, routes } of reported) {
    for (const route of routes.values()) {
      if (!context.routes && !route.profile) continue;
      const key = JSON.stringify([context, route.id, context.routes ? null : route.profile]);
      const group = groups.get(key) ?? { id: route.id, context, observed: [], reasons: new Map() };
      groups.set(key, group);
      group.observed.push(date);
      for (const reason of issueReasons(route)) {
        const dates = group.reasons.get(reason) ?? [];
        dates.push(date);
        group.reasons.set(reason, dates);
      }
    }
  }
  return [...groups.values()].flatMap(({ id, context, observed, reasons }) =>
    [...reasons]
      .filter(([, dates]) => dates.length > 1)
      .map(([reason, failed_weeks]) => ({
        id,
        reason,
        context,
        match: context.routes ? "fingerprint" : "route-tags",
        observed_weeks: observed,
        failed_weeks,
      })),
  );
}

function issueReasons(route) {
  const { failures, simulation_error, collisions, arrived, deadlocks } = route;
  const reasons = new Set(failures);
  if (simulation_error) reasons.add("simulation error");
  if (collisions) reasons.add("collision");
  if (deadlocks && arrived) reasons.add("deadlock override");
  if (!arrived && (deadlocks || !simulation_error) && !reasons.has("timeout")) reasons.add("stuck");
  return [...reasons].sort();
}

function latestChanges(weeks, routeIds) {
  if (weeks.length < 2) return { status: "needs_two_weeks" };
  const [before, after] = weeks.slice(-2);
  const pair = { before: before.date, after: after.date };
  if (before.status !== "reported" || after.status !== "reported")
    return { ...pair, status: "coverage_gap", before_status: before.status, after_status: after.status };
  const differences = Object.entries(before.context)
    .filter(([key, value]) => !compareValue(value, after.context[key]))
    .map(([key]) => key);
  if (differences.length) return { ...pair, status: "changed_conditions", differences };
  const matched = [],
    unmatched = [],
    newly_failing = [],
    recovered = [],
    reason_changes = [];
  for (const id of routeIds) {
    const left = before.routes.get(id);
    const right = after.routes.get(id);
    if (!left || !right) {
      unmatched.push({ id, reason: left ? "missing_in_current" : right ? "missing_in_previous" : "missing_in_both" });
    } else if (!before.context.routes && (!left.profile || !compareValue(left.profile, right.profile))) {
      unmatched.push({ id, reason: !left.profile || !right.profile ? "missing_route_tags" : "changed_route_tags" });
    } else {
      matched.push(id);
      const previousReasons = issueReasons(left);
      const currentReasons = issueReasons(right);
      if (left.pass && !right.pass) newly_failing.push(id);
      if (!left.pass && right.pass) recovered.push(id);
      const added = currentReasons.filter((reason) => !previousReasons.includes(reason));
      const removed = previousReasons.filter((reason) => !currentReasons.includes(reason));
      if (added.length || removed.length) reason_changes.push({ id, added, removed });
    }
  }
  return {
    ...pair,
    status: matched.length ? "compared" : "no_comparable_routes",
    match: before.context.routes ? "fingerprint" : "route-tags",
    matched,
    unmatched,
    newly_failing,
    recovered,
    reason_changes,
  };
}

function taskReport(task, weeks, views) {
  const observations = weeks.map(({ date, shards }) => observed(date, shards, task));
  const routeIds = expectedRoutes(task);
  const reported = observations
    .filter(({ status }) => status === "reported")
    .map((row) => {
      const records = [...row.routes.values()];
      return { ...row, records, categories: classifyResults(records) };
    });
  const byWeek = (view) => reported.map(({ date, ...record }) => ({ date, ...view(record) }));
  const projections = {
    "artifact-coverage": () =>
      observations.map(({ date, status, differences, detail }) => ({
        date,
        status,
        ...(differences ? { differences } : {}),
        ...(detail ? { detail } : {}),
      })),
    "route-coverage": () =>
      observations.map(({ date, status, routes, unexpected }) => ({
        date,
        status,
        expected: routeIds,
        observed: [...(routes?.keys() ?? [])],
        missing: routeIds.filter((id) => !routes?.has(id)),
        ...(unexpected !== undefined ? { unexpected } : {}),
      })),
    "drive-verdicts": () =>
      byWeek(({ records }) => ({
        passed: records.filter(({ pass }) => pass).map(({ id }) => id),
        failed: records.filter(({ pass }) => !pass).map(({ id }) => id),
      })),
    "harness-errors": () =>
      observations.filter(({ status }) => status === "harness_error").map(({ date, stopped }) => ({ date, stopped })),
    "simulation-errors": () => byWeek(({ categories }) => ({ drives: categories.throws })),
    "deadlocks-and-timeouts": () =>
      byWeek(({ categories, routes }) => ({
        drives: categories.stuck.map((id) => ({
          id,
          deadlocks: routes.get(id).deadlocks,
          arrived: routes.get(id).arrived,
        })),
      })),
    collisions: () =>
      byWeek(({ categories, routes }) => ({
        drives: categories.collisions.map((id) => ({ id, count: routes.get(id).collisions })),
      })),
    "rule-audits": () => byWeek(({ categories }) => ({ drives: categories.audits })),
    "recurring-failures": () => recurringFailures(reported),
    "latest-changes": () => latestChanges(observations, routeIds),
  };
  const latest = observations.at(-1);
  return {
    id: task.id,
    map: task.map,
    seed: task.seed,
    shard: task.shard,
    latest_complete: latest.status === "reported" && latest.routes.size === routeIds.length && latest.unexpected === 0,
    latest_with_issues:
      latest.status === "reported"
        ? [...latest.routes.values()].filter((route) => issueReasons(route).length).length
        : null,
    views: Object.fromEntries(views.map((name) => [name, projections[name]()])),
  };
}

function parseWeeks(raw) {
  const byDate = new Map();
  const sources = new Set();
  for (const item of commaList("weeks", raw) ?? []) {
    const [, date, path] = /^(\d{4}-\d\d-\d\d)=(.+)$/.exec(item) ?? [];
    const timestamp = Date.parse(date);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date)
      throw new Error("Each week must be a real YYYY-MM-DD date followed by =PATH.");
    if (byDate.has(date)) throw new Error(`Repeated week ${date}.`);
    const source = realpathSync(path);
    if (sources.has(source)) throw new Error(`The same artifact path was supplied for multiple weeks: ${path}`);
    sources.add(source);
    byDate.set(date, source);
  }
  if (!byDate.size) throw new Error("Specify at least one --weeks DATE=PATH.");
  return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, path]) => ({ date, shards: loadShards(path) }));
}

function selection(name, raw, all) {
  const selected = commaList(name, raw) ?? all;
  const unknown = selected.filter((key) => !all.includes(key));
  if (unknown.length) throw new Error(`Unknown ${name}: ${unknown.join(", ")}.`);
  return selected;
}

function display(report) {
  for (const { id, views } of report.configurations) {
    console.log(id);
    for (const [name, evidence] of Object.entries(views)) console.log(`  ${name} ${JSON.stringify(evidence)}`);
  }
}

function main(argv) {
  const { args, help } = parseOptions(argv, ["weeks", "config", "view", "check"], ["catalog", "json"]);
  if (help) {
    console.log(`Usage: node --experimental-default-type=module scripts/soak_history.mjs --weeks DATE=PATH[,DATE=PATH...] [options]
  --config ID[,ID...]        choose configurations from the weekly plan
  --view VIEW[,VIEW...]      select diagnostics for each chosen configuration
  --catalog                 list configurations and their evidence views without input
  --json                    output structured JSON
  --check coverage|clean    require complete latest-week coverage, or also no recorded drive issues`);
    return 0;
  }
  checkMode(args.check, ["coverage", "clean"]);
  const picked = selection(
    "config",
    args.config,
    TASKS.map(({ id }) => id),
  );
  const views = selection("view", args.view, Object.keys(VIEWS));
  const tasks = picked.map((id) => TASKS.find((task) => task.id === id));
  if (args.catalog) {
    if (args.weeks || args.check) throw new Error("--catalog does not use --weeks or --check.");
    const entries = tasks.flatMap(({ id }) => views.map((view) => ({ id, view, description: VIEWS[view] })));
    console.log(
      args.json
        ? JSON.stringify(entries, null, 2)
        : entries.map(({ id, view, description }) => `${id} ${view}  ${description}`).join("\n"),
    );
    return 0;
  }
  const weeks = parseWeeks(args.weeks);
  const configurations = tasks.map((task) => taskReport(task, weeks, views));
  const report = { format: FORMAT, weeks: weeks.map(({ date }) => date), configurations };
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else display(report);
  if (!args.check) return 0;
  return configurations.every((row) => row.latest_complete && (args.check !== "clean" || row.latest_with_issues === 0))
    ? 0
    : 1;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
