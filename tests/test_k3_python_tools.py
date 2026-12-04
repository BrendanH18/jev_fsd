"""Third-thousand batch (06, python): audit categorization, map diff summary, OSM cache status, catalog summary and drive diagnostics."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

import helpers  # noqa: F401

from jev import drives, maps
from jev.config import DEFAULT_BBOX, MAPS_DIR
from jev.osm import audit, fetch, map_diff
from jev.osm.audit_schema import Issue
from jev.routing import Router


class FinalToolingTests(unittest.TestCase):
    def test_audit_summary_by_category_groups_missing_geometry_cross_ref_and_schema(self):
        real_audit = audit.audit_map("kitsilano", DEFAULT_BBOX, MAPS_DIR)
        clean = audit.audit_summary_by_category(real_audit)
        self.assertTrue(clean["ok"])
        self.assertEqual(clean["total_issues"], 0)

        synthetic = audit.MapAudit(
            "demo",
            DEFAULT_BBOX,
            [
                audit.Artifact(
                    "a.pack.json",
                    "pack",
                    "invalid",
                    issues=[
                        Issue("$.edges[0]", "edge point does not match node coordinate"),
                        Issue("$.stops[0]", "unknown edge reference"),
                        Issue("$.name", "must be a string"),
                    ],
                ),
                audit.Artifact("a.zones.v1.json", "zones", "missing", selected=False),
            ],
        )
        summary = audit.audit_summary_by_category(synthetic)
        self.assertFalse(summary["ok"])
        self.assertEqual(summary["total_issues"], 4)
        self.assertEqual(summary["by_category"], {"missing": 1, "schema": 1, "geometry": 1, "cross_reference": 1})
        self.assertEqual(summary["by_kind"], {"pack": 3, "zones": 1})

    def test_summarize_diff_formats_empty_and_non_empty_reports(self):
        empty = map_diff.summarize_diff({"area": "kitsilano", "valid": True, "counts": {}, "collections": {}})
        self.assertIn("kitsilano: no changes", empty)
        non_empty = map_diff.summarize_diff(
            {
                "area": "kitsilano",
                "valid": True,
                "counts": {"modified": 3, "added": 1},
                "collections": {
                    "pack.edges": {"modified": 2},
                    "crossings.crossings": {"added": 1, "modified": 1},
                },
            }
        )
        self.assertIn("kitsilano: 4 changes", non_empty)
        self.assertIn("pack.edges: 2", non_empty)
        self.assertIn("crossings.crossings: 2", non_empty)

    def test_osm_cache_status_reports_presence_size_age_and_area_limit(self):
        with tempfile.TemporaryDirectory() as root:
            root_path = Path(root)
            absent = fetch.cache_status(DEFAULT_BBOX, root_path)
            self.assertFalse(absent["exists"])
            self.assertEqual(absent["bytes"], 0)
            self.assertIsNone(absent["age_s"])
            self.assertTrue(absent["within_limit"])

            cache_file = fetch.cache_path(root_path, DEFAULT_BBOX)
            cache_file.write_bytes(b"<osm/>")
            present = fetch.cache_status(DEFAULT_BBOX, root_path)
            self.assertTrue(present["exists"])
            self.assertEqual(present["bytes"], 6)
            self.assertIsNotNone(present["age_s"])

            huge = fetch.cache_status((-124.0, 49.0, -123.0, 50.0), root_path)
            self.assertFalse(huge["within_limit"])

    def test_catalog_summary_aggregates_all_bundled_presets(self):
        summary = maps.catalog_summary(MAPS_DIR)
        self.assertEqual(summary["total"], 12)
        self.assertEqual(summary["prepared"], 12)
        self.assertEqual(summary["missing"], [])
        self.assertGreater(summary["total_pack_bytes"], 1_000_000)
        self.assertGreater(summary["total_area_km2"], 10.0)
        self.assertIn("British Columbia", summary["by_province"])

    def test_evaluate_drive_candidates_matches_suggested_drives_without_changing_output(self):
        pack = helpers.grid_pack()
        router = Router(pack)
        p0 = pack["edges"][0]["pts"][0]
        start = {"x": p0[0], "y": p0[1], "heading": 0.0}
        before = drives.suggested_drives(router, start)
        diag = drives.evaluate_drive_candidates(router, start)
        after = drives.suggested_drives(router, start)
        self.assertEqual(before, after)
        self.assertEqual(diag["picked_ids"], [d["id"] for d in before])
        self.assertGreaterEqual(diag["candidate_cells"], diag["routed"])


if __name__ == "__main__":
    unittest.main()
