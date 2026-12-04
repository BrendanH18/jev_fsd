import { failures } from "../bench/metrics.js";
import { challengeConfig } from "./challenge-config.js";

export const PRACTICE_KEY = "jev-fsd-practice-v1";
export const PRACTICE_BACKUP_FORMAT = "jev-practice-backup/1";
export const PRACTICE_LOCK = "jev-fsd-manual-progress";

// Explicit stores are synchronous (offline tools and tests). Native writers share one
// exclusive lock because restores and resets touch both collections.
function withProgressLock(storage, operation, unavailable) {
  if (storage) return operation();
  return nativeOperation();
  async function nativeOperation() {
    try {
      const locks = globalThis.navigator?.locks;
      return locks ? await locks.request(PRACTICE_LOCK, operation) : operation();
    } catch (error) {
      if (unavailable) return unavailable();
      throw error;
    }
  }
}
const CITIES = {
  kitsilano: "Vancouver",
  mount_pleasant: "Vancouver",
  victoria: "Victoria",
  toronto: "Toronto",
  montreal: "Montréal",
  calgary: "Calgary",
  ottawa: "Ottawa",
  quebec_city: "Québec City",
  halifax: "Halifax",
  winnipeg: "Winnipeg",
  edmonton: "Edmonton",
  saskatoon: "Saskatoon",
};
const NEIGHBOURHOODS = {
  kitsilano: "Kitsilano",
  mount_pleasant: "Mount Pleasant",
  victoria: "Old Town",
  toronto: "The Annex",
  montreal: "Le Plateau",
  calgary: "Beltline",
  ottawa: "Centretown",
  quebec_city: "Saint-Roch",
  halifax: "Downtown",
  winnipeg: "Exchange District",
  edmonton: "Old Strathcona",
  saskatoon: "Downtown & Nutana",
};
const PROVINCES = {
  kitsilano: "British Columbia",
  mount_pleasant: "British Columbia",
  victoria: "British Columbia",
  toronto: "Ontario",
  ottawa: "Ontario",
  montreal: "Québec",
  quebec_city: "Québec",
  calgary: "Alberta",
  edmonton: "Alberta",
  halifax: "Nova Scotia",
  winnipeg: "Manitoba",
  saskatoon: "Saskatchewan",
};
const normalize = (value) =>
  String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[–—‑]/g, "-")
    .toLowerCase();
const finite = (value) => Number.isFinite(value) && value >= 0;
const date = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const version = (challenge) => challenge.version || 1;
const driveId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const mapLabel = (challenge) => challenge.map?.replaceAll("_", " ") ?? "";
const auditCounts = ["collisions", "red_lights", "stop_signs", "failed_to_yield", "resets"];

export function challengeCity(challenge) {
  return Object.hasOwn(CITIES, challenge.map) ? CITIES[challenge.map] : mapLabel(challenge);
}

export function challengeNeighbourhood(challenge) {
  return Object.hasOwn(NEIGHBOURHOODS, challenge.map) ? NEIGHBOURHOODS[challenge.map] : mapLabel(challenge);
}

export function challengeProvince(challenge) {
  return Object.hasOwn(PROVINCES, challenge.map) ? PROVINCES[challenge.map] : "";
}

export function practiceStatus(challenge, records = {}) {
  const record = Object.hasOwn(records, challenge.id) ? records[challenge.id] : null;
  if (!record || record.version !== version(challenge)) return "untried";
  return record.completed ? "completed" : "attempted";
}

