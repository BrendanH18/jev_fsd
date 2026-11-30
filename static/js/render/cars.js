import {
  rollWheels,
  advanceRotation,
  animationTime,
  readBrakeLevel,
  flashPhase,
  followAnimation,
  springToward,
} from "./actor-motion.js";
// Car meshes: a body and a greenhouse lofted through rounded sections along the side profile
// (car-loft.js), a painted roof and pillars on the glass, lights, plates, and wheels with rims. Six silhouettes use the driven
// model's dimensions; numeric traffic styles share CAR. Local +X is forward, +Z is right, rear axle at origin.
// Cyclists are here too; pedestrians are in people.js.

import * as THREE from "three";
import { shareActorResources, rememberActorMaterial } from "./actor-resources.js";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import {
  growOutline,
  loftSurface,
  outlineRow,
  outlineSpan,
  planHalfWidth,
  ringSideZ,
  sectionRing,
  surfaceLine,
} from "./car-loft.js";
import { BIKE, CAR } from "../sim/vehicle.js";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { blobTexture, glowTexture, poolTexture } from "./textures.js";
import { analyticHeadlights } from "./night-lights.js";
import { hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { createPersonMesh, poseRider } from "./people.js";
import { chunkLOD } from "./lod.js";
import { multiDrawAvailable } from "./batching.js";
import { buildBatchedParkedCars } from "./parked-batch.js";
import { skipInMirror } from "./reflection.js";
import { addEgoEffects, syncEgoEffects, syncRearGlow } from "./ego-effects.js";
import { addBeaconSpill } from "./actor-details.js";

const XR = -CAR.rearOverhang,
  W = CAR.width;
const PITCH_PER_MS2 = 0.0045; // rad of nose dive per m/s^2 of braking (about 2 deg at 8 m/s^2)
const ROLL_PER_MS2 = 0.007; // rad of body roll per m/s^2 of cornering (about 3.5 deg at 0.9 g)

// Profiles in (x forward, y up). `body` is the lower shell and `glass` the greenhouse; the painted
// roof is the top of the greenhouse from the windshield header back, lofted just proud of the glass.
// Arches are cut around wheels of radius `tire`.
const STYLE_HEIGHT = { hatch: 1.48, sedan: 1.45, sport: 1.29, wagon: 1.53, suv: 1.79, pickup: 1.87 };
function profile(name, spec = CAR, height = STYLE_HEIGHT[name]) {
  const xr = -spec.rearOverhang,
    xf = spec.length - spec.rearOverhang,
    wb = spec.wheelbase;
  const utility = name === "suv" || name === "pickup",
    sport = name === "sport";
  const tire = name === "pickup" ? 0.4 : name === "suv" ? 0.375 : sport ? 0.325 : name === "hatch" ? 0.305 : 0.33;
  const sill = utility ? 0.4 : sport ? 0.25 : 0.3;
  const belt = name === "pickup" ? 1.25 : utility ? 1.12 : sport ? 0.87 : name === "wagon" ? 1.01 : 0.99;
  const roof = height - 0.065;
  const hood = wb * (name === "pickup" ? 0.86 : sport ? 0.76 : 0.75);
  let glass;
  if (name === "pickup") {
    glass = [
      [wb * 0.23, belt],
      [hood, belt],
      [wb * 0.6, roof - 0.025],
      [wb * 0.25, roof],
    ];
  } else if (name === "suv" || name === "wagon" || name === "hatch") {
    glass = [
      [xr + 0.13, belt],
      [hood, belt],
      [wb * 0.5, roof - 0.03],
      [xr + 0.35, roof],
      [xr + 0.13, roof - 0.3],
    ];
  } else {
    glass = [
      [xr + 0.46, belt],
      [hood, belt],
      [wb * (sport ? 0.4 : 0.48), roof - 0.03],
      [wb * (sport ? 0.06 : 0.035), roof],
    ];
  }
  const nose = [
    [xf - 0.06, sill + 0.09],
    [xf - 0.035, belt - (sport ? 0.34 : 0.3)],
    [xf - 0.1, belt - 0.17],
    [xf - 0.5, belt - 0.08],
    [hood + 0.22, belt - 0.025],
    [hood, belt],
  ];
  const tail =
    name === "pickup"
      ? [
          [wb * 0.23, belt],
          [wb * 0.23, belt - 0.32],
          [xr + 0.1, belt - 0.32],
          [xr + 0.055, sill + 0.12],
        ]
      : [
          [xr + 0.15, belt],
          [xr + 0.05, belt - 0.09],
          [xr + 0.025, belt - 0.34],
          [xr + 0.07, sill + 0.06],
        ];
  return {
    name,
    spec,
    xr,
    xf,
    width: spec.width,
    tire,
    sill,
    belt,
    nose,
    tail,
    glass,
    pillar: wb * (name === "pickup" ? 0.49 : sport ? 0.16 : 0.28),
    mirrorX: hood - 0.15,
    noseY: belt - (sport ? 0.2 : utility ? 0.28 : 0.24),
    tailY: name === "pickup" ? belt - 0.11 : belt - 0.15,
    lampHeight: utility ? 0.21 : sport ? 0.08 : 0.13,
    lampWidth: name === "pickup" ? 0.38 : sport ? 0.5 : name === "hatch" ? 0.36 : 0.44,
    grilleWidth: utility ? 0.65 : sport ? 0.64 : name === "hatch" ? 0.42 : 0.48,
    grilleHeight: utility ? 0.3 : sport ? 0.16 : 0.21,
    spokes: sport ? 10 : name === "wagon" ? 7 : utility ? 6 : 5,
    rimFraction: sport ? 0.79 : utility ? 0.62 : 0.68,
  };
}
const STYLES = Object.fromEntries(Object.keys(STYLE_HEIGHT).map((name) => [name, profile(name)]));
const wheelsAt = (spec) => [
  [spec.wheelbase, spec.track / 2],
  [spec.wheelbase, -spec.track / 2],
  [0, spec.track / 2],
  [0, -spec.track / 2],
];

// The lower shell: along the bottom from rear to front with an arch over each wheel, up the nose,
// back along the beltline and hood, down the tail. Counter-clockwise seen from +Z.
function bodyOutline(st) {
  const pts = [[st.xr + 0.08, st.sill]];
  for (const cx of [0, st.spec.wheelbase]) {
    const r = st.tire + 0.07,
      cy = st.tire;
    for (let k = 0; k <= 10; k++) {
      const a = Math.PI - (k / 10) * Math.PI;
      pts.push([cx + Math.cos(a) * r, Math.max(st.sill, cy + Math.sin(a) * r)]);
    }
  }
  pts.push([st.xf - 0.08, st.sill]);
  return pts.concat(st.nose, st.tail);
}

const roofLine = (st) => Math.max(...st.glass.map((p) => p[1])) - 0.07;

// The part of a polygon above y = cut (Sutherland-Hodgman against one edge).
function clipAbove(poly, cut) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const ina = a[1] >= cut,
      inb = b[1] >= cut;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (cut - a[1]) / (b[1] - a[1]);
      out.push([a[0] + (b[0] - a[0]) * t, cut]);
    }
  }
  return out;
}

const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z).toNonIndexed();
// Keep the chassis inside the inner tire faces, and side trim clear of both wheel arches.
const chassisGeometry = (st) =>
  box(st.spec.length - 0.5, 0.1, st.spec.track - 0.3, (st.xr + st.xf) / 2, st.sill - 0.02, 0);
const rockerGeometries = (st) =>
  [-1, 1].map((sign) =>
    box(
      st.spec.wheelbase - 2 * (st.tire + 0.1),
      st.name === "suv" || st.name === "pickup" ? 0.12 : 0.06,
      0.035,
      st.spec.wheelbase / 2,
      st.sill + 0.04,
      sign * (st.width / 2 - 0.018),
    ),
  );
// a box with rounded edges, for lamps and trim
const pill = (sx, sy, sz, x, y, z, r = 0.03) => {
  const shape = new THREE.Shape();
  const w = sz / 2 - r,
    h = sy / 2 - r;
  shape.moveTo(-w, -sy / 2);
  shape.lineTo(w, -sy / 2);
  shape.quadraticCurveTo(sz / 2, -sy / 2, sz / 2, -h);
  shape.lineTo(sz / 2, h);
  shape.quadraticCurveTo(sz / 2, sy / 2, w, sy / 2);
  shape.lineTo(-w, sy / 2);
  shape.quadraticCurveTo(-sz / 2, sy / 2, -sz / 2, h);
  shape.lineTo(-sz / 2, -h);
  shape.quadraticCurveTo(-sz / 2, -sy / 2, -w, -sy / 2);
  const g = new THREE.ExtrudeGeometry(shape, { depth: sx, bevelEnabled: false, curveSegments: 3 });
  g.translate(0, 0, -sx / 2)
    .rotateY(Math.PI / 2)
    .translate(x, y, z);
  return g.index ? g.toNonIndexed() : g;
};
// Merge parts into one indexed buffer (each vertex shared by the faces that agree on it), keeping
// the vertex ranges of named parts (`tag`) for inspection.
const merge = (parts) => {
  const shared = parts.map((p) => (p.index ? p : mergeVertices(p)));
  const g = mergeGeometries(shared, false);
  const ranges = {};
  let start = 0;
  shared.forEach((p, i) => {
    const count = p.attributes.position.count;
    if (parts[i].userData.part) (ranges[parts[i].userData.part] ??= []).push({ start, count });
    start += count;
  });
  g.userData.parts = ranges;
  return g;
};
const tag = (name, parts) => {
  for (const part of parts) part.userData.part = name;
  return parts;
};

