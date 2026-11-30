// Street lights. Cobra heads on tall poles along the arterials (both sides, about every 38 m) and
// shorter LED davit poles along residential streets (alternating sides, about every 45 m), the way
// Vancouver lights its streets. After dark the heads glow (and bloom). The lamps nearest the camera
// light the road, sidewalks, lawns and cars analytically, per pixel (night-lights.js), fading in and
// out as they join or leave that set; further lamps keep a cheap pool of light on the ground that
// fades in where the analytic light fades out. The few lamps nearest of all are also real lights,
// so other scenery and people close by are lit by them too. In mist, rain and snow each head wears
// a soft halo.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { sceneryFor } from "../map/scenery.js";
import { LAYER } from "./scene.js";
import { lampPoolTexture } from "./textures.js";
import { skipInMirror } from "./reflection.js";
import { glowsAtNight, lighting } from "./atmosphere.js";
import { LAMP_COLOR, LAMP_SLOTS, nightLights } from "./night-lights.js";
import { BatchBuilder, multiDrawAvailable } from "./batching.js";

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const REAL_LIGHTS = 6;
export const LAMP_FADE_S = 0.6; // seconds for a lamp to fade fully in or out of the analytic set
// Lamps wanted in the analytic set; the remaining slots hold lamps while they fade out.
export const LAMP_WANTED = LAMP_SLOTS - 4;
const RESELECT_S = 0.25;
// Analytic intensity and reach (m) of each design: the reach matches the old pools' sizes.
export const LAMP_LIGHT = { tall: { intensity: 120, reach: 27 }, short: { intensity: 95, reach: 21 } };
const POINT_INTENSITY = 28;

// Each lamp's colour temperature differs a little (older heads run warmer), from its index.
export function lampWarmth(i) {
  const x = Math.sin((i + 1) * 12.9898) * 43758.5453;
  return 2 * (x - Math.floor(x)) - 1;
}
const warmthTint = (w, out) => out.setRGB(1 + 0.05 * w, 1, 1 - 0.08 * w);

// Pole, arm, and head of each design, in the lamp's frame: +x along the street, -z toward the road.
function design(tall) {
  const h = tall ? 8.4 : 7.0,
    reach = tall ? 2.3 : 1.5;
  const pole = mergeGeometries(
    [
      new THREE.CylinderGeometry(tall ? 0.08 : 0.07, tall ? 0.13 : 0.11, h, 8).translate(0, h / 2, 0),
      new THREE.CylinderGeometry(0.045, 0.05, reach + 0.2, 6)
        .rotateX(Math.PI / 2)
        .rotateX(-0.12)
        .translate(0, h + 0.05, -reach / 2),
      new THREE.CylinderGeometry(0.2, 0.22, 0.35, 8).translate(0, 0.17, 0), // base
    ].map((g) => g.toNonIndexed()),
    false,
  );
  const head = tall
    ? new THREE.SphereGeometry(0.4, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2)
        .scale(0.55, 0.32, 1)
        .translate(0, h + 0.02, -reach - 0.1)
    : new THREE.BoxGeometry(0.28, 0.1, 0.62).translate(0, h, -reach - 0.1);
  const lens = new THREE.CircleGeometry(0.2, 12)
    .rotateX(Math.PI / 2)
    .scale(tall ? 1.1 : 0.8, 1, tall ? 1.7 : 1.4)
    .translate(0, h - 0.07, -reach - 0.1);
  return { pole, head, lens };
}

