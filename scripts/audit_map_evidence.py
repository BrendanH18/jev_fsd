#!/usr/bin/env python3
"""Review turn connectivity and co-located driving features in prepared map bundles."""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from fractions import Fraction
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.config import MAPS_DIR, PRESET_BBOXES  # noqa: E402
from jev.osm.audit import audited_map_data
from jev.osm.parks import is_water
from jev.osm.restrictions import banned
from jev.routing import TURN_PENALTY_S, Router

FORMAT = "jev-prepared-map-evidence/1"
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
FEATURES = (
    "bike_route",
    "bridge",
    "bus_lane",
    "calming",
    "contraflow",
    "crossing_table",
    "crosswalk",
    "driveway",
    "park_edge",
    "pedestrian_crossover",
    "playground_zone",
    "rail_crossing",
    "red_turn_ban",
    "roundabout",
    "school_zone",
    "scramble",
    "signal",
    "stop",
    "transit_stop",
    "turn_restriction",
    "water_edge",
    "yield",
)


@dataclass(frozen=True, order=True)
class Footprint:
    feature: str
    start_m: float
    end_m: float
    record: str


def footprints(data):
    """Locate selected records on the directed road edges they affect."""
    pack = data["pack"]
    lengths = {edge["id"]: edge["length"] for edge in pack["edges"]}
    by_edge = defaultdict(set)

    def add(edge, feature, start, end, record):
        length = lengths[edge]
        by_edge[edge].add(Footprint(feature, min(start, length), min(end, length), record))

    def point(feature, location, record):
        add(location["edge"], feature, location["s"], location["s"], record)

    def span(feature, location, record):
        add(location["edge"], feature, location["from"], location["to"], record)

    for edge in pack["edges"]:
        edge_id = edge["id"]
        if edge.get("control"):
            control = edge["control"]
            add(edge_id, control["type"], control["s_line"], control["s_line"], control["id"])
        if edge.get("bike"):
            add(edge_id, "bike_route", 0, edge["length"], edge_id)
        if edge.get("ring"):
            add(edge_id, "roundabout", 0, edge["length"], edge["ring"])

    for crossing in data["crossings"]["crossings"]:
        point("pedestrian_crossover" if crossing.get("pxo") else "crosswalk", crossing, crossing["id"])
    for device in data["calming"]["devices"]:
        for location in device["at"]:
            point("crossing_table" if device.get("crossing") else "calming", location, device["id"])
    for driveway in data["driveways"]["driveways"]:
        point("driveway", driveway, driveway["id"])
    for crossing in data.get("rail", {}).get("crossings", []):
        for hit in crossing["edges"]:
            point("rail_crossing", hit, crossing["id"])
    for route in data["transit"]["routes"]:
        for run in route["runs"]:
            for stop in run["stops"]:
                point("transit_stop", stop, stop["id"])

    signals = {signal["id"]: signal for signal in pack["intersections"]}
    for record in data["scrambles"]["scrambles"]:
        for approach in signals[record["signal"]]["approaches"]:
            add(approach["edge"], "scramble", approach["s_line"], approach["s_line"], record["signal"])
    for feature, key in (("turn_restriction", "restrictions"), ("red_turn_ban", "red_turns")):
        for record in data["restrictions"].get(key, []):
            edge = record["from"]
            add(edge, feature, lengths[edge], lengths[edge], record["id"])

    for lane in data["buslanes"]["lanes"]:
        add(lane["edge"], "bus_lane", 0, lengths[lane["edge"]], f"{lane['edge']}/{lane['lane']}")
    for record in data["contraflow"]["edges"]:
        add(record["edge"], "contraflow", 0, lengths[record["edge"]], str(record["way"]))
    for zone in data["zones"]["zones"]:
        for location in zone["spans"]:
            span(f"{zone['kind']}_zone", location, zone["id"])
    for bridge in data["bridges"]["spans"]:
        span("bridge", bridge, bridge["name"])
    park_areas = {area["id"]: area for area in data["parks"]["areas"]}
    for record in data["parks"]["spans"]:
        for area_id in dict.fromkeys((record["left"], record["right"])):
            if area_id is not None:
                feature = "water_edge" if is_water(park_areas[area_id]["kind"]) else "park_edge"
                span(feature, record, area_id)
    return {edge: sorted(records) for edge, records in by_edge.items()}


def union_length(records):
    total, end = 0, 0
    for start, stop in sorted((record.start_m, record.end_m) for record in records):
        total += max(0, stop - max(end, start))
        end = max(end, stop)
    return total


def feature_coverage(by_edge):
    footprint_counts, edge_counts, distance = Counter(), Counter(), Counter()
    for footprints in by_edge.values():
        kinds = defaultdict(list)
        for record in footprints:
            kinds[record.feature].append(record)
        for feature, records in kinds.items():
            footprint_counts[feature] += len(records)
            edge_counts[feature] += 1
            distance[feature] += union_length(records)
    return {
        feature: {
            "footprints": footprint_counts[feature],
            "directed_edges": edge_counts[feature],
            "directed_span_m": round(distance[feature], 2),
        }
        for feature in FEATURES
    }


