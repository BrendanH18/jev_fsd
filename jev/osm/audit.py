"""Read-only inspection of prepared maps and their sidecars."""

from __future__ import annotations

import hashlib
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

from .audit_schema import LAYER_SCHEMAS, PACK_SCHEMA, Issue
from .cache import decode_json
from .fetch import cache_key
from .pack import PACK_VERSION, pack_path
from .graph import DRIVABLE
from .parks import is_water
from .. import geometry as g


LAYER_VERSIONS = {name: ("2", "1") if name == "crossings" else ("1",) for name in LAYER_SCHEMAS}
OPTIONAL_LAYERS = {"rail"}
EDGE_LENGTH_TOLERANCE = 0.051  # layer stations use decimetres and pack lengths use centimetres
# A stored length and the length of the stored (centimetre-rounded) points may differ by rounding:
# at most about 1.5 cm per segment, plus the length's own rounding.
POLYLINE_TOLERANCE_PER_POINT = 0.015
# Points are stored to the centimetre, so a point stored twice from one source agrees within 1.5 cm.
POINT_TOLERANCE_M = 0.015
# The fastest posted limit on a bundled street is 60 km/h; anything above 130 km/h is a unit mistake.
MAX_LIMIT_MPS = 36.2
# A signal stores its approach heading to 0.1 degree from points before they were rounded.
APPROACH_HEADING_TOLERANCE_DEG = 1.0
# Ignore heading checks on stub segments shorter than this, where centimetre rounding turns them.
MIN_HEADING_SEGMENT_M = 2.0
# How far a layer record's drawn position may sit from the point its edge station names: a crosswalk
# lies across the street, a driveway at its kerb and a transit stop at the roadside pole.
CROSSWALK_POSITION_M = 2.0
ROADSIDE_POSITION_M = 30.0
# A stop sign sits beside its stop line; a signal's position is the middle of its junction; a speed
# hump spans the street at its station.
STOP_POSITION_M = 20.0
SIGNAL_POSITION_M = 40.0
CALMING_POSITION_M = 15.0
# A roundabout's circulating edges run between its island and its outer kerb.
RING_TOLERANCE_M = 1.0
# A transit run's length is the sum of its edges', stored to the decimetre.
RUN_LENGTH_TOLERANCE_M = 0.5


def valid_bbox(value):
    if len(value) != 4:
        return False
    west, south, east, north = value
    return -180 <= west < east <= 180 and -90 <= south < north <= 90


@dataclass
class Artifact:
    file: str
    kind: str
    status: str
    selected: bool = True
    bytes: int | None = None
    sha256: str | None = None
    counts: dict = field(default_factory=dict)
    issues: list[Issue] = field(default_factory=list)


@dataclass
class MapAudit:
    area: str
    bbox: tuple
    artifacts: list[Artifact]

    @property
    def ok(self):
        return all(item.status not in {"invalid", "missing"} for item in self.artifacts)


def _read(path: Path, kind: str, version: str, selected=True):
    artifact = Artifact(path.name, kind, "ok", selected)
    try:
        raw = path.read_bytes()
    except FileNotFoundError as err:
        # A dangling symlink is a broken artifact, not an omitted optional file.
        if not path.is_symlink():
            artifact.status = "missing"
            return artifact, None
        artifact.issues.append(Issue("$", str(err)))
    except OSError as err:
        artifact.issues.append(Issue("$", str(err)))
    else:
        artifact.bytes = len(raw)
        artifact.sha256 = hashlib.sha256(raw).hexdigest()
        try:
            data = decode_json(raw)
        except (ValueError, RecursionError) as err:
            artifact.issues.append(Issue("$", str(err)))
        else:
            actual_version = data.get(f"{kind}_version") if isinstance(data, dict) else None
            if actual_version != version:
                artifact.issues.append(Issue(f"$.{kind}_version", f"expected version {version!r}"))
            schema = PACK_SCHEMA if kind == "pack" else LAYER_SCHEMAS[kind]
            artifact.issues.extend(schema.check(data, "$"))
            if isinstance(data, dict):
                artifact.counts = {
                    key: len(value)
                    for key, value in data.items()
                    if isinstance(value, list) and key not in {"bbox", "extent"}
                }
            if not artifact.issues:
                return artifact, data
    artifact.status = "invalid"
    return artifact, None


