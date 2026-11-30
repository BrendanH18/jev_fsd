"""Read-only summaries of a prepared map for scripts/fetch_map.py: what the streets add up to
(`--stats`) and whether sample trips across it route (`--route-check`). Neither writes a file."""

from __future__ import annotations

import time
from collections import defaultdict
from typing import Optional

from .. import geometry as g

ARTERIALS = ("trunk", "primary", "secondary", "tertiary")


def pack_stats(pack: dict, layer_counts: Optional[dict] = None) -> dict:
    """Street totals of one pack. Lengths are of directed edges, so a two-way street counts twice in
    `directed_km` and once in `street_km`."""
    by_class: dict = defaultdict(float)
    directed = street = lane_m = limit_m = 0.0
    oneway = bike = 0
    seen_pairs = set()
    for edge in pack["edges"]:
        length = edge["length"]
        directed += length
        lane_m += length * edge["lanes"]
        limit_m += length * edge["limit"]
        by_class[edge["cls"]] += length
        oneway += bool(edge.get("oneway"))
        bike += bool(edge.get("bike"))
        pair = tuple(sorted((str(edge["from"]), str(edge["to"])))) + (round(length, 1),)
        if edge.get("oneway") or pair not in seen_pairs:
            street += length
            seen_pairs.add(pair)
    edges = len(pack["edges"])
    footprint = sum(abs(g.polygon_area(b["pts"])) for b in pack["buildings"] if len(b.get("pts", ())) >= 3)
    x0, y0, x1, y1 = pack["extent"]
    return {
        "name": pack.get("name"),
        "extent_km2": round((x1 - x0) * (y1 - y0) / 1e6, 3),
        "nodes": len(pack["nodes"]),
        "edges": edges,
        "lanes": len(pack["lanes"]),
        "directed_km": round(directed / 1000, 2),
        "street_km": round(street / 1000, 2),
        "lane_km": round(lane_m / 1000, 2),
        "km_by_class": {cls: round(m / 1000, 2) for cls, m in sorted(by_class.items(), key=lambda kv: -kv[1])},
        "arterial_share": round(sum(by_class[c] for c in ARTERIALS) / directed, 3) if directed else 0.0,
        "oneway_share": round(oneway / edges, 3) if edges else 0.0,
        "bike_route_edges": bike,
        "mean_limit_kmh": round(limit_m / directed * 3.6, 1) if directed else 0.0,
        "signals": len(pack["intersections"]),
        "stops": len(pack["stops"]),
        "all_way_stops": sum(1 for s in pack["stops"] if s.get("all_way")),
        "yields": len(pack.get("yields", ())),
        "roundabouts": len(pack.get("roundabouts", ())),
        "buildings": len(pack["buildings"]),
        "building_footprint_ha": round(footprint / 1e4, 2),
        "layers": dict(layer_counts or {}),
    }


def render_stats(stats: dict) -> str:
    lines = [
        "map %s: %.3f km2, %d nodes, %d edges, %d lanes"
        % (stats["name"], stats["extent_km2"], stats["nodes"], stats["edges"], stats["lanes"]),
        "  streets %.2f km (%.2f km of directed edges, %.2f lane km), mean limit %.1f km/h"
        % (stats["street_km"], stats["directed_km"], stats["lane_km"], stats["mean_limit_kmh"]),
        "  arterials %.0f%%, one-way edges %.0f%%, %d bike-route edges"
        % (stats["arterial_share"] * 100, stats["oneway_share"] * 100, stats["bike_route_edges"]),
        "  %d signals, %d stops (%d all-way), %d yields, %d roundabouts"
        % (stats["signals"], stats["stops"], stats["all_way_stops"], stats["yields"], stats["roundabouts"]),
        "  %d buildings covering %.2f ha" % (stats["buildings"], stats["building_footprint_ha"]),
        "  km by class: " + ", ".join("%s %.2f" % kv for kv in stats["km_by_class"].items()),
    ]
    for layer, counts in stats["layers"].items():
        shown = ", ".join("%d %s" % (n, label) for label, n in counts.items()) if counts is not None else "absent"
        lines.append("  %-13s %s" % (layer, shown))
    return "\n".join(lines)


