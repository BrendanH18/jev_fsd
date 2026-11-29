// Pedestrians. Each person is one vertex-colored skinned mesh with a shaped torso, head, jointed arms
// and legs: hips and knees, shoulders and elbows swing through a walk cycle driven by the distance
// walked, so feet do not slide. Clothes, skin, hair, height, and build vary; some carry a backpack,
// and in the rain most walk under an umbrella. Children (off a school bus) are smaller, and carry a
// backpack. People far from the camera are not drawn.

import * as THREE from "three";
import { shareActorResources } from "./actor-resources.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { hash01 } from "./geo.js";

const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xd9a47e, 0x6b4226];
const TOPS = [
  0x2b4c7e, 0x9b2c2c, 0x2f6b4f, 0xc9a227, 0x4c3a73, 0x1a1d22, 0xe2e4e8, 0x6b4a2b, 0x4a5568, 0x9c2e62, 0x7a8a99,
  0x2c2c2c,
];
const BOTTOMS = [0x1a202c, 0x2d3748, 0x2c4a73, 0x4a5568, 0x5c4630, 0x6d7885, 0x222222];
const HAIR = [0x1a1a1a, 0x3b2314, 0x6b4423, 0xa0522d, 0xd4b483, 0x9e9e9e, 0x2a1a10];
const SHOES = [0x111111, 0x3a2a1a, 0xe8e8e8, 0x2a2f38];
const UMBRELLAS = [0x111111, 0x1f3a64, 0x8a1c1c, 0x2d5a3d, 0x5a3d7a, 0xd8b030];
const HATS = [0x1d2b4a, 0x8c1d24, 0x2f4f3a, 0xd7d2c4, 0x3b3b3b, 0xc76b1e];
const HARD_HATS = [0xf4f4f0, 0xf2a20c, 0xe8d31c];
const BAGS = [0xb08a5a, 0xe9e4da, 0x2d5a3d, 0x8a1c1c, 0x1a1d22];
const DRAW_WITHIN_M = 130;
export const FAR_POSE_M = 60;
const HIP = 0.92;
const NECK = 1.6;

// What a person carries or wears beyond their clothes, seeded by their look: a phone (about one in
// five adults), a shopping bag (one in seven), a skirt or dress (one in five). Workers carry nothing.
export function carriedOf(look, { child = false, worker = false } = {}) {
  if (worker) return { phone: false, bag: false, skirt: false, cane: false };
  const r = (i) => hash01(String(look), i);
  // (about one adult in twenty-five walks with a cane, in the right hand, where a phone would be)
  const cane = !child && r(24) < 0.04;
  return {
    phone: !child && !cane && r(21) < 0.2,
    bag: !child && r(22) < 0.14,
    skirt: r(23) < (child ? 0.12 : 0.2),
    cane,
  };
}

const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
shareActorResources([material]);

// Give a geometry one flat vertex color.
function tint(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  if (g.attributes.uv) g.deleteAttribute("uv");
  return g;
}

// A limb segment hanging down from its joint (the origin), `len` long.
const segment = (r0, r1, len) => new THREE.CylinderGeometry(r0, r1, len, 8).translate(0, -len / 2, 0);
const ball = (r) => new THREE.SphereGeometry(r, 8, 6);

// What a person wears on their head, seeded by their look: a knitted toque with a pompom, a ball
// cap with its brim forward, or nothing.
export function headwearOf(look) {
  const r = hash01(String(look), 16);
  return r < 0.16 ? "toque" : r < 0.27 ? "cap" : null;
}

