// Route guidance and cluster readouts (ui/guidance.js): arrival estimates, turn wording, the speeding
// levels, the steady speed figure, the set speed and limit changes, without a browser.
// node --experimental-default-type=module scripts/test_k2_hud-ui_guidance.mjs
import assert from "node:assert/strict";
import {
  arrivalClock,
  compassPoint,
  etaSeconds,
  formatEta,
  limitChange,
  ordinal,
  remainingLine,
  roundaboutAction,
  setSpeedKmh,
  speedingLevel,
  steadyKmh,
  thenLine,
  turnApproach,
  turnImminent,
} from "../static/js/ui/guidance.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

test("the arrival estimate blends speed with most of the limit and never assumes walking pace", () => {
  assert.equal(Math.round(etaSeconds(1000, 10, 13.9)), 109);
  // (stopped at a light, the estimate still uses most of the limit)
  assert.equal(Math.round(etaSeconds(1000, 0, 13.9)), Math.round(1000 / 4.17));
  assert.equal(etaSeconds(500, 0, null), 125);
  assert.equal(etaSeconds(0, 5, 10), 0);
  assert.equal(etaSeconds(-1, 5, 10), null);
  assert.equal(etaSeconds(Number.NaN, 5, 10), null);
  // (reversing counts as moving, at its speed)
  assert.equal(etaSeconds(1000, -10, 13.9), etaSeconds(1000, 10, 13.9));
});

test("arrival times read in minutes, hours and minutes, or less than a minute", () => {
  assert.equal(formatEta(30), "<1 min");
  assert.equal(formatEta(109), "2 min");
  assert.equal(formatEta(3600), "1 h 00 min");
  assert.equal(formatEta(5400), "1 h 30 min");
  assert.equal(formatEta(Number.NaN), "");
  assert.equal(formatEta(-5), "");
});

test("the arrival clock adds the estimate to the world clock and wraps past midnight", () => {
  assert.equal(arrivalClock(15.5, 600), "15:40");
  assert.equal(arrivalClock(23.9, 720), "00:06");
  assert.equal(arrivalClock(null, 600), "");
  assert.equal(arrivalClock(12, null), "");
});

test("roundabout exits use ordinals", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "103rd",
  ]);
  assert.equal(ordinal(0), "");
  assert.equal(roundaboutAction(2), "At the roundabout, take the 2nd exit");
  assert.equal(roundaboutAction("3"), "At the roundabout, take the 3rd exit");
  assert.equal(roundaboutAction(null), "Enter the roundabout");
});

test("a turn is now within 30 m or three seconds, and the approach bar spans the last 300 m", () => {
  assert.equal(turnImminent(25, 2), true);
  assert.equal(turnImminent(45, 10), false);
  assert.equal(turnImminent(45, 16), true);
  assert.equal(turnImminent(Number.NaN, 10), false);
  assert.equal(turnApproach(400), null);
  assert.equal(turnApproach(300), 0);
  assert.equal(turnApproach(75), 0.75);
  assert.equal(turnApproach(0), 1);
  assert.equal(turnApproach(-1), null);
});

test("speeding is amber past the grace and red more than 10 km/h over", () => {
  assert.equal(speedingLevel(13.9, 13.9, 0.5), "");
  assert.equal(speedingLevel(14.6, 13.9, 0.5), "over");
  assert.equal(speedingLevel(13.9 + 11 / 3.6, 13.9, 0.5), "well-over");
  assert.equal(speedingLevel(-20, 13.9, 0.5), "well-over");
  assert.equal(speedingLevel(20, null, 0.5), "");
  assert.equal(speedingLevel(Number.NaN, 13.9, 0.5), "");
});

test("the shown speed holds until it moves 0.7 km/h past the figure", () => {
  const kmh = (v) => v / 3.6;
  assert.equal(steadyKmh(kmh(49.6), null), 50);
  assert.equal(steadyKmh(kmh(49.4), 50), 50);
  assert.equal(steadyKmh(kmh(50.6), 50), 50);
  assert.equal(steadyKmh(kmh(50.8), 50), 51);
  assert.equal(steadyKmh(kmh(48.9), 50), 49);
  assert.equal(steadyKmh(Number.NaN, 50), null);
});

test("the set speed rounds to 5 km/h and hides below walking pace", () => {
  assert.equal(setSpeedKmh(13.9), 50);
  assert.equal(setSpeedKmh(8.4), 30);
  assert.equal(setSpeedKmh(1), 5);
  assert.equal(setSpeedKmh(0.3), null);
  assert.equal(setSpeedKmh(null), null);
});

test("a limit change needs two known, different limits", () => {
  assert.deepEqual(limitChange(13.9, 8.33), { from: 50, to: 30 });
  assert.equal(limitChange(13.9, 13.9), null);
  assert.equal(limitChange(undefined, 13.9), null);
  assert.equal(limitChange(13.9, null), null);
});

test("the guidance line adds the time to go to the route left", () => {
  assert.equal(
    remainingLine({ next_turn: "left", remaining_m: 999 }, { speed: 10, limit: 13.9 }),
    "1.0 km total · 2 min",
  );
  assert.equal(remainingLine({ next_turn: "none", remaining_m: 250 }, { speed: 10, limit: 13.9 }), "<1 min");
  assert.equal(remainingLine({ arrived: true, remaining_m: 2 }), "");
  assert.equal(remainingLine(null), "");
});

test("the heading reads as one of eight compass points", () => {
  assert.equal(compassPoint(0), "E");
  assert.equal(compassPoint(Math.PI / 2), "N");
  assert.equal(compassPoint(Math.PI), "W");
  assert.equal(compassPoint(-Math.PI / 2), "S");
  assert.equal(compassPoint(Math.PI / 4), "NE");
  assert.equal(compassPoint((3 * Math.PI) / 4), "NW");
  assert.equal(compassPoint(5 * Math.PI), "W");
  assert.equal(compassPoint(undefined), "");
});

test("a turn close behind the next one is named under it", () => {
  const turns = [
    { dir: "left", at_m: 200 },
    { dir: "right", at_m: 280 },
    { dir: "roundabout", at_m: 520 },
  ];
  assert.equal(thenLine(turns, 200), "Then turn right 80 m later");
  // (the gap reads to 10 m, and a turn right behind the next one says so)
  assert.equal(thenLine([{ dir: "left", at_m: 254 }], 200), "Then turn left 50 m later");
  assert.equal(thenLine([{ dir: "left", at_m: 210 }], 200), "Then turn left straight after");
  assert.equal(thenLine(turns, 280), "");
  assert.equal(thenLine(turns, 280, 300), "Then the roundabout 240 m later");
  assert.equal(thenLine([{ dir: "future", at_m: 230 }], 200), "");
  assert.equal(thenLine(null, 200), "");
  assert.equal(thenLine(turns, Number.NaN), "");
});

console.log(`${passed} passed`);
