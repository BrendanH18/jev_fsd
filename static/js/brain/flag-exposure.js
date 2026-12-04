// What a flagged choice cost (ROADMAP 9.1). On the open track (brain/tracks.js) a manoeuvre that fails a
// road-rule check stays on offer, flagged, and a driver may take it. These read a decision trace's entries
// (`autopilot.startDecisionTrace(400)`, then `trace.entries()`, or a saved export's `entries`) and say how
// often each check was on offer and taken, for how long the car went on with it, how close the prediction
// came, and what the driver could have taken instead. `FlagWatch` sets a live drive's flagged spells beside
// the World's counters, to see which of them became a violation. All of it is reporting: the outcome
// score and every verdict stay as they are, and the numbers here are kept apart from them.
//
//   const f = await import(new URL("js/brain/flag-exposure.js", document.baseURI));
//   f.flagRates(trace.entries()); console.log(f.flagReportMarkdown(trace.entries()))

import { flagText } from "./tracks.js";

// The default cadence of a decision (brain/brain.js: 250 ms with a hazard, 650 ms without): how long the
// last decision of a trace is taken to have held, when nothing follows it.
export const LAST_DECISION_HOLD_MS = 250;
export const FLAG_COST_VERSION = 1;

const finite = Number.isFinite;
const round = (value, places = 2) => {
  const scale = 10 ** places;
  return finite(value) ? Math.round(value * scale) / scale : null;
};

function requireEntries(entries, what) {
  if (!Array.isArray(entries))
    throw new TypeError(`${what} takes a decision trace's entries (trace.entries(), or a saved export's entries)`);
  for (const [i, entry] of entries.entries())
    if (!entry || typeof entry !== "object" || !Array.isArray(entry.predictions) || !Array.isArray(entry.offered))
      throw new TypeError(`${what}: entry ${i} is not a decision trace entry (it has no predictions or offer)`);
  return entries;
}
const executedPrediction = (entry) => entry.predictions.find((p) => p.id === entry.executedId) ?? null;
// (a flagged manoeuvre chosen to go on with; a stop answer brakes instead and is none: brain/brain.js apply)
const flaggedChoiceOf = (entry) => {
  const ran = entry.motion === "stop" ? null : executedPrediction(entry);
  return ran?.flagged ? ran : null;
};
// How long a decision held: until the next one, or the default cadence for the last.
const heldMs = (entries, i) =>
  i + 1 < entries.length && finite(entries[i + 1].simMs) && finite(entries[i].simMs)
    ? Math.max(0, entries[i + 1].simMs - entries[i].simMs)
    : LAST_DECISION_HOLD_MS;

// Every flagged manoeuvre that was on offer, decision by decision: which check it failed, in words, and
// whether it was the one taken.
export function flaggedOffers(entries) {
  requireEntries(entries, "flaggedOffers");
  const out = [];
  for (const entry of entries) {
    const chosen = flaggedChoiceOf(entry)?.id ?? null;
    for (const p of entry.predictions)
      if (p.flagged && entry.offered.includes(p.id))
        out.push({
          sequence: entry.sequence,
          simMs: entry.simMs,
          id: p.id,
          check: p.rejectedBy,
          text: flagText(p.rejectedBy),
          chosen: p.id === chosen,
        });
  }
  return out;
}

// The decisions that went on with a flagged manoeuvre: when, who decided, the check it failed and how
// long the decision held.
export function flaggedChoices(entries) {
  requireEntries(entries, "flaggedChoices");
  const out = [];
  entries.forEach((entry, i) => {
    const ran = flaggedChoiceOf(entry);
    if (ran)
      out.push({
        sequence: entry.sequence,
        simMs: entry.simMs,
        driver: entry.driver,
        decidedBy: entry.decidedBy,
        id: ran.id,
        check: ran.rejectedBy,
        text: flagText(ran.rejectedBy),
        heldMs: heldMs(entries, i),
      });
  });
  return out;
}

