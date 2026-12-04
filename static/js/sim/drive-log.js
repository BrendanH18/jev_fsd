// A flight recorder for one drive: the car's pose and speed at every step, each change to a World counter
// with the time it happened, and the step's events. It reads the World after a step and never writes to
// it, steps it or draws a random number, so a logged drive plays out exactly as an unlogged one
// (scripts/test_k3_sim-brain_drivelog.mjs drives the two side by side).
//
//   const { DriveLog } = await import(new URL("js/sim/drive-log.js", document.baseURI));
//   const log = new DriveLog(); // then, after every stepWorld: log.sample(world)
//   log.counterTimeline()       // which audit counted what, and when
//   log.hardBrakes(), log.stops(), log.kinematics()

export const DRIVE_LOG_FORMAT = "jev-drive-log";
export const DRIVE_LOG_VERSION = 1;
export const DRIVE_LOG_COLUMNS = Object.freeze(["tick", "t", "x", "y", "psi", "v", "limit", "off_road_m"]);

const TRIM = 600; // samples dropped at a time once the log is over its capacity
const finite = Number.isFinite;
const round = (value, places = 2) => {
  const scale = 10 ** places;
  return finite(value) ? Math.round(value * scale) / scale : null;
};
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// (an event's own scalar fields: never a vehicle, a lane or anything else that belongs to the World)
function plainFields(event) {
  const out = {};
  for (const [key, value] of Object.entries(event))
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) out[key] = value;
  return out;
}

export class DriveLog {
  #rows = [];
  #counters = [];
  #events = [];
  #last = null; // the counters as of the latest sample
  #capacity;
  #dropped = 0;

  constructor({ capacity = 36000 } = {}) {
    if (!Number.isInteger(capacity) || capacity < 2 || capacity > 1_000_000)
      throw new RangeError("Drive log capacity must be a whole number of samples from 2 to 1,000,000");
    this.#capacity = capacity;
  }

  get capacity() {
    return this.#capacity;
  }
  get size() {
    return this.#rows.length;
  }
  // Samples the log has let go of to stay within its capacity.
  get dropped() {
    return this.#dropped;
  }
  // The sim time the log covers, in seconds.
  get duration() {
    return this.#rows.length > 1 ? this.#rows.at(-1).t - this.#rows[0].t : 0;
  }

