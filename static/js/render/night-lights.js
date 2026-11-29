// Analytic night lighting. The street lamps nearest the camera and the headlights of nearby road
// vehicles are evaluated per pixel, with the material's own BRDF, in every weather surface (road,
// sidewalk, curb, paint, grass, roofs, leaves and car paint: weather.js `snowable`). They replace
// the flat additive decals that used to wash out wet asphalt and lane markings, and they give rain
// and snow a glow where they cross a beam (weather-particles.js). citylights.js chooses the lamps
// and fades them in and out; HeadlightBeams below collects the headlights each frame.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { lighting } from "./atmosphere.js";

export const LAMP_SLOTS = 20;
export const BEAM_SLOTS = 8;
export const LAMP_COLOR = 0xffe4bf; // 4000 K LED, a touch warm
// Low and high beam: intensity at full darkness and reach (m). A beam meets the road at a grazing
// angle, so the road (any upward-facing surface) takes at least GRAZE of the light it would take
// head-on, as the driver sees a lit road ahead rather than a faint wash.
export const BEAM = { low: { intensity: 300, range: 70 }, high: { intensity: 700, range: 125 } };
export const GRAZE = 0.5;
// Rain, snow and spray in a beam glow less than they would at the road's floor.
const BEAM_AIR = 0.25;
const BEAM_SEEN_M = 90; // headlights further than this from the camera light nothing near it
const BEAM_FADE_M = 20;

// The headlights' light on the road is evaluated here; cars.js then draws no flat light decal.
export const analyticHeadlights = { enabled: true };

export const nightLights = {
  nightLampCount: { value: 0 },
  // world x, height, world z (Three axes), intensity (already faded)
  nightLamps: { value: new Float32Array(LAMP_SLOTS * 4) },
  // street-ward throw direction x, z; reach (m); warmth (-1 to 1)
  nightLampAims: { value: new Float32Array(LAMP_SLOTS * 4) },
  nightLampColor: { value: new THREE.Color(LAMP_COLOR) },
  nightEgoBeam: { value: -1 },
  nightBeamCount: { value: 0 },
  // lamp position x, height, z; intensity
  nightBeams: { value: new Float32Array(BEAM_SLOTS * 4) },
  // heading x, z; reach (m); 1 for high beam
  nightBeamAims: { value: new Float32Array(BEAM_SLOTS * 4) },
  nightBeamColor: { value: new THREE.Color(0xfff1dc) },
};

// Uniform declarations and the light shapes, for a fragment or vertex shader.
export const NIGHT_LIGHT_PARS = `
uniform int nightLampCount;
uniform vec4 nightLamps[ ${LAMP_SLOTS} ];
uniform vec4 nightLampAims[ ${LAMP_SLOTS} ];
uniform vec3 nightLampColor;
uniform int nightBeamCount;
uniform vec4 nightBeams[ ${BEAM_SLOTS} ];
uniform vec4 nightBeamAims[ ${BEAM_SLOTS} ];
uniform vec3 nightBeamColor;
// A lamp's colour temperature, from the warmth in its aim's w (-1 cool to 1 warm).
vec3 nightWarmth( float w ) { return vec3( 1.0 + 0.05 * w, 1.0, 1.0 - 0.08 * w ); }
// Three's own windowed inverse-square falloff, so a lamp lit this way matches a real light.
float nightFalloff( float d, float reach, float decay ) {
	float x = d / reach;
	float w = clamp( 1.0 - x * x * x * x, 0.0, 1.0 );
	return w * w / max( pow( d, decay ), 0.01 );
}
// A cobra or LED head throws its light down and out over the street, little behind or sideways.
float nightLampShape( vec3 toward, vec2 aim ) {
	float flatLen = length( toward.xz );
	float outward = flatLen > 1e-3 ? dot( toward.xz, aim ) / flatLen : 0.0;
	return smoothstep( -0.1, 0.5, - toward.y ) * ( 0.72 + 0.28 * outward );
}
// A dipped beam spreads wide and stays below the horizon; a high beam reaches up and further.
float nightBeamShape( vec3 toward, vec4 aim ) {
	float flatLen = length( toward.xz );
	float along = flatLen > 1e-3 ? dot( toward.xz, aim.xy ) / flatLen : 0.0;
	float spread = smoothstep( mix( 0.8, 0.86, aim.w ), mix( 0.97, 0.985, aim.w ), along );
	float cut = 1.0 - smoothstep( mix( -0.03, 0.0, aim.w ), mix( 0.035, 0.2, aim.w ), toward.y );
	return spread * cut;
}
// The light reaching a point in the air from every lamp and beam (for rain, snow and spray).
vec3 nightAirLight( vec3 p, vec3 eye ) {
	vec3 sum = vec3( 0.0 );
	vec3 view = normalize( p - eye );
	for ( int i = 0; i < ${LAMP_SLOTS}; i ++ ) {
		if ( i >= nightLampCount ) break;
		vec4 lamp = nightLamps[ i ];
		vec3 L = p - lamp.xyz;
		float d = length( L );
		float reach = nightLampAims[ i ].z * 1.2;
		if ( d >= reach ) continue;
		vec3 toward = L / max( d, 1e-3 );
		// drops between the eye and a lamp glitter most (forward scattering)
		float forward = 0.35 + 1.6 * pow( max( dot( view, - toward ), 0.0 ), 6.0 );
		sum += nightLampColor * nightWarmth( nightLampAims[ i ].w ) * lamp.w * nightFalloff( d, reach, 1.6 ) * nightLampShape( toward, nightLampAims[ i ].xy ) * forward;
	}
	for ( int i = 0; i < ${BEAM_SLOTS}; i ++ ) {
		if ( i >= nightBeamCount ) break;
		vec4 beam = nightBeams[ i ];
		vec4 aim = nightBeamAims[ i ];
		vec3 L = p - beam.xyz;
		float d = length( L );
		if ( d >= aim.z ) continue;
		vec3 toward = L / max( d, 1e-3 );
		float forward = 0.35 + 1.6 * pow( max( dot( view, - toward ), 0.0 ), 6.0 );
		sum += nightBeamColor * ( ${BEAM_AIR} * beam.w * nightFalloff( d, aim.z, 1.4 ) * nightBeamShape( toward, aim ) * forward );
	}
	return sum;
}
`;

