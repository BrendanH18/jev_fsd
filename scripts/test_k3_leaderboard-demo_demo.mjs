// Third-thousand batch, leaderboard and demo: the public demo's bundled-data loader
// (static/js/demo/api.js: retries, the stall limit, progress, the leaderboard and pack caches, damaged copies,
// clearer errors) and its browser router (static/js/demo/routing.js: the heap frontier finds the
// routes the frontier scan found, and the summary counts one turn as one).
import assert from "./safe_assert.mjs";
import { readFileSync } from "node:fs";
import { browserRoute, routeFromLanes } from "../static/js/demo/routing.js";
import { MapData, projectPoint } from "../static/js/map/mapdata.js";
import { turnBanned } from "../static/js/sim/turn-restrictions.js";
import { demoApi, onDemoDownload, setDemoDownloadLimits } from "../static/js/demo/api.js";

const pack = JSON.parse(readFileSync(new URL("../data/maps/623b012bc8b5.v6.pack.json", import.meta.url), "utf8"));
const catalog = ["kitsilano", "calgary", "ottawa", "toronto", "victoria"].map((id, index) => ({
  id,
  bbox: [-123.17 + index, 49.26, -123.15 + index, 49.27],
  name: `Place ${index}`,
  city: "City",
  utc_offset: -7,
}));
pack.utc_offset = -7;
const packFor = (id) => ({ ...pack, routing_bbox: catalog.find((item) => item.id === id).bbox });

const row = {
  driver: "a",
  label: "Challenges",
  suite: "challenges",
  total: 1,
  passed: 1,
  sources: ["data/runs/a.json"],
  drives: [],
};
const results = (rows) => ({ format: "jev-results/1", maps: {}, drivers: { a: {} }, rows });
const requests = [];
const caches = [];
let respond;
globalThis.fetch = (url, options) => {
  requests.push(url.pathname.split("/").at(-1));
  caches.push(options.cache);
  return respond(url, options);
};
const answer = (body) => Promise.resolve(Response.json(body));
const count = async (run) => {
  const before = requests.length;
  await run();
  return requests.length - before;
};

// The limits can be changed and restored; bad values are refused.
assert.throws(() => setDemoDownloadLimits({ retries: -1 }), /retries must be a number of 0 or more/);
assert.throws(() => setDemoDownloadLimits({ stallMs: "soon" }), RangeError);
const restore = setDemoDownloadLimits({ retryDelayMs: 1, stallMs: 2000, retries: 1 });

// With a retry allowed (the leaderboard page allows one), a download that fails with no answer, or with
// a server error, is tried once more.
{
  let calls = 0;
  respond = () => (calls++ ? answer({ format: "nope" }) : Promise.reject(new TypeError("connection reset")));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), /unsupported leaderboard format/)), 2);
  calls = 0;
  respond = () => (calls++ ? answer({ format: "nope" }) : Promise.resolve(new Response("", { status: 503 })));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), /unsupported leaderboard format/)), 2);
  // A missing file is not tried again, and a failure that persists is reported after the second try.
  respond = () => Promise.resolve(new Response("", { status: 404 }));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), { status: 404 })), 1);
  respond = () => Promise.reject(new TypeError("offline"));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), /results\.json.*connection and retry/)), 2);
  respond = () => Promise.resolve(new Response("", { status: 502 }));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), { status: 502 })), 2);
  const once = setDemoDownloadLimits({ retries: 0 });
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), { status: 502 })), 1);
  once();
}

// A download is stopped when nothing arrives for the limit, not when it takes long: a slow connection
// that keeps delivering finishes.
{
  const quick = setDemoDownloadLimits({ stallMs: 80, retries: 0 });
  respond = (_url, options) =>
    new Promise((_, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason));
    });
  await assert.rejects(demoApi("/api/results"), /results\.json stalled: nothing arrived for 0\.08 s/);
  const slowBody = (pieces, options, finish) => {
    const bytes = new TextEncoder().encode(JSON.stringify({ ...results([row]), format: "nope" }));
    const size = Math.ceil(bytes.length / pieces);
    return new ReadableStream({
      async start(stream) {
        options.signal.addEventListener("abort", () => stream.error(options.signal.reason));
        for (let at = 0; at < bytes.length; at += size) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          stream.enqueue(bytes.slice(at, at + size));
        }
        if (finish) stream.close();
      },
    });
  };
  respond = async (_url, options) => new Response(slowBody(10, options, true));
  const started = performance.now();
  await assert.rejects(demoApi("/api/results"), /unsupported leaderboard format/);
  assert.ok(performance.now() - started > 160, "the whole download took longer than the limit");
  respond = async (_url, options) => new Response(slowBody(3, options, false));
  await assert.rejects(demoApi("/api/results"), /results\.json stalled/);
  quick();
}

