"""Request checks that keep the local server private to the browser on this machine.

Threat model: the server holds a paid API key and runs on 127.0.0.1. The attacks that reach a
loopback server are web pages you happen to visit (CSRF) and DNS rebinding (a hostile site whose
DNS record points at 127.0.0.1). Defences, in the order they run:

1. Host allow-list. Only loopback names on our port are served, which defeats DNS rebinding.
2. Fetch Metadata. Browsers send `Sec-Fetch-Site`; anything but `same-origin` / `none` is refused.
3. Origin check. When an `Origin` header is present it must be one of ours.
4. Session token. Every state-changing request must carry `X-Jev-Token`, a random value that only
   pages served by this process contain. It is a custom header, so browsers preflight it, and a
   cross-origin page can neither read the token nor pass the preflight.
5. JSON only. Request bodies must be `application/json`, which rules out plain HTML form posts.

This mirrors Go 1.25's `http.CrossOriginProtection` plus the token as belt-and-braces.
"""

from __future__ import annotations

import secrets
from typing import Mapping

LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "[::1]")
SAFE_METHODS = ("GET", "HEAD", "OPTIONS")
TOKEN_HEADER = "X-Jev-Token"


def new_token() -> str:
    return secrets.token_urlsafe(32)


def split_host(host_header: str) -> tuple[str, int | None]:
    """'localhost:8321' -> ('localhost', 8321); '[::1]:8321' -> ('[::1]', 8321); no port -> None; invalid -> -1."""
    host = host_header.strip(" \t")
    if not host.isascii() or not host.isprintable():
        return "", -1
    host = host.lower()
    if host.startswith("["):
        end = host.find("]")
        if end == -1:
            return "", -1
        name, rest = host[: end + 1], host[end + 1 :]
    elif host.count(":") == 1:
        name, rest = host.split(":", 1)
        rest = ":" + rest
    elif ":" in host:
        return "", -1
    else:
        name, rest = host, ""
    if not rest:
        return name, None
    digits = rest[1:].lstrip("0")
    if rest.startswith(":") and len(digits) <= 5 and digits.isascii() and digits.isdigit():
        parsed = int(digits)
        if 1 <= parsed <= 65535:
            return name, parsed
    return name, -1


def host_allowed(host_header: str | None, port: int) -> bool:
    if not host_header:
        return False
    name, host_port = split_host(host_header)
    if host_port is not None and not (1 <= host_port <= 65535):
        return False
    return name in LOOPBACK_HOSTS and (host_port is None or host_port == port)


def allowed_origins(port: int) -> tuple[str, ...]:
    origins = tuple("http://%s:%d" % (name, port) for name in LOOPBACK_HOSTS)
    if port == 80:
        return (*origins, *(f"http://{name}" for name in LOOPBACK_HOSTS))
    return origins


def _ambiguous(headers: Mapping[str, str], name: str) -> bool:
    get_all = getattr(headers, "get_all", None)
    return get_all is not None and len(get_all(name, [])) > 1


def check_request(
    method: str,
    headers: Mapping[str, str],
    token: str,
    port: int,
    has_body: bool = False,
    *,
    private_read: bool = False,
) -> str | None:
    """Return None when the request may proceed, otherwise a short reason for the 403."""
    if _ambiguous(headers, "Host") or not host_allowed(headers.get("Host"), port):
        return "host"
    safe = method in SAFE_METHODS
    if safe and not private_read:
        return None
    site = headers.get("Sec-Fetch-Site")
    if _ambiguous(headers, "Sec-Fetch-Site") or (
        site is not None and site.strip(" \t").lower() not in ("same-origin", "none")
    ):
        return "sec-fetch-site"
    origin = headers.get("Origin")
    if _ambiguous(headers, "Origin"):
        return "origin"
    if origin is not None:
        origin = origin.strip(" \t").lower()
        name, _ = split_host(headers["Host"])
        if origin != f"http://{name}:{port}" and not (port == 80 and origin == f"http://{name}"):
            return "origin"
    if safe:
        return None
    supplied = headers.get(TOKEN_HEADER) or ""
    if (
        _ambiguous(headers, TOKEN_HEADER)
        or not supplied
        or not supplied.isascii()
        or not secrets.compare_digest(supplied, token)
    ):
        return "token"
    media_type = (headers.get("Content-Type") or "").partition(";")[0].strip().lower()
    if has_body and (_ambiguous(headers, "Content-Type") or media_type != "application/json"):
        return "content-type"
    return None


REASONS = {
    "host": "Refused: this server only answers requests addressed to localhost (DNS-rebinding guard).",
    "sec-fetch-site": "Refused: cross-site request (Sec-Fetch-Site).",
    "origin": "Refused: request came from another origin.",
    "token": "Refused: missing or stale session token. Reload the page.",
    "content-type": "Refused: POST bodies must be application/json.",
}

SENSITIVE_HEADERS = frozenset({"x-jev-token", "authorization", "x-api-key", "cookie", "proxy-authorization"})
MIN_TOKEN_CHARS = 32


