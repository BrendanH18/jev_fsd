"""Week-over-week soak comparisons: soak_summary.py's --previous section and --compare mode."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "soak_summary.py"
spec = importlib.util.spec_from_file_location("soak_summary_k2", SCRIPT)
soak_summary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(soak_summary)


def summary(legs, reasons=None, coverage=None):
    return {
        "format": "jev-soak-summary/1",
        "legs": legs,
        "coverage": coverage or {"readable": len(legs), "missing": 0, "unreadable": 0, "routes": 4},
        "categories": {},
        "reasons": reasons or {},
    }


LAST_WEEK = summary(
    [
        {"leg": "soak-0", "status": "failed", "failures": ["kitsilano/1 s1-2: timeout", "kitsilano/1 s1-3: collision"]},
        {"leg": "soak-1", "status": "passed", "failures": []},
        {"leg": "city dry parking", "status": "failed", "failures": ["s1-4: not parked"]},
        {"leg": "old leg", "status": "passed", "failures": []},
    ],
    reasons={"timeout": 1, "collision": 1, "not parked": 1},
)
THIS_WEEK = summary(
    [
        {"leg": "soak-0", "status": "failed", "failures": ["kitsilano/1 s1-2: stuck", "kitsilano/1 s1-7: red light"]},
        {"leg": "soak-1", "status": "failed", "failures": ["toronto/2 s2-1: collision"]},
        {"leg": "city dry parking", "status": "passed", "failures": []},
        {"leg": "new leg", "status": "missing"},
    ],
    reasons={"stuck": 1, "red light": 1, "collision": 1},
    coverage={"readable": 3, "missing": 1, "unreadable": 0, "routes": 4},
)


class CompareSummariesTest(unittest.TestCase):
    def test_legs_routes_reasons_and_coverage_that_moved(self):
        c = soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK)
        self.assertEqual(c["format"], "jev-soak-comparison/1")
        self.assertEqual(c["newly_failing_legs"], ["soak-1"])
        self.assertEqual(c["fixed_legs"], ["city dry parking"])
        self.assertEqual(c["new_legs"], ["new leg"])
        self.assertEqual(c["dropped_legs"], ["old leg"])
        # (s1-2 fails for another reason: the same failing route, not a new one)
        self.assertEqual(c["routes"]["soak-0"], {"new": ["kitsilano/1 s1-7"], "fixed": ["kitsilano/1 s1-3"]})
        self.assertEqual(c["routes"]["soak-1"], {"new": ["toronto/2 s2-1"], "fixed": []})
        self.assertEqual(c["routes"]["city dry parking"], {"new": [], "fixed": ["s1-4"]})
        self.assertEqual(c["reasons"]["timeout"], [1, 0])
        self.assertEqual(c["reasons"]["stuck"], [0, 1])
        self.assertNotIn("collision", c["reasons"])
        self.assertEqual(c["coverage"], {"readable": [4, 3], "missing": [0, 1]})
        self.assertEqual(c["categories"], {})
        moved = soak_summary.compare_summaries(
            {**LAST_WEEK, "categories": {"throws": 0, "stuck": 1, "collisions": 1, "audits": 2}},
            {**THIS_WEEK, "categories": {"throws": 1, "stuck": 1, "collisions": 0, "audits": 2}},
        )
        self.assertEqual(moved["categories"], {"throws": [0, 1], "collisions": [1, 0]})
        self.assertIn("- Failure categories: throws 0 → 1, collisions 1 → 0.", soak_summary.comparison_markdown(moved))

    def test_markdown_lists_each_change_and_says_when_nothing_changed(self):
        text = soak_summary.comparison_markdown(soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK))
        for expected in (
            "### Since the previous soak",
            "- Legs now failing: soak-1.",
            "- Legs fixed: city dry parking.",
            "- New legs: new leg.",
            "- Legs no longer run: old leg.",
            "- soak-0: newly failing kitsilano/1 s1-7; fixed kitsilano/1 s1-3.",
            "- Failure reasons: not parked 1 → 0, red light 0 → 1, stuck 0 → 1, timeout 1 → 0.",
            "- Coverage: readable 4 → 3, missing 0 → 1.",
        ):
            self.assertIn(expected, text)
        same = soak_summary.comparison_markdown(soak_summary.compare_summaries(LAST_WEEK, LAST_WEEK))
        self.assertIn("Nothing changed", same)

    def test_other_formats_are_refused(self):
        with self.assertRaisesRegex(ValueError, "previous summary is not jev-soak-summary/1"):
            soak_summary.compare_summaries({"legs": []}, THIS_WEEK)

    def test_compare_mode_reads_two_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            a, b = Path(tmp) / "a.json", Path(tmp) / "b.json"
            a.write_text(json.dumps(LAST_WEEK), encoding="utf-8")
            b.write_text(json.dumps(THIS_WEEK), encoding="utf-8")
            run = subprocess.run(
                [sys.executable, str(SCRIPT), "--compare", str(a), str(b)], capture_output=True, text=True, check=False
            )
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertTrue(run.stdout.startswith("## City soak changes\n"))
            self.assertIn("Legs now failing: soak-1", run.stdout)
            out = Path(tmp) / "comparison.json"
            run = subprocess.run(
                [sys.executable, str(SCRIPT), "--compare", str(a), str(b), "--comparison-json", str(out)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 0, run.stderr)
            saved = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(saved, soak_summary.compare_summaries(LAST_WEEK, THIS_WEEK))
            run = subprocess.run(
                [sys.executable, str(SCRIPT), str(tmp), "--comparison-json", str(out)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 2)
            self.assertIn("--comparison-json needs --compare", run.stderr)
            bad = Path(tmp) / "bad.json"
            bad.write_text("{}", encoding="utf-8")
            run = subprocess.run(
                [sys.executable, str(SCRIPT), "--compare", str(a), str(bad)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 2)
            self.assertIn("is not a jev-soak-summary/1 file", run.stderr)
            # (the right format tag over broken legs is refused too, not a traceback)
            bad.write_text(json.dumps({**THIS_WEEK, "legs": [None]}), encoding="utf-8")
            run = subprocess.run(
                [sys.executable, str(SCRIPT), "--compare", str(a), str(bad)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 2)
            self.assertIn("leg 1 is not a leg record", run.stderr)
            bad.write_text(json.dumps({**THIS_WEEK, "legs": THIS_WEEK["legs"] * 2}), encoding="utf-8")
            run = subprocess.run(
                [sys.executable, str(SCRIPT), "--compare", str(a), str(bad)],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(run.returncode, 2)
            self.assertIn("twice", run.stderr)

    def test_previous_adds_the_comparison_to_the_run_summary(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "artifacts"
            (root / "leg").mkdir(parents=True)
            (root / "leg" / "leg.txt").write_text("soak-1", encoding="utf-8")
            (root / "leg" / "run.json").write_text(
                json.dumps({"results": [{"id": "s1-1", "pass": False, "failures": ["timeout"], "arrived": False}]}),
                encoding="utf-8",
            )
            previous = Path(tmp) / "previous.json"
            previous.write_text(json.dumps(summary([{"leg": "soak-1", "status": "passed", "failures": []}])))
            out = Path(tmp) / "summary.md"
            with (
                patch.object(soak_summary, "expected_legs", return_value=["soak-1"]),
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": str(out)}),
                redirect_stdout(StringIO()),
            ):
                self.assertEqual(soak_summary.main(root, previous=previous), 0)
            text = out.read_text(encoding="utf-8")
            self.assertIn("| soak-1 | 1 | s1-1: timeout |", text)
            self.assertIn("### Since the previous soak", text)
            self.assertIn("- Legs now failing: soak-1.", text)
            self.assertIn("- soak-1: newly failing s1-1.", text)

    def test_an_unreadable_previous_summary_is_a_warning_not_a_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            stdout = StringIO()
            with (
                patch.object(soak_summary, "expected_legs", return_value=[]),
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": str(Path(tmp) / "s.md")}),
                redirect_stdout(stdout),
            ):
                self.assertEqual(soak_summary.main(Path(tmp) / "none", previous=Path(tmp) / "absent.json"), 0)
            self.assertIn("could not compare with", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