// Every static part of a style merged per material, so a car is a handful of draw calls.
const geoCache = new Map();

const smooth = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
// (the ring rows from halfway round the top corner on one side to halfway on the other: the roof)
const roofRows = (k) => Array.from({ length: k + 7 }, (_, i) => k + 4 + k / 2 + i);

// The lofted surfaces of a style: the lower body and the greenhouse, and where each panel is, so
// trim placed on them sits on the metal or the glass. `k` is the corner detail of each section.
function bodySurfaces(st, { step = 0.08, k = 4 } = {}) {
  const { name, xr, width: w } = st;
  const utility = name === "suv" || name === "pickup",
    coupe = name === "sport";
  const roof = roofLine(st);
  const poly = growOutline(bodyOutline(st), 0.063);
  const xs = poly.map((p) => p[0]);
  const min = Math.min(...xs),
    max = Math.max(...xs);
  // The plan view rounds most at a coupe's long nose and least at the pickup's square bed.
  const pull = coupe ? 0.15 : name === "pickup" ? 0.05 : utility ? 0.09 : 0.12;
  const half = (x) => planHalfWidth(x, w / 2, min, max, pull, coupe ? 0.55 : 0.42, name === "pickup" ? 0.2 : 0.38);
  // The hood crowns; a sedan's and a coupe's trunk lid sits in a shallow recess between the fenders.
  const hood = st.glass[1][0],
    deckEnd = st.glass[0][0];
  const recess = name === "sedan" || coupe;
  const crown = (x) =>
    0.012 +
    0.02 * smooth(hood - 0.25, hood + 0.05, x) -
    (recess ? 0.032 * (1 - smooth(deckEnd - 0.06, deckEnd + 0.1, x)) : 0);
  const ring = { rb: 0.07, rt: coupe ? 0.15 : 0.13, tumble: utility ? 0.035 : 0.07, top: roof, crown, k };
  const glassPoly = growOutline(st.glass, 0.03);
  const gxs = glassPoly.map((p) => p[0]);
  const gmin = Math.min(...gxs),
    gmax = Math.max(...gxs);
  const glassHalf = (x) => planHalfWidth(x, w * 0.43, gmin, gmax, 0.035, 0.3, 0.3);
  const glassRing = { rb: 0.012, rt: 0.11, tumble: utility ? 0.12 : 0.16, top: roof + 0.05, crown: 0.03, k };
  const header = clipAbove(glassPoly, roof).map((p) => p[0]);
  const sectionAt = (x) => {
    const span = outlineSpan(poly, x);
    return span && sectionRing(span[0], span[1], half(x), { ...ring, crown: crown(x) });
  };
  const glassAt = (x) => {
    const span = outlineSpan(glassPoly, x);
    return span && sectionRing(span[0], span[1], glassHalf(x), glassRing);
  };
  return {
    roof,
    glassPoly,
    half,
    min,
    max,
    paint: loftSurface(poly, { half, ring, step, extra: [hood, deckEnd] }),
    glass: loftSurface(glassPoly, { half: glassHalf, ring: glassRing, step, extra: header }),
    // The painted roof: the top of the greenhouse from the windshield header back, a few
    // millimetres proud of the glass.
    roofSkin: loftSurface(glassPoly, {
      half: glassHalf,
      ring: glassRing,
      step,
      extra: header,
      rows: roofRows(k),
      pad: 0.006,
      keep: (_x, span) => span[1] >= roof - 1e-6,
    }),
    // the panel's right-hand surface at (x, y), and the top of a section at (x, z)
    sideZ: (x, y) => ringSideZ(sectionAt(x) ?? [[w / 2, y]], y),
    glassZ: (x, y) => ringSideZ(glassAt(x) ?? [[w * 0.43, y]], y),
    topY(x, z) {
      const pts = sectionAt(x);
      if (!pts) return st.belt;
      const top = pts.filter(([, y], i) => i > 0 && y > (pts[0][1] + Math.max(...pts.map((p) => p[1]))) / 2);
      top.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i + 1 < top.length; i++)
        if ((z - top[i][0]) * (z - top[i + 1][0]) <= 0 && top[i][0] !== top[i + 1][0])
          return top[i][1] + ((z - top[i][0]) / (top[i + 1][0] - top[i][0])) * (top[i + 1][1] - top[i][1]);
      return Math.max(...top.map((p) => p[1]));
    },
    xr,
  };
}

// Lines painted on the right-hand panel (mirrored to the left): `pts` as [x, y] along the surface.
function sideLine(surface, pts, across, half, z = surface.sideZ) {
  return [-1, 1].map((sign) =>
    surfaceLine(
      pts.map(([x, y]) => ({ p: [x, y, sign * z(x, y)], n: [0, 0, sign] })),
      across,
      half,
    ),
  );
}

