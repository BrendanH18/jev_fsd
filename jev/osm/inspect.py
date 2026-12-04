"""Questions about a prepared map for `scripts/inspect_map.py`: where something is, what a street is
like, and how far a drive gets. Nothing here writes a file, uses the network or changes a route.

A report is `{"summary": {...}, "rows": [...]}`. A row about a place has its `x` and `y` in metres; the
command adds its longitude and latitude."""

from __future__ import annotations

import heapq
import json
import math
from collections import defaultdict
from functools import cached_property

from .. import geometry as g
from ..drives import destinations, suggested_drives
from ..routing import SHARP_TURN, Router
from .stats import ARTERIALS

BEND_WINDOW_M = 12.0
MAX_BEND_RADIUS_M = 60.0
SHORT_EDGE_M = 10.0
DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


class MapView:
    """A prepared pack and its layers, with the lookups the reports share."""

    def __init__(self, pack: dict, layers: dict):
        self.pack = pack
        self.layers = layers
        self.edges = {edge["id"]: edge for edge in pack["edges"]}
        self.nodes = {node["id"]: node for node in pack["nodes"]}
        self.incoming: dict = defaultdict(list)
        self.outgoing: dict = defaultdict(list)
        for edge in pack["edges"]:
            self.incoming[edge["to"]].append(edge)
            self.outgoing[edge["from"]].append(edge)

    @cached_property
    def router(self) -> Router:
        return Router({**self.pack, "restrictions": self.layers.get("restrictions") or {}})

    def records(self, layer: str, key: str) -> list:
        return (self.layers.get(layer) or {}).get(key) or []

    def streets_at(self, node: str) -> list:
        """The named streets that meet at a node, in alphabetical order."""
        return sorted({e["name"] for e in (*self.incoming[node], *self.outgoing[node]) if e.get("name")})

    def arms(self, node: str) -> int:
        """Streets leading away from a node, whichever way their traffic runs."""
        return len({e["from"] for e in self.incoming[node]} | {e["to"] for e in self.outgoing[node]})

    def place(self, node: str) -> dict:
        return {"x": self.nodes[node]["x"], "y": self.nodes[node]["y"]}

    def controls_at(self, node: str) -> list:
        return sorted({e["control"]["type"] for e in self.incoming[node] if e.get("control")})

    def ahead(self, edge: dict) -> list:
        """The same street's next edges, leaving out turns off it."""
        return [
            other
            for other in self.outgoing[edge["to"]]
            if other["to"] != edge["from"]
            and other.get("name") == edge.get("name")
            and self.router.turn(edge["id"], other["id"]) == "straight"
        ]


def edge_middle(edge: dict) -> dict:
    x, y = g.point_at(edge["pts"], edge["length"] / 2)
    return {"x": g.r1(x), "y": g.r1(y)}


def _kmh(edge: dict) -> int:
    return round(edge["limit"] * 3.6)


def streets(view: MapView) -> dict:
    """Every named street with its length, classes, speed limits and controls, longest first."""
    found: dict = {}
    for edge in view.edges.values():
        if not edge.get("name"):
            continue
        street = found.setdefault(
            edge["name"], {"m": 0.0, "edges": 0, "classes": set(), "limits": set(), "controls": [], "oneway": 0}
        )
        street["m"] += edge["length"]
        street["edges"] += 1
        street["classes"].add(edge["cls"])
        street["limits"].add(_kmh(edge))
        street["oneway"] += bool(edge.get("oneway"))
        if edge.get("control"):
            street["controls"].append(edge["control"]["type"])
    rows = [
        {
            "street": name,
            "directed_km": round(s["m"] / 1000, 2),
            "edges": s["edges"],
            "classes": sorted(s["classes"]),
            "limits_kmh": sorted(s["limits"]),
            "one_way": s["oneway"] == s["edges"],
            "signals": s["controls"].count("signal"),
            "stops": s["controls"].count("stop"),
        }
        for name, s in found.items()
    ]
    rows.sort(key=lambda row: (-row["directed_km"], row["street"]))
    unnamed = sum(1 for edge in view.edges.values() if not edge.get("name"))
    return {"summary": {"streets": len(rows), "unnamed_edges": unnamed}, "rows": rows}


