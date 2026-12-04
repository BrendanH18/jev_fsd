#!/usr/bin/env python3
"""Explain a manually specified route on a prepared map without starting a server."""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
from dataclasses import asdict
from itertools import pairwise
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev import geometry as g  # noqa: E402
from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.audit import audited_map_data
from jev.osm.project import Projection
from jev.osm.restrictions import banned
from jev.routing import Router
from jev.osm.inspect import MapView
from scripts.audit_map_evidence import format_clock, read_clock
from scripts.inspect_map import locate

FORMAT = "jev-route-diagnostics/1"


def coordinates(value):
    """Numbers, or the text of a place on the map: an edge ID, or two street names joined by "&"."""
    if "&" in value or re.fullmatch(r"[A-Za-z]\w{0,62}", value.strip()):
        return value
    try:
        values = tuple(float(part) for part in value.split(","))
    except ValueError as error:
        raise argparse.ArgumentTypeError("expected comma-separated coordinates") from error
    if not all(map(math.isfinite, values)):
        raise argparse.ArgumentTypeError("coordinates and heading must be finite")
    return values


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--map", required=True, choices=PRESET_BBOXES)
    parser.add_argument("--from", dest="start", required=True, type=coordinates, metavar="X,Y[,HEADING_DEG]|PLACE")
    parser.add_argument("--to", dest="goal", required=True, type=coordinates, metavar="X,Y|PLACE")
    parser.add_argument(
        "--space", choices=("xy", "lonlat"), default="xy", help="projected metres or longitude,latitude"
    )
    parser.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="directory of prepared map artifacts")
    parser.add_argument("--alternatives", type=int, default=3, choices=(1, 2, 3), help="maximum routes, default 3")
    parser.add_argument("--avoid", action="append", help="directed edge to close, repeatable")
    parser.add_argument("--clock", type=read_clock, default=(0, 930), help="local routing clock, default mon@15:30")
    parser.add_argument("--against-clock", type=read_clock, help="repeat the request at another local clock")
    parser.add_argument("--ignore-restrictions", action="store_true", help="leave ordinary turn restrictions off")
    parser.add_argument("--matrix", action="store_true", help="isolate the effects of closures and turn restrictions")
    parser.add_argument(
        "--geometry", action="store_true", help="include the stored route polyline in the selected plan"
    )
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--text", action="store_true", help="print the routes, or why there is none, in words")
    output.add_argument("--geojson", action="store_true", help="print the routes as GeoJSON lines for a map viewer")
    raw = sys.argv[1:] if argv is None else argv
    argv = [
        " " + token if previous in {"--from", "--to"} and token.startswith("-") and "," in token else token
        for previous, token in zip(("", *raw), raw)
    ]
    config = parser.parse_args(argv)
    places = [isinstance(value, str) for value in (config.start, config.goal)]
    if (not places[0] and len(config.start) not in (2, 3)) or (not places[1] and len(config.goal) != 2):
        parser.error("--from takes two coordinates and optional heading, --to takes two coordinates")
    if config.space == "lonlat" and any(
        not (-180 <= value[0] <= 180 and -90 <= value[1] <= 90)
        for value in (config.start, config.goal)
        if not isinstance(value, str)
    ):
        parser.error("--space lonlat requires longitude and latitude within geographic bounds")
    if config.against_clock and config.ignore_restrictions:
        parser.error("--against-clock needs turn restrictions enabled")
    config.avoid = list(dict.fromkeys(config.avoid or []))
    if len(config.avoid) > 200 or any(not edge or len(edge) > 64 or not edge.isprintable() for edge in config.avoid):
        parser.error("--avoid allows up to 200 directed edge IDs of at most 64 printable characters")
    if not config.maps_dir.is_dir():
        parser.error("--maps-dir must name an existing directory")
    return config