// (`worker`: a hi-vis vest over the top, as a tow truck's operator wears; `helmet`: a cyclist, whose
// helmet the caller adds, so no other headwear)
// `hardHat`: a road worker's hard hat in place of other headwear.
export function createPersonMesh(look = 0, { child = false, worker = false, helmet = false, hardHat = false } = {}) {
  const k = (i) => hash01(String(look), i);
  const pick = (list, i) => list[Math.floor(k(i) * list.length)];
  const skin = pick(SKIN, 1),
    top = worker ? 0xd8ff1e : pick(TOPS, 2),
    bottom = pick(BOTTOMS, 3),
    hair = pick(HAIR, 4),
    shoes = pick(SHOES, 6);
  const height = child ? 0.62 + k(5) * 0.14 : 0.9 + k(5) * 0.18,
    build = 0.9 + k(7) * 0.25;
  const longHair = k(8) < 0.35,
    backpack = child || k(9) < 0.25,
    coat = k(10) < 0.4;
  const extras = carriedOf(look, { child, worker });

  // the rigid body: pelvis, torso, neck, head, hair, backpack (local +x is forward)
  const parts = [
    tint(new THREE.CylinderGeometry(0.155, 0.15, 0.16, 10).scale(0.7, 1, 1).translate(0, 0.94, 0), bottom),
    tint(
      new THREE.CylinderGeometry(0.2, 0.155, coat ? 0.68 : 0.52, 12)
        .scale(0.62, 1, 1)
        .translate(0, coat ? 1.2 : 1.27, 0),
      top,
    ),
    tint(
      new THREE.SphereGeometry(0.2, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.62, 0.35, 1).translate(0, 1.52, 0),
      top,
    ), // shoulders
    tint(new THREE.CylinderGeometry(0.045, 0.055, 0.1, 8).translate(0, 1.58, 0), skin),
  ];
  // The head and what is on it. A child's head is larger for their height, as children's are.
  const head = [
    tint(ball(0.105).scale(1, 1.18, 0.92).translate(0.01, 1.72, 0), skin),
    tint(
      new THREE.SphereGeometry(0.112, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55)
        .scale(1.02, 1.1, 0.98)
        .translate(-0.005, 1.735, 0),
      hair,
    ),
  ];
  if (longHair)
    head.push(
      tint(
        new THREE.CylinderGeometry(0.1, 0.085, 0.24, 10, 1, true, Math.PI * 0.5, Math.PI).translate(-0.02, 1.64, 0),
        hair,
      ),
    );
  const hat = hardHat ? "hardhat" : worker || helmet ? null : headwearOf(look),
    hatColor = pick(HATS, 17);
  if (hat === "toque")
    head.push(
      tint(
        new THREE.SphereGeometry(0.122, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)
          .scale(1, 1.05, 0.98)
          .translate(-0.004, 1.75, 0),
        hatColor,
      ),
      tint(new THREE.CylinderGeometry(0.123, 0.123, 0.045, 10).translate(-0.004, 1.755, 0), hatColor),
      tint(ball(0.035).translate(-0.004, 1.885, 0), 0xf1efe8),
    );
  else if (hat === "hardhat")
    head.push(
      tint(
        new THREE.SphereGeometry(0.13, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)
          .scale(1.05, 0.95, 0.98)
          .translate(-0.004, 1.765, 0),
        pick(HARD_HATS, 18),
      ),
      tint(
        new THREE.CylinderGeometry(0.16, 0.16, 0.014, 14).scale(1.1, 1, 1).translate(0.01, 1.765, 0),
        pick(HARD_HATS, 18),
      ),
    );
  else if (hat === "cap")
    head.push(
      tint(
        new THREE.SphereGeometry(0.118, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5)
          .scale(1.02, 0.82, 0.98)
          .translate(-0.004, 1.76, 0),
        hatColor,
      ),
      tint(new THREE.BoxGeometry(0.11, 0.012, 0.15).translate(0.15, 1.765, 0), hatColor),
    );
  if (child) for (const part of head) part.translate(-0.01, -1.72, 0).scale(1.16, 1.16, 1.16).translate(0.01, 1.72, 0);
  // A skirt or a dress over the hips, flaring to the knee.
  if (extras.skirt)
    parts.push(
      tint(
        new THREE.CylinderGeometry(0.16, 0.25, 0.46, 12, 1, true).scale(0.75, 1, 1).translate(0, 0.73, 0),
        coat ? bottom : pick([top, bottom], 19),
      ),
    );
  if (backpack)
    parts.push(
      tint(
        new THREE.BoxGeometry(0.14, 0.36, 0.28).translate(-0.19, 1.3, 0),
        pick([0x1a1a1a, 0x7a2a2a, 0x2a4a7a, 0x3a5a3a], 11),
      ),
    );
  const torso = mergeGeometries(parts, false).translate(0, -HIP, 0);
  const bones = [],
    sections = [];
  const joint = (parent, x, y, z, geo) => {
    const pivot = new THREE.Bone();
    pivot.position.set(x, y, z);
    parent?.add(pivot);
    pivot.updateWorldMatrix(true, false);
    // Each section moves rigidly with this joint. Store its vertices in the common bind pose.
    sections.push(geo.applyMatrix4(pivot.matrixWorld));
    bones.push(pivot);
    return pivot;
  };
  const body = joint(null, 0, HIP, 0, torso); // bobs with each step, leans on a bike
  // The head turns on the neck, to look about while waiting or down at a phone.
  const neck = joint(body, 0, NECK - HIP, 0, mergeGeometries(head, false).translate(0, -NECK, 0));
  const legs = [],
    arms = [];
  for (const side of [-1, 1]) {
    const hip = joint(body, 0, 0, side * 0.085, tint(segment(0.075 * build, 0.058, 0.43), bottom));
    const knee = joint(
      hip,
      0,
      -0.43,
      0,
      mergeGeometries(
        [
          tint(segment(0.056, 0.042, 0.43), bottom),
          tint(new THREE.BoxGeometry(0.24, 0.07, 0.095).translate(0.05, -0.46, 0), shoes),
        ],
        false,
      ),
    );
    legs.push({ hip, knee, side });
    const shoulder = joint(
      body,
      0,
      1.48 - HIP,
      side * 0.2 * build,
      tint(segment(0.047, 0.04, 0.29), coat ? top : pick([top, skin], 12)),
    );
    // (in the right hand, some carry a phone; in the left, a shopping bag)
    const hand = [tint(segment(0.04, 0.033, 0.25), coat ? top : skin), tint(ball(0.042).translate(0, -0.28, 0), skin)];
    if (side > 0 && extras.cane)
      hand.push(
        tint(new THREE.CylinderGeometry(0.011, 0.011, 0.86, 5).translate(0.03, -0.72, 0), 0x3b2a1e),
        tint(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 5).rotateZ(Math.PI / 2).translate(0.02, -0.29, 0), 0x3b2a1e),
      );
    if (side > 0 && extras.phone)
      hand.push(tint(new THREE.BoxGeometry(0.075, 0.15, 0.012).translate(0.04, -0.3, 0), 0x15171a));
    if (side < 0 && extras.bag)
      hand.push(
        tint(new THREE.BoxGeometry(0.1, 0.3, 0.3).translate(0, -0.5, -0.04), pick(BAGS, 20)),
        tint(new THREE.TorusGeometry(0.06, 0.008, 4, 10, Math.PI).translate(0, -0.35, -0.04), 0x2a2a2a),
      );
    const elbow = joint(shoulder, 0, -0.29, 0, mergeGeometries(hand, false));
    arms.push({ shoulder, elbow, side });
  }
  // Append the umbrella at its bind position. Closing it shortens the same draw.
  const canopy = new THREE.ConeGeometry(0.55, 0.22, 10, 1, true).translate(0, 0.11, 0);
  const umbrella = mergeGeometries(
    [
      tint(canopy, pick(UMBRELLAS, 13)),
      tint(new THREE.CylinderGeometry(0.01, 0.01, 0.8, 5).translate(0, -0.3, 0), 0x333333),
    ],
    false,
  ).translate(0.12, 1.98, 0.16);
  const geometry = mergeGeometries([...sections, umbrella], false);
  const count = geometry.attributes.position.count;
  const indices = new Uint8Array(count * 4),
    weights = new Uint8Array(count * 4);
  let vertex = 0;
  for (const [index, section] of sections.entries()) {
    const end = vertex + section.attributes.position.count;
    for (; vertex < end; vertex++) indices[4 * vertex] = index;
  }
  // The umbrella's remaining indices already point to the body (bone zero).
  for (let i = 0; i < count; i++) weights[4 * i] = 1;
  geometry.setAttribute("skinIndex", new THREE.BufferAttribute(indices, 4));
  geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
  geometry.setDrawRange(0, vertex);
  const g = new THREE.SkinnedMesh(geometry, material);
  g.add(body);
  g.bind(new THREE.Skeleton(bones));
  // Bounds in person space enclose the longest arm reach, stride and open umbrella in every pose.
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, HIP, 0), 1.5);
  g.castShadow = true;
  g.receiveShadow = true;
  g.scale.setScalar(height);
  g.userData = {
    legs,
    arms,
    body,
    neck,
    ...extras,
    child,
    umbrellaStart: vertex,
    carries: k(14) < 0.75,
    hat,
    idle: k(15) * Math.PI * 2,
    lift: 0.12 * build,
  };
  return g;
}

