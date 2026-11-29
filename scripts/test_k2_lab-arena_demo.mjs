// The keyless demo's API (static/js/demo/api.js) answers as the local server does: the saved-run list
// takes server.py's driver, suite_version, before and limit filters and refuses bad ones, and
// /api/health answers without loading a map. Added in the second-thousand batch (lab-arena).
// node --experimental-default-type=module scripts/test_k2_lab-arena_demo.mjs   (no server, no network)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
};
const { demoApi } = await import("../static/js/demo/api.js");

// (no fetch: the health check must not load the catalog or a map)
globalThis.fetch = () => {
  throw new Error("the health check made a request");
};
const health = await demoApi("/api/health");
assert.deepEqual([health.ok, health.demo, health.version], [true, true, "browser-demo"]);

const save = (brain, suite) =>
  demoApi("/api/bench/save", {
    ...(suite ? { suite_version: suite } : {}),
    config: { brain },
    summary: {},
    results: [{ id: "s1-1", pass: true, ...(suite ? { suite_version: suite } : {}) }],
  });
// (each save is named by its time; these follow one another, newest first)
const names = [];
for (const [brain, suite] of [
  ["rules", null],
  ["cautious", "custom"],
  ["rules", "custom"],
]) {
  names.push((await save(brain, suite)).name);
  await new Promise((resolve) => setTimeout(resolve, 3));
}
const list = async (query) => (await demoApi(`/api/bench/runs?${query}`)).runs.map((run) => run.name);
const newest = [...names].reverse();
assert.deepEqual(await list(""), newest);
assert.deepEqual(await list("limit=2"), newest.slice(0, 2));
assert.deepEqual(await list("suite_version=custom"), newest.slice(0, 2));
assert.deepEqual(await list("suite_version=legacy"), [names[0]]);
assert.deepEqual(await list("driver=rules&suite_version=custom"), [names[2]]);
assert.deepEqual(await list(`before=${encodeURIComponent(names[2])}`), [names[1], names[0]]);
assert.deepEqual(await list("summary=1&limit=1"), [names[2]]);

for (const [query, message] of [
  ["limit=0", /limit must be an integer from 1 to 30/],
  ["limit=31", /limit must be an integer from 1 to 30/],
  ["limit=two", /limit must be an integer from 1 to 30/],
  ["driver=a&driver=b", /Specify one driver filter/],
  ["suite_version=v0", /suite_version must be legacy, custom, or a numbered version/],
  ["before=a%2Fb", /before must be a valid artifact name/],
])
  await assert.rejects(demoApi(`/api/bench/runs?${query}`), message, query);

// The server's own refusals use the same words, so the two cannot drift apart unnoticed.
const server = readFileSync(new URL("../server.py", import.meta.url), "utf8");
for (const words of [
  "limit must be an integer from 1 to {default}",
  "Specify one {field} filter",
  "suite_version must be legacy, custom, or a numbered version",
  "before must be a valid artifact name",
])
  assert.ok(server.includes(words), words);

console.log("Demo run-list filters and health check passed.");
