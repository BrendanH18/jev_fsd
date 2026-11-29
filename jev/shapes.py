"""The shapes of the server's routing replies, as TypedDicts.

The browser, the Node benchmark and saved runs all read these fields, so a route's field set is part
of the seeded results: `tests/test_k2_python_shapes.py` checks that real replies have exactly these
keys. Annotations only; nothing here runs at request time.
"""

from __future__ import annotations

from typing import List, Optional, Tuple, TypedDict


class Turn(TypedDict, total=False):
    """One instruction: a turn (`dir` left, right or uturn) or a roundabout pass (`dir` roundabout,
    with the exit number)."""

    at_m: float
    dir: str
    street: str
    exit: int


class Route(TypedDict):
    """One route from Router.build_route, with the id `routes` gives it."""

    edges: List[str]
    lanes: List[int]
    start_s: float
    goal_s: float
    polyline: List[Tuple[float, float]]
    length_m: float
    turns: List[Turn]
    summary: str
    id: str


# (functional form, because one key is `class`, the OSM road class: residential, primary...)
EdgeSummary = TypedDict(
    "EdgeSummary",
    {
        "edge": str,
        "street": str,
        "class": Optional[str],
        "lanes": int,
        "oneway": bool,
        "limit_mps": Optional[float],
        "length_m": float,
        "control": Optional[str],
        "ring": Optional[str],
    },
)


class SnapSummary(EdgeSummary):
    lane: int
    s: float
    distance_m: float
    heading: float


class ExplainLeg(TypedDict):
    edge: str
    street: str
    turn: Optional[str]
    turn_penalty_s: float
    drive_s: float


class ExplainRoute(TypedDict):
    id: Optional[str]
    cost_s: float
    drive_s: float
    turn_penalty_s: float
    legs: List[ExplainLeg]


class Explanation(TypedDict):
    start: Optional[SnapSummary]
    destinations: List[dict]
    routes: List[ExplainRoute]


class RouteReply(TypedDict, total=False):
    """POST /api/route. `routes` and `compute_ms` always; `reason`, `start` and `destinations` only
    when no route was found; `note` when k was out of range; `explain` when asked for."""

    routes: List[Route]
    compute_ms: float
    reason: str
    start: Optional[SnapSummary]
    destinations: List[SnapSummary]
    note: str
    explain: Explanation


class GraphStats(TypedDict):
    edges: int
    lanes: int
    nodes: int
    oneway_edges: int
    ring_edges: int
    dead_ends: int
    unreachable_nodes: int
    controlled_edges: dict
    road_km: float
    lane_km: float
    grid_cells: int
    restricted_movements: int


ROUTE_KEYS = frozenset(Route.__annotations__)
TURN_KEYS = frozenset(Turn.__annotations__)
EDGE_KEYS = frozenset(EdgeSummary.__annotations__)
SNAP_KEYS = frozenset(SnapSummary.__annotations__) | EDGE_KEYS
GRAPH_STATS_KEYS = frozenset(GraphStats.__annotations__)
