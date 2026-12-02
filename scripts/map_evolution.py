"""Frozen inputs and driving impact for the prepared map comparison."""

from __future__ import annotations

import os
import subprocess
from collections import Counter, defaultdict
from dataclasses import asdict
from pathlib import Path
from tempfile import TemporaryDirectory

from jev.config import PROJECT_ROOT
from jev.osm.audit import LAYER_VERSIONS
from jev.osm.audit_schema import Array, LAYER_SCHEMAS
from jev.osm.fetch import cache_key
from jev.osm.pack import PACK_VERSION
from jev.routing import Router
from scripts.audit_map_evidence import clock_turns, feature_coverage, footprints, format_clock, turn_geometry

PACK_VERSIONS = tuple(dict.fromkeys((PACK_VERSION, "6", "5")))
FEATURES_BY_LAYER = {
    "bridges": ("bridge",),
    "buslanes": ("bus_lane",),
    "calming": ("calming", "crossing_table"),
    "contraflow": ("contraflow",),
    "crossings": ("crosswalk", "pedestrian_crossover"),
    "driveways": ("driveway",),
    "parks": ("park_edge", "water_edge"),
    "rail": ("rail_crossing",),
    "restrictions": ("turn_restriction", "red_turn_ban"),
    "scrambles": ("scramble",),
    "transit": ("transit_stop",),
    "zones": ("playground_zone", "school_zone"),
}


def git(*args, env=None):
    return subprocess.run(
        ["git", "-C", str(PROJECT_ROOT), *args], check=True, capture_output=True, env=env, timeout=30
    ).stdout


def open_source(stack, folder, revision, bounds, pack_version, layers):
    if revision is None:
        return folder, {"kind": "directory"}
    # A Git hook may point these commands at an unrelated checkout.
    excluded = git("rev-parse", "--local-env-vars").decode().splitlines()
    env = {name: value for name, value in os.environ.items() if name not in excluded}
    env.update(GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1")
    commit = git("rev-parse", "--verify", "--end-of-options", f"{revision}^{{commit}}", env=env).decode().strip()
    folder = Path(stack.enter_context(TemporaryDirectory()))
    names = set()
    versions = (pack_version,) if pack_version else PACK_VERSIONS
    for bbox in bounds:
        key = cache_key(bbox)
        names.update(f"{key}.v{version}.pack.json" for version in versions)
        names.update(f"{key}.v{version}.pack.layers-pending" for version in versions)
        names.update(f"{key}.{layer}.v{version}.json" for layer in layers for version in LAYER_VERSIONS[layer])
    tree = git("ls-tree", "-rz", commit, "--", "data/maps/", env=env)
    for entry in tree.split(b"\0"):
        if not entry:
            continue
        info, _, path = entry.partition(b"\t")
        name = path.decode("utf-8", errors="surrogateescape").removeprefix("data/maps/")
        if name in names:
            mode, _, blob = info.decode().split()
            if mode not in {"100644", "100755"}:
                raise OSError(f"{commit}:{name} has unsupported Git file mode {mode}")
            (folder / name).write_bytes(git("cat-file", "blob", blob, env=env))
    return folder, {"kind": "git", "commit": commit}


def version_at(folder, bbox, selected, archived):
    if selected is not None:
        return selected
    if archived:
        key = cache_key(bbox)
        for version in PACK_VERSIONS:
            if (folder / f"{key}.v{version}.pack.json").is_file():
                return version
    return PACK_VERSION


def unavailable(artifacts):
    return {artifact["kind"] for artifact in artifacts if artifact["status"] in {"missing", "invalid"}}


def footprint_side(data, artifacts, edge=None):
    failed = unavailable(artifacts)
    if "pack" not in data or "import" in failed:
        return None, None
    # An omitted layer contributes no saved records. Missing and invalid layers carry unknown
    # coverage, including when an older file was readable beneath a corrupt preferred version.
    inputs = {
        layer: {field: [] for field, rule in schema.required.items() if isinstance(rule, Array)}
        for layer, schema in LAYER_SCHEMAS.items()
    }
    inputs.update({kind: item for kind, item in data.items() if kind not in failed})
    locations = footprints(inputs)
    if edge:
        locations = {edge: locations.get(edge, [])}
    values = feature_coverage(locations)
    for layer in failed:
        for feature in FEATURES_BY_LAYER.get(layer, ()):
            values[feature] = None
    return locations, values


def coverage_delta(a, b):
    if a is None or b is None:
        return None
    result = {}
    for feature, left in a.items():
        right = b[feature]
        delta = (
            {key: round(right[key] - value, 2) for key, value in left.items()}
            if left is not None and right is not None
            else None
        )
        result[feature] = {"before": left, "after": right, "delta": delta}
    return result


def edge_side(pack, edge, locations):
    if locations is None:
        return None
    record = next((record for record in pack["edges"] if record["id"] == edge), None)
    if record is None:
        return None
    return {
        "record": record,
        "lanes": sorted((lane for lane in pack["lanes"] if lane["edge"] == edge), key=lambda lane: lane["idx"]),
        "footprints": [asdict(location) for location in locations.get(edge, ())],
    }


def add_footprint_evidence(report, before, after, edge, detail, compare_coverage):
    locations, a = footprint_side(before, report["reference"], edge)
    updated, b = footprint_side(after, report["current"], edge)
    cov = coverage_delta(a, b)
    if compare_coverage:
        report["coverage"] = cov
    if detail:
        left = edge_side(before.get("pack"), edge, locations)
        right = edge_side(after.get("pack"), edge, updated)
        if locations is not None and updated is not None and left is None and right is None:
            report.update(valid=False, error=f"unknown directed edge {edge!r}")
        old = set(locations.get(edge, ())) if locations is not None else set()
        new = set(updated.get(edge, ())) if updated is not None else set()
        known = {feature for feature, value in (cov or {}).items() if value["delta"] is not None}
        report["edge_detail"] = {
            "id": edge,
            "before": left,
            "after": right,
            "added_footprints": [asdict(site) for site in sorted(new - old) if site.feature in known],
            "removed_footprints": [asdict(site) for site in sorted(old - new) if site.feature in known],
        }


def movements(data, artifacts, clock, edge):
    if "pack" not in data or unavailable(artifacts) & {"pack", "import", "restrictions"}:
        return None
    geometry = turn_geometry(Router(data["pack"]))
    rules = defaultdict(list)
    for restriction in data.get("restrictions", {}).get("restrictions", ()):
        rules[restriction["from"]].append(restriction)
    if edge:
        geometry = {edge: geometry[edge]} if edge in geometry else {}
    return {
        (source, target): move
        for source, entries in clock_turns(geometry, rules, clock).items()
        for target, move in entries.items()
    }


def add_movement_evidence(report, before, after, clock, edge, limit):
    old = movements(before, report["reference"], clock, edge)
    new = movements(after, report["current"], clock, edge)
    value = {"clock": format_clock(clock), "status": "unavailable"}
    report["movement_changes"] = value
    if old is None or new is None:
        return
    counts = Counter()
    examples = []
    for key in sorted(old.keys() | new.keys()):
        a, b = old.get(key), new.get(key)
        if bool(a and a["allowed"]) == bool(b and b["allowed"]):
            continue
        if b and b["allowed"]:
            change = "opened" if a else "added"
        else:
            change = "blocked" if b else "removed"
        counts[change] += 1
        if len(examples) < limit:
            examples.append({"from_edge": key[0], "to_edge": key[1], "type": change, "before": a, "after": b})
    value.update(status="available", counts=dict(counts), movements=examples)
