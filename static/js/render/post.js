// Post-processing. The scene renders into a 4x multisampled HDR target, bloom picks out whatever
// is brighter than white (lamps, signals, headlights), and one pass adds the glow, tone-maps,
// grades and dithers the image before SMAA smooths the edges.
// Ambient occlusion (Ultra) needs a depth texture, and a multisampled depth buffer does not
// reliably resolve into one on every browser. So Ultra first draws a depth-only prepass at the
// occlusion's half resolution and reads its depth, and the colour pass keeps multisampling and
// alpha to coverage for leaf edges (see depthPrepass below).
//
// Quality presets:
//   low     direct render to the antialiased canvas, no post-processing, 1x pixel ratio
//   high    4x MSAA + bloom + SMAA, 1x pixel ratio, quarter-size wet reflections
//   ultra   adds ambient occlusion from a half-size depth prepass, up to 2x pixel ratio and
//           half-size wet reflections

import * as THREE from "three";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { cullForPass, restoreCulled } from "./pass-culling.js";

// Ambient occlusion fades out between these view depths (meters): depth-reconstructed normals are
// noise a few hundred meters out, and occlusion there is invisible anyway.
export const AO_FADE_M = [60, 160];

// Name the full-screen passes' materials, so a render profile's post-processing draws say which pass
// they belong to ("Bloom blur 2", "SMAA edges") instead of an anonymous ShaderMaterial. Names change no
// shader. Missing passes or materials are skipped.
export function namePassMaterials(post) {
  const name = (material, label) => {
    if (material && !material.name) material.name = label;
  };
  name(post.display, "Display grade");
  const bloom = post.bloom;
  if (bloom) {
    name(bloom.materialHighPassFilter, "Bloom bright pass");
    (bloom.separableBlurMaterials ?? []).forEach((m, i) => name(m, `Bloom blur ${i}`));
    name(bloom.compositeMaterial, "Bloom composite");
    name(bloom.blendMaterial, "Bloom blend");
  }
  const smaa = post.smaa;
  if (smaa) {
    name(smaa._materialEdges, "SMAA edges");
    name(smaa._materialWeights, "SMAA weights");
    name(smaa._materialBlend, "SMAA blend");
  }
  const ao = post.ao;
  if (ao) {
    name(ao.gtaoMaterial, "GTAO");
    name(ao.pdMaterial, "GTAO denoise");
    name(ao.copyMaterial, "GTAO copy");
    name(ao.blendMaterial, "GTAO blend");
  }
  return post;
}

// Display-referred grade. Contrast pivots around mid-grey, saturation is measured against Rec. 709
// luma, and a half-step of blue-noise-like dither hides 8-bit banding in smooth sky gradients.
const displayShader = {
  vertexShader: `
    precision highp float;
    uniform mat4 projectionMatrix, modelViewMatrix;
    attribute vec3 position;
    attribute vec2 uv;
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    precision highp float;
    #include <tonemapping_pars_fragment>
    #include <colorspace_pars_fragment>
    uniform sampler2D tDiffuse, tBloom;
    uniform float contrast, saturation, vignette, aspect, seed;
    uniform vec3 tint;
    varying vec2 vUv;
    float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      texel.rgb += texture2D(tBloom, vUv).rgb; // the glow, added here rather than copied onto the scene
      texel.rgb = ACESFilmicToneMapping(texel.rgb);
      vec3 c = sRGBTransferOETF(texel).rgb;
      c = (c - 0.5) * contrast + 0.5;
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(luma), c, saturation) * tint;
      vec2 q = (vUv - 0.5) * vec2(aspect, 1.0);
      c *= 1.0 - vignette * smoothstep(0.35, 1.05, length(q));
      c += (ign(gl_FragCoord.xy + seed * 5.588238) - 0.5) / 255.0;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), texel.a);
    }`,
};

export const QUALITY = {
  low: { post: false, ao: false, pixelRatio: 1, shadowMap: 2048, reflectionScale: 0.25 },
  high: { post: true, ao: false, pixelRatio: 1, shadowMap: 2048, reflectionScale: 0.25 },
  ultra: { post: true, ao: true, pixelRatio: 2, shadowMap: 4096, reflectionScale: 0.5 },
};

