#!/usr/bin/env python3
"""Answer questions about a prepared map: find a street, corner or lane, list places with a feature, and
see how far a drive gets. Reads prepared files only.

    uv run scripts/inspect_map.py streets --map victoria
    uv run scripts/inspect_map.py corner "West Broadway" "Macdonald Street"
    uv run scripts/inspect_map.py reach "West Broadway & Macdonald Street" --within 60

A POINT is X,Y in map metres, LON,LAT, an edge ID such as e12, or two street names joined by "&"; the
first three may end in a heading in degrees (0 is east, 90 is north), as in -320.7,562.8,90."""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev import geometry as g  # noqa: E402
from jev.config import MAPS_DIR, PRESET_BBOXES, Settings, bbox_problem, parse_bbox
from jev.osm import inspect as reports
from jev.osm.project import Projection
from scripts.fetch_map import read_prepared

MAP_REPORTS = {
    "streets": reports.streets,
    "limits": reports.limits,
    "limit-changes": reports.limit_changes,
    "lane-drops": reports.lane_drops,
    "junctions": reports.junctions,
    "uncontrolled": reports.uncontrolled,
    "sharp-turns": reports.sharp_turns,
    "short-edges": reports.short_edges,
    "bends": reports.bends,
    "roundabouts": reports.roundabouts,
    "crosswalks": reports.crosswalks,
    "transit": reports.transit,
    "zones": reports.zones,
    "bus-lanes": reports.bus_lanes,
    "rail-crossings": reports.rail_crossings,
    "banned-turns": reports.banned_turns,
    "skipped-restrictions": reports.skipped_restrictions,
    "dead-ends": reports.dead_ends,
    "coverage": reports.coverage,
    "sizes": reports.sizes,
}


def locate(view, text: str) -> tuple:
    """(x, y) or (x, y, heading) in map metres for a POINT."""
    if "&" in text:
        first, _, second = text.partition("&")
        found = reports.corner(view, first.strip(), second.strip())["rows"]
        if not found:
            raise ValueError(f"{first.strip()} and {second.strip()} do not meet on this map")
        # (a divided street meets another at several nodes a few metres apart)
        if any(g.dist((found[0]["x"], found[0]["y"]), (row["x"], row["y"])) > 60 for row in found):
            raise ValueError(f"{first.strip()} and {second.strip()} meet in more than one place; give a LON,LAT")
        return found[0]["x"], found[0]["y"]
    head, *rest = [part.strip() for part in text.split(",")]
    if head in view.edges:
        edge = view.edges[head]
        x, y = g.point_at(edge["pts"], edge["length"] / 2)
        heading = [math.degrees(g.heading_at(edge["pts"], edge["length"] / 2))] if not rest else rest
        values = [x, y, *heading]
    else:
        values = [head, *rest]
    try:
        numbers = [float(value) for value in values]
    except ValueError:
        numbers = []
    if len(numbers) not in (2, 3) or not all(map(math.isfinite, numbers)):
        raise ValueError(f"{text!r} is not a point: use X,Y in metres, LON,LAT, an edge ID or 'Street & Street'")
    x, y, *heading = numbers
    west, south, east, north = view.pack["bbox"]
    if west <= x <= east and south <= y <= north:
        x, y = projection(view).to_xy(y, x)
    return (x, y, *(g.wrap_angle(math.radians(h)) for h in heading))


def projection(view) -> Projection:
    return Projection(view.pack["origin"]["lat"], view.pack["origin"]["lon"])


def place_rows(view, report: dict) -> None:
    """Give every row about a place its longitude and latitude."""
    project = projection(view)
    for row in report["rows"]:
        if "x" in row:
            lat, lon = project.to_latlon(row["x"], row["y"])
            row["lon"], row["lat"] = round(lon, 6), round(lat, 6)


def geojson(named: dict) -> dict:
    features = [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [row["lon"], row["lat"]]},
            "properties": {"map": name, **{k: v for k, v in row.items() if k not in ("x", "y", "lon", "lat")}},
        }
        for name, report in named.items()
        for row in report["rows"]
        if "lon" in row
    ]
    return {"type": "FeatureCollection", "features": features}


def _cell(value) -> str:
    if isinstance(value, (list, tuple)):
        return " / ".join(map(str, value)) or "-"
    if isinstance(value, bool):
        return "yes" if value else "no"
    return "-" if value is None or value == "" else str(value)


