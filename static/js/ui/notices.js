// HUD notices beyond the single toast: a short queue for notices that arrive while a more important one
// shows, the repeat counter, and the log the insights drawer lists so a missed notice can be read later.
// Pure code, checked under Node (scripts/test_k2_hud-ui_notices.mjs); ui/hud.js owns the DOM.

export const QUEUE_MAX = 3;
export const STALE_MS = 6000;
export const LOG_MAX = 30;
// "all" shows every notice; "important" shows only alerts, safety notices and stops (the rest still
// reach the log).
export const NOTICE_LEVELS = Object.freeze(["all", "important"]);

export function noticeShown(kind, level = "all") {
  return level !== "important" || kind === "alert" || kind === "safety" || kind === "stop";
}

// Adds a notice to the waiting queue: a repeat of a waiting notice moves it to the back with the newer
// time, and the oldest waiting notice gives way when the queue is full.
export function enqueue(queue, item, max = QUEUE_MAX) {
  const next = queue.filter((waiting) => waiting.text !== item.text);
  next.push(item);
  while (next.length > Math.max(1, max)) next.shift();
  return next;
}

// The waiting notice to show next, highest priority first and newest within a priority, skipping
// those older than `staleMs`; returns [notice or null, the rest of the queue].
export function takeNext(queue, now, staleMs = STALE_MS) {
  const fresh = queue.filter((item) => now - item.at <= staleMs);
  if (!fresh.length) return [null, []];
  let best = fresh[0];
  for (const item of fresh)
    if (item.priority > best.priority || (item.priority === best.priority && item.at > best.at)) best = item;
  return [best, fresh.filter((item) => item !== best)];
}

// The log rows to list: every entry, or with `alertsOnly` just the alerts (collisions and rules broken).
export function logRows(entries, alertsOnly = false) {
  if (!Array.isArray(entries)) return [];
  return alertsOnly ? entries.filter((entry) => entry.kind === "alert") : entries;
}

// m:ss, or h:mm:ss past an hour, for the log's drive-time stamps.
export function formatStamp(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "–";
  const s = Math.floor(seconds);
  const hh = Math.floor(s / 3600),
    mm = Math.floor((s % 3600) / 60),
    ss = String(s % 60).padStart(2, "0");
  return hh ? `${hh}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

// The last LOG_MAX notices, newest first. A notice repeated within `mergeS` seconds of the newest entry
// with the same text counts on that entry instead of adding a row. Alerts logged since the log was last
// looked at count as unseen.
export class NoticeLog {
  constructor({ max = LOG_MAX, mergeS = 5 } = {}) {
    this.max = max;
    this.mergeS = mergeS;
    this.entries = [];
    this.unseen = 0;
    this.version = 0;
  }

  add(text, kind = "", t = 0) {
    const message = String(text ?? "").trim();
    if (!message) return null;
    const newest = this.entries[0];
    let entry;
    if (newest && newest.text === message && newest.kind === kind && t - newest.t <= this.mergeS) {
      newest.count++;
      newest.t = t;
      entry = newest;
    } else {
      entry = { text: message, kind, t, count: 1 };
      this.entries.unshift(entry);
      if (this.entries.length > this.max) this.entries.length = this.max;
    }
    if (kind === "alert") this.unseen++;
    this.version++;
    return entry;
  }

  markSeen() {
    if (!this.unseen) return false;
    this.unseen = 0;
    this.version++;
    return true;
  }

  clear() {
    if (!this.entries.length && !this.unseen) return false;
    this.entries = [];
    this.unseen = 0;
    this.version++;
    return true;
  }
}