// Added to a lit material after <lights_fragment_begin>: each lamp and beam becomes a direct light
// for the material's own BRDF (diffuse, and highlights on wet asphalt).
export const NIGHT_LIGHT_FRAGMENT = `
#if defined( RE_Direct )
	if ( nightLampCount > 0 || nightBeamCount > 0 ) {
		vec3 nightWorld = ( ( vec4( geometryPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
		mat3 nightView = mat3( viewMatrix );
		float nightUp = smoothstep( 0.7, 0.95, ( vec4( geometryNormal, 0.0 ) * viewMatrix ).y );
		for ( int i = 0; i < ${LAMP_SLOTS}; i ++ ) {
			if ( i >= nightLampCount ) break;
			vec4 lamp = nightLamps[ i ];
			vec4 aim = nightLampAims[ i ];
			vec3 L = lamp.xyz - nightWorld;
			float d2 = dot( L, L );
			if ( d2 >= aim.z * aim.z ) continue;
			float d = sqrt( d2 );
			vec3 toLamp = L / max( d, 1e-3 );
			directLight.direction = nightView * toLamp;
			directLight.color = nightLampColor * nightWarmth( aim.w ) * ( lamp.w * nightFalloff( d, aim.z, 1.8 ) * nightLampShape( - toLamp, aim.xy ) );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
		for ( int i = 0; i < ${BEAM_SLOTS}; i ++ ) {
			if ( i >= nightBeamCount ) break;
			#ifdef FACADE_SPOTLIGHTS
				if ( i == nightEgoBeam ) continue;
			#endif
			vec4 beam = nightBeams[ i ];
			vec4 aim = nightBeamAims[ i ];
			vec3 L = beam.xyz - nightWorld;
			float d2 = dot( L, L );
			if ( d2 >= aim.z * aim.z ) continue;
			float d = sqrt( d2 );
			vec3 toLamp = L / max( d, 1e-3 );
			directLight.direction = nightView * toLamp;
			float graze = max( dot( geometryNormal, directLight.direction ), 1e-3 );
			float lift = mix( 1.0, max( graze, ${GRAZE} ) / graze, nightUp );
			directLight.color = nightBeamColor * ( beam.w * lift * nightFalloff( d, aim.z, 1.6 ) * nightBeamShape( - toLamp, aim ) );
			directLight.visible = true;
			RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		}
	}
#endif
`;

// Three's lights_fragment_begin with its point-light loop switched off: in materials lit by the
// lamps analytically, the few real point lights at the nearest lamps would light them twice.
export function withoutPointLights(chunk) {
  const guard = "#if ( NUM_POINT_LIGHTS > 0 ) && defined( RE_Direct )";
  return chunk.includes(guard) ? chunk.replace(guard, `${guard} && 0`) : chunk;
}

// Fill the beam slots from the headlights of nearby road vehicles, nearest the camera first (the
// driven car's own real spot lights still light walls and people). Call begin, add for each
// vehicle (the driven car too), then end.
export class HeadlightBeams {
  constructor(uniforms = nightLights) {
    this.uniforms = uniforms;
    this.egoBeam = uniforms.nightEgoBeam ?? { value: -1 };
    this.count = 0;
    this.on = 0;
    this.camera = new THREE.Vector3();
    this.distances = new Float32Array(BEAM_SLOTS);
  }

  begin(camera, lightsOn) {
    this.on = Number.isFinite(lightsOn) ? Math.max(0, Math.min(1, lightsOn)) : 0;
    this.count = 0;
    this.egoBeam.value = -1;
    camera?.getWorldPosition(this.camera);
  }

