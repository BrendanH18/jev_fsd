// Each summary belongs to one historical recording and one authored drive.
import { appUrl, h } from "../common.js";
import { flagText } from "../brain/tracks.js";
import { driverDisplayName, mapDisplayName, repositoryArtifactUrl } from "../lab/results.js";

const headingId = "decisions-heading";

export async function loadRecordedDecisions() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(new URL("../../data/recorded-decisions.json", import.meta.url), {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Request failed (${response.status}).`);
    const data = await response.json();
    if (data?.format !== "jev-recorded-decisions/1" || !Array.isArray(data.publications) || !data.publications.length)
      throw new Error("Unrecognized decision summary format.");
    return data.publications;
  } finally {
    clearTimeout(timer);
  }
}

function summaryUrl(publication, drive) {
  const url = new URL(location.href);
  url.searchParams.set("decisions", `${publication.id}/${drive}`);
  url.hash = headingId;
  return url;
}

function navigate(publication, drive) {
  const url = summaryUrl(publication, drive);
  if (url.href !== location.href) history.pushState(history.state, "", url);
  window.dispatchEvent(new Event("recorded-decision-navigation"));
}

export function recordedDecisionLink(publication, drive, name) {
  return h(
    "a",
    {
      href: summaryUrl(publication, drive).href,
      "aria-label": `Decision summary for ${name}`,
      onclick: (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        navigate(publication, drive);
        document.getElementById(headingId).focus();
        document.getElementById(headingId).scrollIntoView();
      },
    },
    "Decision summary",
  );
}

const groupNames = { candidate: "Manoeuvre", motion: "Motion", headlights: "Headlights", route: "Route" };
const readable = (id) => id.replaceAll("_", " ");

function answerTable(label, answers) {
  const entries = Object.entries(answers).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  if (!entries.length) return null;
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  return h(
    "table",
    { class: "decision-answers" },
    h("caption", {}, label),
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Answer"), h("th", { scope: "col" }, "Count"))),
    h(
      "tbody",
      {},
      entries.map(([id, count]) =>
        h(
          "tr",
          {},
          h("th", { scope: "row", title: id }, readable(id)),
          h("td", {}, h("meter", { min: 0, max: total, value: count, "aria-hidden": "true" }), count),
        ),
      ),
    ),
  );
}

function sourceLink(path, label) {
  return h("a", { href: repositoryArtifactUrl(path) }, label);
}

function driveSummary(publication, drive, data, title) {
  const flagCounts = Object.entries(drive.flagged_by_check ?? {});
  const counts = [
    ["Driving decisions", drive.decisions],
    ["Recorded calls", drive.calls],
    ["Replies", drive.responses],
    ["Fallbacks", drive.fallbacks],
    ["Flagged choices", drive.flagged_choices],
    ...[
      ["Timeouts", drive.timeouts],
      ["Cancelled calls", drive.cancelled],
      ["Call errors", drive.errors],
    ].filter(([, count]) => count > 0),
  ];
  return [
    h("h3", { id: "decision-drive-title" }, title),
    h(
      "p",
      { class: "results-note" },
      `${mapDisplayName(data, drive.map)} · ${publication.model} · ${publication.engine}`,
    ),
    h(
      "p",
      {},
      h("strong", { class: drive.pass ? "pass" : "fail" }, drive.pass ? "Passed" : "Failed"),
      drive.failures.length ? ` · ${drive.failures.map(readable).join(", ")}` : "",
    ),
    h(
      "dl",
      { class: "decision-counts" },
      counts
        .filter(([, value]) => value != null)
        .map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))),
    ),
    flagCounts.length
      ? h(
          "div",
          { class: "results-note" },
          h("strong", {}, "What the checks predicted"),
          h(
            "ul",
            {},
            flagCounts.map(([id, n]) => h("li", { title: id }, `${n} × ${flagText(id)}`)),
          ),
        )
      : null,
    h("h4", {}, "Model answers"),
    h(
      "p",
      { class: "results-note" },
      "Each table counts the answers returned for one question. A single reply can answer several questions.",
    ),
    h(
      "div",
      { class: "decision-tables" },
      Object.entries(groupNames).map(([key, label]) => answerTable(label, drive.choices[key])),
    ),
    h(
      "p",
      { class: "decision-sources" },
      h("a", { href: summaryUrl(publication, drive.id).href }, "Link to this summary"),
      sourceLink(publication.report, "Published result"),
      sourceLink(publication.recording, "Source recording"),
      h(
        "a",
        { href: `https://github.com/BrendanH18/jev_fsd/commit/${publication.source_commit}` },
        `Simulation ${publication.source_commit.slice(0, 7)}`,
      ),
      h("a", { href: appUrl("", { challenge: drive.id }) }, "Drive it"),
    ),
  ];
}

export function mountRecordedDecisions(root, publications, data, driveName) {
  const runPicker = h("select", { id: "decision-recording" });
  const drivePicker = h("select", { id: "decision-drive" });
  const details = h("div", { class: "decision-details" });
  const first = publications.find((p) => p.id === "jev-open") ?? publications[0];
  const runById = new Map(publications.map((p) => [p.id, p]));
  runPicker.append(
    h("option", { value: "", disabled: true }, "Choose a recording"),
    ...publications.map((p) =>
      h("option", { value: p.id }, `${driverDisplayName(data, p.driver)} · ${p.track} · ${p.date}`),
    ),
  );
  function render() {
    const key = new URL(location.href).searchParams.get("decisions");
    const [runId, driveId, ...extra] = key?.split("/") ?? [first.id, first.drives[0].id];
    const publication = runById.get(runId);
    const drive = !extra.length && publication?.drives.find((entry) => entry.id === driveId);
    runPicker.value = publication?.id ?? "";
    drivePicker.replaceChildren(
      h("option", { value: "", disabled: true }, "Choose a drive"),
      ...(publication?.drives ?? []).map((entry) => h("option", { value: entry.id }, driveName(entry.id))),
    );
    drivePicker.disabled = !publication;
    drivePicker.value = drive?.id ?? "";
    details.replaceChildren(
      ...(drive
        ? driveSummary(publication, drive, data, driveName(drive.id))
        : [h("p", { role: "status" }, "This linked decision summary is unavailable. Choose a recording and drive.")]),
    );
  }
  runPicker.onchange = () => {
    const publication = runById.get(runPicker.value);
    const drive = publication.drives.find(({ id }) => id === drivePicker.value) ?? publication.drives[0];
    navigate(publication, drive.id);
  };
  drivePicker.onchange = () => navigate(runById.get(runPicker.value), drivePicker.value);
  root.replaceChildren(
    h(
      "div",
      { class: "results-toolbar decision-pickers" },
      h("label", {}, "Recording", runPicker),
      h("label", {}, "Drive", drivePicker),
    ),
    details,
  );
  window.addEventListener("popstate", render);
  window.addEventListener("recorded-decision-navigation", render);
  render();
}
