"""Third-thousand batch (06, python): server diagnostics, CLI modes, HTTP/security audit and config validation."""

from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

import server
from jev import envfile, security, serving
from jev.config import DEFAULT_BBOX, Settings, validate_bbox_detail


class SecurityAuditTests(unittest.TestCase):
    def test_audit_headers_reports_every_failing_guard_without_short_circuiting(self):
        report = security.audit_headers(
            "POST",
            {
                "Host": "evil.example:8322",
                "Sec-Fetch-Site": "cross-site",
                "Origin": "https://evil.example",
                "Content-Type": "text/plain",
            },
            token="a" * 40,
            port=8322,
            has_body=True,
        )
        self.assertFalse(report["allowed"])
        self.assertEqual(report["first_reason"], "host")
        self.assertEqual(set(report["failed"]), {"host", "sec-fetch-site", "origin", "token", "content-type"})
        ok = security.audit_headers(
            "POST",
            {
                "Host": "localhost:8322",
                "Sec-Fetch-Site": "same-origin",
                "Origin": "http://localhost:8322",
                "X-Jev-Token": "a" * 40,
                "Content-Type": "application/json; charset=utf-8",
            },
            token="a" * 40,
            port=8322,
            has_body=True,
        )
        self.assertTrue(ok["allowed"])
        self.assertEqual(ok["failed"], [])

    def test_is_loopback_origin_handles_case_whitespace_and_port_80(self):
        self.assertTrue(security.is_loopback_origin("  HTTP://LOCALHOST:8322 ", 8322))
        self.assertTrue(security.is_loopback_origin("http://127.0.0.1:8322", 8322))
        self.assertTrue(security.is_loopback_origin("http://[::1]:8322", 8322))
        self.assertFalse(security.is_loopback_origin("https://localhost:8322", 8322))
        self.assertFalse(security.is_loopback_origin("http://localhost:9999", 8322))
        self.assertTrue(security.is_loopback_origin("http://localhost", 80))
        self.assertFalse(security.is_loopback_origin(None, 8322))

    def test_redact_headers_scrubs_sensitive_headers_case_insensitively(self):
        redacted = security.redact_headers(
            {
                "Host": "localhost:8322",
                "X-Jev-Token": "secret-tok",
                "Authorization": "Bearer secret-key",
                "x-api-key": "sk-ant-123",
                "Cookie": "sid=abc",
                "Proxy-Authorization": "Basic xyz",
                "Accept": "application/json",
            }
        )
        self.assertEqual(redacted["Host"], "localhost:8322")
        self.assertEqual(redacted["Accept"], "application/json")
        for key in ("X-Jev-Token", "Authorization", "x-api-key", "Cookie", "Proxy-Authorization"):
            self.assertEqual(redacted[key], "[redacted]")

    def test_security_posture_checks_server_csp_and_permissions_policy(self):
        good = security.security_posture(8322, server.CSP % "nonce123", server.PERMISSIONS_POLICY)
        self.assertTrue(good["ok"])
        self.assertEqual(good["findings"], [])
        bad = security.security_posture(0, "default-src *; script-src 'unsafe-eval'", "camera=()")
        self.assertFalse(bad["ok"])
        self.assertTrue(any("unsafe-eval" in f for f in bad["findings"]))
        self.assertTrue(any("microphone" in f for f in bad["findings"]))
        self.assertTrue(any("port" in f for f in bad["findings"]))

    def test_validate_csrf_token_strength_flags_weak_or_blank_tokens(self):
        self.assertEqual(security.validate_csrf_token_strength(security.new_token()), [])
        self.assertTrue(security.validate_csrf_token_strength(""))
        self.assertTrue(security.validate_csrf_token_strength("short"))
        self.assertTrue(security.validate_csrf_token_strength("a" * 40))
        self.assertTrue(security.validate_csrf_token_strength("aB12!@#$" * 4 + " "))