def render(name: str, report: dict, limit: int) -> str:
    """The summary line and a table of at most `limit` rows."""
    summary = ", ".join(f"{key.replace('_', ' ')} {_cell(value)}" for key, value in report["summary"].items())
    lines = [f"{name}: {summary}"]
    shown = report["rows"][:limit] if limit else report["rows"]
    table = []
    for row in shown:
        cells = {key: _cell(value) for key, value in row.items() if key not in ("x", "y", "lon", "lat")}
        if "lon" in row:
            cells["lon,lat"] = f"{row['lon']},{row['lat']}"
        table.append(cells)
    if table:
        widths = {key: max(len(key), *(len(row[key]) for row in table)) for key in table[0]}
        lines.append("  " + "  ".join(key.ljust(width) for key, width in widths.items()).rstrip())
        lines += ["  " + "  ".join(row[key].ljust(width) for key, width in widths.items()).rstrip() for row in table]
    if len(report["rows"]) > len(shown):
        lines.append(f"  ... and {len(report['rows']) - len(shown)} more (--limit 0 shows every one)")
    return "\n".join(lines)


def arguments(argv):
    common = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    common.add_argument("--map", metavar="AREA", help="preset or W,S,E,N (default: the server's map)")
    common.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="directory of prepared maps")
    common.add_argument("--near", metavar="POINT", help="only places within --radius of this point, nearest first")
    common.add_argument("--radius", type=float, default=200.0, metavar="M", help="metres for --near (default 200)")
    common.add_argument("--limit", type=int, default=20, metavar="N", help="rows in the text table (default 20, 0 all)")
    output = common.add_mutually_exclusive_group()
    output.add_argument("--json", action="store_true", help="print every row as JSON")
    output.add_argument("--geojson", action="store_true", help="print the places as GeoJSON for a map viewer")

    parser = argparse.ArgumentParser(
        description=__doc__, allow_abbrev=False, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="report", metavar="REPORT", required=True)

    def command(name, about):
        about = " ".join(about.split())
        return commands.add_parser(name, parents=[common], help=about, description=about, allow_abbrev=False)

    for name, report in MAP_REPORTS.items():
        command(name, report.__doc__).add_argument("--all", action="store_true", help="report on every bundled map")
    command("blocks", reports.blocks.__doc__).add_argument("street")
    corner = command("corner", reports.corner.__doc__)
    corner.add_argument("first", metavar="street")
    corner.add_argument("second", metavar="street")
    for name in ("near", "drives", "reach"):
        point = command(name, getattr(reports, name).__doc__)
        point.add_argument("point", metavar="POINT")
        if name == "reach":
            point.add_argument("--within", type=float, default=60.0, metavar="S", help="seconds (default 60)")

    raw = sys.argv[1:] if argv is None else argv
    # A west-negative coordinate is a value, not an option.
    args = parser.parse_args([" " + t if t[:1] == "-" and t[1:2].isdigit() and "," in t else t for t in raw])
    if args.limit < 0 or not args.radius > 0 or not getattr(args, "within", 1) > 0:
        parser.error("--limit must be 0 or more; --radius and --within must be more than 0")
    if getattr(args, "all", False) and (args.map or args.near):
        parser.error("--all cannot be combined with --map or --near")
    if args.map is not None and parse_bbox(args.map) is None:
        parser.error("--map: " + bbox_problem(args.map))
    return args


def run(view, args) -> dict:
    if args.report in MAP_REPORTS:
        report = MAP_REPORTS[args.report](view)
    elif args.report == "blocks":
        report = reports.blocks(view, args.street)
    elif args.report == "corner":
        report = reports.corner(view, args.first, args.second)
    elif args.report == "reach":
        report = reports.reach(view, locate(view, args.point), args.within)
    else:
        report = getattr(reports, args.report)(view, locate(view, args.point))
    if args.near:
        if report["rows"] and "x" not in report["rows"][0]:
            raise ValueError(f"the {args.report} report has no places to filter with --near")
        x, y, *_ = locate(view, args.near)
        rows = [{"away_m": round(g.dist((x, y), (row["x"], row["y"]))), **row} for row in report["rows"]]
        report["rows"] = sorted((row for row in rows if row["away_m"] <= args.radius), key=lambda row: row["away_m"])
        report["summary"] = {f"within {args.radius:g} m": len(report["rows"]), "on the whole map": len(rows)}
    place_rows(view, report)
    return report


def main(argv=None) -> int:
    args = arguments(argv)
    if getattr(args, "all", False):
        areas = PRESET_BBOXES
    else:
        areas = {(args.map or "configured").strip(): parse_bbox(args.map) if args.map else Settings().bbox}
    found = {}
    for name, bbox in areas.items():
        try:
            found[name] = run(reports.MapView(*read_prepared(args.maps_dir, bbox)), args)
        except ValueError as err:
            print(f"{name}: {err}", file=sys.stderr)
            return 1
    if args.geojson:
        print(json.dumps(geojson(found), indent=1))
    elif args.json:
        print(json.dumps(found, indent=2))
    else:
        print("\n".join(render(name, report, args.limit) for name, report in found.items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
