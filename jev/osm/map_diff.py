"""Compare audited map artifacts at the record and field level."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from dataclasses import asdict
from itertools import zip_longest

from .. import geometry as g
from .audit import audited_map_data
from .pack import PACK_VERSION
from .project import Projection

FORMAT = "jev-map-diff/1"
CHANGE_TYPES = ("added", "removed", "modified", "reordered", "metadata", "artifact")
COLLECTION_KEYS = {
    "pack": {
        "nodes": ("id",),
        "edges": ("id",),
        "lanes": ("edge", "idx"),
        "intersections": ("id",),
        "stops": ("id",),
        "yields": ("id",),
        "roundabouts": ("id",),
        "buildings": ("pts",),
    },
    "bridges": {"spans": ("edge",)},
    "buslanes": {"lanes": ("edge", "lane")},
    "calming": {"devices": ("id",)},
    "contraflow": {"edges": ("edge",)},
    "crossings": {"crossings": ("id",)},
    "driveways": {"driveways": ("id",)},
    "parks": {"areas": ("id",), "spans": ("edge",)},
    "rail": {"tracks": ("id",), "crossings": ("id",)},
    "restrictions": {"restrictions": ("id",), "red_turns": ("id",), "skipped": ("id", "reason")},
    "scrambles": {"scrambles": ("signal",)},
    "transit": {"routes": ("id",), "stops": ("id",)},
    "zones": {"zones": ("id",)},
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"))


def grouped(records, key_fields):
    by_key = defaultdict(list)
    for index, record in enumerate(records):
        key = tuple(tuple(map(tuple, record[field])) if field == "pts" else record[field] for field in key_fields)
        by_key[key].append((index, record))
    return by_key


def pair_duplicates(before, after):
    """Cancel exact matches first, then pair remaining records in station and document order."""
    after_by_value = defaultdict(list)
    for index, record in reversed(after):
        after_by_value[canonical(record)].append((index, record))
    unmatched_before = []
    for index, record in before:
        matches = after_by_value[canonical(record)]
        if matches:
            yield (index, record), matches.pop()
        else:
            unmatched_before.append((index, record))
    unmatched_after = [item for matches in after_by_value.values() for item in matches]

    def station(item):
        index, record = item
        return record.get("s", record.get("from", 0)), index

    yield from zip_longest(sorted(unmatched_before, key=station), sorted(unmatched_after, key=station))


def fields_between(before, after, path=()):
    """Return field changes with JSON Pointer paths and missing values distinct from null."""
    for key in sorted(before.keys() | after.keys()):
        old, new = before.get(key), after.get(key)
        location = (*path, key)
        if key in before and key in after:
            if isinstance(old, dict) and isinstance(new, dict):
                yield from fields_between(old, new, location)
                continue
            if canonical(old) == canonical(new):
                continue
        change = {"path": "/" + "/".join(part.replace("~", "~0").replace("/", "~1") for part in location)}
        if key in before:
            change["before"] = old
        if key in after:
            change["after"] = new
        yield change


def related_edges(kind, collection, record):
    if record is None:
        return set()
    if (kind, collection) == ("pack", "edges"):
        return {record["id"]}
    if kind == "restrictions" and collection in {"restrictions", "red_turns"}:
        return {record["from"], *record["to"]}

    if (kind, collection) in {("pack", "roundabouts"), ("transit", "runs")}:
        return set(record["edges"])
    child_key = {
        ("pack", "intersections"): "approaches",
        ("calming", "devices"): "at",
        ("rail", "crossings"): "edges",
        ("transit", "routes"): "runs",
        ("zones", "zones"): "spans",
    }.get((kind, collection))
    if child_key:
        return {edge for child in record[child_key] for edge in related_edges(kind, child_key, child)}
    edge = record.get("edge")
    return {edge} if isinstance(edge, str) else set()


def collection_changes(kind, collection, keys, before, after, edge):
    old, new = grouped(before, keys), grouped(after, keys)
    matched = []
    for key in sorted(old.keys() | new.keys()):
        previous, current = old.get(key, []), new.get(key, [])
        if len(previous) <= 1 and len(current) <= 1:
            pairs = [(previous[0] if previous else None, current[0] if current else None)]
        else:
            pairs = pair_duplicates(previous, current)
        for previous_item, current_item in pairs:
            before_record = previous_item[1] if previous_item is not None else None
            after_record = current_item[1] if current_item is not None else None
            if edge and edge not in (
                related_edges(kind, collection, before_record) | related_edges(kind, collection, after_record)
            ):
                continue
            identity = dict(zip(keys, key))
            if previous_item is not None and current_item is not None:
                matched.append((previous_item[0], current_item[0]))
            if canonical(before_record) == canonical(after_record):
                continue
            if before_record is None:
                status = "added"
            elif after_record is None:
                status = "removed"
            else:
                status = "modified"
            change = {"type": status, "key": identity, "before": before_record, "after": after_record}
            if status == "modified":
                change["fields"] = list(fields_between(before_record, after_record))
            yield change
    # Compare the relative order of paired records. Insertions and removals already have their own
    # changes and do not count as a reorder when all the retained records stay in the same order.
    matched.sort()
    before_indices = [before_index for before_index, _ in matched]
    after_indices = [after_index for _, after_index in matched]
    if after_indices != sorted(after_indices):
        yield {"type": "reordered", "matched": len(matched), "before": before_indices, "after": after_indices}


def availability(audit, kind):
    items = [item for item in audit.artifacts if item.kind == kind]
    selected = next((item for item in items if item.selected and item.status == "ok"), None)
    if selected:
        return {"status": "available", "file": selected.file}
    return {"status": items[0].status if items else "omitted", "file": None}


def metadata(kind, artifact):
    visible = {
        key: value for key, value in artifact.items() if key not in COLLECTION_KEYS[kind] and key != f"{kind}_version"
    }
    if kind == "pack" and "stats" in visible:
        visible["stats"] = {key: value for key, value in visible["stats"].items() if key != "build_ms"}
    return visible


def augment(changes, kind, collection=None):
    return [{"artifact": kind, "collection": collection, **change} for change in changes]


def compare_audits(before_audit, before, after_audit, after, *, kinds, collections, edge):
    for kind in kinds:
        old_state, new_state = availability(before_audit, kind), availability(after_audit, kind)
        invalid = {"invalid", "missing"}
        if old_state != new_state and not collections and edge is None:
            yield from augment([{"type": "artifact", "before": old_state, "after": new_state}], kind)
        if old_state["status"] in invalid or new_state["status"] in invalid:
            # An unreadable file is an audit failure, not evidence that all its records were removed.
            continue
        old, new = before.get(kind, {}), after.get(kind, {})
        if old and new and not collections and edge is None:
            fields = list(fields_between(metadata(kind, old), metadata(kind, new)))
            if fields:
                yield from augment([{"type": "metadata", "fields": fields}], kind)
        for collection, keys in COLLECTION_KEYS[kind].items():
            if collections and (kind, collection) not in collections:
                continue
            changes = collection_changes(kind, collection, keys, old.get(collection, []), new.get(collection, []), edge)
            yield from augment(changes, kind, collection)


def compare_map(
    area,
    bbox,
    reference,
    current,
    *,
    kinds,
    collections,
    change_types,
    edge,
    reference_version=PACK_VERSION,
    current_version=PACK_VERSION,
    allow_missing_layers=False,
    additional_layers=(),
):
    layers = set(kinds).union(additional_layers) - {"pack"}
    options = {"include_layers": layers, "allow_missing_layers": allow_missing_layers}
    before_audit, before = audited_map_data(area, bbox, reference, pack_version=reference_version, **options)
    after_audit, after = audited_map_data(area, bbox, current, pack_version=current_version, **options)
    changes = [
        change
        for change in compare_audits(
            before_audit, before, after_audit, after, kinds=kinds, collections=collections, edge=edge
        )
        if change["type"] in change_types
    ]
    by_collection = defaultdict(Counter)
    for change in changes:
        collection = change["collection"]
        label = f"{change['artifact']}.{collection}" if collection else change["artifact"]
        by_collection[label][change["type"]] += 1
    report = {
        "area": area,
        "bbox": bbox,
        "valid": before_audit.ok and after_audit.ok,
        "counts": dict(Counter(change["type"] for change in changes)),
        "collections": dict(by_collection),
        "reference": [asdict(item) for item in before_audit.artifacts],
        "current": [asdict(item) for item in after_audit.artifacts],
        "changes": changes,
    }
    return report, before, after


def span_points(points, start, end):
    cum = g.cumulative_s(points)
    if start >= cum[-1]:
        return [points[-1]]
    return [
        g.point_at(points, start, cum),
        *(point for point, station in zip(points, cum) if start < station < end),
        g.point_at(points, end, cum),
    ]


def mapped_geometry(kind, collection, record, edges):
    """Find a spatial representation in the source's projected coordinates."""
    scope = (kind, collection)
    if scope in {("pack", "edges"), ("pack", "lanes"), ("pack", "buildings"), ("rail", "tracks")}:
        points = record["pts"]
        if scope == ("pack", "buildings"):
            ring = points if points[0] == points[-1] else [*points, points[0]]
            return "Polygon", [ring]
        return "LineString", points
    if type(record.get("x")) in (int, float) and type(record.get("y")) in (int, float):
        return "Point", [record["x"], record["y"]]
    if scope == ("parks", "areas"):
        rings = record["rings"]
        if record["closed"] and rings:
            polygons = []
            # The park importer stores only outer rings, including disconnected parts.
            for points in rings:
                area = g.polygon_area(points)
                if area:
                    ring = points if points[0] == points[-1] else [*points, points[0]]
                    polygons.append([ring if area > 0 else ring[::-1]])
            if polygons:
                return ("Polygon", polygons[0]) if len(polygons) == 1 else ("MultiPolygon", polygons)
        if rings or record["lines"]:
            return "MultiLineString", rings or record["lines"]
    if scope == ("zones", "zones"):
        lines = [
            span_points(edges[span["edge"]]["pts"], span["from"], span["to"])
            for span in record["spans"]
            if span["edge"] in edges
        ]
        lines = [line for line in lines if len(line) > 1]
        if lines:
            return "MultiLineString", lines
    if isinstance(record.get("edge"), str):
        edge = edges.get(record["edge"])
        if edge is not None:
            points = edge["pts"]
            if scope in {("bridges", "spans"), ("parks", "spans")}:
                span = span_points(points, record["from"], record["to"])
                return ("Point", span[0]) if len(span) == 1 else ("LineString", span)
            if scope == ("pack", "yields"):
                return "Point", g.point_at(points, record["s_line"])
            return "LineString", points
    return None


