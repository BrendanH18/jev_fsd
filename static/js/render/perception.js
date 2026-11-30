import { flagText } from "../brain/tracks.js";
import * as THREE from "three";
import { buildSnapshot } from "../brain/sensors.js";
import { isEmergency } from "../sim/emergency.js";
import { busSignalling } from "../sim/bus.js";
import { ZONE_NAMES, ZONE_HOURS, inEffect } from "../sim/speed-zones.js";
import { headingAt, pointAt } from "../map/mapdata.js";
import { hiderName } from "../sim/hidden-traffic.js";
import { featurePerceptionRejection, hooks } from "../sim/features/index.js";

const PERCEPTION_LINES = hooks("perceptionLine");
const PERCEPTION_FOCUS = hooks("perceptionFocus");
const SIGHT_SAMPLES = 64;

function visibilityFootprint() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(3 * (SIGHT_SAMPLES + 1)), 3).setUsage(THREE.DynamicDrawUsage),
  );
  const indices = [],
    colors = [1, 1, 1, 0.07];
  for (let i = 0; i < SIGHT_SAMPLES; i++) {
    indices.push(0, i + 1, ((i + 1) % SIGHT_SAMPLES) + 1);
    colors.push(1, 1, 1, 0.27);
  }
  geometry.setIndex(indices);
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 4));
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({ color: 0x64d9ce, vertexColors: true, transparent: true, depthWrite: false }),
  );
  mesh.renderOrder = -1; // below route ribbons and road-user outlines
  return mesh;
}

// The footprint's edge: a line round the ring of sight points, sharing the footprint's positions.
function visibilityRim(footprint) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", footprint.geometry.attributes.position);
  geometry.setIndex(Array.from({ length: SIGHT_SAMPLES }, (_, i) => i + 1));
  // (its own colours: teal where the view reaches the weather's or the light's limit, orange where
  // something in the way cuts it short)
  geometry.setAttribute(
    "color",
    new THREE.BufferAttribute(new Float32Array(3 * (SIGHT_SAMPLES + 1)).fill(1), 3).setUsage(THREE.DynamicDrawUsage),
  );
  const rim = new THREE.LineLoop(
    geometry,
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false }),
  );
  rim.renderOrder = -1;
  return rim;
}

// How far the car needs to stop from `speed` (m/s): a second to react, then braking at `decel`.
export function stoppingDistance(speed, decel = 6.5, react = 1) {
  const v = Math.abs(Number(speed));
  return Number.isFinite(v) ? v * react + (v * v) / (2 * decel) : 0;
}

// The stopping arc: a short arc across the car's path at its stopping distance, ARC_POINTS points.
const ARC_POINTS = 13;
const ARC_HALF = 0.32; // rad either side of straight ahead
function stoppingArc() {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(3 * ARC_POINTS), 3).setUsage(THREE.DynamicDrawUsage),
  );
  const arc = new THREE.Line(
    geometry,
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false }),
  );
  arc.name = "stopping-arc";
  arc.renderOrder = -1;
  arc.visible = false;
  return arc;
}

// The footprint's colour: teal, warming to amber as the sight ahead holds the safe speed below the
// limit (fog, a blind bend), by how much (`safe` and `limit` in m/s).
const CLEAR = new THREE.Color(0x64d9ce),
  LIMITED = new THREE.Color(0xf2b544);
export function footprintTint(safe, limit, out = new THREE.Color()) {
  const k = Number.isFinite(safe) && limit > 0 ? Math.max(0, Math.min(1, (1 - safe / limit) * 2)) : 0;
  return out.copy(CLEAR).lerp(LIMITED, k);
}
const FADE_IN_S = 0.3;
export const POST_VEHICLE_M = 1.3,
  POST_OTHER_M = 1;
// How tall an outlined road user's corner posts stand: a vehicle's, or a person's or a cone's.
export function postHeight(b) {
  return b.halfLength > 1.5 ? POST_VEHICLE_M : POST_OTHER_M;
}

