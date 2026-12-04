// The arena page's panels that are drawn from one evaluation or the saved history: outcome chips,
// the drives-by-agents matrix, the column chooser, the run details' readings and the trend across
// saved runs. Each returns DOM nodes from the data and callbacks it is given; lab/arena.js places
// them. The readings themselves are in lab/arena-insights.js and lab/arena-history-tools.js.
import { h } from "../common.js";
import { downloadCsv } from "../ui/export.js";
import {
  attemptDiff,
  choiceHistogram,
  choiceText,
  decisionsCsv,
  eventsCsv,
  failuresHelp,
  firstDivergence,
  outcomeCounts,
  resultMatrix,
  simRate,
  sourceCounts,
  tallyText,
  timelineMarks,
} from "./arena-insights.js";
import { passRateTrend, trendText, verdictFlips } from "./arena-history-tools.js";

const OUTCOME_LABELS = { pass: "pass", fail: "fail", stopped: "stopped", error: "simulation error" };

// "12 pass · 3 fail": one button per outcome present; pressing one narrows the table to it.
export function outcomeChips(results, current, onPick) {
  const counts = outcomeCounts(results);
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([outcome, n]) =>
      h(
        "button",
        {
          type: "button",
          class: `toggle outcome-chip outcome-${outcome}`,
          "aria-pressed": String(current === outcome),
          title: current === outcome ? "Show every outcome" : `Show only ${OUTCOME_LABELS[outcome]} attempts`,
          onclick: () => onPick(current === outcome ? "" : outcome),
        },
        `${n} ${OUTCOME_LABELS[outcome]}`,
      ),
    );
}

const cellText = (r) =>
  r.stopped ? "stopped" : r.simulation_error ? "error" : r.pass ? "pass" : (r.failures ?? []).join(", ") || "fail";

// Drives down the side, agents across the top: each cell opens that attempt's run details.
export function matrixTable(results, { agentLabel, challengeLabel, onOpen }) {
  const { agents, rows } = resultMatrix(results);
  return h(
    "table",
    { class: "arena-matrix", "aria-label": "Attempts by drive and agent" },
    h(
      "thead",
      {},
      h(
        "tr",
        {},
        h("th", { scope: "col" }, "Drive"),
        agents.map((id) => h("th", { scope: "col" }, agentLabel(id))),
      ),
    ),
    h(
      "tbody",
      {},
      rows.map((row) =>
        h(
          "tr",
          { class: row.split ? "split" : null },
          h(
            "th",
            { scope: "row" },
            challengeLabel(row.challenge),
            row.track === "open" ? h("small", {}, "open track") : null,
            row.split ? h("small", { class: "delta" }, "split verdict") : null,
          ),
          row.cells.map((r) =>
            r
              ? h(
                  "td",
                  { class: r.pass && !r.stopped ? "pass" : "fail" },
                  h(
                    "button",
                    {
                      type: "button",
                      class: "result-button",
                      title: r.pass ? null : failuresHelp(r.failures),
                      "aria-label": `Inspect ${agentLabel(r.brain)} on ${challengeLabel(r.challenge)}: ${cellText(r)}`,
                      onclick: (event) => onOpen(r, event.currentTarget),
                    },
                    cellText(r),
                  ),
                  h("small", {}, Number.isFinite(r.time_s) ? `${r.time_s} s` : ""),
                )
              : h("td", { class: "empty" }, "—"),
          ),
        ),
      ),
    ),
  );
}

// Checkboxes that show or hide the table's columns (never the first).
export function columnsMenu(labels, hidden, onChange) {
  return labels.slice(1).map((label, offset) => {
    const index = offset + 1;
    return h(
      "label",
      {},
      h("input", {
        type: "checkbox",
        checked: !hidden.has(index),
        onchange: (event) => onChange(index, !event.currentTarget.checked),
      }),
      ` ${label}`,
    );
  });
}

// A strip with one mark per event at its time along the drive; a mark jumps to its event below.
function timelineStrip(events, duration, onPick) {
  if (!events.length) return null;
  return h(
    "div",
    { class: "details-strip", role: "group", "aria-label": "Events along the drive" },
    timelineMarks(events, duration).map((mark) =>
      h("button", {
        type: "button",
        class: `strip-mark strip-${mark.type.replaceAll("_", "-")}`,
        style: { left: `${mark.left}%` },
        title: mark.label,
        "aria-label": `Go to the event at ${mark.label}`,
        onclick: () => onPick(mark.index),
      }),
    ),
  );
}

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;

