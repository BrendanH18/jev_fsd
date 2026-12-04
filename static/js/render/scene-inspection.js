// A look over a scene graph for the things that break rendering without an error: a transform or a
// vertex that is not a finite number (the mesh vanishes, or its bounds make everything flicker), a
// ground layer drawn out of the coplanar order (render/scene.js LAYER), geometry under the ground,
// a second shadowed sun that turns the cascade path off, scenery chunks the view does not switch,
// a shader uniform that is NaN (a black material), draws of nothing, and batches that are full.
// Read-only: it changes nothing but lazily computed bounding boxes. Every issue is plain data:
// { code, level ("error", "warning" or "note"), object (a path of names), detail }.
import * as THREE from "three";

// The coplanar ground orders of render/scene.js (kept here as numbers so this module can be loaded
// without the scene, its textures and its shader patches).
// (the light pools at order -10 are transparent overlays on the ground, not one of its layers)
export const GROUND_ORDERS = Object.freeze({ sky: -100, grass: -50, first: -50, last: -20 });
export const INSPECT = Object.freeze({
  belowGroundM: 0.05, // how far under y = 0 a mesh may reach before it is reported
  maxListed: 12, // issues listed per code (all are counted)
  fullBatch: 1, // a batch at this share of its capacity cannot take another instance
  spareBatch: 8, // capacity over this many times what is used (and over 256 spare) is reported
  manyLights: 8, // more point and spot lights than this in view at once is reported
});

const LEVELS = Object.freeze({
  nan_transform: "error",
  nan_geometry: "error",
  nan_uniform: "error",
  ground_layer: "error",
  cascade_lights: "error",
  below_ground: "warning",
  lod_unregistered: "warning",
  lod_stale: "warning",
  empty_draw: "warning",
  batch_full: "warning",
  oversize_texture: "warning",
  batch_spare: "note",
  instances_spare: "note",
  many_lights: "note",
  duplicate_root: "note",
  never_culled: "note",
  unnamed_root: "note",
});
export const ISSUE_CODES = Object.freeze(Object.keys(LEVELS));

// A path of names from the scene down to an object ("Roads / Markings / Mesh").
export function objectPath(object) {
  const names = [];
  for (let o = object; o?.parent; o = o.parent) names.unshift(o.name || o.type);
  return names.join(" / ") || object?.name || object?.type || "?";
}

const finiteArray = (array, count = array.length) => {
  for (let i = 0; i < count; i++) if (!Number.isFinite(array[i])) return i;
  return -1;
};

const box = new THREE.Box3();

function uniformIssue(value) {
  if (typeof value === "number") return !Number.isFinite(value);
  if (value?.isVector2 || value?.isVector3 || value?.isVector4 || value?.isColor)
    return !value.toArray().every(Number.isFinite);
  return false;
}

