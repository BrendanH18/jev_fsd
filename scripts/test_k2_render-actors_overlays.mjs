// node --experimental-default-type=module scripts/test_k2_render-actors_overlays.mjs
// The route ribbon, turn arrows, destination marker, candidate paths and the perception view.
import assert from "node:assert/strict";
import { test } from "node:test";
import "./render_actor_test_support.mjs";

const THREE = await import("three");
const { GeoBuilder } = await import("../static/js/render/geo.js");
const ov = await import("../static/js/render/overlays.js");
const { Overlays, routeTurns, ringSize, arrival, formatDistance, distanceToGo, nextTurnEnd, TURN } = ov;
const perception = await import("../static/js/render/perception.js");
const { PerceptionView, stoppingDistance, footprintTint, facingTip } = perception;

// An L-shaped route: 60 m east, a right-angle left turn, 60 m north.
const L = [
  ...Array.from({ length: 31 }, (_, i) => [i * 2, 0]),
  ...Array.from({ length: 30 }, (_, i) => [60, (i + 1) * 2]),
];
const cumOf = (pts) => {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return cum;
};
const routeOf = (pts, hint = 0) => ({ pts, cum: cumOf(pts), hint, endPoint: () => pts.at(-1) });
const shader = () => ({
  uniforms: {},
  vertexShader: "#include <common>\n#include <begin_vertex>",
  fragmentShader: "#include <common>\n#include <alphamap_fragment>",
});

test("the route carries direction chevrons and a turn arrow at each turn, the next one brightest", () => {
  const turns = routeTurns(L);
  assert.equal(turns.length, 1);
  assert.ok(Math.abs(turns[0] - 60) < 3, `the turn at ${turns[0]} m`);
  assert.deepEqual(routeTurns(Array.from({ length: 50 }, (_, i) => [i * 2, 0])), [], "none on a straight road");
  assert.deepEqual(routeTurns(null), []);
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L));
  const ribbonOnly = new GeoBuilder();
  ribbonOnly.ribbon(L, -0.175, 0.175, 0.04, { uv: "along" });
  const chevronVerts = overlays.routeMesh.geometry.attributes.position.count - ribbonOnly.pos.length / 3;
  assert.equal(chevronVerts / 12, Math.floor((120 - 0.5) / ov.ROUTE_CHEVRON_EVERY_M), "a chevron every 12 m");
  assert.ok(overlays.turnMesh, "a turn arrow");
  // the arrow's u runs in metres along the route, from before the turn to after it
  const uv = overlays.turnMesh.geometry.attributes.uv;
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < uv.count; i++) {
    lo = Math.min(lo, uv.getX(i));
    hi = Math.max(hi, uv.getX(i));
  }
  assert.ok(Math.abs(lo - (turns[0] - TURN.before)) < 0.6 && Math.abs(hi - (turns[0] + TURN.after)) < 0.6);
  // the next turn's end, from the car's progress, brightens that arrow
  assert.equal(nextTurnEnd([60, 200], 10), 60 + TURN.after);
  assert.equal(nextTurnEnd([60, 200], 70), 200 + TURN.after);
  assert.equal(nextTurnEnd([60], 70), 0);
  const s = shader();
  overlays.mats.turn.onBeforeCompile(s);
  assert.equal(s.uniforms.uNextTurn, overlays.nextTurn);
  assert.ok(s.fragmentShader.includes("step(vAlong, uNextTurn)"));
  overlays.setRoute(null);
  assert.equal(overlays.turnMesh, null);
  assert.deepEqual(overlays.turns, []);
});

test("rejected candidate paths are dashed and flagged ones dotted; the chosen path ends in a ring", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  for (const [status, pattern] of [
    ["rejected", "fract(vAlong * 9.0)"],
    ["flagged", "fract(vAlong * 20.0)"],
  ]) {
    const s = shader();
    overlays.mats[status].onBeforeCompile(s);
    assert.ok(s.fragmentShader.includes(pattern), status);
  }
  assert.notEqual(overlays.mats.rejected.customProgramCacheKey(), overlays.mats.flagged.customProgramCacheKey());
  const trace = Array.from({ length: 11 }, (_, i) => [i, 0]);
  overlays.setCandidates([{ id: "a", trace, eligible: true }], "a");
  assert.ok(overlays.endMark, "an end ring");
  overlays.endMark.geometry.computeBoundingSphere();
  const sphere = overlays.endMark.geometry.boundingSphere;
  assert.ok(Math.abs(sphere.center.x - 10) < 1e-6 && sphere.radius < 0.4, "at the end of the chosen path");
  assert.equal(overlays.candidateMeshes.includes(overlays.endMark), false);
  overlays.setCandidates(null);
  assert.equal(overlays.endMark, null);
  assert.equal(overlays.group.children.length, 0);
});

