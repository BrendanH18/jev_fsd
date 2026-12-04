// Which parts of a drive each registered feature takes part in: a coarser view than the hook table
// (sim/registry-report.js), for the question "what does this feature touch?". Each hook and field a record
// has is filed under one stage, and docs/feature-interface.md carries the resulting table between
// markers (scripts/test_k3_sim-brain_features.mjs fails when it is out of date; `--write` rewrites it).
// Reads the records and nothing else.

import { FEATURES, SLOTS } from "./features/index.js";
import { hookEntries } from "./feature-schema.js";

// The stages, in the order a decision cycle and a step meet them.
export const FEATURE_STAGES = Object.freeze([
  "step",
  "sensing",
  "signals",
  "candidates",
  "wording",
  "drivers",
  "traffic",
  "routing",
  "audit",
  "coach",
  "display",
  "other",
]);

// Hooks by name. A hook that is not listed, and whose name does not start with one of the prefixes
// below, counts as "other", so a new hook shows up there until it is filed.
const BY_NAME = {
  step: ["stepBeforeTraffic", "stepAfterTraffic", "checkpoint", "checkpointShare", "placeEgo", "resetContact"],
  sensing: [
    "sense",
    "limit",
    "target",
    "hazard",
    "obstacles",
    "hides",
    "standingHides",
    "vehicleHides",
    "hiddenByVehicle",
    "blocksView",
    "visionRange",
    "finishLanes",
    "followingPolicy",
    "followingExclusion",
    "handlesPedestrian",
    "controlSense",
    "routeControlSense",
    "senseRedTurn",
    "senseSignalControl",
    "passClearance",
  ],
  signals: [
    "controlDirection",
    "signalDecision",
    "specialSignalPhase",
    "alternateSignal",
    "controlReplace",
    "junctionPlan",
    "diagonalCrossing",
    "phaseBansRedTurns",
    "extraRedTurn",
    "redEntryBans",
    "turnOnRedBlocked",
    "priorityLevel",
    "priorityJunction",
    "priorityTrafficOutside",
    "visibleSignalPolicy",
    "signalLamp",
  ],
  candidates: [
    "candidates",
    "adjust",
    "sim",
    "laneOffer",
    "laneOfferBlocked",
    "laneChangeCandidate",
    "laneChangeStyle",
    "laneGapBlocked",
    "laneTargetFields",
    "lanePassBlocked",
    "candidateLaneReject",
    "candidateSettle",
    "lineStop",
    "predictionIgnore",
    "predictionStill",
    "manoeuvreCandidates",
    "manoeuvreGoesOn",
    "detour",
    "pullOverDetour",
    "brakeDetour",
    "clearingLimit",
    "stopAtLineDrive",
    "turnPace",
    "holdStill",
    "safetyLaw",
    "activeManeuver",
    "evKerb",
    "evStop",
    "emergencyHold",
    "replacesDestinationStop",
    "keepsDestination",
    "passBlockReason",
  ],
  wording: [
    "state",
    "clause",
    "returnClause",
    "signalClause",
    "greenSignalClause",
    "yellowSignalClause",
    "suppressFollowingClause",
    "followingOmitted",
    "outcome",
    "slowOutcome",
    "activeOutcome",
    "prompt",
    "questions",
    "driveCriterion",
    "arrivalCriterion",
    "intersectionModelFields",
    "intersectionFields",
    "signalEntryFields",
    "vehicleLabel",
    "standingVehicleLabel",
    "crosswalkVehicle",
  ],
  drivers: [
    "rulesStop",
    "rulesCost",
    "rulesWait",
    "rulesLaneGoal",
    "rulesTerms",
    "cautious",
    "cautiousStop",
    "cautiousDrive",
    "decisionFields",
    "legitimateStop",
  ],
  traffic: ["busSpawnLane", "evQueueHold", "parkingZones", "parkingObstructed"],
  routing: ["routeOptions", "requestReroute", "routeLaneIndex", "routeLaneMerges", "routeTurnOnRedBlocked"],
  audit: [
    "audit",
    "metric",
    "controlAudit",
    "auditSignal",
    "arrowExitAudit",
    "observeControl",
    "observeSignal",
    "controlEvent",
    "redLightEvent",
    "redTurnMemory",
    "redTurnExit",
  ],
  coach: ["coachCorridor", "coachCorridorFrame", "examinerFail", "examinerScript", "examinerMarks", "manualArrival"],
  display: ["notice", "eventBadge", "perceptionLine", "perceptionFocus"],
};
const STAGE_OF = new Map();
for (const [stage, names] of Object.entries(BY_NAME)) for (const name of names) STAGE_OF.set(name, stage);
// Record fields that are not hooks, by the stage they belong to.
const FIELD_STAGE = {
  flagText: "wording",
  motion: "wording",
  snapshot: "sensing",
  obstacle: "sensing",
  priority: "candidates",
  verdict: "audit",
  examinerMinors: "coach",
  coach: "coach",
  view: "display",
  sound: "display",
  eventBadges: "display",
  perceptionRejections: "display",
  parkingTraffic: "traffic",
};

