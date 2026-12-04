"""inspect_run.py's score loss reports and --output (scripts/run_insights/breakdown.py)."""

from __future__ import annotations

import gzip
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.run_insights import breakdown, scores

ROOT = Path(__file__).resolve().parents[1]


def drive(route, **fields):
    return {
        "id": route,
        "pass": True,
        "arrived": True,
        "failures": [],
        "time_s": 80.0,
        "stopped_s": 20.0,
        "distance_m": 600.0,
        "progress": 1.0,
        "collisions": 0,
        "rms_jerk": 2.5,
        "hard_brakes": 1,
        "max_lat_accel": 3.0,
        "min_ttc_s": 3.1,
        "min_headway_s": 1.5,
        "safety_brakes": 0,
        "tags": {"length_m": 600, "signals": 2, "stops": 1, "lefts": 1, "rights": 0},
        **fields,
    }


class BreakdownTest(unittest.TestCase):
    def test_losses_and_the_score_make_100(self):
        for row in (drive("a"), drive("b", collisions=1), drive("c", arrived=False, progress=0.4)):
            loss = sum(breakdown.score_loss(row).values())
            self.assertAlmostEqual(loss + scores.raw_scores(row)["score"], 100)

    def test_measures_weigh_up_to_the_comfort_and_margin_scores(self):
        row = drive("a", safety_brakes=1)
        parts = breakdown.measures(row)
        for weights, score in (
            (breakdown.COMFORT, scores.comfort_score(row)),
            (breakdown.MARGIN, scores.margin_score(row)),
        ):
            self.assertAlmostEqual(100 * sum(weight * parts[name] for name, weight in weights), score)

    def test_pass_interval_is_the_wilson_interval(self):
        rows = [drive(str(i), **({"pass": False} if i < 3 else {})) for i in range(12)]
        (row,) = breakdown.report_pass_interval(rows)["rows"]
        # (the figures bench/stats.js wilsonInterval gives for 9 of 12)
        self.assertEqual((row["passed"], row["drives"], row["rate"]), (9, 12, 0.75))
        self.assertAlmostEqual(row["low"], 0.468, places=2)
        self.assertAlmostEqual(row["high"], 0.911, places=2)
        self.assertIsNone(breakdown.report_pass_interval([])["rows"][0]["rate"])


class InspectCliTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.dir = Path(directory.name)
        config = {"brain": "rules", "map": "kitsilano", "seed": 1, "count": 3, "pack": 3, "features": "city"}
        before = [drive("s1-1"), drive("s1-2"), drive("s1-3", rms_jerk=6.0)]
        after = [drive("s1-1", collisions=1, failures=["collision"], **{"pass": False}), *before[1:]]
        for name, rows in (("before", before), ("after", after)):
            (self.dir / f"{name}.json").write_text(json.dumps({"config": config, "results": rows}))

    def inspect(self, *args):
        command = [sys.executable, str(ROOT / "scripts/inspect_run.py"), *map(str, args)]
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)

    def test_breakdown_reports(self):
        listed = self.inspect("--list-breakdown")
        self.assertEqual(listed.returncode, 0, listed.stderr)
        for report in (*breakdown.REPORTS, *breakdown.PAIRED_REPORTS):
            self.assertIn(report, listed.stdout)
        out = json.loads(self.inspect(self.dir / "before.json", "--breakdown").stdout)
        self.assertEqual(out["breakdown-score-loss"]["rows"][0]["id"], "s1-3")
        self.assertEqual(out["breakdown-measure-means"]["rows"][0]["measure"], "jerk")

    def test_paired_loss_names_the_cause(self):
        args = (self.dir / "before.json", "--compare", self.dir / "after.json", "breakdown-paired-loss")
        text = self.inspect(*args)
        self.assertEqual(text.returncode, 0, text.stderr)
        row = json.loads(text.stdout)["reports"]["breakdown-paired-loss"]["rows"][0]
        self.assertEqual(row["id"], "s1-1")
        self.assertEqual(row["change"], row["margin"])
        self.assertLess(row["margin"], -20)
        alone = self.inspect(self.dir / "before.json", "breakdown-paired-loss")
        self.assertIn("require --compare", alone.stderr)

    def test_output_file(self):
        report = self.dir / "before.json"
        target = self.dir / "loss.json.gz"
        done = self.inspect(report, "breakdown-score-loss", "--output", target)
        self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
        printed = self.inspect(report, "breakdown-score-loss").stdout
        self.assertEqual(gzip.decompress(target.read_bytes()).decode(), printed)
        saved = report.read_bytes()
        self.assertNotEqual(self.inspect(report, "--breakdown", "--output", report).returncode, 0)
        self.assertEqual(report.read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
