// Procedural surface maps and facade atlases (static/js/render/textures.js): normal-map maths,
// tiling, packing, the facade styles and their layouts, and sign and cover textures.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const vendor = new URL("../static/vendor/three/", import.meta.url);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "three") return next(new URL("build/three.module.js", vendor).href, context);
    if (specifier.startsWith("three/addons/"))
      return next(new URL(specifier.replace("three/addons/", "examples/jsm/"), vendor).href, context);
    return next(specifier, context);
  },
});

// A canvas stand-in that records the text drawn and the fonts used.
const drawn = [];
globalThis.document = {
  createElement() {
    const context = {
      font: "",
      fillText(text) {
        drawn.push({ text, font: this.font });
      },
      measureText(text) {
        const px = Number(/(\d+)px/.exec(this.font)?.[1] ?? 10);
        return { width: String(text).length * px * 0.62 };
      },
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData(_x, _y, w, h) {
        return this.createImageData(w, h);
      },
    };
    for (const name of [
      "fillRect",
      "strokeRect",
      "roundRect",
      "quadraticCurveTo",
      "clearRect",
      "beginPath",
      "moveTo",
      "lineTo",
      "closePath",
      "stroke",
      "fill",
      "arc",
      "save",
      "restore",
      "translate",
      "rotate",
      "putImageData",
    ])
      context[name] = () => {};
    return { getContext: () => context };
  },
};

const THREE = await import("three");
const T = await import("../static/js/render/textures.js");

// --- normal maps from height ---
const flat = T.normalMapData(new Float32Array(16), 4, 4, 1);
assert.equal(
  [...flat]
    .join(",")
    .replaceAll("128,128,255,255", "f")
    .split(",")
    .every((v) => v === "f"),
  true,
);
assert.throws(() => T.normalMapData(new Float32Array(3), 2, 2), /size mismatch/);
// a ramp rising to the right tilts the normal left (red below middle); rising up the texture
// (toward canvas row 0) tilts it down (green below middle), in the OpenGL convention
const right = Float32Array.from({ length: 64 }, (_, i) => (i % 8 < 4 ? i % 8 : 8 - (i % 8)) * 0.1);
const r = T.normalMapData(right, 8, 8, 1);
assert.equal(r[(0 * 8 + 2) * 4] < 128, true, "rising in u tilts the normal toward -u");
const up = Float32Array.from({ length: 64 }, (_, i) => {
  const y = Math.floor(i / 8);
  return (y < 4 ? 4 - y : y - 4) * 0.1; // canvas rows near the middle are lowest
});
const u = T.normalMapData(up, 8, 8, 1);
// canvas row 2 (upload row 5) has higher ground above it
assert.equal(u[(5 * 8 + 3) * 4 + 1] < 128, true, "rising in v tilts the normal toward -v");
// every normal is unit length within byte precision, with z up
for (let i = 0; i < r.length; i += 4) {
  const n = [r[i], r[i + 1], r[i + 2]].map((v) => v / 127.5 - 1);
  assert.equal(Math.abs(Math.hypot(...n) - 1) < 0.02 && n[2] > 0, true);
}
// heights wrap: a field periodic in the tile gives matching normals on opposite edges
const wave = Float32Array.from({ length: 32 * 32 }, (_, i) => Math.sin(((i % 32) / 32) * Math.PI * 2));
const w = T.normalMapData(wave, 32, 32, 4);
assert.equal(Math.abs(w[0] - (255 - w[16 * 4])) <= 1, true, "the seam column mirrors the middle column");

const packed = T.packedSurfaceData(2, 2, (x, y) => [x === 0 ? 1 : 0.5, y === 0 ? 0.25 : 2]);
// upload row 1 is canvas row 0
assert.deepEqual([...packed.subarray(8, 12)], [255, 64, 0, 255]);
assert.deepEqual([...packed.subarray(4, 8)], [128, 255, 0, 255], "roughness clamps to 1");

