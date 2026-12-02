import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout

import helpers

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.audit import audited_map_data
from jev.osm.project import Projection
from jev.routing import Router
from scripts import diagnose_route as diag


def command(*args):
    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
        try:
            code = diag.main(args)
        except SystemExit as err:
            code = err.code
    return code, json.loads(output.getvalue()) if output.getvalue() else None, errors.getvalue()


def line_router(start_minute=900, end_minute=960):
    edges = []
    lanes = []
    for index, edge in enumerate("abc"):
        points = [[index * 100, 0], [index * 100 + 100, 0]]
        edges.append(
            {
                "id": edge,
                "from": str(index),
                "to": str(index + 1),
                "pts": points,
                "length": 100,
                "limit": 10,
                "lanes": 1,
                "name": f"Street {edge}",
            }
        )
        lanes.append({"edge": edge, "idx": 0, "pts": points})
    rule = {
        "id": "weekday-ban",
        "kind": "no_straight_on",
        "from": "a",
        "to": ["b"],
        "condition": {"days": [0], "start": start_minute, "end": end_minute},
    }
    return Router({"edges": edges, "lanes": lanes, "restrictions": {"restrictions": [rule]}})


class OfflineRouteTests(unittest.TestCase):
    def test_selected_route_and_alternatives_agree_with_router(self):
        code, report, errors = command(
            "--map", "toronto", "--from", "-50,0,45", "--to", "180,130", "--geometry", "--matrix"
        )
        self.assertEqual(code, 0, errors)
        self.assertEqual(report["format"], "jev-route-diagnostics/1")
        self.assertEqual([item["kind"] for item in report["artifacts"]], ["pack", "restrictions"])
        self.assertTrue(all(len(item["sha256"]) == 64 for item in report["artifacts"]))
        _, data = audited_map_data("toronto", PRESET_BBOXES["toronto"], MAPS_DIR, include_layers={"restrictions"})
        router = Router({**data["pack"], "restrictions": data["restrictions"]})
        request = report["request"]
        want = router.routes(
            request["from"],
            request["to"],
            k=request["k"],
            restrictions=request["restrictions"],
            avoid=request["avoid"],
            hour=request["hour"],
            weekday=request["weekday"],
        )
        routes = report["selected"]["routes"]
        self.assertEqual(len(routes), len(want))
        self.assertGreaterEqual(len(routes), 2)
        self.assertEqual(report["policy_matrix"]["combined"]["primary"]["edges"], routes[0]["edges"])
        for actual, expected in zip(routes, want, strict=True):
            with self.subTest(route=actual["id"]):
                self.assertEqual({key: actual[key] for key in expected}, json.loads(json.dumps(expected)))
                geometry = actual["geometry"]
                self.assertEqual(len(geometry["joins"]), len(actual["edges"]) - 1)
                self.assertEqual(geometry["sample_count"], len(expected["polyline"]))
                self.assertLess(geometry["largest_sample_gap_m"], 1.02)
                self.assertEqual(geometry["start"]["routed_lane"], expected["lanes"][0])
                self.assertEqual(geometry["goal"]["routed_lane"], expected["lanes"][-1])
        choice = next(item for item in report["selected"]["destination_candidates"] if item["status"] == "chosen")
        self.assertEqual(choice["edge"], routes[0]["edges"][-1])
        self.assertGreater(choice["expanded"], 0)

    def test_geographic_coordinates_reproduce_the_same_route(self):
        bbox = PRESET_BBOXES["toronto"]
        projection = Projection.for_bbox(bbox)
        start = projection.to_latlon(-50, 0)
        goal = projection.to_latlon(180, 130)

        def geographic(coords):
            return f"{coords[1]:.12f},{coords[0]:.12f}"

        options = ["--map", "toronto", "--alternatives", "1"]
        a_code, xy, _ = command(*options, "--from=-50,0,45", "--to=180,130")
        b_code, ll, _ = command(
            *options, "--space", "lonlat", f"--from={geographic(start)},45", f"--to={geographic(goal)}"
        )
        self.assertEqual((a_code, b_code), (0, 0))
        self.assertAlmostEqual(xy["request"]["from"]["x"], ll["request"]["from"]["x"], places=6)
        self.assertEqual(xy["selected"]["routes"][0]["edges"], ll["selected"]["routes"][0]["edges"])
        self.assertNotIn("polyline", ll["selected"]["routes"][0])

    def test_matrix_isolates_policy_and_preserves_start_on_closed_edge(self):
        router = line_router()
        start, goal = {"x": 10, "y": 0, "heading": 0}, {"x": 250, "y": 0}
        config = diag.arguments(
            [
                "--map",
                "kitsilano",
                "--from=10,0,0",
                "--to=250,0",
                "--against-clock",
                "sat@01:00",
                "--avoid",
                "a",
                "--matrix",
            ]
        )
        report = diag.diagnose(router, start, goal, config)
        self.assertTrue(report["start_snap"]["selected"]["listed_for_closure"])
        self.assertEqual(report["selected"]["routes"], [])
        matrix = report["policy_matrix"]
        self.assertEqual(
            {key: case["found"] for key, case in matrix.items()},
            {"geometry_only": True, "turn_rules_only": False, "closures_only": True, "combined": False},
        )
        closed = matrix["closures_only"]["reference_policy_conflicts"]
        self.assertEqual(closed, {"closed_edges_entered": [], "goal_closed": False, "blocked_turns": []})
        self.assertEqual(
            matrix["combined"]["reference_policy_conflicts"]["blocked_turns"],
            [{"from_edge": "a", "to_edge": "b", "restriction_ids": ["weekday-ban"]}],
        )
        self.assertTrue(report["against_clock"]["found"])

    def test_closure_diagnostic_uses_the_route_already_affected_by_turn_rules(self):
        status, report, errors = command(
            "--map", "toronto", "--from=-50,0,45", "--to=180,130", "--avoid", "e293", "--matrix"
        )
        self.assertEqual(status, 0, errors)
        combined = report["policy_matrix"]["combined"]
        self.assertEqual(combined["reference_policy_conflicts"]["closed_edges_entered"], [])
        previous = combined["relative_to_turn_rules_only"]
        self.assertEqual(previous["reference_policy_conflicts"]["closed_edges_entered"], ["e293"])
        self.assertGreater(previous["delta_from_reference"]["length_difference_m"], 0)

    def test_clock_keeps_an_exact_minute_boundary_in_router_hours(self):
        router = line_router(61, 62)
        start, goal = {"x": 10, "y": 0}, {"x": 250, "y": 0}
        self.assertTrue(diag.case(router, start, goal, (0, 60), True, [], 1)[0])
        self.assertFalse(diag.case(router, start, goal, (0, 61), True, [], 1)[0])
        self.assertTrue(diag.case(router, start, goal, (0, 62), True, [], 1)[0])

    def test_closed_destination_and_failed_start_keep_different_evidence(self):
        router = line_router()
        config = diag.arguments(["--map", "kitsilano", "--from=10,0", "--to=250,0", "--avoid", "c", "--matrix"])
        start, goal = {"x": 10, "y": 0}, {"x": 250, "y": 0}
        report = diag.diagnose(router, start, goal, config)
        self.assertEqual(report["selected"]["destination_candidates"][0]["status"], "closed")
        self.assertIn("closed streets", report["selected"]["reason"])
        self.assertTrue(report["policy_matrix"]["combined"]["reference_policy_conflicts"]["goal_closed"])
        self.assertEqual(
            report["policy_matrix"]["combined"]["reference_policy_conflicts"]["closed_edges_entered"], ["c"]
        )
        far = diag.diagnose(router, {"x": 10, "y": 1000}, goal, config)
        self.assertIsNone(far["start_snap"]["selected"])
        self.assertEqual(far["selected"]["destination_candidates"][0]["status"], "not_searched")
        self.assertIn("start", far["selected"]["reason"])

    def test_heading_choice_and_routed_lane_are_both_visible(self):
        router = Router(helpers.grid_pack())
        start, goal = {"x": -120.0, "y": -180.0, "heading": 0}, {"x": 60.0, "y": 100.0}
        config = diag.arguments(["--map", "kitsilano", "--from=-120,-180,0", "--to=60,100"])
        report = diag.diagnose(router, start, goal, config)
        self.assertEqual(report["start_snap"]["selected"]["heading_delta_deg"], 0)
        self.assertGreaterEqual(len(report["start_snap"]["nearby_directed_edges"]), 2)
        route = report["selected"]["routes"][0]
        self.assertTrue(any(join["angle_deg"] > 0 for join in route["geometry"]["joins"]))
        self.assertTrue(any(join["raw_end_gap_m"] > 0 for join in route["geometry"]["joins"]))
        self.assertGreater(route["cost"]["turn_penalty_s"], 0)

    def test_difference_keeps_shared_endpoints_and_ordered_alternates(self):
        before = {"edges": ["a", "b", "d"], "polyline": [[1, 2]], "length_m": 10}
        after = {"edges": ["a", "c", "e", "d"], "polyline": [[2, 1]], "length_m": 15}
        change = diag.difference(before, after)
        self.assertEqual(change["reference_divergent_edges"], ["b"])
        self.assertEqual(change["comparison_divergent_edges"], ["c", "e"])
        self.assertEqual(change["common_start_edges"], 1)
        self.assertEqual(change["common_end_edges"], 1)
        self.assertEqual(change["length_difference_m"], 5)
        self.assertFalse(change["same_geometry"])

    def test_parser_audit_and_unknown_closure_errors(self):
        options = ["--map", "toronto", "--from=-50,0", "--to=180,130"]
        code, report, _ = command(*options, "--avoid", "unknown-edge")
        self.assertEqual(code, 1)
        self.assertEqual(report["unknown_closed_edges"], ["unknown-edge"])
        with tempfile.TemporaryDirectory() as staging:
            code, report, _ = command(*options, "--maps-dir", staging)
            self.assertEqual(code, 1)
            self.assertFalse(report["valid"])
            self.assertNotIn("request", report)
        for bad, message in (
            (["--from=nan,0"], "finite"),
            (["--space", "lonlat"], "geographic bounds"),
            (["--against-clock", "sat@01:00", "--ignore-restrictions"], "needs turn restrictions"),
        ):
            code, _, errors = command(*options, *bad)
            self.assertEqual(code, 2)
            self.assertIn(message, errors)


if __name__ == "__main__":
    unittest.main()
