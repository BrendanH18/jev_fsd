// Destinations worth keeping: the last few the driver chose on each map (recents) and the ones they
// pinned (saved places), remembered between visits, so a drive can be set again without finding the
// spot on the map. Pure code, checked under Node (scripts/test_k3_hud-input-a11y_page.mjs);
// ui/hud-extras.js lists them in the full map.

import { preference } from "./preferences.js";

export const RECENT_MAX = 5;
export const PINNED_MAX = 8;
// Two destinations closer than this are the same place.
export const SAME_PLACE_M = 15;
const MAPS_MAX = 12;

const finite = (place) => Number.isFinite(place?.x) && Number.isFinite(place?.y);
const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= SAME_PLACE_M;
const clean = (place) => ({
  x: Math.round(place.x * 10) / 10,
  y: Math.round(place.y * 10) / 10,
  name: String(place.name ?? "").slice(0, 60),
});

// A stored list read back: only well-formed places, at most `max`.
export function validPlaces(list, max) {
  return (Array.isArray(list) ? list : []).filter(finite).slice(0, max).map(clean);
}

// The recents with `place` first: the same place again moves to the front, and the oldest gives way.
export function addRecent(recents, place, max = RECENT_MAX) {
  if (!finite(place)) return validPlaces(recents, max);
  return [clean(place), ...validPlaces(recents, max).filter((other) => !near(other, place))].slice(0, max);
}

// Pins or unpins a place; returns [pinned, whether it is pinned now]. A full list refuses a new pin.
export function togglePin(pinned, place, max = PINNED_MAX) {
  const list = validPlaces(pinned, max);
  if (!finite(place)) return [list, false];
  const without = list.filter((other) => !near(other, place));
  if (without.length !== list.length) return [without, false];
  if (list.length >= max) return [list, false];
  return [[...list, clean(place)], true];
}

export const isPinned = (pinned, place) => finite(place) && validPlaces(pinned, PINNED_MAX).some((p) => near(p, place));

// What the list shows: saved places first, then recents that are not saved, each with its distance
// from the car when the car's position is known.
export function placeRows(recents, pinned, from = null) {
  const saved = validPlaces(pinned, PINNED_MAX);
  const rows = [
    ...saved.map((place) => ({ ...place, pinned: true })),
    ...validPlaces(recents, RECENT_MAX)
      .filter((place) => !saved.some((p) => near(p, place)))
      .map((place) => ({ ...place, pinned: false })),
  ];
  for (const row of rows) row.distance = finite(from) ? Math.hypot(row.x - from.x, row.y - from.y) : null;
  return rows;
}

// The remembered places of every map, keyed by the map's name; at most MAPS_MAX maps are kept.
export class Places {
  constructor(mapKey, { storage } = {}) {
    this.mapKey = String(mapKey || "map");
    this.saved = preference("places", {}, storage, { valid: (v) => v !== null && !Array.isArray(v) });
    const all = this.saved.read();
    const mine = all[this.mapKey] ?? {};
    this.recents = validPlaces(mine.recents, RECENT_MAX);
    this.pinned = validPlaces(mine.pinned, PINNED_MAX);
  }

  write() {
    const all = { ...this.saved.read() };
    delete all[this.mapKey];
    const keys = Object.keys(all);
    for (const key of keys.slice(0, Math.max(0, keys.length - (MAPS_MAX - 1)))) delete all[key];
    if (this.recents.length || this.pinned.length) all[this.mapKey] = { recents: this.recents, pinned: this.pinned };
    return this.saved.write(all);
  }

  visit(place) {
    this.recents = addRecent(this.recents, place);
    return this.write();
  }

  toggle(place) {
    const [pinned, on] = togglePin(this.pinned, place);
    this.pinned = pinned;
    this.write();
    return on;
  }

  clearRecents() {
    if (!this.recents.length) return false;
    this.recents = [];
    this.write();
    return true;
  }

  rows(from) {
    return placeRows(this.recents, this.pinned, from);
  }
}
