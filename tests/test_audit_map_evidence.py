import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import helpers  # noqa: F401

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.fetch import cache_key
from scripts import audit_map_evidence as evidence


def command(*args):
    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
        try:
            status = evidence.main(args)
        except SystemExit as error:
            status = error.code
    return status, json.loads(output.getvalue()) if output.getvalue() else None, errors.getvalue()


class PreparedMapEvidenceTests(unittest.TestCase):
    def test_each_bundle_supports_offline_evidence(self):
        status, report, errors = command("--all", "--limit", "0", "--near", "signal", "transit_stop", "--within", "30")
        self.assertEqual(status, 0, errors)
        self.assertEqual(report["format"], evidence.FORMAT)
        self.assertTrue(report["valid"])
        self.assertEqual([item["map"] for item in report["maps"]], list(PRESET_BBOXES))
        self.assertEqual(report["clock"], "mon@15:30")
        for item in report["maps"]:
            with self.subTest(area=item["map"]):
                features = item["feature_coverage"]
                self.assertEqual(tuple(features), evidence.FEATURES)
                self.assertGreater(features["transit_stop"]["footprints"], 0)
                self.assertEqual(features["transit_stop"]["directed_span_m"], 0)
                self.assertEqual(item["near"]["sites"], [])
                self.assertTrue(item["artifacts"][0]["sha256"])
                baseline, active = item["network"]["geometry_only"], item["network"]["selected_clock"]
                self.assertEqual(sum(active["component_sizes"]), active["edges"])
                self.assertEqual(
                    active["outside_component"]["total"], active["edges"] - active["largest_component_edges"]
                )
                self.assertEqual(
                    active["restriction_blocked_movements"], baseline["allowed_movements"] - active["allowed_movements"]
                )
                self.assertLessEqual(active["largest_component_edges"], baseline["largest_component_edges"])
                self.assertLessEqual(baseline["no_exit"]["total"], active["no_exit"]["total"])
        toronto = next(item for item in report["maps"] if item["map"] == "toronto")
        crossing = next(item for item in toronto["artifacts"] if item["kind"] == "crossings" and item["selected"])
        self.assertTrue(crossing["file"].endswith(".v2.json"))
        self.assertGreater(toronto["feature_coverage"]["pedestrian_crossover"]["footprints"], 0)
        self.assertGreater(toronto["near"]["matches"], 0)

    def test_proximity_and_edge_details_agree_with_selected_clock(self):
        status, report, errors = command(
            "--area", "toronto", "--near", "signal", "transit_stop", "--within", "30", "--limit", "1"
        )
        self.assertEqual(status, 0, errors)
        nearby = report["maps"][0]["near"]
        self.assertGreater(nearby["matches"], 0)
        self.assertEqual(len(nearby["sites"]), 1)
        site = nearby["sites"][0]
        self.assertLessEqual(site["gap_m"], 30)
        self.assertEqual(site["overlap_m"], 0)
        status, report, errors = command("--area", "toronto", "--edge", site["edge"], "--against-clock", "sat@01:00")
        self.assertEqual(status, 0, errors)
        self.assertEqual(report["against_clock"], "sat@01:00")
        item = report["maps"][0]
        edge = item["edge"]
        self.assertEqual(edge["control"]["type"], "signal")
        self.assertIn(site["left"], edge["footprints"])
        self.assertIn(site["right"], edge["footprints"])
        self.assertTrue(edge["centreline_xy"])
        self.assertTrue(edge["turns"])
        for turn in edge["turns"]:
            self.assertEqual(turn["allowed"], turn["geometry_allows"] and not turn["restriction_ids"])
        self.assertIn("against_clock", item["network"])
        self.assertGreater(item["clock_changes"]["total"], 0)

    def test_invalid_bundle_reports_file_issues_without_derived_evidence(self):
        bbox = PRESET_BBOXES["kitsilano"]
        key = cache_key(bbox)
        with tempfile.TemporaryDirectory() as tmp:
            staging = Path(tmp)
            for path in MAPS_DIR.glob(f"{key}.*.json"):
                (staging / path.name).write_bytes(path.read_bytes())
            file = staging / f"{key}.crossings.v1.json"
            data = json.loads(file.read_text())
            data["crossings"][0]["edge"] = "stale-edge-id"
            file.write_text(json.dumps(data))
            status, report, errors = command("--area", "kitsilano", "--maps-dir", str(staging))
            self.assertEqual(status, 1, errors)
            self.assertFalse(report["valid"])
            item = report["maps"][0]
            self.assertNotIn("network", item)
            self.assertNotIn("feature_coverage", item)
            crossing = next(artifact for artifact in item["artifacts"] if artifact["file"] == file.name)
            self.assertEqual(crossing["status"], "invalid")
            self.assertIn("$.crossings[0].edge", {issue["path"] for issue in crossing["issues"]})
            self.assertEqual(json.loads(file.read_text()), data)

    def test_cli_error_paths(self):
        for arguments, message in (
            (("--all", "--edge", "123"), "exactly one --area"),
            (("--all", "--within", "0"), "--within requires --near"),
            (("--all", "--near", "signal", "signal"), "distinct feature names"),
            (("--all", "--near", "signal", "stop", "--within", "nan"), "finite nonnegative distance"),
            (("--all", "--clock", "mon@24:00"), "DAY@HH:MM"),
        ):
            with self.subTest(arguments=arguments):
                code, _, errors = command(*arguments)
                self.assertEqual(code, 2)
                self.assertIn(message, errors)
        code, result, errors = command("--area", "ottawa", "--edge", "unknown-edge")
        self.assertEqual(code, 1, errors)
        self.assertEqual(result["maps"][0]["error"], "unknown directed edge 'unknown-edge'")


