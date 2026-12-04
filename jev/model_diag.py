"""Offline diagnostics, cost projection, error classification and trace tools for model backends.

Nothing here sends a network request or reveals an API key.
"""

from __future__ import annotations

import json
import math
import re
from typing import Any, Iterable, Optional

from . import decide, key_setup
from .client import PRICE_PER_INPUT_TOKEN_USD, SpendGuard, ranked
from .config import Settings
from .decision import load_configs as load_decision_configs
from .endpoints import MAX_REQUEST_BYTES, Endpoint, EndpointRegistry, is_local_host, scrub
from .llm import load_configs as load_llm_configs

CHARS_PER_TOKEN = 4
LLM_SYSTEM_TOKEN_CEILING = 6000
_SECRET_PATTERNS = (
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE), r"\1***"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{12,}\b"), "***"),
    (re.compile(r'("x-api-key"\s*:\s*")[^"]+(")', re.IGNORECASE), r"\1***\2"),
)


def diagnose_endpoint(endpoint: Endpoint) -> dict:
    """Offline health summary and status grade for a single LLM or decision endpoint."""
    stats = endpoint.stats()
    latency = endpoint.latency_summary()
    total_attempts = stats["calls"] + stats["errors"]
    error_rate = round(stats["errors"] / total_attempts, 4) if total_attempts else 0.0
    dominant_status = None
    if stats["errors_by_status"]:
        dominant_status = max(stats["errors_by_status"].items(), key=lambda kv: (kv[1], kv[0]))[0]
    cap = getattr(endpoint.config, "max_parallel", None)
    saturated = cap is not None and stats["in_flight"] >= cap
    if endpoint.key_state == "missing":
        grade = "no_key"
    elif stats["cooldown_s"] > 0:
        grade = "cooldown"
    elif saturated:
        grade = "saturated"
    elif error_rate >= 0.25 and total_attempts >= 2:
        grade = "degraded"
    else:
        grade = "ready"
    return {
        "name": endpoint.config.name,
        "id": endpoint.prefix + endpoint.config.name,
        "kind": endpoint.kind,
        "grade": grade,
        "key": endpoint.key_state,
        "priced": bool(endpoint.config.priced),
        "calls": stats["calls"],
        "errors": stats["errors"],
        "error_rate": error_rate,
        "dominant_error_status": dominant_status,
        "cooldown_s": stats["cooldown_s"],
        "in_flight": stats["in_flight"],
        "saturated": saturated,
        "spent_usd": stats["spent_usd"],
        "latency_ms": latency,
    }


def diagnose_registry(registry: EndpointRegistry) -> dict:
    """Registry-wide health rollup across all configured LLM or decision endpoints."""
    reports = [diagnose_endpoint(ep) for ep in registry.endpoints.values()]
    by_grade: dict[str, int] = {}
    for report in reports:
        by_grade[report["grade"]] = by_grade.get(report["grade"], 0) + 1
    return {
        "kind": registry.kind,
        "total": len(reports),
        "usable": sum(1 for r in reports if r["key"] != "missing"),
        "unpriced": sum(1 for r in reports if not r["priced"]),
        "in_cooldown": sum(1 for r in reports if r["cooldown_s"] > 0),
        "degraded": by_grade.get("degraded", 0),
        "by_grade": dict(sorted(by_grade.items())),
        "total_calls": sum(r["calls"] for r in reports),
        "total_errors": sum(r["errors"] for r in reports),
        "total_spent_usd": round(sum(r["spent_usd"] for r in reports), 6),
        "problems": list(registry.problems),
        "endpoints": reports,
    }


