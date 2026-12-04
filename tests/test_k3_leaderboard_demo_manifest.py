"""Third-thousand batch, leaderboard and demo: the demo manifest tool's size report and text output."""

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from scripts import demo_manifest

A = "a" * 64
B = "b" * 64


def manifest(files):
    required = {"index.html": (100, A), "results.html": (200, A), "demo-data/catalog.json": (300, A)}
    entries = {**required, **files}
    return {
        "format": demo_manifest.FORMAT,
        "files": [{"path": path, "bytes": size, "sha256": digest} for path, (size, digest) in sorted(entries.items())],
    }


def run(argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = demo_manifest.main(argv)
    return code, out.getvalue(), err.getvalue()


class ManifestSizeTests(unittest.TestCase):
    def setUp(self):
        self.before = manifest({"js/app.js": (1000, A), "js/old.js": (400, A), "css/app.css": (50, A)})
        self.after = manifest({"js/app.js": (1600, B), "js/new.js": (90, A), "css/app.css": (50, B)})

    def test_a_comparison_says_where_the_bytes_went(self):
        result = demo_manifest.compare(self.before, self.after)
        self.assertFalse(result["match"])
        self.assertEqual(result["bytes_delta"], result["after_bytes"] - result["before_bytes"])
        self.assertEqual(result["bytes_delta"], 290)
        self.assertEqual(
            {entry["path"]: entry["bytes_delta"] for entry in result["changed"]},
            {
                "css/app.css": 0,
                "js/app.js": 600,
            },
        )
        # Largest movement first; a file whose bytes changed but whose size did not is left out.
        self.assertEqual(
            result["largest_changes"],
            [
                {"path": "js/app.js", "bytes_delta": 600},
                {"path": "js/old.js", "bytes_delta": -400},
                {"path": "js/new.js", "bytes_delta": 90},
            ],
        )

    def test_matching_packages_report_no_movement(self):
        result = demo_manifest.compare(self.before, self.before)
        self.assertTrue(result["match"])
        self.assertEqual(result["bytes_delta"], 0)
        self.assertEqual(result["largest_changes"], [])

    def test_largest_changes_stop_at_ten(self):
        after = manifest({f"data/{n:02}.json": (n + 1, A) for n in range(15)})
        result = demo_manifest.compare(manifest({}), after)
        self.assertEqual(len(result["largest_changes"]), 10)
        self.assertEqual(result["largest_changes"][0], {"path": "data/14.json", "bytes_delta": 15})

    def test_text_format_lists_each_difference(self):
        text = demo_manifest.comparison_text(demo_manifest.compare(self.before, self.after))
        self.assertEqual(
            text.splitlines(),
            [
                "The packages differ: 1 added, 1 removed, 2 changed, 3 unchanged.",
                "Size: 2050 to 2340 bytes (+290).",
                "Added:",
                "  js/new.js (90 bytes)",
                "Removed:",
                "  js/old.js (400 bytes)",
                "Changed:",
                "  css/app.css (0 bytes)",
                "  js/app.js (+600 bytes)",
            ],
        )
        same = demo_manifest.comparison_text(demo_manifest.compare(self.before, self.before))
        self.assertEqual(same, "The packages match: 6 files, 2050 bytes.\n")

    def test_summary_groups_by_directory_and_type(self):
        summary = demo_manifest.summarize(self.before)
        self.assertEqual(summary["format"], "jev-demo-file-summary/1")
        self.assertEqual(summary["files"], 6)
        self.assertEqual(summary["bytes"], 2050)
        self.assertEqual(
            summary["by_directory"],
            {
                "js": {"files": 2, "bytes": 1400},
                "(root)": {"files": 2, "bytes": 300},
                "demo-data": {"files": 1, "bytes": 300},
                "css": {"files": 1, "bytes": 50},
            },
        )
        self.assertEqual(list(summary["by_directory"]), ["js", "(root)", "demo-data", "css"])
        self.assertEqual(summary["by_type"]["js"], {"files": 2, "bytes": 1400})
        self.assertEqual(summary["by_type"]["html"], {"files": 2, "bytes": 300})
        self.assertEqual(summary["largest_files"][0], {"path": "js/app.js", "bytes": 1000})
        odd = demo_manifest.summarize(manifest({"LICENSE": (7, A), ".nojekyll": (0, A), "a/b.tar.GZ": (5, A)}))
        self.assertEqual(odd["by_type"]["(none)"], {"files": 2, "bytes": 7})
        self.assertEqual(odd["by_type"]["gz"], {"files": 1, "bytes": 5})


class ManifestCommandTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        self.before = root / "before.json"
        self.after = root / "after.json"
        self.before.write_text(json.dumps(manifest({"js/app.js": (1000, A)})))
        self.after.write_text(json.dumps(manifest({"js/app.js": (1200, B)})))

    def test_compare_prints_text_when_asked(self):
        code, out, _ = run(["compare", str(self.before), str(self.after), "--format", "text"])
        self.assertEqual(code, 0)
        self.assertIn("The packages differ: 0 added, 0 removed, 1 changed, 3 unchanged.", out)
        self.assertIn("  js/app.js (+200 bytes)", out)
        code, out, _ = run(["compare", str(self.before), str(self.after), "--format", "text", "--check"])
        self.assertEqual(code, 1)
        code, out, _ = run(["compare", str(self.before), str(self.before), "--format", "text", "--check"])
        self.assertEqual((code, out), (0, "The packages match: 4 files, 1600 bytes.\n"))

    def test_json_stays_the_default(self):
        code, out, _ = run(["compare", str(self.before), str(self.after)])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["bytes_delta"], 200)

    def test_verify_prints_text_when_asked(self):
        package = Path(self.directory.name) / "site"
        (package / "demo-data").mkdir(parents=True)
        for name in ("index.html", "results.html", "demo-data/catalog.json"):
            (package / name).write_text(name)
        listed = Path(self.directory.name) / "listed.json"
        code, out, _ = run(["create", str(package)])
        self.assertEqual(code, 0)
        listed.write_text(out)
        code, out, _ = run(["verify", str(package), str(listed), "--format", "text"])
        self.assertEqual(code, 0)
        self.assertTrue(out.startswith("The packages match: 3 files"))
        (package / "extra.txt").write_text("more")
        code, out, _ = run(["verify", str(package), str(listed), "--format", "text"])
        self.assertEqual(code, 1)
        self.assertIn("Added:\n  extra.txt (4 bytes)", out)

    def test_summary_command(self):
        code, out, _ = run(["summary", str(self.before)])
        self.assertEqual(code, 0)
        summary = json.loads(out)
        self.assertEqual(summary["files"], 4)
        self.assertEqual(summary["by_directory"]["js"], {"files": 1, "bytes": 1000})
        code, _, err = run(["summary", str(Path(self.directory.name) / "missing.json")])
        self.assertEqual(code, 2)
        self.assertTrue(err)
        with self.assertRaises(SystemExit):
            run(["summary", str(self.before), "--format", "text"])


if __name__ == "__main__":
    unittest.main()