def edge_summary(edge):
    return {
        "edge": edge["id"],
        "street": edge["name"],
        "from_node": edge["from"],
        "to_node": edge["to"],
        "length_m": edge["length"],
        "lanes": edge["lanes"],
        "one_way": edge["oneway"],
    }


def nearest_sites(edges, by_edge, features, within, limit):
    """Pick the nearest cross-feature pair on each edge, preferring longer overlap in ties."""
    left, right = features
    hits = []
    for edge, records in by_edge.items():
        pairs = (
            (round(max(0, a.start_m - b.end_m, b.start_m - a.end_m), 8), -overlap(a, b), a, b)
            for a in records
            if a.feature == left
            for b in records
            if b.feature == right
        )
        match = min(pairs, default=None)
        if match is not None and match[0] <= within:
            gap, negative_overlap, a, b = match
            row = {
                **edge_summary(edges[edge]),
                "gap_m": gap,
                "overlap_m": -negative_overlap,
                "left": asdict(a),
                "right": asdict(b),
            }
            hits.append(row)
    hits.sort(key=lambda site: (site["gap_m"], -site["overlap_m"], site["edge"]))
    return {"features": features, "within_m": within, "matches": len(hits), "sites": hits[:limit]}


def overlap(left, right):
    return round(max(0, min(left.end_m, right.end_m) - max(left.start_m, right.start_m)), 8)


def turn_geometry(router):
    return {
        edge: {
            target: {
                "to_edge": target,
                "turn": router.turn(edge, target),
                "angle_deg": round(math.degrees(router.turn_angle(edge, target)), 2),
                "geometry_allows": router.turn_penalty(edge, target) in TURN_PENALTY_S.values(),
            }
            for target in sorted(router.successors(edge))
        }
        for edge in sorted(router.edges)
    }


def clock_turns(geometry, rules, clock):
    day, minute = clock
    hour = Fraction(minute, 60)  # Keep exact minute boundaries in the shared restrictions predicate.
    tables = {}
    for edge, options in geometry.items():
        table = tables[edge] = {}
        for target, turn in options.items():
            blocking = sorted(rule["id"] for rule in rules.get(edge, ()) if banned([rule], edge, target, hour, day))
            table[target] = {**turn, "restriction_ids": blocking, "allowed": turn["geometry_allows"] and not blocking}
    return tables


def order_by_finish(adjacency):
    seen = set()
    order = []
    for edge in adjacency:
        if edge in seen:
            continue
        seen.add(edge)
        stack = [(edge, iter(adjacency[edge]))]
        while stack:
            current, children = stack[-1]
            target = next(children, None)
            if target is None:
                order.append(current)
                stack.pop()
            elif target not in seen:
                seen.add(target)
                stack.append((target, iter(adjacency[target])))
    return order


def explore(start, adjacency, blocked):
    reached = {start}
    pending = [start]
    while pending:
        for edge in adjacency[pending.pop()]:
            if edge not in reached and edge not in blocked:
                reached.add(edge)
                pending.append(edge)
    return reached


def network(turns, limit):
    outgoing = {
        edge: [target for target, turn in options.items() if turn["allowed"]] for edge, options in turns.items()
    }
    incoming = {edge: [] for edge in outgoing}
    for edge, targets in outgoing.items():
        for target in targets:
            incoming[target].append(edge)
    assigned, components = set(), []
    for edge in reversed(order_by_finish(outgoing)):
        if edge in assigned:
            continue
        component = explore(edge, incoming, assigned)
        assigned.update(component)
        components.append(component)
    core = min(components, key=lambda members: (-len(members), min(members)))
    seed = min(core)
    from_core = explore(seed, outgoing, set())
    to_core = explore(seed, incoming, set())
    excluded = sorted(outgoing.keys() - core)
    blocked = [edge for edge in outgoing if not outgoing[edge]]
    no_entry = [edge for edge in incoming if not incoming[edge]]
    return {
        "edges": len(outgoing),
        "allowed_movements": sum(map(len, outgoing.values())),
        "geometry_blocked_movements": sum(
            not turn["geometry_allows"] for options in turns.values() for turn in options.values()
        ),
        "restriction_blocked_movements": sum(
            turn["geometry_allows"] and not turn["allowed"] for options in turns.values() for turn in options.values()
        ),
        "component_sizes": sorted(map(len, components), reverse=True),
        "largest_component_edges": len(core),
        "outside_component": {
            "total": len(excluded),
            "details": [
                {"edge": edge, "reachable_from_core": edge in from_core, "can_reach_core": edge in to_core}
                for edge in excluded[:limit]
            ],
        },
        "no_exit": {"total": len(blocked), "edges": blocked[:limit]},
        "no_entry": {"total": len(no_entry), "edges": no_entry[:limit]},
    }


def clock_changes(before, after, limit):
    changes = []
    for edge, options in before.items():
        for target, old in options.items():
            new = after[edge][target]
            if old["allowed"] != new["allowed"]:
                changes.append({"from_edge": edge, "to_edge": target, "before": old, "after": new})
    return {"total": len(changes), "movements": changes[:limit]}


