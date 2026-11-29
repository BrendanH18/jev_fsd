// What only the driven car shows (render-only, nothing in the sim reads any of it): a driver in the
// seat behind its clear glass, its wheels blurring into discs at speed, tyre marks left on the road
// under a slide or a hard stop, and its exhaust condensing into vapour in the snow. Traffic has none
// of these, so the fleet draws no more. Each effect hangs off the car's mesh, so it is released with
// the car (actor-resources.js); the marks and the vapour are drawn in world space from there.

import * as THREE from "three";
import { animationTime, onMotionReset } from "./actor-motion.js";
import { rememberActorMaterial } from "./actor-resources.js";
import { carriedOf, createPersonMesh, poseDriver } from "./people.js";
import { glowTexture } from "./textures.js";
import { addBeaconSpill } from "./actor-details.js";
import { skipInMirror } from "./reflection.js";

// A group drawn in world coordinates whatever its parent does: the car moves, its marks stay put.
class WorldSpace extends THREE.Group {
  updateMatrixWorld(force) {
    this.matrixWorld.identity();
    this.matrixWorldNeedsUpdate = false;
    for (const child of this.children) child.updateMatrixWorld(force);
  }
  updateWorldMatrix(_parents, children) {
    this.matrixWorld.identity();
    if (children) for (const child of this.children) child.updateWorldMatrix(false, true);
  }
}

// A wheel's spokes blur into a disc from about 18 km/h and read as one by about 50 km/h.
export const BLUR = Object.freeze({ from: 15, full: 40, opacity: 0.82 }); // rad/s of wheel spin
export function blurOpacity(speed, radius) {
  const spin = Math.abs(speed) / Math.max(0.1, radius);
  if (!Number.isFinite(spin)) return 0;
  const k = Math.max(0, Math.min(1, (spin - BLUR.from) / (BLUR.full - BLUR.from)));
  return BLUR.opacity * k * k * (3 - 2 * k);
}

// Tyre marks: a slide (beyond the grip the axle has) or braking harder than about 0.65 g at speed.
export const SKID = Object.freeze({
  slipFrom: 0.25,
  slipFull: 0.75,
  brakeFrom: 6.2,
  brakeFull: 9,
  minSpeed: 2,
  step: 0.3,
});
export function skidIntensity(vehicle) {
  const v = Math.abs(Number(vehicle?.v));
  if (!(v > SKID.minSpeed)) return 0;
  const slip = (Number(vehicle.slipping) - SKID.slipFrom) / (SKID.slipFull - SKID.slipFrom);
  const brake = (-Number(vehicle.ax) - SKID.brakeFrom) / (SKID.brakeFull - SKID.brakeFrom);
  const k = Math.max(Number.isFinite(slip) ? slip : 0, Number.isFinite(brake) ? brake * 0.7 : 0);
  return Math.max(0, Math.min(1, k));
}

const MARKS = 480; // quads in the ring
const MARK_HALF_M = 0.1;
// In the snow the rear tyres press tracks into it: fainter, darker, and a longer ring of them.
export const TRACKS = Object.freeze({ quads: 1600, step: 0.5, alpha: 0.4, halfWidth: 0.09 });

