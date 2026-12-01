import { api, $, h, usd, appUrl, copyText } from "../common.js";
import { downloadCsv, downloadJson } from "../ui/export.js";
import { MapData } from "../map/mapdata.js";
import { challengeById, CHALLENGES, CHALLENGE_VERSION, COMPOUND_DRIVES } from "./challenges.js";
import { evaluateChallenge } from "./evaluation.js";
import { agentDefinitions, registerAgent, agentOptionLabel, setAgentAvailability } from "../brain/registry.js";
import { registerLlmAgents, checkLlmEndpoints, llmSummary } from "../brain/llm.js";
import { registerDecisionAgents, checkDecisionEndpoints, decisionSummary } from "../brain/decision.js";
import { readHistory } from "../sim/drive-score.js";
import {
  EVALUATION_SCHEMA,
  MAX_IMPORT_BYTES,
  validateEvaluation,
  openEvaluationHistory,
  compareResult,
  incidentCount,
  summarizeResults,
} from "./history.js";
import { arenaRetryPlan, describeArenaPlan, makeArenaPlan, MAX_ARENA_ATTEMPTS } from "./arena-plan.js";
import { ROAD_TESTS } from "./road-tests.js";
import { decidedByText } from "../bench/metrics.js";
import { driveScores, rankDrivers, scoresText } from "../bench/scores.js";
import { CUSTOM_SUITE, suiteVersion } from "../bench/suite-version.js";
import { examine } from "./examiner.js";
import {
  agentTallies,
  arenaCsv,
  arenaDrives,
  arenaOutcome,
  agentsOnDrive,
  attemptSummary,
  baselineChanges,
  baselineChangesText,
  baselineCsvColumns,
  filterDecisions,
  flaggedByCheck,
  runDescription,
  sharedDrives,
  SUMMARY_CSV_HEADERS,
  summaryCsvRows,
  durationText,
  evaluationPlan,
  evaluationPlanText,
  failureBreakdown,
  failureBreakdownText,
  filterArenaFacets,
  headToHeadText,
  passSplit,
  readArenaFacets,
  resultMaps,
  tableTotals,
  timelineTypeCounts,
  writeArenaFacets,
  evaluationEta,
  filterArenaResults,
  filterTimeline,
  medianPassTime,
  neighbourAttempt,
  readArenaPrefs,
  readArenaView,
  sortArenaRows,
  subsetLabel,
  writeArenaPrefs,
  writeArenaView,
} from "./arena-view.js";
import { challengeConfig } from "./challenge-config.js";
import { driveLink } from "./share.js";
import { challengeCity, challengeFailures, challengeNeighbourhood } from "./practice.js";

// Version saved browser comparisons. The evaluator's version is also part of recording hashes.
const HISTORY_ENGINE_VERSION = "drive-lab-4"; // Time limits now start when driving begins.

let running = false,
  loadingAgent = false,
  editingHistory = false,
  stop = false,
  targetedPlan = null,
  results = [],
  current = null,
  saved = [],
  history = null,
  detailsTrigger = null,
  openResult = null,
  deleteArmed = null;
const PAGE_TITLE = document.title;
// (the module's `history` is the saved-evaluation store: lab/history.js)
const pageHistory = globalThis.history;
const agentLabel = (id) => agentDefinitions().find((a) => a.id === id)?.label || id;
const challengeLabel = (id) => challengeById(id)?.title || id;
const ALL_DRIVES = [...CHALLENGES, ...ROAD_TESTS, ...COMPOUND_DRIVES];
// (a road test is also marked on the examiner's sheet, from its report: lab/examiner.js)
const roadTestVerdict = (r) => {
  const test = ROAD_TESTS.find((t) => t.id === r.challenge),
    sheet = test && !r.stopped ? examine(test, r.report) : null;
  return sheet?.available
    ? h(
        "small",
        { class: "delta" },
        `${sheet.pass ? "Licensed" : "Not licensed"} · ${sheet.demerits} demerit${sheet.demerits === 1 ? "" : "s"}${sheet.fails.length ? ` · ${sheet.fails.map((f) => f.remark).join("; ")}` : ""}`,
      )
    : null;
};
// A map's place for labels: "Ottawa · Centretown", or the city alone where they match.
const placeName = (c) => {
  const city = challengeCity(c),
    area = challengeNeighbourhood(c);
  return area && area.toLowerCase() !== city.toLowerCase() ? `${city} · ${area}` : city;
};
const mapPlace = (map) => subsetLabel(map, ALL_DRIVES, placeName);
const percent = (n) => `${Math.round(n * 100)}%`;
const signed = (n, digits = 0) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
const runLabel = (run) =>
  `${new Date(run.created_at).toLocaleString()} · ${suiteVersion(run)} · ${run.status} · ${run.results.length} attempts · ${[...new Set(run.results.map((r) => r.mode))].join(" / ")}${run.results.some((r) => r.track === "open") ? " · open track" : ""}`;
const visibleRun = () => ($("#arena-history").value === "current" ? current : saved[Number($("#arena-history").value)]);
const baselineRun = () => ($("#arena-baseline").value === "" ? null : saved[Number($("#arena-baseline").value)]);

const COLUMNS = [
  ["Agent / challenge", (r) => `${agentLabel(r.brain)} · ${challengeLabel(r.challenge)}`],
  ["Outcome", arenaOutcome],
  ["Score", (r) => (r.report.qualified ? r.report.score : null)],
  ["Ranking score", (r) => driveScores(r).score],
  ["Time", (r) => r.time_s],
  ["Track", (r) => r.track ?? "guarded"],
  ["Flagged choices", (r) => r.flagged_choices ?? null],
  ["Incidents", incidentCount],
  ["Hard brakes", (r) => r.hard_brakes],
  ["p50", (r) => r.latency_p50_ms],
  ["Cost", (r) => r.cost_usd],
];
let tableSort = null;
let sortDirection = 1;

const ARENA_FILTERS = [
  "#arena-search",
  "#arena-filter-agent",
  "#arena-filter-outcome",
  "#arena-filter-track",
  "#arena-filter-map",
  "#arena-filter-failure",
];
const ARENA_CHECKS = ["#arena-filter-split", "#arena-filter-changed"];
const isRoadTest = (id) => ROAD_TESTS.some((t) => t.id === id);

// Attempts whose outcome differs from their match in the chosen baseline (lab/history.js compareResult).
function changedResults(shown) {
  const baseline = baselineRun(),
    brain = $("#arena-baseline-agent").value;
  if (!baseline) return new Set();
  return new Set(
    shown.filter((r) => {
      const before = compareResult(r, baseline, brain).before;
      return before && arenaOutcome(before) !== arenaOutcome(r);
    }),
  );
}

function filteredResults(shown) {
  const faceted = filterArenaFacets(
    shown,
    {
      map: $("#arena-filter-map").value,
      failure: $("#arena-filter-failure").value,
      split: $("#arena-filter-split").checked,
      changed: $("#arena-filter-changed").checked && baselineRun() ? changedResults(shown) : null,
    },
    shown,
  );
  const list = filterArenaResults(
    faceted,
    {
      query: $("#arena-search").value,
      agent: $("#arena-filter-agent").value,
      verdict: $("#arena-filter-outcome").value,
      track: $("#arena-filter-track").value,
    },
    { agent: agentLabel, challenge: challengeLabel, place: mapPlace },
  );
  return tableSort === null ? list : sortArenaRows(list, COLUMNS[tableSort][1], sortDirection);
}