const RUN_MPS = 2.2; // faster than this, a person runs: leaning in, elbows bent, a longer stride

// Follow the simulation: place, face, and animate. `camera` culls the far ones; `rain` opens the
// umbrellas; `t` (seconds) lets someone standing shift their weight now and then. Between frames a
// few tenths of a second apart, the stride eases in and out and the body turns toward its heading,
// so people neither snap to a halt nor spin on the spot; any other gap (a first frame, a seek) snaps.
// `rain` may also be the weather's name: "rain" opens umbrellas, "snow" has people hunch in the cold.
export function syncPerson(mesh, ped, camera, weather = false, t = 0) {
  const rain = weather === true || weather === "rain",
    cold = weather === "snow";
  const far =
    Math.abs(ped.x - camera.position.x) > DRAW_WITHIN_M || Math.abs(-ped.y - camera.position.z) > DRAW_WITHIN_M;
  mesh.visible = !far;
  if (far) return;
  const u = mesh.userData;
  const dt = Number.isFinite(t) && Number.isFinite(u.lastT) ? t - u.lastT : 0;
  u.lastT = Number.isFinite(t) ? t : u.lastT;
  const easing = dt > 0 && dt < 0.5;
  mesh.position.set(ped.x, 0, -ped.y);
  const psi = Number.isFinite(ped.psi) ? ped.psi : 0;
  mesh.rotation.y = easing ? turnToward(mesh.rotation.y, psi, dt, 9) : psi;
  const down = ped.frozen > 0;
  mesh.rotation.x = down ? Math.PI / 2 : 0; // knocked down
  // (lying on their side, a person's shoulder rests on the road rather than half under it)
  mesh.position.y = down ? (u.lift ?? 0) * mesh.scale.y : 0;
  // Far off (a few pixels tall), a person's joints are posed every third frame, which nobody can see.
  const distance = Math.hypot(ped.x - camera.position.x, -ped.y - camera.position.z);
  if (easing && distance > FAR_POSE_M && (u.skipped = ((u.skipped ?? 0) + 1) % 3) !== 0) return;
  const moving = !down && ped.v > 0.1;
  const phi = Number.isFinite(ped.phase) ? ped.phase * 4.2 : 0;
  const run = moving ? Math.max(0, Math.min(1, (ped.v - RUN_MPS) / 1.5)) : 0;
  const target = moving ? Math.min(1, ped.v / 1.3) * (1 + 0.45 * run) : 0;
  const stride = down ? 0 : easing ? (u.stride ?? 0) + (target - (u.stride ?? 0)) * Math.min(1, dt * 6) : target;
  u.stride = stride;
  const striding = stride > 0.01;
  const umbrellaUp = rain && u.carries && !(ped.frozen > 0);
  // Out in the rain without an umbrella, or in the snow, a person hunches into it, shoulders up.
  const hunch = (rain || cold) && !umbrellaUp && !down ? 1 : 0;
  // Standing still, a phone comes up in front of its owner, who looks down at it.
  const onPhone = u.phone && !striding && !down && !umbrellaUp;
  mesh.geometry.setDrawRange(0, umbrellaUp ? Infinity : u.umbrellaStart);
  for (const { hip, knee, side } of u.legs) {
    // (knocked down, lying on their side: the walk stops, the legs a little apart, knees bent)
    hip.rotation.x = down ? -side * 0.22 : 0;
    if (down) {
      hip.rotation.z = 0;
      knee.rotation.z = -0.55;
      continue;
    }
    const p = phi + (side > 0 ? Math.PI : 0);
    hip.rotation.z = 0.42 * stride * Math.sin(p);
    // the knee bends as the leg swings through, and stays nearly straight while it carries weight
    knee.rotation.z = -stride * (0.08 + 0.75 * Math.max(0, Math.sin(p + 1.2)) ** 2);
  }
  for (const { shoulder, elbow, side } of u.arms) {
    const p = phi + (side > 0 ? 0 : Math.PI);
    if (umbrellaUp && side > 0) {
      shoulder.rotation.z = 0.5;
      shoulder.rotation.x = 0.25;
      elbow.rotation.z = 1.3;
      continue;
    }
    if (down) {
      // (arms flung out to the sides)
      shoulder.rotation.z = 0.4;
      shoulder.rotation.x = -side * 1.1;
      elbow.rotation.z = 0.35;
      continue;
    }
    if (onPhone && side > 0) {
      shoulder.rotation.z = 0.35;
      shoulder.rotation.x = 0.12;
      elbow.rotation.z = 1.45;
      continue;
    }
    // (a bag's weight, or a cane planted with each step, keeps that arm from swinging far)
    const swing = (side < 0 && u.bag) || (side > 0 && u.cane) ? 0.4 : 1;
    shoulder.rotation.x = side * (0.06 - 0.05 * hunch);
    shoulder.rotation.z = 0.32 * stride * swing * Math.sin(p);
    elbow.rotation.z = 0.25 + 0.25 * stride * Math.max(0, Math.sin(p)) + 1.1 * run + 0.5 * hunch;
  }
  // (a child's step is bouncier than an adult's)
  u.body.position.y = HIP + (striding ? (u.child ? 0.042 : 0.025) * Math.abs(Math.cos(phi)) * stride : 0);
  u.body.rotation.z = (run > 0 ? -0.2 * run : 0) - 0.14 * hunch;
  // The shoulders turn a little against the hips with each step.
  u.body.rotation.y = striding ? -0.09 * stride * Math.sin(phi) : 0;
  // Standing still, a person sways a little from foot to foot, each on their own rhythm.
  const sway = !moving && !down && Number.isFinite(t) ? Math.sin(t * 0.9 + (u.idle ?? 0)) : 0;
  u.body.rotation.x = 0.025 * sway;
  if (u.neck) {
    // Waiting, people look about, now one way down the street, now the other; on a phone, down at it.
    const look = !moving && !down && !onPhone && Number.isFinite(t) ? lookAbout(t, u.idle ?? 0) : 0;
    u.neck.rotation.y = look;
    u.neck.rotation.z = onPhone ? -0.45 : hunch ? -0.12 : 0;
  }
}

