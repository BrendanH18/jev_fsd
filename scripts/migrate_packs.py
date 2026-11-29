#!/usr/bin/env python3
"""Upgrade committed v5 map packs to v6 without new OSM data.

v6 fixes the asphalt of two-way streets with more lanes one way than the other: the lanes already
ran right of the centerline (oncoming lanes to its left), but the asphalt was centered on it, so
the outer lane on the wider side ran past the curb and curbside posts stood in it. This recomputes
each two-way edge's asphalt from its width, lanes, lane width and parking (`asphalt_span`, as a
fresh build does), then moves the signal and stop lines whose setback depends on the widest
crossing road's asphalt. Everything else in the pack is unchanged.

    uv run scripts/migrate_packs.py            # every data/maps/*.v5.pack.json
    uv run scripts/migrate_packs.py --check    # report what would change, write nothing
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev import geometry as g  # noqa: E402
from jev.config import MAPS_DIR  # noqa: E402
from jev.osm.cache import decode_json, write_json  # noqa: E402
from jev.osm.controls import CROSSWALK_CLEARANCE_M, CURB_CLEARANCE_M, STOP_LINE_SETBACK_M  # noqa: E402
from jev.osm.graph import asphalt_span  # noqa: E402

FROM_VERSION = "5"
TO_VERSION = "6"
MATCH_M = 0.015  # a stored line within rounding of the setback formula was placed by it


def crossing_half_widths(pack: dict) -> dict:
    """Per edge id: half the asphalt width of the widest other road at its end vertex (as
    `controls._crossing_half_width` computes it during a build)."""
    at = {}
    for e in pack["edges"]:
        at.setdefault(e["to"], []).append(e)
        at.setdefault(e["from"], []).append(e)
    out = {}
    for e in pack["edges"]:
        widest = 0.0
        for other in at.get(e["to"], []):
            if {other["from"], other["to"]} == {e["from"], e["to"]}:
                continue
            widest = max(widest, abs(other["asphalt"][0]), abs(other["asphalt"][1]))
        out[e["id"]] = widest
    return out


def line_s(length: float, half: float, clearance: float) -> float:
    return round(max(1.0, length - max(STOP_LINE_SETBACK_M, half + clearance)), 2)


def migrate(pack: dict) -> dict:
    """Mutates a v5 `pack` to v6 and returns counts of what moved."""
    if not isinstance(pack, dict) or pack.get("pack_version") != FROM_VERSION:
        raise ValueError("expected a v%s source pack" % FROM_VERSION)
    edges = {e["id"]: e for e in pack["edges"]}
    if len(edges) != len(pack["edges"]):
        raise ValueError("duplicate source edge identifier")
    before = crossing_half_widths(pack)
    widened = 0
    for e in pack["edges"]:
        if e["oneway"]:
            continue
        span = [g.r2(v) for v in asphalt_span(e)]
        if span != e["asphalt"]:
            e["asphalt"] = span
            widened += 1
    after = crossing_half_widths(pack)
    moved = {"signal": 0, "stop": 0}

    def move(edge_id: str, s_line: float, clearance: float, kind: str) -> float:
        if edge_id not in edges:
            raise ValueError("%s line refers to unknown edge %r" % (kind, str(edge_id)[:60]))
        e = edges[edge_id]
        if abs(s_line - line_s(e["length"], before[edge_id], clearance)) > MATCH_M:
            return s_line  # placed at the stop sign's own node, not by the crossing road
        new = line_s(e["length"], after[edge_id], clearance)
        if new != s_line:
            moved[kind] += 1
        return new

    for inter in pack["intersections"]:
        for a in inter["approaches"]:
            a["s_line"] = move(a["edge"], a["s_line"], CROSSWALK_CLEARANCE_M, "signal")
            control = edges[a["edge"]].get("control")
            if control and control.get("type") == "signal" and control.get("id") == inter["id"]:
                control["s_line"] = a["s_line"]
    for stop in pack["stops"]:
        stop["s_line"] = move(stop["edge"], stop["s_line"], CURB_CLEARANCE_M, "stop")
        control = edges[stop["edge"]].get("control")
        if control and control.get("type") == "stop" and control.get("id") == stop["id"]:
            control["s_line"] = stop["s_line"]
    pack["pack_version"] = TO_VERSION
    return {"edges_widened": widened, "signal_lines_moved": moved["signal"], "stop_lines_moved": moved["stop"]}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--check", action="store_true", help="report the migration without writing files")
    parser.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="directory containing the source packs")
    parser.add_argument("--keep-source", action="store_true", help="keep v5 files after publishing v6")
    parser.add_argument("--output-dir", type=Path, help="write v6 files here and retain the original v5 files")
    args = parser.parse_args(argv[1:])
    if not args.maps_dir.is_dir():
        parser.error("--maps-dir must be an existing directory")
    output_dir = args.output_dir if args.output_dir is not None else args.maps_dir
    if output_dir.exists() and not output_dir.is_dir():
        parser.error("--output-dir must be a directory")
    sources = sorted(args.maps_dir.glob("*.v%s.pack.json" % FROM_VERSION))
    if not sources:
        print("no v%s packs in %s" % (FROM_VERSION, args.maps_dir))
        return 0
    planned = []
    try:
        for source in sources:
            stem = source.name.removesuffix(f".v{FROM_VERSION}.pack.json")
            if not stem:
                raise ValueError(f"source has no map identifier: {source.name}")
            if not source.is_file() or source.is_symlink():
                raise ValueError(f"expected a regular source pack: {source.name}")
            target = output_dir / f"{stem}.v{TO_VERSION}.pack.json"
            if target.exists() or target.is_symlink():
                raise FileExistsError("migration destination already exists: %s" % target)
            try:
                pack = decode_json(source.read_bytes())
                counts = migrate(pack)
            except (OSError, ValueError, TypeError, KeyError, IndexError, RecursionError) as err:
                raise ValueError(f"{source.name}: {err}") from err
            print("%s -> %s: %s" % (source, target, ", ".join("%s %d" % kv for kv in counts.items())))
            planned.append((source, target, pack))
        if not args.check:
            output_dir.mkdir(parents=True, exist_ok=True)
            published = []
            try:
                for _, target, pack in planned:
                    write_json(target, pack, replace=False)
                    published.append(target)
            except (OSError, ValueError) as err:
                for path in reversed(published):
                    try:
                        path.unlink(missing_ok=True)
                    except OSError as cleanup_err:
                        print(f"FAILED to remove incomplete migration output {path}: {cleanup_err}", file=sys.stderr)
                raise OSError(f"could not publish {target}: {err}") from err
            if not args.keep_source and args.output_dir is None:
                for source, _, _ in planned:
                    source.unlink()
    except (OSError, ValueError) as err:
        print("FAILED: %s" % err, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
