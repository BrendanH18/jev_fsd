// Ultra's depth prepass (which objects it draws, how it swaps cut-outs, that it restores the scene)
// and the bloom folded into the display pass.
import "./render_actor_test_support.mjs";
import assert from "node:assert/strict";

const THREE = await import("three");
const { PostFX, QUALITY, prepassRole } = await import("../static/js/render/post.js");

const mesh = (material) => new THREE.Mesh(new THREE.BoxGeometry(), material);
const opaque = mesh(new THREE.MeshStandardMaterial());
const glass = mesh(new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 }));
const decal = mesh(new THREE.MeshStandardMaterial({ depthWrite: false }));
const sky = mesh(new THREE.ShaderMaterial({ depthWrite: false, depthTest: false }));
const leafDepth = new THREE.MeshDepthMaterial({ alphaTest: 0.5 });
const leaves = mesh(new THREE.MeshStandardMaterial({ alphaTest: 0.5, alphaToCoverage: true }));
leaves.customDepthMaterial = leafDepth;
const bareCutout = mesh(new THREE.MeshStandardMaterial({ alphaTest: 0.5 }));
const wheel = mesh([new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
const mixed = mesh([new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial({ transparent: true })]);
const points = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial());

assert.equal(prepassRole(opaque), "depth");
assert.equal(prepassRole(wheel), "depth", "multi-material opaque parts draw");
assert.equal(prepassRole(glass), "hide");
assert.equal(prepassRole(decal), "hide", "ground colour layers sit on the depth-writing grass plane");
assert.equal(prepassRole(sky), "hide");
assert.equal(prepassRole(mixed), "hide");
assert.equal(prepassRole(points), "hide");
assert.equal(prepassRole(leaves), "cutout", "leaves draw with their shadow depth material");
assert.equal(prepassRole(bareCutout), "hide", "a cut-out without a depth material is left out");
assert.equal(prepassRole(new THREE.Group()), "hide");

// Run the prepass against a fake renderer: it sees only the depth-writing objects, cut-outs with
// their depth material, no shadow update, then everything comes back as it was.
const scene = new THREE.Scene();
const hiddenParent = new THREE.Group();
hiddenParent.visible = false;
const insideHidden = mesh(new THREE.MeshStandardMaterial({ transparent: true }));
hiddenParent.add(insideHidden);
scene.add(opaque, glass, decal, sky, leaves, bareCutout, wheel, points, hiddenParent);
const camera = new THREE.PerspectiveCamera();
const seen = [];
let target = null;
const renderer = {
  shadowMap: { autoUpdate: true },
  setRenderTarget(t) {
    target = t;
  },
  clear() {},
  render(s, c) {
    assert.equal(s === scene && c === camera, true);
    assert.equal(this.shadowMap.autoUpdate, false, "the prepass never renders a shadow map");
    assert.equal(s.overrideMaterial === post.prepassMaterial, true);
    s.traverseVisible((o) => {
      if (o.isMesh || o.isPoints) seen.push([o, o.material]);
    });
  },
};
const post = Object.assign(Object.create(PostFX.prototype), {
  scene,
  camera,
  depthRT: { name: "depth" },
  prepassMaterial: new THREE.MeshBasicMaterial({ colorWrite: false }),
  prepassHidden: [],
  prepassSwapped: [],
});
const leafMaterial = leaves.material;
post.depthPrepass(renderer);
assert.equal(target === post.depthRT, true);
assert.deepEqual(
  seen.map(([o]) => [opaque, leaves, wheel].indexOf(o)),
  [0, 1, 2],
);
assert.equal(seen[1][1] === leafDepth, true);
assert.equal(leafDepth.allowOverride, true, "the depth material's override flag is restored");
assert.equal(leaves.material === leafMaterial, true);
assert.equal(scene.overrideMaterial, null);
assert.equal(renderer.shadowMap.autoUpdate, true);
for (const o of [glass, decal, sky, bareCutout, points]) assert.equal(o.visible, true);
assert.equal(hiddenParent.visible, false, "an invisible subtree stays invisible");
assert.equal(insideHidden.visible, true);
assert.equal(post.prepassHidden.length + post.prepassSwapped.length, 0);

// A throwing render restores the scene too.
renderer.render = () => {
  throw new Error("lost");
};
assert.throws(() => post.depthPrepass(renderer), /lost/);
assert.equal(glass.visible, true);
assert.equal(leaves.material === leafMaterial, true);
assert.equal(scene.overrideMaterial, null);
assert.equal(renderer.shadowMap.autoUpdate, true);

// Every preset that post-processes gets the multisampled colour pass; only Ultra adds occlusion.
assert.deepEqual(
  Object.entries(QUALITY).map(([name, q]) => [name, q.post, q.ao]),
  [
    ["low", false, false],
    ["high", true, false],
    ["ultra", true, true],
  ],
);
// The glow is composited at half size and added by the display pass: the bloom never writes
// into the scene target, and the renderer's clear state comes back.
globalThis.Image ??= class {};
let active = null;
const writes = [];
const gl = {
  capabilities: { maxSamples: 4 },
  clearColor: new THREE.Color(0x123456),
  clearAlpha: 0.75,
  autoClear: true,
  getDrawingBufferSize: (v) => v.set(160, 90),
  getRenderTarget: () => active,
  getActiveCubeFace: () => 0,
  getActiveMipmapLevel: () => 0,
  getClearColor(out) {
    return out.copy(this.clearColor);
  },
  getClearAlpha() {
    return this.clearAlpha;
  },
  setClearColor(color, alpha) {
    this.clearColor.copy(color);
    this.clearAlpha = alpha;
  },
  setRenderTarget(target) {
    active = target;
  },
  clear() {},
  render() {
    writes.push(active);
  },
};
const real = new PostFX(gl, new THREE.Scene(), camera);
const glow = real.renderBloom(gl, real.sceneRT);
const b = real.bloom;
assert.equal(glow === b.renderTargetsHorizontal[0].texture, true);
assert.equal(writes.length, 2 + 2 * b.nMips, "bright pass, two blurs per mip and the composite");
assert.equal(writes.includes(real.sceneRT), false, "nothing is copied back onto the scene");
assert.equal(writes[0] === b.renderTargetBright && writes.at(-1) === b.renderTargetsHorizontal[0], true);
assert.equal(gl.clearColor.getHex() === 0x123456 && gl.clearAlpha === 0.75 && gl.autoClear === true, true);
assert.ok(real.display.fragmentShader.includes("texel.rgb += texture2D(tBloom, vUv).rgb;"));
assert.equal(real.display.uniforms.tBloom.value, null);
// A throwing step still restores the clear state.
const quadRender = b._fsQuad.render;
b._fsQuad.render = () => {
  throw new Error("lost");
};
assert.throws(() => real.renderBloom(gl, real.sceneRT), /lost/);
assert.equal(gl.clearAlpha === 0.75 && gl.autoClear === true, true);
b._fsQuad.render = quadRender;
real.dispose();
console.log("Depth prepass and bloom checks passed.");
