// Two parts of the drive report (ui/drive-report.js): your own note on the drive, and this report beside
// any other saved drive of the same one. Data from lab/practice-notes.js and lab/history-tools.js.
import { h } from "../common.js";
import { attemptLabel, attemptRows, otherAttempts } from "../lab/history-tools.js";
import { NOTE_LIMIT, readNotes, saveNote } from "../lab/practice-notes.js";

// A note on a challenge or road test, saved with the button and shown on its library card.
export function noteEditor(challenge) {
  const status = h("span", { class: "drive-note-status muted", role: "status" });
  const text = h("textarea", { class: "drive-note-text", rows: 2, maxlength: NOTE_LIMIT, "aria-label": "Your note" });
  text.value = readNotes()[challenge.id] ?? "";
  return h(
    "form",
    {
      class: "drive-note",
      onsubmit: (event) => {
        event.preventDefault();
        status.textContent = !saveNote(challenge.id, text.value)
          ? "Browser storage is unavailable, so the note was not saved."
          : text.value.trim()
            ? "Note saved. It shows on this drive's card in the library."
            : "Note removed.";
      },
    },
    h("h3", {}, "Your note for next time"),
    text,
    h("button", { type: "submit", class: "chip-button" }, "Save note"),
    " ",
    status,
  );
}

// A picker of the other saved drives of this one, yours or an AI's, and the two reports side by side.
// Null when there is no other.
export function attemptPicker(report, history, verdictOf = () => null) {
  const others = otherAttempts(history, report);
  if (!others.length) return null;
  const table = h("table", { class: "attempt-compare-table", hidden: true });
  const picker = h(
    "select",
    {
      "aria-label": "Saved drive to compare with",
      onchange: () => {
        const other = others[Number(picker.value)];
        table.hidden = picker.value === "";
        if (picker.value === "") return;
        table.replaceChildren(
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ["", "This drive", attemptLabel(other), "Change"].map((label) => h("th", { scope: "col" }, label)),
            ),
          ),
          h(
            "tbody",
            {},
            attemptRows(report, other, verdictOf).map((row) =>
              h(
                "tr",
                {},
                h("th", { scope: "row" }, row.label),
                h("td", {}, row.mine),
                h("td", {}, row.theirs),
                h("td", {}, row.change),
              ),
            ),
          ),
        );
      },
    },
    h("option", { value: "" }, "Choose a saved drive"),
    others.map((other, i) => h("option", { value: String(i) }, attemptLabel(other))),
  );
  return h(
    "div",
    { class: "attempt-compare" },
    h("label", {}, "Compare with another saved drive of this one ", picker),
    table,
  );
}
