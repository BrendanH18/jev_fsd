// Voice guidance, the turn chime, photo mode's file choices and the loading notes (ui/voice.js,
// ui/drive-audio.js, ui/photo-mode.js, ui/loading.js), without a browser.
// node --experimental-default-type=module scripts/test_k3_hud-input-a11y_media.mjs
import { TURN_CHIME, voiceDuck } from "../static/js/ui/drive-audio.js";
import { LOADING_STEPS, slowNote, startupHint } from "../static/js/ui/loading.js";
import {
  CAPTION_MAX,
  PHOTO_FORMATS,
  PHOTO_FRAMES,
  STAMP_CORNERS,
  fileSize,
  frameWidth,
  outputSize,
  photoFilename,
  photoFormat,
  stampAnchor,
  stampText,
} from "../static/js/ui/photo-mode.js";
import { CALL_FAR_M, CALL_NEAR_M, VOICE_RATES, Voice, VoiceCues, sortVoices, turnCall } from "../static/js/ui/voice.js";
import assert from "./safe_assert.mjs";

let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`ok - ${name}`);
};

// A speech stand-in: records what is spoken and lets the test start and end a line.
const speech = () => {
  const spoken = [];
  const synth = {
    pending: false,
    cancelled: 0,
    speak: (line) => spoken.push(line),
    cancel: () => synth.cancelled++,
    getVoices: () => [
      { name: "Zoe", lang: "en-CA" },
      { name: "Amélie", lang: "fr-CA" },
      { name: "Alex", lang: "en-US" },
    ],
  };
  class Utterance {
    constructor(text) {
      this.text = text;
    }
  }
  return { synth, Utterance, spoken };
};

test("a turn is called with its distance ahead of time and by itself when near", () => {
  const nav = { next_turn: "left", turn_in_m: 200, turn_street: "Yew Street", remaining_m: 900 };
  assert.equal(turnCall(nav, "far"), "In 200 metres, turn left onto Yew Street");
  assert.equal(turnCall(nav, "near"), "Turn left onto Yew Street");
  assert.equal(turnCall(nav, "far", "mph"), "In 0.1 miles, turn left onto Yew Street");
  assert.equal(turnCall({ ...nav, turn_in_m: 60 }, "far", "mph"), "In 200 feet, turn left onto Yew Street");
  assert.equal(turnCall({ ...nav, turn_in_m: 1500 }, "far"), "In 1.5 kilometres, turn left onto Yew Street");
  assert.equal(
    turnCall({ next_turn: "roundabout", exit: 3, turn_in_m: 120 }, "far"),
    "In 120 metres, at the roundabout, take the 3rd exit",
  );
  assert.equal(turnCall({ next_turn: "none" }, "far"), "");
  assert.equal(turnCall(null, "far"), "");
});

test("voice guidance says each turn twice, the destination once and the arrival once", () => {
  const cues = new VoiceCues();
  const said = [];
  const at = (remaining, turnIn, speed = 10) =>
    said.push(
      ...cues.frame(
        turnIn === null
          ? { next_turn: "none", remaining_m: remaining }
          : { next_turn: "right", turn_in_m: turnIn, remaining_m: remaining, turn_street: "W 4th Avenue" },
        { speed },
      ),
    );
  at(1000, 600);
  assert.equal(said.length, 0); // (too far to call yet)
  for (let d = 260; d >= 40; d -= 10) at(400 + d, d);
  assert.deepEqual(said, ["In 250 metres, turn right onto W 4th Avenue"]);
  for (let d = 35; d >= 0; d -= 5) at(400 + d, d);
  assert.deepEqual(said.slice(1), ["Turn right onto W 4th Avenue"]);
  // (past the turn: nothing until the destination is close, then once)
  for (let r = 390; r >= 130; r -= 20) at(r, null);
  assert.equal(said.length, 2);
  for (let r = 120; r >= 10; r -= 10) at(r, null);
  assert.deepEqual(said.slice(2), ["Your destination is ahead."]);
  said.push(...cues.frame({ arrived: true }), ...cues.frame({ arrived: true }));
  assert.deepEqual(said.slice(3), ["You have arrived."]);
  assert.deepEqual(cues.frame(null), []);
});

