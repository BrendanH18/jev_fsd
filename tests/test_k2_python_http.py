"""Second-thousand batch (08, python): reply encoding, caching, timing, headers and request bookkeeping."""

from __future__ import annotations

import gzip
import http.client
import io
import json
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

import server
from jev import serving
from jev.config import Settings
from test_backend_hardening import _start_test_server


def eventually(condition, timeout=3.0):
    """The handler records a request after its reply is sent, so wait for it briefly."""
    deadline = time.monotonic() + timeout
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.01)
    return condition()


def slow_route(_body, _query):
    time.sleep(0.01)
    return {}


def undocumented(_body, _query):
    return {}


class NegotiationTests(unittest.TestCase):
    def test_gzip_is_accepted_by_name_or_wildcard_with_a_nonzero_quality(self):
        for values, expected in (
            (["gzip"], True),
            (["gzip, deflate, br"], True),
            (["br;q=1.0, gzip;q=0.5"], True),
            (["x-gzip"], True),
            (["*"], True),
            (["deflate", "gzip;q=0.1"], True),
            (["gzip;q=0"], False),
            (["*;q=0"], False),
            (["*, gzip;q=0"], False),
            (["identity"], False),
            ([], False),
            ([""], False),
        ):
            with self.subTest(values=values):
                self.assertIs(serving.accepts_gzip(values), expected)

    def test_malformed_or_oversized_headers_mean_identity(self):
        for values in (["gzip;q=2"], ["gzip;q=abc"], ["gzip;q=nan"], ["gzip;q=-1"], ["gzip, " + "x" * 600]):
            with self.subTest(values=values):
                self.assertFalse(serving.accepts_gzip(values))

    def test_etags_match_strong_weak_and_wildcard_forms(self):
        tag = serving.etag_for(b"{}")
        self.assertTrue(tag.startswith('"') and tag.endswith('"'))
        self.assertTrue(serving.etag_matches([tag], tag))
        self.assertTrue(serving.etag_matches(['"other", W/' + tag], tag))
        self.assertTrue(serving.etag_matches(["*"], tag))
        self.assertFalse(serving.etag_matches(['"other"'], tag))
        self.assertFalse(serving.etag_matches([], tag))

    def test_a_json_reply_encodes_its_payload_once_and_reads_as_the_payload(self):
        payload = {"edges": [{"id": "e1", "pts": [[0.5, 1.25]]}], "name": "é"}
        reply = serving.JsonReply(payload)
        self.assertEqual(reply.data, json.dumps(payload, allow_nan=False).encode())
        self.assertEqual(reply["name"], "é")
        self.assertEqual(gzip.decompress(reply.gzipped()), reply.data)
        self.assertIs(reply.gzipped(), reply.gzipped())
        self.assertEqual(serving.gzip_bytes(reply.data), reply.gzipped())  # (mtime 0: the same bytes each time)
        with self.assertRaises(ValueError):
            serving.JsonReply({"bad": float("nan")})


class BrowserOnlyCompressionTests(unittest.TestCase):
    def test_only_a_request_with_sec_fetch_dest_counts_as_a_browser(self):
        for values, expected in (([], False), ([""], False), (["empty"], True), (["document"], True)):
            with self.subTest(values=values):
                self.assertIs(serving.from_browser(values), expected)


