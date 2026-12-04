// Buildings from OSM footprints. Houses (most of Kitsilano) get walls with windows and a gabled or
// hipped roof when the footprint is roughly rectangular; larger or taller buildings get flat roofs
// and an apartment/storefront facade. Each building picks one of three facade styles for its kind
// (textures.js): houses in lap siding, cedar shakes or stucco; blocks in render, brick or a glass
// curtain wall. Houses facing a street get the details that make a Kitsilano block: a front porch
// with steps and posts, a brick chimney, a clipped hedge along the front yard, and under the eaves
// a soffit, a gutter and a downspout. Flat roofs sit inside a parapet and carry a stair penthouse,
// air handlers and vent stacks; blocks get a cornice, and shop fronts on a street get awnings.
// Geometry is merged per ~180 m chunk so the camera and the shadow pass can skip what they cannot
// see; the styles share one atlas, so they add no draws.

import * as THREE from "three";
import { snowable } from "./weather.js";
import { GeoBuilder, hash01, planarUV } from "./geo.js";
import {
  DETAIL_TILE,
  FACADE_STYLES,
  FACADE_TILE,
  facadeTextures,
  flatRoofSurface,
  flatRoofTexture,
  shingleSurface,
  shingleTexture,
  grassTexture,
  solarTexture,
} from "./textures.js";
import { buildingShapes, minRect } from "../map/building-scenery.js";
import { NIGHT_LIGHT_FRAGMENT, NIGHT_LIGHT_PARS, nightLights, withoutPointLights } from "./night-lights.js";
import { lighting } from "./atmosphere.js";

const CHUNK = 180;
const SHINGLE_TILE = 4;
const FLAT_TILE = 9;
const EAVE = 0.4;
const PARAPET = 0.55; // how far a flat roof sits below the top of its walls
const PARAPET_WIDTH = 0.25;

const HOUSE_COLORS = [
  0xf2eee6, 0xe9dfc8, 0xd8d3c6, 0xb6c3ae, 0x9fb1c2, 0x707d88, 0x414c58, 0xc9b99c, 0xeadba4, 0x8f604b, 0xf5f3ec,
  0x5f705d, 0xc6cfd4, 0xa77b5c,
];
const BLOCK_COLORS = [0xdad2c4, 0xc9b9a0, 0xaba59c, 0x9d6c56, 0xe4dfd5, 0x8f9296, 0xb98b6b, 0xcfc8bb];
// stained cedar, weathered grey shakes, and the clay-to-chocolate range of brick
const CEDAR_COLORS = [0x9a6b47, 0x7d5a40, 0xa98a6c, 0x8c8a84, 0x6f6a62, 0xb08b62];
const BRICK_COLORS = [0xa4553f, 0x8e4a3a, 0xb26a4e, 0x7a4636, 0x9c6a52, 0xb98a6a];
const CURTAIN_COLORS = [0x5d7480, 0x4f6670, 0x6e8792, 0x55636c, 0x708a8a];
const ROOF_COLORS = [0x6d7075, 0x585b60, 0x80695a, 0x777b80, 0x5d6e67, 0x8c7765, 0x4c4e53, 0x9a6452];
const FLAT_COLORS = [0x9c9c98, 0x8b8d8f, 0xa9a59c, 0x7a7d80];
const AWNING_COLORS = [0x7a1f24, 0x1f4a3a, 0x1d2f4f, 0x2b2b2b, 0x8a6a3a, 0x4a2a4a, 0x9c3b22];
const METAL = new THREE.Color(0x9ea3a7),
  DARK_METAL = new THREE.Color(0x4d5257);

const color = (list, key, salt, jitter = 0.08) => {
  const c = new THREE.Color(list[Math.floor(hash01(key, salt) * list.length)]);
  return c.multiplyScalar(1 - jitter + 2 * jitter * hash01(key, salt + 1));
};

// Which facade style a building wears: mostly the plain one of its kind, with taller blocks more
// often glazed and low ones more often brick.
export function facadeStyle(kind, key, height = 0) {
  const r = hash01(key, 13);
  if (kind === "house") return r < 0.55 ? "siding" : r < 0.8 ? "shakes" : "stucco";
  const glass = height > 18 ? 0.45 : 0.12;
  return r < glass ? "curtain" : r < glass + (height > 18 ? 0.2 : 0.4) ? "brick" : "render";
}

