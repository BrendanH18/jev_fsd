// The read-only leaderboard (/results, results.html in the demo): every committed result, from
// data/results.json (scripts/build_results.py), served by /api/results or the demo's bundled copy.

import { api, $, h, appUrl, copyText } from "../common.js";
import { downloadCsv, downloadJson } from "./export.js";
import { driveScores } from "../bench/scores.js";
import { CHALLENGES } from "../lab/challenges.js";
import { ROAD_TESTS } from "../lab/road-tests.js";
import { CHALLENGE_SCORE_METHOD } from "../lab/score-inputs.js";
import { mountPublishedReplay, publishedReplayOf, publishedReplayUrl } from "./published-replay.js";
import { loadRecordedDecisions, mountRecordedDecisions, recordedDecisionLink } from "./recorded-decisions.js";
import {
  checkResults,
  summary,
  challengeMatrix,
  cityGrid,
  recordings,
  fractionText,
  percentText,
  moneyText,
  WEATHERS,
  HOME_MAP,
  resultVersions,
  suiteLabel,
  selectedSuite,
  defaultSuite,
  mapDisplayName,
  driverDisplayName,
  repositoryArtifactUrl,
  repositoryRef,
} from "../lab/results.js";
import { CUSTOM_SUITE, LEGACY_SUITE, suiteVersion } from "../bench/suite-version.js";

import { practiceStatus, readPractice, readRoadTests, roadTestStatus } from "../lab/practice.js";
import {
  YOU_LABELS,
  bestIndex,
  cityTotals,
  fractionPercentText,
  hardestDrives,
  matrixTotalText,
  matrixTotals,
  rowAgreementText,
} from "../lab/results-insights.js";
import {
  filterResultRows,
  compareValues,
  readResultFilters,
  writeResultFilters,
  RESULTS_FILTERS,
  queryMatches,
  activeFilters,
  activeFiltersText,
  highlightParts,
  readHidden,
  writeHidden,
  rowAnchor,
  readRowAnchor,
} from "../lab/results-filters.js";
import {
  costPerPass,
  fastestIndex,
  passIntervalText,
  rankDrivers,
  rankText,
  smallMoneyText,
  statusText,
  trackChanges,
} from "../lab/results-stats.js";
import { exportEnvelope, markdownExport, replayPort, replayScript } from "../lab/results-text.js";
import { loadErrorAdvice, suiteRunCounts } from "../lab/results-audit.js";
import { readDriverParam } from "../lab/results-driver.js";
import { beatModel, newRuns, newRunsText, youVersus } from "../lab/results-you.js";
import {
  cityInsights,
  columnsControl,
  compactToggle,
  comparePanel,
  copyButton,
  downloadText,
  driverDialog,
  matrixInsights,
  resultsFooter,
  sourcesPanel,
  timeEl,
  trackJumps,
  youPanel,
} from "./results-widgets.js";

const KITSILANO_REPLAY_SOURCE = "9b53a074ba6e4e17001d904d32fcb67151260eb1";
const KITSILANO_REPLAY_TAG = "replay/kitsilano-city-2026-11-21";
const demo = !!document.querySelector('meta[name="jev-demo"]');
// (the demo names the commit it was built from, so its source links keep pointing at that tree)
const buildCommit = repositoryRef(document.querySelector('meta[name="jev-commit"]')?.content);
const authoredDrives = new Map([...CHALLENGES, ...ROAD_TESTS].map((drive) => [drive.id, drive]));
const challenge = (id) => authoredDrives.get(id);
const source = (path, label = path, fragment = "") =>
  h("a", { href: repositoryArtifactUrl(path, buildCommit) + fragment, target: "_blank", rel: "noopener" }, label);
// A label with the parts a search found marked.
const marked = (text, query) =>
  query ? highlightParts(text, query).map((part) => (part.match ? h("mark", {}, part.text) : part.text)) : text;
// The address of the view being exported, for the files and the Markdown copied from it.
const pageUrl = () => location.href;
const sources = (row) =>
  row
    ? (row.sources ?? [])
        .concat(row.recording && !row.sources?.includes(row.recording) ? [row.recording] : [])
        .join(", ")
    : "";
const verdict = (row, text, note = null) =>
  h(
    "span",
    {
      class: row ? (row.passed === row.total ? "pass" : "fail") : "muted",
      title: [note, sources(row)].filter(Boolean).join("\n") || null,
    },
    text,
  );
// (set once the page has built its driver card: the summary's driver names open it)
let showDriver = () => false;
const seconds = (s) => (Number.isFinite(s) ? `${s.toFixed(1)} s` : "duration unavailable");
const submissionSource = (row) => (row?.submitter ? h("small", {}, source(row.sources[0], "Submission report")) : null);
const runSource = (row) => (row?.sources[0] ? h("small", {}, source(row.sources[0], "Run report")) : null);
// Open a gallery replay in the player further down the page, keeping the page's other settings.
function watchReplayLink(id) {
  return h(
    "a",
    {
      href: publishedReplayUrl(location.href, id).href,
      onclick: (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        history.pushState(history.state, "", publishedReplayUrl(location.href, id));
        window.dispatchEvent(new Event("published-replay-navigation"));
        $("#replay-heading").scrollIntoView();
        $("#replay-heading").focus({ preventScroll: true });
      },
    },
    "Watch the replay",
  );
}
function cellScore(cell) {
  if (!cell?.score_inputs) return null;
  return driveScores({ ...cell.score_inputs, time_s: cell.time_s }).score;
}

function pathScore(cell) {
  return cell?.comparison_score_inputs?.method === CHALLENGE_SCORE_METHOD
    ? driveScores(cell.comparison_score_inputs).score
    : null;
}

function sortHeader(label, activeDir, onclick, extra = null) {
  const arrow = activeDir === "asc" ? "▲" : activeDir === "desc" ? "▼" : "⇅";
  const ariaSort = activeDir === "asc" ? "ascending" : activeDir === "desc" ? "descending" : null;
  return h(
    "th",
    { scope: "col", "aria-sort": ariaSort },
    h(
      "button",
      { type: "button", class: "sort-btn", onclick },
      h("span", {}, label),
      h("span", { class: "sort-arrow", "aria-hidden": "true" }, arrow),
    ),
    extra,
  );
}

function cycleSort(state, column, first, head, render) {
  const focused = [...head.querySelectorAll(".sort-btn")].indexOf(document.activeElement);
  if (state.sort !== column) {
    state.sort = column;
    state.direction = first;
  } else if (state.direction === first) {
    state.direction = first === "asc" ? "desc" : "asc";
  } else {
    state.sort = "";
    state.direction = "";
  }
  render(true);
  if (focused >= 0) head.querySelectorAll(".sort-btn")[focused]?.focus();
}

function driverFamily(driver) {
  if (driver.submitter) return "community";
  if (driver.kind === "rules" || driver.kind === "agent") return "built-in";
  return "model";
}

function viewUrl(section, state) {
  const url = new URL(location.href);
  const version = $("#results-version").value;
  if (version) url.searchParams.set("suite", version);
  writeResultFilters(url.searchParams, section, state);
  url.hash = `${section}-heading`;
  return url;
}

function failedDriveLinks(drives, section) {
  return h(
    "small",
    {},
    "Failed ",
    ...drives.flatMap((drive, index) => [
      index ? ", " : "",
      h(
        "a",
        {
          href: viewUrl(section, { query: drive.id, kind: challenge(drive.id)?.roadTest ? "road-test" : "challenge" })
            .href,
        },
        challenge(drive.id)?.title ?? drive.id,
      ),
    ]),
  );
}