def geographic_features(area, changes, before, after):
    sources = {}
    for side, snapshot in (("before", before), ("after", after)):
        pack = snapshot.get("pack")
        if pack is not None:
            origin = pack["origin"]
            sources[side] = Projection(origin["lat"], origin["lon"]), {edge["id"]: edge for edge in pack["edges"]}
    for change in changes:
        kind, collection = change["artifact"], change["collection"]
        if change["type"] not in {"added", "removed", "modified"}:
            continue
        for side, (projection, edges) in sources.items():
            record = change[side]
            if record is None:
                continue
            geometry = mapped_geometry(kind, collection, record, edges)
            if geometry is None:
                continue
            geometry_type, coordinates = geometry

            def convert(points):
                if isinstance(points[0], (list, tuple)):
                    return [convert(part) for part in points]
                lat, lon = projection.to_latlon(*points)
                return [round(lon, 7), round(lat, 7)]

            properties = {
                "area": area,
                "artifact": kind,
                "collection": collection,
                "type": change["type"],
                "side": side,
                "key": change["key"],
            }
            yield {
                "type": "Feature",
                "properties": properties,
                "geometry": {"type": geometry_type, "coordinates": convert(coordinates)},
            }


def summarize_diff(report: dict, top: int = 8) -> str:
    """Concise human-readable text summary of a compare_map report."""
    area = report.get("area", "map")
    counts = report.get("counts") or {}
    total = sum(counts.values())
    if total == 0:
        return f"{area}: no changes (valid={report.get('valid')})"
    parts = ", ".join(f"{kind}={counts[kind]}" for kind in CHANGE_TYPES if counts.get(kind))
    lines = [f"{area}: {total} changes ({parts})"]
    collections = report.get("collections") or {}
    ranked = sorted(
        ((name, sum(c.values()), c) for name, c in collections.items()),
        key=lambda item: (-item[1], item[0]),
    )
    for name, subtotal, subcounts in ranked[: max(0, top)]:
        detail = ", ".join(f"{k}={v}" for k, v in sorted(subcounts.items()))
        lines.append(f"  {name}: {subtotal} ({detail})")
    return "\n".join(lines)
