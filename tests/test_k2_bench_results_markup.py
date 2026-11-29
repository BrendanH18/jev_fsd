"""The benchmark page's new controls: each exists, is described, and controls the table it filters."""

from __future__ import annotations

import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PAGE = (ROOT / "static" / "bench.html").read_text(encoding="utf-8")
SCRIPT = (ROOT / "static" / "js" / "bench" / "main.js").read_text(encoding="utf-8")


class Elements(HTMLParser):
    def __init__(self):
        super().__init__()
        self.by_id = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.by_id[attrs["id"]] = (tag, attrs)


parsed = Elements()
parsed.feed(PAGE)

NEW = {
    "bench-changed": ("input", {"aria-controls": "results", "type": "checkbox"}),
    "bench-markdown": ("button", {}),
    "bench-only": ("button", {}),
    "bench-match": ("button", {"type": "button"}),
    "bench-count": ("span", {"role": "status"}),
    "bench-reasons": ("div", {"aria-label": "Failure reasons"}),
    "bench-conditions": ("p", {}),
    "bench-heldout": ("p", {"role": "note"}),
}


class BenchMarkupTest(unittest.TestCase):
    def test_new_controls_exist_with_their_contracts(self):
        for element_id, (tag, attrs) in NEW.items():
            with self.subTest(element_id=element_id):
                self.assertIn(element_id, parsed.by_id)
                found_tag, found = parsed.by_id[element_id]
                self.assertEqual(found_tag, tag)
                for name, value in attrs.items():
                    self.assertEqual(found.get(name), value)

    def test_every_described_control_has_its_help(self):
        for element_id in ("bench-changed", "bench-markdown", "bench-only", "bench-match", "bench-search"):
            with self.subTest(element_id=element_id):
                help_id = parsed.by_id[element_id][1].get("aria-describedby")
                self.assertTrue(help_id)
                self.assertIn(help_id, parsed.by_id)
                self.assertTrue(
                    parsed.by_id[help_id][1].get("hidden") is not None or "hidden" in parsed.by_id[help_id][1]
                )

    def test_the_page_script_wires_each_control(self):
        for element_id in NEW:
            with self.subTest(element_id=element_id):
                self.assertRegex(SCRIPT, re.escape(f'$("#{element_id}")'))

    def test_the_held_out_notice_starts_hidden(self):
        self.assertIn("hidden", parsed.by_id["bench-heldout"][1])


if __name__ == "__main__":
    unittest.main()
