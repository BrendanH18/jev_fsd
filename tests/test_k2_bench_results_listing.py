"""Published-row listings: build_results.py --list filters by track and map and prints a Markdown table,
all without writing data/results.json or the README."""

from __future__ import annotations

import importlib.util
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

import helpers  # noqa: F401  (puts the repository on sys.path)

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build_results_k2", ROOT / "scripts" / "build_results.py")
build_results = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = build_results
spec.loader.exec_module(build_results)


def run(argv):
    out, err = StringIO(), StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            status = build_results.main(argv)
        except SystemExit as exit:
            status = exit.code
    return status, out.getvalue(), err.getvalue()


def outputs():
    return (ROOT / "data" / "results.json").read_bytes(), (ROOT / "README.md").read_bytes()


class ListingTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = outputs()
        status, out, _ = run(["--list", "--json"])
        assert status == 0
        cls.rows = json.loads(out)

    def tearDown(self):
        self.assertEqual(outputs(), self.before)

    def test_track_and_map_filters(self):
        tracks = sorted({row["track"] for row in self.rows})
        self.assertIn("open", tracks)
        status, out, _ = run(["--list", "--json", "--track", "open"])
        self.assertEqual(status, 0)
        listed = json.loads(out)
        self.assertEqual(listed, [row for row in self.rows if row["track"] == "open"])
        some_map = next(row["map"] for row in self.rows if row["map"])
        status, out, _ = run(["--list", "--json", "--map", some_map, "--track", "guarded"])
        self.assertEqual(json.loads(out), [r for r in self.rows if r["map"] == some_map and r["track"] == "guarded"])

    def test_markdown_table(self):
        status, out, _ = run(["--list", "--markdown", "--track", "open"])
        self.assertEqual(status, 0)
        lines = out.splitlines()
        self.assertEqual(
            lines[0], "| driver | suite_version | track | suite | map | weather | passed | date | recording |"
        )
        self.assertEqual(lines[1], "|---|---|---|---|---|---|---|---|---|")
        open_rows = [row for row in self.rows if row["track"] == "open"]
        self.assertEqual(len(lines), 2 + len(open_rows))
        self.assertTrue(lines[2].startswith(f"| {open_rows[0]['driver']} | "))
        self.assertNotIn("| None |", out)

    def test_since_keeps_rows_from_that_day_on(self):
        days = sorted({row["date"] for row in self.rows if row["date"]})
        self.assertGreater(len(days), 1)
        status, out, _ = run(["--list", "--json", "--since", days[-1]])
        self.assertEqual(status, 0)
        self.assertEqual(json.loads(out), [row for row in self.rows if row["date"] and row["date"] >= days[-1]])
        status, _, err = run(["--list", "--since", "2026-13-01"])
        self.assertEqual(status, 2)
        self.assertIn("calendar day", err)

    def test_filters_and_markdown_need_list(self):
        for argv in (
            ["--track", "open"],
            ["--map", "kitsilano"],
            ["--markdown"],
            ["--since", "2026-11-20"],
            ["--list", "--markdown", "--json"],
        ):
            with self.subTest(argv=argv):
                status, _, err = run(argv)
                self.assertEqual(status, 2)
                self.assertTrue(err)


if __name__ == "__main__":
    unittest.main()
