// "Your practice at a glance" in the challenge library (ui/lab.js): totals, the next milestone, this
// week, breakdowns by skill, weather and time of day, what to retry or refresh, and you against the
// published drivers over the whole set. Drawn from lab/practice-stats.js and lab/versus-set.js.
import { copyText, h } from "../common.js";
import {
  BREAKDOWNS,
  citiesCompleted,
  drivesOfTheDay,
  gradeCounts,
  gradeCountsText,
  longestStreak,
  milestoneText,
  nextMilestone,
  practiceTotals,
  practiceTotalsText,
  progressBy,
  progressSummaryText,
  roadTestLines,
  staleChallenges,
  stubbornChallenges,
  todaySummary,
  todaySummaryText,
  weekActivity,
  weekActivityText,
} from "../lab/practice-stats.js";
import {
  catchUp,
  headToHead,
  headToHeadText,
  unbeaten,
  versusSetCsv,
  versusSetDrivers,
  versusSetRows,
} from "../lab/versus-set.js";
import { downloadCsv } from "./export.js";

const SHOWN_BREAKDOWNS = ["skill", "weather", "time"];

// The day's drives in one line above the panel, each a link that starts it.
export function dayLine({ challenges, records, link, now = Date.now() }) {
  const drives = drivesOfTheDay(challenges, records, now);
  return h(
    "p",
    { class: "practice-day", title: "The same drives for everyone today. Every challenge comes round in turn." },
    "Today's drives: ",
    drives.flatMap(({ challenge, driven }, i) => [
      i ? " · " : "",
      h("a", { class: "practice-summary-link", href: link(challenge) }, challenge.title),
      driven ? " (driven today)" : "",
    ]),
  );
}

