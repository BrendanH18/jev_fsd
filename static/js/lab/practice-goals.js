import { HISTORY_LIMIT, readHistoryState } from "../sim/drive-score.js";
import { practiceEligible, practiceStatus, readPractice, readRoadTests, roadTestRecord } from "./practice.js";

export const GOAL_KEY = "jev-fsd-practice-goal-v1";
export const OBJECTIVES = {
  attempts: {
    label: "Manual attempts",
    all: "All authored drives",
    help: "Count saved manual attempts on unchanged authored drives, including earlier attempts.",
  },
  clean: {
    label: "Different drives finished cleanly",
    all: "All challenges and compound drives",
    help: "Count each challenge or compound drive with a saved clean finish once.",
  },
  passes: {
    label: "Examiner passes",
    all: "All road tests",
    help: "Count saved road-test passes, including repeat passes on the same test.",
  },
  days: {
    label: `Practice days in the latest ${HISTORY_LIMIT} reports`,
    all: "All authored drives",
    help: `Count distinct UTC start dates among the latest ${HISTORY_LIMIT} saved Drive Reports. Days can drop out as reports age out or are deleted.`,
  },
};

export function eligibleDrives(drives, objective) {
  if (objective === "clean") return drives.filter((drive) => !drive.roadTest);
  if (objective === "passes") return drives.filter((drive) => drive.roadTest);
  return drives;
}

export function goalLimit(drives, objective, scope) {
  if (objective === "clean") return scope === "all" ? eligibleDrives(drives, objective).length : 1;
  return objective === "days" ? HISTORY_LIMIT : Number.MAX_SAFE_INTEGER;
}

export function makeGoal(drives, { objective, scope, target }) {
  if (typeof objective !== "string" || !Object.hasOwn(OBJECTIVES, objective))
    throw new Error("Choose a practice objective.");
  const drive = eligibleDrives(drives, objective).find((d) => d.id === scope);
  if (!drive && scope !== "all") throw new Error("Choose a current drive for this objective.");
  const max = goalLimit(drives, objective, scope);
  if (!Number.isSafeInteger(target) || target < 1 || target > max)
    throw new Error(`Enter a whole-number target between 1 and ${max}.`);
  return { objective, scope, target, version: drive ? drive.version || 1 : null };
}

export function readGoal(drives, storage) {
  let raw;
  try {
    raw = (storage ?? globalThis.localStorage).getItem(GOAL_KEY);
  } catch {
    return { raw: undefined, goal: null, problem: "Browser storage is unavailable. Your saved goal cannot be read." };
  }
  if (raw === null) return { raw, goal: null };
  try {
    const saved = JSON.parse(raw);
    const goal = makeGoal(drives, saved);
    if (goal.version === saved.version) return { raw, goal };
  } catch {
    // Leave an unreadable or obsolete goal in storage until its owner replaces or removes it.
  }
  return { raw, goal: null, problem: "The saved goal cannot be used with this library. Replace it or remove it." };
}

// Check the displayed preference again before overwriting or removing it.
export function storeGoal(goal, expectedRaw, storage) {
  const write = () => {
    const store = storage ?? globalThis.localStorage;
    if (store.getItem(GOAL_KEY) !== expectedRaw) return false;
    if (goal) store.setItem(GOAL_KEY, JSON.stringify(goal));
    else store.removeItem(GOAL_KEY);
    return true;
  };
  const locks = storage ? null : globalThis.navigator?.locks;
  return locks ? locks.request(GOAL_KEY, write) : write();
}

// The share of a goal reached, from 0 to 1, for a meter; null while the count is unavailable.
export const goalShare = (count, target) =>
  count === null || !(target > 0) ? null : Math.max(0, Math.min(1, count / target));

// A goal to suggest from the saved progress, for the form to offer (it is saved only when its owner
// saves it): the next milestone of clean finishes, then a first pass of a road test not yet passed,
// then ten more attempts. Null when the saved progress cannot be read.
export function suggestGoal(drives, storage) {
  const practice = readPractice(storage);
  const tests = readRoadTests(storage);
  if ([practice, tests].some((state) => !state.available || state.unreadable)) return null;
  const clean = eligibleDrives(drives, "clean");
  const done = clean.filter((d) => practiceStatus(d, practice.records) === "completed").length;
  if (done < clean.length) {
    const target = [1, 5, 10, 25, 50].find((m) => m > done && m < clean.length) ?? clean.length;
    return makeGoal(drives, { objective: "clean", scope: "all", target });
  }
  const test = eligibleDrives(drives, "passes").find((d) => !roadTestRecord(d, tests.records)?.passes);
  if (test) return makeGoal(drives, { objective: "passes", scope: test.id, target: 1 });
  const attempts = goalCount({ objective: "attempts", scope: "all" }, drives, storage) ?? 0;
  return makeGoal(drives, { objective: "attempts", scope: "all", target: attempts + 10 });
}

// The drives that would move an unreached goal over every drive: those not yet finished cleanly
// (attempted ones first) or the road tests not yet passed, in the library's order.
export function goalCandidates(goal, drives, storage, limit = 3) {
  if (goal?.scope !== "all" || !["clean", "passes"].includes(goal.objective)) return [];
  const scope = eligibleDrives(drives, goal.objective);
  if (goal.objective === "passes") {
    const tests = readRoadTests(storage);
    if (!tests.available) return [];
    return scope.filter((d) => !roadTestRecord(d, tests.records)?.passes).slice(0, limit);
  }
  const practice = readPractice(storage);
  if (!practice.available) return [];
  const rank = { attempted: 0, untried: 1 };
  return scope
    .filter((d) => practiceStatus(d, practice.records) !== "completed")
    .map((d, i) => [d, rank[practiceStatus(d, practice.records)], i])
    .sort(([, x, i], [, y, j]) => x - y || i - j)
    .slice(0, limit)
    .map(([d]) => d);
}

// null means the required evidence could not be read. Missing records and old authored versions earn zero.
export function goalCount(goal, drives, storage) {
  const scope = eligibleDrives(drives, goal.objective).filter((d) => goal.scope === "all" || d.id === goal.scope);
  if (goal.objective === "days") {
    const { reports, available } = readHistoryState(storage);
    if (!available) return null;
    const byId = new Map(scope.map((d) => [d.id, d]));
    const days = new Set();
    for (const report of reports) {
      const drive = byId.get(report.config?.challenge);
      // report.map is a display name. practiceEligible checks the authored ID in report.config.map.
      if (drive && practiceEligible(drive, report)) days.add(new Date(report.started_at).toISOString().slice(0, 10));
    }
    return days.size;
  }
  const practice = scope.some((d) => !d.roadTest) ? readPractice(storage) : null;
  const tests = scope.some((d) => d.roadTest) ? readRoadTests(storage) : null;
  if ([practice, tests].some((state) => state && (!state.available || state.unreadable))) return null;
  let total = 0;
  for (const drive of scope) {
    if (drive.roadTest) {
      const record = roadTestRecord(drive, tests.records);
      total += record?.[goal.objective === "passes" ? "passes" : "attempts"] ?? 0;
    } else {
      const status = practiceStatus(drive, practice.records);
      if (status !== "untried")
        total += goal.objective === "clean" ? Number(status === "completed") : practice.records[drive.id].attempts;
    }
  }
  return total;
}
