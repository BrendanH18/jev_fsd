"""Second-thousand batch (08, python): verify_jev.py's offline JSON report, notes, --list and
--estimate. No test here makes a model call: each one fails if a live client is built."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from scripts import verify_jev

QUESTIONS = {
    "motion": {"type": "choice", "instructions": "Pick", "criteria": {"drive": None, "stop": None}},
    "vector": {"type": "choice", "instructions": "Pick", "criteria": {"keep": None, "left": None}},
}


def run(*args):
    out, err = io.StringIO(), io.StringIO()
    with (
        patch.object(verify_jev, "JevClient", side_effect=AssertionError("no live client in these tests")),
        contextlib.redirect_stdout(out),
        contextlib.redirect_stderr(err),
    ):
        try:
            code = verify_jev.main(["verify_jev.py", *args])
        except SystemExit as exit_error:
            code = exit_error.code
    return code, out.getvalue(), err.getvalue()


class VerifyToolTests(unittest.TestCase):
    def setUp(self):
        self.dir = Path(self.enterContext(tempfile.TemporaryDirectory()))

    def write(self, filename, **snap):
        path = self.dir / filename
        path.write_text(json.dumps({"name": path.stem, "state": {}, "questions": QUESTIONS, **snap}))
        return path

    def test_offline_json_lists_every_file_with_its_verdict_and_notes(self):
        self.write("a.json", expect={"motion": "stop", "vector_not_in": ["right"]})
        self.write("b.json", expect={"motion": "stopp"})
        (self.dir / "c.json").write_text("{")
        code, out, _ = run("--offline", "--json", str(self.dir))
        self.assertEqual(code, 1)
        report = json.loads(out)
        self.assertEqual((report["total"], report["invalid"]), (3, 2))
        records = {r["file"]: r for r in report["snapshots"]}
        self.assertTrue(records["a.json"]["valid"])
        self.assertEqual(records["a.json"]["notes"], ["vector_not_in names no asked option, so it can never fail"])
        self.assertIn("expected motion is not an asked option", records["b.json"]["error"])
        self.assertFalse(records["c.json"]["valid"])

    def test_json_needs_offline(self):
        self.assertEqual(run("--json", str(self.write("a.json")))[0], 2)

    def test_offline_text_prints_notes_under_valid_snapshots(self):
        self.write("a.json", expect={"vector_in": ["keep", "straight"]})
        self.write("b.json", name="a")
        code, out, _ = run("--offline", str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("    note: vector_in also names straight, which is not asked", out)
        self.assertIn("    note: name 'a' is also used by a.json", out)

    def test_overlong_instructions_are_noted_against_the_budget(self):
        long = {**QUESTIONS, "vector": {**QUESTIONS["vector"], "instructions": "w" * 4500}}
        self.write("a.json", questions=long)
        code, out, _ = run("--offline", str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("note: vector instructions are 4500 characters, over the 4000 budget", out)

    def test_a_state_near_the_size_limit_is_noted(self):
        self.write("a.json", state={"blob": "s" * 21000})
        code, out, _ = run("--offline", str(self.dir))
        self.assertEqual(code, 0)
        self.assertRegex(out, r"note: state is 210\d\d bytes, 8\d% of the 24576-byte limit")

    def test_list_says_what_each_snapshot_asks_and_expects(self):
        self.write("a.json", expect={"motion": "stop", "motion_min_p": 0.7, "vector_in": ["keep"]})
        code, out, _ = run("--list", str(self.dir))
        self.assertEqual(code, 0)
        self.assertIn("asks motion (2 options), vector (2 options); expects motion stop p>=0.70; vector in keep", out)
        self.write("b.json")
        self.assertIn("expects nothing", run("--list", str(self.dir / "b.json"))[1])

    def test_estimate_prices_a_live_run_without_calling_the_model(self):
        path = self.write("a.json")
        code, out, _ = run("--estimate", str(path))
        self.assertEqual(code, 0)
        size = len(json.dumps({"state": {}, "questions": QUESTIONS}, ensure_ascii=False))
        self.assertIn("about %5d input tokens" % -(-size // 4), out)
        self.assertIn("no model was called", out)

    def test_modes_are_exclusive(self):
        path = str(self.write("a.json"))
        for args in (("--offline", "--list"), ("--list", "--estimate"), ("--offline", "--estimate")):
            with self.subTest(args=args):
                self.assertEqual(run(*args, path)[0], 2)

    def test_the_committed_jev_cases_stay_valid_and_their_notes_are_listed(self):
        code, out, _ = run("--offline", "--json", str(verify_jev.FIXTURES_DIR))
        report = json.loads(out)
        self.assertEqual(code, 0)
        self.assertEqual(report["invalid"], 0)
        self.assertEqual(report["total"], len(list(verify_jev.FIXTURES_DIR.glob("*.json"))))


if __name__ == "__main__":
    unittest.main()