// `link(challenge)` is the address that drives it; `verdicts` is lab/versus-set.js publishedVerdicts
// (an empty Map until the published results arrive); `reports` are the saved drive reports and
// `verdictOf` their challenge verdict.
export function practiceSummary({
  challenges,
  records,
  tests = [],
  testRecords = {},
  testsPassed = 0,
  reports = [],
  verdictOf = () => null,
  verdicts = new Map(),
  link,
  now = Date.now(),
}) {
  const times = reports.filter((r) => r?.driver === "manual" && r.config?.challenge).map((r) => r.started_at);
  const totals = practiceTotals(challenges, records);
  const week = weekActivity(times, now);
  const busiest = Math.max(1, ...week.map((d) => d.count));
  const today = todaySummaryText(todaySummary(reports, verdictOf, now));
  const streak = longestStreak(times);
  const cities = citiesCompleted(challenges, records);
  const grades = gradeCountsText(gradeCounts(challenges, records));
  const stubborn = stubbornChallenges(challenges, records);
  const stale = staleChallenges(challenges, records, now);
  const versus = headToHead(challenges, records, verdicts);
  const open = unbeaten(challenges, records, verdicts).slice(0, 5);
  const status = h("span", { class: "practice-summary-status muted", role: "status" });
  const drive = (challenge, text = challenge.title) =>
    h("a", { class: "practice-summary-link", href: link(challenge) }, text);
  const linked = (items) => items.flatMap((item, i) => (i ? [", ", item] : [item]));
  return h(
    "details",
    { class: "practice-summary" },
    h("summary", {}, "Your practice at a glance"),
    h("p", { class: "practice-summary-totals" }, practiceTotalsText(totals)),
    h("p", { class: "practice-summary-milestone" }, milestoneText(nextMilestone(totals.completed, totals.total))),
    today ? h("p", { class: "practice-summary-today" }, today) : null,
    h("p", { class: "practice-summary-week" }, weekActivityText(week)),
    h(
      "ol",
      { class: "practice-week", "aria-label": "Manual challenge drives on each of the last seven days" },
      week.map((day) =>
        h(
          "li",
          { class: day.today ? "practice-week-day today" : "practice-week-day" },
          h("i", { "aria-hidden": "true", style: { height: `${Math.round((day.count / busiest) * 100)}%` } }),
          h("span", {}, `${day.label} ${day.count}`),
        ),
      ),
    ),
    streak > 1
      ? h("p", { class: "practice-summary-streak" }, `Longest practice streak in the saved drives: ${streak} days`)
      : null,
    cities.total
      ? h(
          "p",
          { class: "practice-summary-cities" },
          `${cities.done.length} of ${cities.total} cities completed${cities.done.length ? `: ${cities.done.join(", ")}` : ""}`,
        )
      : null,
    grades ? h("p", { class: "practice-summary-grades" }, grades) : null,
    tests.length
      ? h(
          "ul",
          { class: "practice-summary-tests", "aria-label": "Road tests" },
          roadTestLines(tests, testRecords).map((line) => h("li", {}, line)),
        )
      : null,
    h(
      "div",
      { class: "practice-breakdowns" },
      SHOWN_BREAKDOWNS.map((key) =>
        h(
          "section",
          { class: "practice-breakdown", "data-breakdown": key },
          h("h3", {}, BREAKDOWNS[key].label),
          h(
            "ul",
            {},
            progressBy(challenges, records, key).map((entry) =>
              h(
                "li",
                {},
                h("span", {}, entry.name),
                h("progress", {
                  max: entry.total,
                  value: entry.completed,
                  "aria-label": `${entry.name}: ${entry.completed} of ${entry.total} completed cleanly`,
                }),
                h("span", { class: "muted" }, `${entry.completed}/${entry.total} clean · ${entry.tried} tried`),
              ),
            ),
          ),
        ),
      ),
    ),
    stubborn.length
      ? h(
          "p",
          { class: "practice-summary-stubborn" },
          "Most attempts without a clean arrival: ",
          linked(stubborn.map(({ challenge, attempts }) => drive(challenge, `${challenge.title} (${attempts})`))),
        )
      : null,
    stale.length
      ? h(
          "p",
          { class: "practice-summary-stale" },
          "Worth a refresher: ",
          linked(stale.map(({ challenge, days }) => drive(challenge, `${challenge.title} (${days} days ago)`))),
        )
      : null,
    versus.length
      ? h(
          "section",
          { class: "practice-versus", "aria-label": "You against the published drivers" },
          h("h3", {}, "You against the published drivers"),
          h(
            "ul",
            {},
            versus.map((entry) => {
              const next = catchUp(challenges, records, verdicts, entry.id);
              return h(
                "li",
                { "data-driver": entry.id },
                headToHeadText(entry),
                next.length
                  ? h("span", { class: "practice-catch-up" }, ". Catch up on ", linked(next.map((c) => drive(c))))
                  : null,
              );
            }),
          ),
          open.length
            ? h(
                "p",
                { class: "practice-unbeaten" },
                "No published driver passed these, and you have not completed them: ",
                linked(open.map((c) => drive(c))),
              )
            : null,
          h(
            "p",
            { class: "muted" },
            "Yours counts clean manual completions under the authored conditions; theirs is the published guarded run.",
          ),
        )
      : null,
    h(
      "div",
      { class: "practice-summary-actions" },
      h(
        "button",
        {
          type: "button",
          class: "chip-button",
          onclick: async () => {
            const text = progressSummaryText({ challenges, records, tests, testsPassed, times, now });
            status.textContent = (await copyText(text)) ? "Summary copied." : "Could not copy the summary.";
          },
        },
        "Copy summary",
      ),
      // (every challenge with your status beside each published driver's verdict)
      versus.length
        ? h(
            "button",
            {
              type: "button",
              class: "chip-button practice-versus-csv",
              onclick: () => {
                const table = versusSetCsv(versusSetRows(challenges, records, verdicts), versusSetDrivers(verdicts));
                downloadCsv("jev-you-against-the-published-drivers.csv", table.headers, table.rows);
                status.textContent = "Comparison exported as CSV.";
              },
            },
            "Export you against them (CSV)",
          )
        : null,
      status,
    ),
  );
}