class References:
    """Index a structurally usable pack once for all sidecar checks."""

    def __init__(self, pack):
        self.edges = {e["id"]: e for e in pack["edges"]}
        self.nodes = {n["id"] for n in pack["nodes"]}
        self.signals = {s["id"]: s for s in pack["intersections"]}
        self.rings = {r["id"]: r for r in pack.get("roundabouts", [])}


class Checks:
    def __init__(self, artifact):
        self.artifact = artifact

    def require(self, condition, path, message):
        if not condition:
            self.artifact.status = "invalid"
            self.artifact.issues.append(Issue(path, message))

    def reference(self, target, key, path, label):
        self.require(key in target, path, f"unknown {label} {key!r}")
        if isinstance(target, dict):
            return target.get(key)
        return None

    def unique(self, values, path):
        seen = set()
        for i, value in enumerate(values):
            self.require(value not in seen, f"{path}[{i}]", f"duplicate key {value!r}")
            seen.add(value)

    def station(self, refs, item, path, key="s", edge_key="edge"):
        edge = self.reference(refs.edges, item[edge_key], f"{path}.{edge_key}", "edge")
        if edge is not None:
            self.require(
                item[key] <= edge["length"] + EDGE_LENGTH_TOLERANCE,
                f"{path}.{key}",
                f"station is beyond edge {item[edge_key]!r} ({edge['length']} m)",
            )
        return edge

    def span(self, refs, item, path):
        self.station(refs, item, path, "to")
        self.require(item["from"] < item["to"], path, "span must end after it starts")


