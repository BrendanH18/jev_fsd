const TAU = 2 * Math.PI;

export function animationTime(dt) {
  return Number.isFinite(dt) && dt > 0 ? dt : 0;
}

export function advanceRotation(angle, speed, dt, radius) {
  if (!Number.isFinite(speed) || !animationTime(dt)) return angle;
  return (angle + (speed * dt) / radius) % TAU;
}

export function rollWheels(actor, vehicle, dt, radius) {
  actor.spin = advanceRotation(actor.spin, vehicle.v, dt, radius);
  for (const { wheel, pivot, steer } of actor.wheels) {
    wheel.rotation.z = -actor.spin;
    pivot.rotation.y = steer && Number.isFinite(vehicle.delta) ? vehicle.delta : 0;
  }
}

// The body hangs on a damped spring (about 1.4 Hz, under-damped), so a car that brakes to a stop
// dips, then rocks back once past level before it settles, instead of easing out of the dive.
export const SUSPENSION = Object.freeze({ omega: 9, zeta: 0.42 });
export function springToward(u, key, target, dt) {
  let x = Number.isFinite(u[key]) ? u[key] : 0,
    v = Number.isFinite(u[`${key}Rate`]) ? u[`${key}Rate`] : 0;
  const { omega, zeta } = SUSPENSION;
  // (fixed sub-steps keep the spring stable at any frame time; a long stall settles it at most 0.1 s)
  for (let left = Math.min(dt, 0.1); left > 1e-9; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    v += (omega * omega * (target - x) - 2 * zeta * omega * v) * h;
    x += v * h;
  }
  u[key] = x;
  u[`${key}Rate`] = v;
  return x;
}

// Heavy vehicles' bodies sway on their suspension: they dip under braking and lean out of turns,
// about `pivot` ([x, y] on the body: mid-wheelbase, about axle height), by `pitchPer` and `rollPer`
// rad per m/s^2. `extra` ({ pitch, roll, drop }) adds a pose on top, such as a bus kneeling at a stop.
export function syncBodySway(
  actor,
  body,
  vehicle,
  dt,
  { pitchPer = 0.003, rollPer = 0.005, pivot = [0, 1] } = {},
  extra = null,
) {
  const sway = (actor.sway ??= { pitch: 0, roll: 0 });
  const step = animationTime(dt);
  if (step) {
    // (a vehicle on rails reports no lateral acceleration: take it from how fast its heading turns)
    let lat = vehicle.latAccel;
    if (!Number.isFinite(lat) && Number.isFinite(sway.psi) && Number.isFinite(vehicle.psi)) {
      const turn = Math.atan2(Math.sin(vehicle.psi - sway.psi), Math.cos(vehicle.psi - sway.psi));
      lat = Math.abs(turn) < 0.5 ? ((Number(vehicle.v) || 0) * turn) / step : 0;
    }
    springToward(sway, "pitch", (Number.isFinite(vehicle.ax) ? vehicle.ax : 0) * pitchPer, step);
    springToward(sway, "roll", (Number.isFinite(lat) ? Math.max(-4, Math.min(4, lat)) : 0) * rollPer, step);
  }
  if (Number.isFinite(vehicle.psi)) sway.psi = vehicle.psi;
  const p = sway.pitch + (extra?.pitch ?? 0),
    r = sway.roll + (extra?.roll ?? 0);
  body.rotation.set(r, 0, p);
  // (turned about the pivot rather than the body's origin at the rear axle, on the ground)
  const [px, py] = pivot;
  const x = px * Math.cos(p) - py * Math.sin(p),
    y = px * Math.sin(p) + py * Math.cos(p);
  body.position.set(px - x, py - y * Math.cos(r) - (extra?.drop ?? 0), -y * Math.sin(r));
  actor.swayBody = body;
}

export function followAnimation(current, target, dt, rate) {
  if (current == null) return target;
  return current + (target - current) * Math.min(1, animationTime(dt) * rate);
}