BROWSER_GZIP = {"Accept-Encoding": "gzip, deflate, br", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Dest": "empty"}
# (what Node 22's built-in fetch sends, captured on Boat: it asks for gzip but cannot take it from this server)
NODE_FETCH = {
    "Accept-Encoding": "gzip, deflate",
    "Sec-Fetch-Mode": "cors",
    "User-Agent": "node",
    "Accept-Language": "*",
}


class SocketTests(unittest.TestCase):
    def setUp(self):
        self.httpd = _start_test_server(self)
        self.port = self.httpd.server_port
        self.big = {"items": list(range(2000))}
        self.enterContext(
            patch.dict(
                server.ROUTES,
                {
                    ("GET", "/api/big"): lambda _b, _q: self.big,
                    ("GET", "/api/small"): lambda _b, _q: {"ok": True},
                    ("GET", "/api/results"): lambda _b, _q: self.big,
                    ("POST", "/api/big"): lambda _b, _q: self.big,
                },
            )
        )

    def request(self, method, path, body=None, headers=None):
        with closing(http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)) as conn:
            conn.request(method, path, body=body, headers=headers or {})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read()

    def test_large_json_replies_are_gzipped_when_the_client_accepts_it(self):
        status, headers, body = self.request("GET", "/api/big", headers=BROWSER_GZIP)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(headers["Vary"], "Accept-Encoding, Sec-Fetch-Dest")
        self.assertEqual(int(headers["Content-Length"]), len(body))
        self.assertEqual(json.loads(gzip.decompress(body)), self.big)

    def test_post_replies_are_compressed_too(self):
        status, headers, body = self.request(
            "POST",
            "/api/big",
            body=b"{}",
            headers={
                **BROWSER_GZIP,
                "Content-Type": "application/json",
                "X-Jev-Token": server.SESSION_TOKEN,
            },
        )
        self.assertEqual((status, headers["Content-Encoding"]), (200, "gzip"))
        self.assertEqual(json.loads(gzip.decompress(body)), self.big)

    def test_identity_clients_small_replies_and_refused_gzip_get_plain_json(self):
        for path, headers in (
            ("/api/big", {}),
            ("/api/big", {**BROWSER_GZIP, "Accept-Encoding": "gzip;q=0"}),
            ("/api/small", BROWSER_GZIP),
        ):
            with self.subTest(path=path, headers=headers):
                status, reply_headers, body = self.request("GET", path, headers=headers)
                self.assertEqual(status, 200)
                self.assertNotIn("Content-Encoding", reply_headers)
                json.loads(body)
        _, headers, _ = self.request("GET", "/api/big")
        self.assertEqual(
            headers["Vary"], "Accept-Encoding, Sec-Fetch-Dest"
        )  # (a cache must not serve plain to gzip clients)
        _, headers, _ = self.request("GET", "/api/small")
        self.assertNotIn("Vary", headers)

    def test_scripts_that_accept_gzip_still_get_plain_json(self):
        # (Node's fetch asks for gzip but sends no Sec-Fetch-Dest, and fails on a large compressed reply
        # from a server that closes each connection; the benchmark and arena runners use it)
        for headers in (NODE_FETCH, {"Accept-Encoding": "gzip, deflate"}, {**BROWSER_GZIP, "Sec-Fetch-Dest": " "}):
            with self.subTest(headers=headers):
                status, reply_headers, body = self.request("GET", "/api/big", headers=headers)
                self.assertEqual(status, 200)
                self.assertNotIn("Content-Encoding", reply_headers)
                self.assertEqual(int(reply_headers["Content-Length"]), len(body))
                self.assertEqual(json.loads(body), self.big)

    def test_head_sends_the_same_encoding_and_length_without_a_body(self):
        _, get_headers, _ = self.request("GET", "/api/big", headers=BROWSER_GZIP)
        status, head_headers, body = self.request("HEAD", "/api/big", headers=BROWSER_GZIP)
        self.assertEqual((status, body), (200, b""))
        self.assertEqual(head_headers["Content-Length"], get_headers["Content-Length"])
        self.assertEqual(head_headers["Content-Encoding"], "gzip")

    def test_file_backed_replies_revalidate_by_etag(self):
        status, headers, body = self.request("GET", "/api/results")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Cache-Control"], "private, no-cache")
        tag = headers["ETag"]
        self.assertEqual(tag, serving.etag_for(body))
        status, again, body = self.request("GET", "/api/results", headers={"If-None-Match": tag})
        self.assertEqual((status, body), (304, b""))
        self.assertEqual(again["ETag"], tag)
        self.assertNotIn("Content-Length", again)
        self.big = {"items": [1]}
        self.assertEqual(self.request("GET", "/api/results", headers={"If-None-Match": tag})[0], 200)

    def test_session_replies_stay_uncached_without_an_etag(self):
        _, headers, _ = self.request("GET", "/api/big")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertNotIn("ETag", headers)

    def test_api_replies_carry_server_timing_and_pages_do_not(self):
        _, headers, _ = self.request("GET", "/api/small")
        name, _, duration = headers["Server-Timing"].partition(";dur=")
        self.assertEqual(name, "app")
        self.assertGreaterEqual(float(duration), 0)
        _, headers, _ = self.request("GET", "/js/common.js")
        self.assertNotIn("Server-Timing", headers)

    def test_every_response_switches_off_unused_browser_features_and_isolates_its_window(self):
        for path in ("/", "/js/common.js", "/api/small", "/api/unknown"):
            with self.subTest(path=path):
                _, headers, _ = self.request("GET", path)
                self.assertEqual(headers["Permissions-Policy"], server.PERMISSIONS_POLICY)
                self.assertIn("camera=()", headers["Permissions-Policy"])
                self.assertNotIn("gamepad", headers["Permissions-Policy"])  # (the app reads gamepads)
                self.assertNotIn("fullscreen", headers["Permissions-Policy"])
                self.assertEqual(headers["Cross-Origin-Opener-Policy"], "same-origin")

    def test_a_mistyped_api_path_names_the_closest_endpoint(self):
        status, _, body = self.request("GET", "/api/heath")
        self.assertEqual(status, 404)
        self.assertEqual(json.loads(body), {"error": "Not found", "hint": "Did you mean /api/health?"})
        status, _, body = self.request("GET", "/api/zzzzzz")
        self.assertEqual(json.loads(body), {"error": "Not found"})

    def test_api_index_lists_every_endpoint_with_its_methods(self):
        status, _, body = self.request("GET", "/api")
        self.assertEqual(status, 200)
        index = json.loads(body)
        listed = {item["path"]: item for item in index["endpoints"]}
        self.assertEqual(set(listed), {path for _, path in server.ROUTES})
        self.assertEqual(listed["/api/route"]["methods"], ["POST"])
        self.assertEqual(listed["/api/health"]["methods"], ["GET", "HEAD"])
        self.assertIn("liveness", listed["/api/health"]["about"].lower())
        self.assertEqual(self.request("GET", "/api/")[2], body)

    def test_requests_are_counted_by_route_and_status(self):
        with patch.object(server, "_request_stats", serving.RequestStats()) as stats:
            self.request("GET", "/api/small")
            self.request("GET", "/api/small")
            self.request("GET", "/api/nothing-here")
            self.request("GET", "/js/common.js")
            self.assertTrue(eventually(lambda: stats.snapshot()["total"] == 4))
            snapshot = stats.snapshot()
        self.assertEqual(snapshot["total"], 4)
        self.assertEqual(snapshot["by_status"], {"200": 3, "404": 1})
        self.assertEqual(snapshot["routes"]["GET /api/small"]["count"], 2)
        self.assertEqual(snapshot["routes"]["other api"]["errors"], 1)
        self.assertEqual(snapshot["routes"]["static"]["count"], 1)
        self.assertNotIn("GET /api/nothing-here", snapshot["routes"])

    def test_a_slow_api_request_is_logged_even_when_quiet(self):
        quiet = Settings({"JEV_FSD_QUIET": "1", "JEV_FSD_SLOW_MS": "1"}, Path("/nonexistent/.env"))
        with patch.object(server, "settings", quiet), patch.object(server, "log") as log:
            with patch.dict(server.ROUTES, {("GET", "/api/slow"): slow_route}):
                self.request("GET", "/api/slow?secret=1")
                eventually(lambda: any("slow:" in call.args[0] for call in log.call_args_list))
        lines = [call.args[0] for call in log.call_args_list]
        self.assertTrue(any(line.startswith("slow: GET /api/slow 200 took") for line in lines), lines)
        self.assertFalse(any("secret" in line for line in lines))

    def test_slow_logging_can_be_switched_off(self):
        off = Settings({"JEV_FSD_SLOW_MS": "0"}, Path("/nonexistent/.env"))
        with patch.object(server, "settings", off), patch.object(server, "log") as log:
            self.request("GET", "/api/small")
            time.sleep(0.05)
        self.assertFalse(any("slow:" in call.args[0] for call in log.call_args_list))