// Keep the table's filters and sort in the address (lab/arena-view.js) without adding history entries.
function saveView() {
  const url = new URL(location.href);
  writeArenaView(url.searchParams, {
    query: $("#arena-search").value,
    agent: $("#arena-filter-agent").value,
    verdict: $("#arena-filter-outcome").value,
    track: $("#arena-filter-track").value,
    sort: tableSort,
    direction: sortDirection,
  });
  writeArenaFacets(url.searchParams, {
    map: $("#arena-filter-map").value,
    failure: $("#arena-filter-failure").value,
    split: $("#arena-filter-split").checked,
    changed: $("#arena-filter-changed").checked,
  });
  if (url.href !== location.href) pageHistory.replaceState(pageHistory.state, "", url);
}
let pendingAgentFilter = "";
// (the map and failure options come from the attempts shown, so a restored choice waits for them)
let pendingFacets = { map: "", failure: "" };
function restoreView() {
  const view = readArenaView(new URL(location.href).searchParams, COLUMNS.length);
  $("#arena-search").value = view.query;
  $("#arena-filter-outcome").value = view.verdict;
  $("#arena-filter-track").value = view.track;
  pendingAgentFilter = view.agent;
  const facets = readArenaFacets(new URL(location.href).searchParams);
  pendingFacets = { map: facets.map, failure: facets.failure };
  $("#arena-filter-split").checked = facets.split;
  $("#arena-filter-changed").checked = facets.changed;
  tableSort = view.sort;
  sortDirection = view.direction;
}