function summaryTable(data, { drivers, pilots }, version) {
  const maps = data.maps || {};
  const others = Math.max(0, ...drivers.map((d) => d.others?.maps || 0));
  const facets = {
    kind: {
      label: "Driver type",
      choices: [
        ["", "All driver types"],
        ["built-in", "Built-in drivers"],
        ["model", "Models"],
        ["community", "Community submissions"],
      ],
    },
    coverage: {
      label: "Measured suite",
      choices: [
        ["", "Any measured suite"],
        ["guarded", "Guarded challenges"],
        ["open", "Open track"],
        ["city", "City suite"],
      ],
    },
  };
  const rate = (f) => (f?.total ? f.passed / f.total : null);
  const columns = {
    driver: (row) => driverDisplayName(data, row.id),
    guarded: (row) => rate(row.challenges),
    open: (row) => rate(row.open),
    cost: (row) => (row.challenges ?? row.open)?.cost_usd ?? null,
    decisions: (row) => row.share,
  };
  const state = readResultFilters(new URL(location.href).searchParams, "summary", {
    ...Object.fromEntries(Object.entries(facets).map(([name, facet]) => [name, facet.choices.map(([id]) => id)])),
    sort: Object.keys(columns),
    direction: ["asc", "desc"],
  });
  const models = new Map();
  for (const run of data.rows) {
    if (suiteVersion(run) !== version) continue;
    if (!models.has(run.driver)) models.set(run.driver, []);
    models.get(run.driver).push(run.model, run.model_requested);
  }
  const visibleDrivers = () =>
    drivers
      .filter((driver) => {
        if (state.kind && state.kind !== driverFamily(driver)) return false;
        if (state.coverage === "guarded" && !driver.challenges) return false;
        if (state.coverage === "open" && !driver.open) return false;
        if (state.coverage === "city" && !driver.others && !Object.values(driver.home).some(Boolean)) return false;
        return queryMatches(state.query, [
          driverDisplayName(data, driver.id),
          driver.id,
          driver.model,
          ...(models.get(driver.id) ?? []),
        ]);
      })
      .sort((a, b) =>
        state.sort ? compareValues(columns[state.sort](a), columns[state.sort](b), state.direction) : 0,
      );
  const ranks = rankDrivers(drivers);
  const homeText = (d) =>
    Object.values(d.home).some(Boolean)
      ? WEATHERS.map((w) => (d.home[w] ? fractionText(d.home[w]) : "-")).join(" / ")
      : "not run";
  // (the table as text, to paste into an issue or a pull request)
  const markdown = () =>
    markdownExport(
      `${suiteLabel(version)}: summary`,
      [
        "Rank",
        "Driver",
        "Model",
        "Challenges",
        "Open track",
        `City, ${maps[HOME_MAP] || HOME_MAP} (${WEATHERS.join(" / ")})`,
        "Other maps",
        "Own decisions",
        "Cost",
      ],
      visibleDrivers().map((d) => [
        rankText(ranks.get(d.id)),
        driverDisplayName(data, d.id),
        d.model || "none",
        d.challenges ? fractionPercentText(d.challenges) : "not run",
        d.open ? fractionPercentText(d.open) : "not run",
        homeText(d),
        d.others ? fractionText(d.others) : "not run",
        d.challenges && d.challenges.model_share !== undefined ? percentText(d.share) : "n/a",
        moneyText(columns.cost(d)),
      ]),
      { url: viewUrl("summary", state).href, align: ["r"] },
    );
  const exportCsv = () => {
    const headers = [
      "Driver",
      "Model",
      "Challenges",
      "Open track",
      "Open flagged choices",
      `City suite ${maps[HOME_MAP] || HOME_MAP}`,
      `City suite ${others} other maps`,
      "Own decisions",
      "Cost USD",
      "Cost track",
    ];
    const rows = visibleDrivers().map((d) => [
      d.label,
      d.model || "none",
      d.challenges ? fractionText(d.challenges) : "not run",
      d.open ? fractionText(d.open) : "not run",
      d.open?.flagged_choices ?? "",
      homeText(d),
      d.others ? fractionText(d.others) : "not run",
      d.challenges && d.challenges.model_share !== undefined ? percentText(d.share) : "n/a",
      columns.cost(d) ?? "",
      d.costTrack ?? (d.challenges ? "guarded" : ""),
    ]);
    downloadCsv(`jev-results-summary-${version}.csv`, headers, rows);
  };
  const exportJson = () =>
    downloadJson(`jev-results-summary-${version}.json`, {
      ...exportEnvelope("summary", {
        version,
        url: pageUrl(),
        shown: visibleDrivers().length,
        of: drivers.length,
      }),
      filters: { ...state },
      drivers: visibleDrivers().map((driver) => ({ ...driver, cost: columns.cost(driver) })),
      pilots,
    });
  // (the highest pass rate in the challenge and open-track columns, when one driver alone has it)
  const bestChallenges = bestIndex(drivers.map((d) => rate(d.challenges)));
  const bestOpen = bestIndex(drivers.map((d) => rate(d.open)));
  const best = (on) => (on ? { class: "best-cell", title: "Highest pass rate in this column" } : {});
  const thead = h("thead");
  const tbody = h("tbody");
  const tfoot = h("tfoot");
  const countEl = h("span", { class: "results-toolbar-count", role: "status" });
  const sort = (label, column, first) =>
    sortHeader(label, state.sort === column ? state.direction : null, () =>
      cycleSort(state, column, first, thead, render),
    );
  // (your own practice on this browser, as a last line under the drivers: the same count the
  // challenge table's You column adds up to)
  const yours = yourProgress(challengeMatrix(data, "challenges", version).rows);
  tfoot.replaceChildren(
    ...(yours
      ? [
          h(
            "tr",
            { class: "results-totals results-you-row" },
            h("th", { scope: "row" }, "You", h("small", {}, "manual practice saved on this browser")),
            h("td", {}, "none"),
            h(
              "td",
              {},
              `${yours.done}/${yours.known} completed`,
              yours.attempted ? h("small", {}, `${yours.attempted} tried, not yet`) : null,
            ),
            h("td", { colspan: 5 }, h("a", { href: "#challenges-heading" }, "See each drive beside the drivers")),
          ),
        ]
      : []),
  );
  function render(persist = false) {
    if (persist) filters.persist();
    const shown = visibleDrivers();
    countEl.textContent = `Showing ${shown.length} of ${drivers.length} ranked drivers${filters.activeText()}`;
    thead.replaceChildren(
      h(
        "tr",
        {},
        sort("Driver", "driver", "asc"),
        h("th", { scope: "col" }, "Model"),
        sort("Challenges and road tests", "guarded", "desc"),
        sort("Open track", "open", "desc"),
        h("th", { scope: "col" }, `City suite, ${maps[HOME_MAP] || HOME_MAP}: ${WEATHERS.join(" · ")}`),
        h("th", { scope: "col" }, `City suite, ${others} other maps (dry)`),
        sort("Own decisions", "decisions", "desc"),
        sort("Cost of the challenges", "cost", "asc"),
      ),
    );
    tbody.replaceChildren(
      ...(shown.length
        ? shown.map((d) => {
            const i = drivers.indexOf(d);
            return h(
              "tr",
              {},
              h(
                "th",
                { scope: "row" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "text-button driver-card-link",
                    title: "Every published run of this driver",
                    onclick: () => showDriver(d.id),
                  },
                  marked(driverDisplayName(data, d.id), state.query),
                ),
                // (after the name, so the row header still starts with the driver)
                ranks.has(d.id)
                  ? h(
                      "span",
                      {
                        class: "results-rank",
                        title: `Rank by pass rate on the challenges, then on the open track${ranks.get(d.id).tied ? " (tied)" : ""}`,
                      },
                      " ",
                      rankText(ranks.get(d.id)),
                    )
                  : null,
                h("small", {}, d.about),
              ),
              h(
                "td",
                {},
                d.model ? h("code", {}, d.model) : "none",
                d.challenges?.model_requested ? h("small", {}, `asked as ${d.challenges.model_requested}`) : null,
              ),
              h(
                "td",
                best(i === bestChallenges),
                d.challenges
                  ? verdict(d.challenges, fractionPercentText(d.challenges), passIntervalText(d.challenges))
                  : verdict(null, "not run"),
                d.challenges?.failed?.length ? failedDriveLinks(d.challenges.failed, "challenges") : null,
                d.challenges ? h("small", {}, timeEl(d.challenges.date)) : null,
                submissionSource(d.challenges) ?? runSource(d.challenges),
              ),
              h(
                "td",
                best(i === bestOpen),
                d.open
                  ? verdict(d.open, fractionPercentText(d.open), passIntervalText(d.open))
                  : verdict(null, "not run"),
                d.open?.failed?.length ? failedDriveLinks(d.open.failed, "open") : null,
                d.open
                  ? h("small", {}, `${d.open.flagged_choices ?? "Unmeasured"} flagged choices · `, timeEl(d.open.date))
                  : null,
                submissionSource(d.open) ?? runSource(d.open),
              ),
              h(
                "td",
                {},
                Object.values(d.home).some(Boolean)
                  ? WEATHERS.map((w, i) => [
                      i ? " · " : "",
                      // (the cells are in the header's weather order: say which is which to a
                      // screen reader and on hover)
                      h(
                        "span",
                        { role: "group", "aria-label": `${w}: ${d.home[w] ? fractionText(d.home[w]) : "not run"}` },
                        verdict(d.home[w], d.home[w] ? fractionText(d.home[w]) : "–", w),
                      ),
                    ])
                  : verdict(null, "not run"),
                Object.values(d.home).some(Boolean)
                  ? h(
                      "small",
                      {},
                      [
                        ...new Set(
                          Object.values(d.home)
                            .filter(Boolean)
                            .map((r) => r.date),
                        ),
                      ].join(", "),
                    )
                  : null,
              ),
              h(
                "td",
                {},
                d.others
                  ? verdict({ ...d.others, sources: d.others.rows.flatMap((r) => r.sources) }, fractionText(d.others))
                  : verdict(null, "not run"),
              ),
              h("td", {}, d.challenges && d.challenges.model_share !== undefined ? percentText(d.share) : "n/a"),
              h(
                "td",
                { title: (d.challenges || d.open)?.cost_basis },
                moneyText(columns.cost(d)),
                d.costTrack ? h("small", {}, "open track") : null,
                ((each) =>
                  each === null ? null : h("small", { class: "cost-per-pass" }, `${smallMoneyText(each)} per pass`))(
                  costPerPass(d.challenges ?? d.open),
                ),
              ),
            );
          })
        : [h("tr", {}, h("td", { colspan: 8, class: "muted" }, "No ranked drivers match."))]),
    );
  }
  const filters = filterControls("summary", state, { facets, placeholder: "Search drivers and models…" }, render);
  render();
  return h(
    "div",
    { class: "table-wrap panel" },
    h(
      "div",
      { class: "results-toolbar" },
      ...filters.controls,
      countEl,
      h("span", { class: "results-toolbar-spacer" }),
      h(
        "div",
        { class: "results-toolbar-exports" },
        h("button", { type: "button", class: "chip-button", onclick: exportCsv }, "Export CSV"),
        h("button", { type: "button", class: "chip-button", onclick: exportJson }, "Export JSON"),
        ...copyButton("Copy as Markdown", markdown, "Markdown copied."),
      ),
    ),
    h(
      "div",
      { class: "table-wrap results-scroll", tabindex: 0, role: "region", "aria-labelledby": "summary-heading" },
      h("table", { class: "results-matrix", "aria-labelledby": "summary-heading" }, thead, tbody, tfoot),
    ),
    pilots.length
      ? h(
          "p",
          { class: "results-note" },
          "One-challenge pilots: ",
          pilots.map((p, i) => [
            i ? "; " : "",
            h("strong", {}, driverDisplayName(data, p.id)),
            ` (${p.model}) ${p.passed}/${p.total} on `,
            p.rows.flatMap((r) => (r.drives ?? []).map((d) => challenge(d.id)?.title || d.id)).join(", "),
            ((cost) => (cost ? `, ${moneyText(cost)} billed` : ", no cost"))(
              p.rows.reduce((t, r) => t + r.cost_usd, 0),
            ),
          ]),
        )
      : null,
  );
}

