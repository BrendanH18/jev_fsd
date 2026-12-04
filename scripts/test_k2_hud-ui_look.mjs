// The HUD's look (ui/hud-look.js): size, panels and theme as remembered display preferences on <html>,
// the system theme followed live, and the browser toolbar colour, with fake elements and storage.
// node --experimental-default-type=module scripts/test_k2_hud-ui_look.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  HUD_SCALES,
  HUD_SURFACES,
  HUD_THEMES,
  LOOK_DEFAULTS,
  THEME_COLOURS,
  applyStoredLook,
  bindHudLook,
  lookAttributes,
  resolveTheme,
} from "../static/js/ui/hud-look.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

const element = (attrs = {}) => ({
  attrs: { ...attrs },
  getAttribute(name) {
    return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
  },
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  },
});
const select = (value) => {
  const listeners = [];
  return {
    value,
    addEventListener: (type, fn) => type === "change" && listeners.push(fn),
    change(next) {
      this.value = next;
      for (const fn of listeners) fn();
    },
  };
};
const storage = () => {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
};
const page = () => {
  const metas = { "theme-color": element({ content: "#0b0e13" }), "color-scheme": element({ content: "dark" }) };
  const root = element();
  root.ownerDocument = { querySelector: (sel) => metas[/name="([^"]+)"/.exec(sel)?.[1]] ?? null };
  return { root, metas };
};
const media = (matches) => {
  const listeners = [];
  return {
    matches,
    addEventListener: (_type, fn) => listeners.push(fn),
    flip(next) {
      this.matches = next;
      for (const fn of listeners) fn();
    },
  };
};

test("the choices and their defaults", () => {
  assert.deepEqual([...HUD_SCALES], ["compact", "standard", "large"]);
  assert.deepEqual([...HUD_SURFACES], ["glass", "solid"]);
  assert.deepEqual([...HUD_THEMES], ["dark", "light", "system", "daylight"]);
  assert.deepEqual({ ...LOOK_DEFAULTS }, { scale: "standard", surface: "glass", theme: "dark" });
});

test("Match system follows the colour-scheme preference; dark and light are fixed", () => {
  assert.equal(resolveTheme("system", true), "light");
  assert.equal(resolveTheme("system", false), "dark");
  assert.equal(resolveTheme("light", false), "light");
  assert.equal(resolveTheme("dark", true), "dark");
  assert.equal(resolveTheme("purple", true), "dark");
  assert.deepEqual(lookAttributes({ scale: "huge", surface: "solid", theme: "system" }, true), {
    "data-hud-scale": "standard",
    "data-hud-surface": "solid",
    "data-hud-theme": "light",
  });
});

test("binding applies the remembered look, and a change is saved and applied at once", () => {
  const { root, metas } = page();
  const store = storage();
  store.setItem("jev-fsd-ui-hud-scale", '"large"');
  const selects = { scale: select(""), surface: select(""), theme: select("") };
  const look = bindHudLook({ selects, storage: store, root, matchMedia: () => media(false) });
  assert.equal(root.getAttribute("data-hud-scale"), "large");
  assert.equal(root.getAttribute("data-hud-theme"), "dark");
  assert.equal(selects.scale.value, "large");
  selects.theme.change("light");
  assert.equal(root.getAttribute("data-hud-theme"), "light");
  assert.equal(store.getItem("jev-fsd-ui-hud-theme"), '"light"');
  assert.equal(metas["theme-color"].getAttribute("content"), THEME_COLOURS.light);
  assert.equal(metas["color-scheme"].getAttribute("content"), "light");
  // (an invalid value from a script is ignored)
  selects.surface.change("neon");
  assert.equal(root.getAttribute("data-hud-surface"), "glass");
  assert.equal(store.getItem("jev-fsd-ui-hud-surface"), null);
  assert.deepEqual(look.get(), { scale: "large", surface: "glass", theme: "light" });
});

test("Match system changes with the system setting while it is chosen", () => {
  const { root } = page();
  const system = media(false);
  const selects = { theme: select("") };
  bindHudLook({ selects, storage: storage(), root, matchMedia: () => system });
  selects.theme.change("system");
  assert.equal(root.getAttribute("data-hud-theme"), "dark");
  system.flip(true);
  assert.equal(root.getAttribute("data-hud-theme"), "light");
  selects.theme.change("dark");
  system.flip(false);
  system.flip(true);
  assert.equal(root.getAttribute("data-hud-theme"), "dark");
});

test("reset returns every choice to its default and forgets it", () => {
  const { root } = page();
  const store = storage();
  const selects = { scale: select(""), surface: select(""), theme: select("") };
  const look = bindHudLook({ selects, storage: store, root, matchMedia: () => media(false) });
  selects.scale.change("compact");
  selects.surface.change("solid");
  look.reset();
  assert.deepEqual(look.get(), { ...LOOK_DEFAULTS });
  assert.equal(root.getAttribute("data-hud-scale"), "standard");
  assert.equal(selects.surface.value, "glass");
  assert.equal(store.map.size, 0);
});

test("binding survives a page without media queries or a root", () => {
  assert.doesNotThrow(() => bindHudLook({ storage: storage(), root: null, matchMedia: () => null }));
});

test("start.js applies the remembered look before the app binds it", () => {
  const { root, metas } = page();
  const store = storage();
  store.setItem("jev-fsd-ui-hud-theme", '"system"');
  store.setItem("jev-fsd-ui-hud-scale", '"compact"');
  store.setItem("jev-fsd-ui-hud-surface", '"neon"');
  const attributes = applyStoredLook({ storage: store, root, matchMedia: () => media(true) });
  assert.deepEqual(attributes, {
    "data-hud-scale": "compact",
    "data-hud-surface": "glass",
    "data-hud-theme": "light",
  });
  assert.equal(root.getAttribute("data-hud-theme"), "light");
  assert.equal(metas["theme-color"].getAttribute("content"), THEME_COLOURS.light);
  assert.equal(metas["color-scheme"].getAttribute("content"), "light");
  // (nothing stored: the defaults, and no root is no harm)
  const plain = page();
  applyStoredLook({ storage: storage(), root: plain.root, matchMedia: () => null });
  assert.equal(plain.root.getAttribute("data-hud-theme"), "dark");
  assert.equal(applyStoredLook({ storage: storage(), root: null }), null);
  const start = readFileSync(new URL("../static/js/start.js", import.meta.url), "utf8");
  assert.ok(start.indexOf("applyStoredLook") < start.indexOf('import("./main.js")'));
});

console.log(`${passed} passed`);
