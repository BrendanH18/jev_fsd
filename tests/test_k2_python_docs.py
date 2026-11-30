"""Second-thousand batch (08, python): the server API reference stays complete."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

import helpers  # noqa: F401

import server
from jev import serving

DOC = Path(__file__).resolve().parent.parent / "docs" / "reference" / "server-api.md"


class ApiReferenceTests(unittest.TestCase):
    def test_every_route_is_documented_with_its_method(self):
        text = DOC.read_text(encoding="utf-8")
        documented = set(re.findall(r"`(GET|POST) (/api[a-z/]*)", text))
        for method, path in server.ROUTES:
            with self.subTest(route=f"{method} {path}"):
                self.assertIn((method, path), documented)

    def test_the_reference_names_no_route_the_server_lacks(self):
        text = DOC.read_text(encoding="utf-8")
        documented = set(re.findall(r"`(GET|POST) (/api[a-z/]*)", text))
        self.assertLessEqual(documented, set(server.ROUTES))

    def test_every_handler_says_what_it_does_in_the_index(self):
        index = serving.api_index(server.ROUTES, "test")
        missing = [item["path"] for item in index["endpoints"] if not item["about"]]
        self.assertEqual(missing, [])


if __name__ == "__main__":
    unittest.main()