def to_pose(values, projection, view=None):
    if isinstance(values, str):
        x, y, *heading = locate(view, values)
        return {"x": x, "y": y, **({"heading": heading[0]} if heading else {})}
    x, y, *heading = values
    if projection is not None:
        x, y = projection.to_xy(y, x)
    pose = {"x": x, "y": y}
    if heading:
        pose["heading"] = g.wrap_angle(math.radians(heading[0]))
    return pose


def snap_evidence(router, pose, avoid):
    x, y, heading = pose["x"], pose["y"], pose.get("heading")
    selected = router.snap(x, y, heading)
    nearest = router.snap(x, y)
    # snap_all keeps one lane per directed edge. A wide slack retains all nearby edges here.
    candidates = router.snap_all(x, y, slack_m=60)

    def summarize(snap):
        if snap is None:
            return None
        detail = router.snap_summary(snap)
        delta = None if heading is None else round(math.degrees(g.turn_angle(heading, snap["heading"])), 2)
        return {
            **detail,
            "point_xy": [round(axis, 3) for axis in snap["point"]],
            "heading_delta_deg": delta,
            "listed_for_closure": snap["edge"] in avoid,
        }

    return {
        "selected": summarize(selected),
        "without_heading": summarize(nearest),
        "nearby_directed_edges": [summarize(candidate) for candidate in candidates],
    }


def endpoint(pose, snap, routed_point, routed_lane):
    return {
        "snapped_lane": snap["lane"],
        "routed_lane": routed_lane,
        "routed_xy": routed_point,
        "requested_to_routed_m": round(g.dist((pose["x"], pose["y"]), routed_point), 3),
        "snap_to_routed_m": round(g.dist(snap["point"], routed_point), 3),
    }


def geometry_evidence(router, route, start, goal, start_snap, goal_snap):
    refs = list(zip(route["edges"], route["lanes"]))
    joins = [
        {
            "from_edge": before[0],
            "from_lane": before[1],
            "to_edge": after[0],
            "to_lane": after[1],
            "turn": router.turn(before[0], after[0]),
            "angle_deg": round(math.degrees(router.turn_angle(before[0], after[0])), 2),
            "raw_end_gap_m": round(g.dist(router.lanes[before]["pts"][-1], router.lanes[after]["pts"][0]), 3),
        }
        for before, after in pairwise(refs)
    ]
    points = route["polyline"]
    headings = [g.heading_of(before, after) for before, after in pairwise(points) if before != after]
    return {
        "start": endpoint(start, start_snap, points[0], refs[0][1]),
        "goal": endpoint(goal, goal_snap, points[-1], refs[-1][1]),
        "joins": joins,
        "sample_count": len(points),
        "largest_sample_gap_m": round(max((g.dist(a, b) for a, b in pairwise(points)), default=0), 3),
        "largest_sample_turn_deg": round(
            math.degrees(max((abs(g.turn_angle(a, b)) for a, b in pairwise(headings)), default=0)), 2
        ),
    }


def case(router, start, goal, clock, restrictions, avoid, count):
    weekday, minute = clock
    hour = minute / 60
    if hour * 60 < minute:
        # Preserve the requested minute when the router converts its floating-point hour back.
        hour = math.nextafter(hour, math.inf)
    options = {"restrictions": restrictions, "avoid": avoid, "weekday": weekday, "hour": hour}
    routes = router.routes(start, goal, k=count, **options)
    reason = None if routes else router.no_route_reason(start, goal, **options)
    return routes, reason, options


