"""Read-only inspection, topology, coverage and fingerprint tools for prepared map packs and layers.

Nothing here writes a file, touches the network, or alters any pack, layer or route.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections import defaultdict
from pathlib import Path
from typing import Any, Optional

from .. import geometry as g
from ..config import PRESET_BBOXES
from ..maps import LAYER_FILES, bbox_area_km2
from .cache import decode_json
from .fetch import cache_key
from .pack import pack_path

STANDARD_LIMITS_KMH = frozenset({20, 30, 40, 50, 60, 70, 80, 90, 100, 110})


def connectivity_report(pack: dict) -> dict:
    """Strongly connected components (iterative Tarjan) over the directed street graph of a pack."""
    edges = pack.get("edges") or []
    adj: dict[Any, list[Any]] = defaultdict(list)
    out_deg: dict[Any, int] = defaultdict(int)
    in_deg: dict[Any, int] = defaultdict(int)
    nodes: set[Any] = set()
    for e in edges:
        u, v = e["from"], e["to"]
        nodes.add(u)
        nodes.add(v)
        adj[u].append(v)
        out_deg[u] += 1
        in_deg[v] += 1

    index = 0
    indices: dict[Any, int] = {}
    lowlink: dict[Any, int] = {}
    on_stack: set[Any] = set()
    tarjan_stack: list[Any] = []
    sccs: list[list[Any]] = []

    for start in sorted(nodes, key=str):
        if start in indices:
            continue
        call_stack: list[tuple[Any, int]] = [(start, 0)]
        indices[start] = lowlink[start] = index
        index += 1
        tarjan_stack.append(start)
        on_stack.add(start)
        while call_stack:
            v, pos = call_stack[-1]
            neighbors = adj.get(v, ())
            if pos < len(neighbors):
                call_stack[-1] = (v, pos + 1)
                w = neighbors[pos]
                if w not in indices:
                    indices[w] = lowlink[w] = index
                    index += 1
                    tarjan_stack.append(w)
                    on_stack.add(w)
                    call_stack.append((w, 0))
                elif w in on_stack:
                    lowlink[v] = min(lowlink[v], indices[w])
            else:
                call_stack.pop()
                if call_stack:
                    parent = call_stack[-1][0]
                    lowlink[parent] = min(lowlink[parent], lowlink[v])
                if lowlink[v] == indices[v]:
                    comp = []
                    while True:
                        w = tarjan_stack.pop()
                        on_stack.remove(w)
                        comp.append(w)
                        if w == v:
                            break
                    sccs.append(comp)

    sccs.sort(key=len, reverse=True)
    largest_nodes = set(sccs[0]) if sccs else set()
    largest_edges = sum(1 for e in edges if e["from"] in largest_nodes and e["to"] in largest_nodes)
    sink_edges = [e["id"] for e in edges if out_deg[e["to"]] == 0]
    source_edges = [e["id"] for e in edges if in_deg[e["from"]] == 0]
    isolated_edges = [e["id"] for e in edges if in_deg[e["from"]] == 0 and out_deg[e["to"]] == 0]
    return {
        "nodes": len(nodes),
        "edges": len(edges),
        "scc_count": len(sccs),
        "largest_scc_nodes": len(largest_nodes),
        "largest_scc_node_share": round(len(largest_nodes) / len(nodes), 4) if nodes else 0.0,
        "largest_scc_edges": largest_edges,
        "largest_scc_edge_share": round(largest_edges / len(edges), 4) if edges else 0.0,
        "sink_edges": len(sink_edges),
        "source_edges": len(source_edges),
        "isolated_edges": len(isolated_edges),
    }


def layer_coverage_report(pack: dict, layers: dict) -> dict:
    """Density and coverage metrics for every optional layer beside a pack."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    directed_km = sum(e["length"] for e in edges.values()) / 1000.0
    signals = len(pack.get("intersections") or [])

    crossings = (layers.get("crossings") or {}).get("crossings") or []
    scrambles = (layers.get("scrambles") or {}).get("scrambles") or []
    buslanes = (layers.get("buslanes") or {}).get("lanes") or []
    calming = (layers.get("calming") or {}).get("devices") or []
    driveways = (layers.get("driveways") or {}).get("driveways") or []
    contraflow = (layers.get("contraflow") or {}).get("edges") or []
    restrictions = (layers.get("restrictions") or {}).get("restrictions") or []
    red_turns = (layers.get("restrictions") or {}).get("red_turns") or []
    rail_crossings = (layers.get("rail") or {}).get("crossings") or []
    bridges = (layers.get("bridges") or {}).get("spans") or []
    zones = (layers.get("zones") or {}).get("zones") or []
    parks = (layers.get("parks") or {}).get("areas") or []

    bus_km = sum(edges[b["edge"]]["length"] for b in buslanes if b.get("edge") in edges) / 1000.0
    bridge_km = sum(max(0.0, s["to"] - s["from"]) for s in bridges) / 1000.0
    zone_km = sum(max(0.0, sp["to"] - sp["from"]) for z in zones for sp in z.get("spans") or []) / 1000.0
    park_m2 = sum(
        abs(g.polygon_area(ring))
        for area in parks
        if area.get("closed")
        for ring in area.get("rings") or []
        if len(ring) >= 3
    )
    return {
        "directed_km": round(directed_km, 3),
        "crosswalks_per_km": round(len(crossings) / directed_km, 2) if directed_km else 0.0,
        "scramble_signal_share": round(len(scrambles) / signals, 4) if signals else 0.0,
        "bus_lane_km": round(bus_km, 3),
        "bus_lane_share": round(bus_km / directed_km, 4) if directed_km else 0.0,
        "calming_per_km": round(len(calming) / directed_km, 2) if directed_km else 0.0,
        "driveways_per_km": round(len(driveways) / directed_km, 2) if directed_km else 0.0,
        "contraflow_edges": len(contraflow),
        "turn_restrictions": len(restrictions),
        "red_turn_bans": len(red_turns),
        "rail_crossings": len(rail_crossings),
        "bridge_km": round(bridge_km, 3),
        "zone_km": round(zone_km, 3),
        "park_area_ha": round(park_m2 / 1e4, 2),
    }