def audit_endpoint_configs(settings: Settings) -> dict:
    """Cross-pillar offline audit of LLM and decision endpoint configs with structured severity findings."""
    llm_cfgs, llm_problems = load_llm_configs(settings)
    dec_cfgs, dec_problems = load_decision_configs(settings)
    findings: list[dict] = []
    for msg in llm_problems:
        findings.append({"pillar": "llm", "severity": "error", "message": msg})
    for msg in dec_problems:
        findings.append({"pillar": "decision", "severity": "error", "message": msg})
    llm_names = {c.name for c in llm_cfgs}
    dec_names = {c.name for c in dec_cfgs}
    for shared in sorted(llm_names & dec_names):
        findings.append(
            {
                "pillar": "both",
                "severity": "warning",
                "message": f"endpoint name {shared!r} is configured in both LLM and decision registries",
            }
        )
    for pillar, cfgs, min_timeout in (("llm", llm_cfgs, 5.0), ("decision", dec_cfgs, 1.5)):
        for cfg in cfgs:
            if cfg.api_key_env and not settings.get(cfg.api_key_env):
                findings.append(
                    {
                        "pillar": pillar,
                        "severity": "warning",
                        "endpoint": cfg.name,
                        "message": f"missing API key variable {cfg.api_key_env}",
                    }
                )
            if not is_local_host(cfg.base_url) and not cfg.priced:
                findings.append(
                    {
                        "pillar": pillar,
                        "severity": "warning",
                        "endpoint": cfg.name,
                        "message": "hosted endpoint has no list price configured (spend guard relies on provider usage.cost)",
                    }
                )
            if cfg.timeout_s < min_timeout:
                findings.append(
                    {
                        "pillar": pillar,
                        "severity": "warning",
                        "endpoint": cfg.name,
                        "message": f"timeout_s ({cfg.timeout_s:g} s) is tighter than recommended ({min_timeout:g} s)",
                    }
                )
    errors = sum(1 for f in findings if f["severity"] == "error")
    warnings = sum(1 for f in findings if f["severity"] == "warning")
    return {
        "ok": errors == 0,
        "llm_count": len(llm_cfgs),
        "decision_count": len(dec_cfgs),
        "errors": errors,
        "warnings": warnings,
        "findings": findings,
    }


