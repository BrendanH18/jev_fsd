// Node 22: node --experimental-default-type=module scripts/test_k3_sim-brain_drivelog.mjs
// The drive recorder (static/js/sim/drive-log.js) and the cross-engine comparison tools
// (static/js/sim/digest-log.js): a logged city drive against its unlogged twin, each reading of the log on
// that drive and on a crafted one, and digest logs and first differences on twin and altered Worlds.
import { performance } from "node:perf_hooks";
import assert from "./safe_assert.mjs";
const { drive, run, state, started } = await import("./k2_sim_brain_fixture.mjs");
const { DriveLog, compareDriveLogs, DRIVE_LOG_COLUMNS, DRIVE_LOG_FORMAT } = await import(
  "../static/js/sim/drive-log.js"
);
const d = await import("../static/js/sim/digest-log.js");
const { NearMissLog } = await import("../static/js/sim/near-miss-log.js");
const { worldDigest } = await import("../static/js/sim/determinism.js");

let checks = 0;
const test = async (name, fn) => {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
};

// A World-shaped object for crafted logs: only what DriveLog.sample reads.
const fake = (t, tick, v, extra = {}) => ({
  t,
  tick,
  ego: { x: extra.x ?? t * 10, y: extra.y ?? 0, psi: extra.psi ?? 0, v },
  violations: extra.violations ?? { collisions: 0, red_lights_run: 0 },
  events: extra.events ?? [],
  _road: extra.road ?? { limit: 10, on_road: true, distance_to_road: 0 },
});
// 10 Hz for `speeds.length` samples.
function crafted(speeds, each = () => ({})) {
  const log = new DriveLog();
  let x = 0;
  speeds.forEach((v, i) => {
    x += v * 0.1;
    log.sample(fake(i * 0.1, i, v, { x, ...each(i) }));
  });
  return log;
}

const logged = drive(),
  plain = drive();
const log = new DriveLog();
const misses = new NearMissLog({ reachM: 6 });
const digests = new d.DigestLog({ every: 30, parts: true }),
  twinDigests = new d.DigestLog({ every: 30, parts: true });
await run(logged, 25, () => {
  log.sample(logged.world);
  misses.note(logged.world);
  digests.note(logged.world);
});
await run(plain, 25, () => {
  twinDigests.note(plain.world);
});

await test("a logged drive plays out as its unlogged twin", () => {
  assert.equal(state(logged), state(plain));
  assert.equal(log.size, 25 * 60);
  assert.equal(log.dropped, 0);
  assert.ok(Math.abs(log.duration - (25 - 1 / 60)) < 1e-6, `${log.duration} s`);
  // (the same tick twice is recorded once)
  assert.equal(log.sample(logged.world), false);
  assert.equal(log.size, 25 * 60);
});

await test("rows carry the car's pose, the limit and the distance off the road at each tick", () => {
  const rows = log.rows();
  assert.deepEqual(Object.keys(rows[0]), [...DRIVE_LOG_COLUMNS]);
  const last = rows.at(-1);
  assert.equal(last.tick, logged.world.tick);
  assert.equal(last.x, logged.world.ego.x);
  assert.equal(last.v, logged.world.ego.v);
  assert.ok(rows.every((row) => row.limit > 0 && row.off_road_m === 0));
  for (let i = 1; i < rows.length; i++) assert.equal(rows[i].tick, rows[i - 1].tick + 1);
  // (copies: changing one changes nothing in the log)
  rows[0].x = 1e9;
  assert.notEqual(log.rows()[0].x, 1e9);
});

