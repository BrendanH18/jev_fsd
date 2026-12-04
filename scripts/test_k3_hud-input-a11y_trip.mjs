// Display units, the trip computer and directions (ui/units.js, ui/trip-computer.js,
// ui/directions.js) and the guidance wording that takes a unit, without a browser.
// node --experimental-default-type=module scripts/test_k3_hud-input-a11y_trip.mjs
import assert from "./safe_assert.mjs";
import { currentStep, directionsText, routeSteps, routeSummary, stepAction } from "../static/js/ui/directions.js";
import { remainingLine, steadyKmh, thenLine } from "../static/js/ui/guidance.js";
import { cleanStreak, incidentRate, odometerMark, tripStatusLine } from "../static/js/ui/hud-extras.js";
import {
  HARD_BRAKE_MPS2,
  IncidentTally,
  Odometer,
  SPRINT_MPS,
  TripComputer,
  gLine,
  sprintLine,
  tripRows,
  tripText,
} from "../static/js/ui/trip-computer.js";
import {
  formatClockIn,
  formatDistanceIn,
  formatTripDistance,
  limitIn,
  overBy,
  restyleClock,
  setSpeedIn,
  spokenUnit,
  steadySpeed,
  unitLabel,
  unitsPreference,
} from "../static/js/ui/units.js";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};
const memory = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
};
const row = (trip, key, units) => tripRows(trip, units).find(([id]) => id === key)[2];
// Drives `seconds` at a steady speed (or along `speedAt(t)`), in 60 steps a second.
const drive = (trip, seconds, speedAt, options = {}) => {
  const at = typeof speedAt === "function" ? speedAt : () => speedAt;
  for (let i = 0; i < Math.round(seconds * 60); i++)
    trip.sample({ v: at(i / 60), psi: options.psiAt?.(i / 60) ?? 0 }, 1 / 60, options);
};

test("the cluster's figure reads in mph and holds steady as it does in km/h", () => {
  assert.equal(steadySpeed(13.89, null, "kmh"), 50);
  assert.equal(steadySpeed(13.89, null, "mph"), 31);
  assert.equal(steadySpeed(13.75, 31, "mph"), 31); // (30.76 mph: within 0.7 of the shown figure)
  assert.equal(steadySpeed(13.2, 31, "mph"), 30);
  for (const v of [0, 3.3, 13.75, 13.89, 27.6])
    for (const shown of [null, 49, 50]) assert.equal(steadySpeed(v, shown, "kmh"), steadyKmh(v, shown));
  assert.equal(steadySpeed(NaN, 3, "mph"), null);
  assert.equal(unitLabel("mph"), "mph");
  assert.equal(unitLabel("kmh"), "km/h");
  assert.equal(spokenUnit("mph"), "miles per hour");
});

test("the limit sign rounds mph to the nearest 5 and keeps whole km/h", () => {
  assert.equal(limitIn(50 / 3.6, "kmh"), 50);
  assert.equal(limitIn(50 / 3.6, "mph"), 30);
  assert.equal(limitIn(30 / 3.6, "mph"), 20);
  assert.equal(limitIn(100 / 3.6, "mph"), 60);
  assert.equal(limitIn(0, "mph"), null);
  assert.equal(limitIn(NaN, "kmh"), null);
});

test("the set speed and the amount over the limit read in the chosen unit", () => {
  assert.equal(setSpeedIn(13.89, "kmh"), 50);
  assert.equal(setSpeedIn(13.89, "mph"), 30);
  assert.equal(setSpeedIn(0.2, "mph"), null);
  assert.equal(overBy(16, 13.89, "kmh"), 8);
  assert.equal(overBy(16, 13.89, "mph"), 5);
  assert.equal(overBy(13.9, 13.89, "mph"), 1);
});

