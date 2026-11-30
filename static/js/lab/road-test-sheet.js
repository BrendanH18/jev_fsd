// Presentation of a road test (ui/road-test.js): the examiner's sheet as text, its clean categories and
// demerit allowance, this attempt against your recorded best, and where the driver is in the
// examiner's directions. Pure functions of a sheet from lab/examiner.js `examine` and its script; the
// verdict itself is only ever the examiner's (sheet.pass), never re-derived here.

// The categories with no fail and no demerit, by label.
export const cleanCategories = (sheet) =>
  (sheet?.categories ?? []).filter((c) => !c.fails && !c.demerits).map((c) => c.label);

// The share of the demerit allowance used, from 0 to 1 (over 1 past the allowance).
export function demeritShare(sheet) {
  if (!sheet?.available || !(sheet.max_demerits > 0)) return null;
  return sheet.demerits / sheet.max_demerits;
}

// This attempt beside the best recorded one (lab/practice.js roadTestRecord().best), in words.
export function bestComparison(sheet, best) {
  if (!sheet?.available || !best) return null;
  const fails = sheet.fails.filter((f) => f.reason !== "demerits").length;
  if (sheet.pass && !best.pass) return "Your first pass of this test.";
  if (!sheet.pass && best.pass)
    return `Your best is a pass with ${best.demerits} demerit${best.demerits === 1 ? "" : "s"}.`;
  const diff = sheet.demerits - best.demerits;
  if (!sheet.pass && fails !== best.fails)
    return `${Math.abs(fails - best.fails)} ${fails < best.fails ? "fewer" : "more"} automatic failure${Math.abs(fails - best.fails) === 1 ? "" : "s"} than your best.`;
  if (diff === 0) return "Level with your best on demerits.";
  return `${Math.abs(diff)} ${diff < 0 ? "fewer" : "more"} demerit${Math.abs(diff) === 1 ? "" : "s"} than your best.`;
}

// The sheet as plain text, for a note or to send to an instructor.
export function sheetText(test, sheet, when = null) {
  if (!sheet?.available) return `${test.title} · ${test.style}\nResult unavailable.`;
  const lines = [
    `${test.title} · ${test.style}${when ? ` · ${when}` : ""}`,
    `Result: ${sheet.pass ? "Pass" : "Fail"} · ${sheet.demerits} of ${sheet.max_demerits} demerits allowed`,
  ];
  for (const c of sheet.categories) {
    if (!c.remarks.length) continue;
    lines.push(`${c.label}:`);
    for (const r of c.remarks) lines.push(`  ${r.kind === "fail" ? "FAIL" : `-${r.points}`} ${r.remark}`);
  }
  const clean = cleanCategories(sheet);
  if (clean.length) lines.push(`Clean: ${clean.join(", ")}`);
  return lines.join("\n");
}

// Which of the examiner's directions is shown, and the one after it, for the banner: "Direction 3 of
// 9" and "Then: turn left at the lights". `line` is one of `script`'s lines or null.
export function scriptProgress(script, line) {
  const index = line ? script.indexOf(line) : -1;
  if (index < 0) return null;
  return { position: index + 1, total: script.length, next: script[index + 1]?.text ?? null };
}
