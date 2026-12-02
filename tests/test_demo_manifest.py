import contextlib
import hashlib
import io
import json
import shutil
import stat
import tempfile
import unittest
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from scripts import demo_manifest


class DemoManifestTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        self.site = self.directory / "site"
        (self.site / "demo-data").mkdir(parents=True)
        for path in demo_manifest.ROOT_ASSETS:
            (self.site / path).write_bytes(path.encode())
        (self.site / ".nojekyll").touch()

    def cli(self, *argv):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = demo_manifest.main([str(arg) for arg in argv])
        return code, json.loads(out.getvalue()) if out.getvalue() else None, err.getvalue()

    def manifest(self):
        code, result, err = self.cli("create", self.site)
        self.assertEqual(code, 0, err)
        path = self.directory / "site.json"
        path.write_text(json.dumps(result), encoding="utf-8")
        return path, result

    def test_reproducible_manifest_verifies_a_transferred_copy(self):
        path, result = self.manifest()
        asset_paths = [entry["path"] for entry in result["files"]]
        self.assertEqual(asset_paths, sorted(demo_manifest.ROOT_ASSETS | {".nojekyll"}))
        self.assertEqual(result["files"][0]["sha256"], hashlib.sha256(b"").hexdigest())
        copy = self.directory / "download"
        shutil.copytree(self.site, copy)
        self.assertEqual(self.cli("create", copy), (0, result, ""))
        code, verified, err = self.cli("verify", copy, path)
        self.assertEqual(code, 0, err)
        self.assertTrue(verified["match"])
        self.assertEqual(verified["matching_files"], 4)

    def test_missing_new_and_changed_assets_are_distinct(self):
        path, _ = self.manifest()
        (self.site / "results.html").write_bytes(b"RESULTS.HTML")  # Same byte length, different digest.
        (self.site / "index.html").unlink()
        (self.site / "extra.js").write_bytes(b"example")
        code, failed, _ = self.cli("verify", self.site, path)
        self.assertEqual(code, 1)
        self.assertFalse(failed["match"])
        self.assertEqual(failed["matching_files"], 2)
        self.assertEqual(failed["removed"][0]["path"], "index.html")
        self.assertEqual(failed["added"][0]["path"], "extra.js")
        self.assertEqual(failed["changed"][0]["path"], "results.html")
        self.assertEqual(failed["changed"][0]["bytes_delta"], 0)
        self.assertIn("lacks index.html", self.cli("create", self.site)[2])

    def test_compare_two_manifests_with_budget_independent_drift_gate(self):
        path, first = self.manifest()
        with (self.site / "results.html").open("ab") as stream:
            stream.write(b"new bytes")
        second = self.directory / "after.json"
        second.write_text(json.dumps(demo_manifest.create_manifest(self.site)), encoding="utf-8")
        code, compared, _ = self.cli("compare", path, second)
        self.assertEqual(code, 0)
        self.assertEqual(compared["matching_files"], len(first["files"]) - 1)
        self.assertEqual(compared["after_bytes"] - compared["before_bytes"], 9)
        self.assertEqual(self.cli("compare", path, second, "--check")[0], 1)
        self.assertEqual(self.cli("compare", second, second, "--check")[0], 0)

    def test_rejects_invalid_names_and_duplicates_in_detached_input(self):
        path, result = self.manifest()
        invalid = ["../index.html", "assets\\index.html", "/index.html", "a//b", "INDEX.HTML"]
        for value in invalid:
            with self.subTest(value=value):
                changed = {**result, "files": [*result["files"], {**result["files"][0], "path": value}]}
                path.write_text(json.dumps(changed), encoding="utf-8")
                code, output, error = self.cli("verify", self.site, path)
                self.assertEqual(code, 2)
                self.assertIsNone(output)
                self.assertIn(repr(value), error)

    def test_does_not_follow_symbolic_links(self):
        path, _ = self.manifest()
        link = self.site / "outside"
        link.symlink_to(self.directory, target_is_directory=True)
        self.assertIn("directory is a symbolic link", self.cli("verify", self.site, path)[2])
        link.unlink()
        link.symlink_to(path)
        self.assertIn("asset is not a regular file", self.cli("verify", self.site, path)[2])

    def test_rejects_incomplete_manifest_even_against_empty_directory(self):
        empty = self.directory / "empty"
        empty.mkdir()
        path = self.directory / "incomplete.json"
        path.write_text(json.dumps({"format": demo_manifest.FORMAT, "files": []}), encoding="utf-8")
        code, output, error = self.cli("verify", empty, path)
        self.assertEqual(code, 2)
        self.assertIsNone(output)
        self.assertIn("index.html", error)

    def test_verifies_wrapped_zip_without_extracting(self):
        path, expected = self.manifest()
        archive = self.directory / "site.zip"
        with ZipFile(archive, "w") as stream:
            stream.writestr("downloads/", b"")
            stream.writestr("downloads/site/", b"")
            for entry in expected["files"]:
                asset = entry["path"]
                stream.write(self.site / asset, f"downloads/site/{asset}")
        options = ("--archive-root", "downloads/site")
        self.assertEqual(self.cli("create", archive, *options), (0, expected, ""))
        code, checked, error = self.cli("verify", archive, path, *options)
        self.assertEqual(code, 0, error)
        self.assertTrue(checked["match"])
        self.assertFalse((self.directory / "downloads").exists())
        self.assertIn("lacks", self.cli("create", archive)[2])
        self.assertIn("outside", self.cli("verify", archive, path, "--archive-root", "wrong")[2])

    def test_rejects_non_regular_zip_entries_and_broken_archives(self):
        path, _ = self.manifest()
        archive = self.directory / "site.zip"
        archive.write_text("not a ZIP", encoding="utf-8")
        self.assertEqual(self.cli("verify", archive, path)[0], 2)
        with ZipFile(archive, "w") as stream:
            info = ZipInfo("nonregular")
            info.create_system = 3
            info.external_attr = stat.S_IFLNK << 16
            stream.writestr(info, "site")
        self.assertIn("non-regular ZIP entry", self.cli("verify", archive, path)[2])

    def test_rejects_corrupt_deflate_data_with_invalid_artifact_status(self):
        path, _ = self.manifest()
        archive = self.directory / "site.zip"
        with ZipFile(archive, "w", compression=ZIP_DEFLATED) as stream:
            stream.writestr("index.html", "broken" * 100)
        with archive.open("r+b") as stream:
            stream.seek(30 + len("index.html"))
            stream.write(b"\x07")  # Invalid DEFLATE block type in the first payload byte.
        code, output, error = self.cli("verify", archive, path)
        self.assertEqual(code, 2)
        self.assertIsNone(output)
        self.assertIn("invalid block type", error)

    def test_rejects_a_file_used_as_a_directory_ancestor_in_either_entry_order(self):
        path, expected = self.manifest()
        archive = self.directory / "site.zip"
        for directory_first in (False, True):
            with self.subTest(directory_first=directory_first), ZipFile(archive, "w") as stream:
                if directory_first:
                    stream.writestr("INDEX.HTML/extra/", b"")
                for entry in expected["files"]:
                    asset = entry["path"]
                    stream.write(self.site / asset, asset)
                if not directory_first:
                    stream.writestr("index.html/extra/", b"")
            code, output, error = self.cli("verify", archive, path)
            self.assertEqual(code, 2)
            self.assertIsNone(output)
            self.assertIn("Conflicting file and directory paths", error)

    def test_rejects_a_file_directory_conflict_in_a_detached_manifest(self):
        path, expected = self.manifest()
        asset = next(entry for entry in expected["files"] if entry["path"] == "index.html")
        expected["files"].insert(0, {**asset, "path": "INDEX.HTML/extra"})
        path.write_text(json.dumps(expected), encoding="utf-8")
        code, output, error = self.cli("compare", path, path)
        self.assertEqual(code, 2)
        self.assertIsNone(output)
        self.assertIn("Conflicting file and directory paths", error)
