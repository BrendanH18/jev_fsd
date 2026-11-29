// Street and yard trees, instanced per chunk. Broadleaf crowns use outward normals from the crown
// center so light wraps the volume; alpha-tested cards cast dappled shadows and sway in the vertex
// shader. Conifers are stacked drooping needle tiers.

import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { sceneryFor } from "../map/scenery.js";
import { GeoBuilder, hash01 } from "./geo.js";
import { snowable } from "./weather.js";
import { lighting } from "./atmosphere.js";
import { leafTexture, needleTexture, barkTexture, concreteTexture, LEAF_CUTOFF } from "./textures.js";
import { chunkLOD } from "./lod.js";
import { BatchCells, BatchLOD, multiDrawAvailable } from "./batching.js";
import { LAYER, groundLayer } from "./scene.js";
import { inWater, waterBodies } from "./water.js";

const CHUNK = 180;
const LEAF = [0x4d7a2e, 0x5a8a34, 0x668f3a, 0x42692c, 0x6f9440, 0x547f31, 0x5b7a2f];
const PLUM = 0x7a3c4c; // purple-leaf plums line many Vancouver side streets
const NEEDLE = [0x33502f, 0x2d4a36, 0x3b5a3c];
const VARIANTS = 3;
// Late September: a share of the broadleaf trees has begun to turn, each part of the way to its
// autumn colour (maples to red and orange, others to yellow), and drops leaves beneath it.
export const AUTUMN_SHARE = 0.2;
const AUTUMN = [0xd2a12a, 0xc8781f, 0xb5401f, 0xd9b545, 0x9c3a24];

// A broadleaf tree's crown tint and how far it has turned (0 still green).
export function crownTint(t) {
  const base = new THREE.Color(t.kind === "plum" ? PLUM : LEAF[Math.floor(hash01(t.key, 25) * LEAF.length)]);
  base.multiplyScalar(0.9 + hash01(t.key, 27) * 0.2);
  let turned = 0;
  if (t.kind === "leaf" && hash01(t.key, 28) < AUTUMN_SHARE) {
    turned = 0.35 + 0.55 * hash01(t.key, 29);
    base.lerp(new THREE.Color(AUTUMN[Math.floor(hash01(t.key, 30) * AUTUMN.length)]), turned);
  }
  return { color: base, turned };
}

// A unit crown (radius ~1, centered on the origin) of leaf cards around a core. Distant crowns
// have fewer, larger cards, so they keep the same leaf cover with fewer triangles.
function crownGeometry(seed, count = 150, cardScale = 1) {
  const rnd = mulberry(seed * 7919 + 13);
  const cards = [];
  for (let i = 0; i < count; i++) {
    // points biased toward the surface of a slightly flattened, lumpy ellipsoid
    const u = rnd() * 2 - 1,
      th = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    const dir = new THREE.Vector3(r * Math.cos(th), u * 0.85, r * Math.sin(th));
    const lump = 0.8 + 0.25 * Math.sin(th * 3 + seed) * Math.cos(u * 4 + seed);
    const depth = 0.55 + 0.45 * rnd() ** 0.5;
    // larger cards sit a little deeper, so the crown's silhouette keeps its size
    const c = dir.clone().multiplyScalar((lump * depth) / Math.sqrt(cardScale));
    const size = (0.55 + rnd() * 0.35) * cardScale;
    const g = new THREE.PlaneGeometry(size, size);
    g.rotateX(rnd() * Math.PI);
    g.rotateY(rnd() * Math.PI * 2);
    g.rotateZ(rnd() * Math.PI);
    g.translate(c.x, c.y, c.z);
    // crown-space normals: out from the center, a little toward the card's own position
    const pos = g.attributes.position,
      nrm = g.attributes.normal;
    for (let k = 0; k < pos.count; k++) {
      const n = new THREE.Vector3(pos.getX(k), pos.getY(k) * 1.2, pos.getZ(k)).normalize();
      nrm.setXYZ(k, n.x, n.y, n.z);
    }
    cards.push(g);
  }
  return mergeGeometries(cards, false);
}

// The crown's dark interior, so gaps between cards read as shade rather than sky.
function coreGeometry(seed, detail = 2) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 0.5 + 0.12 * hash01(i, seed);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.82, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(p.count * 2), 2));
  return g;
}