def check_pack(artifact, pack, bbox, refs):
    checks = Checks(artifact)
    checks.require(valid_bbox(pack["bbox"]), "$.bbox", "expected ordered W,S,E,N within geographic bounds")
    checks.require(cache_key(pack["bbox"]) == cache_key(bbox), "$.bbox", "bounds belong to a different cache key")
    checks.require(pack["name"] == cache_key(bbox), "$.name", "pack name does not match the cache key")
    x1, y1, x2, y2 = pack["extent"]
    checks.require(x1 < x2 and y1 < y2, "$.extent", "projected extent must have positive width and height")

    for stat, record_key in (
        ("vertices", "nodes"),
        ("edges", "edges"),
        ("intersections", "intersections"),
        ("stops", "stops"),
        ("yields", "yields"),
        ("buildings", "buildings"),
    ):
        checks.require(
            pack["stats"][stat] == len(pack.get(record_key, [])),
            f"$.stats.{stat}",
            f"count disagrees with {record_key}",
        )

    controls = {}
    for kind, records_key in (("signal", "intersections"), ("stop", "stops"), ("yield", "yields")):
        records = pack.get(records_key, [])
        for i, item in enumerate(records):
            path = f"$.{records_key}[{i}]"
            controls[(kind, item["id"])] = item
            if kind == "signal":
                checks.require(item["offset_s"] <= item["cycle_s"], f"{path}.offset_s", "offset exceeds signal cycle")
                for j, approach in enumerate(item["approaches"]):
                    checks.station(refs, approach, f"{path}.approaches[{j}]", "s_line")
                for j, vertex in enumerate(item["vertices"]):
                    checks.reference(refs.nodes, vertex, f"{path}.vertices[{j}]", "signal vertex")
                members = set(item["vertices"])
                for j, approach in enumerate(item["approaches"]):
                    edge = refs.edges.get(approach["edge"])
                    if edge is not None:
                        checks.require(
                            edge["to"] in members,
                            f"{path}.approaches[{j}].edge",
                            "approach edge does not end at one of the signal's vertices",
                        )
            else:
                edge = checks.station(refs, item, path, "s_line")
                if edge is not None:
                    checks.require(
                        item["junction"] == edge["to"], f"{path}.junction", "junction must match the edge destination"
                    )
                if kind == "yield":
                    checks.reference(refs.rings, item["roundabout"], f"{path}.roundabout", "roundabout")
    for key in ("nodes", "edges", "intersections", "stops", "yields", "roundabouts"):
        checks.unique((record["id"] for record in pack.get(key, [])), f"$.{key}")
    lane_counts = Counter(lane["edge"] for lane in pack["lanes"])
    outside = _outside_main_network(pack["edges"])
    for i, edge in enumerate(pack["edges"]):
        path = f"$.edges[{i}]"
        drawn = g.polyline_length(edge["pts"])
        checks.require(
            abs(drawn - edge["length"]) <= EDGE_LENGTH_TOLERANCE + POLYLINE_TOLERANCE_PER_POINT * len(edge["pts"]),
            f"{path}.length",
            f"length disagrees with the edge's points ({drawn:.2f} m)",
        )
        # The importer keeps only the largest strongly connected street network (graph.py), so a
        # car can always drive on from, and back to, any edge.
        checks.require(edge["id"] not in outside, path, "edge is outside the strongly connected street network")
        for key in ("from", "to"):
            checks.reference(refs.nodes, edge[key], f"{path}.{key}", "node")
        checks.require(edge["asphalt"][0] < edge["asphalt"][1], f"{path}.asphalt", "asphalt offsets must be ordered")
        checks.require(
            len(edge["lane_offsets"]) == edge["lanes"], f"{path}.lane_offsets", "lane offsets must match the lane count"
        )
        checks.require(
            lane_counts[edge["id"]] == edge["lanes"], f"{path}.lanes", "lane count disagrees with lane records"
        )
        if "ring" in edge:
            checks.reference(refs.rings, edge["ring"], f"{path}.ring", "roundabout")
            checks.require(
                edge["oneway"] and edge["lanes"] == 1, f"{path}.ring", "circulating edge must have one one-way lane"
            )
        if "control" in edge:
            control = edge["control"]
            checks.reference(controls, (control["type"], control["id"]), f"{path}.control.id", "control")
            checks.require(
                control["s_line"] <= edge["length"] + EDGE_LENGTH_TOLERANCE,
                f"{path}.control.s_line",
                "control is beyond the edge",
            )
            extra = {"signal": "group", "stop": "all_way", "yield": "roundabout"}[control["type"]]
            checks.require(extra in control, f"{path}.control.{extra}", f"required for {control['type']} controls")
    check_pack_geometry(checks, pack, refs)
    checks.unique(((lane["edge"], lane["idx"]) for lane in pack["lanes"]), "$.lanes")
    for i, lane in enumerate(pack["lanes"]):
        path = f"$.lanes[{i}]"
        edge = checks.reference(refs.edges, lane["edge"], f"{path}.edge", "edge")
        if edge is not None:
            checks.require(lane["idx"] < edge["lanes"], f"{path}.idx", "lane index is beyond the edge's lane count")
    for i, ring in enumerate(pack.get("roundabouts", [])):
        path = f"$.roundabouts[{i}]"
        checks.require(
            ring["island_r"] < ring["lane_r"] < ring["outer_r"],
            path,
            "expected island, lane and outer radii in increasing order",
        )
        for j, edge_id in enumerate(ring["edges"]):
            edge = checks.reference(refs.edges, edge_id, f"{path}.edges[{j}]", "roundabout edge")
            if edge is not None:
                checks.require(
                    edge.get("ring") == ring["id"],
                    f"{path}.edges[{j}]",
                    "roundabout edge does not name this roundabout as its ring",
                )
        for j, vertex in enumerate(ring["vertices"]):
            checks.reference(refs.nodes, vertex, f"{path}.vertices[{j}]", "roundabout vertex")