def read_clock(value):
    day, at, time = value.lower().partition("@")
    hour, colon, minute = time.partition(":")
    if (
        day not in DAYS
        or at != "@"
        or colon != ":"
        or len(hour) != 2
        or len(minute) != 2
        or not (hour.isascii() and hour.isdigit() and minute.isascii() and minute.isdigit())
        or int(hour) >= 24
        or int(minute) >= 60
    ):
        raise argparse.ArgumentTypeError("expected local DAY@HH:MM, for example mon@15:30")
    return DAYS.index(day), int(hour) * 60 + int(minute)


def format_clock(clock):
    day, minute = clock
    hours, minutes = divmod(minute, 60)
    return f"{DAYS[day]}@{hours:02d}:{minutes:02d}"


def prepare_report(area, bbox, maps_dir, options):
    audit, data = audited_map_data(area, bbox, maps_dir)
    result = {"map": area, "bbox": bbox, "valid": audit.ok, "artifacts": [asdict(item) for item in audit.artifacts]}
    if not audit.ok:
        return result
    router = Router(data["pack"])
    geometry = turn_geometry(router)
    rules = defaultdict(list)
    for rule in data["restrictions"]["restrictions"]:
        rules[rule["from"]].append(rule)
    limits = options.limit
    reference = clock_turns(geometry, {}, options.clock)
    turns = clock_turns(geometry, rules, options.clock)
    locations = footprints(data)
    result.update(
        network={"geometry_only": network(reference, limits), "selected_clock": network(turns, limits)},
        feature_coverage=feature_coverage(locations),
    )
    if options.against_clock:
        other = clock_turns(geometry, rules, options.against_clock)
        result["network"]["against_clock"] = network(other, limits)
        result["clock_changes"] = clock_changes(turns, other, limits)
    if options.near:
        result["near"] = nearest_sites(router.edges, locations, options.near, options.within, limits)
    if options.edge:
        edge = router.edges.get(options.edge)
        if edge is None:
            result["error"] = f"unknown directed edge {options.edge!r}"
            return result
        control = edge.get("control")
        result["edge"] = {
            **edge_summary(edge),
            "centreline_xy": edge["pts"],
            "speed_limit_kmh": round(edge["limit"] * 3.6, 1),
            "control": control,
            "footprints": [
                asdict(record)
                for record in sorted(locations.get(options.edge, []), key=lambda entry: (entry.start_m, entry))
            ],
            "turns": list(turns[options.edge].values()),
        }
    return result


def nonnegative(value):
    distance = float(value)
    if not math.isfinite(distance) or distance < 0:
        raise argparse.ArgumentTypeError("expected a finite nonnegative distance")
    return distance


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    maps = parser.add_mutually_exclusive_group(required=True)
    maps.add_argument("--all", action="store_true", help="inspect all bundled maps")
    maps.add_argument("--area", choices=PRESET_BBOXES, action="append", help="inspect a bundled preset, repeatable")
    focus = parser.add_mutually_exclusive_group()
    focus.add_argument("--edge", help="show one directed edge's geometry, feature stations and permitted turns")
    focus.add_argument(
        "--near", choices=FEATURES, nargs=2, metavar="FEATURE", help="find two features on the same edge"
    )
    parser.add_argument(
        "--within", type=nonnegative, metavar="METRES", help="maximum station gap for --near, default 0"
    )
    parser.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="directory of prepared map artifacts")
    parser.add_argument("--clock", type=read_clock, default=(0, 930), help="local rule time, e.g. mon@15:30 (default)")
    parser.add_argument("--against-clock", type=read_clock, help="compare permitted movements with another local time")
    parser.add_argument("--limit", type=int, default=20, help="cap map-wide evidence lists, default 20")
    options = parser.parse_args(argv)
    areas = list(PRESET_BBOXES) if options.all else list(dict.fromkeys(options.area))
    if not options.maps_dir.is_dir():
        parser.error("--maps-dir must name an existing directory")
    if options.edge and len(areas) != 1:
        parser.error("--edge requires exactly one --area")
    if options.near and options.near[0] == options.near[1]:
        parser.error("--near requires distinct feature names")
    if options.within is not None and not options.near:
        parser.error("--within requires --near")
    if options.limit < 0:
        parser.error("--limit must be nonnegative")
    options.within = options.within or 0
    return areas, options


def main(argv=None):
    areas, options = arguments(argv)
    reports = [prepare_report(area, PRESET_BBOXES[area], options.maps_dir, options) for area in areas]
    ready = all(report["valid"] and not report.get("error") for report in reports)
    print(
        json.dumps(
            {
                "format": FORMAT,
                "valid": ready,
                "clock": format_clock(options.clock),
                "against_clock": format_clock(options.against_clock) if options.against_clock else None,
                "maps": reports,
            },
            indent=2,
            allow_nan=False,
        )
    )
    return int(not ready)


if __name__ == "__main__":
    sys.exit(main())