// `aiFailures` (lab/results.js modelFailures) maps a challenge to the published models that failed it,
// for the "Published models" filter: "model-failed" keeps those, "beaten" those you then completed cleanly.
export function filterChallenges(challenges, filters = {}, records = {}, aiFailures = null) {
  const terms = normalize(filters.query).trim().split(/\s+/).filter(Boolean);
  return challenges.filter((c) => {
    if (
      (filters.ai === "model-failed" && !aiFailures?.has(c.id)) ||
      (filters.ai === "beaten" && !(aiFailures?.has(c.id) && practiceStatus(c, records) === "completed"))
    )
      return false;
    if (
      (filters.city && challengeCity(c) !== filters.city) ||
      (filters.province && challengeProvince(c) !== filters.province) ||
      (filters.skill && c.difficulty !== filters.skill) ||
      (filters.weather && c.weather !== filters.weather) ||
      (filters.time && c.time !== filters.time) ||
      (filters.progress && practiceStatus(c, records) !== filters.progress)
    )
      return false;
    if (!terms.length) return true;
    // (a term with a leading minus leaves out the challenges that contain it: "snow -night")
    const wanted = terms.filter((term) => !/^-./.test(term));
    const unwanted = terms.filter((term) => /^-./.test(term)).map((term) => term.slice(1));
    const haystack = normalize(
      [
        c.id,
        c.id?.replaceAll("-", " "),
        c.title,
        c.description,
        c.lesson,
        c.street,
        challengeCity(c),
        challengeNeighbourhood(c),
        challengeProvince(c),
        c.map,
        c.difficulty,
        c.weather,
        c.time,
      ].join(" "),
    );
    return wanted.every((term) => haystack.includes(term)) && !unwanted.some((term) => haystack.includes(term));
  });
}

function sanitizePracticeRecords(parsed) {
  const valid = (r) =>
    r &&
    Number.isSafeInteger(r.version) &&
    r.version > 0 &&
    Number.isSafeInteger(r.attempts) &&
    r.attempts > 0 &&
    typeof r.completed === "boolean" &&
    (r.best_score === null || (r.completed && finite(r.best_score) && r.best_score <= 100)) &&
    date(r.last_at);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? Object.fromEntries(
        Object.entries(parsed)
          .filter(([id, r]) => driveId.test(id) && valid(r))
          .map(([id, r]) => [
            id,
            {
              version: r.version,
              attempts: r.attempts,
              completed: r.completed,
              best_score: r.best_score,
              last_at: r.last_at,
            },
          ]),
      )
    : {};
}

// Progress is compact and independent of the last twenty full drive reports.
export function readPractice(storage) {
  return readRecords(storage, PRACTICE_KEY, sanitizePracticeRecords);
}

function readRecords(storage, key, sanitize) {
  let raw;
  try {
    raw = (storage || globalThis.localStorage).getItem(key);
  } catch {
    return { records: {}, available: false };
  }
  const parsed = parseSavedRecords(raw);
  const records = sanitize(parsed);
  return { records, available: true, ...(unreadableRecords(parsed, records) ? { unreadable: true } : {}) };
}

const unreadableRecords = (parsed, records) =>
  !parsed ||
  typeof parsed !== "object" ||
  Array.isArray(parsed) ||
  Object.keys(parsed).length !== Object.keys(records).length;

function parseSavedRecords(raw) {
  try {
    return JSON.parse(raw?.trim() || "{}");
  } catch {
    return null;
  }
}

function hasAuditCounters(report) {
  return finite(report.off_road_s) && auditCounts.every((key) => Number.isSafeInteger(report[key]) && report[key] >= 0);
}

// Reports and manual progress use the same arrival, safety and parking verdict.
// Older reports without the required audit counters cannot establish a clean arrival.
export function challengeFailures(challenge, report) {
  if (!report || !hasAuditCounters(report)) return null;
  return failures({
    ...report,
    arrived: report.status === "arrived",
    ...(challenge.park ? { parked: report.parking?.result === "parked" && report.parking.within_kerb === true } : {}),
  });
}

// Only the unchanged authored manual drive can earn progress (road tests use the same rule).
export function practiceEligible(challenge, report) {
  if (
    report?.driver !== "manual" ||
    !driveId.test(challenge.id) ||
    report.branched !== false ||
    report.modified !== false ||
    !["arrived", "finished"].includes(report.status) ||
    !date(report.started_at) ||
    !hasAuditCounters(report) ||
    report.resets !== 0
  )
    return false;
  return Object.entries(challengeConfig(challenge)).every(([key, value]) => report.config?.[key] === value);
}

