// The leaderboard's panels around its tables (ui/results.js): breakdowns of the rows shown, the
// head-to-head comparison, your practice beside the models, the driver card, the source inventory
// with its data checks, and the page footer. Each takes plain data from lab/results-*.js and builds DOM.

import { h, copyText } from "../common.js";
import { downloadBlob, downloadCsv, downloadJson } from "./export.js";
import {
  consensus,
  durationText,
  failureTally,
  groupBreakdown,
  headToHead,
  headToHeadText,
  incidentLabel,
  incidentTotals,
  matrixTimes,
  pairParam,
  readPair,
  relativeDayText,
  smallMoneyText,
  uniqueOutcomes,
} from "../lab/results-stats.js";
import { SOURCE_KINDS, digestText, resultWarnings, resultsDigest, sourceUsage } from "../lab/results-audit.js";
import { decisionsText, driverCard, driverRunsCsv, neighbourDriver } from "../lab/results-driver.js";
import { nextToTry, youVersus, youVersusText } from "../lab/results-you.js";
import { queryMatches } from "../lab/results-filters.js";

const COMPACT_KEY = "jev-results-compact";

// A date as a <time> whose title says how long ago it was.
export function timeEl(date, now = Date.now()) {
  if (!date) return null;
  return h("time", { datetime: date, title: relativeDayText(date, now) }, date);
}

// A button that copies `text()` and reports in a status beside it; when the clipboard is refused the
// text appears in a field, selected, to copy by hand.
export function copyButton(label, text, done = "Copied.") {
  // (a live region without the status role: each section keeps one status, its row count)
  const status = h("span", { class: "results-action-status", "aria-live": "polite" });
  const fallback = h("textarea", {
    class: "results-copy-fallback",
    readonly: true,
    hidden: true,
    rows: 4,
    "aria-label": label,
  });
  const button = h(
    "button",
    {
      type: "button",
      class: "chip-button",
      onclick: async () => {
        const value = text();
        const copied = await copyText(value);
        if (!button.isConnected) return;
        fallback.hidden = copied;
        status.textContent = copied ? done : "Copy the selected text.";
        if (!copied) {
          fallback.value = value;
          fallback.focus();
          fallback.select();
        }
      },
    },
    label,
  );
  return [button, status, fallback];
}

// A small table with a caption: `headers` and `rows` are lists of cell contents. The rows hang off the
// table directly, so a page-wide `tbody tr` count stays the main tables' own.
function miniTable(caption, headers, rows) {
  return h(
    "table",
    { class: "results-mini" },
    h("caption", {}, caption),
    h("thead", {}, h("tr", {}, ...headers.map((label) => h("th", { scope: "col" }, label)))),
    ...rows.map((cells) =>
      h("tr", {}, ...cells.map((value, i) => (i ? h("td", {}, value) : h("th", { scope: "row" }, value)))),
    ),
  );
}

const textButton = (label, onclick, title = null) =>
  h("button", { type: "button", class: "text-button results-hardest-link", title, onclick }, label);

const listed = (items) => items.flatMap((item, index) => [index ? ", " : "", item]);