function styleGeometry(name, spec = CAR, height = STYLE_HEIGHT[name]) {
  const key = `body-${name}:${spec.length}:${spec.width}:${spec.wheelbase}:${spec.rearOverhang}:${height}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const st = profile(name, spec, height);
  const { xr, xf, width: w, noseY, tailY } = st;
  const surface = bodySurfaces(st);
  const roof = surface.roof,
    utility = name === "suv" || name === "pickup",
    coupe = name === "sport";
  const side = (fn) => [fn(-1), fn(1)];
  // Lamps keep inside the rounded corners of the plan view.
  const zLamp = Math.min(w / 2 - st.lampWidth / 2 - 0.1, surface.half(xf - 0.05) - st.lampWidth / 2 - 0.03);
  const outline = bodyOutline(st);
  const along = (from, to, y, n = 24) =>
    Array.from({ length: n + 1 }, (_, i) => [from + ((to - from) * i) / n, y]).filter(([x]) => {
      const span = outlineSpan(outline, x);
      return span && span[1] > y + 0.05 && span[0] < y - 0.02;
    });
  const upright = (x, from, to, n = 8) => Array.from({ length: n + 1 }, (_, i) => [x, from + ((to - from) * i) / n]);
  const bodyParts = [
    ...tag("body", [surface.paint]),
    ...tag("roof", [surface.roofSkin]),
    ...side((sign) => box(0.23, utility ? 0.12 : 0.09, 0.14, st.mirrorX, st.belt + 0.085, sign * (w / 2 + 0.045))),
  ];
  const trim = [
    pill(0.045, st.grilleHeight, w * st.grilleWidth, xf + 0.018, st.sill + st.grilleHeight * 0.64, 0, 0.035),
    chassisGeometry(st),
    ...rockerGeometries(st),
    // (the window line's rubber seal, on the shoulder below the glass)
    ...side((sign) =>
      box(
        st.glass[1][0] - st.glass[0][0],
        0.03,
        0.045,
        (st.glass[1][0] + st.glass[0][0]) / 2,
        st.belt + 0.06,
        sign * (surface.glassZ((st.glass[1][0] + st.glass[0][0]) / 2, st.belt + 0.08) + 0.01),
      ),
    ),
    box(0.075, coupe ? 0.045 : 0.09, w * 0.84, xf + 0.005, st.sill + 0.01, 0),
    box(0.075, 0.1, w * 0.84, xr - 0.015, st.sill + 0.045, 0),
    ...side((sign) => box(0.018, 0.045, 0.14, st.mirrorX - 0.095, st.belt + 0.085, sign * (w / 2 + 0.045))),
  ];
  // Door shut lines: the front door from the windshield's base to the B-pillar, then a rear door
  // to just ahead of the rear wheel (a coupe has one long door, the pickup's crew cab ends at its bed).
  const doorTop = st.belt - 0.03,
    doorBottom = st.sill + 0.09;
  const shuts = [Math.min(st.glass[1][0] - 0.06, spec.wheelbase - st.tire - 0.15), st.pillar];
  if (!coupe) shuts.push(name === "pickup" ? st.glass[0][0] + 0.06 : st.tire + 0.24);
  for (const x of shuts)
    trim.push(...tag("shut-line", sideLine(surface, upright(x, doorBottom, doorTop), [1, 0, 0], 0.004)));
  trim.push(...tag("shut-line", sideLine(surface, along(shuts.at(-1), shuts[0], doorBottom), [0, 1, 0], 0.004)));
  // A trunk lid recessed between the rear fenders, outlined by its shut lines.
  if (name === "sedan" || coupe) {
    const lidFront = st.glass[0][0] - 0.03,
      lidRear = xr + 0.17,
      lidZ = (w / 2) * 0.62;
    const deck = (pts) =>
      surfaceLine(
        pts.map(([x, z]) => ({ p: [x, surface.topY(x, z), z], n: [0, 1, 0] })),
        pts[0][0] === pts.at(-1)[0] ? [1, 0, 0] : [0, 0, 1],
        0.004,
      );
    const run = (x0, z0, x1, z1) =>
      Array.from({ length: 9 }, (_, i) => [x0 + ((x1 - x0) * i) / 8, z0 + ((z1 - z0) * i) / 8]);
    trim.push(
      ...tag("trunk-lid", [
        deck(run(lidRear, -lidZ, lidFront, -lidZ)),
        deck(run(lidRear, lidZ, lidFront, lidZ)),
        deck(run(lidFront, -lidZ, lidFront, lidZ)),
      ]),
    );
  }
  // Dark liners give each wheel arch its depth instead of showing the painted underside.
  for (const [x, z] of wheelsAt(spec))
    trim.push(...tag("arch-liner", [archLiner(st.tire + 0.06, Math.sign(z) * (w / 2 - 0.2), x, st.tire)]));
  // A rear diffuser under the bumper: a valance with strakes (four on the coupe), and a lower
  // intake in the front fascia (with a splitter lip on the coupe).
  const strakes = coupe ? 4 : 2;
  trim.push(...tag("diffuser", [box(0.5, 0.025, w * 0.62, xr + 0.25, st.sill - 0.005, 0)]));
  for (let i = 0; i < strakes; i++) {
    const z = ((i + 0.5) / strakes - 0.5) * w * (coupe ? 0.42 : 0.3);
    trim.push(...tag("diffuser-strake", [box(0.42, 0.075, 0.018, xr + 0.23, st.sill + 0.03, z)]));
  }
  trim.push(
    ...tag("intake", [
      pill(0.03, coupe ? 0.07 : 0.06, w * (coupe ? 0.62 : 0.5), xf - 0.035, st.sill + 0.075, 0, 0.025),
    ]),
  );
  if (coupe) trim.push(...tag("splitter", [box(0.12, 0.018, w * 0.8, xf - 0.02, st.sill - 0.035, 0)]));
  const chrome = [];
  const seatY = st.sill + (utility ? 0.3 : 0.18),
    seatX = st.glass[1][0] - 0.55;
  // Dashboard and seats sit behind the smoked windows, while traffic/parked glass remains opaque.
  trim.push(
    box(0.37, 0.13, w * 0.66, st.glass[1][0] - 0.14, st.belt - 0.13, 0),
    box(0.7, 0.2, 0.22, seatX - 0.12, seatY - 0.06, 0),
  );
  for (const sign of [-1, 1]) {
    trim.push(
      box(0.43, 0.1, 0.41, seatX - 0.13, seatY, sign * w * 0.23),
      box(0.1, 0.43, 0.41, seatX - 0.3, seatY + 0.24, sign * w * 0.23),
      box(0.105, 0.14, 0.26, seatX - 0.31, seatY + 0.49, sign * w * 0.23),
    );
  }
  const steering = new THREE.TorusGeometry(0.15, 0.021, 5, 14)
    .rotateY(Math.PI / 2)
    .translate(seatX + 0.21, st.belt - 0.1, -w * 0.23);
  trim.push(steering);
  // Pillars lie on the lofted glass, just proud of it, whatever the section's corner does there.
  const pillarBar = (a, b, sign, thick = 0.055) => {
    const onGlass = ([x, y]) => {
      const top = (outlineSpan(st.glass, x)?.[1] ?? y) - 0.02;
      const yy = Math.min(y, top);
      return new THREE.Vector3(x, yy, sign * (surface.glassZ(x, yy) + 0.012));
    };
    const av = onGlass(a),
      bv = onGlass(b);
    const delta = bv.clone().sub(av),
      geometry = new THREE.BoxGeometry(delta.length(), 0.065, thick);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), delta.normalize()));
    return geometry.translate(...av.add(bv).multiplyScalar(0.5).toArray()).toNonIndexed();
  };
  for (const sign of [-1, 1]) {
    bodyParts.push(pillarBar(st.glass[1], st.glass[2], sign));
    const rear = st.glass.slice(3).concat([st.glass[0]]);
    for (let i = 0; i < rear.length - 1; i++) bodyParts.push(pillarBar(rear[i], rear[i + 1], sign));
    // (the B-pillar, black on the side glass)
    trim.push(...tag("b-pillar", [pillarBar([st.pillar, st.belt], [st.pillar, roof], sign, 0.035)]));
    const handle = (x) => {
      const y = st.belt - 0.16;
      return tag("door-handle", [box(0.15, 0.027, 0.025, x, y, sign * (surface.sideZ(x, y) + 0.008))])[0];
    };
    chrome.push(handle(st.pillar + (coupe ? 0.45 : 0.36)));
    if (!coupe) chrome.push(handle(st.pillar - 0.42));
  }
  // A fine belt crease and proper lamp housings give each body a readable shoulder line.
  chrome.push(...tag("belt-crease", sideLine(surface, along(xr + 0.33, xf - 0.33, st.belt - 0.085), [0, 1, 0], 0.006)));
  const grilleRows = utility ? 3 : coupe ? 1 : 2;
  for (let i = 0; i < grilleRows; i++)
    chrome.push(
      box(0.05, 0.014, w * st.grilleWidth * 0.92, xf + 0.041, st.sill + st.grilleHeight * (0.4 + i * 0.28), 0),
    );
  if (utility) {
    for (const [x, z] of wheelsAt(spec))
      trim.push(
        new THREE.TorusGeometry(st.tire + 0.067, 0.035, 5, 18, Math.PI).translate(
          x,
          st.tire,
          Math.sign(z) * (w / 2 - 0.019),
        ),
      );
    chrome.push(box(0.095, 0.08, w * 0.76, xf + 0.035, st.sill + 0.12, 0));
  }
  if (name === "wagon" || name === "suv") {
    const roofRear = st.glass[3][0] + 0.18,
      roofFront = st.glass[2][0] - 0.12;
    chrome.push(
      ...side((sign) =>
        box(roofFront - roofRear, 0.045, 0.04, (roofRear + roofFront) / 2, roof + 0.075, sign * w * 0.32),
      ),
    );
    bodyParts.push(box(0.16, 0.045, w * 0.7, xr + 0.21, roof + 0.013, 0)); // rear spoiler
    if (name === "wagon") trim.push(box(0.065, roof - st.belt, w * 0.74, xr + 0.62, (roof + st.belt) / 2, 0));
  }
  // Exhaust tips: twin either side of the coupe's diffuser, twin on the wagon and SUV, one otherwise.
  const tips = coupe ? [-0.3, 0.3] : name === "wagon" || name === "suv" ? [-0.34, -0.27] : [-0.3];
  chrome.push(
    ...tag(
      "exhaust",
      tips.map((f) =>
        new THREE.CylinderGeometry(0.04, 0.04, 0.12, 10)
          .rotateZ(Math.PI / 2)
          .translate(xr - 0.04, st.sill + 0.02, f * w)
          .toNonIndexed(),
      ),
    ),
  );
  if (coupe) {
    bodyParts.push(box(0.18, 0.06, w * 0.87, xr + 0.14, st.belt + 0.1, 0));
    trim.push(
      ...side((sign) =>
        box(
          0.22,
          0.11,
          0.045,
          spec.wheelbase - 0.65,
          st.belt - 0.24,
          sign * surface.sideZ(spec.wheelbase - 0.65, st.belt - 0.24),
        ),
      ),
    );
  }
  // A tow hitch receiver under the rear bumper of the pickup and the SUV, and mud flaps behind the
  // pickup's wheels; running boards along the SUV's sills; a roof spoiler over the hatchback's glass.
  if (utility) trim.push(...tag("tow-hitch", [box(0.22, 0.06, 0.06, xr - 0.08, st.sill - 0.04, 0)]));
  if (name === "pickup")
    for (const [x, z] of wheelsAt(spec))
      trim.push(
        ...tag("mud-flap", [box(0.012, 0.3, 0.26, x - st.tire - 0.12, st.tire * 0.55, Math.sign(z) * (w / 2 - 0.17))]),
      );
  if (name === "suv")
    trim.push(
      ...tag(
        "running-board",
        side((sign) => box(1.3, 0.05, 0.16, st.pillar - 0.05, st.sill - 0.06, sign * (w / 2 - 0.02))),
      ),
    );
  if (name === "hatch") bodyParts.push(...tag("roof-spoiler", [box(0.14, 0.04, w * 0.68, xr + 0.29, roof + 0.012, 0)]));
  if (name === "pickup") {
    const bedFront = st.glass[0][0] - 0.05,
      bedRear = xr + 0.11,
      bedLength = bedFront - bedRear;
    bodyParts.push(
      ...side((sign) => box(bedLength, 0.34, 0.125, (bedFront + bedRear) / 2, st.belt - 0.16, sign * (w / 2 - 0.075))),
      box(0.12, 0.36, w - 0.2, xr + 0.085, st.belt - 0.17, 0),
    );
    trim.push(
      box(bedLength - 0.09, 0.025, w - 0.31, (bedFront + bedRear) / 2, st.belt - 0.245, 0),
      ...side((sign) => box(bedLength, 0.035, 0.14, (bedFront + bedRear) / 2, st.belt + 0.014, sign * (w / 2 - 0.077))),
      ...side((sign) => box(1.5, 0.075, 0.15, st.pillar, st.sill - 0.005, sign * (w / 2 + 0.015))),
    );
    for (let i = -3; i <= 3; i++)
      trim.push(box(bedLength - 0.1, 0.015, 0.02, (bedFront + bedRear) / 2, st.belt - 0.228, (i * (w - 0.35)) / 8));
    chrome.push(box(0.03, 0.06, 0.23, xr + 0.01, st.belt - 0.12, 0));
  }
  const rearLampHeight = name === "pickup" ? 0.3 : name === "hatch" || name === "suv" ? 0.22 : 0.11;
  const rearLampWidth = name === "pickup" ? 0.15 : name === "hatch" ? 0.2 : 0.43;
  const rearLampZ = Math.min(w / 2 - rearLampWidth / 2 - 0.08, surface.half(xr + 0.05) - rearLampWidth / 2 - 0.02);
  const tails = side((sign) => pill(0.06, rearLampHeight, rearLampWidth, xr - 0.01, tailY, sign * rearLampZ, 0.025));
  // North American rear side markers: small red lenses low on each rear quarter, lit with the tails.
  tails.push(
    ...tag(
      "side-marker",
      side((sign) => {
        const x = xr + 0.22,
          y = st.sill + 0.2;
        return box(0.14, 0.045, 0.02, x, y, sign * (surface.sideZ(x, y) + 0.004));
      }),
    ),
  );
  if (name === "sedan" || name === "sport") tails.push(box(0.04, 0.028, w * 0.46, xr - 0.025, tailY + 0.018, 0));
  // The high-mounted stop lamp, at the top of the rear glass (on the coupe's ducktail).
  const chmslY = coupe ? st.belt + 0.1 : roof - 0.04;
  const chmslX = coupe ? xr + 0.045 : (outlineRow(surface.glassPoly, chmslY)?.[0] ?? xr) - 0.012;
  tails.push(...tag("high-mount-stop-lamp", [pill(0.04, 0.035, coupe ? 0.4 : 0.32, chmslX, chmslY, 0, 0.012)]));
  // A shark-fin antenna at the back of the roof (a pyramid stretched along the car), and a rear wiper
  // parked at the foot of the tailgate glass on the hatch, wagon and SUV.
  // (standing on the painted roof's crown, the highest point of its skin near the fin)
  const finX = st.glass[3][0] + 0.12;
  let finY = roof;
  const skin = surface.roofSkin.attributes.position;
  for (let i = 0; i < skin.count; i++)
    if (Math.abs(skin.getX(i) - finX) < 0.12 && Math.abs(skin.getZ(i)) < 0.15) finY = Math.max(finY, skin.getY(i));
  trim.push(
    ...tag("antenna", [
      new THREE.CylinderGeometry(0, 0.03, 0.065, 4, 1)
        .rotateY(Math.PI / 4)
        .scale(2.4, 1, 0.8)
        .translate(finX, finY + 0.03, 0)
        .toNonIndexed(),
    ]),
  );
  if (name === "hatch" || name === "wagon" || name === "suv") {
    const foot = st.glass[0];
    trim.push(...tag("rear-wiper", [box(0.02, 0.016, 0.42, foot[0] - 0.016, foot[1] + 0.07, 0.08)]));
  }
  // Mirror glass on the rear face of each door mirror.
  chrome.push(
    ...tag(
      "mirror-glass",
      side((sign) => box(0.006, 0.07, 0.12, st.mirrorX - 0.118, st.belt + 0.085, sign * (w / 2 + 0.045))),
    ),
  );
  // Reversing lamps in the rear bumper, and fog lamps low in the front fascia, kept inside the
  // rounded plan view. Unlit, their lenses are part of the plates' pale draw (so parked cars have
  // them too); lit, a lens just proud of each shows (createCarMesh).
  const reverseLens = (proud) =>
    side((sign) => box(0.012, 0.042, 0.13, xr - 0.058 - proud, st.sill + 0.06, sign * w * 0.2));
  const fogZ = w * (utility ? 0.38 : 0.34);
  let fogX = xf - 0.06;
  while (fogX > xf - 0.6 && surface.half(fogX) < fogZ + 0.07) fogX -= 0.01;
  const fogLens = (proud) =>
    side((sign) => pill(0.04, 0.05, 0.12, fogX + 0.01 + proud, st.sill + 0.1, sign * fogZ, 0.02));
  const blinkZ = Math.min(w / 2 - 0.12, surface.half(xf - 0.05) - 0.08);
  // (side repeaters on the mirror caps blink with each side's indicators)
  const repeater = (sign) =>
    tag("side-repeater", [box(0.03, 0.026, 0.09, st.mirrorX + 0.1, st.belt + 0.075, sign * (w / 2 + 0.075))])[0];
  const g = {
    st,
    surface,
    tailY,
    noseY,
    lampZ: zLamp,
    rearLampZ,
    paint: merge(bodyParts),
    glass: surface.glass,
    trim: merge(trim),
    chrome: merge(chrome),
    plate: merge([
      box(0.025, 0.11, 0.43, xf + 0.048, st.sill + 0.13, 0),
      box(0.025, 0.11, 0.43, xr - 0.044, st.sill + 0.22, 0),
      ...tag("reverse-lamp", reverseLens(0)),
      ...tag("fog-lamp", fogLens(0)),
    ]),
    head: merge(side((sign) => pill(0.06, st.lampHeight, st.lampWidth, xf + 0.006, noseY, sign * zLamp, 0.025))),
    drl: merge(
      // (along the top of the lens, below the hood line seen from the driver's seat)
      side((sign) => box(0.063, 0.023, st.lampWidth * 0.9, xf + 0.027, noseY + st.lampHeight * 0.3, sign * zLamp)),
    ),
    tail: merge(tails),
    reverse: merge(tag("reverse-lamp", reverseLens(0.003))),
    // (where the driven car's own effects attach: render/ego-effects.js)
    exhaust: { x: xr - 0.1, y: st.sill + 0.02, z: tips.map((f) => f * w) },
    seat: { x: seatX - 0.13, y: seatY, z: -w * 0.23, wheel: [seatX + 0.21, st.belt - 0.1] },
    fog: merge(tag("fog-lamp", fogLens(0.003))),
    blinkL: merge([
      box(0.065, 0.07, 0.13, xf + 0.025, noseY - 0.1, -blinkZ),
      box(0.065, 0.07, 0.11, xr - 0.035, tailY - 0.12, -rearLampZ),
      repeater(-1),
    ]),
    blinkR: merge([
      box(0.065, 0.07, 0.13, xf + 0.025, noseY - 0.1, blinkZ),
      box(0.065, 0.07, 0.11, xr - 0.035, tailY - 0.12, rearLampZ),
      repeater(1),
    ]),
  };
  shareActorResources(Object.values(g).filter((part) => part?.isBufferGeometry));
  geoCache.set(key, g);
  return g;
}

// The inside of a wheel arch: a dark half-tube facing the wheel, `depth` deep from the body side.
function archLiner(radius, z, x, y, depth = 0.34) {
  const g = new THREE.CylinderGeometry(radius, radius, depth, 14, 1, true, -Math.PI / 2, Math.PI).toNonIndexed();
  // (turned inside out, so its faces and normals look in toward the wheel)
  const p = g.attributes.position,
    n = g.attributes.normal;
  for (let i = 0; i < p.count; i += 3) {
    for (const a of [p, n]) {
      const t = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)];
      a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2));
      a.setXYZ(i + 2, ...t);
    }
  }
  for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return g.rotateX(-Math.PI / 2).translate(x, y, z);
}

const shared = {
  glass: new THREE.MeshPhysicalMaterial({
    color: 0x141c24,
    metalness: 0.2,
    roughness: 0.03,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    envMapIntensity: 2.2,
  }),
  clearGlass: new THREE.MeshPhysicalMaterial({
    color: 0x20313a,
    metalness: 0.05,
    roughness: 0.07,
    clearcoat: 1,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    envMapIntensity: 1.8,
  }),
  trim: new THREE.MeshStandardMaterial({ color: 0x17191c, roughness: 0.68 }),
  chrome: new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 1.0, roughness: 0.18 }),
  tire: new THREE.MeshStandardMaterial({ color: 0x19191a, roughness: 0.92 }),
  rim: new THREE.MeshStandardMaterial({ color: 0xb4b9c0, metalness: 1.0, roughness: 0.28 }),
  plate: new THREE.MeshStandardMaterial({ color: 0xe9ecef, roughness: 0.5 }),
  // headlamps are a lens over a chrome reflector: pale and shiny by day, blazing (and blooming) at night
  head: new THREE.MeshStandardMaterial({
    color: 0xdfe6ee,
    emissive: 0xfff1dc,
    emissiveIntensity: 0.35,
    roughness: 0.08,
    metalness: 0.4,
  }),
  drl: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf4f8ff, emissiveIntensity: 2.2, roughness: 0.2 }),
  blink: new THREE.MeshStandardMaterial({ color: 0xffa31a, emissive: 0xff8c00, emissiveIntensity: 4, roughness: 0.3 }),
  // Lit lenses, shown over the pale unlit ones in the plates' draw; shared, so batches stay batched.
  reverseOn: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf6f8ff, emissiveIntensity: 5 }),
  cabin: new THREE.MeshStandardMaterial({
    color: 0x4a3a28,
    emissive: 0xffd9a0,
    emissiveIntensity: 0.9,
    roughness: 0.8,
  }),
  fogOn: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d2, emissiveIntensity: 6 }),
  blob: new THREE.MeshBasicMaterial({
    map: blobTexture(),
    transparent: true,
    depthWrite: false,
    color: 0x000000,
    opacity: 0.65,
  }),
  pool: new THREE.MeshBasicMaterial({
    map: poolTexture(),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    color: 0xfff0d8,
    opacity: 0,
    toneMapped: true,
  }),
};
shareActorResources(Object.values(shared));
const wheelMaterials = [shared.tire, shared.rim];
const paints = new Map();
function paint(hex = 0x2f7cff) {
  if (!paints.has(hex)) {
    paints.set(
      hex,
      snowable(
        new THREE.MeshPhysicalMaterial({
          color: hex,
          metalness: 0.5,
          roughness: 0.32,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
        }),
        "car",
      ),
    );
    // (every colour's paint is the same finish: the traffic batches draw them all with one material
    // and the colour per instance)
    paints.get(hex).userData.batchTint = "car-paint";
    shareActorResources([paints.get(hex)]);
  }
  return paints.get(hex);
}

function wheelGeometry(r, style = "sedan") {
  const st = STYLES[style];
  const key = `wheel-${r}:${st.spokes}:${st.rimFraction}`;
  if (geoCache.has(key)) return geoCache.get(key);
  // tire: a lathe with a rounded shoulder and sidewall, so it is not a hockey puck
  const half = 0.12,
    pts = [];
  const inner = r * st.rimFraction;
  pts.push(new THREE.Vector2(inner, -half));
  for (let k = 0; k <= 6; k++) {
    const a = -Math.PI / 2 + (k / 6) * Math.PI;
    pts.push(new THREE.Vector2(r - 0.05 + Math.cos(a) * 0.05, Math.sin(a) * half));
  }
  pts.push(new THREE.Vector2(inner, half));
  const tire = new THREE.LatheGeometry(pts, 24).rotateX(Math.PI / 2);
  tire.deleteAttribute("uv");
  const parts = [
    new THREE.CylinderGeometry(inner, inner, 0.2, 24, 1, true).rotateX(Math.PI / 2),
    new THREE.TorusGeometry(inner - 0.01, 0.016, 4, 18).translate(0, 0, 0.105),
    new THREE.TorusGeometry(inner - 0.01, 0.016, 4, 18).translate(0, 0, -0.105),
  ];
  for (let k = 0; k < st.spokes; k++) {
    const spoke = new THREE.BoxGeometry(style === "sport" ? 0.035 : 0.055, inner * 0.88, 0.034).translate(
      0,
      inner * 0.48,
      0.105,
    );
    spoke.rotateZ((k / st.spokes) * Math.PI * 2);
    parts.push(spoke, spoke.clone().translate(0, 0, -0.21));
  }
  parts.push(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 10).rotateX(Math.PI / 2)); // hub
  // the brake disc, seen between the spokes
  parts.push(new THREE.CylinderGeometry(inner * 0.78, inner * 0.78, 0.028, 20).rotateX(Math.PI / 2));
  const rim = mergeParts(parts);
  const g = mergeGeometries([tire.index ? tire.toNonIndexed() : tire, rim.toNonIndexed()], true);
  shareActorResources([g]);
  geoCache.set(key, g);
  return g;
}

function mergeParts(parts) {
  // Box and cylinder geometries share attributes, so a manual concat is enough.
  const pos = [],
    nrm = [],
    idx = [];
  let base = 0;
  for (const p of parts) {
    pos.push(...p.attributes.position.array);
    nrm.push(...p.attributes.normal.array);
    for (const i of p.index.array) idx.push(i + base);
    base += p.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
  out.setIndex(idx);
  return out;
}

export function createCarMesh(color = 0x2f7cff, id = "ego", styleIndex = null) {
  const model = typeof styleIndex === "string" ? getVehicleModel(styleIndex) : null;
  const style = model?.style || (id === "ego" ? "sedan" : streetCarStyle(id, styleIndex));
  const spec = model?.spec || CAR;
  const height = model?.height || STYLE_HEIGHT[style];
  const geo = styleGeometry(style, spec, height),
    st = geo.st;
  const { xr, xf, width: w } = st;
  const cgX = spec.wheelbase - spec.cgToFront,
    cgY = spec.cgHeight || 0.5;
  const g = new THREE.Group();
  g.name = `car-${style}`;
  // Pitch/roll hang from this model's centre of gravity; both axles remain grounded.
  const pivot = new THREE.Group();
  pivot.position.set(cgX, cgY, 0);
  const body = new THREE.Group();
  body.position.set(-cgX, -cgY, 0);
  pivot.add(body);
  g.add(pivot);
  const add = (geometry, material, shadow, part) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = part;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    body.add(mesh);
    return mesh;
  };
  const tail = new THREE.MeshStandardMaterial({
    color: 0x5a0808,
    emissive: 0xff1a0a,
    emissiveIntensity: 0.3,
    roughness: 0.15,
    metalness: 0.1,
  });
  add(geo.paint, paint(color), true, "bodywork");
  add(geo.glass, model ? shared.clearGlass : shared.glass, true, "windows");
  add(geo.trim, shared.trim, false, "trim-and-interior");
  add(geo.chrome, shared.chrome, false, "brightwork");
  add(geo.plate, shared.plate, false, "plates");
  const head = add(geo.head, shared.head, false, "headlamp-lenses");
  add(geo.drl, shared.drl, false, "daytime-running-lights");
  add(geo.tail, tail, false, "rear-lamps");
  const blinkers = { left: new THREE.Mesh(geo.blinkL, shared.blink), right: new THREE.Mesh(geo.blinkR, shared.blink) };
  blinkers.left.visible = blinkers.right.visible = false;
  body.add(blinkers.left, blinkers.right);
  const reverse = add(geo.reverse, shared.reverseOn, false, "reverse-lamps");
  const fog = add(geo.fog, shared.fogOn, false, "fog-lamps");
  reverse.visible = fog.visible = false;

  // Brake glows sit on this body's own rear lamps.
  const brake = [];
  for (const z of [-geo.rearLampZ, geo.rearLampZ]) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xff1a0a,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        transparent: true,
        opacity: 0,
      }),
    );
    sprite.position.set(xr - 0.18, geo.tailY, z);
    sprite.scale.setScalar(0.75);
    sprite.visible = false;
    body.add(sprite);
    brake.push(sprite);
  }

  const blob = new THREE.Mesh(new THREE.PlaneGeometry(spec.length + 0.5, w + 0.5).rotateX(-Math.PI / 2), shared.blob);
  blob.position.set((xr + xf) / 2, 0.02, 0);
  blob.renderOrder = 1;
  g.add(skipInMirror(blob)); // (it faces up, away from the wet-road mirror: one draw less per car)
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(16, 7).rotateX(-Math.PI / 2), shared.pool.clone());
  pool.position.set(xf + 8, 0.03, 0);
  pool.renderOrder = 2;
  pool.visible = false;
  g.add(skipInMirror(pool));

  const wg = wheelGeometry(st.tire, style);
  const wheels = [];
  for (const [lx, lz] of wheelsAt(spec)) {
    const axle = new THREE.Group();
    axle.position.set(lx, st.tire, lz);
    const wheel = new THREE.Mesh(wg, wheelMaterials);
    wheel.castShadow = true;
    axle.add(wheel);
    g.add(axle);
    wheels.push({ pivot: axle, wheel, steer: lx === spec.wheelbase });
  }
  g.userData = {
    wheels,
    blob,
    spin: 0,
    tire: st.tire,
    tail,
    head,
    brake,
    blinkers,
    reverse,
    fog,
    prevV: null,
    brakeLevel: 0,
    pivot,
    pitch: 0,
    roll: 0,
    pool,
    body,
    spec,
    style,
    modelId: model?.id || null,
    height,
    headlampPosition: { x: xf + 0.02, y: geo.noseY, z: geo.lampZ },
    exhaust: geo.exhaust,
    seat: geo.seat,
    rimRadius: st.tire * st.rimFraction,
    windshield: { base: st.glass[1], top: st.glass[2], width: w },
    hoodCamera: { x: st.glass[1][0] + 0.28, y: st.belt + 0.2 },
  };
  return g;
}

// The driven car's wipers: two blades parked along the base of the windshield, lying on the glass,
// that sweep up it while it rains or snows. Only the driven car has them, so traffic draws no more.
const WIPE_PERIOD_S = { rain: 1.3, snow: 1.9 };
const WIPE_ANGLE = 1.45;
let wipePeriod = 0;
export function addWipers(mesh) {
  const u = mesh.userData;
  if (u.wipers || !u.windshield) return;
  const { base, top, width } = u.windshield;
  const dx = top[0] - base[0],
    dy = top[1] - base[1],
    len = Math.hypot(dx, dy);
  // (out of the glass, forward and up; the blade turns about it, in the plane of the glass)
  const normal = new THREE.Vector3(dy / len, -dx / len, 0);
  const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
  const blade = new THREE.BoxGeometry(0.02, 0.014, 0.5).translate(0, 0.007, 0.25);
  u.wipers = [-0.36 * width, 0.02 * width].map((z) => {
    const mount = new THREE.Group();
    mount.quaternion.copy(tilt);
    mount.position.set(base[0] + (dx / len) * 0.07 + normal.x * 0.03, base[1] + (dy / len) * 0.07 + normal.y * 0.03, z);
    const arm = new THREE.Mesh(blade, shared.trim);
    arm.name = "wiper";
    mount.add(arm);
    u.body.add(mount);
    return arm;
  });
}

// How far the wipers are through a sweep at time t: 0 parked, 1 at the top of the stroke.
export function wiperSweep(t, period = wipePeriod) {
  if (!(period > 0)) return 0;
  return 0.5 - 0.5 * Math.cos(2 * Math.PI * flashPhase(t, period));
}

// The driven car gets two real spot lights at its actual lamp lenses, and its wipers.
export function addHeadlights(mesh) {
  addWipers(mesh);
  addEgoEffects(mesh);
  if (mesh.userData.headlights) return;
  const lights = [],
    lamp = mesh.userData.headlampPosition;
  for (const z of [-lamp.z, lamp.z]) {
    const light = new THREE.SpotLight(0xfff1dc, 0, 70, 0.42, 0.55, 1.6);
    light.position.set(lamp.x, lamp.y, z);
    light.target.position.set(lamp.x + 20, -0.6, z * 0.4);
    light.castShadow = lights.length === 0;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0006;
    light.shadow.camera.near = 0.5;
    light.visible = false; // dark until syncCar turns the lamps on
    mesh.userData.body.add(light, light.target);
    lights.push(light);
  }
  mesh.userData.headlights = lights;
}

// Lights that follow the time of day: every car's headlamps and running lights, the ground they
// light, and the driven car's real spot lights.
// `weather` (dry, rain, snow, fog) also sets the driven car's wipers going.
// (how dark it is, for a parked car's cabin light when its door opens: syncDoor)
let lightLevel = 0;
// The daytime running lights dim to position lamps once the headlamps are on. `weather` is also
// remembered for the driven car's fog lamps and exhaust.
let lightWeather = null;
export function syncCarLights(night, poorWeather = false, weather = null) {
  wipePeriod = WIPE_PERIOD_S[weather] ?? 0;
  lightWeather = weather;
  const on = Math.max(night, poorWeather ? 0.6 : 0);
  shared.head.emissiveIntensity = 0.35 + on * 7;
  shared.pool.opacity = on * 0.55;
  shared.drl.emissiveIntensity = 2.2 - 1.4 * Math.min(1, on);
  lightLevel = Math.max(0, Math.min(1, night));
  return on;
}

export function syncCar(mesh, vehicle, dt = 0, t = 0, lightsOn = 0) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  rollWheels(u, vehicle, dt, u.tire);
  // pitch and roll follow the car's accelerations through a soft suspension
  if (animationTime(dt)) {
    const ax = Number.isFinite(vehicle.ax) ? vehicle.ax : 0,
      lat = Number.isFinite(vehicle.latAccel) ? vehicle.latAccel : 0;
    springToward(u, "pitch", ax * PITCH_PER_MS2, dt);
    springToward(u, "roll", lat * ROLL_PER_MS2, dt);
    u.pivot.rotation.set(u.roll, 0, u.pitch);
  }
  // indicators blink at about 75 per minute; hazard lights flash both sides together
  const on = flashPhase(t, 0.8) < 0.45 / 0.8;
  u.blinkers.left.visible = on && (vehicle.signal === "left" || !!vehicle.hazards);
  u.blinkers.right.visible = on && (vehicle.signal === "right" || !!vehicle.hazards);
  // reversing lamps whenever the car backs up; the driven car's fog lamps in fog
  if (u.reverse) u.reverse.visible = vehicle.v < -0.2;
  if (u.fog) u.fog.visible = !!u.headlights && lightWeather === "fog";
  if (u.wipers) {
    const sweep = wiperSweep(t),
      angle = sweep > 0 ? -WIPE_ANGLE * sweep : 0;
    for (const arm of u.wipers) arm.rotation.y = angle;
  }
  if (u.egoEffects) syncEgoEffects(mesh, vehicle, dt, lightWeather, lightsOn);
  // (the road lit by headlights is drawn analytically in the road's shader: night-lights.js)
  u.pool.visible = lightsOn > 0.02 && !analyticHeadlights.enabled;
  const high = !!vehicle.highBeam;
  if (high) {
    u.highHead ||= rememberActorMaterial(mesh, shared.head.clone());
    u.highHead.emissiveIntensity = 0.35 + lightsOn * 14;
    u.head.material = u.highHead;
  } else u.head.material = shared.head;
  u.pool.material.opacity = lightsOn * (high ? 0.9 : 0.55);
  u.pool.scale.set(high ? 3 : 1, 1, high ? 1.4 : 1);
  u.pool.position.x = u.headlampPosition.x + (high ? 24 : 8);
  if (u.headlights)
    for (const l of u.headlights) {
      l.intensity = lightsOn * (high ? 180 : 60);
      // An unlit lamp still costs every lit fragment a light, and the shadowed one a whole shadow
      // pass over the nearby scene (about 90 draws a frame). Leave dark lamps out of the frame.
      l.visible = l.intensity > 0;
      l.distance = high ? 125 : 70;
      l.target.position.y = high ? 0.2 : -0.6;
    }
  // brake lights: on while decelerating or held stopped; the tail lamps glow dimly at night
  const brake = readBrakeLevel(u, vehicle.v, dt) * (emergencyStop(vehicle, t) ? 0 : 1);
  u.tail.emissiveIntensity = 0.3 + lightsOn * 1.5 + brake * (2.2 + lightsOn * 2);
  if (u.egoEffects) syncRearGlow(u.egoEffects, brake, vehicle.v < -0.2, lightsOn);
  for (const sprite of u.brake) {
    sprite.material.opacity = brake * 0.5 + lightsOn * 0.25;
    sprite.visible = sprite.material.opacity > 0.02;
  }
}

// The emergency stop signal: braking harder than 6 m/s^2 from above 50 km/h, the brake lamps flash
// four times a second instead of shining steadily (this is whether they are off at time t).
export function emergencyStop(vehicle, t) {
  const hard = Number(vehicle?.ax) < -6 && Math.abs(Number(vehicle?.v)) > 13.9;
  return hard && flashPhase(t, 0.25) >= 0.5;
}

// Distant parked cars keep the lofted silhouette, glass and wheel colors, through coarser sections
// and without trim or individual spokes, so a car keeps its shape as it changes detail. The driven
// car and moving traffic always use full detail.
function distantCarGeometry(style) {
  const key = `distant-${style}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const st = STYLES[style];
  const surface = bodySurfaces(st, { step: 0.22, k: 2 });
  const shell = [...tag("body", [surface.paint]), ...tag("roof", [surface.roofSkin])];
  if (style === "pickup") {
    const bedFront = st.glass[0][0] - 0.05,
      bedRear = XR + 0.11;
    for (const sign of [-1, 1])
      shell.push(
        box(bedFront - bedRear, 0.34, 0.125, (bedFront + bedRear) / 2, st.belt - 0.16, sign * (W / 2 - 0.075)),
      );
    shell.push(box(0.12, 0.36, W - 0.2, XR + 0.085, st.belt - 0.17, 0));
  }
  const geo = {
    paint: merge(shell),
    glass: surface.glass,
    trim: merge([chassisGeometry(st), ...rockerGeometries(st)]),
    wheels: mergeGeometries(
      [
        new THREE.CylinderGeometry(st.tire, st.tire, 0.24, 10).rotateX(Math.PI / 2).toNonIndexed(),
        new THREE.CylinderGeometry(st.tire * 0.66, st.tire * 0.66, 0.25, 10).rotateX(Math.PI / 2).toNonIndexed(),
      ],
      true,
    ),
  };
  geoCache.set(key, geo);
  return geo;
}

