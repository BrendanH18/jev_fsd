import { scoredResult } from "./columns.js";
import { isHeldoutRoute, isHeldoutRun } from "./heldout.js";
import { paceParts, scoreLoss, weakestPart } from "./score-display.js";
import { driveScores } from "./scores.js";
import { compatibleSuiteVersions, suiteVersion } from "./suite-version.js";

const ROUTE_TAGS = ["length_m", "signals", "stops", "lefts", "rights"];

function routeComparisonIssue(current, baseline) {
  const a = current.results;
  const b = baseline.results;
  if (
    ![a, b].every(
      (rows) =>
        Array.isArray(rows) &&
        rows.length &&
        rows.every((result) => typeof result?.id === "string" && result.id.trim()),
    )
  )
    return "route identity unavailable";
  const byId = new Map(b.map((result) => [result.id, result]));
  const ids = new Set(a.map((result) => result.id));
  if (a.length !== b.length || ids.size !== a.length || byId.size !== b.length || a.some(({ id }) => !byId.has(id)))
    return "completed routes";
  // The fingerprint covers the whole generated suite, so it only identifies the driven routes of a
  // complete run. Subset (--only) runs fall back to the per-route geometry tags.
  const whole = (run) => run.manifest?.suite && !run.manifest.suite.only;
  const aSha = whole(current) && current.manifest.suite.route_sha;
  const bSha = whole(baseline) && baseline.manifest.suite.route_sha;
  if (aSha && bSha) return aSha === bSha ? null : "route fingerprints";
  // Older runs have no fingerprint. Match the same geometry tags as the offline inspector.
  for (const { id, tags } of a) {
    const other = byId.get(id).tags;
    for (const key of ROUTE_TAGS) {
      const x = tags?.[key];
      const y = other?.[key];
      const valid = key === "length_m" ? Number.isFinite : Number.isInteger;
      if (!valid(x) || x < 0 || !valid(y) || y < 0) return "route identity unavailable";
      if (x !== y) return "route tags";
    }
  }
  return null;
}

// A run stopped part way holds only a prefix of its suite: the page's Stop (state.stopped, and
// config.stopped once saved) or the CLI's budget stop (a top-level reason). A suite can be shorter
// than the requested count without having stopped, so the counts alone prove nothing.
function stoppedEarly(run) {
  return Boolean(run.stopped || run.config?.stopped);
}

// Compare the conditions that determine a drive, while allowing different drivers.
export function comparisonIssue(current, baseline) {
  if (!compatibleSuiteVersions(current, baseline))
    return `The selected run uses suite ${suiteVersion(baseline)}. Deltas require compatible suite versions.`;
  if (!current?.config || !baseline?.config) return "Benchmark conditions are unavailable. Deltas are hidden.";
  const a = current.config;
  const b = baseline.config;
  const differences = [];
  const test = (name, x, y) => {
    if (x !== undefined && y !== undefined && x !== y) differences.push(name);
  };
  if (Array.isArray(a.bbox) && Array.isArray(b.bbox)) test("map", a.bbox.join(","), b.bbox.join(","));
  else test("map", a.map, b.map);
  test("map pack", a.pack, b.pack);
  test("map fingerprint", current.manifest?.maps?.[a.map]?.fingerprint, baseline.manifest?.maps?.[b.map]?.fingerprint);
  test("JavaScript engine", a.engine?.split(" ")[0], b.engine?.split(" ")[0]);
  test("traffic", a.npcs, b.npcs);
  test("clock mode", a.mode, b.mode);
  test("weather", a.weather || "dry", b.weather || "dry");
  test("world", a.features || "bare", b.features || "bare");
  test("track", a.track || "guarded", b.track || "guarded");
  test("parking", Boolean(a.park), Boolean(b.park));
  test("held-out policy", Boolean(a.heldout), Boolean(b.heldout));
  test("suite seed", a.seed, b.seed);
  if (a.heldout && b.heldout) test("held-out seeds", a.seeds?.join(","), b.seeds?.join(","));
  test("route count", a.count, b.count);
  test("hour", a.hour ?? (a.features === "city" ? 15.5 : null), b.hour ?? (b.features === "city" ? 15.5 : null));
  test("covering row", a.cover ?? null, b.cover ?? null);
  test("feature exclusions", [...(a.without || [])].sort().join(","), [...(b.without || [])].sort().join(","));
  if (current.complete === false || baseline.complete === false) differences.push("a run is in progress");
  if (stoppedEarly(current) || stoppedEarly(baseline)) differences.push("a run stopped before its suite finished");
  const routeIssue = routeComparisonIssue(current, baseline);
  if (routeIssue) differences.push(routeIssue);
  return differences.length ? `Benchmark conditions differ (${differences.join(", ")}). Deltas are hidden.` : null;
}

