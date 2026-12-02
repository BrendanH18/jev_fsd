#!/usr/bin/env python3
"""Review a trip assembled from saved route diagnostics and compare it with another plan."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import re
import sys
from collections import Counter
from itertools import pairwise
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev import geometry as g  # noqa: E402
from jev.osm.audit import valid_bbox
from jev.osm.cache import decode_json
from scripts.diagnose_route import FORMAT as DIAGNOSTICS_FORMAT  # noqa: E402
from scripts.diagnose_route import difference  # noqa: E402

FORMAT = "jev-route-trip/1"
COST_KEYS = ("cost_s", "drive_s", "turn_penalty_s")
TOTAL_KEYS = ("length_m", *COST_KEYS)


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def distance_threshold(value):
    try:
        number = float(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("expected a distance in metres") from error
    if not math.isfinite(number) or number < 0:
        raise argparse.ArgumentTypeError("expected a finite nonnegative distance in metres")
    return number


def route_choice(value):
    key, _, route = value.partition("=")
    if not key.isascii() or not key.isdecimal() or int(key) < 1 or not route:
        raise argparse.ArgumentTypeError("expected LEG=ROUTE_ID with a 1-based leg number")
    return int(key), route


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("legs", type=Path, nargs="+", metavar="DIAGNOSTIC_JSON", help="saved reports in trip order")
    parser.add_argument("--pick", action="append", type=route_choice, default=[], metavar="LEG=ROUTE_ID")
    parser.add_argument(
        "--against", action="append", type=Path, metavar="DIAGNOSTIC_JSON", help="comparison leg, repeatable"
    )
    parser.add_argument("--against-pick", action="append", type=route_choice, default=[], metavar="LEG=ROUTE_ID")
    parser.add_argument("--waypoint-tolerance-m", type=distance_threshold, default=0.01, help="default 0.01")
    parser.add_argument("--max-transfer-m", type=distance_threshold, help="fail if a routed handoff exceeds this gap")
    options = parser.parse_args(argv)
    for files, choices, flag in (
        (options.legs, options.pick, "--pick"),
        (options.against or [], options.against_pick, "--against-pick"),
    ):
        if any(index > len(files) for index, _ in choices):
            parser.error(f"{flag} selects a leg outside the supplied reports")
        if len(dict(choices)) != len(choices):
            parser.error(f"{flag} selects the same leg more than once")
    return options


def require(condition, message):
    if not condition:
        raise ValueError(message)


def point(value):
    return isinstance(value, list) and len(value) == 2 and all(finite(axis) for axis in value)


def pose(value):
    require(isinstance(value, dict), "missing requested point")
    xy = [value.get("x"), value.get("y")]
    require(point(xy), "invalid requested point")
    require("heading" not in value or finite(value["heading"]), "invalid requested heading")
    return xy


def map_identity(report):
    area = report.get("map")
    require(isinstance(area, str) and area, "missing map ID")
    bbox = report.get("bbox")
    require(isinstance(bbox, list) and all(map(finite, bbox)) and valid_bbox(bbox), "invalid map bounds")
    artifacts = report.get("artifacts")
    require(
        isinstance(artifacts, list) and all(isinstance(row, dict) for row in artifacts), "missing map artifact list"
    )
    hashes = {}
    for kind in ("pack", "restrictions"):
        selected = [row for row in artifacts if row.get("kind") == kind and row.get("selected") is True]
        require(len(selected) == 1 and selected[0].get("status") == "ok", f"missing validated {kind} artifact")
        digest = selected[0].get("sha256")
        require(isinstance(digest, str) and re.fullmatch(r"[a-f0-9]{64}", digest), f"invalid {kind} fingerprint")
        hashes[kind] = digest
    return {"id": area, "bbox": bbox, "sha256": hashes}


def route_policy(request):
    restrictions = request.get("restrictions")
    hour, weekday = request.get("hour"), request.get("weekday")
    avoid = request.get("avoid")
    require(type(restrictions) is bool, "invalid turn restriction setting")
    require(finite(hour) and 0 <= hour < 24 and type(weekday) is int and 0 <= weekday <= 6, "invalid local clock")
    require(isinstance(avoid, list) and all(isinstance(edge, str) and edge for edge in avoid), "invalid closed edges")
    return {"restrictions": restrictions, "hour": hour, "weekday": weekday, "avoid": sorted(set(avoid))}


def route_options(routes):
    require(isinstance(routes, list), "missing route alternatives")
    options = {}
    for route in routes:
        require(isinstance(route, dict), "invalid route alternative")
        route_id = route.get("id")
        require(isinstance(route_id, str) and route_id and route_id not in options, "invalid or duplicate route ID")
        cost = route.get("cost")
        require(isinstance(cost, dict), f"{route_id}: missing estimated cost")
        metrics = {"length_m": route.get("length_m"), **{key: cost.get(key) for key in COST_KEYS}}
        require(all(finite(value) and value >= 0 for value in metrics.values()), f"{route_id}: invalid route metrics")
        options[route_id] = metrics
    return options


def selected_route(route):
    edges, lanes, turns = (route.get(key) for key in ("edges", "lanes", "turns"))
    require(
        isinstance(edges, list) and edges and all(isinstance(edge, str) and edge for edge in edges), "invalid edges"
    )
    require(
        isinstance(lanes, list) and len(lanes) == len(edges) and all(type(lane) is int and lane >= 0 for lane in lanes),
        "invalid lanes",
    )
    require(
        isinstance(turns, list)
        and all(isinstance(turn, dict) and isinstance(turn.get("dir"), str) and turn["dir"] for turn in turns),
        "invalid turn instructions",
    )
    geometry = route.get("geometry")
    require(isinstance(geometry, dict), "missing routed endpoints")
    endpoints = []
    for key in ("start", "goal"):
        detail = geometry.get(key)
        require(isinstance(detail, dict) and point(detail.get("routed_xy")), f"invalid routed {key} point")
        endpoints.append(detail["routed_xy"])
    polyline = route.get("polyline")
    if "polyline" in route:
        require(isinstance(polyline, list) and polyline and all(map(point, polyline)), "invalid retained polyline")
        require([polyline[0], polyline[-1]] == endpoints, "polyline disagrees with routed endpoints")
    return {"edges": edges, "lanes": lanes, "turns": turns, "endpoints": endpoints, "polyline": polyline}


def read_leg(file, route_id):
    try:
        raw = file.read_bytes()
        report = decode_json(raw)
        require(
            isinstance(report, dict) and report.get("format") == DIAGNOSTICS_FORMAT, "not a route diagnostic report"
        )
        require(report.get("valid") is True, "diagnostics rejected the map artifacts or request")
        identity = map_identity(report)
        request, selection = report.get("request"), report.get("selected")
        require(isinstance(request, dict) and request.get("bbox") == identity["id"], "missing or inconsistent request")
        require(isinstance(selection, dict), "missing route selection")
        requested = [pose(request.get(key)) for key in ("from", "to")]
        policy = route_policy(request)
        routes = selection.get("routes")
        options = route_options(routes)
        reason = selection.get("reason")
        chosen = None
        if options:
            chosen = route_id or "current"
            require(chosen in options, f"route {chosen!r} is unavailable; saved IDs: {', '.join(options)}")
            route = next(route for route in routes if route["id"] == chosen)
            evidence = selected_route(route)
        else:
            require(route_id is None, f"route {route_id!r} is unavailable; the report has no routes")
            require(isinstance(reason, str) and reason, "missing explanation for unavailable route")
            evidence = None
        return {
            "source": str(file),
            "sha256": hashlib.sha256(raw).hexdigest(),
            "map": identity,
            "requested_xy": requested,
            "requested_heading_rad": request["from"].get("heading"),
            "policy": policy,
            "chosen": chosen,
            "reason": reason if chosen is None else None,
            "options": options,
            "route": evidence,
        }
    except (OSError, ValueError, OverflowError, RecursionError) as error:
        raise ValueError(f"{file}: {error}") from error


def terminal_heading(polyline, *, starting):
    if polyline is None:
        return None
    segments = pairwise(polyline if starting else reversed(polyline))
    distinct = next(((a, b) for a, b in segments if a != b), None)
    if distinct is None:
        return None
    return g.heading_of(*distinct) if starting else g.heading_of(*reversed(distinct))


def transfer(first, second, number, waypoint_tolerance, max_transfer):
    requested_gap = g.dist(first["requested_xy"][1], second["requested_xy"][0])
    incoming, outgoing = first["route"], second["route"]
    routed_gap = turn = approach = departure = None
    if incoming is not None:
        approach = {"edge": incoming["edges"][-1], "lane": incoming["lanes"][-1]}
    if outgoing is not None:
        departure = {"edge": outgoing["edges"][0], "lane": outgoing["lanes"][0]}
    if incoming is not None and outgoing is not None:
        routed_gap = g.dist(incoming["endpoints"][1], outgoing["endpoints"][0])
        approach_heading = terminal_heading(incoming["polyline"], starting=False)
        departure_heading = terminal_heading(outgoing["polyline"], starting=True)
        if approach_heading is not None and departure_heading is not None:
            turn = round(math.degrees(g.turn_angle(approach_heading, departure_heading)), 2)
    return {
        "after_leg": number,
        "requested_gap_m": round(requested_gap, 6),
        "waypoint_matches": requested_gap <= waypoint_tolerance,
        "routed_gap_m": round(routed_gap, 3) if routed_gap is not None else None,
        "within_transfer_limit": routed_gap <= max_transfer
        if routed_gap is not None and max_transfer is not None
        else None,
        "approach": approach,
        "departure": departure,
        "heading_change_deg": turn,
    }


def trip(legs, waypoint_tolerance, max_transfer):
    identity = legs[0]["map"]
    mismatches = [index for index, leg in enumerate(legs, 1) if leg["map"] != identity]
    issues = [f"leg {index} uses different map bounds or artifacts" for index in mismatches]
    issues.extend(
        f"leg {index} has no route: {leg['reason']}" for index, leg in enumerate(legs, 1) if not leg["chosen"]
    )
    transfers = []
    if not mismatches:
        for number, (first, second) in enumerate(pairwise(legs), 1):
            link = transfer(first, second, number, waypoint_tolerance, max_transfer)
            transfers.append(link)
            if not link["waypoint_matches"]:
                issues.append(f"leg {number} ends at a different requested waypoint than leg {number + 1} starts")
            if link["within_transfer_limit"] is False:
                issues.append(f"routed transfer after leg {number} exceeds the configured limit")
    totals = None
    if not issues:
        scores = [leg["options"][leg["chosen"]] for leg in legs]
        totals = {key: round(sum(score[key] for score in scores), 3) for key in TOTAL_KEYS}
        totals["turns_by_direction"] = dict(
            sorted(Counter(turn["dir"] for leg in legs for turn in leg["route"]["turns"]).items())
        )
    summaries = []
    for leg in legs:
        row = {key: value for key, value in leg.items() if key not in {"route", "options"}}
        best_cost = min((route["cost_s"] for route in leg["options"].values()), default=0)
        row["alternatives"] = [
            {"id": name, **route, "extra_cost_s": round(route["cost_s"] - best_cost, 3)}
            for name, route in leg["options"].items()
        ]
        if leg["route"] is not None:
            row["edges"] = leg["route"]["edges"]
            row["lanes"] = leg["route"]["lanes"]
            row["geometry_retained"] = leg["route"]["polyline"] is not None
        summaries.append(row)
    return {"valid": not issues, "issues": issues, "legs": summaries, "transfers": transfers, "totals": totals}


def comparison(reference, other, ref_trip, other_trip, tolerance):
    issues = []
    if len(reference) != len(other):
        issues.append("the plans have different leg counts")
    if reference[0]["map"] != other[0]["map"]:
        issues.append("the plans use different map bounds or artifacts")
    if not ref_trip["valid"] or not other_trip["valid"]:
        issues.append("both plans must pass trip validation")
    if not issues:
        for index, (a, b) in enumerate(zip(reference, other, strict=True), 1):
            if any(g.dist(x, y) > tolerance for x, y in zip(a["requested_xy"], b["requested_xy"], strict=True)):
                issues.append(f"leg {index} requests different endpoints")
    if issues:
        return {"comparable": False, "issues": issues, "legs": [], "totals_delta": None}
    rows = []
    for index, (a, b) in enumerate(zip(reference, other, strict=True), 1):
        before = {**a["route"], **a["options"][a["chosen"]]}
        after = {**b["route"], **b["options"][b["chosen"]]}
        delta = difference(before, after)
        if before["polyline"] is None or after["polyline"] is None:
            delta["same_geometry"] = None
        rows.append(
            {
                "leg": index,
                "same_lanes": delta["same_edge_path"] and before["lanes"] == after["lanes"],
                "changed_policy": [key for key in a["policy"] if a["policy"][key] != b["policy"][key]],
                "heading_changed": a["requested_heading_rad"] != b["requested_heading_rad"],
                "cost_delta_s": round(after["cost_s"] - before["cost_s"], 3),
                **delta,
            }
        )
    return {
        "comparable": True,
        "issues": [],
        "legs": rows,
        "totals_delta": {key: round(other_trip["totals"][key] - ref_trip["totals"][key], 3) for key in TOTAL_KEYS},
    }


def main(argv=None):
    config = arguments(argv)
    choices = dict(config.pick)
    compared = dict(config.against_pick)
    tolerance, max_transfer = config.waypoint_tolerance_m, config.max_transfer_m
    try:
        reference = [read_leg(file, choices.get(index)) for index, file in enumerate(config.legs, 1)]
        ref_trip = trip(reference, tolerance, max_transfer)
        report = {
            "format": FORMAT,
            "valid": ref_trip["valid"],
            "waypoint_tolerance_m": tolerance,
            "max_transfer_m": max_transfer,
            "reference": ref_trip,
        }
        if config.against:
            other = [read_leg(file, compared.get(index)) for index, file in enumerate(config.against, 1)]
            other_trip = trip(other, tolerance, max_transfer)
            delta = comparison(reference, other, ref_trip, other_trip, tolerance)
            report.update(valid=delta["comparable"], against=other_trip, comparison=delta)
        output = json.dumps(report, indent=2, allow_nan=False)
    except (ValueError, OverflowError) as error:
        print(error, file=sys.stderr)
        return 1
    print(output)
    return int(not report["valid"])


if __name__ == "__main__":
    sys.exit(main())
