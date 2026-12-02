import copy
import io
import json
import math
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import helpers  # noqa: F401 (puts the repository on sys.path)

from scripts import diagnose_route, review_route_trip


class RouteTripTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.root = Path(folder.name)
        cls.first = cls.diagnose("first.json", "-50,0,45", "180,130", "--geometry")
        cls.last = cls.diagnose("last.json", "180,130", "250,200", "--geometry")
        cls.later = cls.diagnose("later.json", "-50,0,45", "180,130", "--clock", "sat@01:00", "--avoid", "e293")
        cls.unavailable = cls.diagnose("unavailable.json", "180,130", "9999,9999")

    @classmethod
    def diagnose(cls, file, start, goal, *options):
        with redirect_stdout(io.StringIO()) as output:
            diagnose_route.main(["--map", "toronto", f"--from={start}", f"--to={goal}", *options])
        path = cls.root / file
        path.write_text(output.getvalue(), encoding="utf-8")
        return path

    def command(self, *args):
        with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
            try:
                status = review_route_trip.main([str(item) for item in args])
            except SystemExit as error:
                status = error.code
        return status, json.loads(output.getvalue()) if output.getvalue() else None, errors.getvalue()

    def edited(self, source, edit):
        data = json.loads(source.read_bytes())
        edit(data)
        path = self.root / f"{self._testMethodName}.json"
        path.write_text(json.dumps(data), encoding="utf-8")
        return path

    def test_toronto_trip_sums_saved_route_and_cost_components(self):
        status, report, errors = self.command(self.first, self.last, "--pick", "1=alt_1")
        self.assertEqual(status, 0, errors)
        self.assertEqual(report["format"], "jev-route-trip/1")
        plan = report["reference"]
        ahead, behind = plan["legs"]
        self.assertEqual(ahead["chosen"], "alt_1")
        self.assertEqual(behind["chosen"], "current")
        self.assertEqual(len(ahead["sha256"]), 64)
        self.assertEqual(len(ahead["alternatives"]), 3)
        self.assertGreater(ahead["alternatives"][1]["extra_cost_s"], 0)
        self.assertAlmostEqual(plan["totals"]["length_m"], 1181.3)
        self.assertAlmostEqual(plan["totals"]["cost_s"], 148.276)
        self.assertAlmostEqual(plan["totals"]["drive_s"] + plan["totals"]["turn_penalty_s"], 148.276, places=2)
        self.assertGreater(sum(plan["totals"]["turns_by_direction"].values()), 0)
        (link,) = plan["transfers"]
        self.assertTrue(link["waypoint_matches"])
        self.assertEqual(link["requested_gap_m"], 0)
        self.assertEqual(link["routed_gap_m"], 0)
        self.assertEqual(link["approach"], link["departure"])
        self.assertIsNotNone(link["heading_change_deg"])

    def test_comparison_preserves_policy_and_exact_divergence_with_missing_geometry(self):
        status, report, errors = self.command(self.first, self.last, "--against", self.later, "--against", self.last)
        self.assertEqual(status, 0, errors)
        base, new = report["reference"], report["against"]
        delta = report["comparison"]
        self.assertTrue(delta["comparable"])
        self.assertIsNone(new["transfers"][0]["heading_change_deg"])
        self.assertEqual(new["transfers"][0]["routed_gap_m"], 0)
        self.assertAlmostEqual(
            delta["totals_delta"]["length_m"], new["totals"]["length_m"] - base["totals"]["length_m"]
        )
        changed, same = delta["legs"]
        self.assertFalse(changed["same_edge_path"])
        self.assertIn("avoid", changed["changed_policy"])
        self.assertIn("weekday", changed["changed_policy"])
        self.assertIn("e293", changed["reference_divergent_edges"])
        self.assertNotIn("e293", changed["comparison_divergent_edges"])
        self.assertIsNone(changed["same_geometry"])
        self.assertTrue(same["same_lanes"])
        self.assertTrue(same["same_geometry"])
        self.assertEqual(same["cost_delta_s"], 0)

    def test_compares_saved_alternative_without_rerunning_router(self):
        status, report, errors = self.command(self.first, "--against", self.first, "--against-pick", "1=alt_2")
        self.assertEqual(status, 0, errors)
        (leg,) = report["comparison"]["legs"]
        self.assertAlmostEqual(leg["length_difference_m"], 7.4)
        self.assertFalse(leg["same_geometry"])
        self.assertEqual(leg["changed_policy"], [])
        self.assertFalse(leg["heading_changed"])

    def test_requested_gap_and_routing_gap_have_separate_limits(self):
        def slide(data):
            data["request"]["from"]["x"] += 0.015
            route = data["selected"]["routes"][0]
            route["geometry"]["start"]["routed_xy"][0] += 3
            route["polyline"][0][0] += 3

        staged = self.edited(self.last, slide)
        status, report, _ = self.command(self.first, staged)
        self.assertEqual(status, 1)
        (link,) = report["reference"]["transfers"]
        self.assertFalse(link["waypoint_matches"])
        self.assertEqual(link["routed_gap_m"], 3)
        self.assertIsNone(report["reference"]["totals"])
        status, report, _ = self.command(self.first, staged, "--waypoint-tolerance-m", 0.02, "--max-transfer-m", 2)
        self.assertEqual(status, 1)
        (link,) = report["reference"]["transfers"]
        self.assertTrue(link["waypoint_matches"])
        self.assertFalse(link["within_transfer_limit"])
        status, report, _ = self.command(self.first, staged, "--waypoint-tolerance-m", 0.02, "--max-transfer-m", 3)
        self.assertEqual(status, 0)
        self.assertTrue(report["reference"]["transfers"][0]["within_transfer_limit"])

    def test_unavailable_route_keeps_failure_and_transfer_evidence(self):
        status, report, _ = self.command(self.first, self.unavailable)
        self.assertEqual(status, 1)
        trip = report["reference"]
        self.assertIn("leg 2 has no route", trip["issues"][0])
        self.assertIn("destination", trip["legs"][1]["reason"])
        self.assertIsNone(trip["totals"])
        (link,) = trip["transfers"]
        self.assertTrue(link["waypoint_matches"])
        self.assertIsNone(link["routed_gap_m"])

    def test_headings_follow_direction_of_travel_and_skip_duplicate_points(self):
        points = [[0, 0], [0, 0], [1, 0], [1, 1], [1, 1]]
        self.assertEqual(review_route_trip.terminal_heading(points, starting=True), 0)
        self.assertEqual(review_route_trip.terminal_heading(points, starting=False), math.pi / 2)
        self.assertIsNone(review_route_trip.terminal_heading([[1, 1], [1, 1]], starting=False))

    def test_map_identity_blocks_transfer_geometry_and_comparison(self):
        different = self.edited(self.last, lambda data: data["artifacts"][1].update(sha256="0" * 64))
        status, report, _ = self.command(self.first, different)
        self.assertEqual(status, 1)
        self.assertEqual(report["reference"]["transfers"], [])
        self.assertIn("artifacts", report["reference"]["issues"][0])
        status, report, _ = self.command(self.last, "--against", different)
        self.assertEqual(status, 1)
        self.assertIn("artifacts", report["comparison"]["issues"][0])
        self.assertIsNone(report["comparison"]["totals_delta"])

    def test_distinct_requested_legs_cannot_produce_comparison_deltas(self):
        status, report, _ = self.command(self.first, "--against", self.last)
        self.assertEqual(status, 1)
        self.assertEqual(report["comparison"]["issues"], ["leg 1 requests different endpoints"])
        self.assertIsNone(report["comparison"]["totals_delta"])
        status, report, _ = self.command(self.first, self.last, "--against", self.first)
        self.assertEqual(status, 1)
        self.assertEqual(report["comparison"]["issues"], ["the plans have different leg counts"])

    def test_reports_malformed_artifacts_and_selection_arguments(self):
        def duplicate(data):
            routes = data["selected"]["routes"]
            routes.append(copy.deepcopy(routes[0]))

        invalid = self.edited(self.first, duplicate)
        status, report, errors = self.command(invalid)
        self.assertEqual(status, 1)
        self.assertIsNone(report)
        self.assertIn(f"{invalid}: invalid or duplicate route ID", errors)
        status, _, errors = self.command(self.first, "--pick", "1=missing")
        self.assertEqual(status, 1)
        self.assertIn("saved IDs: current, alt_1, alt_2", errors)
        status, _, errors = self.command(self.first, "--pick", "1=current", "--pick", "1=alt_1")
        self.assertEqual(status, 2)
        self.assertIn("same leg more than once", errors)
        status, _, errors = self.command(self.first, "--against-pick", "1=current")
        self.assertEqual(status, 2)
        self.assertIn("outside the supplied reports", errors)


if __name__ == "__main__":
    unittest.main()