def _named(view: MapView, text: str) -> list:
    """The street names `text` picks out: an exact match alone, otherwise every name containing it."""
    wanted = " ".join(text.lower().split())
    names = sorted({edge["name"] for edge in view.edges.values() if edge.get("name")})
    exact = [name for name in names if name.lower() == wanted]
    return exact or [name for name in names if wanted and wanted in name.lower()]


def require_street(view: MapView, text: str) -> list:
    names = _named(view, text)
    if not names:
        raise ValueError(f"no street named {text!r} on this map; run the streets report to list them")
    return names


def blocks(view: MapView, name: str) -> dict:
    """The directed edges of one street with the cross streets at each end."""
    names = require_street(view, name)
    rows = []
    for edge in view.edges.values():
        if edge.get("name") not in names:
            continue

        def cross(node):
            return [street for street in view.streets_at(node) if street != edge["name"]]

        rows.append(
            {
                "edge": edge["id"],
                "street": edge["name"],
                "from": cross(edge["from"]),
                "to": cross(edge["to"]),
                "length_m": g.r1(edge["length"]),
                "lanes": edge["lanes"],
                "limit_kmh": _kmh(edge),
                "control": edge["control"]["type"] if edge.get("control") else None,
                **edge_middle(edge),
            }
        )
    return {"summary": {"streets": names, "edges": len(rows)}, "rows": rows}


def corner(view: MapView, first: str, second: str) -> dict:
    """Where two streets meet, with the control there and the edges that arrive."""
    a, b = set(require_street(view, first)), set(require_street(view, second))
    rows = []
    for node in view.nodes:
        here = set(view.streets_at(node))
        if not any(one != other for one in here & a for other in here & b):
            continue
        rows.append(
            {
                "node": node,
                "streets": sorted(here),
                "controls": view.controls_at(node),
                "arriving": sorted(e["id"] for e in view.incoming[node]),
                **view.place(node),
            }
        )
    return {"summary": {"corners": len(rows)}, "rows": rows}


def limits(view: MapView) -> dict:
    """How much road has each speed limit."""
    metres: dict = defaultdict(float)
    edges: dict = defaultdict(int)
    for edge in view.edges.values():
        metres[_kmh(edge)] += edge["length"]
        edges[_kmh(edge)] += 1
    total = sum(metres.values())
    rows = [
        {
            "limit_kmh": kmh,
            "directed_km": round(metres[kmh] / 1000, 2),
            "share": round(metres[kmh] / total, 3),
            "edges": edges[kmh],
        }
        for kmh in sorted(metres)
    ]
    return {"summary": {"limits": len(rows), "directed_km": round(total / 1000, 2)}, "rows": rows}


def limit_changes(view: MapView) -> dict:
    """Places where the speed limit changes while the street goes on, biggest change first."""
    rows = []
    for edge in view.edges.values():
        for after in view.ahead(edge):
            if _kmh(after) != _kmh(edge):
                rows.append(
                    {
                        "street": edge.get("name") or "",
                        "from_edge": edge["id"],
                        "to_edge": after["id"],
                        "from_kmh": _kmh(edge),
                        "to_kmh": _kmh(after),
                        **view.place(edge["to"]),
                    }
                )
    rows.sort(key=lambda row: (-abs(row["to_kmh"] - row["from_kmh"]), row["from_edge"], row["to_edge"]))
    return {"summary": {"changes": len(rows)}, "rows": rows}


def lane_drops(view: MapView) -> dict:
    """Places where a street loses a lane while it goes on."""
    rows = []
    for edge in view.edges.values():
        for after in view.ahead(edge):
            if after["lanes"] < edge["lanes"]:
                rows.append(
                    {
                        "street": edge.get("name") or "",
                        "from_edge": edge["id"],
                        "to_edge": after["id"],
                        "lanes_before": edge["lanes"],
                        "lanes_after": after["lanes"],
                        **view.place(edge["to"]),
                    }
                )
    rows.sort(key=lambda row: (row["lanes_after"] - row["lanes_before"], row["from_edge"], row["to_edge"]))
    return {"summary": {"lane_drops": len(rows)}, "rows": rows}


def junctions(view: MapView) -> dict:
    """Junctions by how many streets meet there, with the control on each."""
    rows = [
        {
            "node": node,
            "arms": view.arms(node),
            "streets": view.streets_at(node),
            "controls": view.controls_at(node),
            **view.place(node),
        }
        for node in view.nodes
        if view.arms(node) >= 3
    ]
    rows.sort(key=lambda row: (-row["arms"], row["node"]))
    controlled = sum(1 for row in rows if row["controls"])
    return {"summary": {"junctions": len(rows), "with_a_control": controlled}, "rows": rows}


