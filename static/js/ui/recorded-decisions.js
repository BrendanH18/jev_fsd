// Each summary belongs to one historical recording and one authored drive.
import { appUrl, h } from "../common.js";
import { flagText } from "../brain/tracks.js";
import { decisionProfile } from "../lab/decision-answers.js";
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

function summaryUrl(publication, drive, other, measure = "candidate") {
  const url = new URL(location.href);
  url.searchParams.set("decisions", `${publication.id}/${drive}`);
  if (other) url.searchParams.set("decision-with", other);
  else url.searchParams.delete("decision-with");
  if (other && measure !== "candidate") url.searchParams.set("decision-measure", measure);
  else url.searchParams.delete("decision-measure");
  url.hash = headingId;
  return url;
}

function navigate(publication, drive, other, measure) {
  const url = summaryUrl(publication, drive, other, measure);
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
const measures = { ...groupNames, "answer-coverage": "Questions answered", requests: "Call outcomes" };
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

// Result rows supply the historical authored version and map fingerprint missing from a summary.
function decisionSetup(data, publication, drive) {
  const run = data.rows.find(
    (r) =>
      r.recording === publication.recording &&
      r.driver === publication.driver &&
      r.sources?.includes(publication.report) &&
      r.replay_source_commit === publication.source_commit &&
      (r.track ?? "guarded") === publication.track &&
      r.suite_version === publication.suite_version,
  );
  const result = run?.drives.find((d) => d.id === drive.id && d.map === drive.map);
  if (!result?.map_sha || result.pack == null || result.version == null) return null;
  return {
    id: drive.id,
    map: drive.map,
    version: result.version,
    pack: result.pack,
    fingerprint: result.map_sha,
    suite: publication.suite_version,
  };
}

export function comparisonCandidates(publications, data, publication, drive) {
  const setup = decisionSetup(data, publication, drive);
  if (!setup) return [];
  return publications.flatMap((p) => {
    if (p === publication) return [];
    const other = p.drives.find((d) => d.id === drive.id);
    const otherSetup = other && decisionSetup(data, p, other);
    return otherSetup && Object.keys(setup).every((key) => setup[key] === otherSetup[key])
      ? [{ publication: p, drive: other }]
      : [];
  });
}

const publicationName = (data, p) => `${driverDisplayName(data, p.driver)} · ${p.track}`;
const pct = (value) => `${value.toFixed(1)}%`;

function comparisonSummary(data, first, second, title, measure) {
  const profile = decisionProfile(first.drive, second.drive, measure);
  const coverage = measure === "answer-coverage";
  const requests = measure === "requests";
  const recordings = [first, second];
  const names = recordings.map(({ publication }) => publicationName(data, publication));
  const setup = decisionSetup(data, first.publication, first.drive);
  const denominator = coverage ? "recorded replies" : requests ? "recorded calls" : "recognized answers";
  const changedConditions = [
    ["date", "publication date"],
    ["engine", "engine"],
    ["source_commit", "simulation revision"],
  ]
    .filter(([key]) => first.publication[key] !== second.publication[key])
    .map(([, label]) => label);
  const cell = ({ count, share_pct }) => (share_pct == null ? "Unavailable" : `${count} (${pct(share_pct)})`);
  const rows = [...profile.rows].sort(
    (a, b) =>
      (b.delta_percentage_points == null ? -1 : Math.abs(b.delta_percentage_points)) -
        (a.delta_percentage_points == null ? -1 : Math.abs(a.delta_percentage_points)) ||
      a.value.localeCompare(b.value),
  );
  const dispositions = { responses: "Replies", timeouts: "Timeouts", cancelled: "Cancelled calls", errors: "Errors" };
  return [
    h("h3", { id: "decision-drive-title" }, title),
    h(
      "p",
      { class: "results-note" },
      `${mapDisplayName(data, setup.map)} · Drive version ${setup.version} · Map pack ${setup.pack} · Map fingerprint ${setup.fingerprint} · Suite ${setup.suite}`,
    ),
    changedConditions.length
      ? h("p", { class: "results-note" }, `The recordings also differ in ${changedConditions.join(" and ")}.`)
      : null,
    h(
      "div",
      { class: "decision-tables" },
      recordings.map(({ publication: p, drive: d }, i) =>
        h(
          "div",
          { role: "group", "aria-label": names[i] },
          h("h4", {}, names[i]),
          h(
            "p",
            {},
            h("strong", { class: d.pass ? "pass" : "fail" }, d.pass ? "Passed" : "Failed"),
            d.failures.length ? ` · ${d.failures.map(readable).join(", ")}` : "",
          ),
          h("p", { class: "results-note" }, `${p.model} · ${p.date} · ${p.engine}`),
          h(
            "p",
            { class: "results-note" },
            `${d.decisions} driving decisions · ${d.fallbacks} fallbacks · Flagged choices ${d.flagged_choices ?? "unavailable"}`,
          ),
          h(
            "p",
            { class: "decision-sources" },
            sourceLink(p.report, "Published result"),
            sourceLink(p.recording, "Source recording"),
            h(
              "a",
              { href: `https://github.com/BrendanH18/OpenStreetDrive/commit/${p.source_commit}` },
              `Simulation ${p.source_commit.slice(0, 7)}`,
            ),
          ),
        ),
      ),
    ),
    h("h4", {}, measures[measure]),
    h(
      "p",
      { class: "results-note" },
      `${names[0]} has ${profile.left.denominator_count} ${denominator}. ${names[1]} has ${profile.right.denominator_count}. Change is the second recording’s share minus the first’s, in percentage points.`,
    ),
    rows.length
      ? h(
          "div",
          {
            class: "table-wrap results-scroll",
            tabindex: 0,
            role: "region",
            "aria-label": `${measures[measure]} comparison`,
          },
          h(
            "table",
            { class: "decision-answers" },
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                [coverage ? "Question" : requests ? "Outcome" : "Answer", ...names, "Change (pp)"].map((label) =>
                  h("th", { scope: "col" }, label),
                ),
              ),
            ),
            h(
              "tbody",
              {},
              rows.map(({ value, left, right, delta_percentage_points: delta }) => {
                const rounded = delta == null ? null : Number(delta.toFixed(1));
                const label = coverage ? groupNames[value] : requests ? dispositions[value] : readable(value);
                return h(
                  "tr",
                  {},
                  h("th", { scope: "row" }, label),
                  h("td", {}, cell(left)),
                  h("td", {}, cell(right)),
                  h("td", {}, rounded == null ? "Unavailable" : `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}`),
                );
              }),
            ),
          ),
        )
      : h("p", { class: "results-note" }, "Neither recording has a recognized answer to this question."),
    h(
      "p",
      { class: "decision-sources" },
      h(
        "a",
        { href: summaryUrl(first.publication, first.drive.id, second.publication.id, measure).href },
        "Link to this comparison",
      ),
    ),
  ];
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
        { href: `https://github.com/BrendanH18/OpenStreetDrive/commit/${publication.source_commit}` },
        `Simulation ${publication.source_commit.slice(0, 7)}`,
      ),
      h("a", { href: appUrl("", { challenge: drive.id }) }, "Drive it"),
    ),
  ];
}