function filterControls(section, state, config, render) {
  const controls = new Map();
  let debounce;
  const search = h("input", {
    type: "search",
    maxlength: 160,
    value: state.query,
    placeholder: config.placeholder,
    "aria-label": config.placeholder.replace("…", ""),
    oninput: () => {
      state.query = search.value;
      render();
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (search.isConnected) persist();
      }, 180);
    },
    onchange: () => persist(),
    // (Escape empties the search and keeps the other filters)
    onkeydown: (event) => {
      if (event.key !== "Escape" || !search.value) return;
      event.preventDefault();
      search.value = "";
      state.query = "";
      render(true);
    },
  });
  controls.set("query", search);
  // (what is filtering the table, after the row count, for anyone who cannot see every control)
  const activeText = () => {
    const text = activeFiltersText(activeFilters(state, config.facets));
    return text ? ` · ${text}` : "";
  };
  for (const [key, { label, choices }] of Object.entries(config.facets)) {
    const select = h(
      "select",
      {
        "aria-label": label,
        onchange: () => {
          state[key] = select.value;
          render(true);
        },
      },
      ...choices.map(([value, name]) => h("option", { value }, name)),
    );
    controls.set(key, select);
  }
  const reset = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: () => {
        Object.assign(state, RESULTS_FILTERS);
        sync();
        render(true);
        search.focus();
      },
    },
    "Reset filters",
  );
  // (the filters are in the address already; the link opens this table with them)
  const copyStatus = h("span", { class: "results-copy-status", role: "status" });
  const copyFallback = h("input", {
    type: "url",
    class: "results-share-value",
    readonly: true,
    hidden: true,
    "aria-label": `Link to the ${section} view`,
  });
  const copyLink = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: async () => {
        clearTimeout(debounce);
        persist();
        const url = viewUrl(section, state);
        const copied = await copyText(url.href);
        if (!copyLink.isConnected) return;
        copyFallback.hidden = copied;
        copyStatus.textContent = copied ? "Link copied." : "Copy the selected link.";
        if (!copied) {
          copyFallback.value = url.href;
          copyFallback.focus();
          copyFallback.select();
        }
      },
    },
    "Copy link to this view",
  );
  function sync() {
    for (const [key, control] of controls) control.value = state[key];
  }
  sync();
  const persist = () => {
    const url = new URL(location.href);
    writeResultFilters(url.searchParams, section, state);
    if (url.href === location.href) return;
    try {
      history.replaceState(history.state, "", url);
      window.dispatchEvent(new Event("results-view-change"));
    } catch {
      // Filtering remains available when the browser throttles URL updates.
    }
  };
  return {
    controls: [...controls.values(), reset, copyLink, copyFallback, copyStatus],
    persist,
    activeText,
    // (set a search or a facet from outside the toolbar, as a click in a breakdown does)
    set(key, value) {
      state[key] = value;
      sync();
      render(true);
      controls.get(key)?.focus();
    },
  };
}

// Your practice status of a table row, from this browser's saved progress; null without storage.
function yourStatusReader() {
  const practice = readPractice();
  const roadTests = readRoadTests();
  if (!practice?.available || !roadTests?.available) return null;
  return (row) => {
    const c = challenge(row.id);
    if (!c) return null;
    return c.roadTest ? roadTestStatus(c, roadTests.records) : practiceStatus(c, practice.records);
  };
}
function yourProgress(rows) {
  const status = yourStatusReader();
  return status && rows.length ? youVersus(rows, status) : null;
}

const coverage = {
  label: "Coverage",
  choices: [
    ["", "All coverage"],
    ["complete", "All drivers measured"],
    ["missing", "Missing driver results"],
  ],
};
const outcome = (open) => ({
  label: "Result outcome",
  choices: [
    ["", "All outcomes"],
    ["any", open ? "Failures or flags" : "Failures / disagreements"],
    ["fail", "Any failure"],
    ["pass", "All measured pass"],
    ["split", "Split verdicts"],
    ...(open ? [["flags", "Flagged choices"]] : []),
  ],
});
const facet = (label, all, values, name = (value) => value) => ({
  label,
  choices: [["", all], ...[...new Set(values)].sort((a, b) => name(a).localeCompare(name(b))).map((v) => [v, name(v)])],
});

function tableFilters(section, data, table, extra, placeholder, keys) {
  const driverName = (id) => driverDisplayName(data, id);
  const facets = {
    issues: outcome(section === "open"),
    coverage,
    map: facet(
      "Filter by map",
      "All maps",
      table.rows.map((row) => row.map),
      (map) => mapDisplayName(data, map),
    ),
    driver: facet("Filter by driver availability", "Any published driver", table.drivers, driverName),
    ...extra,
  };
  const options = Object.fromEntries(
    Object.entries(facets).map(([key, value]) => [key, value.choices.map(([id]) => id)]),
  );
  options.sort = [...keys, ...table.drivers.map((id) => `driver-${id}`)];
  options.direction = ["asc", "desc"];
  return {
    state: readResultFilters(new URL(location.href).searchParams, section, options),
    config: { facets, placeholder },
  };
}

