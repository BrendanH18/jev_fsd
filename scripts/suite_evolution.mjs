// Review numbered suite declarations and saved provenance without rebuilding or driving routes.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { canonicalJson } from "../static/js/brain/recording.js";
import { WEATHER } from "../static/js/sim/weather.js";
import { activeSuite, SUITES } from "./canonical_suite.mjs";
import { isMain } from "./cli_tools.mjs";
import {
  isCommit,
  isFingerprint,
  isId,
  isRecord,
  readArtifactJson,
  readRecordingJson,
} from "./recording_artifacts.mjs";
import { checkoutGitEnvironment } from "./run_manifest.mjs";
import { reviewArtifact } from "./suite_artifact_matrix.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const SUITE_DIR = "data/suites";
const same = (left, right) => canonicalJson(left) === canonicalJson(right);
const versionNumber = (value) => {
  const n = typeof value === "string" && /^v[1-9][0-9]*$/.test(value) ? Number(value.slice(1)) : NaN;
  return Number.isSafeInteger(n) ? n : NaN;
};
const sortedVersions = (versions) => versions.sort((a, b) => versionNumber(a) - versionNumber(b));
const integer = (value, min = 0) => Number.isSafeInteger(value) && value >= min;

function membership(before, after) {
  const old = new Set(before);
  const next = new Set(after);
  return {
    added: after.filter((item) => !old.has(item)),
    removed: before.filter((item) => !next.has(item)),
  };
}

const changed = ({ added, removed }) => added.length > 0 || removed.length > 0;
const fieldsChanged = (before, after) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .sort()
    .flatMap((field) =>
      same(before[field], after[field]) ? [] : [{ field, before: before[field] ?? null, after: after[field] ?? null }],
    );
const heldoutSize = ({ seeds, count }) => ({
  seed_count: seeds.length,
  routes_per_seed: count,
  route_count: seeds.length * count,
});

export function suiteTransition(before, after) {
  const old = before.bench;
  const next = after.bench;
  const arena = membership(Object.keys(before.arena.drives).sort(), Object.keys(after.arena.drives).sort());
  const maps = membership(Object.keys(before.maps).sort(), Object.keys(after.maps).sort());
  const tuned = membership(old.ids, next.ids);
  const removed = new Set(tuned.removed);
  const added = new Set(tuned.added);
  const reordered = !same(
    old.ids.filter((id) => !removed.has(id)),
    next.ids.filter((id) => !added.has(id)),
  );
  const heldout = {
    changed: !same(old.heldout.seeds, next.heldout.seeds) || old.heldout.count !== next.heldout.count,
    before: heldoutSize(old.heldout),
    after: heldoutSize(next.heldout),
  };
  const input_identity = {
    maps: fieldsChanged(before.maps, after.maps).filter(
      ({ field }) => Object.hasOwn(before.maps, field) && Object.hasOwn(after.maps, field),
    ),
    arena: Object.keys(before.arena.drives)
      .sort()
      .flatMap((id) => {
        if (!Object.hasOwn(after.arena.drives, id)) return [];
        const fields = fieldsChanged(before.arena.drives[id], after.arena.drives[id]);
        return fields.length ? [{ id, fields }] : [];
      }),
    route_fingerprints: fieldsChanged(
      { tuned: old.route_sha, heldout: old.heldout.route_sha },
      { tuned: next.route_sha, heldout: next.heldout.route_sha },
    ),
  };
  const conditions = {
    config: fieldsChanged(old.config, next.config),
    weathers: membership(old.weathers.toSorted(), next.weathers.toSorted()),
  };
  const categories = [];
  if (Object.values(input_identity).some((group) => group.length)) categories.push("input-identity");
  if ([arena, maps, tuned].some(changed) || reordered || heldout.changed) categories.push("roster");
  if (conditions.config.length || changed(conditions.weathers)) categories.push("conditions");
  return {
    from: before.version,
    to: after.version,
    classification: categories.length
      ? "declared-input-change"
      : before.defined_from === after.defined_from
        ? "no-change"
        : "source-only",
    categories,
    defined_from: { before: before.defined_from, after: after.defined_from },
    input_identity,
    roster: { arena, maps, tuned: { ...tuned, reordered }, heldout },
    conditions,
  };
}

function definitionSummary(definition) {
  return {
    version: definition.version,
    defined_from: definition.defined_from,
    arena_drives: Object.keys(definition.arena.drives).length,
    maps: Object.keys(definition.maps).length,
    tuned_routes: definition.bench.ids.length,
    heldout: heldoutSize(definition.bench.heldout),
    weathers: definition.bench.weathers,
  };
}

const distinct = (items, test) =>
  Array.isArray(items) && items.length > 0 && items.every(test) && new Set(items).size === items.length;