test("guidance distances read in feet and miles under mph and are unchanged in metric", () => {
  assert.equal(formatDistanceIn(80, "kmh"), "80 m");
  assert.equal(formatDistanceIn(1500, "kmh"), "1.5 km");
  assert.equal(formatDistanceIn(30, "mph"), "100 ft");
  assert.equal(formatDistanceIn(120, "mph"), "400 ft");
  assert.equal(formatDistanceIn(2, "mph"), "10 ft");
  assert.equal(formatDistanceIn(0, "mph"), "0 ft");
  assert.equal(formatDistanceIn(1609.344, "mph"), "1.0 mi");
  assert.equal(formatDistanceIn(400, "mph"), "0.2 mi");
  assert.equal(formatDistanceIn(NaN, "mph"), "–");
  const nav = { next_turn: "left", turn_in_m: 200, remaining_m: 3218.7 };
  assert.equal(remainingLine(nav, { speed: 10, limit: 13.9 }).startsWith("3.2 km total"), true);
  assert.equal(
    remainingLine(nav, { speed: 10, limit: 13.9, format: (m) => formatDistanceIn(m, "mph") }).startsWith(
      "2.0 mi total",
    ),
    true,
  );
  const turns = [
    { dir: "left", at_m: 100 },
    { dir: "right", at_m: 180 },
  ];
  assert.equal(thenLine(turns, 100), "Then turn right 80 m later");
  assert.equal(
    thenLine(turns, 100, undefined, (m) => formatDistanceIn(m, "mph")),
    "Then turn right 260 ft later",
  );
});

test("a 12-hour clock restyles arrival times, and the 24-hour clock is as before", () => {
  assert.equal(formatClockIn(15.5, "24"), "15:30");
  assert.equal(formatClockIn(15.5, "12"), "3:30 pm");
  assert.equal(formatClockIn(0.25, "12"), "12:15 am");
  assert.equal(formatClockIn(12, "12"), "12:00 pm");
  assert.equal(formatClockIn(24.5, "12"), "12:30 am");
  assert.equal(formatClockIn(NaN, "12"), "");
  assert.equal(restyleClock("15:40", "12"), "3:40 pm");
  assert.equal(restyleClock("15:40", "24"), "15:40");
  assert.equal(restyleClock("", "12"), "");
});

test("the unit choice is remembered and refuses an unknown unit", () => {
  const storage = memory();
  const saved = unitsPreference(storage);
  assert.equal(saved.read(), "kmh");
  assert.equal(saved.write("mph"), true);
  assert.equal(unitsPreference(storage).read(), "mph");
  assert.equal(saved.write("knots"), false);
  assert.equal(unitsPreference(storage).read(), "mph");
});

test("the trip computer measures distance and drive time, and skips paused frames", () => {
  const trip = new TripComputer();
  drive(trip, 10, 10);
  assert.equal(Math.round(trip.distance), 100);
  assert.equal(Math.round(trip.time), 10);
  drive(trip, 5, 10, { paused: true });
  assert.equal(Math.round(trip.distance), 100);
  assert.equal(trip.sample({ v: 10, psi: 0 }, 0), false);
  assert.equal(trip.sample({ v: NaN, psi: 0 }, 0.1), false);
  assert.equal(row(trip, "distance", "kmh"), "0.10 km");
  assert.equal(row(trip, "distance", "mph"), "0.06 mi");
  assert.equal(row(trip, "time", "kmh"), "0:10");
});

test("the average and the moving average differ by the time stopped", () => {
  const trip = new TripComputer();
  drive(trip, 10, 10);
  drive(trip, 10, 0);
  assert.equal(Math.round(trip.average), 5);
  assert.equal(Math.round(trip.movingAverage), 10);
  assert.equal(row(trip, "average", "kmh"), "18 km/h");
  assert.equal(row(trip, "moving", "kmh"), "36 km/h");
  assert.equal(row(trip, "moving", "mph"), "22 mph");
});