function challengeTable(
  matrix,
  data,
  { open = false, version = LEGACY_SUITE, publications = [], more = null, guarded = null } = {},
) {
  more?.replaceChildren();
  if (!matrix.runs.length) return h("p", { class: "muted" }, "No run published yet.");
  const section = open ? "open" : "challenges";
  // (driver columns hidden with the Columns control, kept in the address)
  const hidden = readHidden(new URL(location.href).searchParams, section, matrix.drivers);
  const shownIndexes = () =>
    matrix.drivers.map((_, index) => index).filter((index) => !hidden.has(matrix.drivers[index]));
  const isModel = (index) => {
    const driver = Object.hasOwn(data.drivers, matrix.drivers[index]) ? data.drivers[matrix.drivers[index]] : null;
    return Boolean(driver?.kind) && driver.kind !== "rules" && driver.kind !== "agent";
  };
  const practice = open ? null : readPractice();
  const roadTests = open ? null : readRoadTests();
  const you = !!practice?.available && !!roadTests?.available;
  const galleryId = (row, index) =>
    open && row.cells[index] ? publishedReplayOf(row.id, matrix.drivers[index], matrix.runs[index]) : null;
  const decisionRuns = matrix.runs.map((run) =>
    publications.find(
      (p) =>
        p.recording === run.recording &&
        p.driver === run.driver &&
        p.suite_version === version &&
        p.track === (open ? "open" : "guarded") &&
        p.date === run.date &&
        run.sources.includes(p.report),
    ),
  );
  const { state, config } = tableFilters(
    section,
    data,
    matrix,
    {
      ...(open
        ? {
            replay: {
              label: "Browser replay availability",
              choices: [
                ["", "All replay availability"],
                ["available", "Has a browser replay"],
                ["missing", "No browser replay"],
              ],
            },
          }
        : {}),
      ...(you
        ? {
            practice: {
              label: "Your practice status",
              choices: [
                ["", "All practice status"],
                ["untried", "Untried"],
                ["attempted", "Attempted"],
                ["completed", "Completed or passed"],
                ["beat", "Completed by you, failed by a model"],
              ],
            },
          }
        : {}),
      kind: {
        label: "Drive type",
        choices: [
          ["", "All drive types"],
          ["challenge", "Challenges"],
          ["road-test", "Road tests"],
        ],
      },
      metric: {
        label: "Driver column sort metric",
        choices: [
          ["", "Sort driver by score"],
          ["path", "Sort driver by path score"],
          ["duration", "Sort driver by duration"],
          ["pass", "Sort driver by pass/fail"],
          ...(open ? [["flags", "Sort driver by flags"]] : []),
          ["incidents", "Sort driver by incident count"],
        ],
      },
    },
    open ? "Search open track challenges…" : "Search challenges…",
    ["challenge", "map"],
  );

  const thead = h("thead");
  const tbody = h("tbody");
  const tfoot = h("tfoot");
  const hardest = h("p", { class: "results-note results-hardest" });
  // (your own practice on this browser beside the published drivers; guarded table only)
  const yourStatus = (row) => {
    const c = challenge(row.id);
    if (!c) return null;
    return c.roadTest ? roadTestStatus(c, roadTests.records) : practiceStatus(c, practice.records);
  };
  const countEl = h("span", { class: "results-toolbar-count", role: "status" });
  const rowTitle = (row) => challenge(row.id)?.title || row.id;
  const rowMap = (row) => mapDisplayName(data, row.map);
  const visibleRows = () =>
    filterResultRows(matrix.rows, state, {
      drivers: matrix.drivers,
      describe: (row) => [
        rowTitle(row),
        row.id,
        rowMap(row),
        row.map,
        ...row.cells.flatMap((cell) => cell?.failures ?? []),
      ],
      kind: (row) => (challenge(row.id)?.roadTest ? "road-test" : "challenge"),
      practice: (row) => {
        if (state.practice === "beat") return beatModel(row, yourStatus, isModel) ? "beat" : null;
        const status = yourStatus(row);
        return status === "passed" ? "completed" : status;
      },
      replay: (row, driver) => matrix.drivers.some((id, index) => (!driver || id === driver) && galleryId(row, index)),
      failed: (cell) => !cell.pass,
      metric: (row, column, metric) => {
        if (column === "challenge") return rowTitle(row);
        if (column === "map") return rowMap(row);
        const cell = row.cells[matrix.drivers.indexOf(column.slice(7))];
        if (!cell) return null;
        if (metric === "pass") return Number(cell.pass);
        if (metric === "path") return pathScore(cell);
        if (metric === "duration") return cell.time_s ?? null;
        if (metric === "flags") return cell.flagged_choices ?? null;
        if (metric === "incidents")
          return cell.incident_counts ? Object.values(cell.incident_counts).reduce((total, n) => total + n, 0) : null;
        return cellScore(cell);
      },
    });
  const toggleSort = (col) =>
    cycleSort(
      state,
      col,
      ["challenge", "map"].includes(col) || state.metric === "duration" ? "asc" : "desc",
      thead,
      render,
    );
  // The panels under the table, redrawn with the rows shown (ui/results-widgets.js).
  const driverName = (id) => driverDisplayName(data, id);
  const titleOf = (id) => rowTitle({ id });
  const insights = matrixInsights({
    title: open ? "open track" : "challenge",
    name: driverName,
    rowTitle: titleOf,
    mapName: (map) => mapDisplayName(data, map),
    kindOf: (row) => (challenge(row.id)?.roadTest ? "road-test" : "challenge"),
    onSearch: (text) => filters.set("query", text),
    onOutcome: (value) => filters.set("issues", value),
  });
  const compare = comparePanel({
    section,
    drivers: matrix.drivers,
    name: driverName,
    score: cellScore,
    rowTitle: titleOf,
    onSearch: (text) => filters.set("query", text),
  });
  const youNote = you
    ? youPanel({
        rowTitle: titleOf,
        driveUrl: (id) => appUrl("", { challenge: id }),
        onBeat: () => filters.set("practice", "beat"),
      })
    : null;

  const render = (persist = false) => {
    if (persist) filters.persist();
    const rows = visibleRows();
    const indexes = shownIndexes();
    const shownDrivers = indexes.map((index) => matrix.drivers[index]);
    // (the rows as the table shows them: the driver columns left after hiding)
    const shownRows = rows.map((row) => ({ ...row, cells: indexes.map((index) => row.cells[index]) }));
    countEl.textContent = `Showing ${rows.length} of ${matrix.rows.length}${filters.activeText()}`;
    insights.update(shownRows, shownDrivers);
    compare.update(rows);
    youNote?.update(rows, yourStatus, isModel);
    // (per-driver totals of the rows shown, and the drives most drivers failed: lab/results-insights.js)
    tfoot.replaceChildren(
      ...(rows.length > 1
        ? [
            h(
              "tr",
              { class: "results-totals" },
              h("th", { scope: "row" }, `${rows.length} shown`),
              ...matrixTotals(shownRows, shownDrivers, cellScore).map((total) => h("td", {}, matrixTotalText(total))),
              you
                ? h(
                    "td",
                    {},
                    `${rows.filter((row) => ["completed", "passed"].includes(yourStatus(row))).length}/${rows.length} done`,
                  )
                : null,
              h("td", { colspan: 2 }),
            ),
          ]
        : []),
    );
    const worst = hardestDrives(rows, 5);
    hardest.hidden = !worst.length;
    // (each name narrows the table to that drive, through its search box)
    hardest.replaceChildren(
      ...(worst.length
        ? [
            "Failed by the most drivers: ",
            ...worst.flatMap((r, i) => [
              i ? ", " : "",
              h(
                "button",
                {
                  type: "button",
                  class: "text-button results-hardest-link",
                  onclick: () => {
                    const search = filters.controls[0];
                    search.value = r.id;
                    search.dispatchEvent(new Event("input"));
                    search.focus();
                  },
                },
                rowTitle({ id: r.id }),
              ),
              ` (${r.failed} of ${r.measured})`,
            ]),
            ".",
          ]
        : []),
    );
    thead.replaceChildren(
      h(
        "tr",
        {},
        sortHeader("Challenge", state.sort === "challenge" ? state.direction : null, () => toggleSort("challenge")),
        ...indexes.map((idx) => {
          const id = matrix.drivers[idx];
          const run = matrix.runs[idx];
          const flaggedMeta =
            open && run?.flagged_choices !== undefined
              ? h(
                  "span",
                  { class: `th-meta${run.flagged_choices > 0 ? " flagged-count" : ""}` },
                  `${run.flagged_choices} flagged`,
                )
              : null;
          return sortHeader(
            driverDisplayName(data, id),
            state.sort === `driver-${id}` ? state.direction : null,
            () => toggleSort(`driver-${id}`),
            flaggedMeta,
          );
        }),
        you ? h("th", { scope: "col", title: "Your own manual practice, saved on this browser" }, "You") : null,
        sortHeader("Map", state.sort === "map" ? state.direction : null, () => toggleSort("map")),
        h("th", { scope: "col" }, "Try it"),
      ),
    );
    tbody.replaceChildren(
      ...(rows.length
        ? rows.map((row) => {
            const c = challenge(row.id);
            const anchor = rowAnchor(section, row.id);
            // (among the columns shown: the one passing driver that was quickest, and the one best score)
            const shownCells = indexes.map((index) => row.cells[index]);
            const fastest = indexes[fastestIndex(shownCells)];
            const scores = shownCells.map((cell) => cellScore(cell));
            const topScore = scores.filter(Number.isFinite).length > 1 ? indexes[bestIndex(scores)] : undefined;
            return h(
              "tr",
              { id: anchor, class: anchor === targetRow ? "row-target" : null },
              h(
                "th",
                { scope: "row", title: c?.description || null },
                marked(rowTitle(row), state.query),
                " ",
                h(
                  "a",
                  {
                    class: "row-permalink",
                    href: `#${anchor}`,
                    "aria-label": `Link to ${rowTitle(row)} in this table`,
                    title: "Link to this row",
                  },
                  "#",
                ),
                c?.roadTest ? h("small", {}, "Road test") : null,
                ((text) => (text ? h("small", { class: "row-agreement" }, text) : null))(rowAgreementText(row)),
              ),
              ...indexes.map((idx) => {
                const cell = row.cells[idx];
                const score = cellScore(cell);
                const measuredScore = pathScore(cell);
                const replay = galleryId(row, idx);
                const publication = decisionRuns[idx];
                return h(
                  "td",
                  idx === topScore ? { class: "best-cell", title: "Highest score on this drive" } : {},
                  cell
                    ? [
                        h("span", { class: cell.pass ? "pass" : "fail" }, cell.pass ? "✓ pass" : "✗ fail"),
                        idx === fastest
                          ? h(
                              "span",
                              { class: "fastest-mark", title: "Quickest of the drivers that passed" },
                              " fastest",
                            )
                          : null,
                        h(
                          "small",
                          {},
                          [seconds(cell.time_s), score !== null ? `score ${score}/100` : "score unavailable"]
                            .filter(Boolean)
                            .join(" · "),
                        ),
                        measuredScore !== null ? h("small", {}, `Path score ${measuredScore}/100`) : null,
                        open && cell.flagged_choices !== undefined && cell.flagged_choices !== null
                          ? h(
                              "small",
                              { class: cell.flagged_choices > 0 ? "flagged-count" : "" },
                              `${cell.flagged_choices} flagged choice${cell.flagged_choices === 1 ? "" : "s"}`,
                            )
                          : null,
                        cell.failures.length ? h("small", {}, cell.failures.join(", ")) : null,
                        publication?.drives.some(({ id }) => id === row.id)
                          ? h(
                              "small",
                              {},
                              recordedDecisionLink(
                                publication,
                                row.id,
                                `${driverDisplayName(data, publication.driver)}, ${rowTitle(row)}, ${publication.track} track`,
                              ),
                            )
                          : null,
                        replay ? h("small", {}, watchReplayLink(replay)) : null,
                      ]
                    : h("span", { class: "muted" }, "not run"),
                );
              }),
              you
                ? ((status) =>
                    h("td", { class: `you-cell you-${status ?? "none"}` }, status ? YOU_LABELS[status] : "—"))(
                    yourStatus(row),
                  )
                : null,
              h("td", {}, rowMap(row)),
              h(
                "td",
                {},
                c
                  ? [
                      h(
                        "a",
                        { href: appUrl("", { challenge: row.id }), "aria-label": `Drive it: ${rowTitle(row)}` },
                        "Drive it",
                      ),
                      h(
                        "small",
                        {},
                        h(
                          "a",
                          {
                            href: appUrl("", { challenge: row.id, drive: "rules" }),
                            "aria-label": `Watch Rules: ${rowTitle(row)}`,
                          },
                          "Watch Rules",
                        ),
                      ),
                    ]
                  : null,
              ),
            );
          })
        : [
            h(
              "tr",
              {},
              h(
                "td",
                { colspan: indexes.length + (you ? 4 : 3), class: "muted" },
                "No challenges match the current filter.",
              ),
            ),
          ]),
    );
  };

  const suiteSlug = open ? "open-track" : "challenges";
  // (the table as text, with the driver columns shown: a verdict, the time and any failure reason)
  const markdown = () => {
    const indexes = shownIndexes();
    return markdownExport(
      `${suiteLabel(version)}: ${open ? "open track" : "challenges and road tests"}`,
      ["Drive", "Map", ...indexes.map((index) => driverDisplayName(data, matrix.drivers[index]))],
      visibleRows().map((row) => [
        rowTitle(row),
        rowMap(row),
        ...indexes.map((index) => {
          const cell = row.cells[index];
          if (!cell) return "not run";
          const time = Number.isFinite(cell.time_s) ? ` ${cell.time_s.toFixed(1)} s` : "";
          return cell.pass ? `✓${time}` : `✗ ${cell.failures.join(", ") || "failed"}`;
        }),
      ]),
      { url: viewUrl(section, state).href },
    );
  };
  const exportCsv = () => {
    const rows = visibleRows();
    const indexes = shownIndexes();
    const headers = [
      "Challenge",
      "ID",
      "Drive type",
      "Map",
      "Map ID",
      "Track",
      "Suite version",
      ...indexes.flatMap((index) => {
        const id = matrix.drivers[index];
        const name = driverDisplayName(data, id);
        const base = [`${name} pass`, `${name} score`, `${name} path score`, `${name} time_s`, `${name} failures`];
        return open ? [...base, `${name} flagged`] : base;
      }),
    ];
    const body = rows.map((row) => [
      rowTitle(row),
      row.id,
      challenge(row.id)?.roadTest ? "road test" : "challenge",
      rowMap(row),
      row.map,
      open ? "open" : "guarded",
      version,
      ...indexes.flatMap((index) => {
        const cell = row.cells[index];
        const base = [
          cell ? (cell.pass ? "pass" : "fail") : "",
          cellScore(cell) ?? "",
          pathScore(cell) ?? "",
          cell?.time_s ?? "",
          cell?.failures.join("; ") ?? "",
        ];
        return open ? [...base, cell?.flagged_choices ?? ""] : base;
      }),
    ]);
    downloadCsv(`jev-results-${suiteSlug}-${version}.csv`, headers, body);
  };
  const exportJson = () => {
    const rows = visibleRows().map((row) => ({
      id: row.id,
      title: rowTitle(row),
      kind: challenge(row.id)?.roadTest ? "road-test" : "challenge",
      map: row.map,
      map_name: rowMap(row),
      drivers: Object.fromEntries(
        shownIndexes().map((i) => [
          matrix.drivers[i],
          row.cells[i]
            ? { ...row.cells[i], computed_score: cellScore(row.cells[i]), path_score: pathScore(row.cells[i]) }
            : null,
        ]),
      ),
    }));
    downloadJson(`jev-results-${suiteSlug}-${version}.json`, {
      ...exportEnvelope(suiteSlug, { version, url: pageUrl(), shown: rows.length, of: matrix.rows.length }),
      suite: suiteSlug,
      track: open ? "open" : "guarded",
      filters: { ...state },
      hidden_drivers: matrix.drivers.filter((id) => hidden.has(id)),
      rows,
    });
  };

  const filters = filterControls(section, state, config, render);
  const columns = columnsControl({
    drivers: matrix.drivers,
    name: driverName,
    hidden,
    onchange: () => {
      const url = new URL(location.href);
      writeHidden(url.searchParams, section, hidden, matrix.drivers);
      try {
        history.replaceState(history.state, "", url);
      } catch {
        // The columns still hide when the browser throttles URL updates.
      }
      render();
    },
  });

  render();
  if (more) {
    // (open track: what the missing filter changed for each driver that ran both tracks)
    const changes = open && guarded ? trackChanges(guarded, matrix).filter((entry) => entry.compared) : [];
    const drive = (id) =>
      h(
        "button",
        { type: "button", class: "text-button results-hardest-link", onclick: () => filters.set("query", id) },
        titleOf(id),
      );
    const list = (ids) => ids.flatMap((id, index) => [index ? ", " : "", drive(id)]);
    more.replaceChildren(
      ...[
        youNote?.node,
        changes.length
          ? h(
              "ul",
              { class: "results-note results-track-changes" },
              ...changes.map((entry) =>
                h(
                  "li",
                  {},
                  `${driverName(entry.driver)}, ${entry.compared} drives on both tracks: `,
                  entry.gained.length || entry.lost.length
                    ? [
                        entry.lost.length ? ["passed guarded and failed open: ", ...list(entry.lost)] : null,
                        entry.lost.length && entry.gained.length ? "; " : null,
                        entry.gained.length ? ["failed guarded and passed open: ", ...list(entry.gained)] : null,
                        ".",
                      ]
                    : "the same verdict on every drive.",
                ),
              ),
            )
          : null,
        matrix.drivers.length > 1 ? compare.node : null,
        insights.node,
      ].filter(Boolean),
    );
  }
  return h(
    "div",
    { class: "table-wrap panel" },
    h(
      "div",
      { class: "results-toolbar" },
      ...filters.controls,
      matrix.drivers.length > 1 ? columns : null,
      countEl,
      h("span", { class: "results-toolbar-spacer" }),
      h(
        "div",
        { class: "results-toolbar-exports" },
        h("button", { type: "button", class: "chip-button", onclick: exportCsv }, "Export CSV"),
        h("button", { type: "button", class: "chip-button", onclick: exportJson }, "Export JSON"),
        ...copyButton("Copy as Markdown", markdown, "Markdown copied."),
      ),
    ),
    h(
      "div",
      { class: "table-wrap results-scroll", tabindex: 0, role: "region", "aria-labelledby": `${section}-heading` },
      h("table", { class: "results-matrix", "aria-labelledby": `${section}-heading` }, thead, tbody, tfoot),
    ),
    hardest,
  );
}

