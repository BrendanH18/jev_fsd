// What the challenge debrief says beyond its verdict (ui/debrief.js draws it). Pure functions of a
// saved drive report, its challenge and the saved practice record; the verdict itself is only ever
// `challengeFailures` (lab/practice.js), never re-derived here.
import { challengeConfig } from "./challenge-config.js";
import { failureIncidentType, failureRemark } from "./examiner.js";
import { challengeFailures, practiceEligible } from "./practice.js";

const finite = (value) => Number.isFinite(value) && value >= 0;
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

// A sentence for each reason bench/metrics.js `failures()` gives. A registered feature's reason takes
// the examiner's remark for it (sim/features, through lab/examiner.js), so no feature is named here.
const EXPLANATION = {
  timeout: "The drive ended before the car reached the destination.",
  stuck: "The car stopped making progress and the drive ended short of the destination.",
  collision: "The car hit a vehicle, a person or an object.",
  "red light": "The car entered a junction while its signal was red.",
  "stop sign": "The car passed a stop line without coming to a complete stop.",
  "failed to yield": "The car went when another road user had the right of way.",
  "off road": "The car left the road surface for a second or more.",
  "not parked": "The car did not finish parked within 30 cm of the kerb at the destination.",
  "simulation error": "The simulator stopped, so this drive has no complete result.",
};
export function failureExplanation(reason) {
  if (Object.hasOwn(EXPLANATION, reason)) return EXPLANATION[reason];
  const remark = failureRemark(reason) ?? capital(String(reason));
  return /[.!?]$/.test(remark) ? remark : `${remark}.`;
}

// What to try on the next attempt, for the reasons the core audit gives; null for the others.
const ADVICE = {
  timeout: "Keep moving when the way is clear: waiting for a gap that is already there uses up the drive.",
  stuck: "If the lane ahead is blocked, look for the gap or the other lane early and ease round.",
  collision: "Slow sooner and leave room: aim to be able to stop in the distance you can see is clear.",
  "red light": "Lift off when a light has been green for a while, and stop behind the line on amber if you can.",
  "stop sign": "Brake early, stop fully behind the line, then look both ways before moving off.",
  "failed to yield": "Before you go, check who was there first and who is crossing; wait until they are clear.",
  "off road": "Slow before the bend or turn and keep the car inside the lane lines.",
  "not parked": "Pull forward, reverse in slowly and straighten up; finish within 30 cm of the kerb.",
};
export const failureAdvice = (reason) => (Object.hasOwn(ADVICE, reason) ? ADVICE[reason] : null);

// Each failure with the first recorded event that marks its moment (null where the report has none).
export function failureMoments(report, reasons) {
  const incidents = Array.isArray(report?.incidents) ? report.incidents : [];
  return (reasons ?? []).map((reason) => {
    const type = failureIncidentType(reason);
    const incident = type ? (incidents.find((i) => i?.type === type && finite(i.at_s)) ?? null) : null;
    return { reason, incident };
  });
}
export const momentText = (incident) =>
  incident
    ? `First at ${clock(incident.at_s)}${finite(incident.at_m) ? `, ${Math.round(incident.at_m)} m in` : ""}`
    : null;

// How far along the route a drive that did not arrive got, as a whole percentage; null when it arrived
// or the report does not say.
export function routeShare(report) {
  if (!report || report.status === "arrived" || !finite(report.progress) || report.progress > 1) return null;
  return Math.round(report.progress * 100);
}
export function routeShareText(report) {
  const share = routeShare(report);
  return share === null ? null : `The drive ended ${share}% of the way along the route.`;
}

// What a clean arrival still leaves to tidy up, from the report's own counters; empty when nothing.
export function cleanCaveats(report) {
  const out = [];
  if (!report) return out;
  if (Number.isSafeInteger(report.hard_brakes) && report.hard_brakes > 0)
    out.push(plural(report.hard_brakes, "harsh brake"));
  if (finite(report.speeding_s) && report.speeding_s >= 1)
    out.push(`${report.speeding_s.toFixed(1)} s over the speed limit`);
  if (finite(report.close_following_s) && report.close_following_s >= 2)
    out.push(`${report.close_following_s.toFixed(1)} s following closely`);
  if (finite(report.min_gap_m) && report.min_gap_m < 1) out.push(`a closest gap of ${report.min_gap_m.toFixed(1)} m`);
  return out;
}
export function cleanCaveatText(report) {
  const caveats = cleanCaveats(report);
  return caveats.length ? `Clean, with room to tidy up: ${caveats.join(", ")}.` : null;
}

