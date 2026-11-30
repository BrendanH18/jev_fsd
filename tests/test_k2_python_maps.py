"""Second-thousand batch (08, python): map catalog fields, fetch_map.py's --stats, --route-check and
--list --json, the new cross-record audit checks, the audit report and the OSM download's waits."""

from __future__ import annotations

import contextlib
import copy
import io
import json
import tempfile
import unittest
import urllib.error
from email.message import Message
from pathlib import Path
from unittest.mock import Mock, patch

import helpers  # noqa: F401

import server
from jev import maps
from jev.config import DEFAULT_BBOX, MAPS_DIR, PRESET_BBOXES
from jev.osm import audit as map_audit
from jev.osm import fetch
from jev.osm.audit import Artifact, MapAudit, References, check_layer, check_pack
from jev.osm.audit_report import MAX_TEXT_ISSUES, render
from jev.osm.audit_schema import Issue
from jev.osm.cache import decode_json
from jev.osm.fetch import cache_key
from jev.osm.pack import pack_path
from scripts import fetch_map
from test_map_tools import BBOX, OSM


def run(*args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = fetch_map.main(["fetch_map.py", *args])
        except SystemExit as exit_error:
            code = exit_error.code
    return code, out.getvalue(), err.getvalue()


def layer(name):
    key = cache_key(DEFAULT_BBOX)
    return decode_json((MAPS_DIR / f"{key}.{name}.v1.json").read_bytes())


class CatalogTests(unittest.TestCase):
    def test_each_preset_lists_its_layers_on_disk_and_its_area(self):
        items = {item["id"]: item for item in maps.catalog(MAPS_DIR)}
        kits = items["kitsilano"]
        self.assertIn("transit", kits["layers"])
        self.assertIn("restrictions", kits["layers"])
        self.assertEqual(kits["layers"], [name for name, _ in server.map_layers() if name in kits["layers"]])
        self.assertAlmostEqual(kits["area_km2"], 1.62, delta=0.05)  # (0.02 x 0.01 degrees at 49 N)
        self.assertEqual(sorted(i["id"] for i in items.values() if "rail" in i["layers"]), ["edmonton", "kitsilano"])

    def test_each_prepared_map_gives_its_pack_size(self):
        items = {item["id"]: item for item in maps.catalog(MAPS_DIR)}
        self.assertEqual(items["victoria"]["pack_bytes"], pack_path(MAPS_DIR, PRESET_BBOXES["victoria"]).stat().st_size)

    def test_an_unprepared_preset_has_no_layers(self):
        with tempfile.TemporaryDirectory() as root:
            for item in maps.catalog(Path(root)):
                self.assertIsNone(item["pack_bytes"])
                self.assertEqual(item["layers"], [])
                self.assertGreater(item["area_km2"], 0)

    def test_the_catalog_layer_list_follows_the_server_layer_order(self):
        self.assertEqual([name for name, _ in maps.LAYER_FILES], [name for name, _ in server.map_layers()])

    def test_areas_use_the_globe_not_the_degrees(self):
        equator = maps.bbox_area_km2((0.0, 0.0, 1.0, 1.0))
        north = maps.bbox_area_km2((0.0, 60.0, 1.0, 61.0))
        self.assertAlmostEqual(equator, 12364, delta=5)
        self.assertAlmostEqual(north / equator, 0.4924, delta=0.002)


class ToolTests(unittest.TestCase):
    def test_stats_report_street_totals_and_layer_counts_without_writing(self):
        code, out, err = run("kitsilano", "--stats")
        self.assertEqual((code, err), (0, ""))
        self.assertRegex(out, r"^map 623b012bc8b5: \d+\.\d{3} km2, \d+ nodes, \d+ edges, \d+ lanes")
        self.assertIn("signals", out)
        self.assertRegex(out, r"transit +\d+ routes, \d+ stops")
        code, out, _ = run("kitsilano", "--stats", "--json")
        data = json.loads(out)["kitsilano"]
        pack = decode_json(pack_path(MAPS_DIR, DEFAULT_BBOX).read_bytes())
        self.assertEqual(
            (data["edges"], data["signals"], data["buildings"]),
            (len(pack["edges"]), len(pack["intersections"]), len(pack["buildings"])),
        )
        self.assertLess(data["street_km"], data["directed_km"])
        self.assertAlmostEqual(sum(data["km_by_class"].values()), data["directed_km"], delta=0.05)
        self.assertIsNotNone(data["layers"]["rail"])  # (Kitsilano's rail layer holds its level crossings)
        self.assertIsNone(json.loads(run("victoria", "--stats", "--json")[1])["victoria"]["layers"]["rail"])
        self.assertGreater(data["layers"]["crossings"]["crosswalks"], 0)

    def test_stats_cover_every_preset_at_once(self):
        code, out, _ = run("--all", "--stats", "--json")
        self.assertEqual(code, 0)
        self.assertEqual(set(json.loads(out)), set(PRESET_BBOXES))

    def test_stats_refuse_build_options_and_name_a_missing_pack(self):
        for args in (
            ("kitsilano", "--stats", "--force"),
            ("kitsilano", "--stats", "--transit"),
            ("--stats", "--route-check"),
        ):
            with self.subTest(args=args):
                self.assertEqual(run(*args)[0], 2)
        with tempfile.TemporaryDirectory() as root:
            code, _, err = run("kitsilano", "--stats", "--maps-dir", root)
        self.assertEqual(code, 1)
        self.assertIn("no prepared pack 623b012bc8b5.v6.pack.json", err)

    def test_stats_name_a_file_that_decodes_but_is_not_map_data(self):
        key = cache_key(PRESET_BBOXES["victoria"])
        pack_name = pack_path(MAPS_DIR, PRESET_BBOXES["victoria"]).name
        layer = next(p for p in sorted(MAPS_DIR.glob(key + ".*.json")) if p.name != pack_name)
        for broken, message in ((layer.name, "not a "), (pack_name, "not a map pack")):
            with self.subTest(broken=broken), tempfile.TemporaryDirectory() as root:
                for path in MAPS_DIR.glob(key + ".*.json"):
                    (Path(root) / path.name).write_bytes(path.read_bytes())
                (Path(root) / broken).write_text("[]")
                code, _, err = run("victoria", "--stats", "--maps-dir", root)
                self.assertEqual(code, 1)
                self.assertIn(broken, err)
                self.assertIn(message, err)

    def test_stats_compare_two_map_directories(self):
        with tempfile.TemporaryDirectory() as root:
            code, out, _ = run("victoria", "--stats", "--against", str(MAPS_DIR))
            self.assertEqual(code, 0)
            self.assertEqual(out.strip(), "victoria: the same statistics as the reference")
            key = cache_key(PRESET_BBOXES["victoria"])
            for path in MAPS_DIR.glob(key + ".*.json"):
                (Path(root) / path.name).write_bytes(path.read_bytes())
            pack = decode_json(pack_path(MAPS_DIR, PRESET_BBOXES["victoria"]).read_bytes())
            before = len(pack["stops"])
            pack["stops"] = [s for s in pack["stops"] if s["all_way"]] + [s for s in pack["stops"] if not s["all_way"]][
                2:
            ]
            pack_path(Path(root), PRESET_BBOXES["victoria"]).write_text(json.dumps(pack))
            code, out, _ = run("victoria", "--stats", "--maps-dir", root, "--against", str(MAPS_DIR))
            self.assertIn("victoria: 1 statistic differs from the reference", out)
            self.assertRegex(out, r"stops +%d -> %d" % (before, before - 2))
            code, out, _ = run("victoria", "--stats", "--json", "--maps-dir", root, "--against", str(MAPS_DIR))
            self.assertEqual(
                json.loads(out)["victoria"],
                [{"field": "stops", "reference": before, "current": before - 2}],
            )
        self.assertEqual(run("victoria", "--route-check", "--against", str(MAPS_DIR))[0], 2)

    def test_route_check_routes_sample_trips_and_reports_failures(self):
        code, out, _ = run("kitsilano", "--route-check", "--trips", "15")
        self.assertEqual(code, 0, out)
        self.assertRegex(out, r"^kitsilano PASS: 15 of 15 trips routed, median \d+ m")
        code, out, _ = run("victoria", "--route-check", "--trips", "5", "--json")
        report = json.loads(out)["victoria"]
        self.assertEqual((report["trips"], report["routed"], report["failures"], report["ok"]), (5, 5, [], True))

    def test_route_check_fails_a_map_whose_trips_cannot_route(self):
        with patch.object(
            fetch_map,
            "route_check",
            return_value={
                "trips": 2,
                "routed": 1,
                "failures": [{"from_edge": "e1", "to_edge": "e2", "reason": "no drivable path"}],
                "median_m": 10.0,
                "longest_m": 10.0,
                "slowest_ms": 1.0,
                "ok": False,
            },
        ):
            code, out, _ = run("kitsilano", "--route-check")
        self.assertEqual(code, 1)
        self.assertIn("kitsilano FAIL: 1 of 2 trips routed", out)
        self.assertIn("  e1 -> e2: no drivable path", out)

    def test_trips_are_bounded_and_need_route_check(self):
        self.assertEqual(run("kitsilano", "--route-check", "--trips", "0")[0], 2)
        self.assertEqual(run("kitsilano", "--route-check", "--trips", "501")[0], 2)
        self.assertEqual(run("kitsilano", "--trips", "5")[0], 2)

    def test_list_as_json_names_each_pack_and_its_size(self):
        code, out, _ = run("--list", "--json")
        self.assertEqual(code, 0)
        rows = {row["preset"]: row for row in json.loads(out)}
        self.assertEqual(set(rows), set(PRESET_BBOXES))
        kits = rows["kitsilano"]
        self.assertEqual(kits["pack"], "623b012bc8b5.v6.pack.json")
        self.assertEqual(kits["pack_bytes"], pack_path(MAPS_DIR, DEFAULT_BBOX).stat().st_size)
        self.assertTrue(kits["prepared"])
        self.assertIn("parks", kits["layers"])

    def test_an_unknown_area_suggests_the_closest_preset(self):
        code, _, err = run("winnepeg", "--stats")
        self.assertEqual(code, 2)
        self.assertIn("did you mean winnipeg?", err)


class CrossRecordAuditTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack = decode_json(pack_path(MAPS_DIR, DEFAULT_BBOX).read_bytes())

    def issues(self, pack):
        artifact = Artifact("pack", "pack", "ok")
        check_pack(artifact, pack, DEFAULT_BBOX, References(pack))
        return [(issue.path, issue.message) for issue in artifact.issues]

    def mutated(self, change):
        pack = copy.deepcopy(self.pack)
        change(pack)
        return self.issues(pack)

    def edge(self, pack, edge_id):
        return next(e for e in pack["edges"] if e["id"] == edge_id)

    def test_the_bundled_pack_passes_every_cross_record_check(self):
        self.assertEqual(self.issues(copy.deepcopy(self.pack)), [])

    def test_an_edge_must_start_and_end_at_its_nodes(self):
        def move(pack):
            pack["nodes"][0]["x"] += 0.5

        node = self.pack["nodes"][0]["id"]
        found = self.mutated(move)
        touching = [e for e in self.pack["edges"] if node in (e["from"], e["to"])]
        self.assertEqual(len([m for _, m in found if "m from its" in m]), len(touching))

    def test_a_point_may_not_repeat_the_one_before_it(self):
        def repeat(pack):
            pack["edges"][5]["pts"].insert(1, list(pack["edges"][5]["pts"][0]))

        self.assertIn(("$.edges[5].pts[1]", "point repeats the one before it"), self.mutated(repeat))

    def test_a_speed_limit_must_be_a_road_speed(self):
        for value in (0, 50):
            with self.subTest(value=value):
                found = self.mutated(lambda pack: pack["edges"][2].__setitem__("limit", value))
                self.assertIn("$.edges[2].limit", [p for p, _ in found])

    def test_a_lane_must_start_and_end_at_its_offset(self):
        def shift(pack):
            pack["lanes"][4]["pts"][-1][0] += 1.0

        self.assertTrue(any(p == "$.lanes[4].pts" and "lane ends" in m for p, m in self.mutated(shift)))

    def test_every_node_must_be_on_an_edge(self):
        def orphan(pack):
            pack["nodes"].append({"id": "n-orphan", "x": 0.0, "y": 0.0})
            pack["stats"]["vertices"] += 1

        self.assertIn((f"$.nodes[{len(self.pack['nodes'])}]", "node 'n-orphan' is on no edge"), self.mutated(orphan))

    def test_the_two_directions_of_a_street_share_its_name(self):
        twin = next(
            (a, b)
            for a in self.pack["edges"]
            for b in self.pack["edges"]
            if (a["from"], a["to"]) == (b["to"], b["from"]) and a["pts"] == b["pts"][::-1]
        )

        def rename(pack):
            self.edge(pack, twin[1]["id"])["name"] = "Another Street"

        self.assertEqual(sum("disagree on its name or class" in m for _, m in self.mutated(rename)), 2)

    def test_a_stop_control_must_match_its_stop_record(self):
        def move(pack):
            pack["stops"][0]["s_line"] -= 3.0

        self.assertTrue(any("stop control disagrees with stop record" in m for _, m in self.mutated(move)))

    def test_a_yield_control_must_match_its_yield_record(self):
        def ring(pack):
            pack["yields"][0]["roundabout"] = pack["roundabouts"][1]["id"]

        self.assertTrue(any("yield control disagrees with yield record" in m for _, m in self.mutated(ring)))

    def test_a_signal_control_must_be_one_of_its_signal_approaches(self):
        def drop(pack):
            signal = pack["intersections"][0]
            signal["approaches"][0]["s_line"] -= 2.0

        self.assertTrue(any("edge is not an approach of signal" in m for _, m in self.mutated(drop)))

    def test_an_approach_heading_must_follow_its_edge(self):
        edges = {e["id"]: e for e in self.pack["edges"]}
        i, j = next(
            (i, j)
            for i, signal in enumerate(self.pack["intersections"])
            for j, approach in enumerate(signal["approaches"])
            if map_audit.g.dist(*edges[approach["edge"]]["pts"][-2:]) >= map_audit.MIN_HEADING_SEGMENT_M
        )

        def turn(pack):
            pack["intersections"][i]["approaches"][j]["heading_deg"] += 5.0

        found = [m for p, m in self.mutated(turn) if p == f"$.intersections[{i}].approaches[{j}].heading_deg"]
        self.assertEqual(len(found), 1)
        self.assertIn("degrees off its edge's final direction", found[0])

    def test_a_stop_sign_must_stand_by_its_stop_line(self):
        def move(pack):
            pack["stops"][0]["x"] += 60.0

        self.assertTrue(any(p == "$.stops[0]" and "stop sign is drawn" in m for p, m in self.mutated(move)))

    def test_a_signal_must_stand_where_its_approaches_end(self):
        def move(pack):
            pack["intersections"][0]["x"] += 100.0

        found = [m for p, m in self.mutated(move) if p.startswith("$.intersections[0].approaches")]
        self.assertTrue(found)
        self.assertTrue(all("m from its signal" in m for m in found))

    def test_a_roundabout_edge_must_stay_on_its_ring(self):
        def shrink(pack):
            pack["roundabouts"][0]["outer_r"] = pack["roundabouts"][0]["island_r"] + 0.5
            pack["roundabouts"][0]["lane_r"] = pack["roundabouts"][0]["island_r"] + 0.2

        self.assertTrue(any(p == "$.roundabouts[0].edges" and "leaves the ring" in m for p, m in self.mutated(shrink)))

    def test_a_speed_hump_must_lie_at_its_stations(self):
        calming = layer("calming")
        calming["devices"][0]["x"] += 40.0
        self.assertTrue(any("device is drawn" in m for _, m in self.layer_issues("calming", calming)))
        self.assertEqual(self.layer_issues("calming", layer("calming")), [])

    def test_an_edge_must_have_a_drivable_class_and_two_ends(self):
        def change(pack):
            pack["edges"][1]["cls"] = "footway"
            pack["edges"][2]["to"] = pack["edges"][2]["from"]

        found = self.mutated(change)
        self.assertIn(("$.edges[1].cls", "road class 'footway' is not a drivable class"), found)
        self.assertIn(("$.edges[2]", "edge starts and ends at the same node"), found)

    def test_a_lane_has_as_many_points_as_its_edge(self):
        def add(pack):
            lane = pack["lanes"][7]
            lane["pts"].insert(
                1, [(lane["pts"][0][0] + lane["pts"][1][0]) / 2, (lane["pts"][0][1] + lane["pts"][1][1]) / 2]
            )

        self.assertTrue(any(p == "$.lanes[7].pts" and "points, its edge" in m for p, m in self.mutated(add)))

    def test_a_transit_run_is_as_long_as_its_edges(self):
        transit = layer("transit")
        transit["routes"][0]["runs"][0]["length"] += 5.0
        self.assertTrue(
            any(
                p == "$.routes[0].runs[0].length" and "run length disagrees" in m
                for p, m in self.layer_issues("transit", transit)
            )
        )

    def layer_issues(self, kind, data):
        artifact = Artifact(kind, kind, "ok")
        check_layer(artifact, data, References(self.pack))
        return [(issue.path, issue.message) for issue in artifact.issues]

    def test_bundled_layers_are_drawn_near_their_stations(self):
        for kind in ("crossings", "driveways", "transit"):
            with self.subTest(kind=kind):
                self.assertEqual(self.layer_issues(kind, layer(kind)), [])

    def test_a_crosswalk_driveway_or_stop_drawn_away_from_its_station_is_reported(self):
        crossings = layer("crossings")
        crossings["crossings"][0]["x"] += 5.0
        self.assertTrue(any("crosswalk is drawn" in m for _, m in self.layer_issues("crossings", crossings)))
        driveways = layer("driveways")
        driveways["driveways"][0]["y"] += 80.0
        self.assertTrue(any("driveway is drawn" in m for _, m in self.layer_issues("driveways", driveways)))
        transit = layer("transit")
        stop_id = transit["routes"][0]["runs"][0]["stops"][0]["id"]
        next(s for s in transit["stops"] if s["id"] == stop_id)["x"] += 80.0
        self.assertTrue(any("transit stop is drawn" in m for _, m in self.layer_issues("transit", transit)))


class AuditReportTests(unittest.TestCase):
    def audit(self, area, issues=0):
        artifact = Artifact("a.json", "pack", "invalid" if issues else "ok")
        artifact.issues = [Issue(f"$.edges[{i}]", "broken") for i in range(issues)]
        return MapAudit(area, DEFAULT_BBOX, [artifact])

    def test_text_reports_cap_the_issues_shown_per_file(self):
        output, ok = render([self.audit("kits", issues=MAX_TEXT_ISSUES + 3)])
        self.assertFalse(ok)
        self.assertEqual(output.count("broken"), MAX_TEXT_ISSUES)
        self.assertIn("... and 3 more issues (--json lists all)", output)
        data = json.loads(render([self.audit("kits", issues=MAX_TEXT_ISSUES + 3)], machine=True)[0])
        self.assertEqual(len(data["maps"][0]["artifacts"][0]["issues"]), MAX_TEXT_ISSUES + 3)

    def test_several_maps_end_with_a_totals_line(self):
        output, _ = render([self.audit("a"), self.audit("b", issues=2)])
        self.assertTrue(output.endswith("FAIL: 2 maps, 1 failed, 2 files, 2 issues"))
        single, _ = render([self.audit("a")])
        self.assertNotIn("maps,", single)

    def test_json_reports_carry_a_summary(self):
        data = json.loads(render([self.audit("a"), self.audit("b", issues=1)], machine=True)[0])
        self.assertEqual(data["summary"], {"maps": 2, "failed": 1, "files": 2, "issues": 1})


class DownloadTests(unittest.TestCase):
    def setUp(self):
        self.maps = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def busy(self, code, after):
        headers = Message()
        if after is not None:
            headers["Retry-After"] = after
        return urllib.error.HTTPError("https://example", code, "busy", headers, None)

    def test_a_busy_source_is_waited_out_as_it_asks_up_to_a_limit(self):
        sleep = Mock()
        http = Mock(side_effect=[self.busy(429, "7"), self.busy(503, "900"), OSM])
        fetch.fetch_osm_xml(BBOX, self.maps, http=http, sleep=sleep)
        self.assertEqual([c.args[0] for c in sleep.call_args_list], [7.0, fetch.MAX_RETRY_AFTER_S])

    def test_dates_and_other_statuses_keep_the_usual_backoff(self):
        self.assertIsNone(fetch.retry_after(self.busy(429, "Wed, 21 Oct 2026 07:28:00 GMT")))
        self.assertIsNone(fetch.retry_after(self.busy(500, "5")))
        self.assertIsNone(fetch.retry_after(self.busy(429, None)))
        self.assertIsNone(fetch.retry_after(self.busy(429, "-3")))

    def test_the_saved_line_names_the_source_and_the_time_taken(self):
        log = Mock()
        fetch.fetch_osm_xml(BBOX, self.maps, http=Mock(return_value=OSM), sleep=Mock(), log=log)
        self.assertRegex(log.call_args.args[0], r"^map: saved \w+\.osm\.xml \(\d+ KB from osm main api in \d+\.\d s\)$")


class BundledAuditTests(unittest.TestCase):
    def test_every_bundled_map_passes_the_audit_with_the_new_checks(self):
        audits = [map_audit.audit_map(name, bbox, MAPS_DIR) for name, bbox in PRESET_BBOXES.items()]
        output, ok = render(audits)
        self.assertTrue(ok, output[:2000])
        self.assertTrue(
            output.endswith("PASS: 12 maps, 0 failed, %d files, 0 issues" % sum(len(a.artifacts) for a in audits))
        )


if __name__ == "__main__":
    unittest.main()
