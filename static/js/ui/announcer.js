// Screen-reader announcements: two visually hidden live regions, polite for status the driver asks
// for and assertive for incidents that need attention now. Repeating the same text re-announces it
// (the region is cleared first), but not within `repeatMs`, so a burst of events reads once.

import { h } from "../common.js";

export class Announcer {
  constructor({ root = document.body, repeatMs = 1500, now = () => Date.now() } = {}) {
    this.repeatMs = repeatMs;
    this.now = now;
    this.last = new Map();
    this.polite = h("div", { class: "sr-only", role: "status", "aria-live": "polite", "aria-atomic": "true" });
    this.assertive = h("div", { class: "sr-only", role: "alert", "aria-live": "assertive", "aria-atomic": "true" });
    root.append(this.polite, this.assertive);
  }

  // Read `text` out. Returns whether it was queued (false for an immediate repeat or empty text).
  // `force` reads it even so (an answer to a key the driver pressed).
  say(text, { assertive = false, force = false } = {}) {
    const message = String(text ?? "").trim();
    if (!message) return false;
    const t = this.now();
    if (!force && t - (this.last.get(message) ?? -Infinity) < this.repeatMs) return false;
    this.last.set(message, t);
    if (this.last.size > 32) this.last.delete(this.last.keys().next().value);
    const region = assertive ? this.assertive : this.polite;
    region.textContent = "";
    // (a separate task, so assistive technology sees the region change even for the same text)
    setTimeout(() => {
      region.textContent = message;
    }, 30);
    return true;
  }
}

const clean = (text) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();

// The spoken driving status for the status key (K): speed against the limit, who is driving, the
// route guidance and the conditions, in that order, leaving out what is unknown.
export function statusReadout({
  speedMps,
  limitMps,
  driver = "",
  paused = false,
  navDistance = "",
  navText = "",
  conditions = "",
} = {}) {
  const parts = [];
  const speed = Number.isFinite(speedMps) ? Math.round(Math.abs(speedMps) * 3.6) : null;
  const limit = Number.isFinite(limitMps) && limitMps > 0 ? Math.round(limitMps * 3.6) : null;
  if (speed != null) {
    let line = `${speed} kilometres per hour`;
    if (Number.isFinite(speedMps) && speedMps < -0.3) line += " in reverse";
    if (limit != null) line += `, limit ${limit}${speed > limit ? ", over the limit" : ""}`;
    parts.push(line);
  }
  if (paused) parts.push("Paused");
  if (clean(driver)) parts.push(clean(driver).toLowerCase() === "manual" ? "Manual driving" : clean(driver));
  const nav = [clean(navDistance), clean(navText)].filter(Boolean).join(", ");
  if (nav) parts.push(nav);
  if (clean(conditions)) parts.push(clean(conditions).replace(/ · /g, ", "));
  return parts.length ? `${parts.join(". ")}.` : "No driving status yet.";
}