test("the destination ring grows with distance, turns gold on arrival and holds still for reduced motion", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L));
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(60, 2, -120);
  overlays.tick(1, camera, { x: 0, y: 0 });
  const near = overlays.ring.scale.x;
  camera.position.set(-300, 80, 0);
  overlays.tick(1, camera, { x: 0, y: 0 });
  assert.ok(overlays.ring.scale.x > near * 2.5, "seen from far off, it is larger");
  assert.equal(ringSize(Number.NaN), 1);
  assert.equal(ringSize(1e6), 4);
  // arriving
  const colour = overlays.ring.material.color.clone();
  overlays.tick(1, camera, { x: 60, y: 58 });
  assert.notEqual(overlays.ring.material.color.getHex(), colour.getHex());
  assert.ok(arrival({ x: 60, y: 60 }, overlays.marker.position) === 1);
  assert.equal(arrival({ x: 0, y: 0 }, overlays.marker.position), 0);
  assert.equal(arrival(null, overlays.marker.position), 0);
  // reduced motion: no pulse, no bob
  camera.position.set(60, 2, -120);
  const still = [];
  for (const t of [1, 1.3, 1.7]) {
    overlays.tick(t, camera, null, false);
    still.push([overlays.ring.scale.x, overlays.pin.position.y]);
  }
  assert.deepEqual(still[0], still[1]);
  assert.deepEqual(still[1], still[2]);
  const moving = new Set();
  for (const t of [1, 1.3, 1.7]) {
    overlays.tick(t, camera, null, true);
    moving.add(overlays.pin.position.y);
  }
  assert.equal(moving.size, 3, "the pin bobs");
});

test("the pin carries the distance left to drive", () => {
  assert.equal(formatDistance(347), "350 m");
  assert.equal(formatDistance(1234), "1.25 km");
  assert.equal(formatDistance(12_340), "12.3 km");
  assert.equal(formatDistance(Number.NaN), null);
  const route = routeOf(L, 10);
  assert.equal(distanceToGo(route, 20, null, null), 100);
  assert.equal(distanceToGo(null, 0, { x: 0, y: 0 }, { x: 3, z: -4 }), 5);
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(route);
  const camera = new THREE.PerspectiveCamera();
  overlays.tick(1, camera, { x: 20, y: 0 });
  assert.equal(overlays.tagText, "100 m");
  const map = overlays.tag.material.map;
  overlays.tick(1.1, camera, { x: 20, y: 0 });
  assert.equal(overlays.tag.material.map, map, "the same text draws no new texture");
  assert.ok(overlays.tag.position.y > overlays.pin.position.y);
});

test("photo mode leaves every overlay out; dispose releases them", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  overlays.setRoute(routeOf(L));
  overlays.setCandidates([{ id: "a", trace: L.slice(0, 5), eligible: true }], "a");
  assert.equal(overlays.routeMesh.parent, overlays.root);
  assert.equal(overlays.marker.parent, overlays.root);
  overlays.setVisible(false);
  assert.equal(overlays.root.visible, false);
  overlays.setVisible(true);
  assert.equal(overlays.root.visible, true);
  let disposed = 0;
  for (const m of [overlays.routeMesh, overlays.turnMesh, ...overlays.candidateMeshes])
    m.geometry.addEventListener("dispose", () => disposed++);
  for (const material of Object.values(overlays.mats)) material.addEventListener("dispose", () => disposed++);
  overlays.dispose();
  assert.equal(disposed, 3 + Object.keys(overlays.mats).length);
  assert.equal(scene.children.includes(overlays.root), false);
});

