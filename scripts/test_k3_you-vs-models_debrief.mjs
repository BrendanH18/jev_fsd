// The challenge debrief's third-thousand additions (you-vs-models): each failure explained with its
// first recorded moment and what to try, how far the drive got, what a clean arrival leaves to tidy
// up, where the attempt stands, why a drive does not count, and the debrief as text. The verdict and
// the lines the browser suite reads stay as they were. Pure functions and a minimal DOM; no browser.
// node --experimental-default-type=module scripts/test_k3_you-vs-models_debrief.mjs
import { test } from "node:test";
import assert from "./safe_assert.mjs";
import { copied } from "./k3_you-vs-models_dom.mjs";

const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { challengeConfig } = await import("../static/js/lab/challenge-config.js");
const { failureRemark } = await import("../static/js/lab/examiner.js");
const { FEATURE_METRICS } = await import("../static/js/sim/features/index.js");
const {
  attemptContext,
  changedSettings,
  cleanCaveatText,
  debriefModel,
  debriefText,
  failureAdvice,
  failureExplanation,
  failureMoments,
  ineligibleReasons,
  ineligibleText,
  momentText,
  routeShare,
  routeShareText,
} = await import("../static/js/lab/debrief.js");
const { debriefSection } = await import("../static/js/ui/debrief.js");
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { roadTestNote } = await import("../static/js/ui/road-test.js");

const challenge = CHALLENGES.find((c) => !c.park);
const STARTED = "2026-12-01T10:00:00Z";
const report = (extra = {}, c = challenge) => ({
  driver: "manual",
  branched: false,
  modified: false,
  status: "arrived",
  started_at: STARTED,
  off_road_s: 0,
  collisions: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  resets: 0,
  score: 82,
  progress: 1,
  incidents: [],
  config: challengeConfig(c),
  ...extra,
});
const ranRed = report({
  red_lights: 1,
  incidents: [
    { type: "hard_brake", at_s: 12, at_m: 80, message: "braked" },
    { type: "red_lights_run", at_s: 75, at_m: 412.4, message: "ran a red light" },
    { type: "red_lights_run", at_s: 90, at_m: 500, message: "again" },
  ],
});

test("Each core failure is explained in a sentence, with advice for the next attempt", () => {
  assert.equal(failureExplanation("red light"), "The car entered a junction while its signal was red.");
  assert.equal(failureExplanation("stop sign"), "The car passed a stop line without coming to a complete stop.");
  for (const reason of ["timeout", "stuck", "collision", "red light", "stop sign", "failed to yield", "off road"]) {
    assert.match(failureExplanation(reason), /^The .*\.$/, reason);
    assert.match(failureAdvice(reason), /\.$/, reason);
  }
  assert.equal(failureAdvice("simulation error"), null);
  assert.equal(failureAdvice("constructor"), null);
});

test("A registered feature's failure takes the examiner's remark, and an unknown one its own words", () => {
  const worded = FEATURE_METRICS.filter((m) => m.examinerRemark !== undefined);
  assert.ok(worded.length > 0);
  for (const { failure } of worded) {
    const remark = failureRemark(failure);
    assert.equal(failureExplanation(failure).startsWith(remark), true, failure);
    assert.match(failureExplanation(failure), /[.!?]$/);
  }
  assert.equal(failureExplanation("something new"), "Something new.");
});

test("A failure names the first recorded event that marks it", () => {
  const [moment] = failureMoments(ranRed, ["red light"]);
  assert.equal(moment.incident.at_s, 75);
  assert.equal(momentText(moment.incident), "First at 1:15, 412 m in");
  assert.equal(failureMoments(report({ red_lights: 1 }), ["red light"])[0].incident, null);
  assert.equal(failureMoments(ranRed, ["timeout"])[0].incident, null);
  assert.equal(momentText(null), null);
});

test("A drive that did not arrive says how far along the route it ended", () => {
  assert.equal(routeShare(report({ status: "timeout", progress: 0.624 })), 62);
  assert.equal(
    routeShareText(report({ status: "timeout", progress: 0.624 })),
    "The drive ended 62% of the way along the route.",
  );
  assert.equal(routeShare(report()), null);
  assert.equal(routeShare(report({ status: "timeout", progress: undefined })), null);
});

test("A clean arrival lists what is left to tidy up", () => {
  assert.equal(
    cleanCaveatText(report({ hard_brakes: 2, speeding_s: 3.26, close_following_s: 1, min_gap_m: 0.4 })),
    "Clean, with room to tidy up: 2 harsh brakes, 3.3 s over the speed limit, a closest gap of 0.4 m.",
  );
  assert.equal(cleanCaveatText(report({ hard_brakes: 0 })), null);
  // (only on a clean arrival)
  assert.equal(
    debriefModel(challenge, report({ hard_brakes: 2 })).caveats,
    "Clean, with room to tidy up: 2 harsh brakes.",
  );
  assert.equal(debriefModel(challenge, { ...ranRed, hard_brakes: 2 }).caveats, null);
});