def is_loopback_origin(origin: str | None, port: int) -> bool:
    """Whether an Origin header matches one of this loopback server's allowed origins."""
    if not isinstance(origin, str) or not origin.strip(" \t"):
        return False
    return origin.strip(" \t").lower() in allowed_origins(port)


def redact_headers(headers: Mapping[str, str]) -> dict[str, str]:
    """Copy headers with session tokens, API keys and cookies replaced so logs never leak secrets."""
    out: dict[str, str] = {}
    for key, value in headers.items():
        if key.lower() in SENSITIVE_HEADERS:
            out[key] = "[redacted]"
        else:
            out[key] = value
    return out


def validate_csrf_token_strength(token: str) -> list[str]:
    """Check that a session token is printable ASCII, at least 32 chars, and not trivially repetitive."""
    problems: list[str] = []
    if not isinstance(token, str) or not token:
        return ["Session token is empty."]
    if not token.isascii() or not token.isprintable() or any(ch.isspace() for ch in token):
        problems.append("Session token must contain visible ASCII characters without whitespace.")
    if len(token) < MIN_TOKEN_CHARS:
        problems.append("Session token is shorter than %d characters (%d)." % (MIN_TOKEN_CHARS, len(token)))
    if len(set(token)) < 8:
        problems.append("Session token has too few distinct characters (%d)." % len(set(token)))
    return problems


def audit_headers(
    method: str,
    headers: Mapping[str, str],
    token: str,
    port: int,
    has_body: bool = False,
    *,
    private_read: bool = False,
) -> dict:
    """Evaluate all five request guards without short-circuiting so callers can see every failure."""
    safe = method in SAFE_METHODS
    host_header = headers.get("Host")
    host_ok = not _ambiguous(headers, "Host") and host_allowed(host_header, port)
    site = headers.get("Sec-Fetch-Site")
    site_checked = not safe or private_read
    site_ok = True
    if site_checked:
        site_ok = not _ambiguous(headers, "Sec-Fetch-Site") and (
            site is None or site.strip(" \t").lower() in ("same-origin", "none")
        )
    origin = headers.get("Origin")
    origin_ok = True
    if site_checked:
        if _ambiguous(headers, "Origin"):
            origin_ok = False
        elif origin is not None:
            norm = origin.strip(" \t").lower()
            if host_ok and host_header:
                name, _ = split_host(host_header)
                origin_ok = norm == f"http://{name}:{port}" or (port == 80 and norm == f"http://{name}")
            else:
                origin_ok = norm in allowed_origins(port)
    token_checked = not safe
    supplied = headers.get(TOKEN_HEADER) or ""
    token_ok = True
    if token_checked:
        token_ok = (
            not _ambiguous(headers, TOKEN_HEADER)
            and bool(supplied)
            and supplied.isascii()
            and secrets.compare_digest(supplied, token)
        )
    ctype_checked = not safe and has_body
    media_type = (headers.get("Content-Type") or "").partition(";")[0].strip().lower()
    ctype_ok = True
    if ctype_checked:
        ctype_ok = not _ambiguous(headers, "Content-Type") and media_type == "application/json"
    checks = {
        "host": {"checked": True, "ok": host_ok},
        "sec-fetch-site": {"checked": site_checked, "ok": site_ok},
        "origin": {"checked": site_checked, "ok": origin_ok},
        "token": {"checked": token_checked, "ok": token_ok},
        "content-type": {"checked": ctype_checked, "ok": ctype_ok},
    }
    first = check_request(method, headers, token, port, has_body=has_body, private_read=private_read)
    failed = [name for name, item in checks.items() if not item["ok"]]
    return {
        "allowed": first is None,
        "first_reason": first,
        "failed": failed,
        "checks": checks,
    }


def security_posture(port: int, csp: str, permissions_policy: str) -> dict:
    """Audit server response security headers and loopback configuration for missing protections."""
    findings: list[str] = []
    directives: dict[str, str] = {}
    for part in csp.split(";"):
        piece = part.strip()
        if not piece:
            continue
        name, _, value = piece.partition(" ")
        directives[name.lower()] = value.strip()
    for required, expected in (
        ("default-src", "'self'"),
        ("base-uri", "'none'"),
        ("form-action", "'none'"),
        ("frame-ancestors", "'none'"),
    ):
        if directives.get(required) != expected:
            findings.append(f"CSP {required} should be {expected}")
    if "unsafe-eval" in directives.get("script-src", ""):
        findings.append("CSP script-src must not allow unsafe-eval")
    disabled_features = {
        part.split("=", 1)[0].strip().lower()
        for part in permissions_policy.split(",")
        if "=" in part and part.split("=", 1)[1].strip() == "()"
    }
    for feature in ("camera", "microphone", "geolocation", "payment", "usb", "serial"):
        if feature not in disabled_features:
            findings.append(f"Permissions-Policy should disable {feature}")
    if not 1 <= port <= 65535:
        findings.append("listen port must be from 1 to 65535")
    return {
        "ok": not findings,
        "loopback_hosts": list(LOOPBACK_HOSTS),
        "allowed_origins": list(allowed_origins(port)),
        "csp_directives": sorted(directives),
        "disabled_permissions": sorted(disabled_features),
        "findings": findings,
    }