def uncontrolled(view: MapView) -> dict:
    """Junctions of two or more main streets where nobody has a signal, stop or yield."""
    rows = []
    for node in view.nodes:
        arms = view.arms(node)
        if arms < 3 or view.controls_at(node):
            continue
        main = {
            e["name"]
            for e in (*view.incoming[node], *view.outgoing[node])
            if e["cls"] in ARTERIALS and e.get("name") and not e.get("ring")
        }
        if len(main) >= 2:
            rows.append({"node": node, "arms": arms, "streets": sorted(main), **view.place(node)})
    rows.sort(key=lambda row: (-row["arms"], row["node"]))
    return {"summary": {"junctions": len(rows)}, "rows": rows}


def sharp_turns(view: MapView) -> dict:
    """Turns sharper than 130 degrees, which the router refuses wherever there is another way on."""
    rows = []
    for edge in view.edges.values():
        for after in view.outgoing[edge["to"]]:
            angle = view.router.turn_angle(edge["id"], after["id"])
            if after["to"] == edge["from"] or abs(angle) <= SHARP_TURN:
                continue
            rows.append(
                {
                    "from_edge": edge["id"],
                    "to_edge": after["id"],
                    "from_street": edge.get("name") or "",
                    "to_street": after.get("name") or "",
                    "angle_deg": round(math.degrees(angle), 1),
                    "refused": view.router.turn_penalty(edge["id"], after["id"]) >= 1e5,
                    **view.place(edge["to"]),
                }
            )
    rows.sort(key=lambda row: (-abs(row["angle_deg"]), row["from_edge"], row["to_edge"]))
    return {"summary": {"turns": len(rows), "refused": sum(row["refused"] for row in rows)}, "rows": rows}


def short_edges(view: MapView) -> dict:
    """Edges under 10 m, where a lane join or a stop line has little room."""
    rows = [
        {
            "edge": edge["id"],
            "street": edge.get("name") or "",
            "length_m": g.r2(edge["length"]),
            "roundabout": edge.get("ring"),
            **edge_middle(edge),
        }
        for edge in view.edges.values()
        if edge["length"] < SHORT_EDGE_M
    ]
    rows.sort(key=lambda row: (row["length_m"], row["edge"]))
    return {"summary": {"edges": len(rows), "of": len(view.edges)}, "rows": rows}


def bends(view: MapView) -> dict:
    """The tightest bends within a street (not turns at junctions), by radius."""
    rows = []
    seen = set()
    for edge in view.edges.values():
        both_ways = (frozenset((edge["from"], edge["to"])), round(edge["length"]))
        if edge.get("ring") or both_ways in seen or edge["length"] <= BEND_WINDOW_M:
            continue
        cum = g.cumulative_s(edge["pts"])
        tightest, where = math.inf, 0.0
        for step in range(int(cum[-1] - BEND_WINDOW_M) + 1):
            change = abs(g.turn_angle(g.heading_at(edge["pts"], step, cum), g.heading_at(edge["pts"], step + 12, cum)))
            if change > 0 and BEND_WINDOW_M / change < tightest:
                tightest, where = BEND_WINDOW_M / change, step + BEND_WINDOW_M / 2
        if tightest > MAX_BEND_RADIUS_M:
            continue
        seen.add(both_ways)
        x, y = g.point_at(edge["pts"], where, cum)
        rows.append(
            {
                "edge": edge["id"],
                "street": edge.get("name") or "",
                "radius_m": g.r1(tightest),
                "at_m": g.r1(where),
                "limit_kmh": _kmh(edge),
                "x": g.r1(x),
                "y": g.r1(y),
            }
        )
    rows.sort(key=lambda row: (row["radius_m"], row["edge"]))
    return {"summary": {"bends": len(rows)}, "rows": rows}