def street_index(pack: dict) -> dict:
    """Searchable summary of every named street in a pack plus unnamed edge count."""
    by_name: dict[str, dict] = {}
    unnamed = 0
    for e in pack.get("edges") or []:
        name = (e.get("name") or "").strip()
        if not name:
            unnamed += 1
            continue
        item = by_name.setdefault(
            name,
            {
                "name": name,
                "edges": 0,
                "directed_m": 0.0,
                "classes": set(),
                "limits_kmh": set(),
                "oneway_edges": 0,
                "signals": 0,
                "stops": 0,
            },
        )
        item["edges"] += 1
        item["directed_m"] += e["length"]
        item["classes"].add(e["cls"])
        item["limits_kmh"].add(round(e["limit"] * 3.6))
        item["oneway_edges"] += bool(e.get("oneway"))
        ctrl = (e.get("control") or {}).get("type")
        if ctrl == "signal":
            item["signals"] += 1
        elif ctrl == "stop":
            item["stops"] += 1
    streets = [
        {
            "name": s["name"],
            "edges": s["edges"],
            "directed_km": round(s["directed_m"] / 1000.0, 3),
            "classes": sorted(s["classes"]),
            "limits_kmh": sorted(s["limits_kmh"]),
            "all_oneway": s["oneway_edges"] == s["edges"],
            "signals": s["signals"],
            "stops": s["stops"],
        }
        for s in sorted(by_name.values(), key=lambda x: (-x["directed_m"], x["name"]))
    ]
    return {"named_streets": len(streets), "unnamed_edges": unnamed, "streets": streets}


def speed_limit_distribution(pack: dict) -> dict:
    """Bucket directed edges and kilometres by speed limit in km/h, flagging non-standard limits."""
    counts: dict[int, int] = defaultdict(int)
    meters: dict[int, float] = defaultdict(float)
    total_m = 0.0
    weighted = 0.0
    for e in pack.get("edges") or []:
        kmh = round(e["limit"] * 3.6)
        counts[kmh] += 1
        meters[kmh] += e["length"]
        total_m += e["length"]
        weighted += e["length"] * kmh
    buckets = {str(k): {"edges": counts[k], "km": round(meters[k] / 1000.0, 3)} for k in sorted(counts)}
    non_standard = sorted(k for k in counts if k not in STANDARD_LIMITS_KMH)
    return {
        "min_kmh": min(counts) if counts else None,
        "max_kmh": max(counts) if counts else None,
        "weighted_mean_kmh": round(weighted / total_m, 1) if total_m else None,
        "non_standard_kmh": non_standard,
        "buckets": buckets,
    }