def check_pack_geometry(checks, pack, refs):
    """Agreement between records the importer derives from one another: an edge meets its nodes, its
    lanes sit at their offsets, its limit is a speed, a two-way street's halves share a name, and each
    control on an edge matches its control record."""
    nodes = {n["id"]: (n["x"], n["y"]) for n in pack["nodes"]}
    used = set()
    by_ends = {}
    for i, edge in enumerate(pack["edges"]):
        path = f"$.edges[{i}]"
        pts = edge["pts"]
        checks.require(edge["cls"] in DRIVABLE, f"{path}.cls", f"road class {edge['cls']!r} is not a drivable class")
        checks.require(edge["from"] != edge["to"], path, "edge starts and ends at the same node")
        used.update((edge["from"], edge["to"]))
        by_ends.setdefault((edge["from"], edge["to"]), []).append(edge)
        for end, point, key in (("start", pts[0], "from"), ("end", pts[-1], "to")):
            node = nodes.get(edge[key])
            if node is not None:
                checks.require(
                    g.dist(point, node) <= POINT_TOLERANCE_M,
                    f"{path}.pts",
                    f"edge {end}s {g.dist(point, node):.2f} m from its {key} node",
                )
        repeated = next((j for j in range(1, len(pts)) if g.dist(pts[j - 1], pts[j]) < 0.005), None)
        checks.require(repeated is None, f"{path}.pts[{repeated}]", "point repeats the one before it")
        checks.require(
            0 < edge["limit"] <= MAX_LIMIT_MPS,
            f"{path}.limit",
            f"speed limit must be above 0 and at most {MAX_LIMIT_MPS} m/s",
        )
    for i, lane in enumerate(pack["lanes"]):
        edge = refs.edges.get(lane["edge"])
        if edge is None or lane["idx"] >= len(edge["lane_offsets"]):
            continue
        checks.require(
            len(lane["pts"]) == len(edge["pts"]),
            f"$.lanes[{i}].pts",
            f"lane has {len(lane['pts'])} points, its edge {len(edge['pts'])}",
        )
        offset = abs(edge["lane_offsets"][lane["idx"]])
        for end, j in (("start", 0), ("end", -1)):
            gap = g.dist(lane["pts"][j], edge["pts"][j])
            checks.require(
                abs(gap - offset) <= 0.03 + POINT_TOLERANCE_M,
                f"$.lanes[{i}].pts",
                f"lane {end}s {gap:.2f} m from its edge, not at its {offset:.2f} m offset",
            )
    for i, node in enumerate(pack["nodes"]):
        checks.require(node["id"] in used, f"$.nodes[{i}]", f"node {node['id']!r} is on no edge")
    for i, edge in enumerate(pack["edges"]):
        for twin in by_ends.get((edge["to"], edge["from"]), ()):
            if twin["pts"] == edge["pts"][::-1]:
                checks.require(
                    (twin["name"], twin["cls"]) == (edge["name"], edge["cls"]),
                    f"$.edges[{i}].name",
                    f"the two directions of one street disagree on its name or class ({twin['id']!r})",
                )
    stops = {item["id"]: item for item in pack.get("stops", [])}
    yields = {item["id"]: item for item in pack.get("yields", [])}
    for i, edge in enumerate(pack["edges"]):
        control = edge.get("control")
        if not control:
            continue
        path = f"$.edges[{i}].control"
        if control["type"] == "stop" and control["id"] in stops:
            stop = stops[control["id"]]
            checks.require(
                stop["edge"] == edge["id"] and abs(stop["s_line"] - control["s_line"]) <= 0.011,
                path,
                f"stop control disagrees with stop record {control['id']!r}",
            )
        elif control["type"] == "yield" and control["id"] in yields:
            record = yields[control["id"]]
            checks.require(
                record["edge"] == edge["id"]
                and abs(record["s_line"] - control["s_line"]) <= 0.011
                and record["roundabout"] == control.get("roundabout"),
                path,
                f"yield control disagrees with yield record {control['id']!r}",
            )
        elif control["type"] == "signal" and control["id"] in refs.signals:
            lines = [a["s_line"] for a in refs.signals[control["id"]]["approaches"] if a["edge"] == edge["id"]]
            checks.require(
                any(abs(line - control["s_line"]) <= 0.011 for line in lines),
                path,
                f"edge is not an approach of signal {control['id']!r} at this stop line",
            )
    for i, stop in enumerate(pack.get("stops", [])):
        edge = refs.edges.get(stop["edge"])
        if edge is not None:
            item = {"s": stop["s_line"], "edge": stop["edge"]}
            _near_station(checks, edge, item, _position(stop), STOP_POSITION_M, f"$.stops[{i}]", "stop sign")
    for i, signal in enumerate(pack["intersections"]):
        centre = _position(signal)
        for j, approach in enumerate(signal["approaches"]):
            edge = refs.edges.get(approach["edge"])
            if edge is not None and centre is not None:
                gap = g.dist(centre, edge["pts"][-1])
                checks.require(
                    gap <= SIGNAL_POSITION_M,
                    f"$.intersections[{i}].approaches[{j}]",
                    f"approach ends {gap:.1f} m from its signal",
                )
    for i, ring in enumerate(pack.get("roundabouts", [])):
        centre = _position(ring)
        for edge_id in ring["edges"]:
            edge = refs.edges.get(edge_id)
            if edge is None or centre is None:
                continue
            radii = [g.dist(centre, point) for point in edge["pts"]]
            checks.require(
                ring["island_r"] - RING_TOLERANCE_M <= min(radii) and max(radii) <= ring["outer_r"] + RING_TOLERANCE_M,
                f"$.roundabouts[{i}].edges",
                f"edge {edge_id!r} leaves the ring ({min(radii):.1f} to {max(radii):.1f} m from its centre)",
            )
    for i, signal in enumerate(pack["intersections"]):
        for j, approach in enumerate(signal["approaches"]):
            edge = refs.edges.get(approach["edge"])
            if edge is None or g.dist(edge["pts"][-2], edge["pts"][-1]) < MIN_HEADING_SEGMENT_M:
                continue
            heading = math.degrees(g.heading_of(edge["pts"][-2], edge["pts"][-1]))
            off = abs((heading - approach["heading_deg"] + 180) % 360 - 180)
            checks.require(
                off <= APPROACH_HEADING_TOLERANCE_DEG,
                f"$.intersections[{i}].approaches[{j}].heading_deg",
                f"approach heading is {off:.1f} degrees off its edge's final direction",
            )