await test("kinematics measures the distance, the time standing and the peaks", () => {
  const k = log.kinematics();
  assert.equal(k.samples, 1500);
  assert.ok(k.distance_m > 30 && k.distance_m < 25 * 20, `${k.distance_m} m`);
  assert.ok(Math.abs(k.moving_s + k.standing_s - k.duration_s) < 0.02);
  assert.ok(k.max_speed_mps > 3 && k.max_speed_mps < 20);
  assert.ok(k.peak_accel_mps2 > 0.3 && k.peak_accel_mps2 < 8 && k.peak_brake_mps2 < 15);
  assert.ok(k.mean_moving_speed_mps >= k.mean_speed_mps);
  console.log(`  ${JSON.stringify(k)}`);
  // A crafted drive: 2 s at 5 m/s, then stopped for 3 s.
  const c = crafted([...Array(21).fill(5), ...Array(30).fill(0)]).kinematics();
  assert.ok(Math.abs(c.distance_m - 10) < 0.01, `${c.distance_m}`);
  assert.equal(c.standing_s, 3);
  assert.equal(c.max_speed_mps, 5);
  assert.equal(c.peak_brake_mps2, 50);
  assert.throws(() => log.kinematics({ standingMps: -1 }), /standingMps/);
});

await test("stops lists where the car stood still, for how long", () => {
  const c = crafted([...Array(10).fill(4), ...Array(25).fill(0), ...Array(10).fill(4), ...Array(5).fill(0)]);
  const stops = c.stops({ minS: 1 });
  assert.equal(stops.length, 1);
  assert.equal(stops[0].from_s, 1);
  assert.equal(stops[0].seconds, 2.4);
  assert.equal(c.stops({ minS: 0 }).length, 2);
  for (const stop of log.stops()) assert.ok(stop.seconds >= 1);
  assert.throws(() => c.stops({ minS: NaN }), /minS/);
});

await test("hardBrakes finds braking over a threshold with its peak and the speed it took off", () => {
  // 10 m/s, then 6 m/s^2 for one second, then steady at 4 m/s
  const speeds = [
    ...Array(10).fill(10),
    ...Array.from({ length: 10 }, (_, i) => 10 - 0.6 * (i + 1)),
    ...Array(10).fill(4),
  ];
  const c = crafted(speeds);
  const brakes = c.hardBrakes({ decel: 3.5 });
  assert.equal(brakes.length, 1);
  assert.ok(Math.abs(brakes[0].peak_mps2 - 6) < 0.01);
  assert.equal(brakes[0].from_mps, 10);
  assert.equal(brakes[0].to_mps, 4);
  assert.equal(c.hardBrakes({ decel: 7 }).length, 0);
  assert.throws(() => c.hardBrakes({ decel: 0 }), /above 0/);
  assert.ok(Array.isArray(log.hardBrakes()));
});

await test("reversing, speeding and offRoad find their stretches", () => {
  const c = crafted([3, 3, 3, -1, -1, -1, -1, 3, 14, 14, 14, 3, 3], (i) =>
    i >= 11 ? { road: { limit: 10, on_road: false, distance_to_road: 1.5 + i / 10 } } : {},
  );
  const back = c.reversing();
  assert.equal(back.length, 1);
  assert.equal(back[0].from_s, 0.3);
  assert.ok(Math.abs(back[0].distance_m - 0.4) < 0.01);
  const fast = c.speeding();
  assert.equal(fast.length, 1);
  assert.equal(fast[0].limit_mps, 10);
  assert.equal(fast[0].peak_over_mps, 4);
  assert.equal(c.speeding({ marginMps: 5 }).length, 0);
  const off = c.offRoad();
  assert.equal(off.length, 1);
  assert.equal(off[0].max_distance_m, 2.7);
  assert.equal(log.offRoad().length, 0);
  assert.equal(log.reversing().length, 0);
});

