// How the weather looks on the ground: wet or snow-covered surfaces, and rain or snow falling
// around the camera. Surfaces opt in by tagging their material with
// `userData.surface`; snow settles on whatever faces up (a shader tweak), so roofs, lawns, and the
// tops of trees and parked cars turn white while walls stay as they are.

import * as THREE from "three";
import { makeRain, makeSnow, makeSplashes, tintPrecipitation, updatePrecipitation } from "./weather-particles.js";
import { TireSpray } from "./tire-spray.js";
import { NIGHT_LIGHT_FRAGMENT, NIGHT_LIGHT_PARS, nightLights, withoutPointLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

// Shadows of a broken cloud deck drifting over the ground, with the wind the sky's deck drifts on
// (scene.js): the sun's light at a point is dimmed where the ray toward the sun crosses a cloud.
const CLOUD_SHADOW = `
uniform float skyCloudCover, skyCloudTime;
float cloudShadeAt( vec3 viewPosition, vec3 viewToLight ) {
	if ( skyCloudCover <= 0.0 ) return 1.0;
	vec3 world = ( ( vec4( viewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
	vec3 toSun = ( vec4( viewToLight, 0.0 ) * viewMatrix ).xyz;
	vec2 deck = world.xz + toSun.xz / max( toSun.y, 0.08 ) * ( 1500.0 - world.y );
	vec2 uv = deck * ( 1.35 / 1100.0 ) + vec2( skyCloudTime * 0.010, skyCloudTime * 0.004 );
	float n = 0.5 * snowNoise( uv ) + 0.3 * snowNoise( uv * 2.1 + 5.0 ) + 0.2 * snowNoise( uv * 4.3 + 11.0 );
	float edge = mix( 0.60, 0.28, skyCloudCover );
	return 1.0 - 0.7 * smoothstep( edge, edge + 0.16, n );
}
`;
const DIRECTIONAL_INFO = "getDirectionalLightInfo( directionalLight, directLight );";

// what each weather does to surfaces and the air around the camera (the sky and light are in
// atmosphere.js)
const PRESETS = {
  dry: {},
  rain: { wet: 1, particles: "rain" },
  fog: { wet: 0.4 },
  snow: { snow: 1, particles: "snow" },
};
// how much snow each kind of surface keeps (plowed and driven roads keep the least)
const SNOW_COVER = {
  grass: 0.95,
  roof: 0.92,
  concrete: 0.8,
  curb: 0.7,
  leaf: 0.55,
  asphalt: 0.42,
  paint: 0.35,
  car: 0.8,
};
const WET = {
  asphalt: { color: 0.62, roughness: 0.28, env: 1.6 },
  concrete: { color: 0.78, roughness: 0.55, env: 1.0 },
  curb: { color: 0.8, roughness: 0.6, env: 1.0 },
  paint: { color: 0.85, roughness: 0.35, env: 1.3 },
  // rain also darkens and glosses roofs, lawns and foliage
  roof: { color: 0.74, roughness: 0.42, env: 1.3 },
  grass: { color: 0.8, roughness: 0.7, env: 1.0 },
  leaf: { color: 0.84, roughness: 0.55, env: 1.0 },
  bark: { color: 0.62, roughness: 0.6, env: 1.0 }, // rain soaks trunks dark
};
// Precipitation per render quality (Low draws half the drops and flakes).
export const PARTICLES = {
  low: { rain: 2500, snow: 3000, splash: 600 },
  high: { rain: 5000, snow: 6000, splash: 1200 },
  ultra: { rain: 7000, snow: 8000, splash: 1800 },
};
// Surfaces that move with a vehicle keep uniform snow; fixed ones take drifts from world-space noise.
const MOVING = new Set(["car"]);
// Surfaces that take the morning dew.
const DEWY = new Set(["grass"]);

const snowUniforms = new WeakMap();

// Make a material able to show snow on its upward faces; the amount is a uniform set later. Snow
// on fixed surfaces lies in drifts and bare patches (world-space noise), thinnest where the cover
// is lightest (plowed roads), rather than as an even whitewash. The same materials are lit at night
// by the nearest street lamps and headlights (night-lights.js), in place of real point lights.
export function snowable(material, surface) {
  material.userData.surface = surface;
  if (snowUniforms.has(material)) return material;
  const uniform = { value: 0 };
  snowUniforms.set(material, uniform);
  material.userData.snow = uniform;
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.uSnow = uniform;
    Object.assign(shader.uniforms, nightLights);
    shader.uniforms.skyCloudCover = lighting.clouds;
    shader.uniforms.skyCloudTime = lighting.time;
    shader.uniforms.uDew = lighting.dew;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vUp;")
      .replace(
        "#include <defaultnormal_vertex>",
        `#include <defaultnormal_vertex>
        vUp = normalize(transpose(mat3(viewMatrix)) * transformedNormal).y;`,
      );
    const drifts = MOVING.has(surface)
      ? "float snowCover = uSnow;"
      : `float snowCover = 0.0;
        if (uSnow > 0.0) {
          vec2 snowAt = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xz;
          float snowN = 0.65 * snowNoise(snowAt * 0.23) + 0.35 * snowNoise(snowAt * 1.3 + 17.0);
          snowCover = clamp(uSnow + (snowN - 0.5) * 1.3 * (1.0 - 0.6 * uSnow), 0.0, 1.0) * smoothstep(0.0, 0.08, uSnow);
          // (a surface may say where traffic wears the snow away or where it banks up)
          #ifdef SNOW_TRACK
          snowCover = clamp(snowCover * SNOW_TRACK, 0.0, 1.0);
          #endif
        }`;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vUp;
        uniform float uSnow;
        uniform float uDew;
        float snowHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float snowNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), f.x), mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        ${NIGHT_LIGHT_PARS}
        ${CLOUD_SHADOW}`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        ${drifts}
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.95, 0.98), snowCover * smoothstep(0.35, 0.85, vUp));`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        DEWY.has(surface)
          ? `#include <roughnessmap_fragment>
        // morning dew beads the grass: a darker, glossier lawn that glitters toward the low sun
        float dewOn = uDew * smoothstep(0.35, 0.85, vUp) * (1.0 - snowCover);
        roughnessFactor = mix(roughnessFactor, 0.32, dewOn * 0.8);
        diffuseColor.rgb *= 1.0 - 0.1 * dewOn;`
          : "#include <roughnessmap_fragment>",
      )
      .replace(
        "#include <lights_fragment_begin>",
        `${withoutPointLights(THREE.ShaderChunk.lights_fragment_begin).replace(
          DIRECTIONAL_INFO,
          `${DIRECTIONAL_INFO}
          #if UNROLLED_LOOP_INDEX == 0
          directLight.color *= cloudShadeAt( geometryPosition, directLight.direction );
          #endif`,
        )}\n${NIGHT_LIGHT_FRAGMENT}`,
      );
  };
  material.customProgramCacheKey = () =>
    `snow-night-${surface === "car" ? "car" : "fixed"}${DEWY.has(surface) ? "-dew" : ""}-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