// Parked parts are instanced per chunk to keep draw calls low as the camera crosses the city.
// Both detail levels retain instance references, so a pull-out removes the car at any distance.
const PARKED_CHUNK = 360;
const STYLE_NAMES = ["sedan", "sedan", "hatch", "suv", "suv", "sport", "wagon", "pickup"];

function streetCarStyle(id, styleIndex) {
  const n = STYLE_NAMES.length;
  return STYLE_NAMES[Number.isInteger(styleIndex) ? ((styleIndex % n) + n) % n : Math.floor(hash01(id, 4) * n)];
}
// Keep the same instance buffers and draw count. A style batch only needs spokes while
// one of its cars is close enough to see them. Photo mode keeps the original near detail.
class ParkedCarLOD extends THREE.LOD {
  constructor(cars, instances, wheels, detailed, simple) {
    super();
    this.cars = cars;
    this.instances = instances;
    this.wheels = wheels;
    this.detailed = detailed;
    this.simple = simple;
  }

  update(camera, photoMode = false) {
    super.update(camera);
    if (this.getCurrentLevel() !== 0) return;
    const radius = this.wheels.geometry === this.detailed ? 16 : 12;
    const { x, y, z } = camera.position;
    const close =
      photoMode ||
      this.cars.some(
        (car) =>
          !hiddenParked.has(this.instances.get(car)) && (car.x - x) ** 2 + (car.y + z) ** 2 + y * y < radius * radius,
      );
    this.wheels.geometry = close ? this.detailed : this.simple;
  }
}

