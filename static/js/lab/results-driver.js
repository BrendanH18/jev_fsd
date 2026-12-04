// One driver's whole published record, for the leaderboard's driver card (ui/results-widgets.js):
// every run it has in the results file, its totals, its decisions and every failure with its reason.
// Pure functions of the results file, checked in Node (scripts/test_k3_leaderboard-demo_audit.mjs).
import { suiteVersion } from "../bench/suite-version.js";

const finite = Number.isFinite;
const add = (rows, key) => rows.reduce((sum, row) => sum + (finite(row[key]) ? row[key] : 0), 0);

export const SUITE_NAMES = {
  challenges: "Challenges and road tests",
  open: "Open track",
  city: "City suite",
  bare: "Bare suite",
  pilot: "Pilot",
};

export function driverCard(data, id) {
  if (!Object.hasOwn(data.drivers, id)) return null;
  const rows = data.rows.filter((row) => row.driver === id);
  const runs = rows.map((row) => ({
    suite: row.suite,
    suite_name: SUITE_NAMES[row.suite] ?? row.suite,
    suite_version: suiteVersion(row),
    track: row.track ?? (row.suite === "open" ? "open" : "guarded"),
    label: row.label,
    map: typeof row.map === "string" ? row.map : null,
    weather: row.suite === "city" || row.suite === "bare" ? row.weather : null,
    passed: row.passed,
    total: row.total,
    date: row.date ?? null,
    model: row.model ?? null,
    cost_usd: finite(row.cost_usd) ? row.cost_usd : null,
    source: row.sources[0],
    recording: row.recording ?? null,
  }));
  const decided = rows.filter((row) => finite(row.decisions));
  const decisions = add(decided, "decisions");
  const km = add(rows, "km");
  const hardBrakes = add(rows, "hard_brakes");
  const failures = rows.flatMap((row) =>
    (row.failed ?? []).map((failure) => ({
      id: failure.id,
      suite: row.suite,
      suite_version: suiteVersion(row),
      track: row.track ?? "guarded",
      map: typeof row.map === "string" ? row.map : null,
      weather: row.suite === "city" ? row.weather : null,
      date: row.date ?? null,
      reasons: failure.failures,
    })),
  );
  const dates = rows
    .map((row) => row.date)
    .filter(Boolean)
    .sort();
  return {
    id,
    info: data.drivers[id],
    runs,
    totals: {
      runs: rows.length,
      drives: add(rows, "total"),
      passed: add(rows, "passed"),
      cost_usd: add(rows, "cost_usd"),
      driving_s: add(rows, "driving_s"),
      km,
      hard_brakes: hardBrakes,
      safety_brakes: add(rows, "safety_brakes"),
      hard_brakes_per_km: km > 0 ? hardBrakes / km : null,
      first: dates[0] ?? null,
      last: dates.at(-1) ?? null,
    },
    decisions: decisions
      ? {
          total: decisions,
          model: add(decided, "model_decisions"),
          local: add(decided, "local_decisions"),
          fallback: add(decided, "fallback_decisions"),
          runs: decided.length,
        }
      : null,
    failures,
  };
}

// The share of each kind of decision as text: "12,096 by the model (99.95%) · 5 answered locally …".
export function decisionsText(decisions) {
  if (!decisions?.total) return null;
  const part = (count, words) =>
    `${count.toLocaleString("en-US")} ${words} (${((100 * count) / decisions.total).toFixed(2).replace(/\.?0+$/, "")}%)`;
  return [
    part(decisions.model, "by the model"),
    part(decisions.local, "answered locally"),
    part(decisions.fallback, "fell back to Rules"),
  ].join(" · ");
}

// The driver a card link names (`?driver=<id>`), when the file has it.
export const readDriverParam = (params, data) => {
  const id = params.get("driver");
  return id && Object.hasOwn(data.drivers, id) ? id : null;
};
