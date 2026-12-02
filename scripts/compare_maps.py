#!/usr/bin/env python3
"""Review changes in prepared map packs and layers without reading OSM or modifying either directory."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.config import MAPS_DIR, PRESET_BBOXES, closest_preset, parse_bbox, preset_key  # noqa: E402
from jev.osm.map_diff import CHANGE_TYPES, COLLECTION_KEYS, FORMAT, compare_map, geographic_features
from scripts.audit_map_evidence import read_clock
from scripts.map_evolution import PACK_VERSIONS, add_footprint_evidence, add_movement_evidence, open_source, version_at


def select_areas(parser, args):
    if args.all:
        return PRESET_BBOXES
    if not args.area:
        parser.error("choose --all or one or more AREA values")
    areas = {}
    for name in args.area:
        bbox = parse_bbox(name)
        if bbox is None:
            suggestion = closest_preset(name)
            parser.error(
                f"unknown preset or invalid W,S,E,N box {name!r}"
                + (f", did you mean {suggestion}?" if suggestion else "")
            )
        key = preset_key(name)
        area = key if key in PRESET_BBOXES else ",".join(format(coord, ".15g") for coord in bbox)
        areas[area] = bbox
    return areas


def nonnegative(value):
    number = int(value)
    if number < 0:
        raise argparse.ArgumentTypeError("expected a nonnegative number")
    return number


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    areas = parser.add_mutually_exclusive_group()
    areas.add_argument("--all", action="store_true", help="compare every bundled preset")
    areas.add_argument("--area", action="append", metavar="AREA", help="preset name or W,S,E,N, repeatable")
    reference = parser.add_mutually_exclusive_group(required=True)
    reference.add_argument("--against", type=Path, help="reference directory containing prepared artifacts")
    reference.add_argument("--against-ref", help="reference Git commit or ref in this repository")
    current = parser.add_mutually_exclusive_group()
    current.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="current directory (defaults to bundled maps)")
    current.add_argument("--maps-ref", help="current Git commit or ref in this repository")
    parser.add_argument("--against-pack", choices=PACK_VERSIONS, help="pin the reference pack version")
    parser.add_argument("--maps-pack", choices=PACK_VERSIONS, help="pin the current pack version")
    parser.add_argument("--allow-missing-layers", action="store_true", help="treat absent sidecars as omitted")
    parser.add_argument(
        "--layer", action="append", choices=COLLECTION_KEYS, help="artifact kind to compare, repeatable"
    )
    parser.add_argument(
        "--collection",
        action="append",
        choices=[f"{kind}.{group}" for kind, groups in COLLECTION_KEYS.items() for group in groups],
        help="record collection to compare, repeatable",
    )
    parser.add_argument("--edge", help="only compare records referencing this directed edge ID")
    parser.add_argument("--edge-detail", action="store_true", help="include both snapshots of the selected edge")
    parser.add_argument("--coverage", action="store_true", help="compare counts and distance of feature footprints")
    parser.add_argument("--turns", type=read_clock, metavar="DAY@HH:MM", help="compare permitted turns at this clock")
    parser.add_argument("--change", action="append", choices=CHANGE_TYPES, help="change type to report, repeatable")
    parser.add_argument("--format", choices=["text", "json", "geojson"], default="text", help="report format")
    parser.add_argument("--summary", action="store_true", help="omit individual changes from the text or JSON report")
    parser.add_argument(
        "--max-details", type=nonnegative, default=20, metavar="N", help="maximum text change entries per map"
    )
    parser.add_argument("--check", action="store_true", help="exit 1 if the selected comparison finds any changes")
    # argparse interprets a west-negative bbox as an option when it follows a space.
    argv = [
        " " + token if previous == "--area" and token.startswith("-") and "," in token else token
        for previous, token in zip(["", *argv], argv)
    ]
    args = parser.parse_args(argv)
    selected_areas = select_areas(parser, args)
    for directory, ref in ((args.against, args.against_ref), (args.maps_dir, args.maps_ref)):
        if ref is None and not directory.is_dir():
            parser.error(f"{directory} must be an existing directory")
    if args.edge_detail and (not args.edge or len(selected_areas) != 1):
        parser.error("--edge-detail requires --edge and exactly one area")
    if args.summary and args.format == "geojson":
        parser.error("--summary requires a text or JSON report")
    args.collections = {tuple(label.split(".")) for label in args.collection or []}
    collection_kinds = {kind for kind, _ in args.collections}
    if args.layer and not collection_kinds.issubset(args.layer):
        parser.error("--collection must belong to one of the selected layers")
    chosen_kinds = set(args.layer or []) or collection_kinds or set(COLLECTION_KEYS)
    args.kinds = [kind for kind in COLLECTION_KEYS if kind in chosen_kinds]
    return args, selected_areas


def describe(change):
    kind, collection = change["artifact"], change["collection"]
    scope = f"{kind}.{collection}" if collection else kind
    change_type = change["type"]
    if change_type == "artifact":
        old, new = change["before"], change["after"]
        return f"{scope} {old['file'] or old['status']} -> {new['file'] or new['status']}"
    if change_type == "reordered":
        return f"{scope} reordered ({change['matched']} matched records)"
    identity = ", ".join(f"{k}={v[0] if k == 'pts' else v}" for k, v in change.get("key", {}).items())
    fields = ", ".join(item["path"] for item in change.get("fields", []))
    return " ".join(filter(None, (scope, change_type, identity, fields)))


def render_text(reports, summary, limit):
    for report in reports:
        count = sum(report["counts"].values())
        verdict = "" if report["valid"] else " (audit failed)"
        print(f"{report['area']}: {count} change{'s' if count != 1 else ''}{verdict}")
        for collection, counts in report["collections"].items():
            print(f"  {collection}: " + ", ".join(f"{count} {kind}" for kind, count in counts.items()))
        for feature, values in (report.get("coverage") or {}).items():
            delta = values["delta"]
            if delta is None:
                print(f"  {feature} coverage unavailable")
            elif any(delta.values()):
                print(
                    f"  {feature} coverage {delta['footprints']:+d} footprints, "
                    f"{delta['directed_edges']:+d} directed edges, {delta['directed_span_m']:+.2f} m"
                )
        if report.get("error"):
            print(f"  {report['error']}")
        if edge := report.get("edge_detail"):
            for side in ("before", "after"):
                if snapshot := edge[side]:
                    counts = f"{len(snapshot['lanes'])} lanes, {len(snapshot['footprints'])} footprints"
                    print(f"  edge {edge['id']} {side}: {counts}")
                else:
                    print(f"  edge {edge['id']} {side}: unavailable")
        if moves := report.get("movement_changes"):
            description = ", ".join(f"{count} {kind}" for kind, count in moves.get("counts", {}).items())
            fallback = "unchanged" if moves["status"] == "available" else "unavailable"
            print(f"  turns at {moves['clock']}: {description or fallback}")
        for side in ("reference", "current"):
            for artifact in report[side]:
                if artifact["status"] in {"invalid", "missing"}:
                    print(f"  {side} {artifact['status']} {artifact['file']}")
                    for issue in artifact["issues"][:limit]:
                        print(f"    {issue['path']} {issue['message']}")
                    hidden = len(artifact["issues"]) - limit
                    if hidden > 0:
                        print(f"    {hidden} more issues (--format json lists all)")
        if summary:
            continue
        for change in report["changes"][:limit]:
            print(f"  {describe(change)}")
        if count > limit:
            print(f"  {count - limit} more changes (--format json lists all)")


def main(argv=None):
    args, areas = arguments(sys.argv[1:] if argv is None else argv)
    reports, features = [], []
    extra_layers = set(COLLECTION_KEYS) - {"pack"} if args.coverage or args.edge_detail else set()
    if args.turns:
        extra_layers.add("restrictions")
    layers = set(args.kinds).union(extra_layers) - {"pack"}
    try:
        with ExitStack() as stack:
            reference, old_source = open_source(
                stack, args.against, args.against_ref, areas.values(), args.against_pack, layers
            )
            current, new_source = open_source(
                stack, args.maps_dir, args.maps_ref, areas.values(), args.maps_pack, layers
            )
            for area, bbox in areas.items():
                report, before, after = compare_map(
                    area,
                    bbox,
                    reference,
                    current,
                    kinds=args.kinds,
                    collections=args.collections,
                    change_types=args.change or CHANGE_TYPES,
                    edge=args.edge,
                    reference_version=version_at(reference, bbox, args.against_pack, args.against_ref is not None),
                    current_version=version_at(current, bbox, args.maps_pack, args.maps_ref is not None),
                    allow_missing_layers=args.allow_missing_layers,
                    additional_layers=extra_layers,
                )
                if args.coverage or args.edge_detail:
                    add_footprint_evidence(report, before, after, args.edge, args.edge_detail, args.coverage)
                if args.turns:
                    limit = 0 if args.summary else args.max_details
                    add_movement_evidence(report, before, after, args.turns, args.edge, limit)
                reports.append(report)
                if args.format == "geojson":
                    features.extend(geographic_features(area, report["changes"], before, after))
    except subprocess.CalledProcessError as error:
        reason = error.stderr.decode(errors="replace").strip() if error.stderr else str(error)
        print(f"compare_maps: could not read Git source: {reason}", file=sys.stderr)
        return 2
    except (OSError, subprocess.TimeoutExpired) as error:
        print(f"compare_maps: could not read sources: {error}", file=sys.stderr)
        return 2
    counts = Counter()
    for report in reports:
        counts.update(report["counts"])
    valid = all(report["valid"] for report in reports)
    if args.format == "text":
        for side, source in (("reference", old_source), ("current", new_source)):
            if "commit" in source:
                print(f"{side} commit {source['commit']}")
        render_text(reports, args.summary, args.max_details)
    else:
        if args.summary or args.format == "geojson":
            for report in reports:
                del report["changes"]
        payload = {"format": FORMAT, "valid": valid, "counts": dict(counts), "maps": reports}
        if args.against_ref or args.maps_ref:
            payload["sources"] = {"reference": old_source, "current": new_source}
        if args.format == "geojson":
            payload.update(type="FeatureCollection", features=features)
        print(json.dumps(payload, indent=2, allow_nan=False))
    return int(not valid or (args.check and bool(counts)))


if __name__ == "__main__":
    sys.exit(main())
