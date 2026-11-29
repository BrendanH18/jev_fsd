// "Test controls" in Settings > Controls: live meters for steering, accelerator and brake as the
// car would receive them, one row per device (keyboard, gamepad, wheel, touch, tilt) and, for a
// stick or wheel, the raw axis next to the value after its dead zone, so a driver can check a new
// pad, tune the dead zone or set up a wheel before driving. It reads Input.describe() while open.
// Display only.

import { h } from "../common.js";
import { t } from "./strings.js";

const percent = (v) => Math.round((Number.isFinite(v) ? v : 0) * 100);

// The spoken value of a steering amount (-1 to 1) and a pedal (0 to 1).
export function steerText(v) {
  const p = percent(v);
  return p === 0 ? "centred" : `${Math.abs(p)}% ${p < 0 ? "left" : "right"}`;
}
export const pedalText = (v) => `${percent(v)}%`;

// The rows to show for a description: every device that has driven or is connected, keyboard first.
export function monitorRows(description) {
  if (!description) return [];
  const rows = [{ kind: "keyboard", state: description.keyboard, raw: null }];
  for (const source of description.sources || []) rows.push(source);
  return rows;
}

function meter(label, min) {
  const fill = h("span", { class: "monitor-fill" });
  const el = h(
    "span",
    {
      class: `monitor-meter${min < 0 ? " centred" : ""}`,
      role: "meter",
      "aria-label": label,
      "aria-valuemin": String(min * 100),
      "aria-valuemax": "100",
      "aria-valuenow": "0",
    },
    fill,
  );
  return {
    el,
    set(v, text) {
      const p = percent(v);
      if (el.getAttribute("aria-valuenow") === String(p)) return;
      el.setAttribute("aria-valuenow", String(p));
      el.setAttribute("aria-valuetext", text);
      el.style.setProperty("--value", String(Math.max(min, Math.min(1, v || 0))));
    },
  };
}

export class InputMonitor {
  constructor({ describe }) {
    this.describe = describe;
    this.device = h("p", { class: "muted monitor-device" }, `Last used: ${t("device.none")}`);
    this.meters = {
      steer: meter("Steering", -1),
      throttle: meter("Accelerator", 0),
      brake: meter("Brake", 0),
    };
    this.devices = h("div", { class: "monitor-devices" });
    this.rows = new Map();
    this.el = h(
      "details",
      { class: "controls-settings input-monitor wide" },
      h("summary", {}, "Test controls"),
      h(
        "p",
        { class: "muted" },
        "Press a key, move a stick or wheel, or touch the pedals: the bars show what the car receives.",
      ),
      h(
        "div",
        { class: "monitor-grid" },
        h("span", { class: "label" }, "steering"),
        this.meters.steer.el,
        h("span", { class: "label" }, "accelerator"),
        this.meters.throttle.el,
        h("span", { class: "label" }, "brake"),
        this.meters.brake.el,
      ),
      this.device,
      this.devices,
    );
  }

  get open() {
    return this.el.open && this.el.getClientRects?.().length !== 0;
  }

  // Once a frame while open.
  update(force = false) {
    if (!force && !this.open) return false;
    const d = this.describe();
    if (!d) return false;
    this.meters.steer.set(d.combined.steer, steerText(d.combined.steer));
    this.meters.throttle.set(d.combined.throttle, pedalText(d.combined.throttle));
    this.meters.brake.set(d.combined.brake, pedalText(d.combined.brake));
    const last = `Last used: ${d.lastDevice ? t(`device.${d.lastDevice}`) : t("device.none")}${d.latched ? " · accelerator held" : ""}`;
    if (this.device.textContent !== last) this.device.textContent = last;
    const rows = monitorRows(d);
    const seen = new Set();
    rows.forEach((row, i) => {
      const key = `${row.kind}:${i}`;
      seen.add(key);
      let line = this.rows.get(key);
      if (!line) {
        line = h("p", { class: "monitor-row" });
        this.rows.set(key, line);
        this.devices.append(line);
      }
      const s = row.state;
      const parts = [
        `${t(`device.${row.kind}`) === `device.${row.kind}` ? row.kind : t(`device.${row.kind}`)}: steer ${steerText(s.steer)}`,
        `go ${pedalText(s.throttle)}`,
        `brake ${pedalText(s.brake)}`,
      ];
      if (s.hardBrake) parts.push("hard brake");
      if (row.raw?.axes?.length)
        parts.push(
          `raw ${row.raw.axes
            .slice(0, 2)
            .map((v) => (Number.isFinite(v) ? v.toFixed(2) : "–"))
            .join(" ")}`,
        );
      if (Number.isFinite(row.raw?.tilt)) parts.push(`tilt ${Math.round(row.raw.tilt)}°`);
      const text = parts.join(" · ");
      if (line.textContent !== text) line.textContent = text;
    });
    for (const [key, line] of this.rows)
      if (!seen.has(key)) {
        line.remove();
        this.rows.delete(key);
      }
    return true;
  }
}