// Ease the drawn sight ranges toward the latest sample, so the footprint's edge glides between the
// quarter-second samples instead of jumping. A first sample (or a reset) is drawn as it is.
export function easeRanges(current, target, dt, rate = 10) {
  if (!current || current.length !== target.length) return Float64Array.from(target);
  const k = Number.isFinite(dt) && dt > 0 ? Math.min(1, dt * rate) : 0;
  for (let i = 0; i < target.length; i++) current[i] += (target[i] - current[i]) * k;
  return current;
}

// Colour the footprint's edge: OPEN where sight runs to its limit, BLOCKED where something cuts it.
const OPEN = new THREE.Color(0x8ff0e6),
  BLOCKED = new THREE.Color(0xff9a3c);
export function rimColours(attribute, blocked) {
  for (let i = 0; i < blocked.length; i++) {
    const c = blocked[i] ? BLOCKED : OPEN;
    attribute.setXYZ(i + 1, c.r, c.g, c.b);
  }
  attribute.needsUpdate = true;
}

// The front middle of an oriented box ({ center, heading, halfLength }): where its facing tick ends.
export function facingTip(b) {
  return [b.center[0] + Math.cos(b.heading) * b.halfLength, b.center[1] + Math.sin(b.heading) * b.halfLength];
}

// An outline edge from `a` to `b`, solid, or `dashed` (0.8 m dashes with 0.6 m gaps), as segment pairs.
export function outlineSegments(a, b, dashed) {
  if (!dashed) return [[a, b]];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]),
    out = [];
  for (let s = 0; s < length; s += 1.4) {
    const e = Math.min(length, s + 0.8);
    const at = (d) => [a[0] + ((b[0] - a[0]) * d) / length, a[1] + ((b[1] - a[1]) * d) / length];
    out.push([at(s), at(e)]);
  }
  return out;
}

// A growable vertex buffer for the outlines: kept between updates and drawn up to what was written.
class SegmentBuffer {
  constructor(lines) {
    this.lines = lines;
    this.capacity = 0;
    this.count = 0;
  }
  begin() {
    this.count = 0;
    this.positions = [];
    this.colors = [];
  }
  // (on the road, at `y0` to `y1` metres up: a post when they differ)
  push(from, to, color, y0 = 0.14, y1 = y0) {
    this.positions.push(from[0], y0, -from[1], to[0], y1, -to[1]);
    this.colors.push(...color, ...color);
  }
  end() {
    const vertices = this.positions.length / 3;
    const geometry = this.lines.geometry;
    if (vertices > this.capacity || this.capacity === 0) {
      this.capacity = Math.max(256, 2 ** Math.ceil(Math.log2(vertices)));
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(new Float32Array(this.capacity * 3), 3).setUsage(THREE.DynamicDrawUsage),
      );
      geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(new Float32Array(this.capacity * 3), 3).setUsage(THREE.DynamicDrawUsage),
      );
    }
    geometry.attributes.position.array.set(this.positions);
    geometry.attributes.color.array.set(this.colors);
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
    geometry.setDrawRange(0, vertices);
    geometry.computeBoundingSphere();
    this.count = vertices;
  }
}

