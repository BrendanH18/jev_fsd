// Streets: asphalt, curbs, boulevards, sidewalks, junction fills, lane markings, stop lines and
// crosswalks, traffic-signal mast arms, stop signs, and street lights (citylights.js).
//
// The surfaces carry procedural normal and roughness maps (textures.js): aggregate in the asphalt,
// tooled joints and broom finish in the sidewalks, control joints in the curbs. The asphalt shader
// adds what depends on where a patch of road is: polished, darker wheel paths in every lane (each
// vertex knows its lane position), shiny black crack sealing, and grime along the gutters. Lane
// paint wears through in places; lane lines turn solid on the approach to a signal; storm drains
// sit in the gutters near the corners, manhole lids in the lanes, and older streets have patched
// utility cuts.
//
// Ground layers are painted in a fixed order (see LAYER in scene.js): sidewalk < curb < asphalt <
// markings. Where one street's sidewalk runs into another street, the other street's asphalt is
// painted over it, which is what a real intersection looks like.

import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pointAt, headingAt } from "../map/mapdata.js";
import { GeoBuilder, RibbonPath } from "./geo.js";
import { LAYER, groundLayer, toThree } from "./scene.js";
import {
  CRACK_TILE,
  CURB_TILE,
  asphaltSurface,
  asphaltTexture,
  concreteSurface,
  concreteTexture,
  crackSealTexture,
  crosswalkSignTexture,
  zoneSignTexture,
  curbSurface,
  curbTexture,
  grassTexture,
  macroTexture,
  stopSignTexture,
  yieldSignTexture,
  YIELD_FACE,
  utilityCoverTexture,
  tactileTexture,
  withMacroVariation,
  walkSignalTexture,
  handSignalTexture,
  leftArrowTexture,
} from "./textures.js";
import { glowsAtNight, lighting } from "./atmosphere.js";
import { hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { buildStreetLights } from "./citylights.js";
import { wetReflective } from "./reflection.js";
import { SignalBatch, signalGlowMaterial, signalLensMaterial } from "./signal-lamps.js";

import { GUTTER, CURB, streetOf } from "../map/streets.js";
import { sceneryFor, analyzeStreets, trimAt } from "../map/scenery.js";
import { junctionFills } from "../map/junctions.js";
const ARTERIAL = new Set(["primary", "secondary", "tertiary", "primary_link", "secondary_link", "tertiary_link"]);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const SIGNAL_MASKS = { dark: 0, red: 1, yellow: 2, green: 4, arrow_yellow: 9, arrow_green: 16, arrow: 17 };
const FLASH_MASKS = { flashing_red: 1, flashing_amber: 2, advance: 4 };
const ASPHALT_TILE = 7; // meters per asphalt texture tile
const APPROACH_SOLID = 30; // meters of solid lane line before a signal's stop line
// Asphalt vertex attributes: aLane = (position in lane widths from the first lane's edge, lanes to
// its left, lanes to its right); aCurb = (meters from the left and right curbs). Junction fills and
// roundabouts keep the defaults: outside every lane and far from a curb.
// aAge (0 new to 1 old) is the street's surface age: junction fills are a middling 0.5.
const ROAD_ATTRIBUTES = { aLane: [0, -1, -1], aCurb: [99, 99], aAge: [0.5] };
// aWalk: position across a sidewalk, 0 at its street side to 1 at its far side.
const WALK_ATTRIBUTES = { aWalk: [0.5] };
const TACTILE_DEPTH_M = 0.6; // a kerb's tactile plate, from the gutter line into the kerb ramp
export const CURB_RAMP_M = 2; // half the length of the flush kerb at a mid-block crosswalk
export const LETDOWN_M = 2.2; // half a driveway's dropped kerb

// How old a street's asphalt looks, by hash: arterials are resurfaced more often, so they are
// darker and newer on the whole than side streets.
export function streetAge(e) {
  const k = hash01(e.id, 500);
  return ARTERIAL.has(e.cls) ? 0.15 + 0.5 * k : 0.3 + 0.7 * k;
}

// The lane frame of a street's asphalt ribbon, in the edge's lateral coordinate: two-way streets
// count lanes out from the centreline either way, one-way streets from their first lane's edge.
export function laneFrame(e, twin = null) {
  const w = e.lane_width > 0 && Number.isFinite(e.lane_width) ? e.lane_width : 3.3;
  const first = Number.isFinite(e.lane_offsets?.[0]) ? e.lane_offsets[0] : w / 2;
  const right = Number.isInteger(e.lanes) && e.lanes > 0 ? e.lanes : 1;
  if (e.oneway) return { base: first - w / 2, width: w, left: 0, right };
  return { base: 0, width: w, left: Number.isInteger(twin?.lanes) && twin.lanes > 0 ? twin.lanes : 0, right };
}

export function buildRoads(map, { stopText = "STOP" } = {}) {
  const group = new THREE.Group();
  const { streets, legs, nodeR } = analyzeStreets(map);
  const chunks = new Map();
  function chunk([x, y]) {
    const key = `${Math.floor(x / 260)},${Math.floor(y / 260)}`;
    if (!chunks.has(key))
      chunks.set(key, {
        asphalt: new GeoBuilder({ attributes: ROAD_ATTRIBUTES }),
        patch: new GeoBuilder(),
        curb: new GeoBuilder(),
        walk: new GeoBuilder({ attributes: WALK_ATTRIBUTES }),
        tactile: new GeoBuilder(),
        curbFace: Object.assign(new GeoBuilder(), { uvScale: 1 / CURB_TILE }),
        white: new GeoBuilder(),
        yellow: new GeoBuilder(),
        cover: new GeoBuilder(),
        islandCurb: new GeoBuilder(),
        island: new GeoBuilder(),
      });
    return chunks.get(key);
  }
  // driveways by edge, with their station in the edge's own length (map/mapdata.js keeps `s` in
  // the edge's nominal length, as the driveway aprons read it)
  const driveways = new Map();
  for (const d of map.driveways || []) {
    const e = map.edges.get(d.edge);
    if (!e || !Number.isFinite(d.s)) continue;
    const s = (Math.max(0, Math.min(e.length, d.s)) * e.cum.at(-1)) / Math.max(1e-6, e.length);
    if (!driveways.has(d.edge)) driveways.set(d.edge, []);
    driveways.get(d.edge).push({ s, side: d.side });
  }
  const crossingsOn = new Map(); // edge id -> stations of its mid-block crosswalks
  for (const c of map.crosswalks || []) {
    if (!crossingsOn.has(c.edge)) crossingsOn.set(c.edge, []);
    crossingsOn.get(c.edge).push(c.s);
  }
  const edgeChunk = (e) => chunk(e.pts[e.pts.length >> 1]);

  for (const st of streets) {
    const e = st.edge;
    const { asphalt, curb, walk, white, yellow } = edgeChunk(e);
    const path = new RibbonPath(e.pts);
    const L = e.cum[e.cum.length - 1];
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    const frame = laneFrame(e, st.twin);
    const age = streetAge(e);
    asphalt.ribbon(path, lo, hi, 0, {
      scale: ASPHALT_TILE,
      attrs: (lat) => ({
        aLane: [(lat - frame.base) / frame.width, frame.left, frame.right],
        aCurb: [lat - lo, hi - lat],
        aAge: age,
      }),
    });
    const [blvd, side] = streetOf(e);
    for (const sign of [1, -1]) {
      const edge = sign > 0 ? hi : lo;
      const a = edge,
        b = edge + sign * CURB;
      curb.ribbon(path, Math.min(a, b), Math.max(a, b), 0, { uv: "along", scale: CURB_TILE });
      const w0 = b + sign * blvd,
        w1 = w0 + sign * side;
      walk.ribbon(path, Math.min(w0, w1), Math.max(w0, w1), 0, {
        uv: "along",
        scale: 1.5,
        attrs: (lat) => ({ aWalk: (lat - w0) / (w1 - w0) }),
      });
    }
    // markings stay out of junctions and stop short of stop lines
    let from = trimAt(nodeR, legs, e.from),
      to = L - trimAt(nodeR, legs, e.to);
    if (e.control) to = Math.min(to, e.control.s_line - 0.6);
    if (st.twin?.control) from = Math.max(from, st.twin.cum[st.twin.cum.length - 1] - st.twin.control.s_line + 0.6);
    if (to - from > 2) {
      if (st.twin && ARTERIAL.has(e.cls)) {
        yellow.ribbon(path, -0.2, -0.08, 0, { from, to });
        yellow.ribbon(path, 0.08, 0.2, 0, { from, to });
      }
      laneDashes(white, e, from, to, path);
      utilityCuts(edgeChunk(e), e, from, to, crossingsOn.get(e.id));
      if (st.twin)
        laneDashes(
          white,
          st.twin,
          st.twin.cum[st.twin.cum.length - 1] - to,
          st.twin.cum[st.twin.cum.length - 1] - from,
        );
    }
  }

  // raised curbs: a 15 cm face along each side of the street between junctions (the flat curb
  // strip above is its top); they stop at the junction mouths
  for (const st of streets) {
    const e = st.edge;
    const L = e.cum[e.cum.length - 1];
    const from = trimAt(nodeR, legs, e.from) + 1.5,
      to = L - trimAt(nodeR, legs, e.to) - 1.5;
    if (to - from < 3) continue;
    const { curbFace, cover } = edgeChunk(e);
    const lo = e.asphalt[0] - GUTTER,
      hi = e.asphalt[1] + GUTTER;
    // storm drains in the gutter where the water runs off before each corner, clear of the stop line
    if (to - from > 8) {
      const twinL = st.twin ? st.twin.cum[st.twin.cum.length - 1] : 0;
      const right = Math.min(to - 2.5, e.control ? e.control.s_line - 2 : Infinity);
      const left = st.twin
        ? Math.max(from + 2.5, st.twin.control ? twinL - st.twin.control.s_line + 2 : -Infinity)
        : right;
      if (right > from + 1) drain(cover, e, right, hi - 0.3);
      if (left < to - 1) drain(cover, e, left, lo + 0.3);
    }
    // the curb drops flush to a ramp at a mid-block crosswalk, and to a letdown where a driveway
    // crosses it, on that side only
    const ramps = crossingsOn.get(e.id) ?? [];
    const letdowns = { 1: [], [-1]: [] };
    for (const d of driveways.get(e.id) ?? []) letdowns[d.side === "left" ? -1 : 1].push(d.s);
    for (const d of driveways.get(st.twin?.id) ?? []) letdowns[d.side === "left" ? 1 : -1].push(L - d.s);
    for (const [lat, sign] of [
      [hi, 1],
      [lo, -1],
    ]) {
      const dropped = (s) =>
        ramps.some((r) => Math.abs(r - s) < CURB_RAMP_M) || letdowns[sign].some((d) => Math.abs(d - s) < LETDOWN_M);
      let prev = null,
        prevS = from;
      for (let s0 = from; s0 <= to + 1e-6; s0 = Math.min(to, s0 + 2) + (s0 >= to ? 1 : 0)) {
        const p = pointAt(e.pts, e.cum, s0),
          h = headingAt(e.pts, e.cum, s0);
        const nx = Math.sin(h),
          ny = -Math.cos(h);
        const a = [p[0] + nx * lat, p[1] + ny * lat],
          b = [p[0] + nx * (lat + sign * CURB), p[1] + ny * (lat + sign * CURB)];
        if (prev && !dropped((s0 + prevS) / 2)) {
          const face = [-nx * sign, -ny * sign, 0]; // faces the road
          curbFace.quad(
            [prev.a[0], prev.a[1], 0],
            [a[0], a[1], 0],
            [a[0], a[1], 0.15],
            [prev.a[0], prev.a[1], 0.15],
            null,
            null,
            face,
          );
          curbFace.quad(
            [prev.a[0], prev.a[1], 0.15],
            [a[0], a[1], 0.15],
            [b[0], b[1], 0.15],
            [prev.b[0], prev.b[1], 0.15],
            null,
            null,
            [0, 0, 1],
          );
        }
        prev = { a, b };
        prevS = s0;
        if (s0 >= to) break;
      }
    }
  }

  // roundabouts: a disc of asphalt out to the ring's outer edge; the island is painted over it
  for (const rb of (map.roundabouts || new Map()).values()) {
    const { asphalt, islandCurb, island } = chunk([rb.x, rb.y]);
    asphalt.polygon(circle(rb.x, rb.y, rb.outer_r + GUTTER, 40), 0, { scale: 7 });
    if (rb.island_r > 0) islandCurb.polygon(circle(rb.x, rb.y, rb.island_r, 32), 0);
    if (rb.island_r > 0.3) island.polygon(circle(rb.x, rb.y, rb.island_r - 0.3, 32), 0, { scale: 14 });
  }

  // junction fills: hull of each leg's cross-section a little way out from the node (map/junctions.js,
  // which the driving checks count as road too)
  for (const { poly } of junctionFills(map)) chunk(poly[0]).asphalt.polygon(poly, 0, { scale: 7 });

  // stop lines and, at signals, crosswalks
  for (const e of map.edges.values()) {
    const c = e.control;
    if (!c) continue;
    const { white } = edgeChunk(e);
    const L = e.cum[e.cum.length - 1];
    const left = e.oneway ? e.asphalt[0] + 0.15 : 0.12,
      right = e.asphalt[1] + GUTTER - 0.1;
    if (c.type === "yield") {
      sharkTeeth(white, e, c.s_line, left, right - (e.parking ? e.parking[1] : 0));
      continue;
    }
    stopBar(white, e, c.s_line, left, right, c.type === "signal" ? 0.6 : 0.5);
    if (c.type === "signal" && c.s_line + 4.2 < L) {
      crosswalk(white, e, c.s_line + 1.0, c.s_line + 4.0);
      tactilePads(edgeChunk(e).tactile, e, c.s_line + 1.0, c.s_line + 4.0);
    }
  }
  // marked crosswalks between junctions (jev/osm/crossings.py): bars along the traffic, or two lines
  // across it, 3 m apart
  for (const c of map.crosswalks || []) {
    const e = map.edges.get(c.edge);
    if (!e) continue;
    const { white } = edgeChunk(e);
    if (c.markings === "lines")
      for (const s of [c.s - 1.5, c.s + 1.5]) stopBar(white, e, s, e.asphalt[0], e.asphalt[1], 0.3);
    else crosswalk(white, e, c.s - 1.5, c.s + 1.5);
    tactilePads(edgeChunk(e).tactile, e, c.s - 1.5, c.s + 1.5);
  }

  // Chunks share their layer materials, but cull independently in the view and shadow passes.
  const surfaces = {
    asphalt: [LAYER.asphalt, () => asphaltMaterial()],
    patch: [LAYER.patch, () => asphaltMaterial({ patch: true })],
    curb: [LAYER.curb, curbMaterial],
    walk: [LAYER.sidewalk, sidewalkMaterial],
    tactile: [
      LAYER.marking,
      () =>
        wetReflective(
          snowable(new THREE.MeshStandardMaterial({ map: tactileTexture(), roughness: 0.5 }), "paint"),
          0.5,
        ),
    ],
    islandCurb: [LAYER.islandCurb, curbMaterial],
    island: [
      LAYER.island,
      () =>
        snowable(
          withMacroVariation(new THREE.MeshStandardMaterial({ map: grassTexture(), roughness: 0.95 }), 0.06, 0.3),
          "grass",
        ),
    ],
    white: [LAYER.marking, () => paintMaterial(0xe6e6df)],
    yellow: [LAYER.marking, () => paintMaterial(0xe0b52c)],
    cover: [
      LAYER.marking,
      () =>
        wetReflective(
          snowable(
            new THREE.MeshStandardMaterial({ map: utilityCoverTexture(), roughness: 0.55, metalness: 0.45 }),
            "paint",
          ),
          0.6,
        ),
    ],
  };
  const materials = {};
  const layers = Object.entries(surfaces);
  for (const builders of chunks.values()) {
    for (const [surface, [layer, make]] of layers) {
      if (builders[surface].empty) continue;
      materials[surface] ??= make();
      add(group, builders[surface], materials[surface], layer);
    }
    if (!builders.curbFace.empty) {
      materials.curbFace ??= curbMaterial(0xbdbcb6);
      const faces = new THREE.Mesh(builders.curbFace.toGeometry(), materials.curbFace);
      faces.receiveShadow = true;
      faces.matrixAutoUpdate = false;
      group.add(faces);
    }
  }

  const signals = buildSignals(map, group);
  // Every regulatory sign's post is the same galvanised steel and every back the same grey, so all
  // of them merge into one post mesh and one back mesh for the map (a draw each, not one per kind).
  // Their printed faces (stop, crosswalk and each zone kind) share one atlas and one mesh.
  const hardware = { posts: [], backs: [], faces: [] };
  buildStopSigns(map, group, stopText, hardware);
  buildYieldSigns(map, group, hardware);
  buildCrosswalkSigns(map, group, hardware);
  buildZoneSigns(map, group, hardware);
  addMerged(group, hardware.posts, signPostMaterial(), true, "Sign posts");
  addMerged(group, hardware.backs, signBackMaterial(), true, "Sign backs");
  addSignFaces(group, hardware.faces);
  const streetLights = buildStreetLights(map, group);
  return { group, signals, streets, nodeR, legs, streetLights };
}

function curbMaterial(color = 0xb4b4b0) {
  const { normalMap, roughnessMap } = curbSurface();
  return snowable(
    new THREE.MeshStandardMaterial({
      map: curbTexture(),
      normalMap,
      roughnessMap,
      aoMap: roughnessMap,
      aoMapIntensity: 0.6,
      roughness: 0.85,
      color,
    }),
    "curb",
  );
}

// The road surface. `patch` is the darker, newer asphalt of a utility cut.
function asphaltMaterial({ patch = false } = {}) {
  const { normalMap, roughnessMap } = asphaltSurface();
  const material = new THREE.MeshStandardMaterial({
    map: asphaltTexture(),
    normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap,
    aoMap: roughnessMap,
    aoMapIntensity: 0.8,
    roughness: patch ? 0.86 : 0.92,
    metalness: 0,
    color: patch ? 0x9a9a9a : 0xffffff,
  });
  if (!patch) roadWear(material);
  return wetReflective(snowable(withMacroVariation(material, 0.05, 0.22), "asphalt"), 1);
}

// Wheel paths, crack sealing and gutter grime on the asphalt (see ROAD_ATTRIBUTES); the concrete
// gutter pan along each curb; a dark, glossy oil-drip stripe down the middle of each lane; each
// street's own age (new asphalt dark and smooth, old asphalt pale and grey with its stones showing);
// rainwater standing in the gutters; and in snow, tyre tracks worn through the snow in each lane
// while slush banks up in the gutters (SNOW_TRACK, read by snowable in weather.js).
function roadWear(material) {
  const cracks = crackSealTexture();
  const macro = macroTexture();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.crackMap = { value: cracks };
    shader.uniforms.wearMacro = { value: macro };
    shader.uniforms.roadWet = lighting.wet;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec3 aLane;\nattribute vec2 aCurb;\nattribute float aAge;\nvarying vec3 vLane;\nvarying vec2 vCurb;\nvarying float vAge;",
      )
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvLane = aLane;\nvCurb = aCurb;\nvAge = aAge;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_pars_fragment>",
        `#include <map_pars_fragment>
        uniform sampler2D crackMap, wearMacro;
        uniform float roadWet;
        varying vec3 vLane;
        varying vec2 vCurb;
        varying float vAge;
        // the two polished bands tyres wear in every lane, about 1.8 m apart (0 outside the lanes)
        float roadWheelPath() {
          float laneIn = step( - vLane.y - 0.001, vLane.x ) * step( vLane.x, vLane.z + 0.001 );
          float lanePos = fract( vLane.x );
          float wheelLeft = ( lanePos - 0.27 ) / 0.075, wheelRight = ( lanePos - 0.73 ) / 0.075;
          return laneIn * ( exp( - wheelLeft * wheelLeft ) + exp( - wheelRight * wheelRight ) );
        }
        // the share of the snow left in place: worn through in the wheel paths, banked in the gutters
        float roadSnowTrack() {
          float gutter = 1.0 - smoothstep( 0.2, 0.9, min( vCurb.x, vCurb.y ) );
          return ( 1.0 - 0.8 * min( roadWheelPath(), 1.0 ) ) * ( 1.0 + 0.7 * gutter );
        }
        #define SNOW_TRACK roadSnowTrack()`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float wheelPath = roadWheelPath();
        float laneIn = step( - vLane.y - 0.001, vLane.x ) * step( vLane.x, vLane.z + 0.001 );
        float lanePos = fract( vLane.x );
        // (older streets have cracked and been sealed more; a newly paved one hardly at all)
        float crackSeal = texture2D( crackMap, vMapUv * ${(ASPHALT_TILE / CRACK_TILE).toFixed(5)} ).r * smoothstep( 0.1, 0.7, vAge );
        float curbDist = min( vCurb.x, vCurb.y );
        float gutterGrime = 1.0 - smoothstep( 0.05, 0.6, curbDist );
        // the gutter pan: a strip of concrete along the curb, with a crisp seam where the asphalt meets it
        float panW = fwidth( curbDist ) + 1e-4;
        float gutterPan = 1.0 - smoothstep( ${GUTTER.toFixed(2)} - panW, ${GUTTER.toFixed(2)} + panW, curbDist );
        float stone = dot( diffuseColor.rgb, vec3( 0.333 ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.56, 0.55, 0.52 ) * ( 0.75 + 0.6 * stone ), gutterPan );
        // drips from engines and exhausts down the middle of each lane, broken up along it
        float dripAt = ( lanePos - 0.5 ) / 0.09;
        float dripBreak = smoothstep( 0.35, 0.65, texture2D( wearMacro, vMapUv * 0.9 ).r );
        float oilDrip = laneIn * exp( - dripAt * dripAt ) * dripBreak * ( 1.0 - gutterPan );
        // age: new surface dark and even, old surface paler and greyer, with more stone showing
        vec3 aged = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.333 ) ) ), 0.35 ) * 1.14;
        diffuseColor.rgb = mix( diffuseColor.rgb * 0.84, aged, clamp( vAge, 0.0, 1.0 ) * ( 1.0 - gutterPan ) );
        diffuseColor.rgb *= ( 1.0 - 0.08 * wheelPath ) * ( 1.0 - 0.55 * crackSeal ) * ( 1.0 - 0.16 * gutterGrime ) * ( 1.0 - 0.14 * oilDrip );
        // rain runs off the crown and stands along the curb
        float ponding = roadWet * ( 1.0 - smoothstep( 0.15, 0.75, curbDist ) ) * smoothstep( 0.3, 0.6, texture2D( wearMacro, vMapUv * 0.35 + 0.2 ).r );
        diffuseColor.rgb *= 1.0 - 0.22 * ponding;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor *= ( 1.0 - 0.22 * wheelPath ) * ( 1.0 - 0.45 * crackSeal ) * ( 1.0 - 0.25 * oilDrip ) * ( 1.0 - 0.1 * ( 1.0 - vAge ) );
        roughnessFactor = mix( roughnessFactor, 0.88, gutterPan * ( 1.0 - roadWet ) );
        roughnessFactor = mix( roughnessFactor, 0.04, ponding );`,
      );
  };
  material.customProgramCacheKey = () => "road-wear-v2";
  return material;
}

// The sidewalk: concrete slabs a little different in tint one from the next, scattered dark
// stains, puddles in the slab hollows when wet, and in snow a trodden line down the middle (aWalk)
// where people walk.
function sidewalkMaterial() {
  const { normalMap, roughnessMap } = concreteSurface();
  const material = new THREE.MeshStandardMaterial({
    map: concreteTexture(),
    normalMap,
    roughnessMap,
    aoMap: roughnessMap,
    aoMapIntensity: 0.7,
    roughness: 0.9,
  });
  const macro = macroTexture();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.walkMacro = { value: macro };
    shader.uniforms.walkWet = lighting.wet;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aWalk;\nvarying float vWalk;\nvarying vec2 vWalkXZ;",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvWalk = aWalk;\nvWalkXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_pars_fragment>",
        `#include <map_pars_fragment>
        uniform sampler2D walkMacro;
        uniform float walkWet;
        varying float vWalk;
        varying vec2 vWalkXZ;
        float walkHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
        float roadSnowTrack() {
          float tread = ( vWalk - 0.5 ) / 0.2;
          return 1.0 - 0.6 * exp( - tread * tread );
        }
        #define SNOW_TRACK roadSnowTrack()`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        // each 1.5 m slab poured on its own day
        float slab = walkHash( vec2( floor( vMapUv.x ), floor( vMapUv.y * 0.25 ) ) + 0.5 );
        diffuseColor.rgb *= 0.93 + 0.12 * slab;
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.02, 1.0, 0.95 ), step( 0.8, slab ) );
        // gum and drip stains
        vec2 stainCell = floor( vWalkXZ / 0.9 );
        vec2 stainAt = fract( vWalkXZ / 0.9 ) - 0.5 - ( vec2( walkHash( stainCell + 3.0 ), walkHash( stainCell + 7.0 ) ) - 0.5 ) * 0.6;
        float stain = step( 0.86, walkHash( stainCell ) ) * ( 1.0 - smoothstep( 0.03, 0.09 + 0.08 * walkHash( stainCell + 11.0 ), length( stainAt ) ) );
        diffuseColor.rgb *= 1.0 - 0.35 * stain;
        // rain stands in the hollows of old slabs
        float walkPuddle = walkWet * smoothstep( 0.62, 0.7, texture2D( walkMacro, vWalkXZ * 0.11 ).r * 0.7 + slab * 0.3 );
        diffuseColor.rgb *= 1.0 - 0.25 * walkPuddle;`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix( roughnessFactor, 0.05, walkPuddle );`,
      );
  };
  material.customProgramCacheKey = () => "sidewalk-wear-v1";
  return wetReflective(snowable(withMacroVariation(material, 0.07, 0.15), "concrete"), 0.35);
}