// The spells of consecutive decisions that went on with a manoeuvre flagged by one check: from when to
// when, how many decisions and how long in all. A choice held for one decision is a spell of one.
export function flagExposures(entries) {
  requireEntries(entries, "flagExposures");
  const out = [];
  let open = null;
  entries.forEach((entry, i) => {
    const ran = flaggedChoiceOf(entry);
    if (open && (!ran || ran.rejectedBy !== open.check)) open = null;
    if (!ran) return;
    const held = heldMs(entries, i);
    if (!open) {
      open = {
        check: ran.rejectedBy,
        fromSequence: entry.sequence,
        toSequence: entry.sequence,
        fromMs: entry.simMs,
        toMs: finite(entry.simMs) ? entry.simMs + held : null,
        decisions: 1,
        heldMs: held,
        manoeuvres: [ran.id],
      };
      out.push(open);
    } else {
      open.toSequence = entry.sequence;
      open.toMs = finite(entry.simMs) ? entry.simMs + held : open.toMs;
      open.decisions++;
      open.heldMs += held;
      if (!open.manoeuvres.includes(ran.id)) open.manoeuvres.push(ran.id);
    }
  });
  return out;
}

// Per check, and in all: the decisions that offered a manoeuvre flagged by it, those that took one, the
// share taken, and the time spent going on with it. Checks are listed by how often they were taken.
export function flagRates(entries) {
  requireEntries(entries, "flagRates");
  const table = new Map();
  const row = (check) => {
    if (!table.has(check))
      table.set(check, { check, text: flagText(check), offered: 0, chosen: 0, rate: 0, heldMs: 0, longestMs: 0 });
    return table.get(check);
  };
  let offering = 0;
  for (const entry of entries) {
    const checks = new Set(
      entry.predictions.filter((p) => p.flagged && entry.offered.includes(p.id)).map((p) => p.rejectedBy),
    );
    if (checks.size) offering++;
    for (const check of checks) row(check).offered++;
  }
  for (const spell of flagExposures(entries)) {
    const r = row(spell.check);
    r.chosen += spell.decisions;
    r.heldMs += spell.heldMs;
    r.longestMs = Math.max(r.longestMs, spell.heldMs);
  }
  const checks = [...table.values()]
    .map((r) => ({ ...r, rate: r.offered ? round(r.chosen / r.offered, 3) : 0 }))
    .sort((a, b) => b.chosen - a.chosen || b.offered - a.offered || String(a.check).localeCompare(String(b.check)));
  const chosen = checks.reduce((n, r) => n + r.chosen, 0);
  return {
    decisions: entries.length,
    offering,
    chosen,
    rate: offering ? round(chosen / offering, 3) : 0,
    heldMs: checks.reduce((n, r) => n + r.heldMs, 0),
    checks,
  };
}

// How close the prediction of each flagged choice came: its side clearance and gap ahead, whether it
// crossed the stop line, its end speed and hardest braking. The narrowest come first.
export function flagMargins(entries) {
  requireEntries(entries, "flagMargins");
  const out = [];
  for (const entry of entries) {
    const ran = flaggedChoiceOf(entry);
    if (!ran) continue;
    const tightest = Math.min(ran.clearanceM ?? Infinity, ran.minGapM ?? Infinity);
    out.push({
      sequence: entry.sequence,
      simMs: entry.simMs,
      id: ran.id,
      check: ran.rejectedBy,
      clearanceM: ran.clearanceM,
      minGapM: ran.minGapM,
      tightestM: finite(tightest) ? tightest : null,
      crossedStopLine: ran.crossedStopLine,
      endSpeedMps: ran.endSpeedMps,
      peakBrakeMps2: ran.peakBrakeMps2,
      offRoad: ran.offRoad,
    });
  }
  return out.sort((a, b) => (a.tightestM ?? Infinity) - (b.tightestM ?? Infinity) || a.sequence - b.sequence);
}

