import { $, api, appUrl, copyText, h } from "../common.js";
import { HISTORY_KEY, HISTORY_LIMIT, readHistory, readHistoryState } from "../sim/drive-score.js";
import {
  HISTORY_FILTER_KEYS,
  INCIDENT_CSV_HEADERS,
  bestAttemptChange,
  bestAttemptText,
  capacityText,
  categoryChanges,
  categoryChangesText,
  clockText,
  driveRecord,
  driveRecordText,
  drivenText,
  filterByPractice,
  incidentCsvRows,
  incidentTally,
  incidentTallyText,
  kmText,
  mergeHistory,
  mergeHistoryText,
  neighbourStep,
  parkingText,
  peakText,
  quickestClean,
  quickestCleanText,
  activeHistoryFilters,
  startedText,
  trendWords,
  verdictCounts,
  verdictCountsText,
} from "../lab/history-tools.js";
import { exportDriveCard, copyDriveLink, driveLink, exportFilename } from "../lab/share.js";
import { CHALLENGES, challengeById, challengeConfig } from "../lab/challenges.js";
import {
  readPractice,
  practiceEligible,
  challengeFailures,
  practiceReportNote,
  nextChallenge,
} from "../lab/practice.js";
import { examinerSheet, roadTestNote } from "./road-test.js";
import { debriefSection } from "./debrief.js";
import { attemptPicker, noteEditor } from "./report-extras.js";
import { comparisonExtras } from "./versus.js";
import { nextReason, roadTestWarmUps } from "../lab/practice-stats.js";
import { deltaWords, publishedDrive, runNote, versusModel } from "../lab/versus.js";
import { decidedByText } from "../bench/metrics.js";
import {
  HISTORY_CSV_HEADERS,
  HISTORY_SORTS,
  comparisonHeadline,
  dayGroups,
  HISTORY_WHEN,
  filterByVerdict,
  filterByWhen,
  historyFlags,
  historyNeighbours,
  filterHistory,
  historyCsvRows,
  historyVerdict,
  incidentFree,
  personalBests,
  previousAttempt,
  previousAttemptText,
  reportSummary,
  scoreTrend,
  sortHistory,
  verdictText,
} from "../lab/drive-history.js";

import { driveScores } from "../bench/scores.js";
import { CHALLENGE_SCORE_METHOD } from "../lab/score-inputs.js";
import { checkResults, compatibleChallengeDrive, driverDisplayName } from "../lab/results.js";
import { incidentDrive, loadPublishedDrive, publishedReplayFor } from "./published-replay.js";
import { downloadCsv, downloadJson } from "./export.js";

