"""Offline server diagnostics and CLI inspection helpers for server.py.

Nothing here binds a socket, reads a secret value, or makes a live network call.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable, Mapping

from . import envfile, security, serving
from .config import PRESET_BBOXES, Settings
from .osm.pack import pack_path

PRELOAD_STATUS = {
    "queued": "loads in the background after startup",
    "skipped_startup": "is the startup map, so it is loaded already",
    "duplicate": "is named twice; loaded once",
    "invalid": "is not a map preset or W,S,E,N; skipped",
    "capped": "is over the limit; skipped",
}


def route_table(routes: Mapping, pages: Mapping[str, str], revalidated: Iterable[str]) -> list[dict]:
    """Complete catalog of HTTP routes and HTML pages with methods, caching and auth rules."""
    reval_set = set(revalidated)
    by_path: dict[str, dict] = {}
    for (method, path), handler in routes.items():
        entry = by_path.setdefault(
            path,
            {
                "path": path,
                "kind": "api",
                "methods": [],
                "about": "",
                "requires_token": False,
                "cache": "private, no-cache" if path in reval_set else "no-store",
            },
        )
        entry["methods"].append(method)
        if method == "GET":
            entry["methods"].append("HEAD")
        if method not in security.SAFE_METHODS:
            entry["requires_token"] = True
        entry["about"] = entry["about"] or serving.describe(handler)
    for path, filename in pages.items():
        by_path[path] = {
            "path": path,
            "kind": "page",
            "methods": ["GET", "HEAD"],
            "about": f"HTML page ({filename}) with injected session token and CSP nonce",
            "requires_token": False,
            "cache": "no-store",
        }
    return [by_path[p] for p in sorted(by_path)]


def render_route_table(entries: list[dict]) -> str:
    lines = []
    for entry in entries:
        methods = ",".join(entry["methods"])
        token = "token" if entry["requires_token"] else "read"
        lines.append("%-24s %-11s %-5s  %s" % (entry["path"], methods, token, entry["about"]))
    return "\n".join(lines)


def config_report(settings: Settings, llm_public: dict, decision_public: dict, jev_info: dict) -> dict:
    """Offline configuration, .env audit and endpoint summary with zero secrets."""
    return {
        "settings": settings.describe(),
        "non_default": settings.diff_from_defaults(),
        "problems": settings.problems(),
        "preload": settings.preload_report(),
        "env_audit": envfile.audit_env_file(settings.env_file.parent, settings.env_file.name),
        "endpoints": {
            "jev": jev_info,
            "llm": llm_public,
            "decision": decision_public,
        },
    }


def render_config_report(report: dict) -> str:
    lines = ["Effective settings:"]
    for name, info in sorted(report["settings"].items()):
        lines.append("  %-28s %-8s %s" % (name, f"[{info['source']}]", json.dumps(info["value"])))
    for entry in report["preload"]:
        close = f" (did you mean {entry['suggestion']}?)" if entry.get("suggestion") else ""
        lines.append(f"  preload {entry['raw']}: {PRELOAD_STATUS[entry['status']]}{close}")
    for problem in report["problems"] + report["env_audit"]["problems"]:
        lines.append(f"  problem: {problem}")
    return "\n".join(lines)


def audit_all_presets(maps_dir: Path) -> list[dict]:
    """Audit every bundled preset's prepared files on disk without writing or hitting the network."""
    from .osm.audit import audit_map

    results = []
    for preset_id, bbox in PRESET_BBOXES.items():
        if not pack_path(maps_dir, bbox).is_file():
            results.append({"preset": preset_id, "ok": False, "prepared": False, "problems": ["pack file missing"]})
            continue
        audit = audit_map(preset_id, bbox, maps_dir)
        problems = []
        for item in audit.artifacts:
            if item.status in ("invalid", "missing"):
                first = item.issues[0] if item.issues else None
                detail = f" ({first.path} {first.message})" if first else ""
                problems.append(f"{item.file} is {item.status}{detail}")
        results.append({"preset": preset_id, "ok": not problems, "prepared": True, "problems": problems})
    return results


def endpoint_health(endpoint) -> dict:
    """One model endpoint's state in a word, with its error share and the latency of its recent answers."""
    stats = endpoint.stats()
    attempts = stats["calls"] + stats["errors"]
    error_rate = round(stats["errors"] / attempts, 4) if attempts else 0.0
    cap = getattr(endpoint.config, "max_parallel", None)
    if endpoint.key_state == "missing":
        state = "no key"
    elif stats["cooldown_s"] > 0:
        state = "cooling down"
    elif cap is not None and stats["in_flight"] >= cap:
        state = "busy"
    elif error_rate >= 0.25 and attempts >= 4:
        state = "failing"
    else:
        state = "ready"
    by_status = stats["errors_by_status"]
    return {
        "id": endpoint.prefix + endpoint.config.name,
        "state": state,
        "error_rate": error_rate,
        "commonest_error": max(by_status, key=by_status.get) if by_status else None,
        "latency_ms": endpoint.latency_summary(),
    }