// Breakdowns of the challenge rows shown: agreement, lone passes and failures, failure reasons, time,
// maps, drive types and incidents. `update(rows, drivers)` redraws for the rows and driver ids shown.
export function matrixInsights({ title, name, rowTitle, mapName, kindOf, onSearch, onOutcome }) {
  const body = h("div", { class: "results-insights-body" });
  const node = h(
    "details",
    { class: "panel results-insights" },
    h("summary", {}, `Breakdowns of the ${title} rows shown`),
    body,
  );
  const fractionCell = (cell) => (cell.total ? `${cell.passed}/${cell.total}` : "–");
  function update(rows, drivers) {
    const names = drivers.map(name);
    const agreement = consensus(rows);
    const lone = uniqueOutcomes(rows, drivers);
    const reasons = failureTally(rows);
    const times = matrixTimes(rows, drivers);
    const incidents = incidentTotals(rows, drivers);
    const drive = (id) => textButton(rowTitle(id), () => onSearch(id));
    const parts = [];
    if (agreement.compared)
      parts.push(
        h(
          "p",
          { class: "results-note results-consensus" },
          `Of ${agreement.compared} drives at least two drivers ran: `,
          textButton(
            `all passed ${agreement.all}`,
            () => onOutcome("pass"),
            "Show the drives every measured driver passed",
          ),
          " · ",
          textButton(
            `verdicts split on ${agreement.split}`,
            () => onOutcome("split"),
            "Show the drives with split verdicts",
          ),
          ` · none passed ${agreement.none}.`,
        ),
      );
    const loneLines = lone.flatMap((entry, i) => [
      entry.onlyPass.length ? h("li", {}, `Only ${names[i]} passed: `, ...listed(entry.onlyPass.map(drive))) : null,
      entry.onlyFail.length ? h("li", {}, `Only ${names[i]} failed: `, ...listed(entry.onlyFail.map(drive))) : null,
    ]);
    if (loneLines.some(Boolean)) parts.push(h("ul", { class: "results-note results-lone" }, ...loneLines));
    if (reasons.length)
      parts.push(
        h(
          "p",
          { class: "results-note results-reasons" },
          "Most frequent failure reasons: ",
          ...listed(
            reasons.map((entry) =>
              textButton(
                `${entry.reason} (${entry.count})`,
                () => onSearch(`"${entry.reason}"`),
                "Show the drives with this reason",
              ),
            ),
          ),
          ".",
        ),
      );
    if (times.some((entry) => entry.timed))
      parts.push(
        miniTable(
          "Simulated time",
          ["Driver", "Timed drives", "Total", "Median"],
          times.map((entry, i) => [
            names[i],
            entry.timed,
            entry.timed ? durationText(entry.total_s) : "–",
            entry.timed ? durationText(entry.median_s) : "–",
          ]),
        ),
      );
    const byMap = groupBreakdown(rows, drivers, (row) => row.map);
    if (byMap.length > 1)
      parts.push(
        miniTable(
          "Passes by map",
          ["Map", "Drives", ...names],
          byMap.map((group) => [mapName(group.key), group.rows, ...group.cells.map(fractionCell)]),
        ),
      );
    const byKind = groupBreakdown(rows, drivers, kindOf);
    if (byKind.length > 1)
      parts.push(
        miniTable(
          "Passes by drive type",
          ["Type", "Drives", ...names],
          byKind.map((group) => [
            group.key === "road-test" ? "Road tests" : "Challenges",
            group.rows,
            ...group.cells.map(fractionCell),
          ]),
        ),
      );
    if (incidents.kinds.length)
      parts.push(
        miniTable(
          "Incidents",
          ["Driver", "Drives reporting", ...incidents.kinds.map(incidentLabel)],
          incidents.drivers.map((entry, i) => [
            names[i],
            entry.drives,
            ...incidents.kinds.map((kind) => (entry.drives ? (entry.counts[kind] ?? 0) : "–")),
          ]),
        ),
      );
    body.replaceChildren(...(parts.length ? parts : [h("p", { class: "results-note" }, "Nothing to break down.")]));
  }
  return { node, update };
}

// The city grid by weather and by map.
export function cityInsights({ name, mapName }) {
  const body = h("div", { class: "results-insights-body" });
  const node = h(
    "details",
    { class: "panel results-insights" },
    h("summary", {}, "Breakdowns of the city rows shown"),
    body,
  );
  const cellText = (cell) => (cell.total ? `${cell.passed}/${cell.total}` : "–");
  function update(rows, drivers) {
    const names = drivers.map(name);
    const tables = [
      ["Routes passed by weather", "Weather", groupBreakdown(rows, drivers, (row) => row.weather), (key) => key],
      ["Routes passed by map", "Map", groupBreakdown(rows, drivers, (row) => row.map), mapName],
    ]
      .filter(([, , groups]) => groups.length > 1)
      .map(([caption, label, groups, show]) =>
        miniTable(
          caption,
          [label, "Rows", ...names],
          groups.map((group) => [show(group.key), group.rows, ...group.cells.map(cellText)]),
        ),
      );
    body.replaceChildren(...(tables.length ? tables : [h("p", { class: "results-note" }, "Nothing to break down.")]));
  }
  return { node, update };
}