// The core used to be a smooth, evenly lit ball that showed through every gap as a dark sphere.
// Texture it with the leaf clusters themselves (projected along the three axes, so the
// icosphere needs no UV seams): leaves where the card is opaque, deep shade between them.
function leafyCore(material, leafMap) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.coreLeaves = { value: leafMap };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCorePos;\nvarying vec3 vCoreNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCorePos = position;\nvCoreNormal = normal;");
    shader.fragmentShader = shader.fragmentShader
      // The leaf card texture clamps at its edges; tile it here, with gradients taken from the
      // continuous coordinate so the wrap does not pick a blurry mip level along a seam.
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D coreLeaves;
        varying vec3 vCorePos;
        varying vec3 vCoreNormal;
        vec4 coreLeafSample(vec2 uv) { return textureGrad(coreLeaves, fract(uv), dFdx(uv), dFdy(uv)); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        vec3 coreW = pow(abs(normalize(vCoreNormal)), vec3(4.0));
        coreW /= coreW.x + coreW.y + coreW.z;
        vec4 leaves = coreLeafSample(vCorePos.yz * 2.2) * coreW.x
          + coreLeafSample(vCorePos.xz * 2.2 + 0.31) * coreW.y
          + coreLeafSample(vCorePos.xy * 2.2 + 0.67) * coreW.z;
        diffuseColor.rgb *= mix(vec3(0.35), leaves.rgb * 1.8, leaves.a);`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `leafy-core-${prevKey()}`;
  return material;
}

// Crown normals point out of the crown, not out of each card. A double-sided material normally
// flips the normal on a card's back face, which turned the shading inside out on about half of
// all leaves: a salt-and-pepper mix of lit and dark cards. Keep the crown normal on both faces,
// and let leaves deeper inside the crown take less sky light, as the outer leaves shade them.
function crownShading(material) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vCrownDepth;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCrownDepth = length(position);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vCrownDepth;")
      .replace(
        "#include <normal_fragment_begin>",
        `#include <normal_fragment_begin>
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
          nonPerturbedNormal = normal;
        #endif`,
      )
      .replace(
        "#include <aomap_fragment>",
        `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= mix(0.45, 1.0, smoothstep(0.35, 1.0, vCrownDepth));
        // Leaves are thin: looking toward the sun (or moon) through the outer leaves of a crown,
        // the light comes through them, yellow-green, most strongly near the sun.
        #if NUM_DIR_LIGHTS > 0
        {
          float through = max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0);
          float edge = smoothstep(0.55, 1.0, vCrownDepth);
          reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.05, 1.15, 0.7) * directionalLights[0].color
            * pow(through, 6.0) * edge * ${LEAF_GLOW.toFixed(2)};
        }
        #endif`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `crown-shading-v2-${prevKey()}`;
  return material;
}

export const LEAF_GLOW = 0.32;

