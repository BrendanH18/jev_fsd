// Procedural textures drawn on canvases at startup: no image assets to download or license.
// Noise is tileable so surfaces repeat without seams; a second low-frequency "macro" texture is
// sampled at a much larger scale to break up the visible repetition on big surfaces.

import * as THREE from "three";

let maxAnisotropy = 8;
// The anisotropic filtering every generated texture takes (setMaxAnisotropy sets it from the GPU).
export const textureAnisotropy = () => maxAnisotropy;
export function setMaxAnisotropy(n) {
  maxAnisotropy = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
}

function hash(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Tileable value noise; x, y in cells, wraps every `period` cells (across) and `periodY` (down).
function valueNoise(x, y, period, seed, periodY = period) {
  const xi = Math.floor(x),
    yi = Math.floor(y);
  const xf = x - xi,
    yf = y - yi;
  const u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf);
  const w = (a) => ((a % period) + period) % period;
  const wy = (a) => ((a % periodY) + periodY) % periodY;
  const a = hash(w(xi), wy(yi), seed),
    b = hash(w(xi + 1), wy(yi), seed);
  const c = hash(w(xi), wy(yi + 1), seed),
    d = hash(w(xi + 1), wy(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// Fractal noise in [0, 1] at pixel (px, py) of an N-pixel tile, `period` cells across at the base octave.
function fbm(px, py, N, period, octaves, seed) {
  let sum = 0,
    amp = 0.5,
    norm = 0,
    f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise((px / N) * period * f, (py / N) * period * f, period * f, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

function canvas(size) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return c;
}

function toTexture(c, { srgb = true, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

// Fill every pixel from fn(px, py) -> [r, g, b] (0..255).
function paint(size, fn) {
  const c = canvas(size);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * size + x) * 4;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c;
}

const clamp255 = (v) => Math.max(0, Math.min(255, v));
const cache = new Map();
const once = (key, make) => {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

export const asphaltTexture = () =>
  once("asphalt", () =>
    toTexture(
      paint(512, (x, y) => {
        const n = fbm(x, y, 512, 8, 4, 1);
        const grain = hash(x, y, 9);
        let v = 86 + (n - 0.5) * 24 + (grain - 0.5) * 18;
        if (grain > 0.985)
          v += 40; // light aggregate
        else if (grain < 0.01) v -= 18; // dark pits
        return [clamp255(v), clamp255(v + 1), clamp255(v + 4)];
      }),
    ),
  );

export const grassTexture = () =>
  once("grass", () =>
    toTexture(
      paint(512, (x, y) => {
        const patch = fbm(x, y, 512, 6, 4, 3);
        const blade = hash(x, y, 5);
        const dry = fbm(x, y, 512, 3, 2, 7);
        const t = patch * 0.8 + blade * 0.35;
        let r = 62 + t * 34,
          g = 96 + t * 40,
          b = 40 + t * 16;
        if (dry > 0.62) {
          const k = (dry - 0.62) * 2.2;
          r += 40 * k;
          g += 16 * k;
        }
        return [clamp255(r), clamp255(g), clamp255(b)];
      }),
    ),
  );

// Low-frequency variation, sampled at a large scale on grass and asphalt.
export const macroTexture = () =>
  once("macro", () =>
    toTexture(
      paint(256, (x, y) => {
        const v = fbm(x, y, 256, 4, 5, 13) * 255;
        return [v, v, v];
      }),
      { srgb: false },
    ),
  );

// Sidewalk concrete; u runs along the sidewalk, one tile per 1.5 m slab, with the joint at u = 0.
export const concreteTexture = () =>
  once("concrete", () => {
    const c = paint(256, (x, y) => {
      const n = fbm(x, y, 256, 6, 4, 21);
      const g = hash(x, y, 4);
      const v = 176 + (n - 0.5) * 26 + (g - 0.5) * 12;
      return [clamp255(v), clamp255(v - 1), clamp255(v - 4)];
    });
    const ctx = c.getContext("2d");
    ctx.fillStyle = "rgba(60,60,60,0.55)";
    ctx.fillRect(0, 0, 3, 256);
    return toTexture(c);
  });

// Curb concrete over a CURB_TILE (3 m) length, with a darker control joint at u = 0.
export const curbTexture = () =>
  once("curb", () =>
    toTexture(
      paint(128, (x, y) => {
        const v = (196 + (fbm(x, y, 128, 4, 3, 17) - 0.5) * 24) * (x < 2 ? 0.62 : 1);
        return [v, v, v - 3];
      }),
    ),
  );

// Asphalt shingles: rows every 1/16 of the tile with staggered tab gaps and per-tab shade.
export const shingleTexture = () =>
  once("shingle", () => {
    const rows = 16,
      tabs = 8,
      size = 512;
    const rowH = size / rows,
      tabW = size / tabs;
    return toTexture(
      paint(size, (x, y) => {
        const row = Math.floor(y / rowH);
        const off = ((row % 2) * tabW) / 2;
        const tab = Math.floor(((x + off) % size) / tabW);
        const inRow = (y % rowH) / rowH;
        const gap = (x + off) % tabW < 2;
        let v = 200 + (hash(tab, row, 3) - 0.5) * 50 + (hash(x, y, 8) - 0.5) * 30;
        v *= 0.72 + 0.28 * inRow; // shadow under the row above
        if (gap || inRow < 0.08) v *= 0.45;
        return [clamp255(v), clamp255(v), clamp255(v)];
      }),
    );
  });

export const flatRoofTexture = () =>
  once("flatroof", () =>
    toTexture(
      paint(256, (x, y) => {
        const n = fbm(x, y, 256, 5, 4, 29);
        const g = hash(x, y, 2);
        const v = 150 + (n - 0.5) * 40 + (g - 0.5) * 30;
        return [clamp255(v), clamp255(v), clamp255(v + 2)];
      }),
    ),
  );

// ---- Micro-surface maps (ROADMAP R1.1) ----
// Every surface below has a height field in meters and roughness and occlusion fields, worked out
// per pixel in canvas order (row 0 at the top, as the colour canvases are painted). The normal map
// is derived from the height with wrap-around central differences, so it tiles exactly like the
// colour map it sits on. Maps are DataTextures (no canvas), linear, mipmapped and repeating.

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Tangent-space normals (OpenGL convention: +y runs up the texture) as RGBA bytes in upload order
// (row 0 at v = 0) from a height field in canvas rows. `scale` converts a height unit into pixels
// (pixels per meter for heights in meters), so slopes come out physically right.
export function normalMapData(height, width, rows, scale = 1) {
  if (!(width > 0 && rows > 0) || height?.length !== width * rows) throw new Error("normalMapData: size mismatch");
  const k = Number.isFinite(scale) ? scale : 1;
  const out = new Uint8Array(width * rows * 4);
  const at = (x, y) => height[((y + rows) % rows) * width + ((x + width) % width)];
  for (let r = 0; r < rows; r++) {
    const y = rows - 1 - r; // upload row r is canvas row y
    for (let x = 0; x < width; x++) {
      const du = (at(x + 1, y) - at(x - 1, y)) * 0.5 * k;
      const dv = (at(x, y - 1) - at(x, y + 1)) * 0.5 * k; // canvas y runs down, v runs up
      const l = Math.hypot(du, dv, 1) || 1;
      const i = (r * width + x) * 4;
      out[i] = Math.round((-du / l) * 127.5 + 127.5);
      out[i + 1] = Math.round((-dv / l) * 127.5 + 127.5);
      out[i + 2] = Math.round((1 / l) * 127.5 + 127.5);
      out[i + 3] = 255;
    }
  }
  return out;
}

// Pack per-pixel occlusion (red, as Three reads aoMap) and roughness (green, as it reads
// roughnessMap) into one RGBA buffer in upload order; fn(x, y) works in canvas rows.
export function packedSurfaceData(width, rows, fn) {
  const out = new Uint8Array(width * rows * 4);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < width; x++) {
      const [ao, rough] = fn(x, y);
      const i = ((rows - 1 - y) * width + x) * 4;
      out[i] = Math.round(Math.max(0, Math.min(1, ao)) * 255);
      out[i + 1] = Math.round(Math.max(0, Math.min(1, rough)) * 255);
      out[i + 3] = 255;
    }
  return out;
}

export function dataTexture(data, width, rows, { srgb = false, repeat = true } = {}) {
  const t = new THREE.DataTexture(data, width, rows);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// A surface's normal map and its packed occlusion/roughness map, from height(x, y) in meters and
// detail(x, y) -> [ao, roughness factor], at `size` pixels over `meters`.
function surfaceMaps(size, meters, height, detail) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x, y);
  return {
    normalMap: dataTexture(normalMapData(h, size, size, size / meters), size, size),
    roughnessMap: dataTexture(packedSurfaceData(size, size, detail), size, size),
  };
}

// Asphalt (512 px over the 7 m tile the colour map uses): the coarse aggregate stands proud of the
// binder, light stones polished smooth on top, dark pits rough and shadowed. Pixels match the
// colour map's grain, so the stones that catch the light are the pale ones.
const ASPHALT_PX = 512,
  ASPHALT_TILE = 7;
export const asphaltSurface = () =>
  once("asphaltSurface", () =>
    surfaceMaps(
      ASPHALT_PX,
      ASPHALT_TILE,
      (x, y) => {
        const g = hash(x, y, 9);
        let h = (fbm(x, y, ASPHALT_PX, 96, 2, 101) - 0.5) * 0.004 + (g - 0.5) * 0.0018;
        if (g > 0.985) h += 0.003;
        else if (g < 0.01) h -= 0.0035;
        return h;
      },
      (x, y) => {
        const g = hash(x, y, 9);
        const ao = g < 0.01 ? 0.55 : 0.92 + 0.08 * fbm(x, y, ASPHALT_PX, 96, 2, 101);
        return [ao, g > 0.985 ? 0.72 : g < 0.01 ? 1 : 0.94 + 0.06 * g];
      },
    ),
  );

// Crack sealing over a 48 m tile, sampled by the road shader at world scale: thin meandering bands
// of shiny black sealant, one or two per lane width, periodic so the tile repeats seamlessly.
export const CRACK_TILE = 48;
const CRACKS = [
  { across: false, at: 0.17, a: 22, k: 1, p: 0.7, a2: 7, k2: 5, p2: 2.1 },
  { across: false, at: 0.64, a: 15, k: 2, p: 4.1, a2: 5, k2: 7, p2: 0.3 },
  { across: true, at: 0.41, a: 26, k: 1, p: 1.9, a2: 9, k2: 4, p2: 5.2 },
  { across: true, at: 0.88, a: 12, k: 3, p: 3.3, a2: 4, k2: 9, p2: 1.2 },
];
export function crackSealMask(size = 1024) {
  const out = new Uint8Array(size * size * 4);
  const s = size / 1024;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let m = 0;
      for (const c of CRACKS) {
        const t = c.across ? y : x,
          q = c.across ? x : y;
        const mid =
          c.at * size +
          s * c.a * Math.sin((2 * Math.PI * c.k * t) / size + c.p) +
          s * c.a2 * Math.sin((2 * Math.PI * c.k2 * t) / size + c.p2);
        let d = Math.abs(q - mid) % size;
        d = Math.min(d, size - d);
        // the band breaks off now and then, as sealing crews only follow the open cracks
        const open = smoothstep(0.35, 0.5, valueNoise((t / size) * 9, c.at * 7, 9, 211 + c.k));
        m = Math.max(m, (1 - smoothstep(0.6 * s, 1.6 * s, d)) * open);
      }
      const i = ((size - 1 - y) * size + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = Math.round(m * 255);
      out[i + 3] = 255;
    }
  return out;
}
export const crackSealTexture = () => once("cracks", () => dataTexture(crackSealMask(1024), 1024, 1024));

// Sidewalk concrete (256 px over one 1.5 m slab, u along the walk): a recessed tooled joint at
// u = 0, the broom finish dragged across the walk, and a rougher, darker joint.
export const concreteSurface = () =>
  once("concreteSurface", () =>
    surfaceMaps(
      256,
      1.5,
      (x, y) => {
        const joint = x < 3 ? -0.006 : x === 3 || x === 255 ? -0.0025 : 0;
        const broom = (valueNoise((x / 256) * 128, (y / 256) * 6, 128, 23, 6) - 0.5) * 0.0007;
        return joint + broom + (hash(x, y, 4) - 0.5) * 0.0004;
      },
      (x, y) => [x < 3 ? 0.6 : x === 3 || x === 255 ? 0.85 : 1, x < 3 ? 1 : 0.9 + 0.1 * hash(x, y, 4)],
    ),
  );

// Curbs: one tile is 3 m of curb with a control joint at u = 0 and pitted, weathered concrete.
export const CURB_TILE = 3;
export const curbSurface = () =>
  once("curbSurface", () =>
    surfaceMaps(
      128,
      CURB_TILE,
      (x, y) => (x < 2 ? -0.008 : 0) + (fbm(x, y, 128, 16, 3, 17) - 0.5) * 0.003 + (hash(x, y, 18) < 0.03 ? -0.002 : 0),
      (x, y) => [x < 2 ? 0.55 : hash(x, y, 18) < 0.03 ? 0.8 : 1, 0.9 + 0.1 * hash(x, y, 19)],
    ),
  );

// Shingle courses (the colour map's layout): each course thickens toward its butt edge, which
// drops onto the course below; the slots between tabs are recessed and shadowed.
function shingleAt(x, y, size = 512) {
  const rows = 16,
    tabs = 8,
    rowH = size / rows,
    tabW = size / tabs;
  const row = Math.floor(y / rowH);
  const off = ((row % 2) * tabW) / 2;
  return {
    row,
    tab: Math.floor(((x + off) % size) / tabW),
    inRow: (y % rowH) / rowH,
    gap: (x + off) % tabW < 2,
  };
}
export const shingleSurface = () =>
  once("shingleSurface", () =>
    surfaceMaps(
      512,
      4,
      (x, y) => {
        const s = shingleAt(x, y);
        return s.inRow * 0.006 + (hash(s.tab, s.row, 5) - 0.5) * 0.0015 - (s.gap ? 0.004 : 0);
      },
      (x, y) => {
        const s = shingleAt(x, y);
        return [s.gap || s.inRow < 0.08 ? 0.55 : 0.8 + 0.2 * s.inRow, 0.9 + 0.1 * hash(x, y, 8)];
      },
    ),
  );

// Flat roofs (256 px over 9 m): torch-on membrane laid in 1 m rolls, each lap a raised seam,
// with mineral granules.
export const flatRoofSurface = () =>
  once("flatRoofSurface", () =>
    surfaceMaps(
      256,
      9,
      (x, y) => {
        const t = ((x * 9) / 256) % 1;
        return (t < 0.05 ? 0.004 : 0) + (fbm(x, y, 256, 32, 2, 29) - 0.5) * 0.004 + (hash(x, y, 2) - 0.5) * 0.001;
      },
      (x, y) => {
        const t = ((x * 9) / 256) % 1;
        return [t > 0.05 && t < 0.09 ? 0.7 : 1, 0.92 + 0.08 * hash(x, y, 2)];
      },
    ),
  );

// ---- Facades (ROADMAP R1.5) ----
// One facade tile is 12 m x 12 m: 4 bays x 4 floors of 3 m. Each kind of building has three styles,
// laid side by side in one atlas so a whole chunk of buildings stays one draw: the building's style
// picks its column per vertex. Houses: lap siding, cedar shakes or stucco. Apartment and shop
// blocks: painted render, brick with stone lintels, or a glass curtain wall.
export const FACADE_TILE = 12;
export const FACADE_STYLES = Object.freeze({
  house: Object.freeze(["siding", "shakes", "stucco"]),
  block: Object.freeze(["render", "brick", "curtain"]),
});
const FACADE_PX = 512;

// The windows of one facade tile, in meters from its bottom-left corner. Ground-floor shop fronts
// (`store`) run the width of the bay.
export function facadeLayout(kind, style) {
  const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
  const si = Math.max(0, styles.indexOf(style));
  const name = styles[si];
  const house = kind === "house";
  const windows = [];
  for (let floor = 0; floor < 4; floor++)
    for (let bay = 0; bay < 4; bay++) {
      const r = hash(bay, floor, (house ? 41 : 43) + si * 7);
      if (house && r < (name === "stucco" ? 0.1 : 0.18)) continue; // blank wall
      const store = !house && floor === 0;
      let w = 1.8,
        h = 1.6,
        sill = 0.95;
      if (store) [w, h, sill] = [name === "curtain" ? 2.84 : 2.6, 2.4, 0.25];
      else if (name === "siding") [w, h, sill] = [r > 0.8 ? 1.9 : 1.1, 1.35, 0.95];
      else if (name === "shakes") [w, h, sill] = [r > 0.75 ? 1.6 : 0.95, 1.4, 0.9];
      else if (name === "stucco") [w, h, sill] = [r > 0.6 ? 2.2 : 1.5, 1.25, 1.0];
      else if (name === "brick") [w, h, sill] = [1.2, 1.8, 0.8];
      else if (name === "curtain") [w, h, sill] = [2.84, 2.1, 0.6];
      windows.push({
        bay,
        floor,
        x: bay * 3 + (3 - w) / 2,
        y: floor * 3 + sill,
        w,
        h,
        store,
        lite: hash(bay, floor, 77),
      });
    }
  return windows;
}

// Rasterise a rectangle given in meters (y up from the tile's foot) into a canvas-row field.
function fillRect(field, size, m, x, y, w, h, value, add = false) {
  const x0 = Math.max(0, Math.round(x * m)),
    x1 = Math.min(size, Math.round((x + w) * m));
  const y0 = Math.max(0, Math.round(size - (y + h) * m)),
    y1 = Math.min(size, Math.round(size - y * m));
  for (let py = y0; py < y1; py++)
    for (let px = x0; px < x1; px++) field[py * size + px] = add ? field[py * size + px] + value : value;
}

const FACADE_LOOKS = {
  siding: { wall: "#f4f2ee", trim: "#fbfbf8", mullion: "#fbfbf8", sill: "#e9e7e1", grid: false },
  shakes: { wall: "#efe9df", trim: "#f6f3ec", mullion: "#f6f3ec", sill: "#e4ded2", grid: true },
  stucco: { wall: "#f1eee8", trim: "#3d3a36", mullion: "#3d3a36", sill: "#d9d4ca", grid: false },
  render: { wall: "#efece6", trim: "#6b6e72", mullion: "#50545a", sill: null, grid: false },
  brick: { wall: "#efe9e4", trim: "#2f3236", mullion: "#2f3236", sill: "#d8d2c4", grid: false },
  curtain: { wall: "#c9d2d8", trim: "#5d666d", mullion: "#4b545b", sill: null, grid: false },
};

// Paint one style's tile into the atlas canvas at column offset `ox`, and return its tint/glass
// mask and relief fields.
function facadeTile(kind, style, c, ox) {
  const size = FACADE_PX,
    m = size / FACADE_TILE;
  const look = FACADE_LOOKS[style];
  const Y = (h) => size - h * m; // canvas y of a height (v = 0 is the ground)
  // mask channels: red where the building's tint applies (wall), green on glass, blue on shop glass
  const tint = new Float32Array(size * size).fill(1),
    glass = new Float32Array(size * size),
    shop = new Float32Array(size * size),
    relief = new Float32Array(size * size);
  c.save();
  c.translate(ox, 0);
  c.fillStyle = look.wall;
  c.fillRect(0, 0, size, size);
  if (style === "render") {
    const img = c.getImageData(ox, 0, size, size);
    for (let i = 0; i < img.data.length; i += 4) {
      const d = (hash(i >> 2, 0, 55) - 0.5) * 14;
      img.data[i] += d;
      img.data[i + 1] += d;
      img.data[i + 2] += d;
    }
    c.putImageData(img, ox, 0); // (putImageData ignores the transform)
  }
  if (kind === "block" && style !== "curtain")
    for (let f = 1; f < 4; f++) {
      // floor slabs: a shadowed band (render) or a soldier course of brick
      c.fillStyle = style === "brick" ? "rgba(0,0,0,0.18)" : "rgba(0,0,0,0.12)";
      c.fillRect(0, Y(f * 3) - 3, size, style === "brick" ? 5 : 3);
      fillRect(relief, size, m, 0, f * 3 - 0.06, FACADE_TILE, 0.06, -0.012);
    }
  if (style === "curtain")
    for (let f = 0; f < 4; f++) {
      // spandrel panels between the ribbon windows, and the mullion at every bay line
      c.fillStyle = "rgba(40,52,62,0.35)";
      c.fillRect(0, Y(f * 3 + 3), size, 0.6 * m);
      for (let b = 0; b <= 4; b++) {
        c.fillStyle = look.mullion;
        // (the outer mullions are halved at the tile edges, where the next tile completes them)
        c.fillRect(Math.max(0, b * 3 * m - 3), Y(f * 3 + 3), b === 0 || b === 4 ? 3 : 6, 3 * m);
        fillRect(relief, size, m, b * 3 - 0.07, f * 3, 0.14, 3, 0.05);
        fillRect(tint, size, m, b * 3 - 0.07, f * 3, 0.14, 3, 0);
      }
    }
  for (const win of facadeLayout(kind, style)) {
    const { x, y, w, h, store, lite } = win;
    const x0 = x * m,
      y0 = Y(y + h),
      pw = w * m,
      ph = h * m;
    const trim = (style === "curtain" ? 0.05 : 0.09) * m;
    c.fillStyle = look.trim;
    c.fillRect(x0 - trim, y0 - trim, pw + 2 * trim, ph + 2 * trim);
    fillRect(relief, size, m, x - trim / m, y - trim / m, w + (2 * trim) / m, h + (2 * trim) / m, 0.02);
    if (look.sill && !store) {
      // a sill under the window, and over it a stone lintel on brick
      c.fillStyle = look.sill;
      c.fillRect(x0 - trim * 1.6, y0 + ph + trim, pw + trim * 3.2, trim * 1.4);
      fillRect(
        relief,
        size,
        m,
        x - (trim * 1.6) / m,
        y - (trim * 2.4) / m,
        w + (trim * 3.2) / m,
        (trim * 1.4) / m,
        0.04,
      );
      if (style === "brick") {
        c.fillRect(x0 - trim * 2, y0 - trim * 3, pw + trim * 4, trim * 2);
        fillRect(relief, size, m, x - (trim * 2) / m, y + h + trim / m, w + (trim * 4) / m, (trim * 2) / m, 0.025);
        fillRect(tint, size, m, x - (trim * 2) / m, y + h + trim / m, w + (trim * 4) / m, (trim * 2) / m, 0);
      }
    }
    const g = c.createLinearGradient(0, y0, 0, y0 + ph);
    g.addColorStop(0, lite > 0.5 ? "#8fa4b8" : "#7890a6");
    g.addColorStop(0.45, "#3b4a58");
    g.addColorStop(1, "#1f2a33");
    c.fillStyle = g;
    c.fillRect(x0, y0, pw, ph);
    if (lite > 0.7 && !store) {
      c.fillStyle = "rgba(226,214,188,0.55)";
      c.fillRect(x0 + pw * 0.06, y0 + ph * 0.1, pw * 0.26, ph * 0.85);
    }
    // sky reflection streak
    c.fillStyle = "rgba(255,255,255,0.10)";
    c.beginPath();
    c.moveTo(x0 + pw * 0.55, y0);
    c.lineTo(x0 + pw * 0.8, y0);
    c.lineTo(x0 + pw * 0.4, y0 + ph);
    c.lineTo(x0 + pw * 0.15, y0 + ph);
    c.fill();
    // mullions, and on shakes a divided-light grid
    c.fillStyle = look.mullion;
    c.fillRect(x0 + pw / 2 - 1.5, y0, 3, ph);
    if (!store) c.fillRect(x0, y0 + ph * 0.42, pw, 3);
    if (look.grid && !store)
      for (const k of [0.25, 0.75]) {
        c.fillRect(x0 + pw * k - 1, y0, 2, ph * 0.42);
        c.fillRect(x0, y0 + ph * 0.21, pw, 2);
      }
    const pane = 2 / m;
    fillRect(tint, size, m, x - (trim * 1.6) / m, y - (trim * 2.4) / m, w + (trim * 3.2) / m, h + (trim * 3.4) / m, 0);
    fillRect(glass, size, m, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    if (store) fillRect(shop, size, m, x + pane, y + pane, w - 2 * pane, h - 2 * pane, 1);
    // the glass sits back in its opening
    fillRect(relief, size, m, x, y, w, h, style === "curtain" ? -0.005 : -0.03);
  }
  // a darker foundation band at the foot of each tile
  c.fillStyle = "rgba(40,36,32,0.35)";
  c.fillRect(0, Y(0.35), size, 0.35 * m);
  fillRect(tint, size, m, 0, 0, FACADE_TILE, 0.35, 0);
  fillRect(relief, size, m, 0, 0, FACADE_TILE, 0.35, 0.03);
  c.restore();
  return { tint, glass, shop, relief };
}

// The atlas for one kind: { map, mask, normalMap, detailMap, columns, styles }.
export function facadeTextures(kind) {
  return once(`facade:${kind}`, () => {
    const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block;
    const n = styles.length,
      size = FACADE_PX;
    const atlas = canvas(size * n);
    atlas.height = size; // a row of square tiles, not a square
    const ctx = atlas.getContext("2d");
    const mask = new Uint8Array(size * n * size * 4),
      normal = new Uint8Array(size * n * size * 4);
    styles.forEach((style, col) => {
      const tile = facadeTile(kind, style, ctx, col * size);
      const nrm = normalMapData(tile.relief, size, size, size / FACADE_TILE);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const src = y * size + x,
            dst = ((size - 1 - y) * size * n + col * size + x) * 4;
          mask[dst] = Math.round(tile.tint[src] * 255);
          mask[dst + 1] = Math.round(tile.glass[src] * 255);
          mask[dst + 2] = Math.round(tile.shop[src] * 255);
          mask[dst + 3] = 255;
          const from = ((size - 1 - y) * size + x) * 4;
          for (let k = 0; k < 4; k++) normal[dst + k] = nrm[from + k];
        }
    });
    return {
      map: toTexture(atlas),
      mask: dataTexture(mask, size * n, size),
      normalMap: dataTexture(normal, size * n, size),
      detailMap: facadeDetailTexture(kind),
      columns: n,
      styles,
    };
  });
}

// The fine wall finish for each style, tiled every 1.2 m and sampled ten times per facade tile:
// RGBA = normal x, normal y, colour multiplier / 2, roughness. Lap siding boards thicken to a
// shadowed lower edge; cedar shakes of random widths; stucco; render; running-bond brick with
// recessed mortar and odd darker bricks; smooth spandrel glass on a curtain wall.
export const DETAIL_TILE = 1.2;
export function facadeDetailData(style, size = 256) {
  const m = size / DETAIL_TILE;
  const height = new Float32Array(size * size),
    shade = new Float32Array(size * size).fill(1),
    rough = new Float32Array(size * size).fill(0.9);
  for (let y = 0; y < size; y++) {
    const vm = ((size - 1 - y + 0.5) / size) * DETAIL_TILE; // meters up the tile
    for (let x = 0; x < size; x++) {
      const um = ((x + 0.5) / size) * DETAIL_TILE,
        i = y * size + x;
      if (style === "siding") {
        const t = (vm / 0.2) % 1;
        height[i] = (1 - t) * 0.018 + (valueNoise((x / size) * 64, (y / size) * 4, 64, 91, 4) - 0.5) * 0.0006;
        shade[i] = (t > 0.9 ? 0.8 : 1) * (0.97 + 0.06 * valueNoise((x / size) * 24, (y / size) * 6, 24, 92, 6));
        rough[i] = 0.82;
      } else if (style === "shakes") {
        const row = Math.floor(vm / 0.3),
          t = (vm / 0.3) % 1;
        // six shakes of random width per row, starting at a random point so the joints stagger
        const w = Array.from({ length: 6 }, (_, k) => 0.5 + hash(k, row, 93));
        const total = w.reduce((a, b) => a + b);
        let edge = hash(row, 0, 94) * DETAIL_TILE,
          shake = -1,
          joint = Infinity;
        for (let k = 0; k < 6; k++) {
          const span = (w[k] / total) * DETAIL_TILE,
            rel = (((um - edge) % DETAIL_TILE) + DETAIL_TILE) % DETAIL_TILE;
          joint = Math.min(joint, rel, DETAIL_TILE - rel);
          if (rel < span && shake < 0) shake = k;
          edge += span;
        }
        const tone = hash(shake, row, 95);
        height[i] = (1 - t) * 0.012 + (tone - 0.5) * 0.003 - (joint * m < 1.2 ? 0.004 : 0);
        shade[i] =
          (0.82 + 0.3 * tone) *
          (joint * m < 1.2 ? 0.55 : 1) *
          (t > 0.92 ? 0.8 : 1) *
          (0.94 + 0.12 * valueNoise((x / size) * 48, (y / size) * 3, 48, 96 + row, 3));
        rough[i] = 0.95;
      } else if (style === "stucco") {
        const n = fbm(x, y, size, 24, 4, 97);
        height[i] = (n - 0.5) * 0.004 + (hash(x, y, 98) - 0.5) * 0.0008;
        shade[i] = 0.95 + 0.1 * n;
        rough[i] = 1;
      } else if (style === "brick") {
        const course = Math.floor(vm / 0.075),
          tv = vm % 0.075;
        const along = um + (course % 2) * 0.1;
        const brick = Math.floor(along / 0.2) % 6,
          tu = along % 0.2;
        const mortar = tu < 0.01 || tv < 0.01;
        const tone = hash(brick, course, 99);
        const edge = Math.min(tu - 0.01, 0.2 - tu, tv - 0.01, 0.075 - tv);
        height[i] = mortar ? -0.006 : -0.0015 * (1 - smoothstep(0, 0.02, edge));
        shade[i] = mortar ? 1.35 : (tone < 0.08 ? 0.62 : 0.78 + 0.37 * tone) * (0.95 + 0.1 * hash(x, y, 100));
        rough[i] = mortar ? 1 : 0.88;
      } else if (style === "curtain") {
        height[i] = 0;
        shade[i] = 1;
        rough[i] = 0.3;
      } else {
        const n = fbm(x, y, size, 32, 3, 101);
        height[i] = (n - 0.5) * 0.0015;
        shade[i] = 0.97 + 0.06 * n;
        rough[i] = 0.92;
      }
    }
  }
  const out = normalMapData(height, size, size, m);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const src = y * size + x,
        dst = ((size - 1 - y) * size + x) * 4;
      out[dst + 2] = Math.round(Math.max(0, Math.min(2, shade[src])) * 127.5);
      out[dst + 3] = Math.round(Math.max(0, Math.min(1, rough[src])) * 255);
    }
  return out;
}

function facadeDetailTexture(kind) {
  return once(`facadeDetail:${kind}`, () => {
    const styles = FACADE_STYLES[kind] ?? FACADE_STYLES.block,
      size = 256,
      n = styles.length;
    const data = new Uint8Array(size * n * size * 4);
    styles.forEach((style, col) => {
      const tile = facadeDetailData(style, size);
      for (let r = 0; r < size; r++)
        data.set(tile.subarray(r * size * 4, (r + 1) * size * 4), (r * size * n + col * size) * 4);
    });
    return dataTexture(data, size * n, size);
  });
}

// A cluster of leaves on a transparent card: pale, so the per-tree tint sets the hue, with lighter
// tops, darker undersides, and a midrib on each leaf.
export const leafTexture = () =>
  once("leaf", () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    let seed = 11;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2,
        d = rnd() ** 0.6 * size * 0.4;
      const x = size / 2 + Math.cos(a) * d,
        y = size / 2 + Math.sin(a) * d;
      const len = size * (0.07 + rnd() * 0.05),
        w = len * (0.42 + rnd() * 0.15);
      const rot = rnd() * Math.PI * 2;
      const shade = 150 + rnd() * 105;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.moveTo(-len, 0);
      ctx.quadraticCurveTo(0, -w * 1.2, len, 0);
      ctx.quadraticCurveTo(0, w * 1.2, -len, 0);
      ctx.fillStyle = `rgb(${(shade * 0.86) | 0},${shade | 0},${(shade * 0.72) | 0})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(40,50,30,${0.25 + rnd() * 0.2})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-len * 0.9, 0);
      ctx.lineTo(len * 0.9, 0);
      ctx.stroke();
      ctx.restore();
    }
    // a few twigs holding the cluster together, short enough not to read as straight scratches
    // across the crown where cards overlap
    ctx.strokeStyle = "rgba(70,55,40,0.9)";
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 4; i++) {
      const a = rnd() * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(size / 2, size / 2);
      ctx.lineTo(size / 2 + Math.cos(a) * size * 0.16, size / 2 + Math.sin(a) * size * 0.16);
      ctx.stroke();
    }
    return cutoutTexture(ctx.getImageData(0, 0, size, size), LEAF_CUTOFF);
  });

// Three's shadow pass tests alpha-to-coverage materials at 0.5, so the leaves use the same cutoff.
export const LEAF_CUTOFF = 0.5;

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearByByte = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
const toSRGB = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// Mip levels for an alpha-tested texture, built by hand because the GPU's own chain fails it in two
// ways. Transparent canvas texels are black, so filtering darkens every leaf edge and whole distant
// crowns. And box-filtered alpha drops below the alpha-test cutoff as levels shrink, so foliage
// thins out and sparkles with distance. Here colour is averaged with alpha weights and pushed back
// into transparent texels from the coarser levels, and each level's alpha is rescaled so the same
// share of texels passes the cutoff as at full size (alpha-coverage-preserving mipmaps).
export function cutoutTexture(image, cutoff) {
  const pyramid = [];
  let w = image.width,
    h = image.height;
  let rgb = new Float32Array(w * h * 3),
    alpha = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = image.data[i * 4 + 3] / 255;
    alpha[i] = a;
    for (let k = 0; k < 3; k++) rgb[i * 3 + k] = linearByByte[image.data[i * 4 + k]] * a; // premultiplied
  }
  pyramid.push({ w, h, rgb, alpha });
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1),
      nh = Math.max(1, h >> 1);
    const nrgb = new Float32Array(nw * nh * 3),
      nalpha = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const o = y * nw + x;
        // The mip dimensions round down. Area weighting includes the last row and column
        // when either dimension is odd, and gives the surviving axis full weight for 1D tiles.
        const left = (x * w) / nw,
          right = ((x + 1) * w) / nw,
          top = (y * h) / nh,
          bottom = ((y + 1) * h) / nh;
        const area = (right - left) * (bottom - top);
        for (let sy = Math.floor(top); sy < Math.ceil(bottom); sy++)
          for (let sx = Math.floor(left); sx < Math.ceil(right); sx++) {
            const weight =
              ((Math.min(sx + 1, right) - Math.max(sx, left)) * (Math.min(sy + 1, bottom) - Math.max(sy, top))) / area;
            const i = sy * w + sx;
            nalpha[o] += alpha[i] * weight;
            for (let k = 0; k < 3; k++) nrgb[o * 3 + k] += rgb[i * 3 + k] * weight;
          }
      }
    w = nw;
    h = nh;
    rgb = nrgb;
    alpha = nalpha;
    pyramid.push({ w, h, rgb, alpha });
  }
  const coverage = (a, s) => {
    let n = 0;
    for (const v of a) if (v * s >= cutoff) n++;
    return n / a.length;
  };
  const target = coverage(pyramid[0].alpha, 1);
  // straight (unpremultiplied) colour, falling back to the coarser level where a texel is empty
  let coarser = null;
  const levels = new Array(pyramid.length);
  for (let l = pyramid.length - 1; l >= 0; l--) {
    const { w: lw, h: lh, rgb: lrgb, alpha: la } = pyramid[l];
    const color = new Float32Array(lw * lh * 3);
    for (let y = 0; y < lh; y++)
      for (let x = 0; x < lw; x++) {
        const i = y * lw + x;
        const c = coarser ? (Math.floor((y * coarser.h) / lh) * coarser.w + Math.floor((x * coarser.w) / lw)) * 3 : -1;
        for (let k = 0; k < 3; k++)
          color[i * 3 + k] = la[i] > 1e-3 ? lrgb[i * 3 + k] / la[i] : c >= 0 ? coarser.color[c + k] : 0;
      }
    coarser = { w: lw, h: lh, color };
    let hi = 1;
    const unscaled = l > 0 ? coverage(la, 1) : target;
    if (unscaled !== target) {
      let lo = unscaled > target ? 0 : 1;
      hi = unscaled > target ? 1 : 16;
      for (let it = 0; it < 18; it++) {
        const mid = (lo + hi) / 2;
        if (coverage(la, mid) < target) lo = mid;
        else hi = mid;
      }
      if (target - coverage(la, lo) < coverage(la, hi) - target) hi = lo; // the nearer of the two
    }
    const data = new Uint8Array(lw * lh * 4);
    for (let i = 0; i < lw * lh; i++) {
      for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.round(toSRGB(Math.min(1, color[i * 3 + k])) * 255);
      data[i * 4 + 3] = Math.round(Math.min(1, la[i] * hi) * 255);
    }
    levels[l] = { data, width: lw, height: lh };
  }
  const t = new THREE.DataTexture(levels[0].data, levels[0].width, levels[0].height);
  t.mipmaps = levels;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAnisotropy;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

// Needles: fine streaks of light and dark along the cone's slope.
export const needleTexture = () =>
  once("needle", () =>
    toTexture(
      paint(256, (x, y) => {
        const streak = fbm(x * 4, y * 0.35, 256, 8, 3, 61);
        const grain = hash(x, y, 62);
        const v = 150 + (streak - 0.5) * 120 + (grain - 0.5) * 50;
        return [clamp255(v * 0.9), clamp255(v), clamp255(v * 0.85)];
      }),
    ),
  );

// Bark: furrows running up the trunk.
export const barkTexture = () =>
  once("bark", () =>
    toTexture(
      paint(256, (x, y) => {
        const furrow = fbm(x * 3, y * 0.4, 256, 6, 4, 71);
        const v = 110 + (furrow - 0.5) * 140 + (hash(x, y, 72) - 0.5) * 25;
        return [clamp255(v), clamp255(v * 0.92), clamp255(v * 0.84)];
      }),
    ),
  );

// Pedestrian signal faces: a walking figure and a raised hand, lit on black.
export const walkSignalTexture = () =>
  once("walksig", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = ctx.fillStyle = "#fff";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(34, 12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(32, 20);
    ctx.lineTo(29, 38);
    ctx.lineTo(38, 54); // body and front leg
    ctx.moveTo(29, 38);
    ctx.lineTo(22, 54); // back leg
    ctx.moveTo(31, 24);
    ctx.lineTo(40, 34);
    ctx.moveTo(31, 24);
    ctx.lineTo(23, 32); // arms
    ctx.stroke();
    return toTexture(c, { repeat: false });
  });

export const handSignalTexture = () =>
  once("handsig", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.roundRect(20, 28, 26, 26, 6);
    ctx.fill(); // palm
    for (const [x, h] of [
      [21, 20],
      [28, 24],
      [35, 23],
      [42, 18],
    ]) {
      ctx.beginPath();
      ctx.roundRect(x - 3, 30 - h, 6, h + 4, 3);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.roundRect(12, 36, 12, 6, 3);
    ctx.fill(); // thumb
    return toTexture(c, { repeat: false });
  });

// A left-turn arrow lens, lit on black (tinted green or yellow by its lamp's colour).
export const leftArrowTexture = () =>
  once("leftarrow", () => {
    const size = 64,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(10, 32);
    ctx.lineTo(30, 14);
    ctx.lineTo(30, 25);
    ctx.lineTo(52, 25);
    ctx.lineTo(52, 39);
    ctx.lineTo(30, 39);
    ctx.lineTo(30, 50);
    ctx.closePath();
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// A crosswalk sign (TAC RA-4): a black walking figure over crosswalk bars on a white square, on the
// fluorescent yellow-green board BC puts behind them.
export const crosswalkSignTexture = () =>
  once("crosswalk", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.fillStyle = "#c8e62a";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(14, 14, size - 28, size - 28);
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 3;
    ctx.strokeRect(17, 17, size - 34, size - 34);
    ctx.fillStyle = ctx.strokeStyle = "#111";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(68, 32, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(65, 43);
    ctx.lineTo(60, 66);
    ctx.lineTo(72, 86); // body and front leg
    ctx.moveTo(60, 66);
    ctx.lineTo(48, 84); // back leg
    ctx.moveTo(64, 48);
    ctx.lineTo(76, 60);
    ctx.moveTo(64, 48);
    ctx.lineTo(51, 58); // arms
    ctx.stroke();
    for (let x = 28; x < 100; x += 16) ctx.fillRect(x, 94, 9, 14); // the crosswalk
    return toTexture(c, { repeat: false });
  });

// School and playground zone signs as BC posts them, in fluorescent yellow-green: a school pentagon
// with two children walking, or a playground diamond with a child running after a ball, and under it
// a white tab with the limit and when it holds; or, where the zone ends, an "END ZONE" tab. Square,
// to go on a square face; outside the sign's shape the canvas is transparent.
export const zoneSignTexture = (kind, end = false) =>
  once(`zone:${kind}:${end}`, () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    ctx.clearRect(0, 0, size, size);
    const tab = (y, h, lines) => {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(40, y, 176, h);
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 5;
      ctx.strokeRect(43, y + 3, 170, h - 6);
      ctx.fillStyle = "#111";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      lines.forEach(([text, px], i) => {
        ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
        ctx.fillText(text, 128, y + (h * (i + 0.5)) / lines.length + 2);
      });
    };
    if (end) {
      ctx.fillStyle = "#d4ec2c";
      ctx.fillRect(30, 48, 196, 160);
      tab(64, 128, [
        ["END", 46],
        [kind === "school" ? "SCHOOL" : "PLAYGROUND", kind === "school" ? 34 : 27],
        ["ZONE", 34],
      ]);
      return toTexture(c, { repeat: false });
    }
    ctx.fillStyle = "#d4ec2c";
    ctx.beginPath();
    if (kind === "school") {
      ctx.moveTo(128, 6);
      ctx.lineTo(214, 62);
      ctx.lineTo(214, 150);
      ctx.lineTo(42, 150);
      ctx.lineTo(42, 62);
    } else {
      ctx.moveTo(128, 4);
      ctx.lineTo(206, 80);
      ctx.lineTo(128, 156);
      ctx.lineTo(50, 80);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle = "#111";
    ctx.lineWidth = 8;
    ctx.lineCap = "round";
    const child = (x, y, k) => {
      ctx.beginPath();
      ctx.arc(x, y, 8 * k, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x - 1 * k, y + 12 * k);
      ctx.lineTo(x - 5 * k, y + 38 * k);
      ctx.lineTo(x + 8 * k, y + 60 * k); // body and front leg
      ctx.moveTo(x - 5 * k, y + 38 * k);
      ctx.lineTo(x - 18 * k, y + 58 * k); // back leg
      ctx.moveTo(x - 2 * k, y + 18 * k);
      ctx.lineTo(x + 12 * k, y + 30 * k);
      ctx.moveTo(x - 2 * k, y + 18 * k);
      ctx.lineTo(x - 16 * k, y + 28 * k); // arms
      ctx.stroke();
    };
    if (kind === "school") {
      child(104, 58, 1);
      child(152, 72, 0.8);
    } else {
      child(116, 44, 1);
      ctx.beginPath();
      ctx.arc(156, 110, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    tab(160, 92, [
      ["30 km/h", 38],
      [kind === "school" ? "8AM-5PM SCHOOL DAYS" : "DAWN TO DUSK", kind === "school" ? 16 : 20],
    ]);
    return toTexture(c, { repeat: false });
  });

// A stop sign face. Québec's signs read ARRÊT; the legend shrinks to fit inside the white border.
export const stopSignTexture = (text = "STOP") =>
  once(`stop:${text}`, () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    const oct = (r) => {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i * Math.PI) / 4;
        const x = size / 2 + Math.cos(a) * r,
          y = size / 2 - Math.sin(a) * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
    };
    ctx.fillStyle = "#ffffff";
    oct(size / 2);
    ctx.fill();
    ctx.fillStyle = "#c8161d";
    oct(size / 2 - 12);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let px = 78;
    ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
    while (px > 40 && ctx.measureText(text).width > size * 0.8) {
      px -= 2;
      ctx.font = `bold ${px}px Helvetica, Arial, sans-serif`;
    }
    ctx.fillText(text, size / 2, size / 2 + 4, size * 0.78);
    return toTexture(c, { repeat: false });
  });

// A yield sign face: a red inverted triangle with a white inset, drawn on a red ground so filtering at
// the face's edges stays red. YIELD_FACE places it: its circumcentre and circumradius in texture units.
export const YIELD_FACE = { u: 0.5, v: 0.6, r: 0.56, inset: 2 / 3 };
export const yieldSignTexture = () =>
  once("yield", () => {
    const size = 256,
      c = canvas(size),
      ctx = c.getContext("2d");
    const tri = (r) => {
      const x = YIELD_FACE.u * size,
        y = (1 - YIELD_FACE.v) * size,
        R = r * size;
      ctx.beginPath();
      ctx.moveTo(x, y + R);
      ctx.lineTo(x + 0.866 * R, y - R / 2);
      ctx.lineTo(x - 0.866 * R, y - R / 2);
      ctx.closePath();
    };
    ctx.fillStyle = "#c8102e";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#f2f2f2";
    tri(YIELD_FACE.r * YIELD_FACE.inset);
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// Cast-iron street furniture set in the road: a storm-drain grate on the left half (bars across the
// flow, in a frame) and a manhole lid on the right half (concentric rings and a cross-hatch).
export const utilityCoverTexture = () =>
  once("utility", () => {
    const c = canvas(256),
      ctx = c.getContext("2d");
    c.height = 128;
    ctx.fillStyle = "#3a3c3e";
    ctx.fillRect(0, 0, 256, 128);
    // grate: frame, then dark slots between iron bars
    ctx.fillStyle = "#55595c";
    ctx.fillRect(4, 6, 120, 116);
    ctx.fillStyle = "#0d0e0f";
    for (let x = 14; x < 116; x += 11) ctx.fillRect(x, 16, 6, 96);
    ctx.fillStyle = "#4a4e51";
    ctx.fillRect(8, 62, 112, 4);
    // lid
    ctx.fillStyle = "#4c5053";
    ctx.beginPath();
    ctx.arc(192, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#2b2d2f";
    ctx.lineWidth = 3;
    for (const r of [56, 44, 30]) {
      ctx.beginPath();
      ctx.arc(192, 64, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    for (let k = -40; k <= 40; k += 10) {
      ctx.beginPath();
      ctx.moveTo(192 + k, 30);
      ctx.lineTo(192 + k, 98);
      ctx.moveTo(158, 64 + k);
      ctx.lineTo(226, 64 + k);
      ctx.stroke();
    }
    ctx.fillStyle = "#5c6064";
    ctx.beginPath();
    ctx.arc(192, 64, 10, 0, Math.PI * 2);
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

export const glowTexture = () =>
  once("glow", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.18, "rgba(255,255,255,0.75)");
    g.addColorStop(0.45, "rgba(255,255,255,0.16)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false });
  });

// A snowflake: a solid disc with a soft rim.
export const flakeTexture = () =>
  once("flake", () => {
    const size = 32,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.45, "rgba(255,255,255,0.95)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false });
  });

// Soft dark ellipse for contact shadows under cars.
export const blobTexture = () =>
  once("blob", () => {
    const size = 128,
      c = canvas(size),
      ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, "rgba(0,0,0,0.75)");
    g.addColorStop(0.55, "rgba(0,0,0,0.45)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return toTexture(c, { repeat: false, srgb: false });
  });

// Headlight throw on the road, seen from above: u runs away from the car, v across it. Brightest a
// few meters ahead, widening and fading with distance.
export const poolTexture = () =>
  once("pool", () => {
    const c = paint(128, (x, y) => {
      const u = x / 127,
        v = y / 127;
      const spread = 0.1 + 0.28 * u;
      const across = Math.exp(-((v - 0.5) ** 2) / (2 * spread * spread));
      const along = Math.min(1, u / 0.08) * (1 - u) ** 1.6;
      const k = across * along * 255;
      return [k, k, k];
    });
    return toTexture(c, { repeat: false, srgb: false });
  });

// A soft round pool of light for a street lamp.
export const lampPoolTexture = () =>
  once("lamppool", () => {
    const c = paint(128, (x, y) => {
      const d = Math.hypot(x - 63.5, y - 63.5) / 63.5;
      const k = Math.max(0, 1 - d) ** 2.2 * 255;
      return [k, k, k];
    });
    return toTexture(c, { repeat: false, srgb: false });
  });

export const destinationPinTexture = () =>
  once("destinationPin", () => {
    const c = canvas(128),
      ctx = c.getContext("2d");
    ctx.beginPath();
    ctx.arc(64, 43, 36, (5 * Math.PI) / 6, Math.PI / 6);
    ctx.lineTo(64, 124);
    ctx.closePath();
    ctx.fillStyle = "#57d27f";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#173e32";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(64, 43, 13, 0, Math.PI * 2);
    ctx.fillStyle = "#ecfff2";
    ctx.fill();
    return toTexture(c, { repeat: false });
  });

// Blend the material's map with a large-scale macro texture to hide tiling. `macroScale` is how many
// map tiles one macro tile spans (inverse); `strength` is the brightness swing.
export function withMacroVariation(material, macroScale, strength = 0.35) {
  const macro = macroTexture();
  const prev = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    prev.call(material, shader, renderer);
    shader.uniforms.macroMap = { value: macro };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <map_pars_fragment>", "#include <map_pars_fragment>\nuniform sampler2D macroMap;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float macroV = texture2D( macroMap, vMapUv * ${macroScale.toFixed(5)} ).r * 0.6 + texture2D( macroMap, vMapUv * ${(macroScale * 3.7).toFixed(5)} + 0.31 ).r * 0.4;
        diffuseColor.rgb *= 1.0 + (macroV - 0.5) * ${(strength * 2).toFixed(3)};`,
      );
  };
  material.customProgramCacheKey = () => `macro${macroScale}:${strength}-${prevKey}`;
  material.needsUpdate = true;
  return material;
}

// Wind ripples on open water: a tileable field of short crossing wavelets over WATER_TILE meters,
// as a tangent-space normal map the water shader samples twice, scrolling two ways (water.js).
export const WATER_TILE = 9;
export function waterRippleHeight(size = 256) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      // two crossing trains of wavelets broken up by noise, and a fine chop on top
      const a = Math.sin((u * 7 + v * 3) * Math.PI * 2 + fbm(x, y, size, 4, 2, 211) * 5);
      const b = Math.sin((u * -2 + v * 9) * Math.PI * 2 + fbm(x, y, size, 4, 2, 223) * 5);
      const chop = fbm(x, y, size, 16, 3, 227) - 0.5;
      h[y * size + x] = (a * 0.5 + b * 0.35) * 0.012 + chop * 0.02;
    }
  return h;
}
export const waterSurface = () =>
  once("waterSurface", () => {
    const size = 256;
    return dataTexture(normalMapData(waterRippleHeight(size), size, size, size / WATER_TILE), size, size);
  });

