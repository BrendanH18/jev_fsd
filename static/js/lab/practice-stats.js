// Your practice at a glance: totals, breakdowns, activity, milestones and what to drive next, from the
// saved practice records (lab/practice.js) and the saved drive reports' start times. Pure functions,
// checked in Node; ui/practice-summary.js and the challenge library (ui/lab.js) draw them.
import { challengeCity, filterChallenges, practiceStatus } from "./practice.js";

const DAY_MS = 86_400_000;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
// Calendar days in the viewer's time zone, as lab/practice.js counts a streak.
const dayNumber = (t) => {
  const d = new Date(t);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
};
const recordOf = (challenge, records) =>
  practiceStatus(challenge, records) === "untried" ? null : records[challenge.id];

// Attempts, drives tried and completed, the share of tried drives completed cleanly and the mean of
// the best clean scores.
export function practiceTotals(challenges, records = {}) {
  let attempts = 0,
    tried = 0,
    completed = 0;
  const scores = [];
  for (const c of challenges) {
    const r = recordOf(c, records);
    if (!r) continue;
    tried++;
    attempts += r.attempts;
    if (r.completed) completed++;
    if (r.completed && Number.isFinite(r.best_score)) scores.push(r.best_score);
  }
  return {
    total: challenges.length,
    attempts,
    tried,
    completed,
    clean_rate: tried ? completed / tried : null,
    mean_best: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
  };
}
export function practiceTotalsText(totals) {
  if (!totals.tried) return "No recorded manual attempts yet.";
  return [
    `${plural(totals.attempts, "attempt")} on ${plural(totals.tried, "challenge")}`,
    `${totals.completed} completed cleanly (${Math.round(totals.clean_rate * 100)}% of those tried)`,
    totals.mean_best === null ? null : `mean best clean score ${totals.mean_best}/100`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Progress split by one property of a challenge, each value with its drives, those tried and those
// completed cleanly; most complete first, then by name.
export const BREAKDOWNS = {
  skill: { label: "By skill", value: (c) => c.difficulty },
  weather: { label: "By weather", value: (c) => c.weather },
  time: { label: "By time of day", value: (c) => c.time },
  // (counted for the cities completed, not drawn as bars)
  city: { label: "By city", value: challengeCity },
};
export function progressBy(challenges, records = {}, key = "skill") {
  const value = BREAKDOWNS[key]?.value;
  if (!value) return [];
  const groups = new Map();
  for (const c of challenges) {
    const name = value(c);
    if (!name) continue;
    const entry = groups.get(name) ?? { name, total: 0, tried: 0, completed: 0 };
    const status = practiceStatus(c, records);
    entry.total++;
    if (status !== "untried") entry.tried++;
    if (status === "completed") entry.completed++;
    groups.set(name, entry);
  }
  return [...groups.values()].sort(
    (a, b) => b.completed / b.total - a.completed / a.total || a.name.localeCompare(b.name),
  );
}

// The challenges with the most attempts and no clean completion yet.
export function stubbornChallenges(challenges, records = {}, limit = 3) {
  return challenges
    .filter((c) => practiceStatus(c, records) === "attempted")
    .sort((a, b) => records[b.id].attempts - records[a.id].attempts || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map((challenge) => ({ challenge, attempts: records[challenge.id].attempts }));
}

// Completed challenges not driven for `days` days or more, the longest ago first.
export function staleChallenges(challenges, records = {}, now = Date.now(), days = 30, limit = 3) {
  return challenges
    .filter((c) => practiceStatus(c, records) === "completed")
    .map((challenge) => ({ challenge, days: dayNumber(now) - dayNumber(Date.parse(records[challenge.id].last_at)) }))
    .filter((entry) => Number.isFinite(entry.days) && entry.days >= days)
    .sort((a, b) => b.days - a.days || a.challenge.title.localeCompare(b.challenge.title))
    .slice(0, limit);
}

// The last seven calendar days, oldest first, each with its count of drives started.
export function weekActivity(times, now = Date.now()) {
  const today = dayNumber(now);
  const counts = new Map();
  for (const t of times.map((value) => Date.parse(value)).filter(Number.isFinite)) {
    const day = dayNumber(t);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const days = [];
  for (let back = 6; back >= 0; back--) {
    const date = new Date(now - back * DAY_MS);
    days.push({
      label: date.toLocaleDateString([], { weekday: "short" }),
      count: counts.get(today - back) ?? 0,
      today: back === 0,
    });
  }
  return days;
}
export function weekActivityText(days) {
  const drives = days.reduce((sum, d) => sum + d.count, 0);
  const active = days.filter((d) => d.count).length;
  return drives
    ? `Last 7 days: ${plural(drives, "manual challenge drive")} on ${plural(active, "day")}`
    : "Last 7 days: no manual challenge drives";
}

// The longest run of calendar days in a row with a drive, among the given start times.
export function longestStreak(times) {
  const days = [
    ...new Set(
      times
        .map((t) => Date.parse(t))
        .filter(Number.isFinite)
        .map(dayNumber),
    ),
  ].sort((a, b) => a - b);
  let best = 0,
    run = 0;
  for (const [i, day] of days.entries()) {
    run = i && day === days[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

// A streak of two days or more that ends yesterday: a drive today keeps it.
export function streakAtRisk(times, now = Date.now()) {
  const days = new Set(
    times
      .map((t) => Date.parse(t))
      .filter(Number.isFinite)
      .map(dayNumber),
  );
  const today = dayNumber(now);
  if (days.has(today)) return 0;
  let streak = 0;
  for (let day = today - 1; days.has(day); day--) streak++;
  return streak >= 2 ? streak : 0;
}

// The next count of clean completions worth naming, and how many are left to it; null once every
// challenge is completed.
export const MILESTONES = [1, 5, 10, 25, 50];
export function nextMilestone(completed, total) {
  if (!(total > 0) || completed >= total) return null;
  const target = MILESTONES.find((m) => m > completed && m < total) ?? total;
  return { target, remaining: target - completed, all: target === total };
}
export function milestoneText(milestone) {
  if (!milestone) return "Every challenge completed cleanly.";
  return milestone.all
    ? `${plural(milestone.remaining, "clean arrival")} to complete every challenge`
    : `Next milestone: ${plural(milestone.target, "clean arrival")} (${milestone.remaining} to go)`;
}

// The cities whose challenges are all completed cleanly.
export function citiesCompleted(challenges, records = {}) {
  const cities = progressBy(challenges, records, "city");
  const done = cities.filter((c) => c.completed === c.total).map((c) => c.name);
  return { done, total: cities.length };
}

// How many best clean scores fall in each coaching grade (A from 90, B from 80, C from 70, D from 60).
export function gradeCounts(challenges, records = {}) {
  const counts = { A: 0, B: 0, C: 0, D: 0, E: 0 };
  for (const c of challenges) {
    const r = recordOf(c, records);
    if (!r?.completed || !Number.isFinite(r.best_score)) continue;
    const s = r.best_score;
    counts[s >= 90 ? "A" : s >= 80 ? "B" : s >= 70 ? "C" : s >= 60 ? "D" : "E"]++;
  }
  return counts;
}
export function gradeCountsText(counts) {
  const parts = Object.entries(counts)
    .filter(([, n]) => n)
    .map(([grade, n]) => `${n} ${grade}`);
  return parts.length ? `Best clean scores: ${parts.join(", ")}` : null;
}

// Today's manual challenge drives among the saved reports, and how many passed the challenge's own
// audit (`verdictOf`: lab/drive-history.js historyVerdict with `challengeFailures`).
export function todaySummary(reports, verdictOf, now = Date.now()) {
  const today = dayNumber(now);
  const drives = reports.filter(
    (r) => r?.driver === "manual" && r.config?.challenge && dayNumber(Date.parse(r.started_at)) === today,
  );
  return { drives: drives.length, passed: drives.filter((r) => verdictOf(r)?.pass === true).length };
}
export const todaySummaryText = (summary) =>
  summary.drives ? `Today: ${plural(summary.drives, "manual challenge drive")}, ${summary.passed} passed` : null;

// How ready the saved practice says you are for a road test: the challenges on the test's map
// completed cleanly, of those there.
export function roadTestReadiness(test, challenges, records = {}) {
  const local = challenges.filter((c) => c.map === test.map);
  if (!local.length) return null;
  return { completed: local.filter((c) => practiceStatus(c, records) === "completed").length, total: local.length };
}
export function roadTestReadinessText(test, readiness) {
  if (!readiness) return null;
  const place = challengeCity(test);
  return readiness.completed === readiness.total
    ? `Warm-up done: all ${readiness.total} ${place} challenges completed cleanly`
    : `Warm-up: ${readiness.completed} of ${readiness.total} ${place} challenges completed cleanly`;
}

// Challenges on the test's own map to warm up on: not completed cleanly, the attempted ones first.
export function roadTestWarmUps(test, challenges, records = {}, limit = 3) {
  const local = challenges.filter((c) => c.map === test.map);
  return ["attempted", "untried"]
    .flatMap((status) => local.filter((c) => practiceStatus(c, records) === status))
    .slice(0, limit);
}

// The day's drives: the same for everyone on the same date, and every challenge comes round in turn.
// `driven` marks the ones you have attempted today.
export function drivesOfTheDay(challenges, records = {}, now = Date.now(), count = 3) {
  const n = challenges.length;
  if (!n) return [];
  const today = dayNumber(now);
  // (a step that shares no factor with the number of challenges visits them all, neighbours far apart)
  const step = [23, 29, 31].find((prime) => n % prime) ?? 1;
  return Array.from({ length: Math.min(count, n) }, (_, i) => {
    const challenge = challenges[((today * count + i) * step) % n];
    const record = recordOf(challenge, records);
    return { challenge, driven: !!record && dayNumber(Date.parse(record.last_at)) === today };
  });
}

// The challenges listed, each with its link, to send to someone: one per line.
export const challengeLinks = (challenges, link) => challenges.map((c) => `${c.title}: ${link(c)}`).join("\n");

// A saved record made on an earlier authored version of a drive: the drive shows as untried, and this
// says why.
export function outdatedRecord(challenge, records = {}) {
  const record = Object.hasOwn(records, challenge.id) ? records[challenge.id] : null;
  return !!record && record.version !== (challenge.version || 1);
}

// The attempted, not yet completed challenge you drove most recently.
export function resumeChallenge(challenges, records = {}) {
  let best = null,
    at = -Infinity;
  for (const c of challenges) {
    if (practiceStatus(c, records) !== "attempted") continue;
    const t = Date.parse(records[c.id].last_at);
    if (Number.isFinite(t) && t > at) {
      best = c;
      at = t;
    }
  }
  return best;
}

// With no challenge matching the filters: each single filter whose removal would show some, with how
// many, the most first. `name(key)` words the filter.
export function relaxations(challenges, filters = {}, records = {}, aiFailures = null) {
  const keys = ["query", "city", "province", "skill", "weather", "time", "progress", "ai"];
  return keys
    .filter((key) => filters[key])
    .map((key) => ({ key, count: filterChallenges(challenges, { ...filters, [key]: "" }, records, aiFailures).length }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);
}

// Your progress as a few lines of text, to paste into a note or message.
export function progressSummaryText({
  challenges,
  records = {},
  tests = [],
  testsPassed = 0,
  times = [],
  now = Date.now(),
}) {
  const totals = practiceTotals(challenges, records);
  const cities = citiesCompleted(challenges, records);
  const best = longestStreak(times);
  return [
    `Drive lab practice: ${totals.completed} of ${totals.total} challenges completed cleanly`,
    practiceTotalsText(totals),
    tests.length ? `${testsPassed} of ${plural(tests.length, "road test")} passed` : null,
    cities.done.length ? `Cities completed: ${cities.done.join(", ")}` : null,
    gradeCountsText(gradeCounts(challenges, records)),
    weekActivityText(weekActivity(times, now)),
    best > 1 ? `Longest practice streak in the saved drives: ${best} days` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

// Under the library's "Drive with" choice: what a driver other than you means for your progress.
export const driverNoteText = (driver, label = driver) =>
  !driver || driver === "manual"
    ? null
    : `Drives by ${label} are not recorded as your practice or as your road-test attempts.`;

// One line per road test from the saved road-test records (lab/practice.js readRoadTests).
export function roadTestLines(tests, records = {}) {
  return tests.map((test) => {
    const record =
      Object.hasOwn(records, test.id) && records[test.id].version === (test.version || 1) ? records[test.id] : null;
    if (!record) return `${test.title}: not taken yet`;
    const best = `${record.best.pass ? "pass" : "fail"} with ${plural(record.best.demerits, "demerit")}`;
    return `${test.title}: passed ${record.passes} of ${plural(record.attempts, "attempt")}, best a ${best}`;
  });
}

// Why the library and the report suggest a drive next.
export function nextReason(next, current, records = {}) {
  if (!next) return null;
  const status = practiceStatus(next, records);
  const why =
    status === "attempted"
      ? "you attempted it and have not completed it cleanly"
      : status === "untried"
        ? "you have not tried it"
        : "it is the first of the drives shown";
  const near = current && current.id !== next.id && challengeCity(current) === challengeCity(next);
  return `Suggested because ${why}${near ? `, and it is in ${challengeCity(next)} too` : ""}.`;
}

// What restoring a backup would do to the totals, from its preview (lab/practice.js
// previewPracticeBackup): clean completions, road tests passed and recorded attempts, before and after.
export function restoreEffect(preview) {
  const tally = (section, counts) => {
    const out = { before: 0, after: 0 };
    for (const entry of section.records) {
      if (entry.before) out.before += counts(entry.before);
      if (entry.after) out.after += counts(entry.after);
    }
    return out;
  };
  const attempts = (r) => r.attempts;
  const drives = tally(preview.practice, attempts);
  const tests = tally(preview.roadTests, attempts);
  return {
    completed: tally(preview.practice, (r) => Number(r.completed)),
    passed: tally(preview.roadTests, (r) => Number(r.passes > 0)),
    attempts: { before: drives.before + tests.before, after: drives.after + tests.after },
  };
}
export function restoreEffectText(effect) {
  const part = (name, { before, after }) => `${name} ${after}${before === after ? " (unchanged)" : ` (now ${before})`}`;
  return `After restoring: ${part("challenges completed cleanly", effect.completed)} · ${part(
    "road tests passed",
    effect.passed,
  )} · ${part("recorded attempts", effect.attempts)}.`;
}

// The key that focuses the library's search: / pressed outside a field, with no modifier.
export function librarySearchKey(event) {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return false;
  const target = event.target;
  return !(target?.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName));
}
