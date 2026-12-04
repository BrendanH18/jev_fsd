// Your own practice set beside the published models on the leaderboard (ROADMAP Phase 8): what you
// have completed, which of those a model failed, and what to try next. Pure functions of the
// challenge matrix and a status per row ("completed", "passed", "attempted", "untried" or null, from
// lab/practice.js); checked in Node (scripts/test_k3_leaderboard-demo_stats.mjs).

// The runs published since this browser last opened the leaderboard. A run is known by its report file;
// a first visit, or a browser that keeps nothing, has none.
export const SEEN_RUNS_KEY = "jev-results-seen-v1";
export function newRuns(data, storage) {
  try {
    const store = storage ?? globalThis.localStorage;
    const seen = JSON.parse(store.getItem(SEEN_RUNS_KEY) ?? "null");
    store.setItem(SEEN_RUNS_KEY, JSON.stringify([...new Set(data.rows.map((row) => row.sources[0]))]));
    return Array.isArray(seen) ? data.rows.filter((row) => !seen.includes(row.sources[0])) : [];
  } catch {
    return [];
  }
}
export function newRunsText(rows, name) {
  if (!rows.length) return null;
  const drivers = [...new Set(rows.map((row) => name(row.driver)))];
  return `${rows.length} run${rows.length === 1 ? " is" : "s are"} new since your last visit: ${drivers.join(", ")}.`;
}

const done = (status) => status === "completed" || status === "passed";

// `status(row)` gives your status; `isModel(index)` says which driver columns are models.
export function youVersus(rows, status, isModel = () => true) {
  const result = { known: 0, done: 0, attempted: 0, untried: 0, beat: [], unbeaten: [] };
  for (const row of rows) {
    const mine = status(row);
    if (!mine) continue;
    result.known++;
    if (done(mine)) result.done++;
    else if (mine === "attempted") result.attempted++;
    else result.untried++;
    const failedBy = row.cells.filter((cell, i) => cell && !cell.pass && isModel(i)).length;
    if (!failedBy) continue;
    (done(mine) ? result.beat : result.unbeaten).push(row.id);
  }
  return result;
}

export function youVersusText(result) {
  if (!result.known) return null;
  const parts = [`You have completed ${result.done} of ${result.known} on this browser`];
  if (result.attempted) parts.push(`${result.attempted} tried and not yet completed`);
  const failed = result.beat.length + result.unbeaten.length;
  if (failed) parts.push(`of the ${failed} a published model failed, you have completed ${result.beat.length}`);
  return `${parts.join(" · ")}.`;
}

// Whether you completed a drive that a model failed: the "beat a model" filter.
export function beatModel(row, status, isModel = () => true) {
  return done(status(row)) && row.cells.some((cell, i) => cell && !cell.pass && isModel(i));
}

// The drive to try next: one you have not completed that the most drivers failed, an untried one
// before an attempted one, then in table order. Null when everything is done.
export function nextToTry(rows, status) {
  let best = null;
  for (const row of rows) {
    const mine = status(row);
    if (!mine || done(mine)) continue;
    const failed = row.cells.filter((cell) => cell && !cell.pass).length;
    const entry = { id: row.id, failed, measured: row.cells.filter(Boolean).length, untried: mine === "untried" };
    if (!best || entry.failed > best.failed || (entry.failed === best.failed && entry.untried && !best.untried))
      best = entry;
  }
  return best;
}
