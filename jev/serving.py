"""Reply encoding and request bookkeeping for the local server (server.py).

Kept apart from the request handler so each piece can be tested without a socket: content
negotiation for gzip, strong ETags for JSON replies, a reply whose bytes are encoded once and reused
(a map pack is several megabytes), per-route request statistics, the `GET /api` index and the hint a
mistyped API path gets. Nothing here reads a key or a request body.
"""

from __future__ import annotations

import difflib
import gzip
import hashlib
import json
import threading
from collections import deque
from typing import Iterable, Optional

# Smaller replies are sent as they are: gzip would add more latency than it saves bytes.
MIN_GZIP_BYTES = 1024
# A fast level: a 5 MB map pack compresses about eightfold in well under a second on a Raspberry Pi.
GZIP_LEVEL = 5
MAX_ACCEPT_ENCODING_CHARS = 512


def _quality(params: str) -> Optional[float]:
    """The q value of one Accept-Encoding member (1 when absent), or None when malformed."""
    for param in params.split(";"):
        name, _, value = param.strip().partition("=")
        if name.strip().lower() != "q":
            continue
        value = value.strip()
        try:
            q = float(value)
        except ValueError:
            return None
        if not 0 <= q <= 1 or value.lower() in ("nan", "inf", "-inf", "infinity"):
            return None
        return q
    return 1.0


def accepts_gzip(values: Iterable[str]) -> bool:
    """Whether Accept-Encoding header values (one per header line) allow a gzip reply. `gzip` or
    `x-gzip` with a nonzero q allows it; otherwise `*` with a nonzero q does, unless gzip is refused
    by name. A malformed or oversized header means identity, which is always acceptable."""
    named, wildcard = None, None
    total = 0
    for value in values:
        total += len(value)
        if total > MAX_ACCEPT_ENCODING_CHARS:
            return False
        for member in value.split(","):
            coding, _, params = member.partition(";")
            coding = coding.strip().lower()
            if not coding:
                continue
            q = _quality(params)
            if q is None:
                return False
            if coding in ("gzip", "x-gzip"):
                named = q if named is None else max(named, q)
            elif coding == "*":
                wildcard = q if wildcard is None else max(wildcard, q)
    if named is not None:
        return named > 0
    return wildcard is not None and wildcard > 0


def from_browser(values: Iterable[str]) -> bool:
    """Whether a request came from a browser page, given its `Sec-Fetch-Dest` header values: Chrome,
    Firefox and Safari (16.4 on) send one with every request. Only browsers get compressed replies.
    Node's built-in fetch (undici, which the benchmark and arena runners use) sends
    `Accept-Encoding: gzip, deflate` and `Sec-Fetch-Mode: cors` but no `Sec-Fetch-Dest`, and it
    fails an assertion (`assert(!this.paused)`) when a server that closes each connection after its
    reply, as this one does, sends it a compressed map pack. Scripts get identity bytes."""
    return any(value.strip() for value in values)


def etag_for(data: bytes) -> str:
    """A strong validator for exact reply bytes (the identity encoding)."""
    return '"%s"' % hashlib.sha256(data).hexdigest()[:32]


def etag_matches(values: Iterable[str], etag: str) -> bool:
    """If-None-Match against a strong ETag. Weak comparison, as RFC 9110 asks for If-None-Match."""
    bare = etag.removeprefix("W/")
    for value in values:
        for tag in value.split(","):
            tag = tag.strip()
            if tag == "*" or tag.removeprefix("W/") == bare:
                return True
    return False


def gzip_bytes(data: bytes) -> bytes:
    # (mtime 0 keeps the compressed bytes, and so any proxy's cache entry, the same for the same reply)
    return gzip.compress(data, compresslevel=GZIP_LEVEL, mtime=0)


class JsonReply(dict):
    """A JSON object reply encoded once: the bytes, their ETag and, on first request, their gzip form.
    A handler returns one when the same large reply is served many times (the map pack). It reads as
    the object it encodes; treat it as read-only, since the bytes do not follow later changes."""

    def __init__(self, payload: dict):
        super().__init__(payload)
        self.data = json.dumps(payload, allow_nan=False).encode()
        self.etag = etag_for(self.data)
        self._gzipped: Optional[bytes] = None
        self._lock = threading.Lock()

    def gzipped(self) -> bytes:
        with self._lock:
            if self._gzipped is None:
                self._gzipped = gzip_bytes(self.data)
            return self._gzipped