// Where someone waiting turns their head (rad, left positive): a slow glance up the street and down
// it, held for a while, on each person's own rhythm.
export function lookAbout(t, offset = 0) {
  const s = Math.sin(t * 0.37 + offset * 1.7);
  return 0.75 * Math.sign(s) * Math.min(1, Math.abs(s) * 2.2) * (0.6 + 0.4 * Math.sin(offset));
}

function turnToward(from, to, dt, rate) {
  const d = Math.atan2(Math.sin(to - from), Math.cos(to - from));
  return from + d * Math.min(1, dt * rate);
}

// The driven car's driver: seated, leaning back a little, hands on the wheel. `seat` is the cushion
// (x, y, z on the car body) and `wheel` the steering wheel's centre (x, y).
export function poseDriver(mesh, seat) {
  const u = mesh.userData;
  const s = 0.88;
  mesh.scale.setScalar(s);
  mesh.position.set(seat.x + 0.06, seat.y + 0.04 - HIP * s, seat.z);
  u.body.rotation.z = 0.28;
  for (const { hip, knee } of u.legs) {
    hip.rotation.z = Math.PI / 2 - 0.2;
    knee.rotation.z = -1.35;
  }
  for (const { shoulder, elbow, side } of u.arms) {
    shoulder.rotation.z = 1.05;
    shoulder.rotation.x = side * -0.08;
    elbow.rotation.z = 0.4;
  }
  if (u.neck) u.neck.rotation.z = -0.22; // (looking down the road, not at the roof lining)
  mesh.geometry.setDrawRange(0, u.umbrellaStart);
  u.driver = true;
}

