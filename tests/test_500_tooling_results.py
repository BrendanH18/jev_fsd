"""Read-only views of the published results: --list prints the generated rows without writing them."""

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
spec = importlib.util.spec_from_file_location("build_results_500", ROOT / "scripts" / "build_results.py")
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


class ListRowsTest(unittest.TestCase):
    def test_json_listing_matches_the_published_rows_and_writes_nothing(self):
        published = json.loads((ROOT / "data" / "results.json").read_text(encoding="utf-8"))
        before = (ROOT / "data" / "results.json").read_bytes(), (ROOT / "README.md").read_bytes()
        status, out, _ = run(["--list", "--json"])
        self.assertEqual(status, 0)
        rows = json.loads(out)
        self.assertEqual(len(rows), len(published["rows"]))
        for listed, row in zip(rows, published["rows"], strict=True):
            self.assertEqual(listed["driver"], row["driver"])
            self.assertEqual(listed["suite_version"], row["suite_version"])
            self.assertEqual(listed["passed"], f"{row['passed']}/{row['total']}")
            self.assertEqual(listed["recording"], row["recording"])
        self.assertEqual(before, ((ROOT / "data" / "results.json").read_bytes(), (ROOT / "README.md").read_bytes()))

    def test_text_listing_has_one_tab_separated_line_per_row(self):
        published = json.loads((ROOT / "data" / "results.json").read_text(encoding="utf-8"))
        status, out, _ = run(["--list"])
        self.assertEqual(status, 0)
        lines = out.splitlines()
        self.assertEqual(len(lines), len(published["rows"]))
        self.assertTrue(all(len(line.split("\t")) == 9 for line in lines))
        self.assertEqual(lines[0].split("\t")[0], published["rows"][0]["driver"])

    def test_filters_select_drivers_and_suite_versions(self):
        published = json.loads((ROOT / "data" / "results.json").read_text(encoding="utf-8"))
        status, out, _ = run(["--list", "--json", "--driver", "rules", "--suite-version", "v2"])
        self.assertEqual(status, 0)
        rows = json.loads(out)
        expected = [r for r in published["rows"] if r["driver"] == "rules" and r["suite_version"] == "v2"]
        self.assertEqual(len(rows), len(expected))
        self.assertTrue(rows)
        self.assertTrue(all(r["driver"] == "rules" and r["suite_version"] == "v2" for r in rows))
        status, out, _ = run(["--list", "--json", "--driver", "rules", "--driver", "cautious"])
        self.assertEqual({r["driver"] for r in json.loads(out)}, {"rules", "cautious"})
        status, out, _ = run(["--list", "--json", "--driver", "nobody"])
        self.assertEqual(json.loads(out), [])
        status, _, err = run(["--driver", "rules"])
        self.assertEqual(status, 2)
        self.assertIn("filter --list", err)

    def test_listing_refuses_write_and_check_modes(self):
        for argv in (["--list", "--check"], ["--list", "--diff"], ["--list", "--validate-all"]):
            with self.subTest(argv=argv):
                status, _, err = run(argv)
                self.assertEqual(status, 2)
                self.assertIn("--list cannot be combined", err)

    def test_json_needs_a_read_mode(self):
        status, _, err = run(["--json"])
        self.assertEqual(status, 2)
        self.assertIn("--json requires --validate-all or --list", err)


if __name__ == "__main__":
    unittest.main()
