import { h } from "../common.js";
import { challengeConfig } from "../lab/challenge-config.js";
import {
  GOAL_KEY,
  OBJECTIVES,
  eligibleDrives,
  goalCandidates,
  goalCount,
  goalLimit,
  goalShare,
  suggestGoal,
  makeGoal,
  readGoal,
  storeGoal,
} from "../lab/practice-goals.js";
import { PRACTICE_KEY, ROAD_TEST_KEY } from "../lab/practice.js";
import { driveLink } from "../lab/share.js";
import { HISTORY_KEY } from "../sim/drive-score.js";

export function practiceGoals(drives) {
  const title = h("summary", {}, "Practice goal");
  const progress = h("p", { class: "practice-goal-status", role: "status" });
  const action = h("a", { class: "chip-button practice-goal-drive", hidden: true });
  const notice = h("p", { class: "practice-goal-status", role: "status" });
  const objective = h(
    "select",
    {},
    Object.entries(OBJECTIVES).map(([key, value]) => h("option", { value: key }, value.label)),
  );
  const scope = h("select");
  const target = h("input", { type: "number", inputmode: "numeric", step: 1, min: 1, required: true, value: 1 });
  const help = h("p", { id: "goal-help", class: "lab-footnote" });
  const submit = h("button", { type: "submit", class: "chip-button" });
  const remove = h("button", { type: "button", class: "chip-button", onclick: () => save(null) }, "Remove goal");
  // (how far along the saved goal is, and the drives that would move it: lab/practice-goals.js)
  const meter = h("progress", { class: "practice-goal-meter", max: 1, value: 0, hidden: true });
  const candidates = h("p", { class: "practice-goal-candidates", hidden: true });
  // (a goal read from the saved progress, put in the form for its owner to save or change)
  const suggest = h(
    "button",
    {
      type: "button",
      class: "chip-button practice-goal-suggest",
      onclick: () => {
        let goal = null;
        try {
          goal = suggestGoal(drives);
        } catch {
          goal = null;
        }
        if (!goal) {
          notice.textContent = "No suggestion: saved progress could not be read.";
          return;
        }
        objective.value = goal.objective;
        choices(goal.scope);
        target.value = String(goal.target);
        notice.textContent = "Suggested from your progress. Save it to keep it.";
      },
    },
    "Suggest a goal",
  );
  const field = (name, control) => h("label", {}, h("span", {}, name), control);
  const form = h(
    "form",
    {
      "aria-label": "Practice goal settings",
      onsubmit: (event) => {
        event.preventDefault();
        try {
          save(makeGoal(drives, { objective: objective.value, scope: scope.value, target: target.valueAsNumber }));
        } catch (error) {
          notice.textContent = error.message;
        }
      },
    },
    h(
      "div",
      { class: "practice-goal-fields" },
      field("Objective", objective),
      field("Drive scope", scope),
      field("Target count", target),
    ),
    help,
    h("div", { class: "practice-backup" }, submit, suggest, remove),
    notice,
  );
  objective.setAttribute("aria-describedby", help.id);
  const panel = h("details", { class: "practice-goal" }, title, form);
  const section = h(
    "section",
    { "aria-label": "Your practice goal", class: "practice-goals" },
    panel,
    progress,
    meter,
    candidates,
    action,
  );
  let saved;
  function limits() {
    target.max = String(goalLimit(drives, objective.value, scope.value));
  }
  function choices(preferred) {
    const definition = OBJECTIVES[objective.value];
    scope.replaceChildren(
      h("option", { value: "all" }, definition.all),
      ...eligibleDrives(drives, objective.value)
        .toSorted((a, b) => a.title.localeCompare(b.title))
        .map((d) => h("option", { value: d.id }, d.title)),
    );
    if ([...scope.options].some((o) => o.value === preferred)) scope.value = preferred;
    limits();
    help.textContent = definition.help;
  }
  function refresh() {
    const next = readGoal(drives);
    if (!saved || next.raw !== saved.raw) {
      objective.value = next.goal?.objective ?? "attempts";
      choices(next.goal?.scope);
      target.value = String(next.goal?.target ?? 1);
    }
    saved = next;
    const { goal, problem } = saved;
    const exists = typeof saved.raw === "string";
    submit.textContent = exists ? "Replace goal" : "Save goal";
    remove.hidden = !exists;
    submit.disabled = saved.raw === undefined;
    action.hidden = true;
    meter.hidden = true;
    candidates.hidden = true;
    if (!goal) {
      progress.textContent = problem ?? "";
      return;
    }
    const drive = drives.find((d) => d.id === goal.scope);
    const count = goalCount(goal, drives);
    const share = goalShare(count, goal.target);
    if (share !== null) {
      meter.value = share;
      meter.setAttribute("aria-label", `Practice goal: ${count} of ${goal.target}`);
      meter.hidden = false;
    }
    const picks = count !== null && count < goal.target ? goalCandidates(goal, drives) : [];
    if (picks.length) {
      candidates.replaceChildren(
        "Next towards it: ",
        ...picks.flatMap((d, i) => [
          i ? ", " : "",
          h(
            "a",
            { class: "practice-goal-drive", href: driveLink({ ...challengeConfig(d), drive: "manual" }) },
            d.title,
          ),
        ]),
      );
      candidates.hidden = false;
    }
    const state =
      count === null
        ? "Progress unavailable. Saved evidence could not be read."
        : `${count} of ${goal.target} · ${count >= goal.target ? "Goal reached" : `${goal.target - count} remaining`}`;
    const definition = OBJECTIVES[goal.objective];
    progress.textContent = `${definition.label} · ${drive?.title ?? definition.all} · ${state}`;
    if (drive) {
      action.textContent = `Practise ${drive.title}`;
      action.href = driveLink({ ...challengeConfig(drive), drive: "manual" });
      action.hidden = false;
    }
  }
  async function save(goal) {
    try {
      if (!(await storeGoal(goal, saved.raw))) {
        refresh();
        notice.textContent = "The saved goal changed. Review it before saving again.";
        objective.focus();
        return;
      }
    } catch {
      notice.textContent = goal ? "Could not save this goal in browser storage." : "Could not remove the saved goal.";
      return;
    }
    refresh();
    notice.textContent = goal ? "Goal saved in this browser." : "Goal removed.";
    if (!goal) objective.focus();
  }
  objective.addEventListener("change", () => choices(scope.value));
  scope.addEventListener("change", limits);
  refresh();
  return {
    section,
    refresh,
    storageChanged(key) {
      if (![null, GOAL_KEY, HISTORY_KEY, PRACTICE_KEY, ROAD_TEST_KEY].includes(key)) return;
      const previous = saved.raw;
      refresh();
      if (previous !== saved.raw) notice.textContent = "The saved goal changed in another tab.";
    },
  };
}
