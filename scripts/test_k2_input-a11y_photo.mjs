// Photo-mode tools (static/js/ui/photo-mode.js) and display choices (a11y-settings.js): crop boxes
// for the square, 4:5 and 2.39:1 guides, the 2× save size and its limit, the stamp, the timers, time
// jumps and keys, and the body classes and scale each accessibility choice sets.
//   node --experimental-default-type=module scripts/test_k2_input-a11y_photo.mjs
import assert from "node:assert/strict";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
document.querySelector = () => null;

const { CROPS, GALLERY_SIZE, GUIDES, MAX_SAVE_PX, PHOTO_KEYS, TIMERS, TIME_JUMPS, cropRect, saveScale, stampText } =
  await import("../static/js/ui/photo-mode.js");
const { TIME_PRESETS } = await import("../static/js/sim/world-clock.js");
const { SHORTCUT_KEYS } = await import("../static/js/ui/input.js");
const { MOTION_CHOICES, STEER_RAMPS, TEXT_SIZES, displayState } = await import("../static/js/ui/a11y-settings.js");

// Crops: the largest centred box of the guide's ratio; other guides keep the frame.
assert.deepEqual(cropRect(1920, 1080, "square"), { x: 420, y: 0, width: 1080, height: 1080 });
assert.deepEqual(cropRect(1920, 1080, "portrait"), { x: 528, y: 0, width: 864, height: 1080 });
assert.deepEqual(cropRect(1920, 1080, "cinema"), { x: 0, y: 138, width: 1920, height: 803 });
assert.deepEqual(
  cropRect(1080, 1920, "cinema"),
  { x: 0, y: 734, width: 1080, height: 452 },
  "a tall frame keeps its width",
);
assert.deepEqual(cropRect(800, 600, "thirds"), { x: 0, y: 0, width: 800, height: 600 });
assert.deepEqual(cropRect(0, 0, "square"), { x: 0, y: 0, width: 1, height: 1 });
for (const guide of Object.keys(CROPS)) assert.ok(Object.hasOwn(GUIDES, guide), `${guide} is a guide`);
assert.equal(GUIDES.cinema, "2.39:1 crop");
// The 2× size, unless the buffer would pass the GPU limit.
assert.equal(saveScale(2, 1920, 1080), 2);
assert.equal(saveScale(2, MAX_SAVE_PX / 2 + 1, 1080), 1);
assert.equal(saveScale(1, 1920, 1080), 1);
assert.equal(saveScale(3, 1920, 1080), 1, "only the offered sizes");
// The stamp, timers, jumps and keys.
assert.equal(stampText("Kitsilano, Vancouver", 19.5), "Kitsilano, Vancouver · 19:30");
assert.equal(stampText("", 7), "07:00");
assert.equal(stampText("Grid", NaN), "Grid");
assert.deepEqual([...TIMERS], [0, 3, 10]);
for (const [name] of TIME_JUMPS) assert.ok(Number.isFinite(TIME_PRESETS[name]), `${name} is a time preset`);
assert.equal(GALLERY_SIZE, 6);
for (const key of ["[", "]", ",", "."]) assert.ok(!SHORTCUT_KEYS.includes(key), `${key} is free outside photo mode`);
assert.ok(PHOTO_KEYS.includes("r") && PHOTO_KEYS.includes(" "), "R and Space are photo-mode keys there");

// Display choices: classes and the text scale.
const plain = displayState({});
assert.deepEqual(
  Object.entries(plain.classes).filter(([, on]) => on),
  [],
);
assert.equal(plain.scale, 1);
const big = displayState({ textSize: 130, contrast: true, palette: "cvd", spacing: true });
assert.equal(big.scale, 1.3);
for (const name of ["ui-scaled", "high-contrast", "cvd-palette", "text-spacing"])
  assert.equal(big.classes[name], true, name);
assert.equal(displayState({ textSize: 999 }).scale, 1, "only the offered sizes");
assert.deepEqual([...TEXT_SIZES], [100, 115, 130, 150]);
// Motion: the system's preference unless the driver chose.
assert.equal(displayState({ motion: "system" }, true).classes["reduce-motion"], true);
assert.equal(displayState({ motion: "system" }, false).classes["reduce-motion"], false);
assert.equal(displayState({ motion: "reduce" }, false).classes["reduce-motion"], true);
assert.equal(displayState({ motion: "full" }, true).classes["reduce-motion"], false);
assert.equal(displayState({ motion: "full" }, true).classes["full-motion"], true);
assert.deepEqual([...MOTION_CHOICES], ["system", "reduce", "full"]);
assert.deepEqual(STEER_RAMPS, { off: 0, short: 0.25, long: 0.5 });

console.log("Photo crops, save size, stamp, timers, jumps and keys, and the display choices passed.");
process.exit(0);
