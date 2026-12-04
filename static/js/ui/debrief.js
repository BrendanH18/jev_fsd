// The challenge debrief in the drive report (ui/drive-report.js): the verdict from the challenge's own
// audit, what prevented a clean completion, and what lab/debrief.js adds to it: each failure explained
// with its first recorded moment and what to try, how far the drive got, what a clean arrival still
// leaves to tidy up, where the attempt stands in the saved record and why a drive does not count.
import { copyText, h } from "../common.js";
import { debriefModel, debriefText } from "../lab/debrief.js";
import { challengeFailures } from "../lab/practice.js";

const MESSAGES = {
  timeout: "Destination not reached.",
  stuck: "Destination not reached: the car got stuck.",
  "not parked": "Not parked within 30 cm of the kerb at the destination.",
  "simulation error": "The simulator stopped before this drive could be completed.",
};

// `record` is the saved practice record of the challenge (current version) or null; `incidentRow`
// draws a recorded event with its rewind link (the report's own row), or is left out.
export function debriefSection(challenge, report, { record = null, incidentRow = null } = {}) {
  const reasons = challengeFailures(challenge, report);
  const messages = reasons?.map((reason) => MESSAGES[reason] || reason);
  if (report.resets > 0)
    messages?.push("Returned the car to its lane. Retry without resetting to earn manual completion.");
  const clean = messages?.length === 0;
  const model = debriefModel(challenge, report, record);
  const copyStatus = h("span", { class: "debrief-copy-status muted", role: "status" });
  return h(
    "section",
    {
      class: "challenge-debrief",
      "aria-label": "Challenge debrief",
      "data-result": reasons === null ? "unavailable" : clean ? "clean" : "failed",
    },
    h("span", { class: "label" }, "CHALLENGE DEBRIEF"),
    h(
      "strong",
      { class: `challenge-verdict${clean ? " clean" : ""}` },
      reasons === null ? "Completion unavailable" : clean ? "Clean arrival" : "Not completed cleanly",
    ),
    reasons === null
      ? h("p", {}, "This saved report does not contain enough information to confirm a clean arrival.")
      : clean
        ? h(
            "p",
            {},
            challenge.park
              ? "Parked within 30 cm of the kerb with no challenge failures. The coaching grade is separate."
              : "Reached the destination with no challenge failures. The coaching grade is separate.",
          )
        : h(
            "div",
            {},
            h("p", {}, "What prevented a clean completion:"),
            h(
              "ul",
              { class: "report-tips challenge-failures" },
              messages.map((message) => h("li", {}, message)),
            ),
          ),
    model.failures.length
      ? h(
          "div",
          { class: "debrief-fixes" },
          h("h3", { class: "debrief-fixes-heading" }, "What happened and what to try"),
          h(
            "ul",
            { class: "debrief-fix-list" },
            model.failures.map((f) =>
              h(
                "li",
                { class: "debrief-fix", "data-reason": f.reason },
                h("span", { class: "debrief-explanation" }, f.explanation),
                f.moment ? h("small", { class: "debrief-moment" }, ` ${f.moment}.`) : null,
                f.advice ? h("span", { class: "debrief-advice" }, ` Next time: ${f.advice}`) : null,
                f.incident && incidentRow
                  ? h("ol", { class: "report-events debrief-events" }, incidentRow(f.incident))
                  : null,
              ),
            ),
          ),
        )
      : null,
    model.route_share ? h("p", { class: "debrief-route-share" }, model.route_share) : null,
    model.caveats ? h("p", { class: "debrief-caveats" }, model.caveats) : null,
    model.attempt ? h("p", { class: "debrief-attempt muted" }, model.attempt) : null,
    model.ineligible ? h("p", { class: "debrief-ineligible muted" }, model.ineligible) : null,
    h("h3", {}, "The lesson"),
    h("p", { class: "challenge-lesson" }, challenge.lesson),
    report.config?.version !== (challenge.version || 1)
      ? h(
          "p",
          { class: "muted" },
          "The lesson shown is from the current challenge version; this report used an earlier version.",
        )
      : null,
    h(
      "div",
      { class: "debrief-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            copyStatus.textContent = (await copyText(debriefText(challenge, model)))
              ? "Debrief copied."
              : "Could not copy the debrief.";
          },
        },
        "Copy debrief",
      ),
      copyStatus,
    ),
  );
}
