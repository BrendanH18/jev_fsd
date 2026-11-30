// Run from the simulator console (its import map provides Three.js):
// await import('/tests/render-tests.js').then(m => m.runRenderTests())
import * as THREE from "three";
import { checkWeatherDraws, runRendererRegressions } from "./renderer-regressions.js";
import { runRenderLightTests } from "./render-light-tests.js";
import { chunkLOD } from "../js/render/lod.js";
import { createCarMesh, addHeadlights, buildParkedCars, hideParkedCar } from "../js/render/cars.js";
import { CAR } from "../js/sim/vehicle.js";
import { VEHICLE_MODELS } from "../js/sim/vehicle-models.js";
import { buildTrees } from "../js/render/trees.js";
import { SceneView, groundLayer, LAYER } from "../js/render/scene.js";
import { GroundReflection, reflection } from "../js/render/reflection.js";
import { atmosphereFor, lighting, sunPosition } from "../js/render/atmosphere.js";
import { PostFX } from "../js/render/post.js";
import { buildStreetSigns } from "../js/render/signs.js";
import { CITY_STYLES, buildCityIdentity } from "../js/render/city-identity.js";
import { multiDrawAvailable, setMultiDraw } from "../js/render/batching.js";
import { runRenderPipelineTests } from "./render-pipeline-tests.js";

