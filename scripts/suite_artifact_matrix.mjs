// Reviews one saved run report or recording against the suite definition it declares, and lists
// what disagrees.
import { CUSTOM_SUITE, LEGACY_SUITE } from "../static/js/bench/suite-version.js";
import { canonicalJson, RECORDING_FORMAT } from "../static/js/brain/recording.js";
import { arenaSuiteIssues, benchSuiteIssues } from "./canonical_suite.mjs";
import { LOCAL_RECORDING_FORMAT } from "./local_recording.mjs";
import { isCommit, isFingerprint, isRecord } from "./recording_artifacts.mjs";
import { benchSelectionIssue } from "./run_manifest.mjs";

const same = (left, right) => canonicalJson(left) === canonicalJson(right);

// Tape results are a dictionary. Route order comes from the selection in the manifest.
function tapeResults(results, suite, issues, selectionValid) {
  if (!isRecord(results)) {
    issues.push("results");
    return [];
  }
  const idField = suite?.kind === "bench" ? "id" : "challenge";
  const keys = Object.keys(results);
  if (suite && keys.some((id) => results[id]?.[idField] !== id)) issues.push("results.keys");
  if (suite?.kind !== "bench" || !selectionValid) return Object.values(results);
  const selected = new Set(suite.ids);
  return [...suite.ids.filter((id) => Object.hasOwn(results, id)), ...keys.filter((id) => !selected.has(id))].map(
    (id) => results[id],
  );
}