// A coaching grade is not a pass.
export function practiceOutcome(challenge, report) {
  if (!practiceEligible(challenge, report)) return null;
  return challengeFailures(challenge, report).length ? "attempted" : "completed";
}

export function practiceReportNote(practice) {
  if (practice?.outcome === "completed")
    return practice.saved === false
      ? "Clean manual arrival. Browser storage is unavailable."
      : "Clean manual arrival. Challenge completed.";
  if (practice?.outcome === "attempted")
    return practice.saved === false
      ? "Manual attempt was not saved because browser storage is unavailable."
      : "Manual attempt recorded. Retry for a clean arrival.";
  return "AI, mixed-driver, modified and replay drives do not change your manual practice progress.";
}

export function savePractice(challenge, report, storage) {
  const outcome = practiceOutcome(challenge, report);
  if (!outcome) {
    const state = { ...readPractice(storage), outcome };
    return storage ? state : Promise.resolve(state);
  }
  return withProgressLock(storage, save, () => ({ records: readPractice(storage).records, outcome, available: false }));
  function save() {
    const state = readPractice(storage);
    const previous = practiceStatus(challenge, state.records) === "untried" ? null : state.records[challenge.id];
    if (previous && Date.parse(previous.last_at) === Date.parse(report.started_at)) return { ...state, outcome };
    const score = outcome === "completed" && finite(report.score) && report.score <= 100 ? report.score : null;
    state.records[challenge.id] = {
      version: version(challenge),
      attempts: Math.min(Number.MAX_SAFE_INTEGER, (previous?.attempts || 0) + 1),
      completed: outcome === "completed" || !!previous?.completed,
      best_score: score === null ? (previous?.best_score ?? null) : Math.max(score, previous?.best_score ?? 0),
      last_at:
        previous && Date.parse(previous.last_at) > Date.parse(report.started_at) ? previous.last_at : report.started_at,
    };
    try {
      (storage || globalThis.localStorage).setItem(PRACTICE_KEY, JSON.stringify(state.records));
      state.available = true;
    } catch {
      state.available = false;
    }
    return { ...state, outcome };
  }
}

// Road tests (lab/road-tests.js, scored by lab/examiner.js): eligible manual attempts only, under the
// same rule as challenge practice, kept apart from it and keyed by test id and authored version: how
// many attempts and passes, and the best attempt (a pass before a fail, then fewer violations, then
// fewer demerits, then the earlier).
export const ROAD_TEST_KEY = "jev-fsd-road-tests-v1";
const validBest = (b) =>
  b &&
  typeof b.pass === "boolean" &&
  Number.isSafeInteger(b.demerits) &&
  b.demerits >= 0 &&
  Number.isSafeInteger(b.fails) &&
  b.fails >= 0 &&
  date(b.at);

function sanitizeRoadTestRecords(parsed) {
  const valid = (r) =>
    r &&
    Number.isSafeInteger(r.version) &&
    r.version > 0 &&
    Number.isSafeInteger(r.attempts) &&
    r.attempts > 0 &&
    Number.isSafeInteger(r.passes) &&
    r.passes >= 0 &&
    r.passes <= r.attempts &&
    validBest(r.best) &&
    r.best.pass === r.passes > 0 &&
    date(r.last_at) &&
    Date.parse(r.best.at) <= Date.parse(r.last_at);
  return parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? Object.fromEntries(
        Object.entries(parsed)
          .filter(([id, r]) => driveId.test(id) && valid(r))
          .map(([id, r]) => [
            id,
            {
              version: r.version,
              attempts: r.attempts,
              passes: r.passes,
              best: { pass: r.best.pass, demerits: r.best.demerits, fails: r.best.fails, at: r.best.at },
              last_at: r.last_at,
            },
          ]),
      )
    : {};
}

