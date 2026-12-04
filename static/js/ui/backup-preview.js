import { h } from "../common.js";
import { PracticeProgressChanged, previewPracticeBackup } from "../lab/practice.js";
import { restoreEffect, restoreEffectText } from "../lab/practice-stats.js";

const actionLabels = { add: "Add", remove: "Remove", replace: "Replace" };

function progressFields(record, roadTest) {
  if (!record) return {};
  const fields = { "Drive version": record.version, Attempts: record.attempts };
  if (roadTest) {
    fields.Passes = record.passes;
    fields["Best attempt"] = record.best.pass ? "Pass" : "Fail";
    fields["Best attempt demerits"] = record.best.demerits;
    fields["Best attempt violations"] = record.best.fails;
    fields["Best attempt date"] = record.best.at;
  } else {
    fields["Clean completion"] = record.completed ? "Yes" : "No";
    fields["Best clean score"] = record.best_score ?? "Unscored";
  }
  fields["Last attempt"] = record.last_at;
  return fields;
}

function collectionList(label, section, roadTest, nameOf) {
  const totals = { add: 0, replace: 0, remove: 0, keep: 0 };
  for (const { action } of section.records) totals[action]++;
  const rows = section.records.filter(({ action }) => action !== "keep");
  return h(
    "div",
    {},
    h("h4", {}, label),
    h(
      "p",
      {},
      `${totals.add} to add · ${totals.replace} to replace · ${totals.remove} to remove · ${totals.keep} unchanged`,
    ),
    section.unreadable
      ? h("p", {}, "Some saved data could not be read. Restoring also replaces the unreadable data.")
      : null,
    section.rewrites
      ? h("p", {}, "The progress values match. Restoring rewrites the saved data in the backup format.")
      : null,
    rows.length
      ? h(
          "details",
          {},
          h("summary", {}, `Inspect changes to ${label.toLowerCase()}`),
          h(
            "ul",
            {},
            rows.map(({ id, action, before, after }) => {
              const prior = progressFields(before, roadTest),
                next = progressFields(after, roadTest);
              return h(
                "li",
                {},
                h("strong", {}, `${actionLabels[action]} · ${nameOf(id)}`),
                h(
                  "ul",
                  {},
                  Object.keys(before ? prior : next)
                    .filter((key) => prior[key] !== next[key])
                    .map((key) =>
                      h(
                        "li",
                        {},
                        `${key} · ${before && after ? `${prior[key]} → ${next[key]}` : before ? prior[key] : next[key]}`,
                      ),
                    ),
                ),
              );
            }),
          ),
        )
      : null,
  );
}

export function practiceImport(status, onImported, nameOf) {
  let generation = 0;
  const panel = h("section", {
    class: "practice-restore-preview",
    hidden: true,
    "aria-labelledby": "restore-preview-title",
  });
  function dismiss(message) {
    generation++;
    panel.replaceChildren();
    panel.hidden = true;
    status.textContent = message;
    input.focus();
  }
  function present(preview) {
    const title = h("h3", { id: "restore-preview-title", tabindex: -1 }, "Preview progress restore");
    const request = ++generation;
    const active = () => request === generation && panel.isConnected && panel.closest("dialog")?.open;
    const apply = async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const result = await preview.apply(
          () => window.confirm("Replace all saved challenge and road-test progress on this browser with this backup?"),
          active,
        );
        if (!active()) return;
        if (result) {
          onImported(result);
          const count = (n, name) => `${n} ${name}${n === 1 ? "" : "s"}`;
          dismiss(
            `Imported ${count(result.practiceCount, "challenge")} and ${count(result.roadTestCount, "road test")}.`,
          );
        } else dismiss("Import cancelled. Your saved progress was kept.");
      } catch (error) {
        if (!active()) return;
        if (error instanceof PracticeProgressChanged) {
          try {
            present(preview.refresh());
            status.textContent = "Saved progress changed. Review the updated preview before restoring.";
          } catch (refreshError) {
            status.textContent = `Import failed: ${refreshError.message}`;
          }
        } else status.textContent = `Import failed: ${error.message}`;
      } finally {
        button.disabled = false;
      }
    };
    panel.replaceChildren(
      title,
      collectionList("Challenges", preview.practice, false, nameOf),
      collectionList("Road tests", preview.roadTests, true, nameOf),
      // (the totals before and after, so a restore that would lose progress is plain to see)
      h("p", { class: "practice-restore-effect" }, restoreEffectText(restoreEffect(preview))),
      h(
        "div",
        { class: "practice-backup" },
        h("button", { type: "button", class: "chip-button", onclick: apply }, "Restore this backup"),
        h(
          "button",
          {
            type: "button",
            class: "chip-button",
            onclick: () => dismiss("Import cancelled. Your saved progress was kept."),
          },
          "Cancel import",
        ),
      ),
    );
    panel.hidden = false;
    title.focus();
  }
  const input = h("input", {
    type: "file",
    accept: ".json,application/json",
    "aria-label": "Import practice progress JSON",
    onchange: async () => {
      const file = input.files?.[0];
      if (!file) return;
      const request = ++generation;
      input.value = "";
      panel.hidden = true;
      panel.replaceChildren();
      status.textContent = "";
      try {
        const text = await file.text();
        if (request !== generation || !input.isConnected || !input.closest("dialog")?.open) return;
        present(previewPracticeBackup(JSON.parse(text)));
      } catch (error) {
        if (request === generation) status.textContent = `Import failed: ${error.message}`;
      }
    },
  });
  return { input, panel };
}
