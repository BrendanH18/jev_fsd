// Read-only statistics the leaderboard (ui/results.js, ui/results-widgets.js) draws from the published
// results: intervals, ranks, head-to-head comparisons, breakdowns and tallies. Pure functions of
// lab/results.js's summary, challenge matrix and city grid, checked in Node
// (scripts/test_k3_leaderboard-demo_stats.mjs). Nothing here is written back into a result.

const finite = Number.isFinite;
const rate = (f) => (f?.total ? f.passed / f.total : null);

// The Wilson score interval for a pass fraction, as fractions of 1; null without a drive.
export function passInterval(passed, total, z = 1.96) {
  if (!Number.isInteger(passed) || !Number.isInteger(total) || total <= 0 || passed < 0 || passed > total) return null;
  const p = passed / total;
  const z2 = z * z;
  const centre = (p + z2 / (2 * total)) / (1 + z2 / total);
  const half = (z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / (1 + z2 / total);
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}
export function passIntervalText(f) {
  const interval = f ? passInterval(f.passed, f.total) : null;
  if (!interval) return null;
  const percent = (value) => Math.round(value * 100);
  return `95% interval ${percent(interval.low)} to ${percent(interval.high)}% over ${f.total} drive${f.total === 1 ? "" : "s"}`;
}

// Competition ranks ("1, 2, 2, 4") of the summary's drivers: by guarded pass rate, then open-track
// pass rate. A driver with neither has no rank. `tied` marks a rank more than one driver holds.
export function rankDrivers(drivers) {
  const key = (driver) => [rate(driver.challenges), rate(driver.open)];
  const ranked = drivers.filter((driver) => key(driver).some((value) => value !== null));
  const order = (a, b) => {
    const [ag, ao] = key(a);
    const [bg, bo] = key(b);
    return (bg ?? -1) - (ag ?? -1) || (bo ?? -1) - (ao ?? -1);
  };
  const sorted = [...ranked].sort(order);
  const ranks = new Map();
  sorted.forEach((driver, index) => {
    const previous = sorted[index - 1];
    ranks.set(driver.id, previous && order(previous, driver) === 0 ? ranks.get(previous.id) : index + 1);
  });
  const holders = new Map();
  for (const rank of ranks.values()) holders.set(rank, (holders.get(rank) ?? 0) + 1);
  return new Map([...ranks].map(([id, rank]) => [id, { rank, tied: holders.get(rank) > 1 }]));
}
export const rankText = (entry) => (entry ? `${entry.tied ? "=" : "#"}${entry.rank}` : "");

// What one passed drive cost, for a run with a billed cost; null for a free run or one with no pass.
export function costPerPass(run) {
  if (!run || !finite(run.cost_usd) || run.cost_usd <= 0 || !run.passed) return null;
  return run.cost_usd / run.passed;
}
export function smallMoneyText(value) {
  if (!finite(value) || value < 0) return "n/a";
  if (value === 0) return "$0";
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

// Seconds as a short duration: "42 s", "3 min 05 s", "1 h 02 min".
export function durationText(seconds) {
  if (!finite(seconds) || seconds < 0) return "n/a";
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const pad = (value) => String(value).padStart(2, "0");
  if (whole < 3600) return `${Math.floor(whole / 60)} min ${pad(whole % 60)} s`;
  return `${Math.floor(whole / 3600)} h ${pad(Math.floor((whole % 3600) / 60))} min`;
}

// Per driver over the rows shown: the simulated time of its measured drives and their median.
export function matrixTimes(rows, drivers) {
  return drivers.map((driver, i) => {
    const times = rows
      .map((row) => row.cells[i]?.time_s)
      .filter(finite)
      .sort((a, b) => a - b);
    const middle = times.length >> 1;
    return {
      driver,
      timed: times.length,
      total_s: times.reduce((sum, value) => sum + value, 0),
      median_s: !times.length ? null : times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2,
    };
  });
}

// The index of the one passing cell with the shortest time, or -1 with fewer than two passing cells
// that have a time, or a tie for the shortest.
export function fastestIndex(cells) {
  const timed = cells
    .map((cell, index) => ({ index, time: cell?.pass ? cell.time_s : null }))
    .filter((entry) => finite(entry.time));
  if (timed.length < 2) return -1;
  const best = Math.min(...timed.map((entry) => entry.time));
  const holders = timed.filter((entry) => entry.time === best);
  return holders.length === 1 ? holders[0].index : -1;
}

// The failure reasons of the rows shown, most frequent first: [{ reason, count, drives }].
export function failureTally(rows, limit = 6) {
  const tally = new Map();
  for (const row of rows)
    for (const cell of row.cells)
      for (const reason of cell?.failures ?? []) {
        const entry = tally.get(reason) ?? { reason, count: 0, drives: new Set() };
        entry.count++;
        entry.drives.add(row.id);
        tally.set(reason, entry);
      }
  return [...tally.values()]
    .map((entry) => ({ reason: entry.reason, count: entry.count, drives: entry.drives.size }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, limit);
}

// Passes of drives measured per driver, grouped by `group(row)`, in first-seen order.
export function groupBreakdown(rows, drivers, group) {
  const groups = new Map();
  for (const row of rows) {
    const key = group(row);
    if (key == null) continue;
    if (!groups.has(key)) groups.set(key, { key, rows: 0, cells: drivers.map(() => ({ passed: 0, total: 0 })) });
    const entry = groups.get(key);
    entry.rows++;
    row.cells.forEach((cell, i) => {
      if (!cell) return;
      // (a challenge cell is one drive; a city cell is a run of several routes)
      entry.cells[i].total += finite(cell.total) ? cell.total : 1;
      entry.cells[i].passed += finite(cell.passed) ? cell.passed : Number(Boolean(cell.pass));
    });
  }
  return [...groups.values()];
}

// Per driver over the rows shown: each incident kind summed over the drives that report incidents.
export function incidentTotals(rows, drivers) {
  const kinds = [];
  const totals = drivers.map(() => ({ drives: 0, counts: {} }));
  for (const row of rows)
    row.cells.forEach((cell, i) => {
      if (!cell?.incident_counts) return;
      totals[i].drives++;
      for (const [kind, value] of Object.entries(cell.incident_counts)) {
        if (!finite(value)) continue;
        if (!kinds.includes(kind)) kinds.push(kind);
        totals[i].counts[kind] = (totals[i].counts[kind] ?? 0) + value;
      }
    });
  return { kinds, drivers: totals.map((total, i) => ({ driver: drivers[i], ...total })) };
}
export const incidentLabel = (kind) => kind.replaceAll("_", " ");

// How the measured drivers agree over the rows shown (rows with at least two drivers measured).
export function consensus(rows) {
  const result = { all: 0, none: 0, split: 0, compared: 0 };
  for (const row of rows) {
    const measured = row.cells.filter(Boolean);
    if (measured.length < 2) continue;
    const passed = measured.filter((cell) => cell.pass).length;
    result.compared++;
    if (passed === measured.length) result.all++;
    else if (!passed) result.none++;
    else result.split++;
  }
  return result;
}

// Drives exactly one measured driver passed, and drives exactly one failed, per driver; rows need at
// least three measured drivers for "only" to mean something.
export function uniqueOutcomes(rows, drivers) {
  const result = drivers.map((driver) => ({ driver, onlyPass: [], onlyFail: [] }));
  for (const row of rows) {
    const measured = row.cells.map((cell, i) => (cell ? { i, pass: cell.pass } : null)).filter(Boolean);
    if (measured.length < 3) continue;
    const passes = measured.filter((entry) => entry.pass);
    if (passes.length === 1) result[passes[0].i].onlyPass.push(row.id);
    if (passes.length === measured.length - 1) result[measured.find((entry) => !entry.pass).i].onlyFail.push(row.id);
  }
  return result;
}

// Two drivers on the drives both ran: verdict counts, the drives they split on, and the mean
// difference (first minus second) of `score(cell)` and of time over the drives where both have one.
export function headToHead(rows, first, second, score = () => null) {
  const result = {
    shared: 0,
    both: 0,
    neither: 0,
    onlyFirst: [],
    onlySecond: [],
    score_delta: null,
    time_delta_s: null,
  };
  const scores = [];
  const times = [];
  for (const row of rows) {
    const a = row.cells[first];
    const b = row.cells[second];
    if (!a || !b) continue;
    result.shared++;
    if (a.pass && b.pass) result.both++;
    else if (!a.pass && !b.pass) result.neither++;
    else (a.pass ? result.onlyFirst : result.onlySecond).push(row.id);
    const [sa, sb] = [score(a), score(b)];
    if (finite(sa) && finite(sb)) scores.push(sa - sb);
    if (finite(a.time_s) && finite(b.time_s)) times.push(a.time_s - b.time_s);
  }
  const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  result.score_delta = mean(scores);
  result.time_delta_s = mean(times);
  result.scored = scores.length;
  return result;
}
export function headToHeadText(result, firstName, secondName) {
  if (!result.shared) return `${firstName} and ${secondName} share no measured drive in the rows shown.`;
  const parts = [
    `${result.shared} shared drive${result.shared === 1 ? "" : "s"}`,
    `both passed ${result.both}`,
    `only ${firstName} passed ${result.onlyFirst.length}`,
    `only ${secondName} passed ${result.onlySecond.length}`,
    `neither passed ${result.neither}`,
  ];
  const signed = (value, digits) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;
  if (result.score_delta !== null) parts.push(`mean score ${signed(result.score_delta, 1)} for ${firstName}`);
  if (result.time_delta_s !== null) parts.push(`mean time ${signed(result.time_delta_s, 1)} s for ${firstName}`);
  return `${parts.join(" · ")}.`;
}

// A compared pair as it is kept in the address ("a~b"), and read back against the drivers shown.
export const pairParam = (first, second) => (first && second && first !== second ? `${first}~${second}` : "");
export function readPair(value, drivers) {
  const [first, second, extra] = String(value ?? "").split("~");
  if (extra !== undefined || first === second || !drivers.includes(first) || !drivers.includes(second)) return null;
  return [first, second];
}

// Per driver present in both matrices: the drives whose verdict on the open track differs from the
// guarded one.
export function trackChanges(guarded, open) {
  const changes = [];
  open.drivers.forEach((driver, oi) => {
    const gi = guarded.drivers.indexOf(driver);
    if (gi < 0) return;
    const before = new Map(guarded.rows.map((row) => [row.id, row.cells[gi]]));
    const gained = [];
    const lost = [];
    let compared = 0;
    for (const row of open.rows) {
      const now = row.cells[oi];
      const was = before.get(row.id);
      if (!now || !was) continue;
      compared++;
      if (now.pass && !was.pass) gained.push(row.id);
      if (!now.pass && was.pass) lost.push(row.id);
    }
    changes.push({ driver, compared, gained, lost });
  });
  return changes;
}

// The city grid by weather and by map: routes passed of routes run per driver.
export const cityBreakdowns = (rows, drivers) => ({
  weather: groupBreakdown(rows, drivers, (row) => row.weather),
  map: groupBreakdown(rows, drivers, (row) => row.map),
});

// Whole days from an ISO date to `now`, and the words for it; null for a date that does not parse.
export function daysSince(date, now = Date.now()) {
  const then = Date.parse(date);
  if (!finite(then)) return null;
  return Math.floor((now - then) / 86_400_000);
}
export function relativeDayText(date, now = Date.now()) {
  const days = daysSince(date, now);
  if (days === null) return null;
  if (days < 0) return "dated in the future";
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  if (days < 730) return `${Math.round(days / 30.44)} months ago`;
  return `${Math.round(days / 365.25)} years ago`;
}

// The line under the page heading: the suite, its runs and drivers, their dates and the newest's age.
export function statusText(label, rows, now = Date.now()) {
  const dates = [...new Set(rows.map((row) => row.date).filter(Boolean))].sort();
  const drivers = new Set(rows.map((row) => row.driver)).size;
  const period = dates.length > 1 ? `, ${dates[0]} to ${dates.at(-1)}` : dates.length ? `, ${dates[0]}` : "";
  const age = dates.length ? relativeDayText(dates.at(-1), now) : null;
  return `${label} · ${rows.length} committed ${rows.length === 1 ? "run" : "runs"}${period} · ${drivers} driver${drivers === 1 ? "" : "s"}${age ? ` · newest run ${age}` : ""}.`;
}