test("The attempt is placed in the saved record of its challenge", () => {
  const record = { version: 1, attempts: 4, completed: false, best_score: null, last_at: STARTED };
  const attempted = report({ red_lights: 1, practice: { outcome: "attempted", saved: true } });
  assert.equal(attemptContext(record, attempted), "Attempt 4 of this challenge · not yet completed cleanly.");
  const done = { ...record, completed: true, best_score: 82 };
  assert.equal(
    attemptContext(done, report({ practice: { outcome: "completed" } })),
    "Attempt 4 of this challenge · your best clean score so far.",
  );
  assert.equal(
    attemptContext({ ...done, best_score: 91 }, report({ practice: { outcome: "completed" } })),
    "Attempt 4 of this challenge · your best clean score is 91.",
  );
  assert.equal(
    attemptContext(done, { ...attempted, started_at: "2026-11-01T10:00:00Z" }),
    "4 recorded attempts · you have completed it cleanly before.",
  );
  assert.equal(attemptContext(null, attempted), null);
  assert.equal(attemptContext(record, report()), null);
});

test("A drive that does not count as practice says why, naming the changed settings", () => {
  assert.deepEqual(ineligibleReasons(challenge, report()), []);
  assert.equal(ineligibleText(challenge, report()), null);
  assert.equal(ineligibleText(challenge, report({ driver: "rules" })), "Not counted as your practice: rules drove it.");
  const other = challenge.weather === "rain" ? "dry" : "rain";
  const changed = report({ modified: true, config: { ...challengeConfig(challenge), weather: other, traffic: 1 } });
  assert.deepEqual(changedSettings(challenge, changed), ["weather", "traffic"]);
  assert.equal(
    ineligibleText(challenge, changed),
    "Not counted as your practice: the setup differs from the authored one (weather, traffic).",
  );
  assert.deepEqual(ineligibleReasons(challenge, report({ driver: "mixed", branched: true, resets: 1 })), [
    "you and an AI driver shared it",
    "it continues from a replay takeover",
    "the car was returned to its lane",
  ]);
  assert.deepEqual(ineligibleReasons(challenge, report({ status: "aborted" })), ["the drive did not finish (aborted)"]);
});

test("The road test note names why this drive was not recorded", () => {
  const road = ROAD_TESTS[0];
  const note = roadTestNote(road, report({ driver: "rules", practice: { outcome: null } }, road));
  assert.match(note, /not recorded as your road test attempts\. This one: rules drove it\./);
});

test("The debrief keeps its verdict lines and adds the explained failures with a rewind row", () => {
  const rows = [];
  const node = debriefSection(challenge, ranRed, {
    incidentRow: (incident) => {
      rows.push(incident.at_s);
      return document.createElement("li");
    },
  });
  assert.equal(node.attributes["data-result"], "failed");
  assert.equal(node.one("challenge-verdict").textContent, "Not completed cleanly");
  // (the lines the browser suite reads are unchanged)
  assert.deepEqual(
    node.one("challenge-failures").children.map((li) => li.textContent),
    ["red light"],
  );
  const fix = node.one("debrief-fix");
  assert.equal(fix.attributes["data-reason"], "red light");
  assert.equal(fix.one("debrief-explanation").textContent, failureExplanation("red light"));
  assert.equal(fix.one("debrief-moment").textContent, " First at 1:15, 412 m in.");
  assert.equal(fix.one("debrief-advice").textContent, ` Next time: ${failureAdvice("red light")}`);
  assert.deepEqual(rows, [75]);
  assert.equal(node.one("challenge-lesson").textContent, challenge.lesson);
});

test("A clean debrief has no fixes; a short drive shows its share and an AI drive why it does not count", () => {
  const clean = debriefSection(challenge, report({ hard_brakes: 1 }));
  assert.equal(clean.attributes["data-result"], "clean");
  assert.equal(clean.one("challenge-verdict").textContent, "Clean arrival");
  assert.equal(clean.one("debrief-fixes"), null);
  assert.equal(clean.one("debrief-caveats").textContent, "Clean, with room to tidy up: 1 harsh brake.");
  const short = debriefSection(challenge, report({ status: "timeout", progress: 0.4, driver: "rules" }));
  assert.equal(short.one("debrief-route-share").textContent, "The drive ended 40% of the way along the route.");
  assert.match(short.one("debrief-ineligible").textContent, /rules drove it; the drive did not finish \(timeout\)/);
  const old = debriefSection(challenge, { status: "arrived", config: {} });
  assert.equal(old.attributes["data-result"], "unavailable");
  assert.equal(old.one("challenge-verdict").textContent, "Completion unavailable");
});

test("Copy debrief puts the verdict, the explained failures and the lesson on the clipboard", async () => {
  const model = debriefModel(challenge, ranRed);
  const text = debriefText(challenge, model);
  assert.deepEqual(text.split("\n"), [
    `${challenge.title}: Not completed cleanly`,
    `- ${failureExplanation("red light")} First at 1:15, 412 m in. Next time: ${failureAdvice("red light")}`,
    `The lesson: ${challenge.lesson}`,
  ]);
  const node = debriefSection(challenge, ranRed);
  await node.button("Copy debrief").listeners.click();
  assert.equal(copied.at(-1), text);
  assert.equal(node.one("debrief-copy-status").textContent, "Debrief copied.");
});