test("the top speed is the fastest the car went, forwards or backwards", () => {
  const trip = new TripComputer();
  drive(trip, 2, 8);
  drive(trip, 2, 14);
  drive(trip, 2, -3);
  assert.equal(trip.topSpeed, 14);
  assert.equal(row(trip, "top", "kmh"), "50 km/h");
});

test("stops are counted once each after a second at rest, and not before the car has moved", () => {
  const trip = new TripComputer();
  drive(trip, 3, 0);
  assert.equal(trip.stops, 0);
  drive(trip, 3, 8);
  drive(trip, 0.5, 0); // (a pause shorter than a second is not a stop)
  drive(trip, 3, 8);
  drive(trip, 4, 0);
  drive(trip, 3, 8);
  drive(trip, 2, 0);
  assert.equal(trip.stops, 2);
  assert.equal(row(trip, "stopped", "kmh"), "0:09 · 2 stops");
});

test("time over the limit counts past the grace, with its share of the moving time", () => {
  const trip = new TripComputer();
  drive(trip, 10, 14, { limit: 13.9, grace: 1 });
  assert.equal(trip.overTime, 0);
  assert.equal(row(trip, "over", "kmh"), "none");
  drive(trip, 10, 17, { limit: 13.9, grace: 1 });
  assert.equal(Math.round(trip.overTime), 10);
  assert.equal(row(trip, "over", "kmh"), "0:10 · 50%");
  drive(trip, 2, 30, { limit: null });
  assert.equal(Math.round(trip.overTime), 10);
});

test("hard brakes are counted once a press and the hardest is kept", () => {
  const trip = new TripComputer();
  drive(trip, 2, 20);
  drive(trip, 2, (t) => 20 - 6 * t); // (6 m/s², well past the hard-brake mark)
  drive(trip, 2, 8);
  drive(trip, 2, (t) => 8 - 1.5 * t); // (a gentle stop)
  assert.equal(trip.hardBrakes, 1);
  assert.equal(trip.peakBrake > HARD_BRAKE_MPS2 && trip.peakBrake < 6.5, true);
  assert.equal(row(trip, "braking", "kmh").endsWith("1 hard brake"), true);
  // (a jump in speed between frames, as a reset or a vehicle swap makes, sets no peak)
  const jump = new TripComputer();
  jump.sample({ v: 20, psi: 0 }, 1 / 60);
  jump.sample({ v: 0, psi: 0 }, 1 / 60);
  assert.equal(jump.peakBrake, 0);
  assert.equal(jump.hardBrakes, 0);
});

test("the hardest cornering comes from speed and how fast the heading turns", () => {
  const trip = new TripComputer();
  // (10 m/s round a 25 m radius: 0.4 rad/s, 4 m/s², 0.41 g)
  drive(trip, 4, 10, { psiAt: (t) => 0.4 * t });
  assert.equal(Math.abs(trip.peakLateral - 4) < 0.2, true);
  assert.equal(row(trip, "cornering", "kmh"), "0.41 g");
  assert.equal(gLine(trip).includes("g left"), true);
  assert.equal(gLine(new TripComputer()), "steady");
});

test("the share the autopilot drove is by distance", () => {
  const trip = new TripComputer();
  assert.equal(row(trip, "auto", "kmh"), "–");
  drive(trip, 6, 10, { autopilot: true });
  drive(trip, 2, 10);
  assert.equal(row(trip, "auto", "kmh"), "75%");
});

test("the live g line names braking and accelerating", () => {
  const trip = new TripComputer();
  drive(trip, 2, (t) => 3 * t);
  assert.equal(gLine(trip).includes("accelerating"), true);
  drive(trip, 1, (t) => 6 - 4 * t);
  assert.equal(gLine(trip).includes("braking"), true);
});