export function readBrakeLevel(actor, speed, dt, threshold = 0.6) {
  if (!Number.isFinite(speed)) return actor.brakeLevel;
  const stopped = Math.abs(speed) < 0.15;
  if (actor.prevV == null) {
    actor.prevV = speed;
    actor.brakeLevel = Number(stopped);
  } else if (animationTime(dt)) {
    const slowing = (Math.abs(actor.prevV) - Math.abs(speed)) / dt > threshold;
    actor.brakeLevel = followAnimation(actor.brakeLevel, Number(stopped || slowing), dt, 12);
    actor.prevV = speed;
  }
  return actor.brakeLevel;
}

export function syncBrakeMaterial(actor, speed, dt, lightsOn, threshold) {
  const level = readBrakeLevel(actor, speed, dt, threshold);
  actor.brake.emissiveIntensity = 0.3 + lightsOn * 1.5 + level * (2.2 + lightsOn * 2);
}

export function flashPhase(t, period, offset = 0) {
  if (!Number.isFinite(t) || !Number.isFinite(offset)) return 0;
  const phase = ((t + offset) % period) / period;
  return phase < 0 ? phase + 1 : phase;
}

export function actorTime(t, next, alpha) {
  if (!Number.isFinite(next) || next <= t || !Number.isFinite(alpha)) return t;
  return t + (next - t) * Math.max(0, Math.min(1, alpha));
}

// A renderer that keeps motion history of its own on a mesh says how to clear it, under its own name.
export function onMotionReset(mesh, name, reset) {
  (mesh.userData.motionResets ??= new Map()).set(name, reset);
}

export function resetActorMotion(mesh) {
  const actor = mesh.userData;
  if (Object.hasOwn(actor, "prevV")) actor.prevV = null;
  for (const reset of actor.motionResets?.values() ?? []) reset(mesh);
  mesh.position.y = 0;
  mesh.rotation.z = 0;
  if (Object.hasOwn(actor, "spin")) actor.spin = 0;
  if (Object.hasOwn(actor, "crank")) actor.crank = 0;
  if (Object.hasOwn(actor, "accel")) actor.accel = 0;
  if (Object.hasOwn(actor, "lean")) actor.lean = null;
  if (Object.hasOwn(actor, "open")) actor.open = null;
  if (Object.hasOwn(actor, "swing")) actor.swing = null;
  if (actor.sway) {
    actor.sway = { pitch: 0, roll: 0 };
    actor.swayBody?.rotation.set(0, 0, 0);
    actor.swayBody?.position.set(0, 0, 0);
  }
  if (actor.pivot) {
    actor.pitch = actor.roll = 0;
    if (Object.hasOwn(actor, "pitchRate")) actor.pitchRate = actor.rollRate = 0;
    actor.pivot.rotation.set(0, 0, 0);
  }
}

// Commercial vehicles get independent lens materials. A light changing on one vehicle must not
// alter the full fleet's lenses through a shared material.
export function syncHeadMaterial(material, lightsOn) {
  material.emissiveIntensity = 0.6 + lightsOn * 6;
}

// Cabin lights: a bus or streetcar in service is lit inside after dark, so its window glass (a
// material shared by the fleet, `CABIN_LIGHT` emissive) glows warm with the night.
export const CABIN_LIGHT = 0xffe3b5;
// `doorway` (optional): the material inside the doors, lit the same, seen while they are open.
export function syncCabinLights(glass, lightsOn, doorway = null) {
  const level = Math.max(0, Math.min(1, Number(lightsOn) || 0));
  glass.emissiveIntensity = 0.45 * level;
  if (doorway) doorway.emissiveIntensity = 0.8 * level;
}

export function syncAmberLenses(lenses, vehicle, lit) {
  for (const lens of lenses) {
    lens.mesh.material.emissiveIntensity = lit && (vehicle.hazards || vehicle.signal === lens.side) ? 6 : 0;
  }
}