function definitionIssues(definition, version) {
  const issues = [];
  const require = (ok, message) => {
    if (!ok) issues.push(message);
  };
  const shape = (value, keys, path) => {
    if (!isRecord(value)) {
      issues.push(`${path} must be an object`);
      return false;
    }
    if (Object.keys(value).some((key) => !keys.includes(key))) issues.push(`${path} contains unknown fields`);
    return true;
  };
  if (!shape(definition, ["version", "defined_from", "arena", "maps", "bench"], "definition")) return issues;
  const { defined_from, maps, arena, bench } = definition;
  require(definition.version === version, `version must be ${version}`);
  require(isCommit(defined_from), "defined_from must be a full lowercase commit SHA");

  const mapIds = isRecord(maps) ? Object.keys(maps) : [];
  const knownMap = (id) => isId(id) && mapIds.includes(id);
  require(mapIds.length &&
    mapIds.every((id) => isId(id) && isFingerprint(maps[id])), "maps need map IDs and fingerprints");
  if (shape(arena, ["drives"], "arena")) {
    const drives = isRecord(arena.drives) ? Object.entries(arena.drives) : [];
    const usedMaps = new Set();
    require(drives.length, "arena.drives needs a nonempty roster");
    for (const [id, drive] of drives) {
      if (!shape(drive, ["map", "seed", "version"], `arena.drives.${id}`)) continue;
      require(isId(id) && knownMap(drive.map), `arena.drives.${id} needs an ID and a declared map`);
      require(integer(drive.seed) &&
        integer(drive.version, 1), `arena.drives.${id} needs a valid seed and authored version`);
      usedMaps.add(drive.map);
    }
    require(mapIds.every((id) => usedMaps.has(id)), "every declared map must occur on the arena roster");
  }
  if (!shape(bench, ["config", "weathers", "ids", "route_sha", "heldout"], "bench")) return issues;
  const { config, ids, heldout } = bench;
  if (shape(config, ["map", "features", "mode", "count", "seed", "npcs"], "bench.config")) {
    require(knownMap(config.map), "bench.config.map must refer to a declared map");
    require(["bare", "city"].includes(config.features), "bench.config.features must be bare or city");
    require(config.mode === "lockstep", "bench.config.mode must be lockstep");
    require(integer(config.count, 1) &&
      integer(config.seed) &&
      integer(config.npcs), "bench.config needs valid count, seed and npcs");
    require(Array.isArray(ids) &&
      ids.length === config.count &&
      ids.every(
        (id, index) => id === `s${config.seed}-${index + 1}`,
      ), "bench.ids must list the ordered generated IDs for bench.config.seed and count");
  }
  require(distinct(
    bench.weathers,
    (weather) => isId(weather) && Object.hasOwn(WEATHER, weather),
  ), "bench.weathers needs distinct supported weather names");
  require(isFingerprint(bench.route_sha), "bench.route_sha must be a fingerprint");
  if (shape(heldout, ["seeds", "count", "route_sha"], "bench.heldout")) {
    require(distinct(heldout.seeds, (seed) => integer(seed)) &&
      !heldout.seeds.includes(config?.seed), "bench.heldout.seeds needs distinct seeds apart from the tuned seed");
    require(integer(heldout.count, 1) &&
      Number.isSafeInteger(
        heldout.seeds?.length * heldout.count,
      ), "bench.heldout.count must yield a valid aggregate route count");
    require(isFingerprint(heldout.route_sha), "bench.heldout.route_sha must be a fingerprint");
  }
  return issues;
}

const numberedFiles = (paths) => paths.filter((name) => /^v.*\.json$/.test(name));
const suitePath = (file) => `${SUITE_DIR}/${file}`;

