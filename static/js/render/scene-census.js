// A count of what a scene graph holds and what it would cost to draw, from the graph alone (no
// renderer): objects by kind, the meshes that are visible, cast shadows or are transparent, the
// instances and triangles behind them, and the distinct geometries, materials and textures. Two
// censuses taken before and after a change (or a few minutes apart on one drive) say what was
// added: censusDiff. Read-only.

const visibleInTree = (object) => {
  for (let o = object; o; o = o.parent) if (!o.visible) return false;
  return true;
};

// The triangles one draw of a mesh's geometry holds (its draw range, indexed or not).
export function geometryTriangles(geometry) {
  if (!geometry) return 0;
  const total = geometry.index ? geometry.index.count : (geometry.attributes?.position?.count ?? 0);
  const start = Math.max(0, geometry.drawRange?.start ?? 0);
  const count = Math.min(geometry.drawRange?.count ?? Infinity, Math.max(0, total - start));
  return Math.max(0, Math.floor(count / 3));
}

export function sceneCensus(scene) {
  const census = {
    objects: 0,
    meshes: 0,
    visible_meshes: 0,
    instanced: 0,
    batched: 0,
    skinned: 0,
    sprites: 0,
    lines: 0,
    points: 0,
    lights: 0,
    shadow_lights: 0,
    lods: 0,
    shadow_casters: 0,
    transparent_meshes: 0,
    instances: 0,
    triangles: 0,
    geometries: 0,
    materials: 0,
    textures: 0,
  };
  const geometries = new Set(),
    materials = new Set(),
    textures = new Set();
  scene.traverse((object) => {
    census.objects++;
    if (object.isLight) {
      census.lights++;
      if (object.castShadow) census.shadow_lights++;
    }
    if (object.isLOD) census.lods++;
    if (object.isSprite) census.sprites++;
    if (object.isLine) census.lines++;
    if (object.isPoints) census.points++;
    if (!object.isMesh) return;
    census.meshes++;
    // (a mesh with no layer left is only an animation target for a batch that draws it)
    const shown = visibleInTree(object) && object.layers.mask !== 0;
    if (shown) census.visible_meshes++;
    if (object.isSkinnedMesh) census.skinned++;
    let copies = 1;
    if (object.isInstancedMesh) {
      census.instanced++;
      copies = object.count;
      census.instances += object.count;
    } else if (object.isBatchedMesh) {
      census.batched++;
      copies = 0; // (a batch's triangles are its instances' own geometries: not known from here)
      census.instances += object.instanceCount ?? 0;
    }
    if (object.geometry) geometries.add(object.geometry);
    let transparent = false;
    for (const material of [object.material].flat()) {
      if (!material) continue;
      materials.add(material);
      if (material.transparent) transparent = true;
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
      for (const uniform of Object.values(material.uniforms ?? {}))
        if (uniform?.value?.isTexture) textures.add(uniform.value);
    }
    if (!shown) return;
    if (transparent) census.transparent_meshes++;
    if (object.castShadow) census.shadow_casters++;
    census.triangles += geometryTriangles(object.geometry) * copies;
  });
  census.geometries = geometries.size;
  census.materials = materials.size;
  census.textures = textures.size;
  return census;
}

// What changed from one census to another: every count that differs, as after minus before. An
// empty object means nothing changed.
export function censusDiff(before, after) {
  const diff = {};
  for (const key of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const delta = (after?.[key] ?? 0) - (before?.[key] ?? 0);
    if (delta !== 0) diff[key] = delta;
  }
  return diff;
}

// The census under each top-level object of the scene, the one with the most triangles first.
export function censusByRoot(scene, { top = 0 } = {}) {
  const rows = scene.children
    .map((root) => ({ root: root.name || root.type, ...sceneCensus(root) }))
    .filter((row) => row.meshes > 0 || row.lights > 0);
  rows.sort((a, b) => b.triangles - a.triangles || b.meshes - a.meshes);
  return top > 0 ? rows.slice(0, top) : rows;
}