class SkidMarks {
  constructor({
    quads = MARKS,
    step = SKID.step,
    halfWidth = MARK_HALF_M,
    color = 0x0b0b0c,
    name = "skid-marks",
  } = {}) {
    this.quads = quads;
    this.step = step;
    this.halfWidth = halfWidth;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(quads * 12), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(quads * 16), 4).setUsage(THREE.DynamicDrawUsage),
    );
    const index = new Uint16Array(quads * 6);
    for (let q = 0; q < quads; q++) index.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    const material = new THREE.MeshBasicMaterial({
      color,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = name;
    // (on the asphalt, under the lane markings: the ground layers' order, render/scene.js LAYER)
    this.mesh.renderOrder = -21;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.next = 0;
    this.laid = 0;
    this.last = new Map();
  }

  // Lay a strip from each wheel's last mark to where it is now, once it has moved far enough.
  lay(wheels, intensity) {
    if (!(intensity > 0)) {
      this.last.clear();
      return 0;
    }
    let added = 0;
    for (const [key, x, y] of wheels) {
      const from = this.last.get(key);
      if (!from) {
        this.last.set(key, [x, y]);
        continue;
      }
      const dx = x - from[0],
        dy = y - from[1],
        d = Math.hypot(dx, dy);
      if (d < this.step) continue;
      if (d > 3) {
        this.last.set(key, [x, y]); // (a jump: start a new strip)
        continue;
      }
      const nx = (-dy / d) * this.halfWidth,
        ny = (dx / d) * this.halfWidth;
      const q = this.next;
      const p = this.mesh.geometry.attributes.position.array,
        c = this.mesh.geometry.attributes.color.array;
      const corners = [
        [from[0] + nx, from[1] + ny],
        [x + nx, y + ny],
        [x - nx, y - ny],
        [from[0] - nx, from[1] - ny],
      ];
      corners.forEach(([cx, cy], i) => {
        p.set([cx, 0.012, -cy], q * 12 + i * 3);
        c.set([1, 1, 1, 0.55 * intensity], q * 16 + i * 4);
      });
      this.next = (q + 1) % this.quads;
      this.laid = Math.min(this.quads, this.laid + 1);
      this.last.set(key, [x, y]);
      added++;
    }
    if (added) {
      this.mesh.geometry.attributes.position.needsUpdate = true;
      this.mesh.geometry.attributes.color.needsUpdate = true;
      this.mesh.visible = true;
    }
    return added;
  }

  clear() {
    this.mesh.geometry.attributes.color.array.fill(0);
    this.mesh.geometry.attributes.color.needsUpdate = true;
    this.mesh.visible = false;
    this.next = this.laid = 0;
    this.last.clear();
  }
}

// Exhaust vapour: puffs that leave the tailpipes, drift up and back, swell and fade over a second
// and a half. Only in the snow (cold air), and fewer at speed, where it thins out at once.
const PUFFS = 40;
const PUFF_LIFE_S = 1.5;
class Vapour {
  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(PUFFS * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute(
      "puffSize",
      new THREE.BufferAttribute(new Float32Array(PUFFS), 1).setUsage(THREE.DynamicDrawUsage),
    );
    const material = new THREE.PointsMaterial({
      color: 0xe8edf2,
      map: glowTexture(),
      size: 1,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
    });
    // (each puff its own size, from the puffSize attribute)
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float puffSize;")
        .replace("gl_PointSize = size;", "gl_PointSize = size * puffSize;");
    };
    material.customProgramCacheKey = () => "exhaust-vapour";
    this.points = new THREE.Points(geometry, material);
    this.points.name = "exhaust-vapour";
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.age = new Float32Array(PUFFS).fill(PUFF_LIFE_S);
    this.vel = new Float32Array(PUFFS * 3);
    this.next = 0;
    this.clock = 0;
  }

  step(dt, sources, emit, speed) {
    const p = this.points.geometry.attributes.position.array,
      c = this.points.geometry.attributes.color.array,
      size = this.points.geometry.attributes.puffSize.array;
    this.clock += dt;
    const every = 0.06 + Math.min(0.4, Math.abs(speed) * 0.03);
    while (emit && this.clock >= every) {
      this.clock -= every;
      for (const [x, y, z, bx, bz] of sources) {
        const i = this.next;
        this.next = (i + 1) % PUFFS;
        this.age[i] = 0;
        p.set([x, y, z], i * 3);
        // (out of the pipe backward, then rising)
        this.vel.set([bx * 0.7, 0.35, bz * 0.7], i * 3);
      }
    }
    if (!emit) this.clock = 0;
    let alive = 0;
    for (let i = 0; i < PUFFS; i++) {
      this.age[i] = Math.min(PUFF_LIFE_S, this.age[i] + dt);
      const k = this.age[i] / PUFF_LIFE_S;
      if (k >= 1) {
        c[i * 4 + 3] = 0;
        continue;
      }
      alive++;
      for (let a = 0; a < 3; a++) {
        p[i * 3 + a] += this.vel[i * 3 + a] * dt;
        this.vel[i * 3 + a] *= Math.exp(-1.5 * dt);
      }
      c.set([1, 1, 1, 0.32 * (1 - k) * (1 - k)], i * 4);
      size[i] = 0.25 + 1.1 * Math.sqrt(k);
    }
    this.points.visible = alive > 0;
    for (const name of ["position", "color", "puffSize"]) this.points.geometry.attributes[name].needsUpdate = true;
    return alive;
  }
}