function exportName(run, suffix) {
  return `jev-agent-evaluation-${run.created_at.replace(/[^0-9]+/g, "-").replace(/-$/, "")}.${suffix}`;
}
const DEFAULT_AGENTS = ["rules", "cautious"];
let preferredAgents = null;
function agents() {
  const definitions = agentDefinitions();
  const preferenceAvailable = preferredAgents?.some((id) =>
    definitions.some((a) => a.id === id && a.available !== false),
  );
  const selection = new Set(
    targetedPlan
      ? describeArenaPlan(targetedPlan).agents
      : preferredAgents && (!preferredAgents.length || preferenceAvailable)
        ? preferredAgents
        : DEFAULT_AGENTS,
  );
  $("#agents").replaceChildren(
    ...definitions.map((a) =>
      h(
        "label",
        {
          title:
            a.decision || a.llm
              ? `${(a.decision || a.llm).model} at ${(a.decision || a.llm).endpoint}`
              : a.description || null,
        },
        h("input", {
          type: "checkbox",
          value: a.id,
          checked: selection.has(a.id) && a.available !== false,
          disabled: a.available === false || running || editingHistory || Boolean(targetedPlan),
        }),
        agentOptionLabel(a),
      ),
    ),
  );
}
function historyControls(baseline = null) {
  const view = $("#arena-history").value;
  $("#arena-history").replaceChildren(
    h("option", { value: "current" }, "Current evaluation"),
    ...saved.map((run, i) => h("option", { value: i }, runLabel(run))),
  );
  $("#arena-baseline").replaceChildren(
    h("option", { value: "" }, "No baseline"),
    ...saved.map((run, i) => h("option", { value: i }, runLabel(run))),
  );
  $("#arena-history").value = view === "current" || !saved[Number(view)] ? "current" : view;
  // IndexedDB keeps the saved run objects. The localStorage fallback reads fresh copies.
  let baselineIndex = baseline ? saved.indexOf(baseline) : -1;
  if (baseline && baselineIndex < 0) {
    const json = JSON.stringify(baseline);
    baselineIndex = saved.findIndex((r) => JSON.stringify(r) === json);
  }
  $("#arena-baseline").value = baselineIndex >= 0 ? String(baselineIndex) : "";
  baselineAgents();
}
function baselineAgents() {
  const select = $("#arena-baseline-agent"),
    previous = select.value,
    baseline = baselineRun();
  const ids = [...new Set(baseline?.results.map((r) => r.brain) || [])];
  select.replaceChildren(...ids.map((id) => h("option", { value: id }, agentLabel(id))));
  if (ids.includes(previous)) select.value = previous;
  select.disabled = !ids.length || running || editingHistory;
}
function delta(result, before, metric, format = (n) => signed(n)) {
  if (!before || !Number.isFinite(result[metric]) || !Number.isFinite(before[metric])) return null;
  return h("small", { class: "delta" }, `${format(result[metric] - before[metric])} vs baseline`);
}
function render() {
  const run = visibleRun(),
    shown = run?.results || [],
    baseline = baselineRun(),
    brain = $("#arena-baseline-agent").value;
  const comparisons = shown.map((r) => (baseline ? compareResult(r, baseline, brain) : {}));
  const byResult = new Map(shown.map((r, i) => [r, comparisons[i]]));
  const agentFilter = $("#arena-filter-agent");
  const agentValue = agentFilter.value;
  agentFilter.replaceChildren(
    h("option", { value: "" }, "All agents"),
    ...[...new Set(shown.map((r) => r.brain))].map((id) => h("option", { value: id }, agentLabel(id))),
  );
  const wanted = pendingAgentFilter || agentValue;
  if ([...agentFilter.options].some((option) => option.value === wanted)) {
    agentFilter.value = wanted;
    pendingAgentFilter = "";
  }
  // (map and failure facets list what the attempts shown contain; lab/arena-view.js)
  const facetOptions = (select, all, options, pendingKey, name = (v) => v) => {
    const value = pendingFacets[pendingKey] || select.value;
    select.replaceChildren(h("option", { value: "" }, all), ...options.map((v) => h("option", { value: v }, name(v))));
    if (options.includes(value)) {
      select.value = value;
      pendingFacets[pendingKey] = "";
    }
  };
  facetOptions($("#arena-filter-map"), "All maps", resultMaps(shown), "map", mapPlace);
  const failureCounts = failureBreakdown(shown);
  facetOptions(
    $("#arena-filter-failure"),
    "Any failure",
    failureCounts.map(([f]) => f),
    "failure",
    (f) => `${f} (${failureCounts.find(([g]) => g === f)[1]})`,
  );
  $("#arena-filter-changed").disabled = !baseline;
  const focus = document.activeElement?.dataset.arenaSort;
  $("#arena-columns").replaceChildren(
    h(
      "tr",
      {},
      COLUMNS.map(([label], index) =>
        h(
          "th",
          { "aria-sort": tableSort === index ? (sortDirection === 1 ? "ascending" : "descending") : null },
          h(
            "button",
            {
              type: "button",
              class: "table-sort",
              "data-arena-sort": index,
              onclick: () => {
                sortDirection = tableSort === index ? -sortDirection : 1;
                tableSort = index;
                render();
                saveView();
              },
            },
            label,
          ),
        ),
      ),
    ),
  );
  if (focus !== undefined) $(`[data-arena-sort="${focus}"]`)?.focus();
  const filtered = filteredResults(shown);
  $("#arena-results").replaceChildren(
    ...(filtered.length
      ? filtered.map((r) => {
          const comparison = byResult.get(r),
            before = comparison.before;
          return h(
            "tr",
            ((open) => ({ class: open ? "current" : null, "aria-current": open ? "true" : null }))(
              r === openResult && !$("#arena-details").hidden,
            ),
            h(
              "td",
              {},
              h(
                "button",
                {
                  class: "result-button",
                  "data-result-index": shown.indexOf(r),
                  onclick: (event) => details(r, event.currentTarget),
                  "aria-label": `Inspect ${agentLabel(r.brain)} on ${challengeLabel(r.challenge)}`,
                },
                agentLabel(r.brain),
              ),
              h("small", {}, challengeLabel(r.challenge)),
              comparison.reasons?.length
                ? h("small", { class: "comparison-note" }, `Not compared: ${comparison.reasons.join(", ")}`)
                : null,
            ),
            h(
              "td",
              { class: r.pass ? "pass" : "fail" },
              r.stopped
                ? "STOPPED"
                : r.simulation_error
                  ? `ERROR · ${r.simulation_error}`
                  : r.pass
                    ? "PASS"
                    : r.failures.join(", "),
              roadTestVerdict(r),
              decidedByText(r) ? h("small", { class: "delta" }, `Decisions: ${decidedByText(r)}`) : null,
              before
                ? h(
                    "small",
                    { class: "delta" },
                    before.pass === r.pass ? "Same outcome" : before.pass ? "Baseline passed" : "Baseline failed",
                  )
                : null,
            ),
            h("td", {}, r.report.qualified ? r.report.score : "Practice"),
            // (computed from the result when shown, never saved: bench/scores.js)
            ((s) =>
              h(
                "td",
                {},
                s.score,
                h(
                  "small",
                  { class: "delta" },
                  `comfort ${s.comfort} · margin ${s.margin} · lost ${s.time_lost_s_per_km ?? "–"} s/km`,
                ),
                before
                  ? h("small", { class: "delta" }, `${signed(s.score - driveScores(before).score, 1)} vs baseline`)
                  : null,
              ))(driveScores(r)),
            h(
              "td",
              {},
              `${r.time_s}s`,
              delta(r, before, "time_s", (n) => `${signed(n, 1)} s`),
            ),
            h("td", {}, r.track ?? "guarded"),
            h("td", {}, r.flagged_choices ?? "—", delta(r, before, "flagged_choices")),
            h(
              "td",
              {},
              incidentCount(r),
              before
                ? h("small", { class: "delta" }, `${signed(incidentCount(r) - incidentCount(before))} vs baseline`)
                : null,
            ),
            h("td", {}, r.hard_brakes, delta(r, before, "hard_brakes")),
            h(
              "td",
              {},
              r.latency_p50_ms == null ? "—" : `${r.latency_p50_ms} ms`,
              delta(r, before, "latency_p50_ms", (n) => `${signed(n)} ms`),
            ),
            h(
              "td",
              {},
              usd(r.cost_usd),
              delta(r, before, "cost_usd", (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${usd(Math.abs(n))}`),
            ),
          );
        })
      : [
          h(
            "tr",
            {},
            h(
              "td",
              { colspan: COLUMNS.length },
              shown.length
                ? "No matching drives."
                : run?.plan
                  ? running
                    ? "Waiting for the first attempt."
                    : "No attempts were recorded for this evaluation."
                  : "Run an evaluation or import a saved export to see results.",
            ),
          ),
        ]),
  );
  $("#arena-match-count").textContent = `${filtered.length} of ${shown.length} attempts`;
  // (totals of the rows shown: lab/arena-view.js tableTotals)
  const totals = tableTotals(filtered, incidentCount);
  $("#arena-totals").replaceChildren(
    ...(filtered.length > 1
      ? [
          h(
            "tr",
            { class: "arena-totals" },
            h("th", { scope: "row" }, `${totals.attempts} attempts shown`),
            h("td", {}, `${totals.passed}/${totals.attempts} pass`),
            h("td", { colspan: 2 }),
            h("td", {}, totals.mean_time_s == null ? "—" : `${totals.mean_time_s.toFixed(1)}s mean`),
            h("td", { colspan: 2 }),
            h("td", {}, totals.incidents),
            h("td", {}, totals.hard_brakes),
            h("td", {}),
            h("td", {}, usd(totals.cost_usd)),
          ),
        ]
      : []),
  );
  $("#arena-clear-filters").disabled =
    !ARENA_FILTERS.some((id) => $(id).value) && !ARENA_CHECKS.some((id) => $(id).checked);
  const repeat = arenaRetryPlan(run, "all");
  $("#arena-repeat").disabled = running || editingHistory || !repeat;
  $("#arena-repeat").title = shown.length && !repeat ? "Each evaluation setup uses one decision clock and track." : "";
  $("#arena-run-description").textContent = runDescription(run, agentLabel);
  $("#arena-summary-csv").disabled = !shown.length;
  const unfinished = ["stopped", "error"].includes(run?.status) && arenaRetryPlan(run, "unfinished");
  $("#arena-unfinished").hidden = !unfinished;
  $("#arena-unfinished").disabled = running || editingHistory;
  // (each saved baseline names how many drives it shares with the evaluation shown)
  for (const option of $("#arena-baseline").options) {
    const other = option.value === "" ? null : saved[Number(option.value)];
    if (other) option.textContent = `${runLabel(other)} · ${sharedDrives(run, other)} shared drives`;
  }
  renderManualAttempts(shown);
  $("#arena-rerun-failed").disabled = running || editingHistory || !arenaRetryPlan(run, "failed");
  $("#arena-csv").disabled = !filtered.length;
  $("#arena-export").disabled = !(shown.length || run?.plan) || running || editingHistory;
  $("#arena-delete").disabled = $("#arena-history").value === "current" || running || editingHistory;
  const matched = comparisons.filter((c) => c.before).length;
  const changes = baselineChangesText(baselineChanges(shown.map((r) => ({ r, before: byResult.get(r).before }))));
  $("#comparison-status").textContent = baseline
    ? `${matched}/${shown.length} attempts match ${agentLabel(brain)} in the baseline.${changes ? ` ${changes}` : ""} Deltas use matching conditions only; negative incidents, braking, latency and cost mean less. Imported results are self-reported.`
    : "Choose a saved baseline to compare matching challenge conditions. Imported results are self-reported.";
  // (drivers ranked on the challenges they all finished: more passes first, then the mean score)
  const ids = [...new Set(shown.map((r) => r.brain))];
  const ranked = rankDrivers(
    ids.map((id) => ({ driver: id, results: shown.filter((r) => r.brain === id && !r.stopped) })),
  );
  $("#arena-summary").replaceChildren(
    ...ids.map((id) => {
      const rows = shown.filter((r) => r.brain === id),
        summary = summarizeResults(rows),
        place = ranked.ranking.find((e) => e.driver === id);
      const pairs = rows.map((r) => ({ r, c: byResult.get(r) })).filter((p) => p.c.before);
      const after = summarizeResults(pairs.map((p) => p.r)),
        before = summarizeResults(pairs.map((p) => p.c.before));
      return h(
        "article",
        { class: "agent-summary" },
        h("h3", {}, agentLabel(id)),
        ids.length > 1
          ? h(
              "button",
              {
                type: "button",
                class: "toggle agent-only",
                "aria-pressed": String($("#arena-filter-agent").value === id),
                onclick: () => {
                  const filter = $("#arena-filter-agent");
                  filter.value = filter.value === id ? "" : id;
                  pendingAgentFilter = "";
                  render();
                  saveView();
                },
              },
              $("#arena-filter-agent").value === id ? "Show every agent" : "Show only its attempts",
            )
          : null,
        h("p", {}, `${percent(summary.pass_rate)} passes · ${summary.count} attempts · ${summary.incidents} incidents`),
        // (challenges and road tests apart, when the evaluation has both)
        ((split) =>
          split.roadTests.total && split.challenges.total
            ? h(
                "p",
                {},
                `Challenges ${split.challenges.passed}/${split.challenges.total} · road tests ${split.roadTests.passed}/${split.roadTests.total}`,
              )
            : null)(passSplit(rows, isRoadTest)),
        failureBreakdownText(rows)
          ? h("p", { class: "agent-failures" }, `Failures: ${failureBreakdownText(rows)}`)
          : null,
        ...headToHeadText(shown, id, ids, agentLabel).map((line) => h("p", { class: "agent-h2h" }, line)),
        ((median) => (median == null ? null : h("p", {}, `Median clean arrival ${median.toFixed(1)} s`)))(
          medianPassTime(rows),
        ),
        h(
          "p",
          {},
          `${summary.hard_brakes} hard brakes · ${summary.latency_p50_ms == null ? "—" : `${Math.round(summary.latency_p50_ms)} ms mean of run p50s`} · ${usd(summary.cost_usd)}`,
        ),
        decidedByText(summary) ? h("p", {}, `Decisions: ${decidedByText(summary)}`) : null,
        place?.drives
          ? h(
              "p",
              {},
              `${ids.length > 1 ? `Ranked ${place.rank} of ${ids.length} on the ${place.drives} challenge${place.drives === 1 ? "" : "s"} every driver finished · ` : ""}${scoresText(place)}`,
            )
          : null,
        pairs.length
          ? h(
              "p",
              {},
              `Matched ${pairs.length}: ${signed((after.pass_rate - before.pass_rate) * 100)} pp passes · ${signed(after.incidents - before.incidents)} incidents · ${signed(after.hard_brakes - before.hard_brakes)} hard brakes`,
              h(
                "span",
                { class: "delta" },
                `${after.latency_p50_ms == null || before.latency_p50_ms == null ? "— latency" : `${signed(after.latency_p50_ms - before.latency_p50_ms)} ms mean p50`} · ${signed(after.cost_usd - before.cost_usd, 6)} USD`,
              ),
            )
          : null,
      );
    }),
  );
}
function decisionDetails(decision, age) {
  const repeats = decision.repeats > 1 ? ` · ×${decision.repeats} until ${decision.until_s}s` : "";
  return h(
    "details",
    {},
    h(
      "summary",
      {},
      `Decision at ${decision.at_s}s · ${decision.source} · ${decision.motion} · ${decision.chosen_id || "no candidate"}${repeats}${age == null ? "" : ` · ${age}s before event`}`,
    ),
    decision.error ? h("p", {}, `Fallback: ${decision.error}`) : null,
    h(
      "p",
      {},
      `Hazard flags: ${(decision.flags || []).join(", ") || "none"}. Selected candidates can still produce a poor outcome; emergency braking is shared.`,
    ),
    !decision.context_recorded
      ? h(
          "p",
          {},
          `Compact choice record${decision.repeats > 1 ? `, standing for ${decision.repeats} decisions in a row with the same choice` : ""}. Full candidate and observation snapshots are retained for decisions linked to timeline events.`,
        )
      : null,
    decision.candidates
      ? h(
          "ul",
          { class: "candidate-list" },
          decision.candidates.map((c) =>
            h(
              "li",
              {},
              `${c.id}${c.id === decision.chosen_id ? " · executed" : ""} · ${c.eligible ? (c.reject ? `flagged: ${c.reject}` : "eligible") : `rejected: ${c.reject || "safety filter"}`}${c.target_mps == null ? "" : ` · ${Math.round(c.target_mps * 3.6)} km/h target`}`,
            ),
          ),
        )
      : null,
    decision.state
      ? h(
          "details",
          {},
          h("summary", {}, "Observed state (m/s and metres)"),
          h("pre", {}, JSON.stringify(decision.state, null, 2)),
        )
      : null,
  );
}
const authoredDrive = challengeById;
function detailsNavigation(result) {
  const rows = filteredResults(visibleRun()?.results || []);
  const step = (direction) => {
    const next = neighbourAttempt(rows, result, direction);
    return h(
      "button",
      {
        type: "button",
        class: "toggle",
        disabled: !next,
        onclick: () => next && details(next, detailsTrigger),
      },
      direction < 0 ? "← Previous attempt" : "Next attempt →",
    );
  };
  const index = rows.indexOf(result);
  return h(
    "div",
    { class: "details-actions" },
    step(-1),
    step(1),
    index >= 0 ? h("span", { class: "details-position" }, `${index + 1} of ${rows.length} in the table`) : null,
  );
}
let detailsCopyStatus = null;
// Every recorded decision, which can be narrowed to the fallbacks and errors or the flagged choices.
function decisionsSection(trace) {
  const list = h("div", {});
  const shownCount = h("span", { role: "status" });
  const kind = h(
    "select",
    { "aria-label": "Recorded decisions to list", onchange: () => fill() },
    h("option", { value: "" }, "Every decision"),
    h("option", { value: "fallback" }, "Fallbacks and errors"),
    h("option", { value: "flagged" }, "Flagged choices"),
  );
  const fill = () => {
    const picked = filterDecisions(trace, kind.value);
    shownCount.textContent = ` ${picked.length} of ${trace.length} records`;
    list.replaceChildren(...picked.map((d) => decisionDetails(d)));
  };
  fill();
  return h(
    "details",
    {},
    h("summary", {}, `All ${trace.reduce((n, d) => n + (d.repeats || 1), 0)} recorded decisions`),
    h("label", {}, "Show ", kind, shownCount),
    list,
  );
}
function detailsLinks(result) {
  const drive = authoredDrive(result.challenge);
  return h(
    "p",
    { class: "details-links" },
    h(
      "button",
      {
        type: "button",
        class: "toggle",
        onclick: () =>
          downloadJson(`jev-attempt-${result.brain.replace(/[^\w-]+/g, "-")}-${result.challenge}.json`, result),
      },
      "Download this attempt",
    ),
    " ",
    ((status) =>
      h(
        "button",
        {
          type: "button",
          class: "toggle",
          onclick: async () => {
            const text = attemptSummary(result, { agent: agentLabel, challenge: challengeLabel });
            status.textContent = (await copyText(text)) ? "Summary copied." : "Could not copy the summary.";
          },
        },
        "Copy summary",
      ))((detailsCopyStatus = h("span", { class: "details-copy-status", role: "status" }))),
    detailsCopyStatus,
    drive
      ? [
          " ",
          h("a", { href: driveLink({ ...challengeConfig(drive), drive: "manual" }) }, "Drive it yourself"),
          " · ",
          h("a", { href: driveLink({ ...challengeConfig(drive), drive: "rules" }) }, "Watch Rules drive it"),
          // (and the attempt's own agent, where this browser has it)
          result.brain !== "rules" && agentDefinitions().some((a) => a.id === result.brain && a.available !== false)
            ? [
                " · ",
                h(
                  "a",
                  { href: driveLink({ ...challengeConfig(drive), drive: result.brain }) },
                  `Watch ${agentLabel(result.brain)} drive it`,
                ),
              ]
            : null,
          result.version !== (drive.version || 1) ? " (current version)" : "",
        ]
      : null,
  );
}
let detailsTriggerIndex = null;
function details(result, trigger) {
  // (the row that opened the details, found again after the table is drawn anew)
  if (trigger?.isConnected) detailsTriggerIndex = trigger.dataset?.resultIndex ?? null;
  detailsTrigger = trigger;
  const trace = result.decisions_trace || [];
  const events = result.events || result.report.incidents;
  const decisions = new Map(trace.map((decision) => [decision.id, decision]));
  const timeline = h("ol", { class: "timeline" });
  const eventCount = h("span", { role: "status" });
  const renderTimeline = (type) => {
    const shown = filterTimeline(events, type);
    eventCount.textContent = ` ${shown.length} of ${events.length} events`;
    timeline.replaceChildren(
      ...shown.map((event) => {
        const decision = decisions.get(event.decision_id);
        return h(
          "li",
          {},
          h("strong", {}, `${event.at_s}s · ${event.message}${event.count > 1 ? ` ×${event.count}` : ""}`),
          decision
            ? decisionDetails(decision, event.decision_age_s)
            : h("p", {}, "No recorded decision context for this event."),
        );
      }),
    );
  };
  renderTimeline("");
  const eventType = h(
    "select",
    { onchange: () => renderTimeline(eventType.value) },
    h("option", { value: "" }, `All events (${events.length})`),
    timelineTypeCounts(events).map(([type, n]) => h("option", { value: type }, `${type.replaceAll("_", " ")} (${n})`)),
  );
  const drive = authoredDrive(result.challenge);
  $("#details-heading").textContent = `${agentLabel(result.brain)} · ${challengeLabel(result.challenge)}`;
  $("#details-content").replaceChildren(
    ...[
      detailsNavigation(result),
      h(
        "p",
        {},
        `${result.mode} · challenge v${result.version} · map pack ${result.pack} · seed ${result.seed} · ${result.weather} · ${result.time} · ${result.car}`,
      ),
      drive?.description ? h("p", { class: "details-lesson" }, drive.description) : null,
      drive?.lesson ? h("p", { class: "details-lesson" }, h("strong", {}, "The lesson: "), drive.lesson) : null,
      decidedByText(result)
        ? h(
            "p",
            {},
            `Decisions: ${decidedByText(result)}. Only the model's share is the driver's own; local answers and Rules fallbacks are not.`,
          )
        : null,
      h(
        "p",
        {},
        result.stopped
          ? "Stopped attempts cannot pass."
          : result.pass
            ? "Arrived with no audited failure. Coaching and comfort are reported separately."
            : `Failed: ${result.failures.join(", ")}.`,
      ),
      h(
        "p",
        {},
        "Each event links to the most recent recorded decision, not proof that the decision caused it. Emergency braking and unseen hazards can intervene.",
      ),
      detailsLinks(result),
      !result.decisions_trace ? h("p", {}, "This older export has scoring incidents but no decision context.") : null,
      result.trace_truncated
        ? h("p", {}, "Recording reached its size limit; some later events or decisions are unavailable.")
        : null,
      flaggedByCheck(result).length
        ? h(
            "p",
            { class: "details-flags" },
            `Flagged choices by check: ${flaggedByCheck(result)
              .map(([check, n]) => `${check.replaceAll("_", " ")} ×${n}`)
              .join(" · ")}`,
          )
        : null,
      events.length > 1 ? h("label", {}, "Event type ", eventType, eventCount) : null,
      events.length ? timeline : h("p", {}, "No incidents recorded."),
      trace.length ? decisionsSection(trace) : null,
    ].filter(Boolean),
  );
  $("#arena-details").hidden = false;
  openResult = result;
  render();
  $("#details-heading").focus();
  $("#arena-details").scrollIntoView({ behavior: "instant", block: "start" });
}
// Your saved challenge drives (sim/drive-score.js history), each with its own verdict from the
// challenge's audit (lab/practice.js challengeFailures) and how the agents shown did on the same drive.
let manualAttempts = [];
function renderManualAttempts(shown) {
  $("#manual-attempts").replaceChildren(
    ...(manualAttempts.length
      ? manualAttempts.map((r) => {
          const drive = authoredDrive(r.config.challenge);
          const failed = drive ? challengeFailures(drive, r) : null;
          const others = agentsOnDrive(shown, r.config.challenge, agentLabel);
          return h(
            "p",
            {},
            h("a", { href: appUrl("", { challenge: r.config.challenge, drive: "manual" }) }, r.title),
            Array.isArray(failed)
              ? h(
                  "span",
                  { class: failed.length ? "fail" : "pass" },
                  failed.length ? ` · failed: ${failed.join(", ")}` : " · passed",
                )
              : null,
            ` · ${r.driver} · ${r.status} · ${r.qualified ? `${r.score}/100` : "practice"}${Number.isFinite(r.elapsed_s) ? ` · ${r.elapsed_s.toFixed(1)} s` : ""}${Number.isFinite(Date.parse(r.started_at)) ? ` · ${new Date(r.started_at).toLocaleString()}` : ""}${r.branched ? " · replay branch" : ""}${r.modified ? " · modified challenge" : ""}`,
            others ? h("small", { class: "delta" }, `In the evaluation shown: ${others}`) : null,
          );
        })
      : [h("p", {}, "Complete a challenge in the simulator to see your drive here.")]),
  );
}
function closeDetails() {
  $("#arena-details").hidden = true;
  openResult = null;
  render();
  // (the table is drawn again, so the row that opened the details is found by its attempt)
  const row = detailsTriggerIndex != null ? $(`[data-result-index="${detailsTriggerIndex}"]`) : null;
  detailsTriggerIndex = null;
  (row || (detailsTrigger?.isConnected ? detailsTrigger : $("#arena-search"))).focus();
  detailsTrigger = null;
}
function busy(value) {
  if (value) disarmDelete();
  $("#arena-run").disabled = editingHistory || stop;
  $("#arena-delete").disabled = value || $("#arena-history").value === "current";
  for (const id of [
    "arena-history",
    "arena-baseline",
    "arena-baseline-agent",
    "arena-import",
    "arena-load",
    "agent-module",
    "arena-clear-targeted",
  ])
    $(`#${id}`).disabled = value;
  for (const id of [
    "arena-mode",
    "arena-track",
    "arena-subset",
    "arena-custom",
    "arena-custom-all",
    "arena-custom-none",
  ])
    $(`#${id}`).disabled = value || Boolean(targetedPlan);
  $("#arena-road-tests").disabled =
    value || Boolean(targetedPlan) || ["custom", "compound", "road-tests"].includes($("#arena-subset").value);
  $("#agents")
    .querySelectorAll("input")
    .forEach((i) => {
      i.disabled =
        value || Boolean(targetedPlan) || agentDefinitions().find((a) => a.id === i.value)?.available === false;
    });
  if (!value) baselineAgents();
}
function savePrefs(selected) {
  writeArenaPrefs({
    agents: selected,
    mode: $("#arena-mode").value,
    track: $("#arena-track").value,
    roadTests: $("#arena-road-tests").checked,
    subset: $("#arena-subset").value,
    drives: [...$("#arena-custom").selectedOptions].map((option) => option.value),
  });
}
// The drives Run evaluation would run now, and the plan line under the controls.
function chosenDrives() {
  return arenaDrives(CHALLENGES, ROAD_TESTS, {
    subset: $("#arena-subset").value,
    includeRoadTests: $("#arena-road-tests").checked,
    selected: new Set([...$("#arena-custom").selectedOptions].map((option) => option.value)),
    compound: COMPOUND_DRIVES,
  });
}
const paidAgent = (id) => {
  const a = agentDefinitions().find((d) => d.id === id);
  return id === "jev" || !!(a?.decision || a?.llm);
};
const selectedAgents = () => [...$("#agents").querySelectorAll("input:checked")].map((i) => i.value);

function missingAttempts(plan) {
  const available = new Set(
    agentDefinitions()
      .filter((a) => a.available !== false)
      .map((a) => a.id),
  );
  return plan.attempts.filter(([challenge, brain]) => !challengeById(challenge) || !available.has(brain));
}

function updatePlan() {
  if (running) return;
  const selected = selectedAgents();
  const plan = evaluationPlan(chosenDrives().length, selected, paidAgent);
  if (targetedPlan) {
    const total = targetedPlan.attempts.length;
    const paid = targetedPlan.attempts.filter(([, brain]) => paidAgent(brain)).length;
    const missing = missingAttempts(targetedPlan).length;
    $("#arena-plan").textContent =
      `${total} selected attempt${total === 1 ? "" : "s"} · ${paid ? `${paid} call a model and use your API budget` : "no model calls"}${missing ? ` · ${missing} unavailable` : ""}`;
    $("#arena-run").disabled = editingHistory || loadingAgent || !!missing;
    return;
  }
  $("#arena-plan").textContent =
    plan.attempts > MAX_ARENA_ATTEMPTS
      ? `Choose at most ${MAX_ARENA_ATTEMPTS} attempts. The current selection has ${plan.attempts}.`
      : evaluationPlanText(plan);
  $("#arena-run").disabled = editingHistory || loadingAgent || !plan.attempts || plan.attempts > MAX_ARENA_ATTEMPTS;
}

function applySetup(plan) {
  if (!plan || running || editingHistory || loadingAgent) return;
  targetedPlan = plan;
  const setup = describeArenaPlan(plan);
  agents();
  $("#arena-mode").value = setup.mode;
  $("#arena-track").value = setup.track;
  $("#arena-subset").value = "custom";
  $("#arena-custom-wrap").hidden = false;
  const drives = new Set(setup.drives);
  for (const option of $("#arena-custom").options) option.selected = drives.has(option.value);
  updateCustomCount();
  $("#arena-targeted").hidden = false;
  $("#arena-targeted-list").replaceChildren(
    ...plan.attempts.map(([challenge, brain]) => h("li", {}, `${agentLabel(brain)} · ${challengeLabel(challenge)}`)),
  );
  busy(false);
  updatePlan();
  if ($("#arena-run").disabled) {
    $("#arena-targeted").open = true;
    $("#arena-status").textContent = "Load the missing agents or edit the selection to set up an available evaluation.";
    $("#arena-clear-targeted").focus();
  } else {
    $("#arena-status").textContent = "Press Run evaluation to start the selected attempts.";
    $("#arena-run").focus();
  }
}

function clearTargetedPlan({ keepSelection = false } = {}) {
  if (!targetedPlan) return;
  targetedPlan = null;
  $("#arena-targeted").hidden = true;
  if (!keepSelection) agents();
}

function updateCustomCount() {
  const custom = $("#arena-custom");
  $("#arena-custom-count").textContent = `${custom.selectedOptions.length} of ${custom.options.length} drives selected`;
}

function rememberSetup() {
  if (!targetedPlan) {
    preferredAgents = selectedAgents();
    savePrefs(preferredAgents);
  }
  updatePlan();
}
function restorePrefs() {
  const prefs = readArenaPrefs();
  if (!prefs) return null;
  $("#arena-mode").value = prefs.mode;
  $("#arena-track").value = prefs.track;
  $("#arena-road-tests").checked = prefs.roadTests;
  return prefs;
}
async function persist(run) {
  try {
    const previousBaseline = baselineRun();
    saved = await history.save(run, previousBaseline);
    $("#history-status").textContent =
      `Saved on this browser. Up to ${history.limit} recent evaluations are retained within the storage limit; export a permanent copy.`;
    historyControls(previousBaseline);
  } catch (error) {
    $("#history-status").textContent = `Could not save locally: ${error.message}. Export is still available.`;
  }
}
async function run() {
  if (editingHistory || loadingAgent) return;
  if (running) {
    stop = true;
    $("#arena-run").disabled = true;
    $("#arena-status").textContent = "Stopping after the current decision…";
    return;
  }
  const selected = selectedAgents();
  if (!selected.length) {
    $("#arena-status").textContent = "Select at least one agent.";
    return;
  }
  const plan =
    targetedPlan ??
    makeArenaPlan(
      chosenDrives().map((c) => c.id),
      selected,
      $("#arena-mode").value,
      $("#arena-track").value,
    );
  if (!plan.attempts.length) {
    $("#arena-status").textContent = "Choose at least one drive.";
    return;
  }
  if (plan.attempts.length > MAX_ARENA_ATTEMPTS || missingAttempts(plan).length) return;
  if (!targetedPlan) savePrefs(selected);
  running = true;
  stop = false;
  results = [];
  current = {
    schema: EVALUATION_SCHEMA,
    suite_version: CUSTOM_SUITE,
    challenge_version: CHALLENGE_VERSION,
    created_at: new Date().toISOString(),
    status: "running",
    plan,
    results,
  };
  $("#arena-history").value = "current";
  $("#arena-details").hidden = true;
  busy(true);
  render();
  $("#arena-run").textContent = "Stop evaluation";
  const progress = $("#arena-progress");
  const { mode, track, attempts } = plan;
  const total = attempts.length;
  progress.max = total;
  progress.value = 0;
  progress.hidden = false;
  const packs = new Map();
  const startedAt = performance.now();
  let previousChallenge = null;
  let map;
  try {
    for (const [challengeId, brain] of attempts) {
      if (stop) break;
      const challenge = challengeById(challengeId);
      if (!packs.has(challenge.map)) {
        try {
          packs.set(challenge.map, await api(`/api/map?map=${encodeURIComponent(challenge.map)}`));
        } catch (error) {
          throw new Error(`could not load the ${challenge.map} map for ${challenge.title} (${error.message})`, {
            cause: error,
          });
        }
      }
      if (stop) break;
      if (previousChallenge !== challenge) {
        map = new MapData(packs.get(challenge.map));
        previousChallenge = challenge;
      }
      const eta = evaluationEta(results.length, total, performance.now() - startedAt);
      const passedSoFar = results.filter((r) => r.pass).length;
      $("#arena-status").textContent =
        `${challenge.title} · ${agentLabel(brain)} · ${results.length + 1}/${total}${results.length ? ` · ${passedSoFar} passed so far` : ""}${eta ? ` · ${durationText(eta.elapsed_s)} elapsed, about ${durationText(eta.remaining_s)} left` : ""}`;
      document.title = `${results.length}/${total} · ${PAGE_TITLE}`;
      const result = await evaluateChallenge(map, challenge, { brain, mode, track, shouldStop: () => stop });
      results.push({ ...result, engine_version: HISTORY_ENGINE_VERSION, suite_version: current.suite_version });
      progress.value = results.length;
      render();
    }
    const incomplete = results.length < total || results.some((r) => r.stopped);
    current.status = incomplete ? "stopped" : "complete";
    $("#arena-status").textContent =
      `${incomplete ? "Stopped" : "Complete"} · ${results.filter((r) => r.pass).length}/${results.length} passes · ${mode}${track === "open" ? " · open track" : ""}${selected.length > 1 ? ` · ${agentTallies(results, agentLabel)}` : ""}`;
  } catch (error) {
    current.status = "error";
    $("#arena-status").textContent = `Evaluation failed: ${error.message}. Completed attempts are retained.`;
  } finally {
    editingHistory = true;
    busy(true);
    $("#arena-run").textContent = "Saving evaluation…";
    await persist(current);
    editingHistory = false;
    running = false;
    stop = false;
    busy(false);
    $("#arena-run").textContent = "Run evaluation";
    progress.hidden = true;
    document.title = PAGE_TITLE;
    // (a run that ends in a background tab says so in the tab title until the tab is shown)
    if (document.hidden && results.length) {
      document.title = `${current.status === "complete" ? "✓ Done" : "■ Stopped"} · ${PAGE_TITLE}`;
      const back = () => {
        if (document.hidden) return;
        if (!running) document.title = PAGE_TITLE;
        document.removeEventListener("visibilitychange", back);
      };
      document.addEventListener("visibilitychange", back);
    }
    render();
    updatePlan();
  }
}
async function importRun(file) {
  if (!file || running || editingHistory) return;
  editingHistory = true;
  busy(true);
  try {
    if (file.size > MAX_IMPORT_BYTES)
      throw new Error(`Choose an export no larger than ${MAX_IMPORT_BYTES / (1024 * 1024)} MiB.`);
    const imported = validateEvaluation(JSON.parse(await file.text()));
    clearTargetedPlan();
    current = imported;
    results = imported.results;
    $("#arena-history").value = "current";
    $("#arena-details").hidden = true;
    await persist(imported);
    const agentsIn = [...new Set(results.map((r) => r.brain))].map(agentLabel);
    const made = Date.parse(imported.created_at);
    $("#arena-status").textContent =
      `Imported ${results.length} attempts${agentsIn.length ? ` by ${agentsIn.join(", ")}` : ""}${Number.isFinite(made) ? `, evaluated ${new Date(made).toLocaleString()}` : ""}. No agents were executed.`;
  } catch (error) {
    $("#history-status").textContent = `Import failed: ${error.message}`;
  } finally {
    $("#arena-import").value = "";
    editingHistory = false;
    busy(false);
    render();
    updatePlan();
  }
}
function disarmDelete() {
  if (!deleteArmed) return;
  clearTimeout(deleteArmed.timer);
  deleteArmed = null;
  $("#arena-delete").textContent = "Delete saved run";
  $("#arena-delete").classList.remove("confirming");
}
async function boot() {
  const prefs = restorePrefs();
  preferredAgents = prefs?.agents ?? null;
  restoreView();
  history = await openEvaluationHistory();
  saved = await history.list();
  historyControls();
  $("#arena-run").addEventListener("click", run);
  const subset = $("#arena-subset");
  for (const map of new Set(CHALLENGES.map((challenge) => challenge.map)))
    subset.append(h("option", { value: map }, `${subsetLabel(map, CHALLENGES, placeName)} challenges`));
  $("#arena-custom").replaceChildren(
    ...[
      ["Challenges", CHALLENGES],
      ["Road tests", ROAD_TESTS],
      ["Compound drives", COMPOUND_DRIVES],
    ].map(([label, drives]) =>
      h(
        "optgroup",
        { label },
        drives.map((c) => h("option", { value: c.id }, c.title)),
      ),
    ),
  );
  const selectAll = (value) => {
    for (const option of $("#arena-custom").options) option.selected = value;
    updateCustomCount();
    rememberSetup();
  };
  $("#arena-custom-all").addEventListener("click", () => selectAll(true));
  $("#arena-custom-none").addEventListener("click", () => selectAll(false));
  $("#arena-custom").addEventListener("change", updateCustomCount);
  // (the remembered subset and drives, where they still exist)
  if (prefs?.subset && [...subset.options].some((option) => option.value === prefs.subset)) subset.value = prefs.subset;
  if (prefs?.drives.length) {
    const drives = new Set(prefs.drives);
    for (const option of $("#arena-custom").options) option.selected = drives.has(option.value);
  }
  $("#arena-custom-wrap").hidden = subset.value !== "custom";
  updateCustomCount();
  subset.addEventListener("change", () => {
    $("#arena-custom-wrap").hidden = subset.value !== "custom";
    busy(false);
  });
  for (const id of ["#arena-subset", "#arena-custom", "#arena-road-tests", "#arena-mode", "#arena-track", "#agents"])
    $(id).addEventListener("change", rememberSetup);
  $("#arena-clear-targeted").addEventListener("click", () => {
    clearTargetedPlan({ keepSelection: true });
    busy(false);
    rememberSetup();
    $("#arena-subset").focus();
  });
  for (const filter of [...ARENA_FILTERS, ...ARENA_CHECKS])
    $(filter).addEventListener(filter === "#arena-search" ? "input" : "change", () => {
      pendingAgentFilter = "";
      pendingFacets = { map: "", failure: "" };
      render();
      saveView();
    });
  $("#arena-clear-filters").addEventListener("click", () => {
    for (const filter of ARENA_FILTERS) $(filter).value = "";
    for (const check of ARENA_CHECKS) $(check).checked = false;
    pendingAgentFilter = "";
    pendingFacets = { map: "", failure: "" };
    render();
    saveView();
    $("#arena-search").focus();
  });
  $("#arena-close-details").addEventListener("click", closeDetails);
  $("#arena-details").addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closeDetails();
      return;
    }
    // (← and → step through the table's attempts, as Previous and Next attempt do)
    if (
      (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
      !event.defaultPrevented &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.target.matches?.("select, input, textarea") &&
      openResult
    ) {
      const rows = filteredResults(visibleRun()?.results || []);
      const next = neighbourAttempt(rows, openResult, event.key === "ArrowLeft" ? -1 : 1);
      if (next) {
        event.preventDefault();
        details(next, detailsTrigger);
      }
    }
  });
  // (/ focuses the table search from anywhere outside a field, as on the leaderboard and library)
  document.addEventListener("keydown", (event) => {
    if (
      event.key !== "/" ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.defaultPrevented ||
      event.target.matches?.("select, input, textarea, [contenteditable]")
    )
      return;
    event.preventDefault();
    $("#arena-search").focus();
    $("#arena-search").select();
  });
  $("#arena-copy-view").addEventListener("click", async () => {
    saveView();
    $("#arena-copy-status").textContent = (await copyText(location.href))
      ? "Link copied."
      : `Copy this link: ${location.href}`;
  });
  $("#arena-repeat").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "all")));
  $("#arena-rerun-failed").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "failed")));
  $("#arena-unfinished").addEventListener("click", () => applySetup(arenaRetryPlan(visibleRun(), "unfinished")));
  // (drop an exported evaluation on the saved-evaluations panel to import it, as Import JSON does)
  const historyPanel = $(".arena-history");
  historyPanel.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types?.includes("Files") || running || editingHistory) return;
    event.preventDefault();
    historyPanel.classList.add("dropping");
  });
  historyPanel.addEventListener("dragleave", (event) => {
    if (!historyPanel.contains(event.relatedTarget)) historyPanel.classList.remove("dropping");
  });
  historyPanel.addEventListener("drop", (event) => {
    historyPanel.classList.remove("dropping");
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    importRun(file);
  });
  // (leaving mid-run loses the attempts not yet saved)
  window.addEventListener("beforeunload", (event) => {
    if (!running && !editingHistory) return;
    event.preventDefault();
    event.returnValue = "";
  });
  $("#arena-csv").addEventListener("click", () => {
    const run = visibleRun();
    const baseline = baselineRun(),
      brain = $("#arena-baseline-agent").value;
    // (with a baseline, its matched attempt's outcome and the deltas follow: lab/arena-view.js)
    const extra = baseline ? baselineCsvColumns((r) => compareResult(r, baseline, brain).before, incidentCount) : [];
    const csv = arenaCsv(filteredResults(run.results), COLUMNS, extra);
    downloadCsv(exportName(run, "csv"), csv.headers, csv.rows);
  });
  $("#arena-history").addEventListener("change", () => {
    clearTargetedPlan();
    busy(false);
    updatePlan();
    $("#arena-details").hidden = true;
    disarmDelete();
    render();
  });
  $("#arena-baseline").addEventListener("change", () => {
    baselineAgents();
    render();
  });
  $("#arena-baseline-agent").addEventListener("change", render);
  $("#arena-import").addEventListener("change", (event) => importRun(event.target.files[0]));
  $("#arena-delete").addEventListener("click", async () => {
    const doomed = saved[Number($("#arena-history").value)];
    if (!doomed || running || editingHistory) return;
    // (a second press within a few seconds confirms: deletion cannot be undone)
    if (deleteArmed?.run !== doomed) {
      disarmDelete();
      const timer = setTimeout(disarmDelete, 5000);
      deleteArmed = { run: doomed, timer };
      $("#arena-delete").textContent = "Confirm delete?";
      $("#arena-delete").classList.add("confirming");
      $("#history-status").textContent =
        `Press Confirm delete to remove the evaluation from ${new Date(doomed.created_at).toLocaleString()} from this browser.`;
      return;
    }
    disarmDelete();
    const baseline = baselineRun();
    editingHistory = true;
    busy(true);
    try {
      saved = await history.remove(doomed);
      $("#arena-history").value = "current";
      $("#arena-details").hidden = true;
      historyControls(baseline === doomed ? null : baseline);
      $("#history-status").textContent = "Saved evaluation deleted from this browser.";
    } catch {
      $("#history-status").textContent = "Could not delete: browser storage is unavailable.";
    } finally {
      editingHistory = false;
      busy(false);
      render();
      updatePlan();
    }
  });
  $("#arena-export").addEventListener("click", () => {
    const run = visibleRun();
    const suite_version = suiteVersion(run);
    downloadJson(exportName(run, "json"), {
      ...run,
      suite_version,
      results: run.results.map((r) => ({ ...r, suite_version })),
    });
  });
  $("#arena-load-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (running || editingHistory || loadingAgent) return;
    loadingAgent = true;
    $("#arena-load").disabled = true;
    updatePlan();
    try {
      const url = new URL($("#agent-module").value.trim(), location.href);
      if (url.origin !== location.origin || !url.pathname.endsWith(".js"))
        throw new Error("Choose a trusted .js module served by this app.");
      const definition = (await import(url.href)).default;
      registerAgent(definition);
      preferredAgents = [...new Set([...selectedAgents(), definition.id])];
      agents();
      rememberSetup();
      $("#arena-status").textContent = "Agent loaded and selected for the next evaluation.";
    } catch (error) {
      $("#arena-status").textContent = error.message;
    } finally {
      loadingAgent = false;
      $("#arena-load").disabled = running || editingHistory;
      updatePlan();
    }
  });
  try {
    manualAttempts = readHistory().filter((r) => r.config?.challenge);
  } catch {
    /* Storage can be unavailable in private or embedded browsers. */
  }
  $("#arena-summary-csv").addEventListener("click", () => {
    const run = visibleRun();
    downloadCsv(
      exportName(run, "summary.csv"),
      SUMMARY_CSV_HEADERS,
      summaryCsvRows(run.results, agentLabel, incidentCount),
    );
  });
  render();
  const status = await api("/api/status", undefined, { timeoutMs: 5000 }).catch(() => null);
  if (!status) {
    setAgentAvailability("jev", false, "Server status unavailable");
    agents();
    busy(false);
    updatePlan();
    $("#arena-status").textContent =
      "Ready · server status unavailable. Local agents can run if the maps are reachable.";
    return;
  }
  registerDecisionAgents(status.decision, { demo: !!status.demo });
  registerLlmAgents(status.llm);
  agents();
  busy(false);
  updatePlan();
  const summary = () => {
    $("#llm-status").textContent = `${decisionSummary(status)} ${llmSummary(status)}`;
  };
  summary();
  $("#arena-status").textContent =
    "Ready · no model calls for Rules or the cautious starter. Decision-model and LLM evaluations use your server's API budget.";
  const refresh = () => {
    if (!running) agents();
    summary();
    updatePlan();
  };
  if (status.decision?.endpoints?.length)
    checkDecisionEndpoints()
      .then(refresh)
      .catch(() => {
        /* keep "configured" */
      });
  if (status.llm?.endpoints?.length)
    checkLlmEndpoints()
      .then(refresh)
      .catch(() => {
        /* keep "configured" */
      });
}
window.__arena = {
  run,
  get results() {
    return results;
  },
};
boot().catch((error) => {
  $("#arena-status").textContent = `Could not open arena: ${error.message}`;
});