export function runRenderTests() {
  const results = [];
  const check = (name, ok) => results.push({ name, ok: !!ok });
  // The fixtures below check the instanced chunk layout; render-pipeline-tests.js covers the
  // multi-draw batches the live scene uses where the browser supports them.
  const multiDraw = multiDrawAvailable();
  setMultiDraw(false);
  const camera = new THREE.PerspectiveCamera();
  const at = (x, y, z) => {
    camera.position.set(x, y, z);
    camera.updateMatrixWorld();
  };
  const victoriaSun = sunPosition(13, { latitude: 48.4255, longitude: -123.3655, utcOffset: -7 });
  const torontoSun = sunPosition(13, { latitude: 43.6655, longitude: -79.403, utcOffset: -4 });
  check(
    "Canadian cities use their own latitude for the sun",
    torontoSun.elevation > victoriaSun.elevation && Math.abs(torontoSun.dir.length() - 1) < 1e-8,
  );
  check(
    "local morning and evening put the sun on opposite sides",
    sunPosition(9, { latitude: 48.4255, longitude: -123.3655, utcOffset: -7 }).dir.x > 0 &&
      sunPosition(17, { latitude: 48.4255, longitude: -123.3655, utcOffset: -7 }).dir.x < 0,
  );

  for (const [id, style] of Object.entries(CITY_STYLES).filter(([, s]) => s.skyline)) {
    const group = buildCityIdentity({ extent: [-500, -400, 500, 400] }, id);
    const finite = group.children.every((m) => m.geometry.attributes.position.array.every(Number.isFinite));
    check(
      `${style.city} silhouette builds finite decorative geometry in a few merged draws`,
      group.userData.parts >= 14 && group.children.length <= 8 && finite && group.userData.decorative,
    );
  }

  const carFixtures = [],
    silhouettes = new Set();
  for (const model of VEHICLE_MODELS) {
    const mesh = createCarMesh(0x3377aa, "ego", model.id),
      u = mesh.userData;
    carFixtures.push(mesh);
    silhouettes.add(mesh.getObjectByName("bodywork").geometry);
    const expectedWheels = [
      [model.spec.wheelbase, model.spec.track / 2],
      [model.spec.wheelbase, -model.spec.track / 2],
      [0, model.spec.track / 2],
      [0, -model.spec.track / 2],
    ];
    check(
      `${model.id} wheel centres match its physical axles and track`,
      u.wheels.every(
        ({ pivot }, i) =>
          Math.abs(pivot.position.x - expectedWheels[i][0]) < 1e-8 &&
          Math.abs(pivot.position.z - expectedWheels[i][1]) < 1e-8,
      ),
    );
    const geometry = mesh.getObjectByName("bodywork").geometry;
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    check(
      `${model.id} painted shell matches its physical length and height`,
      Math.abs(bounds.min.x + model.spec.rearOverhang) < 0.09 &&
        Math.abs(bounds.max.x - (model.spec.length - model.spec.rearOverhang)) < 0.09 &&
        Math.abs(bounds.max.y - model.height) < 0.07,
    );
    // Collision width is the body width; exterior mirrors add at most 13 cm on either side.
    check(
      `${model.id} body width stays within its mirrors`,
      bounds.max.z * 2 >= model.spec.width && bounds.max.z * 2 < model.spec.width + 0.27,
    );
    check(
      `${model.id} geometry has finite positions`,
      u.body.children.filter((o) => o.isMesh).every((o) => o.geometry.attributes.position.array.every(Number.isFinite)),
    );
    addHeadlights(mesh);
    const lens = mesh.getObjectByName("headlamp-lenses").geometry;
    lens.computeBoundingBox();
    const lampX = (lens.boundingBox.min.x + lens.boundingBox.max.x) / 2;
    check(
      `${model.id} headlight beams originate at its lenses`,
      u.headlights.every(
        (light) =>
          Math.abs(light.position.x - lampX) < 0.04 &&
          Math.abs(light.position.x - (model.spec.length - model.spec.rearOverhang)) < 0.08,
      ),
    );
    const blob = mesh.children.find((o) => o.isMesh && o.geometry.type === "PlaneGeometry");
    check(
      `${model.id} contact shadow follows its footprint`,
      blob.geometry.parameters.width === model.spec.length + 0.5 &&
        blob.geometry.parameters.height === model.spec.width + 0.5,
    );
    check(
      `${model.id} hood camera stays forward of its windscreen`,
      u.hoodCamera.x > 0.7 * model.spec.wheelbase &&
        u.hoodCamera.x < model.spec.length - model.spec.rearOverhang &&
        u.hoodCamera.y > u.headlampPosition.y,
    );
  }
  check("six vehicle choices use six distinct body silhouettes", silhouettes.size === 6);
  const trafficStyles = Array.from({ length: 8 }, (_, index) =>
    createCarMesh(0x3377aa, `traffic-fixture-${index}`, index),
  );
  carFixtures.push(...trafficStyles);
  check(
    "all numeric traffic styles retain the common collision footprint",
    trafficStyles.every(
      (mesh) => mesh.userData.spec === CAR && mesh.userData.wheels[0].pivot.position.x === CAR.wheelbase,
    ),
  );

  const car = { x: 1020, y: -540, psi: 0.7, color: 0x3377aa, style: 0 };
  const neighbor = { ...car, x: 1030, style: 1 };
  const parked = buildParkedCars([car, neighbor]);
  parked.updateMatrixWorld(true);
  const lod = parked.children[0];
  const matrix = new THREE.Matrix4(),
    worldMatrix = new THREE.Matrix4();
  const expected = new THREE.Matrix4().makeRotationY(car.psi).setPosition(car.x, 0, -car.y);
  for (const [level, object] of lod.levels.entries()) {
    const body = object.object.children[0];
    body.getMatrixAt(0, matrix);
    worldMatrix.multiplyMatrices(body.matrixWorld, matrix);
    check(
      `parked level ${level} preserves world pose`,
      worldMatrix.elements.every((v, i) => Math.abs(v - expected.elements[i]) < 1e-5),
    );
    const color = new THREE.Color();
    body.getColorAt(0, color);
    check(`parked level ${level} preserves paint`, Math.abs(color.r - new THREE.Color(car.color).r) < 1e-6);
  }
  at(car.x, 3, -car.y);
  lod.update(camera);
  check(
    "near parked car uses detailed wheels and trim",
    lod.getCurrentLevel() === 0 && lod.levels[0].object.visible && !lod.levels[1].object.visible,
  );
  const nearWheels = lod.wheels;
  const detailed = nearWheels.geometry;
  at(car.x - 25, 2, -car.y);
  lod.update(camera);
  check("parked wheels simplify before the body", lod.getCurrentLevel() === 0 && nearWheels.geometry === lod.simple);
  at(car.x - 14, 2, -car.y);
  lod.update(camera);
  check("approaching wheels stay simple in the hysteresis band", nearWheels.geometry === lod.simple);
  at(neighbor.x, 2, -neighbor.y);
  lod.update(camera);
  check("a neighboring curbside car restores the spokes", nearWheels.geometry === detailed);
  at(car.x - 14, 2, -car.y);
  lod.update(camera);
  check("receding wheels retain spokes in the hysteresis band", nearWheels.geometry === detailed);
  at(car.x, 17, -car.y);
  lod.update(camera);
  check("wheel detail accounts for camera height", nearWheels.geometry === lod.simple);
  lod.update(camera, true);
  check("photo mode preserves detailed near wheels", nearWheels.geometry === detailed);
  at(car.x + 1000, 3, -car.y);
  lod.update(camera);
  check(
    "distant parked car uses cheaper geometry",
    lod.getCurrentLevel() === 1 && !lod.levels[0].object.visible && lod.levels[1].object.visible,
  );
  const triangles = (level) => {
    let total = 0;
    level.traverse((o) => {
      if (o.isMesh) total += ((o.geometry.index?.count || o.geometry.attributes.position.count) / 3) * o.count;
    });
    return total;
  };
  check(
    "distant parked geometry removes at least half the triangles",
    triangles(lod.levels[1].object) < triangles(lod.levels[0].object) / 2,
  );
  const parkedVariants = buildParkedCars(
    Array.from({ length: 8 }, (_, style) => ({ x: style * 5, y: 0, psi: 0, color: 0x3377aa, style })),
  );
  check(
    "all six parked silhouettes retain instancing and cheaper distant detail",
    parkedVariants.children.length === 6 &&
      parkedVariants.children.every(
        (chunk) =>
          chunk.levels.every((level) => level.object.children.every((o) => o.isInstancedMesh)) &&
          triangles(chunk.levels[1].object) < triangles(chunk.levels[0].object) / 2,
      ),
  );
  const { instances } = parked.userData;
  hideParkedCar(instances.get(car));
  check(
    "pull-out removes every near and far instance",
    instances.get(car).every(({ mesh, i }) => {
      mesh.getMatrixAt(i, matrix);
      return matrix.elements[0] === 0 && matrix.elements[5] === 0 && matrix.elements[10] === 0;
    }),
  );
  check(
    "pull-out leaves neighboring parked instances intact",
    instances.get(neighbor).every(({ mesh, i }) => {
      mesh.getMatrixAt(i, matrix);
      return Math.abs(matrix.determinant() - 1) < 1e-5;
    }),
  );

  // A wide batch keeps an object at its closest edge detailed. Hysteresis avoids flicker when
  // the camera oscillates around the switch distance, including in top-down views.
  const near = new THREE.Group(),
    far = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(200, 10, 20));
  mesh.position.set(500, 5, 600);
  near.add(mesh);
  far.add(mesh.clone());
  const chunk = chunkLOD(near, far);
  at(395, 5, 600);
  chunk.update(camera);
  check("near edge of a wide chunk retains detail", chunk.getCurrentLevel() === 0);
  const threshold = chunk.levels[1].distance;
  at(500 + threshold + 1, 5, 600);
  chunk.update(camera);
  at(500 + threshold - 1, 5, 600);
  chunk.update(camera);
  check("detail switch has hysteresis", chunk.getCurrentLevel() === 1);
  at(500 + threshold * 0.8, 5, 600);
  chunk.update(camera);
  check("detail returns when camera approaches", chunk.getCurrentLevel() === 0);

  const trees = buildTrees({
    extent: [1000, 500, 1080, 580],
    roundabouts: new Map(),
    roadDistance: () => ({ distance: 20 }),
  });
  check("tree fixture contains foliage", trees.userData.count > 0);
  check(
    "distant tree batches reduce triangles and draw calls",
    trees.children.every(
      (tree) =>
        triangles(tree.levels[1].object) < triangles(tree.levels[0].object) / 2 &&
        tree.levels[1].object.children.length <= tree.levels[0].object.children.length,
    ),
  );
  check(
    "only detailed scenery casts shadows",
    [...parked.children, ...trees.children].every(
      (tree) =>
        tree.levels[0].object.children.some((o) => o.castShadow) &&
        tree.levels[1].object.children.every((o) => !o.castShadow),
    ),
  );

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial());
  const paint = new THREE.Mesh(ground.geometry, new THREE.MeshBasicMaterial());
  groundLayer(ground, LAYER.grass);
  groundLayer(paint, LAYER.marking);
  check(
    "road paint keeps a single stable ground depth",
    ground.material.depthWrite &&
      !paint.material.depthWrite &&
      paint.material.polygonOffset &&
      paint.material.depthFunc === THREE.LessEqualDepth,
  );

  const signFixture = buildStreetSigns(
    {
      edges: new Map([
        [
          "street",
          {
            from: "a",
            to: "b",
            length: 120,
            name: "Government Street",
            limit: 50 / 3.6,
            pts: [
              [0, 0],
              [120, 0],
            ],
            cum: [0, 120],
            asphalt: [-3.5, 3.5],
          },
        ],
      ]),
    },
    { anisotropy: 4 },
  );
  const board = signFixture.children.find((o) => o.geometry.attributes.signUv);
  const atlas = signFixture.userData.atlas,
    canvas = atlas.image;
  const pixels = canvas.getContext("2d");
  const signUVs = board.geometry.attributes.signUv;
  for (let i = 0; i < board.count; i++) {
    board.getMatrixAt(i, matrix);
    const scale = new THREE.Vector3().setFromMatrixScale(matrix);
    const u = signUVs.getX(i),
      v = signUVs.getY(i),
      w = signUVs.getZ(i),
      h = signUVs.getW(i);
    const aspect = (w * canvas.width) / (h * canvas.height);
    check(`sign ${i} lettering preserves the board proportions`, Math.abs(aspect / (scale.x / scale.y) - 1) < 0.03);
    check(`sign ${i} UVs stay inside their atlas cell`, u > 0 && v > 0 && u + w < 1 && v + h < 1);
    if (i === 1) {
      // Count white letter rows inside the border: lettering must occupy useful board height,
      // rather than being compressed into the old tile's large empty vertical margins.
      const left = Math.round(u * canvas.width),
        top = Math.round((1 - v - h) * canvas.height);
      const width = Math.floor(w * canvas.width),
        height = Math.floor(h * canvas.height);
      let rows = 0;
      for (let y = 7; y < height - 7; y++) {
        const data = pixels.getImageData(left + 7, top + y, width - 14, 1).data;
        let white = 0;
        for (let x = 0; x < data.length; x += 4) if (data[x] > 200 && data[x + 1] > 200 && data[x + 2] > 200) white++;
        if (white >= 3) rows++;
      }
      check("street lettering uses at least a third of the board height", rows >= height / 3);
    }
  }
  check("sign filtering respects the supplied GPU anisotropy limit", atlas.anisotropy === 4);
  check(
    "atlas gutters are opaque around both sign shapes",
    pixels.getImageData(0, 0, 1, 1).data[3] === 255 && pixels.getImageData(256, 0, 1, 1).data[3] === 255,
  );

  const calls = [],
    renderer = { shadowMap: { autoUpdate: true } };
  const registration = { scene: new THREE.Scene(), sceneryLODs: new Set(), applyCoverage() {} };
  SceneView.prototype.addScenery.call(registration, parked);
  const view = {
    ...registration,
    renderer,
    camera,
    sky: { material: { uniforms: { cloudTime: { value: 0 } } } },
    reflection: {
      render: () => {
        calls.push(renderer.shadowMap.autoUpdate);
        return true;
      },
    },
    post: { render: () => calls.push(renderer.shadowMap.autoUpdate) },
  };
  SceneView.prototype.render.call(view, 0);
  check(
    "wet main pass reuses fresh reflection-pass shadows",
    calls.length === 2 && calls[0] === true && calls[1] === false && renderer.shadowMap.autoUpdate === true,
  );
  view.post.render = () => {
    throw new Error("test render failure");
  };
  try {
    SceneView.prototype.render.call(view, 0);
  } catch {
    /* verify state restoration below */
  }
  check("render errors restore shadow updates", renderer.shadowMap.autoUpdate);
  check("reflection camera cannot independently select detail", registration.sceneryLODs.has(lod) && !lod.autoUpdate);

  const savedReflection = {
    texture: reflection.texture.value,
    matrix: reflection.matrix.value.clone(),
    strength: reflection.strength.value,
    wet: lighting.wet.value,
  };
  let target = null;
  let reflectionSampler;
  const fakeRenderer = {
    getRenderTarget: () => target,
    setRenderTarget: (value) => {
      target = value;
    },
    clear: () => {},
    render: () => {
      reflectionSampler = reflection.texture.value;
    },
  };
  const mirror = new GroundReflection(fakeRenderer, new THREE.Scene(), camera);
  try {
    lighting.wet.value = 1;
    camera.position.set(0, 3, 8);
    camera.lookAt(0, 0, -20);
    camera.updateMatrixWorld();
    mirror.setSize(1280, 800);
    mirror.render();
    const project = (y) =>
      new THREE.Vector4(0, y, -10, 1)
        .applyMatrix4(mirror.mirror.matrixWorldInverse)
        .applyMatrix4(mirror.mirror.projectionMatrix);
    const above = project(1),
      below = project(-1);
    check("reflection clips geometry below the road", above.z >= -above.w && below.z < -below.w);
    check("high reflections use quarter-size buffers", mirror.rt.width === 320 && mirror.rt.height === 200);
    check(
      "mirror pass unbinds its attached reflection texture",
      reflectionSampler === null && reflection.texture.value === mirror.rt.texture,
    );
    const publishedMatrix = reflection.matrix.value.clone();
    const render = fakeRenderer.render;
    fakeRenderer.render = () => {
      throw new Error("test reflection failure");
    };
    camera.position.x += 1;
    let renderFailed = false;
    try {
      mirror.render();
    } catch (error) {
      renderFailed = error.message === "test reflection failure";
    }
    check(
      "reflection errors restore the target and withhold the incomplete reflection",
      renderFailed &&
        target === null &&
        reflection.strength.value === 0 &&
        reflection.texture.value === null &&
        reflection.matrix.value.equals(publishedMatrix),
    );
    fakeRenderer.render = render;
    check(
      "the next successful reflection publishes its texture and projection",
      mirror.render() &&
        reflection.strength.value === 1 &&
        reflection.texture.value === mirror.rt.texture &&
        !reflection.matrix.value.equals(publishedMatrix),
    );
  } finally {
    mirror.dispose();
    reflection.texture.value = savedReflection.texture;
    reflection.matrix.value.copy(savedReflection.matrix);
    reflection.strength.value = savedReflection.strength;
    lighting.wet.value = savedReflection.wet;
  }

  const post = new PostFX({ getDrawingBufferSize: (size) => size.set(64, 32) }, new THREE.Scene(), camera);
  try {
    post.setAO(true);
    post.setSize(100, 50);
    check(
      "enabling AO after a resize reads a half-size depth prepass",
      post.ao.depthTexture === post.depthRT.depthTexture &&
        post.ao.width === 50 &&
        post.ao.height === 25 &&
        post.depthRT.width === 50 &&
        post.depthRT.height === 25,
    );
    post.setAO(false);
    check(
      "disabling AO releases its extra render targets",
      post.ao === null && post.blendRT === null && post.depthRT === null,
    );
    post.setAO(true);
    post.setAO(false);
    check(
      "repeated quality transitions release AO cleanly",
      post.ao === null && post.blendRT === null && post.depthRT === null,
    );
    check(
      "without AO the scene target is multisampled",
      post.sceneRT.samples === 4 && !post.sceneRT.depthTexture && post.sceneRT.width === 100,
    );
    post.setAO(true);
    check(
      "with AO the scene target stays multisampled beside the depth prepass",
      post.sceneRT.samples === 4 && !post.sceneRT.depthTexture && post.ao.depthTexture === post.depthRT.depthTexture,
    );
  } finally {
    post.dispose();
  }

  // Artifact regressions: noisy shadow filtering, eroding/darkening foliage mips, still leaf
  // shadows under swaying leaves, and blocky wet-road smears.
  const shadowChunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const planarShadow = shadowChunk.slice(
    shadowChunk.indexOf("float getShadow( sampler2DShadow"),
    shadowChunk.indexOf("SHADOWMAP_TYPE_VSM", shadowChunk.indexOf("float getShadow( sampler2DShadow")),
  );
  check(
    "sun shadows filter without per-pixel noise",
    planarShadow.length > 0 &&
      !planarShadow.includes("interleavedGradientNoise") &&
      planarShadow.includes("shadow /= 16.0"),
  );
  const leafMesh = trees.children.flatMap((lod) => lod.levels[0].object.children).find((o) => o.material.alphaTest > 0);
  const leafMap = leafMesh.material.map,
    chain = leafMap.mipmaps;
  const cover = (m) => {
    let n = 0;
    for (let i = 3; i < m.data.length; i += 4) if (m.data[i] >= 0.5 * 255) n++;
    return n / (m.width * m.height);
  };
  check(
    "leaf mip levels keep the full-size leaf coverage",
    chain.length >= 8 && chain.slice(1, 5).every((m) => Math.abs(cover(m) - cover(chain[0])) < 0.03),
  );
  check(
    "transparent leaf texels carry leaf colour, not black",
    chain.slice(0, 4).every((m) => {
      for (let i = 0; i < m.data.length; i += 4)
        if (m.data[i + 3] === 0 && m.data[i] + m.data[i + 1] + m.data[i + 2] < 30) return false;
      return true;
    }),
  );
  check(
    "leaf shadows sway with the leaves",
    leafMesh.customDepthMaterial.customProgramCacheKey().startsWith("wind-") && leafMesh.material.alphaToCoverage,
  );
  const wetMirror = new GroundReflection(fakeRenderer, new THREE.Scene(), camera);
  check(
    "wet-road smear reads a mipmapped reflection",
    wetMirror.rt.texture.generateMipmaps && wetMirror.rt.texture.minFilter === THREE.LinearMipmapLinearFilter,
  );
  wetMirror.dispose();

  // Exercise the real WebGL pipeline too: a uniform value of zero alone does not prevent an
  // attached texture/sampler feedback loop, which mocks cannot detect.
  const live = window.__jev?.view;
  if (live) {
    // Rasterize the same labelled board from opposite sides. This catches mirrored rear text
    // and shader/atlas errors that texture configuration assertions cannot detect.
    const fixtureScene = new THREE.Scene();
    fixtureScene.background = new THREE.Color(0x101010);
    fixtureScene.add(board, new THREE.AmbientLight(0xffffff, 2));
    board.getMatrixAt(1, matrix);
    const center = new THREE.Vector3().setFromMatrixPosition(matrix);
    const normal = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
    const signCamera = new THREE.OrthographicCamera(-1.3, 1.3, 0.325, -0.325, 0.1, 30);
    const signTarget = new THREE.WebGLRenderTarget(512, 128);
    const previousTarget = live.renderer.getRenderTarget();
    const front = new Uint8Array(512 * 128 * 4),
      rear = new Uint8Array(front.length);
    try {
      for (const [direction, pixels] of [
        [1, front],
        [-1, rear],
      ]) {
        signCamera.position.copy(center).addScaledVector(normal, direction * 12);
        signCamera.lookAt(center);
        live.renderer.setRenderTarget(signTarget);
        live.renderer.render(fixtureScene, signCamera);
        live.renderer.readRenderTargetPixels(signTarget, 0, 0, 512, 128, pixels);
      }
      let difference = 0,
        textPixels = 0;
      for (let i = 0; i < front.length; i += 4) {
        difference +=
          Math.abs(front[i] - rear[i]) + Math.abs(front[i + 1] - rear[i + 1]) + Math.abs(front[i + 2] - rear[i + 2]);
        const x = (i / 4) % 512,
          y = Math.floor(i / 4 / 512);
        // Target pixels are linear, lit values; exclude the white border from the letter count.
        if (x > 60 && x < 452 && y > 35 && y < 93 && front[i] > 80 && front[i + 1] > 80 && front[i + 2] > 80)
          textPixels++;
      }
      check("street sign lettering actually renders in WebGL", textPixels > 1000);
      check("rear street sign text reads in the same direction as the front", difference / (512 * 128 * 3) < 1);
    } finally {
      live.renderer.setRenderTarget(previousTarget);
      signTarget.dispose();
      signFixture.add(board);
    }
    const signs = window.__jev.signs;
    if (signs) {
      check(
        "street signs are batched instances with a shared atlas",
        signs.userData.signCount > 0 &&
          signs.children.every((o) => o.isInstancedMesh) &&
          new Set(signs.children.filter((o) => o.geometry.attributes.signUv).map((o) => o.material.map)).size === 1,
      );
      check(
        "street signs add no shadow-map casters",
        signs.children.every((o) => !o.castShadow),
      );
    }
    const originalSky = live.atmosphere;
    try {
      const afternoon = atmosphereFor(15, "dry");
      live.setAtmosphere(afternoon);
      const environment = live.scene.environment;
      const later = atmosphereFor(15.001, "dry");
      live.setAtmosphere(later);
      check(
        "small clock steps move the visible sun and reuse the reflection map",
        live.sky.material.uniforms.sunDir.value.equals(later.sun.dir) && live.scene.environment === environment,
      );
      const memory = { ...live.renderer.info.memory };
      for (const [hour, weather] of [
        [16, "dry"],
        [16, "rain"],
        [18, "dry"],
      ]) {
        const previous = live.scene.environment;
        live.setAtmosphere(atmosphereFor(hour, weather));
        check(`reflection map refreshes at ${hour} in ${weather}`, live.scene.environment !== previous);
      }
      check(
        "sky refreshes keep texture and geometry counts stable",
        live.renderer.info.memory.textures === memory.textures &&
          live.renderer.info.memory.geometries === memory.geometries,
      );
    } finally {
      live.setAtmosphere(originalSky);
    }
    const quality = live.quality,
      wet = lighting.wet.value,
      gl = live.renderer.getContext();
    const earlierErrors = [];
    for (let i = 0; i < 10; i++) {
      const error = gl.getError();
      if (error === gl.NO_ERROR) break;
      earlierErrors.push(error);
    }
    check(
      `WebGL is clean before quality transitions (${earlierErrors.join(", ") || "no errors"})`,
      earlierErrors.length === 0,
    );
    const coverageEdges = [];
    live.scene.traverse((o) => {
      if (o.material?.userData?.coverageEdges) coverageEdges.push(o.material);
    });
    const coverage = {},
      mirrorSamples = {},
      sceneSamples = {};
    try {
      lighting.wet.value = 1;
      for (const [i, quality] of ["high", "ultra", "high", "low"].entries()) {
        live.setQuality(quality);
        coverage[quality] = coverageEdges.map((m) => m.alphaToCoverage);
        mirrorSamples[quality] = live.reflection.rt.samples;
        sceneSamples[quality] = live.post ? live.post.sceneRT.samples : 0;
        // setQuality reapplies the atmosphere, so re-enable wet sampling for each case.
        lighting.wet.value = 1;
        live.render(0);
        check(`wet WebGL frame after quality transition ${i} (${quality})`, gl.getError() === gl.NO_ERROR);
      }
    } finally {
      live.setQuality(quality);
      lighting.wet.value = wet;
    }
    // Alpha to coverage on a single-sample target turns leaf edges into sparkling specks. Ultra's
    // depth prepass lets its colour pass stay multisampled like High's. The wet-road mirror pass
    // draws the same leaves, so it must be multisampled exactly when they use it.
    check(
      "leaf edges use alpha to coverage only on multisampled targets, Ultra and the mirror pass included",
      coverageEdges.length > 0 &&
        coverage.high.every(Boolean) &&
        coverage.ultra.every(Boolean) &&
        coverage.low.every((on) => on === !!gl.getContextAttributes().antialias) &&
        mirrorSamples.high > 0 &&
        mirrorSamples.high === sceneSamples.high &&
        mirrorSamples.ultra === sceneSamples.ultra &&
        sceneSamples.ultra > 0,
    );
    checkWeatherDraws(live.renderer, check);
    runRenderLightTests(check, live.renderer);
  }

  // Dispose fixture buffers; materials/geometries shared with the live scene stay cached.
  const buffers = new Set();
  for (const root of [parked, parkedVariants, trees, chunk, signFixture])
    root.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (root !== parked && root !== parkedVariants && o.geometry) buffers.add(o.geometry);
    });
  for (const mesh of carFixtures) {
    mesh.userData.tail.dispose();
    for (const brake of mesh.userData.brake) brake.material.dispose();
    for (const child of mesh.children) if (child.isMesh) child.geometry.dispose();
    for (const light of mesh.userData.headlights || []) light.shadow.dispose();
  }
  for (const geometry of buffers) geometry.dispose();
  atlas.dispose();
  for (const material of new Set(signFixture.children.map((o) => o.material))) material.dispose();
  ground.geometry.dispose();
  ground.material.dispose();
  paint.material.dispose();
  setMultiDraw(multiDraw);
  runRendererRegressions(check);
  runRenderPipelineTests(check);
  return results;
}