export function reviewArtifact(artifact, definitions) {
  if (!isRecord(artifact)) throw new Error("Expected a run report or recording object.");
  const tape = [RECORDING_FORMAT, LOCAL_RECORDING_FORMAT].includes(artifact.format);
  const envelope = tape ? artifact.header : artifact;
  if (!isRecord(envelope)) throw new Error("Expected a recording with a header.");

  const { manifest, suite_target: target, suite_version: label } = envelope;
  const suite = manifest?.suite;
  const maps = manifest?.maps;
  const config = tape ? envelope.bench : envelope.config;
  const heldout = Boolean(config?.heldout || suite?.config?.heldout);
  if (!heldout && !tape && !Array.isArray(artifact.results)) throw new Error("Expected a run report with results.");
  const label_issues = [];
  const manifest_issues = [];
  const known = (version) => typeof version === "string" && Object.hasOwn(definitions, version);
  const numbered = known(label);
  if (label !== undefined && !numbered && ![CUSTOM_SUITE, LEGACY_SUITE].includes(label))
    label_issues.push("suite_version is unknown");
  if (target !== undefined && !known(target)) label_issues.push("suite_target is unknown");
  if (target !== undefined && numbered && target !== label)
    label_issues.push("suite_target disagrees with suite_version");
  if (manifest?.format === "jev-run-manifest/2" && (label === undefined || label === LEGACY_SUITE))
    label_issues.push("version 2 manifest needs a numbered or custom label");
  if (manifest?.format === "jev-run-manifest/1" && label !== undefined)
    label_issues.push("version 1 manifest predates suite labels");
  if (manifest && manifest.suite_version !== label) label_issues.push("manifest.suite_version disagrees");

  // Check the tuned selection before using its IDs as keys in a tape.
  let selectionIssue;
  if (!heldout && suite?.kind === "bench") {
    const generated = suite.generated_ids ?? (manifest.format === "jev-run-manifest/1" ? suite.ids : undefined);
    selectionIssue = benchSelectionIssue(suite, generated);
    if (selectionIssue) manifest_issues.push(`manifest.suite.${selectionIssue.field}`);
  }
  // On the held-out panel the review reads only declared aggregate membership and fingerprints.
  const results = heldout
    ? null
    : tape
      ? tapeResults(artifact.results, suite, manifest_issues, !selectionIssue)
      : artifact.results;
  if (results?.some((row) => !isRecord(row))) manifest_issues.push("results");
  if (results?.some((row) => isRecord(row) && row.suite_version !== label))
    label_issues.push("result suite_version disagrees or is missing");

  if (manifest != null) {
    if (!["jev-run-manifest/1", "jev-run-manifest/2"].includes(manifest.format))
      manifest_issues.push("manifest.format");
    if (
      !isRecord(maps) ||
      !Object.keys(maps).length ||
      Object.values(maps).some((map) => !isFingerprint(map?.fingerprint))
    )
      manifest_issues.push("manifest.maps");
    if (!["bench", "arena"].includes(suite?.kind) || (heldout && suite.kind !== "bench"))
      manifest_issues.push("manifest.suite.kind");
    if (suite?.kind === "bench") {
      if (!isRecord(suite.config)) manifest_issues.push("manifest.suite.config");
      if (manifest.format === "jev-run-manifest/2" && !isFingerprint(suite.route_sha))
        manifest_issues.push("manifest.suite.route_sha");
      if (config && !same(config, suite.config)) manifest_issues.push(tape ? "header.bench" : "config");
      if (isRecord(maps) && (Object.keys(maps).length !== 1 || !Object.hasOwn(maps, suite.config?.map)))
        manifest_issues.push("manifest.maps");
      if (tape && envelope.map_sha !== undefined && envelope.map_sha !== maps?.[suite.config?.map]?.fingerprint)
        manifest_issues.push("header.map_sha");
    } else if (suite?.kind === "arena") {
      if (!isRecord(suite.drives)) manifest_issues.push("manifest.suite.drives");
      if (
        manifest.format === "jev-run-manifest/2" &&
        results?.some((row) => !Number.isSafeInteger(row?.version) || row.version < 1)
      )
        manifest_issues.push("results.authored_version");
      const set = tape ? envelope.arena?.set : envelope.summary?.set;
      if (set !== undefined && set !== suite.set) manifest_issues.push(tape ? "header.arena.set" : "summary.set");
      const ids = tape ? envelope.arena?.ids : undefined;
      if (ids !== undefined && (!Array.isArray(ids) || !same(ids.toSorted(), Object.keys(suite.drives ?? {}).sort())))
        manifest_issues.push("header.arena.ids");
      if (tape && envelope.maps !== undefined && isRecord(maps) && !same(envelope.maps, mapFingerprints(maps)))
        manifest_issues.push("header.maps");
    }
  } else if (numbered) label_issues.push("numbered suite needs a manifest");

  const compatibility = Object.values(definitions).map((definition) => {
    const version = definition.version;
    if (!manifest || manifest_issues.length) return { version, status: "unavailable", fields: [] };
    const fingerprints = mapFingerprints(maps);
    const issues =
      suite.kind === "arena"
        ? arenaSuiteIssues({ ...suite, maps: fingerprints }, results, definition)
        : benchSuiteIssues({ ...suite, map_sha: fingerprints[suite.config.map] }, results, definition, {
            aggregateOnly: heldout,
          });
    const absentRouteFingerprint =
      suite.kind === "bench" && manifest.format === "jev-run-manifest/1" && suite.route_sha === undefined;
    const fields = new Set(
      issues.filter(({ path }) => path !== "route_sha" || !absentRouteFingerprint).map(({ path }) => path),
    );
    if (suite.only) fields.add("manifest.suite.only");
    if (artifact.stopped) fields.add("stopped");
    if (suite.kind === "bench") {
      const generated = suite.generated_ids ?? (manifest.format === "jev-run-manifest/1" ? suite.ids : null);
      if (heldout ? generated?.length !== suite.ids?.length || !Array.isArray(generated) : !same(generated, suite.ids))
        fields.add("manifest.suite.generated_ids");
      if (heldout && !Array.isArray(suite.ids)) fields.add("manifest.suite.ids");
    }
    const status = fields.size ? "differs" : absentRouteFingerprint ? "unavailable" : "matches";
    if (absentRouteFingerprint) fields.add("route_sha");
    return { version, status, fields: [...fields] };
  });
  if (numbered && compatibility.find(({ version }) => version === label)?.status !== "matches")
    label_issues.push("declared suite has no matching inputs");

  return {
    artifact: tape ? "tape" : "report",
    kind: suite?.kind === "arena" ? "arena" : suite?.kind === "bench" ? (heldout ? "held-out" : "tuned") : null,
    scope: heldout ? "manifest-only" : "manifest-and-membership",
    declared: label ?? LEGACY_SUITE,
    target: target ?? null,
    manifest: manifest?.format ?? null,
    source_commit: isCommit(manifest?.source_commit) ? manifest.source_commit : null,
    source_dirty: typeof manifest?.source_dirty === "boolean" ? manifest.source_dirty : null,
    label_issues,
    manifest_issues,
    compatibility,
  };
}

const mapFingerprints = (maps) => Object.fromEntries(Object.entries(maps).map(([id, map]) => [id, map?.fingerprint]));
