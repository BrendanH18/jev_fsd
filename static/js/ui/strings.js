// Localisation-ready strings for the input, audio and accessibility parts of the driving app: the
// spoken status, sound captions, spoken guidance and the controls' status messages read their words
// from one catalog. `t(key, params)` fills `{name}` placeholders; a message may be a plural table
// ({ one, other, ... }) chosen by Intl.PluralRules on `params.count`; numbers go through
// Intl.NumberFormat for the page's language. `?pseudo=1` turns on pseudo-localisation (accented,
// lengthened, bracketed text) so a hard-coded string or a layout that cannot grow stands out.

export const MESSAGES = Object.freeze({
  // The spoken status (K)
  "status.none": "No driving status yet.",
  "status.speed": "{speed} kilometres per hour",
  "status.reverse": " in reverse",
  "status.limit": ", limit {limit}",
  "status.over": ", over the limit",
  "status.paused": "Paused",
  "status.manual": "Manual driving",
  "status.street": "On {street}",
  "status.heading": "Heading {direction}",
  "status.incidents.none": "No incidents this drive.",
  "status.incidents": "This drive: {list}.",
  "count.collisions": { one: "{count} collision", other: "{count} collisions" },
  "count.kerbs": { one: "{count} kerb strike", other: "{count} kerb strikes" },
  "count.redLights": { one: "{count} red light run", other: "{count} red lights run" },
  "count.stops": { one: "{count} missed stop", other: "{count} missed stops" },
  "count.yields": { one: "{count} failure to yield", other: "{count} failures to yield" },
  "count.offRoad": { one: "{count} second off the road", other: "{count} seconds off the road" },
  // Compass points for the heading
  "compass.n": "north",
  "compass.ne": "north-east",
  "compass.e": "east",
  "compass.se": "south-east",
  "compass.s": "south",
  "compass.sw": "south-west",
  "compass.w": "west",
  "compass.nw": "north-west",
  // Incidents
  "incident.collision": "Collision with {what}.",
  "incident.kerb": "Kerb strike.",
  // Sound captions
  "caption.horn": "Horn",
  "caption.indicator.left": "Indicator ticking, left",
  "caption.indicator.right": "Indicator ticking, right",
  "caption.siren": "Siren, {distance} m",
  "caption.siren.approaching": "Siren approaching, {distance} m",
  "caption.siren.leaving": "Siren moving away, {distance} m",
  "caption.gong": "Warning bell, {distance} m",
  "caption.sound": "Warning sound, {distance} m",
  "caption.reverse": "Reversing beeper",
  "caption.parking": "Parking sensor, {distance} m behind",
  "caption.parking.close": "Parking sensor, continuous tone",
  "caption.chime": "Speeding chime",
  "caption.collision": "Crash",
  "caption.kerb": "Kerb knock",
  "caption.autopilot.on": "Autopilot chime, rising",
  "caption.autopilot.off": "Autopilot chime, falling",
  "caption.arrival": "Arrival chime",
  "caption.shutter": "Camera shutter",
  "caption.tyres": "Tyres squealing",
  // Spoken guidance
  "guide.turn": "In {distance} metres, {instruction}",
  "guide.turnNow": "{instruction} now",
  "guide.limit": "Speed limit {limit}",
  "guide.autopilot.on": "Autopilot driving",
  "guide.autopilot.off": "You are driving",
  "guide.paused": "Paused",
  "guide.resumed": "Resumed",
  "guide.signal.left": "Left indicator on",
  "guide.signal.right": "Right indicator on",
  "guide.signal.off": "Indicator off",
  "guide.speeding": "Over the limit",
  "guide.finished": "Drive finished",
  "guide.arrived": "You have arrived",
  "turn.left": "turn left",
  "turn.right": "turn right",
  "turn.slight left": "bear left",
  "turn.slight right": "bear right",
  "turn.sharp_left": "turn sharply left",
  "turn.sharp_right": "turn sharply right",
  "turn.uturn": "make a U-turn",
  "turn.roundabout": "take the roundabout",
  "turn.roundaboutExit": "take exit {exit} at the roundabout",
  "turn.onto": "{action} onto {street}",
  // Input devices
  "device.keyboard": "keyboard",
  "device.gamepad": "gamepad",
  "device.wheel": "steering wheel",
  "device.touch": "touch controls",
  "device.tilt": "tilt steering",
  "device.none": "none yet",
  "tilt.denied": "Motion access was refused, so tilt steering is off.",
  "tilt.unavailable": "This device reports no tilt, so tilt steering is off.",
  "tilt.level": "Tilt centre set.",
  // Photo mode
  "photo.timer": { one: "Saving in {count} second…", other: "Saving in {count} seconds…" },
  "photo.timerCancelled": "Timer cancelled",
  "photo.shared": "Photo shared",
  "photo.shareFailed": "This browser could not share the photo. Use Save photo instead.",
  "photo.carHidden": "Car hidden",
  "photo.carShown": "Car shown",
});