def roundabouts(view: MapView) -> dict:
    """Each roundabout's size, entries, exits and yield lines, and any entry without one."""
    yields = {record["edge"] for record in view.pack.get("yields", ())}
    rows = []
    for ring in view.pack.get("roundabouts", ()):
        circle = set(ring["edges"])
        nodes = {view.edges[eid][end] for eid in circle for end in ("from", "to")}
        entries = [e["id"] for node in nodes for e in view.incoming[node] if e["id"] not in circle]
        exits = [e["id"] for node in nodes for e in view.outgoing[node] if e["id"] not in circle]
        rows.append(
            {
                "roundabout": ring["id"],
                "outer_radius_m": ring["outer_r"],
                "entries": len(entries),
                "exits": len(exits),
                "entries_without_yield": sorted(set(entries) - yields),
                "streets": sorted({s for node in nodes for s in view.streets_at(node)}),
                "x": ring["x"],
                "y": ring["y"],
            }
        )
    missing = sum(len(row["entries_without_yield"]) for row in rows)
    return {"summary": {"roundabouts": len(rows), "entries_without_yield": missing}, "rows": rows}


def crosswalks(view: MapView) -> dict:
    """Marked mid-block crosswalks with their markings, island, street and speed limit."""
    rows = []
    for crossing in view.records("crossings", "crossings"):
        edge = view.edges[crossing["edge"]]
        rows.append(
            {
                "crosswalk": crossing["id"],
                "street": edge.get("name") or "",
                "edge": edge["id"],
                "markings": crossing["markings"],
                "island": bool(crossing["island"]),
                "pedestrian_crossover": bool(crossing.get("pxo")),
                "limit_kmh": _kmh(edge),
                "lanes": edge["lanes"],
                "x": crossing["x"],
                "y": crossing["y"],
            }
        )
    rows.sort(key=lambda row: (-row["limit_kmh"], -row["lanes"], row["crosswalk"]))
    return {"summary": {"crosswalks": len(rows)}, "rows": rows}


def transit(view: MapView) -> dict:
    """Each bus and streetcar route with its length on the map, stops and their spacing."""
    rows = []
    for route in view.records("transit", "routes"):
        metres = sum(run["length"] for run in route["runs"])
        stops = sum(len(run["stops"]) for run in route["runs"])
        rows.append(
            {
                "route": route["ref"],
                "name": route["name"],
                "mode": route["mode"],
                "runs": len(route["runs"]),
                "km": round(metres / 1000, 2),
                "stops": stops,
                "m_per_stop": round(metres / stops) if stops else None,
            }
        )
    rows.sort(key=lambda row: (row["mode"], -row["km"], row["name"]))
    places = len(view.records("transit", "stops"))
    return {"summary": {"routes": len(rows), "stop_places": places}, "rows": rows}


def _hours(rule: dict) -> str:
    held = ", ".join(DAYS[day] for day in sorted(rule["days"]))
    start, end = (f"{minute // 60}:{minute % 60:02}" for minute in (rule["start"], rule["end"]))
    return f"{held} {start} to {end}"


def zones(view: MapView) -> dict:
    """School and playground zones with their streets and the length of road each covers."""
    rows = []
    for zone in view.records("zones", "zones"):
        spans = zone["spans"]
        longest = max(spans, key=lambda span: span["to"] - span["from"])
        x, y = g.point_at(view.edges[longest["edge"]]["pts"], (longest["from"] + longest["to"]) / 2)
        rows.append(
            {
                "zone": zone["kind"],
                "name": zone.get("name") or "",
                "streets": sorted({view.edges[span["edge"]].get("name") or "unnamed" for span in spans}),
                "directed_m": round(sum(span["to"] - span["from"] for span in spans)),
                "x": g.r1(x),
                "y": g.r1(y),
            }
        )
    rows.sort(key=lambda row: (row["zone"], -row["directed_m"], row["name"]))
    return {"summary": {"zones": len(rows), "schools": sum(row["zone"] == "school" for row in rows)}, "rows": rows}


def bus_lanes(view: MapView) -> dict:
    """Bus lanes with their street, who may use them and the hours they hold."""
    rows = []
    for lane in view.records("buslanes", "lanes"):
        edge = view.edges[lane["edge"]]
        rows.append(
            {
                "street": edge.get("name") or "",
                "edge": edge["id"],
                "lane": lane["lane"],
                "allowed": lane["allowed"],
                "hours": "; ".join(map(_hours, lane["hours"])) if lane["hours"] else "always",
                "length_m": round(edge["length"]),
                **edge_middle(edge),
            }
        )
    rows.sort(key=lambda row: (row["street"], row["edge"], row["lane"]))
    return {"summary": {"lanes": len(rows), "at_some_hours": sum(r["hours"] != "always" for r in rows)}, "rows": rows}