export function buildParkedCars(cars) {
  // With multi-draw every parked car in a wide cell shares one draw per material (parked-batch.js).
  if (multiDrawAvailable()) return buildBatchedParkedCars(cars, batchKit());
  const group = new THREE.Group();
  const instances = (group.userData.instances = new WeakMap());
  if (!cars.length) {
    group.userData.count = 0;
    return group;
  }
  const { white, tailOff, headOff } = parkedMaterials();
  const chunks = new Map();
  for (const car of cars) {
    const style = streetCarStyle(car.id, car.style);
    const key = `${Math.floor(car.x / PARKED_CHUNK)},${Math.floor(car.y / PARKED_CHUNK)}|${style}`;
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push(car);
  }
  const Y = new THREE.Vector3(0, 1, 0),
    one = new THREE.Vector3(1, 1, 1);
  for (const [key, list] of chunks) {
    const style = key.split("|")[1];
    const st = STYLES[style],
      geo = styleGeometry(style),
      distant = distantCarGeometry(style);
    const near = new THREE.Group(),
      far = new THREE.Group();
    const mats = list.map((c) =>
      new THREE.Matrix4().compose(
        new THREE.Vector3(c.x, 0, -c.y),
        new THREE.Quaternion().setFromAxisAngle(Y, c.psi),
        one,
      ),
    );
    for (const c of list) instances.set(c, []);
    const emit = (level, geometry, material, matrices, colors = null, shadow = false) => {
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      const per = matrices.length / list.length; // 1, or 4 for the wheels
      matrices.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        if (colors) mesh.setColorAt(i, colors[i]);
        instances.get(list[Math.floor(i / per)]).push({ mesh, i, matrix: m.clone() });
      });
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      level.add(mesh);
      return mesh;
    };
    const colors = list.map((c) => new THREE.Color(c.color));
    emit(near, geo.paint, white, mats, colors, true);
    emit(near, geo.glass, shared.glass, mats, null, true);
    emit(near, geo.trim, shared.trim, mats);
    emit(near, geo.chrome, shared.chrome, mats);
    emit(near, geo.plate, shared.plate, mats);
    emit(near, geo.head, headOff, mats);
    emit(near, geo.tail, tailOff, mats);
    const wheels = [];
    mats.forEach((m, i) => {
      const steer = parkedSteer(list[i]);
      for (const [lx, lz] of wheelsAt(CAR)) {
        const local = new THREE.Matrix4().makeTranslation(lx, st.tire, lz);
        if (steer && lx === CAR.wheelbase) local.multiply(new THREE.Matrix4().makeRotationY(steer));
        wheels.push(m.clone().multiply(local));
      }
    });
    const detailed = wheelGeometry(st.tire, style);
    const nearWheels = emit(near, detailed, [shared.tire, shared.rim], wheels);
    emit(far, distant.paint, white, mats, colors, true);
    emit(far, distant.glass, shared.glass, mats, null, true);
    emit(far, distant.trim, shared.trim, mats);
    emit(far, distant.wheels, [shared.tire, shared.rim], wheels);
    group.add(chunkLOD(near, far, 100, new ParkedCarLOD(list, instances, nearWheels, detailed, distant.wheels)));
  }
  group.userData.count = cars.length;
  return group;
}

