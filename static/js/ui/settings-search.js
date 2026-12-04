// Finding a setting by name: Settings has five tabs and several folded sections, so a box at its top
// lists the settings whose name or description holds the typed words, and choosing one opens its tab
// and section and moves focus to it. The same word filter narrows the shortcut help. The matching is
// pure and checked under Node (scripts/test_k3_hud-input-a11y_notices.mjs); the index is read from
// the page, so a new setting is found without being listed here.

// Words people type for a setting that its label does not hold.
export const SYNONYMS = Object.freeze({
  mph: "speed units",
  miles: "speed units",
  kph: "speed units",
  volume: "sound",
  audio: "sound",
  mute: "sound",
  controller: "gamepad",
  joystick: "gamepad",
  font: "text size",
  zoom: "text size hud size",
  dark: "theme",
  light: "theme",
  color: "colour",
  colors: "colour",
  rain: "weather",
  snow: "weather",
  fog: "weather",
  night: "time",
  car: "vehicle garage",
  backup: "export import",
  subtitles: "captions",
  voice: "spoken",
  fps: "frame rate",
  awake: "screen",
  sleep: "screen",
});

const words = (text) =>
  String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9%° ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

// The entries matching every typed word, best first: a word found in the name beats one found only
// in the description, and a name starting with the query comes first. `index` is [{ name, detail }].
export function searchSettings(index, query, limit = 8) {
  const typed = words(query);
  if (!typed.length) return [];
  const wanted = typed.map((word) => [word, ...words(SYNONYMS[word])]);
  const scored = [];
  for (const entry of Array.isArray(index) ? index : []) {
    const name = words(entry.name).join(" ");
    const detail = words(`${entry.detail ?? ""} ${entry.tab ?? ""}`).join(" ");
    let score = 0;
    const all = wanted.every((choices) => {
      const inName = choices.some((word) => name.includes(word));
      const inDetail = !inName && choices.some((word) => detail.includes(word));
      score += inName ? 3 : inDetail ? 1 : 0;
      return inName || inDetail;
    });
    if (!all) continue;
    if (name.startsWith(typed.join(" "))) score += 2;
    scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

const TAB_NAMES = { world: "World", garage: "Garage", controls: "Controls", agents: "Agents", features: "Features" };
const text = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

// Reads the settings on the page: every labelled control inside a settings panel, with its tab, the
// folded section it sits in and its description. Feature switches are left to the Features filter.
export function settingsIndex(root) {
  const index = [];
  const seen = new Set();
  for (const panel of root.querySelectorAll("[data-settings-panel]")) {
    const tab = panel.dataset.settingsPanel;
    if (tab === "features") continue;
    for (const control of panel.querySelectorAll("select, input, button, textarea")) {
      if (control.type === "hidden" || control.closest("[data-search-skip]") || seen.has(control)) continue;
      const label =
        control.closest("label") ?? (control.id ? root.querySelector(`label[for="${CSS.escape(control.id)}"]`) : null);
      const name = control.getAttribute("aria-label") || text(label?.querySelector(".label") ?? label) || text(control);
      if (!name || name.length > 80) continue;
      seen.add(control);
      const help = (control.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .map((id) => text(id ? root.querySelector(`#${CSS.escape(id)}`) : null))
        .join(" ");
      const section = text(control.closest("details")?.querySelector("summary"));
      index.push({ name, detail: `${help} ${section}`.trim(), tab, tabName: TAB_NAMES[tab] ?? tab, section, control });
    }
  }
  return index;
}

// Shows a found setting: its tab, every folded section around it, then focus and a short highlight.
export function revealSetting(entry, selectTab) {
  const control = entry?.control;
  if (!control?.isConnected) return false;
  selectTab(entry.tab);
  for (let node = control.parentElement; node; node = node.parentElement)
    if (node.tagName === "DETAILS") node.open = true;
  control.scrollIntoView?.({ block: "center" });
  control.focus?.({ preventScroll: true });
  const row = control.closest("label") ?? control;
  row.classList.add("setting-found");
  setTimeout(() => row.classList.remove("setting-found"), 2000);
  return true;
}

// The shortcut help's rows that hold every typed word: [dt, dd] pairs are hidden or shown together,
// and a section with no row left hides its heading. Returns how many rows show.
export function filterHelp(root, query) {
  const typed = words(query);
  let shown = 0;
  for (const list of root.querySelectorAll("dl")) {
    let inList = 0;
    for (const term of list.querySelectorAll("dt")) {
      const detail = term.nextElementSibling;
      const haystack = words(`${text(term)} ${text(detail)}`).join(" ");
      const match = typed.every((word) => haystack.includes(word));
      term.hidden = !match;
      if (detail?.tagName === "DD") detail.hidden = !match;
      if (match) inList++;
    }
    list.hidden = !inList;
    const heading = list.previousElementSibling;
    if (heading?.classList.contains("keys-section-heading")) heading.hidden = !inList;
    shown += inList;
  }
  return shown;
}