// Fallen leaves beneath the trees that have begun to turn: one ground disc per tree, about as wide
// as its crown, where the shader keeps only scattered leaf shapes, thickest near the trunk. It lies
// over the grass, sidewalks and gutters, under the lane markings, as one mesh for the whole map.
export const LITTER_LAYER = -21; // (scene.js LAYER: above asphalt -30, below markings -20)
export function leafLitter(spots) {
  const pos = [],
    col = [],
    centre = [];
  const SEG = 14;
  for (const t of spots) {
    if (t.kind === "conifer") continue;
    const { color, turned } = crownTint(t);
    if (!turned) continue;
    const r = (2.3 + hash01(t.key, 24) * 1.5) * t.size * 0.9;
    for (let i = 0; i < SEG; i++) {
      const a0 = (i / SEG) * Math.PI * 2,
        a1 = ((i + 1) / SEG) * Math.PI * 2;
      for (const [x, y, d] of [
        [t.x, t.y, 0],
        [t.x + Math.cos(a1) * r, t.y + Math.sin(a1) * r, 1],
        [t.x + Math.cos(a0) * r, t.y + Math.sin(a0) * r, 1],
      ]) {
        pos.push(x, 0, -y);
        col.push(color.r, color.g, color.b);
        centre.push(d, turned);
      }
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute(
    "normal",
    new THREE.Float32BufferAttribute(
      new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute("aLitter", new THREE.Float32BufferAttribute(centre, 2));
  geo.computeBoundingSphere();
  const material = snowable(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), "grass");
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 aLitter;\nvarying vec2 vLitter;\nvarying vec2 vLitterXZ;",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvLitter = aLitter;\nvLitterXZ = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vLitter;
        varying vec2 vLitterXZ;
        float litterHash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * 0.1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }`,
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          // one leaf at most in each 12 cm cell, more of them near the trunk and under a tree that
          // has turned further; each a small ellipse at its own angle and shade
          vec2 cell = floor( vLitterXZ / 0.12 );
          float h = litterHash( cell );
          float keep = ( 1.0 - smoothstep( 0.2, 1.0, vLitter.x ) ) * ( 0.25 + 0.6 * vLitter.y );
          if ( h > keep ) discard;
          float turn = litterHash( cell + 5.0 ) * 6.2832;
          vec2 at = ( fract( vLitterXZ / 0.12 ) - 0.5 ) * mat2( cos( turn ), sin( turn ), - sin( turn ), cos( turn ) );
          if ( length( at * vec2( 1.0, 2.0 ) ) > 0.42 ) discard;
          diffuseColor.rgb *= 0.65 + 0.6 * litterHash( cell + 9.0 );
        }`,
      );
  };
  material.customProgramCacheKey = () => `leaf-litter-${prevKey}`;
  material.needsUpdate = true;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = "Fallen leaves";
  groundLayer(mesh, LITTER_LAYER);
  mesh.matrixAutoUpdate = false;
  mesh.userData.count = pos.length / 3 / SEG / 3;
  return mesh;
}

// Street trees stand in a ring of bark mulch in the boulevard grass (yard trees, in lawns, do not):
// one disc per tree, as one ground mesh for the map under the sidewalks.
export const TREE_BASE_LAYER = LAYER.water + 3;
export const isStreetTree = (t) => typeof t.key === "string" && t.key.split(":").length === 3;
export function treeBases(spots) {
  const b = new GeoBuilder({ colors: true });
  const MULCH = new THREE.Color(0x6a4a34);
  for (const t of spots) {
    if (!isStreetTree(t) || t.kind === "conifer") continue;
    b.disc(t.x, t.y, 0.55 + 0.15 * t.size, 0, {
      segments: 12,
      color: MULCH.clone().multiplyScalar(0.85 + 0.3 * hash01(t.key, 31)),
    });
  }
  if (b.empty) return null;
  const mesh = new THREE.Mesh(
    b.toGeometry(),
    snowable(new THREE.MeshStandardMaterial({ map: concreteTexture(), vertexColors: true, roughness: 1 }), "grass"),
  );
  mesh.name = "Tree bases";
  groundLayer(mesh, TREE_BASE_LAYER);
  mesh.matrixAutoUpdate = false;
  return mesh;
}

// What lies on the ground under the trees (fallen leaves and mulch rings), as its own group so the
// tree group keeps only its detail levels.
export function buildTreeGround(map) {
  const group = new THREE.Group();
  group.name = "Under the trees";
  const spots = drawnTrees(map);
  for (const mesh of [leafLitter(spots), treeBases(spots)]) if (mesh) group.add(mesh);
  return group;
}

// Trunk with three or four limbs forking into the crown; unit height of trunk to the fork.
function trunkGeometry(seed) {
  const rnd = mulberry(seed * 104729 + 1);
  const parts = [new THREE.CylinderGeometry(0.1, 0.17, 1, 7).translate(0, 0.5, 0)];
  const limbs = 3 + Math.floor(rnd() * 2);
  for (let i = 0; i < limbs; i++) {
    const len = 0.7 + rnd() * 0.4;
    const g = new THREE.CylinderGeometry(0.035, 0.08, len, 5).translate(0, len / 2, 0);
    g.rotateZ(0.45 + rnd() * 0.35);
    g.rotateY((i / limbs) * Math.PI * 2 + rnd());
    g.translate(0, 0.92, 0);
    parts.push(g);
  }
  return mergeGeometries(
    parts.map((p) => (p.index ? p.toNonIndexed() : p)),
    false,
  );
}

