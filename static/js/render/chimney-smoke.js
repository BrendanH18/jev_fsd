// Smoke from the chimneys of houses with a fire lit, on snowy days. Each plume is a few soft puffs that the
// vertex shader lifts, widens and carries off on the wind from the shared clock (atmosphere.js
// lighting.time): one draw for a whole map, and none in any other weather.

import * as THREE from "three";
import { lighting } from "./atmosphere.js";
import { hash01 } from "./geo.js";

export const FIRES_SHARE = 0.35; // of the houses with a chimney
export const PUFFS = 12;
const SMOKE = new THREE.Color(0.3, 0.33, 0.38);
const RISE_M = 7,
  LIFE_S = 9;

// `chimneys`: the top of each flue as [x, y, z] (buildBuildings: userData.chimneys).
export function buildChimneySmoke(chimneys) {
  const lit = (chimneys ?? []).filter(
    ([x, y]) => hash01(`${Math.round(x * 10)},${Math.round(y * 10)}`, 1) < FIRES_SHARE,
  );
  const group = new THREE.Group();
  group.name = "Chimney smoke";
  group.userData.counts = { plumes: lit.length };
  group.visible = false; // until it snows (tintChimneySmoke)
  if (!lit.length) return group;
  const n = lit.length * PUFFS;
  const flue = new Float32Array(n * 12),
    puff = new Float32Array(n * 16),
    index = new Uint32Array(n * 6);
  let k = 0;
  for (const [x, y, z] of lit) {
    const phase = hash01(`${Math.round(x)},${Math.round(y)}`, 2);
    for (let i = 0; i < PUFFS; i++, k++) {
      for (let c = 0; c < 4; c++) {
        flue.set([x, z, -y], (k * 4 + c) * 3);
        // corner, and how far through its life the puff is at time 0
        puff.set([c === 1 || c === 2 ? 1 : -1, c >= 2 ? 1 : -1, (i / PUFFS + phase) % 1, phase], (k * 4 + c) * 4);
      }
      index.set(
        [0, 1, 2, 0, 2, 3].map((v) => v + k * 4),
        k * 6,
      );
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(flue, 3));
  geometry.setAttribute("aPuff", new THREE.BufferAttribute(puff, 4));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += RISE_M * 2;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { tone: { value: new THREE.Color(0xd5dade) } }]),
    vertexShader: `
      attribute vec4 aPuff;
      uniform float smokeTime;
      varying vec2 vPuff;
      varying float vLife;
      #include <fog_pars_vertex>
      void main() {
        vLife = fract( aPuff.z + smokeTime / ${LIFE_S.toFixed(1)} );
        vPuff = aPuff.xy;
        vec3 at = position;
        // it climbs quickly while hot and then leans over with the wind
        at.y += ${RISE_M.toFixed(1)} * vLife * ( 1.5 - 0.5 * vLife );
        at.x += 5.0 * vLife * vLife + 0.4 * sin( smokeTime * 0.8 + aPuff.w * 40.0 + vLife * 6.0 ) * vLife;
        vec4 mvPosition = viewMatrix * vec4( at, 1.0 );
        mvPosition.xy += aPuff.xy * mix( 0.3, 1.6, vLife );
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform vec3 tone;
      varying vec2 vPuff;
      varying float vLife;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        float soft = 1.0 - smoothstep( 0.3, 1.0, length( vPuff ) );
        float a = 0.85 * soft * smoothstep( 0.0, 0.06, vLife ) * ( 1.0 - vLife );
        if ( a < 0.004 ) discard;
        gl_FragColor = vec4( tone, a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  material.uniforms.smokeTime = lighting.time;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Chimney smoke";
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
  return group;
}

// Fires are lit while it snows; the smoke is a blue grey, darker than the snowy sky behind it.
export function tintChimneySmoke(group, atmosphere) {
  group.visible = atmosphere?.weather === "snow" && group.children.length > 0;
  const tone = group.children[0]?.material.uniforms.tone.value;
  if (group.visible && tone) tone.copy(atmosphere.fogColor).multiply(SMOKE);
}