def chosen_evidence(router, start, goal, routes, reason, options, include_geometry):
    explanation = router.explain(start, goal, routes, **options)
    goal_snaps = router.snap_all(goal["x"], goal["y"])
    destinations = []
    if explanation["start"] is None:
        # No searches ran. Nearby destination candidates are still useful after an invalid start.
        destinations = [{**router.snap_summary(snap), "status": "not_searched"} for snap in goal_snaps]
    else:
        for item in explanation["destinations"]:
            if item.get("closed"):
                status = "closed"
            elif item["cost_s"] is None:
                status = "unreachable"
            else:
                status = "chosen" if item["chosen"] else "reachable"
            destinations.append({**item, "status": status})
    rows = []
    if routes:
        start_snap = router.snap(start["x"], start["y"], start.get("heading"))
        for route, costs in zip(routes, explanation["routes"], strict=True):
            goal_snap = next(snap for snap in goal_snaps if snap["edge"] == route["edges"][-1])
            shape = geometry_evidence(router, route, start, goal, start_snap, goal_snap)
            detail = route if include_geometry else {key: value for key, value in route.items() if key != "polyline"}
            rows.append({**detail, "cost": costs, "geometry": shape})
    return {"reason": reason, "destination_candidates": destinations, "routes": rows}


def policy_conflicts(router, route, options):
    """Identify the recorded reference plan's transitions made ineligible by a different policy."""
    closures = set(options["avoid"])
    records = router.pack.get("restrictions", {}).get("restrictions", [])
    path = route["edges"]
    turns = []
    if options["restrictions"]:
        for source, target in pairwise(path):
            rules = sorted(
                rule["id"] for rule in records if banned([rule], source, target, options["hour"], options["weekday"])
            )
            if rules:
                turns.append({"from_edge": source, "to_edge": target, "restriction_ids": rules})
    return {
        "closed_edges_entered": [edge for edge in path[1:] if edge in closures],
        "goal_closed": path[-1] in closures,
        "blocked_turns": turns,
    }


def difference(before, after):
    if before is None or after is None:
        return None
    old, new = before["edges"], after["edges"]
    common_start = 0
    while common_start < min(len(old), len(new)) and old[common_start] == new[common_start]:
        common_start += 1
    common_end = 0
    while common_end < min(len(old), len(new)) - common_start and old[-1 - common_end] == new[-1 - common_end]:
        common_end += 1
    return {
        "same_edge_path": old == new,
        "same_geometry": before["polyline"] == after["polyline"],
        "common_start_edges": common_start,
        "common_end_edges": common_end,
        "reference_divergent_edges": old[common_start : len(old) - common_end],
        "comparison_divergent_edges": new[common_start : len(new) - common_end],
        "length_difference_m": round(after["length_m"] - before["length_m"], 1),
    }


def reference_delta(router, reference, primary, options):
    return {
        "reference_found": reference is not None,
        "delta_from_reference": difference(reference, primary),
        "reference_policy_conflicts": policy_conflicts(router, reference, options) if reference else None,
    }


def comparison(router, reference, primary, reason, options):
    route_keys = ("edges", "lanes", "length_m", "summary")
    return {
        "found": primary is not None,
        "reason": reason,
        "primary": {key: primary[key] for key in route_keys} if primary else None,
        **reference_delta(router, reference, primary, options),
    }


def diagnose(router, start, goal, config):
    selected, reason, options = case(
        router, start, goal, config.clock, not config.ignore_restrictions, config.avoid, config.alternatives
    )
    primary = selected[0] if selected else None
    report = {
        "request": {
            "from": start,
            "to": goal,
            "bbox": config.map,
            "k": config.alternatives,
            "explain": True,
            **options,
        },
        "clock": format_clock(config.clock),
        "start_snap": snap_evidence(router, start, config.avoid),
        "selected": chosen_evidence(router, start, goal, selected, reason, options, config.geometry),
    }
    if config.matrix:
        cases = {}
        for name, use_rules, avoid in (
            ("geometry_only", False, []),
            ("turn_rules_only", True, []),
            ("closures_only", False, config.avoid),
            ("combined", True, config.avoid),
        ):
            routes, reason, options = case(router, start, goal, config.clock, use_rules, avoid, 1)
            cases[name] = (routes[0] if routes else None, reason, options)
        reference = cases["geometry_only"][0]
        matrix = {name: comparison(router, reference, *details) for name, details in cases.items()}
        combined, _, combined_options = cases["combined"]
        for name in ("turn_rules_only", "closures_only"):
            matrix["combined"][f"relative_to_{name}"] = reference_delta(
                router, cases[name][0], combined, combined_options
            )
        report["policy_matrix"] = matrix
    if config.against_clock:
        routes, reason, options = case(router, start, goal, config.against_clock, True, config.avoid, 1)
        report["against_clock"] = {
            "clock": format_clock(config.against_clock),
            **comparison(router, primary, routes[0] if routes else None, reason, options),
        }
    return report