test("the 0 to 50 km/h sprint is timed from a standstill and keeps the best", () => {
  const trip = new TripComputer();
  assert.equal(sprintLine(trip), "–");
  drive(trip, 1, 0);
  drive(trip, 8, (t) => Math.min(20, 2.5 * t)); // (reaches 13.9 m/s after 5.6 s)
  assert.equal(Math.abs(trip.sprint - SPRINT_MPS / 2.5) < 0.2, true);
  assert.equal(sprintLine(trip), `${trip.sprint.toFixed(1)} s`);
  const first = trip.sprint;
  drive(trip, 2, 0);
  drive(trip, 8, (t) => Math.min(20, 2 * t)); // (a slower run: the best stays)
  assert.equal(trip.sprint > first, true);
  assert.equal(trip.bestSprint, first);
  assert.equal(sprintLine(trip), `${trip.sprint.toFixed(1)} s · best ${first.toFixed(1)} s`);
});

test("the odometer is remembered, written in steps and on flush, and resets", () => {
  const storage = memory();
  const odometer = new Odometer({ storage, everyM: 200 });
  for (let i = 0; i < 19; i++) odometer.add(10);
  assert.equal(storage.map.size, 0); // (190 m: nothing written yet)
  odometer.add(10);
  assert.equal(new Odometer({ storage }).total, 200);
  odometer.add(50);
  assert.equal(new Odometer({ storage }).total, 200);
  odometer.flush();
  assert.equal(new Odometer({ storage }).total, 250);
  assert.equal(odometer.add(-5), false);
  assert.equal(odometer.add(NaN), false);
  odometer.reset();
  assert.equal(new Odometer({ storage }).total, 0);
  assert.equal(formatTripDistance(250, "kmh"), "0.25 km");
  assert.equal(formatTripDistance(123456, "kmh"), "123 km");
  assert.equal(formatTripDistance(-1, "kmh"), "–");
});

test("the clean streak is measured from the incident, apart from the trip", () => {
  const tally = new IncidentTally();
  for (let i = 0; i < 30; i++) tally.note(0, 10);
  assert.equal(tally.note(1, 10), true);
  assert.equal(tally.lastAt, 310);
  for (let i = 0; i < 12; i++) assert.equal(tally.note(1, 10), false);
  assert.equal(cleanStreak(tally.distance, tally.lastAt), "Clean for 120 m since the last incident");
  // (a drive whose counters start again is not an incident)
  assert.equal(tally.note(0, 10), false);
  assert.equal(tally.lastAt, 310);
  assert.equal(tally.note(1, NaN), true);
  assert.equal(tally.distance, 440);
});

test("an odometer mark is named once as each hundred is passed", () => {
  assert.equal(odometerMark(99990, 100010, "kmh"), "100 km");
  assert.equal(odometerMark(100010, 100020, "kmh"), null);
  assert.equal(odometerMark(50, 60, "kmh"), null);
  assert.equal(odometerMark(321860, 321870, "mph"), "200 mi");
});

test("reset clears the trip, and Copy lists every row with the odometer", () => {
  const trip = new TripComputer();
  drive(trip, 10, 10);
  const text = tripText(trip, "kmh", { world: "Vancouver · Kitsilano", odometer: 12345 });
  const lines = text.split("\n");
  assert.equal(lines[0], "Trip · Vancouver · Kitsilano");
  assert.equal(lines.length, tripRows(trip).length + 2);
  assert.equal(lines.at(-1), "Odometer: 12.3 km");
  assert.equal(lines.includes("Distance: 0.10 km"), true);
  trip.reset();
  assert.equal(trip.distance, 0);
  assert.equal(trip.time, 0);
  assert.equal(trip.stops, 0);
});

const TURNS = [
  { dir: "left", at_m: 240, street: "Yew Street" },
  { dir: "roundabout", at_m: 600, exit: 2 },
  { dir: "slight right", at_m: 900, street: " W 4th Avenue " },
  { dir: "none", at_m: 950 },
  { dir: "right", at_m: 5000 },
];