def _outside_main_network(edges):
    """IDs of the edges outside the largest strongly connected component of the directed street
    graph (Kosaraju's algorithm, iterative so a long street cannot exhaust the stack)."""
    succ, pred = {}, {}
    for edge in edges:
        succ.setdefault(edge["from"], []).append(edge["to"])
        pred.setdefault(edge["to"], []).append(edge["from"])
        succ.setdefault(edge["to"], [])
        pred.setdefault(edge["from"], [])
    order, seen = [], set()
    for root in succ:
        if root in seen:
            continue
        seen.add(root)
        stack = [(root, iter(succ[root]))]
        while stack:
            node, children = stack[-1]
            child = next(children, None)
            if child is None:
                stack.pop()
                order.append(node)
            elif child not in seen:
                seen.add(child)
                stack.append((child, iter(succ[child])))
    component, largest = {}, None
    for root in reversed(order):
        if root in component:
            continue
        members = [root]
        component[root] = root
        stack = [root]
        while stack:
            for parent in pred[stack.pop()]:
                if parent not in component:
                    component[parent] = root
                    members.append(parent)
                    stack.append(parent)
        if largest is None or len(members) > len(largest):
            largest = members
    keep = set(largest or ())
    return {edge["id"] for edge in edges if edge["from"] not in keep or edge["to"] not in keep}


def check_layer(artifact, layer, refs):
    checks = Checks(artifact)
    kind = artifact.kind
    # Common registries have distinct identities. Traffic sites with multiple directions or
    # spans use their own compound keys below.
    for key, records in layer.items():
        if (
            key in {"skipped", "spans", "lanes", "edges", "scrambles"}
            or key not in LAYER_SCHEMAS[kind].required | LAYER_SCHEMAS[kind].optional
        ):
            continue
        checks.unique((item["id"] for item in records), f"$.{key}")

    if kind == "crossings":
        for i, item in enumerate(layer["crossings"]):
            path = f"$.crossings[{i}]"
            if item.get("pxo"):
                checks.require(layer["crossings_version"] == "2", path, "pedestrian crossovers require v2")
                checks.require("beacons" in item, f"{path}.beacons", "required for pedestrian crossovers")
            elif "beacons" in item:
                checks.require(False, f"{path}.beacons", "beacon flag requires a pedestrian crossover")
            if refs is not None:
                edge = checks.station(refs, item, path)
                _near_station(checks, edge, item, _position(item), CROSSWALK_POSITION_M, path, "crosswalk")
    elif refs is not None:
        LAYER_LINKS[kind](checks, layer, refs)


def check_bridges(checks, layer, refs):
    for i, item in enumerate(layer["spans"]):
        checks.span(refs, item, f"$.spans[{i}]")