// A tactile warning plate at a crosswalk's kerb: safety yellow with rows of truncated domes, each
// lit from above and shadowed below. The whole plate is one texture (u along the crossing).
export const tactileTexture = () =>
  once("tactile", () => {
    const w = 256,
      h = 64;
    const c = canvas(w);
    c.height = h;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#c99b1c";
    ctx.fillRect(0, 0, w, h);
    for (let y = 8; y < h; y += 16)
      for (let x = 8 + ((y / 16) % 2) * 0; x < w; x += 16) {
        ctx.fillStyle = "#7d5f12";
        ctx.beginPath();
        ctx.arc(x + 1, y + 1.5, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#e9bd3a";
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    return toTexture(c, { repeat: false });
  });

// One solar module per texture repeat (1 x 1.65 m): dark blue cells in a silver frame, with the
// thin busbars across each cell.
export const solarTexture = () =>
  once("solar", () =>
    toTexture(
      paint(64, (x, y) => {
        if (x < 2 || y < 2 || x > 61 || y > 61) return [170, 174, 178]; // the frame
        const cx = (x - 2) % 10,
          cy = (y - 2) % 6;
        if (cx === 0 || cy === 0) return [52, 58, 74]; // gaps between cells
        const bus = (x - 2) % 10 === 5 ? 18 : 0;
        const v = hash(x, y, 61) * 8;
        return [clamp255(20 + v + bus), clamp255(30 + v + bus), clamp255(62 + v + bus)];
      }),
    ),
  );
