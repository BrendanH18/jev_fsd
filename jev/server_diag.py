"""Offline server diagnostics and CLI inspection helpers for server.py.

Nothing here binds a socket, reads a secret value, or makes a live network call.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Iterable, Mapping
from urllib.parse import parse_qs, unquote, urlsplit

from . import envfile, security, serving
from .config import PRESET_BBOXES, Settings
from .osm.pack import pack_path

MAX_QUERY_FIELDS = 64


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
    env_audit = report["env_audit"]
    lines.append(
        "  .env: exists=%s private=%s vars=%d problems=%d"
        % (env_audit["exists"], env_audit["private"], env_audit["var_count"], len(env_audit["problems"]))
    )
    for problem in report["problems"] + env_audit["problems"]:
        lines.append("  problem: %s" % problem)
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


def diagnose_url(
    raw_target: str,
    routes: Mapping,
    pages: Mapping[str, str],
    static_root: Path,
) -> dict:
    """Offline URL validation and route resolution matching server.Handler._target and _dispatch."""
    if not isinstance(raw_target, str) or not raw_target.startswith("/") or raw_target.startswith("//"):
        return {"valid": False, "status": 400, "error": "Expected a local request path"}
    if "#" in raw_target or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw_target):
        return {"valid": False, "status": 400, "error": "Invalid request URL"}
    parsed = urlsplit(raw_target)
    if re.search(r"%(?![a-fA-F0-9]{2})", parsed.path + "?" + parsed.query):
        return {"valid": False, "status": 400, "error": "Invalid URL encoding"}
    if re.search(r"%2f|%5c", parsed.path, re.IGNORECASE):
        return {"valid": False, "status": 400, "error": "Invalid encoded path separator"}
    try:
        path = unquote(parsed.path, errors="strict")
        query = parse_qs(parsed.query, errors="strict", max_num_fields=MAX_QUERY_FIELDS)
    except ValueError:
        return {"valid": False, "status": 400, "error": "Invalid request URL"}
    if not path.isprintable() or "\\" in path or path.startswith("//"):
        return {"valid": False, "status": 400, "error": "Invalid request path"}
    norm = path.rstrip("/") or "/"
    methods = [verb for verb, target in routes if target == norm]
    if methods:
        if "GET" in methods:
            methods.append("HEAD")
        methods.append("OPTIONS")
        return {
            "valid": True,
            "kind": "api",
            "path": norm,
            "query_keys": sorted(query),
            "methods": methods,
            "status": 200,
        }
    if norm in pages:
        return {
            "valid": True,
            "kind": "page",
            "path": norm,
            "page": pages[norm],
            "query_keys": sorted(query),
            "methods": ["GET", "HEAD", "OPTIONS"],
            "status": 200,
        }
    if norm.startswith("/api/"):
        known = {target for _, target in routes}
        hint = serving.closest_endpoint(norm, known)
        out = {"valid": True, "kind": "unknown_api", "path": norm, "status": 404}
        if hint:
            out["hint"] = f"Did you mean {hint}?"
        return out
    root = static_root.resolve()
    candidate = (root / norm.lstrip("/")).resolve()
    try:
        inside = candidate.is_relative_to(root)
    except AttributeError:
        inside = str(candidate).startswith(str(root) + "/")
    if inside and candidate.is_file():
        return {
            "valid": True,
            "kind": "static",
            "path": norm,
            "file": str(candidate.relative_to(root)),
            "bytes": candidate.stat().st_size,
            "status": 200,
        }
    return {"valid": True, "kind": "not_found", "path": norm, "status": 404}