// The attempt beside its matched baseline attempt, field by field.
function baselineDiffTable(r, before) {
  const diff = attemptDiff(r, before);
  return h(
    "details",
    { class: "details-baseline" },
    h(
      "summary",
      {},
      `Against the baseline: ${diff.outcome.before} then, ${diff.outcome.after} now · ${diff.changed} of ${diff.rows.length} measurements changed`,
    ),
    diff.added.length ? h("p", {}, `New failures: ${diff.added.join(", ")}.`) : null,
    diff.removed.length ? h("p", {}, `No longer failing: ${diff.removed.join(", ")}.`) : null,
    h(
      "table",
      { class: "details-diff" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          ["Measurement", "Baseline", "Now", "Change"].map((label) => h("th", { scope: "col" }, label)),
        ),
      ),
      h(
        "tbody",
        {},
        diff.rows.map((row) =>
          h(
            "tr",
            { class: row.delta ? "changed" : null },
            h("th", { scope: "row" }, row.unit ? `${row.label} (${row.unit})` : row.label),
            h("td", {}, row.before),
            h("td", {}, row.after),
            h("td", {}, row.delta ? signed(row.delta) : "same"),
          ),
        ),
      ),
    ),
  );
}

// The extra readings of the run details: how fast it was computed, what its decisions chose and who
// answered, where it first chose differently from the other agents on the same drive, the baseline
// attempt beside it, the timeline strip, and CSV downloads of its decisions and events.
export function detailsReadings(result, { others = [], before = null, agentLabel, events, onEvent }) {
  const trace = result.decisions_trace || [];
  const rate = simRate(result);
  const slug = `${result.brain.replace(/[^\w-]+/g, "-")}-${result.challenge}`;
  const csvButton = (label, name, { headers, rows }) =>
    h("button", { type: "button", class: "toggle", onclick: () => downloadCsv(name, headers, rows) }, label);
  return [
    rate
      ? h(
          "p",
          { class: "details-rate" },
          `Computed in ${rate.wall_s.toFixed(1)} s: ${rate.rate.toFixed(1)}× real time${result.mode === "realtime" ? " (the realtime clock waits for the wall clock)" : ""}.`,
        )
      : null,
    trace.length ? h("p", { class: "details-choices" }, `Most chosen: ${tallyText(choiceHistogram(trace))}.`) : null,
    trace.length && sourceCounts(trace).length > 1
      ? h("p", { class: "details-sources" }, `Answered by: ${tallyText(sourceCounts(trace))}.`)
      : null,
    ...others.map((other) => {
      const split = firstDivergence(trace, other.decisions_trace || []);
      return h(
        "p",
        { class: "details-divergence" },
        split
          ? `First differs from ${agentLabel(other.brain)} at ${split.at_s} s: chose ${choiceText(split.mine)}, ${agentLabel(other.brain)} chose ${choiceText(split.theirs)}.`
          : trace.length && other.decisions_trace?.length
            ? `Chose as ${agentLabel(other.brain)} did for as long as both drove.`
            : `No decision trace to compare with ${agentLabel(other.brain)}.`,
      );
    }),
    before ? baselineDiffTable(result, before) : null,
    timelineStrip(events, result.time_s, onEvent),
    trace.length || events.length
      ? h(
          "p",
          { class: "details-links" },
          trace.length ? csvButton("Download decisions CSV", `jev-decisions-${slug}.csv`, decisionsCsv(trace)) : null,
          " ",
          events.length ? csvButton("Download events CSV", `jev-events-${slug}.csv`, eventsCsv(events)) : null,
        )
      : null,
  ].filter(Boolean);
}

// Across the saved evaluations: each agent's passes run by run, and the drives whose verdict changed
// between two runs made under the same conditions.
export function trendPanel(saved, { agentLabel, challengeLabel }) {
  const trend = passRateTrend(saved).filter(({ points }) => points.length > 1);
  const flips = verdictFlips(saved);
  if (!trend.length && !flips.length) return [];
  const when = (iso) => new Date(iso).toLocaleString();
  return [
    ...trend.map(({ brain, points }) =>
      h(
        "p",
        { class: "trend-line" },
        h("strong", {}, `${agentLabel(brain)}: `),
        `${trendText(points)} passes, oldest first`,
      ),
    ),
    flips.length
      ? h(
          "div",
          {},
          h(
            "p",
            {},
            `${flips.length} verdict${flips.length === 1 ? "" : "s"} changed between saved runs made under the same conditions:`,
          ),
          h(
            "ul",
            { class: "trend-flips" },
            flips
              .slice(0, 12)
              .map((flip) =>
                h(
                  "li",
                  { class: flip.to.pass ? "pass" : "fail" },
                  `${agentLabel(flip.brain)} · ${challengeLabel(flip.challenge)}: ${flip.from.pass ? "passed" : "failed"} ${when(flip.from.created_at)}, ${flip.to.pass ? "passed" : `failed (${flip.to.failures.join(", ") || "no verdict"})`} ${when(flip.to.created_at)}${flip.mode === "lockstep" ? "" : " · realtime clock"}`,
                ),
              ),
          ),
          flips.length > 12 ? h("p", {}, `${flips.length - 12} more not listed.`) : null,
        )
      : h("p", {}, "No verdict changed between saved runs made under the same conditions."),
  ];
}