test("at speed a turn is called from further away, and a new turn is called afresh", () => {
  const cues = new VoiceCues();
  const turn = (dir, turnIn, remaining) => ({ next_turn: dir, turn_in_m: turnIn, remaining_m: remaining });
  // (30 m/s: eight seconds is 240 m, under the 250 m floor; 40 m/s: 320 m)
  assert.equal(cues.frame(turn("left", 300, 2000), { speed: 30 }).length, 0);
  assert.equal(cues.frame(turn("left", 300, 2000), { speed: 40 }).length, 1);
  assert.equal(cues.frame(turn("left", 290, 1990), { speed: 40 }).length, 0);
  // (a second turn straight after the first)
  assert.deepEqual(cues.frame(turn("right", 100, 1500), { speed: 10 }), ["In 100 metres, turn right"]);
  cues.reset();
  assert.equal(cues.frame(turn("right", 100, 1500), { speed: 10 }).length, 1);
  assert.equal(CALL_FAR_M > CALL_NEAR_M, true);
});

test("the voice speaks at the chosen rate, voice and volume, and only when switched on", () => {
  const { synth, Utterance, spoken } = speech();
  const voice = new Voice({ synth, Utterance });
  assert.equal(voice.available, true);
  assert.equal(voice.say("Turn left"), false); // (off until asked for)
  assert.equal(voice.setEnabled(true), true);
  assert.equal(voice.setRate("slow"), VOICE_RATES.slow);
  assert.equal(voice.setRate("warp"), VOICE_RATES.normal);
  voice.setRate("fast");
  voice.voiceName = "Zoe";
  voice.volume = 0.5;
  assert.equal(voice.say("  Turn left  "), true);
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, "Turn left");
  assert.equal(spoken[0].rate, 1.25);
  assert.equal(spoken[0].volume, 0.5);
  assert.equal(spoken[0].voice.name, "Zoe");
  assert.equal(voice.say("   "), false);
  // (a line still waiting gives way to the new one, so guidance never falls behind)
  synth.pending = true;
  voice.say("Turn right");
  assert.equal(synth.cancelled, 1);
  // (a browser without speech: unavailable, and switching on does nothing)
  const none = new Voice({ synth: null, Utterance: null });
  assert.equal(none.available, false);
  assert.equal(none.setEnabled(true), false);
  assert.equal(none.say("Turn left"), false);
  assert.equal(none.voices().length, 0);
});

test("voices for the page's language are offered first, by name", () => {
  const { synth } = speech();
  assert.deepEqual(
    sortVoices(synth.getVoices(), "en").map((v) => v.name),
    ["Alex", "Zoe", "Amélie"],
  );
  assert.deepEqual(
    sortVoices(synth.getVoices(), "fr-CA").map((v) => v.name),
    ["Amélie", "Alex", "Zoe"],
  );
  assert.deepEqual(sortVoices(null), []);
});

test("the ambience drops to 40% while the voice speaks and comes back after", () => {
  assert.equal(voiceDuck(true), 0.4);
  assert.equal(voiceDuck(false), 1);
  const { synth, Utterance, spoken } = speech();
  const voice = new Voice({ synth, Utterance });
  const marks = [];
  voice.onSpeaking = (on) => marks.push(on);
  voice.setEnabled(true);
  voice.say("Turn left");
  spoken[0].onstart();
  spoken[0].onstart();
  spoken[0].onend();
  assert.deepEqual(marks, [true, false]);
  voice.say("Turn right");
  spoken[1].onstart();
  voice.setEnabled(false); // (switching off stops the line and lifts the duck)
  assert.deepEqual(marks, [true, false, true, false]);
});

test("the turn chime is two falling notes shorter than half a second", () => {
  assert.equal(TURN_CHIME.length, 2);
  assert.equal(TURN_CHIME[0][0] > TURN_CHIME[1][0], true);
  const end = Math.max(...TURN_CHIME.map(([, seconds, delay]) => seconds + delay));
  assert.equal(end > 0.2 && end < 0.5, true);
});

test("a photo saves as PNG, JPEG or WebP with the matching file name", () => {
  assert.deepEqual(Object.keys(PHOTO_FORMATS), ["png", "jpeg", "webp"]);
  assert.equal(photoFormat("jpeg").type, "image/jpeg");
  assert.equal(photoFormat("webp").quality, 0.9);
  assert.equal(photoFormat("png").quality, undefined);
  assert.equal(photoFormat("bmp").type, "image/png");
  const date = new Date(2026, 11, 3, 15, 30, 7);
  assert.equal(photoFilename("Kitsilano", date), "jev-kitsilano-2026-12-03-153007.png");
  assert.equal(photoFilename("Kitsilano", date, "jpeg"), "jev-kitsilano-2026-12-03-153007.jpeg");
  assert.equal(photoFilename("Kitsilano", date, "../x"), "jev-kitsilano-2026-12-03-153007.png");
  assert.equal(fileSize(1_234_567), "1.2 MB");
  assert.equal(fileSize(840_000), "840 KB");
  assert.equal(fileSize(12), "1 KB");
  assert.equal(fileSize(NaN), "");
});

