"""Evidence views cover the published drives and preserve what their sources measured."""

import json
import unittest
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO

import helpers  # noqa: F401

from scripts import published_drive_outcomes as outcomes


class PublishedDriveOutcomes(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.evidence = outcomes.load_evidence()

    def read(self, view_id):
        return outcomes.view(self.evidence, view_id)["measurements"]

    def test_all_catalog_entries_open_with_their_own_drive_evidence(self):
        catalog = outcomes.catalog(self.evidence)
        ids = catalog["views"]
        self.assertEqual(len(set(ids)), catalog["total"])
        self.assertEqual(catalog["total"], 1240)
        self.assertEqual(Counter(view.split("/")[0] for view in ids), dict.fromkeys(self.evidence, 310))
        self.assertEqual(Counter(view.split("/")[-1] for view in ids), dict.fromkeys(outcomes.PROFILES, 248))
        for view_id in ids:
            with self.subTest(view_id=view_id):
                publication, drive, profile = view_id.split("/")
                view = outcomes.view(self.evidence, view_id)
                self.assertEqual((view["id"], view["drive"], view["profile"]), (view_id, drive, profile))
                self.assertEqual(view["provenance"]["publication"], publication)
                self.assertEqual(view["provenance"]["suite_version"], "legacy")
                self.assertEqual(view["provenance"]["engine"], "node v22.23.4")
                self.assertRegex(view["provenance"]["source_commit"], r"^[0-9a-f]{40}$")
                self.assertRegex(view["provenance"]["map_fingerprint"], r"^[0-9a-f]{16}$")
                self.assertTrue(view["measurements"])
                json.dumps(view, allow_nan=False)

    def test_flagger_timeout_is_distinct_from_the_prediction_flags(self):
        result = self.read("haiku-open/flagger/verdict")
        self.assertFalse(result["pass"])
        self.assertEqual(result["audit_failures"], ["timeout"])
        self.assertEqual(result["flagged_choices"], 8)
        self.assertEqual(result["decisions"], 691)
        self.assertEqual(result["fallbacks"], 0)
        self.assertFalse(result["stopped"])
        self.assertEqual(result["model_share"], 1)
        safety = self.read("haiku-open/flagger/safety")
        self.assertEqual(safety["collisions"], 0)
        self.assertEqual(safety["safety_brakes"], 0)
        pace = self.read("haiku-open/flagger/pace")
        self.assertFalse(pace["arrived"])
        self.assertEqual(pace["time_s"], 180)
        self.assertLess(pace["route_progress"], 1)

    def test_arrived_drive_can_fail_an_audit_and_guarded_flags_are_absent(self):
        self.assertTrue(self.read("haiku-guarded/on-your-bumper/pace")["arrived"])
        result = self.read("haiku-guarded/on-your-bumper/verdict")
        self.assertFalse(result["pass"])
        self.assertEqual(result["audit_failures"], ["braked hard with a tailgater close behind"])
        self.assertIsNone(result["flagged_choices"])
        self.assertEqual(self.read("jev-open/flagger/verdict")["flagged_choices"], 0)

    def test_routes_keep_recorded_progress_and_comfort_measurements(self):
        pace = self.read("jev-guarded/road-test-kitsilano/pace")
        self.assertTrue(pace["arrived"])
        self.assertEqual(pace["route_progress"], 0.975)
        self.assertEqual(pace["distance_m"], 1637)
        self.assertAlmostEqual(pace["mean_speed_kmh"], 1637 / 253.1 * 3.6)
        comfort = self.read("jev-guarded/road-test-kitsilano/comfort")
        self.assertEqual(comfort["rms_jerk_mps3"], 3.45)
        self.assertEqual(comfort["hard_brakes"], 11)
        self.assertAlmostEqual(comfort["hard_brakes_per_km"], 11 / 1.637)

    def test_clearance_states_and_score_bases_are_distinct(self):
        safety = self.read("jev-guarded/road-test-kitsilano/safety")
        self.assertEqual(safety["minimum_time_to_collision"], {"status": "no-sample", "seconds": None})
        self.assertEqual(outcomes.clearance({}, "min_ttc_s"), {"status": "unpublished", "seconds": None})
        self.assertEqual(outcomes.clearance({"min_ttc_s": 0}, "min_ttc_s"), {"status": "measured", "seconds": 0})
        without_corridor = self.read("jev-guarded/road-test-kitsilano/score")
        self.assertEqual(without_corridor["leaderboard"]["progress"], 1)
        self.assertIsNone(without_corridor["driven_corridor"])
        with_corridor = outcomes.view(self.evidence, "haiku-guarded/door-zone/score")
        measured = with_corridor["measurements"]
        self.assertEqual(measured["driven_corridor_method"], "driven-corridor-v1")
        self.assertIsInstance(measured["driven_corridor"]["score"], (int, float))
        self.assertEqual(
            with_corridor["provenance"]["driven_corridor_source"],
            "data/score-comparisons/claude-haiku-arena-2026-11-20.json",
        )

    def test_score_basis_coverage_matches_the_published_measurements(self):
        coverage = {}
        for publication, (_, drives) in self.evidence.items():
            panels = [self.read(f"{publication}/{drive}/score") for drive in drives]
            coverage[publication] = (
                sum(panel["leaderboard"] is not None for panel in panels),
                sum(panel["driven_corridor"] is not None for panel in panels),
            )
        self.assertEqual(
            coverage, {"jev-guarded": (62, 54), "jev-open": (62, 0), "haiku-guarded": (62, 62), "haiku-open": (62, 0)}
        )

    def test_disagreement_between_report_and_index_fails(self):
        _, drives = self.evidence["haiku-open"]
        report, drive = drives["flagger"]
        with self.assertRaisesRegex(ValueError, "drive measurements disagree"):
            outcomes.validate_drive({**report, "time_s": 3}, drive)
        with self.assertRaisesRegex(ValueError, "disagree on arrival"):
            outcomes.validate_drive(report, {**drive, "score_inputs": {**drive["score_inputs"], "arrived": True}})

    def test_cli_lists_selects_and_rejects_unknown_views(self):
        for args in (["--list"], ["--view", "jev-open/flagger/verdict"]):
            with self.subTest(args=args), redirect_stdout(StringIO()) as output:
                self.assertEqual(outcomes.main(args), 0)
                self.assertEqual(json.loads(output.getvalue())["format"], outcomes.FORMAT)
        with redirect_stderr(StringIO()) as diagnostics, redirect_stdout(StringIO()) as output:
            self.assertEqual(outcomes.main(["--view", "wrong/flagger/verdict"]), 1)
        self.assertIn("Use --list", diagnostics.getvalue())
        self.assertEqual(output.getvalue(), "")