// `view`: the SceneView, for the checks that need it (which chunks it switches); `maxTextureSize`:
// report textures larger than this on a side (the GPU's limit, 0 to skip).
export function inspectScene(scene, { view = null, maxTextureSize = 0, cascades = true } = {}) {
  const counts = {},
    issues = [];
  const add = (code, object, detail) => {
    counts[code] = (counts[code] ?? 0) + 1;
    if (counts[code] <= INSPECT.maxListed)
      issues.push({ code, level: LEVELS[code], object: object ? objectPath(object) : null, detail });
  };
  const checkedGeometry = new Map(),
    checkedMaterials = new Set(),
    checkedTextures = new Set();
  let meshes = 0,
    shadowSuns = 0;
  scene.updateMatrixWorld?.();
  const rootNames = new Map();
  for (const child of scene.children) {
    if (child.name) rootNames.set(child.name, (rootNames.get(child.name) ?? 0) + 1);
    if (
      !child.name &&
      !child.isLight &&
      (child.isMesh || child.children.length > 0) &&
      child.renderOrder !== GROUND_ORDERS.sky
    )
      add("unnamed_root", child, "profiles and memory tables label a root by its name");
  }
  for (const [name, n] of rootNames)
    if (n > 1) add("duplicate_root", null, `${n} top-level objects are named "${name}": profiles add them together`);
  let lamps = 0;
  scene.traverse((object) => {
    if (finiteArray(object.matrixWorld.elements) >= 0) add("nan_transform", object, "world matrix is not finite");
    if ((object.isPointLight || object.isSpotLight) && object.visible && object.intensity > 0) lamps++;
    if (object.isInstancedMesh) {
      const room = object.instanceMatrix?.count ?? 0;
      if (object.count > 0 && room > object.count * INSPECT.spareBatch && room - object.count > 256)
        add("instances_spare", object, `${object.count} of ${room} instances`);
    }
    if (object.isDirectionalLight && object.castShadow) shadowSuns++;
    if (object.isLOD) {
      if (view && !view.sceneryLODs?.has(object))
        add("lod_unregistered", object, "added with scene.add instead of view.addScenery: its levels never switch");
      else if (object.autoUpdate)
        add("lod_stale", object, "switches in every pass, so the mirror and the main view can differ");
    }
    if (object.isBatchedMesh && object.maxInstanceCount > 0) {
      const used = object.instanceCount,
        room = object.maxInstanceCount;
      if (used >= room * INSPECT.fullBatch) add("batch_full", object, `${used} of ${room} instances`);
      else if (room > used * INSPECT.spareBatch && room - used > 256)
        add("batch_spare", object, `${used} of ${room} instances`);
    }
    if (!object.isMesh) return;
    meshes++;
    const geometry = object.geometry;
    if (geometry) {
      let bad = checkedGeometry.get(geometry);
      if (bad === undefined) {
        const position = geometry.attributes?.position;
        bad = position?.array ? finiteArray(position.array, position.count * position.itemSize) : -1;
        checkedGeometry.set(geometry, bad);
      }
      if (bad >= 0) add("nan_geometry", object, `position[${bad}] is not finite`);
      const vertices = geometry.attributes?.position?.count ?? 0;
      const drawn = geometry.index ? geometry.index.count : vertices;
      const nothing =
        (object.isInstancedMesh && object.count === 0) ||
        (!object.isBatchedMesh && (drawn === 0 || geometry.drawRange.count === 0));
      if (nothing && object.visible && object.layers.mask !== 0)
        add("empty_draw", object, "visible with nothing to draw");
    }
    for (const material of [object.material].flat()) {
      if (!material || checkedMaterials.has(material)) continue;
      checkedMaterials.add(material);
      for (const [name, uniform] of Object.entries(material.uniforms ?? {}))
        if (uniformIssue(uniform?.value)) add("nan_uniform", object, `uniform ${name}`);
      if (maxTextureSize > 0)
        for (const value of Object.values(material)) {
          if (!value?.isTexture || checkedTextures.has(value)) continue;
          checkedTextures.add(value);
          const image = value.image ?? value.source?.data;
          const side = Math.max(image?.width ?? 0, image?.height ?? 0);
          if (side > maxTextureSize) add("oversize_texture", object, `${side} px (limit ${maxTextureSize})`);
        }
    }
    const order = object.renderOrder;
    // A coplanar ground layer: the grass base alone writes depth, the rest sit on it by polygon
    // offset, and none of them casts a shadow.
    if (order >= GROUND_ORDERS.first && order <= GROUND_ORDERS.last) {
      const at = ` (order ${order})`;
      for (const material of [object.material].flat()) {
        if (!material) continue;
        const base = order === GROUND_ORDERS.grass;
        if (material.depthWrite !== base)
          add("ground_layer", object, (base ? "the grass base must write depth" : "writes depth") + at);
        else if (material.polygonOffset === base)
          add("ground_layer", object, (base ? "the base takes no polygon offset" : "no polygon offset") + at);
        else if (!material.depthTest) add("ground_layer", object, `not depth-tested${at}`);
      }
      if (object.castShadow) add("ground_layer", object, `casts a shadow${at}`);
    }
    if (!object.frustumCulled && order > GROUND_ORDERS.sky && object.visible)
      add("never_culled", object, "drawn in every pass whether in view or not");
    if (
      geometry &&
      object.frustumCulled &&
      !object.isBatchedMesh &&
      !object.isInstancedMesh &&
      finiteArray(object.matrixWorld.elements) < 0
    ) {
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      box.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld);
      if (Number.isFinite(box.min.y) && box.min.y < -INSPECT.belowGroundM)
        add("below_ground", object, `reaches ${(-box.min.y).toFixed(2)} m under the ground`);
    }
  });
  // Every lit point and spot light is shaded for every pixel of every lit material.
  if (lamps > INSPECT.manyLights)
    add("many_lights", null, `${lamps} point and spot lights are lit (over ${INSPECT.manyLights})`);
  // The cascade shader takes over only with exactly three shadowed directional lights.
  if (cascades && shadowSuns > 0 && shadowSuns !== 3 && (view?.shadowLights?.().length ?? 3) === 3)
    add("cascade_lights", null, `${shadowSuns} shadowed directional lights: the sun's cascades need exactly 3`);
  const by = (level) => issues.filter((issue) => issue.level === level).length;
  const total = (level) => Object.entries(counts).reduce((sum, [code, n]) => sum + (LEVELS[code] === level ? n : 0), 0);
  return {
    meshes,
    issues,
    counts,
    errors: total("error"),
    warnings: total("warning"),
    notes: total("note"),
    listed: { errors: by("error"), warnings: by("warning"), notes: by("note") },
    clean: total("error") === 0 && total("warning") === 0,
  };
}

// The report as lines of text, errors first.
export function formatInspection(report) {
  const order = { error: 0, warning: 1, note: 2 };
  const lines = [
    `${report.meshes} meshes: ${report.errors} errors, ${report.warnings} warnings, ${report.notes} notes`,
  ];
  for (const issue of [...report.issues].sort((a, b) => order[a.level] - order[b.level]))
    lines.push(`${issue.level} ${issue.code}${issue.object ? ` ${issue.object}` : ""}: ${issue.detail}`);
  for (const [code, n] of Object.entries(report.counts))
    if (n > INSPECT.maxListed) lines.push(`(${n - INSPECT.maxListed} more ${code} not listed)`);
  return lines;
}
