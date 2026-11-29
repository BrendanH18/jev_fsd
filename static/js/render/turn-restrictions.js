import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { pointAt, headingAt } from "../map/mapdata.js";
import { textureAnisotropy } from "./textures.js";
// Render-only regulatory signs, raised above the ground. A ban that applies only at certain times has a
// plate under it with its hours and days, as on the street ("7:00-9:00 MON-FRI").
const STEP = 1.3; // (signs on one approach stack this far apart, room for an hours plate under each)
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const clockText = (m) => `${m >= 1440 ? 24 : Math.floor(m / 60) % 24}:${String(m % 60).padStart(2, "0")}`;
function hoursText(c) {
  const d = [...c.days].sort((a, b) => a - b),
    run = d.every((x, i) => !i || x === d[i - 1] + 1);
  const days =
    d.length === 7
      ? ""
      : d.length === 1
        ? DAYS[d[0]]
        : run
          ? `${DAYS[d[0]]}-${DAYS[d.at(-1)]}`
          : d.map((x) => DAYS[x]).join(" ");
  return `${clockText(c.start)}-${clockText(c.end)}${days ? ` ${days}` : ""}`;
}
function drawHoursPlate(c, condition, x, y) {
  c.fillStyle = "white";
  c.fillRect(x, y, 256, 80);
  c.strokeStyle = "black";
  c.lineWidth = 4;
  c.strokeRect(x + 3, y + 3, 250, 74);
  c.fillStyle = "black";
  c.font = "bold 30px sans-serif";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(hoursText(condition), x + 128, y + 42, 236);
}
// The arrow, drawn as strokes (fonts often lack the arrow glyphs): straight on, a left or right turn, or a U-turn.
function drawArrow(c, kind) {
  c.strokeStyle = c.fillStyle = "black";
  c.lineWidth = 13;
  c.lineJoin = c.lineCap = "round";
  const head = (x, y, dx, dy) => {
    c.beginPath();
    c.moveTo(x + dx * 22, y + dy * 22);
    c.lineTo(x - dy * 18, y + dx * 18);
    c.lineTo(x + dy * 18, y - dx * 18);
    c.closePath();
    c.fill();
  };
  c.beginPath();
  if (kind.includes("u_turn")) {
    c.moveTo(80, 108);
    c.lineTo(80, 56);
    c.arc(62, 56, 18, 0, Math.PI, true);
    c.lineTo(44, 74);
    c.stroke();
    head(44, 78, 0, 1);
  } else if (kind.includes("left")) {
    c.moveTo(78, 108);
    c.lineTo(78, 62);
    c.lineTo(46, 62);
    c.stroke();
    head(42, 62, -1, 0);
  } else if (kind.includes("right")) {
    c.moveTo(50, 108);
    c.lineTo(50, 62);
    c.lineTo(82, 62);
    c.stroke();
    head(86, 62, 1, 0);
  } else {
    c.moveTo(64, 108);
    c.lineTo(64, 44);
    c.stroke();
    head(64, 40, 0, -1);
  }
}
function drawSign(c, kind, x, y, height) {
  const onRed = kind.endsWith("_on_red");
  c.save();
  c.translate(x, y);
  c.fillStyle = "white";
  c.fillRect(0, 0, 128, height);
  c.strokeStyle = "black";
  c.lineWidth = 4;
  c.strokeRect(3, 3, 122, height - 6);
  drawArrow(c, kind);
  if (kind.startsWith("no_")) {
    c.strokeStyle = "#d11920";
    c.lineWidth = 11;
    c.beginPath();
    c.moveTo(18, 110);
    c.lineTo(110, 18);
    c.stroke();
  }
  if (onRed) {
    c.fillStyle = "black";
    c.font = "bold 23px sans-serif";
    c.textAlign = "center";
    c.fillText("ON RED", 64, 158, 116);
  }
  c.restore();
}

// Every sign face and hours plate is drawn once into a shared atlas (a page holds up to ATLAS_W x
// ATLAS_H_MAX texels; more signs open another page), so all the signs of a map draw as one mesh per
// page and every post as one more, instead of a mesh, a material and a canvas texture each.
export const ATLAS_W = 1024,
  ATLAS_H_MAX = 2048;
const PAD = 4; // texels of the sign's own white around each cell, so filtering never reaches a neighbour

class AtlasPacker {
  constructor() {
    this.pages = [];
  }

  // Room for a w x h cell; returns { page, x, y } (the cell's top-left, inside its padding).
  place(w, h) {
    const cw = w + PAD * 2,
      ch = h + PAD * 2;
    let page = this.pages.at(-1);
    if (page && page.x + cw > ATLAS_W) {
      // (the next shelf down)
      page.x = 0;
      page.y += page.row;
      page.row = 0;
    }
    if (!page || page.y + ch > ATLAS_H_MAX) {
      page = { x: 0, y: 0, row: 0, cells: [] };
      this.pages.push(page);
    }
    const cell = { page: this.pages.length - 1, x: page.x + PAD, y: page.y + PAD, w, h };
    page.x += cw;
    page.row = Math.max(page.row, ch);
    page.cells.push(cell);
    return cell;
  }
}