def rail_crossings(view: MapView) -> dict:
    """Level crossings with their street, whether trains or trams use them, and their lights and gates."""
    tracks = {track["id"]: track for track in view.records("rail", "tracks")}
    rows = [
        {
            "crossing": crossing["id"],
            "streets": sorted({view.edges[at["edge"]].get("name") or "unnamed" for at in crossing["edges"]}),
            "track": tracks[crossing["track"]]["kind"],
            "lights": crossing["lights"],
            "gates": crossing["gates"],
            "x": crossing["x"],
            "y": crossing["y"],
        }
        for crossing in view.records("rail", "crossings")
    ]
    rows.sort(key=lambda row: (row["gates"], row["lights"], row["crossing"]))
    unguarded = sum(not (row["lights"] or row["gates"]) for row in rows)
    return {"summary": {"crossings": len(rows), "without_lights_or_gates": unguarded}, "rows": rows}


def banned_turns(view: MapView) -> dict:
    """The turns signs forbid, with the streets, the rule and the hours it holds."""

    def hours(record):
        if record.get("condition"):
            return _hours(record["condition"])
        lifted = "; ".join(_hours(rule) for rule in record.get("suppressed_conditions", []))
        return f"always, except {lifted}" if lifted else "always"

    rows = []
    for record in view.records("restrictions", "restrictions"):
        edge = view.edges[record["from"]]
        onto = {view.edges[target].get("name") or "" for target in record["to"]}
        rows.append(
            {
                "from_edge": edge["id"],
                "street": edge.get("name") or "",
                "rule": record["kind"].replace("_", " "),
                "onto": sorted(onto),
                "hours": hours(record),
                **view.place(edge["to"]),
            }
        )
    rows.sort(key=lambda row: (row["street"], row["from_edge"], row["rule"]))
    return {"summary": {"rules": len(rows), "at_some_hours": sum(r["hours"] != "always" for r in rows)}, "rows": rows}


def dead_ends(view: MapView) -> dict:
    """Edges a car can only leave by turning round, where a drive can get stuck."""
    rows = [
        {
            "edge": edge["id"],
            "street": edge.get("name") or "",
            "length_m": g.r1(edge["length"]),
            "way_out": "turn round" if view.outgoing[edge["to"]] else "none",
            **view.place(edge["to"]),
        }
        for edge in view.edges.values()
        if all(after["to"] == edge["from"] for after in view.outgoing[edge["to"]])
    ]
    rows.sort(key=lambda row: (row["way_out"], row["street"], row["edge"]))
    return {"summary": {"dead_ends": len(rows), "no_way_out": sum(r["way_out"] == "none" for r in rows)}, "rows": rows}


def skipped_restrictions(view: MapView) -> dict:
    """Turn restrictions OpenStreetMap has that the importer left out, and why."""
    rows = [
        {"relation": record["id"], "reason": record["reason"], "value": record.get("value") or ""}
        for record in view.records("restrictions", "skipped")
    ]
    kept = len(view.records("restrictions", "restrictions")) + len(view.records("restrictions", "red_turns"))
    return {"summary": {"skipped": len(rows), "kept": kept}, "rows": rows}


def coverage(view: MapView) -> dict:
    """What each kind of mapped feature comes to per kilometre of directed road."""
    km = sum(edge["length"] for edge in view.edges.values()) / 1000
    counts = {
        "signals": len(view.pack["intersections"]),
        "stop_signs": len(view.pack["stops"]),
        "crosswalks": len(view.records("crossings", "crossings")),
        "speed_humps": len(view.records("calming", "devices")),
        "driveways": len(view.records("driveways", "driveways")),
        "turn_restrictions": len(view.records("restrictions", "restrictions")),
        "red_turn_bans": len(view.records("restrictions", "red_turns")),
        "level_crossings": len(view.records("rail", "crossings")),
        "scrambles": len(view.records("scrambles", "scrambles")),
        "contraflow_edges": len(view.records("contraflow", "edges")),
        "bus_lanes": len(view.records("buslanes", "lanes")),
        "bridge_spans": len(view.records("bridges", "spans")),
    }
    rows = [{"feature": name, "count": n, "per_km": round(n / km, 2)} for name, n in counts.items()]
    rows.sort(key=lambda row: (-row["count"], row["feature"]))
    return {"summary": {"directed_km": round(km, 2)}, "rows": rows}