  add = (pose, ego = false) => {
    if (this.on <= 0.02 || !pose || !Number.isFinite(pose.x) || !Number.isFinite(pose.y)) return;
    const psi = Number.isFinite(pose.psi) ? pose.psi : 0;
    const length = pose.spec?.length > 0 ? pose.spec.length : 4.5;
    // the lamps sit at the front of the car, a little above the bumper
    const nose = length - (pose.spec?.rearOverhang ?? 0.9);
    const x = pose.x + Math.cos(psi) * nose,
      z = -(pose.y + Math.sin(psi) * nose);
    const distance = Math.hypot(x - this.camera.x, z - this.camera.z);
    if (distance >= BEAM_SEEN_M) return;
    let slot = this.count;
    if (slot === BEAM_SLOTS) {
      slot = 0;
      for (let j = 1; j < BEAM_SLOTS; j++) if (this.distances[j] > this.distances[slot]) slot = j;
      if (distance >= this.distances[slot]) return;
    } else this.count++;
    if (ego) this.egoBeam.value = slot;
    else if (slot === this.egoBeam.value) this.egoBeam.value = -1;
    this.distances[slot] = distance;
    const beam = pose.highBeam ? BEAM.high : BEAM.low;
    const fade = Math.min(1, (BEAM_SEEN_M - distance) / BEAM_FADE_M);
    const p = this.uniforms.nightBeams.value,
      a = this.uniforms.nightBeamAims.value,
      i = slot * 4;
    p[i] = x;
    p[i + 1] = 0.72;
    p[i + 2] = z;
    p[i + 3] = beam.intensity * this.on * fade;
    a[i] = Math.cos(psi);
    a[i + 1] = -Math.sin(psi);
    a[i + 2] = beam.range;
    a[i + 3] = pose.highBeam ? 1 : 0;
  };

  end() {
    this.uniforms.nightBeamCount.value = this.count;
  }
}

// The driven car's headlight beams seen in the air: two open cones from its lamp lenses, drawn
// additively and faded toward their silhouettes, their far ends and the ground, so they read as
// light in mist, rain or snow at night and vanish in clear air. One draw.
export const CONE = { length: 24, radius: 4.2, tilt: -0.045 };
export function beamCones(lamp) {
  const cones = [-lamp.z, lamp.z].map((z) =>
    new THREE.ConeGeometry(CONE.radius, CONE.length, 20, 6, true)
      .translate(0, -CONE.length / 2, 0)
      .rotateZ(Math.PI / 2 + CONE.tilt)
      .translate(lamp.x, lamp.y, z),
  );
  const geometry = mergeGeometries(cones, false);
  for (const cone of cones) cone.dispose();
  const material = new THREE.ShaderMaterial({
    uniforms: { beamStrength: { value: 0 }, beamColor: nightLights.nightBeamColor },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: `
      varying float vAlong;
      varying float vFacing;
      varying float vHeight;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vec3 n = normalize(normalMatrix * normal);
        vFacing = abs(dot(n, normalize(-mv.xyz)));
        vAlong = 1.0 - uv.y;
        vHeight = (modelMatrix * vec4(position, 1.0)).y;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float beamStrength;
      uniform vec3 beamColor;
      varying float vAlong;
      varying float vFacing;
      varying float vHeight;
      void main() {
        float body = pow(vFacing, 1.6) * smoothstep(0.0, 0.06, vAlong) * pow(1.0 - vAlong, 2.0);
        float glow = body * smoothstep(0.0, 0.5, vHeight) * beamStrength;
        gl_FragColor = vec4(beamColor * glow, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "headlight-beams";
  mesh.renderOrder = 6;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.visible = false;
  return mesh;
}

// Show the driven car's beams as bright as the air shows them (lighting.mist), at night or with
// the lights on in poor weather; high beams reach further and shine brighter.
export function syncBeamCones(mesh, lightsOn, highBeam = false) {
  const u = mesh?.userData;
  if (!u?.body || !u.headlampPosition) return null;
  if (!u.beamCones) {
    u.beamCones = beamCones(u.headlampPosition);
    u.body.add(u.beamCones);
  }
  const on = Number.isFinite(lightsOn) ? Math.max(0, Math.min(1, lightsOn)) : 0;
  const strength = on * lighting.mist.value * (0.15 + 0.85 * lighting.night.value) * (highBeam ? 0.16 : 0.1);
  const cones = u.beamCones;
  cones.visible = strength > 0.002;
  cones.material.uniforms.beamStrength.value = strength;
  // a high beam reaches further and climbs a little higher
  const lamp = u.headlampPosition;
  cones.scale.set(highBeam ? 1.7 : 1, highBeam ? 1.15 : 1, 1);
  cones.position.set(lamp.x * (1 - cones.scale.x), lamp.y * (1 - cones.scale.y), 0);
  return cones;
}