function cityTable(grid, data, version = LEGACY_SUITE, more = null) {
  const { state, config } = tableFilters(
    "city",
    data,
    grid,
    {
      weather: facet(
        "Filter by weather",
        "All weather",
        grid.rows.map((row) => row.weather),
      ),
      metric: {
        label: "City driver sort metric",
        choices: [
          ["", "Sort driver by pass rate"],
          ["cost", "Sort driver by cost"],
          ["fallbacks", "Sort driver by fallbacks"],
          ["date", "Sort driver by date"],
          ["share", "Sort driver by model share"],
        ],
      },
    },
    "Search city or weather…",
    ["map", "weather"],
  );
  const thead = h("thead");
  const tbody = h("tbody");
  const countEl = h("span", { class: "results-toolbar-count", role: "status" });

  const mapName = (row) => mapDisplayName(data, row.map);
  const visibleRows = () =>
    filterResultRows(grid.rows, state, {
      drivers: grid.drivers,
      describe: (row) => [mapName(row), row.map, row.weather],
      failed: (cell) => cell.passed < cell.total,
      metric: (row, column, metric) => {
        if (column === "map") return mapName(row);
        if (column === "weather") return row.weather;
        const cell = row.cells[grid.drivers.indexOf(column.slice(7))];
        if (!cell) return null;
        if (metric === "cost") return cell.cost_usd ?? null;
        if (metric === "fallbacks") return cell.fallbacks ?? null;
        if (metric === "date") return cell.date ? Date.parse(cell.date) : null;
        if (metric === "share") return cell.model_share ?? null;
        return cell.total ? cell.passed / cell.total : null;
      },
    });
  const toggleSort = (col) => cycleSort(state, col, col.startsWith("driver-") ? "desc" : "asc", thead, render);
  const tfoot = h("tfoot");

  const render = (persist = false) => {
    if (persist) filters.persist();
    const rows = visibleRows();
    countEl.textContent = `Showing ${rows.length} of ${grid.rows.length}${filters.activeText()}`;
    insights.update(rows, grid.drivers);
    // (each driver's routes passed over the rows shown: lab/results-insights.js cityTotals)
    tfoot.replaceChildren(
      ...(rows.length > 1
        ? [
            h(
              "tr",
              { class: "results-totals" },
              h("th", { scope: "row" }, `${rows.length} shown`),
              h("td", {}),
              ...cityTotals(rows, grid.drivers).map((t) =>
                h("td", {}, t.cells ? fractionPercentText({ passed: t.passed, total: t.total }) : "not run"),
              ),
            ),
          ]
        : []),
    );
    thead.replaceChildren(
      h(
        "tr",
        {},
        sortHeader("Map", state.sort === "map" ? state.direction : null, () => toggleSort("map")),
        sortHeader("Weather", state.sort === "weather" ? state.direction : null, () => toggleSort("weather")),
        ...grid.drivers.map((id) =>
          sortHeader(driverDisplayName(data, id), state.sort === `driver-${id}` ? state.direction : null, () =>
            toggleSort(`driver-${id}`),
          ),
        ),
      ),
    );
    tbody.replaceChildren(
      ...(rows.length
        ? rows.map((row) =>
            h(
              "tr",
              {},
              h("th", { scope: "row" }, mapName(row)),
              h("td", {}, row.weather),
              ...row.cells.map((cell) =>
                h(
                  "td",
                  {},
                  cell
                    ? [
                        verdict(cell, fractionText(cell), passIntervalText(cell)),
                        // (a long list of failed routes folds away, so one bad run does not stretch its row)
                        cell.failed?.length > 2
                          ? h(
                              "details",
                              { class: "city-failures" },
                              h("summary", {}, `${cell.failed.length} routes failed`),
                              h("ul", {}, ...cell.failed.map((f) => h("li", {}, `${f.id}: ${f.failures.join(", ")}`))),
                            )
                          : cell.failed?.length
                            ? h("small", {}, cell.failed.map((f) => `${f.id}: ${f.failures.join(", ")}`).join("; "))
                            : null,
                        cell.note ? h("small", {}, cell.note) : null,
                        cell.date ? h("small", {}, timeEl(cell.date)) : null,
                        runSource(cell),
                        cell.recording ? h("small", {}, source(cell.recording, "Recording")) : null,
                        cell.model
                          ? h(
                              "small",
                              { title: cell.cost_basis },
                              `${percentText(cell.model_share)} model decisions · Rules fallbacks ${cell.fallbacks ?? "n/a"} · ${moneyText(cell.cost_usd)}`,
                            )
                          : null,
                      ]
                    : h("span", { class: "muted" }, "not run"),
                ),
              ),
            ),
          )
        : [
            h(
              "tr",
              {},
              h("td", { colspan: grid.drivers.length + 2, class: "muted" }, "No city runs match the current filter."),
            ),
          ]),
    );
  };

  const exportCsv = () => {
    const rows = visibleRows();
    const headers = [
      "Map",
      "Map ID",
      "Weather",
      "Suite version",
      ...grid.drivers.flatMap((id) => {
        const name = driverDisplayName(data, id);
        return [
          `${name} passed`,
          `${name} total`,
          `${name} date`,
          `${name} cost_usd`,
          `${name} fallbacks`,
          `${name} model_share`,
        ];
      }),
    ];
    const body = rows.map((row) => [
      mapName(row),
      row.map,
      row.weather,
      version,
      ...row.cells.flatMap((c) => [c?.passed, c?.total, c?.date, c?.cost_usd, c?.fallbacks, c?.model_share]),
    ]);
    downloadCsv(`jev-results-city-${version}.csv`, headers, body);
  };
  const exportJson = () => {
    const rows = visibleRows().map((row) => ({
      map: row.map,
      weather: row.weather,
      map_name: mapName(row),
      drivers: Object.fromEntries(grid.drivers.map((id, i) => [id, row.cells[i] || null])),
    }));
    downloadJson(`jev-results-city-${version}.json`, {
      ...exportEnvelope("city", { version, url: pageUrl(), shown: rows.length, of: grid.rows.length }),
      suite: "city",
      filters: { ...state },
      rows,
    });
  };
  const markdown = () =>
    markdownExport(
      `${suiteLabel(version)}: city suite, routes passed`,
      ["Map", "Weather", ...grid.drivers.map((id) => driverDisplayName(data, id))],
      visibleRows().map((row) => [
        mapName(row),
        row.weather,
        ...row.cells.map((cell) => (cell ? fractionText(cell) : "not run")),
      ]),
      { url: viewUrl("city", state).href },
    );
  const insights = cityInsights({
    name: (id) => driverDisplayName(data, id),
    mapName: (map) => mapDisplayName(data, map),
  });

  const filters = filterControls("city", state, config, render);

  render();
  more?.replaceChildren(insights.node);
  return h(
    "div",
    { class: "table-wrap panel" },
    h(
      "div",
      { class: "results-toolbar" },
      ...filters.controls,
      countEl,
      h("span", { class: "results-toolbar-spacer" }),
      h(
        "div",
        { class: "results-toolbar-exports" },
        h("button", { type: "button", class: "chip-button", onclick: exportCsv }, "Export CSV"),
        h("button", { type: "button", class: "chip-button", onclick: exportJson }, "Export JSON"),
        ...copyButton("Copy as Markdown", markdown, "Markdown copied."),
      ),
    ),
    h(
      "div",
      { class: "table-wrap results-scroll", tabindex: 0, role: "region", "aria-labelledby": "city-heading" },
      h("table", { class: "results-matrix", "aria-labelledby": "city-heading" }, thead, tbody, tfoot),
    ),
  );
}

