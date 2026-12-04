"""Third-thousand batch (06, python): the server's command line, startup messages, request errors and diagnostics."""

from __future__ import annotations

import contextlib
import errno
import http.client
import io
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import helpers  # noqa: F401

import server
from jev import envfile, serving
from jev.config import DEFAULT_BBOX, Settings

ENTRY = {
    "bbox": DEFAULT_BBOX,
    "pack": {"edges": [1], "intersections": [], "stops": [], "buildings": []},
    "error": None,
    "load_s": 0.1,
}


def run_main(*argv, environ=None, env_file=None):
    """(exit code, stdout, stderr) of `server.py ARGV` with settings of its own."""
    settings = Settings(environ or {}, env_file or Path("/nonexistent/.env"))
    out, err = io.StringIO(), io.StringIO()
    with (
        patch.object(server, "settings", settings),
        patch.object(server.llm_registry, "problems", []),
        patch.object(server.decision_registry, "problems", []),
        patch.object(server, "load_map", return_value=ENTRY),
        contextlib.redirect_stdout(out),
        contextlib.redirect_stderr(err),
    ):
        try:
            code = server.main(list(argv))
        except SystemExit as exc:
            code = exc.code
    return code, out.getvalue(), err.getvalue()


class CommandLineTests(unittest.TestCase):
    def setUp(self):
        self.listen = self.enterContext(patch.object(server, "LocalServer"))

    def test_routes_lists_every_endpoint_and_page(self):
        code, out, _ = run_main("--routes")
        self.assertEqual(code, 0)
        for path in ("/api/route", "/api/diagnostics", "/arena"):
            self.assertIn(path, out)
        listed = {item["path"]: item for item in json.loads(run_main("--routes", "--json")[1])["routes"]}
        self.assertTrue(listed["/api/route"]["requires_token"])
        self.assertFalse(listed["/api/health"]["requires_token"])
        self.assertEqual({path for _, path in server.ROUTES} - set(listed), set())
        self.listen.assert_not_called()

    def test_config_shows_sources_and_why_each_preload_entry_loads_or_not(self):
        environ = {"PORT": "9005", "JEV_FSD_PRELOAD": "kitsilano; victoria; victoria; toront"}
        code, out, _ = run_main("--config", environ=environ)
        self.assertEqual(code, 0)
        self.assertRegex(out, r"PORT +\[env\] +9005")
        self.assertIn("preload kitsilano: is the startup map", out)
        self.assertIn("preload victoria: loads in the background", out)
        self.assertIn("preload victoria: is named twice", out)
        self.assertIn("preload toront: is not a map preset or W,S,E,N; skipped (did you mean toronto?)", out)

    def test_config_env_prints_changed_settings_and_never_a_key(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("TYPESAFE_API_KEY=ts-top-secret\nJEV_FSD_NPCS=15\nJEV_FSD_BBOX=victoria\n")
            environ = {"JEV_FSD_PRELOAD": "toronto", "TYPESAFE_DEFAULT_MODEL": "jev-2 #test"}
            code, out, _ = run_main("--config", "--env", environ=environ, env_file=env)
            full = run_main("--config", "--json", env_file=env)[1]
            again = Path(root) / "copy.env"
            again.write_text(out)
            copied, first = Settings({}, again), Settings(environ, env)
        self.assertEqual(code, 0)
        self.assertNotIn("ts-top-secret", out + full)
        self.assertIn("# TYPESAFE_API_KEY is set (never shown)", out)
        self.assertEqual((copied.npcs, copied.bbox, copied.preload), (first.npcs, first.bbox, first.preload))
        self.assertEqual(copied.model, "jev-2 #test")
        self.assertIsNone(copied.api_key)

    def test_config_says_when_the_key_file_is_exposed(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("TYPESAFE_API_KEY=ts-top-secret\n")
            env.chmod(0o644)
            exposed = run_main("--config", env_file=env)[1]
            env.chmod(0o600)
            (Path(root) / ".gitignore").write_text(".env\n")
            private = run_main("--config", env_file=env)[1]
        self.assertIn(".env is readable by other accounts", exposed)
        self.assertIn(".env is not listed in .gitignore", exposed)
        self.assertNotIn("problem: .env", private)
        self.assertNotIn("ts-top-secret", exposed)

    def test_check_reports_env_lines_that_are_ignored_and_can_fix_permissions(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("JEV_FSD_NPCS=5\nBROKEN LINE secret\nJEV_FSD_NPCS=6\n")
            env.chmod(0o644)
            code, out, _ = run_main("--check", "--fix-env-perms", env_file=env)
            self.assertTrue(envfile.permissions_ok(env))
        self.assertEqual(code, 1)
        self.assertIn("fixed permissions on .env", out)
        self.assertIn("defines JEV_FSD_NPCS more than once", out)
        self.assertIn("malformed lines, which are ignored: 2", out)
        self.assertNotIn("secret", out)

    def test_fix_permissions_refuses_a_link(self):
        with tempfile.TemporaryDirectory() as root:
            target, link = Path(root) / "real", Path(root) / ".env"
            target.write_text("A=1\n")
            link.symlink_to(target)
            with self.assertRaises(envfile.EnvFileError):
                envfile.fix_permissions(link)

    def test_check_all_maps_audits_every_preset(self):
        code, out, _ = run_main("--check", "--all-maps", "--json")
        report = json.loads(out)
        self.assertEqual(code, 0, report["problems"])
        self.assertEqual(len(report["presets"]), 12)

    def test_flags_that_do_not_belong_together_are_refused(self):
        for argv in (["--check", "--routes"], ["--all-maps"], ["--json"], ["--env"], ["--config", "--env", "--json"]):
            with self.subTest(argv=argv):
                self.assertEqual(run_main(*argv)[0], 2)

    def test_a_refused_map_says_what_is_wrong_with_it(self):
        for area, why in (
            ("victori", "did you mean victoria?"),
            ("1,2,0,4", "west (1) must be less than east (0)"),
            ("1,2,3", "four numbers, W,S,E,N, not 3"),
        ):
            with self.subTest(area=area):
                self.assertIn(why, run_main("--map", area)[2])


class StartupTests(unittest.TestCase):
    def test_free_port_takes_the_next_one_and_only_when_asked(self):
        busy = OSError(errno.EADDRINUSE, "in use")
        with patch.object(server, "LocalServer", side_effect=[busy, busy, "bound"]) as listen:
            self.assertEqual(server._listen(8322, free_port=True), "bound")
        self.assertEqual(
            [call.args[0] for call in listen.call_args_list], [("127.0.0.1", p) for p in (8322, 8323, 8324)]
        )
        with patch.object(server, "LocalServer", side_effect=busy) as listen, self.assertRaises(OSError):
            server._listen(8322)
        self.assertEqual(listen.call_count, 1)

    def test_a_port_in_use_names_the_server_already_there(self):
        with server.LocalServer(("127.0.0.1", 0), server.Handler) as httpd:
            threading.Thread(target=httpd.serve_forever, daemon=True).start()
            code, _, err = run_main("--port", str(httpd.server_port))
            httpd.shutdown()
        self.assertEqual(code, 1)
        self.assertIn("Jev FSD %s is already running there" % server.VERSION, err)

    def serve(self, budget, **options):
        httpd = Mock(server_port=8322)
        out = io.StringIO()
        guard = SimpleNamespace(budget_usd=budget)
        with (
            patch.object(server, "load_map", return_value=ENTRY),
            patch.object(server, "_start_preload"),
            patch.object(server.client, "guard", guard),
            contextlib.redirect_stdout(out),
        ):
            server._serve(httpd, **options)
        return out.getvalue()

    def test_the_banner_says_when_there_is_no_budget(self):
        self.assertIn("spend guard OFF, no limit", self.serve(0.0))
        self.assertIn("spend guard $2.00 per run", self.serve(2.0))

    def test_open_opens_the_app_at_the_port_it_got(self):
        opened = threading.Event()
        with patch.object(server.webbrowser, "open", side_effect=lambda url: opened.set()) as browser:
            self.serve(2.0, open_browser=True)
            self.assertTrue(opened.wait(5))
        browser.assert_called_once_with("http://localhost:8322")

    def test_spending_the_budget_is_logged_once_at_each_mark(self):
        spend = {"budget_usd": 2.0, "spent_usd": 0.0, "live_calls": 7}
        guard = Mock(snapshot=lambda: dict(spend))
        with (
            patch.object(server.client, "guard", guard),
            patch.object(server, "_budget_warned", 0.0),
            patch.object(server, "log") as log,
        ):
            for spent in (0.5, 1.1, 1.2, 1.7, 2.0, 2.0):
                spend["spent_usd"] = spent
                self.assertEqual(server._budget_note("reply"), "reply")
        lines = [call.args[0] for call in log.call_args_list]
        self.assertEqual(len(lines), 3)
        self.assertIn("$1.1000 of the $2.00 budget", lines[0])
        self.assertIn("refused until a restart", lines[2])


class RequestErrorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = server.LocalServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def refused(self, path, data=None):
        headers = {"X-Jev-Token": server.SESSION_TOKEN, "Content-Type": "application/json"} if data is not None else {}
        url = "http://127.0.0.1:%d%s" % (self.httpd.server_port, path)
        with patch.object(server, "log"), self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers), timeout=30)
        with caught.exception as reply:
            return reply.code, json.loads(reply.read())

    def test_a_body_that_is_not_json_says_where(self):
        for body, why in (
            (b'{"k": 1,\n "x" 2}', "at line 2, column 6"),
            (b'{"k": 1, "k": 2}', "Duplicate JSON property"),
            (b'{"k": NaN}', "Invalid JSON constant NaN"),
            (b'{"k": "\xff"}', "byte 7 is not UTF-8"),
            (b'{"k": "\\ud800"}', "surrogate"),
        ):
            with self.subTest(body=body):
                status, reply = self.refused("/api/route", body)
                self.assertEqual(status, 400)
                self.assertIn(why, reply["error"])

    def test_a_body_that_is_too_large_says_the_limit(self):
        # (the refusal comes before the body is read, so only the headers are sent)
        connection = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=30)
        self.addCleanup(connection.close)
        connection.putrequest("POST", "/api/route")
        connection.putheader("X-Jev-Token", server.SESSION_TOKEN)
        connection.putheader("Content-Type", "application/json")
        connection.putheader("Content-Length", str(server.MAX_BODY_BYTES + 1))
        with patch.object(server, "log"):
            connection.endheaders()
            reply = connection.getresponse()
            error = json.loads(reply.read())["error"]
        self.assertEqual((reply.status, error), (400, "Request body too large: this endpoint accepts 1 MiB"))

    def test_bad_boxes_and_coordinates_name_the_fault(self):
        self.assertIn("south (5) must be less than north (1)", self.refused("/api/map?bbox=0,5,1,1")[1]["error"])
        for path, body, why in (
            ("/api/route", {"from": {"x": 0, "y": 0}, "to": {"x": 1}}, "; to.y is missing"),
            ("/api/route", {"from": {"x": 0, "y": "a"}, "to": {"x": 1, "y": 1}}, "; from.y is not a finite number"),
            ("/api/route", {"to": {"x": 1, "y": 1}}, "; from is missing"),
            ("/api/drives", {"from": {"x": 1, "y": 1}}, "; from.heading is missing"),
        ):
            with self.subTest(body=body):
                self.assertTrue(self.refused(path, json.dumps(body).encode())[1]["error"].endswith(why))

    def test_a_mistyped_run_name_suggests_the_run(self):
        with tempfile.TemporaryDirectory() as root, patch.object(server, "RUNS_DIR", Path(root)):
            (Path(root) / "kitsilano-rules-s1.json").write_text("{}")
            self.assertIn(
                "Did you mean kitsilano-rules-s1?", self.refused("/api/bench/runs?name=kitsilano-rules-s2")[1]["error"]
            )

    def test_explain_names_avoided_edges_the_map_does_not_have(self):
        edge = next(iter(server._synthetic_router().edges.values()))
        (ax, ay), (bx, by) = edge["pts"][0], edge["pts"][-1]
        body = {"synthetic": True, "from": {"x": ax, "y": ay}, "to": {"x": bx, "y": by}, "avoid": ["e-typo"]}
        self.assertNotIn("explain", server.api_route(body, {}))
        self.assertEqual(server.api_route({**body, "explain": True}, {})["explain"]["avoid_unknown"], ["e-typo"])


