"""The historical open-track flag catalog reads both complete 20 November publications."""

import copy
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO

import helpers  # noqa: F401

from scripts import open_track_flags as flags


class OpenTrackFlags(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.asset = flags.results.read_json(flags.recorded.OUTPUT)
        cls.publications = flags.load_publications(cls.asset)
        cls.choices = flags.catalog(cls.publications)

    def test_all_views_resolve_and_reconcile_with_each_publication(self):
        self.assertEqual(len(self.choices), 1280)
        rollups = {}
        by_drive = {}
        for key, selection in self.choices.items():
            report = flags.view(self.publications, selection)
            scope, target, check = selection
            self.assertEqual(key, f"{scope}/{target}/{check}")
            self.assertEqual(report["check"], check)
            if scope == "drive":
                by_drive[target, check] = report["drives"]
            else:
                self.assertEqual(report["drives_observed"], 62)
                rollups[target, check] = report
        self.assertEqual(len(by_drive), 1240)
        self.assertEqual(len(rollups), 40)
        for (target, check), rollup in rollups.items():
            affected = {
                drive: drivers[target]["flags_for_check"]
                for (drive, key), drivers in by_drive.items()
                if key == check and drivers[target]["flags_for_check"]
            }
            self.assertEqual(rollup["drives_with_flags_for_check"], len(affected))
            self.assertEqual(rollup["flags_for_check"], sum(affected.values()))
            self.assertEqual({row["drive"]: row["flags_for_check"] for row in rollup["affected_drives"]}, affected)
        for key, total in (("jev-open", 8), ("haiku-open", 216)):
            self.assertEqual(sum(rollups[key, check]["flags_for_check"] for check in flags.CHECKS), total)
        haiku_red = rollups["haiku-open", "runs_red"]
        self.assertGreater(haiku_red["decisions"], sum(row["decisions"] for row in haiku_red["affected_drives"]))
        self.assertAlmostEqual(haiku_red["flags_for_check_per_1000_decisions"], 39000 / haiku_red["decisions"])

    def test_flagger_prediction_and_drive_audit_stay_distinct(self):
        report = flags.view(self.publications, self.choices["drive/flagger/runs_flagger_stop"])
        jev, haiku = (report["drives"][key] for key in flags.PUBLICATIONS)
        self.assertTrue(jev["pass"])
        self.assertEqual(jev["flags_for_check_per_1000_decisions"], 0)
        self.assertFalse(haiku["pass"])
        self.assertEqual(haiku["failures"], ["timeout"])
        self.assertEqual(haiku["flags_for_check"], 8)
        self.assertAlmostEqual(haiku["flags_for_check_per_1000_decisions"], 8000 / haiku["decisions"])
        self.assertEqual(haiku["source"]["track"], "open")
        self.assertEqual(haiku["source"]["suite_version"], "legacy")
        empty_drive = {"decisions": 0, "flagged_choices": 0, "flagged_by_check": {}}
        self.assertIsNone(flags.flag_metrics(empty_drive, "runs_flagger_stop")["flags_for_check_per_1000_decisions"])

    def test_invalid_or_missing_flag_counter_fails_instead_of_becoming_zero(self):
        for counts in (None, {"unknown_check": 5}, {"runs_stop": 1}, {"runs_stop": True}):
            asset = copy.deepcopy(self.asset)
            publication = next(p for p in asset["publications"] if p["id"] == "haiku-open")
            publication["drives"][0]["flagged_by_check"] = counts
            with self.subTest(counts=counts), self.assertRaisesRegex(ValueError, "invalid flags"):
                flags.load_publications(asset)

    def test_cli_lists_selects_and_rejects_unknown_ids(self):
        example = "publication/haiku-open/runs_red"
        with redirect_stdout(StringIO()) as stdout:
            self.assertEqual(flags.main(["--list"]), 0)
        listing = json.loads(stdout.getvalue())
        self.assertEqual(listing["total"], len(listing["views"]))
        self.assertIn(example, listing["views"])
        with redirect_stdout(StringIO()) as stdout:
            self.assertEqual(flags.main(["--view", example]), 0)
        output = json.loads(stdout.getvalue())
        self.assertEqual(output["id"], example)
        self.assertEqual(output["flags_for_check"], 39)
        with redirect_stderr(StringIO()) as stderr, self.assertRaises(SystemExit) as failure:
            flags.main(["--view", "publication/haiku-guarded/runs_red"])
        self.assertEqual(failure.exception.code, 1)
        self.assertIn("unknown view", stderr.getvalue())