// A file the page would refuse is not kept: the next try downloads it again, past the browser's cache.
for (const [rows, reason] of [
  [[row, null], /invalid leaderboard row 2\./],
  [[row, { ...row, driver: undefined }], /Invalid bundled demo data results\.json: [^\n]*[^.]\.$/],
  [[{ ...row, total: "one" }], /Invalid bundled demo data results\.json/],
]) {
  respond = () => answer(results(rows));
  assert.equal(await count(() => assert.rejects(demoApi("/api/results"), reason)), 1);
}
assert.equal(caches.at(-1), "reload");
respond = () => Promise.resolve(new Response('{"format": "jev-res'));
assert.equal(await count(() => assert.rejects(demoApi("/api/results"), /as JSON/)), 1);

// Progress while the leaderboard downloads, then one download for every caller.
{
  const body = JSON.stringify(results([row]));
  const bytes = new TextEncoder().encode(body);
  const half = bytes.length >> 1;
  respond = () =>
    Promise.resolve(
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(bytes.slice(0, half));
            stream.enqueue(bytes.slice(half));
            stream.close();
          },
        }),
        { headers: { "content-length": String(bytes.length) } },
      ),
    );
  const seen = [];
  assert.throws(() => onDemoDownload("listener"), TypeError);
  const stop = onDemoDownload((progress) => seen.push(progress));
  const failing = onDemoDownload(() => {
    throw new Error("a listener that fails");
  });
  const first = await demoApi("/api/results");
  assert.deepEqual(seen, [
    { name: "results.json", loaded: half, total: bytes.length, done: false },
    { name: "results.json", loaded: bytes.length, total: bytes.length, done: false },
    { name: "results.json", loaded: bytes.length, total: bytes.length, done: true },
  ]);
  assert.equal(stop(), true);
  failing();
  assert.equal(caches.at(-1), "reload");
  // (every caller gets its own copy of the one download)
  respond = () => assert.fail("the leaderboard is downloaded once");
  first.rows.length = 0;
  const [second, third] = await Promise.all([demoApi("/api/results"), demoApi("/api/results")]);
  assert.equal(second.rows.length, 1);
  assert.notEqual(second, third);
  assert.equal(seen.length, 3);
}

// The packs kept in memory are the three used most recently.
{
  respond = (url) => {
    const name = url.pathname.split("/").at(-1);
    return answer(name === "catalog.json" ? catalog : packFor(name.replace(".json", "")));
  };
  const downloads = (id) => count(() => demoApi(`/api/status?map=${id}`));
  for (const id of ["kitsilano", "calgary", "ottawa", "toronto"]) await downloads(id);
  assert.equal(caches.at(-1), "default");
  assert.equal(await downloads("calgary"), 0);
  // (Kitsilano was dropped for Toronto; taking it back drops Ottawa, the least recently used)
  assert.equal(await downloads("kitsilano"), 1);
  assert.equal(await downloads("toronto"), 0);
  assert.equal(await downloads("calgary"), 0);
  assert.equal(await downloads("ottawa"), 1);
  assert.equal(requests.filter((name) => name === "catalog.json").length, 1);
}

// An action the demo does not have names what was asked for.
await assert.rejects(demoApi("/api/llm/check", {}), (error) => {
  assert.equal(error.code, "demo_unsupported");
  assert.equal(error.endpoint, "/api/llm/check");
  assert.match(
    error.message,
    /^This action needs the local app \(\/api\/llm\/check is not part of the public demo\)\./,
  );
  assert.match(error.message, /free Rules driver/);
  return true;
});
restore();

