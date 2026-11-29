import * as THREE from "three";
import { harmonize, multiDrawAvailable, splitGroups } from "./batching.js";
import { signalGlowMaterial } from "./signal-lamps.js";

// Keep batches spatial so reflection, shadow and main cameras can still cull distant traffic.
const BATCH_CELL = 120;
// A multi-draw batch whose material no car has used for this many frames is released.
const IDLE_FLUSHES = 120;
// Past this distance from the camera a batched car leaves out its plates and brightwork, as
// distant parked cars do (a few pixels each, but every instance is vertex work and culling).
export const TRAFFIC_DETAIL_M = 150;
const DETAIL_PARTS = new Set(["plates", "brightwork"]);
// A bicycle past the same distance leaves out its spokes and hubs, cranks and mudguards (a few pixels
// at most), and its rider stops casting a shadow of their own.
const BIKE_DETAIL_PARTS = new Set(["hub-and-spokes", "mudguards-and-rack"]);
const bikeDetail = (part) => BIKE_DETAIL_PARTS.has(part.name) || part.parent?.name === "crankset";

export class TrafficCarBatches {
  constructor(scene, { multiDraw = multiDrawAvailable(), camera = null } = {}) {
    this.scene = scene;
    this.buckets = new Map();
    this.multi = multiDraw ? new MultiDrawTraffic(scene, camera) : null;
    this.brakes = new BrakeGlows(scene);
  }

  // A bicycle's rigid parts (frame, wheels, bars, saddle, lamps, cranks, fittings, the rider's helmet)
  // join the same batches; the rider's skinned body keeps its own draw.
  addBike(bike) {
    if (this.multi) return this.multi.addBike(bike);
    const { x, z } = bike.position;
    const cell = `${Math.floor(x / BATCH_CELL)},${Math.floor(z / BATCH_CELL)}`;
    bike.updateMatrixWorld();
    for (const part of bikeParts(bike))
      if (!part.material.transparent && !part.material.userData.batchTint) this.addPart(cell, part);
  }

  // Only a car's brake glows, for cars whose other parts keep their own draws (a car a feature keeps
  // beside the fleet): the glows still join the fleet's one instanced draw.
  addBrakes(car) {
    this.brakes.add(car);
  }

  add(car) {
    this.brakes.add(car);
    if (this.multi) return this.multi.add(car);
    const { x, z } = car.position;
    const cell = `${Math.floor(x / BATCH_CELL)},${Math.floor(z / BATCH_CELL)}`;
    const { body, wheels, tail } = car.userData;
    car.updateMatrixWorld();
    for (const part of body.children)
      if (part.isMesh && part.material !== tail && !part.material.transparent) this.addPart(cell, part);
    for (const { wheel } of wheels) this.addPart(cell, wheel);
    for (const arm of car.userData.wipers ?? []) this.addPart(cell, arm);
  }