test("directions list every turn with its leg and end at the destination", () => {
  const steps = routeSteps(TURNS, 1200);
  assert.deepEqual(
    steps.map((s) => [s.arrow, s.text, Math.round(s.leg_m)]),
    [
      ["↰", "Turn left onto Yew Street", 240],
      ["↻", "At the roundabout, take the 2nd exit", 360],
      ["↗", "Bear right onto W 4th Avenue", 300],
      ["◎", "Arrive at the destination", 300],
    ],
  );
  assert.deepEqual(
    routeSteps(null, 500).map((s) => s.kind),
    ["arrive"],
  );
  assert.deepEqual(routeSteps(TURNS, 0), []);
  assert.equal(stepAction({ dir: "uturn" }), "Make a U-turn");
  assert.equal(stepAction({ dir: "mystery" }), "Follow the route");
});

test("the step in hand follows the car along the route", () => {
  const steps = routeSteps(TURNS, 1200);
  assert.equal(currentStep(steps, 0), 0);
  assert.equal(currentStep(steps, 238), 0); // (within 3 m of the turn it is still the step in hand)
  assert.equal(currentStep(steps, 250), 1);
  assert.equal(currentStep(steps, 910), 3);
  assert.equal(currentStep(steps, 5000), 3);
  assert.equal(currentStep(steps, NaN), -1);
  assert.equal(currentStep([], 10), -1);
});

test("the route summary gives the length, the turns and the time", () => {
  assert.equal(/^1\.2 km · 3 turns · about \d+ min$/.test(routeSummary(1200, TURNS, { limit: 13.9 })), true);
  assert.equal(
    /^0\.7 mi · 3 turns · about \d+ min$/.test(routeSummary(1200, TURNS, { units: "mph", limit: 13.9 })),
    true,
  );
  assert.equal(routeSummary(300, [], {}).startsWith("300 m · no turns"), true);
  assert.equal(routeSummary(1200, [TURNS[0]], {}).includes("1 turn ·"), true);
  assert.equal(routeSummary(0, TURNS), "");
});

test("directions copy as numbered lines in the chosen unit", () => {
  const steps = routeSteps(TURNS, 1200);
  const text = directionsText(steps, { heading: "Directions · 1.2 km" }).split("\n");
  assert.equal(text[0], "Directions · 1.2 km");
  assert.equal(text[1], "1. In 240 m, turn left onto Yew Street");
  assert.equal(text[4], "4. In 300 m, arrive at the destination");
  assert.equal(directionsText(steps, { units: "mph" }).split("\n")[0], "1. In 0.1 mi, turn left onto Yew Street");
  assert.equal(directionsText([], {}), "");
});

test("the U key's readout gives the distance, the time and the arrival", () => {
  const nav = { remaining_m: 1200, next_turn: "none" };
  assert.equal(
    tripStatusLine(nav, { speed: 10, limit: 13.9, clockHour: 15.5 }),
    "1.2 km left, about 2 min, arriving 15:32.",
  );
  assert.equal(
    tripStatusLine(nav, { speed: 10, limit: 13.9, clockHour: 15.5, units: "mph", clockStyle: "12" }),
    "0.7 mi left, about 2 min, arriving 3:32 pm.",
  );
  assert.equal(tripStatusLine(null), "No route guidance. Set a destination on the map.");
  assert.equal(tripStatusLine({ arrived: true }), "You have arrived.");
  assert.equal(tripStatusLine({ remaining_m: NaN }), "The distance left is not known.");
});

test("the Incidents tab's rate and clean streak wait for enough road", () => {
  assert.equal(incidentRate(3, 2000), "1.5 incidents per km");
  assert.equal(incidentRate(3, 1609.344, "mph"), "3.0 incidents per mile");
  assert.equal(incidentRate(3, 150), "");
  assert.equal(incidentRate(0, 5000), "");
  assert.equal(cleanStreak(1500, 300), "Clean for 1.2 km since the last incident");
  assert.equal(cleanStreak(320, 300), "");
  assert.equal(cleanStreak(NaN, 300), "");
});

console.log(`${passed} checks passed`);
process.exit(0);
