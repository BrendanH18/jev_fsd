"""Routing over the map pack: snap a pose to a lane, A* over directed edges with turn penalties,
alternatives, and a drivable polyline with rounded corners and a turn list.

The router works on the serialized pack (plain dicts), so the same code serves the HTTP API and
the tests, and nothing here depends on the OSM modules.
"""

from __future__ import annotations

import heapq
import math
import threading
from bisect import bisect_left, bisect_right
from collections import OrderedDict
from collections.abc import Mapping
from copy import deepcopy
from typing import Dict, List, Optional, Sequence, Tuple

from . import geometry as g
from .shapes import EdgeSummary, Explanation, GraphStats, Route, SnapSummary
from .osm.restrictions import banned, in_effect  # noqa: F401

TURN_PENALTY_S = {"straight": 0.0, "right": 2.0, "left": 4.0, "uturn": 20.0}
SHARP_TURN_DEG = 130.0
# The same limit in radians, worked out as static/js/sim/npc.js and static/js/demo/routing.js do, so
# the three compare a turn angle with the very same number: a turn of exactly 130 degrees is allowed.
SHARP_TURN = SHARP_TURN_DEG * math.pi / 180
MAX_LIMIT_MPS = 29.0
FILLET_RADIUS_M = 6.0
FILLET_MIN_DEG = 20.0
BLEND_M = 4.0
RESAMPLE_M = 1.0
ALT_COST_FACTOR = 1.6
ALT_MIN_DIFFERENT = 0.25
GRID_CELL_M = 50.0
# Finished route searches each router keeps (about 0.2 MB for a 2 km route); the drive suggestions ask
# for up to 32 routes from one place, and the app asks again when the picker reopens.
ROUTE_CACHE_SIZE = 64


def _key_number(value):
    """A cache key part that tells apart every input a search could treat differently: the type (a huge
    int is not its float), the value, and the sign of a zero."""
    if value is None:
        return None
    if isinstance(value, float):
        return (float, value, math.copysign(1.0, value))
    return (type(value), value)


def _route_key(start, goal, k, restrictions, hour, weekday, avoid):
    try:
        key = (
            tuple(_key_number(start.get(axis)) for axis in ("x", "y", "heading")),
            tuple(_key_number(goal.get(axis)) for axis in ("x", "y")),
            k,
            restrictions,
            _key_number(hour),
            weekday,
            avoid,
        )
        hash(key)
    except TypeError:
        return None
    return key


def _finite_number(value, field):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field} must be a finite number")
    try:
        finite = math.isfinite(value)
    except OverflowError:
        finite = False
    if not finite:
        raise ValueError(f"{field} must be a finite number")


def _nonnegative(value, field):
    _finite_number(value, field)
    if value < 0:
        raise ValueError(f"{field} must be nonnegative")


def _pose(pose, field):
    if not isinstance(pose, Mapping):
        raise ValueError(f"{field} must be an object with x and y coordinates")
    for axis in ("x", "y"):
        _finite_number(pose.get(axis), f"{field}.{axis}")


def _clock(restrictions, hour, weekday):
    if not isinstance(restrictions, bool):
        raise ValueError("restrictions must be a boolean")
    _finite_number(hour, "hour")
    if type(weekday) is not int:
        raise ValueError("weekday must be an integer")


def _avoid_edges(avoid):
    if avoid is None:
        return None
    if not isinstance(avoid, (list, tuple, set, frozenset)) or not all(isinstance(e, str) for e in avoid):
        raise ValueError("avoid must contain edge ids")
    return frozenset(avoid) or None


def _records(value, field):
    if not isinstance(value, (list, tuple)):
        raise ValueError(f"{field} must be a list of records")
    for i, item in enumerate(value):
        if not isinstance(item, Mapping):
            raise ValueError(f"{field}[{i}] must be a record")
    return value


def _id(value, field):
    if not isinstance(value, str) or not value:
        raise ValueError(f"{field} must be a nonempty id")


def _line(pts, field):
    if not isinstance(pts, (list, tuple)) or len(pts) < 2:
        raise ValueError(f"{field} must contain at least two points")
    for point in pts:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            raise ValueError(f"{field} points must be x, y pairs")
        for coordinate in point:
            _finite_number(coordinate, f"{field} coordinate")
    cum = g.cumulative_s(pts)
    if not math.isfinite(cum[-1]):
        raise ValueError(f"{field} length must be finite")
    return cum


def _restriction_records(pack):
    layer = pack.get("restrictions")
    return layer.get("restrictions", ()) if isinstance(layer, Mapping) else ()