export function addEgoEffects(mesh) {
  const u = mesh.userData;
  if (u.egoEffects || !u.body) return;
  const effects = { blur: [], driver: null };
  // the driver, seated, hands on the wheel, behind the driven car's clear glass
  if (u.seat) {
    // (someone with nothing in their hands)
    let look = 0;
    while (Object.values(carriedOf(`driver-${look}`)).some(Boolean)) look++;
    const driver = createPersonMesh(`driver-${look}`);
    driver.name = "driver";
    poseDriver(driver, u.seat);
    // (on the suspension with the body, but not one of the body's parts, which traffic batches draw)
    driver.position.add(u.body.position);
    (u.pivot ?? u.body).add(driver);
    effects.driver = driver;
  }
  // a blurred disc over the outer face of each wheel, shown as the spokes start to strobe
  if (u.wheels?.length && u.rimRadius > 0) {
    const material = rememberActorMaterial(
      mesh,
      new THREE.MeshStandardMaterial({
        color: 0xa4aab1,
        metalness: 0.85,
        roughness: 0.45,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
    );
    const disc = new THREE.CircleGeometry(u.rimRadius * 0.97, 24);
    for (const { pivot } of u.wheels) {
      const outer = pivot.position.z < 0 ? -1 : 1;
      const face = new THREE.Mesh(disc, material);
      face.name = "wheel-blur";
      face.position.z = outer * 0.112;
      if (outer < 0) face.rotation.y = Math.PI;
      face.visible = false;
      pivot.add(face);
      effects.blur.push(face);
    }
    effects.blurMaterial = material;
  }
  // the road behind lit red by the brake lamps after dark, or white by the reversing lamps
  if (u.spec) {
    effects.rearGlow = addBeaconSpill(mesh, 4.5, (u.spec.width ?? 1.8) + 1.2, -(u.spec.rearOverhang ?? 0.9) - 2.1);
    effects.rearGlow.name = "rear-lamp-glow";
  }
  const world = new WorldSpace();
  world.name = "ego-world-effects";
  effects.skids = new SkidMarks();
  effects.tracks = new SkidMarks({
    quads: TRACKS.quads,
    step: TRACKS.step,
    halfWidth: TRACKS.halfWidth,
    color: 0x2b3036,
    name: "snow-tracks",
  });
  effects.vapour = new Vapour();
  world.add(effects.tracks.mesh, effects.skids.mesh, effects.vapour.points);
  // the instrument panel's glow, seen through the glass after dark
  if (u.seat?.wheel) {
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.08),
      rememberActorMaterial(
        mesh,
        new THREE.MeshBasicMaterial({ color: 0x8fdcff, transparent: true, opacity: 0, depthWrite: false }),
      ),
    );
    glow.name = "instrument-glow";
    // (behind the steering wheel, tilted back toward the driver)
    glow.position.set(u.seat.wheel[0] + 0.16, u.seat.wheel[1] + 0.09, u.seat.z);
    glow.rotation.y = -Math.PI / 2;
    glow.rotation.x = -0.5;
    glow.visible = false;
    (u.pivot ?? u.body).add(glow);
    glow.position.add(u.body.position);
    effects.instruments = glow;
  }
  skipInMirror(world);
  mesh.add(world);
  effects.world = world;
  u.egoEffects = effects;
  onMotionReset(mesh, "ego-effects", resetEgoEffects);
}