class MapReplyTests(unittest.TestCase):
    def test_the_map_reply_is_encoded_once_per_loaded_map(self):
        entry = {"bbox": (0.0, 0.0, 0.1, 0.1), "pack": {"edges": [], "name": "x"}, "error": None}
        with patch.object(server, "load_map", return_value=entry):
            first = server.api_map({}, {})
            second = server.api_map({}, {})
        self.assertIs(first, second)
        self.assertEqual(first.data, json.dumps({**entry["pack"], "routing_bbox": [0.0, 0.0, 0.1, 0.1]}).encode())
        fresh = dict(entry)
        fresh.pop("reply")
        with patch.object(server, "load_map", return_value=fresh):
            self.assertIsNot(server.api_map({}, {}), first)


class LogFormatTests(unittest.TestCase):
    def test_json_log_lines_are_objects_with_time_and_message(self):
        out = io.StringIO()
        json_settings = Settings({"JEV_FSD_LOG_FORMAT": "JSON"}, Path("/nonexistent/.env"))
        with patch.object(server, "settings", json_settings), patch.object(server.sys, "stderr", out):
            server.log("map: ready \x07")
        line = json.loads(out.getvalue())
        self.assertEqual(line["message"], "map: ready \\x07")
        self.assertRegex(line["time"], r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$")

    def test_text_is_the_default_and_unknown_formats_are_reported(self):
        self.assertEqual(Settings({}, Path("/nonexistent/.env")).log_format, "text")
        bad = Settings({"JEV_FSD_LOG_FORMAT": "xml"}, Path("/nonexistent/.env"))
        self.assertEqual(bad.log_format, "text")
        self.assertIn("JEV_FSD_LOG_FORMAT must be text or json. Using text.", bad.problems())

    def test_slow_threshold_is_validated(self):
        self.assertEqual(Settings({}, Path("/nonexistent/.env")).slow_ms, 2000)
        for value in ("-1", "1.5", "lots", "3600001"):
            with self.subTest(value=value):
                settings = Settings({"JEV_FSD_SLOW_MS": value}, Path("/nonexistent/.env"))
                self.assertEqual(settings.slow_ms, 2000)
                self.assertTrue(any(p.startswith("JEV_FSD_SLOW_MS must be") for p in settings.problems()))
        self.assertEqual(Settings({"JEV_FSD_SLOW_MS": "0"}, Path("/nonexistent/.env")).problems(), [])


class StatsSnapshotTests(unittest.TestCase):
    def test_route_means_and_maxima_are_rounded_and_known_routes_are_labelled(self):
        stats = serving.RequestStats()
        stats.record("POST", "/api/route", 200, 10.04, known=True)
        stats.record("POST", "/api/route", 400, 30.0, known=True, slow=True)
        snapshot = stats.snapshot()
        self.assertEqual(
            snapshot["routes"]["POST /api/route"], {"count": 2, "errors": 1, "mean_ms": 20.0, "max_ms": 30.0}
        )
        self.assertEqual(snapshot["slow"], 1)
        json.dumps(snapshot, allow_nan=False)

    def test_closest_endpoint_needs_a_close_api_path(self):
        paths = [path for _, path in server.ROUTES]
        self.assertEqual(serving.closest_endpoint("/api/rout", paths), "/api/route")
        self.assertEqual(serving.closest_endpoint("/api/snapshot", paths), "/api/snapshots")
        self.assertIsNone(serving.closest_endpoint("/js/app.js", paths))
        self.assertIsNone(serving.closest_endpoint("/api/" + "x" * 300, paths))

    def test_index_descriptions_come_from_the_handlers(self):
        def handler(_b, _q):
            """Does one thing.

            And more detail that the index leaves out."""

        index = serving.api_index({("GET", "/api/x"): handler, ("POST", "/api/y"): undocumented}, "1")
        self.assertEqual(
            index["endpoints"][0], {"path": "/api/x", "methods": ["GET", "HEAD"], "about": "Does one thing."}
        )
        self.assertEqual(index["endpoints"][1]["about"], "")


if __name__ == "__main__":
    unittest.main()
