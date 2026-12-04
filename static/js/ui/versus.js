// What the drive report's same-drive comparison shows under its table (ui/drive-report.js): where you
// stand among the published drivers, what their verdicts say about the drive, who failed the same way,
// the open track, the other published drivers, a bar per duration, the score's parts, and the
// comparison as text or CSV. Everything is read from lab/versus.js `versusModel`.
import { copyText, h } from "../common.js";
import {
  SCORE_PARTS,
  VERSUS_CSV_HEADERS,
  otherDriverText,
  scoreStandingText,
  sharedFailureText,
  timeStandingText,
  versusCsvRows,
  versusText,
} from "../lab/versus.js";
import { downloadCsv } from "./export.js";

const partsLine = (row) =>
  `${row.label}: ${Object.entries(SCORE_PARTS)
    .map(([key, name]) => `${name.toLowerCase()} ${row.parts[key]}${key === "progress" ? "%" : ""}`)
    .join(", ")}`;

// `title` names the drive in the copied text and the CSV file; `slug` is its id.
export function comparisonExtras(data, model, { title, slug }) {
  const standing = [timeStandingText(model.timeStanding), scoreStandingText(model.scoreStanding)].filter(Boolean);
  const shared = sharedFailureText(model.shared);
  const withParts = [model.you, ...model.rows].filter((row) => row.parts);
  const status = h("span", { class: "comparison-copy-status muted", role: "status" });
  return h(
    "div",
    { class: "comparison-extras" },
    standing.length ? h("p", { class: "comparison-standing" }, `${standing.join(" · ")}.`) : null,
    model.difficulty ? h("p", { class: "comparison-difficulty muted" }, model.difficulty) : null,
    shared ? h("p", { class: "comparison-shared" }, shared) : null,
    model.open.length
      ? h("p", { class: "comparison-open muted" }, `On the open track: ${model.open.map((o) => o.text).join(" · ")}.`)
      : null,
    model.others.length
      ? h(
          "p",
          { class: "comparison-others muted" },
          `Also published: ${model.others.map(otherDriverText).join(" · ")}.`,
        )
      : null,
    model.bars.length
      ? h(
          "ul",
          { class: "comparison-bars", "aria-label": "Durations compared" },
          model.bars.map((bar) =>
            h(
              "li",
              { class: bar.pass === false ? "comparison-bar failed" : "comparison-bar" },
              h("span", { class: "comparison-bar-label" }, bar.label),
              h(
                "span",
                { class: "comparison-bar-track", "aria-hidden": "true" },
                h("i", { style: { width: `${Math.max(2, Math.round(bar.share * 100))}%` } }),
              ),
              h("span", { class: "comparison-bar-value" }, `${bar.time_s.toFixed(1)} s`),
            ),
          ),
        )
      : null,
    withParts.length > 1
      ? h(
          "div",
          { class: "comparison-parts" },
          h("h4", { class: "comparison-parts-heading" }, "What the benchmark scores are made of"),
          h(
            "ul",
            {},
            withParts.map((row) => h("li", {}, partsLine(row))),
          ),
          h(
            "p",
            { class: "muted" },
            "The score is progress times the mean of pace, comfort and margin. Pace compares the time with an unimpeded drive, comfort reads jerk, harsh braking and cornering, and margin reads time to collision, headway and emergency braking.",
          ),
        )
      : null,
    h(
      "div",
      { class: "comparison-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            status.textContent = (await copyText(versusText(title, model)))
              ? "Comparison copied."
              : "Could not copy the comparison.";
          },
        },
        "Copy comparison",
      ),
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: () => {
            downloadCsv(`jev-comparison-${slug}.csv`, VERSUS_CSV_HEADERS, versusCsvRows(data, model));
            status.textContent = "Comparison exported as CSV.";
          },
        },
        "Export CSV",
      ),
      status,
    ),
  );
}