function parkedMaterials() {
  const white = snowable(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.5,
      roughness: 0.32,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    }),
    "car",
  );
  const tailOff = new THREE.MeshStandardMaterial({ color: 0x4a0606, roughness: 0.25 });
  const headOff = new THREE.MeshStandardMaterial({ color: 0xc9d0d8, roughness: 0.15, metalness: 0.3 });
  return { white, tailOff, headOff };
}

// The shapes and materials the batched parked cars draw: the same ones as the chunks above.
function batchKit() {
  const { white, tailOff, headOff } = parkedMaterials();
  return {
    styleOf: (car) => streetCarStyle(car.id, car.style),
    steerOf: parkedSteer,
    style(name) {
      const st = STYLES[name];
      return {
        near: styleGeometry(name),
        distant: distantCarGeometry(name),
        wheels: wheelGeometry(st.tire, name),
        tire: st.tire,
      };
    },
    wheelOffsets: wheelsAt(CAR),
    materials: {
      paint: white,
      glass: shared.glass,
      trim: shared.trim,
      chrome: shared.chrome,
      plate: shared.plate,
      head: headOff,
      tail: tailOff,
      tire: shared.tire,
      rim: shared.rim,
    },
  };
}

// About a third of parked cars were left with their front wheels turned toward the kerb, as
// drivers leave them after parallel parking (seeded by the car, render-only).
export function parkedSteer(car) {
  if (hash01(car.id, 21) >= 0.32) return 0;
  return (car.curb === "left" ? 1 : -1) * (0.16 + 0.2 * hash01(car.id, 22));
}

