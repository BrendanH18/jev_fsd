// Backing up the display and input preferences (ui/preferences.js): every remembered choice as one
// JSON file, read back on another browser or after clearing site data, and a reset to first-run
// defaults. Only the app's own `jev-fsd-ui-` keys, the graphics preset and the controller settings (older
// keys, stored as plain text) are touched: saved places, the odometer, saved drives, model set-ups and any
// other site data are left alone. Pure code, checked under Node
// (scripts/test_k3_hud-input-a11y_notices.mjs); ui/hud-extras.js binds the buttons.

export const PREFERENCE_PREFIX = "jev-fsd-ui-";
export const BACKUP_KIND = "jev-fsd-preferences";
export const BACKUP_VERSION = 1;
export const BACKUP_MAX_BYTES = 256 * 1024;
const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Settings kept as bare text under a key without the `ui-` prefix: the graphics preset, gamepads and wheels.
const LEGACY_KEYS = Object.freeze({
  quality: "jev-fsd-quality",
  "gamepad-dead-zone": "jev-gamepad-dead-zone",
  "gamepad-steer-response": "jev-gamepad-steer-response",
  "gamepad-pedals": "jev-gamepad-pedals",
  "gamepad-rumble": "jev-gamepad-rumble",
  "gamepad-look-speed": "jev-gamepad-look-speed",
  "gamepad-look-invert": "jev-gamepad-look-invert",
  "wheel-pedals": "jev-wheel-pedals",
  "wheel-steering": "jev-wheel-steering",
});
// Records that share the prefix but are not settings.
const RECORDS = Object.freeze(["places", "odometer-m"]);
const isSetting = (name) => KEY_PATTERN.test(name) && !RECORDS.includes(name);

const keysOf = (storage) => {
  const keys = [];
  for (let i = 0; i < (storage?.length ?? 0); i++) {
    const key = storage.key(i);
    if (typeof key !== "string") continue;
    const own = key.startsWith(PREFERENCE_PREFIX) && !RECORDS.includes(key.slice(PREFERENCE_PREFIX.length));
    if (own || Object.values(LEGACY_KEYS).includes(key)) keys.push(key);
  }
  return keys.sort();
};

// Every stored preference as { name: value }, names without the prefix; unreadable values are left out.
export function collectPreferences(storage = globalThis.localStorage) {
  const values = {};
  try {
    for (const key of keysOf(storage)) {
      const legacy = Object.keys(LEGACY_KEYS).find((name) => LEGACY_KEYS[name] === key);
      if (legacy) {
        values[legacy] = storage.getItem(key);
        continue;
      }
      try {
        values[key.slice(PREFERENCE_PREFIX.length)] = JSON.parse(storage.getItem(key));
      } catch {
        // (not one of ours, or damaged: a backup holds only what can be read back)
      }
    }
  } catch {
    return {};
  }
  return values;
}

// The backup file's text.
export function backupText(values, date = new Date()) {
  return `${JSON.stringify({ kind: BACKUP_KIND, version: BACKUP_VERSION, saved: date.toISOString(), preferences: values }, null, 2)}\n`;
}

// Reads a backup file: { preferences, skipped, error }. A file that is not a backup, too large or
// from a later version is refused with a reason; names that could not be a preference are skipped.
export function parseBackup(text) {
  const fail = (error) => ({ preferences: {}, skipped: 0, error });
  if (typeof text !== "string" || !text.trim()) return fail("The file is empty.");
  if (text.length > BACKUP_MAX_BYTES) return fail("The file is too large to be a settings backup.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("The file is not JSON.");
  }
  if (data?.kind !== BACKUP_KIND || data.preferences === null || typeof data.preferences !== "object")
    return fail("The file is not a Jev FSD settings backup.");
  if (!(data.version <= BACKUP_VERSION)) return fail("The backup was made by a newer version of the app.");
  const preferences = {};
  let skipped = 0;
  for (const [name, value] of Object.entries(data.preferences)) {
    if (!isSetting(name) || value === undefined || typeof value === "function") skipped++;
    else preferences[name] = value;
  }
  return { preferences, skipped, error: "" };
}

// Writes the preferences of a backup; returns how many were stored.
export function restorePreferences(preferences, storage = globalThis.localStorage) {
  let stored = 0;
  for (const [name, value] of Object.entries(preferences ?? {})) {
    if (!isSetting(name)) continue;
    const legacy = Object.hasOwn(LEGACY_KEYS, name) ? LEGACY_KEYS[name] : null;
    if (legacy && typeof value !== "string") continue;
    try {
      storage.setItem(legacy ?? PREFERENCE_PREFIX + name, legacy ? value : JSON.stringify(value));
      stored++;
    } catch {
      break; // (storage is full or blocked: say how far it got)
    }
  }
  return stored;
}

// Forgets every stored preference; returns how many were removed.
export function clearPreferences(storage = globalThis.localStorage) {
  let removed = 0;
  try {
    for (const key of keysOf(storage)) {
      storage.removeItem(key);
      removed++;
    }
  } catch {
    // (blocked storage has nothing to forget)
  }
  return removed;
}

// "14 saved choices on this device" for the backup row.
export function backupNote(values) {
  const count = Object.keys(values ?? {}).length;
  return count ? `${count} saved choice${count === 1 ? "" : "s"} on this device` : "No saved choices yet";
}