export function readRoadTests(storage) {
  return readRecords(storage, ROAD_TEST_KEY, sanitizeRoadTestRecords);
}
export function roadTestRecord(test, records = {}) {
  const record = Object.hasOwn(records, test.id) ? records[test.id] : null;
  return record && record.version === version(test) ? record : null;
}
export function roadTestStatus(test, records = {}) {
  const record = roadTestRecord(test, records);
  return !record ? "untried" : record.passes ? "passed" : "attempted";
}
const better = (a, b) =>
  a.pass !== b.pass
    ? a.pass
    : a.fails !== b.fails
      ? a.fails < b.fails
      : a.demerits !== b.demerits
        ? a.demerits < b.demerits
        : Date.parse(a.at) < Date.parse(b.at);
// `sheet` is the examiner's sheet for the report (lab/examiner.js `examine`).
export function saveRoadTest(test, report, sheet, storage) {
  const attempt =
    practiceEligible(test, report) && sheet?.available && Array.isArray(sheet.fails)
      ? { pass: sheet.pass, demerits: sheet.demerits, fails: sheet.fails.length, at: report.started_at }
      : null;
  const outcome = validBest(attempt) ? (attempt.pass ? "passed" : "failed") : null;
  if (!outcome) {
    const state = { ...readRoadTests(storage), outcome };
    return storage ? state : Promise.resolve(state);
  }
  return withProgressLock(storage, save, () => ({
    records: readRoadTests(storage).records,
    outcome,
    available: false,
  }));
  function save() {
    const state = readRoadTests(storage);
    const previous = roadTestRecord(test, state.records);
    if (previous && Date.parse(previous.last_at) === Date.parse(report.started_at)) return { ...state, outcome };
    state.records[test.id] = {
      version: version(test),
      attempts: Math.min(Number.MAX_SAFE_INTEGER, (previous?.attempts || 0) + 1),
      passes: Math.min(Number.MAX_SAFE_INTEGER, (previous?.passes || 0) + (sheet.pass ? 1 : 0)),
      best: previous && !better(attempt, previous.best) ? previous.best : attempt,
      last_at:
        previous && Date.parse(previous.last_at) > Date.parse(report.started_at) ? previous.last_at : report.started_at,
    };
    try {
      (storage || globalThis.localStorage).setItem(ROAD_TEST_KEY, JSON.stringify(state.records));
      state.available = true;
    } catch {
      state.available = false;
    }
    return { ...state, outcome };
  }
}

export function exportPracticeBackup(storage) {
  return withProgressLock(storage, snapshot, () => null);
  function snapshot() {
    const practice = readPractice(storage);
    const roadTests = readRoadTests(storage);
    if (!practice.available || !roadTests.available) return null;
    return {
      format: PRACTICE_BACKUP_FORMAT,
      exported_at: new Date().toISOString(),
      practice: practice.records,
      road_tests: roadTests.records,
    };
  }
}

function validatePracticeBackup(data) {
  // (the other files this app exports, named, so the wrong one is recognised)
  if (Array.isArray(data) && data.some((entry) => entry && typeof entry === "object" && "started_at" in entry)) {
    throw new Error("This is an exported drive history, not a practice backup. Import it from History instead.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Backup file must be a JSON object.");
  }
  if (data.format !== PRACTICE_BACKUP_FORMAT) {
    if (data.format === undefined && "started_at" in data && "categories" in data)
      throw new Error("This is an exported drive report, not a practice backup.");
    if (typeof data.format === "string" && data.format.startsWith("jev-practice-backup/"))
      throw new Error(
        `This backup uses ${data.format}, which this version cannot read (it reads ${PRACTICE_BACKUP_FORMAT}).`,
      );
    throw new Error(`Unsupported backup format (expected ${PRACTICE_BACKUP_FORMAT}).`);
  }
  for (const field of ["practice", "road_tests"]) {
    const records = data[field];
    if (!Object.hasOwn(data, field) || !records || typeof records !== "object" || Array.isArray(records)) {
      throw new Error(`Backup field ${field} must contain a record object.`);
    }
  }
  const practiceRecords = sanitizePracticeRecords(data.practice);
  const roadTestRecords = sanitizeRoadTestRecords(data.road_tests);
  for (const [field, records] of [
    ["practice", practiceRecords],
    ["road_tests", roadTestRecords],
  ]) {
    const invalid = Object.keys(data[field]).find((id) => !Object.hasOwn(records, id));
    if (invalid !== undefined) throw new Error(`Backup field ${field} has an invalid entry for "${invalid}".`);
  }
  return { practice: practiceRecords, road_tests: roadTestRecords };
}

