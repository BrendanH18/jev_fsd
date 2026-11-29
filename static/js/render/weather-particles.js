import * as THREE from "three";
import { rng } from "../common.js";
import { flakeTexture } from "./textures.js";
import { NIGHT_LIGHT_PARS, nightLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

// How much a lamp or headlight brightens a drop or flake it shines through (night-lights.js).
export const AIR_LIGHT = 0.12;

// A camera-sized volume with world-anchored motion. Only its origin and clock change each frame.
const weatherVolume = `
  uniform vec3 weatherCamera;
  uniform float weatherTime;
  // The wind gusts slowly: drops slant further and flakes drift faster for a few seconds at a time.
  // weatherWind is the wind speed (m/s, toward +x) and weatherDrift its integral over time.
  float weatherWind(float base, float gust) { return base + gust * 0.6 * sin(weatherTime * 0.23); }
  float weatherDrift(float base, float gust) { return base * weatherTime - gust * 0.6 * cos(weatherTime * 0.23) / 0.23; }
  vec3 weatherPosition(vec3 p) {
    vec2 xz = mod(p.xz - weatherCamera.xz, 70.0) - 35.0;
    float y = mod(p.y, 32.0) - min(weatherCamera.y, 16.0);
    return vec3(xz.x, y, xz.y);
  }
`;

const weatherUniforms = () => ({
  weatherCamera: { value: new THREE.Vector3() },
  weatherTime: { value: 0 },
});

// Camera-facing quads with a single draw and the same fog and depth testing as the world.
export function particleQuads(count, uniforms, vertex, fragment, name) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.attributes.position);
  geometry.setAttribute("uv", quad.attributes.uv);
  geometry.instanceCount = count;
  const material = new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...nightLights, ...uniforms },
    transparent: true,
    depthWrite: false,
    fog: true,
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 vParticleUV;
      varying float vOpacity;
      varying vec3 vAirLight;
      ${NIGHT_LIGHT_PARS}
      ${vertex}
    `,
    fragmentShader: `
      #include <fog_pars_fragment>
      varying vec2 vParticleUV;
      varying float vOpacity;
      varying vec3 vAirLight;
      uniform vec3 particleColor;
      void main() {
        ${fragment}
        gl_FragColor = vec4(particleColor + vAirLight, alpha * vOpacity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.frustumCulled = false;
  if (material.uniforms.particleColor) mesh.userData.baseColor = material.uniforms.particleColor.value.clone();
  return mesh;
}

// The lamp and headlight glow on a particle at world position p (a vertex-shader expression).
export const airLightAt = (p) => `min(nightAirLight(${p}, cameraPosition) * ${AIR_LIGHT}, vec3(1.5))`;

// Precipitation in the light of the sky it falls through: dim at night and greyer under cloud.
export function tintPrecipitation({ mesh }, a) {
  const base = mesh?.userData.baseColor;
  if (!base || !a?.fogColor) return;
  const day = Number.isFinite(a.day) ? Math.max(0, Math.min(1, a.day)) : 1;
  const color = mesh.material.uniforms?.particleColor?.value ?? mesh.material.color;
  color
    .copy(base)
    .multiplyScalar(0.12 + 0.88 * day)
    .lerp(a.fogColor, 0.2);
  // rain glints toward the sun (or moon) in proportion to its light
  const glint = mesh.material.uniforms?.particleSun?.value;
  if (glint && a.key?.color) glint.copy(a.key.color).multiplyScalar(0.06 * (a.key.intensity ?? 0));
}

export function makeRain(count = 5000) {
  const uniforms = weatherUniforms();
  const mesh = particleQuads(
    count,
    {
      ...uniforms,
      particleColor: { value: new THREE.Color(0xb8c2cc) },
      particleSun: { value: new THREE.Color() },
      sunDirection: lighting.sunDir,
    },
    `
      ${weatherVolume}
      uniform vec3 particleSun, sunDirection;
      attribute vec3 dropSeed;
      void main() {
        vec3 p = dropSeed * vec3(70.0, 32.0, 70.0) + vec3(weatherDrift(1.2, 1.6), -9.5 * weatherTime, 0.0);
        vec3 drop = weatherPosition(p);
        vec4 mvPosition = modelViewMatrix * vec4(drop, 1.0);
        vec3 dropWorld = (modelMatrix * vec4(drop, 1.0)).xyz;
        vAirLight = ${airLightAt("dropWorld")};
        // drops between the eye and a low sun glitter
        vAirLight += particleSun * pow(max(dot(normalize(dropWorld - cameraPosition), sunDirection), 0.0), 16.0);
        // Project the fall direction at the drop and keep the quad at a single depth.
        // The same winding then faces the camera in steep and overhead views.
        vec3 tail = mat3(viewMatrix) * vec3(-weatherWind(1.2, 1.6), 9.5, 0.0) * mix(0.038, 0.066, dropSeed.z);
        vec2 streak = tail.xy - mvPosition.xy * tail.z / min(mvPosition.z, -0.3);
        vec2 across = vec2(streak.y, -streak.x) / max(length(streak), 0.001);
        mvPosition.xy += streak * uv.y + across * position.x * 0.065;
        vParticleUV = uv;
        vOpacity = 0.52 * smoothstep(0.5, 2.8, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    `
      float sides = smoothstep(0.0, 0.42, min(vParticleUV.x, 1.0 - vParticleUV.x));
      float alpha = sides * smoothstep(0.0, 0.18, vParticleUV.y) * (1.0 - vParticleUV.y);
    `,
    "rain",
  );
  const seeds = new Float32Array(count * 3);
  const random = rng(32051);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  mesh.geometry.setAttribute("dropSeed", new THREE.InstancedBufferAttribute(seeds, 3));
  return { mesh, uniforms };
}

// Raindrops splashing on the ground around the camera: small crowns that flick up and fade in a
// third of a second, each at a fresh place every time round, thinning out with distance.
export const SPLASH_S = 0.35;
export function makeSplashes(count = 1200) {
  const uniforms = weatherUniforms();
  const mesh = particleQuads(
    count,
    { ...uniforms, particleColor: { value: new THREE.Color(0xc8d0d8) } },
    `
      ${weatherVolume}
      attribute vec3 splashSeed;
      void main() {
        float cycle = weatherTime / ${SPLASH_S} + splashSeed.z;
        float life = fract(cycle);
        float turn = floor(cycle);
        vec2 jitter = fract(sin(vec2(turn * 12.9898 + splashSeed.x * 78.233, turn * 39.346 + splashSeed.y * 11.135)) * 43758.5453);
        vec2 local = mod((splashSeed.xy + jitter) * 50.0 - weatherCamera.xz, 50.0) - 25.0;
        vec3 splash = vec3(local.x, 0.03 - weatherCamera.y + life * 0.1, local.y);
        vec4 mvPosition = modelViewMatrix * vec4(splash, 1.0);
        mvPosition.xy += position.xy * mix(0.04, 0.16, life);
        vAirLight = ${airLightAt("(modelMatrix * vec4(splash, 1.0)).xyz")};
        vParticleUV = uv;
        vOpacity = 0.45 * (1.0 - life) * smoothstep(0.5, 3.0, -mvPosition.z) * (1.0 - smoothstep(12.0, 25.0, length(local)));
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    `
      float r = length(2.0 * vParticleUV - 1.0);
      float alpha = (1.0 - smoothstep(0.7, 1.0, r)) * smoothstep(0.15, 0.55, r);
    `,
    "rain-splashes",
  );
  const seeds = new Float32Array(count * 3);
  const random = rng(70913);
  for (let i = 0; i < seeds.length; i++) seeds[i] = random();
  mesh.geometry.setAttribute("splashSeed", new THREE.InstancedBufferAttribute(seeds, 3));
  return { mesh, uniforms };
}

export function makeSnow(count = 6000) {
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const random = rng(91041);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = random();
    positions[i * 3 + 1] = random();
    positions[i * 3 + 2] = random();
    phases[i] = random();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("flakePhase", new THREE.BufferAttribute(phases, 1));
  const uniforms = weatherUniforms();
  const flake = 0.12;
  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size: flake,
    map: flakeTexture(),
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, nightLights, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>\n${weatherVolume}\n${NIGHT_LIGHT_PARS}\nattribute float flakePhase;\nvarying vec3 vAirLight;`,
      )
      .replace(
        "#include <begin_vertex>",
        `
        float sway = sin(weatherTime * 0.8 + flakePhase * 6.28) * 0.6;
        vec3 p = position * vec3(70.0, 32.0, 70.0)
          + vec3(sway + weatherDrift(0.4, 0.5), -weatherTime * (0.9 + flakePhase * 0.5), 0.0);
        vec3 transformed = weatherPosition(p);
        vAirLight = ${airLightAt("(modelMatrix * vec4(transformed, 1.0)).xyz")};
        `,
      )
      .replace(
        "#include <fog_vertex>",
        // Three's scale uses CSS height; size / flake gives the pixel ratio.
        `#include <fog_vertex>\n gl_PointSize = min(gl_PointSize, scale * 0.03 * size / ${flake});`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vAirLight;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb += vAirLight;");
  };
  material.customProgramCacheKey = () => "weather-snow-lit";
  const mesh = new THREE.Points(geometry, material);
  mesh.userData.baseColor = material.color.clone();
  mesh.name = "snow";
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export function updatePrecipitation({ mesh, uniforms }, dt, camera) {
  camera.getWorldPosition(mesh.position);
  uniforms.weatherCamera.value.copy(mesh.position);
  uniforms.weatherTime.value += dt;
}