// Conifer: tiers of ragged, drooping cones, each a little narrower than the one below.
function coniferGeometry(seed, detailed = true) {
  const rnd = mulberry(seed * 3571 + 5);
  const tiers = [];
  const n = 5;
  for (let t = 0; t < n; t++) {
    const f = t / n;
    const r = 1 - f * 0.78,
      h = 0.34;
    const g = new THREE.ConeGeometry(r, h, detailed ? 14 : 7, detailed ? 2 : 1, true);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) < -h / 2 + 1e-3) {
        // ragged, drooping rim
        const a = Math.atan2(p.getZ(i), p.getX(i));
        const k = 1 + 0.18 * Math.sin(a * 7 + t * 2 + seed) + 0.1 * (rnd() - 0.5);
        p.setXYZ(i, p.getX(i) * k, p.getY(i) - 0.06 * k, p.getZ(i) * k);
      }
    }
    g.computeVertexNormals();
    g.translate(0, 0.12 + f * 0.8 + h / 2, 0);
    tiers.push(g);
  }
  tiers.push(new THREE.ConeGeometry(0.16, 0.22, 8).translate(0, 1.06, 0));
  const out = mergeGeometries(
    tiers.map((g) => g.toNonIndexed()),
    false,
  );
  // soften: normals lean outward and up, like the crown's
  const pos = out.attributes.position,
    nrm = out.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const n = new THREE.Vector3(nrm.getX(i), nrm.getY(i), nrm.getZ(i));
    const radial = new THREE.Vector3(pos.getX(i), 0.35, pos.getZ(i)).normalize();
    n.lerp(radial, 0.55).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  return out;
}