  // Record the World as it stands after a step. Returns false, recording nothing, when this tick is
  // already in the log (a paused frame). A World whose clock has gone back starts the log again.
  sample(world) {
    if (!world || typeof world !== "object" || !world.ego || !finite(world.t) || !Number.isInteger(world.tick))
      throw new TypeError("DriveLog.sample requires a World with a driven car and a clock");
    const { ego } = world;
    if (!finite(ego.x) || !finite(ego.y) || !finite(ego.psi) || !finite(ego.v))
      throw new RangeError(`DriveLog.sample: the car's pose is not finite at tick ${world.tick}`);
    const previous = this.#rows.at(-1);
    if (previous && world.tick === previous.tick) return false;
    if (previous && world.t < previous.t) this.clear();
    const road = world._road ?? null;
    this.#rows.push({
      tick: world.tick,
      t: world.t,
      x: ego.x,
      y: ego.y,
      psi: ego.psi,
      v: ego.v,
      limit: finite(road?.limit) ? road.limit : null,
      off_road_m: road ? (road.on_road ? 0 : finite(road.distance_to_road) ? road.distance_to_road : null) : null,
    });
    const now = world.violations ?? {};
    if (this.#last)
      for (const name of Object.keys(now)) {
        const from = this.#last[name] ?? 0,
          to = now[name];
        if (to !== from) this.#counters.push({ t: world.t, tick: world.tick, counter: name, from, to });
      }
    this.#last = { ...now };
    for (const event of world.events ?? [])
      this.#events.push({
        t: world.t,
        tick: world.tick,
        type: String(event?.type ?? "unknown"),
        ...plainFields(event),
      });
    if (this.#rows.length > this.#capacity + TRIM) {
      const cut = this.#rows.length - this.#capacity;
      this.#rows.splice(0, cut);
      this.#dropped += cut;
      const since = this.#rows[0].t;
      this.#counters = this.#counters.filter((c) => c.t >= since);
      this.#events = this.#events.filter((e) => e.t >= since);
    }
    return true;
  }

  clear() {
    this.#rows.length = 0;
    this.#counters.length = 0;
    this.#events.length = 0;
    this.#last = null;
    this.#dropped = 0;
  }

  // The samples as plain rows (copies): { tick, t, x, y, psi, v, limit, off_road_m }.
  rows() {
    return this.#rows.map((row) => ({ ...row }));
  }

  // Each sample's acceleration along the car and across it, from one sample to the next. A gap of more
  // than a second between samples (a log that was not fed every step) breaks the chain.
  #derived() {
    const out = [];
    let before = null;
    for (let i = 1; i < this.#rows.length; i++) {
      const a = this.#rows[i - 1],
        b = this.#rows[i];
      const dt = b.t - a.t;
      if (!(dt > 0) || dt > 1) {
        before = null;
        continue;
      }
      const accel = (b.v - a.v) / dt;
      const lateral = b.v * (wrap(b.psi - a.psi) / dt);
      const jerk = before === null ? null : (accel - before) / dt;
      out.push({ i, t: b.t, dt, accel, lateral, jerk, step_m: Math.hypot(b.x - a.x, b.y - a.y) });
      before = accel;
    }
    return out;
  }

  // The drive in numbers: how far and how long, how much of it standing, its speeds and the hardest
  // acceleration, braking, jerk and cornering.
  kinematics({ standingMps = 0.1 } = {}) {
    if (!finite(standingMps) || standingMps < 0) throw new RangeError("standingMps must be a speed of 0 or more");
    let distance = 0,
      moving = 0,
      standing = 0,
      maxSpeed = 0,
      peakAccel = 0,
      peakBrake = 0,
      peakJerk = 0,
      peakLateral = 0;
    for (const row of this.#rows) maxSpeed = Math.max(maxSpeed, Math.abs(row.v));
    for (const d of this.#derived()) {
      distance += d.step_m;
      if (Math.abs(this.#rows[d.i].v) > standingMps) moving += d.dt;
      else standing += d.dt;
      peakAccel = Math.max(peakAccel, d.accel);
      peakBrake = Math.max(peakBrake, -d.accel);
      if (d.jerk !== null) peakJerk = Math.max(peakJerk, Math.abs(d.jerk));
      peakLateral = Math.max(peakLateral, Math.abs(d.lateral));
    }
    const duration = moving + standing;
    return {
      samples: this.#rows.length,
      duration_s: round(duration),
      distance_m: round(distance),
      moving_s: round(moving),
      standing_s: round(standing),
      standing_share: duration > 0 ? round(standing / duration, 3) : null,
      mean_speed_mps: duration > 0 ? round(distance / duration) : null,
      mean_moving_speed_mps: moving > 0 ? round(distance / moving) : null,
      max_speed_mps: round(maxSpeed),
      peak_accel_mps2: round(peakAccel),
      peak_brake_mps2: round(peakBrake),
      peak_jerk_mps3: round(peakJerk),
      peak_lateral_mps2: round(peakLateral),
    };
  }

  // The runs of consecutive samples for which `test(row, index)` holds, each with what `measure` makes of it.
  #spans(test, measure) {
    const out = [];
    let from = -1;
    const close = (to) => {
      const a = this.#rows[from],
        b = this.#rows[to];
      out.push({ from_s: round(a.t), to_s: round(b.t), seconds: round(b.t - a.t), ...measure(from, to) });
      from = -1;
    };
    for (let i = 0; i < this.#rows.length; i++) {
      const holds = test(this.#rows[i], i);
      if (holds && from < 0) from = i;
      else if (!holds && from >= 0) close(i - 1);
    }
    if (from >= 0) close(this.#rows.length - 1);
    return out;
  }

  // Where the car stood still for at least `minS` seconds: when, for how long and where.
  stops({ minS = 1, speedMps = 0.1 } = {}) {
    if (!finite(minS) || minS < 0) throw new RangeError("minS must be seconds of 0 or more");
    return this.#spans(
      (row) => Math.abs(row.v) <= speedMps,
      (from) => ({ x: round(this.#rows[from].x), y: round(this.#rows[from].y) }),
    ).filter((span) => span.seconds >= minS);
  }

  // Braking harder than `decel` m/s^2: when, the hardest it got and the speed it took off.
  hardBrakes({ decel = 3.5 } = {}) {
    if (!finite(decel) || decel <= 0) throw new RangeError("decel must be a deceleration above 0 m/s^2");
    const accel = new Map(this.#derived().map((d) => [d.i, d.accel]));
    return this.#spans(
      (_row, i) => accel.get(i) <= -decel,
      (from, to) => {
        let peak = 0;
        for (let i = from; i <= to; i++) peak = Math.max(peak, -accel.get(i));
        return {
          peak_mps2: round(peak),
          from_mps: round(this.#rows[Math.max(0, from - 1)].v),
          to_mps: round(this.#rows[to].v),
        };
      },
    );
  }

  // The stretches driven in reverse: when and how far back.
  reversing({ speedMps = 0.05 } = {}) {
    return this.#spans(
      (row) => row.v < -speedMps,
      (from, to) => {
        let metres = 0;
        for (let i = Math.max(1, from); i <= to; i++)
          metres += Math.hypot(this.#rows[i].x - this.#rows[i - 1].x, this.#rows[i].y - this.#rows[i - 1].y);
        return { distance_m: round(metres) };
      },
    );
  }

  // The stretches driven more than `marginMps` over the limit in effect: when, the limit and how far over.
  speeding({ marginMps = 5 / 3.6 } = {}) {
    if (!finite(marginMps) || marginMps < 0) throw new RangeError("marginMps must be a speed of 0 or more");
    return this.#spans(
      (row) => row.limit !== null && row.v > row.limit + marginMps,
      (from, to) => {
        let over = 0,
          limit = this.#rows[from].limit;
        for (let i = from; i <= to; i++)
          if (this.#rows[i].v - this.#rows[i].limit > over) {
            over = this.#rows[i].v - this.#rows[i].limit;
            limit = this.#rows[i].limit;
          }
        return { limit_mps: round(limit), peak_over_mps: round(over) };
      },
    );
  }

  // The stretches spent off the road surface: when, and how far off at the worst.
  offRoad() {
    return this.#spans(
      (row) => row.off_road_m !== null && row.off_road_m > 0,
      (from, to) => {
        let worst = 0;
        for (let i = from; i <= to; i++) worst = Math.max(worst, this.#rows[i].off_road_m);
        return { max_distance_m: round(worst) };
      },
    );
  }

  // Every change to a World counter (`world.violations`), in order: when, which counter, from what to
  // what. With `counter`, that one alone. The audit that failed a drive is the one that counted first.
  counterTimeline({ counter } = {}) {
    if (counter !== undefined && typeof counter !== "string")
      throw new TypeError("counterTimeline takes a counter's name");
    return this.#counters.filter((c) => counter === undefined || c.counter === counter).map((c) => ({ ...c }));
  }

  // The steps' events with their time and tick, each one's own scalar fields. With `type`, that type alone.
  eventLog({ type } = {}) {
    if (type !== undefined && typeof type !== "string") throw new TypeError("eventLog takes an event type");
    return this.#events.filter((e) => type === undefined || e.type === type).map((e) => ({ ...e }));
  }

  // The car's pose at sim time `t`, between the two samples either side of it; null outside the log.
  at(t) {
    if (!finite(t)) throw new TypeError("DriveLog.at takes a sim time in seconds");
    const rows = this.#rows;
    if (!rows.length || t < rows[0].t || t > rows.at(-1).t) return null;
    let lo = 0,
      hi = rows.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (rows[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = rows[lo],
      b = rows[hi];
    const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    return {
      t,
      x: a.x + (b.x - a.x) * k,
      y: a.y + (b.y - a.y) * k,
      psi: a.psi + wrap(b.psi - a.psi) * k,
      v: a.v + (b.v - a.v) * k,
    };
  }

  // The line the car drove, a point every `everyM` metres with the time and speed there: for an overlay.
  path({ everyM = 2 } = {}) {
    if (!finite(everyM) || everyM <= 0) throw new RangeError("everyM must be metres above 0");
    const out = [];
    let since = Infinity;
    for (let i = 0; i < this.#rows.length; i++) {
      const row = this.#rows[i];
      if (i) since += Math.hypot(row.x - this.#rows[i - 1].x, row.y - this.#rows[i - 1].y);
      if (since >= everyM || i === this.#rows.length - 1) {
        out.push({ t: round(row.t), x: round(row.x), y: round(row.y), v: round(row.v) });
        since = 0;
      }
    }
    return out;
  }

  // A log of the samples, counter changes and events from `fromS` to `toS` (sim seconds) alone: the
  // seconds round an incident.
  window(fromS, toS) {
    if (!finite(fromS) || !finite(toS)) throw new TypeError("DriveLog.window takes two sim times in seconds");
    if (fromS > toS) throw new RangeError("DriveLog.window: the start is after the end");
    const inside = (item) => item.t >= fromS && item.t <= toS;
    const out = new DriveLog({ capacity: this.#capacity });
    out.#rows = this.#rows.filter(inside).map((row) => ({ ...row }));
    out.#counters = this.#counters.filter(inside).map((c) => ({ ...c }));
    out.#events = this.#events.filter(inside).map((e) => ({ ...e }));
    return out;
  }

  // The samples as CSV, one line each under DRIVE_LOG_COLUMNS, numbers printed in full.
  toCSV() {
    const lines = [DRIVE_LOG_COLUMNS.join(",")];
    for (const row of this.#rows)
      lines.push(DRIVE_LOG_COLUMNS.map((c) => (row[c] === null ? "" : String(row[c]))).join(","));
    return `${lines.join("\n")}\n`;
  }

  // The whole log as JSON-ready data, and back (`DriveLog.fromExport`).
  export() {
    return {
      format: DRIVE_LOG_FORMAT,
      version: DRIVE_LOG_VERSION,
      capacity: this.#capacity,
      columns: [...DRIVE_LOG_COLUMNS],
      rows: this.#rows.map((row) => DRIVE_LOG_COLUMNS.map((c) => row[c])),
      counters: this.#counters.map((c) => ({ ...c })),
      events: this.#events.map((e) => ({ ...e })),
    };
  }
  static fromExport(data) {
    if (!data || typeof data !== "object" || data.format !== DRIVE_LOG_FORMAT)
      throw new TypeError(`Not a drive log export (its format is not "${DRIVE_LOG_FORMAT}")`);
    if (data.version !== DRIVE_LOG_VERSION)
      throw new RangeError(
        `Drive log version ${String(data.version)} is not supported (this reads ${DRIVE_LOG_VERSION})`,
      );
    if (!Array.isArray(data.rows) || !Array.isArray(data.counters) || !Array.isArray(data.events))
      throw new TypeError("A drive log export needs its rows, counters and events lists");
    if (!Array.isArray(data.columns) || data.columns.join() !== DRIVE_LOG_COLUMNS.join())
      throw new TypeError(`A drive log export's columns must be ${DRIVE_LOG_COLUMNS.join(", ")}`);
    const log = new DriveLog({ capacity: Math.max(2, data.capacity ?? data.rows.length) });
    let before = -Infinity;
    for (const [i, values] of data.rows.entries()) {
      if (!Array.isArray(values) || values.length !== DRIVE_LOG_COLUMNS.length)
        throw new TypeError(`Drive log row ${i} does not have ${DRIVE_LOG_COLUMNS.length} values`);
      const row = Object.fromEntries(DRIVE_LOG_COLUMNS.map((c, k) => [c, values[k]]));
      if (!finite(row.t) || !finite(row.x) || !finite(row.y) || !finite(row.psi) || !finite(row.v))
        throw new TypeError(`Drive log row ${i} has a time or pose that is not finite`);
      if (row.t < before) throw new RangeError(`Drive log row ${i} is earlier than the row before it`);
      before = row.t;
      log.#rows.push(row);
    }
    log.#counters = data.counters.map((c) => ({ ...c }));
    log.#events = data.events.map((e) => ({ ...e }));
    return log;
  }
}

// The first sample at which two logs of what should be the same drive part: its index, tick and time, the
// field and both values. `tolerance` allows a difference up to that size (0: to the last bit). Null when
// they agree throughout; a log that simply ends first parts at its end, on "length".
export function compareDriveLogs(a, b, { tolerance = 0 } = {}) {
  if (!(a instanceof DriveLog) || !(b instanceof DriveLog))
    throw new TypeError("compareDriveLogs takes two DriveLog objects (DriveLog.fromExport reads a saved one)");
  if (!finite(tolerance) || tolerance < 0) throw new RangeError("tolerance must be 0 or more");
  const ra = a.rows(),
    rb = b.rows();
  const n = Math.min(ra.length, rb.length);
  for (let i = 0; i < n; i++)
    for (const field of DRIVE_LOG_COLUMNS) {
      const x = ra[i][field],
        y = rb[i][field];
      const same = x === y || (finite(x) && finite(y) && Math.abs(x - y) <= tolerance);
      if (!same) return { index: i, tick: ra[i].tick, t: ra[i].t, field, first: x, second: y };
    }
  if (ra.length !== rb.length)
    return { index: n, tick: null, t: null, field: "length", first: ra.length, second: rb.length };
  return null;
}