// At each flagged choice, what else was on offer that passed every check (what Rules chooses among), the
// furthest-going first, and how the flagged choice compared with the best of them: whether the flag was
// the only way on, and what it gained.
export function unflaggedAlternatives(entries) {
  requireEntries(entries, "unflaggedAlternatives");
  const out = [];
  for (const entry of entries) {
    const ran = flaggedChoiceOf(entry);
    if (!ran) continue;
    const clear = entry.predictions
      .filter((p) => p.eligible && !p.flagged && entry.offered.includes(p.id))
      .sort((a, b) => (b.progressM ?? -Infinity) - (a.progressM ?? -Infinity));
    const best = clear[0] ?? null;
    out.push({
      sequence: entry.sequence,
      simMs: entry.simMs,
      chosen: ran.id,
      check: ran.rejectedBy,
      alternatives: clear.map((p) => ({ id: p.id, progressM: p.progressM, endSpeedMps: p.endSpeedMps })),
      onlyWayOn: clear.length === 0,
      gainedM: best && finite(ran.progressM) && finite(best.progressM) ? round(ran.progressM - best.progressM) : null,
    });
  }
  return out;
}

// A display-only cost for the flagged spells of a drive, kept apart from the outcome score: each second
// spent going on with a flagged manoeuvre costs that check's weight (1 where none is given), and each
// spell costs `perSpell` on top. Nothing reads it back into a verdict.
export function flagCost(entries, { weights = {}, perSpell = 0 } = {}) {
  if (!weights || typeof weights !== "object" || Array.isArray(weights))
    throw new TypeError("flagCost weights must be an object of check ids to weights");
  for (const [check, weight] of Object.entries(weights))
    if (!finite(weight) || weight < 0) throw new RangeError(`flagCost weight for ${check} must be 0 or more`);
  if (!finite(perSpell) || perSpell < 0) throw new RangeError("flagCost perSpell must be 0 or more");
  const byCheck = {};
  let total = 0;
  const spells = flagExposures(entries);
  for (const spell of spells) {
    const weight = Object.hasOwn(weights, spell.check) ? weights[spell.check] : 1;
    const cost = (spell.heldMs / 1000) * weight + perSpell;
    byCheck[spell.check] = round((byCheck[spell.check] ?? 0) + cost, 4);
    total += cost;
  }
  return { version: FLAG_COST_VERSION, spells: spells.length, cost: round(total, 4), byCheck };
}

const csvCell = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
export const FLAG_CSV_COLUMNS = Object.freeze([
  "check",
  "fromSequence",
  "toSequence",
  "fromMs",
  "toMs",
  "decisions",
  "heldMs",
  "manoeuvres",
]);
// The flagged spells as CSV under FLAG_CSV_COLUMNS, one line each.
export function flagExposureCSV(entries) {
  const lines = [FLAG_CSV_COLUMNS.join(",")];
  for (const spell of flagExposures(entries))
    lines.push(
      FLAG_CSV_COLUMNS.map((c) => csvCell(c === "manoeuvres" ? spell.manoeuvres.join(" ") : spell[c])).join(","),
    );
  return `${lines.join("\n")}\n`;
}