// Where a point on the car (local x forward, z right, metres) is in the sim's plane.
function onRoad(vehicle, lx, lz) {
  const c = Math.cos(vehicle.psi),
    s = Math.sin(vehicle.psi);
  return [vehicle.x + c * lx + s * lz, vehicle.y + s * lx - c * lz];
}

export function syncEgoEffects(mesh, vehicle, dt, weather = null, lightsOn = 0) {
  const u = mesh.userData,
    fx = u.egoEffects;
  if (!fx || !Number.isFinite(vehicle?.x) || !Number.isFinite(vehicle?.y) || !Number.isFinite(vehicle?.psi)) return;
  // The driver looks the way the car is about to turn, and into the bend it is taking.
  const neck = fx.driver?.userData.neck;
  if (neck) {
    const want =
      (vehicle.signal === "left" ? 0.55 : vehicle.signal === "right" ? -0.55 : 0) +
      Math.max(-0.35, Math.min(0.35, (Number.isFinite(vehicle.delta) ? vehicle.delta : 0) * 1.6));
    neck.rotation.y = animationTime(dt) ? neck.rotation.y + (want - neck.rotation.y) * Math.min(1, dt * 5) : want;
  }
  const opacity = blurOpacity(vehicle.v, u.tire ?? 0.33);
  if (fx.blurMaterial) fx.blurMaterial.opacity = opacity;
  for (const face of fx.blur) face.visible = opacity > 0.02;
  if (fx.instruments) {
    const glow = Math.max(0, Math.min(1, Number(lightsOn) || 0));
    fx.instruments.material.opacity = 0.85 * glow;
    fx.instruments.visible = glow > 0.05;
  }
  const step = animationTime(dt);
  if (!step) return;
  const wheels = (u.wheels ?? []).map(({ pivot }, i) => [i, ...onRoad(vehicle, pivot.position.x, pivot.position.z)]);
  fx.skids.lay(wheels, skidIntensity(vehicle));
  // (the rear wheels' tracks, while moving on snow)
  const rear = wheels.filter((_, i) => !u.wheels[i].steer);
  fx.tracks.lay(rear, weather === "snow" && Math.abs(Number(vehicle.v)) > 0.5 ? TRACKS.alpha : 0);
  const pipe = u.exhaust;
  const back = [-Math.cos(vehicle.psi), Math.sin(vehicle.psi)]; // the car's rear, in Three's x and z
  const sources = (pipe?.z ?? []).map((z) => {
    const [x, y] = onRoad(vehicle, pipe.x, z);
    return [x, pipe.y, -y, back[0], back[1]];
  });
  fx.vapour.step(step, sources, weather === "snow" && sources.length > 0, Number(vehicle.v) || 0);
}

// The rear lamps' glow on the road: red with the brakes, white backing up, only after dark.
export function syncRearGlow(fx, brake, reversing, lightsOn) {
  const glow = fx?.rearGlow;
  if (!glow) return;
  const dark = Math.max(0, Math.min(1, Number(lightsOn) || 0));
  const level = dark * (reversing ? 0.5 : 0.35 * Math.max(0, Math.min(1, Number(brake) || 0)));
  glow.visible = level > 0.02;
  glow.material.opacity = level;
  glow.material.color.setHex(reversing ? 0xf4f6ff : 0xff2410);
}

// A seek or restart: the marks laid before it and the vapour in the air go.
export function resetEgoEffects(mesh) {
  const fx = mesh.userData.egoEffects;
  if (!fx) return;
  fx.skids.clear();
  fx.tracks?.clear();
  fx.vapour.age.fill(PUFF_LIFE_S);
  fx.vapour.step(0, [], false, 0);
}