// Two drivers side by side over the rows shown. The pair is kept in the address as
// `<section>-compare=a~b`, so a copied link opens the same comparison.
export function comparePanel({ section, drivers, name, score, rowTitle, onSearch }) {
  const param = `${section}-compare`;
  const initial = readPair(new URL(location.href).searchParams.get(param), drivers);
  const option = (id) => h("option", { value: id }, name(id));
  const pick = (label) =>
    h(
      "select",
      { "aria-label": label, onchange: () => changed() },
      h("option", { value: "" }, "Choose a driver"),
      ...drivers.map(option),
    );
  const first = pick("First driver to compare");
  const second = pick("Second driver to compare");
  first.value = initial?.[0] ?? "";
  second.value = initial?.[1] ?? "";
  const result = h("p", { class: "results-note results-compare-result", role: "status" });
  const lists = h("div", { class: "results-compare-lists" });
  let rows = [];
  function draw() {
    const [a, b] = [drivers.indexOf(first.value), drivers.indexOf(second.value)];
    lists.replaceChildren();
    if (a < 0 || b < 0) {
      result.textContent = "Choose two drivers to compare them on the drives both ran.";
      return;
    }
    if (a === b) {
      result.textContent = "Choose two different drivers.";
      return;
    }
    const outcome = headToHead(rows, a, b, score);
    const [an, bn] = [name(first.value), name(second.value)];
    result.textContent = headToHeadText(outcome, an, bn);
    const drive = (id) =>
      h(
        "li",
        {},
        textButton(rowTitle(id), () => onSearch(id), "Show this drive in the table"),
      );
    for (const [who, ids] of [
      [an, outcome.onlyFirst],
      [bn, outcome.onlySecond],
    ])
      if (ids.length) lists.append(h("div", {}, h("h4", {}, `Only ${who} passed`), h("ul", {}, ...ids.map(drive))));
  }
  function changed() {
    const url = new URL(location.href);
    const value = pairParam(first.value, second.value);
    if (value) url.searchParams.set(param, value);
    else url.searchParams.delete(param);
    try {
      history.replaceState(history.state, "", url);
    } catch {
      // The comparison still shows when the browser throttles URL updates.
    }
    draw();
  }
  const node = h(
    "div",
    { class: "panel results-compare" },
    h("h3", {}, "Head to head"),
    h("div", { class: "results-toolbar" }, h("label", {}, "Compare ", first), h("label", {}, "with ", second)),
    result,
    lists,
  );
  return {
    node,
    update(next) {
      rows = next;
      draw();
    },
  };
}

// Your practice on this browser beside the published models, and a drive to try next.
export function youPanel({ rowTitle, driveUrl, onBeat }) {
  const node = h("p", { class: "results-note results-you", hidden: true });
  return {
    node,
    update(rows, status, isModel) {
      const versus = youVersus(rows, status, isModel);
      const text = youVersusText(versus);
      node.hidden = !text;
      if (!text) return;
      const next = nextToTry(rows, status);
      node.replaceChildren(
        text,
        versus.beat.length ? " " : null,
        versus.beat.length
          ? textButton("Show them", onBeat, "Show the drives you completed that a model failed")
          : null,
        next ? " Try next: " : null,
        next ? h("a", { href: driveUrl(next.id) }, rowTitle(next.id)) : null,
        next ? ` (${next.failed} of ${next.measured} published drivers failed it).` : null,
      );
    },
  };
}