// A person seated on a bicycle: leaning over the bars, hands on the grips, feet on the pedals.
// `crank` is the crank angle (rad). `state` (cars.js riderState): stopped, the left foot comes off its
// pedal down to the road and the rider sits up; standing, they rise out of the saddle over the
// pedals to pull away; otherwise they pedal seated.
// `signal` ("left" or "right"): the rider holds that arm straight out, to show the turn.
export function poseRider(mesh, crank, state = "pedalling", signal = null) {
  const u = mesh.userData;
  const stopped = state === "stopped",
    standing = state === "standing";
  u.body.rotation.z = stopped ? -0.3 : standing ? -0.4 : -0.55;
  if (Number.isFinite(u.seatY)) mesh.position.y = u.seatY + (standing ? 0.09 : 0);
  for (const { hip, knee, side } of u.legs) {
    if (stopped && side < 0) {
      // (the foot down: the leg straight, a little out and forward, to the road)
      hip.rotation.z = 0.32;
      hip.rotation.x = -0.12;
      knee.rotation.z = -0.08;
      continue;
    }
    hip.rotation.x = 0;
    const c = crank + (side > 0 ? Math.PI : 0);
    hip.rotation.z = (standing ? 0.7 : 1.05) + 0.4 * Math.sin(c);
    knee.rotation.z = (standing ? -0.8 : -1.25) - 0.45 * Math.cos(c);
  }
  for (const { shoulder, elbow, side } of u.arms) {
    if ((signal === "left" && side < 0) || (signal === "right" && side > 0)) {
      shoulder.rotation.z = 0.55;
      shoulder.rotation.x = -side * 1.45;
      elbow.rotation.z = 0;
      continue;
    }
    shoulder.rotation.z = stopped ? 1.0 : 1.25;
    shoulder.rotation.x = side * 0.1;
    elbow.rotation.z = stopped ? 0.55 : 0.35;
  }
  // (bent over the bars, the rider still looks up the road ahead, and over the shoulder before a turn)
  if (u.neck) {
    u.neck.rotation.z = stopped ? 0.1 : 0.4;
    u.neck.rotation.y = signal === "left" ? 0.65 : signal === "right" ? -0.65 : 0;
  }
  mesh.geometry.setDrawRange(0, u.umbrellaStart);
}
