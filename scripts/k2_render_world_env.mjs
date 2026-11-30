// Shared setup for the render-world checks (scripts/test_k2_render-world_*.mjs): Three resolved from
// the vendored copy, a canvas stub for the procedural textures, the bundled packs with every layer,
// and a helper that runs a material's shader hook on Three's standard shader.
import { readFileSync, readdirSync } from "node:fs";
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
export const drawn = [];
globalThis.document = {
  querySelector: () => null,
  createElement() {
    const context = {
      font: "",
      fillText(text) {
        drawn.push(text);
      },
      measureText: (text) => ({ width: String(text).length * 20 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData(_x, _y, w, h) {
        return this.createImageData(w, h);
      },
    };
    for (const name of "fillRect strokeRect roundRect quadraticCurveTo bezierCurveTo ellipse clearRect beginPath moveTo lineTo closePath stroke fill arc save restore translate rotate scale putImageData drawImage".split(
      " ",
    ))
      context[name] = () => {};
    return { getContext: () => context, width: 0, height: 0 };
  },
};

export const THREE = await import("three");
const { MapData } = await import("../static/js/map/mapdata.js");

const dir = new URL("../data/maps/", import.meta.url);
const LAYERS = [
  "transit",
  "crossings",
  "zones",
  "rail",
  "calming",
  "scrambles",
  "buslanes",
  "restrictions",
  "contraflow",
  "driveways",
  "parks",
  "bridges",
];
// A bundled map by its key, with every layer beside it (crossings v2 where present).
export function loadMap(key) {
  const files = readdirSync(dir);
  const packName = files.find((name) => new RegExp(`^${key}\\.v\\d+\\.pack\\.json$`).test(name));
  const pack = JSON.parse(readFileSync(new URL(packName, dir), "utf8"));
  for (const layer of LAYERS) {
    const name = [`${key}.${layer}.v2.json`, `${key}.${layer}.v1.json`].find((n) => files.includes(n));
    if (name) pack[layer] = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  }
  return new MapData(pack);
}
export const KITSILANO = "623b012bc8b5";
export const SASKATOON = "ca5573a8d934";

// Run a material's shader hook on Three's standard shader and return the patched source.
export function patched(material, base = "standard") {
  const lib = THREE.ShaderLib[base];
  const shader = { uniforms: {}, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  material.onBeforeCompile(shader, {});
  return shader;
}

// Every mesh (or line set) under an object.
export function meshes(object) {
  const out = [];
  object.traverse((o) => {
    if (o.isMesh || o.isLineSegments) out.push(o);
  });
  return out;
}