// A parked car has pulled out: collapse its instances (it is drawn as traffic from now on).
// Batched parked cars hide through their detail controller, which keeps them hidden at any level.
const hiddenParked = new WeakSet();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
export function hideParkedCar(instances) {
  hiddenParked.add(instances);
  if (instances.lod) return instances.lod.setHidden(instances.index, true);
  for (const { mesh, i } of instances) {
    mesh.setMatrixAt(i, HIDDEN);
    mesh.instanceMatrix.needsUpdate = true;
  }
}

export function restoreParkedCar(instances) {
  hiddenParked.delete(instances);
  if (instances.lod) return instances.lod.setHidden(instances.index, false);
  for (const { mesh, i, matrix } of instances) {
    mesh.setMatrixAt(i, matrix);
    mesh.instanceMatrix.needsUpdate = true;
  }
}

// Street-side door panel: match the simulation hinge, angle, length and thickness exactly.
export function createDoorMesh(car, door = null) {
  const { length = 1.1, width = 0.12 } = door?.spec ?? {};
  const carWidth = car.spec?.width ?? W;
  // The door's panel and window follow the parked car's own body: an SUV's door is taller than a coupe's.
  const st = STYLES[streetCarStyle(car.id, car.style)];
  const bottom = st.sill + 0.08,
    roof = roofLine(st);
  const group = new THREE.Group();
  const swing = new THREE.Group();
  const panel = new THREE.Mesh(new THREE.BoxGeometry(length, st.belt - bottom, width), paint(car.color));
  panel.name = "door-panel";
  panel.position.y = (st.belt + bottom) / 2;
  const window = new THREE.Mesh(
    new THREE.BoxGeometry(length - 0.1, roof - st.belt - 0.04, width * (0.07 / 0.12)),
    shared.glass,
  );
  window.name = "door-window";
  window.position.y = (roof + st.belt) / 2;
  swing.add(panel, window);
  // Parked bodies are batched geometry. Cover the closed panel with a recessed dark cabin
  // opening while its separate door swings, without rebuilding thousands of instances.
  const opening = new THREE.Mesh(new THREE.BoxGeometry(length - 0.02, roof - bottom - 0.05, 0.025), shared.trim);
  opening.name = "door-opening";
  opening.position.set(1.55, (roof + bottom) / 2 - 0.02, (car.curb === "right" ? -1 : 1) * (carWidth / 2 + 0.015));
  group.add(opening, swing);
  group.userData.swing = swing;
  group.userData.opening = opening;
  panel.castShadow = window.castShadow = true;
  return group;
}

export function syncDoor(mesh, door) {
  const car = door.owner,
    dx = door.x - car.x,
    dy = door.y - car.y;
  mesh.position.set(car.x, 0, -car.y);
  mesh.rotation.y = car.psi;
  const swing = mesh.userData.swing;
  swing.position.set(
    dx * Math.cos(car.psi) + dy * Math.sin(car.psi),
    0,
    dx * Math.sin(car.psi) - dy * Math.cos(car.psi),
  );
  swing.rotation.y = door.psi - car.psi;
  // After dark the cabin light comes on with the door open, and shows in the opening.
  if (mesh.userData.opening) mesh.userData.opening.material = lightLevel > 0.4 ? shared.cabin : shared.trim;
}

// A cyclist: a bicycle (two wheels, a diamond frame, bars, saddle) and a rider whose legs pedal
// with the wheels. Local +X is forward from the rear axle, as for the cars.
const bikeShared = {
  tire: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.9 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.8, roughness: 0.35 }),
  rear: new THREE.MeshStandardMaterial({ color: 0xa82022, emissive: 0x75170f, emissiveIntensity: 0.8 }),
  rearLit: new THREE.MeshStandardMaterial({ color: 0xff3a2a, emissive: 0xff1a0a, emissiveIntensity: 5 }),
  helmet: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 }),
};
// Helmets come in a few colours, seeded by the rider. Like the frames they batch by tint: one white
// material in the moving-traffic batches, with each helmet's colour in its instance colour.
const HELMETS = [0xf2f2f2, 0x1b1d21, 0xd8312a, 0x2a62c9, 0xf1c232, 0x3e8e4a].map((color) => {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.4 });
  material.userData.batchTint = "bicycle-helmet";
  return material;
});
shareActorResources(HELMETS);
export function helmetOf(look) {
  return HELMETS[Math.floor(hash01(String(look), 34) * HELMETS.length)];
}
shareActorResources(Object.values(bikeShared));
const rod = (x0, y0, x1, y1, r = 0.022) => {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const g = new THREE.CylinderGeometry(r, r, len, 6);
  g.rotateZ(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2);
  return g.translate((x0 + x1) / 2, (y0 + y1) / 2, 0);
};
// Every bicycle is built from the same shapes: one copy of each, shared by every bike (and kept by
// retireActor), so a hundred cyclists upload one tire, one frame and one helmet instead of a hundred,
// and the moving-traffic batches (traffic-cars.js) see one shape per part.
const BIKE_R = 0.34,
  BIKE_CRANK = [0.45, 0.3],
  BIKE_SEAT = [0.3, 0.85],
  BIKE_HEAD = [0.92, 0.82];
let bikeShapes = null;
export function bikeGeometry() {
  if (bikeShapes) return bikeShapes;
  const R = BIKE_R,
    wb = BIKE.wheelbase,
    crank = BIKE_CRANK,
    seat = BIKE_SEAT,
    head = BIKE_HEAD;
  const spokes = [];
  for (let i = 0; i < 8; i++) {
    const phi = (i * Math.PI) / 4;
    spokes.push(rod(0, 0, R * Math.cos(phi), R * Math.sin(phi), 0.006));
  }
  bikeShapes = {
    tire: new THREE.TorusGeometry(R, 0.025, 6, 24),
    hub: mergeGeometries([...spokes, new THREE.CylinderGeometry(0.047, 0.047, 0.073, 12).rotateX(Math.PI / 2)]),
    frame: mergeGeometries(
      [
        rod(0, R, crank[0], crank[1]),
        rod(0, R, seat[0], seat[1]),
        rod(crank[0], crank[1], seat[0], seat[1]),
        rod(crank[0], crank[1], head[0], head[1] - 0.08),
        rod(seat[0], seat[1] - 0.05, head[0], head[1]),
        rod(head[0], head[1], wb, R),
        rod(head[0], head[1], head[0] - 0.05, head[1] + 0.18),
      ],
      false,
    ),
    bars: new THREE.CylinderGeometry(0.018, 0.018, 0.55, 6)
      .rotateX(Math.PI / 2)
      .translate(head[0] - 0.05, head[1] + 0.18, 0),
    helmet: new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1.15, 0.9, 1),
    saddle: new THREE.BoxGeometry(0.28, 0.054, 0.14),
    lampFront: new THREE.SphereGeometry(0.045, 8, 6),
    lampRear: new THREE.SphereGeometry(0.037, 8, 6),
    blob: new THREE.PlaneGeometry(1.9, 0.6).rotateX(-Math.PI / 2),
  };
  for (const part of spokes) part.dispose();
  shareActorResources(Object.values(bikeShapes));
  return bikeShapes;
}

// The frame's paint: one material per colour, shared by the bikes of that colour. `batchTint` lets the
// moving-traffic batches draw every frame with one white material and the paint in each instance's colour.
const bikeFrames = new Map();
function bikeFrameMaterial(color) {
  const key = new THREE.Color(color).getHex();
  let material = bikeFrames.get(key);
  if (!material) {
    material = new THREE.MeshStandardMaterial({ color: key, metalness: 0.5, roughness: 0.35 });
    material.userData.batchTint = "bicycle-frame";
    shareActorResources([material]);
    bikeFrames.set(key, material);
  }
  return material;
}

