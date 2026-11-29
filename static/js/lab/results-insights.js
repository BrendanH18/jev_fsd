// Read-only summaries the leaderboard (ui/results.js) draws from the published results: per-driver totals
// of the rows shown, how many drivers passed each drive, the drives most drivers failed, and pass
// percentages. Pure functions of lab/results.js's challenge matrix, checked in Node
// (scripts/test_k2_lab-arena_results.mjs). Nothing here is written back into a result.

// A fraction with its percentage: "57/62 · 92%".
export function fractionPercentText(f) {
  if (!f || !Number.isFinite(f.passed) || !Number.isFinite(f.total)) return "not run";
  if (!f.total) return `${f.passed}/${f.total}`;
  return `${f.passed}/${f.total} · ${Math.round((100 * f.passed) / f.total)}%`;
}

// How many of the drivers measured on a row passed it.
export function rowAgreement(row) {
  const measured = row.cells.filter(Boolean);
  return { measured: measured.length, passed: measured.filter((cell) => cell.pass).length };
}
export function rowAgreementText(row) {
  const { measured, passed } = rowAgreement(row);
  if (measured < 2) return null;
  return passed === measured
    ? `All ${measured} drivers passed`
    : passed === 0
      ? `No driver passed`
      : `${passed} of ${measured} drivers passed`;
}

// Per driver over the rows shown: drives measured, passed, and the mean of the scores available.
export function matrixTotals(rows, drivers, score = () => null) {
  return drivers.map((driver, i) => {
    const cells = rows.map((row) => row.cells[i]).filter(Boolean);
    const scores = cells.map(score).filter(Number.isFinite);
    return {
      driver,
      measured: cells.length,
      passed: cells.filter((cell) => cell.pass).length,
      mean_score: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
      scored: scores.length,
      // (open track: the flagged choices of the drives that report them)
      flagged: cells.some((cell) => Number.isFinite(cell.flagged_choices))
        ? cells.reduce((n, cell) => n + (Number.isFinite(cell.flagged_choices) ? cell.flagged_choices : 0), 0)
        : null,
    };
  });
}
export function matrixTotalText(total) {
  if (!total.measured) return "not run";
  return `${total.passed}/${total.measured} pass${total.mean_score == null ? "" : ` · mean score ${total.mean_score}`}${total.flagged == null ? "" : ` · ${total.flagged} flagged`}`;
}

// The drives the most measured drivers failed (at least one), then by fewest passes, then by id.
export function hardestDrives(rows, limit = 5) {
  return rows
    .map((row) => ({ id: row.id, ...rowAgreement(row) }))
    .map((r) => ({ ...r, failed: r.measured - r.passed }))
    .filter((r) => r.failed > 0)
    .sort((a, b) => b.failed - a.failed || a.passed - b.passed || a.id.localeCompare(b.id))
    .slice(0, limit);
}

// Per driver over the city rows shown: routes passed of routes run, summed across the cells it has.
export function cityTotals(rows, drivers) {
  return drivers.map((driver, i) => {
    const cells = rows.map((row) => row.cells[i]).filter(Boolean);
    return {
      driver,
      cells: cells.length,
      passed: cells.reduce((n, c) => n + (c.passed || 0), 0),
      total: cells.reduce((n, c) => n + (c.total || 0), 0),
    };
  });
}

// Your own practice beside the published drivers, from this browser's progress (lab/practice.js):
// "completed", "attempted" or "untried" for a challenge, "passed", "attempted" or "untried" for a road test.
export const YOU_LABELS = {
  completed: "✓ completed",
  passed: "✓ passed",
  attempted: "tried, not yet",
  untried: "not tried",
};

// The index in `values` of the best (highest) finite value, or -1 when there is no unique best.
export function bestIndex(values) {
  let best = -1;
  let tied = false;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    if (best < 0 || v > values[best]) {
      best = i;
      tied = false;
    } else if (v === values[best]) tied = true;
  });
  return tied ? -1 : best;
}