def check_buslanes(checks, layer, refs):
    checks.unique(((lane["edge"], lane["lane"]) for lane in layer["lanes"]), "$.lanes")
    for i, item in enumerate(layer["lanes"]):
        path = f"$.lanes[{i}]"
        edge = checks.reference(refs.edges, item["edge"], f"{path}.edge", "edge")
        if edge is not None:
            checks.require(
                item["lane"] < edge["lanes"], f"{path}.lane", "reserved lane index is beyond the edge's lane count"
            )
        checks.require("bus" in item["allowed"], f"{path}.allowed", "reserved lane must admit buses")
        checks.unique(item["allowed"], f"{path}.allowed")
        for j, window in enumerate(item["hours"] or []):
            checks.unique(window["days"], f"{path}.hours[{j}].days")


def check_calming(checks, layer, refs):
    for i, item in enumerate(layer["devices"]):
        path = f"$.devices[{i}]"
        checks.require(
            not item.get("crossing") or item["kind"] == "table",
            f"{path}.crossing",
            "only a table can double as a crossing",
        )
        checks.unique((location["edge"] for location in item["at"]), f"{path}.at")
        for j, location in enumerate(item["at"]):
            edge = checks.station(refs, location, f"{path}.at[{j}]")
            _near_station(checks, edge, location, _position(item), CALMING_POSITION_M, f"{path}.at[{j}]", "device")


def check_contraflow(checks, layer, refs):
    checks.unique((item["edge"] for item in layer["edges"]), "$.edges")
    for i, item in enumerate(layer["edges"]):
        path = f"$.edges[{i}].edge"
        edge = checks.reference(refs.edges, item["edge"], path, "edge")
        if edge is not None:
            checks.require(edge["oneway"], path, "contraflow requires a one-way edge")


def _position(item):
    """A record's drawn (x, y), or None when it has none (the schema leaves some positions out)."""
    x, y = item.get("x"), item.get("y")
    numbers = all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) for v in (x, y))
    return (x, y) if numbers else None


def _near_station(checks, edge, item, point, limit, path, label):
    """A record drawn at `point` must sit within `limit` of where its edge station puts it."""
    if edge is None or point is None or not 0 <= item["s"] <= edge["length"] + EDGE_LENGTH_TOLERANCE:
        return
    expected = g.point_at(edge["pts"], min(item["s"], g.polyline_length(edge["pts"])))
    gap = g.dist(point, expected)
    checks.require(gap <= limit, path, f"{label} is drawn {gap:.1f} m from its station on {item['edge']!r}")


def check_driveways(checks, layer, refs):
    for i, item in enumerate(layer["driveways"]):
        path = f"$.driveways[{i}]"
        edge = checks.station(refs, item, path)
        _near_station(checks, edge, item, _position(item), ROADSIDE_POSITION_M, path, "driveway")


def check_parks(checks, layer, refs):
    areas = {area["id"]: area for area in layer["areas"]}
    for i, area in enumerate(layer["areas"]):
        path = f"$.areas[{i}]"
        linear = area["kind"] in {"river", "canal"}
        checks.require(
            bool(area["lines"] if linear else area["rings"]), path, "the area is missing its mapped geometry"
        )
        checks.require(not (area["rings"] if linear else area["lines"]), path, "geometry does not match the area kind")
        if area["closed"]:
            for j, ring in enumerate(area["rings"]):
                checks.require(ring[0] == ring[-1], f"{path}.rings[{j}]", "closed ring must repeat its first point")
    for i, item in enumerate(layer["spans"]):
        path = f"$.spans[{i}]"
        checks.span(refs, item, path)
        neighbours = [
            checks.reference(areas, item[side], f"{path}.{side}", "area")
            for side in ("left", "right")
            if item[side] is not None
        ]
        checks.require(bool(neighbours), path, "span needs at least one adjacent area")
        if neighbours and all(neighbours):
            checks.require(
                item["water"] == any(is_water(a["kind"]) for a in neighbours),
                f"{path}.water",
                "water flag disagrees with adjacent areas",
            )


def check_rail(checks, layer, refs):
    tracks = {track["id"]: track for track in layer["tracks"]}
    for i, track in enumerate(layer["tracks"]):
        path = f"$.tracks[{i}].stops"
        checks.unique((stop["id"] for stop in track["stops"]), path)
        for j, stop in enumerate(track["stops"]):
            checks.require(stop["s"] <= track["length"], f"{path}[{j}].s", "stop is beyond the track length")
            if j:
                checks.require(
                    track["stops"][j - 1]["s"] <= stop["s"], f"{path}[{j}].s", "stops must be in track order"
                )
    for i, item in enumerate(layer["crossings"]):
        path = f"$.crossings[{i}]"
        track = checks.reference(tracks, item["track"], f"{path}.track", "track")
        if track is not None:
            checks.require(item["s"] <= track["length"], f"{path}.s", "crossing is beyond the track length")
        checks.unique((hit["edge"] for hit in item["edges"]), f"{path}.edges")
        for j, hit in enumerate(item["edges"]):
            checks.station(refs, hit, f"{path}.edges[{j}]")