// A control that hides driver columns: one checkbox per driver; the last one shown cannot be hidden.
export function columnsControl({ drivers, name, hidden, onchange }) {
  const boxes = drivers.map((id) => {
    const box = h("input", {
      type: "checkbox",
      onchange: () => {
        if (box.checked) hidden.delete(id);
        else hidden.add(id);
        sync();
        onchange();
      },
    });
    return { id, box };
  });
  const summary = h("summary", {});
  function sync() {
    const shown = drivers.length - hidden.size;
    for (const { id, box } of boxes) {
      box.checked = !hidden.has(id);
      box.disabled = box.checked && shown === 1;
    }
    summary.textContent = hidden.size ? `Columns (${shown} of ${drivers.length})` : "Columns";
  }
  sync();
  return h(
    "details",
    { class: "results-columns" },
    summary,
    h(
      "fieldset",
      {},
      h("legend", {}, "Driver columns shown"),
      ...boxes.map(({ id, box }) => h("label", {}, box, ` ${name(id)}`)),
    ),
  );
}

// "Compact rows" for the whole page, remembered on this browser.
export function compactToggle(target = document.body) {
  let stored = false;
  try {
    stored = localStorage.getItem(COMPACT_KEY) === "1";
  } catch {
    // Storage is blocked: the toggle still works for this visit.
  }
  const box = h("input", {
    type: "checkbox",
    onchange: () => {
      target.classList.toggle("results-compact", box.checked);
      try {
        if (box.checked) localStorage.setItem(COMPACT_KEY, "1");
        else localStorage.removeItem(COMPACT_KEY);
      } catch {
        // (as above)
      }
    },
  });
  box.checked = stored;
  target.classList.toggle("results-compact", stored);
  return h(
    "label",
    { class: "results-compact-toggle", title: "Show verdicts only, without each cell's details" },
    box,
    " Compact rows",
  );
}