// --- surface sets ---
for (const [name, make, size] of [
  ["asphalt", T.asphaltSurface, 512],
  ["concrete", T.concreteSurface, 256],
  ["curb", T.curbSurface, 128],
  ["shingle", T.shingleSurface, 512],
  ["flat roof", T.flatRoofSurface, 256],
]) {
  const { normalMap, roughnessMap } = make();
  for (const t of [normalMap, roughnessMap]) {
    assert.equal(t.isDataTexture, true, `${name}: data texture`);
    assert.equal(t.image.width, size);
    assert.equal(t.wrapS === THREE.RepeatWrapping && t.wrapT === THREE.RepeatWrapping, true, `${name} repeats`);
    assert.equal(t.generateMipmaps && t.minFilter === THREE.LinearMipmapLinearFilter, true, `${name} mipmaps`);
    assert.equal(t.magFilter, THREE.LinearFilter);
    assert.equal(t.colorSpace === THREE.SRGBColorSpace, false, `${name} data stays linear`);
  }
  assert.equal(make().normalMap, normalMap, `${name} maps are built once`);
  const data = roughnessMap.image.data;
  let rough = 0;
  for (let i = 1; i < data.length; i += 4) rough += data[i];
  assert.equal(rough / (data.length / 4) > 200, true, `${name} roughness stays a gentle factor`);
}
// the concrete joint at u = 0 is recessed: its far wall rises toward +u, so that wall's normal
// tilts back toward -u (red below middle)
const concrete = T.concreteSurface().normalMap.image.data;
assert.equal(concrete[(100 * 256 + 3) * 4] < 120, true, "the joint's wall faces back into the joint");
assert.equal(T.concreteSurface().roughnessMap.image.data[(100 * 256 + 1) * 4] < 160, true, "the joint is occluded");
// the asphalt's pale aggregate is polished smoother than the binder around it
const asphaltRough = T.asphaltSurface().roughnessMap.image.data;
assert.equal(Math.min(...Array.from({ length: 4096 }, (_, i) => asphaltRough[i * 4 + 1])) < 190, true);

// --- crack sealing over 48 m ---
assert.equal(T.CRACK_TILE, 48);
const N = 1024,
  cracks = T.crackSealMask(N);
let sealed = 0,
  seam = 0;
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) if (cracks[(y * N + x) * 4] > 128) sealed++;
  seam = Math.max(seam, Math.abs(cracks[y * N * 4] - cracks[(y * N + N - 1) * 4]));
}
assert.equal(sealed > N && sealed < N * N * 0.03, true, `sealant covers a small share (${sealed})`);
assert.equal(seam < 200, true, "bands continue across the tile seam");

// --- facades ---
assert.deepEqual(T.FACADE_STYLES.house, ["siding", "shakes", "stucco"]);
assert.deepEqual(T.FACADE_STYLES.block, ["render", "brick", "curtain"]);
for (const [kind, styles] of Object.entries(T.FACADE_STYLES))
  for (const style of styles) {
    const wins = T.facadeLayout(kind, style);
    assert.equal(wins.length > 6, true, `${kind}/${style} has windows`);
    assert.equal(
      wins.every((v) => v.x > 0 && v.x + v.w < T.FACADE_TILE && v.y > 0 && v.y + v.h < T.FACADE_TILE),
      true,
      `${kind}/${style} windows stay inside the tile`,
    );
    assert.equal(
      wins.every((v) => v.x < v.bay * 3 + 1.5 && v.x + v.w > v.bay * 3 + 1.5),
      true,
      "each window is centred in its bay",
    );
    assert.equal(
      wins.every((v) => v.store === (kind === "block" && v.floor === 0)),
      true,
      "only a block's ground floor has shop fronts",
    );
  }
// an unknown style falls back to the kind's first style
assert.deepEqual(T.facadeLayout("house", "unknown"), T.facadeLayout("house", "siding"));
assert.equal(
  Math.max(
    ...T.facadeLayout("block", "curtain")
      .filter((v) => !v.store)
      .map((v) => v.w),
  ) > 2.5,
  true,
  "curtain walls are glazed bay to bay",
);
assert.equal(
  Math.max(
    ...T.facadeLayout("block", "brick")
      .filter((v) => !v.store)
      .map((v) => v.w),
  ) < 1.5,
  true,
  "brick blocks have narrow punched windows",
);