class Router:
    def __init__(self, pack: dict):
        if not isinstance(pack, Mapping):
            raise ValueError("routing pack must be an object")
        self.pack = pack
        self.edges: Dict[str, dict] = {}
        self.lanes: Dict[Tuple[str, int], dict] = {}
        self.out_edges: Dict[str, List[str]] = {}
        self._cum: Dict[str, List[float]] = {}
        for i, e in enumerate(_records(pack.get("edges"), "edges")):
            eid = e.get("id")
            _id(eid, f"edges[{i}].id")
            if eid in self.edges:
                raise ValueError(f"duplicate edge id {eid!r}")
            _id(e.get("from"), f"edge {eid!r} source")
            _id(e.get("to"), f"edge {eid!r} target")
            self._cum[eid] = _line(e.get("pts"), f"edge {eid!r} geometry")
            if "length" in e:
                _nonnegative(e["length"], f"edge {eid!r} length")
            if "limit" in e:
                _nonnegative(e["limit"], f"edge {eid!r} speed limit")
            if "lanes" in e and (type(e["lanes"]) is not int or e["lanes"] < 1):
                raise ValueError(f"edge {eid!r} lane count must be a positive integer")
            if "name" in e and not isinstance(e["name"], str):
                raise ValueError(f"edge {eid!r} name must be text")
            self.edges[eid] = e
            self.out_edges.setdefault(e["from"], []).append(eid)
        for i, lane in enumerate(_records(pack.get("lanes"), "lanes")):
            eid, idx = lane.get("edge"), lane.get("idx")
            _id(eid, f"lanes[{i}].edge")
            if eid not in self.edges:
                raise ValueError(f"lanes[{i}] references unknown edge {eid!r}")
            if type(idx) is not int or idx < 0:
                raise ValueError(f"lanes[{i}].idx must be a nonnegative integer")
            count = self.edges[eid].get("lanes")
            if count is not None and idx >= count:
                raise ValueError(f"lane {idx} is outside edge {eid!r} lane count {count}")
            key = (eid, idx)
            if key in self.lanes:
                raise ValueError(f"duplicate lane {idx} for edge {eid!r}")
            lane = dict(lane)
            lane["cum"] = _line(lane.get("pts"), f"edge {eid!r} lane {idx} geometry")
            lane["length"] = lane["cum"][-1]
            self.lanes[key] = lane
        self._grid: Dict[Tuple[int, int], List[Tuple[str, int]]] = {}
        for key, lane in self.lanes.items():
            for cell in _cells_of_polyline(lane["pts"]):
                self._grid.setdefault(cell, []).append(key)
        self._restriction_source = None
        self._restriction_index: Dict[Tuple[str, str], List[dict]] = {}
        self._build_restriction_index()
        # Finished route searches, keyed by their exact arguments (see routes and cache_info).
        self._route_cache: "OrderedDict[tuple, List[dict]]" = OrderedDict()
        self._route_cache_source = _restriction_records(pack)
        self._route_cache_lock = threading.Lock()
        self._route_cache_hits = 0
        self._route_cache_misses = 0

    def _build_restriction_index(self) -> None:
        records = _restriction_records(self.pack)
        index: Dict[Tuple[str, str], List[dict]] = {}
        for i, r in enumerate(_records(records, "routing restrictions")):
            src = r.get("from")
            _id(src, f"routing restrictions[{i}].from")
            if src not in self.edges:
                continue
            to_edges = r.get("to") or ()
            if not isinstance(to_edges, (list, tuple)) or any(not isinstance(e, str) for e in to_edges):
                raise ValueError(f"routing restrictions[{i}].to must contain edge ids")
            kind = r.get("kind")
            if not isinstance(kind, str) or not kind.startswith(("only_", "no_")):
                raise ValueError(f"routing restrictions[{i}].kind must be an only_ or no_ restriction")
            if kind.startswith("only_"):
                allowed = set(to_edges)
                for nxt in self.successors(src):
                    if nxt not in allowed:
                        index.setdefault((src, nxt), []).append(r)
            else:
                for nxt in to_edges:
                    index.setdefault((src, nxt), []).append(r)
        self._restriction_source = records
        self._restriction_index = index

    # Edge helpers

    def successors(self, edge_id: str) -> List[str]:
        edge = self.edges.get(edge_id)
        return self.out_edges.get(edge["to"], []) if edge else []

    def heading_in(self, edge_id: str) -> float:
        pts = self.edges[edge_id]["pts"]
        return g.heading_of(pts[-2], pts[-1])

    def heading_out(self, edge_id: str) -> float:
        pts = self.edges[edge_id]["pts"]
        return g.heading_of(pts[0], pts[1])

    def turn(self, edge_in: str, edge_out: str) -> str:
        return g.classify_turn(self.turn_angle(edge_in, edge_out))

    def turn_penalty(self, edge_in: str, edge_out: str) -> float:
        angle = self.turn_angle(edge_in, edge_out)
        kind = g.classify_turn(angle)
        # A turn sharper than SHARP_TURN (130 degrees) doubles back on itself (the tip of a traffic island
        # where the two one-way halves of a street meet): no car makes it, so treat it as a U-turn.
        if abs(angle) > SHARP_TURN:
            kind = "uturn"
        if kind == "uturn" and len(self.successors(edge_in)) > 1:
            return 1e6  # only at dead ends
        return TURN_PENALTY_S[kind]

    def turn_angle(self, edge_in: str, edge_out: str) -> float:
        return g.turn_angle(self.heading_in(edge_in), self.heading_out(edge_out))

    # Snapping

    def _nearby_lane_keys(self, x: float, y: float, max_m: float) -> List[Tuple[str, int]]:
        cx, cy = int(math.floor(x / GRID_CELL_M)), int(math.floor(y / GRID_CELL_M))
        radius = int(math.ceil(max_m / GRID_CELL_M))
        candidates = set()
        if (2 * radius + 1) ** 2 > len(self._grid):
            for (i, j), keys in self._grid.items():
                if abs(i - cx) <= radius and abs(j - cy) <= radius:
                    candidates.update(keys)
        else:
            for i in range(cx - radius, cx + radius + 1):
                for j in range(cy - radius, cy + radius + 1):
                    candidates.update(self._grid.get((i, j), ()))
        # Strict distance comparisons keep the first match. Break ties by edge ID, then lane index.
        return sorted(candidates)

    def snap(
        self,
        x: float,
        y: float,
        heading: Optional[float] = None,
        max_m: float = 60.0,
        heading_tolerance: float = math.radians(60),
    ) -> Optional[dict]:
        """Nearest lane point. With a heading, lanes pointing the other way are ignored (within
        the tolerance) unless nothing else is nearby."""
        _finite_number(x, "snap x")
        _finite_number(y, "snap y")
        _nonnegative(max_m, "snap radius")
        _nonnegative(heading_tolerance, "heading tolerance")
        if heading is not None:
            _finite_number(heading, "snap heading")
        candidates = self._nearby_lane_keys(x, y, max_m)
        best, fallback = None, None
        for key in candidates:
            lane = self.lanes[key]
            proj = g.project_point(lane["pts"], (x, y), lane["cum"])
            distance = proj["distance"]
            if distance > max_m:
                continue
            if fallback is None or distance < fallback["distance"]:
                fallback = dict(proj, edge=key[0], lane=key[1])
            if heading is not None and (best is None or distance < best["distance"]):
                if abs(g.wrap_angle(proj["heading"] - heading)) <= heading_tolerance:
                    best = dict(proj, edge=key[0], lane=key[1])
        return best or fallback

    def snap_all(self, x: float, y: float, max_m: float = 60.0, slack_m: float = 2.5) -> List[dict]:
        """Nearest lane point per edge, keeping every edge within `slack_m` of the closest one. A click
        on a two-way street's centerline is equidistant from both directions; the caller routes to each
        and keeps the cheaper."""
        _finite_number(x, "destination x")
        _finite_number(y, "destination y")
        _nonnegative(max_m, "destination snap radius")
        _nonnegative(slack_m, "destination snap slack")
        per_edge: Dict[str, dict] = {}
        for key in self._nearby_lane_keys(x, y, max_m):
            lane = self.lanes[key]
            proj = g.project_point(lane["pts"], (x, y), lane["cum"])
            if proj["distance"] > max_m:
                continue
            cur = per_edge.get(key[0])
            if cur is None or proj["distance"] < cur["distance"]:
                per_edge[key[0]] = dict(proj, edge=key[0], lane=key[1])
        ordered = sorted(per_edge.values(), key=lambda p: p["distance"])
        if not ordered:
            return []
        return [p for p in ordered if p["distance"] <= ordered[0]["distance"] + slack_m]

    # Search

    def astar(
        self,
        start_edge: str,
        start_s: float,
        goal_edge: str,
        goal_s: float,
        extra_cost: Optional[Dict[str, float]] = None,
        restrictions=False,
        hour=15.5,
        weekday=0,
        avoid: Optional[frozenset] = None,
        stats: Optional[dict] = None,
    ) -> Optional[Tuple[List[str], float]]:
        """(edge sequence, cost) from start to goal, or None. Cost is travel time plus turn penalties.
        `avoid`: edges the search never enters (a block closed to traffic, static/js/sim/road-closures.js);
        the start edge itself is where the car already is. `stats`, when given, counts the edges the
        search settled (`expanded`) and queued (`queued`); it never changes the result."""
        if not isinstance(start_edge, str) or start_edge not in self.edges:
            raise ValueError(f"unknown start edge {start_edge!r}")
        if not isinstance(goal_edge, str) or goal_edge not in self.edges:
            raise ValueError(f"unknown goal edge {goal_edge!r}")
        _finite_number(start_s, "start distance")
        _finite_number(goal_s, "goal distance")
        _clock(restrictions, hour, weekday)
        avoid = _avoid_edges(avoid)
        if stats is not None:
            if not isinstance(stats, dict):
                raise ValueError("search stats must be a dict")
            stats.setdefault("expanded", 0)
            stats.setdefault("queued", 0)
        if extra_cost is not None:
            if not isinstance(extra_cost, Mapping):
                raise ValueError("extra costs must map edge ids to multipliers")
            for edge, cost in extra_cost.items():
                _id(edge, "extra cost edge")
                _nonnegative(cost, f"extra cost for edge {edge!r}")
        extra_cost = extra_cost or {}
        goal_pt = g.point_at(self.edges[goal_edge]["pts"], goal_s, self._cum[goal_edge])

        def h(edge_id: str) -> float:
            end = self.edges[edge_id]["pts"][-1]
            return g.dist(end, goal_pt) / MAX_LIMIT_MPS

        def edge_time(edge_id: str) -> float:
            e = self.edges[edge_id]
            return e["length"] / max(e["limit"], 1.0) * (1.0 + extra_cost.get(edge_id, 0.0))

        start = self.edges[start_edge]
        if start_edge == goal_edge and goal_s >= start_s:
            return [start_edge], (goal_s - start_s) / max(start["limit"], 1.0)
        g0 = (start["length"] - start_s) / max(start["limit"], 1.0)
        best_g = {start_edge: g0}
        parent: Dict[str, Optional[str]] = {start_edge: None}
        heap = [(g0 + h(start_edge), 0, start_edge)]
        counter = 1
        restriction_index = None
        if restrictions:
            records = _restriction_records(self.pack)
            if records is not self._restriction_source:
                self._build_restriction_index()
            restriction_index = self._restriction_index
        closed = set()
        while heap:
            _, _, cur = heapq.heappop(heap)
            if cur in closed:
                continue
            closed.add(cur)
            if stats is not None:
                stats["expanded"] += 1
            if cur == goal_edge and cur != start_edge:
                path = []
                node: Optional[str] = cur
                while node is not None:
                    path.append(node)
                    node = parent[node]
                return list(reversed(path)), best_g[cur]
            for nxt in self.successors(cur):
                if restriction_index:
                    rules = restriction_index.get((cur, nxt))
                    if rules and any(in_effect(r, hour, weekday) for r in rules):
                        continue
                if avoid and nxt in avoid:
                    continue
                if nxt in closed:
                    continue
                cost = best_g[cur] + self.turn_penalty(cur, nxt)
                cost += (goal_s / max(self.edges[nxt]["limit"], 1.0)) if nxt == goal_edge else edge_time(nxt)
                if cost >= 1e5:
                    continue
                if cost < best_g.get(nxt, float("inf")):
                    best_g[nxt] = cost
                    parent[nxt] = cur
                    heapq.heappush(heap, (cost + h(nxt), counter, nxt))
                    counter += 1
                    if stats is not None:
                        stats["queued"] += 1
        return None

    def routes(
        self,
        start: dict,
        goal: dict,
        k: int = 1,
        restrictions=False,
        hour=15.5,
        weekday=0,
        avoid: Optional[Sequence[str]] = None,
    ) -> List[Route]:
        """`start` = {x, y, heading?}, `goal` = {x, y}. Up to k distinct routes, best first. `avoid`: edge
        ids no route may enter (a block closed for an event); empty, the routes are exactly as without it."""
        _pose(start, "from")
        _pose(goal, "to")
        if type(k) is not int or k < 0:
            raise ValueError("route count must be a nonnegative integer")
        _clock(restrictions, hour, weekday)
        avoid = _avoid_edges(avoid)
        if k == 0:
            return []
        key = _route_key(start, goal, k, restrictions, hour, weekday, avoid)
        source = None
        if key is not None:
            with self._route_cache_lock:
                records = source = _restriction_records(self.pack)
                if records is not self._route_cache_source:
                    self._route_cache.clear()
                    self._route_cache_source = records
                cached = self._route_cache.get(key)
                if cached is not None:
                    self._route_cache.move_to_end(key)
                    self._route_cache_hits += 1
                    return deepcopy(cached)
                self._route_cache_misses += 1
        found = self._search_routes(start, goal, k, restrictions, hour, weekday, avoid)
        if key is not None:
            with self._route_cache_lock:
                # (a search begun under a restriction layer that has since been replaced keeps out of
                # the cache, which now holds the new layer's routes)
                if source is not self._route_cache_source or _restriction_records(self.pack) is not source:
                    return found
                self._route_cache[key] = deepcopy(found)
                while len(self._route_cache) > ROUTE_CACHE_SIZE:
                    self._route_cache.popitem(last=False)
        return found

    def cache_info(self) -> dict:
        """How often `routes` answered from its cache of finished searches (diagnostics only)."""
        with self._route_cache_lock:
            return {
                "hits": self._route_cache_hits,
                "misses": self._route_cache_misses,
                "size": len(self._route_cache),
                "max_size": ROUTE_CACHE_SIZE,
            }

    def _search_routes(self, start, goal, k, restrictions, hour, weekday, avoid) -> List[dict]:
        s = self.snap(start["x"], start["y"], start.get("heading"))
        if s is None:
            return []
        goals = self.snap_all(goal["x"], goal["y"])
        if avoid:
            goals = [c for c in goals if c["edge"] not in avoid]
        if not goals:
            return []
        # pick the goal lane (direction) that is cheapest to reach
        t, first = None, None
        for cand in goals:
            res = self.astar(
                s["edge"],
                s["s"],
                cand["edge"],
                cand["s"],
                restrictions=restrictions,
                hour=hour,
                weekday=weekday,
                avoid=avoid,
            )
            if res and (first is None or res[1] < first[1]):
                t, first = cand, res
        if t is None:
            return []
        found: List[List[str]] = []
        extra: Dict[str, float] = {}
        for i in range(k):
            res = (
                first
                if i == 0
                else self.astar(
                    s["edge"],
                    s["s"],
                    t["edge"],
                    t["s"],
                    extra_cost=extra,
                    restrictions=restrictions,
                    hour=hour,
                    weekday=weekday,
                    avoid=avoid,
                )
            )
            if res is None:
                break
            path = res[0]
            if any(_overlap(path, p) > 1 - ALT_MIN_DIFFERENT for p in found):
                break
            found.append(path)
            for eid in path[1:-1]:
                extra[eid] = extra.get(eid, 0.0) + (ALT_COST_FACTOR - 1.0)
        out = []
        for i, path in enumerate(found):
            route = self.build_route(path, s, t)
            route["id"] = "current" if i == 0 else "alt_%d" % i
            out.append(route)
        return out

    def no_route_reason(
        self,
        start: dict,
        goal: dict,
        *,
        restrictions=False,
        hour=15.5,
        weekday=0,
        avoid: Optional[Sequence[str]] = None,
    ) -> str:
        """Why `routes` found nothing for these arguments, in words for the person who asked. It only
        reads the map: call it after an empty result, so a found route is never affected."""
        _pose(start, "from")
        _pose(goal, "to")
        _clock(restrictions, hour, weekday)
        avoid = _avoid_edges(avoid)
        s = self.snap(start["x"], start["y"], start.get("heading"))
        if s is None:
            return "the start is not within 60 m of a drivable lane"
        goals = self.snap_all(goal["x"], goal["y"])
        if not goals:
            return "the destination is not within 60 m of a drivable lane"
        open_goals = [c for c in goals if not avoid or c["edge"] not in avoid]
        if not open_goals:
            return "the destination is only on closed streets"

        def reachable(candidates, **options) -> bool:
            return any(self.astar(s["edge"], s["s"], c["edge"], c["s"], **options) for c in candidates)

        if avoid and reachable(goals, restrictions=restrictions, hour=hour, weekday=weekday):
            return "closed streets cut off every way to the destination"
        if restrictions and reachable(open_goals, avoid=avoid):
            return "turn restrictions in effect at this hour forbid every way to the destination"
        return "no drivable path leads from the start to the destination (one-way streets or dead ends)"

    # Diagnostics: read-only views of the graph and of a search, for /api/route's `explain`,
    # /api/snap and /api/routing/stats. None of them changes what `routes` returns.

    def edge_summary(self, edge_id: str) -> EdgeSummary:
        """What a person checking a map wants to know about one directed edge."""
        e = self.edges.get(edge_id) if isinstance(edge_id, str) else None
        if e is None:
            raise ValueError(f"unknown edge {edge_id!r}")
        control = e.get("control")
        return {
            "edge": edge_id,
            "street": e.get("name", ""),
            "class": e.get("cls"),
            "lanes": e.get("lanes", 1),
            "oneway": bool(e.get("oneway", False)),
            "limit_mps": e.get("limit"),
            "length_m": g.r1(e["length"]),
            "control": control.get("type") if isinstance(control, Mapping) else None,
            "ring": e.get("ring"),
        }

    def snap_summary(self, snap: Optional[dict]) -> Optional[SnapSummary]:
        """A snap (from `snap` or `snap_all`) with its street, rounded for a reply."""
        if snap is None:
            return None
        return {
            **self.edge_summary(snap["edge"]),
            "lane": snap["lane"],
            "s": g.r2(snap["s"]),
            "distance_m": g.r2(snap["distance"]),
            "heading": round(snap["heading"], 4),
        }

    def route_cost(self, path: Sequence[str], start_s: float, goal_s: float) -> dict:
        """The cost the search gives `path` (without the alternatives' detour surcharge), edge by edge:
        seconds driven on each edge at its limit and the turn penalty into it. The legs are added in the
        search's own order, so `cost_s` equals the cost `astar` returns for the same path."""
        if not isinstance(path, (list, tuple)) or not path:
            raise ValueError("a route path requires a sequence of edge ids")
        for eid in path:
            if not isinstance(eid, str) or eid not in self.edges:
                raise ValueError(f"route contains unknown edge {eid!r}")
        _finite_number(start_s, "start distance")
        _finite_number(goal_s, "goal distance")
        legs = []
        total = 0.0
        drive = 0.0
        last = len(path) - 1
        for i, eid in enumerate(path):
            e = self.edges[eid]
            limit = max(e["limit"], 1.0)
            if last == 0:
                travel = (goal_s - start_s) / limit
            elif i == 0:
                travel = (e["length"] - start_s) / limit
            elif i == last:
                travel = goal_s / limit
            else:
                travel = e["length"] / limit
            turn, penalty = None, 0.0
            if i:
                turn = self.turn(path[i - 1], eid)
                penalty = self.turn_penalty(path[i - 1], eid)
                if penalty and turn != "uturn" and penalty == TURN_PENALTY_S["uturn"]:
                    turn = "sharp"  # (a turn past SHARP_TURN is priced as a U-turn)
                total = total + penalty
            total += travel
            drive += travel
            legs.append(
                {
                    "edge": eid,
                    "street": e.get("name", ""),
                    "turn": turn,
                    "turn_penalty_s": penalty,
                    "drive_s": round(travel, 3),
                }
            )
        return {"cost_s": total, "drive_s": drive, "turn_penalty_s": total - drive, "legs": legs}

    def endpoints_detail(self, start: dict, goal: dict) -> dict:
        """Where the start and the destination snap: the start lane, and each lane the destination may be
        on (a click on a two-way street's centreline is near both directions)."""
        _pose(start, "from")
        _pose(goal, "to")
        snap = self.snap(start["x"], start["y"], start.get("heading"))
        return {
            "start": self.snap_summary(snap),
            "destinations": [self.snap_summary(c) for c in self.snap_all(goal["x"], goal["y"])],
        }

    def explain(
        self,
        start: dict,
        goal: dict,
        routes: Sequence[dict],
        *,
        restrictions=False,
        hour=15.5,
        weekday=0,
        avoid: Optional[Sequence[str]] = None,
    ) -> Explanation:
        """How `routes` reached its answer: the start snap, every destination lane it tried with the cost
        of the best path there (and how many edges that search settled), and each returned route's cost
        edge by edge. Call it with the routes `routes` returned for the same arguments."""
        _pose(start, "from")
        _pose(goal, "to")
        _clock(restrictions, hour, weekday)
        avoid = _avoid_edges(avoid)
        snap = self.snap(start["x"], start["y"], start.get("heading"))
        out = {"start": self.snap_summary(snap), "destinations": [], "routes": []}
        if snap is None:
            return out
        chosen = routes[0]["edges"][-1] if routes else None
        for cand in self.snap_all(goal["x"], goal["y"]):
            item = self.snap_summary(cand)
            if avoid and cand["edge"] in avoid:
                out["destinations"].append({**item, "closed": True, "cost_s": None, "expanded": 0})
                continue
            stats: dict = {}
            res = self.astar(
                snap["edge"],
                snap["s"],
                cand["edge"],
                cand["s"],
                restrictions=restrictions,
                hour=hour,
                weekday=weekday,
                avoid=avoid,
                stats=stats,
            )
            out["destinations"].append(
                {
                    **item,
                    "cost_s": round(res[1], 3) if res else None,
                    "expanded": stats["expanded"],
                    "chosen": bool(routes) and cand["edge"] == chosen and res is not None,
                }
            )
        for route in routes:
            cost = self.route_cost(route["edges"], route["start_s"], route["goal_s"])
            out["routes"].append(
                {
                    "id": route.get("id"),
                    "cost_s": round(cost["cost_s"], 3),
                    "drive_s": round(cost["drive_s"], 3),
                    "turn_penalty_s": round(cost["turn_penalty_s"], 3),
                    "legs": cost["legs"],
                }
            )
        return out

    def stats(self) -> GraphStats:
        """Counts that describe the street graph this router searches."""
        nodes = set()
        out_degree: Dict[str, int] = {}
        in_degree: Dict[str, int] = {}
        controls = {"signal": 0, "stop": 0, "yield": 0}
        road_m = lane_m = 0.0
        oneway = ring = 0
        for e in self.edges.values():
            nodes.update((e["from"], e["to"]))
            out_degree[e["from"]] = out_degree.get(e["from"], 0) + 1
            in_degree[e["to"]] = in_degree.get(e["to"], 0) + 1
            road_m += e["length"]
            oneway += bool(e.get("oneway"))
            ring += bool(e.get("ring"))
            control = e.get("control")
            if isinstance(control, Mapping) and control.get("type") in controls:
                controls[control["type"]] += 1
        for lane in self.lanes.values():
            lane_m += lane["length"]
        if _restriction_records(self.pack) is not self._restriction_source:
            self._build_restriction_index()
        return {
            "edges": len(self.edges),
            "lanes": len(self.lanes),
            "nodes": len(nodes),
            "oneway_edges": oneway,
            "ring_edges": ring,
            "dead_ends": sum(1 for n in nodes if not out_degree.get(n)),
            "unreachable_nodes": sum(1 for n in nodes if not in_degree.get(n)),
            "controlled_edges": controls,
            "road_km": round(road_m / 1000, 3),
            "lane_km": round(lane_m / 1000, 3),
            "grid_cells": len(self._grid),
            "restricted_movements": len(self._restriction_index),
        }

    def clear_cache(self) -> int:
        """Empty the finished-route LRU cache and return how many entries were cleared."""
        with self._route_cache_lock:
            removed = len(self._route_cache)
            self._route_cache.clear()
            return removed

    def turn_angle_between(self, from_edge: str, to_edge: str) -> dict:
        """Signed turn angle in degrees, turn classification and SHARP_TURN (130 deg) status."""
        if from_edge not in self.edges or to_edge not in self.edges:
            raise ValueError("both edges must exist in the router")
        angle_rad = self.turn_angle(from_edge, to_edge)
        deg = round(math.degrees(angle_rad), 2)
        kind = g.classify_turn(angle_rad)
        sharp = abs(angle_rad) > SHARP_TURN
        return {
            "from": from_edge,
            "to": to_edge,
            "angle_deg": deg,
            "kind": kind,
            "sharp": sharp,
            "connected": self.edges[from_edge]["to"] == self.edges[to_edge]["from"],
            "penalty_s": self.turn_penalty(from_edge, to_edge),
        }

    def restriction_report(self, hour: float = 15.5, weekday: int = 0) -> dict:
        """Split all routing restrictions into active and inactive at the given clock time."""
        _clock(True, hour, weekday)
        records = _restriction_records(self.pack)
        active = []
        inactive = []
        time_windowed = 0
        for rec in records:
            has_window = bool(rec.get("condition") or rec.get("suppressed_conditions"))
            if has_window:
                time_windowed += 1
            entry = {
                "id": rec.get("id"),
                "kind": rec.get("kind"),
                "from": rec.get("from"),
                "to": list(rec.get("to") or ()),
                "time_windowed": has_window,
            }
            if in_effect(rec, hour, weekday):
                active.append(entry)
            else:
                inactive.append(entry)
        return {
            "hour": hour,
            "weekday": weekday,
            "total": len(records),
            "time_windowed": time_windowed,
            "active_count": len(active),
            "inactive_count": len(inactive),
            "active": active,
            "inactive": inactive,
        }

    def reachable_edges(
        self,
        start_edge: str,
        max_cost_s: Optional[float] = None,
        *,
        restrictions: bool = False,
        hour: float = 15.5,
        weekday: int = 0,
        avoid: Optional[Sequence[str]] = None,
    ) -> Dict[str, float]:
        """Read-only Dijkstra isochrone: {edge_id: cost_s} reachable from `start_edge` within `max_cost_s`."""
        if start_edge not in self.edges:
            raise ValueError(f"unknown start edge {start_edge!r}")
        if max_cost_s is not None:
            _nonnegative(max_cost_s, "max_cost_s")
        _clock(restrictions, hour, weekday)
        avoid_set = _avoid_edges(avoid)
        restriction_index = None
        if restrictions:
            if _restriction_records(self.pack) is not self._restriction_source:
                self._build_restriction_index()
            restriction_index = self._restriction_index
        best: Dict[str, float] = {start_edge: 0.0}
        heap: List[Tuple[float, int, str]] = [(0.0, 0, start_edge)]
        counter = 1
        settled = set()
        while heap:
            cost_cur, _, cur = heapq.heappop(heap)
            if cur in settled:
                continue
            settled.add(cur)
            for nxt in self.successors(cur):
                if avoid_set and nxt in avoid_set:
                    continue
                if restriction_index:
                    rules = restriction_index.get((cur, nxt))
                    if rules and any(in_effect(r, hour, weekday) for r in rules):
                        continue
                penalty = self.turn_penalty(cur, nxt)
                if penalty >= 1e5:
                    continue
                nxt_edge = self.edges[nxt]
                nxt_cost = cost_cur + penalty + nxt_edge["length"] / max(nxt_edge["limit"], 1.0)
                if max_cost_s is not None and nxt_cost > max_cost_s:
                    continue
                if nxt_cost < best.get(nxt, float("inf")):
                    best[nxt] = nxt_cost
                    heapq.heappush(heap, (nxt_cost, counter, nxt))
                    counter += 1
        return {eid: round(cost, 2) for eid, cost in sorted(best.items(), key=lambda kv: (kv[1], kv[0]))}

    def diagnose_disconnected_pair(
        self,
        start: dict,
        goal: dict,
        *,
        restrictions: bool = False,
        hour: float = 15.5,
        weekday: int = 0,
        avoid: Optional[Sequence[str]] = None,
    ) -> dict:
        """Read-only explanation of why a start/goal pair did not route (or confirms it is routable)."""
        _pose(start, "from")
        _pose(goal, "to")
        _clock(restrictions, hour, weekday)
        avoid_set = _avoid_edges(avoid)
        snap = self.snap(start["x"], start["y"], start.get("heading"))
        goals = self.snap_all(goal["x"], goal["y"])
        if snap is None or not goals:
            return {
                "routable": False,
                "cause": "start_off_network" if snap is None else "goal_off_network",
                "reason": self.no_route_reason(
                    start, goal, restrictions=restrictions, hour=hour, weekday=weekday, avoid=avoid_set
                ),
                "start": self.snap_summary(snap) if snap else None,
                "destinations": [self.snap_summary(c) for c in goals],
            }
        reachable_constrained = self.reachable_edges(
            snap["edge"], restrictions=restrictions, hour=hour, weekday=weekday, avoid=avoid_set
        )
        goal_edges = [c["edge"] for c in goals]
        if any(ge in reachable_constrained for ge in goal_edges):
            return {
                "routable": True,
                "cause": "routable",
                "reason": None,
                "start": self.snap_summary(snap),
                "destinations": [self.snap_summary(c) for c in goals],
                "reachable_edge_count": len(reachable_constrained),
            }
        reachable_plain = self.reachable_edges(snap["edge"])
        if any(ge in reachable_plain for ge in goal_edges):
            cause = "blocked_by_avoid" if avoid_set else "blocked_by_restrictions"
        elif len(self.successors(snap["edge"])) == 0:
            cause = "start_dead_end"
        else:
            cause = "disconnected_component"
        return {
            "routable": False,
            "cause": cause,
            "reason": self.no_route_reason(
                start, goal, restrictions=restrictions, hour=hour, weekday=weekday, avoid=avoid_set
            ),
            "start": self.snap_summary(snap),
            "destinations": [self.snap_summary(c) for c in goals],
            "reachable_edge_count": len(reachable_constrained),
        }

    # Geometry

    def _roundabout_turn(self, path: Sequence[str], first: int, at: float) -> dict:
        """One instruction for a pass through a roundabout: which exit, onto which street."""
        last = first
        while last + 1 < len(path) and self.edges[path[last + 1]].get("ring"):
            last += 1
        exit_edge = self.edges[path[last + 1]] if last + 1 < len(path) else None
        return {
            "at_m": round(at, 1),
            "dir": "roundabout",
            "exit": _exits_between(self, path, first, last),
            "street": exit_edge["name"] if exit_edge else "",
        }

    def _lane_index(self, path: Sequence[str], i: int) -> int:
        e = self.edges[path[i]]
        n = e["lanes"]
        if n <= 1:
            return 0
        if i + 1 < len(path) and self.turn(path[i], path[i + 1]) == "left":
            return 0  # leftmost before a left turn
        return n - 1  # rightmost

    def build_route(self, path: Sequence[str], start_snap: dict, goal_snap: dict) -> Route:
        """Polyline along lane centerlines from the snapped start to the snapped goal, with fillets
        at turns, resampled at 1 m. Also the turn list and total length."""
        if not isinstance(path, (list, tuple)) or not path:
            raise ValueError("a route path requires a sequence of edge ids")
        for eid in path:
            if not isinstance(eid, str) or eid not in self.edges:
                raise ValueError(f"route contains unknown edge {eid!r}")
        for field, snap in (("start", start_snap), ("goal", goal_snap)):
            if not isinstance(snap, Mapping):
                raise ValueError(f"{field} snap must be an object")
            _finite_number(snap.get("s"), f"{field} snap distance")
        indices = [self._lane_index(path, i) for i in range(len(path))]
        pieces: List[List[Tuple[float, float]]] = []
        for i, eid in enumerate(path):
            lane = self.lanes.get((eid, indices[i]))
            if lane is None:
                raise ValueError(f"route edge {eid!r} is missing lane {indices[i]}")
            pts = lane["pts"]
            cum = lane["cum"]
            s0 = start_snap["s"] if i == 0 else 0.0
            s1 = goal_snap["s"] if i == len(path) - 1 else lane["length"]
            if s1 <= s0 + 0.5 and len(path) > 1:
                if i == 0:  # start is at the very end of the edge: keep a stub so headings work
                    s0 = max(0.0, lane["length"] - 1.0)
                    s1 = lane["length"]
                elif i == len(path) - 1:
                    s0 = 0.0
                    s1 = max(1.0, s1)
            pieces.append(_slice(pts, cum, s0, s1))
        polyline: List[Tuple[float, float]] = []
        for i, piece in enumerate(pieces):
            if not polyline:
                polyline.extend(piece)
                continue
            angle = g.turn_angle(self.heading_in(path[i - 1]), self.heading_out(path[i]))
            joined = None
            if abs(math.degrees(angle)) >= FILLET_MIN_DEG and len(polyline) >= 2 and len(piece) >= 2:
                joined = _round_corner(polyline, piece, FILLET_RADIUS_M)
            if not joined and g.dist(piece[0], polyline[-1]) > 0.05:
                joined = _blend(polyline, piece, BLEND_M)
            if joined:
                polyline = joined
            else:
                polyline.extend(piece[1:])
        polyline = g.dedupe_consecutive(polyline, 0.05)
        polyline = g.resample(polyline, RESAMPLE_M) if len(polyline) >= 2 else polyline
        cum = g.cumulative_s(polyline)
        turns = []
        at = 0.0
        for i in range(len(path) - 1):
            e = self.edges[path[i]]
            at += e["length"] - (start_snap["s"] if i == 0 else 0.0)
            nxt = self.edges[path[i + 1]]
            if e.get("ring") or nxt.get("ring"):
                if nxt.get("ring") and not e.get("ring"):
                    turns.append(self._roundabout_turn(path, i + 1, at))
                continue  # moves inside a roundabout are part of its one instruction
            kind = self.turn(path[i], path[i + 1])
            if kind != "straight":
                turns.append({"at_m": round(at, 1), "dir": kind, "street": nxt["name"]})
        length = cum[-1] if cum else 0.0
        return {
            "edges": list(path),
            "lanes": indices,
            "start_s": g.r2(start_snap["s"]),
            "goal_s": g.r2(goal_snap["s"]),
            "polyline": [(g.r2(x), g.r2(y)) for x, y in polyline],
            "length_m": g.r1(length),
            "turns": turns,
            "summary": _summary(turns, length, self.edges[path[-1]]["name"]),
        }