export function validateRunInputs({ count, npcs, seed, mode, weather, heldout }, weatherNames, { form = false } = {}) {
  const whole = (value, min) => Number.isSafeInteger(value) && value >= min;
  if (!heldout && (!whole(count, 1) || (form && count > 60)))
    throw new Error(`Scenarios must be a whole number ${form ? "from 1 to 60" : "of at least 1"}.`);
  if (!whole(npcs, 0) || (form && npcs > 120))
    throw new Error(`Traffic must be a ${form ? "whole number from 0 to 120" : "nonnegative whole number"}.`);
  if (!heldout && !whole(seed, 0)) throw new Error("Suite seed must be a nonnegative whole number.");
  if (!["lockstep", "realtime"].includes(mode)) throw new Error("Choose the lockstep or realtime clock.");
  if (!weatherNames.includes(weather)) throw new Error(`Unknown benchmark weather "${weather}".`);
}

// A comparison term of a route search: a field, an operator and a number (`score<50`, `signals>=2`).
const COMPARISON = /^([a-z][a-z0-9_]*)(<=|>=|!=|<|>|=)(-?\d+(?:\.\d+)?)$/;
// Short names a search may use for route tags and display scores.
const ALIASES = { length: "length_m", lost: "time_lost_s_per_km", time: "time_s", ttc: "min_ttc_s", gap: "min_gap_m" };
const COMPARE = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "=": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

// Whether a route matches a search: every word must appear in its ID, verdict, parking outcome,
// failures or error; a word starting with "-" must not; and a comparison (`score<50`, `length>800`,
// `signals>=2`, `ttc<2`) must hold for the route's tags or its measured and display-score fields
// (a route without the field does not match). What a score lost and to what is never searched among
// held-out routes: they are not diagnosed one by one (docs/rules-baseline.md).
export function routeMatches(query, scenario, result) {
  const explained = result && !isHeldoutRoute(scenario.id);
  const verdict = result ? (result.pass ? "verdict:pass" : "verdict:fail") : "verdict:pending";
  const parking = result?.no_space
    ? "parking:no-space"
    : result?.parked === true
      ? "parking:parked"
      : result?.parked === false
        ? "parking:failed"
        : "";
  const weak = explained ? weakestPart(result) : null;
  const weakestTag = weak ? `weakest:${weak.part}` : "";
  const text = [scenario.id, verdict, parking, weakestTag, ...(result?.failures || []), result?.simulation_error || ""]
    .join(" ")
    .toLowerCase();
  let values = null;
  const fieldValue = (name) => {
    if (!values) {
      const loss = explained ? scoreLoss(result) : null;
      const pace = explained ? paceParts(result) : null;
      values = {
        ...(scenario.tags || {}),
        ...(result ? scoredResult(result) : {}),
        ...(loss ? { score_loss: loss.lost } : {}),
        ...(pace ? { stopped_share: pace.stopped_share, moving_kmh: pace.moving_kmh } : {}),
      };
    }
    const value = values[ALIASES[name] ?? name];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => {
      const comparison = term.match(COMPARISON);
      if (comparison) {
        const value = fieldValue(comparison[1]);
        return value !== null && COMPARE[comparison[2]](value, Number(comparison[3]));
      }
      if (term.length > 1 && term.startsWith("-")) return !text.includes(term.slice(1));
      return text.includes(term);
    });
}

// Each route of `results` against the compared run's (`baseline`, results with at least `id` and
// `pass`, and `score` when known): its verdict there and the score change, by ID. Routes the compared
// run lacks are `new`.
export function routeChanges(results, baseline) {
  const before = new Map((baseline || []).map((result) => [result.id, result]));
  return new Map(
    results.map((result) => {
      const old = before.get(result.id);
      if (!old) return [result.id, { status: "new" }];
      const score = driveScores(result).score;
      const oldScore = old.score ?? null;
      const status =
        old.pass === result.pass
          ? "same"
          : result.pass
            ? "newly passing"
            : old.pass === true
              ? "newly failing"
              : "same";
      return [
        result.id,
        {
          status,
          was: old.pass === true ? "PASS" : old.pass === false ? "FAIL" : null,
          score_delta: score !== null && oldScore !== null ? Math.round((score - oldScore) * 10) / 10 : null,
        },
      ];
    }),
  );
}

// The runner option that reruns these routes: `--only s1-2,s1-5`, or null for none.
export function onlyOption(ids) {
  return ids.length ? `--only ${ids.join(",")}` : null;
}

// The `--map` value that loads the map a run drove, or null when the run does not say which. The page
// saves a map by its pack's hash, which bench_node.mjs does not take: that is one of `maps` (the bundled
// maps: `id`, `bbox` and, for the loaded one, its pack's `name`) or the run's own bounds.
function mapOption({ map, bbox }, maps) {
  const same = (box) => Array.isArray(bbox) && box?.every((value, i) => Math.abs(value - bbox[i]) < 1e-6);
  const known = maps.find((entry) => entry.id === map || (entry.name && entry.name === map) || same(entry.bbox));
  if (known) return known.id;
  return /^[0-9a-f]{12}$/.test(map) ? (bbox?.join(",") ?? null) : map;
}

