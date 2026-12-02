// Provenance shared by the Node benchmark and arena runners.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { CUSTOM_SUITE } from "../static/js/bench/suite-version.js";
import { OPEN_SYSTEM_PROMPT, SYSTEM_PROMPT } from "../static/js/brain/llm-prompt.js";
import { canonicalJson, driverKind, hashText, mapFingerprint } from "../static/js/brain/recording.js";
import { isMain, readJson } from "./cli_tools.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

// Git hooks and scripts can export repository variables for a different checkout.
export function checkoutGitEnvironment() {
  const env = { ...process.env };
  const names = execFileSync("git", ["rev-parse", "--local-env-vars"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  for (const name of names.trim().split("\n")) delete env[name];
  return env;
}

export function source(cwd = root) {
  let commit = null;
  try {
    const env = checkoutGitEnvironment();
    const git = (...args) =>
      execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (realpathSync(git("rev-parse", "--show-toplevel")) !== realpathSync(cwd))
      return { source_commit: null, source_dirty: true };
    commit = git("rev-parse", "--verify", "HEAD");
    return {
      source_commit: commit,
      source_dirty: Boolean(git("status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none")),
    };
  } catch {
    return { source_commit: commit, source_dirty: true };
  }
}

function promptHash(kind, track) {
  if (kind === "llm") return hashText(track === "open" ? OPEN_SYSTEM_PROMPT : SYSTEM_PROMPT);
  if (!kind) return null;
  // Decision-model questions are built dynamically. Fingerprint the question builder and the
  // feature modules it calls for situation-specific instructions.
  const features = new URL("../static/js/sim/features/", import.meta.url);
  const files = [
    new URL("../static/js/brain/state.js", import.meta.url),
    ...readdirSync(features)
      .filter((name) => name.endsWith(".js"))
      .sort()
      .map((name) => new URL(name, features)),
  ];
  return hashText(canonicalJson(files.map((file) => readFileSync(file, "utf8"))));
}

const text = (value) => typeof value === "string" && Boolean(value.trim());
const object = (value) => {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
const hash = (value) => typeof value === "string" && /^[0-9a-f]{16}$/.test(value);
const ids = (value) =>
  Array.isArray(value) && value.length > 0 && [...value].every(text) && value.length === new Set(value).size;

function checkSuite(driver, track, suite, maps) {
  if (!object(suite)) throw new Error("Run suite must be an object.");
  if (suite.kind === "arena") {
    if (!text(suite.set)) throw new Error("Arena suite needs a set name.");
    if (!object(suite.drives) || !Object.keys(suite.drives).length)
      throw new Error("Arena suite needs authored drives.");
    for (const [id, drive] of Object.entries(suite.drives)) {
      if (!text(id) || !object(drive)) throw new Error(`Invalid arena drive ${JSON.stringify(id)}.`);
      if (!text(drive.map) || !Object.hasOwn(maps, drive.map)) throw new Error(`Arena drive ${id} has an unknown map.`);
      if (!Number.isSafeInteger(drive.seed) || drive.seed < 0)
        throw new Error(`Arena drive ${id} has an invalid seed.`);
      if (!Number.isSafeInteger(drive.version) || drive.version < 1)
        throw new Error(`Arena drive ${id} has an invalid version.`);
    }
    return;
  }
  if (suite.kind !== "bench") throw new Error("Run suite kind must be arena or bench.");
  const { config, generated_ids: generated } = suite;
  if (!object(config)) throw new Error("Benchmark suite needs a config object.");
  if (config.brain !== driver) throw new Error("Benchmark config driver disagrees with the manifest.");
  if ((config.track ?? "guarded") !== track) throw new Error("Benchmark config track disagrees with the manifest.");
  if (!text(config.map) || Object.keys(maps).length !== 1 || !Object.hasOwn(maps, config.map))
    throw new Error("Benchmark manifest needs exactly the configured map.");
  if (!hash(suite.route_sha)) throw new Error("Benchmark suite needs a route fingerprint.");
  const issue = benchSelectionIssue(suite, generated);
  if (issue) throw new Error(issue.message);
}

export function benchSelectionIssue(suite, generated = suite.generated_ids) {
  if (!ids(suite.ids)) return { field: "ids", message: "Benchmark suite needs unique route IDs." };
  if (!ids(generated)) return { field: "generated_ids", message: "Benchmark suite needs unique generated route IDs." };
  if (suite.only !== undefined && typeof suite.only !== "boolean")
    return { field: "only", message: "Benchmark suite only must be a boolean." };
  const selected = new Set(suite.ids);
  const ordered = generated.filter((id) => selected.has(id));
  if (ordered.length !== selected.size || ordered.some((id, index) => id !== suite.ids[index]))
    return { field: "ids", message: "Selected benchmark routes must follow the generated order." };
  if (!suite.only && selected.size !== generated.length)
    return { field: "ids", message: "A complete benchmark suite needs every generated route." };
  return null;
}

export function runManifest(options) {
  if (!object(options)) throw new Error("Run manifest options must be an object.");
  const { driver, model, track, suite, maps, fingerprints = {}, local = false } = options;
  if (!text(driver)) throw new Error("Run manifest needs a driver ID.");
  if (model != null && !text(model)) throw new Error("Run manifest model must be a nonempty ID.");
  if (track !== "guarded" && track !== "open") throw new Error("Run manifest track must be guarded or open.");
  if (typeof local !== "boolean") throw new Error("Run manifest local flag must be a boolean.");
  const kind = driverKind(driver);
  if (local && (kind || model != null)) throw new Error("Local drivers cannot declare model provenance.");
  if (!local && !kind && model != null) throw new Error("Built-in drivers cannot declare a model ID.");
  if (!object(maps) || !Object.keys(maps).length) throw new Error("Run manifest needs map data.");
  if (!object(fingerprints)) throw new Error("Run manifest fingerprints must be an object.");
  for (const [id, fingerprint] of Object.entries(fingerprints)) {
    if (!Object.hasOwn(maps, id)) throw new Error(`Fingerprint supplied for unknown map ${id}.`);
    if (!hash(fingerprint)) throw new Error(`Invalid fingerprint for map ${id}.`);
  }
  checkSuite(driver, track, suite, maps);
  if (local && suite.kind !== "arena") throw new Error("Local recordings support arena suites.");
  const entries = Object.entries(maps).map(([id, map]) => {
    const pack = map?.pack;
    if (!text(id) || !object(pack) || !Object.keys(pack).length) throw new Error(`Map ${id} needs a pack object.`);
    const version = pack.pack_version ?? null;
    if (version !== null && !text(version) && (!Number.isSafeInteger(version) || version < 0))
      throw new Error(`Map ${id} has an invalid pack version.`);
    if (suite.kind === "bench" && (suite.config.pack ?? null) !== version)
      throw new Error(`Benchmark map ${id} pack version disagrees with its config.`);
    return [
      id,
      {
        pack_version: version,
        fingerprint: Object.hasOwn(fingerprints, id) ? fingerprints[id] : mapFingerprint(map),
        components: Object.fromEntries(
          Object.keys(pack)
            .sort()
            .map((key) => [key, hashText(canonicalJson(pack[key]))]),
        ),
      },
    ];
  });
  return {
    format: "jev-run-manifest/2",
    suite_version: CUSTOM_SUITE,
    ...source(),
    engine: `node ${process.version}`,
    engine_version: process.versions.v8,
    driver,
    model: model ?? null,
    prompt_hash: promptHash(local ? "local" : kind, track),
    track,
    suite,
    maps: Object.fromEntries(entries),
    cost_usd: 0,
  };
}

export function runCost(results) {
  if (!Array.isArray(results)) throw new Error("Run costs require a drive results array.");
  let total = 0;
  for (const [index, result] of results.entries()) {
    if (!object(result)) throw new Error(`Drive result ${index + 1} must be an object.`);
    const cost = result.cost_usd ?? 0;
    if (!Number.isFinite(cost) || cost < 0) {
      const id = result.id ?? result.challenge ?? index + 1;
      throw new Error(`Drive ${id} cost must be a finite nonnegative number.`);
    }
    total += cost;
  }
  const microdollars = Math.round(total * 1e6);
  if (!Number.isSafeInteger(microdollars)) throw new Error("Run cost exceeds the supported range.");
  return microdollars / 1e6;
}

export function benchRunName(savedAt, driver) {
  if (
    typeof savedAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(savedAt) ||
    !Number.isFinite(Date.parse(savedAt))
  )
    throw new Error("Benchmark run name needs an ISO timestamp.");
  if (typeof driver !== "string" || !/[a-z0-9]/i.test(driver))
    throw new Error("Benchmark run name needs an alphanumeric driver ID.");
  return `${savedAt.slice(0, 19).replaceAll(/[-:]/g, "").replace("T", "-")}-${driver.replaceAll(/[^a-z0-9]/gi, "")}`;
}

export const benchRouteFingerprint = (suite) => hashText(canonicalJson(suite));

// What this checkout and Node need to change before a saved report or tape can replay exactly: its
// manifest's source commit, Node release and V8 build, and a clean tree on both sides. `current` is
// this process's provenance (source(), engine, engine_version); `issues` is empty when they agree.
export function replayReadiness(
  artifact,
  current = { ...source(), engine: `node ${process.version}`, engine_version: process.versions.v8 },
) {
  const manifest = artifact?.header?.manifest ?? artifact?.manifest;
  if (!object(manifest)) throw new Error("Expected a report or recording with a run manifest.");
  const issues = [];
  if (manifest.source_dirty !== false)
    issues.push("The run was made on a checkout with uncommitted changes, so no checkout reproduces it exactly.");
  if (!/^[0-9a-f]{40}$/.test(manifest.source_commit ?? ""))
    issues.push("The manifest names no full source commit to check out.");
  else if (current.source_commit !== manifest.source_commit)
    issues.push(
      `Check out ${manifest.source_commit} (this checkout is at ${current.source_commit ?? "an unknown commit"}).`,
    );
  if (current.source_dirty) issues.push("Commit or stash the uncommitted changes in this checkout.");
  if (!text(manifest.engine)) issues.push("The manifest names no JavaScript engine.");
  else if (manifest.engine !== current.engine)
    issues.push(
      `Use ${manifest.engine.replace(/^node /, "Node ")} (running ${current.engine.replace(/^node /, "Node ")}).`,
    );
  else if (text(manifest.engine_version) && manifest.engine_version !== current.engine_version)
    issues.push(`Use the V8 build ${manifest.engine_version} (running ${current.engine_version}).`);
  return {
    driver: manifest.driver ?? null,
    model: manifest.model ?? null,
    track: manifest.track ?? null,
    suite_version: manifest.suite_version ?? artifact?.suite_version ?? artifact?.header?.suite_version ?? null,
    suite: manifest.suite?.kind ?? null,
    source_commit: manifest.source_commit ?? null,
    engine: manifest.engine ?? null,
    engine_version: manifest.engine_version ?? null,
    maps: object(manifest.maps) ? Object.keys(manifest.maps).sort() : [],
    cost_usd: manifest.cost_usd ?? null,
    ready: issues.length === 0,
    issues,
  };
}

// The readiness of several artifacts as a Markdown table: driver, suite, commit, engine, whether it
// replays here and what to change first.
export function readinessMarkdown(entries) {
  const cell = (text) =>
    String(text ?? "—")
      .replace(/[\r\n]+/g, " ")
      .replaceAll("|", "&#124;");
  const lines = [
    "| Artifact | Driver | Suite | Commit | Engine | Replays here | To change |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const [file, r] of entries)
    lines.push(
      `| ${cell(file)} | ${cell(r.driver)} | ${cell(r.suite_version)} | ${cell(r.source_commit?.slice(0, 12))} | ${cell(r.engine)} | ${r.ready ? "yes" : "no"} | ${cell(r.issues?.length ? r.issues.join(" ") : "—")} |`,
    );
  return `${lines.join("\n")}\n`;
}

if (isMain(import.meta.url)) {
  const usage =
    "Usage: node --experimental-default-type=module scripts/run_manifest.mjs [--check] [--markdown] REPORT.json[.gz]|TAPE.json[.gz] [...]";
  try {
    const { values, positionals } = parseArgs({
      options: { check: { type: "boolean" }, markdown: { type: "boolean" }, help: { type: "boolean", short: "h" } },
      allowPositionals: true,
    });
    if (values.help) console.log(usage);
    else {
      if (!positionals.length) throw new Error(usage);
      // (several artifacts are checked at once, keyed by path; one that cannot be read is listed with
      // its error and is not ready)
      const all = positionals.map((file) => {
        try {
          return [file, replayReadiness(readJson(file))];
        } catch (error) {
          if (positionals.length === 1 && !values.markdown) throw error;
          return [file, { ready: false, error: error.message, issues: [error.message] }];
        }
      });
      if (values.markdown) process.stdout.write(readinessMarkdown(all));
      else console.log(JSON.stringify(all.length === 1 ? all[0][1] : Object.fromEntries(all), null, 2));
      if (values.check && !all.every(([, readiness]) => readiness.ready)) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
