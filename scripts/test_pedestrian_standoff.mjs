// Someone part-way across, up against a car that stopped across their way for them, walks round it.
// Kitsilano city dry seed 1 (s1-1) timed out with a model driving: the car, turning right, braked for
// someone stepping onto the walk and stopped with its body across it. They waited for the car to move and
// the car waited for them to clear the walk, so both stood there for the rest of the drive. Now, after
// ROUND_ACROSS_S, they go round its nearer end and the car drives on. Standing across a walk for less than
// that (a queue moving up), a car is only waited for (scripts/test_pedestrian_stopped_car.mjs).
// node --experimental-default-type=module scripts/test_pedestrian_standoff.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { Crowd, Pedestrian, crosswalkConflict } = await import("../static/js/sim/pedestrians.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");

const PATH = [
  [-20, 0],
  [60, 0],
];
const CUM = [0, 80];
const LIMIT_S = 60;

// The recorded standoff: the car heads east, its rear axle at the origin, and they walk north on a line
// 1.13 m ahead of it, held up beside its right side. The car goes only once nobody on the crosswalk is in
// its way, as drivers do.
function standoff(npc) {
  const car = Object.assign(new Vehicle(0, 0, 0, 0), { id: "stopped" }),
    far = new Vehicle(300, 300, 0, 0);
  const cross = { node: null, from: [1.13, -4.4], to: [1.13, 13.8] };
  const ped = new Pedestrian({
    id: "walker",
    x: 1.13,
    y: -4.4,
    psi: Math.PI / 2,
    speed: 1.37,
    v: 0,
    phase: 0,
    waiting: 0,
    path: [{ p: cross.to, cross }],
    crossing: cross,
    home: true,
  });
  const crowd = Object.create(Crowd.prototype);
  Object.assign(crowd, { list: [ped], world: { t: 0, ego: npc ? far : car, npcs: npc ? [car] : [] } });
  let touched = false,
    heldUp = null,
    wentAt = null,
    roundAt = null,
    acrossAt = null;
  for (let k = 0; k < LIMIT_S * 60 && acrossAt === null; k++) {
    const t = k / 60,
      front = car.x + car.spec.length - car.spec.rearOverhang - PATH[0][0];
    if (wentAt === null && !crosswalkConflict(PATH, CUM, front - 3, front + 35, crowd)) wentAt = t;
    if (wentAt !== null) {
      car.v = 4;
      car.x += 4 / 60;
    }
    crowd.step(1 / 60);
    crowd.world.t += 1 / 60;
    touched ||= obbOverlap(ped.obb(), car.obb());
    if (heldUp === null && t > 1 && ped.v === 0) heldUp = t;
    if (heldUp !== null && roundAt === null && ped.v > 0) roundAt = t;
    if (ped.gone || ped.y >= 13.7) acrossAt = t;
  }
  return { touched, heldUp, roundAt, wentAt, acrossAt };
}

for (const npc of [false, true]) {
  const who = npc ? "traffic" : "the driven car";
  const r = standoff(npc);
  assert.ok(r.heldUp !== null, `${who}: they come up against it and wait`);
  assert.ok(r.acrossAt !== null, `${who}: they get across within ${LIMIT_S} s`);
  assert.ok(r.wentAt !== null, `${who}: the car gets going again`);
  assert.ok(r.roundAt !== null, `${who}: they set off round it`);
  // (the wait itself, before they start walking round, not the detour after it)
  assert.ok(r.roundAt - r.heldUp > 9.5, `${who}: they wait about 10 s first (${(r.roundAt - r.heldUp).toFixed(1)} s)`);
  assert.ok(r.wentAt >= r.roundAt, `${who}: the car goes only once they are on their way round`);
  assert.equal(r.touched, false, `${who}: never touches it`);
}
console.log("Someone held up by a car that stopped across their way for them walks round it");
process.exit(0);
