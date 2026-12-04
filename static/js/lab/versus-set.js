// Your whole practice set beside the published drivers' (ROADMAP Phase 8): on which challenges each
// of you finished cleanly. Yours is the saved manual practice (lab/practice.js, a clean completion
// under the authored conditions); theirs is the guarded challenge run of the leaderboard's suite
// (lab/results.js challengeMatrix). Pure functions: the challenge library (ui/practice-summary.js,
// ui/lab.js) and scripts/practice_versus.mjs share them.
import { challengeMatrix, defaultSuite, driverDisplayName } from "./results.js";
import { practiceStatus } from "./practice.js";

// For each challenge id, the published drivers that ran it on the guarded track and whether each passed.
export function publishedVerdicts(data, version = defaultSuite(data)) {
  const matrix = challengeMatrix(data, "challenges", version);
  const labels = matrix.drivers.map((id) => ({ id, label: driverDisplayName(data, id) }));
  const out = new Map();
  for (const row of matrix.rows) {
    const cells = row.cells
      .map((cell, i) =>
        typeof cell?.pass === "boolean"
          ? { ...labels[i], pass: cell.pass, time_s: Number.isFinite(cell.time_s) ? cell.time_s : null }
          : null,
      )
      .filter(Boolean);
    if (cells.length) out.set(row.id, cells);
  }
  return out;
}

// "3 of 4 published drivers passed": a card's line, and the count the library sorts by.
export function publishedTally(cells) {
  if (!cells?.length) return null;
  return { passed: cells.filter((c) => c.pass).length, total: cells.length };
}
export function publishedTallyText(tally) {
  if (!tally) return null;
  if (!tally.passed) return `No published driver passed (${tally.total} tried)`;
  return tally.passed === tally.total
    ? `All ${tally.total} published drivers passed`
    : `${tally.passed} of ${tally.total} published drivers passed`;
}
export const failedByText = (cells) => {
  const failed = (cells ?? []).filter((c) => !c.pass).map((c) => c.label);
  return failed.length ? `Failed by ${failed.join(", ")}` : null;
};

// The time to beat: the quickest published pass of a challenge.
export function timeToBeatText(cells) {
  const timed = (cells ?? []).filter((c) => c.pass && Number.isFinite(c.time_s));
  if (!timed.length) return null;
  const best = timed.reduce((a, b) => (b.time_s < a.time_s ? b : a));
  return `Time to beat: ${best.time_s.toFixed(1)} s (${best.label})`;
}

// Library order "Hardest for published drivers": fewest published passes first, unmeasured last.
export function sortByPublishedPasses(challenges, verdicts) {
  const share = (c) => {
    const tally = publishedTally(verdicts.get(c.id));
    return tally ? tally.passed / tally.total : null;
  };
  return challenges
    .map((c, i) => [c, share(c), i])
    .sort(([a, x, i], [b, y, j]) => {
      if (x === null || y === null) return Number(x === null) - Number(y === null) || i - j;
      return x - y || a.title.localeCompare(b.title);
    })
    .map(([c]) => c);
}

// You against each published driver over the challenges it ran: how many you both finished cleanly,
// only you, only it, neither (yours attempted), and how many of its drives you have not tried.
export function headToHead(challenges, records, verdicts) {
  const drivers = new Map();
  for (const c of challenges) {
    const status = practiceStatus(c, records);
    for (const cell of verdicts.get(c.id) ?? []) {
      const entry = drivers.get(cell.id) ?? {
        id: cell.id,
        label: cell.label,
        drives: 0,
        theirs: 0,
        yours: 0,
        both: 0,
        onlyYou: 0,
        onlyThem: 0,
        neither: 0,
        untried: 0,
      };
      entry.drives++;
      if (cell.pass) entry.theirs++;
      if (status === "completed") entry.yours++;
      if (status === "untried") entry.untried++;
      else if (status === "completed" && cell.pass) entry.both++;
      else if (status === "completed") entry.onlyYou++;
      else if (cell.pass) entry.onlyThem++;
      else entry.neither++;
      drivers.set(cell.id, entry);
    }
  }
  return [...drivers.values()];
}
export function headToHeadText(entry) {
  const lead = entry.onlyYou - entry.onlyThem;
  const tried = entry.drives - entry.untried;
  if (!tried) return `${entry.label}: you have not tried any of its ${entry.drives} drives yet`;
  const standing =
    lead > 0 ? `you are ahead by ${lead}` : lead < 0 ? `${entry.label} is ahead by ${-lead}` : "you are level";
  return `${entry.label}: on the ${tried} you have tried, ${standing} (both clean ${entry.both}, only you ${entry.onlyYou}, only ${entry.label} ${entry.onlyThem}, neither ${entry.neither})`;
}

// The challenges a driver passed that you have not completed cleanly: those you attempted first.
export function catchUp(challenges, records, verdicts, driver, limit = 3) {
  const rank = { attempted: 0, untried: 1 };
  return challenges
    .filter(
      (c) =>
        practiceStatus(c, records) !== "completed" &&
        (verdicts.get(c.id) ?? []).some((cell) => cell.id === driver && cell.pass),
    )
    .map((c, i) => [c, rank[practiceStatus(c, records)], i])
    .sort(([, x, i], [, y, j]) => x - y || i - j)
    .slice(0, limit)
    .map(([c]) => c);
}

// The challenges no published driver passed that you have not completed cleanly either.
export function unbeaten(challenges, records, verdicts) {
  return challenges.filter((c) => {
    const cells = verdicts.get(c.id);
    return cells?.length && cells.every((cell) => !cell.pass) && practiceStatus(c, records) !== "completed";
  });
}

// The published drivers in the verdicts, in column order.
export function versusSetDrivers(verdicts) {
  const drivers = new Map();
  for (const cells of verdicts.values())
    for (const cell of cells) if (!drivers.has(cell.id)) drivers.set(cell.id, cell.label);
  return [...drivers].map(([id, label]) => ({ id, label }));
}

// The set as CSV headers and rows (ui/export.js): your status and attempts, then a column per driver.
const YOU_WORDS = { untried: "untried", attempted: "attempted", completed: "clean" };
export function versusSetCsv(rows, drivers) {
  const verdict = (pass) => (pass === true ? "pass" : pass === false ? "fail" : "");
  return {
    headers: ["Challenge ID", "Title", "You", "Your attempts", ...drivers.map((d) => d.label)],
    rows: rows.map((row) => [
      row.id,
      row.title,
      YOU_WORDS[row.you],
      row.attempts,
      ...drivers.map((d) => verdict(row.drivers[d.id])),
    ]),
  };
}

// One row per challenge for the offline table: your status and each driver's verdict.
export function versusSetRows(challenges, records, verdicts) {
  return challenges.map((c) => ({
    id: c.id,
    title: c.title,
    you: practiceStatus(c, records),
    attempts: practiceStatus(c, records) === "untried" ? 0 : records[c.id].attempts,
    drivers: Object.fromEntries((verdicts.get(c.id) ?? []).map((cell) => [cell.id, cell.pass])),
  }));
}