await test("counterTimeline says which counter changed when, and eventLog keeps each step's events", () => {
  const c = new DriveLog();
  c.sample(fake(0, 0, 5));
  c.sample(
    fake(0.1, 1, 5, {
      violations: { collisions: 0, red_lights_run: 1 },
      events: [{ type: "red_light", id: "sig3", lane: { big: true } }],
    }),
  );
  c.sample(fake(0.2, 2, 5, { violations: { collisions: 1, red_lights_run: 1, off_road_s: 0.1 } }));
  const all = c.counterTimeline();
  assert.deepEqual(
    all.map((x) => [x.t, x.counter, x.from, x.to]),
    [
      [0.1, "red_lights_run", 0, 1],
      [0.2, "collisions", 0, 1],
      [0.2, "off_road_s", 0, 0.1],
    ],
  );
  assert.equal(c.counterTimeline({ counter: "collisions" }).length, 1);
  const events = c.eventLog();
  assert.deepEqual(events, [{ t: 0.1, tick: 1, type: "red_light", id: "sig3" }]);
  assert.equal(c.eventLog({ type: "stop_sign" }).length, 0);
  assert.throws(() => c.counterTimeline({ counter: 3 }), /counter's name/);
  // The live drive: every change it logged is a rise in a counter the World has, and they add up.
  const totals = {};
  for (const change of log.counterTimeline()) {
    assert.ok(Object.hasOwn(logged.world.violations, change.counter));
    totals[change.counter] = change.to;
  }
  for (const [name, value] of Object.entries(totals)) assert.equal(logged.world.violations[name], value);
});

await test("at gives the pose between two samples, path the line driven and window the seconds round a moment", () => {
  const c = crafted(Array(21).fill(5));
  const mid = c.at(0.55);
  assert.ok(Math.abs(mid.x - (0.5 + 5 * 0.55)) < 1e-9, `${mid.x}`);
  assert.equal(c.at(-1), null);
  assert.equal(c.at(99), null);
  assert.throws(() => c.at("now"), /sim time/);
  const line = c.path({ everyM: 2 });
  assert.ok(line.length >= 5 && line.length <= 7, `${line.length} points`);
  assert.equal(line.at(-1).t, 2);
  const live = log.path({ everyM: 5 });
  assert.ok(live.length > 5 && live.length < log.size);
  const part = log.window(10, 12);
  assert.ok(part.size >= 119 && part.size <= 121, `${part.size}`);
  assert.ok(part.rows().every((row) => row.t >= 10 && row.t <= 12));
  assert.throws(() => log.window(5, 1), /start is after the end/);
});

await test("the log exports to CSV and JSON and reads back the same", () => {
  const csv = log.toCSV().split("\n");
  assert.equal(csv[0], DRIVE_LOG_COLUMNS.join(","));
  assert.equal(csv.length, log.size + 2);
  assert.equal(csv[1].split(",").length, DRIVE_LOG_COLUMNS.length);
  const saved = JSON.parse(JSON.stringify(log.export()));
  assert.equal(saved.format, DRIVE_LOG_FORMAT);
  const back = DriveLog.fromExport(saved);
  assert.equal(back.size, log.size);
  assert.equal(compareDriveLogs(log, back), null);
  assert.equal(JSON.stringify(back.kinematics()), JSON.stringify(log.kinematics()));
  assert.equal(back.counterTimeline().length, log.counterTimeline().length);
  assert.throws(() => DriveLog.fromExport({ format: "something else" }), /Not a drive log export/);
  assert.throws(() => DriveLog.fromExport({ ...saved, version: 99 }), /version 99 is not supported/);
  assert.throws(() => DriveLog.fromExport({ ...saved, rows: [[0, 0, 0]] }), /row 0 does not have 8 values/);
  assert.throws(
    () => DriveLog.fromExport({ ...saved, rows: [saved.rows[5], saved.rows[4]] }),
    /earlier than the row before/,
  );
});

await test("compareDriveLogs finds the first sample at which two logs part", () => {
  const a = crafted(Array(20).fill(5));
  const b = crafted(Array(20).fill(5), (i) => (i >= 12 ? { psi: 1e-9 } : {}));
  const diff = compareDriveLogs(a, b);
  assert.equal(diff.index, 12);
  assert.equal(diff.field, "psi");
  assert.equal(diff.second, 1e-9);
  assert.equal(compareDriveLogs(a, b, { tolerance: 1e-6 }), null);
  const shorter = crafted(Array(15).fill(5));
  assert.equal(compareDriveLogs(a, shorter).field, "length");
  assert.throws(() => compareDriveLogs(a, {}), /two DriveLog objects/);
});

await test("the log keeps to its capacity, starts again when the clock goes back and refuses a bad World", () => {
  const small = new DriveLog({ capacity: 100 });
  for (let i = 0; i < 2000; i++) small.sample(fake(i * 0.1, i, 1));
  assert.ok(small.size <= 700 && small.size >= 100, `${small.size}`);
  assert.equal(small.size + small.dropped, 2000);
  small.sample(fake(0, 0, 1));
  assert.equal(small.size, 1);
  assert.throws(() => small.sample({}), /requires a World/);
  assert.throws(() => small.sample(fake(1, 1, NaN)), /pose is not finite at tick 1/);
  assert.throws(() => new DriveLog({ capacity: 1 }), /capacity/);
});

await test("NearMissLog keeps the closest pass of each road user with its time, side and speeds", () => {
  const all = misses.report({ movingKmh: 0 });
  assert.equal(all.length, misses.size);
  assert.ok(all.length > 5, `${all.length} things came within 6 m on a city street`);
  assert.ok(all.every((row, i) => row.gap_m <= 6 && (!i || all[i - 1].gap_m <= row.gap_m)));
  assert.ok(misses.report().every((row) => row.car_kmh >= 5));
  // A cyclist passed 0.8 m off on the right, then left behind.
  const body = (x, y, halfLength, halfWidth) => ({ center: [x, y], heading: 0, halfLength, halfWidth });
  const bike = { kind: "cyclist", id: "c1", v: 5, obb: () => body(20, -2.1, 0.9, 0.3) };
  const ego = { v: 10, psi: 0, x: 0, obb: () => body(ego.x, 0, 2.4, 1) };
  const made = new NearMissLog();
  for (ego.x = 0; ego.x <= 40; ego.x += 0.5) made.note({ t: ego.x / 10, ego, obstaclesNear: () => [bike] });
  const [pass] = made.report({ underM: 1, kind: "cyclist" });
  assert.equal(pass.gap_m, 0.8);
  assert.equal(pass.car_kmh, 36);
  assert.equal(pass.other_kmh, 18);
  assert.equal(pass.id, "c1");
  assert.ok(pass.t >= 1.6 && pass.t <= 2.4, `passed at ${pass.t} s`);
  assert.equal(made.report({ underM: 0.5 }).length, 0);
  made.clear();
  assert.equal(made.size, 0);
  assert.throws(() => made.note({}), /takes a World with a car/);
  assert.throws(() => new NearMissLog({ reachM: 0 }), /reachM must be metres above 0/);
});

await test("floatHex and hexFloat carry a double's exact bits, and ulpDistance counts the steps between two", () => {
  for (const x of [0, -0, 1, -1.5, Math.PI, 1e-310, Number.MAX_VALUE, Infinity])
    assert.ok(Object.is(d.hexFloat(d.floatHex(x)), x), String(x));
  assert.equal(d.floatHex(1), "3ff0000000000000");
  assert.notEqual(d.floatHex(0), d.floatHex(-0));
  assert.ok(Number.isNaN(d.hexFloat(d.floatHex(NaN))));
  assert.equal(d.ulpDistance(1, 1), 0);
  assert.equal(d.ulpDistance(1, 1 + Number.EPSILON), 1);
  assert.equal(d.ulpDistance(0.1 + 0.2, 0.3), 1);
  assert.equal(d.ulpDistance(-2, 2), Infinity);
  assert.throws(() => d.floatHex("1"), /takes a number/);
  assert.throws(() => d.hexFloat("xyz"), /16 hex digits/);
});

await test("partValues and firstDifference name the first value on which two Worlds differ", () => {
  assert.equal(d.firstDifference(logged.world, plain.world), null);
  const traffic = d.partValues(logged.world, "traffic");
  assert.equal(traffic[0].name, "traffic.count");
  assert.equal(traffic[0].value, logged.world.npcs.length);
  assert.equal(traffic.length, 1 + 5 * logged.world.npcs.length);
  assert.throws(() => d.partValues(logged.world, "weather"), /no part "weather"; parts: clock, ego/);
  // (one more unit in the last place of one traffic vehicle's x)
  const n = plain.world.npcs[3];
  const was = n.x;
  n.x = d.hexFloat((BigInt(`0x${d.floatHex(was)}`) + 1n).toString(16).padStart(16, "0"));
  const diff = d.firstDifference(logged.world, plain.world);
  assert.equal(diff.part, "traffic");
  assert.equal(diff.name, `traffic[3:${n.id}].x`);
  assert.equal(diff.ulps, 1);
  assert.equal(diff.first, was);
  assert.notEqual(diff.first_bits, diff.second_bits);
  n.x = was;
  assert.equal(d.firstDifference(logged.world, plain.world), null);
});

await test("worldCensus counts what a World holds", () => {
  const c = d.worldCensus(logged.world);
  assert.equal(c.traffic_total, logged.world.npcs.length);
  assert.equal(
    Object.values(c.traffic).reduce((a, b) => a + b, 0),
    c.traffic_total,
  );
  assert.equal(c.people, logged.world.crowd.list.length);
  assert.equal(c.parked, logged.world.parked.list.length);
  assert.ok(c.route_m > 300);
  assert.ok(Object.values(c.counters).every((v) => v));
  assert.throws(() => d.worldCensus(null), /requires a World/);
  console.log(`  ${JSON.stringify(c)}`);
});

await test("DigestLog keeps a drive's fingerprints at a cadence, and twin drives' logs agree", () => {
  assert.equal(digests.size, 50);
  assert.equal(digests.every, 30);
  const entries = digests.entries();
  assert.equal(entries[0].step, 30);
  assert.equal(entries.at(-1).fingerprint, worldDigest(logged.world).fingerprint);
  assert.equal(d.compareDigestLogs(digests, twinDigests), null);
  const saved = JSON.parse(JSON.stringify(digests.export({ engine: "node" })));
  assert.equal(saved.label.engine, "node");
  assert.equal(d.compareDigestLogs(saved, twinDigests.export()), null);
  assert.deepEqual(d.digestLogOverlap(saved, twinDigests), { entries: 50, step: 1500, first_only: 0, second_only: 0 });
  assert.throws(() => new d.DigestLog({ every: 0 }), /whole number of steps/);
  assert.throws(() => digests.export("node"), /object of labels/);
});

await test("compareDigestLogs names the step and the parts where two logs part", () => {
  const other = JSON.parse(JSON.stringify(twinDigests.export()));
  other.entries[20].fingerprint = "0000000000000000";
  other.entries[20].parts.crowd = "0000000000000000";
  const diff = d.compareDigestLogs(digests, other);
  assert.equal(diff.index, 20);
  assert.equal(diff.step, 630);
  assert.equal(diff.last_agreed_step, 600);
  assert.deepEqual(diff.parts, ["crowd"]);
  const sparse = new d.DigestLog({ every: 60 });
  assert.throws(() => d.compareDigestLogs(digests, sparse), /every 30 and every 60 steps cannot be compared/);
  assert.throws(() => d.compareDigestLogs(digests, { format: "nope" }), /Not a digest log/);
  // (a shorter log agrees as far as it goes)
  other.entries.length = 10;
  assert.equal(d.compareDigestLogs(digests, other), null);
  assert.equal(d.digestLogOverlap(digests, other).first_only, 40);
});

console.log(`${checks} checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`);
process.exit(0);