// The facade shader: samples the kind's atlas at the building's style column, adds the fine wall
// finish (siding boards, shakes, brick), and behind each window a room seen in depth (interior
// mapping: a ray through the glass into a box one bay wide, one storey tall and one bay deep).
// After dark rooms light up one by one as night deepens, each wall with its own pattern seeded in
// world space, a few flickering blue with a television; shop windows stay lit.
const ROOM_DEPTH = 1; // in bays (3 m)
function wallMaterial(kind) {
  const { map, mask, normalMap, detailMap, columns } = facadeTextures(kind);
  const mat = new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(1, 1),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0,
  });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, nightLights);
    shader.uniforms.tintMask = { value: mask };
    shader.uniforms.detailMap = { value: detailMap };
    shader.uniforms.uNight = lighting.night;
    shader.uniforms.uTime = lighting.time;
    shader.uniforms.uWet = lighting.wet;
    shader.uniforms.uLate = lighting.late;
    shader.uniforms.uClosed = lighting.closed;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aFacade;\nvarying float vFacade;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvFacade = aFacade;");
    // The driven car's real spots cast shadows on walls. Only traffic needs analytic beams here.
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n#define FACADE_SPOTLIGHTS\nuniform int nightEgoBeam;\n${NIGHT_LIGHT_PARS}`,
      )
      .replace(
        "#include <lights_fragment_begin>",
        `${withoutPointLights(THREE.ShaderChunk.lights_fragment_begin)}\n${NIGHT_LIGHT_FRAGMENT}`,
      )
      .replace(
        "#include <normalmap_pars_fragment>",
        `#include <normalmap_pars_fragment>
        uniform sampler2D tintMask;
        uniform sampler2D detailMap;
        uniform float uNight;
        uniform float uTime;
        uniform float uWet, uLate, uClosed;
        varying float vFacade;
        // One style's column of the atlas, repeating; derivatives come from the unwrapped
        // coordinates so the mip level does not jump at the tile seams.
        vec4 facadeAtlas( sampler2D t, vec2 uv ) {
          vec2 k = vec2( ${(1 / columns).toFixed(6)}, 1.0 );
          return textureGrad( t, vec2( ( fract( uv.x ) + vFacade ) * k.x, uv.y ), dFdx( uv ) * k, dFdy( uv ) * k );
        }
        float facadeHash( vec3 p ) {
          p = fract( p * 0.1031 );
          p += dot( p, p.zyx + 31.32 );
          return fract( ( p.x + p.y ) * p.z );
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `vec4 facadeMask = facadeAtlas( tintMask, vMapUv );
        vec4 facadeFine = facadeAtlas( detailMap, vMapUv * ${(FACADE_TILE / DETAIL_TILE).toFixed(3)} );
        #ifdef USE_MAP
          diffuseColor *= facadeAtlas( map, vMapUv );
        #endif
        diffuseColor.rgb *= mix( 1.0, facadeFine.b * 2.0, facadeMask.r );
        // Weathering of the wall itself: dirt washed down from each sill in uneven streaks, the
        // splash-back of rain along the foot of the wall, and in rain the whole wall a shade
        // darker and a little glossier (glass is left as it is).
        float wallZ = vMapUv.y * ${FACADE_TILE.toFixed(1)};
        float streakCol = facadeHash( vec3( floor( vMapUv.x * ${(FACADE_TILE / 0.17).toFixed(3)} ), floor( wallZ / 3.0 ), 3.0 ) );
        float sillDirt = max( facadeAtlas( tintMask, vMapUv + vec2( 0.0, ${(0.3 / FACADE_TILE).toFixed(5)} ) ).g, 0.5 * facadeAtlas( tintMask, vMapUv + vec2( 0.0, ${(0.85 / FACADE_TILE).toFixed(5)} ) ).g );
        sillDirt *= ( 1.0 - facadeMask.g ) * step( 0.45, streakCol ) * ( 0.4 + 0.6 * streakCol );
        float splashBack = 1.0 - smoothstep( 0.0, 0.45, wallZ );
        float wallWet = uWet * ( 0.7 + 0.3 * streakCol );
        diffuseColor.rgb *= 1.0 - facadeMask.r * ( 0.2 * sillDirt + 0.22 * splashBack + 0.18 * wallWet );
        // The room behind this bay's window, seeded in world space by the wall's plane and the bay,
        // so every wall has its own pattern while overlapping copies of one wall (two footprints
        // sharing it) agree and cannot flicker against each other.
        vec3 wallN = normalize( vNormal );
        float wallPlane = floor( dot( - vViewPosition - viewMatrix[ 3 ].xyz, wallN ) * 2.0 + 0.5 );
        vec2 roomCell = floor( vMapUv * 4.0 ), roomAt = fract( vMapUv * 4.0 );
        float roomSeed = facadeHash( vec3( roomCell, mod( wallPlane, 4096.0 ) + 0.5 ) );
        vec3 roomColor = vec3( 0.0 );
        {
          // the wall's own frame, worked out from its normal (walls are vertical and their texture's
          // u runs along them): steadier than screen-space derivatives at grazing angles
          vec3 worldN = ( vec4( wallN, 0.0 ) * viewMatrix ).xyz;
          vec3 wallT = ( viewMatrix * vec4( normalize( vec3( worldN.z, 0.0, - worldN.x ) + 1e-6 ), 0.0 ) ).xyz;
          vec3 wallB = ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz;
          vec3 ray = - normalize( vViewPosition );
          vec3 d = vec3( dot( ray, wallT ), dot( ray, wallB ), dot( ray, wallN ) );
          vec3 roomAverage = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) ) * 0.6;
          roomColor = roomAverage;
          if ( d.z < -1e-4 ) {
            float tx = d.x > 1e-5 ? ( 1.0 - roomAt.x ) / d.x : d.x < -1e-5 ? - roomAt.x / d.x : 1e5;
            float ty = d.y > 1e-5 ? ( 1.0 - roomAt.y ) / d.y : d.y < -1e-5 ? - roomAt.y / d.y : 1e5;
            float tz = - ${ROOM_DEPTH.toFixed(1)} / d.z;
            // pick the face the ray meets first with ordered comparisons (exact float equality
            // flickers between faces at grazing angles)
            bool back = tz <= tx && tz <= ty;
            bool side = ! back && tx <= ty;
            float t = back ? tz : side ? tx : ty;
            vec3 hit = vec3( roomAt, 0.0 ) + d * t;
            vec3 wallTone = mix( vec3( 0.80, 0.73, 0.62 ), vec3( 0.62, 0.69, 0.74 ), fract( roomSeed * 3.7 ) );
            if ( back ) roomColor = wallTone * ( 0.9 + 0.1 * step( 0.55, fract( hit.x * 1.7 + roomSeed ) ) );
            else if ( side ) roomColor = wallTone * 0.7;
            else if ( d.y < 0.0 ) roomColor = vec3( 0.40, 0.29, 0.20 ) * mix( 0.75, 1.15, fract( roomSeed * 5.3 ) );
            else roomColor = vec3( 0.95 );
            roomColor *= 1.0 - 0.4 * clamp( - hit.z / ${ROOM_DEPTH.toFixed(1)}, 0.0, 1.0 );
            // seen almost edge-on the room flattens to its average rather than flickering
            roomColor = mix( roomAverage, roomColor, smoothstep( 0.04, 0.2, - d.z ) );
          }
          // drawn curtains on some windows, closing in from both sides
          float curtain = step( 0.62, fract( roomSeed * 13.1 ) ) * step( 0.12 + 0.3 * fract( roomSeed * 7.7 ), abs( roomAt.x - 0.5 ) );
          roomColor = mix( roomColor, mix( vec3( 0.85, 0.80, 0.70 ), vec3( 0.55, 0.30, 0.25 ), fract( roomSeed * 19.3 ) ), curtain );
        }
        diffuseColor.rgb = mix( diffuseColor.rgb, roomColor * 0.6, facadeMask.g * 0.4 );`,
      )
      .replace(
        "#include <color_fragment>",
        `#if defined( USE_COLOR )
          diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, facadeMask.r );
        #endif`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `float roughnessFactor = mix( roughness * mix( 1.0, facadeFine.a, facadeMask.r ), 0.12, facadeMask.g );
        roughnessFactor = mix( roughnessFactor, 0.42, wallWet * facadeMask.r * 0.6 );`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 mapN = facadeAtlas( normalMap, vMapUv ).xyz * 2.0 - 1.0;
        mapN.xy = mapN.xy * normalScale + ( facadeFine.xy * 2.0 - 1.0 ) * facadeMask.r;
        normal = normalize( tbn * mapN );`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        if ( facadeMask.g > 0.01 && uNight > 0.0 ) {
          // about two rooms in five are in use tonight; each switches on at its own point in the dusk
          float inUse = step( fract( roomSeed * 11.3 ), 0.42 );
          float onAt = fract( roomSeed * 17.9 ) * 0.7;
          // after 23:00 people go to bed one by one, until about one room in five is still lit
          float bedtime = fract( roomSeed * 31.7 ) * 0.8;
          inUse *= 1.0 - smoothstep( bedtime, bedtime + 0.05, uLate );
          // shop windows dim to a night light once the shop has closed
          float shopLit = facadeMask.b * step( 0.12, uNight ) * ( 1.0 - 0.75 * uClosed );
          float lit = max( inUse * smoothstep( onAt, onAt + 0.08, uNight ), shopLit );
          float screen = step( 0.94, fract( roomSeed * 23.1 ) ) * ( 1.0 - facadeMask.b );
          // warm incandescent and halogen in most rooms, a few cool LED ceilings
          float bulb = fract( roomSeed * 29.7 );
          vec3 lamp = bulb < 0.55 ? vec3( 1.0, 0.68, 0.36 ) : bulb < 0.86 ? vec3( 1.0, 0.83, 0.6 ) : vec3( 0.86, 0.9, 1.0 );
          vec3 tone = mix( lamp, vec3( 0.62, 0.74, 1.0 ), screen );
          tone *= 1.0 - screen * 0.35 * ( 0.5 + 0.5 * sin( uTime * ( 7.0 + 9.0 * roomSeed ) ) * sin( uTime * 3.1 + roomSeed * 40.0 ) );
          totalEmissiveRadiance += facadeMask.g * tone * lit * uNight * ( 0.35 + 0.85 * roomColor );
        }`,
      );
  };
  mat.customProgramCacheKey = () => `facade-atlas-v2-${kind}`;
  return mat;
}

// Moss in this wet climate: on the slopes of a pitched roof that face away from the sun (north),
// patchy, thickest low on the roof where water runs off slowest, and greener on some roofs than
// others (world-space noise, so each roof has its own).
function roofMoss(material) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vRoofW;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvRoofW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vRoofW;
        float mossHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float mossNoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( mossHash( i ), mossHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( mossHash( i + vec2( 0.0, 1.0 ) ), mossHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec3 roofN = ( vec4( normalize( vNormal ), 0.0 ) * viewMatrix ).xyz;
          float north = smoothstep( 0.05, 0.45, - roofN.z ) * step( 0.2, roofN.y );
          float mossN = 0.6 * mossNoise( vRoofW.xz * 0.9 ) + 0.4 * mossNoise( vRoofW.xz * 3.7 + 9.0 );
          float roofMossy = mossNoise( vRoofW.xz * 0.05 + 3.0 );
          float moss = north * smoothstep( 0.62 - 0.25 * roofMossy, 0.8 - 0.25 * roofMossy, mossN );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.29, 0.34, 0.16 ) * ( 0.8 + 0.4 * mossN ), moss * 0.75 );
        }`,
      );
  };
  material.customProgramCacheKey = () => "roof-moss-v1";
  return material;
}

