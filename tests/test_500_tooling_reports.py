"""CI report helpers: the soak summary's JSON verdicts and the replay-drift tape table."""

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

import helpers  # noqa: F401 (puts the repository on sys.path)
from scripts import report_replay_drift
from scripts.report_replay_drift import duration_text, matrix_markdown, replay_matrix

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("soak_summary_500", ROOT / "scripts" / "soak_summary.py")
soak_summary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(soak_summary)

TREE = "0123456789abcdef0123456789abcdef01234567"


def row(tape, **extra):
    return {
        "recording": tape,
        "manifest": {"source_commit": TREE, "engine": "node v22.23.4", "source_dirty": False},
        "total": 62,
        "passed": 61,
        **extra,
    }


class SoakSummaryJsonTest(unittest.TestCase):
    def test_json_lists_every_leg_with_its_status(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "legs"
            for name, payload in (
                ("good", {"results": [{"id": "a", "pass": True}, {"id": "b", "pass": True}]}),
                ("bad", {"results": [{"id": "c", "pass": False, "arrived": False, "failures": ["timeout"]}]}),
            ):
                (root / name).mkdir(parents=True)
                (root / name / "leg.txt").write_text(name)
                (root / name / "run.json").write_text(json.dumps(payload))
            (root / "broken").mkdir()
            (root / "broken" / "run.json").write_text("{")
            out = Path(tmp) / "summary.json"
            with (
                patch.object(soak_summary, "expected_legs", return_value=["good", "bad", "missing"]),
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}),
                redirect_stdout(StringIO()),
            ):
                self.assertEqual(soak_summary.main(root, json_path=out), 0)
            report = json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(report["format"], "jev-soak-summary/1")
            legs = {leg["leg"]: leg for leg in report["legs"]}
            self.assertEqual(list(legs), ["good", "bad", "missing", "broken"])
            self.assertEqual(legs["good"]["status"], "passed")
            self.assertEqual(legs["good"]["routes"], 2)
            self.assertEqual(legs["bad"]["status"], "failed")
            self.assertEqual(legs["bad"]["failures"], ["c: timeout"])
            self.assertEqual(legs["bad"]["stuck"], 1)
            self.assertEqual(legs["missing"]["status"], "missing")
            self.assertEqual(legs["broken"]["status"], "unreadable")
            self.assertEqual(report["coverage"], {"readable": 2, "missing": 1, "unreadable": 1, "routes": 3})
            self.assertEqual(report["categories"]["stuck"], 1)
            self.assertEqual(report["reasons"], {"timeout": 1})
            self.assertEqual(legs["bad"]["reasons"], {"timeout": 1})
            self.assertEqual(legs["good"]["reasons"], {})

    def test_reasons_count_each_failing_route_once_and_merge_compact_evidence(self):
        data = {
            "runs": [
                {
                    "id": "city/a",
                    "results": [
                        {"id": "a", "pass": False, "failures": ["timeout", "timeout"]},
                        {"id": "b", "pass": False, "failures": ["red light", "collision"]},
                        {"id": "c", "pass": True},
                    ],
                    "audits": [{"id": "d", "failures": ["red light"]}],
                },
                {"id": "city/b", "harness_error": "boom"},
            ]
        }
        self.assertEqual(
            soak_summary.leg_reasons(data), {"timeout": 1, "red light": 2, "collision": 1, "harness error": 1}
        )
        self.assertEqual(
            soak_summary.ranked_reasons(soak_summary.leg_reasons(data))[:2], [("red light", 2), ("collision", 1)]
        )

    def test_markdown_lists_reasons_over_all_legs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, failures in (("x", ["red light"]), ("y", ["red light", "stop sign"])):
                (root / name).mkdir()
                (root / name / "run.json").write_text(
                    json.dumps({"results": [{"id": "r", "pass": False, "arrived": True, "failures": failures}]})
                )
            out = StringIO()
            with (
                patch.object(soak_summary, "expected_legs", return_value=["x", "y"]),
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}),
                redirect_stdout(out),
            ):
                soak_summary.main(root)
            self.assertIn("Failure reasons over all legs: red light (2), stop sign (1).", out.getvalue())

    def test_an_unwritable_json_path_is_a_warning_not_a_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            stdout = StringIO()
            with (
                patch.object(soak_summary, "expected_legs", return_value=[]),
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}),
                redirect_stdout(stdout),
            ):
                self.assertEqual(soak_summary.main(Path(tmp), json_path=Path(tmp) / "no" / "x.json"), 0)
            self.assertIn("::warning title=City soak::could not write", stdout.getvalue())

    def test_workflow_keeps_the_json_summary(self):
        workflow = (ROOT / ".github" / "workflows" / "soak.yml").read_text(encoding="utf-8")
        self.assertIn("scripts/soak_summary.py legs --json soak-summary.json", workflow)
        self.assertIn("name: soak-summary", workflow)
        self.assertIn("retention-days: 90", workflow)
        # The summary job's upload must not be mistaken for a leg.
        self.assertNotIn("soak-summary", soak_summary.expected_legs())


