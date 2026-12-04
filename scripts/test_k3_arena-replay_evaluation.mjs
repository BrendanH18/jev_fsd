// lab/evaluation.js, third-thousand batch: an unknown driver is refused instead of silently driven
// by the default, a missing map or challenge is named, an AbortSignal stops a drive, and progress
// is reported without changing the result. One short challenge is driven with Rules.
// node --experimental-default-type=module scripts/test_k3_arena-replay_evaluation.mjs
import assert from "./safe_assert.mjs";
import { load } from "./drive_lab_maps.mjs";
import { canonicalJson, comparableResult, hashText } from "../static/js/brain/recording.js";
import { challengeById } from "../static/js/lab/challenges.js";
import { evaluateChallenge } from "../static/js/lab/evaluation.js";

let checks = 0;
async function test(label, fn) {
  await fn();
  checks++;
  console.log(`✓ ${label}`);
}
const challenge = challengeById("four-way-stop");
const map = load(challenge.map);
const sha = (result) => hashText(canonicalJson(comparableResult(result)));

await test("an unknown driver is refused by name before the drive starts", async () => {
  await assert.rejects(
    () => evaluateChallenge(map, challenge, { brain: "nobody" }),
    /Unknown driver "nobody": this drive can use .*rules/,
  );
});

await test("a missing map or challenge is named instead of failing inside the simulation", async () => {
  await assert.rejects(
    () => evaluateChallenge(null, challenge, { brain: "rules" }),
    /needs the challenge's loaded map/,
  );
  await assert.rejects(() => evaluateChallenge({}, challenge, { brain: "rules" }), /needs the challenge's loaded map/);
  await assert.rejects(() => evaluateChallenge(map, null, { brain: "rules" }), /needs a challenge definition/);
  await assert.rejects(() => evaluateChallenge(map, { id: "x" }, { brain: "rules" }), /needs a challenge definition/);
});

const plain = await evaluateChallenge(map, challenge, { brain: "rules" });

await test("progress reports the drive's time against its limit and leaves the result as it was", async () => {
  const heard = [];
  const watched = await evaluateChallenge(map, challenge, {
    brain: "rules",
    signal: new AbortController().signal,
    onProgress: (progress) => heard.push(progress),
  });
  assert.equal(plain.pass, true);
  assert.equal(sha(watched), sha(plain));
  assert.equal(heard.length > 5, true);
  assert.equal(
    heard.every(
      (p, i) => p.limit_s === heard[0].limit_s && p.time_s <= p.limit_s && (!i || p.time_s > heard[i - 1].time_s),
    ),
    true,
  );
  assert.equal(heard.at(-1).time_s <= plain.time_s + 0.6, true);
});

await test("an aborted signal stops the drive, which is then stopped and not passed", async () => {
  const controller = new AbortController();
  const stopped = await evaluateChallenge(map, challenge, {
    brain: "rules",
    signal: controller.signal,
    onProgress: ({ time_s }) => {
      if (time_s >= 3) controller.abort();
    },
  });
  assert.deepEqual([stopped.stopped, stopped.pass, stopped.arrived], [true, false, false]);
  assert.equal(stopped.time_s >= 3 && stopped.time_s < plain.time_s, true);
  const before = new AbortController();
  before.abort();
  const never = await evaluateChallenge(map, challenge, { brain: "rules", signal: before.signal });
  assert.equal(never.stopped, true);
  assert.equal(never.time_s < 1, true);
  // (shouldStop still works beside a signal that never fires)
  const both = await evaluateChallenge(map, challenge, {
    brain: "rules",
    signal: new AbortController().signal,
    shouldStop: () => true,
  });
  assert.equal(both.stopped, true);
});

console.log(`${checks} checks passed`);
process.exit(0);