def junction_complexity_report(pack: dict, top: int = 10) -> dict:
    """Rank nodes by degree, count control types, and flag acute (<45 deg) turn pairs."""
    edges = pack.get("edges") or []
    in_by: dict[Any, list[dict]] = defaultdict(list)
    out_by: dict[Any, list[dict]] = defaultdict(list)
    for e in edges:
        in_by[e["to"]].append(e)
        out_by[e["from"]].append(e)
    nodes = set(in_by) | set(out_by)
    acute_turns = []
    ranked_nodes = []
    for nid in nodes:
        inc = in_by.get(nid, ())
        outc = out_by.get(nid, ())
        degree = len(inc) + len(outc)
        controls = sorted({(e.get("control") or {}).get("type") for e in inc if (e.get("control") or {}).get("type")})
        ranked_nodes.append(
            {
                "node": nid,
                "in_edges": len(inc),
                "out_edges": len(outc),
                "degree": degree,
                "controls": controls,
            }
        )
        for a in inc:
            ha = g.heading_of(a["pts"][-2], a["pts"][-1])
            for b in outc:
                if b["to"] == a["from"]:
                    continue
                hb = g.heading_of(b["pts"][0], b["pts"][1])
                deg = abs(math.degrees(g.turn_angle(ha, hb)))
                if deg > 135.0:
                    acute_turns.append({"node": nid, "from": a["id"], "to": b["id"], "turn_deg": round(deg, 1)})
    ranked_nodes.sort(key=lambda item: (-item["degree"], str(item["node"])))
    acute_turns.sort(key=lambda item: (-item["turn_deg"], item["from"], item["to"]))
    return {
        "nodes": len(nodes),
        "max_degree": ranked_nodes[0]["degree"] if ranked_nodes else 0,
        "acute_turn_count": len(acute_turns),
        "busiest": ranked_nodes[: max(0, top)],
        "acute_turns": acute_turns[: max(0, top)],
    }


def short_edge_report(pack: dict, threshold_m: float = 10.0) -> dict:
    """Identify very short edges and lanes below `threshold_m` for geometry and join-span triage."""
    short_edges = [
        {"id": e["id"], "street": e.get("name", ""), "length_m": round(e["length"], 2), "ring": bool(e.get("ring"))}
        for e in pack.get("edges") or []
        if e["length"] < threshold_m
    ]
    short_edges.sort(key=lambda item: (item["length_m"], item["id"]))
    short_lanes = []
    for lane in pack.get("lanes") or []:
        pts = lane.get("pts") or []
        length = g.cumulative_s(pts)[-1] if len(pts) >= 2 else 0.0
        if length < threshold_m:
            short_lanes.append({"edge": lane["edge"], "idx": lane["idx"], "length_m": round(length, 2)})
    short_lanes.sort(key=lambda item: (item["length_m"], item["edge"], item["idx"]))
    return {
        "threshold_m": threshold_m,
        "short_edge_count": len(short_edges),
        "short_lane_count": len(short_lanes),
        "shortest_edge_m": short_edges[0]["length_m"] if short_edges else None,
        "short_edges": short_edges[:25],
        "short_lanes": short_lanes[:25],
    }


def pack_size_breakdown(pack: dict, layers: Optional[dict] = None) -> dict:
    """Serialized UTF-8 JSON byte sizes by top-level pack section and optional layers."""
    sections = {}
    for key, value in pack.items():
        sections[key] = len(json.dumps(value, allow_nan=False).encode("utf-8"))
    layer_bytes = {}
    for name, data in (layers or {}).items():
        layer_bytes[name] = 0 if data is None else len(json.dumps(data, allow_nan=False).encode("utf-8"))
    total_pack = sum(sections.values())
    return {
        "pack_total_bytes": total_pack,
        "sections": dict(sorted(sections.items(), key=lambda kv: (-kv[1], kv[0]))),
        "layers": dict(sorted(layer_bytes.items(), key=lambda kv: (-kv[1], kv[0]))),
        "layers_total_bytes": sum(layer_bytes.values()),
    }


