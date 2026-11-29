"""Five-hundred batch (09, python): server replies, saved artifacts and the empty-route explanations."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import helpers  # noqa: F401

import server
from jev.config import PRESET_BBOXES, Settings
from jev.routing import Router

POSITION = {"x": 4.5, "y": 8.0, "heading": 0.2}
ROUTE = {"from": POSITION, "to": {"x": 20, "y": 45}}
SNAPSHOT = {
    "state": {},
    "questions": {"motion": {"type": "choice", "criteria": {"drive": None}, "instructions": "Choose the motion"}},
}


def line_pack(restrictions=None):
    """Three one-way edges in a row, a -> b -> c, along y = 0 (100 m each)."""
    edges, lanes = [], []
    for i, eid in enumerate("abc"):
        pts = [[100.0 * i, 0.0], [100.0 * (i + 1), 0.0]]
        edges.append(
            {
                "id": eid,
                "from": "n%d" % i,
                "to": "n%d" % (i + 1),
                "pts": pts,
                "length": 100.0,
                "limit": 10.0,
                "lanes": 1,
                "name": "Street " + eid,
            }
        )
        lanes.append({"edge": eid, "idx": 0, "pts": pts})
    pack = {"edges": edges, "lanes": lanes, "extent": [0, -50, 300, 50]}
    if restrictions is not None:
        pack["restrictions"] = {"restrictions": restrictions}
    return pack


class ArtifactReplyTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(
            patch.multiple(
                server,
                PROJECT_ROOT=self.root,
                RUNS_DIR=self.root / "runs",
                RECORDINGS_DIR=self.root / "recordings",
                SNAPSHOTS_DIR=self.root / "snapshots",
                RESULTS_FILE=self.root / "results.json",
            )
        )

    def test_missing_named_artifacts_are_not_found(self):
        for call in (
            lambda: server.api_bench_runs({}, {"name": ["20990101-000000-rules"]}),
            lambda: server.api_recordings({}, {"name": ["20990101-000000-model"]}),
            lambda: server.api_results({}, {}),
        ):
            with self.assertRaises(server.NotFound) as caught:
                call()
            self.assertEqual(caught.exception.status, 404)

    def test_unreadable_run_stays_a_bad_request(self):
        (self.root / "runs").mkdir()
        (self.root / "runs" / "broken.json").write_text("{")
        with self.assertRaises(server.BadRequest) as caught:
            server.api_bench_runs({}, {"name": ["broken"]})
        self.assertNotIsInstance(caught.exception, server.NotFound)
        self.assertEqual(caught.exception.status, 400)

    def test_http_reply_uses_the_not_found_status(self):
        handler = object.__new__(server.Handler)
        handler._send = Mock()
        handler._dispatch = Mock(side_effect=server.NotFound("No run named x"))
        handler._handle("GET")
        self.assertEqual(handler._send.call_args.args, (404, {"error": "No run named x"}))

    def test_run_name_may_carry_its_file_suffix(self):
        saved = server.api_bench_save({"config": {"brain": "rules"}, "summary": {}, "results": []}, {})
        by_stem = server.api_bench_runs({}, {"name": [saved["name"]]})
        by_file = server.api_bench_runs({}, {"name": [saved["name"] + ".json"]})
        self.assertEqual(by_stem, by_file)
        with self.assertRaisesRegex(server.BadRequest, "Invalid run name"):
            server.api_bench_runs({}, {"name": [".json.json"]})

    def test_snapshot_reply_names_the_saved_file(self):
        first = server.api_snapshot_save(dict(SNAPSHOT, name="red light"), {})
        second = server.api_snapshot_save(dict(SNAPSHOT, name="red light"), {})
        self.assertEqual(first["name"], "redlight")
        self.assertNotEqual(second["name"], first["name"])
        self.assertTrue(second["saved"].endswith(second["name"] + ".json"))

    def test_snapshot_expectations_are_checked_before_saving(self):
        for expect, message in (
            ({"vector_inn": ["a"]}, "unknown field vector_inn"),
            ({"motion": "stop", "motion_min_p": 1.5}, "probability"),
            ({"motion_min_p": 0.5}, "needs expect.motion"),
            ({"vector_not_in": []}, "non-empty list"),
            ({"motion_absent": "yes"}, "true or false"),
            ({"motion": "stop", "motion_absent": True}, "absent"),
        ):
            with self.subTest(expect=expect), self.assertRaisesRegex(server.BadRequest, message):
                server.api_snapshot_save(dict(SNAPSHOT, expect=expect), {})
        self.assertFalse((self.root / "snapshots").exists())
        saved = server.api_snapshot_save(dict(SNAPSHOT, expect={"motion": "drive", "motion_min_p": 0.6}), {})
        data = json.loads((self.root / saved["saved"]).read_text())
        self.assertEqual(data["expect"], {"motion": "drive", "motion_min_p": 0.6})


class RouteReplyTests(unittest.TestCase):
    def test_route_and_drive_requests_need_a_boolean_synthetic_flag(self):
        for endpoint in (server.api_route, server.api_drives):
            for flag in ("true", 1, None, []):
                with (
                    self.subTest(endpoint=endpoint.__name__, flag=flag),
                    patch.object(server, "load_map") as load,
                    self.assertRaisesRegex(server.BadRequest, "synthetic must be a boolean"),
                ):
                    endpoint(dict(ROUTE, synthetic=flag), {})
                load.assert_not_called()

    def test_a_found_route_reply_has_no_reason(self):
        reply = server.api_route(dict(ROUTE, synthetic=True), {})
        self.assertTrue(reply["routes"])
        self.assertNotIn("reason", reply)

    def test_an_empty_route_reply_says_why(self):
        far = {"x": 1e6, "y": 1e6}
        reply = server.api_route({"from": far, "to": {"x": 20, "y": 45}, "synthetic": True}, {})
        self.assertEqual(reply["routes"], [])
        self.assertIn("start is not within 60 m", reply["reason"])
        reply = server.api_route({"from": POSITION, "to": far, "synthetic": True}, {})
        self.assertIn("destination is not within 60 m", reply["reason"])

    def test_router_reasons_cover_closures_restrictions_and_one_way_streets(self):
        start = {"x": 10.0, "y": 0.0, "heading": 0.0}
        router = Router(line_pack())
        self.assertEqual(router.routes(start, {"x": 150.0, "y": 0.0}, avoid=["b"]), [])
        self.assertEqual(
            router.no_route_reason(start, {"x": 150.0, "y": 0.0}, avoid=["b"]),
            "the destination is only on closed streets",
        )
        self.assertEqual(
            router.no_route_reason(start, {"x": 250.0, "y": 0.0}, avoid=["b"]),
            "closed streets cut off every way to the destination",
        )
        self.assertIn("one-way", router.no_route_reason({"x": 250.0, "y": 0.0}, {"x": 50.0, "y": 0.0}))
        banned = Router(line_pack([{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}]))
        self.assertEqual(banned.routes(start, {"x": 250.0, "y": 0.0}, restrictions=True), [])
        self.assertTrue(banned.routes(start, {"x": 250.0, "y": 0.0}))
        self.assertIn("turn restrictions", banned.no_route_reason(start, {"x": 250.0, "y": 0.0}, restrictions=True))

    def test_reason_leaves_later_routes_unchanged(self):
        router = Router(line_pack([{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}]))
        start, goal = {"x": 10.0, "y": 0.0, "heading": 0.0}, {"x": 250.0, "y": 0.0}
        before = router.routes(start, goal)
        router.no_route_reason(start, goal, restrictions=True, avoid=["b"])
        self.assertEqual(router.routes(start, goal), before)

    def test_empty_drive_suggestions_say_why(self):
        router = Router(line_pack())
        with patch.object(server, "_routing_router", return_value=router):
            reply = server.api_drives({"from": {"x": 1e5, "y": 1e5, "heading": 0}}, {})
            self.assertEqual(reply, {"drives": [], "reason": "the car is not within 60 m of a drivable lane"})
            reply = server.api_drives({"from": {"x": 10, "y": 0, "heading": 0}}, {})
            self.assertEqual(reply["drives"], [])
            self.assertIn("250 m to 1.9 km", reply["reason"])


class StatusReplyTests(unittest.TestCase):
    def test_diagnostics_list_fallback_maps_and_setting_problems(self):
        entries = {
            "a": {"error": None, "pack": {}},
            "b": {"error": "offline", "retry_at": 130.0, "pack": {}},
        }
        settings = Settings({"JEV_FSD_NPCS": "lots"}, Path("/nonexistent/.env"))
        with (
            patch.object(server, "_maps", entries),
            patch.object(server, "settings", settings),
            patch.object(server.time, "monotonic", return_value=100.0),
        ):
            reply = server.api_diagnostics({}, {})
        self.assertEqual(reply["map_fallbacks"], [{"bbox": "b", "error": "offline", "retry_in_s": 30.0}])
        self.assertEqual(reply["settings_problems"], settings.problems())
        self.assertTrue(any("JEV_FSD_NPCS" in problem for problem in reply["settings_problems"]))
        json.dumps(reply, allow_nan=False)

    def test_status_lists_the_loaded_map_layers(self):
        entry = {"bbox": PRESET_BBOXES["kitsilano"], "pack": {"transit": {"routes": []}, "zones": {}}, "error": None}
        with patch.object(server, "load_map", return_value=entry):
            reply = server.api_status({}, {})
        self.assertEqual(reply["map"]["layers"], ["transit"])

    def test_map_catalog_names_the_default_preset(self):
        with patch.object(server, "settings", Settings({"JEV_FSD_BBOX": "Mount Pleasant"}, Path("/none/.env"))):
            self.assertEqual(server.api_maps({}, {})["default"], "mount_pleasant")
        with patch.object(server, "settings", Settings({"JEV_FSD_BBOX": "-1,-1,-0.99,-0.99"}, Path("/none/.env"))):
            self.assertEqual(server.api_maps({}, {})["default"], "custom")

    def test_startup_banner_names_the_map(self):
        httpd = Mock(server_port=8322, serve_forever=Mock(side_effect=KeyboardInterrupt))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(server._serve(httpd), 0)
        self.assertIn("map Kitsilano, Vancouver:", out.getvalue())


if __name__ == "__main__":
    unittest.main()