let locale = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en";
let pseudo = false;
try {
  pseudo = new URLSearchParams(globalThis.location?.search || "").get("pseudo") === "1";
} catch {
  pseudo = false;
}

export const getLocale = () => locale;
export function setLocale(value) {
  try {
    if (typeof value === "string" && Intl.getCanonicalLocales(value).length) locale = value;
  } catch {
    // keep the current locale for a malformed tag
  }
  return locale;
}
export const pseudoEnabled = () => pseudo;
export function setPseudo(on) {
  pseudo = !!on;
  return pseudo;
}

const ACCENTS = {
  a: "á",
  e: "é",
  i: "í",
  o: "ó",
  u: "ú",
  c: "ç",
  n: "ñ",
  y: "ý",
  A: "Á",
  E: "É",
  I: "Í",
  O: "Ó",
  U: "Ú",
  C: "Ç",
  N: "Ñ",
};
// Pseudo-localised text: accented letters, about 30% longer, in brackets; placeholders survive.
export function pseudoLocalise(text) {
  const parts = String(text).split(/(\{\w+\})/);
  const body = parts.map((part) =>
    /^\{\w+\}$/.test(part) ? part : part.replace(/[a-zA-Z]/g, (ch) => ACCENTS[ch] ?? ch),
  );
  const joined = body.join("");
  const letters = joined.replace(/\{\w+\}/g, "").length;
  return `[${joined}${"·".repeat(Math.ceil(letters * 0.3))}]`;
}

// A number in the page's language (grouping, decimal mark).
export function formatNumber(value, options = {}) {
  if (!Number.isFinite(value)) return "";
  try {
    return new Intl.NumberFormat(locale, options).format(value);
  } catch {
    return String(value);
  }
}

const pluralRules = new Map();
function pluralForm(count) {
  if (!pluralRules.has(locale)) {
    try {
      pluralRules.set(locale, new Intl.PluralRules(locale));
    } catch {
      pluralRules.set(locale, new Intl.PluralRules("en"));
    }
  }
  return pluralRules.get(locale).select(count);
}

// The message for `key` with its `{name}` placeholders filled; numbers are formatted. An unknown key
// returns the key itself, so a missing string is visible rather than blank.
export function t(key, params = {}) {
  let message = MESSAGES[key];
  if (message == null) return key;
  if (typeof message === "object") {
    const count = Number(params.count);
    message = message[Number.isFinite(count) ? pluralForm(count) : "other"] ?? message.other;
  }
  if (pseudo) message = pseudoLocalise(message);
  return message.replace(/\{(\w+)\}/g, (whole, name) => {
    if (!Object.hasOwn(params, name)) return whole;
    const value = params[name];
    return typeof value === "number" ? formatNumber(value) : String(value);
  });
}

// The placeholder names a message uses (all plural forms together), for the catalog check.
export function placeholders(key) {
  const message = MESSAGES[key];
  if (message == null) return [];
  const texts = typeof message === "object" ? Object.values(message) : [message];
  return [...new Set(texts.flatMap((text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();
}