// The authored settings a report's setup differs in (`challengeConfig` keys), in authored order.
const KEY_NAMES = {
  version: "challenge version",
  challenge: "challenge",
  map: "map",
  seed: "seed",
  weather: "weather",
  time: "time of day",
  traffic: "traffic",
  car: "car",
  clock: "decision clock",
};
export function changedSettings(challenge, report) {
  return Object.entries(challengeConfig(challenge))
    .filter(([key, value]) => report?.config?.[key] !== value)
    .map(([key]) => KEY_NAMES[key] ?? key);
}

// Why a drive does not count as manual practice, in the order `practiceEligible` checks; empty when
// it counts. It never decides eligibility: it only words what `practiceEligible` refused.
export function ineligibleReasons(challenge, report) {
  if (!report || practiceEligible(challenge, report)) return [];
  const out = [];
  if (report.driver !== "manual")
    out.push(report.driver === "mixed" ? "you and an AI driver shared it" : `${report.driver || "an AI"} drove it`);
  if (report.branched !== false) out.push("it continues from a replay takeover");
  const changed = changedSettings(challenge, report);
  if (changed.length) out.push(`the setup differs from the authored one (${changed.join(", ")})`);
  else if (report.modified !== false) out.push("the setup was modified");
  if (!["arrived", "finished"].includes(report.status)) out.push(`the drive did not finish (${report.status})`);
  if (Number.isSafeInteger(report.resets) && report.resets > 0) out.push("the car was returned to its lane");
  if (!out.length) out.push("the saved report is incomplete");
  return out;
}
export function ineligibleText(challenge, report) {
  const reasons = ineligibleReasons(challenge, report);
  return reasons.length ? `Not counted as your practice: ${reasons.join("; ")}.` : null;
}

// Where this attempt stands in the saved practice record of its challenge (lab/practice.js): "Attempt 4
// of this challenge", and whether it is the first clean arrival. `record` is the current-version record
// or null; null for a drive that is not recorded.
export function attemptContext(record, report) {
  const outcome = report?.practice?.outcome;
  if (!record || !outcome || report.practice.saved === false) return null;
  const latest = Date.parse(record.last_at) === Date.parse(report.started_at);
  const parts = [latest ? `Attempt ${record.attempts} of this challenge` : plural(record.attempts, "recorded attempt")];
  if (outcome === "completed" && latest && record.attempts > 1 && record.best_score === report.score)
    parts.push("your best clean score so far");
  else if (outcome === "completed" && record.best_score !== null && record.best_score > report.score)
    parts.push(`your best clean score is ${record.best_score}`);
  else if (outcome === "attempted" && record.completed) parts.push("you have completed it cleanly before");
  else if (outcome === "attempted") parts.push("not yet completed cleanly");
  return `${parts.join(" · ")}.`;
}

// The debrief as text, to paste into a note or message. `model` is `debriefModel`'s.
export function debriefText(challenge, model) {
  const verdict = !model.available ? "Completion unavailable" : model.clean ? "Clean arrival" : "Not completed cleanly";
  return [
    `${challenge.title}: ${verdict}`,
    ...model.failures.map(
      (f) => `- ${f.explanation}${f.moment ? ` ${f.moment}.` : ""}${f.advice ? ` Next time: ${f.advice}` : ""}`,
    ),
    model.route_share,
    model.caveats,
    model.attempt,
    model.ineligible,
    `The lesson: ${challenge.lesson}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// Everything the debrief shows for one report, as plain data (ui/debrief.js draws it; the offline
// tools can print it). `record` is the saved practice record of the challenge, or null.
export function debriefModel(challenge, report, record = null) {
  const reasons = challengeFailures(challenge, report);
  const moments = failureMoments(report, reasons);
  return {
    available: reasons !== null,
    clean: reasons !== null && reasons.length === 0 && !(report.resets > 0),
    failures: moments.map(({ reason, incident }) => ({
      reason,
      explanation: failureExplanation(reason),
      advice: failureAdvice(reason),
      incident,
      moment: momentText(incident),
    })),
    route_share: routeShareText(report),
    caveats: reasons?.length === 0 ? cleanCaveatText(report) : null,
    ineligible: ineligibleText(challenge, report),
    attempt: attemptContext(record, report),
  };
}