// One driver's whole published record in a dialog. `open(id)` shows it and puts `?driver=<id>` in the
// address; closing takes it out again.
export function driverDialog(data, { name, mapName, source, suiteLabel }) {
  const content = h("div", { class: "driver-card-body" });
  let shown = null;
  // (they stay in place while the card changes, so the keyboard does too)
  const steps = [
    [-1, "← Previous driver"],
    [1, "Next driver →"],
  ].map(([step, label]) =>
    h(
      "button",
      { type: "button", class: "chip-button", onclick: () => open(neighbourDriver(data, shown, step)) },
      label,
    ),
  );
  const dialog = h(
    "dialog",
    { class: "panel driver-card", "aria-labelledby": "driver-card-title" },
    content,
    h(
      "form",
      { method: "dialog", class: "driver-card-steps" },
      steps,
      h("button", { class: "chip-button", value: "close" }, "Close"),
    ),
  );
  const setParam = (id) => {
    const url = new URL(location.href);
    if (id) url.searchParams.set("driver", id);
    else url.searchParams.delete("driver");
    try {
      history.replaceState(history.state, "", url);
    } catch {
      // The card still opens when the browser throttles URL updates.
    }
  };
  dialog.addEventListener("close", () => setParam(null));
  document.body.append(dialog);
  const fact = (label, value) => h("div", {}, h("dt", {}, label), h("dd", {}, value));
  function open(id) {
    const card = driverCard(data, id);
    if (!card) return false;
    shown = id;
    for (const button of steps) button.disabled = !neighbourDriver(data, id, 1);
    const { totals } = card;
    const decisions = decisionsText(card.decisions);
    content.replaceChildren(
      h("h2", { id: "driver-card-title" }, name(id)),
      h(
        "p",
        { class: "results-note" },
        [card.info.about, card.info.model ? `Model ${card.info.model}` : null].filter(Boolean).join(" · "),
      ),
      h(
        "dl",
        { class: "decision-counts driver-card-totals" },
        fact("Published runs", totals.runs),
        fact("Drives passed", `${totals.passed}/${totals.drives}`),
        fact("Simulated driving", durationText(totals.driving_s)),
        fact("Distance", totals.km ? `${totals.km.toFixed(1)} km` : "n/a"),
        fact("Billed cost", smallMoneyText(totals.cost_usd)),
        fact(
          "Hard brakes",
          totals.hard_brakes_per_km === null
            ? totals.hard_brakes
            : `${totals.hard_brakes} (${totals.hard_brakes_per_km.toFixed(2)} per km)`,
        ),
        fact("Emergency brakes", totals.safety_brakes),
        fact(
          "Runs dated",
          totals.first === totals.last ? (totals.first ?? "n/a") : `${totals.first} to ${totals.last}`,
        ),
      ),
      decisions
        ? h(
            "p",
            { class: "results-note driver-card-decisions" },
            `Decisions over ${card.decisions.runs} runs: ${decisions}.`,
          )
        : null,
      h(
        "table",
        { class: "results-mini driver-card-runs" },
        h("caption", {}, "Every published run"),
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            ...["Suite", "Version", "Where", "Passed", "Date", "Cost", "Source"].map((label) =>
              h("th", { scope: "col" }, label),
            ),
          ),
        ),
        ...card.runs.map((run) =>
          h(
            "tr",
            {},
            h(
              "th",
              { scope: "row" },
              run.suite_name,
              run.track === "open" && run.suite !== "open" ? " (open track)" : "",
            ),
            h("td", {}, suiteLabel(run.suite_version)),
            h("td", {}, run.map ? `${mapName(run.map)}${run.weather ? `, ${run.weather}` : ""}` : "authored"),
            h("td", { class: run.passed === run.total ? "pass" : "fail" }, `${run.passed}/${run.total}`),
            h("td", {}, timeEl(run.date) ?? "n/a"),
            h("td", {}, run.cost_usd === null ? "n/a" : smallMoneyText(run.cost_usd)),
            h("td", {}, source(run.source, "Report")),
          ),
        ),
      ),
      card.failures.length
        ? h(
            "div",
            { class: "driver-card-failures" },
            h("h3", {}, `Failures (${card.failures.length})`),
            h(
              "ul",
              { class: "results-note" },
              ...card.failures.map((failure) =>
                h(
                  "li",
                  {},
                  h("strong", {}, failure.id),
                  ` · ${failure.suite === "open" ? "open track" : failure.suite}${failure.map ? `, ${mapName(failure.map)}${failure.weather ? ` ${failure.weather}` : ""}` : ""} · ${suiteLabel(failure.suite_version)}: ${failure.reasons.join(", ") || "no reason recorded"}`,
                ),
              ),
            ),
          )
        : h("p", { class: "results-note" }, "No failed drive in any published run."),
      h(
        "p",
        { class: "results-card-actions" },
        ...copyButton("Copy link to this card", () => location.href, "Link copied."),
        h(
          "button",
          {
            type: "button",
            class: "chip-button",
            onclick: () => {
              const { headers, rows } = driverRunsCsv(card);
              downloadCsv(`jev-driver-${id.replace(/[^\w-]+/g, "-")}-runs.csv`, headers, rows);
            },
          },
          "Export runs CSV",
        ),
      ),
    );
    setParam(id);
    if (!dialog.open) dialog.showModal();
    return true;
  }
  return { open, dialog };
}