def verify_pack_determinism_hash(maps_dir: Path, bbox: tuple) -> dict:
    """SHA-256 fingerprints and byte sizes for a map's pack and every prepared layer file on disk."""
    key = cache_key(bbox)
    files: dict[str, dict] = {}
    pack_file = pack_path(maps_dir, bbox)
    if pack_file.is_file():
        raw = pack_file.read_bytes()
        files[pack_file.name] = {"kind": "pack", "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
    for name, versions in LAYER_FILES:
        for version in versions:
            candidate = maps_dir / f"{key}.{name}.v{version}.json"
            if candidate.is_file():
                raw = candidate.read_bytes()
                files[candidate.name] = {"kind": name, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
                break
    return {
        "key": key,
        "file_count": len(files),
        "total_bytes": sum(item["bytes"] for item in files.values()),
        "files": dict(sorted(files.items())),
    }


def compare_fingerprints(before: dict, after: dict) -> dict:
    """Compare two fingerprint manifests into unchanged, modified (with byte delta), added and removed."""
    old_files = before.get("files") or {}
    new_files = after.get("files") or {}
    unchanged, modified, added, removed = [], [], [], []
    for name in sorted(old_files.keys() | new_files.keys()):
        if name not in old_files:
            added.append({"file": name, "bytes": new_files[name]["bytes"]})
        elif name not in new_files:
            removed.append({"file": name, "bytes": old_files[name]["bytes"]})
        elif old_files[name]["sha256"] == new_files[name]["sha256"]:
            unchanged.append(name)
        else:
            modified.append(
                {
                    "file": name,
                    "before_bytes": old_files[name]["bytes"],
                    "after_bytes": new_files[name]["bytes"],
                    "delta_bytes": new_files[name]["bytes"] - old_files[name]["bytes"],
                }
            )
    return {
        "identical": not (modified or added or removed),
        "unchanged": unchanged,
        "modified": modified,
        "added": added,
        "removed": removed,
    }


def find_edge_context(pack: dict, layers: dict, edge_id: str) -> Optional[dict]:
    """Inspect one edge across the pack and every loaded layer."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    edge = edges.get(edge_id)
    if edge is None:
        return None
    incoming = sorted(e["id"] for e in edges.values() if e["to"] == edge["from"])
    outgoing = sorted(e["id"] for e in edges.values() if e["from"] == edge["to"])
    lanes = [lane["idx"] for lane in pack.get("lanes") or [] if lane["edge"] == edge_id]
    crossings = [c["id"] for c in (layers.get("crossings") or {}).get("crossings") or [] if c.get("edge") == edge_id]
    buslanes = [b["lane"] for b in (layers.get("buslanes") or {}).get("lanes") or [] if b.get("edge") == edge_id]
    calming = [
        d["id"]
        for d in (layers.get("calming") or {}).get("devices") or []
        if any(at.get("edge") == edge_id for at in d.get("at") or [])
    ]
    driveways = [d["id"] for d in (layers.get("driveways") or {}).get("driveways") or [] if d.get("edge") == edge_id]
    bridges = [s for s in (layers.get("bridges") or {}).get("spans") or [] if s.get("edge") == edge_id]
    park_spans = [s for s in (layers.get("parks") or {}).get("spans") or [] if s.get("edge") == edge_id]
    zones = [
        z["id"]
        for z in (layers.get("zones") or {}).get("zones") or []
        if any(sp.get("edge") == edge_id for sp in z.get("spans") or [])
    ]
    contraflow = any(c.get("edge") == edge_id for c in (layers.get("contraflow") or {}).get("edges") or [])
    restrictions = [
        r["id"]
        for r in (layers.get("restrictions") or {}).get("restrictions") or []
        if r.get("from") == edge_id or edge_id in (r.get("to") or ())
    ]
    transit_routes = [
        rt["id"]
        for rt in (layers.get("transit") or {}).get("routes") or []
        if any(edge_id in (run.get("edges") or ()) for run in rt.get("runs") or [])
    ]
    return {
        "edge": edge_id,
        "street": edge.get("name", ""),
        "class": edge.get("cls"),
        "from": edge["from"],
        "to": edge["to"],
        "length_m": round(edge["length"], 2),
        "limit_kmh": round(edge["limit"] * 3.6, 1),
        "oneway": bool(edge.get("oneway")),
        "lanes": sorted(lanes),
        "control": edge.get("control"),
        "ring": edge.get("ring"),
        "incoming_edges": incoming,
        "outgoing_edges": outgoing,
        "layers": {
            "crossings": crossings,
            "buslanes": buslanes,
            "calming": calming,
            "driveways": driveways,
            "bridges": len(bridges),
            "park_spans": len(park_spans),
            "zones": zones,
            "contraflow": contraflow,
            "restrictions": restrictions,
            "transit_routes": transit_routes,
        },
    }


def detect_overlapping_spans(layers: dict) -> dict:
    """Check zones, bridges and parks edge spans for inverted or overlapping intervals on one edge."""
    findings: list[dict] = []
    sources = [
        ("bridges", (layers.get("bridges") or {}).get("spans") or []),
        ("parks", (layers.get("parks") or {}).get("spans") or []),
        (
            "zones",
            [
                {"edge": sp["edge"], "from": sp["from"], "to": sp["to"], "zone": z.get("id")}
                for z in (layers.get("zones") or {}).get("zones") or []
                for sp in z.get("spans") or []
            ],
        ),
    ]
    for layer_name, spans in sources:
        by_edge: dict[str, list[tuple[float, float]]] = defaultdict(list)
        for sp in spans:
            start, end = sp.get("from", 0.0), sp.get("to", 0.0)
            if start >= end:
                findings.append(
                    {"layer": layer_name, "edge": sp.get("edge"), "issue": "inverted", "from": start, "to": end}
                )
            else:
                by_edge[sp["edge"]].append((start, end))
        for eid, intervals in sorted(by_edge.items()):
            intervals.sort()
            for (a0, a1), (b0, b1) in zip(intervals, intervals[1:]):
                if b0 < a1 - 1e-6:
                    findings.append(
                        {
                            "layer": layer_name,
                            "edge": eid,
                            "issue": "overlap",
                            "first": [a0, a1],
                            "second": [b0, b1],
                        }
                    )
    return {"ok": not findings, "count": len(findings), "findings": findings}


def restriction_reachability_audit(pack: dict, restrictions_layer: Optional[dict]) -> dict:
    """Verify every turn restriction and red-turn ban connects `from` to every `to` edge at a shared node."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    layer = restrictions_layer or {}
    issues: list[dict] = []
    checked = 0
    for kind_key in ("restrictions", "red_turns"):
        for rec in layer.get(kind_key) or []:
            checked += 1
            src = rec.get("from")
            src_edge = edges.get(src)
            if src_edge is None:
                issues.append({"collection": kind_key, "id": rec.get("id"), "issue": "unknown_from", "from": src})
                continue
            for dst in rec.get("to") or ():
                dst_edge = edges.get(dst)
                if dst_edge is None:
                    issues.append({"collection": kind_key, "id": rec.get("id"), "issue": "unknown_to", "to": dst})
                elif dst == src:
                    issues.append({"collection": kind_key, "id": rec.get("id"), "issue": "self_loop", "edge": src})
                elif dst_edge["from"] != src_edge["to"]:
                    issues.append(
                        {
                            "collection": kind_key,
                            "id": rec.get("id"),
                            "issue": "disconnected",
                            "from": src,
                            "to": dst,
                        }
                    )
    return {"ok": not issues, "checked": checked, "issues": issues}


def roundabout_integrity_summary(pack: dict) -> dict:
    """Summarize each roundabout (ring edges, length, entries, exits, yields) and flag missing yields."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    yields = pack.get("yields") or []
    yields_by_ring: dict[Any, int] = defaultdict(int)
    for y in yields:
        yields_by_ring[y.get("roundabout")] += 1
    out = []
    flagged = 0
    for rb in pack.get("roundabouts") or []:
        rid = rb["id"]
        ring_ids = set(rb.get("edges") or ())
        ring_nodes = {edges[eid]["from"] for eid in ring_ids if eid in edges} | {
            edges[eid]["to"] for eid in ring_ids if eid in edges
        }
        ring_len = sum(edges[eid]["length"] for eid in ring_ids if eid in edges)
        entries = sum(1 for eid, e in edges.items() if eid not in ring_ids and e["to"] in ring_nodes)
        exits = sum(1 for eid, e in edges.items() if eid not in ring_ids and e["from"] in ring_nodes)
        y_count = yields_by_ring.get(rid, 0)
        issues = []
        if entries == 0 or exits == 0:
            issues.append("missing entry or exit")
        if entries > 0 and y_count == 0:
            issues.append("no yield controls")
        if issues:
            flagged += 1
        out.append(
            {
                "id": rid,
                "ring_edges": len(ring_ids),
                "ring_length_m": round(ring_len, 1),
                "entries": entries,
                "exits": exits,
                "yields": y_count,
                "issues": issues,
            }
        )
    return {"count": len(out), "flagged": flagged, "roundabouts": out}


def crosswalk_signal_alignment(pack: dict, crossings_layer: Optional[dict]) -> dict:
    """Break down crosswalks by crossing kind and whether their edge is signalled, stop-controlled or uncontrolled."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    by_kind: dict[str, int] = defaultdict(int)
    by_control: dict[str, int] = defaultdict(int)
    crossings = (crossings_layer or {}).get("crossings") or []
    for c in crossings:
        by_kind[str(c.get("kind") or "unknown")] += 1
        edge = edges.get(c.get("edge"))
        ctrl = (edge.get("control") or {}).get("type") if edge else "missing_edge"
        by_control[ctrl or "uncontrolled"] += 1
    return {
        "total": len(crossings),
        "by_kind": dict(sorted(by_kind.items())),
        "by_edge_control": dict(sorted(by_control.items())),
    }


def transit_network_summary(pack: dict, transit_layer: Optional[dict]) -> dict:
    """Summarize transit routes, runs, stops, total run km, bus vs streetcar split and mean stop spacing."""
    edges = {e["id"]: e for e in pack.get("edges") or []}
    layer = transit_layer or {}
    routes = layer.get("routes") or []
    stops = layer.get("stops") or []
    runs = 0
    total_run_m = 0.0
    by_kind: dict[str, int] = defaultdict(int)
    for rt in routes:
        by_kind[str(rt.get("kind") or "bus")] += 1
        for run in rt.get("runs") or []:
            runs += 1
            total_run_m += sum(edges[eid]["length"] for eid in run.get("edges") or () if eid in edges)
    mean_spacing_m = round(total_run_m / len(stops), 1) if stops and total_run_m > 0 else None
    return {
        "routes": len(routes),
        "runs": runs,
        "stops": len(stops),
        "run_km": round(total_run_m / 1000.0, 2),
        "by_kind": dict(sorted(by_kind.items())),
        "mean_stop_spacing_m": mean_spacing_m,
    }


def audit_all_presets_summary(maps_dir: Path) -> dict:
    """Cross-preset summary across every bundled preset on disk (size, counts, layers, SCC reachability)."""
    rows = []
    for preset_id, bbox in PRESET_BBOXES.items():
        fp = verify_pack_determinism_hash(maps_dir, bbox)
        pack_file = pack_path(maps_dir, bbox)
        if not pack_file.is_file():
            rows.append({"preset": preset_id, "prepared": False, "area_km2": bbox_area_km2(bbox)})
            continue
        pack = decode_json(pack_file.read_bytes())
        conn = connectivity_report(pack)
        rows.append(
            {
                "preset": preset_id,
                "prepared": True,
                "area_km2": bbox_area_km2(bbox),
                "edges": len(pack.get("edges") or []),
                "lanes": len(pack.get("lanes") or []),
                "buildings": len(pack.get("buildings") or []),
                "layers": fp["file_count"] - 1,
                "pack_bytes": fp["files"][pack_file.name]["bytes"],
                "total_bytes": fp["total_bytes"],
                "scc_edge_share": conn["largest_scc_edge_share"],
            }
        )
    return {
        "total_presets": len(rows),
        "prepared_presets": sum(1 for r in rows if r["prepared"]),
        "total_disk_bytes": sum(r.get("total_bytes", 0) for r in rows),
        "presets": rows,
    }
