"""Second-thousand batch (08, python): diagnostics, startup and shutdown, command-line flags, logs and
the saved-snapshot listing."""

from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, Mock, patch

import helpers  # noqa: F401

import server
from jev.config import DEFAULT_BBOX, PRESET_BBOXES, Settings, closest_preset
from jev.routing import Router

SNAPSHOT = {
    "state": {},
    "questions": {"motion": {"type": "choice", "criteria": {"drive": None, "stop": None}, "instructions": "Pick"}},
}


class DiagnosticsTests(unittest.TestCase):
    def test_runtime_block_names_the_python_and_platform(self):
        reply = server.api_diagnostics({}, {})
        runtime = reply["runtime"]
        self.assertRegex(runtime["python"], r"^\d+\.\d+")
        self.assertEqual(runtime["pid"], os.getpid())
        self.assertRegex(runtime["started_at"], r"^\d{4}-\d\d-\d\dT")
        json.dumps(reply, allow_nan=False)

    def test_each_loaded_map_is_summarised_with_its_load_time_and_route_cache(self):
        router = Router(helpers.grid_pack())
        entries = {
            "k": {
                "bbox": DEFAULT_BBOX,
                "pack": {"edges": [1, 2, 3], "transit": {"routes": []}, "zones": {"zones": [1]}},
                "router": router,
                "error": None,
                "load_s": 0.25,
                "used_at": 95.0,
            },
            "bare": {"error": None, "pack": {}},
        }
        with patch.object(server, "_maps", entries), patch.object(server.time, "monotonic", return_value=100.0):
            maps = server.api_diagnostics({}, {})["maps"]
        bare, full = maps
        self.assertEqual(full["label"], "Kitsilano, Vancouver")
        self.assertEqual(
            (full["edges"], full["layers"], full["load_s"], full["idle_s"]), (3, ["transit", "zones"], 0.25, 5.0)
        )
        self.assertEqual(full["route_cache"], {"hits": 0, "misses": 0, "size": 0, "max_size": 64})
        self.assertEqual((bare["label"], bare["route_cache"], bare["idle_s"]), (None, None, None))

    def test_settings_show_values_and_sources_but_never_a_key(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("JEV_FSD_NPCS=12\nTYPESAFE_API_KEY=sk-secret-value\n")
            settings = Settings({"PORT": "9001"}, env)
            described = settings.describe()
        self.assertEqual(described["PORT"], {"value": 9001, "source": "env"})
        self.assertEqual(described["JEV_FSD_NPCS"], {"value": 12, "source": "file"})
        self.assertEqual(described["JEV_FSD_RPM"]["source"], "default")
        self.assertEqual(described["TYPESAFE_API_KEY"], {"value": "set", "source": "file"})
        self.assertNotIn("sk-secret-value", json.dumps(described))
        with patch.object(server, "settings", settings):
            self.assertEqual(server.api_diagnostics({}, {})["settings"], described)

    def test_env_file_privacy_is_reported(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            self.assertEqual(Settings({}, env).env_file_state(), {"name": ".env", "exists": False, "private": None})
            env.write_text("A=1\n")
            env.chmod(0o644)
            self.assertFalse(Settings({}, env).env_file_state()["private"])
            env.chmod(0o600)
            self.assertTrue(Settings({}, env).env_file_state()["private"])

    def test_spend_shows_the_calls_counted_in_the_last_minute(self):
        guard = server.client.guard.__class__(budget_usd=1.0, rpm=10)
        with patch.object(server.time, "monotonic", side_effect=[0.0, 1.0, 30.0]):
            guard.check()
            guard.check()
            self.assertEqual(guard.snapshot()["calls_last_minute"], 2)
        with patch("jev.client.time.monotonic", return_value=200.0):
            self.assertEqual(guard.snapshot()["calls_last_minute"], 0)


class MoreDiagnosticsTests(unittest.TestCase):
    def test_prepared_presets_are_listed_from_file_names_alone(self):
        with patch.object(server, "load_map", side_effect=AssertionError("no map load")):
            prepared = server.api_diagnostics({}, {})["prepared_maps"]
        self.assertEqual({item["id"] for item in prepared}, set(PRESET_BBOXES))
        kits = next(item for item in prepared if item["id"] == "kitsilano")
        self.assertEqual(kits["pack"], "623b012bc8b5.v6.pack.json")
        self.assertIn("transit", kits["layers"])

    def test_status_reports_the_map_load_time(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {}, "error": None, "load_s": 1.5}
        with patch.object(server, "load_map", return_value=entry):
            self.assertEqual(server.api_status({}, {})["map"]["load_s"], 1.5)

    def test_artifact_listings_give_each_file_size(self):
        with tempfile.TemporaryDirectory() as root:
            runs = Path(root) / "runs"
            runs.mkdir()
            path = runs / "20260101-000000-rules.json"
            path.write_text(json.dumps({"config": {}, "summary": {}, "results": []}))
            size = path.stat().st_size
            tapes = Path(root) / "recordings"
            tapes.mkdir()
            tape = tapes / "20260101-000000-model.json"
            tape.write_text(json.dumps({"format": server.RECORDING_FORMAT, "header": {}, "drives": {}}))
            with patch.object(server, "RUNS_DIR", runs), patch.object(server, "RECORDINGS_DIR", tapes):
                listed = server.api_bench_runs({}, {})["runs"]
                recordings = server.api_recordings({}, {})["recordings"]
            self.assertEqual(recordings[0]["bytes"], tape.stat().st_size)
        self.assertEqual(listed[0]["bytes"], size)


class PreloadTests(unittest.TestCase):
    def test_preload_names_valid_distinct_maps_other_than_the_startup_one(self):
        settings = Settings(
            {"JEV_FSD_PRELOAD": "victoria; kitsilano ;Victoria; atlantis;-79.4,43.6,-79.3,43.7"}, Path("/x/.env")
        )
        self.assertEqual(settings.preload, [PRESET_BBOXES["victoria"], (-79.4, 43.6, -79.3, 43.7)])
        self.assertIn(
            "JEV_FSD_PRELOAD names 'atlantis', which is not a map preset or W,S,E,N. Skipping it.", settings.problems()
        )
        self.assertEqual(Settings({}, Path("/x/.env")).preload, [])

    def test_too_many_maps_are_capped(self):
        names = ";".join(name for name in PRESET_BBOXES if name != "kitsilano") + ";-1,-1,-0.9,-0.9"
        settings = Settings({"JEV_FSD_PRELOAD": names}, Path("/x/.env"))
        self.assertEqual(len(settings.preload), 11)
        self.assertTrue(any("more than 11 maps" in p for p in settings.problems()))

    def test_preloading_loads_each_map_in_a_background_thread(self):
        loaded = []
        settings = Settings({"JEV_FSD_PRELOAD": "victoria;toronto"}, Path("/x/.env"))
        with (
            patch.object(server, "settings", settings),
            patch.object(server, "load_map", side_effect=lambda text: loaded.append(text)),
            patch.object(server, "log") as log,
        ):
            thread = server._start_preload()
            thread.join(5)
        self.assertTrue(thread.daemon)
        self.assertEqual(
            [server.parse_bbox(text) for text in loaded], [PRESET_BBOXES["victoria"], PRESET_BBOXES["toronto"]]
        )
        self.assertIn("preloading 2 maps", log.call_args_list[0].args[0])
        with patch.object(server, "settings", Settings({}, Path("/x/.env"))):
            self.assertIsNone(server._start_preload())

    def test_a_map_that_cannot_load_is_logged_and_the_rest_still_load(self):
        loaded = []

        def load(text):
            if not loaded:
                loaded.append("failed")
                raise ValueError("corrupt")
            loaded.append(text)

        with patch.object(server, "load_map", side_effect=load), patch.object(server, "log") as log:
            server._preload([PRESET_BBOXES["victoria"], PRESET_BBOXES["toronto"]])
        self.assertEqual(len(loaded), 2)
        self.assertIn("could not preload Old Town, Victoria (ValueError)", log.call_args_list[0].args[0])


class StartupTests(unittest.TestCase):
    def entry(self, **extra):
        pack = {name: [] for name in ("edges", "intersections", "stops", "buildings")}
        return {"bbox": DEFAULT_BBOX, "pack": {**pack, "zones": {"zones": [1]}}, "error": None, **extra}

    def serve(self, entry, side_effect=KeyboardInterrupt):
        httpd = Mock(server_port=8322, serve_forever=Mock(side_effect=side_effect))
        out = io.StringIO()
        with patch.object(server, "load_map", return_value=entry), contextlib.redirect_stdout(out):
            code = server._serve(httpd)
        return code, out.getvalue()

    def test_banner_names_the_load_time_and_the_layers(self):
        code, out = self.serve(self.entry(load_s=0.42))
        self.assertEqual(code, 0)
        self.assertIn("map Kitsilano, Vancouver: 0 edges", out)
        self.assertIn(", loaded in 0.42 s", out)
        self.assertIn("  layers zones\n", out)

    def test_stopping_prints_what_the_run_answered_and_spent(self):
        with patch.object(server._request_stats, "total", 3):
            _, out = self.serve(self.entry())
        self.assertIn("bye: 3 requests, 0 live calls, $0.0000 spent", out)

    def test_each_map_load_is_logged_with_its_time_and_size(self):
        with patch.object(server, "build_pack", return_value=helpers.grid_pack()), patch.object(server, "log") as log:
            with patch.object(server, "map_layers", return_value=()):
                entry = server._build_map(DEFAULT_BBOX)
        self.assertIsInstance(entry["load_s"], float)
        line = log.call_args.args[0]
        self.assertRegex(line, r"^map: Kitsilano, Vancouver ready in \d+\.\d\d s \(\d+ edges, 0 layers\)$")

    def test_evicting_a_cached_map_is_logged(self):
        built = {"pack": {}, "router": None, "error": None, "bbox": None}
        with (
            patch.object(server, "_maps", {}),
            patch.object(server, "MAX_CACHED_MAPS", 1),
            patch.object(server, "_build_map", side_effect=lambda bbox: dict(built, bbox=bbox)),
            patch.object(server, "log") as log,
        ):
            server.load_map("kitsilano")
            server.load_map("victoria")
            self.assertEqual(len(server._maps), 1)
        self.assertIn("unloaded the least recently used map", log.call_args.args[0])

    def test_a_readable_env_file_is_warned_about(self):
        with tempfile.TemporaryDirectory() as root:
            env = Path(root) / ".env"
            env.write_text("A=1\n")
            env.chmod(0o640)
            with patch.object(server, "settings", Settings({}, env)):
                self.assertIn("chmod 600 .env", server._env_file_warning())
            env.chmod(0o600)
            with patch.object(server, "settings", Settings({}, env)):
                self.assertIsNone(server._env_file_warning())


class FlagTests(unittest.TestCase):
    def run_main(self, *argv):
        settings = Settings({}, Path("/nonexistent/.env"))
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
            except SystemExit as exit_error:
                code = exit_error.code
        return code, settings, out.getvalue(), err.getvalue()

    def test_flags_override_the_port_map_and_quiet_settings(self):
        httpd = MagicMock(server_port=9100)
        with (
            patch.object(server, "LocalServer", return_value=httpd) as listen,
            patch.object(server, "_serve", return_value=0),
        ):
            code, settings, _, _ = self.run_main("--port", "9100", "--map", "Victoria", "--quiet")
        self.assertEqual(code, 0)
        self.assertEqual(listen.call_args.args[0], ("127.0.0.1", 9100))
        self.assertEqual((settings.port, settings.bbox, settings.quiet), (9100, PRESET_BBOXES["victoria"], True))

    def test_bad_flags_are_refused_before_listening(self):
        with patch.object(server, "LocalServer") as listen:
            for argv in (["--port", "0"], ["--port", "8a"], ["--map", "atlantis"], ["--prot", "1"]):
                with self.subTest(argv=argv):
                    code, _, _, err = self.run_main(*argv)
                    self.assertEqual(code, 2)
                    self.assertIn("usage: openstreetdrive", err)
        listen.assert_not_called()

    def test_version_flag_prints_the_release(self):
        code, _, out, _ = self.run_main("--version")
        self.assertEqual((code, out.strip()), (0, "Jev FSD %s" % server.VERSION))

    def test_main_without_arguments_ignores_the_test_runner_argv(self):
        with patch.object(server.sys, "argv", ["unittest", "--verbose"]), patch.object(server, "LocalServer") as listen:
            listen.side_effect = OSError(98, "in use")
            code, _, _, _ = self.run_main()
        self.assertEqual(code, 1)

    def test_check_reports_problems_without_listening(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {"edges": [1]}, "error": None, "load_s": 0.1}
        with patch.object(server, "load_map", return_value=entry), patch.object(server, "LocalServer") as listen:
            code, _, out, _ = self.run_main("--check")
            self.assertEqual(code, 0, out)
            self.assertIn("map Kitsilano, Vancouver: 1 edges, loaded in 0.10 s", out)
            self.assertTrue(out.rstrip().endswith("ok"))
            fallback = dict(entry, error="offline")
            with patch.object(server, "load_map", return_value=fallback):
                code, _, out, _ = self.run_main("--check")
        listen.assert_not_called()
        self.assertEqual(code, 1)
        self.assertIn("problem: The startup map fell back to the synthetic grid.", out)

    def test_check_audits_the_startup_maps_prepared_files(self):
        self.assertEqual(server._startup_audit(), [])  # (the bundled Kitsilano files pass)
        broken = MagicMock()
        broken.artifacts = [
            MagicMock(file="x.v6.pack.json", status="invalid", issues=[MagicMock(path="$.edges[0]", message="bad")]),
            MagicMock(file="x.zones.v1.json", status="ok", issues=[]),
        ]
        with patch("jev.osm.audit.audit_map", return_value=broken):
            self.assertEqual(
                server._startup_audit(),
                ["map file x.v6.pack.json is invalid ($.edges[0] bad); run uv run scripts/fetch_map.py --audit"],
            )
        with patch.object(server, "settings", Settings({"JEV_FSD_BBOX": "-1,-1,-0.99,-0.99"}, Path("/x/.env"))):
            self.assertEqual(server._startup_audit(), [])  # (an unprepared custom box has nothing to audit)

    def test_check_can_report_as_json(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {"edges": [1, 2]}, "error": None, "load_s": 0.2}
        with patch.object(server, "load_map", return_value=entry), patch.object(server, "LocalServer") as listen:
            code, _, out, _ = self.run_main("--check", "--json")
        listen.assert_not_called()
        self.assertEqual(code, 0)
        report = json.loads(out)
        self.assertEqual(
            report["map"], {"label": "Kitsilano, Vancouver", "edges": 2, "load_s": 0.2, "synthetic": False}
        )
        self.assertEqual((report["ok"], report["problems"]), (True, []))
        self.assertEqual(self.run_main("--json")[0], 2)

    def test_check_counts_settings_problems(self):
        entry = {"bbox": DEFAULT_BBOX, "pack": {"edges": []}, "error": None}
        bad = Settings({"JEV_FSD_NPCS": "many"}, Path("/nonexistent/.env"))
        out = io.StringIO()
        with patch.object(server, "settings", bad), patch.object(server, "load_map", return_value=entry):
            with (
                patch.object(server.llm_registry, "problems", []),
                patch.object(server.decision_registry, "problems", []),
                contextlib.redirect_stdout(out),
            ):
                self.assertEqual(server._check(), 1)
        self.assertIn("JEV_FSD_NPCS must be an integer", out.getvalue())
        self.assertIn("1 problem", out.getvalue())


class SuggestionTests(unittest.TestCase):
    def test_near_miss_presets_get_a_suggestion(self):
        self.assertEqual(closest_preset("kitsilan"), "kitsilano")
        self.assertEqual(closest_preset("Mount Plesant"), "mount_pleasant")
        self.assertEqual(closest_preset("quebec"), "quebec_city")
        for text in ("-123.1,49.2,-123.0,49.3", "", "zzzz", None, 3):
            with self.subTest(text=text):
                self.assertIsNone(closest_preset(text))

    def test_settings_and_requests_name_the_suggestion(self):
        problems = Settings({"JEV_FSD_BBOX": "torronto"}, Path("/nonexistent/.env")).problems()
        self.assertIn(
            "JEV_FSD_BBOX must be a map preset or W,S,E,N in degrees. Did you mean toronto? Using Kitsilano.", problems
        )
        with self.assertRaises(server.BadRequest) as caught:
            server.api_map({}, {"map": ["edmonten"]})
        self.assertIn("(did you mean edmonton?)", str(caught.exception))
        with self.assertRaises(server.BadRequest) as caught:
            server.api_map({}, {"map": ["1,2,3"]})
        self.assertNotIn("did you mean", str(caught.exception))


class SnapshotListingTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.multiple(server, PROJECT_ROOT=self.root, SNAPSHOTS_DIR=self.root / "snapshots"))

    def save(self, name, **extra):
        return server.api_snapshot_save({**SNAPSHOT, "name": name, **extra}, {})

    def test_saved_snapshots_are_listed_newest_first_with_their_expectations(self):
        self.save("older", expect={"motion": "stop"})
        older = self.root / "snapshots" / "older.json"
        os.utime(older, ns=(time.time_ns() - 10**10,) * 2)
        self.save("newer")
        (self.root / "snapshots" / "broken.json").write_text("{")
        listing = server.api_snapshots({}, {})["snapshots"]
        self.assertEqual([item["name"] for item in listing], ["newer", "older"])
        self.assertEqual(listing[1]["questions"], ["motion"])
        self.assertEqual(listing[1]["expect"], {"motion": "stop"})
        self.assertEqual(len(server.api_snapshots({}, {"limit": ["1"]})["snapshots"]), 1)

    def test_one_snapshot_is_returned_in_full_and_a_missing_one_is_not_found(self):
        self.save("red")
        self.assertEqual(server.api_snapshots({}, {"name": ["red.json"]})["questions"], SNAPSHOT["questions"])
        with self.assertRaises(server.NotFound):
            server.api_snapshots({}, {"name": ["blue"]})
        with self.assertRaises(server.BadRequest):
            server.api_snapshots({}, {"name": ["../red"]})
        self.assertEqual(
            server.api_snapshots({}, {}),
            {"snapshots": [server._snapshot_listing(self.root / "snapshots" / "red.json")]},
        )

    def test_an_empty_directory_lists_nothing(self):
        self.assertEqual(server.api_snapshots({}, {}), {"snapshots": []})

    def test_the_save_reply_notes_expectations_that_can_never_fail(self):
        reply = self.save("never", expect={"motion": "stop"})
        self.assertNotIn("notes", reply)
        vector = {"type": "choice", "criteria": {"a": None, "b": None}, "instructions": "x" * 4001}
        reply = server.api_snapshot_save(
            {
                "state": {},
                "questions": {**SNAPSHOT["questions"], "vector": vector},
                "expect": {"vector_not_in": ["z"], "vector_in": ["a", "q"]},
            },
            {},
        )
        self.assertEqual(
            reply["notes"],
            [
                "vector_not_in names no asked option, so it can never fail",
                "vector_in also names q, which is not asked",
                "vector instructions are 4001 characters, over the 4000 budget",
            ],
        )


if __name__ == "__main__":
    unittest.main()
