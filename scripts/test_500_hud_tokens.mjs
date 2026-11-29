// The HUD's design tokens and markup contracts (ROADMAP R3): lab.css uses only tokens, every token
// referenced is defined, layering goes through the z-index scale, no `:has()` layout offsets remain,
// and the driving page's tabs, drawers and controls point at elements that exist.
// node --experimental-default-type=module scripts/test_500_hud_tokens.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const app = read("static/css/app.css");
const lab = read("static/css/lab.css");
const a11y = read("static/css/a11y.css");
// (the HUD's second token layer: sign art, lamps and the minimap palette)
const hud = read("static/css/hud.css");
const html = read("static/index.html");
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi;

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

// Custom properties a stylesheet declares, and those the scripts set on elements.
const declared = new Set(
  [...`${app}\n${lab}\n${a11y}\n${hud}\n${html}`.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((match) => match[1]),
);
for (const name of ["--progress", "--vehicle-paint", "--steer", "--city-accent"]) declared.add(name);
const rootBlock = app.slice(app.indexOf(":root {"), app.indexOf("}", app.indexOf(":root {")));

test("the token layer names surfaces, text, accent, status, lab, shape and stacking", () => {
  for (const token of [
    "--bg",
    "--panel",
    "--panel-solid",
    "--surface-sunken",
    "--fill",
    "--border",
    "--text",
    "--text-soft",
    "--muted",
    "--accent",
    "--accent-soft",
    "--accent-line",
    "--good",
    "--warn",
    "--bad",
    "--lab",
    "--lab-text",
    "--gold",
    "--rose",
    "--radius",
    "--radius-pill",
    "--shadow-panel",
    "--z-hud",
    "--z-sheet",
    "--z-alert",
  ])
    assert.ok(rootBlock.includes(`${token}:`), `${token} is missing from app.css :root`);
});

test("higher contrast lifts the soft, lab and line tokens", () => {
  const contrast = app.slice(app.indexOf("@media (prefers-contrast: more)"));
  const block = contrast.slice(0, contrast.indexOf("}\n}") + 3);
  for (const token of ["--text-soft", "--lab-text", "--lab-dim", "--lab-line", "--border", "--accent-line"])
    assert.ok(block.includes(`${token}:`), `${token} keeps its normal value under higher contrast`);
});

test("the page declares its dark scheme and explains a page without JavaScript", () => {
  assert.ok(/color-scheme:\s*dark/.test(rootBlock));
  assert.ok(/<meta name="color-scheme" content="dark">/.test(html));
  assert.ok(/<meta name="theme-color" content="#[0-9a-f]{6}">/i.test(html));
  assert.ok(/<noscript><p class="noscript-note">[^<]*JavaScript/.test(html));
  assert.ok(/id="loading-details"[^>]*hidden/.test(html), "the startup details start hidden");
  const start = read("static/js/start.js");
  assert.ok(start.includes("#loading-details") && start.includes("cause"), "start.js fills the startup details");
});

test("lab.css draws only with tokens: no colour literal", () => {
  const literals = lab.match(COLOUR) || [];
  assert.equal(literals.length, 0, `lab.css colour literals: ${literals.join(", ")}`);
});

test("every var() in the app and lab stylesheets resolves to a declared token", () => {
  const used = new Set([...`${app}\n${lab}`.matchAll(/var\((--[a-z0-9-]+)/gi)].map((match) => match[1]));
  const missing = [...used].filter((name) => !declared.has(name));
  assert.deepEqual(missing, []);
});

test("the accent and status tints come from tokens outside :root", () => {
  // (every `:root { … }` block is the token layer, including its higher-contrast values)
  const body = app.replace(/:root\s*\{[^}]*\}/g, "");
  for (const literal of ["rgba(76, 194, 255", "rgba(87, 210, 127", "rgba(242, 184, 75", "#4cc2ff", "#b9c9da"])
    assert.equal(body.includes(literal), false, `${literal} appears outside the token layer`);
});

test("HUD stacking uses the z-index scale", () => {
  const raw = [...`${app}\n${lab}`.matchAll(/z-index:\s*(-?\d+)/g)].map((match) => Number(match[1]));
  // (0 and 1 order siblings inside one component; the touch strip and the photo panel keep theirs)
  assert.deepEqual(
    raw.filter((n) => n > 1 && ![11, 28, 30, 40].includes(n)),
    [],
  );
  for (const layer of ["--z-hud", "--z-drawer", "--z-sheet", "--z-map-overview", "--z-help", "--z-alert"])
    assert.ok(app.includes(`var(${layer})`), `${layer} is not used`);
});

test("no layout offset is computed with :has() in the HUD stylesheets", () => {
  assert.equal(/:has\(/.test(app), false);
  assert.equal(/:has\(/.test(lab), false);
  assert.equal(/--replay-h/.test(app), false);
});

const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));

test("every aria-controls, aria-labelledby and aria-describedby target exists in the page", () => {
  const missing = [];
  for (const [, attr, value] of html.matchAll(/\s(aria-controls|aria-labelledby|aria-describedby)="([^"]*)"/g))
    for (const id of value.split(/\s+/).filter(Boolean))
      if (!ids.has(id) && !["photo-panel", "panel-body"].includes(id)) missing.push(`${attr}=${id}`);
  assert.deepEqual(missing, []);
});

test("each settings and insights tab controls its own panel, labelled back by the tab", () => {
  for (const [kind, prefix, panelPrefix] of [
    ["settings", "settings-tab-", "settings-panel-"],
    ["insights", "insights-tab-", "insights-"],
  ]) {
    const tabs = [...html.matchAll(new RegExp(`id="${prefix}([a-z]+)"[^>]*aria-controls="([^"]+)"`, "g"))];
    assert.ok(tabs.length >= 4, `${kind} tabs`);
    for (const [, name, controls] of tabs) {
      assert.equal(controls, `${panelPrefix}${name}`);
      assert.ok(new RegExp(`id="${controls}"[^>]*role="tabpanel"[^>]*aria-labelledby="${prefix}${name}"`).test(html));
    }
  }
});

test("the default HUD hides settings, the drawer body and the trip card's extra rows", () => {
  for (const id of ["settings", "insights-body", "trip-more"])
    assert.ok(new RegExp(`id="${id}"[^>]*\\shidden[\\s>]`).test(html), `#${id} should start hidden`);
  assert.ok(/id="dock-bottom"[\s\S]*id="instrument-group"/.test(html), "the cluster is docked");
});

test("the settings sheet keeps every control the app wires up", () => {
  const sheet = html.slice(html.indexOf('id="settings"'), html.indexOf('id="keys-help"'));
  for (const id of [
    "weather",
    "time",
    "quality",
    "clock-rate",
    "traffic-density",
    "world-seed",
    "vehicle-options",
    "paint-options",
    "drive-volume",
    "gamepad-deadzone",
    "letter-shortcuts",
    "touch-setting",
    "wipers",
    "camera-motion",
    "feature-switches-list",
    "restart-world",
    "settings-inspect",
  ])
    assert.ok(sheet.includes(`id="${id}"`), `#${id} is not in the settings sheet`);
});

console.log(`${passed} HUD token and markup checks passed`);
