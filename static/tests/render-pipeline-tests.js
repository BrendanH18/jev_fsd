// Live WebGL checks for the render pipeline: multi-draw batches, the wet-road mirror's skipped
// layers, Ultra's depth prepass and the daytime headlights. Run through runRenderTests (render-tests.js)
// from the simulator page, after a frame has been drawn.
import { LAYER } from "../js/render/scene.js";
import { MIRROR_SKIP_LAYER } from "../js/render/reflection.js";
import { lighting } from "../js/render/atmosphere.js";
import { profileDrawCalls } from "./render-profile.js";

const drainErrors = (gl) => {
  for (let i = 0; i < 10 && gl.getError() !== gl.NO_ERROR; i++) {
    /* drain earlier errors */
  }
};

// Draw calls that reach the given pass, as [object, material] pairs, for one frame.
function drawsIn(view, pass) {
  const renderer = view.renderer,
    original = renderer.renderBufferDirect,
    draws = [];
  renderer.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
    if (pass(camera, renderer.getRenderTarget())) draws.push([object, material]);
    return original.call(this, camera, scene, geometry, material, object, group);
  };
  try {
    view.render(0);
  } finally {
    renderer.renderBufferDirect = original;
  }
  return draws;
}

export function runRenderPipelineTests(check, app = window.__jev) {
  const view = app?.view;
  if (!view) return;
  const gl = view.renderer.getContext();
  const quality = view.quality,
    wet = lighting.wet.value,
    paused = app.world.paused;
  app.world.paused = true;
  try {
    drainErrors(gl);
    // The breakdown accounts for every draw the renderer counts.
    const info = view.renderer.info,
      autoReset = info.autoReset;
    info.autoReset = false;
    info.reset();
    let breakdown;
    try {
      breakdown = profileDrawCalls(app);
    } finally {
      info.autoReset = autoReset;
    }
    check(
      "the draw-call breakdown accounts for every draw call in the frame",
      breakdown.draw_calls === info.render.calls && breakdown.draw_calls > 0 && breakdown.passes.main?.draws > 0,
    );

    // Multi-draw batches replace the instanced chunks wherever the extension exists.
    const batched = [];
    view.scene.traverse((o) => {
      if (o.isBatchedMesh) batched.push(o);
    });
    const hasMultiDraw = !!gl.getExtension("WEBGL_multi_draw");
    check(
      "scenery batches follow WEBGL_multi_draw support",
      view.multiDraw === hasMultiDraw && (hasMultiDraw ? batched.length > 0 : batched.length === 0),
    );
    if (hasMultiDraw) {
      check(
        "street trees and parked cars draw through multi-draw batches",
        batched.some((o) => o.name.startsWith("Street trees")) &&
          (app.world.parked.list.length === 0 || batched.some((o) => o.name.startsWith("Parked cars"))),
      );
      const treeDraws = breakdown.top
        .filter((row) => row.label.startsWith("Street trees"))
        .reduce((n, r) => n + r.draws, 0);
      check("batched trees take a handful of draws per pass", treeDraws > 0 && treeDraws < 60);
    }

    // Daylight: the driven car's unlit headlamps neither light nor shadow the scene.
    const lamps = app.egoMesh.userData.headlights ?? [];
    check(
      "unlit headlamps are left out of the frame",
      lamps.length > 0 && lamps.every((l) => l.visible === l.intensity > 0),
    );

    // Wet roads: the mirror never draws a ground layer, which faces away from it.
    const groundMeshes = [];
    view.scene.traverse((o) => {
      if (
        o.isMesh &&
        o.renderOrder >= LAYER.grass &&
        o.renderOrder <= LAYER.pool &&
        o.layers.mask === 1 << MIRROR_SKIP_LAYER
      )
        groundMeshes.push(o);
    });
    view.setQuality("high");
    lighting.wet.value = 1;
    const mirrorDraws = drawsIn(view, (_camera, target) => target === view.reflection.rt);
    lighting.wet.value = wet;
    check(
      "the wet-road mirror skips every ground layer and still draws the street",
      groundMeshes.length > 0 &&
        mirrorDraws.length > 0 &&
        !mirrorDraws.some(([o]) => o.layers.mask === 1 << MIRROR_SKIP_LAYER) &&
        view.camera.layers.isEnabled(MIRROR_SKIP_LAYER) &&
        view.reflection.mirror.layers.mask === 1,
    );
    check("wet High frame with the skipped layers draws without GL errors", gl.getError() === gl.NO_ERROR);

    // Ultra: multisampled colour beside a half-size depth prepass, with no shadow pass of its own.
    view.setQuality("ultra");
    const prepass = drawsIn(view, (_camera, target) => target === view.post.depthRT);
    check(
      "Ultra keeps MSAA beside the occlusion's depth prepass",
      view.post.sceneRT.samples > 0 &&
        !!view.post.depthRT &&
        view.post.ao.depthTexture === view.post.depthRT.depthTexture &&
        view.post.depthRT.width === Math.ceil(view.post.sceneRT.width / 2),
    );
    check(
      "the depth prepass draws opaque geometry only",
      prepass.length > 0 && prepass.every(([, m]) => !m.transparent && m.depthWrite !== false),
    );
    check("Ultra frame with the depth prepass draws without GL errors", gl.getError() === gl.NO_ERROR);
  } finally {
    view.setQuality(quality);
    lighting.wet.value = wet;
    app.world.paused = paused;
  }
}