export function buildRestrictions(map, records = map.restrictions) {
  // (one sign for each kind of restriction on an approach, stacked up its pole)
  const group = new THREE.Group(),
    drawn = new Set(),
    stacked = new Map();
  group.name = "turn-restriction-signs";
  const packer = new AtlasPacker();
  const faces = []; // { cell, width, height, matrix, draw }
  const poles = [];
  const o = new THREE.Object3D();
  for (const r of records) {
    const key = `${r.from}:${r.kind}:${r.condition ? hoursText(r.condition) : ""}`;
    if (drawn.has(key)) continue;
    drawn.add(key);
    const level = stacked.get(r.from) || 0;
    stacked.set(r.from, level + 1);
    const e = map.edges.get(r.from),
      s = Math.max(0, e.length - 15);
    const p = pointAt(e.pts, e.cum, s),
      h = headingAt(e.pts, e.cum, s);
    const onRed = r.kind.endsWith("_on_red");
    const height = onRed ? 180 : 128;
    const right = (e.asphalt?.[1] || e.width / 2) + 0.8;
    // (facing the traffic coming up to it, just in front of its pole)
    const x = p[0] + Math.sin(h) * right,
      z = -p[1] + Math.cos(h) * right;
    o.position.set(x - Math.cos(h) * 0.06, 2.6 + level * STEP, z + Math.sin(h) * 0.06);
    o.rotation.set(0, h - Math.PI / 2, 0);
    o.updateMatrix();
    const kind = r.kind;
    faces.push({
      cell: packer.place(128, height),
      width: 0.9,
      height: onRed ? 1.27 : 0.9,
      matrix: o.matrix.clone(),
      draw: (c, cx, cy) => drawSign(c, kind, cx, cy, height),
    });
    const signY = o.position.y;
    const tall = level ? STEP : 2.6; // (each sign above the first carries the pole up another STEP)
    poles.push(new THREE.CylinderGeometry(0.035, 0.035, tall, 6).translate(x, signY - tall / 2, z));
    if (r.condition) {
      const condition = r.condition;
      o.position.y -= onRed ? 0.8 : 0.6;
      o.updateMatrix();
      faces.push({
        cell: packer.place(256, 80),
        width: 0.9,
        height: 0.28,
        matrix: o.matrix.clone(),
        draw: (c, cx, cy) => drawHoursPlate(c, condition, cx, cy),
      });
    }
  }
  packer.pages.forEach((page, index) => {
    const canvas = document.createElement("canvas");
    canvas.width = ATLAS_W;
    // (just as tall as its shelves: WebGL 2 mipmaps any size, so rounding up would only waste texels)
    canvas.height = Math.max(1, page.y + page.row);
    const c = canvas.getContext("2d");
    c.fillStyle = "white";
    c.fillRect(0, 0, canvas.width, canvas.height);
    const geometries = [];
    for (const face of faces) {
      const { cell } = face;
      if (cell.page !== index) continue;
      face.draw(c, cell.x, cell.y);
      const g = new THREE.PlaneGeometry(face.width, face.height);
      // (half a texel in from the cell's edge, so linear filtering stays on the sign)
      const u0 = (cell.x + 0.5) / canvas.width,
        u1 = (cell.x + cell.w - 0.5) / canvas.width,
        v0 = 1 - (cell.y + cell.h - 0.5) / canvas.height,
        v1 = 1 - (cell.y + 0.5) / canvas.height;
      const uv = g.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
      geometries.push(g.applyMatrix4(face.matrix));
    }
    // (filtered like the street-name plates, so a sign seen at a slant stays legible)
    const atlas = new THREE.CanvasTexture(canvas);
    atlas.anisotropy = Math.min(8, textureAnisotropy());
    const mesh = new THREE.Mesh(
      mergeGeometries(geometries),
      new THREE.MeshBasicMaterial({ map: atlas, side: THREE.DoubleSide }),
    );
    for (const g of geometries) g.dispose();
    mesh.name = "turn-restriction-faces";
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  });
  if (poles.length) {
    const mesh = new THREE.Mesh(mergeGeometries(poles), new THREE.MeshStandardMaterial({ color: 0x999999 }));
    for (const g of poles) g.dispose();
    mesh.name = "turn-restriction-posts";
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  group.userData.signs = faces.length;
  group.userData.pages = packer.pages.length;
  return group;
}

// (the no-turn-on-red signs stand on the same posts, so this view draws both features' signs)
export const view = {
  mount: {
    order: 2,
    run({ scene, world, map }) {
      if (!world.restrictions && !world.redTurnSigns) return null;
      scene.add(
        buildRestrictions(map, [
          ...(world.restrictions ? map.restrictions : []),
          ...(world.redTurnSigns ? map.redTurns : []),
        ]),
      );
      return true;
    },
  },
};
