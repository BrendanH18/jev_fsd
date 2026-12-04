// node --experimental-default-type=module scripts/test_k3_render_tools.mjs
// Third-thousand render checks: scripts/render_inspect.mjs (the scenery inspection command) on
// Kitsilano, its arguments, tables and exit statuses, and the profiling page module's new exports.
// Asserts on counts, names and text only.
import assert from "./safe_assert.mjs";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KITSILANO } from "./k2_render_world_env.mjs";

const tool = await import("./render_inspect.mjs");
const script = fileURLToPath(new URL("./render_inspect.mjs", import.meta.url));
const run = (...args) =>
  spawnSync(process.execPath, ["--experimental-default-type=module", script, ...args], { encoding: "utf8" });

// (one build of the map's scenery serves the checks that only read the result)
const full = await tool.inspectMap(KITSILANO, { memory: true, census: true });

test("1: render_inspect builds a map's scenery and inspects it", () => {
  assert.equal(full.map, KITSILANO);
  assert.deepEqual(full.failed, [], "every builder runs without a browser");
  assert.ok(full.inspection.meshes > 1000, `${full.inspection.meshes} meshes`);
  assert.equal(full.inspection.errors, 0);
  assert.equal(full.inspection.counts.lod_unregistered, undefined, "the chunks are registered as the app does");
  assert.equal(tool.exitStatus(full), 0);
});

test("2: the exit status tells errors, thrown builders and (strict) warnings apart", () => {
  const result = (errors, warnings, failed = []) => ({ inspection: { errors, warnings }, failed });
  assert.equal(tool.exitStatus(result(0, 0)), 0);
  assert.equal(tool.exitStatus(result(1, 0)), 1);
  assert.equal(tool.exitStatus(result(0, 3)), 0);
  assert.equal(tool.exitStatus(result(0, 3), true), 1);
  assert.equal(tool.exitStatus(result(0, 0, [{ part: "Trees", error: "x" }])), 1);
});

test("3: --memory says where the scenery's memory is", async () => {
  const { total, roots } = full.memory;
  assert.ok(roots.length >= 5);
  assert.ok(
    roots.every((row, i) => i === 0 || row.total_bytes <= roots[i - 1].total_bytes),
    "largest first",
  );
  const sum = (field) => roots.reduce((n, row) => n + row[field], 0);
  assert.equal(sum("geometry_bytes"), total.geometry_bytes, "the parts add up to the whole");
  assert.equal(sum("texture_bytes"), total.texture_bytes);
  for (const part of ["Roads", "Buildings"])
    assert.ok(
      roots.some((row) => row.root === part),
      part,
    );
  const lines = await tool.textReport(full);
  assert.ok(lines.some((line) => /^memory: [\d.]+ (MB|GB) in \d+ geometries and \d+ textures$/.test(line)));
  const capped = await tool.inspectMap(KITSILANO, { memory: true, top: 2 });
  assert.equal(capped.memory.roots.length, 2);
  assert.equal(capped.census, undefined, "only what was asked for");
});

test("4: --census says where the meshes and triangles are", async () => {
  const { total, roots } = full.census;
  assert.ok(total.triangles > 100000, `${total.triangles} triangles`);
  assert.equal(
    roots.reduce((n, row) => n + row.triangles, 0),
    total.triangles,
  );
  assert.equal(
    roots.reduce((n, row) => n + row.meshes, 0),
    total.meshes,
  );
  assert.ok(roots[0].triangles >= roots.at(-1).triangles);
  const lines = await tool.textReport(full);
  assert.ok(lines.some((line) => /^census: [\d,]+ meshes, [\d,]+ instances, [\d,]+ triangles$/.test(line)));
  assert.ok(lines.some((line) => /^part\s+meshes\s+instances\s+casters\s+triangles$/.test(line)));
});

test("5: tables line their columns up", () => {
  const lines = tool.table(
    [
      { root: "Roads", n: 5 },
      { root: "Street furniture", n: 1200 },
    ],
    [
      ["part", "root"],
      ["count", "n", (n) => `${n}!`],
    ],
  );
  assert.deepEqual(lines, ["part              count", "Roads                5!", "Street furniture  1200!"]);
});

