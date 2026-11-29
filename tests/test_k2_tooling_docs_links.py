"""The doc link checker treats a link to a gitignored, uncommitted file as broken: the file exists
on the computer that wrote the link but in no clone and not in CI."""

import subprocess
import tempfile
import unittest
from pathlib import Path

import helpers  # noqa: F401
from scripts import demo_doc_links as docs


def git(root, *args):
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


class IgnoredTargetTests(unittest.TestCase):
    def build(self, root: Path):
        (root / "data/runs").mkdir(parents=True)
        (root / ".gitignore").write_text("data/runs/\n", encoding="utf-8")
        (root / "data/runs/local.json").write_text("{}", encoding="utf-8")
        (root / "data/runs/kept.json").write_text("{}", encoding="utf-8")
        (root / "README.md").write_text(
            "[local](data/runs/local.json)\n[kept](data/runs/kept.json)\n[ignore file](.gitignore)\n",
            encoding="utf-8",
        )

    def test_gitignored_uncommitted_target_is_reported(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.build(root)
            git(root, "init", "-q")
            git(root, "add", "README.md", ".gitignore")
            git(root, "add", "-f", "data/runs/kept.json")
            found = docs.check(root)
            self.assertEqual([(item.line, item.target) for item in found], [(1, "data/runs/local.json")])
            self.assertIn("gitignored", found[0].reason)

    def test_outside_git_only_existence_counts(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            self.build(root)
            self.assertEqual(docs.check(root), [])
            self.assertEqual(docs.ignored_paths(root, ["data/runs/local.json"]), set())


if __name__ == "__main__":
    unittest.main()