// The heap frontier finds exactly the routes the frontier scan found. `scanRoute` is the
// router as it was: the nearest pending edge found by scanning the pending set in insertion order.
const SHARP_TURN = (130 * Math.PI) / 180;
function scanRoute(map, from, to, { restrictions = false, hour = 15.5, weekday = 0, avoid = null } = {}) {
  const closed = avoid?.length ? new Set(avoid) : null;
  const start = map.nearestLane(from.x, from.y, from.heading ?? null, 100);
  if (!start) return null;
  const goal = map.nearestLane(to.x, to.y, null, 150);
  if (!goal) return null;
  if (closed?.has(goal.lane.edge)) return null;
  if (start.lane.edge === goal.lane.edge && goal.s > start.s + 2)
    return routeFromLanes(map, [start.lane], start.s, goal.s);
  const distances = new Map([[start.lane.edge, 0]]),
    parents = new Map(),
    pending = new Set([start.lane.edge]);
  let found = false;
  while (pending.size) {
    let current = null;
    for (const id of pending) if (current === null || distances.get(id) < distances.get(current)) current = id;
    pending.delete(current);
    if (current === goal.lane.edge && current !== start.lane.edge) {
      found = true;
      break;
    }
    for (const next of map.successors(current)) {
      if (restrictions && turnBanned(map, current, next, { hour, weekday })) continue;
      if (closed?.has(next)) continue;
      const turn = Math.abs(map.turnAngle(current, next));
      if (turn > SHARP_TURN) continue;
      const edge = map.edges.get(next);
      const cost = distances.get(current) + edge.length + turn * 8;
      if (cost < (distances.get(next) ?? Infinity)) {
        distances.set(next, cost);
        parents.set(next, current);
        pending.add(next);
      }
    }
  }
  if (!found) return null;
  const ids = [goal.lane.edge];
  while (ids.at(-1) !== start.lane.edge) {
    const parent = parents.get(ids.at(-1));
    if (parent == null || ids.length >= map.edges.size) return null;
    ids.push(parent);
  }
  ids.reverse();
  const chain = ids.map((id, i) => {
    const lanes = map.edges.get(id).lanes;
    const left = i + 1 < ids.length && map.classifyTurn(map.turnAngle(id, ids[i + 1])) === "left";
    return map.lane(id, lanes <= 1 || left ? 0 : lanes - 1);
  });
  if (chain.some((lane) => !lane)) return null;
  const first = chain[0] === start.lane ? start.s : projectPoint(chain[0].pts, chain[0].cum, [from.x, from.y]).s;
  const final = projectPoint(chain.at(-1).pts, chain.at(-1).cum, [to.x, to.y]);
  return routeFromLanes(map, chain, first, final.s);
}

{
  const map = new MapData(pack);
  let seed = 20261203;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const lanes = map.laneList.filter((lane) => lane.length > 20);
  const point = () => {
    const lane = lanes[Math.floor(random() * lanes.length)];
    const [x, y] = lane.pts[Math.floor(lane.pts.length / 2)];
    return { x, y };
  };
  const edgeIds = [...map.edges.keys()];
  let routed = 0;
  let compared = 0;
  let scanMs = 0;
  let heapMs = 0;
  const turnCounts = new Set();
  for (let i = 0; i < 160; i++) {
    const from = point();
    const to = point();
    // (every fourth pair with restrictions on, every fifth around a set of closed blocks)
    const options = {
      restrictions: i % 4 === 0,
      avoid: i % 5 === 0 ? Array.from({ length: 25 }, () => edgeIds[Math.floor(random() * edgeIds.length)]) : null,
    };
    let at = performance.now();
    const expected = scanRoute(map, from, to, options);
    scanMs += performance.now() - at;
    at = performance.now();
    const actual = browserRoute(map, from, to, options);
    heapMs += performance.now() - at;
    compared++;
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), `pair ${i}`);
    if (!actual) continue;
    routed++;
    turnCounts.add(actual.turns.length);
    // One turn is "1 turn".
    assert.match(
      actual.summary,
      actual.turns.length === 1 ? /^\d+ m · 1 turn$/ : new RegExp(`^\\d+ m · ${actual.turns.length} turns$`),
      `pair ${i}`,
    );
  }
  assert.equal(compared, 160);
  assert.ok(routed > 100, `only ${routed} of 160 pairs had a route`);
  assert.ok(turnCounts.has(1) && turnCounts.size > 2, "the sample has one-turn routes and others");
  console.log(
    `k3 leaderboard-demo demo: ${routed} routes identical; frontier scan ${scanMs.toFixed(0)} ms, heap ${heapMs.toFixed(0)} ms`,
  );
}

console.log("k3 leaderboard-demo demo: ok");
process.exit(0);