class EnvFileAuditTests(unittest.TestCase):
    def test_detect_malformed_lines_and_list_vars_without_exposing_values(self):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / ".env"
            path.write_text("# comment\nFOO=secret_one\nBROKEN LINE\nBAR=secret_two\nFOO=secret_three\n")
            self.assertEqual(envfile.detect_malformed_lines(path.read_text()), [3])
            listed = envfile.list_vars(path)
        self.assertTrue(listed["exists"])
        self.assertEqual(listed["duplicates"], ["FOO"])
        self.assertEqual(listed["malformed_lines"], [3])
        self.assertEqual([v["name"] for v in listed["vars"]], ["BAR", "FOO"])
        self.assertNotIn("secret_one", json.dumps(listed))
        self.assertNotIn("secret_three", json.dumps(listed))

    def test_fix_permissions_tightens_regular_file_and_refuses_symlinks(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("A=1\n")
            env.chmod(0o644)
            self.assertTrue(envfile.fix_permissions(env))
            self.assertTrue(envfile.permissions_ok(env))
            self.assertFalse(envfile.fix_permissions(env))
            link = Path(root) / ".env.link"
            os.symlink(env, link)
            with self.assertRaises(envfile.EnvFileError):
                envfile.fix_permissions(link)

    def test_audit_env_file_reports_permissions_duplicates_malformed_and_gitignore(self):
        with tempfile.TemporaryDirectory() as root:
            root_path = Path(root)
            (root_path / ".gitignore").write_text(".env\n")
            env = root_path / ".env"
            env.write_text("TYPESAFE_API_KEY=secret_xyz\nTYPESAFE_API_KEY=secret_2\nBADLINE\n")
            env.chmod(0o644)
            report = envfile.audit_env_file(root_path, ".env")
        self.assertTrue(report["exists"])
        self.assertTrue(report["regular"])
        self.assertTrue(report["gitignored"])
        self.assertFalse(report["private"])
        self.assertEqual(report["duplicate_vars"], ["TYPESAFE_API_KEY"])
        self.assertEqual(report["malformed_lines"], [3])
        self.assertGreaterEqual(len(report["problems"]), 3)
        self.assertNotIn("secret_xyz", json.dumps(report))


class ConfigDiagnosticTests(unittest.TestCase):
    def test_diff_from_defaults_and_export_safe_env_redact_keys(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("TYPESAFE_API_KEY=sk-top-secret\nJEV_FSD_NPCS=15\n")
            s = Settings({"PORT": "9005"}, env)
            diff = s.diff_from_defaults()
            exported = s.export_safe_env()
        self.assertEqual(set(diff), {"PORT", "JEV_FSD_NPCS", "TYPESAFE_API_KEY"})
        self.assertEqual(diff["PORT"]["default"], 8322)
        self.assertIn("PORT=9005", exported)
        self.assertIn("JEV_FSD_NPCS=15", exported)
        self.assertIn("TYPESAFE_API_KEY=<redacted>", exported)
        self.assertNotIn("sk-top-secret", exported)

    def test_validate_bbox_detail_explains_every_failure_and_valid_case(self):
        self.assertEqual(validate_bbox_detail("")["reason"], "empty")
        near = validate_bbox_detail("kitsilan")
        self.assertEqual((near["ok"], near["reason"], near["suggestion"]), (False, "unknown_preset", "kitsilano"))
        self.assertEqual(validate_bbox_detail("1,2,3")["reason"], "field_count")
        self.assertEqual(validate_bbox_detail("a,b,c,d")["reason"], "not_numeric")
        self.assertEqual(validate_bbox_detail("nan,0,1,1")["reason"], "non_finite")
        self.assertEqual(validate_bbox_detail("-200,0,1,1")["reason"], "lon_range")
        self.assertEqual(validate_bbox_detail("0,-100,1,1")["reason"], "lat_range")
        self.assertEqual(validate_bbox_detail("5,0,1,1")["reason"], "lon_order")
        self.assertEqual(validate_bbox_detail("0,5,1,1")["reason"], "lat_order")
        big = validate_bbox_detail("-124,49,-123,50")
        self.assertTrue(big["ok"])
        self.assertTrue(big["exceeds_osm_limit"])
        preset = validate_bbox_detail("Mount Pleasant")
        self.assertTrue(preset["ok"])
        self.assertEqual(preset["preset"], "mount_pleasant")

    def test_preload_report_classifies_each_entry(self):
        s = Settings(
            {"JEV_FSD_PRELOAD": "kitsilano; victoria; victoria; toront; edmonton"},
            Path("/nonexistent/.env"),
        )
        statuses = [(item["raw"], item["status"], item.get("suggestion")) for item in s.preload_report()]
        self.assertEqual(
            statuses,
            [
                ("kitsilano", "skipped_startup", None),
                ("victoria", "queued", None),
                ("victoria", "duplicate", None),
                ("toront", "invalid", "toronto"),
                ("edmonton", "queued", None),
            ],
        )


class ServingDiagnosticsTests(unittest.TestCase):
    def test_request_stats_percentiles_error_rate_top_slowest_and_reset(self):
        stats = serving.RequestStats()
        self.assertEqual(stats.percentiles(), {"count": 0, "p50_ms": None, "p95_ms": None, "p99_ms": None})
        self.assertEqual(stats.error_rate(), 0.0)
        for ms in (10.0, 20.0, 30.0, 40.0, 100.0):
            stats.record("GET", "/api/health", 200, ms, known=True)
        stats.record("POST", "/api/route", 400, 250.0, known=True)
        stats.record("POST", "/api/route", 200, 50.0, known=True)
        pct = stats.percentiles("GET /api/health")
        self.assertEqual(pct["count"], 5)
        self.assertEqual(pct["p50_ms"], 30.0)
        self.assertGreater(pct["p99_ms"], pct["p50_ms"])
        self.assertAlmostEqual(stats.error_rate("POST /api/route"), 0.5)
        self.assertAlmostEqual(stats.error_rate(), round(1 / 7, 4))
        top = stats.top_slowest(1)
        self.assertEqual(top[0]["route"], "POST /api/route")
        self.assertEqual(top[0]["max_ms"], 250.0)
        stats.reset()
        self.assertEqual(stats.total, 0)
        self.assertEqual(stats.percentiles()["count"], 0)

    def test_compression_summary_and_negotiate_reply(self):
        reply = serving.JsonReply({"items": list(range(1000))})
        summary = serving.compression_summary(reply)
        self.assertGreater(summary["raw_bytes"], summary["gzip_bytes"])
        self.assertEqual(summary["saved_bytes"], summary["raw_bytes"] - summary["gzip_bytes"])
        self.assertEqual(summary["etag"], reply.etag)
        self.assertEqual(serving.negotiate_reply(["gzip"], ["empty"], 2048, 200)["reason"], "browser_gzip")
        self.assertEqual(serving.negotiate_reply(["gzip"], [], 2048, 200)["reason"], "script_identity")
        self.assertEqual(serving.negotiate_reply(["gzip"], ["empty"], 100, 200)["reason"], "below_threshold")
        self.assertEqual(serving.negotiate_reply(["gzip;q=0"], ["empty"], 2048, 200)["reason"], "client_refused")
        self.assertEqual(serving.negotiate_reply(["gzip"], ["empty"], 2048, 304)["reason"], "empty_status")


class ServerCliAndDiagTests(unittest.TestCase):
    def run_main(self, *argv, env_file=None):
        settings = Settings({}, env_file or Path("/nonexistent/.env"))
        err, out = io.StringIO(), io.StringIO()
        with (
            patch.object(server, "settings", settings),
            patch.object(server.llm_registry, "problems", []),
            patch.object(server.decision_registry, "problems", []),
            contextlib.redirect_stderr(err),
            contextlib.redirect_stdout(out),
        ):
            try:
                code = server.main(list(argv))
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue()

    def test_routes_cli_prints_all_routes_and_pages_as_json(self):
        with patch.object(server, "LocalServer") as listen:
            code, out, _ = self.run_main("--routes", "--json")
        listen.assert_not_called()
        self.assertEqual(code, 0)
        data = json.loads(out)
        paths = {item["path"] for item in data["routes"]}
        self.assertIn("/api/route", paths)
        self.assertIn("/arena", paths)

    def test_config_cli_prints_settings_and_env_audit_without_listening(self):
        with patch.object(server, "LocalServer") as listen:
            code, out, _ = self.run_main("--config", "--json")
        listen.assert_not_called()
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertIn("settings", data)
        self.assertIn("env_audit", data)
        self.assertIn("preload", data)

    def test_diagnose_url_cli_validates_routes_hints_and_bad_paths(self):
        code, out, _ = self.run_main("--diagnose-url", "/api/route", "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["kind"], "api")
        code, out, _ = self.run_main("--diagnose-url", "/api/helth", "--json")
        self.assertEqual(code, 1)
        self.assertIn("/api/health", json.loads(out)["hint"])
        code, out, _ = self.run_main("--diagnose-url", "//evil.com", "--json")
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(out)["status"], 400)

    def test_check_fix_env_perms_tightens_mode_before_checking(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {"edges": [1]}, "error": None, "load_s": 0.1}
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("JEV_FSD_NPCS=10\n")
            env.chmod(0o644)
            with patch.object(server, "load_map", return_value=entry), patch.object(server, "LocalServer"):
                code, out, _ = self.run_main("--check", "--fix-env-perms", env_file=env)
            self.assertEqual(code, 0, out)
            self.assertTrue(envfile.permissions_ok(env))

    def test_check_all_maps_audits_all_bundled_presets(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {"edges": [1]}, "error": None, "load_s": 0.1}
        with patch.object(server, "load_map", return_value=entry), patch.object(server, "LocalServer"):
            code, out, _ = self.run_main("--check", "--all-maps", "--json")
        self.assertEqual(code, 0, out)
        report = json.loads(out)
        self.assertEqual(len(report["presets"]), 12)
        self.assertTrue(all(item["ok"] for item in report["presets"]))

    def test_api_diagnostics_includes_server_health_block(self):
        diag = server.api_diagnostics({}, {})
        health = diag["server_health"]
        self.assertIn("latency_percentiles", health)
        self.assertIn("error_rate", health)
        self.assertIn("top_slowest", health)
        self.assertTrue(health["security"]["ok"])
        json.dumps(diag, allow_nan=False)

    def test_cli_refuses_incompatible_flag_combinations(self):
        for argv in (["--check", "--routes"], ["--all-maps"], ["--fix-env-perms"], ["--json"]):
            with self.subTest(argv=argv):
                code, _, err = self.run_main(*argv)
                self.assertEqual(code, 2)
                self.assertTrue(err.strip())


if __name__ == "__main__":
    unittest.main()
