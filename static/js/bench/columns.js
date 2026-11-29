// The benchmark's per-route columns and summary cards, shared by the /bench page and the offline
// report tools (scripts/run_table.mjs), so a table on the page and one printed from a saved run
// say the same thing. Display only: score, progress, pace, comfort, margin and time lost are
// computed from a saved result when shown (bench/scores.js), never written into one.
import { usd } from "../common.js";
import { driveScores } from "./scores.js";

// [key, header, format, better: "low" | "high" | null]
export const COLUMNS = [
  ["score", "score", 1, "high"],
  ["comfort", "comfort", 1, "high"],
  ["margin", "margin", 1, "high"],
  ["time_lost_s_per_km", "lost s/km", 1, "low"],
  ["time_s", "time s", 1, "low"],
  ["avg_kmh", "km/h", 1, "high"],
  ["collisions", "coll", 0, "low"],
  ["at_fault", "at fault", 0, "low"],
  ["red_lights", "red", 0, "low"],
  ["stop_signs", "stop", 0, "low"],
  ["failed_to_yield", "yield", 0, "low"],
  ["off_road_s", "off-road s", 1, "low"],
  ["min_gap_m", "min gap m", 1, "high"],
  ["min_ttc_s", "min TTC s", 1, "high"],
  ["max_decel", "max decel", 1, "high"],
  ["hard_brakes", "hard brakes", 0, "low"],
  ["rms_jerk", "rms jerk", 2, "low"],
  ["max_lat_accel", "max lat m/s²", 1, "low"],
  ["lane_rms_m", "lane rms m", 2, "low"],
  ["speeding_s", "speeding s", 1, "low"],
  ["safety_brakes", "safety", 0, "low"],
  ["decisions", "decisions", 0, null],
  ["model_share", "model", "pct", "high"],
  ["local_share", "local", "pct", null],
  ["fallbacks", "fallbacks", 0, "low"],
  ["flagged_choices", "flagged choices", 0, "low"],
  ["latency_p50_ms", "p50 ms", 0, "low"],
  ["cost_usd", "cost", "usd", null],
];

export const CARDS = [
  ["pass_rate", "pass rate", "pct", "high"],
  ["score", "mean score", 1, "high"],
  ["progress", "mean progress", "pct", "high"],
  ["comfort", "mean comfort", 1, "high"],
  ["margin", "mean margin kept", 1, "high"],
  ["time_lost_s_per_km", "time lost s/km", 1, "low"],
  ["violations_per_km", "violations / km", 2, "low"],
  ["collisions", "collisions", 0, "low"],
  ["at_fault", "at-fault collisions", 0, "low"],
  ["red_lights", "red lights run", 0, "low"],
  ["stop_signs", "stop signs rolled", 0, "low"],
  ["failed_to_yield", "failures to yield", 0, "low"],
  ["off_road_s", "off-road s", 1, "low"],
  ["min_ttc_s", "worst TTC s", 1, "high"],
  ["hard_brakes", "hard brakes", 0, "low"],
  ["rms_jerk", "mean rms jerk", 2, "low"],
  ["lane_rms_m", "mean lane rms m", 2, "low"],
  ["avg_kmh", "mean km/h", 1, "high"],
  ["km", "km driven", 2, null],
  ["safety_brakes", "safety brakes", 0, "low"],
  ["cost_usd", "cost", "usd", null],
  // (who made the decisions: only drivers other than Rules report it, bench/metrics.js)
  ["model_share", "decided by the model", "pct", "high"],
  ["local_share", "answered locally", "pct", null],
  ["fallback_share", "fell back to Rules", "pct", "low"],
  ["flagged_choices", "flagged choices", 0, "low"],
];

// The route tags a scenario carries (bench/scenarios.js), in the order the page shows them.
export const ROUTE_TAGS = ["length_m", "signals", "stops", "lefts", "rights"];

export const fmt = (v, f) => {
  if (v === null || v === undefined) return "–";
  if (f === "usd") return usd(v);
  if (f === "pct") return `${Math.round(v * 100)}%`;
  return Number(v).toFixed(f);
};

// A result with its display scores merged in, as the table reads it.
export const scoredResult = (result) => ({ ...result, ...driveScores(result) });

// "s1-3 · 812 m · 2sig 1stop 1L 0R", or the ID alone when the route has no tags (an arena drive).
export function routeLabel(id, tags) {
  if (!tags || tags.length_m == null) return id;
  return `${id} · ${tags.length_m} m · ${tags.signals}sig ${tags.stops}stop ${tags.lefts}L ${tags.rights}R`;
}

// The CSV export's header and one row per result: the route, its verdict, its tags and every column,
// with progress and pace beside the score so a spreadsheet can rebuild it.
export const CSV_FIXED = ["id", "pass", "failures", "simulation_error"];
export const CSV_EXTRA = ["progress", "pace"];
export function csvTable(results, { tagsOf = (result) => result.tags } = {}) {
  const headers = [...CSV_FIXED, ...ROUTE_TAGS, ...CSV_EXTRA, ...COLUMNS.map(([key]) => key)];
  const rows = results.map((result) => {
    const scored = scoredResult(result);
    const tags = tagsOf(result) || {};
    return [
      result.id ?? result.challenge,
      result.pass,
      result.failures?.join(", "),
      result.simulation_error,
      ...ROUTE_TAGS.map((key) => tags[key]),
      ...CSV_EXTRA.map((key) => scored[key]),
      ...COLUMNS.map(([key]) => scored[key]),
    ];
  });
  return { headers, rows };
}