export class PracticeProgressChanged extends Error {}

function prepareRestore(backup, storage) {
  const store = storage || globalThis.localStorage;
  const keys = [PRACTICE_KEY, ROAD_TEST_KEY];
  const previous = keys.map((key) => store.getItem(key));
  const next = [JSON.stringify(backup.practice), JSON.stringify(backup.road_tests)];
  const current = () => keys.every((key, i) => store.getItem(key) === previous[i]);
  const checkCurrent = () => {
    if (!current()) throw new PracticeProgressChanged("Saved progress changed after the preview.");
  };
  function apply(confirmReplace = () => false, active = () => true) {
    if (!storage && !globalThis.navigator?.locks)
      return Promise.reject(new Error("Restoring progress requires browser Web Locks support."));
    checkCurrent();
    // Do not rewrite identical backups or prompt when the only stored data belongs to an empty record set.
    if (previous.some((raw, i) => raw !== next[i] && raw !== null && !/^(?:\s*|\s*\{\s*\}\s*)$/.test(raw))) {
      if (!confirmReplace()) return null;
    }
    return withProgressLock(storage, () => (active() ? commit() : null));
  }
  function commit() {
    checkCurrent();
    const written = [];
    try {
      for (const [i, key] of keys.entries()) {
        if (store.getItem(key) !== previous[i])
          throw new PracticeProgressChanged("Saved progress changed after the preview.");
        if (next[i] !== previous[i]) {
          store.setItem(key, next[i]);
          written.push(i);
        }
      }
    } catch (error) {
      // Roll back our completed writes only while they still hold the value we wrote.
      for (const i of written) {
        const key = keys[i];
        if (store.getItem(key) !== next[i]) continue;
        if (previous[i] === null) store.removeItem(key);
        else store.setItem(key, previous[i]);
      }
      throw error;
    }
    return {
      practice: backup.practice,
      roadTests: backup.road_tests,
      practiceCount: Object.keys(backup.practice).length,
      roadTestCount: Object.keys(backup.road_tests).length,
      available: true,
    };
  }
  return { apply, current, previous };
}

export function importPracticeBackup(data, storage, confirmReplace) {
  const backup = validatePracticeBackup(data);
  return prepareRestore(backup, storage).apply(confirmReplace);
}

export function previewPracticeBackup(data, storage) {
  const backup = validatePracticeBackup(data);
  function preview() {
    const { current, apply, previous } = prepareRestore(backup, storage);
    function changes(raw, sanitize, incoming) {
      const parsed = parseSavedRecords(raw);
      const saved = sanitize(parsed);
      const unreadable = unreadableRecords(parsed, saved);
      const ids = [...new Set([...Object.keys(saved), ...Object.keys(incoming)])].sort();
      const records = ids.map((id) => {
        const before = Object.hasOwn(saved, id) ? saved[id] : null;
        const after = Object.hasOwn(incoming, id) ? incoming[id] : null;
        const action = !before
          ? "add"
          : !after
            ? "remove"
            : JSON.stringify(before) === JSON.stringify(after)
              ? "keep"
              : "replace";
        return { id, action, before, after };
      });
      const rewrites =
        !unreadable &&
        raw !== null &&
        raw !== JSON.stringify(incoming) &&
        records.every((entry) => entry.action === "keep");
      return { records, unreadable, rewrites };
    }
    return {
      practice: changes(previous[0], sanitizePracticeRecords, backup.practice),
      roadTests: changes(previous[1], sanitizeRoadTestRecords, backup.road_tests),
      current,
      apply,
      refresh: preview,
    };
  }
  return preview();
}

