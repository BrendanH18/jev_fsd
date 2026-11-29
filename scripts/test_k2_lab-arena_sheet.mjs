// The examiner's sheet (ui/road-test.js examinerSheet) draws the second-thousand batch's additions
// (lab-arena): the demerit allowance meter, the clean categories and the Copy and Print buttons, while
// its verdict stays the examiner's own. A minimal DOM stub; no browser.
// node --experimental-default-type=module scripts/test_k2_lab-arena_sheet.mjs
import assert from "node:assert/strict";
import { test } from "node:test";

class Element {
  constructor(tag = "", text = "") {
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
  }
  get textContent() {
    return this.text + this.children.map((child) => child.textContent).join("");
  }
  setAttribute(k, v) {
    this.attributes[k] = v;
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
  append(child) {
    this.children.push(child);
  }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const hit = child.find?.(predicate);
      if (hit) return hit;
    }
    return null;
  }
}
globalThis.Node = Element;
globalThis.document = {
  querySelector: () => null,
  createElement: (tag) => new Element(tag),
  createTextNode: (text) => new Element("#text", text),
};
const { examine } = await import("../static/js/lab/examiner.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { examinerSheet } = await import("../static/js/ui/road-test.js");

const test0 = ROAD_TESTS[0];
const arrived = {
  status: "arrived",
  parking: { result: "parked", within_kerb: true },
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  resets: 0,
  incidents: [],
  config: { version: test0.version || 1 },
};
const event = (type, at_s = 1) => ({ type, at_s, at_m: 10, message: type });

test("A clean sheet shows its allowance to spare, every category clean, and the actions", () => {
  const node = examinerSheet(test0, arrived, () => new Element("li"));
  const sheet = examine(test0, arrived);
  assert.equal(sheet.pass, true);
  assert.match(node.textContent, new RegExp(`${sheet.max_demerits} demerits to spare`));
  assert.match(node.textContent, /Clean: /);
  const meter = node.find((n) => n.tag === "meter");
  assert.equal(meter.attributes.value, 0);
  assert.equal(meter.attributes.max, sheet.max_demerits);
  for (const label of ["Copy sheet", "Print sheet"]) {
    const button = node.find((n) => n.tag === "button" && n.textContent === label);
    assert.ok(button, label);
    assert.equal(typeof button.listeners.click, "function");
  }
});

test("Past the allowance the meter stops at its end and the sheet says by how much", () => {
  const report = {
    ...arrived,
    speeding_s: 9,
    close_following_s: 12,
    // (as scripts/test_5k_lab_examiner.mjs: repeated errors add up to three demerits each)
    incidents: Array.from({ length: 3 }, () => event("lane_position")).concat(
      Array.from({ length: 3 }, () => event("turn_no_signal")),
    ),
  };
  const sheet = examine(test0, report);
  assert.ok(sheet.demerits > sheet.max_demerits, String(sheet.demerits));
  const node = examinerSheet(test0, report, () => new Element("li"));
  assert.match(node.textContent, new RegExp(`${sheet.demerits - sheet.max_demerits} over the allowance`));
  assert.equal(node.find((n) => n.tag === "meter").attributes.value, sheet.max_demerits);
  // (the verdict is the examiner's)
  assert.equal(node.attributes["data-result"], sheet.pass ? "pass" : "fail");
});