test("a border adds 3.5% of the shorter side all round, and none adds nothing", () => {
  assert.deepEqual(Object.keys(PHOTO_FRAMES), ["none", "white", "black"]);
  assert.equal(frameWidth(1920, 1080, "none"), 0);
  assert.equal(frameWidth(1920, 1080, "white"), 38);
  assert.equal(frameWidth(1080, 1920, "black"), 38);
  assert.equal(frameWidth(20, 20, "white"), 2);
  assert.equal(frameWidth(1920, 1080, "gold"), 0);
});

test("the stamp carries the driver's caption and the time in the chosen clock", () => {
  assert.equal(stampText("Kitsilano", 15.5), "Kitsilano · 15:30");
  assert.equal(stampText("Kitsilano", 15.5, "", "12"), "Kitsilano · 3:30 pm");
  assert.equal(stampText("Kitsilano", 15.5, "  First   snow "), "First snow · Kitsilano · 15:30");
  assert.equal(stampText("", NaN, "Only words"), "Only words");
  assert.equal(stampText("Kitsilano", 15.5, "x".repeat(200)).split(" · ")[0].length, CAPTION_MAX);
});

test("the stamp sits in the chosen corner", () => {
  assert.deepEqual(Object.keys(STAMP_CORNERS), ["bottom-left", "bottom-right", "top-left", "top-right"]);
  assert.deepEqual(stampAnchor(1000, 500, 20), { x: 20, y: 484, align: "left", baseline: "bottom" });
  assert.deepEqual(stampAnchor(1000, 500, 20, "bottom-right"), { x: 980, y: 484, align: "right", baseline: "bottom" });
  assert.deepEqual(stampAnchor(1000, 500, 20, "top-left"), { x: 20, y: 16, align: "left", baseline: "top" });
  // (inside a border the stamp moves in by the border's width)
  assert.deepEqual(stampAnchor(1000, 500, 20, "top-right", 30), { x: 950, y: 46, align: "right", baseline: "top" });
  assert.deepEqual(stampAnchor(1000, 500, 20, "middle"), stampAnchor(1000, 500, 20, "bottom-left"));
});

test("the size note gives the pixels a photo will be saved at", () => {
  assert.deepEqual(outputSize(1920, 1080), { width: 1920, height: 1080, megapixels: 2.1 });
  assert.deepEqual(outputSize(1920, 1080, { scale: 2 }), { width: 3840, height: 2160, megapixels: 8.3 });
  const square = outputSize(1920, 1080, { guide: "square", crop: true });
  assert.equal(square.width, square.height);
  assert.equal(outputSize(1920, 1080, { guide: "square" }).width, 1920); // (a guide that does not crop)
  const framed = outputSize(1920, 1080, { frame: "white" });
  assert.equal(framed.width, 1920 + 76);
  assert.equal(framed.height, 1080 + 76);
});

test("an offline device is told to reconnect, unless the server is on the same machine", () => {
  const error = new Error("Failed to fetch");
  const here = { href: "http://localhost:8322/?map=kitsilano" };
  const demo = { href: "https://example.github.io/OpenStreetDrive/?map=kitsilano" };
  assert.equal(startupHint(error, demo, false).text, "This device is offline. Reconnect to the network, then retry.");
  // (a local server needs no network: the hint stays about the server)
  for (const href of [here.href, "http://127.0.0.1:8322/", "http://[::1]:8322/"])
    assert.equal(startupHint(error, { href }, false).text.startsWith("The page cannot reach the simulator"), true);
  assert.equal(startupHint(error, here, true).text.startsWith("The page cannot reach the simulator server"), true);
  assert.equal(startupHint(error, here, undefined).text.startsWith("The page cannot reach"), true);
  // (a graphics failure keeps its own advice, online or not)
  assert.equal(startupHint(new Error("No 3D graphics (WebGL)"), demo, false).label, "Try Low graphics");
  assert.equal(startupHint(new Error("something else"), here, true), null);
});

test("the slow-start note says how long startup has run", () => {
  const plain = slowNote(2);
  assert.equal(plain.includes(`(step 2 of ${LOADING_STEPS.length})`), true);
  assert.equal(plain.includes(" after "), false);
  assert.equal(slowNote(2, 31.4), plain.replace(").", ") after 31 s."));
  assert.equal(slowNote(2, 0.4), plain);
  assert.equal(slowNote(0, 20).startsWith("Still working after 20 s."), true);
});

console.log(`${passed} checks passed`);
process.exit(0);
