// Spoken guidance for screen readers: the route's next turn (once about 150 m out and again as it
// comes up), speed-limit changes, autopilot taking over or handing back, pausing and resuming,
// the indicators and the drive's end, each said once as it happens. The Narrator only decides
// what to say from a frame's state; ui/drive-assists.js sends the lines to the live regions.
// Display only.

import { t } from "./strings.js";

export const TURN_FAR_M = 150;
export const TURN_NEAR_M = 30;

// The words for a navigation step (the HUD's nav object: next_turn, exit, turn_street).
export function turnInstruction(nav) {
  const dir = nav?.next_turn;
  if (!dir || dir === "none") return "";
  let action;
  if (dir === "roundabout") action = nav.exit ? t("turn.roundaboutExit", { exit: nav.exit }) : t("turn.roundabout");
  else action = t(`turn.${dir}`);
  if (action === `turn.${dir}`) action = String(dir).replace(/_/g, " ");
  return nav.turn_street ? t("turn.onto", { action, street: nav.turn_street }) : action;
}

const sentence = (text) => {
  const s = String(text ?? "").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "";
};

export class Narrator {
  constructor() {
    this.reset();
  }

  reset() {
    this.turnKey = null;
    this.turnStage = 0;
    this.limit = null;
    this.autopilot = null;
    this.paused = null;
    this.signal = undefined;
    this.finished = false;
    this.arrived = false;
  }

  // The lines to say for this frame's state: { text, assertive }[].
  //   nav       the HUD's route step (next_turn, turn_in_m, turn_street, exit, arrived), or null
  //   limitMps  the posted limit, autopilot / paused booleans, signal "left" | "right" | null,
  //   finished  whether the drive has ended, speeding  whether the speeding cue fired this frame
  frame({
    nav = null,
    limitMps = null,
    autopilot = false,
    paused = false,
    signal = null,
    finished = false,
    speeding = false,
  } = {}) {
    const lines = [];
    const say = (text, assertive = false) => text && lines.push({ text: sentence(text), assertive });
    // turns: a new step resets; once inside 150 m and again inside 30 m
    const instruction = turnInstruction(nav);
    const distance = Number(nav?.turn_in_m);
    if (instruction && Number.isFinite(distance) && !nav?.arrived) {
      const key = `${nav.next_turn}|${nav.turn_street || ""}|${nav.exit ?? ""}`;
      // (a step whose distance jumps back up is the next turn of the same kind)
      if (key !== this.turnKey || distance > (this.turnDistance ?? 0) + 40) {
        this.turnKey = key;
        this.turnStage = 0;
      }
      this.turnDistance = distance;
      if (this.turnStage < 2 && distance <= TURN_NEAR_M) {
        this.turnStage = 2;
        say(t("guide.turnNow", { instruction }));
      } else if (this.turnStage < 1 && distance <= TURN_FAR_M && distance > TURN_NEAR_M) {
        this.turnStage = 1;
        say(t("guide.turn", { distance: Math.round(distance / 10) * 10, instruction }));
      }
    } else if (!instruction) {
      this.turnKey = null;
      this.turnStage = 0;
    }
    if (nav?.arrived && !this.arrived) say(t("guide.arrived"));
    this.arrived = !!nav?.arrived;
    // the posted limit (not on the first frame: K reads it)
    const limit = Number.isFinite(limitMps) && limitMps > 0 ? Math.round(limitMps * 3.6) : null;
    if (limit != null && this.limit != null && limit !== this.limit) say(t("guide.limit", { limit }));
    if (limit != null) this.limit = limit;
    if (this.autopilot != null && autopilot !== this.autopilot)
      say(t(autopilot ? "guide.autopilot.on" : "guide.autopilot.off"), true);
    this.autopilot = !!autopilot;
    if (this.paused != null && paused !== this.paused) say(t(paused ? "guide.paused" : "guide.resumed"));
    this.paused = !!paused;
    const side = signal === "left" || signal === "right" ? signal : null;
    if (this.signal !== undefined && side !== this.signal) say(t(side ? `guide.signal.${side}` : "guide.signal.off"));
    this.signal = side;
    if (speeding) say(t("guide.speeding"), true);
    if (finished && !this.finished) say(t("guide.finished"));
    this.finished = !!finished;
    return lines;
  }
}