export function preflightSuite({ base, draft, root = ROOT, definitions = SUITES, active = activeSuite }) {
  const env = checkoutGitEnvironment();
  const gitOptions = { cwd: root, env, stdio: ["ignore", "pipe", "ignore"] };
  const git = (...args) => execFileSync("git", args, gitOptions);
  const ancestor = (older, newer) =>
    spawnSync("git", ["merge-base", "--is-ancestor", older, newer], gitOptions).status === 0;
  let commit;
  try {
    commit = git("rev-parse", "--verify", "--end-of-options", `${base}^{commit}`).toString().trim();
  } catch (error) {
    throw new Error(`Cannot resolve the published base "${base}" in this checkout.`, { cause: error });
  }
  const files = numberedFiles(readdirSync(join(root, SUITE_DIR)));
  const published = numberedFiles(git("ls-tree", "--name-only", "-z", `${commit}:${SUITE_DIR}`).toString().split("\0"));
  if (!published.includes("v1.json")) throw new Error("Base needs the published numbered definitions.");

  const issues = [];
  const archived = new Map();
  for (const file of published) {
    const bytes = git("show", `${commit}:${suitePath(file)}`);
    archived.set(file.slice(0, -5), JSON.parse(bytes.toString()));
    if (!files.includes(file)) issues.push(`${suitePath(file)} is missing`);
    else if (!readFileSync(join(root, suitePath(file))).equals(bytes))
      issues.push(`${suitePath(file)} changes a published definition`);
  }

  const validNames = files.filter((file) => Number.isFinite(versionNumber(file.slice(0, -5))));
  for (const file of files.filter((file) => !validNames.includes(file)))
    issues.push(`${suitePath(file)} needs a numbered filename`);
  const versions = sortedVersions(validNames.map((file) => file.slice(0, -5)));
  if (versions.some((version, index) => versionNumber(version) !== index + 1))
    issues.push("Numbered suite files must form a continuous sequence from v1");
  if (!same(versions, sortedVersions(Object.keys(definitions))))
    issues.push("Numbered files and the Node registry disagree");
  const latest = versions.at(-1);
  if (active?.version !== latest || !same(active, definitions[latest]))
    issues.push("The Node active suite must be the newest numbered definition");
  const working = new Map();
  for (const version of versions) {
    const path = suitePath(`${version}.json`);
    const definition = readArtifactJson(join(root, path));
    working.set(version, definition);
    issues.push(...definitionIssues(definition, version).map((message) => `${path}: ${message}`));
    if (!same(definition, definitions[version])) issues.push(`${path} disagrees with the Node registry entry`);
  }

  const additions = versions.filter((version) => !published.includes(`${version}.json`));
  if (additions.length > 1 || (draft !== undefined && additions.length))
    issues.push("Preflight one successor at a time, either as a draft or in the numbered registry");
  const previousVersion = sortedVersions([...archived.keys()]).at(-1);
  const successorVersion = `v${versionNumber(previousVersion) + 1}`;
  const previous = archived.get(previousVersion);
  const next = draft === undefined ? working.get(additions[0]) : draft;
  let transition = null;
  if (draft !== undefined || next !== undefined) {
    const invalid = definitionIssues(next, successorVersion);
    if (draft !== undefined) issues.push(...invalid.map((message) => `Draft: ${message}`));
    if (previous && !definitionIssues(previous, previousVersion).length && !invalid.length) {
      transition = suiteTransition(previous, next);
      if (next.defined_from === previous.defined_from || !ancestor(previous.defined_from, next.defined_from))
        issues.push("Successor defined_from must advance to a Git commit descended from the previous source");
      for (const { id, fields } of transition.input_identity.arena) {
        const old = previous.arena.drives[id];
        const current = next.arena.drives[id];
        if (current.version < old.version) issues.push(`arena.drives.${id}.version regressed`);
        else if (current.version === old.version && fields.some(({ field }) => ["map", "seed"].includes(field)))
          issues.push(`arena.drives.${id}.version did not advance with the authored inputs`);
      }
    }
  }
  return { base: commit, active: active?.version ?? null, versions, transition, issues };
}

const USAGE = `Usage: node --experimental-default-type=module scripts/suite_evolution.mjs COMMAND
  history
  artifacts [--check] REPORT_OR_TAPE.json[.gz] [...]
  preflight --base REF [--draft FILE.json]`;

function main([command, ...argv]) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      base: { type: "string" },
      draft: { type: "string" },
      check: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help || ["--help", "-h"].includes(command)) {
    console.log(USAGE);
    return;
  }
  const versions = sortedVersions(Object.keys(SUITES)).map((version) => SUITES[version]);
  let report;
  let failed = false;
  if (command === "history" && !argv.length)
    report = {
      active: activeSuite.version,
      versions: versions.map(definitionSummary),
      transitions: versions.slice(1).map((version, index) => suiteTransition(versions[index], version)),
    };
  else if (command === "artifacts" && !values.base && !values.draft && positionals.length) {
    if (new Set(positionals).size !== positionals.length) throw new Error("Name each artifact once.");
    report = positionals.map((file) => {
      try {
        return { file, ...reviewArtifact(readRecordingJson(file), SUITES) };
      } catch (error) {
        return { file, error: error.message };
      }
    });
    failed = values.check && report.some((row) => row.error || row.label_issues.length || row.manifest_issues.length);
  } else if (command === "preflight" && values.base && !values.check && !positionals.length) {
    report = preflightSuite({
      base: values.base,
      draft: values.draft === undefined ? undefined : readArtifactJson(values.draft),
    });
    failed = report.issues.length > 0;
  } else throw new Error(USAGE);
  console.log(JSON.stringify(report, null, 2));
  if (failed) process.exitCode = 1;
}

if (isMain(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