def check_restrictions(checks, layer, refs):
    for key in ("restrictions", "red_turns"):
        for i, item in enumerate(layer.get(key, [])):
            path = f"$.{key}[{i}]"
            start = checks.reference(refs.edges, item["from"], f"{path}.from", "approach edge")
            checks.unique(item["to"], f"{path}.to")
            for j, target in enumerate(item["to"]):
                location = f"{path}.to[{j}]"
                end = checks.reference(refs.edges, target, location, "departure edge")
                if start is not None and end is not None:
                    checks.require(start["to"] == end["from"], location, "restriction edges do not meet")
            checks.require(
                not ("condition" in item and "suppressed_conditions" in item),
                path,
                "a conditional override cannot also carry baseline suppressions",
            )
            if "condition" in item:
                checks.unique(item["condition"]["days"], f"{path}.condition.days")
            for j, condition in enumerate(item.get("suppressed_conditions", [])):
                checks.unique(condition["days"], f"{path}.suppressed_conditions[{j}].days")


def check_scrambles(checks, layer, refs):
    checks.unique((item["signal"] for item in layer["scrambles"]), "$.scrambles")
    for i, item in enumerate(layer["scrambles"]):
        path = f"$.scrambles[{i}]"
        signal = checks.reference(refs.signals, item["signal"], f"{path}.signal", "signal")
        if signal is not None:
            checks.require(
                (item["x"], item["y"]) == (signal["x"], signal["y"]), path, "scramble location must match its signal"
            )


def check_transit(checks, layer, refs):
    stops = {stop["id"] for stop in layer["stops"]}
    positions = {stop["id"]: _position(stop) for stop in layer["stops"]}
    for i, route in enumerate(layer["routes"]):
        for j, run in enumerate(route["runs"]):
            path = f"$.routes[{i}].runs[{j}]"
            previous = None
            for k, edge_id in enumerate(run["edges"]):
                location = f"{path}.edges[{k}]"
                edge = checks.reference(refs.edges, edge_id, location, "edge")
                if edge is not None and previous is not None:
                    checks.require(previous["to"] == edge["from"], location, "transit run edges do not connect")
                if edge is not None and "lane" in run:
                    checks.require(
                        run["lane"] < edge["lanes"], f"{path}.lane", f"transit lane is absent on {edge_id!r}"
                    )
                previous = edge
            known = [refs.edges[e]["length"] for e in run["edges"] if e in refs.edges]
            if len(known) == len(run["edges"]):
                checks.require(
                    abs(sum(known) - run["length"]) <= RUN_LENGTH_TOLERANCE_M,
                    f"{path}.length",
                    f"run length disagrees with its edges ({sum(known):.1f} m)",
                )
            run_edges = set(run["edges"])
            edge_cursor = 0
            last_station = -1
            for k, stop in enumerate(run["stops"]):
                location = f"{path}.stops[{k}]"
                checks.reference(stops, stop["id"], f"{location}.id", "transit stop")
                edge = checks.station(refs, stop, location)
                if stop["id"] in positions:
                    _near_station(
                        checks, edge, stop, positions[stop["id"]], ROADSIDE_POSITION_M, location, "transit stop"
                    )
                if stop["edge"] not in run_edges:
                    checks.require(False, f"{location}.edge", "stop is on an edge outside its run")
                    continue
                while edge_cursor < len(run["edges"]) and (
                    run["edges"][edge_cursor] != stop["edge"] or stop["s"] < last_station
                ):
                    edge_cursor += 1
                    last_station = -1
                checks.require(edge_cursor < len(run["edges"]), location, "stops must be in route order")
                last_station = stop["s"]


def check_zones(checks, layer, refs):
    for i, item in enumerate(layer["zones"]):
        for j, span in enumerate(item["spans"]):
            checks.span(refs, span, f"$.zones[{i}].spans[{j}]")


