"""The benchmark reference documents every option of the offline report tools and the runners'
rerun options, so a new option cannot ship undocumented."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOC = (ROOT / "docs" / "reference" / "benchmarks.md").read_text(encoding="utf-8")
AGENTS_DOC = (ROOT / "docs" / "agents.md").read_text(encoding="utf-8")


def usage_options(script: str) -> list[str]:
    """The options a script's USAGE lines list (`"  --name ...`), without --help."""
    text = (ROOT / "scripts" / script).read_text(encoding="utf-8")
    return sorted({name for name in re.findall(r'["`]\s{2}(--[a-z][a-z-]*)', text) if name != "--help"})


class OfflineToolDocsTest(unittest.TestCase):
    def test_every_offline_tool_option_is_documented(self):
        for script in ("compare_runs.mjs", "run_table.mjs", "run_summary.mjs"):
            options = usage_options(script)
            self.assertTrue(options, script)
            with self.subTest(script=script):
                self.assertIn(f"scripts/{script}", DOC.replace("`", ""))
                missing = [option for option in options if f"`{option}" not in DOC and f" {option}" not in DOC]
                self.assertEqual(missing, [])

    def test_the_runners_rerun_options_are_documented(self):
        for option in ("--only-failed", "--fail-fast", "--list-format"):
            with self.subTest(option=option):
                self.assertIn(option, usage_options("bench_node.mjs"))
                self.assertIn(option, usage_options("arena_node.mjs"))
                self.assertIn(f"`{option}", DOC)
        self.assertIn("--only-failed", AGENTS_DOC)

    def test_the_soak_and_results_options_are_documented(self):
        for option in ("--previous", "--compare", "--track", "--map", "--markdown"):
            with self.subTest(option=option):
                self.assertIn(option, DOC)

    def test_the_agents_guide_names_the_node_release_ci_uses(self):
        self.assertNotIn("Node 22 or newer", AGENTS_DOC)
        self.assertIn("playwright==", AGENTS_DOC)


if __name__ == "__main__":
    unittest.main()
