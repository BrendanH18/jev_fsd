// The minimap's pure helpers (render/minimap.js): the themed palette, the nearest named street for the
// full map's readout and the route still ahead of the car; and that hud.css defines every token the
// palette reads, in both HUD themes.
// node --experimental-default-type=module scripts/test_k2_hud-ui_minimap.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cumulative } from "../static/js/map/mapdata.js";
import { MAP_PALETTE, nearestStreet, readPalette, routeAhead, spotLine } from "../static/js/render/minimap.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test("the dark palette keeps the minimap's established colours", () => {
  // (the renderer regressions check these exact pixels)
  assert.equal(MAP_PALETTE.route, "#4cc2ff");
  assert.equal(MAP_PALETTE.routeHalo, "#11263b");
  assert.equal(MAP_PALETTE.destination, "#57d27f");
  assert.equal(MAP_PALETTE.traffic, "#ffd166");
  assert.equal(MAP_PALETTE.park, "#253b31");
  assert.equal(MAP_PALETTE.water, "#213b51");
  assert.equal(MAP_PALETTE.major, "#586275");
  assert.equal(MAP_PALETTE.egoOutline, "#102530");
});

test("a style's tokens replace palette colours, and blank or missing tokens keep the default", () => {
  const style = {
    getPropertyValue: (name) => ({ "--map-park": " #cfe4d3 ", "--accent": "#0a6fa8", "--map-water": "" })[name] ?? "",
  };
  const palette = readPalette(style);
  assert.equal(palette.park, "#cfe4d3");
  assert.equal(palette.route, "#0a6fa8");
  assert.equal(palette.ego, "#0a6fa8");
  assert.equal(palette.water, MAP_PALETTE.water);
  assert.deepEqual(readPalette(null), { ...MAP_PALETTE });
});

test("hud.css defines every token the palette reads, for both HUD themes", () => {
  const css = readFileSync(new URL("../static/css/hud.css", import.meta.url), "utf8");
  const minimap = readFileSync(new URL("../static/js/render/minimap.js", import.meta.url), "utf8");
  const tokens = [...minimap.matchAll(/"(--map-[a-z-]+)"/g)].map((m) => m[1]);
  assert.ok(tokens.length >= 18);
  const light = css.slice(css.indexOf(':root[data-hud-theme="light"] {'));
  const lightBlock = light.slice(0, light.indexOf("}"));
  for (const token of tokens) {
    assert.ok(new RegExp(`${token}:`).test(css), `${token} is not defined`);
    assert.ok(
      lightBlock.includes(`${token}:`) || new RegExp(`data-hud-theme="light"\\] \\{ ${token}:`).test(css),
      `${token} has no light value`,
    );
  }
});

const edges = new Map([
  [
    "a",
    {
      name: "West 4th Avenue",
      pts: [
        [0, 0],
        [100, 0],
      ],
    },
  ],
  [
    "b",
    {
      name: "Yew Street",
      pts: [
        [50, -50],
        [50, 50],
      ],
    },
  ],
  [
    "c",
    {
      name: "",
      pts: [
        [0, 10],
        [100, 10],
      ],
    },
  ],
]);

test("the full map names the nearest named street within reach", () => {
  assert.equal(nearestStreet(edges, 20, 3), "West 4th Avenue");
  assert.equal(nearestStreet(edges, 52, 30), "Yew Street");
  // (an unnamed edge is never the answer, even when nearest)
  assert.equal(nearestStreet(edges, 20, 9), "West 4th Avenue");
  assert.equal(nearestStreet(edges, 500, 500), "");
  assert.equal(nearestStreet(edges, 500, 0, 1000), "West 4th Avenue");
  assert.equal(nearestStreet(null, 0, 0), "");
});

test("the full map's readout adds the straight-line distance from the car", () => {
  assert.equal(spotLine("Yew Street", 417), "Destination near Yew Street · 420 m away");
  assert.equal(spotLine("Yew Street", 3), "Destination near Yew Street · 10 m away");
  assert.equal(spotLine("", 1260), "Destination off the street grid · 1.3 km away");
  assert.equal(spotLine("Yew Street", null), "Destination near Yew Street");
  assert.equal(spotLine("Yew Street", Number.NaN), "Destination near Yew Street");
});

test("the route ahead starts at the car's place on it and keeps the points still to come", () => {
  const pts = [
    [0, 0],
    [10, 0],
    [10, 10],
    [20, 10],
  ];
  const cum = cumulative(pts);
  assert.deepEqual(routeAhead(pts, cum, 15), [
    [10, 5],
    [10, 10],
    [20, 10],
  ]);
  assert.equal(routeAhead(pts, cum, 0), pts);
  assert.deepEqual(routeAhead(pts, cum, 40), [[20, 10]]);
  assert.equal(routeAhead(pts, cum.slice(1), 5), null);
  assert.equal(routeAhead(pts, cum, Number.NaN), null);
});

console.log(`${passed} passed`);
