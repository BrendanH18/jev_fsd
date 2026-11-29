// Wet-road mirror pass: ground layers skipped, fog-limited distance culling, rain rings and state restore.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { GroundReflection, MIRROR_SKIP_LAYER, mirrorFar, reflection, skipInMirror, wetReflective } = await import(
  "../static/js/render/reflection.js"
);
const { LAYER, groundLayer } = await import("../static/js/render/scene.js");
const { lighting } = await import("../static/js/render/atmosphere.js");

// The fog leaves 2% of a surface's color at the mirror's far plane, and never less than 60 m.
assert.equal(mirrorFar(0, 6000), 6000);
assert.equal(mirrorFar(undefined, 6000), 6000);
assert.equal(Math.round(mirrorFar(0.0065, 6000)), 305, "rain");
assert.equal(Math.round(mirrorFar(0.022, 6000)), 90, "fog");
assert.equal(mirrorFar(1, 6000), 60, "never nearer than 60 m");
assert.equal(mirrorFar(0.0001, 6000), 6000, "never beyond the camera");
assert.equal(mirrorFar(0.0065, NaN), mirrorFar(0.0065, 6000), "a broken camera far falls back");
assert.ok(Math.abs(Math.exp(-((0.0065 * mirrorFar(0.0065, 6000)) ** 2)) - 0.02) < 0.001);

// Ground layers sit on the skip layer only; skipInMirror reaches children.
const road = groundLayer(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshStandardMaterial()), LAYER.asphalt);
assert.equal(road.layers.mask, 1 << MIRROR_SKIP_LAYER);
const group = new THREE.Group().add(new THREE.Mesh(), new THREE.Group().add(new THREE.Mesh()));
skipInMirror(group);
let skipped = 0;
group.traverse((o) => {
  if (o.layers.mask === 1 << MIRROR_SKIP_LAYER) skipped++;
});
assert.equal(skipped, 4);

// A fake renderer records what the mirror pass draws with.
const calls = [];
let target = null;
const renderer = {
  getRenderTarget: () => target,
  getActiveCubeFace: () => 0,
  getActiveMipmapLevel: () => 0,
  setRenderTarget(t) {
    target = t;
  },
  clear() {},
  render(_scene, camera) {
    calls.push({
      target,
      mask: camera.layers.mask,
      sampler: reflection.texture.value,
      visible: [near.visible, far.visible, farSky.visible, farHidden.visible],
      small: [tiny.visible, closeTiny.visible],
    });
  },
};
const scene = new THREE.Scene();
// A house in the fog's reach, one well beyond it, a never-culled sky-like mesh out there, and a
// distant mesh the main view hides already (it must stay hidden afterwards).
const box = new THREE.BoxGeometry(10, 10, 10);
const near = new THREE.Mesh(box);
near.position.set(0, 5, -200);
const far = new THREE.Mesh(box);
far.position.set(0, 5, -400);
const farSky = new THREE.Mesh(box);
farSky.position.set(0, 5, -400);
farSky.frustumCulled = false;
const farHidden = new THREE.Mesh(box);
farHidden.position.set(0, 5, -400);
farHidden.visible = false;
const farInstanced = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial(), 2);
farInstanced.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 5, -500));
farInstanced.setMatrixAt(1, new THREE.Matrix4().makeTranslation(30, 5, -520));
// A 0.2 m prop 100 m off is narrower than half a quarter-size mirror texel; 10 m off it is not.
const tiny = new THREE.Mesh(new THREE.SphereGeometry(0.1));
tiny.position.set(0, 1, -100);
const closeTiny = new THREE.Mesh(new THREE.SphereGeometry(0.1));
closeTiny.position.set(0, 1, 0);
scene.add(near, far, farSky, farHidden, farInstanced, tiny, closeTiny);
scene.updateMatrixWorld();
scene.fog = new THREE.FogExp2(0xffffff, 0.0065);
const camera = new THREE.PerspectiveCamera(58, 1.6, 0.3, 6000);
camera.position.set(0, 3, 10);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const mirror = new GroundReflection(renderer, scene, camera);
mirror.setSize(1440, 900);
lighting.wet.value = 0;
assert.equal(mirror.render(), false, "dry: no mirror pass");
assert.equal(calls.length, 0);
lighting.wet.value = 1;
const outer = { name: "outer" };
target = outer;
assert.equal(mirror.render(), true);
assert.equal(calls.length, 1);
assert.equal(calls[0].mask, 1, "the mirror camera draws layer 0 only");
assert.equal(calls[0].target === mirror.rt, true);
assert.equal(calls[0].sampler, null, "the reflection sampler is unbound while its target is drawn");
assert.equal(Math.round(mirror.cullDistance), 305);
assert.deepEqual(calls[0].visible, [true, false, true, false], "only meshes wholly beyond the fog are left out");
assert.deepEqual(calls[0].small, [false, true], "props smaller than a mirror texel are left out");
assert.equal([near, far, farSky, tiny].every((o) => o.visible) && !farHidden.visible, true, "visibility comes back");
assert.equal(farInstanced.visible, true);
assert.equal(target === outer, true, "the caller's render target is restored");
assert.equal(reflection.texture.value === mirror.rt.texture, true);
assert.equal(reflection.strength.value, 1);
// The texture matrix projects a road point to the same place whatever the far plane.
const point = new THREE.Vector4(2, 0, -3, 1).applyMatrix4(reflection.matrix.value);
assert.ok(point.w > 0 && point.x / point.w > 0 && point.x / point.w < 1);

// In clear weather nothing is left out.
scene.fog.density = 0;
mirror.render();
assert.deepEqual(calls.at(-1).visible, [true, true, true, false]);
assert.deepEqual(calls.at(-1).small, [false, true], "the texel test holds without fog");
assert.equal(mirror.cullDistance, 6000);

// A throwing pass still restores the caller's target.
target = outer;
renderer.render = () => {
  throw new Error("lost");
};
assert.throws(() => mirror.render(), /lost/);
assert.equal(target === outer, true);

// Rain rings follow the weather, clamped.
mirror.setRain(1);
assert.equal(reflection.rain.value, 1);
mirror.setRain(7);
assert.equal(reflection.rain.value, 1);
mirror.setRain(NaN);
assert.equal(reflection.rain.value, 0);

// The wet shader takes the rain and clock uniforms, and its program key still varies by gloss.
const wet = wetReflective(new THREE.MeshStandardMaterial(), 0.6);
const shader = {
  uniforms: {},
  vertexShader: THREE.ShaderLib.standard.vertexShader,
  fragmentShader: THREE.ShaderLib.standard.fragmentShader,
};
wet.onBeforeCompile(shader, null);
assert.equal(shader.uniforms.rainRings === reflection.rain, true);
assert.equal(shader.uniforms.rainTime === lighting.time, true);
assert.ok(shader.fragmentShader.includes("rainRipple( vGroundXZ, rainTime )"));
assert.ok(wet.customProgramCacheKey().startsWith("wet-0.6"));

mirror.dispose();
assert.equal(reflection.texture.value, null);
console.log("Wet-road mirror pass checks passed.");
