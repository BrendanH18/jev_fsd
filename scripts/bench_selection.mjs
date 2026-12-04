// Route selection shared by the benchmark tools: the --min- and --max- ranges on a route's length,
// signals, stops and turns, the only, skip, limit and start-at selection, and the coverage a
// selection leaves of the generated suite.
import { matchesGlob } from "node:path";
import { wholeNumber } from "./cli_tools.mjs";

const TAGS = Object.freeze({
  length: "length_m",
  signals: "signals",
  stops: "stops",
  lefts: "lefts",
  rights: "rights",
});

export const SELECTION_OPTIONS = Object.freeze(Object.keys(TAGS).flatMap((tag) => [`min-${tag}`, `max-${tag}`]));
export const ROUTE_ORDERS = Object.freeze(["suite", "longest", "shortest"]);

export function routeRanges(args) {
  return Object.entries(TAGS).flatMap(([name, key]) => {
    const minOption = `min-${name}`;
    const maxOption = `max-${name}`;
    if (args[minOption] === undefined && args[maxOption] === undefined) return [];
    const min = wholeNumber(minOption, args[minOption], 0);
    const max = wholeNumber(maxOption, args[maxOption], Number.MAX_SAFE_INTEGER);
    if (min > max) throw new Error(`--${minOption} cannot exceed --${maxOption}.`);
    return [{ key, min, max }];
  });
}

export function selectBenchRoutes(suite, { only, match, skip, limit, startAt, ranges = [], order = "suite" } = {}) {
  if (!ROUTE_ORDERS.includes(order)) throw new Error(`Unknown route order "${order}": use ${ROUTE_ORDERS.join(", ")}.`);
  const ids = suite.map((sc) => sc.id);
  const known = new Set(ids);
  if (known.size !== ids.length) throw new Error("The generated suite has duplicate scenario IDs.");
  if (only && match) throw new Error("Choose either --only or --match.");
  const included = new Set(only);
  const excluded = new Set(skip);
  const missing = [...new Set([...included, ...excluded, ...(startAt ? [startAt] : [])])].filter(
    (id) => !known.has(id),
  );
  if (missing.length) throw new Error(`No scenario ${missing.join(", ")} in this suite (${ids.join(", ")}).`);
  for (const id of included) if (excluded.has(id)) throw new Error(`Scenario ${id} appears in both --only and --skip.`);
  const first = startAt ? ids.indexOf(startAt) : 0;
  let selected = suite
    .slice(first)
    .map((sc, index) => ({ sc, index }))
    .filter(({ sc }) => {
      if ((only && !included.has(sc.id)) || excluded.has(sc.id)) return false;
      if (match && !match.some((pattern) => matchesGlob(sc.id, pattern))) return false;
      return ranges.every(({ key, min, max }) => {
        const value = sc.tags?.[key];
        if (!Number.isFinite(value) || value < 0) throw new Error(`Scenario ${sc.id} has no usable ${key} tag.`);
        return min <= value && value <= max;
      });
    });
  if (order === "longest")
    selected.sort((a, b) => (b.sc.tags?.length_m ?? 0) - (a.sc.tags?.length_m ?? 0) || a.index - b.index);
  else if (order === "shortest")
    selected.sort((a, b) => (a.sc.tags?.length_m ?? 0) - (b.sc.tags?.length_m ?? 0) || a.index - b.index);
  selected = selected.slice(0, limit).map(({ sc }) => sc);
  if (!selected.length) throw new Error("The selection leaves no scenarios.");
  return selected;
}

// Aggregate geometry summary for a planned route selection (for --list markdown and --coverage).
export function routeSelectionSummary(selected) {
  const lengths = selected.map((sc) => sc.tags?.length_m).filter(Number.isFinite);
  const totalM = lengths.reduce((sum, value) => sum + value, 0);
  const countTag = (key) => selected.reduce((sum, sc) => sum + (Number(sc.tags?.[key]) || 0), 0);
  return {
    routes: selected.length,
    total_km: Math.round(totalM / 10) / 100,
    min_length_m: lengths.length ? Math.min(...lengths) : null,
    mean_length_m: lengths.length ? Math.round(totalM / lengths.length) : null,
    max_length_m: lengths.length ? Math.max(...lengths) : null,
    signals: countTag("signals"),
    stops: countTag("stops"),
    lefts: countTag("lefts"),
    rights: countTag("rights"),
  };
}

export function routeCoverage(generated, selected, results) {
  const completed = new Set(results.map((r) => r.id));
  const included = new Set(selected.map((sc) => sc.id));
  const counts = new Map();
  for (const result of results)
    for (const failure of new Set(result.failures || [])) counts.set(failure, (counts.get(failure) || 0) + 1);
  return {
    generated: generated.length,
    selected: selected.length,
    completed: results.length,
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).map((r) => r.id),
    pending: selected.filter((sc) => !completed.has(sc.id)).map((sc) => sc.id),
    excluded: generated.filter((sc) => !included.has(sc.id)).map((sc) => sc.id),
    failures: Object.fromEntries([...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  };
}

// Why a run stops after its latest result (--fail-fast, --max-failures), or null while it goes on. The
// last route has nothing left to stop.
export function failureStop(results, planned, { maxFailures = Infinity, failFast = false } = {}) {
  const last = results.at(-1);
  if (!last || last.pass || results.length >= planned) return null;
  const failures = results.filter((result) => !result.pass).length;
  if (failFast) return `stopped after ${last.id} failed (--fail-fast)`;
  return failures >= maxFailures ? `stopped after ${failures} failed routes (--max-failures)` : null;
}

// How fast a run simulated its drives, or null for one that stopped before its first route.
export const simulationSpeed = (drivenS, wallS) =>
  drivenS > 0
    ? `drove ${(drivenS / 60).toFixed(1)} simulated minutes in ${(wallS / 60).toFixed(1)} (${(drivenS / wallS).toFixed(1)} times real time)`
    : null;
