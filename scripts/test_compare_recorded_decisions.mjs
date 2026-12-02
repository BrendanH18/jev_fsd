import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decisionProfile } from "../static/js/lab/decision-answers.js";
import { comparisonCandidates } from "../static/js/ui/recorded-decisions.js";
import { decisionComparisons } from "./compare_recorded_decisions.mjs";
import assert from "./safe_assert.mjs";

const asset = JSON.parse(readFileSync(new URL("../static/data/recorded-decisions.json", import.meta.url), "utf8"));
const catalog = decisionComparisons(asset);
const published = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));
const measures = ["candidate", "motion", "headlights", "route", "answer-coverage", "requests"];
let matchedPairs = 0,
  comparisonRows = 0;
for (const publication of asset.publications) {
  for (const drive of publication.drives) {
    const others = comparisonCandidates(asset.publications, published, publication, drive);
    assert.equal(others.length, 3);
    for (const other of others) {
      if (publication.id >= other.publication.id) continue;
      matchedPairs++;
      for (const measure of measures) comparisonRows += decisionProfile(drive, other.drive, measure).rows.length;
    }
  }
}
assert.equal(matchedPairs, 372);
const [base, sameDriver] = asset.publications;
const flaggerDrive = base.drives.find((entry) => entry.id === "flagger");
const secondRun = published.rows.find((entry) => entry.recording === sameDriver.recording);
const secondDrive = secondRun.drives.find((entry) => entry.id === "flagger");
for (const field of ["map_sha", "pack", "version"]) {
  const original = secondDrive[field];
  secondDrive[field] = null;
  assert.equal(comparisonCandidates([base, sameDriver], published, base, flaggerDrive).length, 0);
  secondDrive[field] = "different";
  assert.equal(comparisonCandidates([base, sameDriver], published, base, flaggerDrive).length, 0);
  secondDrive[field] = original;
}
console.log(`Verified ${matchedPairs} same-setup publication pairs and ${comparisonRows} comparison rows.`);
const list = catalog.list();
assert.equal(list.format, "jev-recorded-decision-comparisons/1");
assert.equal(list.total, 1240);
assert.equal(list.views.length, list.total);
assert.equal(new Set(list.views).size, list.total);
assert.equal(new Set(list.views.map((id) => id.split("/")[1])).size, 62);

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} ≈ ${expected}`);
const assetById = new Map(asset.publications.map((publication) => [publication.id, publication]));
for (const id of list.views) {
  const view = catalog.view(id);
  assert.equal(view.id, id);
  assert.equal(view.format, list.format);
  for (const side of ["left", "right"]) {
    const publication = assetById.get(view.sources[side].id);
    const drive = publication.drives.find((entry) => entry.id === view.drive);
    assert.equal(view.map, drive.map);
    for (const field of ["recording", "report", "source_commit", "engine", "track", "model"]) {
      assert.equal(view.sources[side][field], publication[field]);
    }
    const { denominator_count: count } = view[side];
    assert.ok(Number.isSafeInteger(count) && count > 0, id);
    if (view.profile === "answer-coverage") {
      assert.equal(count, drive.responses);
      assert.equal(view.rows.length, 4);
      for (const row of view.rows) {
        const choices = drive.choices[row.value];
        const answers = Object.values(choices).reduce((sum, value) => sum + value, 0);
        assert.deepEqual(row.recognized_choices[side], choices);
        assert.equal(row[side].count, answers);
        close(row[side].share_pct, (100 * answers) / drive.responses);
      }
    } else if (view.profile === "candidate-diversity") {
      assert.equal(view[side].choices_observed, Object.keys(drive.choices.candidate).length);
      assert.ok(view[side].effective_choices > 0, id);
      assert.ok(view.mix_distance_pct >= 0 && view.mix_distance_pct <= 100, id);
    } else {
      assert.equal(
        view.rows.reduce((sum, row) => sum + row[side].count, 0),
        count,
        id,
      );
      close(
        view.rows.reduce((sum, row) => sum + row[side].share_pct, 0),
        100,
      );
    }
  }
}

const flagger = catalog.view("models-open/flagger/candidate");
assert.deepEqual(flagger.differing_publication_conditions, []);
assert.equal(flagger.left.denominator_count, 213);
assert.equal(flagger.right.denominator_count, 691);
const stop = flagger.rows.find((row) => row.value === "keep_lane_stop");
assert.equal(stop.left.count, 73);
assert.equal(stop.right.count, 656);
assert.equal(stop.delta_count, 583);
close(stop.delta_percentage_points, 100 * (656 / 691 - 73 / 213));
assert.deepEqual(flagger.rows.find((row) => row.value === "keep_lane_faster").right, { count: 0, share_pct: 0 });

const requests = catalog.view("jev-tracks/road-test-kitsilano/requests");
assert.deepEqual(requests.differing_publication_conditions, ["date", "source_commit"]);
assert.equal(requests.left.denominator_count, 786);
assert.equal(requests.left.fallbacks, 1);
assert.equal(requests.rows.find((row) => row.value === "timeouts").delta_count, -1);

const coverage = catalog.view("models-open/dip-your-lights/answer-coverage");
const lights = coverage.rows.find((row) => row.value === "headlights");
assert.deepEqual(lights.recognized_choices.right, { high: 36, low: 143 });
assert.equal(lights.right.share_pct, 100);
const route = coverage.rows.find((row) => row.value === "route");
assert.deepEqual(route.right, { count: 0, share_pct: 0 });

const changed = structuredClone(asset);
const open = changed.publications.find(({ id }) => id === "jev-open");
const openFlagger = open.drives.find(({ id }) => id === "flagger");
openFlagger.choices.candidate = { a: 3, b: 1 };
const haiku = changed.publications.find(({ id }) => id === "haiku-open");
const haikuFlagger = haiku.drives.find(({ id }) => id === "flagger");
haikuFlagger.choices.candidate = { b: 1, c: 1 };
const diversity = decisionComparisons(changed).view("models-open/flagger/candidate-diversity");
assert.deepEqual(diversity.right.most_frequent_choices, ["b", "c"]);
assert.deepEqual(diversity.shared_choices, ["b"]);
close(diversity.left.effective_choices, 1.6);
close(diversity.mix_distance_pct, 75);
openFlagger.choices.candidate = {};
const missing = decisionComparisons(changed).view("models-open/flagger/candidate");
assert.equal(missing.left.denominator_count, 0);
assert.equal(missing.left.replies_with_answer_pct, 0);
assert.equal(missing.rows[0].left.count, null);
assert.equal(missing.rows[0].delta_count, null);
assert.equal(missing.rows[0].delta_percentage_points, null);
assert.equal(decisionComparisons(changed).view("models-open/flagger/candidate-diversity").mix_distance_pct, null);
openFlagger.map = "kitsilano";
assert.throws(() => decisionComparisons(changed), /Drive rosters differ/);

const path = fileURLToPath(new URL("compare_recorded_decisions.mjs", import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [path, ...args], { encoding: "utf8", timeout: 5000 });
const catalogResult = cli("--list");
assert.equal(catalogResult.status, 0, catalogResult.stderr);
assert.deepEqual(JSON.parse(catalogResult.stdout), list);
const viewResult = cli("--view", flagger.id);
assert.equal(viewResult.status, 0, viewResult.stderr);
assert.deepEqual(JSON.parse(viewResult.stdout), flagger);
const unknown = cli("--view", "models-open/unknown/requests");
assert.equal(unknown.status, 1);
assert.match(unknown.stderr, /Unknown comparison view/);
assert.equal(cli("--list", "--view", flagger.id).status, 1);
console.log(`Verified ${list.total} recorded decision comparison views.`);