// A tactile warning plate at both kerbs of a signal's crosswalk, from the gutter line into the
// kerb ramp, as long as the crossing is wide.
function tactilePads(builder, e, s0, s1) {
  const s = (s0 + s1) / 2,
    len = s1 - s0 - 0.6;
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  if (!p || !Number.isFinite(h) || !(len > 0.5)) return;
  const rx = Math.sin(h),
    ry = -Math.cos(h);
  for (const lat of [e.asphalt[1] + GUTTER + TACTILE_DEPTH_M / 2, e.asphalt[0] - GUTTER - TACTILE_DEPTH_M / 2])
    builder.rect(p[0] + rx * lat, p[1] + ry * lat, h, len, TACTILE_DEPTH_M);
}

// Lane paint wears through in patches where traffic crosses it, showing the asphalt beneath.
function wornPaint(material) {
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.paintWearMap = { value: macroTexture() };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPaintXZ;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvPaintXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform sampler2D paintWearMap;\nvarying vec2 vPaintXZ;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float paintWear = smoothstep( 0.5, 0.78, texture2D( paintWearMap, vPaintXZ * 0.31 ).r * 0.65 + texture2D( paintWearMap, vPaintXZ * 1.9 + 0.17 ).r * 0.35 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1 ), paintWear * 0.6 );`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.9, paintWear * 0.6 );",
      );
  };
  material.customProgramCacheKey = () => `worn-paint-${prevKey}`;
  return material;
}

export function paintMaterial(color) {
  return wetReflective(snowable(wornPaint(new THREE.MeshStandardMaterial({ color, roughness: 0.6 })), "paint"), 0.7);
}

// A storm-drain grate in the gutter: 0.9 m along the curb, 0.5 m across, on the left half of the
// utility cover texture.
function drain(cover, e, s, lat) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  if (!p || !Number.isFinite(h)) return;
  const c = Math.cos(h),
    sn = Math.sin(h);
  const P = (a, b) => [p[0] + a * c + (lat + b) * sn, p[1] + a * sn - (lat + b) * c, 0];
  cover.quad(
    P(-0.45, -0.25),
    P(0.45, -0.25),
    P(0.45, 0.25),
    P(-0.45, 0.25),
    [
      [0.02, 0.04],
      [0.48, 0.04],
      [0.48, 0.96],
      [0.02, 0.96],
    ],
    null,
    [0, 0, 1],
  );
}

// Manhole lids in the first lane every so often, and on some streets a patched utility trench,
// placed by hash so every load matches; both keep clear of mid-block crosswalks.
function utilityCuts({ cover, patch }, e, from, to, crossings = []) {
  const L = to - from;
  if (L < 24 || !(e.lane_offsets?.length > 0)) return;
  const clear = (s, r) => crossings.every((c) => Math.abs(c - s) > r + 3);
  const lat = e.lane_offsets[0];
  for (let k = 0, n = Math.floor(L / 70) + 1; k < n; k++) {
    if (hash01(e.id, 300 + k) < 0.35) continue;
    const s = from + 10 + ((k + 0.25 + 0.5 * hash01(e.id, 320 + k)) / n) * (L - 20);
    const p = pointAt(e.pts, e.cum, s);
    if (p && clear(s, 0.4))
      cover.disc(
        p[0] + Math.sin(headingAt(e.pts, e.cum, s)) * lat,
        p[1] - Math.cos(headingAt(e.pts, e.cum, s)) * lat,
        0.34,
        0,
        { segments: 20, uvRect: [0.52, 0.02, 0.46, 0.96] },
      );
  }
  if (hash01(e.id, 340) < 0.3 && L > 30) {
    const len = 1.6 + 1.6 * hash01(e.id, 341),
      wid = 1 + 0.9 * hash01(e.id, 342);
    const s = from + 8 + hash01(e.id, 343) * (L - 16 - len);
    const lo = e.asphalt[0] + 0.4,
      hi = e.asphalt[1] - 0.4 - wid;
    if (hi <= lo || !clear(s + len / 2, len / 2)) return;
    const l0 = lo + hash01(e.id, 344) * (hi - lo);
    const corner = (ds, dl) => {
      const q = pointAt(e.pts, e.cum, s + ds),
        h = headingAt(e.pts, e.cum, s + ds);
      return [q[0] + Math.sin(h) * dl, q[1] - Math.cos(h) * dl];
    };
    patch.polygon([corner(0, l0), corner(0, l0 + wid), corner(len, l0 + wid), corner(len, l0)], 0, {
      scale: ASPHALT_TILE,
    });
  }
}

// Sign faces are retroreflective: at night they shine back the headlights, so they stay legible.
function retroreflective(material, day = 0.05, night = 0.45) {
  if (material.map) {
    material.emissive.setRGB(1, 1, 1);
    material.emissiveMap = material.map;
  } else material.emissive.copy(material.color);
  return glowsAtNight(material, day, night);
}

// (a feature that paints the road adds its marking the same way)
export { add as addGroundMesh };
function add(group, builder, material, order) {
  if (builder.empty) return;
  const mesh = new THREE.Mesh(builder.toGeometry(), material);
  groundLayer(mesh, order);
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
}

// White dashes between same-direction lanes (3 m paint, 6 m gap), turning into a solid line for the
// last APPROACH_SOLID meters before a signal's stop line, where changing lanes is discouraged.
export function laneDashes(white, e, from, to, path = e.lanes > 1 ? new RibbonPath(e.pts) : null) {
  const solid = e.control?.type === "signal" ? Math.max(from, to - APPROACH_SOLID) : to;
  for (let i = 1; i < e.lanes; i++) {
    const lat = (e.lane_offsets[i - 1] + e.lane_offsets[i]) / 2;
    for (let s = from + 1; s + 3 <= solid; s += 9)
      white.ribbon(path, lat - 0.075, lat + 0.075, 0, { from: s, to: s + 3 });
    if (to - solid > 1) white.ribbon(path, lat - 0.075, lat + 0.075, 0, { from: solid, to });
  }
}

function stopBar(white, e, s, left, right, thickness) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const mid = (left + right) / 2;
  white.rect(p[0] + Math.sin(h) * mid, p[1] - Math.cos(h) * mid, h, thickness, right - left);
}

// A regular polygon approximating a circle, counter-clockwise.
function circle(cx, cy, r, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

// Yield line: a row of white triangles across the lane, each pointing at the approaching driver.
function sharkTeeth(white, e, s, left, right) {
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const fx = Math.cos(h),
    fy = Math.sin(h),
    rx = Math.sin(h),
    ry = -Math.cos(h);
  const base = 0.55,
    depth = 0.6;
  for (let lat = left + 0.15; lat + base <= right; lat += base + 0.25) {
    const a = [p[0] + rx * lat, p[1] + ry * lat],
      b = [p[0] + rx * (lat + base), p[1] + ry * (lat + base)];
    const tip = [p[0] + rx * (lat + base / 2) - fx * depth, p[1] + ry * (lat + base / 2) - fy * depth];
    white.polygon([a, tip, b], 0);
  }
}

// Continental crosswalk: bars parallel to traffic across the whole roadway.
function crosswalk(white, e, s0, s1) {
  const s = (s0 + s1) / 2,
    len = s1 - s0;
  const p = pointAt(e.pts, e.cum, s),
    h = headingAt(e.pts, e.cum, s);
  const lo = e.asphalt[0],
    hi = e.asphalt[1];
  const rx = Math.sin(h),
    ry = -Math.cos(h);
  for (let lat = lo + 0.5; lat <= hi - 0.3; lat += 1.2) {
    white.rect(p[0] + rx * lat, p[1] + ry * lat, h, len, 0.55);
  }
}

// Place a geometry at sim (x, y, z) turned to heading h; local +x = heading, +z = right of it.
function placement(x, y, z, h) {
  return new THREE.Matrix4().compose(
    toThree(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(Y_AXIS, h),
    new THREE.Vector3(1, 1, 1),
  );
}
function placed(geo, matrix, local = null) {
  return geo.clone().applyMatrix4(local ? matrix.clone().multiply(local) : matrix);
}
const T = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

const metal = () => new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.45, metalness: 0.7 });

// Far-side mast arms: a pole on the far right corner of each approach with one head over each lane,
// the Vancouver style of yellow heads on black backplates. At a junction with an advance green
// (sim/signals.js) each approach's heads light on their own, and where it shows as a left arrow the
// head over the approach's left lane has two more sections below: a yellow arrow and a green arrow.
// Where it shows as a flashing green, the green ball blinks.
function buildSignals(map, group) {
  const approaches = sceneryFor(map).signals;
  if (!approaches.length) return { set() {}, setPed() {} };
  const pole = new THREE.CylinderGeometry(0.13, 0.17, 6.4, 12).translate(0, 3.2, 0);
  const arm = (len) => new THREE.CylinderGeometry(0.07, 0.1, len, 8).rotateX(Math.PI / 2).translate(0, 6.1, -len / 2);
  const housing = new THREE.BoxGeometry(0.36, 1.08, 0.4);
  const backplate = new THREE.BoxGeometry(0.03, 1.42, 0.78);
  const hanger = new THREE.BoxGeometry(0.06, 0.4, 0.06);
  const hood = new THREE.BoxGeometry(0.22, 0.03, 0.34);
  const poles = [],
    housings = [],
    plates = [];
  // pedestrian heads: on each far-corner pole, facing back across the cross street, for people
  // walking alongside this approach's traffic
  const pedHousing = new THREE.BoxGeometry(0.22, 0.42, 0.36);
  const pedestrianHeads = new Map(); // "inter|group" -> pedestrian head instances
  const vehicleHeads = new Map(); // "inter|head" -> mast approaches (head: the group, or "@edge")
  const colors = [0xff2a1a, 0xffb21a, 0x1aff8c, 0xffb21a, 0x1aff8c];
  const arrowHousing = new THREE.BoxGeometry(0.36, 0.72, 0.4);
  const arrowPlate = new THREE.BoxGeometry(0.03, 0.72, 0.78);
  const lens = new THREE.CircleGeometry(0.135, 20).rotateY(-Math.PI / 2);
  const balls = new SignalBatch(
    "Traffic signal lenses",
    lens,
    signalLensMaterial({ color: 0x1a1a1a, roughness: 0.3, colorLens: true }),
  );
  const arrows = new SignalBatch(
    "Traffic signal arrows",
    lens.clone(),
    signalLensMaterial({ color: 0x1a1a1a, roughness: 0.3, texture: leftArrowTexture() }),
  );
  const pedLens = new THREE.PlaneGeometry(0.3, 0.3).rotateY(-Math.PI / 2);
  const walks = new SignalBatch(
    "Pedestrian walk signals",
    pedLens,
    signalLensMaterial({ color: 0x111111, roughness: 0.4, texturedFace: true, texture: walkSignalTexture() }),
  );
  const hands = new SignalBatch(
    "Pedestrian hand signals",
    pedLens.clone(),
    signalLensMaterial({ color: 0x111111, roughness: 0.4, texturedFace: true, texture: handSignalTexture() }),
  );
  const glowMaterial = signalGlowMaterial();
  function at(matrix, x, y, z) {
    return matrix.clone().multiply(T(x, y, z));
  }
  for (const { inter, a, e, heading: h, poleLat, x: px, y: py } of approaches) {
    const matrix = placement(px, py, 0, h);
    const adv = inter.plan?.advance,
      head = adv ? `@${a.edge}` : a.group;
    const hasArrow = adv?.style === "arrow" && adv.edge === a.edge;
    const pedKey = `${inter.id}|${a.group}`;
    if (!pedestrianHeads.has(pedKey)) pedestrianHeads.set(pedKey, []);
    const position = at(matrix, -0.305, 2.75, 0.3);
    const walk = walks.add(position, 0xf4f6ff, -1);
    const hand = hands.add(position, 0xff8a1e, 0);
    pedestrianHeads.get(pedKey).push({ walk, hand });
    housings.push(placed(pedHousing, matrix, T(-0.19, 2.75, 0.3)));
    const lanes = e.lane_offsets.slice(0, 3);
    poles.push(placed(pole, matrix));
    if (lanes.length) {
      const reach = poleLat - Math.min(...lanes) + 0.6;
      const mast = arm(reach);
      poles.push(placed(mast, matrix));
      mast.dispose();
    }
    const heads = lanes.map((off) => poleLat - off);
    heads.push(0.35); // a second head on the pole, at eye level
    const key = `${inter.id}|${head}`;
    if (!vehicleHeads.has(key)) vehicleHeads.set(key, []);
    const lamps = [];
    // Additive glows can share draws along a mast, but must sort at that mast's depth
    // relative to glass and weather, even when other signals are much closer or farther away.
    const glows = new SignalBatch("Traffic signal glows", new THREE.PlaneGeometry(1, 1), glowMaterial);
    heads.forEach((dz, i) => {
      const onPole = i === heads.length - 1;
      const y = onPole ? 3.4 : 5.25,
        z = onPole ? -0.35 : -dz;
      const x = onPole ? -0.2 : 0;
      housings.push(placed(housing, matrix, T(x, y, z)));
      plates.push(placed(backplate, matrix, T(x + 0.2, y, z)));
      if (!onPole) poles.push(placed(hanger, matrix, T(x, 5.9, z)));
      // (the left arrow: under the head over the left lane)
      const withArrow = hasArrow && i === 0;
      if (withArrow) {
        housings.push(placed(arrowHousing, matrix, T(x, y - 0.9, z)));
        plates.push(placed(arrowPlate, matrix, T(x + 0.2, y - 0.9, z)));
      }
      for (let k = 0; k < (withArrow ? 5 : 3); k++) {
        const ly = y + 0.34 - k * 0.34;
        housings.push(placed(hood, matrix, T(x - 0.28, ly + 0.15, z)));
        const arrow = k >= 3;
        const batch = arrow ? arrows : balls;
        const index = batch.add(at(matrix, x - 0.185, ly, z), colors[k], 0.04);
        const position = new THREE.Vector3(x - 0.3, ly, z).applyMatrix4(matrix);
        const size = arrow ? 0.7 : 1.1;
        const glow = glows.add(new THREE.Matrix4().makeScale(size, size, size).setPosition(position), colors[k], 0);
        lamps.push({ bit: 1 << k, batch, index, glow });
      }
    });
    const glowMesh = glows.mount(group, false);
    glowMesh.visible = false;
    vehicleHeads.get(key).push({ lamps, glows, glowMesh, mask: hasArrow ? 0b11111 : 0b00111 });
  }
  // (named, so a render profile says what each merged mesh is)
  addMerged(group, poles, metal(), true, "Signal poles");
  addMerged(
    group,
    housings,
    new THREE.MeshStandardMaterial({ color: 0xd7a91e, roughness: 0.55, metalness: 0.1 }),
    true,
    "Signal housings",
  );
  addMerged(
    group,
    plates,
    new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.7 }),
    true,
    "Signal backplates",
  );
  for (const batch of [balls, arrows, walks, hands]) batch.mount(group);
  const last = new Map();
  const pedestrians = new Map();
  return {
    // the pedestrian heads: walk, flashing hand, or a steady hand, for each group's side
    setPed(intersectionId, pedByGroup, t = 0) {
      const blink = t % 1 < 0.55;
      for (const g of ["A", "B"]) {
        const state = pedByGroup[g];
        const key = `${intersectionId}|${g}`;
        const shown = state === "walk" ? 1 : state === "dont" || (state === "flash" && blink) ? 2 : 0;
        if ((pedestrians.get(key) ?? 0) === shown) continue;
        const heads = pedestrianHeads.get(key);
        if (!heads) continue;
        pedestrians.set(key, shown);
        for (const { walk, hand } of heads) {
          // The faces share a plane. Hide the other face and retain the unlit hand face in the dark.
          walks.setStrength(walk, shown === 1 ? 3 : -1);
          hands.setStrength(hand, shown === 1 ? -1 : shown === 2 ? 3 : 0);
        }
      }
    },
    // `phases`: what each group shows ({ A, B }), or at a junction with an advance green, each
    // approach ("@<edge>": sim/signals.js approachPhase), "dark" while its lights are out
    // (sim/outage.js); `t` blinks a flashing green
    set(intersectionId, phases, t = 0) {
      const blink = t % 1 < 0.5;
      for (const [head, state] of Object.entries(phases)) {
        if (head === "u") continue;
        const key = `${intersectionId}|${head}`;
        const shown = Object.hasOwn(FLASH_MASKS, state)
          ? blink
            ? FLASH_MASKS[state]
            : 0
          : Object.hasOwn(SIGNAL_MASKS, state)
            ? SIGNAL_MASKS[state]
            : state
              ? 0
              : SIGNAL_MASKS.red;
        const previous = last.get(key) ?? 0;
        if (previous === shown) continue;
        last.set(key, shown);
        for (const { lamps, glows, glowMesh, mask } of vehicleHeads.get(key) ?? []) {
          if ((previous & mask) === (shown & mask)) continue;
          glowMesh.visible = (shown & mask) !== 0;
          for (const { bit, batch, index, glow } of lamps) {
            if ((previous & bit) === (shown & bit)) continue;
            const on = (shown & bit) !== 0;
            batch.setStrength(index, on ? 5 : 0.04);
            glows.setStrength(glow, on ? 1 : 0);
          }
        }
      }
    },
  };
}

const signPostMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.4, metalness: 0.8 });
const signBackMaterial = () => new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.5, metalness: 0.6 });

function addMerged(group, geos, material, shadow = true, name = "") {
  if (!geos.length) {
    material.dispose();
    return;
  }
  const geometry = mergeGeometries(geos);
  for (const source of geos) source.dispose();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  group.add(mesh);
}

function octagon(r, facing) {
  // in the local YZ plane facing -x (facing = -1) or +x (+1); u runs along +z seen from the front
  const pos = [0, 0, 0],
    uv = [0.5, 0.5],
    idx = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pos.push(0, Math.sin(a) * r, -facing * Math.cos(a) * r);
    uv.push(0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2);
  }
  for (let i = 0; i < 8; i++) idx.push(0, 1 + i, 1 + ((i + 1) % 8));
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildStopSigns(map, group, text = "STOP", hardware = null) {
  const signs = sceneryFor(map).stopSigns;
  if (!signs.length) return;
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.35, 8).translate(0, 1.175, 0);
  const face = octagon(0.38, -1).translate(-0.07, 2.25, 0);
  const back = octagon(0.38, 1).translate(-0.06, 2.25, 0);
  const poles = [],
    faces = [],
    backs = [];
  for (const { x, y, heading: h } of signs) {
    const matrix = placement(x, y, 0, h);
    poles.push(placed(pole, matrix));
    faces.push(placed(face, matrix));
    backs.push(placed(back, matrix));
  }
  addHardware(group, hardware, poles, backs);
  addFaces(group, hardware, stopSignTexture(text), faces, "Stop sign faces");
  for (const g of [pole, face, back]) g.dispose();
}

// A kind of sign's printed faces join the map's atlas mesh, or get a mesh of their own without it.
function addFaces(group, hardware, texture, geos, name, extra = {}) {
  if (hardware) {
    if (geos.length) hardware.faces.push({ texture, geos });
    return;
  }
  addMerged(
    group,
    geos,
    retroreflective(new THREE.MeshStandardMaterial({ map: texture, roughness: 0.45, ...extra })),
    true,
    name,
  );
}

// The printed faces of every kind of sign drawn into one atlas, a 256-texel cell each (the
// crosswalk's 128-texel face scaled up), and merged into one cut-out mesh: one draw a pass for every
// stop, crosswalk and zone sign on the map instead of one per kind. The faces keep their own
// shapes, so the cut-out only trims each face's own transparent corners.
export const SIGN_CELL = 256;
export function signFaceAtlas(textures) {
  const n = textures.length;
  const cols = n <= 1 ? 1 : n <= 2 ? 2 : 4;
  const rows = THREE.MathUtils.ceilPowerOfTwo(Math.ceil(n / cols));
  const canvas = document.createElement("canvas");
  canvas.width = cols * SIGN_CELL;
  canvas.height = rows * SIGN_CELL;
  const ctx = canvas.getContext("2d");
  const rects = new Map();
  textures.forEach((texture, i) => {
    const x = (i % cols) * SIGN_CELL,
      y = Math.floor(i / cols) * SIGN_CELL;
    ctx.drawImage?.(texture.image, x, y, SIGN_CELL, SIGN_CELL);
    // (half a texel in from the cell's edge, so filtering stays on this face)
    rects.set(texture, [
      (x + 0.5) / canvas.width,
      1 - (y + SIGN_CELL - 0.5) / canvas.height,
      (x + SIGN_CELL - 0.5) / canvas.width,
      1 - (y + 0.5) / canvas.height,
    ]);
  });
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = Math.max(1, ...textures.map((t) => t.anisotropy ?? 1));
  return { texture: atlas, rects };
}

// `faces`: [{ texture, geos }], each face's geometries placed and textured over the whole texture.
function addSignFaces(group, faces) {
  if (!faces.length) return;
  const textures = [...new Set(faces.map((f) => f.texture))];
  const { texture, rects } = signFaceAtlas(textures);
  const geos = [];
  for (const face of faces) {
    const [u0, v0, u1, v1] = rects.get(face.texture);
    for (const g of face.geos) {
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
      geos.push(g);
    }
  }
  const material = retroreflective(new THREE.MeshStandardMaterial({ map: texture, alphaTest: 0.5, roughness: 0.45 }));
  addMerged(group, geos, material, true, "Sign faces");
}

// A sign's posts and backs join the map's shared hardware meshes, or get their own without them.
function addHardware(group, hardware, posts, backs) {
  if (hardware) {
    hardware.posts.push(...posts);
    hardware.backs.push(...backs);
    return;
  }
  addMerged(group, posts, signPostMaterial(), true, "Sign posts");
  addMerged(group, backs, signBackMaterial(), true, "Sign backs");
}

// Crosswalk signs at marked crosswalks between junctions (map/scenery.js places them): a square
// sign on a post at the curb, facing the traffic coming toward the crosswalk.
function buildCrosswalkSigns(map, group, hardware = null) {
  const signs = sceneryFor(map).crosswalkSigns;
  if (!signs.length) return;
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.5, 8).translate(0, 1.25, 0);
  const face = new THREE.PlaneGeometry(0.6, 0.6).rotateY(-Math.PI / 2).translate(-0.07, 2.25, 0);
  const back = new THREE.PlaneGeometry(0.6, 0.6).rotateY(Math.PI / 2).translate(-0.06, 2.25, 0);
  const poles = [],
    faces = [],
    backs = [];
  for (const { x, y, heading: h } of signs) {
    const matrix = placement(x, y, 0, h);
    poles.push(placed(pole, matrix));
    faces.push(placed(face, matrix));
    backs.push(placed(back, matrix));
  }
  addHardware(group, hardware, poles, backs);
  addFaces(group, hardware, crosswalkSignTexture(), faces, "Crosswalk sign faces");
  for (const g of [pole, face, back]) g.dispose();
}

// School and playground zone signs where each zone starts and ends (map/scenery.js places them): a
// square face on a post at the curb, facing the traffic going into the zone, one mesh per sign face.
function buildZoneSigns(map, group, hardware = null) {
  const signs = sceneryFor(map).zoneSigns;
  if (!signs.length) return;
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.6, 8).translate(0, 1.3, 0);
  const face = new THREE.PlaneGeometry(0.8, 0.8).rotateY(-Math.PI / 2).translate(-0.07, 2.3, 0);
  const back = new THREE.PlaneGeometry(0.62, 0.62).rotateY(Math.PI / 2).translate(-0.06, 2.3, 0);
  const poles = [],
    backs = [],
    faces = new Map();
  for (const { x, y, heading: h, kind, end } of signs) {
    const matrix = placement(x, y, 0, h);
    poles.push(placed(pole, matrix));
    backs.push(placed(back, matrix));
    const key = `${kind}:${end}`;
    if (!faces.has(key)) faces.set(key, []);
    faces.get(key).push(placed(face, matrix));
  }
  for (const [key, geos] of faces) {
    const [kind, end] = key.split(":");
    addFaces(group, hardware, zoneSignTexture(kind, end === "true"), geos, "Zone sign faces", {
      transparent: true,
      alphaTest: 0.5,
    });
  }
  addHardware(group, hardware, poles, backs);
  for (const g of [pole, face, back]) g.dispose();
}

// Yield signs at roundabout entries: a white inverted triangle with a red border, on a post at the
// right curb just before the yield line. The face is one triangle printed from the sign-face atlas
// (one draw for every sign's face, not a red and a white mesh), with a grey back like the others.
function buildYieldSigns(map, group, hardware = null) {
  const signs = sceneryFor(map).yieldSigns;
  if (!signs.length) return;
  const r = 0.45;
  // in the local YZ plane, point down, facing -x (the traffic) or +x (a back); u runs along +z seen
  // from the front, as on the other faces
  const tri = (x, facing) => {
    const { u, v, r: R } = YIELD_FACE;
    const g = new THREE.BufferGeometry();
    const corners = [
      [0, -r, 0, u, v - R],
      [0, r / 2, r * 0.866, u + 0.866 * R, v + R / 2],
      [0, r / 2, -r * 0.866, u - 0.866 * R, v + R / 2],
    ];
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        corners.flatMap((c) => c.slice(0, 3)),
        3,
      ),
    );
    g.setAttribute(
      "uv",
      new THREE.Float32BufferAttribute(
        corners.flatMap((c) => c.slice(3)),
        2,
      ),
    );
    g.setIndex(facing < 0 ? [0, 1, 2] : [0, 2, 1]);
    g.computeVertexNormals();
    return g.translate(x, 2.2, 0);
  };
  const pole = new THREE.CylinderGeometry(0.035, 0.035, 2.3, 8).translate(0, 1.15, 0);
  const face = tri(-0.07, -1);
  const back = tri(-0.06, 1);
  const poles = [],
    faces = [],
    backs = [];
  for (const { x, y, heading: h } of signs) {
    const matrix = placement(x, y, 0, h);
    poles.push(placed(pole, matrix));
    faces.push(placed(face, matrix));
    backs.push(placed(back, matrix));
  }
  addHardware(group, hardware, poles, backs);
  addFaces(group, hardware, yieldSignTexture(), faces, "Yield sign faces");
  for (const g of [pole, face, back]) g.dispose();
}
