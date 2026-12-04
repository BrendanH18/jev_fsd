// An estimate of the GPU memory a scene holds, from what is reachable from it: vertex and index
// buffers (instance matrices and colours included), batch data textures, material and uniform
// textures with their mip chains, and the render targets and shadow maps the view keeps. Three's own
// renderer.info.memory counts objects, not bytes; this says how big they are, so a leak or a costly
// texture shows as megabytes. Sizes are what the data occupies before the driver pads or compresses it.
const MIP_CHAIN = 4 / 3; // a full mip chain adds a third

// Bytes per texel for Three's common formats and types (RGBA unless the format says otherwise).
const TYPE_BYTES = { 1009: 1, 1010: 1, 1011: 2, 1012: 2, 1013: 4, 1014: 4, 1015: 4, 1016: 2, 1020: 4 };
const FORMAT_CHANNELS = {
  1021: 1,
  1022: 3,
  1023: 4,
  1026: 1,
  1027: 1,
  1028: 1,
  1029: 1,
  1030: 2,
  1031: 2,
  1032: 3,
  1033: 4,
};

// Packed types hold a whole texel in one word, whatever the format's channel count: 4444, 5551 and
// 565 in 16 bits, 5999 and 10F_11F_11F in 32. (They were counted a channel at a time: 4 bytes for a
// 16-bit texel, 3 for a 32-bit one.)
const PACKED_BYTES = { 1017: 2, 1018: 2, 33635: 2, 35902: 4, 35899: 4 };

export function texelBytes(texture) {
  // (depth-stencil is one 32-bit word a texel)
  if (texture.isDepthTexture) return 4;
  if (PACKED_BYTES[texture.type]) return PACKED_BYTES[texture.type];
  const type = TYPE_BYTES[texture.type] ?? 1;
  return type * (FORMAT_CHANNELS[texture.format] ?? 4);
}

function imageSize(texture) {
  const image = texture.image ?? texture.source?.data;
  if (!image) return [0, 0, 1];
  if (Array.isArray(image)) return [image[0]?.width ?? 0, image[0]?.height ?? 0, image.length]; // a cube
  return [image.width ?? 0, image.height ?? 0, image.depth ?? 1];
}

export function textureBytes(texture) {
  // A compressed texture is as big as the data of its mip levels, not its texel count.
  if (texture.isCompressedTexture) {
    let bytes = 0;
    for (const level of texture.mipmaps ?? []) bytes += level?.data?.byteLength ?? 0;
    if (bytes > 0) return bytes;
  }
  const [w, h, layers] = imageSize(texture);
  const mipmapped = texture.generateMipmaps || (texture.mipmaps?.length ?? 0) > 1;
  return Math.round(w * h * layers * texelBytes(texture) * (mipmapped ? MIP_CHAIN : 1));
}

// A render target's colour attachments (one per sample when multisampled) and its depth buffer.
export function targetBytes(target) {
  if (!target) return 0;
  const { width = 0, height = 0 } = target;
  const samples = Math.max(1, target.samples || 0);
  let bytes = 0;
  for (const texture of target.textures ?? [target.texture]) {
    if (!texture) continue;
    const colour = width * height * texelBytes(texture);
    bytes += colour * (texture.generateMipmaps ? MIP_CHAIN : 1);
    if (samples > 1) bytes += colour * samples; // (the multisampled renderbuffer it resolves from)
  }
  if (target.depthBuffer !== false) bytes += width * height * 4 * samples;
  return Math.round(bytes);
}

function attributeBytes(attribute) {
  return attribute?.array?.byteLength ?? 0;
}

function geometryBytes(geometry) {
  let bytes = attributeBytes(geometry.index);
  for (const attribute of Object.values(geometry.attributes)) bytes += attributeBytes(attribute);
  for (const list of Object.values(geometry.morphAttributes ?? {}))
    for (const attribute of list) bytes += attributeBytes(attribute);
  return bytes;
}

// The nearest name on an object or above it, for labelling what it uses.
function ownerName(object) {
  for (let o = object; o; o = o.parent) if (o.name) return o.name;
  return object.type;
}

// `labels` (optional): an unnamed texture's first user, as "owner slot" ("Sign faces map").
function materialTextures(material, out, labels = null, owner = "") {
  const add = (texture, slot) => {
    out.add(texture);
    if (labels && !texture.name && !labels.has(texture)) labels.set(texture, `${owner} ${slot}`.trim());
  };
  for (const [slot, value] of Object.entries(material)) if (value?.isTexture) add(value, slot);
  for (const [slot, uniform] of Object.entries(material.uniforms ?? {})) {
    const value = uniform?.value;
    if (value?.isTexture) add(value, slot);
    else if (Array.isArray(value)) for (const item of value) if (item?.isTexture) add(item, slot);
  }
}