export function buildStreetLights(map, group) {
  const lamps = sceneryFor(map).lamps;
  if (!lamps.length) return { lamps, lights: null };

  const luminous = new THREE.Group();
  group.add(luminous);
  const metal = new THREE.MeshStandardMaterial({ color: 0x5b6066, roughness: 0.5, metalness: 0.6 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.45, metalness: 0.5 });
  const lensMat = glowsAtNight(
    new THREE.MeshStandardMaterial({ color: 0xd9dde2, emissive: LAMP_COLOR, roughness: 0.25 }),
    0.0,
    5,
  );
  const poolMat = glowsAtNight(
    new THREE.MeshBasicMaterial({
      map: lampPoolTexture(),
      color: LAMP_COLOR,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
    0,
    0.26,
    "opacity",
  );
  // (each pool fades out while its lamp lights the ground analytically)
  poolMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float poolFade;\nvarying float vPoolFade;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPoolFade = poolFade;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vPoolFade;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a *= vPoolFade;");
  };
  poolMat.customProgramCacheKey = () => "lamp-pool-fade";
  const q = new THREE.Quaternion(),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3(1, 1, 1),
    m = new THREE.Matrix4();
  // With multi-draw, both designs' poles, heads and lenses share a batch per material: three draws
  // for every lamp on the map instead of six, each lamp culled on its own (batching.js).
  if (multiDrawAvailable()) {
    const parts = [
      ["pole", metal, true, group, "Street light poles"],
      ["head", headMat, true, group, "Street light heads"],
      ["lens", lensMat, false, luminous, "Street light lenses"],
    ];
    const designs = { true: design(true), false: design(false) };
    const builders = parts.map(([, mat, shadow, , name]) => new BatchBuilder(mat, { name, castShadow: shadow }));
    for (const l of lamps) {
      q.setFromAxisAngle(Y_AXIS, l.heading);
      m.compose(position.set(l.x, 0, -l.y), q, scale);
      parts.forEach(([part], k) => builders[k].add(designs[l.tall][part], m.clone()));
    }
    parts.forEach(([, , , parent], k) => parent.add(builders[k].build()));
    for (const d of Object.values(designs)) for (const g of Object.values(d)) g.dispose();
  }
  for (const tall of multiDrawAvailable() ? [] : [true, false]) {
    const list = lamps.filter((l) => l.tall === tall);
    if (!list.length) continue;
    const d = design(tall);
    const emit = (geo, mat, shadow) => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((l, i) => {
        q.setFromAxisAngle(Y_AXIS, l.heading);
        mesh.setMatrixAt(i, m.compose(position.set(l.x, 0, -l.y), q, scale));
      });
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      (mat === lensMat ? luminous : group).add(mesh);
    };
    emit(d.pole, metal, true);
    emit(d.head, headMat, true);
    emit(d.lens, lensMat, false);
  }
  // pools of light on the ground under each head
  const poolGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, lamps.length);
  const tint = new THREE.Color();
  lamps.forEach((l, i) => {
    const r = l.tall ? 22 : 17;
    pools.setMatrixAt(i, m.compose(position.set(l.lx, 0.035, -l.ly), q.identity(), scale.set(r, 1, r)));
    pools.setColorAt(i, warmthTint(lampWarmth(i), tint));
  });
  poolGeo.setAttribute(
    "poolFade",
    new THREE.InstancedBufferAttribute(new Float32Array(lamps.length).fill(1), 1).setUsage(THREE.DynamicDrawUsage),
  );
  pools.renderOrder = LAYER.pool;
  skipInMirror(pools); // facing up, away from the wet-road mirror
  pools.computeBoundingSphere();
  luminous.add(pools);
  pools.matrixAutoUpdate = false;
  const halos = lampHalos(lamps);
  luminous.add(halos);
  const lights = new NearLights(luminous, lamps, pools, halos);
  return {
    lamps,
    lights,
    setOutage: (out) => {
      luminous.visible = !out;
      if (out && (lights.weights.size || nightLights.nightLampCount.value)) lights.clear();
    },
  };
}