def sample_trips(router, trips: int) -> list:
    """`trips` deterministic start and destination poses spread over the map: lane midpoints paired
    across the sorted lane list, so the same map always gives the same trips."""
    lanes = [router.lanes[key] for key in sorted(router.lanes) if router.lanes[key]["length"] >= 20]
    n = len(lanes)
    if n < 2 or trips <= 0:
        return []
    step = max(1, n // trips)
    out = []
    for i in range(trips):
        a = lanes[(i * step) % n]
        b = lanes[(i * step + n // 2 + i) % n]
        if a is b:
            continue
        sx, sy = g.point_at(a["pts"], a["length"] / 2, a["cum"])
        heading = g.heading_at(a["pts"], a["length"] / 2, a["cum"])
        gx, gy = g.point_at(b["pts"], b["length"] / 2, b["cum"])
        out.append(({"x": sx, "y": sy, "heading": heading}, {"x": gx, "y": gy}, (a["edge"], b["edge"])))
    return out


def route_check(router, trips: int = 40) -> dict:
    """Route sample trips; a prepared map's street network should route every one of them."""
    found, lengths, failures, slowest = 0, [], [], 0.0
    sampled = sample_trips(router, trips)
    for start, goal, (from_edge, to_edge) in sampled:
        started = time.perf_counter()
        routes = router.routes(start, goal)
        slowest = max(slowest, (time.perf_counter() - started) * 1000)
        if routes:
            found += 1
            lengths.append(routes[0]["length_m"])
        else:
            reason = router.no_route_reason(start, goal)
            failures.append({"from_edge": from_edge, "to_edge": to_edge, "reason": reason})
    lengths.sort()
    return {
        "trips": len(sampled),
        "routed": found,
        "failures": failures,
        "median_m": lengths[len(lengths) // 2] if lengths else None,
        "longest_m": lengths[-1] if lengths else None,
        "slowest_ms": round(slowest, 1),
        "ok": found == len(sampled) and bool(sampled),
    }


def render_route_check(area: str, report: dict) -> str:
    lines = [
        "%s %s: %d of %d trips routed, median %s m, longest %s m, slowest search %.1f ms"
        % (
            area,
            "PASS" if report["ok"] else "FAIL",
            report["routed"],
            report["trips"],
            "-" if report["median_m"] is None else "%.0f" % report["median_m"],
            "-" if report["longest_m"] is None else "%.0f" % report["longest_m"],
            report["slowest_ms"],
        )
    ]
    for failure in report["failures"]:
        lines.append("  %s -> %s: %s" % (failure["from_edge"], failure["to_edge"], failure["reason"]))
    return "\n".join(lines)


def _flat(stats: dict) -> dict:
    out = {}
    for key, value in stats.items():
        if key == "km_by_class":
            out.update({"km_by_class.%s" % cls: km for cls, km in value.items()})
        elif key == "layers":
            for layer, counts in value.items():
                for label, n in (counts or {}).items():
                    out["%s.%s" % (layer, label)] = n
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            out[key] = value
    return out


def stats_changes(current: dict, reference: dict) -> list:
    """[(field, reference value, current value)] for every number that differs between two maps'
    statistics (a field only one of them has counts as 0 in the other), in field order."""
    now, before = _flat(current), _flat(reference)
    return [
        (field, before.get(field, 0), now.get(field, 0))
        for field in sorted(now.keys() | before.keys())
        if before.get(field, 0) != now.get(field, 0)
    ]


def render_changes(area: str, changes: list) -> str:
    if not changes:
        return "%s: the same statistics as the reference" % area
    count = "1 statistic differs" if len(changes) == 1 else "%d statistics differ" % len(changes)
    lines = ["%s: %s from the reference" % (area, count)]
    lines.extend("  %-32s %s -> %s" % change for change in changes)
    return "\n".join(lines)