// `targets`: render targets kept outside the scene (the view's post-processing and mirror).
// `largest`: how many of the biggest textures to list by size (name, dimensions, bytes).
export function estimateGPUMemory(scene, { targets = [], largest = 0 } = {}) {
  const geometries = new Set(),
    textures = new Set(),
    shadowTargets = new Set(),
    labels = largest > 0 ? new Map() : null;
  let instanceBytes = 0;
  scene.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.isInstancedMesh) {
      instanceBytes += attributeBytes(object.instanceMatrix) + attributeBytes(object.instanceColor);
    }
    if (object.isBatchedMesh) {
      for (const texture of [object._matricesTexture, object._indirectTexture, object._colorsTexture])
        if (texture) textures.add(texture);
    }
    if (object.isSkinnedMesh && object.skeleton?.boneTexture) textures.add(object.skeleton.boneTexture);
    if (object.isLight && object.shadow?.map) shadowTargets.add(object.shadow.map);
    for (const material of [object.material].flat())
      if (material) materialTextures(material, textures, labels, labels && ownerName(object));
  });
  if (scene.background?.isTexture) textures.add(scene.background);
  if (scene.environment?.isTexture) textures.add(scene.environment);
  let geometry = instanceBytes;
  for (const g of geometries) geometry += geometryBytes(g);
  const renderTargets = new Set(targets.filter(Boolean));
  // (a render target's texture is counted with the target, not again as a texture)
  const attached = new Set();
  for (const target of [...renderTargets, ...shadowTargets])
    for (const texture of target.textures ?? [target.texture]) attached.add(texture);
  let texture = 0;
  const sized = [];
  for (const t of textures) {
    if (attached.has(t)) continue;
    const bytes = textureBytes(t);
    texture += bytes;
    if (largest > 0) {
      const [w, h] = imageSize(t);
      // (an unnamed texture is told by the object and material slot that first uses it)
      sized.push({ name: t.name || labels.get(t) || t.uuid.slice(0, 8), width: w, height: h, bytes });
    }
  }
  let target = 0;
  for (const t of renderTargets) target += targetBytes(t);
  let shadow = 0;
  for (const t of shadowTargets) shadow += targetBytes(t);
  return {
    geometry_bytes: geometry,
    texture_bytes: texture,
    target_bytes: target,
    shadow_bytes: shadow,
    total_bytes: geometry + texture + target + shadow,
    geometries: geometries.size,
    textures: textures.size,
    ...(largest > 0 ? { largest_textures: sized.sort((a, b) => b.bytes - a.bytes).slice(0, largest) } : {}),
  };
}

// The render targets a SceneView keeps outside its scene graph.
export function viewTargets(view) {
  const post = view.post;
  const targets = [view.reflection?.rt, view.environmentTarget];
  if (post) {
    targets.push(post.sceneRT, post.displayRT, post.blendRT, post.depthRT);
    const bloom = post.bloom;
    if (bloom) targets.push(bloom.renderTargetBright, ...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical);
    if (post.smaa) targets.push(post.smaa._edgesRT, post.smaa._weightsRT);
  }
  return targets;
}

export const megabytes = (bytes) => bytes / (1024 * 1024);

// A size for people: "512 B", "3.4 KB", "212 MB", "1.25 GB".
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "?";
  const sign = bytes < 0 ? "-" : "",
    size = Math.abs(bytes);
  if (size < 1024) return `${sign}${Math.round(size)} B`;
  if (size < 1024 ** 2) return `${sign}${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 ** 3) return `${sign}${(size / 1024 ** 2).toFixed(size < 10 * 1024 ** 2 ? 1 : 0)} MB`;
  return `${sign}${(size / 1024 ** 3).toFixed(2)} GB`;
}

// The memory under each top-level object of the scene (roads, buildings, trees, each actor), largest
// first: its geometry (instance buffers included) and the textures its materials use. A geometry or
// texture shared by several roots is counted once, under the first root that uses it, so the rows
// add up to the scene's own geometry and material textures. `top`: how many rows to return (0: all).
export function memoryByRoot(scene, { top = 0 } = {}) {
  const seenGeometry = new Set(),
    seenTextures = new Set();
  const rows = [];
  for (const root of scene.children) {
    let geometry = 0,
      meshes = 0;
    const textures = new Set();
    root.traverse((object) => {
      if (object.isMesh) meshes++;
      if (object.geometry && !seenGeometry.has(object.geometry)) {
        seenGeometry.add(object.geometry);
        geometry += geometryBytes(object.geometry);
      }
      if (object.isInstancedMesh)
        geometry += attributeBytes(object.instanceMatrix) + attributeBytes(object.instanceColor);
      if (object.isBatchedMesh)
        for (const texture of [object._matricesTexture, object._indirectTexture, object._colorsTexture])
          if (texture) textures.add(texture);
      for (const material of [object.material].flat()) if (material) materialTextures(material, textures);
    });
    let texture = 0;
    for (const t of textures) {
      if (seenTextures.has(t)) continue;
      seenTextures.add(t);
      texture += textureBytes(t);
    }
    if (geometry + texture === 0 && meshes === 0) continue;
    rows.push({
      root: root.name || root.type,
      meshes,
      geometry_bytes: geometry,
      texture_bytes: texture,
      total_bytes: geometry + texture,
    });
  }
  rows.sort((a, b) => b.total_bytes - a.total_bytes);
  return top > 0 ? rows.slice(0, top) : rows;
}

const MEMORY_FIELDS = ["geometry_bytes", "texture_bytes", "target_bytes", "shadow_bytes", "total_bytes"];

// What changed between two estimates (estimateGPUMemory): each part's growth in bytes, the counts'
// growth, and `grew` when the total rose by more than `tolerance` bytes. Taken a while apart on a
// drive that should hold steady, a total that keeps growing is a leak.
export function memoryDiff(before, after, { tolerance = 0 } = {}) {
  const diff = {};
  for (const field of MEMORY_FIELDS) diff[field] = (after?.[field] ?? 0) - (before?.[field] ?? 0);
  diff.geometries = (after?.geometries ?? 0) - (before?.geometries ?? 0);
  diff.textures = (after?.textures ?? 0) - (before?.textures ?? 0);
  diff.grew = diff.total_bytes > tolerance;
  // (the part that grew the most, or null when nothing grew)
  const parts = MEMORY_FIELDS.slice(0, 4).filter((field) => diff[field] > 0);
  diff.largest = parts.length ? parts.reduce((a, b) => (diff[b] > diff[a] ? b : a)).replace("_bytes", "") : null;
  return diff;
}