// The stage a hook name is filed under.
export function stageOfHook(name) {
  if (typeof name !== "string" || !name) throw new TypeError("stageOfHook takes a hook's name");
  if (STAGE_OF.has(name)) return STAGE_OF.get(name);
  return name.startsWith("traffic") ? "traffic" : "other";
}

function record(key) {
  const f = FEATURES.find((x) => x.key === key);
  if (!f) throw new RangeError(`No registered feature has the key "${String(key)}"`);
  return f;
}

// How many hooks and fields one feature has at each stage: { step: 1, sensing: 3, ... }, stages it takes
// no part in left out.
export function featureStages(key) {
  const f = record(key);
  const out = {};
  const add = (stage, n = 1) => {
    out[stage] = (out[stage] ?? 0) + n;
  };
  for (const name of Object.keys(SLOTS)) {
    const n = hookEntries(f[name]).length;
    if (n) add(stageOfHook(name), n);
  }
  for (const [field, stage] of Object.entries(FIELD_STAGE)) if (f[field] !== undefined) add(stage);
  return Object.fromEntries(FEATURE_STAGES.filter((stage) => out[stage]).map((stage) => [stage, out[stage]]));
}

// One row per registered feature, in registration order, with its count at every stage (0 where none).
export function featureStageMatrix() {
  return FEATURES.map((f) => {
    const stages = featureStages(f.key);
    return { key: f.key, ...Object.fromEntries(FEATURE_STAGES.map((stage) => [stage, stages[stage] ?? 0])) };
  });
}

// The features that take part in a stage, the most involved first.
export function featuresAtStage(stage) {
  if (!FEATURE_STAGES.includes(stage))
    throw new RangeError(`No stage "${String(stage)}"; stages: ${FEATURE_STAGES.join(", ")}`);
  return featureStageMatrix()
    .filter((row) => row[stage] > 0)
    .sort((a, b) => b[stage] - a[stage] || a.key.localeCompare(b.key))
    .map((row) => ({ key: row.key, hooks: row[stage] }));
}

// The hook names the core runs that are filed under "other": none, unless a hook was added without a stage.
export function unfiledHooks() {
  return Object.keys(SLOTS).filter((name) => stageOfHook(name) === "other");
}

export const STAGE_TABLE_START = "<!-- stage-table:start -->";
export const STAGE_TABLE_END = "<!-- stage-table:end -->";

// The matrix as the Markdown table docs/feature-interface.md carries between the markers above.
export function stageTableMarkdown() {
  const lines = [
    `| Feature | ${FEATURE_STAGES.join(" | ")} |`,
    `|---|${FEATURE_STAGES.map(() => "---:").join("|")}|`,
  ];
  for (const row of featureStageMatrix())
    lines.push(`| \`${row.key}\` | ${FEATURE_STAGES.map((stage) => row[stage] || "").join(" | ")} |`);
  return lines.join("\n");
}