// The depth prepass draws every opaque, depth-writing surface with one colourless material.
// Transparent and non-depth-writing materials (sky, glass, glows, the ground's colour layers over
// the depth-writing grass plane), points and lines are hidden for it. Cut-outs (leaves) draw with
// their shadow depth material when they have one, so the occlusion sees the same holes and sway
// as the shadows; otherwise they are hidden too.
export function prepassRole(object) {
  if (!object.material || object.isPoints || object.isLine || object.isSprite) return "hide";
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  let cutout = false;
  for (const m of materials) {
    if (!m || m.transparent || m.depthWrite === false || m.depthTest === false || m.colorWrite === false) return "hide";
    if (m.alphaTest > 0 || m.alphaToCoverage) cutout = true;
  }
  if (!cutout) return "depth";
  return object.customDepthMaterial ? "cutout" : "hide";
}

export class PostFX {
  constructor(renderer, scene, camera, { ao = false } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    const { x: w, y: h } = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.samples = Math.min(4, renderer.capabilities?.maxSamples ?? 4);
    this.disposed = false;
    this.clearColor = new THREE.Color();
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: this.samples });
    this.blendRT = null;
    this.depthRT = null;
    this.ao = null;
    this.prepassMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    this.prepassHidden = [];
    this.prepassSwapped = [];
    this.prepassCulled = [];
    this.forward = new THREE.Vector3();
    this.eye = new THREE.Vector3();
    this.setAO(ao);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.32, 0.45, 1.0);
    this.bloomClear = new THREE.Color();
    this.noBloom = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    this.noBloom.needsUpdate = true;
    // SMAA detects edges in display space. Keep one RGBA8 input for all three SMAA passes.
    this.displayRT = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    this.display = new THREE.RawShaderMaterial({
      ...displayShader,
      uniforms: {
        tDiffuse: { value: null },
        tBloom: { value: null },
        toneMappingExposure: { value: 1 },
        contrast: { value: 1 },
        saturation: { value: 1 },
        tint: { value: new THREE.Color(1, 1, 1) },
        vignette: { value: 0 },
        aspect: { value: w / Math.max(1, h) },
        seed: { value: 0 },
      },
    });
    this.displayQuad = new FullScreenQuad(this.display);
    this.smaa = new SMAAPass();
    this.smaa._edgesRT.depthBuffer = false;
    this.smaa._weightsRT.depthBuffer = false;
    this.smaa.setSize(w, h);
    this.smaa.renderToScreen = true;
    namePassMaterials(this);
  }

  // The prepass target matches the occlusion's half resolution. Only its depth is read.
  depthTarget(w, h) {
    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.format = THREE.DepthStencilFormat;
    depthTexture.type = THREE.UnsignedInt248Type;
    return new THREE.WebGLRenderTarget(w, h, { depthTexture, stencilBuffer: true });
  }

  setAO(enabled) {
    enabled = !!enabled;
    if (this.disposed || !!this.ao === enabled) return;
    if (!enabled) {
      this.disposeAO();
      return;
    }
    const { width: w, height: h } = this.sceneRT;
    this.blendRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
    this.depthRT = this.depthTarget(Math.ceil(w / 2), Math.ceil(h / 2));

    // AO at half resolution, in world units: a meter or so of reach darkens the ground under cars,
    // the foot of every wall, and the corners of eaves and window reveals.
    this.ao = new GTAOPass(this.scene, this.camera, Math.ceil(w / 2), Math.ceil(h / 2));
    this.ao.setGBuffer(this.depthRT.depthTexture);
    this.ao.updateGtaoMaterial({
      radius: 1.5,
      distanceExponent: 1.5,
      thickness: 1.8,
      scale: 1.6,
      samples: 12,
      distanceFallOff: 1.0,
    });
    this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 3, rings: 2, samples: 8 });
    this.ao.blendIntensity = 1.0;
    // depth-reconstructed normals are noise a few hundred meters out (depth precision runs out),
    // and occlusion there is invisible anyway: fade it away with distance
    const m = this.ao.gtaoMaterial;
    m.fragmentShader = m.fragmentShader.replace(
      "ao = pow(ao, scale);",
      `ao = pow(ao, scale);\n\t\t\tao = mix(ao, 1.0, smoothstep(${AO_FADE_M[0].toFixed(1)}, ${AO_FADE_M[1].toFixed(1)}, -viewPos.z));`,
    );
    m.needsUpdate = true;
    namePassMaterials(this);
  }

  setSize(w, h) {
    if (this.disposed || !Number.isFinite(w) || !Number.isFinite(h)) return;
    w = Math.max(1, Math.floor(w));
    h = Math.max(1, Math.floor(h));
    if (w === this.sceneRT.width && h === this.sceneRT.height) return;
    this.sceneRT.setSize(w, h);
    this.blendRT?.setSize(w, h);
    this.depthRT?.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.displayRT.setSize(w, h);
    this.display.uniforms.aspect.value = w / Math.max(1, h);
    this.smaa.setSize(w, h);
    this.ao?.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
    this.bloom.setSize(w, h);
  }

  // Night asks for more bloom: lamps are the brightest things in view.
  setBloom(strength, threshold) {
    this.bloom.strength = strength;
    this.bloom.threshold = threshold;
  }

  setGrade({ contrast, saturation, tint, vignette }) {
    const u = this.display.uniforms;
    u.contrast.value = contrast;
    u.saturation.value = saturation;
    u.tint.value.copy(tint);
    u.vignette.value = vignette;
  }

  render() {
    if (this.disposed) return;
    const r = this.renderer;
    const target = r.getRenderTarget(),
      face = r.getActiveCubeFace(),
      mip = r.getActiveMipmapLevel(),
      autoClear = r.autoClear,
      alpha = r.getClearAlpha();
    r.getClearColor(this.clearColor);
    try {
      this.renderPasses(r);
    } catch (error) {
      r.setRenderTarget(target, face, mip);
      r.setClearColor(this.clearColor, alpha);
      r.autoClear = autoClear;
      throw error;
    }
  }

  // Depth only, at half resolution, before the colour pass. Shadows are left to the colour pass
  // (or the wet-road mirror before it), so the prepass never renders a shadow map of its own.
  // What the occlusion cannot use stays out of it: anything wholly deeper than the fade's far end
  // (occlusion there is 1 whatever the depth says) and props narrower than half a prepass texel.
  depthPrepass(r) {
    const hidden = this.prepassHidden,
      swapped = this.prepassSwapped,
      culled = (this.prepassCulled ??= []);
    this.camera.updateMatrixWorld();
    const texel = THREE.MathUtils.degToRad(this.camera.fov ?? 60) / Math.max(1, this.depthRT.height || 1);
    cullForPass(
      this.scene,
      {
        position: (this.eye ??= new THREE.Vector3()).setFromMatrixPosition(this.camera.matrixWorld),
        forward: this.camera.getWorldDirection((this.forward ??= new THREE.Vector3())),
        distance: AO_FADE_M[1],
        minAngle: texel * 0.5,
        layers: this.camera.layers,
      },
      culled,
    );
    this.scene.traverseVisible((object) => {
      const role = prepassRole(object);
      if (role === "hide") {
        if (object.isMesh || object.isPoints || object.isLine || object.isSprite) hidden.push(object);
      } else if (role === "cutout") swapped.push(object, object.material, object.customDepthMaterial.allowOverride);
    });
    for (const object of hidden) object.visible = false;
    for (let i = 0; i < swapped.length; i += 3) {
      const object = swapped[i];
      object.material = object.customDepthMaterial;
      object.material.allowOverride = false;
    }
    const shadows = r.shadowMap.autoUpdate,
      override = this.scene.overrideMaterial;
    r.shadowMap.autoUpdate = false;
    this.scene.overrideMaterial = this.prepassMaterial;
    // (while the renderer's counters add up over the frame, as `?stats=1` keeps them, the prepass's share)
    const counting = r.info?.autoReset === false,
      before = counting ? r.info.render.calls : 0;
    try {
      r.setRenderTarget(this.depthRT);
      r.clear();
      r.render(this.scene, this.camera);
      this.prepassDraws = counting ? r.info.render.calls - before : null;
    } finally {
      this.scene.overrideMaterial = override;
      r.shadowMap.autoUpdate = shadows;
      for (const object of hidden) object.visible = true;
      for (let i = 0; i < swapped.length; i += 3) {
        swapped[i].customDepthMaterial.allowOverride = swapped[i + 2];
        swapped[i].material = swapped[i + 1];
      }
      hidden.length = 0;
      swapped.length = 0;
      restoreCulled(culled);
    }
  }

  renderPasses(r) {
    if (this.ao) this.depthPrepass(r);
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(this.scene, this.camera);
    let source = this.sceneRT;
    if (this.ao) {
      this.ao.render(r, this.blendRT, this.sceneRT);
      source = this.blendRT;
    }
    const u = this.display.uniforms;
    u.tBloom.value = this.renderBloom(r, source) ?? this.noBloom;
    u.tDiffuse.value = source.texture;
    u.toneMappingExposure.value = r.toneMappingExposure;
    u.seed.value = (u.seed.value + 1) % 64;
    r.setRenderTarget(this.displayRT);
    this.displayQuad.render(r);
    this.smaa.render(r, null, this.displayRT);
  }

  // UnrealBloomPass's own render ends by copying the glow additively onto the full-size scene
  // target: one more full-resolution read and write of half-float colour every frame. The display
  // pass adds the glow as it tone-maps instead, so this runs the pass's other steps (bright-pass,
  // blurred mips, composite) and returns the composited glow at half resolution.
  renderBloom(r, source) {
    const b = this.bloom;
    const autoClear = r.autoClear,
      alpha = r.getClearAlpha();
    r.getClearColor(this.bloomClear);
    r.autoClear = false;
    r.setClearColor(b.clearColor, 0);
    try {
      const quad = b._fsQuad;
      b.highPassUniforms.tDiffuse.value = source.texture;
      b.highPassUniforms.luminosityThreshold.value = b.threshold;
      quad.material = b.materialHighPassFilter;
      r.setRenderTarget(b.renderTargetBright);
      r.clear();
      quad.render(r);
      let input = b.renderTargetBright;
      for (let i = 0; i < b.nMips; i++) {
        const blur = b.separableBlurMaterials[i],
          horizontal = b.renderTargetsHorizontal[i];
        quad.material = blur;
        blur.uniforms.colorTexture.value = input.texture;
        blur.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
        if (blur.uniforms.pairTaps) blur.uniforms.pairTaps.value = input.width === horizontal.width;
        r.setRenderTarget(horizontal);
        r.clear();
        quad.render(r);
        blur.uniforms.colorTexture.value = horizontal.texture;
        blur.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
        if (blur.uniforms.pairTaps) blur.uniforms.pairTaps.value = true;
        r.setRenderTarget(b.renderTargetsVertical[i]);
        r.clear();
        quad.render(r);
        input = b.renderTargetsVertical[i];
      }
      const composite = b.compositeMaterial;
      quad.material = composite;
      composite.uniforms.bloomStrength.value = b.strength;
      composite.uniforms.bloomRadius.value = b.radius;
      composite.uniforms.bloomTintColors.value = b.bloomTintColors;
      r.setRenderTarget(b.renderTargetsHorizontal[0]);
      r.clear();
      quad.render(r);
      return b.renderTargetsHorizontal[0].texture;
    } finally {
      r.setClearColor(this.bloomClear, alpha);
      r.autoClear = autoClear;
    }
  }

  disposeAO() {
    this.blendRT?.dispose();
    this.depthRT?.dispose();
    this.blendRT = null;
    this.depthRT = null;
    if (!this.ao) return;
    // The vendored GTAOPass omits these shader materials from its own dispose().
    this.ao.gtaoMaterial.dispose();
    this.ao.blendMaterial.dispose();
    this.ao.dispose();
    this.ao = null;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.sceneRT.dispose();
    this.displayRT.dispose();
    this.prepassMaterial.dispose();
    this.display.dispose();
    this.displayQuad.dispose();
    this.smaa.dispose();
    this.disposeAO();
    this.bloom.dispose();
    this.noBloom.dispose();
  }
}