const time = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const labels = { safety: "Safety", legality: "Road rules", comfort: "Smoothness", control: "Control" };
const signed = (n, digits = 1) => `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;

// SVG elements need their namespace (common.js h() makes HTML elements).
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

let cachedResultsPromise = null;

function fetchResultsCached(signal) {
  if (!cachedResultsPromise) {
    cachedResultsPromise = api("/api/results")
      .then(checkResults)
      .catch((err) => {
        cachedResultsPromise = null;
        throw err;
      });
  }
  if (!signal) return cachedResultsPromise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Request aborted", "AbortError"));
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    cachedResultsPromise.then(
      (data) => {
        signal.removeEventListener("abort", onAbort);
        resolve(data);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

function writeHistory(list) {
  try {
    globalThis.localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
    return true;
  } catch {
    return false;
  }
}

export class DriveReport {
  constructor({ onFinish, onNewDrive, onReplay, getReplayTarget = () => null, onOpen = () => {}, onClose = () => {} }) {
    this.onReplay = onReplay;
    this.getReplayTarget = getReplayTarget;
    this.current = null;
    this.comparisonRequest = null;
    this.resultsRequest = null;
    this.lastUpdate = -Infinity;
    this.onOpen = onOpen;
    this.card = h(
      "section",
      { class: "drive-card panel", "aria-label": "Drive score" },
      h(
        "div",
        { class: "drive-heading" },
        h("span", { class: "label" }, "DRIVE COACH"),
        h("button", { class: "text-button", onclick: () => this.showHistory() }, "History ↗"),
      ),
      h(
        "div",
        { class: "drive-score-row" },
        (this.number = h("strong", { class: "drive-number" }, "—")),
        h(
          "div",
          {},
          (this.title = h("div", { class: "drive-title" }, "Your next great drive")),
          (this.stats = h("div", { class: "muted" }, "Select a destination or take the wheel")),
        ),
      ),
      (this.bars = h("div", { class: "drive-bars" })),
      (this.coach = h("p", { class: "drive-coach" }, "A score for safety, road rules, smoothness and control.")),
      h(
        "div",
        { class: "drive-actions" },
        h("button", { id: "new-drive", class: "toggle", onclick: onNewDrive }, "Explore drives"),
        (this.finishButton = h(
          "button",
          { id: "finish-drive", class: "toggle", disabled: true, onclick: onFinish },
          "Finish & review",
        )),
      ),
    );
    ($("#hud-left") || $("#hud")).append(this.card);
    this.dialog = h("dialog", { class: "drive-dialog", "aria-label": "Drive report" });
    this.dialog.addEventListener("click", (ev) => {
      if (ev.target === this.dialog) this.dialog.close();
    });
    this.dialog.addEventListener("close", () => {
      if (!this.dialog.open) this.cancelComparisons();
      onClose();
    });
    // (← and → step through the list a report was opened from, as ‹ and › do)
    this.dialog.addEventListener("keydown", (ev) => {
      const step = neighbourStep(ev);
      const target = step < 0 ? this.neighbours?.previous : step > 0 ? this.neighbours?.next : null;
      if (!target) return;
      ev.preventDefault();
      this.show(target, true, true);
    });
    document.body.append(this.dialog);
  }

  update(session, now = performance.now()) {
    if (now - this.lastUpdate < 200) return;
    this.lastUpdate = now;
    if (!session) return;
    const r = (this.current = session.snapshot());
    this.number.textContent = r.qualified ? r.score : "—";
    this.number.dataset.grade = r.grade;
    this.number.dataset.qualified = String(r.qualified);
    this.title.textContent = r.title;
    this.stats.textContent = `${(r.distance_m / 1000).toFixed(2)} km · ${time(r.elapsed_s)} · ${r.qualified ? `Grade ${r.grade}` : "100 m to qualify"}`;
    const reached =
      r.parking?.result === "parked"
        ? "Parked at the destination"
        : r.parking && r.parking.result !== "not yet"
          ? `Destination reached · ${r.parking.result}`
          : "Destination reached";
    this.coach.textContent =
      r.status === "active" ? r.coach : `${r.status === "arrived" ? reached : "Drive finished"} · ${r.tips[0]}`;
    this.finishButton.disabled = !!session.finished;
    this.bars.replaceChildren(...this.categoryBars(r));
  }

  categoryBars(r) {
    return Object.entries(r.categories).map(([key, value]) =>
      h(
        "div",
        { class: "score-category" },
        h("span", {}, labels[key]),
        h(
          "div",
          {
            class: "score-track",
            role: "progressbar",
            "aria-label": labels[key],
            "aria-valuenow": String(Math.round(value)),
            "aria-valuemin": "0",
            "aria-valuemax": "100",
          },
          h("i", {
            style: {
              width: `${value}%`,
              background: value >= 80 ? "var(--good)" : value >= 60 ? "var(--warn)" : "var(--bad)",
            },
          }),
        ),
        h("b", {}, value),
      ),
    );
  }

  debrief(challenge, report) {
    // (the saved record of this challenge at its current version, for where the attempt stands)
    const saved = readPractice().records;
    const record = Object.hasOwn(saved, challenge.id) ? saved[challenge.id] : null;
    return debriefSection(challenge, report, {
      record: record?.version === (challenge.version || 1) ? record : null,
      incidentRow: (incident) => this.incidentRow(report, incident),
    });
  }

  comparison(challenge, report) {
    const reasons = challengeFailures(challenge, report);
    const manualInputs = report.benchmarkMetrics;
    const method = manualInputs?.method === CHALLENGE_SCORE_METHOD ? manualInputs.method : null;
    const manualScore = method ? driveScores(manualInputs).score : null;
    const manualDuration = Number.isFinite(report.elapsed_s) && report.elapsed_s >= 0 ? report.elapsed_s : null;

    // (the tag reads "you +3.2 s"; its tooltip says it in words: lab/versus.js deltaWords)
    const deltaTag = (diff, unit = "", higherBetter = true, words = null) => {
      if (!Number.isFinite(diff)) return null;
      const tied = Math.abs(diff) < 0.05;
      const cls = tied ? "" : diff > 0 === higherBetter ? " better" : " worse";
      return h(
        "small",
        { class: `comparison-delta${cls}`, title: words ? `You were ${words}` : null },
        tied ? "Tied at this precision" : `you ${signed(diff, 1)}${unit}`,
      );
    };

    const row = (
      driver,
      verdict,
      seconds,
      score,
      incidents,
      { durationDelta = null, scoreDelta = null, note = null } = {},
    ) =>
      h(
        "tr",
        {},
        h("th", { scope: "row", title: note }, driver),
        h("td", {}, verdict),
        h("td", {}, Number.isFinite(seconds) ? `${seconds.toFixed(1)} s` : "—", durationDelta),
        h("td", {}, h("span", { class: "comparison-score" }, score), scoreDelta),
        h("td", {}, incidents),
      );

    const manual = row(
      "You",
      reasons === null ? "Unavailable" : reasons.length ? "Fail" : "Pass",
      manualDuration,
      manualScore ?? "Unmeasured",
      [...new Set([...(reasons ?? []), ...report.incidents.map((i) => i.message)])].join(" · ") || "None recorded",
    );
    const body = h("tbody", {}, manual);
    const status = h("p", { class: "muted", role: "status" }, "Loading published drives…");
    const headline = h("p", { class: "comparison-headline", hidden: true });
    const resultsPage = document.querySelector('meta[name="jev-demo"]') ? "results.html" : "results";
    const leaderboard = new URL(appUrl(resultsPage, { "challenges-query": challenge.id }));
    leaderboard.hash = "challenges-heading";
    // (the browser replays in the leaderboard's gallery of this challenge: ui/published-replay.js)
    const gallery = publishedReplayFor(challenge.id).map(([id, title]) => {
      const url = new URL(appUrl(resultsPage, { replay: id }));
      url.hash = "replay-heading";
      return h("a", { href: url.href }, `Watch ${title}`);
    });
    const section = h(
      "section",
      { class: "drive-comparison", "aria-label": "Same-drive comparison" },
      h("h3", {}, "Your drive beside theirs"),
      headline,
      h(
        "table",
        {},
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            ["Driver", "Benchmark verdict", "Duration", "Benchmark score / 100", "Incidents"].map((label) =>
              h("th", { scope: "col" }, label),
            ),
          ),
        ),
        body,
      ),
      challenge.roadTest ? h("p", { class: "muted" }, "The examiner’s sheet determines road-test completion.") : null,
      status,
      h(
        "p",
        { class: "comparison-links" },
        h("a", { href: leaderboard.href }, "Find this drive on the leaderboard"),
        gallery.flatMap((link) => [" · ", link]),
      ),
    );
    this.resultsRequest?.abort();
    if (!report.config?.map_sha) {
      status.textContent = "This report has no map fingerprint for matching published drives.";
      return section;
    }
    const request = new AbortController();
    this.resultsRequest = request;
    fetchResultsCached(request.signal)
      .then((data) => {
        if (request.signal.aborted || !body.isConnected) return;
        let matched = 0;
        const theirs = [];
        for (const id of ["rules", "jev", "llm:claude-haiku-5-5"]) {
          const cell = compatibleChallengeDrive(data, id, report.config);
          const label = driverDisplayName(data, id);
          theirs.push({ label, pass: cell ? cell.pass : null });
          if (!cell) {
            body.append(row(label, "No matching published drive", null, "—", "—"));
            continue;
          }
          matched++;
          const counts = Object.entries(cell.incident_counts || {})
            .filter(([, value]) => value > 0)
            .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`);
          const incidents =
            [...new Set([...cell.failures, ...counts])].join(" · ") ||
            (cell.incident_counts ? "None recorded" : "Incident counts unavailable");
          const theirScore =
            method && cell.comparison_score_inputs?.method === method
              ? driveScores(cell.comparison_score_inputs).score
              : null;
          const durationDelta =
            manualDuration !== null && Number.isFinite(cell.time_s)
              ? deltaTag(
                  manualDuration - cell.time_s,
                  " s",
                  false,
                  deltaWords(manualDuration - cell.time_s, "time", label),
                )
              : null;
          const scoreDelta =
            manualScore !== null && Number.isFinite(theirScore)
              ? deltaTag(manualScore - theirScore, "", true, deltaWords(manualScore - theirScore, "score", label))
              : null;
          body.append(
            row(label, cell.pass ? "Pass" : "Fail", cell.time_s, theirScore ?? "Unavailable", incidents, {
              durationDelta,
              scoreDelta,
              // (the model version and the date the row was published)
              note: runNote(data, id, publishedDrive(data, id, report.config)),
            }),
          );
        }
        headline.textContent = comparisonHeadline(reasons === null ? null : !reasons.length, theirs);
        headline.hidden = false;
        // (standings, the open track, the other published drivers, bars, score parts, copy and CSV)
        section.append(
          comparisonExtras(
            data,
            versusModel(
              data,
              report.config,
              {
                pass: reasons === null ? null : !reasons.length,
                time_s: manualDuration,
                score: manualScore,
                inputs: method ? manualInputs : null,
                reasons: reasons ?? [],
              },
              method,
            ),
            { title: challenge.title || challenge.id, slug: challenge.id },
          ),
        );
        status.textContent = matched
          ? "Published rows use the guarded track. Deltas show your drive minus theirs. Scores here use measurements from the car’s path."
          : "No guarded results match this challenge version and map.";
      })
      .catch((err) => {
        if (!request.signal.aborted && err?.name !== "AbortError" && status.isConnected)
          status.textContent = "Published comparisons could not be loaded.";
      })
      .finally(() => {
        if (this.resultsRequest === request) this.resultsRequest = null;
      });
    return section;
  }

  // The leaderboard narrowed to one challenge (results.html in the demo).
  leaderboardUrl(challenge) {
    const page = document.querySelector('meta[name="jev-demo"]') ? "results.html" : "results";
    const url = new URL(appUrl(page, { "challenges-query": challenge.id }));
    url.hash = "challenges-heading";
    return url.href;
  }

  replayIncident(report, incident, comparison) {
    // Revalidate when clicked: a new drive or replay branch can replace the recording.
    const index = this.getReplayTarget(report, incident);
    if (!this.onReplay || !Number.isInteger(index)) return false;
    this.onReplay(index, comparison);
    this.dialog.close();
    return true;
  }

  cancelIncidentComparison() {
    this.comparisonRequest?.abort();
    this.comparisonRequest = null;
  }

  cancelComparisons() {
    this.cancelIncidentComparison();
    this.resultsRequest?.abort();
    this.resultsRequest = null;
  }

  incidentRow(report, incident) {
    const text = `${time(incident.at_s)} · ${incident.at_m} m · ${incident.message}`;
    const available = this.onReplay && Number.isInteger(this.getReplayTarget(report, incident));
    const row = h("li");
    const unavailable = () =>
      row.replaceChildren(
        text,
        h(
          "small",
          { class: "incident-replay-unavailable" },
          "Replay unavailable · event is outside the current recording.",
        ),
      );
    if (available)
      row.append(
        h(
          "button",
          {
            class: "incident-replay",
            type: "button",
            onclick: () => {
              if (!this.replayIncident(report, incident)) unavailable();
            },
          },
          text,
          h("span", {}, "Rewind before event →"),
        ),
      );
    else unavailable();
    const challenge = challengeById(report.config?.challenge);
    const id =
      available &&
      challenge &&
      practiceEligible(challenge, report) &&
      challengeFailures(challenge, report).length &&
      incidentDrive(report.config, incident);
    if (id) {
      const compare = h("button", { class: "chip-button", type: "button" }, "Compare with Jev");
      compare.onclick = async () => {
        this.cancelIncidentComparison();
        const request = new AbortController();
        this.comparisonRequest = request;
        compare.disabled = true;
        compare.textContent = "Loading model replay…";
        try {
          const replay = await loadPublishedDrive(id, request.signal);
          if (
            !request.signal.aborted &&
            this.dialog.open &&
            row.isConnected &&
            !this.replayIncident(report, incident, { replay, incident })
          )
            unavailable();
        } catch {
          if (!request.signal.aborted) compare.textContent = "Model replay unavailable";
        } finally {
          compare.disabled = false;
          if (request.signal.aborted) compare.textContent = "Compare with Jev";
          if (this.comparisonRequest === request) this.comparisonRequest = null;
        }
      };
      row.append(compare);
    }
    return row;
  }

  show(report, saved = true, fromHistory = false) {
    this.cancelComparisons();
    const challenge = challengeById(report.config?.challenge);
    const records = challenge ? readPractice().records : {};
    // (attempted before untried, one in the same city first: lab/practice.js nextChallenge)
    const next = challenge ? nextChallenge(CHALLENGES, challenge, records) : null;
    // (a road test, lab/road-tests.js, is marked on the examiner's sheet instead: ui/road-test.js)
    const roadTest = !!challenge?.roadTest;
    this.neighbours = fromHistory ? historyNeighbours(this.historyList ?? [], report) : null;
    // (this attempt beside your other saved ones at the same drive: lab/history-tools.js)
    const history = readHistory();
    const verdictOf = (r) => historyVerdict(r, challengeById, challengeFailures);
    const earlier = previousAttempt(history, report);
    const tally = incidentTallyText(incidentTally(report));
    const besides = [
      bestAttemptText(bestAttemptChange(history, report)),
      categoryChangesText(categoryChanges(report, earlier?.report)),
      quickestCleanText(quickestClean(history, report, verdictOf)),
      driveRecordText(driveRecord(history, report, verdictOf)),
    ].filter(Boolean);
    // (sections a report does not have are null: left out, not shown as "null")
    this.dialog.replaceChildren(
      ...[
        h(
          "div",
          { class: "dialog-header" },
          h("span", { class: "label" }, "DRIVE REPORT"),
          fromHistory
            ? h("button", { class: "text-button", type: "button", onclick: () => this.showHistory() }, "← Your drives")
            : null,
          // (the drives before and after this one in the history list it was opened from)
          ...(fromHistory
            ? ((n) =>
                n.position
                  ? [
                      h(
                        "button",
                        {
                          class: "text-button report-neighbour",
                          type: "button",
                          disabled: !n.previous,
                          "aria-label": "Previous drive in the list",
                          onclick: () => n.previous && this.show(n.previous, true, true),
                        },
                        "‹",
                      ),
                      h("span", { class: "muted report-position" }, `${n.position} of ${this.historyList.length}`),
                      h(
                        "button",
                        {
                          class: "text-button report-neighbour",
                          type: "button",
                          disabled: !n.next,
                          "aria-label": "Next drive in the list",
                          onclick: () => n.next && this.show(n.next, true, true),
                        },
                        "›",
                      ),
                    ]
                  : [])(historyNeighbours(this.historyList ?? [], report))
            : []),
          h("button", { class: "toggle", "aria-label": "Close report", onclick: () => this.dialog.close() }, "×"),
        ),
        h("h2", {}, report.title),
        h(
          "p",
          { class: "muted" },
          `${report.map} · ${report.driver} · ${report.status}${parkingText(report.parking)}${report.modified ? " · modified challenge" : ""}`,
        ),
        // (when the drive started, which a report opened from the history would otherwise not say)
        ((text) => (text ? h("p", { class: "muted report-started" }, text) : null))(startedText(report.started_at)),
        // (an AI drive's decisions: the model's own, answered locally, or Rules after a fallback, main.js)
        decidedByText(report) ? h("p", { class: "muted report-decided" }, `Decisions: ${decidedByText(report)}`) : null,
        roadTest
          ? examinerSheet(challenge, report, (incident) => this.incidentRow(report, incident), {
              history,
              warmUps: roadTestWarmUps(challenge, CHALLENGES, records).map((c) => ({
                title: c.title,
                href: driveLink({ ...challengeConfig(c), drive: "manual" }),
              })),
            })
          : challenge
            ? this.debrief(challenge, report)
            : null,
        challenge && practiceEligible(challenge, report)
          ? this.comparison(challenge, report)
          : challenge
            ? // (a drive that is not your unchanged manual attempt has no comparison: say so, with the way on)
              h(
                "p",
                { class: "muted comparison-unavailable" },
                "The same-drive comparison is shown for your own unchanged manual attempt. ",
                h("a", { href: this.leaderboardUrl(challenge) }, "See how the published drivers did on this drive"),
                ".",
              )
            : null,
        h(
          "div",
          { class: "report-score" },
          h("strong", {}, report.qualified ? report.score : "—"),
          h("span", {}, report.qualified ? `Grade ${report.grade} / 100` : "Practice drive · not yet graded"),
        ),
        h(
          "div",
          { class: "report-metrics" },
          h("span", {}, kmText(report.distance_m)),
          h("span", {}, clockText(report.elapsed_s)),
          h("span", {}, peakText(report.max_kmh)),
        ),
        // (against the latest earlier attempt at the same drive by the same driver: lab/drive-history.js)
        ((text) => (text ? h("p", { class: "muted report-previous" }, text) : null))(previousAttemptText(earlier)),
        ...besides.map((text) => h("p", { class: "muted report-besides" }, text)),
        h("div", { class: "report-categories" }, this.categoryBars(report)),
        // (beside any other saved drive of this one, and your own note on it)
        attemptPicker(report, history, verdictOf),
        challenge ? noteEditor(challenge) : null,
        h("h3", {}, "For your next drive"),
        h(
          "ul",
          { class: "report-tips" },
          report.tips.map((t) => h("li", {}, t)),
        ),
        h(
          "details",
          {},
          h("summary", {}, `${report.incidents.length} recorded events`),
          // (the events by kind, most frequent first, and the list as CSV)
          tally ? h("p", { class: "muted report-tally" }, tally) : null,
          h(
            "ol",
            { class: "report-events" },
            report.incidents.map((i) => this.incidentRow(report, i)),
          ),
          report.incidents.length
            ? h(
                "button",
                {
                  type: "button",
                  class: "chip-button report-events-csv",
                  onclick: () =>
                    downloadCsv(
                      exportFilename(report, "csv", "jev-events"),
                      INCIDENT_CSV_HEADERS,
                      incidentCsvRows(report),
                    ),
                },
                "Export events CSV",
              )
            : null,
        ),
        h(
          "p",
          { class: "score-explanation" },
          `Score = 40% safety + 30% road rules + 20% smoothness + 10% control. Collisions cap the score at 59; red lights and failures to yield at 69. Waiting at lights carries no penalty. Simulation coaching model v1.${report.branched ? " This drive includes a replay takeover." : ""}`,
        ),
        challenge
          ? h(
              "p",
              { class: "challenge-practice-note" },
              roadTest ? roadTestNote(challenge, report) : practiceReportNote(report.practice),
            )
          : null,
        (this.shareStatus = h("p", { class: "report-share-status", role: "status" })),
        h(
          "div",
          { class: "dialog-footer" },
          h(
            "span",
            { class: "muted" },
            saved ? "Saved on this device" : "Storage unavailable · export to keep this drive",
          ),
          h("button", { id: "export-drive", class: "toggle", onclick: () => this.export(report) }, "Export JSON"),
          h(
            "button",
            {
              class: "toggle",
              onclick: () =>
                this.share(async () => {
                  const verdict = historyVerdict(report, challengeById, challengeFailures);
                  if (!(await copyText(reportSummary(report, verdict)))) throw new Error("Could not copy the summary.");
                }, "Summary copied."),
            },
            "Copy summary",
          ),
          h(
            "button",
            {
              class: "toggle",
              onclick: () =>
                this.share(
                  () => exportDriveCard(report, report.config, verdictOf(report)),
                  "Image saved. Share it with your challenge link.",
                ),
            },
            "Save score card",
          ),
          report.config
            ? h(
                "button",
                {
                  class: "toggle",
                  onclick: () =>
                    this.share(
                      () => copyDriveLink(report.config),
                      "Link copied. It recreates the setup, not the recorded drive.",
                    ),
                },
                report.config.challenge ? "Copy challenge link" : "Copy setup link",
              )
            : null,
          report.config?.challenge
            ? h("a", { class: "toggle", href: driveLink({ ...report.config, drive: "rules" }) }, "Try with Rules")
            : null,
          challenge
            ? h(
                "a",
                { class: "toggle", href: driveLink({ ...challengeConfig(challenge), drive: "manual" }) },
                "Retry manually",
              )
            : null,
          next
            ? h(
                "a",
                {
                  class: "toggle",
                  href: driveLink({ ...challengeConfig(next), drive: "manual" }),
                  title: nextReason(next, challenge, records),
                },
                `Practise next: ${next.title}`,
              )
            : null,
          this.onReplay && Number.isInteger(this.getReplayTarget(report))
            ? h("button", { class: "toggle", onclick: () => this.replayIncident(report) }, "Review replay")
            : null,
        ),
      ].filter(Boolean),
    );
    this.open();
  }

  showHistory() {
    this.cancelComparisons();
    this.neighbours = null;
    let history = readHistory();
    const state = (this.historyState ||= {
      query: "",
      type: "",
      city: "",
      driver: "",
      verdict: "",
      when: "",
      practice: "",
      sort: "newest",
    });
    // (each challenge drive's verdict from the challenge's own audit, as practice and the debrief use)
    const verdictOf = (r) => historyVerdict(r, challengeById, challengeFailures);
    // (whether a drive counts as your practice: the unchanged authored manual drive, lab/practice.js)
    const eligibleOf = (r) => {
      const challenge = challengeById(r.config?.challenge);
      return !!challenge && practiceEligible(challenge, r);
    };
    const shownHistory = () =>
      sortHistory(
        filterByPractice(
          filterByWhen(
            filterByVerdict(filterHistory(history, state, challengeById), state.verdict, verdictOf),
            state.when,
          ),
          state.practice,
          eligibleOf,
        ),
        state.sort,
      );
    const capacity = h("p", { class: "muted history-capacity" });
    let undo = null;
    const trendEl = h("div", { class: "history-trend" });
    const listWrap = h("div", { class: "history-list" });
    const statusEl = h("p", { class: "muted", role: "status", "aria-live": "polite" });

    // (the cities and drivers saved: an import or an undo can bring a new one)
    const fillOptions = (select, key, all) => {
      const values = [...new Set(history.map((r) => r[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
      const chosen = select.value;
      select.replaceChildren(h("option", { value: "" }, all), ...values.map((value) => h("option", { value }, value)));
      select.value = values.includes(chosen) ? chosen : "";
    };

    const searchInput = h("input", {
      type: "search",
      value: state.query,
      placeholder: "Search drives…",
      "aria-label": "Search drive history",
      oninput: () => {
        state.query = searchInput.value;
        renderList();
      },
    });
    const typeSelect = h(
      "select",
      {
        "aria-label": "Filter by drive type",
        onchange: () => {
          state.type = typeSelect.value;
          renderList();
        },
      },
      h("option", { value: "" }, "All types"),
      h("option", { value: "challenge" }, "Challenges and road tests"),
      h("option", { value: "road-test" }, "Road tests"),
      h("option", { value: "free" }, "Free drives"),
    );
    const sortSelect = h(
      "select",
      {
        "aria-label": "Sort drive history",
        onchange: () => {
          state.sort = sortSelect.value;
          renderList();
        },
      },
      Object.entries(HISTORY_SORTS).map(([value, label]) => h("option", { value }, label)),
    );
    const exportCsv = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        onclick: () => {
          const shown = shownHistory();
          downloadCsv(
            `jev-drive-history-${new Date().toISOString().slice(0, 10)}.csv`,
            HISTORY_CSV_HEADERS,
            historyCsvRows(shown, challengeById, verdictOf),
          );
          statusEl.textContent = `Exported ${shown.length} drive${shown.length === 1 ? "" : "s"} as CSV.`;
        },
      },
      "Export CSV",
    );
    const exportJson = h(
      "button",
      {
        type: "button",
        class: "chip-button",
        onclick: () => {
          const shown = shownHistory();
          downloadJson(`jev-drive-history-${new Date().toISOString().slice(0, 10)}.json`, shown);
          statusEl.textContent = `Exported ${shown.length} drive report${shown.length === 1 ? "" : "s"} as JSON.`;
        },
      },
      "Export JSON",
    );
    const verdictSelect = h(
      "select",
      {
        "aria-label": "Filter by challenge verdict",
        onchange: () => {
          state.verdict = verdictSelect.value;
          renderList();
        },
      },
      h("option", { value: "" }, "Any verdict"),
      h("option", { value: "pass" }, "Challenges passed"),
      h("option", { value: "fail" }, "Challenges failed"),
    );
    const whenSelect = h(
      "select",
      {
        "aria-label": "Filter by when the drive started",
        onchange: () => {
          state.when = whenSelect.value;
          renderList();
        },
      },
      h("option", { value: "" }, "Any time"),
      Object.entries(HISTORY_WHEN).map(([value, label]) => h("option", { value }, label)),
    );
    const practiceSelect = h(
      "select",
      {
        "aria-label": "Filter by whether the drive counts as practice",
        onchange: () => {
          state.practice = practiceSelect.value;
          renderList();
        },
      },
      h("option", { value: "" }, "Practice or not"),
      h("option", { value: "counts" }, "Counts as your practice"),
      h("option", { value: "other" }, "Does not count"),
    );
    // (reports exported with Export JSON, or one exported report, added to the saved drives)
    const importInput = h("input", {
      type: "file",
      accept: ".json,application/json",
      "aria-label": "Import drive reports JSON",
      onchange: async () => {
        const file = importInput.files?.[0];
        if (!file) return;
        importInput.value = "";
        try {
          const parsed = JSON.parse(await file.text());
          const incoming = Array.isArray(parsed) ? parsed : [parsed];
          const readable = (r) => readHistoryState({ getItem: () => JSON.stringify([r]) }).reports.length === 1;
          const merged = mergeHistory(readHistory(), incoming, readable, HISTORY_LIMIT);
          if (merged.added && !writeHistory(merged.reports)) throw new Error("browser storage is unavailable");
          history = readHistory();
          fillOptions(citySelect, "map", "All cities");
          fillOptions(driverSelect, "driver", "All drivers");
          statusEl.textContent = mergeHistoryText(merged);
          renderList();
        } catch (error) {
          statusEl.textContent = `Import failed: ${error.message}.`;
        }
      },
    });
    const citySelect = h("select", {
      "aria-label": "Filter by city",
      onchange: () => {
        state.city = citySelect.value;
        renderList();
      },
    });
    fillOptions(citySelect, "map", "All cities");
    const driverSelect = h("select", {
      "aria-label": "Filter by driver",
      onchange: () => {
        state.driver = driverSelect.value;
        renderList();
      },
    });
    fillOptions(driverSelect, "driver", "All drivers");

    // (every filter off at once; the sort order stays)
    const clearFiltersBtn = h(
      "button",
      {
        type: "button",
        class: "chip-button history-clear-filters",
        onclick: () => {
          for (const key of HISTORY_FILTER_KEYS) state[key] = "";
          searchInput.value = "";
          for (const select of [typeSelect, citySelect, driverSelect, verdictSelect, whenSelect, practiceSelect])
            select.value = "";
          renderList();
          searchInput.focus();
        },
      },
      "Clear filters",
    );
    let clearArmed = false,
      clearTimer = null;
    const clearBtn = h(
      "button",
      {
        type: "button",
        class: "chip-button history-clear",
        disabled: !history.length,
        onclick: () => {
          if (!clearArmed) {
            clearArmed = true;
            clearBtn.textContent = "Confirm clear?";
            clearBtn.classList.add("confirming");
            clearTimer = setTimeout(() => {
              clearArmed = false;
              clearBtn.textContent = "Clear history";
              clearBtn.classList.remove("confirming");
            }, 4000);
            return;
          }
          clearTimeout(clearTimer);
          clearArmed = false;
          clearBtn.textContent = "Clear history";
          clearBtn.classList.remove("confirming");
          if (!writeHistory([])) {
            statusEl.textContent = "Could not clear drive history.";
            return;
          }
          history = [];
          statusEl.textContent = "Drive history cleared.";
          renderList();
        },
      },
      "Clear history",
    );

    const toolbar = h(
      "div",
      { class: "history-filters" },
      searchInput,
      typeSelect,
      citySelect,
      driverSelect,
      verdictSelect,
      whenSelect,
      practiceSelect,
      sortSelect,
      clearFiltersBtn,
      exportCsv,
      exportJson,
      clearBtn,
    );
    const renderList = () => {
      const filtered = shownHistory();
      const bests = personalBests(history);

      const qualified = filtered.filter((r) => r.qualified && Number.isFinite(r.score));
      const avg = qualified.length
        ? Math.round(qualified.reduce((acc, r) => acc + r.score, 0) / qualified.length)
        : null;
      const best = qualified.length ? Math.max(...qualified.map((r) => r.score)) : null;
      trendEl.hidden = !history.length;
      trendEl.replaceChildren(
        h("span", {}, "Drives: ", h("strong", {}, String(filtered.length))),
        h("span", {}, "Average score: ", h("strong", {}, avg !== null ? `${avg}/100` : "—")),
        h("span", {}, "Best score: ", h("strong", {}, best !== null ? `${best}/100` : "—")),
        h("span", {}, "Event-free: ", h("strong", {}, String(incidentFree(filtered)))),
        h("span", { class: "history-driven" }, "Driven: ", h("strong", {}, drivenText(filtered))),
        h(
          "span",
          { class: "history-verdicts" },
          "Challenges: ",
          h("strong", {}, verdictCountsText(verdictCounts(filtered, verdictOf))),
        ),
        // (the qualified scores shown, oldest to newest)
        ((trend) =>
          trend
            ? h(
                "span",
                { class: "history-sparkline", title: `Scores, oldest first: ${trend.scores.join(", ")}` },
                svg(
                  "svg",
                  {
                    viewBox: "0 0 120 28",
                    width: 120,
                    height: 28,
                    role: "img",
                    "aria-label": `Score trend, ${trendWords(trend.scores)}: ${trend.scores.join(", ")}`,
                  },
                  svg("polyline", { points: trend.points }),
                ),
              )
            : null)(scoreTrend(filtered)),
      );
      clearBtn.disabled = !history.length;
      toolbar.hidden = !history.length;
      capacity.textContent = capacityText(history.length, HISTORY_LIMIT);
      const inUse = activeHistoryFilters(state);
      clearFiltersBtn.disabled = !inUse;
      clearFiltersBtn.textContent = inUse ? `Clear ${inUse} filter${inUse === 1 ? "" : "s"}` : "Clear filters";
      exportCsv.disabled = !filtered.length;
      exportJson.disabled = !filtered.length;

      if (!history.length) {
        listWrap.replaceChildren(
          h(
            "p",
            { class: "empty-state" },
            "Your first drive starts with a destination. Finish it to see your report here.",
          ),
        );
        return;
      }
      if (!filtered.length) {
        listWrap.replaceChildren(h("p", { class: "empty-state muted" }, "No drives match the current filters."));
        return;
      }
      const row = (r) =>
        h(
          "div",
          { class: "history-row" },
          h(
            "button",
            {
              type: "button",
              class: "history-entry",
              onclick: () => {
                this.historyList = filtered;
                this.show(r, true, true);
              },
            },
            h("strong", {}, r.qualified ? `${r.score} / ${r.grade}` : "Practice"),
            h(
              "span",
              {},
              r.title,
              // (the challenge verdict and a personal best on this drive, beside the coaching score)
              ((v) =>
                v
                  ? h(
                      "span",
                      { class: `practice-badge history-verdict ${v.pass ? "pass" : "fail"}` },
                      v.pass ? "Passed" : "Failed",
                    )
                  : null)(verdictOf(r)),
              bests.has(r) ? h("span", { class: "practice-badge history-best" }, "Personal best") : null,
              ...historyFlags(r).map((flag) => h("span", { class: "practice-badge history-flag" }, flag)),
              h(
                "small",
                { title: verdictText(verdictOf(r)) || null },
                `${r.map} · ${r.driver} · ${kmText(r.distance_m)}${Number.isFinite(r.elapsed_s) ? ` · ${time(r.elapsed_s)}` : ""} · ${Number.isFinite(Date.parse(r.started_at)) ? new Date(r.started_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "undated"}`,
              ),
            ),
          ),
          // (a challenge drive can be driven again from its row, with its authored setup)
          ((c) =>
            c
              ? h(
                  "a",
                  {
                    class: "chip-button history-retry",
                    href: driveLink({ ...challengeConfig(c), drive: "manual" }),
                    "aria-label": `Drive ${c.title} again`,
                  },
                  "Retry",
                )
              : null)(challengeById(r.config?.challenge)),
          h(
            "button",
            {
              type: "button",
              class: "chip-button history-delete",
              "aria-label": `Delete ${r.title}`,
              title: "Delete drive",
              onclick: () => {
                const latest = readHistory();
                const record = JSON.stringify(r);
                const index = latest.findIndex((drive) => JSON.stringify(drive) === record);
                if (index !== -1) {
                  latest.splice(index, 1);
                  if (!writeHistory(latest)) {
                    statusEl.textContent = "Could not save the updated history.";
                    return;
                  }
                }
                history = latest;
                undo = index === -1 ? null : { record: r, index };
                statusEl.replaceChildren(
                  index === -1 ? "That drive is already gone." : `Deleted "${r.title}". `,
                  undo
                    ? h(
                        "button",
                        {
                          type: "button",
                          class: "text-button history-undo",
                          onclick: () => {
                            if (!undo) return;
                            // (back where it was, in the newest-first list of at most twenty)
                            const restored = readHistory();
                            restored.splice(Math.min(undo.index, restored.length), 0, undo.record);
                            if (!writeHistory(restored)) {
                              statusEl.textContent = "Could not restore the drive.";
                              return;
                            }
                            history = readHistory();
                            statusEl.textContent = `Restored "${undo.record.title}".`;
                            undo = null;
                            renderList();
                          },
                        },
                        "Undo",
                      )
                    : null,
                );
                renderList();
              },
            },
            "×",
          ),
        );
      // (newest or oldest first, the list falls under day headings)
      listWrap.replaceChildren(
        ...(state.sort === "newest" || state.sort === "oldest"
          ? dayGroups(filtered).flatMap((group) => [
              h("h3", { class: "history-day" }, group.label),
              ...group.drives.map(row),
            ])
          : filtered.map(row)),
      );
    };

    this.dialog.replaceChildren(
      h(
        "div",
        { class: "dialog-header" },
        h("span", { class: "label" }, "YOUR DRIVES"),
        h("button", { class: "toggle", "aria-label": "Close history", onclick: () => this.dialog.close() }, "×"),
      ),
      h("h2", {}, "Every drive, a little better."),
      capacity,
      trendEl,
      toolbar,
      h("label", { class: "chip-button practice-import-label history-import" }, "Import JSON", importInput),
      statusEl,
      listWrap,
    );
    for (const [select, key] of [
      [typeSelect, "type"],
      [citySelect, "city"],
      [driverSelect, "driver"],
      [verdictSelect, "verdict"],
      [whenSelect, "when"],
      [practiceSelect, "practice"],
      [sortSelect, "sort"],
    ]) {
      if ([...select.options].some((option) => option.value === state[key])) select.value = state[key];
      else state[key] = key === "sort" ? "newest" : "";
    }
    renderList();
    this.open();
  }

  open() {
    if (!this.dialog.open) {
      this.onOpen();
      this.dialog.showModal();
    }
  }

  export(report) {
    downloadJson(exportFilename(report, "json", "jev-report"), report);
  }
  async share(action, success) {
    try {
      await action();
      this.shareStatus.textContent = success;
    } catch (error) {
      this.shareStatus.replaceChildren(
        error.message,
        error.link
          ? h("input", {
              value: error.link,
              readonly: true,
              "aria-label": "Challenge link",
              style: { width: "100%", marginTop: "8px" },
              onfocus: (ev) => ev.target.select(),
            })
          : null,
      );
    }
  }
}