test("perception: a stopping arc at the car's stopping distance, amber beyond what it can see", () => {
  assert.equal(stoppingDistance(0), 0);
  assert.ok(Math.abs(stoppingDistance(13) - (13 + (13 * 13) / 13)) < 1e-9);
  assert.equal(stoppingDistance(Number.NaN), 0);
  const view = new PerceptionView(new THREE.Scene());
  view.setEnabled(true);
  view.heading = 0;
  view.ranges = Float64Array.from({ length: 64 }, () => 80);
  view.target = Float64Array.from(view.ranges);
  view.follow({ x: 0, y: 0, psi: 0, v: 0 }, 0);
  assert.equal(view.arc.visible, false, "standing still: no arc");
  view.follow({ x: 0, y: 0, psi: 0, v: 13 }, 16);
  assert.equal(view.arc.visible, true);
  const p = view.arc.geometry.attributes.position;
  const mid = (p.count - 1) / 2;
  assert.ok(Math.abs(p.getX(mid) - 26) < 1e-4 && Math.abs(p.getZ(mid)) < 1e-4, "26 m straight ahead");
  assert.equal(view.arc.material.color.getHex(), 0xffffff);
  view.ranges.fill(15);
  view.target.fill(15);
  view.follow({ x: 0, y: 0, psi: 0, v: 13 }, 32);
  assert.equal(view.arc.material.color.getHex(), 0xf2b544, "the car cannot stop within what it sees");
});

test("perception: the footprint warms toward amber as sight limits the speed, and fades in", () => {
  const clear = footprintTint(14, 14),
    limited = footprintTint(5, 14);
  assert.equal(clear.getHex(), 0x64d9ce);
  assert.notEqual(limited.getHex(), clear.getHex());
  assert.ok(limited.r > clear.r);
  assert.equal(footprintTint(Number.NaN, 14).getHex(), 0x64d9ce);
  const view = new PerceptionView(new THREE.Scene());
  view.setEnabled(true);
  view.heading = 0;
  view.ranges = Float64Array.from({ length: 64 }, () => 10);
  view.target = Float64Array.from(view.ranges);
  view.follow({ x: 0, y: 0, psi: 0, v: 0 }, 0);
  assert.equal(view.footprint.material.opacity, 0, "starts transparent");
  view.follow({ x: 0, y: 0, psi: 0, v: 0 }, 150);
  assert.ok(view.footprint.material.opacity > 0.4 && view.footprint.material.opacity < 0.6);
  view.follow({ x: 0, y: 0, psi: 0, v: 0 }, 400);
  assert.equal(view.footprint.material.opacity, 1);
  view.setEnabled(false);
  view.setEnabled(true);
  assert.equal(view.shown, 0, "and again each time it is turned on");
  // the facing tick of an outlined vehicle ends at its front
  assert.deepEqual(facingTip({ center: [1, 2], heading: 0, halfLength: 2 }), [3, 2]);
  let released = 0;
  for (const o of [view.footprint, view.bounds, view.arc, view.rim])
    o.geometry.addEventListener("dispose", () => released++);
  view.dispose();
  assert.equal(released, 4);
});

test("off the route, the ribbon turns amber; back on it, blue again", () => {
  const scene = new THREE.Scene();
  const overlays = new Overlays(scene);
  const route = routeOf(L, 5);
  overlays.setRoute(route);
  const blue = overlays.mats.route.color.getHex();
  assert.equal(ov.offRoute(route, { x: 10, y: 1 }), 0);
  assert.equal(ov.offRoute(route, { x: 10, y: 40 }), 1);
  assert.equal(ov.offRoute(null, { x: 0, y: 0 }), 0);
  overlays.tick(1, null, { x: 10, y: 40 }, false);
  assert.notEqual(overlays.mats.route.color.getHex(), blue);
  overlays.tick(1, null, { x: 10, y: 0 }, false);
  assert.equal(overlays.mats.route.color.getHex(), blue);
  // with motion, it eases there over a few frames
  overlays.tick(1, null, { x: 10, y: 40 }, true);
  assert.ok(overlays.offRoute > 0 && overlays.offRoute < 1);
});

test("perception: corner posts on each outline, and the footprint's edge orange where something blocks the view", () => {
  const { rimColours, postHeight, POST_VEHICLE_M, POST_OTHER_M } = perception;
  assert.equal(postHeight({ halfLength: 2.3, halfWidth: 0.9 }), POST_VEHICLE_M);
  assert.equal(postHeight({ halfLength: 0.3, halfWidth: 0.3 }), POST_OTHER_M);
  const attribute = new THREE.BufferAttribute(new Float32Array(3 * 5), 3);
  rimColours(attribute, Uint8Array.from([0, 1, 0, 1]));
  assert.notEqual(attribute.getX(1), attribute.getX(2));
  assert.equal(attribute.getX(2), attribute.getX(4));
});