function replayList(list, data) {
  if (!list.length) return h("p", { class: "muted" }, "No terminal replays have been published.");
  const items = h("ul");
  const counts = h("p", { role: "status" });
  const search = h("input", {
    type: "search",
    placeholder: "Search terminal replays…",
    "aria-label": "Search terminal replays",
    oninput: () => render(),
  });
  const drivers = h(
    "select",
    { "aria-label": "Terminal replay driver", onchange: () => render() },
    ...facet(
      "Driver",
      "All drivers",
      list.map((row) => row.driver),
      (id) => driverDisplayName(data, id),
    ).choices.map(([value, title]) => h("option", { value }, title)),
  );
  // (the list's filters are kept in the address as replays-query, -driver, -suite, -track and -engine)
  const fields = () => ({ query: search, driver: drivers, suite: version, track: tracks, engine });
  const persist = () => {
    const url = new URL(location.href);
    for (const [key, control] of Object.entries(fields())) {
      if (control.value) url.searchParams.set(`replays-${key}`, control.value.slice(0, 160));
      else url.searchParams.delete(`replays-${key}`);
    }
    if (url.href === location.href) return;
    try {
      history.replaceState(history.state, "", url);
    } catch {
      // Filtering remains available when the browser throttles URL updates.
    }
  };
  let shown = list;
  const script = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      title: "A bash script that replays each recording listed here in turn",
      onclick: () =>
        downloadText(
          "jev-replays.sh",
          replayScript(
            shown.map((row) => ({ ...row, driverName: driverDisplayName(data, row.driver) })),
            { title: "OpenStreetDrive published replays" },
          ),
          "text/x-shellscript;charset=utf-8",
        ),
    },
    "Download as a script",
  );
  const tracks = h(
    "select",
    {
      "aria-label": "Terminal replay track",
      onchange: () => render(),
    },
    h("option", { value: "" }, "All tracks"),
    h("option", { value: "guarded" }, "Guarded track"),
    h("option", { value: "open" }, "Open track"),
  );
  const engine = h(
    "select",
    {
      "aria-label": "Terminal replay engine",
      onchange: () => render(),
    },
    ...facet(
      "Engine",
      "All recorded engines",
      list.map((row) => row.engine || "unknown"),
      (name) => (name === "unknown" ? "Engine not recorded" : name),
    ).choices.map(([value, title]) => h("option", { value }, title)),
  );
  const version = h(
    "select",
    { "aria-label": "Terminal replay suite", onchange: () => render() },
    ...facet(
      "Suite",
      "All suites",
      list.map((r) => r.suite_version),
      suiteLabel,
    ).choices.map(([value, title]) => h("option", { value }, title)),
  );
  // (open with the filters a link carries; a value the list does not offer is ignored)
  const params = new URL(location.href).searchParams;
  for (const [key, control] of Object.entries(fields())) {
    const value = params.get(`replays-${key}`);
    if (value === null) continue;
    if (control === search) control.value = value.slice(0, 160);
    else if ([...control.options].some((option) => option.value === value)) control.value = value;
  }
  function render(save = true) {
    if (save) persist();
    const rows = list.filter(
      (r) =>
        (!version.value || version.value === r.suite_version) &&
        (!tracks.value || tracks.value === r.track) &&
        (!drivers.value || drivers.value === r.driver) &&
        (!engine.value || engine.value === (r.engine || "unknown")) &&
        queryMatches(search.value, [
          driverDisplayName(data, r.driver),
          r.label,
          r.recording,
          r.engine,
          suiteLabel(r.suite_version),
        ]),
    );
    counts.textContent = rows.length
      ? `Showing ${rows.length} of ${list.length} terminal replays`
      : "No terminal replays match.";
    shown = rows;
    script.disabled = !rows.length;
    items.replaceChildren(...rows.map(renderRecording));
  }
  function renderRecording(r) {
    const kitsilano = r.sourceCommit === KITSILANO_REPLAY_SOURCE;
    const copyStatus = h("span", { role: "status" });
    const command = h("pre", { tabindex: "0", "aria-label": "Terminal command" }, r.command);
    const copyBtn = h(
      "button",
      {
        type: "button",
        class: "chip-button results-copy-btn",
        onclick: async () => {
          copyStatus.textContent = "";
          if (await copyText(r.command)) {
            copyStatus.textContent = "Command copied.";
          } else {
            command.focus();
            const selection = document.getSelection();
            const range = document.createRange();
            range.selectNodeContents(command);
            selection?.removeAllRanges();
            selection?.addRange(range);
            copyStatus.textContent = "Use your keyboard to copy the selected command.";
          }
        },
      },
      "Copy command",
    );
    return h(
      "li",
      {},
      h("strong", {}, driverDisplayName(data, r.driver)),
      ` · ${suiteLabel(r.suite_version)} · ${r.track === "open" ? "Open track" : "Guarded track"} · ${r.label} · `,
      source(r.recording),
      r.sourceCommit
        ? h(
            "p",
            { class: "results-note" },
            "For exact replay, use ",
            h("code", {}, r.engine || "the recorded Node version"),
            " and check out ",
            h("code", {}, kitsilano ? KITSILANO_REPLAY_TAG : r.sourceCommit),
            ". Replace the recording path below with its absolute path. ",
            r.legacyReplay ? "Look for the terminal line confirming that all drives played out as recorded. " : null,
            kitsilano
              ? source(
                  "docs/validation/city-model-pilots.md",
                  "Replay worktree instructions",
                  "#replay-the-city-recordings",
                )
              : null,
          )
        : r.engine
          ? h("p", { class: "results-note" }, "Recorded on ", h("code", {}, r.engine), ".")
          : null,
      h("div", { class: "results-cmd-wrap" }, command, copyBtn),
      copyStatus,
    );
  }
  render(false);
  return h(
    "div",
    { class: "panel results-replay" },
    h(
      "p",
      {},
      "Replay other published drives in the terminal using the saved answers, with no model calls. ",
      demo ? "Clone the repository. " : "",
      "Start the server from the recorded checkout when specified (",
      h("code", {}, "uv run server.py"),
      ") and run the replay in another terminal.",
    ),
    h("div", { class: "results-toolbar" }, search, drivers, version, tracks, engine, counts, script),
    items,
    h(
      "p",
      { class: "results-note" },
      "A recording replays exactly only on the JavaScript engine and the simulation it was made on. Which drives still replay exactly on the current tree is in ",
      source("docs/model-results.md"),
      ".",
    ),
  );
}