def _exits_between(router: "Router", path: Sequence[str], first: int, last: int) -> int:
    """Exits of the ring passed from path[first] up to and including the one taken after path[last]."""
    count = 0
    for j in range(first, last + 1):
        if any(not router.edges[o].get("ring") for o in router.successors(path[j])):
            count += 1
    return max(1, count)


def _blend(before: List[Tuple[float, float]], after: List[Tuple[float, float]], blend: float):
    """Near-straight join whose lane ends do not meet (lane widths or counts change): drop up to
    `blend` meters on each side and connect, so the shift spreads over several meters instead of a
    sideways step."""
    cum_b, cum_a = g.cumulative_s(before), g.cumulative_s(after)
    keep_b = max(0.0, cum_b[-1] - min(blend, cum_b[-1] / 2))
    skip_a = min(blend, cum_a[-1] / 2)
    head = [p for p, c in zip(before, cum_b) if c < keep_b - 0.05] + [g.point_at(before, keep_b, cum_b)]
    tail = [g.point_at(after, skip_a, cum_a)] + [p for p, c in zip(after, cum_a) if c > skip_a + 0.05]
    return head + tail


def _unit(a, b):
    d = g.dist(a, b)
    return None if d < 1e-6 else ((b[0] - a[0]) / d, (b[1] - a[1]) / d)