// Rain stands in shallow ponds on a flat roof's membrane, where it sags between the drains: dark,
// glossy patches in world-space noise, only while it is wet.
function roofPonding(material) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.pondWet = lighting.wet;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPondXZ;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvPondXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float pondWet;
        varying vec2 vPondXZ;
        float pondHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float pondNoise( vec2 p ) {
          vec2 i = floor( p ), f = fract( p );
          f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( pondHash( i ), pondHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( pondHash( i + vec2( 0.0, 1.0 ) ), pondHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
        }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float pond = pondWet * smoothstep( 0.62, 0.7, 0.65 * pondNoise( vPondXZ * 0.35 ) + 0.35 * pondNoise( vPondXZ * 1.3 + 5.0 ) );
        diffuseColor.rgb *= 1.0 - 0.35 * pond;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix( roughnessFactor, 0.05, pond );`,
      );
  };
  material.customProgramCacheKey = () => "roof-ponding-v1";
  return material;
}

// Porch lamps and shop signs: their vertex colour by day, and that colour as light after dark.
export const GLOW_NIGHT = 1.6;
function glowMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.glowNight = lighting.night;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float glowNight;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        #if defined( USE_COLOR )
          totalEmissiveRadiance += vColor.rgb * glowNight * ${GLOW_NIGHT.toFixed(2)};
        #endif`,
      );
  };
  material.customProgramCacheKey = () => "building-glow-v1";
  return material;
}