def text_report(report):
    """The routes found, or the reason there is none, for a person at a terminal."""
    if not report["valid"]:
        unknown = report.get("unknown_closed_edges")
        return f"{report['map']}: " + (
            f"no such edges to avoid: {', '.join(unknown)}" if unknown else "the map files failed their audit"
        )
    selected, start = report["selected"], report["start_snap"]["selected"]
    lines = [f"{report['map']}, {report['clock']}"]
    if start:
        lines.append(f"from {start['edge']} ({start['street'] or 'unnamed'}), {start['distance_m']:g} m from the point")
    for number, route in enumerate(selected["routes"], 1):
        turns = sum(join["turn"] != "straight" for join in route["geometry"]["joins"])
        lines.append(f"route {number}: {route['length_m']:g} m, {turns} turns, {len(route['edges'])} edges")
        lines.append(f"  {route['summary']}")
        lines.append(f"  {' '.join(route['edges'])}")
    if not selected["routes"]:
        lines.append(f"no route: {selected['reason']}")
        lines += [
            f"  {end['edge']} ({end['street'] or 'unnamed'}): {end['status']}"
            for end in selected["destination_candidates"]
        ]
    return "\n".join(lines)


def route_lines(report, pack):
    features = []
    if report["valid"]:
        projection = Projection(pack["origin"]["lat"], pack["origin"]["lon"])
        for number, route in enumerate(report["selected"]["routes"], 1):
            points = (projection.to_latlon(x, y) for x, y in route["polyline"])
            features.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "LineString",
                        "coordinates": [[round(lon, 7), round(lat, 7)] for lat, lon in points],
                    },
                    "properties": {"route": number, "length_m": route["length_m"], "summary": route["summary"]},
                }
            )
    return {"type": "FeatureCollection", "features": features}


def main(argv=None):
    config = arguments(argv)
    bbox = PRESET_BBOXES[config.map]
    audit, data = audited_map_data(config.map, bbox, config.maps_dir, include_layers={"restrictions"})
    report = {
        "format": FORMAT,
        "valid": audit.ok,
        "map": config.map,
        "bbox": bbox,
        "artifacts": [asdict(a) for a in audit.artifacts],
    }
    if audit.ok:
        pack = {**data["pack"], "restrictions": data["restrictions"]}
        router = Router(pack)
        unknown = [edge for edge in config.avoid if edge not in router.edges]
        if unknown:
            report.update(valid=False, unknown_closed_edges=unknown)
        else:
            origin = pack["origin"]
            projection = Projection(origin["lat"], origin["lon"]) if config.space == "lonlat" else None
            view = MapView(pack, {})
            try:
                start, goal = (to_pose(values, projection, view) for values in (config.start, config.goal))
            except ValueError as error:
                print(f"{config.map}: {error}", file=sys.stderr)
                return 2
            config.geometry = config.geometry or config.geojson
            # (an edge ID carries its heading; a destination has none)
            report.update(diagnose(router, start, {"x": goal["x"], "y": goal["y"]}, config))
    if config.text:
        print(text_report(report))
    elif config.geojson:
        print(json.dumps(route_lines(report, pack if audit.ok else None), indent=1))
    else:
        print(json.dumps(report, indent=2, allow_nan=False))
    return int(not report["valid"] or not report["selected"]["routes"])


if __name__ == "__main__":
    sys.exit(main())