class ReplayMatrixMarkdownTest(unittest.TestCase):
    def test_table_lists_each_tape(self):
        data = replay_matrix(
            [
                row("data/recordings/jev_a.json.gz"),
                row("data/recordings/b.json.gz", map="kitsilano", total=12, passed=12),
            ]
        )
        text = matrix_markdown(data)
        self.assertTrue(text.startswith("2 published tapes to replay"))
        self.assertIn("| data/recordings/jev\\_a.json.gz | arena_node.mjs | 62 | 22.23.4 | `0123456789ab` |", text)
        self.assertIn("| data/recordings/b.json.gz | bench_node.mjs | 12 | 22.23.4 |", text)

    def test_empty_matrix_keeps_the_notice(self):
        self.assertEqual(matrix_markdown({"include": []}), "No published replay tapes were found.\n")

    def test_cli_prints_markdown_for_the_published_index(self):
        result = subprocess.run(
            [sys.executable, str(ROOT / "scripts" / "report_replay_drift.py"), "matrix", "--markdown"],
            capture_output=True,
            text=True,
            check=True,
        )
        published = json.loads(
            subprocess.run(
                [sys.executable, str(ROOT / "scripts" / "report_replay_drift.py"), "matrix"],
                capture_output=True,
                text=True,
                check=True,
            ).stdout
        )
        rows = [line for line in result.stdout.splitlines() if line.startswith("| data/")]
        self.assertEqual(len(rows), len(published["include"]))


class ReplayDurationTest(unittest.TestCase):
    def test_duration_text(self):
        self.assertEqual(duration_text(12.34), "12.3 s")
        self.assertEqual(duration_text(245.9), "4 min 5 s")
        self.assertEqual(duration_text(3725), "1 h 2 min")

    def test_a_finished_replay_reports_its_wall_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            tape = root / "tape.json.gz"
            tape.touch()
            (root / "scripts").mkdir()
            (root / "scripts" / "arena_node.mjs").touch()
            out = StringIO()
            with (
                patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}),
                patch.object(report_replay_drift, "run_replay", return_value=("Exact", "2 drives matched")),
                patch.object(report_replay_drift.time, "monotonic", side_effect=[100.0, 342.5]),
                redirect_stdout(out),
            ):
                status = report_replay_drift.main(
                    ["run", str(root), str(tape), "arena_node.mjs", "2", "main", "--json"]
                )
            self.assertEqual(status, 0)
            verdict = json.loads(out.getvalue())
            self.assertEqual(verdict["seconds"], 242.5)

    def test_a_replay_that_never_ran_has_no_time(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = StringIO()
            with patch.dict("os.environ", {"GITHUB_STEP_SUMMARY": ""}), redirect_stdout(out):
                report_replay_drift.main(["run", str(Path(tmp) / "none"), "x.json.gz", "arena_node.mjs", "1", "main"])
            self.assertNotIn(" s)", out.getvalue())


if __name__ == "__main__":
    unittest.main()