def estimate_drive_cost(
    config: Any,
    decisions: int,
    *,
    avg_input_tokens: int = 2200,
    avg_output_tokens: int = 180,
    cached_share: float = 0.0,
    budget_usd: Optional[float] = None,
) -> dict:
    """Project per-decision and run cost in USD for a configured endpoint, plus budget headroom."""
    if decisions < 0 or avg_input_tokens < 0 or avg_output_tokens < 0 or not 0.0 <= cached_share <= 1.0:
        raise ValueError("counts must be non-negative and cached_share must be between 0 and 1")
    price_in = getattr(config, "price_in", None)
    price_out = getattr(config, "price_out", None)
    price_cached = getattr(config, "price_cached", None)
    priced = bool(getattr(config, "priced", False)) or price_cached is not None
    if not priced:
        return {
            "priced": False,
            "per_decision_usd": None,
            "total_usd": None,
            "decisions": decisions,
            "fits_budget": None,
            "max_decisions_in_budget": None,
        }
    cached_in = avg_input_tokens * cached_share if price_cached is not None else 0.0
    uncached_in = avg_input_tokens - cached_in
    per_decision = (
        uncached_in * (price_in or 0.0) + cached_in * (price_cached or 0.0) + avg_output_tokens * (price_out or 0.0)
    ) / 1_000_000
    total = per_decision * decisions
    fits = None
    max_decisions = None
    if budget_usd is not None and budget_usd > 0:
        fits = total <= budget_usd
        max_decisions = int(budget_usd // per_decision) if per_decision > 0 else None
    return {
        "priced": True,
        "per_decision_usd": round(per_decision, 6),
        "total_usd": round(total, 5),
        "decisions": decisions,
        "fits_budget": fits,
        "max_decisions_in_budget": max_decisions,
    }


def compare_model_costs(
    endpoints: Iterable[Endpoint],
    *,
    decisions: int = 120,
    llm_input_tokens: int = 2200,
    llm_output_tokens: int = 180,
    decision_input_tokens: int = 2400,
    include_jev: bool = True,
) -> dict:
    """Rank priced endpoints (and optionally built-in Jev) by projected USD cost for a run."""
    ranked_priced: list[dict] = []
    unpriced: list[str] = []
    if include_jev:
        per = decision_input_tokens * PRICE_PER_INPUT_TOKEN_USD
        ranked_priced.append(
            {
                "id": "jev",
                "label": "Jev (built-in)",
                "per_decision_usd": round(per, 6),
                "total_usd": round(per * decisions, 5),
            }
        )
    for ep in endpoints:
        is_decision = ep.prefix == "decision:"
        est = estimate_drive_cost(
            ep.config,
            decisions,
            avg_input_tokens=decision_input_tokens if is_decision else llm_input_tokens,
            avg_output_tokens=0 if is_decision else llm_output_tokens,
        )
        if not est["priced"]:
            unpriced.append(ep.prefix + ep.config.name)
            continue
        ranked_priced.append(
            {
                "id": ep.prefix + ep.config.name,
                "label": ep.config.label,
                "per_decision_usd": est["per_decision_usd"],
                "total_usd": est["total_usd"],
            }
        )
    ranked_priced.sort(key=lambda item: (item["total_usd"], item["id"]))
    return {"decisions": decisions, "ranked": ranked_priced, "unpriced": sorted(unpriced)}


def simulate_spend_guard(
    guard: SpendGuard,
    calls_per_min: float,
    cost_per_call: float,
    duration_min: float,
) -> dict:
    """Offline capacity check against a SpendGuard's budget_usd and rpm limits."""
    if calls_per_min < 0 or cost_per_call < 0 or duration_min < 0:
        raise ValueError("simulation inputs must be non-negative")
    snap = guard.snapshot()
    total_calls = int(math.floor(calls_per_min * duration_min))
    projected_cost = round(total_calls * cost_per_call, 6)
    rpm = snap["rpm"]
    remaining = snap["remaining_usd"]
    rpm_exceeded = rpm > 0 and calls_per_min > rpm
    budget_exceeded = remaining is not None and projected_cost > remaining
    budget_call = (
        int(math.floor(remaining / cost_per_call)) + 1
        if budget_exceeded and cost_per_call > 0 and remaining is not None
        else None
    )
    first_limit = None
    if rpm_exceeded and budget_exceeded:
        rpm_minute = 1.0
        budget_minute = (budget_call / calls_per_min) if (budget_call and calls_per_min > 0) else float("inf")
        first_limit = "rpm" if rpm_minute <= budget_minute else "budget"
    elif rpm_exceeded:
        first_limit = "rpm"
    elif budget_exceeded:
        first_limit = "budget"
    return {
        "ok": not (rpm_exceeded or budget_exceeded),
        "first_limit": first_limit,
        "planned_calls": total_calls,
        "projected_cost_usd": projected_cost,
        "rpm_cap": rpm,
        "rpm_exceeded": rpm_exceeded,
        "remaining_budget_usd": remaining,
        "budget_exceeded": budget_exceeded,
        "budget_exhausted_at_call": budget_call,
    }


def classify_provider_error(status: Optional[int], message: str = "", body: Any = None) -> dict:
    """Classify a provider HTTP or transport error into a category, retryable flag and next step."""
    low = (message or "").lower()
    if status in (401, 403):
        return {
            "category": "auth",
            "retryable": False,
            "action": "Check the API key in Connect a model (API keys tab) or .env.",
        }
    if status == 402:
        return {
            "category": "quota",
            "retryable": False,
            "action": "Add provider credits or raise JEV_FSD_BUDGET_USD.",
        }
    if status == 429:
        return {
            "category": "rate_limit",
            "retryable": True,
            "action": "Wait for the rate-limit window or lower concurrent drives / JEV_FSD_RPM.",
        }
    if status == 529:
        return {
            "category": "overloaded",
            "retryable": True,
            "action": "Provider is temporarily overloaded; retry with backoff.",
        }
    if status in (408, 504) or "timed out" in low or "within" in low or "deadline" in low:
        return {
            "category": "timeout",
            "retryable": True,
            "action": "Increase timeout_s for this endpoint or choose a faster model.",
        }
    if status in (400, 422):
        return {
            "category": "validation",
            "retryable": False,
            "action": "Check model id, extra_body, and request size against provider docs.",
        }
    if status is not None and 300 <= status < 400:
        return {
            "category": "redirect",
            "retryable": False,
            "action": "Update base_url to the final destination URL (redirects are blocked to protect keys).",
        }
    if status == 502 and ("json" in low or "answer" in low or "option" in low or "candidate" in low):
        return {
            "category": "malformed_reply",
            "retryable": True,
            "action": "Model reply was not valid structured JSON; try response_format: json_object.",
        }
    if status is not None and status >= 500:
        return {
            "category": "server_error",
            "retryable": True,
            "action": "Transient upstream server error; retry shortly.",
        }
    if "could not reach" in low or "connection" in low or "refused" in low or status is None:
        return {
            "category": "network",
            "retryable": True,
            "action": "Verify the endpoint URL is reachable and any local server is running.",
        }
    return {
        "category": "unknown",
        "retryable": False,
        "action": "Inspect the full error trace in the Inspect JSON drawer.",
    }


def retry_schedule(
    max_attempts: int,
    *,
    base_delay_s: float = 0.4,
    max_delay_s: float = 30.0,
    jitter_s: float = 0.2,
    retry_after_s: Optional[float] = None,
) -> dict:
    """Deterministic retry backoff plan showing each attempt's wait bounds and cumulative budget."""
    if max_attempts < 1:
        raise ValueError("max_attempts must be at least 1")
    steps = []
    min_total = 0.0
    max_total = 0.0
    for attempt in range(1, max_attempts):
        if retry_after_s is not None and attempt == 1:
            low = high = min(max(0.0, retry_after_s), max_delay_s)
        else:
            raw = base_delay_s * (2 ** (attempt - 1))
            low = min(raw, max_delay_s)
            high = min(raw + jitter_s, max_delay_s)
        min_total += low
        max_total += high
        steps.append({"after_attempt": attempt, "min_s": round(low, 3), "max_s": round(high, 3)})
    return {
        "max_attempts": max_attempts,
        "retries": max_attempts - 1,
        "steps": steps,
        "min_total_wait_s": round(min_total, 3),
        "max_total_wait_s": round(max_total, 3),
    }


def validate_llm_messages_budget(
    messages: list,
    *,
    max_request_bytes: int = MAX_REQUEST_BYTES,
    system_token_ceiling: int = LLM_SYSTEM_TOKEN_CEILING,
) -> dict:
    """Measure serialized bytes and approximate token counts for LLM decision messages against budget ceilings."""
    if not isinstance(messages, list):
        return {"ok": False, "error": "messages must be a list", "warnings": []}
    encoded = json.dumps(messages, ensure_ascii=False, allow_nan=False).encode("utf-8")
    byte_len = len(encoded)
    by_role: dict[str, int] = {}
    for msg in messages:
        if isinstance(msg, dict) and isinstance(msg.get("role"), str) and isinstance(msg.get("content"), str):
            role = msg["role"]
            by_role[role] = by_role.get(role, 0) + len(msg["content"])
    system_chars = by_role.get("system", 0) + by_role.get("developer", 0)
    system_tokens = -(-system_chars // CHARS_PER_TOKEN)
    total_chars = sum(by_role.values())
    total_tokens = -(-total_chars // CHARS_PER_TOKEN)
    warnings = []
    if byte_len > max_request_bytes:
        warnings.append(f"messages payload is {byte_len} bytes, over max_request_bytes ({max_request_bytes})")
    elif byte_len > int(0.8 * max_request_bytes):
        warnings.append(f"messages payload is at {100 * byte_len // max_request_bytes}% of max_request_bytes")
    if system_tokens > system_token_ceiling:
        warnings.append(f"system prompt is about {system_tokens} tokens, over the {system_token_ceiling}-token ceiling")
    return {
        "ok": byte_len <= max_request_bytes and system_tokens <= system_token_ceiling,
        "bytes": byte_len,
        "max_request_bytes": max_request_bytes,
        "chars_by_role": by_role,
        "approx_system_tokens": system_tokens,
        "approx_total_tokens": total_tokens,
        "warnings": warnings,
    }


def probe_decision_request(body: dict) -> dict:
    """Offline dry-run validation and token/cost budget measurement for a /api/decide request."""
    try:
        req = decide.validate_request(body)
    except decide.InvalidRequest as err:
        return {"valid": False, "error": str(err), "notes": []}
    state_bytes = len(json.dumps(req["state"], allow_nan=False).encode("utf-8"))
    questions_bytes = len(json.dumps(req["questions"], allow_nan=False).encode("utf-8"))
    instruction_chars = {qid: len(q["instructions"]) for qid, q in sorted(req["questions"].items())}
    combined = json.dumps({"state": req["state"], "questions": req["questions"]}, ensure_ascii=False)
    approx_tokens = -(-len(combined) // CHARS_PER_TOKEN)
    notes = decide.snapshot_notes(req["questions"], body.get("expect") or {}, req["state"])
    return {
        "valid": True,
        "error": None,
        "notes": notes,
        "state_bytes": state_bytes,
        "state_budget_pct": round((state_bytes / decide.MAX_STATE_BYTES) * 100.0, 1),
        "questions_bytes": questions_bytes,
        "instruction_chars": instruction_chars,
        "approx_input_tokens": approx_tokens,
        "approx_jev_cost_usd": round(approx_tokens * PRICE_PER_INPUT_TOKEN_USD, 6),
    }


def audit_key_coverage(settings: Settings, llm_registry: EndpointRegistry, decision_registry: EndpointRegistry) -> dict:
    """Map provider and custom keys to the endpoints using them; report unused saved keys and blocked models."""
    by_env: dict[str, list[str]] = {}
    blocked: list[dict] = []
    for reg in (llm_registry, decision_registry):
        for ep in reg.endpoints.values():
            env_name = ep.config.api_key_env
            if not env_name:
                continue
            by_env.setdefault(env_name, []).append(ep.prefix + ep.config.name)
            if ep.key_state == "missing":
                blocked.append({"id": ep.prefix + ep.config.name, "key_env": env_name})
    providers = key_setup.public(settings)
    unused_provider_keys = []
    for entry in providers:
        env_name = entry["key_env"]
        used = by_env.get(env_name, [])
        if env_name == "TYPESAFE_API_KEY" and settings.api_key:
            used = ["jev", *used]
        if entry["key_set"] and not used:
            unused_provider_keys.append({"provider": entry["id"], "key_env": env_name})
    return {
        "keys_used": {k: sorted(v) for k, v in sorted(by_env.items())},
        "blocked_endpoints": sorted(blocked, key=lambda item: item["id"]),
        "unused_provider_keys": unused_provider_keys,
    }


def redact_trace(trace: Any, secrets: Iterable[str] = ()) -> Any:
    """Deep-copy a trace with explicit secrets and common Bearer/sk- token patterns scrubbed."""
    cleaned = trace
    for secret in secrets:
        if secret:
            cleaned = scrub(cleaned, secret)
    return _scrub_patterns(cleaned)


def _scrub_patterns(value: Any) -> Any:
    if isinstance(value, str):
        text = value
        for pattern, repl in _SECRET_PATTERNS:
            text = pattern.sub(repl, text)
        return text
    if isinstance(value, dict):
        return {_scrub_patterns(k): _scrub_patterns(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_scrub_patterns(item) for item in value]
    return value


def summarize_trace(trace: dict) -> dict:
    """Concise summary of a captured Jev, decision or LLM call trace."""
    if not isinstance(trace, dict):
        return {"valid": False, "error": "trace must be an object"}
    meta = trace.get("meta") if isinstance(trace.get("meta"), dict) else {}
    req = trace.get("request") if isinstance(trace.get("request"), dict) else {}
    resp = trace.get("response") if isinstance(trace.get("response"), dict) else {}
    choices: dict[str, Any] = {}
    answers = resp.get("answers")
    if isinstance(answers, dict):
        for qid, ans in sorted(answers.items()):
            if isinstance(ans, dict) and isinstance(ans.get("choice"), str):
                top = ranked(ans, 2)
                choices[qid] = {"choice": ans["choice"], "top": top}
    elif isinstance(trace.get("answer"), dict):
        for field, val in sorted(trace["answer"].items()):
            choices[field] = val
    return {
        "valid": True,
        "model": meta.get("model") or req.get("model"),
        "backend": meta.get("backend"),
        "latency_ms": meta.get("latency_ms"),
        "input_tokens": meta.get("input_tokens", 0),
        "output_tokens": meta.get("output_tokens", 0),
        "cost_usd": meta.get("cost_usd", 0.0),
        "questions": sorted(req["questions"]) if isinstance(req.get("questions"), dict) else [],
        "choices": choices,
        "has_error": bool(resp.get("error") or resp.get("detail")),
    }
