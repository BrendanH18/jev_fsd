// Localisation-ready strings (static/js/ui/strings.js) and the spoken readouts built from them
// (announcer.js): placeholders, plurals, number formatting, pseudo-localisation, the status and
// incident readouts, and a catalog check that every key the UI modules use exists, every key is
// used and every call passes the placeholders its message needs.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_strings.mjs
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const { MESSAGES, formatNumber, placeholders, pseudoLocalise, setLocale, setPseudo, t } = await import(
  "../static/js/ui/strings.js"
);
const { compassPoint, incidentsReadout, statusReadout } = await import("../static/js/ui/announcer.js");

setLocale("en-CA");
// Placeholders and unknown keys.
assert.equal(t("guide.limit", { limit: 50 }), "Speed limit 50");
assert.equal(t("no.such.key"), "no.such.key", "a missing string shows its key");
assert.equal(t("guide.limit"), "Speed limit {limit}", "an unfilled placeholder stays visible");
// Plurals follow Intl.PluralRules.
assert.equal(t("count.collisions", { count: 1 }), "1 collision");
assert.equal(t("count.collisions", { count: 2 }), "2 collisions");
assert.equal(t("count.collisions", { count: 0 }), "0 collisions");
assert.equal(t("photo.timer", { count: 1 }), "Saving in 1 second…");
// Numbers use the page's language.
assert.equal(formatNumber(1500), "1,500");
setLocale("de-DE");
assert.equal(formatNumber(1500.5), "1.500,5");
assert.equal(t("caption.siren", { distance: 1200 }), "Siren, 1.200 m");
setLocale("not a locale!");
assert.equal(formatNumber(2), "2", "a malformed locale keeps the last good one");
setLocale("en-CA");
assert.equal(formatNumber(NaN), "");
// Pseudo-localisation: accents, brackets, about 30% longer, placeholders intact.
const pseudo = pseudoLocalise("Speed limit {limit}");
assert.ok(pseudo.startsWith("[Spéééd".slice(0, 4)) && pseudo.endsWith("]"), pseudo);
assert.ok(pseudo.includes("{limit}") && !/[aeiou]/.test(pseudo.replace("{limit}", "")), pseudo);
assert.ok(pseudo.length >= "Speed limit {limit}".length * 1.2 + 2);
setPseudo(true);
assert.ok(t("guide.limit", { limit: 30 }).includes("30") && t("guide.limit", { limit: 30 }).startsWith("["));
setPseudo(false);

// The spoken status keeps its words and adds the street and heading.
assert.equal(
  statusReadout({ speedMps: 15, limitMps: 50 / 3.6, driver: "MANUAL", street: "W 4th Ave", heading: Math.PI / 2 }),
  "54 kilometres per hour, limit 50, over the limit. Manual driving. On W 4th Ave. Heading north.",
);
assert.equal(compassPoint(0), "east");
assert.equal(compassPoint(Math.PI), "west");
assert.equal(compassPoint(-Math.PI / 2), "south");
assert.equal(compassPoint((3 * Math.PI) / 4), "north-west");
assert.equal(compassPoint(2 * Math.PI + 0.1), "east");
assert.equal(compassPoint(NaN), "");
assert.equal(statusReadout({ heading: NaN }), "No driving status yet.");
// The incidents readout (a second K).
assert.equal(incidentsReadout({}), "No incidents this drive.");
assert.equal(
  incidentsReadout({ collisions: 1, red_lights_run: 2, stop_signs_run: 0, failed_to_yield: 1, off_road_s: 4.4 }, 3),
  "This drive: 1 collision, 3 kerb strikes, 2 red lights run, 1 failure to yield, 4 seconds off the road.",
);
assert.equal(
  incidentsReadout({ off_road_s: 0.4 }),
  "No incidents this drive.",
  "under a second off the road is not read",
);

// The catalog check: every literal t("…") key exists with the placeholders it is given, every
// template prefix t(`prefix.${…}`) has keys, and every key is reachable.
const uiDir = fileURLToPath(new URL("../static/js/ui/", import.meta.url));
const sources = readdirSync(uiDir)
  .filter((f) => f.endsWith(".js"))
  .map((f) => [f, readFileSync(uiDir + f, "utf8")]);
const literal = new Set();
const prefixes = new Set();
for (const [file, text] of sources) {
  for (const m of text.matchAll(/\bt\(\s*"([\w.]+)"\s*(?:,\s*\{([^}]*)\})?/g)) {
    const key = m[1];
    assert.ok(Object.hasOwn(MESSAGES, key), `${file} uses ${key}, which the catalog lacks`);
    literal.add(key);
    if (m[2] != null) {
      const given = m[2]
        .split(",")
        .map((p) => p.trim().split(":")[0].trim())
        .filter(Boolean)
        .sort();
      for (const name of placeholders(key)) assert.ok(given.includes(name), `${file}: ${key} needs {${name}}`);
    }
  }
  // (a key built in a template: t(`turn.${dir}`), or one arm of a ternary: t(on ? `a.${x}` : "b"))
  for (const m of text.matchAll(/`([a-z]+\.[\w.]*)\$\{/g)) prefixes.add(m[1]);
  // (a key kept in a table and passed to t() later, as the incident counts are)
  for (const m of text.matchAll(/"([a-z]+\.[\w.]+)"/g))
    if (Object.hasOwn(MESSAGES, m[1]) && file !== "strings.js") literal.add(m[1]);
  // (a ternary of two literal keys: t(on ? "a" : "b"))
  for (const m of text.matchAll(/\bt\([^()]*\?\s*"([\w.]+)"\s*:\s*"([\w.]+)"/g)) {
    for (const key of [m[1], m[2]]) {
      assert.ok(Object.hasOwn(MESSAGES, key), `${file} uses ${key}, which the catalog lacks`);
      literal.add(key);
    }
  }
}
for (const prefix of prefixes)
  assert.ok(
    Object.keys(MESSAGES).some((key) => key.startsWith(prefix)),
    `no catalog key starts with the template prefix ${prefix}`,
  );
// (keys built from parts elsewhere: `caption.${feedback.caption}` from incidentFeedback's names)
const unused = Object.keys(MESSAGES).filter(
  (key) => !literal.has(key) && ![...prefixes].some((prefix) => prefix && key.startsWith(prefix)),
);
assert.deepEqual(unused, [], `catalog keys nothing uses: ${unused.join(", ")}`);
assert.ok(literal.size >= 30, `the UI reads at least 30 catalog keys (${literal.size})`);

console.log(
  `Strings, plurals, numbers, pseudo-localisation, readouts and the ${Object.keys(MESSAGES).length}-key catalog check passed.`,
);
process.exit(0);
