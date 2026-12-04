// More for the HUD's notices: how long they stay (a timing choice for drivers who need longer),
// sentence-case text for screen readers, a count of what is waiting, and the log's summary, filter
// and text file. Pure code, checked under Node (scripts/test_k3_hud-input-a11y_notices.mjs);
// ui/hud.js and ui/hud-extras.js use it.

import { formatStamp } from "./notices.js";

// Settings > Controls > notice time. "hold" keeps a notice until it is dismissed or replaced.
export const NOTICE_TIMES = Object.freeze(["standard", "longer", "hold"]);
// (long enough that a setTimeout for it never fires in a drive, short enough for every browser)
export const HOLD_FOREVER_MS = 2 ** 30;

// How long a notice whose usual time is `ms` stays under the chosen notice time.
export function holdFor(ms, time = "standard") {
  const base = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (time === "hold") return HOLD_FOREVER_MS;
  return time === "longer" ? base * 2.5 : base;
}

// A notice written in capitals ("RAN A RED LIGHT"): at least four letters and none lower case.
export function isShouting(text) {
  const letters = String(text ?? "").match(/\p{L}/gu) ?? [];
  return letters.length >= 4 && letters.every((ch) => ch === ch.toUpperCase());
}

const KEEP = new Set(["KM/H", "MPH", "HUD", "LLM", "JEV", "AI"]);
// The same notice in sentence case, which a screen reader says as words rather than letter by
// letter; units and short names keep their capitals, and text that is not in capitals is unchanged.
export function sentenceCase(text) {
  const message = String(text ?? "");
  if (!isShouting(message)) return message;
  const lowered = message
    .split(/(\s+)/)
    .map((word) => (KEEP.has(word.replace(/[^\p{L}/]/gu, "")) ? word : word.toLowerCase()))
    .join("");
  return lowered.replace(/(^|[.:·!?]\s+)(\p{L})/gu, (_, lead, ch) => lead + ch.toUpperCase());
}

// "+2" when notices wait behind the one shown, else "".
export const waitingLabel = (count) => (Number.isInteger(count) && count > 0 ? `+${Math.min(9, count)}` : "");

// "12 notices · 3 alerts · 2 safety" for the log's heading; repeats count.
export function logSummary(entries) {
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) return "";
  const total = (kind) =>
    list.reduce((sum, entry) => sum + (kind === null || entry.kind === kind ? Math.max(1, entry.count || 1) : 0), 0);
  const all = total(null),
    alerts = total("alert"),
    safety = total("safety");
  return [
    `${all} notice${all === 1 ? "" : "s"}`,
    alerts ? `${alerts} alert${alerts === 1 ? "" : "s"}` : "",
    safety ? `${safety} safety` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// The log rows whose text holds every typed word, in any order and any case.
export function filterLog(entries, query) {
  const list = Array.isArray(entries) ? entries : [];
  const words = String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return list;
  return list.filter((entry) => {
    const text = String(entry.text ?? "").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// The log as a text file: a heading, then one line a notice, oldest first, stamped in drive time.
export function logText(entries, heading = "Notices") {
  const rows = (Array.isArray(entries) ? entries : [])
    .toReversed()
    .map(
      (entry) =>
        `${formatStamp(entry.t)}\t${entry.kind || "info"}\t${sentenceCase(entry.text)}${entry.count > 1 ? ` ×${entry.count}` : ""}`,
    );
  return `${[heading, ...rows].join("\n")}\n`;
}

// A file name for the saved log: "notices-kitsilano-20261203-1530.txt".
export function logFilename(place, date = new Date()) {
  const slug =
    String(place ?? "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "drive";
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `notices-${slug}-${stamp}.txt`;
}
