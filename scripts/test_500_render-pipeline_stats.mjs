// The `?stats=1` readout: whole-frame draw calls and triangles, frame rate, and the renderer's own
// counter behaviour restored when it goes.
import assert from "node:assert/strict";

const appended = [];
globalThis.document = {
  body: { append: (el) => appended.push(el) },
  createElement: () => ({
    style: {},
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    remove() {
      appended.splice(appended.indexOf(this), 1);
    },
  }),
};
const { FrameStats } = await import("../static/js/render/frame-stats.js");

const info = {
  autoReset: true,
  render: { calls: 0, triangles: 0 },
  reset() {
    this.render.calls = 0;
    this.render.triangles = 0;
  },
};
const stats = new FrameStats({ info }, { every: 500 });
assert.equal(appended.length, 1);
assert.equal(appended[0].attributes["aria-hidden"], "true", "the readout stays out of the accessibility tree");
assert.equal(appended[0].style.pointerEvents, "none");
assert.equal(info.autoReset, false, "counters add up across the frame's render calls");
const frame = (now, passes) => {
  stats.begin();
  for (const [calls, triangles] of passes) {
    info.render.calls += calls;
    info.render.triangles += triangles;
  }
  return stats.end(now);
};
assert.equal(frame(0, [[100, 1e6]]), null, "the first frame starts the clock");
for (let i = 1; i < 30; i++)
  frame(i * 16.7, [
    [200, 1.5e6],
    [80, 5e5],
    [3, 2],
  ]);
const text = frame(30 * 16.7, [
  [200, 1.5e6],
  [80, 5e5],
  [3, 2],
]);
assert.match(
  text,
  /^60 fps {2}16\.7 ms\n283 draws {2}2\.00 M tris\np95 16\.7 ms {2}worst 16\.7 ms {2}0 hitches\nrender CPU \d+\.\d ms\n1% low 60 fps {2}jitter 0\.0 ms$/,
);
assert.equal(stats.calls, 283, "shadow, mirror, main and post passes all count");
assert.equal(frame(31 * 16.7, [[1, 1]]), null, "the readout refreshes twice a second");
stats.dispose();
assert.equal(info.autoReset, true);
assert.equal(appended.length, 0);
console.log("Frame stats checks passed.");