class RequestStats:
    """Counts, error statuses and timings of the requests this server answered, per route. Only the
    method, the path of a known route (others are grouped) and the status are kept, never a query or
    a body."""

    SAMPLE_WINDOW = 256

    def __init__(self):
        self._lock = threading.Lock()
        self.total = 0
        self.by_status: dict = {}
        self.routes: dict = {}
        self.slow = 0
        self._samples: deque = deque(maxlen=self.SAMPLE_WINDOW)
        self._route_samples: dict = {}

    def record(self, method: str, path: str, status: int, ms: float, *, known: bool, slow: bool = False) -> None:
        if known:
            label = "%s %s" % (method, path)
        elif path.startswith("/api/"):
            label = "other api"
        else:
            label = "static"
        with self._lock:
            self.total += 1
            key = str(status)
            self.by_status[key] = self.by_status.get(key, 0) + 1
            item = self.routes.setdefault(label, {"count": 0, "errors": 0, "total_ms": 0.0, "max_ms": 0.0})
            item["count"] += 1
            item["errors"] += status >= 400
            item["total_ms"] += ms
            item["max_ms"] = max(item["max_ms"], ms)
            self.slow += slow
            self._samples.append(ms)
            bucket = self._route_samples.get(label)
            if bucket is None:
                bucket = deque(maxlen=self.SAMPLE_WINDOW)
                self._route_samples[label] = bucket
            bucket.append(ms)

    def reset(self) -> None:
        """Clear accumulated request counts and latency windows."""
        with self._lock:
            self.total = 0
            self.by_status.clear()
            self.routes.clear()
            self.slow = 0
            self._samples.clear()
            self._route_samples.clear()

    def percentiles(self, route: Optional[str] = None) -> dict:
        """p50, p95 and p99 latency in milliseconds over the recent window (overall or for one route)."""
        with self._lock:
            values = list(self._route_samples.get(route, ())) if route is not None else list(self._samples)
        if not values:
            return {"count": 0, "p50_ms": None, "p95_ms": None, "p99_ms": None}
        values.sort()
        return {
            "count": len(values),
            "p50_ms": round(_percentile(values, 0.50), 1),
            "p95_ms": round(_percentile(values, 0.95), 1),
            "p99_ms": round(_percentile(values, 0.99), 1),
        }

    def error_rate(self, route: Optional[str] = None) -> float:
        """Fraction of 4xx/5xx responses (0.0 when no requests have been recorded)."""
        with self._lock:
            if route is not None:
                item = self.routes.get(route)
                if not item or not item["count"]:
                    return 0.0
                return round(item["errors"] / item["count"], 4)
            if not self.total:
                return 0.0
            errors = sum(count for code, count in self.by_status.items() if int(code) >= 400)
            return round(errors / self.total, 4)

    def top_slowest(self, limit: int = 5) -> list[dict]:
        """Routes ranked by slowest max_ms, breaking ties by mean_ms then label."""
        if limit <= 0:
            return []
        snap = self.snapshot()["routes"]
        ranked = sorted(
            ({"route": label, **stats} for label, stats in snap.items()),
            key=lambda item: (-item["max_ms"], -item["mean_ms"], item["route"]),
        )
        return ranked[:limit]

    def snapshot(self) -> dict:
        with self._lock:
            routes = {
                label: {
                    "count": item["count"],
                    "errors": item["errors"],
                    "mean_ms": round(item["total_ms"] / item["count"], 1),
                    "max_ms": round(item["max_ms"], 1),
                }
                for label, item in sorted(self.routes.items())
            }
            return {
                "total": self.total,
                "by_status": dict(sorted(self.by_status.items())),
                "slow": self.slow,
                "routes": routes,
            }


def _percentile(sorted_values: list, q: float) -> float:
    if len(sorted_values) == 1:
        return sorted_values[0]
    pos = (len(sorted_values) - 1) * q
    low = int(pos)
    high = min(len(sorted_values) - 1, low + 1)
    frac = pos - low
    return sorted_values[low] + (sorted_values[high] - sorted_values[low]) * frac


def compression_summary(reply: JsonReply) -> dict:
    """Measure a cached JsonReply's identity and gzipped transfer sizes."""
    raw_bytes = len(reply.data)
    gz_bytes = len(reply.gzipped())
    saved = raw_bytes - gz_bytes
    ratio = round(gz_bytes / raw_bytes, 4) if raw_bytes else 1.0
    return {
        "raw_bytes": raw_bytes,
        "gzip_bytes": gz_bytes,
        "saved_bytes": saved,
        "ratio": ratio,
        "etag": reply.etag,
    }


def negotiate_reply(
    accept_encoding: Iterable[str],
    sec_fetch_dest: Iterable[str],
    body_len: int,
    status: int = 200,
) -> dict:
    """Decide whether an API JSON reply should be gzip-compressed and why, preserving browser-only gating."""
    if status in (204, 304):
        return {"compress": False, "vary": False, "reason": "empty_status"}
    if body_len < MIN_GZIP_BYTES:
        return {"compress": False, "vary": False, "reason": "below_threshold"}
    if not accepts_gzip(accept_encoding):
        return {"compress": False, "vary": True, "reason": "client_refused"}
    if not from_browser(sec_fetch_dest):
        return {"compress": False, "vary": True, "reason": "script_identity"}
    return {"compress": True, "vary": True, "reason": "browser_gzip"}


def describe(handler) -> str:
    """The first line of a handler's docstring, or an empty string."""
    doc = (getattr(handler, "__doc__", None) or "").strip()
    return " ".join(doc.split("\n\n", 1)[0].split())


def api_index(routes: dict, version: str) -> dict:
    """Every API endpoint with its methods and what it does, for `GET /api`."""
    by_path: dict = {}
    for (method, path), handler in routes.items():
        item = by_path.setdefault(path, {"path": path, "methods": [], "about": ""})
        item["methods"].append(method)
        if method == "GET":
            item["methods"].append("HEAD")
        item["about"] = item["about"] or describe(handler)
    return {"version": version, "endpoints": [by_path[path] for path in sorted(by_path)]}


def closest_endpoint(path: str, paths: Iterable[str]) -> Optional[str]:
    """The known API path a mistyped one most likely meant, if any is close."""
    if not path.startswith("/api") or len(path) > 200:
        return None
    match = difflib.get_close_matches(path, sorted(set(paths)), n=1, cutoff=0.75)
    return match[0] if match else None