def _round_corner(before: List[Tuple[float, float]], after: List[Tuple[float, float]], radius: float):
    """Join two lane polylines at a turn through the corner where their lines actually meet.

    Lanes sit to the right of each street's centerline, so at a right turn the incoming lane runs
    past the real corner and the outgoing one starts before it; joining end to start would make the
    path back up. Instead: intersect the last incoming segment with the first outgoing one, trim both
    to `radius` from that corner (less if a leg is short), and round it with a quadratic Bezier.
    Returns the joined polyline, or None when the lines are near parallel or the corner is off."""
    cum_b = g.cumulative_s(before)
    cum_a = g.cumulative_s(after)
    e, s0 = before[-1], after[0]
    # directions over the last / first few meters: very short lane segments can point anywhere
    din = _unit(g.point_at(before, max(0.0, cum_b[-1] - 3.0), cum_b), e)
    dout = _unit(s0, g.point_at(after, min(cum_a[-1], 3.0), cum_a))
    if din is None or dout is None:
        return None
    denom = din[0] * dout[1] - din[1] * dout[0]
    if abs(denom) < 0.15:
        return None
    w = (s0[0] - e[0], s0[1] - e[1])
    t = (w[0] * dout[1] - w[1] * dout[0]) / denom  # corner = e + t * din
    u = (w[0] * din[1] - w[1] * din[0]) / denom  # corner = s0 + u * dout
    if abs(t) > 15 or abs(u) > 15:
        return None
    corner = (e[0] + din[0] * t, e[1] + din[1] * t)
    s_corner_b = cum_b[-1] + t  # corner position along `before`
    s_corner_a = u  # corner position along `after` (negative when before its start)
    r = min(radius, max(0.5, s_corner_b / 2), max(0.5, (cum_a[-1] - s_corner_a) / 2))
    keep_b = max(0.0, s_corner_b - r)
    skip_a = max(0.0, s_corner_a + r)
    head = [p for p, c in zip(before, cum_b) if c < keep_b - 0.05]
    head.append(
        g.point_at(before, keep_b, cum_b)
        if keep_b <= cum_b[-1]
        else (e[0] + din[0] * (keep_b - cum_b[-1]), e[1] + din[1] * (keep_b - cum_b[-1]))
    )
    p0 = head[-1]
    p2 = g.point_at(after, skip_a, cum_a) if skip_a <= cum_a[-1] else (corner[0] + dout[0] * r, corner[1] + dout[1] * r)
    curve = []
    for k in range(1, 9):
        tt = k / 8
        uu = 1 - tt
        curve.append(
            (
                uu * uu * p0[0] + 2 * uu * tt * corner[0] + tt * tt * p2[0],
                uu * uu * p0[1] + 2 * uu * tt * corner[1] + tt * tt * p2[1],
            )
        )
    tail = [p for p, c in zip(after, cum_a) if c > skip_a + 0.05]
    return head + curve + tail