export function createBikeMesh(color = 0x2b6cb0, look = 0) {
  const g = new THREE.Group();
  const R = BIKE_R,
    wb = BIKE.wheelbase;
  const shapes = bikeGeometry();
  const frameMat = bikeFrameMaterial(color);
  g.name = "bicycle";
  const wheels = [];
  for (const x of [0, wb]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, R, 0);
    const wheel = new THREE.Group();
    const tire = new THREE.Mesh(shapes.tire, bikeShared.tire);
    tire.name = "tire";
    wheel.add(tire);
    const metal = new THREE.Mesh(shapes.hub, bikeShared.metal);
    metal.name = "hub-and-spokes";
    wheel.add(metal);
    pivot.add(wheel);
    g.add(pivot);
    wheels.push({ pivot, wheel, steer: x === wb });
  }
  const crank = BIKE_CRANK,
    seat = BIKE_SEAT,
    head = BIKE_HEAD;
  const frame = new THREE.Mesh(shapes.frame, frameMat);
  frame.name = "frame";
  g.add(frame);
  const bars = new THREE.Mesh(shapes.bars, bikeShared.metal);
  bars.name = "handlebars";
  g.add(bars);
  // rider: a person in the saddle, leaning over the bars, pedaling
  const rider = createPersonMesh(look, { helmet: true });
  rider.position.set(seat[0] - 0.05, seat[1] + 0.02 - 0.92 * rider.scale.y, 0);
  rider.userData.seatY = rider.position.y;
  poseRider(rider, 0);
  const helmet = new THREE.Mesh(shapes.helmet, helmetOf(look));
  helmet.name = "helmet";
  helmet.position.set(0, 1.77 - 0.92, 0); // on the head, in the rider's hip frame
  rider.userData.body.add(helmet);
  g.add(rider);
  const saddle = new THREE.Mesh(shapes.saddle, bikeShared.tire);
  saddle.name = "saddle";
  saddle.position.set(seat[0] + 0.02, seat[1] + 0.005, 0);
  g.add(saddle);
  const lampFront = new THREE.Mesh(shapes.lampFront, shared.head);
  lampFront.name = "bicycle-front-lamp";
  lampFront.position.set(head[0] + 0.03, head[1] + 0.08, 0);
  g.add(lampFront);
  const lampRear = new THREE.Mesh(shapes.lampRear, bikeShared.rear);
  lampRear.name = "bicycle-rear-reflector";
  lampRear.position.set(seat[0] - 0.16, seat[1] - 0.09, 0);
  g.add(lampRear);
  // the front lamp's small pool of light on the road ahead, after dark
  const pool = addBeaconSpill(g, 3.2, 1.6, wb + 2.1);
  pool.name = "bicycle-lamp-pool";
  pool.material.color.setHex(0xfff2d6);
  // The cranks turn with the rider's legs: two arms, a pedal on each, and the chainring.
  const crankset = new THREE.Group();
  crankset.name = "crankset";
  crankset.position.set(crank[0], crank[1], 0);
  crankset.add(new THREE.Mesh(crankGeometry(), bikeShared.metal));
  g.add(crankset);
  // Some bicycles carry mudguards over both wheels and a rack over the back one (seeded by the bike).
  if (hash01(String(look), 31) < 0.45) {
    const fittings = new THREE.Mesh(fittingsGeometry(R, wb, seat, hash01(String(look), 32) < 0.6), bikeShared.tire);
    fittings.name = "mudguards-and-rack";
    g.add(fittings);
  }
  const blob = new THREE.Mesh(shapes.blob, shared.blob);
  blob.name = "bicycle-contact-shadow";
  blob.position.set(wb / 2, 0.02, 0);
  g.add(blob);
  g.traverse((m) => {
    if (m.isMesh && m !== blob) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  g.userData = {
    bike: true,
    wheels,
    rider,
    spin: 0,
    crank: 0,
    crankset,
    blob,
    rear: lampRear,
    pool,
    blinkOffset: hash01(String(look), 33) * 0.5,
    prevV: null,
  };
  return g;
}

const CRANK_M = 0.17;
let crankCache = null;
function crankGeometry() {
  if (crankCache) return crankCache;
  const parts = [new THREE.CylinderGeometry(0.1, 0.1, 0.012, 18).rotateX(Math.PI / 2).translate(0, 0, 0.05)];
  for (const side of [-1, 1]) {
    // (the arms point opposite ways, with a pedal at the end of each)
    parts.push(
      new THREE.BoxGeometry(0.026, CRANK_M, 0.016).translate(0, (side * CRANK_M) / 2, side * 0.07),
      new THREE.BoxGeometry(0.09, 0.022, 0.1).translate(0, side * CRANK_M, side * 0.12),
    );
  }
  parts.push(new THREE.CylinderGeometry(0.02, 0.02, 0.16, 8).rotateX(Math.PI / 2));
  crankCache = mergeGeometries(
    parts.map((part) => part.toNonIndexed()),
    false,
  );
  shareActorResources([crankCache]);
  return crankCache;
}

// Mudguards over both wheels (an arc over the top of each) and, with `rack`, a carrier over the back.
const fittingsCache = new Map();
function fittingsGeometry(R, wb, seat, rack) {
  const key = `${R}:${wb}:${rack}`;
  if (fittingsCache.has(key)) return fittingsCache.get(key);
  const parts = [];
  for (const x of [0, wb])
    parts.push(
      new THREE.TorusGeometry(R + 0.04, 0.03, 4, 14, Math.PI * 0.62)
        .scale(1, 1, 0.7)
        .rotateZ(Math.PI * 0.19)
        .translate(x, R, 0),
    );
  if (rack) {
    parts.push(new THREE.BoxGeometry(0.36, 0.015, 0.14).translate(-0.02, R + 0.42, 0));
    for (const side of [-1, 1]) parts.push(rod(-0.02, R + 0.42, 0, R).translate(0, 0, side * 0.07));
    parts.push(rod(0.16, R + 0.42, seat[0], seat[1] - 0.12));
  }
  const g = mergeGeometries(
    parts.map((part) => (part.index ? part.toNonIndexed() : part)),
    false,
  );
  shareActorResources([g]);
  fittingsCache.set(key, g);
  return g;
}

// The rider's pedalling rate (rad/s of the cranks, signed with the speed): riders change gear, so it
// rises quickly to about 75 rpm and settles near 90 however fast they go.
export function cadence(speed) {
  const v = Number(speed);
  if (!Number.isFinite(v)) return 0;
  return Math.sign(v) * 9.4 * (1 - Math.exp(-Math.abs(v) / 2.5));
}

// How a rider rides at this moment: `stopped` (a foot down on the road), `coasting` (slowing, the
// cranks still), `standing` (out of the saddle, pulling away), or `pedalling`.
export function riderState(speed, accel) {
  const v = Math.abs(Number(speed) || 0),
    a = Number.isFinite(accel) ? accel : 0;
  if (v < 0.3) return "stopped";
  if (a < -0.15) return "coasting";
  if (a > 0.5 && v < 4) return "standing";
  return "pedalling";
}

// `t` and `lightsOn`: after dark the rear lamp blinks (about twice a second, each bicycle on its own
// phase) and the front lamp shines with the cars' headlamps.
export function syncBike(mesh, vehicle, dt = 0, t = 0, lightsOn = 0) {
  mesh.position.set(vehicle.x, 0, -vehicle.y);
  mesh.rotation.y = vehicle.psi;
  const u = mesh.userData;
  // (how fast the bicycle is gaining or losing speed, from the speeds it was drawn at)
  const step = animationTime(dt);
  if (step && Number.isFinite(vehicle.v) && Number.isFinite(u.prevV))
    u.accel =
      (u.accel ?? 0) + ((Math.abs(vehicle.v) - Math.abs(u.prevV)) / step - (u.accel ?? 0)) * Math.min(1, step * 6);
  if (Number.isFinite(vehicle.v) && (step || !Number.isFinite(u.prevV))) u.prevV = vehicle.v;
  const state = riderState(vehicle.v, u.accel);
  // lean into turns: tan(lean) = v^2 * curvature / g; stopped, it leans onto the rider's left foot
  const lean = Math.atan((vehicle.latAccel || 0) / 9.81) * -0.9;
  u.lean = followAnimation(u.lean, state === "stopped" ? -0.11 : lean, dt, 5);
  mesh.rotation.x = step ? u.lean : state === "stopped" ? -0.11 : lean;
  rollWheels(u, vehicle, dt, 0.34);
  // the cranks turn only under power: coasting or stopped, they hold where they are
  if (state !== "coasting" && state !== "stopped") u.crank = advanceRotation(u.crank, cadence(vehicle.v), dt, 1);
  // (a rider about to turn holds that arm out: render/people.js poseRider)
  const signal = vehicle.signal === "left" || vehicle.signal === "right" ? vehicle.signal : null;
  poseRider(u.rider, u.crank, state, signal);
  if (u.crankset) u.crankset.rotation.z = -u.crank;
  if (u.pool) {
    u.pool.visible = lightsOn > 0.2;
    u.pool.material.opacity = 0.35 * Math.min(1, lightsOn);
  }
  if (u.rear) {
    const blink = lightsOn > 0.1 && flashPhase(t, 0.5, u.blinkOffset ?? 0) < 0.5;
    u.rear.material = blink ? bikeShared.rearLit : bikeShared.rear;
  }
  u.state = state;
}