  addPart(cell, part) {
    // Keep the source mesh as the animation target. Its visibility still belongs to the animator.
    part.layers.enable(0);
    const materialId = Array.isArray(part.material) ? part.material[0].id : part.material.id;
    const key = `${cell}:${part.geometry.id}:${materialId}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { present: false, parts: [], batch: null };
      this.buckets.set(key, bucket);
    }
    bucket.present = true;
    for (let object = part; object; object = object.parent) {
      if (!object.visible) return;
    }
    bucket.parts.push(part);
  }

  flush() {
    this.brakes.flush();
    if (this.multi) return this.multi.flush();
    for (const [key, bucket] of this.buckets) {
      const { parts } = bucket;
      const count = parts.length;
      if (!bucket.present) {
        this.retire(bucket.batch);
        this.buckets.delete(key);
        continue;
      }
      // A lone part keeps its tight culling. Keep the buffer when lamps blink off and back on.
      if (count < 2) {
        if (bucket.batch) {
          bucket.batch.count = 0;
          bucket.batch.visible = false;
        }
      } else {
        const first = parts[0];
        if (!bucket.batch || bucket.batch.instanceMatrix.count < count) {
          this.retire(bucket.batch);
          const capacity = Math.max(count, (bucket.batch?.instanceMatrix.count ?? 0) * 2);
          const batch = new THREE.InstancedMesh(first.geometry, first.material, capacity);
          batch.name = "moving-traffic-batch";
          batch.castShadow = first.castShadow;
          batch.receiveShadow = first.receiveShadow;
          batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          this.scene.add(batch);
          bucket.batch = batch;
        }
        const { batch } = bucket;
        batch.count = count;
        batch.visible = true;
        for (let i = 0; i < count; i++) {
          const part = parts[i];
          batch.setMatrixAt(i, part.matrixWorld);
          part.layers.disable(0);
        }
        batch.instanceMatrix.clearUpdateRanges();
        batch.instanceMatrix.addUpdateRange(0, count * 16);
        batch.instanceMatrix.needsUpdate = true;
        batch.computeBoundingSphere();
      }
      bucket.present = false;
      parts.length = 0;
    }
  }

  retire(batch) {
    if (!batch) return;
    batch.removeFromParent();
    // The source car factory owns the shared geometry and materials.
    batch.dispose();
  }
}

// Every batched car's brake glows (two additive sprites at its rear lamps) drawn as one instanced
// draw of camera-facing quads, the way the signal glows are: additive light adds up in any order,
// so one draw for the fleet looks the same as a sprite per lamp. Each glow's colour carries its
// sprite's opacity. The sprites stay the animation targets (syncCar sets their opacity and
// visibility) and leave every camera's layers while the batch draws them.
export const BRAKE_GLOW_ORDER = 5;
const GLOW_OPACITY = 0.9; // signalGlowMaterial's own
export class BrakeGlows {
  constructor(scene) {
    this.scene = scene;
    this.sprites = [];
    this.masks = new WeakMap();
    this.mesh = null;
    this.color = new THREE.Color();
    this.matrix = new THREE.Matrix4();
    this.position = new THREE.Vector3();
    this.axis = new THREE.Vector3();
  }

  add(car) {
    // (marked, so a check can tell the cars whose glows the batch draws)
    if (car.userData.brake?.length) car.userData.brakesBatched = true;
    for (const sprite of car.userData.brake ?? []) {
      const mask = this.masks.get(sprite);
      if (mask !== undefined) {
        sprite.layers.mask = mask;
        this.masks.delete(sprite);
      }
      let shown = sprite.isSprite;
      for (let object = sprite; shown && object; object = object.parent) shown = object.visible;
      if (!shown) continue;
      this.sprites.push(sprite);
    }
  }

  prepare(count) {
    if (this.mesh && count <= this.mesh.instanceMatrix.count) return this.mesh;
    const capacity = Math.max(16, count * 2, (this.mesh?.instanceMatrix.count ?? 0) * 2);
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.setAttribute(
      "signalColor",
      new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    geometry.setAttribute("signalStrength", new THREE.InstancedBufferAttribute(new Float32Array(capacity).fill(1), 1));
    const mesh = new THREE.InstancedMesh(geometry, this.mesh?.material ?? signalGlowMaterial(), capacity);
    mesh.name = "moving traffic brake glows";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.renderOrder = BRAKE_GLOW_ORDER;
    mesh.frustumCulled = false; // (the quads face the camera wherever the cars are)
    mesh.count = 0;
    if (this.mesh) {
      this.mesh.removeFromParent();
      this.mesh.geometry.dispose();
      this.mesh.dispose();
    }
    this.scene.add(mesh);
    this.mesh = mesh;
    return mesh;
  }

  flush() {
    const count = this.sprites.length;
    if (!count && !this.mesh) return;
    const rebuilt = !this.mesh || count > this.mesh.instanceMatrix.count;
    const mesh = this.prepare(count);
    const colors = mesh.geometry.getAttribute("signalColor");
    const matrices = mesh.instanceMatrix.array,
      tints = colors.array,
      f = Math.fround;
    // (only what moved or changed brightness since the last frame is uploaded)
    let moved = rebuilt || count !== mesh.count,
      tinted = moved;
    for (let i = 0; i < count; i++) {
      const sprite = this.sprites[i];
      sprite.updateWorldMatrix(true, false);
      this.position.setFromMatrixPosition(sprite.matrixWorld);
      const size = sprite.scale.x * this.axis.setFromMatrixColumn(sprite.parent.matrixWorld, 0).length();
      const e = this.matrix.makeScale(size, size, size).setPosition(this.position).elements;
      for (let k = 0; k < 16 && !moved; k++) moved = matrices[i * 16 + k] !== f(e[k]);
      mesh.setMatrixAt(i, this.matrix);
      const { color, opacity } = sprite.material;
      this.color.copy(color).multiplyScalar(opacity / GLOW_OPACITY);
      const c = i * 3;
      if (!tinted)
        tinted = tints[c] !== f(this.color.r) || tints[c + 1] !== f(this.color.g) || tints[c + 2] !== f(this.color.b);
      colors.setXYZ(i, this.color.r, this.color.g, this.color.b);
      this.masks.set(sprite, sprite.layers.mask);
      sprite.layers.mask = 0;
    }
    mesh.count = count;
    mesh.visible = count > 0;
    if (count && moved) {
      mesh.instanceMatrix.clearUpdateRanges();
      mesh.instanceMatrix.addUpdateRange(0, count * 16);
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (count && tinted) {
      colors.clearUpdateRanges();
      colors.addUpdateRange(0, count * 3);
      colors.needsUpdate = true;
    }
    this.sprites.length = 0;
  }
}

// The meshes of a bicycle the batches can draw: every plain mesh under it but the rider's skinned body,
// its contact shadow (which joins the decal batches on its own) and the rear lamp, which blinks by
// swapping its material every frame and so keeps its own draw.
function bikeParts(bike) {
  const parts = [];
  const { blob, rear } = bike.userData;
  bike.traverse((object) => {
    if (object.isMesh && !object.isSkinnedMesh && !object.isInstancedMesh && object !== blob && object !== rear)
      parts.push(object);
  });
  return parts;
}

// With multi-draw, every ordinary car's opaque parts that share a material draw together, whatever
// the body style or where the car is: one BatchedMesh per material (and shadow setting) holds each
// part's shape, and each frame places one instance per visible part at that part's animated pose.
// BatchedMesh culls every instance against each camera, so the batch itself is never culled whole.
// Wheels split into tire and rim shapes. Rear lamps share one batch too: each car's glow (its
// lamps' emissive intensity, which follows its brakes and lights) rides in its instance colour's
// alpha. Each car's contact-shadow decal joins a batch of decals of its size (they are ground
// shading drawn in one render order, so their order among themselves does not matter). Car paint
// and bicycle frames, one material per colour, share a white material per finish with the colour per
// instance; bicycles' rigid parts and the driven car's wipers join like any part. Other transparent
// parts keep their own draws (brake glows have BrakeGlows above).
class MultiDrawTraffic {
  constructor(scene, camera = null) {
    this.scene = scene;
    this.camera = camera;
    this.entries = new Map();
    this.pieces = new WeakMap();
    this.glow = new THREE.Vector4();
    this.flushes = 0;
    this.shapes = new Map(); // canonical decal planes by size
    this.masks = new WeakMap(); // batched part -> its own layer mask
  }

  add(car) {
    const { body, wheels, tail } = car.userData;
    car.updateMatrixWorld();
    const far = !!this.camera && car.position.distanceToSquared(this.camera.position) > TRAFFIC_DETAIL_M ** 2;
    for (const part of body.children) {
      if (!part.isMesh || part.material.transparent) continue;
      if (far && DETAIL_PARTS.has(part.name)) {
        this.restore(part);
        this.hide(part); // drawn by neither the batch nor itself this frame
        continue;
      }
      if (part.material === tail) this.addTail(part, tail);
      else if (part.material.userData.batchTint) this.addTinted(part);
      else this.addPart(part, part.material, part.geometry);
    }
    for (const { wheel } of wheels) {
      const materials = [wheel.material].flat();
      if (materials.length === 1) {
        this.addPart(wheel, materials[0], wheel.geometry);
        continue;
      }
      let pieces = this.pieces.get(wheel.geometry);
      if (!pieces) {
        pieces = splitGroups(wheel.geometry);
        this.pieces.set(wheel.geometry, pieces);
      }
      wheel.geometry.groups.forEach((group, k) => this.addPart(wheel, materials[group.materialIndex ?? k], pieces[k]));
    }
    // (the driven car's wiper blades sweep on their own mounts, outside the body's own parts)
    for (const arm of car.userData.wipers ?? []) this.addPart(arm, arm.material, arm.geometry);
    // The soft contact shadow under each car: one transparent decal, the same for a body style. Past
    // the detail distance it is a smudge a few pixels across under a car of a dozen, and is left out.
    this.addBlob(car.userData.blob, far);
  }

  addBlob(blob, far) {
    if (!blob?.isMesh) return;
    if (far) {
      this.restore(blob);
      this.hide(blob);
      return;
    }
    this.addPart(blob, blob.material, this.canonical(blob.geometry), `blob:${blob.material.id}:${blob.renderOrder}`);
  }

  addBike(bike) {
    bike.updateMatrixWorld();
    const far = !!this.camera && bike.position.distanceToSquared(this.camera.position) > TRAFFIC_DETAIL_M ** 2;
    const { rider } = bike.userData;
    if (rider) rider.traverse((o) => o.isSkinnedMesh && (o.castShadow = !far));
    for (const part of bikeParts(bike)) {
      if (part.material.transparent) continue;
      if (far && bikeDetail(part)) {
        this.restore(part);
        this.hide(part); // drawn by neither the batch nor itself this frame
        continue;
      }
      if (part.material.userData.batchTint) this.addTinted(part);
      else this.addPart(part, part.material, part.geometry);
    }
    this.addBlob(bike.userData.blob, far);
  }

  // Parts whose material says `batchTint` (car paint and bicycle frames, one material per colour)
  // share one white material per tint and carry their colour in the instance colour.
  addTinted(part) {
    this.restore(part);
    const source = part.material;
    const key = `tint:${source.userData.batchTint}:${source.type}:${part.castShadow}`;
    if (!this.entries.has(key)) {
      const material = source.clone();
      material.color.set(0xffffff);
      // (a clone leaves the shader hooks behind: keep the source's, so snow and the analytic night
      // lights reach the batch through the same uniforms)
      material.onBeforeCompile = source.onBeforeCompile;
      material.customProgramCacheKey = source.customProgramCacheKey;
      // (and no surface of its own: the weather wets the sources, whose darkened colours become the
      // instance colours, and the batch takes their wet finish in flush, instead of being darkened twice)
      material.userData = { batchTinted: source.userData.batchTint };
      const entry = this.entry(key, material, part);
      entry.owned = true;
      entry.colors = [];
    }
    if (this.addPart(part, null, part.geometry, key)) this.entries.get(key).colors.push(source.color);
  }

  // Cars build their own contact-shadow plane; planes of the same size share one batch shape.
  canonical(geometry) {
    if (!geometry.parameters) return geometry;
    const key = `${geometry.type}:${JSON.stringify(geometry.parameters)}`;
    let shape = this.shapes.get(key);
    if (!shape) {
      shape = geometry;
      this.shapes.set(key, shape);
    }
    return shape;
  }

  // Rear lamps batch by colour and glow colour; the glow strength is per instance.
  addTail(part, tail) {
    this.restore(part); // (its own layers, before a new batch copies them)
    const key = `tail:${tail.color.getHex()}:${tail.emissive.getHex()}:${part.castShadow}`;
    if (!this.entries.has(key)) {
      const entry = this.entry(key, lampGlowMaterial(tail), part);
      entry.owned = true;
      entry.glows = [];
    }
    if (this.addPart(part, null, part.geometry, key)) this.entries.get(key).glows.push(tail.emissiveIntensity);
  }

  entry(key, material, part) {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = {
        material,
        castShadow: part.castShadow,
        receiveShadow: part.receiveShadow,
        parts: [],
        shapes: [],
        batch: null,
        idle: 0,
        owned: false,
        renderOrder: part.renderOrder,
        layers: part.layers.mask, // (the contact shadows skip the wet-road mirror)
        seen: new Map(), // shape -> the flush that last drew it
      };
      this.entries.set(key, entry);
    }
    return entry;
  }

  // A batched part leaves every camera's layers until it is added again: its own mask is kept.
  hide(part) {
    if (!this.masks.has(part)) this.masks.set(part, part.layers.mask);
    part.layers.mask = 0;
  }

  restore(part) {
    const mask = this.masks.get(part);
    if (mask === undefined) return;
    part.layers.mask = mask;
    this.masks.delete(part);
  }

  addPart(part, material, geometry, key = `${material.id}:${part.castShadow}`) {
    // Keep the source mesh as the animation target. Its visibility still belongs to the animator.
    this.restore(part);
    for (let object = part; object; object = object.parent) if (!object.visible) return false;
    const entry = this.entry(key, material, part);
    entry.name ??= `moving traffic ${part.name || "wheels"}`;
    entry.parts.push(part);
    entry.shapes.push(geometry);
    entry.seen.set(geometry, this.flushes);
    return true;
  }

  // Room for the shapes this material has drawn lately and `count` instances; rebuilt when
  // outgrown. A rebuild leaves out shapes no car has drawn for IDLE_FLUSHES frames, so a long
  // drive past many body styles does not grow the batch without bound.
  prepare(entry, count) {
    const known = entry.batch?.userData.geometryIds;
    const missing = entry.shapes.some((shape) => !known?.has(shape));
    if (entry.batch && !missing && count <= entry.batch.maxInstanceCount) return entry.batch;
    for (const [shape, flush] of entry.seen) if (this.flushes - flush > IDLE_FLUSHES) entry.seen.delete(shape);
    const shapes = [...entry.seen.keys()];
    const views = harmonize(shapes);
    let vertices = 0,
      indices = 0;
    for (const view of views) {
      vertices += view.getAttribute("position").count;
      indices += view.getIndex()?.count ?? 0;
    }
    const capacity = Math.max(16, count * 2, entry.batch?.maxInstanceCount ?? 0);
    const batch = new THREE.BatchedMesh(capacity, vertices, Math.max(1, indices), entry.material);
    batch.name = entry.name ?? "moving-traffic-batch";
    batch.renderOrder = entry.renderOrder;
    batch.layers.mask = entry.layers;
    batch.castShadow = entry.castShadow;
    batch.receiveShadow = entry.receiveShadow;
    batch.sortObjects = false;
    batch.frustumCulled = false; // its instances move; each is culled on its own
    batch.userData.geometryIds = new Map(shapes.map((shape, i) => [shape, batch.addGeometry(views[i])]));
    const first = batch.userData.geometryIds.values().next().value;
    for (let i = 0; i < capacity; i++) batch.setVisibleAt(batch.addInstance(first), false);
    batch.userData.shown = 0;
    this.retire(entry.batch);
    this.scene.add(batch);
    entry.batch = batch;
    return batch;
  }

  flush() {
    this.flushes++;
    for (const [key, entry] of this.entries) {
      const { parts, shapes } = entry;
      const count = parts.length;
      if (!count) {
        if (entry.batch?.userData.shown) {
          for (let i = 0; i < entry.batch.userData.shown; i++) entry.batch.setVisibleAt(i, false);
          entry.batch.userData.shown = 0;
        }
        if (++entry.idle > IDLE_FLUSHES) {
          this.retire(entry.batch);
          if (entry.owned) entry.material.dispose();
          this.entries.delete(key);
        }
        continue;
      }
      entry.idle = 0;
      if (entry.colors) {
        const finish = parts[0].material;
        entry.material.roughness = finish.roughness;
        entry.material.metalness = finish.metalness;
        entry.material.envMapIntensity = finish.envMapIntensity;
      }
      const batch = this.prepare(entry, count);
      const ids = batch.userData.geometryIds;
      for (let i = 0; i < count; i++) {
        const geometry = ids.get(shapes[i]);
        if (batch.getGeometryIdAt(i) !== geometry) batch.setGeometryIdAt(i, geometry);
        setMatrixIfChanged(batch, i, parts[i].matrixWorld);
        if (entry.glows) setColorIfChanged(batch, i, this.glow.set(1, 1, 1, entry.glows[i]));
        else if (entry.colors)
          setColorIfChanged(batch, i, this.glow.set(entry.colors[i].r, entry.colors[i].g, entry.colors[i].b, 1));
        if (!batch.getVisibleAt(i)) batch.setVisibleAt(i, true);
        this.hide(parts[i]);
      }
      for (let i = count; i < batch.userData.shown; i++) batch.setVisibleAt(i, false);
      batch.userData.shown = count;
      parts.length = 0;
      shapes.length = 0;
      if (entry.glows) entry.glows.length = 0;
      if (entry.colors) entry.colors.length = 0;
    }
  }

  retire(batch) {
    if (!batch) return;
    batch.removeFromParent();
    // The source car factory owns the materials; the batch owns its copied geometry.
    batch.dispose();
  }
}

// An instance's matrix is uploaded with the whole matrix texture, so write it only when it moved: a
// fleet waiting at a light (and every parked bicycle) then uploads no matrices that frame.
export function setMatrixIfChanged(batch, index, matrix) {
  const data = batch._matricesTexture?.image.data;
  const e = matrix.elements,
    k = index * 16;
  if (data) {
    let same = true;
    for (let i = 0; i < 16 && same; i++) same = data[k + i] === Math.fround(e[i]);
    if (same) return false;
  }
  batch.setMatrixAt(index, matrix);
  return true;
}

// An instance colour is uploaded with the whole colour texture, so set it only when it differs: a
// steady fleet (lamps neither braking nor switching) then uploads no colours at all. (The texture holds
// 32-bit floats, so compare in that precision.)
export function setColorIfChanged(batch, index, rgba) {
  const data = batch._colorsTexture?.image.data;
  const k = index * 4;
  const f = Math.fround;
  if (
    data &&
    data[k] === f(rgba.x) &&
    data[k + 1] === f(rgba.y) &&
    data[k + 2] === f(rgba.z) &&
    data[k + 3] === f(rgba.w)
  )
    return false;
  batch.setColorAt(index, rgba);
  return true;
}

// A rear-lamp material whose glow strength comes from each batched instance: the instance colour's
// alpha scales the emissive light (the colour itself stays white, so the lamp's own colour holds).
export function lampGlowMaterial(tail) {
  const material = tail.clone();
  material.emissiveIntensity = 1;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vLampGlow;")
      .replace(
        "#include <color_vertex>",
        `#include <color_vertex>
        #ifdef USE_BATCHING_COLOR
          vLampGlow = getBatchingColor( getIndirectIndex( gl_DrawID ) ).a;
        #else
          vLampGlow = 1.0;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vLampGlow;")
      .replace(
        "#include <emissivemap_fragment>",
        "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLampGlow;",
      );
  };
  material.customProgramCacheKey = () => "batched-lamp-glow";
  return material;
}
