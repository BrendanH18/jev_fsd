// The Settings > Features tab's grouping, labels and filter. Pure code, checked under Node
// (scripts/test_k2_hud-ui_settings.mjs); ui/hud.js renders the groups.

// Readable names for free-drive switches the core list in ui/hud.js does not name.
export const SWITCH_LABELS = Object.freeze({
  vans: "Double-parked vans",
  calming: "Traffic calming",
  collection: "Garbage trucks",
  contraflow: "Contraflow cyclists",
  redrunners: "Red-light runners",
  sunglare: "Sun glare",
  driveways: "Driveway reversers",
  potholes: "Potholes",
  balls: "Ball, then a child",
  geese: "Geese crossing",
  tailgaters: "Tailgaters",
  ice: "Black ice",
  snowbanks: "Snowbanks",
  puddles: "Puddles and splashes",
  parkers: "Traffic parking",
  roadclosures: "Road closures",
  officers: "Police officers directing traffic",
});

// Groups in the order the tab lists them; a switch no group names goes under More.
export const FEATURE_GROUPS = Object.freeze([
  {
    id: "vehicles",
    title: "Transit and service vehicles",
    flags: ["buses", "streetcars", "trains", "schoolbuses", "emergency", "plows", "collection", "vans"],
  },
  {
    id: "signals",
    title: "Signals, signs and lanes",
    flags: [
      "scramble",
      "nightflash",
      "outages",
      "leftonred",
      "redturnsigns",
      "amberlights",
      "restrictions",
      "buslanes",
    ],
  },
  {
    id: "people",
    title: "People, cyclists and animals",
    flags: ["hazards", "pxo", "guards", "officers", "cyclistpass", "contraflow", "balls", "geese"],
  },
  {
    id: "works",
    title: "Road works and closures",
    flags: ["workzones", "closures", "roadclosures", "roadside", "calming", "potholes"],
  },
  { id: "weather", title: "Weather and light", flags: ["ice", "snowbanks", "puddles", "sunglare", "highbeams"] },
  {
    id: "drivers",
    title: "Other drivers and parking",
    flags: ["tailgaters", "redrunners", "parkers", "driveways", "followingdistance", "park"],
  },
]);

// [{ id, title, items: [[flag, label], …] }] in FEATURE_GROUPS order, each group's switches in the order
// the switch list gives them; groups with no switch are left out.
export function groupSwitches(switches) {
  const byFlag = new Map(FEATURE_GROUPS.flatMap((group) => group.flags.map((flag) => [flag, group.id])));
  const groups = [...FEATURE_GROUPS, { id: "more", title: "More", flags: [] }].map((group) => ({
    id: group.id,
    title: group.title,
    items: [],
  }));
  const find = (id) => groups.find((group) => group.id === id);
  for (const [flag, label] of switches) find(byFlag.get(flag) ?? "more").items.push([flag, label]);
  return groups.filter((group) => group.items.length);
}

// Whether a switch matches the filter box: every word, ignoring case, appears in its label, its URL
// flag or its group's title.
export function switchMatches(query, ...texts) {
  const words = String(query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return true;
  const haystack = texts.join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

// A switch's tooltip: the query flag that turns its feature off in a free-drive link.
export function switchTip(flag) {
  return `Link flag: ?${flag}=0 turns this off`;
}

// "3 of 8", or "all 8" / "none of 8" at the ends.
export function groupCount(enabled, total) {
  if (enabled === total) return `all ${total}`;
  if (enabled === 0) return `none of ${total}`;
  return `${enabled} of ${total}`;
}
