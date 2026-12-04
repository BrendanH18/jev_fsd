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
  searchMatches,
} from "../lab/results-filters.js";

const KITSILANO_REPLAY_SOURCE = "9b53a074ba6e4e17001d904d32fcb67151260eb1";
const KITSILANO_REPLAY_TAG = "replay/kitsilano-city-2026-11-21";
const demo = !!document.querySelector('meta[name="jev-demo"]');
const authoredDrives = new Map([...CHALLENGES, ...ROAD_TESTS].map((drive) => [drive.id, drive]));
const challenge = (id) => authoredDrives.get(id);
const source = (path, label = path, fragment = "") =>
  h("a", { href: repositoryArtifactUrl(path) + fragment, target: "_blank", rel: "noopener" }, label);
const sources = (row) =>
  row
    ? (row.sources ?? [])
        .concat(row.recording && !row.sources?.includes(row.recording) ? [row.recording] : [])
        .join(", ")
    : "";
const verdict = (row, text) =>
  h("span", { class: row ? (row.passed === row.total ? "pass" : "fail") : "muted", title: sources(row) || null }, text);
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
        return searchMatches(state.query, [
          driverDisplayName(data, driver.id),
          driver.id,
          driver.model,
          ...(models.get(driver.id) ?? []),
        ]);
      })
      .sort((a, b) =>
        state.sort ? compareValues(columns[state.sort](a), columns[state.sort](b), state.direction) : 0,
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
      Object.values(d.home).some(Boolean)
        ? WEATHERS.map((w) => (d.home[w] ? fractionText(d.home[w]) : "-")).join(" / ")
        : "not run",
      d.others ? fractionText(d.others) : "not run",
      d.challenges && d.challenges.model_share !== undefined ? percentText(d.share) : "n/a",
      columns.cost(d) ?? "",
      d.costTrack ?? (d.challenges ? "guarded" : ""),
    ]);
    downloadCsv(`jev-results-summary-${version}.csv`, headers, rows);
  };
  const exportJson = () =>
    downloadJson(`jev-results-summary-${version}.json`, {
      version,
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
  const countEl = h("span", { class: "results-toolbar-count", role: "status" });
  const sort = (label, column, first) =>
    sortHeader(label, state.sort === column ? state.direction : null, () =>
      cycleSort(state, column, first, thead, render),
    );
  function render(persist = false) {
    if (persist) filters.persist();
    const shown = visibleDrivers();
    countEl.textContent = `Showing ${shown.length} of ${drivers.length} ranked drivers`;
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
              h("th", { scope: "row" }, driverDisplayName(data, d.id), h("small", {}, d.about)),
              h(
                "td",
                {},
                d.model ? h("code", {}, d.model) : "none",
                d.challenges?.model_requested ? h("small", {}, `asked as ${d.challenges.model_requested}`) : null,
              ),
              h(
                "td",
                best(i === bestChallenges),
                d.challenges ? verdict(d.challenges, fractionPercentText(d.challenges)) : verdict(null, "not run"),
                d.challenges?.failed?.length ? failedDriveLinks(d.challenges.failed, "challenges") : null,
                d.challenges ? h("small", {}, d.challenges.date) : null,
                submissionSource(d.challenges) ?? runSource(d.challenges),
              ),
              h(
                "td",
                best(i === bestOpen),
                d.open ? verdict(d.open, fractionPercentText(d.open)) : verdict(null, "not run"),
                d.open?.failed?.length ? failedDriveLinks(d.open.failed, "open") : null,
                d.open
                  ? h("small", {}, `${d.open.flagged_choices ?? "Unmeasured"} flagged choices · ${d.open.date}`)
                  : null,
                submissionSource(d.open) ?? runSource(d.open),
              ),
              h(
                "td",
                {},
                Object.values(d.home).some(Boolean)
                  ? WEATHERS.map((w, i) => [
                      i ? " · " : "",
                      verdict(d.home[w], d.home[w] ? fractionText(d.home[w]) : "–"),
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
      ),
    ),
    h(
      "div",
      { class: "table-wrap results-scroll", tabindex: 0, role: "region", "aria-labelledby": "summary-heading" },
      h("table", { class: "results-matrix", "aria-labelledby": "summary-heading" }, thead, tbody),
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
  });
  controls.set("query", search);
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
  return { controls: [...controls.values(), reset, copyLink, copyFallback, copyStatus], persist };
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

function challengeTable(matrix, data, { open = false, version = LEGACY_SUITE, publications = [] } = {}) {
  if (!matrix.runs.length) return h("p", { class: "muted" }, "No run published yet.");
  const section = open ? "open" : "challenges";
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

  const render = (persist = false) => {
    if (persist) filters.persist();
    const rows = visibleRows();
    countEl.textContent = `Showing ${rows.length} of ${matrix.rows.length}`;
    // (per-driver totals of the rows shown, and the drives most drivers failed: lab/results-insights.js)
    tfoot.replaceChildren(
      ...(rows.length > 1
        ? [
            h(
              "tr",
              { class: "results-totals" },
              h("th", { scope: "row" }, `${rows.length} shown`),
              ...matrixTotals(rows, matrix.drivers, cellScore).map((total) => h("td", {}, matrixTotalText(total))),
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
        ...matrix.drivers.map((id, idx) => {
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
            return h(
              "tr",
              {},
              h(
                "th",
                { scope: "row", title: c?.description || null },
                rowTitle(row),
                c?.roadTest ? h("small", {}, "Road test") : null,
                ((text) => (text ? h("small", { class: "row-agreement" }, text) : null))(rowAgreementText(row)),
              ),
              ...row.cells.map((cell, idx) => {
                const score = cellScore(cell);
                const measuredScore = pathScore(cell);
                const replay = galleryId(row, idx);
                const publication = decisionRuns[idx];
                return h(
                  "td",
                  {},
                  cell
                    ? [
                        h("span", { class: cell.pass ? "pass" : "fail" }, cell.pass ? "✓ pass" : "✗ fail"),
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
                { colspan: matrix.drivers.length + (you ? 4 : 3), class: "muted" },
                "No challenges match the current filter.",
              ),
            ),
          ]),
    );
  };

  const suiteSlug = open ? "open-track" : "challenges";
  const exportCsv = () => {
    const rows = visibleRows();
    const headers = [
      "Challenge",
      "ID",
      "Drive type",
      "Map",
      "Map ID",
      "Track",
      "Suite version",
      ...matrix.drivers.flatMap((id) => {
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
      ...row.cells.flatMap((cell) => {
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
        matrix.drivers.map((id, i) => [
          id,
          row.cells[i]
            ? { ...row.cells[i], computed_score: cellScore(row.cells[i]), path_score: pathScore(row.cells[i]) }
            : null,
        ]),
      ),
    }));
    downloadJson(`jev-results-${suiteSlug}-${version}.json`, {
      version,
      suite: suiteSlug,
      track: open ? "open" : "guarded",
      filters: { ...state },
      rows,
    });
  };

  const filters = filterControls(section, state, config, render);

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

function cityTable(grid, data, version = LEGACY_SUITE) {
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
    countEl.textContent = `Showing ${rows.length} of ${grid.rows.length}`;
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
                        verdict(cell, fractionText(cell)),
                        cell.failed?.length
                          ? h("small", {}, cell.failed.map((f) => `${f.id}: ${f.failures.join(", ")}`).join("; "))
                          : null,
                        cell.note ? h("small", {}, cell.note) : null,
                        cell.date ? h("small", {}, h("time", { datetime: cell.date }, cell.date)) : null,
                        runSource(cell),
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
    downloadJson(`jev-results-city-${version}.json`, { version, suite: "city", filters: { ...state }, rows });
  };

  const filters = filterControls("city", state, config, render);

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
  function render() {
    const rows = list.filter(
      (r) =>
        (!version.value || version.value === r.suite_version) &&
        (!tracks.value || tracks.value === r.track) &&
        (!engine.value || engine.value === (r.engine || "unknown")) &&
        searchMatches(search.value, [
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
  render();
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
    h("div", { class: "results-toolbar" }, search, version, tracks, engine, counts),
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

function sourceList(data) {
  const paths = [...new Set(data.rows.flatMap((row) => row.sources))].sort();
  const items = h("ul");
  const count = h("p", { role: "status", class: "results-note" });
  const search = h("input", {
    type: "search",
    "aria-label": "Search result sources",
    placeholder: "Search result sources…",
    oninput: () => render(),
  });
  function render() {
    const shown = paths.filter((path) => searchMatches(search.value, [path]));
    count.textContent = shown.length
      ? `Showing ${shown.length} of ${paths.length} source files`
      : "No source files match.";
    items.replaceChildren(...shown.map((path) => h("li", {}, source(path))));
  }
  render();
  return h("div", {}, h("div", { class: "results-toolbar" }, search, count), items);
}

async function main() {
  const status = $("#results-status");
  status.textContent = "Loading the results…";
  try {
    const [data, initialPublications] = await Promise.all([
      api("/api/results").then(checkResults),
      loadRecordedDecisions().catch(() => null),
    ]);
    let publications = initialPublications ?? [];
    const versions = resultVersions(data);
    const filter = $("#results-version");
    filter.replaceChildren(
      ...(versions.length ? versions : [LEGACY_SUITE]).map((v) => h("option", { value: v }, suiteLabel(v))),
    );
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
        $("#results-challenges").replaceChildren(
          challengeTable(challengeMatrix(data, "challenges", version), data, { version, publications }),
        );
        $("#results-open").replaceChildren(
          challengeTable(challengeMatrix(data, "open", version), data, { open: true, version, publications }),
        );
        $("#results-city").replaceChildren(cityTable(cityGrid(data, version), data, version));
      }
      const dates = [...new Set(rows.map((row) => row.date).filter(Boolean))].sort();
      const period = dates.length > 1 ? `, ${dates[0]} to ${dates.at(-1)}` : dates.length ? `, ${dates[0]}` : "";
      status.textContent = `${suiteLabel(version)} · ${rows.length} committed ${rows.length === 1 ? "run" : "runs"}${period}.`;
    };
    filter.addEventListener("change", () => {
      const url = new URL(location.href);
      url.searchParams.set("suite", filter.value);
      history.pushState(history.state, "", url);
      window.dispatchEvent(new Event("results-view-change"));
      renderVersion();
    });
    window.addEventListener("popstate", () => {
      filter.value = readSuite();
      renderVersion();
    });
    renderVersion();
    $("#results-replay").replaceChildren(replayList(recordings(data), data));
    $("#results-sources").replaceChildren(sourceList(data));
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
    if (anchor?.closest("main") && !anchor.closest("[hidden]")) anchor.scrollIntoView();
  } catch (err) {
    status.replaceChildren(
      `Could not load the results. ${err.message} `,
      h("button", { type: "button", class: "chip-button", onclick: main }, "Retry results"),
    );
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
