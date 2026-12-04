// Inspect a bundled map's static scenery without a browser: build its roads, buildings, trees, parks,
// street furniture, bridges and surroundings as the app does, then report what the scene inspection
// finds (static/js/render/scene-inspection.js), and on request where the memory and the triangles are.
//
//   node --experimental-default-type=module scripts/render_inspect.mjs [--map KEY] [--memory] [--census]
//        [--top N] [--json] [--strict] [--list]
//
// --map takes a map key (the file name's first part in data/maps; Kitsilano by default) and --list
// prints the keys. --memory adds the memory under each part of the scene (gpu-memory.js memoryByRoot),
// --census its meshes, instances and triangles (scene-census.js censusByRoot), --top N keeps the N
// largest rows. --json prints one JSON object instead of text. Exit status 1 when the inspection
// reports an error (with --strict, a warning too) or a builder throws, 2 for a bad argument. Run it on
// Boat: scripts/boat-check.sh -- node --experimental-default-type=module scripts/render_inspect.mjs
import { readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { THREE, loadMap, KITSILANO } from "./k2_render_world_env.mjs";

export const USAGE =
  "Usage: render_inspect.mjs [--map KEY] [--memory] [--census] [--top N] [--json] [--strict] [--list]";

// The keys of the bundled maps (data/maps/<key>.v<N>.pack.json).
export function mapKeys() {
  const names = readdirSync(new URL("../data/maps/", import.meta.url));
  return [
    ...new Set(names.filter((name) => /\.v\d+\.pack\.json$/.test(name)).map((name) => name.split(".")[0])),
  ].sort();
}

// Parse the command line. Returns { error } for a bad argument.
export function parseArgs(argv) {
  const options = { map: KITSILANO, memory: false, census: false, json: false, strict: false, list: false, top: 0 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--map" || arg === "--top") {
      const value = argv[++i];
      if (value === undefined) return { error: `${arg} needs a value` };
      if (arg === "--map") options.map = value;
      else if (/^\d+$/.test(value)) options.top = Number(value);
      else return { error: `--top takes a whole number, not ${value}` };
    } else if (["--memory", "--census", "--json", "--strict", "--list", "--help"].includes(arg))
      options[arg.slice(2)] = true;
    else return { error: `unknown argument ${arg}` };
  }
  return options;
}

const BUILDERS = [
  ["Roads", "roads.js", (m, map) => m.buildRoads(map).group],
  ["Buildings", "buildings.js", (m, map) => m.buildBuildings(map)],
  ["Trees", "trees.js", (m, map) => m.buildTrees(map)],
  ["Tree ground", "trees.js", (m, map) => m.buildTreeGround(map)],
  ["Parks", "parks.js", (m, map) => m.buildParks(map)],
  ["Street furniture", "furniture.js", (m, map) => m.buildStreetFurniture(map)],
  ["Bridges", "bridges.js", (m, map) => m.buildBridges(map)],
  ["Surroundings", "surroundings.js", (m, map) => m.buildSurroundings(map)],
  ["Birds", "birds.js", (m, map) => m.buildBirds(map, { gulls: true })],
  ["Flags", "flags.js", (m, map) => m.buildFlags(map)],
];

// Build the scenery of a map into a scene, each part under its name, registering scenery chunks as
// SceneView.addScenery does. Returns the scene, a stand-in view for the inspection and the parts
// whose builder threw (name and message).
export async function buildScenery(key) {
  const map = loadMap(key);
  const scene = new THREE.Scene();
  const view = { sceneryLODs: new Set(), shadowLights: () => [] };
  const failed = [];
  for (const [name, file, build] of BUILDERS) {
    try {
      const part = build(await import(`../static/js/render/${file}`), map);
      if (!part) continue;
      part.name ||= name;
      part.traverse((child) => {
        if (child.isLOD) {
          child.autoUpdate = false;
          view.sceneryLODs.add(child);
        }
      });
      scene.add(part);
    } catch (error) {
      failed.push({ part: name, error: String(error?.message ?? error).split("\n")[0] });
    }
  }
  return { scene, view, failed };
}

// A table as aligned text lines: `columns` are [header, key, format?].
export function table(rows, columns) {
  const cells = [
    columns.map(([header]) => header),
    ...rows.map((row) => columns.map(([, key, format]) => String(format ? format(row[key]) : row[key]))),
  ];
  const widths = columns.map((_, i) => Math.max(...cells.map((line) => line[i].length)));
  return cells.map((line) =>
    line.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]) : cell.padStart(widths[i]))).join("  "),
  );
}

// Everything the command reports about a map, as plain data.
export async function inspectMap(key, { memory = false, census = false, top = 0 } = {}) {
  const { inspectScene } = await import("../static/js/render/scene-inspection.js");
  const { scene, view, failed } = await buildScenery(key);
  const result = { map: key, failed, inspection: inspectScene(scene, { view }) };
  if (memory) {
    const { memoryByRoot, estimateGPUMemory } = await import("../static/js/render/gpu-memory.js");
    result.memory = { total: estimateGPUMemory(scene), roots: memoryByRoot(scene, { top }) };
  }
  if (census) {
    const { censusByRoot, sceneCensus } = await import("../static/js/render/scene-census.js");
    result.census = { total: sceneCensus(scene), roots: censusByRoot(scene, { top }) };
  }
  return result;
}

// The exit status for a result: 1 for an error, a builder that threw, or (strict) a warning.
export function exitStatus(result, strict = false) {
  const { errors, warnings } = result.inspection;
  return errors > 0 || result.failed.length > 0 || (strict && warnings > 0) ? 1 : 0;
}

export async function textReport(result) {
  const { formatInspection } = await import("../static/js/render/scene-inspection.js");
  const { formatBytes } = await import("../static/js/render/gpu-memory.js");
  const lines = [`map ${result.map}`, ...formatInspection(result.inspection)];
  for (const { part, error } of result.failed) lines.push(`error builder ${part}: ${error}`);
  if (result.memory) {
    lines.push(
      "",
      `memory: ${formatBytes(result.memory.total.total_bytes)} in ${result.memory.total.geometries} geometries and ${result.memory.total.textures} textures`,
    );
    lines.push(
      ...table(result.memory.roots, [
        ["part", "root"],
        ["meshes", "meshes"],
        ["geometry", "geometry_bytes", formatBytes],
        ["textures", "texture_bytes", formatBytes],
        ["total", "total_bytes", formatBytes],
      ]),
    );
  }
  if (result.census) {
    const total = result.census.total;
    lines.push(
      "",
      `census: ${total.meshes} meshes, ${total.instances} instances, ${total.triangles.toLocaleString("en-US")} triangles`,
    );
    lines.push(
      ...table(result.census.roots, [
        ["part", "root"],
        ["meshes", "meshes"],
        ["instances", "instances"],
        ["casters", "shadow_casters"],
        ["triangles", "triangles", (n) => n.toLocaleString("en-US")],
      ]),
    );
  }
  return lines;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (options.error) {
    console.error(`${options.error}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const keys = mapKeys();
  if (options.list) {
    console.log(keys.join("\n"));
    return 0;
  }
  if (!keys.includes(options.map)) {
    console.error(`no bundled map ${options.map}: the keys are ${keys.join(", ")}`);
    return 2;
  }
  const result = await inspectMap(options.map, options);
  if (options.json) console.log(JSON.stringify(result));
  else console.log((await textReport(result)).join("\n"));
  return exitStatus(result, options.strict);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  process.exit(await main(process.argv.slice(2)));