const house = T.facadeTextures("house");
assert.equal(house.columns, 3);
assert.equal(house.mask.image.width, 3 * 512);
assert.equal(house.normalMap.image.width, 3 * 512);
assert.equal(house.detailMap.image.width, 3 * 256);
assert.equal(house.map.image.width, 3 * 512);
assert.equal(house.map.image.height, 512, "the colour atlas is one row of tiles, matching the mask");
assert.equal(T.facadeTextures("house"), house, "atlases are built once per kind");
const block = T.facadeTextures("block");
const maskAt = (atlas, col, xm, ym) => {
  const x = Math.floor(col * 512 + (xm / 12) * 512),
    y = Math.floor((ym / 12) * 512); // upload rows run up from the ground
  return [...atlas.mask.image.data.subarray((y * 3 * 512 + x) * 4, (y * 3 * 512 + x) * 4 + 3)];
};
for (let col = 0; col < 3; col++) {
  const shopWin = T.facadeLayout("block", T.FACADE_STYLES.block[col]).find((v) => v.store);
  const upper = T.facadeLayout("block", T.FACADE_STYLES.block[col]).find((v) => v.floor === 2);
  assert.deepEqual(maskAt(block, col, shopWin.x + shopWin.w / 2, shopWin.y + shopWin.h / 2), [0, 255, 255]);
  assert.deepEqual(maskAt(block, col, upper.x + upper.w / 2, upper.y + upper.h / 2), [0, 255, 0]);
  assert.equal(maskAt(block, col, 0.6, 0.1)[0], 0, "the foundation band takes no tint");
}
const wall = maskAt(house, 0, 0.2, 7.8);
assert.deepEqual(wall, [255, 0, 0], "plain wall takes the building's tint");
// the facade relief sets the glass back in its opening
const relief = (atlas, col, xm, ym) => {
  const x = Math.floor(col * 512 + (xm / 12) * 512),
    y = Math.floor((ym / 12) * 512);
  return atlas.normalMap.image.data[(y * 3 * 512 + x) * 4];
};
const win = T.facadeLayout("block", "brick").find((v) => v.floor === 2);
assert.equal(relief(block, 1, win.x + 0.001, win.y + win.h / 2) > 140, true, "the reveal faces into the opening");

// fine wall finish: siding boards every 0.2 m, brick courses every 0.075 m with lighter mortar
const siding = T.facadeDetailData("siding", 256),
  brick = T.facadeDetailData("brick", 256),
  curtain = T.facadeDetailData("curtain", 256);
const column = (data, x) => Array.from({ length: 256 }, (_, row) => data[(row * 256 + x) * 4 + 2]);
const shadowBands = (vals) => vals.filter((v, i) => v < 115 && vals[(i + 1) % 256] >= 115).length;
assert.equal(shadowBands(column(siding, 40)), 6, "six siding boards per 1.2 m");
const mortar = column(brick, 10).filter((v) => v > 160).length;
assert.equal(mortar > 20 && mortar < 70, true, `mortar joints are a fraction of the brick (${mortar})`);
assert.equal(
  curtain.every((v, i) => i % 4 !== 0 || v === 128),
  true,
  "curtain-wall spandrels are flat",
);

// --- signs and covers ---
T.stopSignTexture("ARRÊT");
const arret = drawn.find((d) => d.text === "ARRÊT");
T.stopSignTexture();
const stop = drawn.find((d) => d.text === "STOP");
assert.equal(Number(/(\d+)px/.exec(arret.font)[1]) <= Number(/(\d+)px/.exec(stop.font)[1]), true);
assert.notEqual(T.stopSignTexture("ARRÊT"), T.stopSignTexture("STOP"), "each legend has its own face");
const cover = T.utilityCoverTexture();
assert.equal(cover.wrapS, THREE.ClampToEdgeWrapping);
assert.equal(T.utilityCoverTexture(), cover);
console.log("Surface maps, facade atlases and sign textures passed.");