// The bench_node.mjs command that reruns `ids` under `config`'s conditions (the map, preset, weather,
// seed, count, traffic, track and options a saved run was made with). Null for a run whose map is not
// known and for a held-out run: its routes are never rerun to debug them (docs/rules-baseline.md).
export function rerunCommand(config, ids, maps = []) {
  const map = mapOption(config, maps);
  if (!map || isHeldoutRun({ config })) return null;
  const flags = [
    ["--map", map],
    ["--brain", config.brain && config.brain !== "rules" ? config.brain : null],
    ["--features", config.features && config.features !== "bare" ? config.features : null],
    ["--weather", config.weather && config.weather !== "dry" ? config.weather : null],
    ["--seed", config.seed],
    ["--count", config.count],
    ["--npcs", Number.isSafeInteger(config.npcs) && config.npcs !== 40 ? config.npcs : null],
    ["--track", config.track && config.track !== "guarded" ? config.track : null],
    ["--park", config.park ? "1" : null],
    ["--hour", config.hour],
    ["--without", config.without?.length ? config.without.join(",") : null],
    ["--cover", config.cover],
  ].filter(([, value]) => value !== null && value !== undefined);
  return [
    "node --experimental-default-type=module scripts/bench_node.mjs",
    ...flags.map(([flag, value]) => `${flag} ${value}`),
    onlyOption(ids),
  ]
    .filter(Boolean)
    .join(" ");
}

// (re-exported for the page: the runners share it, bench/progress.js)
export { progressText } from "./progress.js";

// "kitsilano · city · dry · seed 1 · guarded track · suite v2 · node v22.23.5": what the shown run drove.
export function runConditionsText(run) {
  const c = run?.config;
  if (!c) return "";
  return [
    c.map_label || c.map,
    c.brain,
    c.features || "bare",
    c.weather || "dry",
    c.heldout ? `held-out seeds ${(c.seeds || []).join(", ")}` : `seed ${c.seed}`,
    `${c.count} routes`,
    `${c.npcs} traffic cars`,
    `${c.track || "guarded"} track`,
    c.park ? "parking" : null,
    c.hour !== undefined ? `hour ${c.hour}` : null,
    c.without?.length ? `without ${c.without.join(", ")}` : null,
    c.cover !== undefined ? `covering row ${c.cover}` : null,
    c.mode === "realtime" ? "realtime clock" : null,
    `suite ${suiteVersion(run)}`,
    c.engine ?? null,
  ]
    .filter((part) => part !== null && part !== undefined && part !== "")
    .join(" · ");
}

// The run form's fields for a saved run's conditions, to drive it again: select and input values by
// element ID, with `true` and `false` for the checkboxes.
export function settingsFromConfig(config) {
  return {
    brain: config.brain,
    count: config.count,
    npcs: config.npcs,
    seed: config.seed,
    weather: config.weather || "dry",
    features: config.features || "bare",
    track: config.track || "guarded",
    mode: config.mode || "lockstep",
    park: Boolean(config.park),
    hour: config.hour ?? "",
    without: (config.without || []).join(","),
    cover: config.cover ?? "",
    heldout: Boolean(config.heldout),
  };
}

// The runs of a saved-run list (newest first) made under the shown run's conditions, from the list's
// configs alone. The full comparison checks the routes once a run loads.
export function matchingRuns(state, runs) {
  if (!state?.config) return [];
  return runs.filter(
    (run) =>
      run.config &&
      !comparisonIssue(
        { ...state, complete: true },
        { config: run.config, suite_version: run.suite_version, results: state.results, stopped: run.stopped },
      ),
  );
}

// `stopped`: the run holds only the routes it drove before it stopped, so the name counts them and a
// partial file is not mistaken for the whole suite.
export function benchmarkDownloadName(config, extension, { stopped = false, driven = null } = {}) {
  const slug = [
    config.map,
    config.brain,
    config.features || "bare",
    config.weather || "dry",
    config.heldout ? "heldout" : `s${config.seed}`,
    stopped && driven !== null ? `first-${driven}` : null,
    config.track === "open" ? "open" : null,
    config.park ? "park" : null,
    config.hour !== undefined ? `hour-${config.hour}` : null,
    config.cover !== undefined ? `cover-${config.cover}` : null,
    // (so two runs that differ only in their excluded features or traffic do not share a file name)
    config.without?.length ? `without-${[...config.without].sort().join("-")}` : null,
    Number.isSafeInteger(config.npcs) && config.npcs !== 40 ? `traffic-${config.npcs}` : null,
    config.mode === "realtime" ? "realtime" : null,
  ]
    .filter(Boolean)
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .slice(0, 100);
  return `jev-benchmark-${slug}.${extension}`;
}