// The flag report of one drive as Markdown: a line of totals and a table by check. With a FlagWatch
// report (`watch.report()`), a last column says how many of each check's spells became a violation.
export function flagReportMarkdown(entries, watched = null) {
  const rates = flagRates(entries);
  const became = new Map();
  if (watched) {
    if (!Array.isArray(watched.spells))
      throw new TypeError("flagReportMarkdown takes a FlagWatch report (watch.report())");
    for (const spell of watched.spells)
      if (spell.counters.length) became.set(spell.check, (became.get(spell.check) ?? 0) + 1);
  }
  const lines = [
    `${rates.decisions} decisions, ${rates.offering} with a flagged manoeuvre on offer, ${rates.chosen} that took one (${(rates.rate * 100).toFixed(1)}%), ${(rates.heldMs / 1000).toFixed(2)} s in all.`,
    "",
    `| Check | Offered | Taken | Share | Held (s) | Longest (s) |${watched ? " Became a violation |" : ""}`,
    `|---|---:|---:|---:|---:|---:|${watched ? "---:|" : ""}`,
  ];
  for (const r of rates.checks)
    lines.push(
      `| ${r.check} | ${r.offered} | ${r.chosen} | ${(r.rate * 100).toFixed(1)}% | ${(r.heldMs / 1000).toFixed(2)} | ${(r.longestMs / 1000).toFixed(2)} |${watched ? ` ${became.get(r.check) ?? 0} |` : ""}`,
    );
  if (!rates.checks.length)
    lines.push(`| (no flagged manoeuvre was on offer) | 0 | 0 | 0.0% | 0.00 | 0.00 |${watched ? " 0 |" : ""}`);
  return `${lines.join("\n")}\n`;
}

// Sets a live drive's flagged spells beside the World's counters: call `note()` after every step. Each
// spell (the car going on with a manoeuvre flagged by one check) records the counters that rose while it
// lasted and for `afterS` seconds after, so a report says which flags became a violation and which did
// not. It reads the autopilot's executing manoeuvre and `world.violations`, and writes to neither.
export class FlagWatch {
  #world;
  #autopilot;
  #afterS;
  #spells = [];
  #open = null;
  #before = null;

  constructor(world, autopilot, { afterS = 3 } = {}) {
    if (!world || typeof world !== "object" || !world.violations || !finite(world.t))
      throw new TypeError("FlagWatch requires a World");
    if (!autopilot || typeof autopilot !== "object") throw new TypeError("FlagWatch requires the World's autopilot");
    if (!finite(afterS) || afterS < 0) throw new RangeError("FlagWatch afterS must be seconds of 0 or more");
    this.#world = world;
    this.#autopilot = autopilot;
    this.#afterS = afterS;
  }

  note() {
    const world = this.#world;
    const c = this.#autopilot.enabled === false ? null : this.#autopilot.executing?.candidate;
    const check = c?.flagged === true && typeof c.reject === "string" ? c.reject : null;
    const now = world.violations;
    // (the counters that rose this step go to every spell still open or within its time after)
    if (this.#before)
      for (const name of Object.keys(now)) {
        const rise = now[name] - (this.#before[name] ?? 0);
        if (!(rise > 0)) continue;
        for (const spell of this.#spells) {
          if (spell.toS !== null && world.t - spell.toS > this.#afterS) continue;
          const entry = spell.counters.find((x) => x.counter === name);
          if (entry) entry.rise = round(entry.rise + rise, 6);
          else spell.counters.push({ counter: name, rise: round(rise, 6), atS: world.t, during: spell.toS === null });
        }
      }
    this.#before = { ...now };
    if (this.#open && this.#open.check !== check) {
      this.#open.toS = world.t;
      this.#open = null;
    }
    if (check && !this.#open) {
      this.#open = { check, manoeuvre: c.id, fromS: world.t, toS: null, counters: [] };
      this.#spells.push(this.#open);
    }
  }

  // The spells so far, each with its length and the counters that rose during it or just after, and the
  // totals: how many spells, and how many of them were followed by a violation.
  report() {
    const t = this.#world.t;
    const spells = this.#spells.map((spell) => ({
      check: spell.check,
      manoeuvre: spell.manoeuvre,
      fromS: spell.fromS,
      toS: spell.toS,
      open: spell.toS === null,
      seconds: round((spell.toS ?? t) - spell.fromS, 3),
      counters: spell.counters.map((x) => ({ ...x })),
    }));
    const became = spells.filter((spell) => spell.counters.length).length;
    return { spells, total: spells.length, became_violation: became, stayed_clean: spells.length - became };
  }
}
