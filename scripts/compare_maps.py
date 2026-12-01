#!/usr/bin/env python3
"""Review changes in prepared map packs and layers without reading OSM or modifying either directory."""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.config import MAPS_DIR, PRESET_BBOXES, closest_preset, parse_bbox, preset_key  # noqa: E402
from jev.osm.map_diff import CHANGE_TYPES, COLLECTION_KEYS, FORMAT, compare_map, geographic_features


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
    parser.add_argument("--against", required=True, type=Path, help="reference directory containing prepared artifacts")
    parser.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="current directory (defaults to bundled maps)")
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
    for directory in (args.against, args.maps_dir):
        if not directory.is_dir():
            parser.error(f"{directory} must be an existing directory")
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
    for area, bbox in areas.items():
        report, before, after = compare_map(
            area,
            bbox,
            args.against,
            args.maps_dir,
            kinds=args.kinds,
            collections=args.collections,
            change_types=args.change or CHANGE_TYPES,
            edge=args.edge,
        )
        reports.append(report)
        if args.format == "geojson":
            features.extend(geographic_features(area, report["changes"], before, after))
    counts = Counter()
    for report in reports:
        counts.update(report["counts"])
    valid = all(report["valid"] for report in reports)
    if args.format == "text":
        render_text(reports, args.summary, args.max_details)
    else:
        if args.summary or args.format == "geojson":
            for report in reports:
                del report["changes"]
        payload = {"format": FORMAT, "valid": valid, "counts": dict(counts), "maps": reports}
        if args.format == "geojson":
            payload.update(type="FeatureCollection", features=features)
        print(json.dumps(payload, indent=2, allow_nan=False))
    return int(not valid or (args.check and bool(counts)))


if __name__ == "__main__":
    sys.exit(main())