class EvidenceCalculationsTests(unittest.TestCase):
    def test_directed_network_reports_one_way_reachability_outside_the_core(self):
        routes = {"a": ["b"], "b": ["a", "terminal"], "isolated": [], "source": ["a"], "terminal": []}
        turns = {
            edge: {target: {"allowed": True, "geometry_allows": True} for target in targets}
            for edge, targets in routes.items()
        }
        result = evidence.network(turns, 10)
        self.assertEqual(result["component_sizes"], [2, 1, 1, 1])
        self.assertEqual(result["largest_component_edges"], 2)
        self.assertEqual(result["no_exit"], {"total": 2, "edges": ["isolated", "terminal"]})
        self.assertEqual(result["no_entry"], {"total": 2, "edges": ["isolated", "source"]})
        self.assertEqual(
            result["outside_component"]["details"],
            [
                {"edge": "isolated", "reachable_from_core": False, "can_reach_core": False},
                {"edge": "source", "reachable_from_core": False, "can_reach_core": True},
                {"edge": "terminal", "reachable_from_core": True, "can_reach_core": False},
            ],
        )

    def test_suppressed_and_overnight_turn_rules_observe_exact_minute_boundaries(self):
        geometry = {"a": {"b": {"geometry_allows": True}, "c": {"geometry_allows": False}}}
        banned = {"id": "baseline", "from": "a", "to": ["b"], "kind": "no_left_turn"}
        rules = {
            "a": [
                {**banned, "suppressed_conditions": [{"days": [0], "start": 1320, "end": 61}]},
                {**banned, "id": "replacement", "condition": {"days": [1], "start": 62, "end": 124}},
            ]
        }
        before = evidence.clock_turns(geometry, rules, evidence.read_clock("tue@01:00"))
        boundary = evidence.clock_turns(geometry, rules, evidence.read_clock("tue@01:01"))
        replacement = evidence.clock_turns(geometry, rules, evidence.read_clock("tue@01:02"))
        self.assertTrue(before["a"]["b"]["allowed"])
        self.assertFalse(before["a"]["c"]["allowed"])
        self.assertFalse(boundary["a"]["b"]["allowed"])
        self.assertEqual(boundary["a"]["b"]["restriction_ids"], ["baseline"])
        self.assertEqual(replacement["a"]["b"]["restriction_ids"], ["baseline", "replacement"])
        self.assertEqual(evidence.clock_changes(boundary, replacement, 10)["total"], 0)
        changes = evidence.clock_changes(before, boundary, 10)
        self.assertEqual(changes["total"], 1)
        self.assertEqual(changes["movements"][0]["to_edge"], "b")

    def test_overlapping_intervals_do_not_double_count_street_distance(self):
        F = evidence.Footprint
        site_records = [
            F("bridge", 0, 20, "bridge"),
            F("bridge", 10, 40, "overlap"),
            F("bridge", 45, 55, "later"),
            F("water_edge", 14, 30, "water"),
        ]
        table = evidence.feature_coverage({"sample": site_records})
        self.assertEqual(table["bridge"], {"footprints": 3, "directed_edges": 1, "directed_span_m": 50})
        self.assertEqual(table["rail_crossing"], {"footprints": 0, "directed_edges": 0, "directed_span_m": 0})
        edge = {"id": "sample", "name": "Street", "from": "a", "to": "b", "length": 65, "lanes": 2, "oneway": False}
        sites = evidence.nearest_sites({"sample": edge}, {"sample": site_records}, ["bridge", "water_edge"], 0, 20)
        match = sites["sites"][0]
        self.assertEqual(match["left"]["record"], "overlap")
        self.assertEqual(match["gap_m"], 0)
        self.assertEqual(match["overlap_m"], 16)


if __name__ == "__main__":
    unittest.main()