export class WeatherView {
  constructor(view) {
    this.view = view;
    this.name = "dry";
    this.rain = null;
    this.snow = null;
    this.spray = null;
    this.splash = null;
    this.kind = null;
    this.quality = null;
    this.atmosphere = null;
  }

  apply(name) {
    this.name = Object.hasOwn(PRESETS, name) ? name : "dry";
    const P = PRESETS[this.name];
    const v = this.view;
    const updated = new Set();
    v.scene.traverse((o) => {
      const mats = !o.material ? [] : Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        const surface = m?.userData.surface;
        if (!surface || !m.color || updated.has(m)) continue;
        updated.add(m);
        if (!m.userData.base)
          m.userData.base = { color: m.color.clone(), roughness: m.roughness, env: m.envMapIntensity };
        const base = m.userData.base,
          wet = Object.hasOwn(WET, surface) ? (P.wet ?? 0) : 0,
          w = WET[surface];
        m.color.copy(base.color).multiplyScalar(wet ? 1 - (1 - w.color) * wet : 1);
        if (base.roughness !== undefined)
          m.roughness = wet ? base.roughness + (w.roughness - base.roughness) * wet : base.roughness;
        if (base.env !== undefined) m.envMapIntensity = wet ? base.env + (w.env - base.env) * wet : base.env;
        if (m.userData.snow)
          m.userData.snow.value = Object.hasOwn(SNOW_COVER, surface) ? (P.snow ?? 0) * SNOW_COVER[surface] : 0;
      }
    });
    this.setParticles(P.particles || null);
  }

  setParticles(kind) {
    const quality = Object.hasOwn(PARTICLES, this.view.quality) ? this.view.quality : "high";
    if (((kind === "rain" && this.rain) || (kind === "snow" && this.snow)) && this.quality === quality) return;
    this.quality = quality;
    for (const k of ["rain", "snow", "spray", "splash"]) {
      if (this[k]) {
        const { mesh } = this[k];
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
        this[k] = null;
      }
    }
    if (kind === "rain") {
      this.rain = makeRain(PARTICLES[quality].rain);
      this.splash = makeSplashes(PARTICLES[quality].splash);
      updatePrecipitation(this.splash, 0, this.view.camera);
      this.view.scene.add(this.splash.mesh);
      this.spray = new TireSpray();
      this.view.scene.add(this.spray.mesh);
    }
    if (kind === "snow") this.snow = makeSnow(PARTICLES[quality].snow);
    const effect = this.rain ?? this.snow;
    if (effect) {
      updatePrecipitation(effect, 0, this.view.camera);
      this.view.scene.add(effect.mesh);
    }
    this.kind = kind;
    this.tint();
  }

  // Drops, flakes and spray take the light of the sky they fall through: dim at night (except
  // where a lamp or headlight catches them) and cooler under a grey sky.
  tint() {
    const a = this.view.atmosphere;
    if (!a) return;
    for (const effect of [this.rain, this.snow, this.spray, this.splash]) if (effect) tintPrecipitation(effect, a);
  }

  update(dt) {
    // a quality change while it rains or snows redraws the particles at the new count
    if (this.kind && this.view.quality && this.view.quality !== this.quality) this.setParticles(this.kind);
    if (this.view.atmosphere !== this.atmosphere) {
      this.atmosphere = this.view.atmosphere;
      this.tint();
    }
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    const effect = this.rain ?? this.snow;
    if (effect) updatePrecipitation(effect, step, this.view.camera);
    if (this.splash) updatePrecipitation(this.splash, step, this.view.camera);
  }
}