// Leaves sway: the higher and further out on the crown, the more; each tree on its own phase.
function withWind(material, amount) {
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prev) prev(shader, renderer);
    shader.uniforms.uTime = lighting.time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 treePos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #elif defined( USE_BATCHING )
          vec3 treePos = batchingMatrix[3].xyz;
        #else
          vec3 treePos = vec3(0.0);
        #endif
        float ph = dot(treePos.xz, vec2(0.13, 0.071));
        float reach = clamp(length(position.xz) * 0.8 + position.y * 0.4, 0.0, 1.5);
        float gust = 0.6 + 0.4 * sin(uTime * 0.45 + ph * 0.3);
        transformed.x += ${amount.toFixed(3)} * reach * gust * (sin(uTime * 1.7 + ph + position.y * 2.0) + 0.4 * sin(uTime * 4.1 + ph * 2.3 + position.x * 5.0));
        transformed.z += ${amount.toFixed(3)} * reach * gust * 0.7 * cos(uTime * 1.3 + ph * 1.4 + position.z * 3.0);`,
      );
  };
  const prevKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => "";
  material.customProgramCacheKey = () => `wind-${amount}-${prevKey()}`;
  return material;
}

// The trees the map's scenery places, less those standing in mapped water: the scenery plants open
// ground without knowing the parks layer's ponds and rivers, which water.js draws. Render-only, so
// the simulation's own list (sceneryFor) is untouched.
export function drawnTrees(map) {
  const spots = sceneryFor(map).trees;
  const bodies = waterBodies(map);
  return bodies.length ? spots.filter((t) => !inWater(bodies, t.x, t.y)) : spots;
}

export function buildTrees(map) {
  const spots = drawnTrees(map);
  const group = new THREE.Group();
  group.name = "Street trees";
  group.userData.count = spots.length;
  if (!spots.length) return group;
  const hasBroadleaf = spots.some((t) => t.kind !== "conifer");
  const hasConifer = spots.some((t) => t.kind === "conifer");
  const crowns = [],
    cores = [],
    trunks = [],
    conifers = [];
  const distantCrown = hasBroadleaf ? crownGeometry(1, 40, 1.6) : null;
  const distantCore = hasBroadleaf ? coreGeometry(1, 1) : null;
  const distantTrunk = new THREE.CylinderGeometry(0.1, 0.17, 1, 5).translate(0, 0.5, 0);
  const distantConifer = hasConifer ? coniferGeometry(1, false) : null;
  const leafMap = hasBroadleaf ? leafTexture() : null;
  // Alpha to coverage turns the cutout edge into a partial-coverage edge wherever the target is
  // multisampled (Low draws to the antialiased canvas, High to a multisampled scene target). The
  // view switches it off on single-sample targets (see SceneView.applyCoverage).
  const leafMat = withWind(
    crownShading(
      snowable(
        new THREE.MeshStandardMaterial({
          map: leafMap,
          alphaTest: LEAF_CUTOFF,
          alphaToCoverage: true,
          side: THREE.DoubleSide,
          roughness: 0.78,
          metalness: 0,
        }),
        "leaf",
      ),
    ),
    0.05,
  );
  leafMat.userData.coverageEdges = true;
  // Shadows sway with the leaves. A still shadow caster under moving leaves shadowed each card by
  // its own offset copy, so dark blotches swam across the crowns in any wind.
  const leafDepth = withWind(
    new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: leafMap,
      alphaTest: LEAF_CUTOFF,
      side: THREE.DoubleSide,
    }),
    0.05,
  );
  const coreMat = leafyCore(snowable(new THREE.MeshStandardMaterial({ roughness: 0.95 }), "leaf"), leafMap);
  const needleMat = withWind(
    snowable(
      new THREE.MeshStandardMaterial({
        map: hasConifer ? needleTexture() : null,
        side: THREE.DoubleSide,
        roughness: 0.85,
      }),
      "leaf",
    ),
    0.02,
  );
  const needleDepth = withWind(
    new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide }),
    0.02,
  );
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), color: 0x8a7462, roughness: 0.95 });
  barkMat.userData.surface = "bark"; // (rain darkens the trunks: weather.js)

  if (multiDrawAvailable()) {
    const geometry = {
      trunk: (v) => (trunks[v] ??= trunkGeometry(v + 1)),
      core: (v) => (cores[v] ??= coreGeometry(v + 1)),
      crown: (v) => (crowns[v] ??= crownGeometry(v + 1)),
      conifer: (v) => (conifers[v] ??= coniferGeometry(v + 1)),
    };
    const materials = { trunk: barkMat, core: coreMat, crown: leafMat, conifer: needleMat };
    const distant = { trunk: distantTrunk, core: distantCore, crown: distantCrown, conifer: distantConifer };
    const depth = { crown: leafDepth, conifer: needleDepth };
    buildBatchedTrees(group, spots, { geometry, materials, distant, depth });
    return group;
  }

  const chunks = new Map();
  const bucket = (x, y) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(y / CHUNK)}`;
    if (!chunks.has(k))
      chunks.set(k, { trunk: [[], [], []], crown: [[], [], []], core: [[], [], []], conifer: [[], [], []] });
    return chunks.get(k);
  };
  const q = new THREE.Quaternion(),
    Y = new THREE.Vector3(0, 1, 0),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3();
  const inst = (x, y, z, sx, sy, sz, rot, col = null) => ({
    m: new THREE.Matrix4().compose(position.set(x, z, -y), q.setFromAxisAngle(Y, rot), scale.set(sx, sy, sz)),
    col,
  });
  for (const t of spots) {
    const b = bucket(t.x, t.y);
    const rot = hash01(t.key, 20) * Math.PI * 2;
    const v = Math.floor(hash01(t.key, 26) * VARIANTS);
    if (t.kind === "conifer") {
      const hgt = (8 + hash01(t.key, 21) * 6) * t.size,
        r = hgt * 0.26;
      const c = new THREE.Color(NEEDLE[Math.floor(hash01(t.key, 22) * NEEDLE.length)]);
      b.trunk[v].push(inst(t.x, t.y, 0, 1.2, hgt * 0.3, 1.2, rot));
      b.conifer[v].push(inst(t.x, t.y, 0, r, hgt, r, rot, c));
      continue;
    }
    const trunkH = (2.6 + hash01(t.key, 23) * 1.2) * t.size;
    const r = (2.3 + hash01(t.key, 24) * 1.5) * t.size;
    const base = crownTint(t).color;
    b.trunk[v].push(inst(t.x, t.y, 0, 1.5 * t.size, trunkH, 1.5 * t.size, rot));
    const cz = trunkH + r * 0.72;
    b.crown[v].push(inst(t.x, t.y, cz, r, r * 0.95, r, rot, base));
    b.core[v].push(inst(t.x, t.y, cz, r, r * 0.95, r, rot, base.clone().multiplyScalar(0.8)));
  }

  const emit = (level, geo, mat, list, depthMat = null) => {
    if (!list.length) return;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      if (it.col) mesh.setColorAt(i, it.col);
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (depthMat) mesh.customDepthMaterial = depthMat;
    mesh.computeBoundingSphere();
    level.add(mesh);
  };
  for (const c of chunks.values()) {
    const near = new THREE.Group(),
      far = new THREE.Group();
    for (let v = 0; v < VARIANTS; v++) {
      if (c.trunk[v].length) trunks[v] ??= trunkGeometry(v + 1);
      if (c.core[v].length) cores[v] ??= coreGeometry(v + 1);
      if (c.crown[v].length) crowns[v] ??= crownGeometry(v + 1);
      if (c.conifer[v].length) conifers[v] ??= coniferGeometry(v + 1);
      emit(near, trunks[v], barkMat, c.trunk[v]);
      emit(near, cores[v], coreMat, c.core[v]);
      emit(near, crowns[v], leafMat, c.crown[v], leafDepth);
      emit(near, conifers[v], needleMat, c.conifer[v], needleDepth);
    }
    // Merge distant variants into one batch per part; per-instance color and scale preserve variety.
    emit(far, distantTrunk, barkMat, c.trunk.flat());
    emit(far, distantCore, coreMat, c.core.flat());
    emit(far, distantCrown, leafMat, c.crown.flat(), leafDepth);
    emit(far, distantConifer, needleMat, c.conifer.flat());
    group.add(chunkLOD(near, far));
  }
  return group;
}