LAYER_LINKS = {
    "bridges": check_bridges,
    "buslanes": check_buslanes,
    "calming": check_calming,
    "contraflow": check_contraflow,
    "driveways": check_driveways,
    "parks": check_parks,
    "rail": check_rail,
    "restrictions": check_restrictions,
    "scrambles": check_scrambles,
    "transit": check_transit,
    "zones": check_zones,
}


def audit_map(area, bbox, maps_dir, *, include_layers=None, require_rail=False):
    audit, _ = audited_map_data(area, bbox, maps_dir, include_layers=include_layers, require_rail=require_rail)
    return audit


def audited_map_data(
    area,
    bbox,
    maps_dir,
    *,
    include_layers=None,
    require_rail=False,
    pack_version=PACK_VERSION,
    allow_missing_layers=False,
):
    """Return the audit and usable selected artifacts from the same reads."""
    path = pack_path(maps_dir, bbox)
    if pack_version != PACK_VERSION:
        path = maps_dir / f"{cache_key(bbox)}.v{pack_version}.pack.json"
    pack_artifact, pack = _read(path, "pack", pack_version)
    artifacts = [pack_artifact]
    selected_data = {}
    refs = None
    if pack is not None:
        refs = References(pack)
        check_pack(pack_artifact, pack, bbox, refs)
        if pack_artifact.status == "ok":
            selected_data["pack"] = pack
    pending = path.with_suffix(".layers-pending")
    if pending.exists() or pending.is_symlink():
        artifacts.append(
            Artifact(pending.name, "import", "invalid", issues=[Issue("$", "unfinished import; retry the map import")])
        )
    for name, versions in LAYER_VERSIONS.items():
        if include_layers is not None and name not in include_layers:
            continue
        found = False
        present = False
        for version in versions:
            layer_path = maps_dir / f"{cache_key(bbox)}.{name}.v{version}.json"
            artifact, layer = _read(layer_path, name, version, selected=not found)
            if artifact.status == "missing":
                continue
            present = True
            # A corrupt preferred file remains an error, but a readable fallback is still
            # identified as the selected format. Valid shadowed files are also checked.
            if layer is not None and name != "restrictions":
                Checks(artifact).require(
                    layer.get("name") == cache_key(bbox), "$.name", "layer belongs to a different extract"
                )
            artifact.selected = artifact.status == "ok" and not found
            found = found or artifact.selected
            if layer is not None:
                check_layer(artifact, layer, refs)
                if artifact.selected and artifact.status == "ok":
                    selected_data[name] = layer
            artifacts.append(artifact)
        if not present:
            can_omit = allow_missing_layers or name in OPTIONAL_LAYERS
            status = "omitted" if can_omit and not (name == "rail" and require_rail) else "missing"
            filename = f"{cache_key(bbox)}.{name}.v{versions[0]}.json"
            artifacts.append(Artifact(filename, name, status, selected=False))
    return MapAudit(area, bbox, artifacts), selected_data


_GEOMETRY_RE = re.compile(r"\b(?:coordinate|point|offset|heading|distance|station|ring)s?\b")
_XREF_RE = re.compile(r"\b(?:unknown|match|missing|approach|reference|node|edge)s?\b")


def audit_summary_by_category(audit: MapAudit) -> dict:
    """Group audit issues by artifact kind and failure category (missing, schema, geometry, cross_reference)."""
    by_kind: dict[str, int] = {}
    by_category: dict[str, int] = {"missing": 0, "schema": 0, "geometry": 0, "cross_reference": 0}
    for artifact in audit.artifacts:
        if artifact.status == "missing":
            by_kind[artifact.kind] = by_kind.get(artifact.kind, 0) + 1
            by_category["missing"] += 1
        for issue in artifact.issues:
            by_kind[artifact.kind] = by_kind.get(artifact.kind, 0) + 1
            msg = issue.message.lower()
            if _GEOMETRY_RE.search(msg):
                by_category["geometry"] += 1
            elif _XREF_RE.search(msg):
                by_category["cross_reference"] += 1
            else:
                by_category["schema"] += 1
    return {
        "area": audit.area,
        "ok": audit.ok,
        "total_issues": sum(by_category.values()),
        "by_category": by_category,
        "by_kind": dict(sorted(by_kind.items())),
    }