// The row a `#challenges-row-<id>` address names: marked, and scrolled to once the tables are drawn.
let targetRow = null;
function showTargetRow(scroll = true) {
  const target = readRowAnchor(location.hash);
  targetRow = target ? location.hash.slice(1) : null;
  for (const row of document.querySelectorAll("tr.row-target")) row.classList.remove("row-target");
  const row = targetRow ? document.getElementById(targetRow) : null;
  if (!row || row.closest("[hidden]")) return;
  row.classList.add("row-target");
  if (scroll) row.scrollIntoView({ block: "center" });
}

const BASE_TITLE = document.title;
let cardDialog = null;
let pageReady = false;

async function main() {
  const status = $("#results-status");
  const page = $("main");
  status.textContent = "Loading the results…";
  // (assistive technology is told the page is filling in, and when it is done)
  page.setAttribute("aria-busy", "true");
  // (the demo downloads the results file: say how far it has got on a slow connection)
  const stopProgress = demo
    ? await import("../demo/api.js")
        .then(({ onDemoDownload, setDemoDownloadLimits }) => {
          // (this page loads once and has nothing else to show: try a failed download once more)
          setDemoDownloadLimits({ retries: 1 });
          return onDemoDownload(({ name, loaded, total, done }) => {
            if (name !== "results.json" || done || page.getAttribute("aria-busy") !== "true") return;
            status.textContent = total
              ? `Loading the results… ${Math.round((100 * loaded) / total)}%`
              : `Loading the results… ${Math.round(loaded / 1024)} kB`;
          });
        })
        .catch(() => null)
    : null;
  try {
    const [data, initialPublications] = await Promise.all([
      api("/api/results").then(checkResults),
      loadRecordedDecisions().catch(() => null),
    ]);
    let publications = initialPublications ?? [];
    const versions = resultVersions(data);
    const filter = $("#results-version");
    const runCounts = suiteRunCounts(data);
    filter.replaceChildren(
      ...(versions.length ? versions : [LEGACY_SUITE]).map((v) =>
        h(
          "option",
          { value: v },
          runCounts.has(v)
            ? `${suiteLabel(v)} (${runCounts.get(v)} run${runCounts.get(v) === 1 ? "" : "s"})`
            : suiteLabel(v),
        ),
      ),
    );
    cardDialog?.dialog.remove();
    cardDialog = driverDialog(data, {
      name: (id) => driverDisplayName(data, id),
      mapName: (map) => mapDisplayName(data, map),
      source,
      suiteLabel,
    });
    showDriver = cardDialog.open;
    $("#suite-filter").hidden = versions.length < 2;
    const opensOn = defaultSuite(data);
    const readSuite = () => selectedSuite(versions, new URL(location.href).searchParams.get("suite"), opensOn);
    filter.value = readSuite();
    const renderVersion = () => {
      const version = filter.value || LEGACY_SUITE;
      const rows = data.rows.filter((row) => suiteVersion(row) === version);
      const custom = version === CUSTOM_SUITE;
      for (const id of ["challenges", "open", "city"]) {
        $(`#results-${id}`).closest("section").hidden = custom;
        $(`.results-jumps a[href="#${id}-heading"]`).hidden = custom;
      }
      $("#results-summary").replaceChildren(
        custom
          ? h(
              "ul",
              {},
              rows.map((row) =>
                h(
                  "li",
                  {},
                  `${driverDisplayName(data, row.driver)} · ${row.label} · ${row.track} · ${fractionText(row)} · ${row.date}`,
                  row.sources.flatMap((path, i) => [
                    " · ",
                    source(path, row.submitter ? (i ? "Recording" : "Report") : path),
                  ]),
                ),
              ),
            )
          : summaryTable(data, summary(data, version), version),
      );
      if (!custom) {
        const guarded = challengeMatrix(data, "challenges", version);
        $("#results-challenges").replaceChildren(
          challengeTable(guarded, data, { version, publications, more: $("#results-challenges-more") }),
        );
        $("#results-open").replaceChildren(
          challengeTable(challengeMatrix(data, "open", version), data, {
            open: true,
            version,
            publications,
            more: $("#results-open-more"),
            guarded,
          }),
        );
        $("#results-city").replaceChildren(cityTable(cityGrid(data, version), data, version, $("#results-city-more")));
      }
      status.textContent = statusText(suiteLabel(version), rows);
      // (the tab and a bookmark say which suite they show)
      document.title = versions.length > 1 ? `${suiteLabel(version)} · ${BASE_TITLE}` : BASE_TITLE;
      showTargetRow(false);
    };
    filter.onchange = () => {
      const url = new URL(location.href);
      url.searchParams.set("suite", filter.value);
      history.pushState(history.state, "", url);
      window.dispatchEvent(new Event("results-view-change"));
      renderVersion();
    };
    window.onpopstate = () => {
      filter.value = readSuite();
      renderVersion();
    };
    window.onhashchange = () => showTargetRow();
    renderVersion();
    // (on the local app the replay commands name the port this page is served on)
    $("#results-replay").replaceChildren(replayList(recordings(data, { port: replayPort(location.port, demo) }), data));
    $("#results-sources").replaceChildren(sourcesPanel(data, source));
    if (!pageReady) {
      pageReady = true;
      $("#results-tools")?.replaceChildren(compactToggle());
      trackJumps($(".results-jumps"));
      api("/api/health")
        .catch(() => null)
        .then((health) => {
          const version = document.querySelector('meta[name="jev-version"]')?.content || health?.version || null;
          $("#results-footer")?.replaceChildren(
            resultsFooter({
              version: version?.replace(/-demo$/, ""),
              commit: buildCommit === "main" ? null : buildCommit,
              commitUrl: `https://github.com/BrendanH18/OpenStreetDrive/commit/${buildCommit}`,
            }),
          );
        });
    }
    const news = newRunsText(newRuns(data), (id) => driverDisplayName(data, id));
    if (news) status.after(h("p", { class: "results-note results-new" }, news));
    // (a card link opens on the driver it names)
    const cardDriver = readDriverParam(new URL(location.href).searchParams, data);
    if (cardDriver) showDriver(cardDriver);
    const reader = $("#recorded-decisions");
    const mount = () => mountRecordedDecisions(reader, publications, data, (id) => challenge(id)?.title ?? id);
    if (initialPublications) mount();
    else {
      const retry = h("button", { type: "button", class: "chip-button" }, "Retry decision summaries");
      reader.replaceChildren(h("p", { role: "status" }, "Could not load recorded decisions."), retry);
      retry.onclick = async () => {
        retry.disabled = true;
        try {
          publications = await loadRecordedDecisions();
          renderVersion();
          mount();
          reader.querySelector("select").focus();
        } catch {
          reader.querySelector('[role="status"]').textContent = "Decision summaries are still unavailable.";
        } finally {
          retry.disabled = false;
        }
      };
    }
    // The tables above the replay grow after a direct link has already scrolled to its fragment.
    const anchor = document.getElementById(location.hash.slice(1));
    if (targetRow) showTargetRow();
    else if (anchor?.closest("main") && !anchor.closest("[hidden]")) anchor.scrollIntoView();
  } catch (err) {
    const retry = h("button", { type: "button", class: "chip-button", onclick: main }, "Retry results");
    status.replaceChildren(
      `Could not load the results. ${err.message} `,
      h("span", { class: "results-load-advice" }, `${loadErrorAdvice(err, navigator.onLine !== false)} `),
      retry,
    );
    // (a retry that fails again leaves the keyboard on the button that was pressed)
    if (document.activeElement === document.body || !document.activeElement) retry.focus();
  } finally {
    stopProgress?.();
    page.setAttribute("aria-busy", "false");
  }
}

// (/ focuses the first visible table search from anywhere outside a field, as in the arena)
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
  const search = [...document.querySelectorAll('main input[type="search"]')].find(
    (input) => !input.closest("[hidden]"),
  );
  if (!search) return;
  event.preventDefault();
  search.focus();
  search.select();
});

main();
mountPublishedReplay($("#published-replay"));