// A soft glow around each lamp head: faint on a clear night, wider and brighter in mist, rain and
// snow (lighting.mist), faded close to the camera and with distance into the fog. One draw.
function lampHalos(lamps) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const material = new THREE.ShaderMaterial({
    uniforms: { haloNight: lighting.night, haloMist: lighting.mist, haloColor: { value: new THREE.Color(LAMP_COLOR) } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform float haloNight, haloMist;
      varying vec2 vHaloUV;
      varying vec3 vHaloColor;
      varying float vHaloFade;
      void main() {
        vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float depth = -center.z;
        center.xy += position.xy * mix(1.6, 4.2, haloMist);
        vHaloUV = uv;
        #ifdef USE_INSTANCING_COLOR
          vHaloColor = instanceColor;
        #else
          vHaloColor = vec3(1.0);
        #endif
        vHaloFade = haloNight * mix(0.06, 0.5, haloMist) * smoothstep(3.0, 14.0, depth)
          * exp(-pow(0.024 * haloMist * depth, 2.0));
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      uniform vec3 haloColor;
      varying vec2 vHaloUV;
      varying vec3 vHaloColor;
      varying float vHaloFade;
      void main() {
        vec2 q = vHaloUV * 2.0 - 1.0;
        float r2 = dot(q, q);
        float glow = (exp(-r2 * 6.0) + 0.25 * exp(-r2 * 40.0)) * (1.0 - smoothstep(0.6, 1.0, r2));
        gl_FragColor = vec4(haloColor * vHaloColor * glow * vHaloFade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const halos = new THREE.InstancedMesh(quad, material, lamps.length);
  const m = new THREE.Matrix4(),
    tint = new THREE.Color();
  lamps.forEach((l, i) => {
    halos.setMatrixAt(i, m.makeTranslation(l.lx, l.h - 0.12, -l.ly));
    halos.setColorAt(i, warmthTint(lampWarmth(i), tint));
  });
  halos.name = "lamp-halos";
  halos.renderOrder = 5;
  halos.computeBoundingSphere();
  halos.matrixAutoUpdate = false;
  halos.visible = lighting.night.value > 0;
  return halos;
}

// The lamps nearest the camera, chosen a few times a second (and at once after a camera jump). The
// nearest LAMP_WANTED light the weather surfaces analytically (with spare slots for lamps fading out); the nearest REAL_LIGHTS of those are
// also real point lights for everything else. Lamps fade in and out of both sets rather than popping,
// and a real light fades out before it moves to another lamp.
export class NearLights {
  constructor(group, lamps, pools, halos = null, uniforms = nightLights) {
    this.lamps = lamps;
    this.group = group;
    this.pools = pools;
    this.halos = halos;
    this.uniforms = uniforms;
    this.pools.visible = lighting.night.value > 0;
    this.lights = [];
    for (let i = 0; i < Math.min(REAL_LIGHTS, lamps.length); i++) {
      const l = new THREE.PointLight(LAMP_COLOR, 0, 24, 1.8);
      group.add(l);
      this.lights.push({ light: l, lamp: -1, weight: 0 });
    }
    this.next = 0;
    this.jumped = true;
    this.dir = new THREE.Vector3();
    this.lastDir = new THREE.Vector3();
    this.position = new THREE.Vector3();
    this.lastPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.order = [];
    this.wanted = new Set();
    this.weights = new Map(); // lamp index -> analytic weight (0..1)
    this.distances = new Float64Array(LAMP_WANTED);
    this.nearest = new Int32Array(LAMP_WANTED);
    this.fade = pools.geometry.getAttribute("poolFade");
  }

  // Lights out (daylight or a power cut): no lamp lights anything, every pool is restored.
  clear() {
    this.next = 0;
    this.jumped = true;
    this.uniforms.nightLampCount.value = 0;
    for (const slot of this.lights) {
      slot.light.intensity = 0;
      slot.weight = 0;
      slot.lamp = -1;
    }
    this.restorePools();
    this.weights.clear();
  }

  restorePools() {
    if (!this.fade) return;
    for (const i of this.weights.keys()) this.fade.array[i] = 1;
    this.fade.needsUpdate = true;
  }

  select(center, dir) {
    this.distances.fill(Infinity);
    let count = 0;
    this.lamps.forEach((lamp, index) => {
      const dx = lamp.lx - center.x,
        dy = lamp.ly + center.z;
      const score = Math.hypot(dx, dy) - 0.3 * Math.max(0, dx * dir.x - dy * dir.z);
      let i = Math.min(count, LAMP_WANTED - 1);
      if (count === LAMP_WANTED && score >= this.distances[i]) return;
      if (count < LAMP_WANTED) count++;
      while (i > 0 && score < this.distances[i - 1]) {
        this.distances[i] = this.distances[i - 1];
        this.nearest[i] = this.nearest[i - 1];
        i--;
      }
      this.distances[i] = score;
      this.nearest[i] = index;
    });
    this.order = Array.from(this.nearest.subarray(0, count));
    this.wanted = new Set(this.order);
  }

  update(camera, dt) {
    if (!this.group.visible) return;
    const k = lighting.night.value;
    this.pools.visible = k > 0;
    if (this.halos) this.halos.visible = k > 0;
    if (k <= 0.01) {
      if (this.weights.size || this.uniforms.nightLampCount.value) this.clear();
      return;
    }
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    this.next -= step;
    const center = camera.getWorldPosition(this.position);
    const dir = camera.getWorldDirection(this.dir);
    // Reselect immediately when changing views or jumping in a replay, and snap rather than fade.
    const jumped = this.jumped || center.distanceToSquared(this.lastPosition) > 24 ** 2 || dir.dot(this.lastDir) < 0.85;
    if (this.next <= 0 || jumped) {
      this.next = RESELECT_S;
      this.lastPosition.copy(center);
      this.lastDir.copy(dir);
      this.select(center, dir);
    }
    this.jumped = false;
    this.fadeLamps(jumped ? Infinity : step / LAMP_FADE_S);
    this.fadeRealLights(jumped ? Infinity : step / LAMP_FADE_S, k);
    this.writeUniforms(k);
  }

  fadeLamps(rate) {
    for (const i of this.wanted) if (!this.weights.has(i)) this.weights.set(i, 0);
    for (const [i, w] of this.weights) {
      const next = this.wanted.has(i) ? Math.min(1, w + rate) : Math.max(0, w - rate);
      if (next <= 0 && !this.wanted.has(i)) {
        this.weights.delete(i);
        if (this.fade) this.fade.array[i] = 1;
      } else this.weights.set(i, next);
    }
    // More lamps fading than slots: let the dimmest outgoing ones go at once.
    if (this.weights.size > LAMP_SLOTS) {
      const outgoing = [...this.weights].filter(([i]) => !this.wanted.has(i)).sort((a, b) => a[1] - b[1]);
      for (const [i] of outgoing.slice(0, this.weights.size - LAMP_SLOTS)) {
        this.weights.delete(i);
        if (this.fade) this.fade.array[i] = 1;
      }
    }
    if (this.fade) {
      for (const [i, w] of this.weights) this.fade.array[i] = 1 - w;
      this.fade.needsUpdate = true;
    }
  }

  fadeRealLights(rate, k) {
    const nearest = this.order.slice(0, this.lights.length);
    const held = new Set(this.lights.map((slot) => slot.lamp));
    for (const slot of this.lights) {
      if (nearest.includes(slot.lamp)) slot.weight = Math.min(1, slot.weight + rate);
      else {
        slot.weight = Math.max(0, slot.weight - rate);
        if (slot.weight === 0) {
          const free = nearest.find((lamp) => !held.has(lamp));
          held.delete(slot.lamp);
          slot.lamp = free ?? -1;
          if (free !== undefined) {
            held.add(free);
            const lamp = this.lamps[free];
            slot.light.position.set(lamp.lx, lamp.h - 0.3, -lamp.ly);
            if (rate === Infinity) slot.weight = 1;
          }
        }
      }
      slot.light.intensity = slot.lamp < 0 ? 0 : k * POINT_INTENSITY * slot.weight;
    }
  }

  writeUniforms(k) {
    const p = this.uniforms.nightLamps.value,
      a = this.uniforms.nightLampAims.value;
    let n = 0;
    for (const [i, w] of this.weights) {
      if (n === LAMP_SLOTS) break;
      const lamp = this.lamps[i];
      const light = lamp.tall ? LAMP_LIGHT.tall : LAMP_LIGHT.short;
      const ax = lamp.lx - lamp.x,
        ay = lamp.ly - lamp.y;
      const reach = Math.hypot(ax, ay);
      const o = n * 4;
      p[o] = lamp.lx;
      p[o + 1] = lamp.h - 0.2;
      p[o + 2] = -lamp.ly;
      p[o + 3] = k * light.intensity * w;
      a[o] = reach > 1e-3 ? ax / reach : 0;
      a[o + 1] = reach > 1e-3 ? -ay / reach : 0;
      a[o + 2] = light.reach;
      a[o + 3] = lampWarmth(i);
      n++;
    }
    this.uniforms.nightLampCount.value = n;
  }
}