// A debug view of geometric sensing, not a claim about a camera or learned perception model.
export class PerceptionView {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);
    this.group.visible = false;
    this.last = -Infinity;
    this.footprint = visibilityFootprint();
    this.rim = visibilityRim(this.footprint);
    this.group.add(this.footprint, this.rim);
    this.bounds = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }),
    );
    this.outlines = new SegmentBuffer(this.bounds);
    this.group.add(this.bounds);
    this.arc = stoppingArc();
    this.group.add(this.arc);
    this.shown = 0;
    this.ranges = null;
    this.target = new Float64Array(SIGHT_SAMPLES);
    this.blocked = new Uint8Array(SIGHT_SAMPLES);
    this.lastFrame = null;
  }
  setEnabled(on) {
    this.group.visible = on;
    this.last = -Infinity;
    this.ranges = null;
    this.shown = 0; // (fades in from nothing each time it is turned on)
  }

  // Release the footprint's, outlines' and arc's buffers and materials.
  dispose() {
    this.group.removeFromParent();
    for (const object of [this.footprint, this.bounds, this.arc]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    this.rim.geometry.dispose();
    this.rim.material.dispose();
  }
  // Every frame: keep the footprint on the car and glide its edge toward the latest sample.
  follow(ego, now) {
    const dt = this.lastFrame === null ? 0 : (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    if (!this.ranges) return;
    this.ranges = easeRanges(this.ranges, this.target, dt);
    this.footprint.position.set(ego.x, 0.08, -ego.y);
    const positions = this.footprint.geometry.attributes.position;
    for (let i = 0; i < SIGHT_SAMPLES; i++) {
      const angle = this.heading + (i / SIGHT_SAMPLES) * Math.PI * 2;
      positions.setXYZ(i + 1, Math.cos(angle) * this.ranges[i], 0, -Math.sin(angle) * this.ranges[i]);
    }
    positions.needsUpdate = true;
    this.footprint.geometry.computeBoundingSphere();
    // (fading in over FADE_IN_S once turned on)
    this.shown = Math.min(1, this.shown + (dt > 0 ? dt / FADE_IN_S : 0));
    this.footprint.material.opacity = this.shown;
    this.rim.material.opacity = 0.55 * this.shown;
    this.bounds.material.opacity = this.shown;
    this.placeArc(ego);
  }

  // The stopping arc, across the car's path at the distance it needs to stop from its speed: white
  // while it lies within what the car can see ahead, amber beyond it.
  placeArc(ego) {
    const d = stoppingDistance(ego.v);
    this.arc.visible = d > 1.5 && Number.isFinite(ego.psi);
    if (!this.arc.visible) return;
    const positions = this.arc.geometry.attributes.position;
    for (let i = 0; i < ARC_POINTS; i++) {
      const a = ego.psi + ARC_HALF * (i / (ARC_POINTS - 1) - 0.5) * 2;
      positions.setXYZ(i, ego.x + Math.cos(a) * d, 0.15, -(ego.y + Math.sin(a) * d));
    }
    positions.needsUpdate = true;
    this.arc.geometry.computeBoundingSphere();
    const ahead = this.ranges?.[0] ?? Infinity;
    this.arc.material.color.set(d > ahead ? 0xf2b544 : 0xffffff);
    this.arc.material.opacity = 0.8 * this.shown;
  }
  // `executing`: the manoeuvre the car is carrying out, so the snapshot sees it as the brain does
  // (going round a double-parked van, say)
  update(world, now, decision, executing = null) {
    if (!this.group.visible) return null;
    if (now - this.last < 250) {
      this.follow(world.ego, now);
      return null;
    }
    this.last = now;
    const snap = buildSnapshot(world, executing),
      ego = world.ego;
    const outlines = this.outlines;
    outlines.begin();
    // (a hidden road user's outline is dashed, so seen and hidden differ by more than red and green)
    const addOutline = (from, to, color, dashed = false) => {
      for (const [a, b] of outlineSegments(from, to, dashed)) outlines.push(a, b, color);
    };
    this.heading = ego.psi;
    for (let i = 0; i < SIGHT_SAMPLES; i++) {
      const angle = ego.psi + (i / SIGHT_SAMPLES) * Math.PI * 2,
        dx = Math.cos(angle),
        dy = Math.sin(angle);
      const range = world.visibility.rangeAt(ego, ego.x + dx * 100, ego.y + dy * 100);
      let lo = 0,
        hi = range;
      if (!world.visibility.canSee(ego, ego.x + dx * range, ego.y + dy * range)) {
        for (let n = 0; n < 7; n++) {
          const mid = (lo + hi) / 2;
          if (world.visibility.canSee(ego, ego.x + dx * mid, ego.y + dy * mid)) lo = mid;
          else hi = mid;
        }
      } else lo = range;
      this.target[i] = lo;
      this.blocked[i] = lo < range - 0.5 ? 1 : 0;
    }
    rimColours(this.rim.geometry.attributes.color, this.blocked);
    // (a fresh footprint starts at the sample; later ones glide there)
    if (!this.ranges) this.ranges = Float64Array.from(this.target);
    this.follow(ego, now);
    const nearby = world.obstaclesNear(ego.x, ego.y, 80);
    let seen = 0,
      hidden = 0;
    for (const object of nearby) {
      const visible = world.sees(ego, object);
      visible ? seen++ : hidden++;
      const b = object.obb(),
        c = Math.cos(b.heading),
        s = Math.sin(b.heading);
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([x, y]) => [
        b.center[0] + c * x * b.halfLength - s * y * b.halfWidth,
        b.center[1] + s * x * b.halfLength + c * y * b.halfWidth,
      ]);
      // Sirens are heard even if the vehicle is occluded. Visible hazards are amber.
      const color = isEmergency(object)
        ? [1, 0.3, 0.9]
        : visible &&
            (busSignalling(object) ||
              object.id === snap.crosswalk_stop?.id ||
              object.id === snap.school_bus?.id ||
              object.id === snap.streetcar?.id ||
              object.id === snap.level_crossing?.train?.id ||
              object.id === snap.junction_box?.blocker.id ||
              object.id === snap.work_zone?.closure_id ||
              object.id === snap.lane_closure?.closure_id ||
              object.id === snap.lane_closure?.wait_for ||
              object.id === snap.lane_closure?.let_in_for ||
              object.id === snap.snow_plow?.id ||
              object.id === snap.cyclist_pass?.cyclist_id ||
              PERCEPTION_FOCUS.some((focus) => focus(snap, object)))
          ? [1, 0.7, 0.15]
          : visible
            ? [0.34, 0.9, 0.66]
            : [0.96, 0.39, 0.42];
      for (let i = 0; i < 4; i++) addOutline(corners[i], corners[(i + 1) % 4], color, !visible);
      // (posts at its corners, up to about its height, so it reads from the chase camera too)
      const tall = postHeight(b);
      for (const corner of corners) outlines.push(corner, corner, color, 0.14, tall);
      // (and which way it faces: a tick from its middle to its front, for a vehicle or a bicycle)
      if (b.halfLength > b.halfWidth * 1.2) addOutline(b.center, facingTip(b), color, false);
    }
    // school and playground zones in effect nearby: their side of the street outlined in yellow-green
    for (const [edgeId, spans] of world.map.zoneSpans) {
      const e = world.map.edges.get(edgeId),
        scale = e.cum.at(-1) / Math.max(1e-6, e.length);
      for (const span of spans) {
        if (!inEffect(span.zone.kind, world.clock)) continue;
        const at = (s, d) => {
          const q = pointAt(e.pts, e.cum, s * scale),
            h = headingAt(e.pts, e.cum, s * scale);
          return [q[0] + Math.sin(h) * d, q[1] - Math.cos(h) * d];
        };
        const mid = at((span.from + span.to) / 2, 0);
        if (Math.hypot(mid[0] - ego.x, mid[1] - ego.y) > 90 + (span.to - span.from) / 2) continue;
        for (const d of [0.4, e.asphalt[1] - 0.4]) {
          for (let s = span.from; s < span.to; s += 3)
            addOutline(at(s, d), at(Math.min(span.to, s + 3), d), [0.83, 0.93, 0.17]);
        }
      }
    }
    outlines.end();
    footprintTint(snap.visibility.safe_speed_mps, snap.limit, this.footprint.material.color);
    const reasons = {
      collision: "Predicted collision",
      visibility_stopping_distance: "Beyond stopping sight",
      passes_cyclist_too_close: "Too close to cyclist",
      passes_cyclist_without_room: "Cyclist: less than the passing distance",
      crosses_into_oncoming_traffic: "Oncoming traffic",
      off_road: "Leaves the road",
      runs_red: "Red light",
      fails_to_yield: "Must yield",
      runs_stop: "Missed stop",
      fails_to_yield_to_pedestrian: "Person crossing",
      fails_to_yield_to_oncoming: "Oncoming traffic",
      fails_to_yield_to_cyclist: "Cyclist on the right",
      fails_to_yield_to_emergency: "Emergency vehicle",
      fails_to_yield_to_bus: "Bus pulling out",
      passes_car_stopped_at_crosswalk: "Car stopped at crosswalk",
      passes_stopped_school_bus: "School bus stopped",
      passes_streetcar_doors: "Streetcar doors open",
      crosses_in_front_of_train: "Train coming",
      no_room_past_tracks: "No room past the tracks",
      blocks_junction: "No room past the junction",
      runs_flagger_stop: "Flagger showing STOP",
      passes_plow_on_right: "Snow plow: never pass on the right",
      enters_unseen_junction: "Cannot see yet",
      passes_turn_round_point: "Turns round here",
    };
    const e = snap.emergency;
    const emergency = e
      ? `${e.kind[0].toUpperCase()}${e.kind.slice(1)} ${e.from === "behind" ? "behind" : e.from === "ahead" ? "ahead" : `from the ${e.from}`}, ${Math.round(e.distance_m)} m${e.seen ? "" : ", heard not seen"}: ${e.lead ? "stuck behind the car, driving on ahead" : `pull over ${e.offset_m.toFixed(1)} m, stop in ${Math.max(0, Math.round(e.bumper_to_stop_m))} m${e.clearing ? " past the junction" : ""}`}`
      : null;
    const b = snap.bus;
    const bus = b
      ? `Bus${b.ref ? ` ${b.ref}` : ""} ${b.moving_out ? "pulling out" : "signalling to pull out"} ${Math.round(Math.max(0, b.gap_m))} m ahead: stop in ${Math.max(0, Math.round(b.bumper_to_stop_m))} m and let it out`
      : null;
    const w = snap.crosswalk_stop;
    const crosswalk = w
      ? `${w.kind[0].toUpperCase()}${w.kind.slice(1)} ${w.stopped ? "stopped" : "stopping"} at a crosswalk in the next lane, ${Math.round(Math.max(0, w.bumper_to_crosswalk_m))} m ahead: stop in ${Math.max(0, Math.round(w.bumper_to_stop_m))} m and look`
      : null;
    const k = snap.school_bus;
    const school = k
      ? `School bus ${k.relation === "behind" ? "ahead" : "coming the other way"}, ${Math.round(Math.max(0, k.gap_m))} m: ${k.lights === "red" ? `red lights flashing, stop in ${Math.max(0, Math.round(k.bumper_to_stop_m))} m` : "amber lights, about to stop"}`
      : null;
    const q = snap.streetcar;
    const streetcar = q
      ? `Streetcar${q.ref ? ` ${q.ref}` : ""} ${q.beside ? "in the next lane" : "ahead"}, ${Math.round(Math.max(0, q.gap_m))} m: ${q.doors ? `doors open, stop in ${Math.max(0, Math.round(q.bumper_to_stop_m))} m, behind them` : "stopping, its doors about to open"}`
      : null;
    const x = snap.level_crossing,
      xt = x?.train;
    const crossing = x
      ? `Level crossing, ${x.on_tracks ? "on the tracks: clear them" : `${Math.round(Math.max(0, x.to_rail_m))} m ahead`}${xt ? `: ${x.kind === "tram" ? "streetcar" : "train"} ${xt.on ? "on it" : `due in ${Math.round(xt.eta_s)} s`}${xt.seen ? "" : ", heard not seen"}` : ""}${x.wait ? `, ${x.wait === "train" ? "stop" : "no room past it, wait"} in ${Math.max(0, Math.round(x.bumper_to_stop_m))} m` : ""}`
      : null;
    const jb = snap.junction_box;
    const box = jb
      ? `No room past the junction ahead (${Math.round(Math.max(0, jb.room_m))} m of ${Math.round(jb.need_m)}): wait at the line${jb.bumper_to_stop_m > 0.5 ? ` in ${Math.round(jb.bumper_to_stop_m)} m` : ""}`
      : null;
    const wz = snap.work_zone;
    const workZone = wz
      ? `Work zone, ${wz.side === "closed" ? "the car's lane closed: round it through the other lane" : "one lane"}; flagger shows ${wz.paddle === "stop" ? "STOP" : "SLOW"}${wz.wait ? `, stop in ${Math.max(0, Math.round(wz.bumper_to_stop_m))} m` : `: ${Math.round(wz.limit_mps * 3.6)} km/h`}`
      : null;
    const lz = snap.lane_closure;
    const closure = lz
      ? `${lz.closed_lane === "right" ? "Right" : "Left"} lane closed, zipper merge${lz.merged ? "" : ` in ${Math.round(Math.max(0, lz.bumper_to_merge_m))} m`}: ${lz.side === "closed" ? (lz.let_in ? "car's turn, merge" : lz.wait ? `wait at the merge${lz.wait_for ? ` for ${lz.wait_for}` : ""}` : "merge in turn") : lz.let_in_for ? `let ${lz.let_in_for} in` : "take turns"}`
      : null;
    // cars parked at the kerb that hide the sidewalk (sim/blind-spot.js), with hidden hazards on
    const bs = snap.blind_spot;
    const blind = bs
      ? `Parked cars ${bs.from_m > 0 ? `${Math.round(bs.from_m)} m ahead` : "beside"} hide the sidewalk: ${Math.round(bs.limit_mps * 3.6)} km/h`
      : null;
    // a vehicle hiding a lane the car must give way to (sim/hidden-traffic.js), with hidden hazards on
    const ix = snap.intersection,
      hid =
        ix?.oncoming?.view?.hidden_by ??
        (ix?.give_way?.go === false ? ix.give_way.hidden_by : null) ??
        ix?.right_on_red?.wait_for?.hidden_by ??
        null;
    const lane = hid
      ? `${ix.oncoming?.view ? "Oncoming lane" : ix.right_on_red?.wait_for?.hidden_by ? "Street to the left" : "Cross street"} hidden behind a ${hiderName(world, hid)}: wait until it can see`
      : null;
    const z = snap.speed_zone;
    const zone = z
      ? `${ZONE_NAMES[z.kind][0].toUpperCase()}${ZONE_NAMES[z.kind].slice(1)}${z.name ? ` (${z.name})` : ""}, ${ZONE_HOURS[z.kind]}: ${Math.round(z.limit_mps * 3.6)} km/h ${z.in_zone ? (z.ends_in_m !== null ? `for ${Math.round(z.ends_in_m)} m` : "here") : `from ${Math.round(Math.max(0, z.starts_in_m))} m ahead`}`
      : null;
    const sp = snap.snow_plow;
    const plow = sp
      ? `Snow plow ${sp.gap_m > 0 ? `${Math.round(sp.gap_m)} m ahead` : "beside"}${sp.lane === "same" ? "" : ` in the ${sp.lane} lane`}: ${sp.passing ? `passing on the left, back in ${sp.keep_back_m} m ahead` : !sp.holds ? "may pass on the left" : sp.lane === "left" ? `never pass on the right, stay ${sp.keep_back_m} m back` : `stay ${sp.keep_back_m} m back${sp.may_pass ? ", pass only on the left" : ""}`}`
      : null;
    // a cyclist ahead the car can pass only through the oncoming lane (sim/cyclist-pass.js)
    const cp = snap.cyclist_pass;
    const cyclist = cp
      ? `Cyclist ${cp.gap_m > 0 ? `${Math.round(cp.gap_m)} m ahead` : "beside"}: ${cp.going && cp.go ? `passing, ${cp.min_pass_m} m clear` : cp.go ? `way clear, pass ${cp.min_pass_m} m clear` : !cp.possible ? "can't pass here, stay behind" : cp.way?.oncoming ? "oncoming traffic, stay behind" : cp.way && !cp.way.sees_far_enough ? "can't see far enough, stay behind" : "stay behind"}`
      : null;
    const sc = snap.intersection?.scramble;
    const scramble = sc
      ? `Scramble crossing: ${sc.phase === "dont" ? `all-walk in ${Math.round(sc.walk_in_s)} s, no right turn on red` : "all-walk on, every light red"}`
      : null;
    return {
      featureLines: PERCEPTION_LINES.map((describe) => describe(snap)).filter(Boolean),
      seen,
      hidden,
      emergency,
      bus,
      crosswalk,
      school,
      streetcar,
      crossing,
      box,
      workZone,
      closure,
      plow,
      scramble,
      cyclist,
      blind,
      lane,
      zone,
      range: snap.visibility.range_m,
      safeSpeed: Math.min(snap.limit, snap.visibility.safe_speed_mps) * 3.6,
      rejected:
        decision?.candidates
          // (and the open track's flagged ones, offered though they failed a road-rule check: brain/tracks.js)
          ?.filter((c) => !c.eligible || c.flagged)
          .map((c) => ({
            id: c.id,
            reason: c.flagged
              ? `Flagged: ${reasons[c.reject] || featurePerceptionRejection(c.reject) || flagText(c.reject)}`
              : reasons[c.reject] || featurePerceptionRejection(c.reject) || "Safety filter",
          })) || [],
    };
  }
}
