import { matchesCoverage } from "./results.js";

export function searchMatches(query, fields) {
  const normalize = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .toLowerCase();
  const haystack = normalize(fields.join(" "));
  return normalize(query)
    .trim()
    .split(/\s+/)
    .every((term) => haystack.includes(term));
}

export const RESULTS_FILTERS = {
  query: "",
  issues: "",
  coverage: "",
  map: "",
  kind: "",
  weather: "",
  driver: "",
  sort: "",
  direction: "",
  metric: "",
  practice: "",
  replay: "",
};

export function readResultFilters(params, section, options) {
  return Object.fromEntries(
    Object.entries(RESULTS_FILTERS).map(([key, fallback]) => {
      const value = params.get(`${section}-${key}`);
      return [key, key === "query" ? (value ?? "").slice(0, 160) : options[key]?.includes(value) ? value : fallback];
    }),
  );
}

export function writeResultFilters(params, section, state) {
  for (const key of Object.keys(RESULTS_FILTERS)) {
    const name = `${section}-${key}`;
    if (state[key]) params.set(name, state[key]);
    else params.delete(name);
  }
}

export function compareValues(a, b, direction) {
  if (a == null) return b == null ? 0 : 1;
  if (b == null) return -1;
  return (
    (direction === "desc" ? -1 : 1) * (typeof a === "string" ? a.localeCompare(b, undefined, { numeric: true }) : a - b)
  );
}

export function filterResultRows(rows, state, details) {
  const { describe, kind, failed, metric } = details;
  const visible = rows.filter((row) => {
    const cells = state.driver ? [row.cells[details.drivers.indexOf(state.driver)]] : row.cells;
    const measured = cells.filter(Boolean);
    if (state.map && row.map !== state.map) return false;
    if (state.kind && kind?.(row) !== state.kind) return false;
    if (state.weather && row.weather !== state.weather) return false;
    if (state.practice && details.practice?.(row) !== state.practice) return false;
    if (state.replay && details.replay?.(row, state.driver) !== (state.replay === "available")) return false;
    if (state.driver && !measured.length) return false;
    if (!matchesCoverage(row.cells, state.coverage)) return false;
    if (state.issues === "fail" && !measured.some(failed)) return false;
    if (state.issues === "pass" && (!measured.length || measured.some(failed))) return false;
    if (
      state.issues === "split" &&
      !(row.cells.some((cell) => cell && failed(cell)) && row.cells.some((cell) => cell && !failed(cell)))
    )
      return false;
    if (state.issues === "flags" && !measured.some((cell) => cell.flagged_choices > 0)) return false;
    if (state.issues === "any" && !measured.some((cell) => failed(cell) || cell.flagged_choices > 0)) return false;
    return !state.query || queryMatches(state.query, describe(row));
  });
  if (!state.sort) return visible;
  return visible
    .map((row) => ({ row, value: metric(row, state.sort, state.metric) }))
    .sort((a, b) => compareValues(a.value, b.value, state.direction))
    .map(({ row }) => row);
}

// The leaderboard's search syntax: words that must all appear, "quoted phrases" matched whole, and
// -word or -"a phrase" for text a row must not have. Case and accents are ignored.
const fold = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
export function parseQuery(query) {
  const include = [];
  const exclude = [];
  for (const match of fold(query).matchAll(/(-?)"([^"]*)"?|(\S+)/g)) {
    const word = match[3];
    const negated = match[1] === "-" || (word !== undefined && word.startsWith("-") && word.length > 1);
    const term = (match[2] ?? word.slice(negated ? 1 : 0)).replace(/\s+/g, " ").trim();
    if (term) (negated ? exclude : include).push(term);
  }
  return { include, exclude };
}
export function queryMatches(query, fields) {
  const { include, exclude } = parseQuery(query);
  const haystack = fold(fields.join(" ")).replace(/\s+/g, " ");
  return include.every((term) => haystack.includes(term)) && !exclude.some((term) => haystack.includes(term));
}

// `text` split into parts for marking what a search found: [{ text, match }]. A label whose folded
// form has another length (a ligature, say) is returned unmarked rather than marked in the wrong place.
export function highlightParts(text, query) {
  const value = String(text ?? "").normalize("NFC");
  // (fold one UTF-16 unit at a time, so a position in the folded text is a position in the label)
  const folded = value.split("").map((unit) => fold(unit));
  if (folded.some((unit) => unit.length !== 1)) return [{ text: value, match: false }];
  return markParts(value, folded.join(""), query);
}
function markParts(value, folded, query) {
  const marks = new Array(value.length).fill(false);
  for (const term of parseQuery(query).include) {
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + term.length))
      marks.fill(true, at, at + term.length);
  }
  const parts = [];
  for (let i = 0; i < value.length; i++) {
    if (parts.length && parts.at(-1).match === marks[i]) parts.at(-1).text += value[i];
    else parts.push({ text: value[i], match: marks[i] });
  }
  return parts.length ? parts : [{ text: "", match: false }];
}

// The filters in effect, as the labels their controls show: [{ key, label }]. `facets` is the
// table's facet configuration ({ key: { label, choices } }); the sort metric is not a filter.
export function activeFilters(state, facets = {}) {
  const active = [];
  if (state.query?.trim()) active.push({ key: "query", label: `Search "${state.query.trim()}"` });
  for (const [key, facet] of Object.entries(facets)) {
    if (!state[key] || key === "metric") continue;
    const choice = facet.choices.find(([value]) => value === state[key]);
    if (choice) active.push({ key, label: choice[1] });
  }
  return active;
}
export function activeFiltersText(active) {
  if (!active.length) return "";
  return `${active.length} filter${active.length === 1 ? "" : "s"} on: ${active.map((entry) => entry.label).join(", ")}`;
}

// Driver columns hidden from a table, kept in the address as `<section>-hide=a,b`. Unknown ids are
// dropped, and at least one driver always stays shown.
export function readHidden(params, section, drivers) {
  const ids = (params.get(`${section}-hide`) ?? "").split(",").filter((id) => drivers.includes(id));
  const hidden = new Set(ids);
  return hidden.size >= drivers.length ? new Set() : hidden;
}
export function writeHidden(params, section, hidden, drivers) {
  const ids = drivers.filter((id) => hidden.has(id));
  if (ids.length && ids.length < drivers.length) params.set(`${section}-hide`, ids.join(","));
  else params.delete(`${section}-hide`);
}

// The id of a table row, for a link straight to one drive: "challenges-row-door-zone".
export const rowAnchor = (section, id) => `${section}-row-${String(id).replace(/[^\w-]+/g, "-")}`;
export function readRowAnchor(hash, sections = ["challenges", "open"]) {
  const match = /^#?([a-z]+)-row-([\w-]+)$/.exec(hash ?? "");
  return match && sections.includes(match[1]) ? { section: match[1], id: match[2] } : null;
}