def _slice(pts: Sequence[Tuple[float, float]], cum: List[float], s0: float, s1: float) -> List[Tuple[float, float]]:
    s0 = max(0.0, min(s0, cum[-1]))
    s1 = max(s0, min(s1, cum[-1]))
    out = [g.point_at(pts, s0, cum), *pts[bisect_right(cum, s0) : bisect_left(cum, s1)]]
    out.append(g.point_at(pts, s1, cum))
    return g.dedupe_consecutive(out, 0.01)


def _overlap(a: Sequence[str], b: Sequence[str]) -> float:
    sa, sb = set(a), set(b)
    return len(sa & sb) / max(1, len(sa | sb))


def _summary(turns: List[dict], length: float, dest_street: str) -> str:
    if not turns:
        head = "straight ahead"
    else:
        t = turns[0]
        verb = (
            "make a U-turn"
            if t["dir"] == "uturn"
            else "take exit %d at the roundabout" % t["exit"]
            if t["dir"] == "roundabout"
            else "turn %s" % t["dir"]
        )
        head = "%s%s in %d m" % (verb, (" onto " + t["street"]) if t["street"] else "", round(t["at_m"]))
        if len(turns) > 1:
            head += ", then %d more turn%s" % (len(turns) - 1, "" if len(turns) == 2 else "s")
    return "%s, %d m total%s" % (head, round(length), (" to " + dest_street) if dest_street else "")


def _cells_of_polyline(pts: Sequence[Tuple[float, float]]) -> set:
    cells = set()
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        n = max(1, int(g.dist(pts[i], pts[i + 1]) / (GRID_CELL_M / 2)))
        if n > 2**53:
            raise ValueError("lane segment is too long to index")
        for k in range(n + 1):
            t = k / n
            cells.add(
                (
                    int(math.floor((x0 + (x1 - x0) * t) / GRID_CELL_M)),
                    int(math.floor((y0 + (y1 - y0) * t) / GRID_CELL_M)),
                )
            )
    return cells