def sizes(view: MapView) -> dict:
    """The JSON bytes each part of the map takes, largest first."""

    def weigh(value) -> int:
        return len(json.dumps(value, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))

    parts = [("pack." + key, value) for key, value in view.pack.items()]
    parts += [("layer." + key, value) for key, value in view.layers.items() if value is not None]
    rows = [{"part": name, "bytes": weigh(value)} for name, value in parts]
    rows.sort(key=lambda row: (-row["bytes"], row["part"]))
    total = sum(row["bytes"] for row in rows)
    for row in rows:
        row["share"] = round(row["bytes"] / total, 3)
    return {"summary": {"bytes": total}, "rows": rows}


def _snap(view: MapView, at: tuple) -> dict:
    x, y, *heading = at
    snap = view.router.snap(x, y, heading[0] if heading else None)
    if snap is None:
        raise ValueError("no drivable lane within 60 m of that point")
    return snap


def near(view: MapView, at: tuple) -> dict:
    """The lanes nearest a point, with their edge, station and heading."""
    x, y, *_ = at
    rows = []
    for snap in view.router.snap_all(x, y, slack_m=60):
        summary = view.router.snap_summary(snap)
        rows.append(
            {
                "edge": summary["edge"],
                "street": summary["street"],
                "lane": summary["lane"],
                "s": summary["s"],
                "distance_m": summary["distance_m"],
                "heading_deg": round(math.degrees(summary["heading"]), 1),
                "x": g.r1(snap["point"][0]),
                "y": g.r1(snap["point"][1]),
            }
        )
    return {"summary": {"lanes": len(rows)}, "rows": rows}


def reach(view: MapView, at: tuple, seconds: float) -> dict:
    """The streets a car gets to the far end of within a time, at the speed limits and turn costs routes use."""
    router = view.router
    snap = _snap(view, at)
    first = snap["edge"]
    cost = {first: (view.edges[first]["length"] - snap["s"]) / max(view.edges[first]["limit"], 1.0)}
    queue, done = [(cost[first], first)], set()
    while queue:
        so_far, edge = heapq.heappop(queue)
        if edge in done:
            continue
        done.add(edge)
        for after in router.successors(edge):
            edge_s = view.edges[after]["length"] / max(view.edges[after]["limit"], 1.0)
            total = so_far + router.turn_penalty(edge, after) + edge_s
            if total < min(cost.get(after, math.inf), 1e5):
                cost[after] = total
                heapq.heappush(queue, (total, after))
    inside = {edge: s for edge, s in cost.items() if s <= seconds}
    rows = [
        {
            "edge": edge,
            "street": view.edges[edge].get("name") or "",
            "seconds": round(s, 1),
            "x": g.r1(view.edges[edge]["pts"][-1][0]),
            "y": g.r1(view.edges[edge]["pts"][-1][1]),
        }
        for edge, s in sorted(inside.items(), key=lambda item: (-item[1], item[0]))
    ]
    summary = {
        "from_edge": first,
        "within_s": seconds,
        "edges": len(inside),
        "share": round(len(inside) / len(view.edges), 3),
        "never_reached": len(view.edges) - len(cost),
    }
    return {"summary": summary, "rows": rows}


def drives(view: MapView, at: tuple) -> dict:
    """The drives the app suggests from a point, with how many destinations were tried to find them."""
    snap = _snap(view, at)
    start = {"x": at[0], "y": at[1], "heading": at[2] if len(at) > 2 else snap["heading"]}
    tried = destinations(view.router, start)
    reached = sum(bool(view.router.routes(start, {"x": x, "y": y}, k=1)) for x, y in tried.values())
    rows = [
        {
            "drive": drive["title"],
            "length_m": drive["length_m"],
            "signals": drive["signals"],
            "stops": drive["stops"],
            "turns": drive["turns"],
            "x": g.r1(drive["destination"][0]),
            "y": g.r1(drive["destination"][1]),
        }
        for drive in suggested_drives(view.router, start)
    ]
    summary = {"from_edge": snap["edge"], "destinations_tried": len(tried), "reachable": reached}
    return {"summary": summary, "rows": rows}
