"""Reference docs that restate a pinned definition agree with it."""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BENCHMARKS = (ROOT / "docs" / "reference" / "benchmarks.md").read_text(encoding="utf-8")


def clock(hour: float) -> str:
    return f"{int(hour):02d}:{round(hour % 1 * 60):02d}"


class HardCityDocsTest(unittest.TestCase):
    def test_the_documented_table_is_the_pinned_slice(self):
        suite = json.loads((ROOT / "data" / "suites" / "hard-city-v1.json").read_text(encoding="utf-8"))
        section = BENCHMARKS.split("### Hard city slice", 1)[1].split("\n## ", 1)[0]
        rows = re.findall(r"^\| `(s\d+-\d+)` \| ([^|]+) \|", section, re.M)
        expected = [
            (leg["only"][0], f"{clock(leg['hour'])}, {leg['weather']}{', parking' if leg['park'] else ''}")
            for leg in suite["legs"]
        ]
        self.assertEqual([(route, conditions.strip()) for route, conditions in rows], expected)
        self.assertTrue(all(len(leg["only"]) == 1 for leg in suite["legs"]))
        self.assertIn(f"selects {['no', 'one', 'two', 'three', 'four', 'five'][len(suite['legs'])]} tuned", section)
        self.assertIn(f"Kitsilano seed-{suite['seed']}", section)


class SuiteDocsTest(unittest.TestCase):
    def test_the_reference_index_names_the_active_suite(self):
        canonical = (ROOT / "scripts" / "canonical_suite.mjs").read_text(encoding="utf-8")
        active = re.search(r"export const activeSuite = SUITES\.(v\d+);", canonical)
        self.assertIsNotNone(active)
        index = (ROOT / "docs" / "reference" / "README.md").read_text(encoding="utf-8")
        self.assertIn(f"`{active[1]}`, the active one", index)
        self.assertIn(f"Suite [{active[1]}](../../data/suites/{active[1]}.json) is the active suite", BENCHMARKS)


if __name__ == "__main__":
    unittest.main()