export function resetPractice(storage) {
  return withProgressLock(storage, reset, () => ({ available: false }));
  function reset() {
    try {
      const store = storage || globalThis.localStorage;
      const practice = store.getItem(PRACTICE_KEY);
      store.removeItem(PRACTICE_KEY);
      try {
        store.removeItem(ROAD_TEST_KEY);
      } catch {
        if (practice !== null) store.setItem(PRACTICE_KEY, practice);
        return { available: false };
      }
      return { available: true };
    } catch {
      return { available: false };
    }
  }
}

// The drive lab's footer line from the map catalog (`/api/maps`): how many neighbourhoods and cities
// are bundled, so it cannot drift from the maps that ship. Null when the catalog has none.
export function placesText(maps) {
  if (!Array.isArray(maps)) return null;
  const places = maps.filter((m) => m && typeof m === "object" && typeof m.id === "string");
  if (!places.length) return null;
  const cities = new Set(places.map((m) => (typeof m.city === "string" && m.city.trim() ? m.city.trim() : m.id)));
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `${plural(places.length, "neighbourhood")} · ${cities.size} Canadian ${cities.size === 1 ? "city" : "cities"}`;
}

// A challenge chosen at random from those not yet tried (or, once every one has been, from those not
// completed cleanly), for the library's "Surprise me". `random` is injectable for tests.
export function surpriseChallenge(challenges, records = {}, random = Math.random) {
  const untried = challenges.filter((c) => practiceStatus(c, records) === "untried");
  const pool = untried.length
    ? untried
    : challenges.filter((c) => practiceStatus(c, records) !== "completed").length
      ? challenges.filter((c) => practiceStatus(c, records) !== "completed")
      : challenges;
  if (!pool.length) return null;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

// The challenge library's filters, kept for the browser tab (sessionStorage) so they survive the page
// reload that starting a challenge causes. Only the known keys, as bounded strings.
export const LIBRARY_FILTERS_KEY = "jev-fsd-library-filters-v1";
export const LIBRARY_FILTER_KEYS = ["query", "city", "province", "skill", "weather", "time", "progress", "ai", "sort"];
export function readLibraryFilters(storage) {
  let raw;
  try {
    raw = JSON.parse((storage ?? globalThis.sessionStorage)?.getItem(LIBRARY_FILTERS_KEY) || "null");
  } catch {
    raw = null;
  }
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return Object.fromEntries(
    LIBRARY_FILTER_KEYS.map((key) => [key, typeof source[key] === "string" ? source[key].slice(0, 160) : ""]),
  );
}
export function writeLibraryFilters(filters, storage) {
  try {
    (storage ?? globalThis.sessionStorage)?.setItem(
      LIBRARY_FILTERS_KEY,
      JSON.stringify(Object.fromEntries(LIBRARY_FILTER_KEYS.map((key) => [key, String(filters[key] ?? "")]))),
    );
    return true;
  } catch {
    return false;
  }
}

// ---- Second-thousand batch (lab-arena): library progress, option counts, recency and streaks ----

// How many challenges are untried, attempted and completed cleanly.
export function libraryProgress(challenges, records = {}) {
  const out = { total: challenges.length, untried: 0, attempted: 0, completed: 0 };
  for (const c of challenges) out[practiceStatus(c, records)]++;
  return out;
}

// For a library filter (city, province or skill), each option's challenge count and clean completions.
const FACETS = { city: challengeCity, province: challengeProvince, skill: (c) => c.difficulty };
export function optionCounts(challenges, key, records = {}) {
  const value = FACETS[key];
  const counts = new Map();
  if (!value) return counts;
  for (const c of challenges) {
    const v = value(c);
    if (!v) continue;
    const entry = counts.get(v) ?? { total: 0, completed: 0 };
    entry.total++;
    if (practiceStatus(c, records) === "completed") entry.completed++;
    counts.set(v, entry);
  }
  return counts;
}
export const optionCountText = (name, entry) =>
  entry ? `${name} (${entry.completed ? `${entry.completed}/${entry.total}` : entry.total})` : name;

// Calendar days between two times, in the viewer's time zone.
const dayNumber = (t) => {
  const d = new Date(t);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
};

// When a challenge was last tried: "today", "yesterday", "3 days ago", or the date after a fortnight.
export function lastTriedText(lastAt, now = Date.now()) {
  const t = Date.parse(lastAt);
  if (!Number.isFinite(t)) return null;
  const days = dayNumber(now) - dayNumber(t);
  if (days <= 0) return "Last tried today";
  if (days === 1) return "Last tried yesterday";
  if (days < 14) return `Last tried ${days} days ago`;
  return `Last tried ${new Date(t).toLocaleDateString()}`;
}

// The challenges a published model failed that you have since completed cleanly.
export const beatenChallenges = (challenges, records = {}, aiFailures = new Map()) =>
  challenges.filter((c) => aiFailures.has(c.id) && practiceStatus(c, records) === "completed");

// Library order "Recently tried": newest attempt first, untried last, then by title.
export function sortRecentlyTried(challenges, records = {}) {
  const at = (c) => {
    if (practiceStatus(c, records) === "untried") return null;
    const t = Date.parse(records[c.id].last_at);
    return Number.isFinite(t) ? t : null;
  };
  return [...challenges].sort((a, b) => {
    const x = at(a),
      y = at(b);
    if (x == null || y == null) return Number(x == null) - Number(y == null) || a.title.localeCompare(b.title);
    return y - x || a.title.localeCompare(b.title);
  });
}

// Days in a row, ending today or yesterday, with at least one manual challenge drive (from the saved
// drive reports' start times). Zero when the last one was longer ago.
export function practiceStreak(times, now = Date.now()) {
  const days = new Set(
    times
      .map((t) => Date.parse(t))
      .filter(Number.isFinite)
      .map(dayNumber),
  );
  let day = dayNumber(now);
  if (!days.has(day)) day--;
  let streak = 0;
  while (days.has(day)) {
    streak++;
    day--;
  }
  return streak;
}

// The library filters in use, as removable chips: every key but the sort order, with its shown name.
export function activeFilters(filters, name = (_key, value) => value) {
  return LIBRARY_FILTER_KEYS.filter((key) => key !== "sort" && filters[key]).map((key) => ({
    key,
    label: key === "query" ? `“${filters.query}”` : name(key, filters[key]),
  }));
}

// Your progress as CSV rows: every challenge and road test with its status, attempts, best and last try.
export const PROGRESS_CSV_HEADERS = [
  "Type",
  "ID",
  "Title",
  "City",
  "Status",
  "Attempts",
  "Passes",
  "Best",
  "Last tried",
];
export function progressCsvRows(challenges, records = {}, tests = [], testRecords = {}) {
  const rows = challenges.map((c) => {
    const status = practiceStatus(c, records);
    const r = status === "untried" ? null : records[c.id];
    return [
      c.compound ? "compound" : "challenge",
      c.id,
      c.title,
      challengeCity(c),
      status,
      r?.attempts ?? 0,
      r ? (r.completed ? "yes" : "no") : null,
      r?.best_score ?? null,
      r?.last_at ?? null,
    ];
  });
  for (const t of tests) {
    const r = roadTestRecord(t, testRecords);
    rows.push([
      "road-test",
      t.id,
      t.title,
      challengeCity(t),
      roadTestStatus(t, testRecords),
      r?.attempts ?? 0,
      r?.passes ?? null,
      r?.best ? `${r.best.pass ? "pass" : "fail"}, ${r.best.demerits} demerits` : null,
      r?.last_at ?? null,
    ]);
  }
  return rows;
}

// The report's "Practise next": another challenge you attempted and have not completed, else one you
// have not tried; in each, one in the same city as `current` first, then the library's order.
export function nextChallenge(challenges, current, records = {}) {
  const others = challenges.filter((c) => c.id !== current?.id);
  const city = current ? challengeCity(current) : null;
  for (const status of ["attempted", "untried"]) {
    const pool = others.filter((c) => practiceStatus(c, records) === status);
    const near = pool.find((c) => challengeCity(c) === city);
    if (near || pool.length) return near ?? pool[0];
  }
  return null;
}