// Aircraft-warning lamps: dark red glass by day; at night each building's set flashes together
// about once every two seconds, out of step with its neighbours.
function beaconMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.beaconNight = lighting.night;
    shader.uniforms.beaconTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vBeaconW;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvBeaconW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float beaconNight, beaconTime;\nvarying vec3 vBeaconW;")
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        {
          vec2 site = floor( vBeaconW.xz / 60.0 );
          float phase = fract( sin( dot( site, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
          float flash = smoothstep( 0.0, 0.08, fract( beaconTime * 0.5 + phase ) ) * ( 1.0 - smoothstep( 0.3, 0.42, fract( beaconTime * 0.5 + phase ) ) );
          totalEmissiveRadiance += vec3( 1.0, 0.12, 0.05 ) * ( 0.15 + 3.0 * flash ) * beaconNight;
        }`,
      );
  };
  material.customProgramCacheKey = () => "aircraft-beacon-v1";
  return material;
}

class Chunk {
  constructor() {
    const facade = () => {
      const b = new GeoBuilder({ colors: true, attributes: { aFacade: 1 } });
      b.uvScale = 1 / FACADE_TILE;
      return b;
    };
    this.house = facade();
    this.block = facade();
    this.roof = new GeoBuilder({ colors: true });
    this.roof.uvScale = 1 / SHINGLE_TILE;
    this.flat = new GeoBuilder({ colors: true });
    this.detail = new GeoBuilder({ colors: true });
    this.hedge = new GeoBuilder({ colors: true });
    this.hedge.uvScale = 1 / 3;
    this.glow = new GeoBuilder({ colors: true }); // porch lamps and shop signs, lit after dark
    this.solar = new GeoBuilder();
    this.beacon = new GeoBuilder({ colors: true });
  }
}

const WHITE = new THREE.Color(0xf4f2ec),
  DECK = new THREE.Color(0x7d746a),
  BRICK = new THREE.Color(0x8a4c3c),
  STEP = new THREE.Color(0xa9a59c);
const HEDGE = [0x6f9a50, 0x7fa85a, 0x648c48];
const CAP_STONE = new THREE.Color(0x9c978d),
  FLUE = new THREE.Color(0x8a4a32),
  PORCH_LAMP = new THREE.Color(0xffd28c),
  LAMP_OFF = new THREE.Color(0xcfc9b8),
  BEACON = new THREE.Color(0xff2a1a);
export const ANTENNA_SHARE = 0.12;
const ANTENNA = new THREE.Color(0x8a8f94),
  LOBBY = new THREE.Color(0xf6ead2),
  SKYLIGHT = new THREE.Color(0xb9c9cf);
export const BEACON_MIN_H = 45; // flat roofs this tall carry red aircraft-warning lamps at their corners

// The details of a house with a street in front: porch, chimney, hedge.
function houseDetails(chunk, r, wallH, roofTop, key, roofCol, boxes, chimneys) {
  if (chunk && hash01(key, 41) < 0.45) {
    // a chimney up through the roof near one gable end
    const end = hash01(key, 42) < 0.5 ? -1 : 1;
    const a = end * Math.max(0, r.hl - 0.9),
      c = r.hw * 0.35 * (hash01(key, 43) < 0.5 ? -1 : 1);
    chunk.detail.box(
      r.cx + r.ux * a - r.uy * c,
      r.cy + r.uy * a + r.ux * c,
      r.ux,
      r.uy,
      0.35,
      0.3,
      wallH - 0.5,
      roofTop + 0.7,
      BRICK,
    );
    // its concrete cap and a clay flue pot
    const cx = r.cx + r.ux * a - r.uy * c,
      cy = r.cy + r.uy * a + r.ux * c;
    chunk.detail.box(cx, cy, r.ux, r.uy, 0.41, 0.36, roofTop + 0.7, roofTop + 0.78, CAP_STONE);
    chunk.detail.box(cx, cy, r.ux, r.uy, 0.1, 0.1, roofTop + 0.78, roofTop + 1.02, FLUE);
    chimneys?.push([cx, cy, roofTop + 1.02]);
  }
  if (chunk && hash01(key, 150) < ANTENNA_SHARE) {
    // an old rooftop TV antenna on the ridge: a mast with its elements across the top
    const a = (hash01(key, 151) - 0.5) * r.hl;
    const mx = r.cx + r.ux * a,
      my = r.cy + r.uy * a;
    chunk.detail.box(mx, my, r.ux, r.uy, 0.025, 0.025, roofTop - 0.1, roofTop + 2.2, ANTENNA);
    chunk.detail.box(mx, my, r.ux, r.uy, 0.9, 0.012, roofTop + 2.05, roofTop + 2.08, ANTENNA);
    for (let k = -3; k <= 3; k++) {
      const ex = mx + r.ux * k * 0.26,
        ey = my + r.uy * k * 0.26;
      const half = 0.55 - Math.abs(k) * 0.06;
      chunk.detail.box(ex, ey, -r.uy, r.ux, half, 0.01, roofTop + 2.08, roofTop + 2.1, ANTENNA);
    }
  }
  for (const box of boxes) {
    const { part, cx, cy, ux, uy, hl, hw, z0, z1 } = box;
    const materialColor =
      part === "porch"
        ? DECK
        : part === "porch_step"
          ? STEP
          : part === "porch_roof"
            ? roofCol
            : part === "door"
              ? new THREE.Color([0x5a2e22, 0x2b3a4a, 0x1f1f1f, 0x7a1f1f, 0x2f4a3a][Math.floor(hash01(key, 46) * 5)])
              : part === "hedge"
                ? new THREE.Color(HEDGE[Math.floor(hash01(key, 48) * HEDGE.length)])
                : WHITE;
    (part === "hedge" ? chunk.hedge : chunk.detail).box(cx, cy, ux, uy, hl, hw, z0, z1, materialColor);
    if (part === "door" && chunk.glow) {
      // a porch lamp beside the door, on at night at about two houses in three
      const tx = -uy,
        ty = ux;
      const lx = cx + tx * (hw + 0.28) + ux * 0.09,
        ly = cy + ty * (hw + 0.28) + uy * 0.09;
      const lit = hash01(key, 130) < 0.68;
      (lit ? chunk.glow : chunk.detail).box(
        lx,
        ly,
        ux,
        uy,
        0.07,
        0.07,
        z1 - 0.55,
        z1 - 0.3,
        lit ? PORCH_LAMP : LAMP_OFF,
      );
      chunk.detail.box(lx, ly, ux, uy, 0.09, 0.09, z1 - 0.3, z1 - 0.26, DARK_METAL);
    }
  }
}

function walls(b, pts, h, col) {
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i],
      q = pts[(i + 1) % pts.length];
    b.quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], q[1], h], [p[0], p[1], h], null, col);
  }
}

// Under a pitched roof's overhang: a soffit board from the wall out to the eave, and along the eave
// a fascia with its gutter; a downspout runs from the gutter down one front corner.
function eaves(detail, r, zE, hip, key, trim) {
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const down = [0, 0, -1];
  const sides = hip ? [-1, 1, -2, 2] : [-1, 1];
  for (const side of sides) {
    const along = Math.abs(side) === 1; // the long sides (±hw); ±2 are a hip roof's ends (±hl)
    const s = Math.sign(side);
    const half = along ? r.hl + EAVE : r.hw + EAVE;
    const inner = along ? r.hw : r.hl,
      outer = inner + EAVE;
    const at = (t, d, z) => (along ? P(t, s * d, z) : P(s * d, t, z));
    detail.quad(at(-half, inner, zE), at(half, inner, zE), at(half, outer, zE), at(-half, outer, zE), null, trim, down);
    // the fascia and gutter: a small box along the eave edge
    const mid = at(0, outer + 0.06, 0);
    const ux = along ? r.ux : -r.uy,
      uy = along ? r.uy : r.ux;
    detail.box(mid[0], mid[1], ux, uy, half, 0.07, zE - 0.16, zE + 0.04, trim, { bottom: true });
  }
  // a downspout at one corner of a long side
  const s = hash01(key, 51) < 0.5 ? -1 : 1,
    e = hash01(key, 52) < 0.5 ? -1 : 1;
  const foot = P(e * (r.hl - 0.12), s * (r.hw + 0.07), 0);
  detail.box(foot[0], foot[1], r.ux, r.uy, 0.045, 0.045, 0, zE - 0.1, trim);
}

function pitchedRoof(chunk, wallsB, r, wallH, key, wallCol, roofCol) {
  const hip = hash01(key, 5) < 0.4;
  const hw = r.hw,
    hl = r.hl;
  const rise = hip ? Math.min(3.4, Math.max(1.3, hw * 0.62)) : Math.min(4.2, Math.max(1.5, hw * 0.78));
  const top = wallH + rise,
    zE = wallH - EAVE * (rise / hw);
  const P = (u, v, z) => [r.cx + u * r.ux - v * r.uy, r.cy + u * r.uy + v * r.ux, z];
  const up = [0, 0, 1];
  const A = P(-hl - EAVE, -hw - EAVE, zE),
    B = P(hl + EAVE, -hw - EAVE, zE);
  const C = P(hl + EAVE, hw + EAVE, zE),
    D = P(-hl - EAVE, hw + EAVE, zE);
  if (hip) {
    const rl = Math.max(0, hl - hw);
    const R1 = P(-rl, 0, top),
      R2 = P(rl, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    chunk.roof.tri(B, C, R2, null, roofCol, up);
    chunk.roof.tri(D, A, R1, null, roofCol, up);
  } else {
    const R1 = P(-hl - EAVE, 0, top),
      R2 = P(hl + EAVE, 0, top);
    chunk.roof.quad(A, B, R2, R1, null, roofCol, up);
    chunk.roof.quad(C, D, R1, R2, null, roofCol, up);
    // gable ends, in the wall material
    for (const s of [-1, 1]) {
      const out = [s * r.ux, s * r.uy, 0];
      wallsB.tri(P(s * hl, -hw, wallH), P(s * hl, hw, wallH), P(s * hl, 0, top), null, wallCol, out);
    }
    if (chunk.solar) solarPanels(chunk.solar, r, zE, top, key, P);
  }
  // a ridge cap along the top
  const ridge = hip ? Math.max(0, hl - hw) : hl + EAVE;
  if (ridge > 0.2)
    chunk.detail.box(r.cx, r.cy, r.ux, r.uy, ridge, 0.11, top - 0.04, top + 0.07, roofCol.clone().multiplyScalar(0.8));
  eaves(chunk.detail, r, zE, hip, key, WHITE);
  return top;
}

// Solar panels on the slope of a gable roof that faces the sun (south, give or take 70 degrees),
// on about one roof in seven: a block of 1 x 1.65 m modules a few centimetres above the shingles.
export const SOLAR_SHARE = 0.15;
export function solarSlope(r, key) {
  if (hash01(key, 140) >= SOLAR_SHARE || r.hl < 2.5) return 0;
  // the slope at v = -hw faces (uy, -ux); south is (0, -1)
  const south = r.ux;
  return Math.abs(south) < 0.35 ? 0 : south > 0 ? -1 : 1;
}
function solarPanels(solar, r, zE, top, key, P) {
  const side = solarSlope(r, key);
  if (!side) return;
  const run = r.hw + EAVE;
  const cols = Math.max(1, Math.floor((r.hl * 2 - 1.2) / 1.0));
  const rows = Math.max(1, Math.min(3, Math.floor((Math.hypot(run, top - zE) * 0.75) / 1.65)));
  const slope = Math.hypot(run, top - zE);
  const t0 = 0.12,
    t1 = t0 + (rows * 1.65) / slope;
  if (t1 > 0.95) return;
  const at = (u, t) => P(u, side * run * (1 - t), zE + (top - zE) * t + 0.07);
  const u = (cols * 1.0) / 2;
  solar.quad(
    at(-u, t0),
    at(u, t0),
    at(u, t1),
    at(-u, t1),
    [
      [0, 0],
      [cols, 0],
      [cols, rows],
      [0, rows],
    ],
    null,
    [0, 0, 1],
  );
}

// A flat roof: the membrane sits a little below the top of the walls, inside a parapet with a cap.
function flatRoof(chunk, pts, h, key, wallCol) {
  const roofZ = h - PARAPET;
  chunk.flat.polygon(pts, roofZ, { scale: FLAT_TILE, color: color(FLAT_COLORS, key, 31) });
  const inner = wallCol.clone().multiplyScalar(0.82);
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * PARAPET_WIDTH,
      ny = (dx / l) * PARAPET_WIDTH; // inward for a counter-clockwise ring
    chunk.flat.quad(
      [p[0], p[1], h],
      [q[0], q[1], h],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      [
        [0, 0],
        [1, 0],
        [1, 0.1],
        [0, 0.1],
      ],
      wallCol,
      [0, 0, 1],
    );
    // the parapet's inner face, down to the membrane
    chunk.detail.quad(
      [p[0] + nx, p[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, roofZ],
      [q[0] + nx, q[1] + ny, h],
      [p[0] + nx, p[1] + ny, h],
      null,
      inner,
      [nx, ny, 0],
    );
  }
  return roofZ;
}

export const SKYLIGHT_SHARE = 0.4;
// What stands on a flat roof: on larger roofs a stair penthouse, then one to three air handlers
// and a few vent stacks, each kept clear of the parapet and inside the footprint.
export function rooftopUnits(pts, key, height) {
  const r = minRect(pts);
  if (!r || r.hl < 3 || r.hw < 2.5 || height < 5) return [];
  const units = [];
  const fits = (u, v, hl, hw) =>
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].every(([a, b]) => {
      const x = r.cx + r.ux * (u + a * hl) - r.uy * (v + b * hw),
        y = r.cy + r.uy * (u + a * hl) + r.ux * (v + b * hw);
      return insideOrNear(pts, x, y, 0);
    });
  const place = (part, salt, hl, hw, tall) => {
    for (let attempt = 0; attempt < 6; attempt++) {
      const u = (hash01(key, salt + attempt * 2) - 0.5) * 2 * Math.max(0, r.hl - hl - 1.2),
        v = (hash01(key, salt + attempt * 2 + 1) - 0.5) * 2 * Math.max(0, r.hw - hw - 1.2);
      const clear = units.every((o) => Math.abs(o.u - u) > o.hl + hl + 0.4 || Math.abs(o.v - v) > o.hw + hw + 0.4);
      if (clear && fits(u, v, hl + 0.3, hw + 0.3)) {
        units.push({
          part,
          u,
          v,
          hl,
          hw,
          tall,
          x: r.cx + r.ux * u - r.uy * v,
          y: r.cy + r.uy * u + r.ux * v,
          ux: r.ux,
          uy: r.uy,
        });
        return;
      }
    }
  };
  if (r.area > 260 && height > 9) place("penthouse", 61, 1.6, 1.3, 2.6);
  const handlers = 1 + Math.floor(hash01(key, 62) * (r.area > 200 ? 3 : 2));
  for (let n = 0; n < handlers; n++)
    place(
      "hvac",
      70 + n * 12,
      0.6 + 0.5 * hash01(key, 63 + n),
      0.45 + 0.25 * hash01(key, 64 + n),
      1 + 0.5 * hash01(key, 65 + n),
    );
  for (let n = 0; n < 3; n++)
    if (hash01(key, 90 + n) < 0.7) place("vent", 100 + n * 12, 0.09, 0.09, 0.7 + 0.5 * hash01(key, 93 + n));
  // skylights over the top floor of some lower blocks
  if (height < 20 && r.area > 90 && hash01(key, 160) < SKYLIGHT_SHARE)
    for (let n = 0; n < 2 + Math.floor(hash01(key, 161) * 3); n++) place("skylight", 170 + n * 12, 0.9, 0.6, 0.35);
  return units;
}

// A cornice along the top of a block's walls (a deep moulded band on render and brick, a slim metal
// coping on a curtain wall): a projecting strip with its face, soffit and top.
function cornice(detail, pts, h, style, trim) {
  const depth = style === "curtain" ? 0.08 : 0.24,
    tall = style === "curtain" ? 0.16 : 0.38;
  const z0 = h - tall,
    z1 = h + 0.04;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 0.5) continue;
    const tx = dx / l,
      ty = dy / l,
      ox = ty * depth,
      oy = -tx * depth; // outward for a counter-clockwise ring
    // run past the corners so neighbouring strips meet
    const a = [p[0] - tx * depth, p[1] - ty * depth],
      b = [q[0] + tx * depth, q[1] + ty * depth];
    const A = [a[0] + ox, a[1] + oy],
      B = [b[0] + ox, b[1] + oy];
    const out = [ty, -tx, 0];
    detail.quad([A[0], A[1], z0], [B[0], B[1], z0], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, out);
    detail.quad([a[0], a[1], z0], [b[0], b[1], z0], [B[0], B[1], z0], [A[0], A[1], z0], null, trim, [0, 0, -1]);
    detail.quad([a[0], a[1], z1], [b[0], b[1], z1], [B[0], B[1], z1], [A[0], A[1], z1], null, trim, [0, 0, 1]);
  }
}

// Shop awnings on the walls of a block that face a street: one over each ground-floor shop window,
// lined up with the facade texture's bays (their centres fall every 3 m in the wall's own texture
// coordinate). Returns the awnings as { x, y, ux, uy, half } for tests and placement checks.
export function shopAwnings(map, pts, key) {
  if (typeof map?.nearestLane !== "function" || hash01(key, 81) > 0.65) return [];
  const out = [];
  for (const { p, tx, ty, nx, ny, l, u0 } of streetWalls(map, pts))
    for (let c = Math.ceil((u0 + 1.4 - 1.5) / 3) * 3 + 1.5; c + 1.4 <= u0 + l; c += 3) {
      const s = c - u0;
      out.push({ x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, half: 1.35 });
    }
  return out;
}

// The walls of a footprint (counter-clockwise) that face a street, each with its direction along
// the wall (tx, ty), its outward normal (nx, ny), its length and u0, where the facade texture's
// horizontal coordinate (meters) begins on it, so details line up with the texture's 3 m bays.
export function streetWalls(map, pts) {
  if (typeof map?.nearestLane !== "function") return [];
  const out = [];
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k],
      q = pts[(k + 1) % pts.length];
    const dx = q[0] - p[0],
      dy = q[1] - p[1],
      l = Math.hypot(dx, dy);
    if (l < 3.2) continue;
    const tx = dx / l,
      ty = dy / l,
      nx = ty,
      ny = -tx;
    const mx = (p[0] + q[0]) / 2,
      my = (p[1] + q[1]) / 2;
    const near = map.nearestLane(mx + nx * 6, my + ny * 6, null, 18);
    if (!near?.point) continue;
    const fx = near.point[0] - mx,
      fy = near.point[1] - my;
    if (fx * nx + fy * ny < 4 || Math.hypot(fx, fy) > 24) continue; // the street is not in front of this wall
    const [u0] = planarUV([p[0], p[1], 0], [nx, ny, 0]);
    out.push({ p, q, tx, ty, nx, ny, l, u0 });
  }
  return out;
}

// Balconies on the street walls of an apartment block, in columns over the texture's 3 m bays:
// on most blocks every other column, on some every column, on every floor above the shops. Each is
// { x, y, ux, uy, nx, ny, z } (z the slab's top) for a balcony 2.4 m wide and 1.2 m deep.
export const BALCONY = { half: 1.2, depth: 1.2, rail: 1.05 };
export function balconies(map, pts, key, height, style) {
  if (hash01(key, 110) > (style === "curtain" ? 0.7 : 0.5) || height < 9) return [];
  const every = hash01(key, 111) < 0.3 ? 1 : 2;
  const floors = Math.floor((height - 1.5) / 3);
  const out = [];
  for (const { p, tx, ty, nx, ny, l, u0 } of streetWalls(map, pts)) {
    let column = 0;
    for (let c = Math.ceil((u0 + BALCONY.half + 0.3 - 1.5) / 3) * 3 + 1.5; c + BALCONY.half + 0.3 <= u0 + l; c += 3) {
      if (column++ % every) continue;
      const s = c - u0;
      for (let f = 1; f < floors; f++)
        out.push({ x: p[0] + tx * s, y: p[1] + ty * s, ux: tx, uy: ty, nx, ny, z: f * 3 });
    }
  }
  return out;
}

const RAILING = new THREE.Color(0x3a3e42),
  GLASS_RAIL = new THREE.Color(0x8ea3aa),
  SLAB = new THREE.Color(0xb9b6ae);
function balcony(detail, b, style) {
  const { x, y, ux, uy, nx, ny, z } = b;
  const { half, depth, rail } = BALCONY;
  const at = (s, d) => [x + ux * s + nx * d, y + uy * s + ny * d];
  const [cx, cy] = at(0, depth / 2);
  // (boxes take their long axis along the wall)
  detail.box(cx, cy, ux, uy, half, depth / 2, z - 0.16, z, SLAB, { bottom: true });
  const [fx, fy] = at(0, depth - 0.03);
  if (style === "curtain") {
    // a frosted glass front and sides
    detail.box(fx, fy, ux, uy, half, 0.015, z, z + rail, GLASS_RAIL);
    for (const s of [-1, 1]) {
      const [sx, sy] = at(s * (half - 0.015), depth / 2);
      detail.box(sx, sy, nx, ny, depth / 2, 0.015, z, z + rail, GLASS_RAIL);
    }
    return;
  }
  // a steel railing: a top rail, a bottom rail and posts
  detail.box(fx, fy, ux, uy, half, 0.03, z + rail - 0.05, z + rail, RAILING, { bottom: true });
  detail.box(fx, fy, ux, uy, half, 0.02, z + 0.1, z + 0.14, RAILING, { bottom: true });
  for (let k = -3; k <= 3; k++) {
    const [px, py] = at((k / 3) * (half - 0.03), depth - 0.03);
    detail.box(px, py, ux, uy, 0.02, 0.02, z, z + rail - 0.05, RAILING);
  }
  for (const s of [-1, 1]) {
    const [sx, sy] = at(s * (half - 0.03), depth / 2);
    detail.box(sx, sy, nx, ny, depth / 2, 0.02, z + rail - 0.05, z + rail, RAILING);
  }
}

// The main entrance of an apartment block without shops: in the middle bay of its longest street
// wall, so it lines up with the facade's 3 m bays.
export function lobbyDoor(map, pts) {
  const walls = streetWalls(map, pts).filter((w) => w.l >= 6);
  if (!walls.length) return null;
  const w = walls.reduce((a, b) => (b.l > a.l ? b : a));
  const c = Math.round((w.u0 + w.l / 2 - 1.5) / 3) * 3 + 1.5;
  const s = Math.max(1.5, Math.min(w.l - 1.5, c - w.u0));
  return { x: w.p[0] + w.tx * s, y: w.p[1] + w.ty * s, ux: w.tx, uy: w.ty, nx: w.nx, ny: w.ny };
}

// A shop's fascia sign above its awning, in its own colour, lit from within after dark (the glow
// builder's vertex colour is its light).
const SIGN_COLORS = [0xe9e2cf, 0x1f3b5a, 0x7a1f24, 0x223a2a, 0xd9a53a, 0x2b2b2b, 0xf2f0ea, 0x5a2e4a];
function fasciaSign(glow, a, key, i) {
  const { x, y, ux, uy, nx, ny, half } = a;
  const c = new THREE.Color(SIGN_COLORS[Math.floor(hash01(`${key}:${i >> 1}`, 120) * SIGN_COLORS.length)]);
  const cx = x + nx * 0.06,
    cy = y + ny * 0.06;
  glow.box(cx, cy, ux, uy, half * (0.7 + 0.25 * hash01(key, 121)), 0.05, 3.2, 3.62, c);
}

export const STRIPED_SHARE = 0.4;
const CANVAS = new THREE.Color(0xefe9dc);
function awning(detail, a, col, striped = false) {
  const { x, y, ux, uy, nx, ny, half } = a;
  const depth = 1.1,
    top = 3.05,
    low = 2.6,
    valance = 0.22;
  const P = (s, d, z) => [x + ux * s + nx * d, y + uy * s + ny * d, z];
  const slope = [nx * (top - low), ny * (top - low), depth];
  // a striped awning alternates its colour with cream canvas in 30 cm stripes running down it
  const strips = striped ? Math.max(3, Math.round((half * 2) / 0.3)) : 1;
  for (let k = 0; k < strips; k++) {
    const s0 = -half + (2 * half * k) / strips,
      s1 = -half + (2 * half * (k + 1)) / strips;
    const c = striped && k % 2 ? CANVAS : col;
    detail.quad(P(s0, 0.02, top), P(s1, 0.02, top), P(s1, depth, low), P(s0, depth, low), null, c, slope);
    detail.quad(
      P(s0, depth, low - valance),
      P(s1, depth, low - valance),
      P(s1, depth, low),
      P(s0, depth, low),
      null,
      c,
      [nx, ny, 0],
    );
  }
  detail.quad(
    P(-half, 0.02, top),
    P(half, 0.02, top),
    P(half, depth, low),
    P(-half, depth, low),
    null,
    col.clone().multiplyScalar(0.6),
    [-slope[0], -slope[1], -slope[2]],
  );
  for (const s of [-1, 1])
    detail.tri(P(s * half, 0.02, top), P(s * half, depth, low), P(s * half, depth, low - valance), null, col, [
      s * ux,
      s * uy,
      0,
    ]);
}

export function buildBuildings(map, { houseColors = HOUSE_COLORS, blockColors = BLOCK_COLORS } = {}) {
  const group = new THREE.Group();
  const chunks = new Map();
  const footprints = [],
    chimneys = []; // the top of each flue, for the smoke (chimney-smoke.js)
  const wallColors = houseColors?.length ? houseColors : HOUSE_COLORS;
  const towerColors = blockColors?.length ? blockColors : BLOCK_COLORS;
  const counts = {
    styles: {},
    rooftop: 0,
    awnings: 0,
    signs: 0,
    balconies: 0,
    beacons: 0,
    solar: 0,
    lobbies: 0,
    skylights: 0,
  };
  buildingShapes(map).forEach(({ pts, i, h, kind, r, pitched, cx, cy, boxes }) => {
    footprints.push(pts);
    const key = `${Math.floor(cx / CHUNK)},${Math.floor(cy / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, new Chunk());
    const chunk = chunks.get(key);
    const style = facadeStyle(kind, i, h);
    counts.styles[style] = (counts.styles[style] ?? 0) + 1;
    const palette =
      style === "shakes"
        ? CEDAR_COLORS
        : style === "brick"
          ? BRICK_COLORS
          : style === "curtain"
            ? CURTAIN_COLORS
            : kind === "house"
              ? wallColors
              : towerColors;
    const wallCol = color(palette, i, 11);
    const builder = kind === "house" ? chunk.house : chunk.block;
    builder.use("aFacade", FACADE_STYLES[kind].indexOf(style));
    if (pitched) {
      const wallH = Math.max(2.8, h - Math.min(4.2, r.hw * 0.7));
      walls(builder, pts, wallH, wallCol);
      const roofCol = color(ROOF_COLORS, i, 21, 0.12);
      const top = pitchedRoof(chunk, builder, r, wallH, i, wallCol, roofCol);
      if (!(hash01(i, 5) < 0.4) && solarSlope(r, i)) counts.solar++;
      if (kind === "house") houseDetails(chunk, r, wallH, top, i, roofCol, boxes, chimneys);
    } else {
      walls(builder, pts, h, wallCol);
      const roofZ = flatRoof(chunk, pts, h, i, wallCol);
      for (const u of rooftopUnits(pts, i, h)) {
        if (u.part === "skylight") {
          // a curb with a pane on it, lit from below after dark in some
          chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, METAL);
          const lit = hash01(`${i}:${counts.skylights}`, 1) < 0.6;
          (lit ? chunk.glow : chunk.detail).box(
            u.x,
            u.y,
            u.ux,
            u.uy,
            u.hl - 0.08,
            u.hw - 0.08,
            roofZ + u.tall,
            roofZ + u.tall + 0.06,
            SKYLIGHT,
          );
          counts.skylights++;
          continue;
        }
        const tint =
          u.part === "penthouse" ? wallCol.clone().multiplyScalar(0.9) : u.part === "vent" ? DARK_METAL : METAL;
        chunk.detail.box(u.x, u.y, u.ux, u.uy, u.hl, u.hw, roofZ, roofZ + u.tall, tint);
        counts.rooftop++;
      }
      if (kind === "block") {
        cornice(chunk.detail, pts, h, style, wallCol.clone().lerp(WHITE, 0.35));
        const fabric = new THREE.Color(AWNING_COLORS[Math.floor(hash01(i, 82) * AWNING_COLORS.length)]);
        const shops = shopAwnings(map, pts, i);
        const striped = hash01(i, 83) < STRIPED_SHARE;
        shops.forEach((a, n) => {
          awning(chunk.detail, a, fabric, striped);
          fasciaSign(chunk.glow, a, i, n);
          counts.awnings++;
          counts.signs++;
        });
        const lobby = shops.length ? null : lobbyDoor(map, pts);
        if (lobby) {
          // the lit glass doors of the lobby, under a canopy
          const { x, y, ux, uy, nx, ny } = lobby;
          chunk.glow.box(x + nx * 0.04, y + ny * 0.04, ux, uy, 0.9, 0.04, 0.05, 2.5, LOBBY);
          chunk.detail.box(x + nx * 0.8, y + ny * 0.8, ux, uy, 1.4, 0.8, 2.75, 2.9, DARK_METAL, { bottom: true });
          counts.lobbies++;
        }
        for (const b of balconies(map, pts, i, h, style)) {
          balcony(chunk.detail, b, style);
          counts.balconies++;
        }
      }
      if (h >= BEACON_MIN_H) {
        // red aircraft-warning lamps on short masts at the roof's corners
        const rr = minRect(pts);
        if (rr)
          for (const [a, b] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ]) {
            const x = rr.cx + rr.ux * a * (rr.hl - 0.5) - rr.uy * b * (rr.hw - 0.5),
              y = rr.cy + rr.uy * a * (rr.hl - 0.5) + rr.ux * b * (rr.hw - 0.5);
            if (!insideOrNear(pts, x, y, 0)) continue;
            chunk.detail.box(x, y, rr.ux, rr.uy, 0.04, 0.04, h, h + 0.9, DARK_METAL);
            chunk.beacon.box(x, y, rr.ux, rr.uy, 0.12, 0.12, h + 0.9, h + 1.12, BEACON);
            counts.beacons++;
          }
      }
    }
  });

  const makeMaterial = {
    house: () => wallMaterial("house"),
    block: () => wallMaterial("block"),
    roof: () => {
      const { normalMap, roughnessMap } = shingleSurface();
      return snowable(
        roofMoss(
          new THREE.MeshStandardMaterial({
            map: shingleTexture(),
            normalMap,
            roughnessMap,
            aoMap: roughnessMap,
            aoMapIntensity: 0.6,
            vertexColors: true,
            roughness: 0.92,
            side: THREE.DoubleSide,
          }),
        ),
        "roof",
      );
    },
    flat: () => {
      const { normalMap, roughnessMap } = flatRoofSurface();
      return snowable(
        roofPonding(
          new THREE.MeshStandardMaterial({
            map: flatRoofTexture(),
            normalMap,
            roughnessMap,
            aoMap: roughnessMap,
            aoMapIntensity: 0.5,
            vertexColors: true,
            roughness: 0.95,
          }),
        ),
        "roof",
      );
    },
    detail: () => snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), "roof"),
    glow: () => glowMaterial(),
    // (glass: tilted and smooth, the panels shed the snow the shingles keep)
    solar: () =>
      snowable(
        new THREE.MeshStandardMaterial({ map: solarTexture(), roughness: 0.22, metalness: 0.35, envMapIntensity: 1.2 }),
        "glass",
      ),
    beacon: () => beaconMaterial(),
    hedge: () =>
      snowable(new THREE.MeshStandardMaterial({ map: grassTexture(), vertexColors: true, roughness: 0.95 }), "leaf"),
  };
  const mats = {};
  const NO_SHADOW = new Set(["glow", "solar", "beacon"]);
  for (const chunk of chunks.values()) {
    for (const name of Object.keys(makeMaterial)) {
      const b = chunk[name];
      if (b.empty) continue;
      mats[name] ??= makeMaterial[name]();
      const mesh = new THREE.Mesh(b.toGeometry(), mats[name]);
      // (lamps, signs, beacons and the panels lying on a roof cast no shadow worth a shadow draw)
      mesh.castShadow = !NO_SHADOW.has(name);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  group.userData.index = new FootprintIndex(footprints);
  group.userData.counts = counts;
  group.userData.chimneys = chimneys;
  return group;
}

// "Is this point inside or near a building?" for placing trees.
export class FootprintIndex {
  constructor(polys, cell = 25) {
    this.polys = polys;
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 25;
    this.grid = new Map();
    polys.forEach((pts, i) => {
      if (pts.length < 3 || pts.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return;
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const [x, y] of pts) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++)
        for (let gy = Math.floor(y0 / this.cell); gy <= Math.floor(y1 / this.cell); gy++) {
          const k = `${gx},${gy}`;
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(i);
        }
    });
  }

  near(x, y, margin) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(margin) || margin < 0) return false;
    const ix = Math.floor((x - margin) / this.cell),
      iy = Math.floor((y - margin) / this.cell),
      ax = Math.floor((x + margin) / this.cell),
      ay = Math.floor((y + margin) / this.cell);
    // A very wide query is cheaper to check against occupied cells than to span empty tiles.
    const candidates = new Set();
    if (![ix, iy, ax, ay].every(Number.isSafeInteger) || (ax - ix + 1) * (ay - iy + 1) > this.grid.size) {
      for (const [key, indices] of this.grid) {
        const [gx, gy] = key.split(",").map(Number);
        if (ix <= gx && gx <= ax && iy <= gy && gy <= ay) for (const idx of indices) candidates.add(idx);
      }
      return [...candidates].some((idx) => insideOrNear(this.polys[idx], x, y, margin));
    }
    for (let i = ix; i <= ax; i++)
      for (let j = iy; j <= ay; j++) {
        for (const idx of this.grid.get(`${i},${j}`) ?? []) {
          if (candidates.has(idx)) continue;
          candidates.add(idx);
          if (insideOrNear(this.polys[idx], x, y, margin)) return true;
        }
      }
    return false;
  }
}

function insideOrNear(pts, x, y, margin) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i],
      [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    if (!(margin > 0)) continue;
    const dx = xj - xi,
      dy = yj - yi,
      l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
    if ((x - xi - dx * t) ** 2 + (y - yi - dy * t) ** 2 < margin ** 2) return true;
  }
  return inside;
}