// With multi-draw, every part of every tree in a 1 km cell is one draw per material, and each tree
// switches between its detailed and distant shapes on its own (BatchLOD) instead of a whole 180 m
// chunk at once. Placement, colour, scale and the switch's 10% hysteresis match the chunked trees.
export const TREE_DETAIL_M = [180, 200];
function buildBatchedTrees(group, spots, { geometry, materials, distant, depth }) {
  const cells = new BatchCells();
  const lod = new BatchLOD([TREE_DETAIL_M]);
  lod.name = "Street tree detail";
  const q = new THREE.Quaternion(),
    Y = new THREE.Vector3(0, 1, 0),
    position = new THREE.Vector3(),
    scale = new THREE.Vector3();
  const objects = [];
  const part = (kind, x, y, z, sx, sy, sz, rot, v, color = null) => {
    const builder = cells.at(kind, materials[kind], x, -y, { name: `Street trees ${kind}`, castShadow: true });
    const near = geometry[kind](v);
    builder.shape(distant[kind]); // the batch holds both levels; BatchLOD picks one per tree
    const matrix = new THREE.Matrix4().compose(
      position.set(x, z, -y),
      q.setFromAxisAngle(Y, rot),
      scale.set(sx, sy, sz),
    );
    return { builder, id: builder.add(near, matrix, color), levels: [near, distant[kind]] };
  };
  for (const t of spots) {
    const rot = hash01(t.key, 20) * Math.PI * 2;
    const v = Math.floor(hash01(t.key, 26) * VARIANTS);
    if (t.kind === "conifer") {
      const hgt = (8 + hash01(t.key, 21) * 6) * t.size,
        r = hgt * 0.26;
      const c = new THREE.Color(NEEDLE[Math.floor(hash01(t.key, 22) * NEEDLE.length)]);
      objects.push([
        t,
        [part("trunk", t.x, t.y, 0, 1.2, hgt * 0.3, 1.2, rot, v), part("conifer", t.x, t.y, 0, r, hgt, r, rot, v, c)],
      ]);
      continue;
    }
    const trunkH = (2.6 + hash01(t.key, 23) * 1.2) * t.size;
    const r = (2.3 + hash01(t.key, 24) * 1.5) * t.size;
    const base = crownTint(t).color;
    const cz = trunkH + r * 0.72;
    objects.push([
      t,
      [
        part("trunk", t.x, t.y, 0, 1.5 * t.size, trunkH, 1.5 * t.size, rot, v),
        part("core", t.x, t.y, cz, r, r * 0.95, r, rot, v, base.clone().multiplyScalar(0.8)),
        part("crown", t.x, t.y, cz, r, r * 0.95, r, rot, v, base),
      ],
    ]);
  }
  for (const batch of cells.build(group)) {
    const kind = batch.name.slice("Street trees ".length);
    if (depth[kind]) batch.customDepthMaterial = depth[kind];
  }
  for (const [t, parts] of objects) lod.addObject(t.x, -t.y, parts);
  // Every tree starts detailed; the first update from the camera sets each one's level.
  group.add(lod);
  group.userData.batched = true;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