class DiagnosticsTests(unittest.TestCase):
    def test_request_latency_error_share_and_slowest_routes(self):
        stats = serving.RequestStats()
        self.assertIsNone(stats.percentiles()["p95_ms"])
        for ms in (10.0, 20.0, 30.0, 40.0):
            stats.record("GET", "/api/health", 200, ms, known=True)
        stats.record("POST", "/api/route", 400, 250.0, known=True)
        with patch.object(server, "_request_stats", stats):
            health = server.api_diagnostics({}, {})["server_health"]
        self.assertEqual(health["latency_percentiles"]["p50_ms"], 30.0)
        self.assertEqual(health["error_rate"], 0.2)
        self.assertEqual(health["top_slowest"][0]["route"], "POST /api/route")

    def test_each_endpoint_has_a_state(self):
        stats = {"calls": 3, "errors": 0, "cooldown_s": 0, "in_flight": 0, "errors_by_status": {}}
        endpoint = Mock(prefix="llm:", key_state="set", stats=lambda: stats, latency_summary=dict)
        endpoint.config = SimpleNamespace(name="local", max_parallel=2)
        with patch.object(server.llm_registry, "endpoints", {"local": endpoint}):
            for change, state in (
                ({}, "ready"),
                ({"errors": 3, "errors_by_status": {"500": 2, "429": 1}}, "failing"),
                ({"in_flight": 2}, "busy"),
                ({"cooldown_s": 4}, "cooling down"),
            ):
                stats.update(change)
                health = server.api_diagnostics({}, {})["server_health"]["endpoints"][0]
                self.assertEqual((health["id"], health["state"]), ("llm:local", state))
        self.assertEqual(health["commonest_error"], "500")


if __name__ == "__main__":
    unittest.main()