// The source files with their kinds and how many runs cite each, the file's totals and its data checks.
export function sourcesPanel(data, source) {
  const usage = sourceUsage(data);
  const warnings = resultWarnings(data);
  const items = h("ul");
  const count = h("p", { role: "status", class: "results-note" });
  const search = h("input", {
    type: "search",
    "aria-label": "Search result sources",
    placeholder: "Search result sources…",
    oninput: () => render(),
  });
  const kinds = [...new Set(usage.map((entry) => entry.kind))];
  const kind = h(
    "select",
    { "aria-label": "Source file type", onchange: () => render() },
    h("option", { value: "" }, "All source types"),
    ...Object.keys(SOURCE_KINDS)
      .filter((id) => kinds.includes(id))
      .map((id) => h("option", { value: id }, SOURCE_KINDS[id])),
  );
  const shown = () =>
    usage.filter((entry) => (!kind.value || entry.kind === kind.value) && queryMatches(search.value, [entry.path]));
  function render() {
    const rows = shown();
    count.textContent = rows.length
      ? `Showing ${rows.length} of ${usage.length} source files`
      : "No source files match.";
    items.replaceChildren(
      ...rows.map((entry) =>
        h(
          "li",
          {},
          source(entry.path),
          h("small", { class: "source-uses" }, ` · ${entry.runs} run${entry.runs === 1 ? "" : "s"}`),
        ),
      ),
    );
  }
  render();
  const [copy, copyStatus, copyFallback] = copyButton(
    "Copy the paths shown",
    () =>
      `${shown()
        .map((entry) => entry.path)
        .join("\n")}\n`,
    "Paths copied.",
  );
  // (the file as published, for scripts/practice_versus.mjs --results or an analysis of your own)
  const whole = h(
    "button",
    { type: "button", class: "chip-button", onclick: () => downloadJson("results.json", data) },
    "Download the results file",
  );
  return h(
    "div",
    {},
    h("p", { class: "results-note results-digest" }, `This file holds ${digestText(resultsDigest(data))}.`),
    warnings.length
      ? h(
          "details",
          { class: "results-data-checks", open: true },
          h(
            "summary",
            {},
            `Data checks: ${warnings.length} inconsistenc${warnings.length === 1 ? "y" : "ies"} in ${data.rows.length} runs`,
          ),
          h("ul", { class: "results-note" }, ...warnings.map((warning) => h("li", {}, warning.message))),
        )
      : h(
          "p",
          { class: "results-note results-data-checks" },
          `Data checks: ${data.rows.length} runs checked against their drive lists, no inconsistency found.`,
        ),
    h("div", { class: "results-toolbar" }, search, kind, count, copy, copyStatus, whole),
    copyFallback,
    items,
  );
}

// A download of `text` as a file, for the replay script.
export const downloadText = (filename, text, type = "text/plain;charset=utf-8") =>
  downloadBlob(filename, new Blob([text], { type }));

// The line at the foot of the page: the version, the build commit in the demo, licence and attribution.
export function resultsFooter({ version, commit, commitUrl }) {
  return h(
    "p",
    { class: "results-note" },
    version ? `OpenStreetDrive ${version}` : "OpenStreetDrive",
    commit
      ? [
          " · built from ",
          h("a", { href: commitUrl, target: "_blank", rel: "noopener" }, h("code", {}, commit.slice(0, 7))),
        ]
      : null,
    " · Map data © ",
    h(
      "a",
      { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener" },
      "OpenStreetMap contributors",
    ),
    " (ODbL) · Code under the MIT licence.",
  );
}

// Mark the jump link of the section in view with aria-current, as the page scrolls.
export function trackJumps(nav) {
  if (!nav || typeof IntersectionObserver !== "function") return null;
  const links = new Map(
    [...nav.querySelectorAll('a[href^="#"]')]
      .map((link) => [document.getElementById(link.getAttribute("href").slice(1))?.closest("section"), link])
      .filter(([section]) => section),
  );
  const visible = new Set();
  const mark = () => {
    const current = [...links.keys()].find((section) => visible.has(section) && !section.hidden);
    for (const [section, link] of links) {
      if (section === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      mark();
    },
    { rootMargin: "-20% 0px -60% 0px" },
  );
  for (const section of links.keys()) observer.observe(section);
  return observer;
}