test("6: arguments are checked before anything is built", () => {
  assert.equal(tool.parseArgs([]).map, KITSILANO);
  assert.deepEqual(tool.parseArgs(["--map", "abc", "--memory", "--census", "--json", "--strict", "--top", "3"]), {
    map: "abc",
    memory: true,
    census: true,
    json: true,
    strict: true,
    list: false,
    top: 3,
  });
  assert.match(tool.parseArgs(["--top", "many"]).error, /whole number/);
  assert.match(tool.parseArgs(["--map"]).error, /needs a value/);
  assert.match(tool.parseArgs(["--colour"]).error, /unknown argument --colour/);
  const bad = run("--colour");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown argument --colour\nUsage: render_inspect\.mjs/);
  const help = run("--help");
  assert.equal(help.status, 0);
  assert.equal(help.stdout.trim(), tool.USAGE);
});

test("7: an unknown map is refused with the keys there are", () => {
  const keys = tool.mapKeys();
  assert.ok(keys.includes(KITSILANO) && keys.length >= 2);
  assert.deepEqual(keys, [...keys].sort());
  const listed = run("--list");
  assert.equal(listed.status, 0);
  assert.deepEqual(listed.stdout.trim().split("\n"), keys);
  const missing = run("--map", "atlantis");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /^no bundled map atlantis: the keys are /);
  assert.ok(missing.stderr.includes(KITSILANO));
});

test("8: the command prints text, or one JSON object with --json", () => {
  const text = run();
  assert.equal(text.status, 0, text.stderr.slice(0, 400));
  const lines = text.stdout.trim().split("\n");
  assert.equal(lines[0], `map ${KITSILANO}`);
  assert.match(lines[1], /^\d+ meshes: 0 errors, \d+ warnings, \d+ notes$/);
  const json = run("--json", "--census", "--top", "3");
  assert.equal(json.status, 0);
  const parsed = JSON.parse(json.stdout);
  assert.equal(parsed.map, KITSILANO);
  assert.equal(parsed.inspection.errors, 0);
  assert.equal(parsed.census.roots.length, 3);
  assert.equal(parsed.memory, undefined);
});

test("9: the profiling page module can inspect the scene and measure each camera", async () => {
  const source = readFileSync(new URL("../static/tests/render-profile.js", import.meta.url), "utf8");
  assert.match(source, /export async function profileInspection\(/);
  assert.match(source, /export function profileCameras\(/);
  const { profileCameras, profileInspection } = await import("../static/tests/render-profile.js");
  await assert.rejects(() => profileInspection(null), /Open the simulator/);
  assert.equal(
    await profileInspection({ view: {} }),
    null,
    "returns null when the page cannot import scene-inspection",
  );
  // profileCameras on a stand-in app: one row a view the tree has, the first view put back
  const calls = { render: 0, advance: 0 };
  const info = { autoReset: true, render: { calls: 0, triangles: 0 }, reset() {} };
  const known = ["chase", "top", "rear"];
  const view = {
    mode: "top",
    renderer: { info },
    setCamera(mode) {
      this.mode = known.includes(mode) ? mode : "chase";
      return this.mode;
    },
    render() {
      calls.render++;
      info.render.calls = { chase: 200, top: 90, rear: 150 }[this.mode];
      info.render.triangles = info.render.calls * 1000;
    },
  };
  const app = { world: { paused: false }, view, advance: () => calls.advance++ };
  const rows = profileCameras(app);
  assert.deepEqual(rows, [
    { mode: "chase", draw_calls: 200, triangles: 200000 },
    { mode: "top", draw_calls: 90, triangles: 90000 },
    { mode: "rear", draw_calls: 150, triangles: 150000 },
  ]);
  assert.equal(view.mode, "top", "the view the page was on is put back");
  assert.equal(app.world.paused, false);
  assert.equal(info.autoReset, true);
  assert.deepEqual(
    profileCameras(app, { modes: ["rear"] }).map((row) => row.mode),
    ["rear"],
  );
});

test("10: render_compare.sh prints its usage and refuses a missing base", () => {
  const compare = fileURLToPath(new URL("./render_compare.sh", import.meta.url));
  const sh = (...args) => spawnSync("bash", [compare, ...args], { encoding: "utf8" });
  for (const flag of ["--help", "-h"]) {
    const help = sh(flag);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^usage: render_compare\.sh BASE_REV \[render_profile\.py arguments\]/);
    assert.match(help.stdout, /--fail-increase 5/);
    assert.match(help.stdout, /BASE_PORT and HEAD_PORT/);
  }
  const none = sh();
  assert.equal(none.status, 2);
  assert.match(none.stderr, /^usage: render_compare\.sh/);
  const option = sh("--matrix");
  assert.equal(option.status, 2);
  assert.match(option.stderr, /the first argument is the base revision, not an option \(--matrix\)/);
});
