"""The offline Node map loaders (scripts/drive_lab_maps.mjs) agree with the map pipeline and catalog."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

import helpers  # noqa: F401 (puts the repository on sys.path)
from jev.config import PRESET_BBOXES
from jev.maps import MAP_CATALOG
from jev.osm.fetch import cache_key
from jev.osm.pack import PACK_VERSION

ROOT = Path(__file__).resolve().parents[1]
LOADER = (ROOT / "scripts" / "drive_lab_maps.mjs").read_text(encoding="utf-8")


def loader_names() -> dict[str, str]:
    block = re.search(r"export const names = Object\.freeze\(\{(.*?)\}\);", LOADER, re.S)
    assert block, "drive_lab_maps.mjs no longer declares its names table"
    return dict(re.findall(r"(\w+): \"([0-9a-f]{12})\"", block[1]))


class DriveLabMapsTest(unittest.TestCase):
    def test_pack_version_matches_the_pipeline(self):
        declared = re.search(r'export const PACK_VERSION = "(\d+)";', LOADER)
        self.assertIsNotNone(declared)
        self.assertEqual(declared[1], PACK_VERSION)

    def test_every_catalog_map_is_bundled_under_its_cache_key(self):
        names = loader_names()
        self.assertEqual(set(names), {item["id"] for item in MAP_CATALOG})
        for map_id, key in names.items():
            with self.subTest(map=map_id):
                self.assertEqual(key, cache_key(PRESET_BBOXES[map_id]))
                self.assertTrue((ROOT / "data" / "maps" / f"{key}.v{PACK_VERSION}.pack.json").is_file())

    def test_transit_audit_uses_the_shared_table(self):
        audit = (ROOT / "scripts" / "audit_transit_layers.mjs").read_text(encoding="utf-8")
        self.assertIn("PACK_VERSION", audit)
        self.assertNotRegex(audit, r"v\d+\.pack")
        self.assertNotRegex(audit, r"[0-9a-f]{12}")


if __name__ == "__main__":
    unittest.main()