export function mountRecordedDecisions(root, publications, data, driveName) {
  const runPicker = h("select", { id: "decision-recording" });
  const drivePicker = h("select", { id: "decision-drive" });
  const otherPicker = h("select", { id: "decision-with" });
  const measurePicker = h(
    "select",
    {},
    Object.entries(measures).map(([id, name]) => h("option", { value: id }, name)),
  );
  const measureLabel = h("label", {}, "Measure", measurePicker);
  const swap = h("button", { type: "button", class: "chip-button" }, "Reverse comparison");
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
    const query = new URL(location.href).searchParams;
    const key = query.get("decisions");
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
    const others = drive ? comparisonCandidates(publications, data, publication, drive) : [];
    const requested = query.get("decision-with");
    const second = others.find((entry) => entry.publication.id === requested);
    otherPicker.replaceChildren(
      h("option", { value: "" }, "Single summary"),
      ...others.map(({ publication: p }) => h("option", { value: p.id }, `${publicationName(data, p)} · ${p.date}`)),
    );
    if (requested && !second)
      otherPicker.append(h("option", { value: requested, disabled: true }, "Unavailable comparison"));
    otherPicker.value = requested ?? "";
    otherPicker.disabled = !drive || (!others.length && !requested);
    measureLabel.hidden = swap.hidden = !second;
    const measure = query.get("decision-measure") || "candidate";
    measurePicker.value = measure;
    let content;
    if (!drive)
      content = [
        h("p", { role: "status" }, "This linked decision summary is unavailable. Choose a recording and drive."),
      ];
    else if (requested && !second)
      content = [
        h(
          "p",
          { role: "status" },
          "This comparison has no matching published setup. Choose another comparison or the single summary.",
        ),
      ];
    else if (second && !Object.hasOwn(measures, measure))
      content = [h("p", { role: "status" }, "This comparison measure is unavailable. Choose a measure.")];
    else if (second) content = comparisonSummary(data, { publication, drive }, second, driveName(drive.id), measure);
    else content = driveSummary(publication, drive, data, driveName(drive.id));
    details.replaceChildren(...content);
  }
  function chooseDrive(publication, drive) {
    const keep = comparisonCandidates(publications, data, publication, drive).find(
      (entry) => entry.publication.id === otherPicker.value,
    );
    navigate(publication, drive.id, keep?.publication.id, measurePicker.value || "candidate");
  }
  runPicker.onchange = () => {
    const publication = runById.get(runPicker.value);
    const drive = publication.drives.find(({ id }) => id === drivePicker.value) ?? publication.drives[0];
    chooseDrive(publication, drive);
  };
  drivePicker.onchange = () => {
    const publication = runById.get(runPicker.value);
    chooseDrive(
      publication,
      publication.drives.find((d) => d.id === drivePicker.value),
    );
  };
  const chooseComparison = () =>
    navigate(runById.get(runPicker.value), drivePicker.value, otherPicker.value, measurePicker.value || "candidate");
  otherPicker.onchange = chooseComparison;
  measurePicker.onchange = chooseComparison;
  swap.onclick = () =>
    navigate(runById.get(otherPicker.value), drivePicker.value, runPicker.value, measurePicker.value);
  root.replaceChildren(
    h(
      "div",
      { class: "results-toolbar decision-pickers" },
      h("label", {}, "Recording", runPicker),
      h("label", {}, "Drive", drivePicker),
      h("label", {}, "Compare with", otherPicker),
      measureLabel,
      swap,
    ),
    details,
  );
  window.addEventListener("popstate", render);
  window.addEventListener("recorded-decision-navigation", render);
  window.addEventListener("results-view-change", render);
  render();
}
