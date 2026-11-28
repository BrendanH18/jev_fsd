"""Five-hundred batch (09, python): settings, the map tools, the OSM download and the offline audit."""

from __future__ import annotations

import contextlib
import copy
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import helpers  # noqa: F401

import jev
from jev import maps
from jev.config import DEFAULT_BBOX, MAPS_DIR, PRESET_BBOXES, Settings, parse_bbox, preset_key
from jev.decide import InvalidRequest, validate_expect
from jev.osm import audit as map_audit
from jev.osm import cache, fetch
from jev.osm.audit import Artifact, References, check_pack
from jev.osm.audit_report import render
from jev.osm.cache import decode_json, write_json
from jev.osm.pack import pack_path
from scripts import fetch_map, migrate_packs, verify_jev
from test_map_tools import BBOX, OSM

FIXTURE = verify_jev.FIXTURES_DIR / "mid_block_at.json"


def run(main, *args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = main([*args])
        except SystemExit as exit_error:
            code = exit_error.code
    return code, out.getvalue(), err.getvalue()


class SettingsTests(unittest.TestCase):
    def settings(self, **environ):
        return Settings(environ, Path("/nonexistent/.env"))

    def test_presets_accept_how_people_write_them(self):
        for text in ("Mount Pleasant", "mount-pleasant", " MOUNT_PLEASANT ", "mount  pleasant"):
            with self.subTest(text=text):
                self.assertEqual(parse_bbox(text), PRESET_BBOXES["mount_pleasant"])
        self.assertEqual(preset_key("Québec City"), "québec_city")
        self.assertIsNone(parse_bbox("quebec-cty"))
        self.assertEqual(self.settings(JEV_FSD_BBOX="Quebec City").bbox, PRESET_BBOXES["quebec_city"])

    def test_oversized_bbox_is_reported(self):
        problems = self.settings(JEV_FSD_BBOX="-124,48,-123,49").problems()
        self.assertTrue(any("more than 0.25 square degrees" in p for p in problems))
        self.assertEqual(self.settings(JEV_FSD_BBOX="-123.5,49,-123,49.5").problems(), [])
        self.assertEqual(self.settings(JEV_FSD_BBOX="kitsilano").problems(), [])

    def test_unrecognised_quiet_value_is_reported(self):
        settings = self.settings(JEV_FSD_QUIET="maybe")
        self.assertTrue(settings.quiet)
        self.assertTrue(any("JEV_FSD_QUIET" in p for p in settings.problems()))
        for value in ("1", "TRUE", " off ", "no", "Yes"):
            with self.subTest(value=value):
                self.assertEqual(self.settings(JEV_FSD_QUIET=value).problems(), [])


class VerifyJevTests(unittest.TestCase):
    def write(self, directory, name, snap):
        path = Path(directory) / name
        path.write_text(json.dumps(snap) if not isinstance(snap, str) else snap, encoding="utf-8")
        return path

    def test_expectation_validator_accepts_every_committed_case(self):
        for path in sorted(verify_jev.FIXTURES_DIR.glob("*.json")):
            with self.subTest(case=path.name):
                validate_expect(json.loads(path.read_text(encoding="utf-8")).get("expect"))
        self.assertEqual(validate_expect(None), {})
        with self.assertRaises(InvalidRequest):
            validate_expect(["motion"])

    def test_unknown_options_are_refused(self):
        code, _, err = run(verify_jev.main, "verify_jev", "--ofline", str(FIXTURE))
        self.assertEqual(code, 2)
        self.assertIn("--ofline", err)

    def test_misspelt_expectation_fails_offline(self):
        snap = json.loads(FIXTURE.read_text())
        snap["expect"] = {"vector_inn": ["keep_lane_hold"]}
        with tempfile.TemporaryDirectory() as directory:
            path = self.write(directory, "typo.json", snap)
            code, out, _ = run(verify_jev.main, "verify_jev", "--offline", str(path))
        self.assertEqual(code, 1)
        self.assertIn("unknown field vector_inn", out)

    def test_directory_arguments_expand_to_their_snapshots(self):
        snap = json.loads(FIXTURE.read_text())
        with tempfile.TemporaryDirectory() as directory:
            for name in ("b.json", "a.json"):
                self.write(directory, name, snap)
            self.write(directory, "notes.txt", "not a snapshot")
            code, out, _ = run(verify_jev.main, "verify_jev", "--offline", directory)
        self.assertEqual(code, 0)
        self.assertLess(out.index("a.json"), out.index("b.json"))
        self.assertIn("2 snapshot(s), 0 invalid", out)

    def test_repeated_fields_and_bad_files_are_reported_not_raised(self):
        with tempfile.TemporaryDirectory() as directory:
            repeated = self.write(directory, "repeated.json", '{"state": {}, "state": {}}')
            broken = self.write(directory, "broken.json", "{")
            missing = Path(directory) / "missing.json"
            code, out, _ = run(verify_jev.main, "verify_jev", "--offline", str(repeated), str(broken), str(missing))
        self.assertEqual(code, 1)
        self.assertIn("duplicate field 'state'", out)
        self.assertEqual(out.count("INVALID"), 3)

    def test_live_run_calls_no_model_while_a_snapshot_is_invalid(self):
        snap = json.loads(FIXTURE.read_text())
        with tempfile.TemporaryDirectory() as directory:
            good = self.write(directory, "good.json", snap)
            bad = self.write(directory, "bad.json", dict(snap, expect={"motion": 3}))
            with patch.object(verify_jev, "JevClient", side_effect=AssertionError("live client")):
                code, out, _ = run(verify_jev.main, "verify_jev", str(good), str(bad))
        self.assertEqual(code, 1)
        self.assertIn("No model was called", out)

    def test_live_run_uses_the_preflighted_snapshots(self):
        snap = json.loads(FIXTURE.read_text())
        client = Mock(configured=True)
        client.system_one.side_effect = verify_jev.JevError("offline test", status=503)
        with tempfile.TemporaryDirectory() as directory:
            path = self.write(directory, "good.json", snap)
            with patch.object(verify_jev, "JevClient", return_value=client):
                code, out, _ = run(verify_jev.main, "verify_jev", str(path))
        self.assertEqual(code, 1)
        self.assertEqual(client.system_one.call_args.args, (snap["state"], snap["questions"]))
        self.assertIn("ERROR offline test", out)


class FetchMapToolTests(unittest.TestCase):
    def test_list_shows_presets_and_prepared_files_without_building(self):
        with patch.object(fetch_map, "build_pack", side_effect=AssertionError("build")):
            code, out, _ = run(fetch_map.main, "fetch_map.py", "--list", "--maps-dir", str(MAPS_DIR))
        self.assertEqual(code, 0)
        lines = out.splitlines()
        self.assertEqual([line.split()[0] for line in lines], list(PRESET_BBOXES))
        kitsilano = lines[0]
        self.assertIn(" pack ", kitsilano)
        self.assertIn("crossings", kitsilano)
        with tempfile.TemporaryDirectory() as directory:
            code, out, _ = run(fetch_map.main, "fetch_map.py", "--list", "--maps-dir", directory)
        self.assertTrue(all("no pack  no layers" in line for line in out.splitlines()))

    def test_list_refuses_build_options(self):
        code, _, err = run(fetch_map.main, "fetch_map.py", "--list", "kitsilano")
        self.assertEqual(code, 2)
        self.assertIn("--list takes only --maps-dir", err)

    def test_missing_osm_file_is_refused_before_building(self):
        with patch.object(fetch_map, "build_pack", side_effect=AssertionError("build")):
            code, _, err = run(fetch_map.main, "fetch_map.py", "kitsilano", "--osm-file", "/nonexistent/x.osm")
        self.assertEqual(code, 2)
        self.assertIn("--osm-file must name an existing", err)

    def test_unknown_area_lists_the_presets(self):
        code, _, err = run(fetch_map.main, "fetch_map.py", "kitislano")
        self.assertEqual(code, 2)
        self.assertIn("saskatoon", err)

    def test_audit_names_a_spelled_out_preset_by_its_id(self):
        code, out, _ = run(
            fetch_map.main, "fetch_map.py", "--audit", "--json", "Mount Pleasant", "--maps-dir", str(MAPS_DIR)
        )
        self.assertEqual(code, 0)
        self.assertEqual([item["area"] for item in json.loads(out)["maps"]], ["mount_pleasant"])

    def test_migration_names_an_unknown_line_edge(self):
        pack = {
            "pack_version": migrate_packs.FROM_VERSION,
            "edges": [],
            "intersections": [],
            "stops": [{"id": "st1", "edge": "e404", "s_line": 3.0}],
        }
        with self.assertRaisesRegex(ValueError, "stop line refers to unknown edge 'e404'"):
            migrate_packs.migrate(pack)


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.maps = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def test_extract_without_streets_is_not_cached(self):
        empty = b'<?xml version="1.0"?><osm><node id="1" lat="49.26" lon="-123.16"/></osm>'
        http = Mock(side_effect=[empty, empty, OSM])
        sleep = Mock()
        path = fetch.fetch_osm_xml(BBOX, self.maps, http=http, sleep=sleep)
        self.assertEqual(path.read_bytes(), OSM)
        self.assertEqual(http.call_count, 3)  # one attempt per source, no backoff
        sleep.assert_not_called()

    def test_only_empty_extracts_fail_without_caching(self):
        http = Mock(return_value=b"<osm/>")
        with self.assertRaisesRegex(fetch.FetchError, "holds no streets"):
            fetch.fetch_osm_xml(BBOX, self.maps, http=http, sleep=Mock())
        self.assertEqual(http.call_count, 3)
        self.assertFalse(fetch.cache_path(self.maps, BBOX).exists())

    def test_user_agent_names_this_release(self):
        self.assertTrue(fetch.USER_AGENT.startswith("jev-fsd/%s " % jev.VERSION))

    def test_map_files_reach_the_disk_before_publication(self):
        target = self.maps / "layer.json"
        with patch.object(cache.os, "fsync", wraps=cache.os.fsync) as fsync:
            write_json(target, {"ok": True})
        fsync.assert_called_once()
        self.assertEqual(decode_json(target.read_bytes()), {"ok": True})

    def test_map_preview_uses_the_strict_map_decoder(self):
        good = {
            "pack_version": maps.PACK_VERSION,
            "edges": [],
            "intersections": [],
            "stops": [],
            "buildings": [],
            "extent": [0, 0, 1, 1],
        }
        path = self.maps / "preview.json"
        path.write_text(json.dumps(good))
        self.assertIsNotNone(maps._pack_metadata(path))
        path.write_text(json.dumps(good)[:-1] + ', "edges": []}')
        self.assertIsNone(maps._pack_metadata(path))


class AuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack = decode_json(pack_path(MAPS_DIR, DEFAULT_BBOX).read_bytes())

    def issues(self, pack):
        artifact = Artifact("pack", "pack", "ok")
        check_pack(artifact, pack, DEFAULT_BBOX, References(pack))
        return [(issue.path, issue.message) for issue in artifact.issues]

    def test_bundled_pack_passes_the_new_checks(self):
        self.assertEqual(self.issues(copy.deepcopy(self.pack)), [])
        self.assertEqual(map_audit._outside_main_network(self.pack["edges"]), set())

    def test_edge_length_must_match_its_points(self):
        pack = copy.deepcopy(self.pack)
        pack["edges"][3]["length"] += 2.0
        found = [p for p, m in self.issues(pack) if m.startswith("length disagrees with the edge's points")]
        self.assertEqual(found, ["$.edges[3].length"])

    def test_signal_approach_must_end_at_the_signal(self):
        pack = copy.deepcopy(self.pack)
        signal = pack["intersections"][0]
        signal["vertices"] = [v for v in signal["vertices"] if v != pack_edge(pack, signal["approaches"][0])["to"]]
        messages = [m for _, m in self.issues(pack)]
        self.assertIn("approach edge does not end at one of the signal's vertices", messages)

    def test_roundabout_edges_must_name_their_ring(self):
        pack = copy.deepcopy(self.pack)
        ring = next((r for r in pack.get("roundabouts", []) if r["edges"]), None)
        if ring is None:
            self.skipTest("Kitsilano has no roundabout")
        edge = next(e for e in pack["edges"] if e["id"] == ring["edges"][0])
        edge.pop("ring")
        messages = [m for _, m in self.issues(pack)]
        self.assertIn("roundabout edge does not name this roundabout as its ring", messages)

    def test_dead_end_edge_outside_the_network_is_reported(self):
        pack = copy.deepcopy(self.pack)
        first = pack["edges"][0]
        pack["nodes"].append({"id": "n-spur", "x": first["pts"][0][0] + 5, "y": first["pts"][0][1] + 5})
        spur = dict(copy.deepcopy(first), id="e-spur", to="n-spur")
        pack["edges"].append(spur)
        pack["stats"]["edges"] += 1
        pack["stats"]["vertices"] += 1
        messages = [(p, m) for p, m in self.issues(pack) if "strongly connected" in m]
        self.assertEqual(messages, [("$.edges[%d]" % (len(pack["edges"]) - 1), messages[0][1])])

    def test_text_report_counts_files_and_issues(self):
        audit = map_audit.MapAudit(
            "sample",
            DEFAULT_BBOX,
            [
                Artifact("a.json", "pack", "invalid", issues=[map_audit.Issue("$", "x")]),
                Artifact("b.json", "zones", "ok"),
            ],
        )
        output, ok = render([audit])
        self.assertFalse(ok)
        self.assertEqual(output.splitlines()[0], "sample FAIL (2 files, 1 issue)")


def pack_edge(pack, approach):
    return next(e for e in pack["edges"] if e["id"] == approach["edge"])


if __name__ == "__main__":
    unittest.main()
