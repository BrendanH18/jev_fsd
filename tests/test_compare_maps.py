"""Smoke the offline comparison end to end with bundled and staged map files."""

import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.cache import decode_json, write_json
from jev.osm.fetch import cache_key
from jev.osm.map_diff import collection_changes, fields_between, mapped_geometry
from jev.osm.pack import pack_path
from jev.osm.parks import parks_path
from jev.osm.zones import zones_path
from scripts import compare_maps

BBOX = PRESET_BBOXES["kitsilano"]
KEY = cache_key(BBOX)


def invoke(*args, current=MAPS_DIR, reference=MAPS_DIR):
    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
        try:
            code = compare_maps.main(["--against", str(reference), "--maps-dir", str(current), *args])
        except SystemExit as error:
            code = error.code
    return code, output.getvalue(), errors.getvalue()


class MapDiffTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.current = Path(directory.name)
        self.pack_file = pack_path(self.current, BBOX)
        self.pack = decode_json(pack_path(MAPS_DIR, BBOX).read_bytes())
        write_json(self.pack_file, self.pack)

    def compare(self, *args, expected=0, format="json"):
        code, out, err = invoke("--area", "Kitsilano", "--format", format, *args, current=self.current)
        self.assertEqual(code, expected, (out[:1000], err))
        self.assertEqual(err, "")
        return json.loads(out) if format != "text" else out

    def test_all_bundled_maps_are_unchanged_and_the_comparison_is_read_only(self):
        with (
            patch("jev.osm.fetch.fetch_osm_xml", side_effect=AssertionError("download")),
            patch("jev.osm.fetch.read_xml", side_effect=AssertionError("raw OSM")),
            patch("jev.osm.cache.write_bytes", side_effect=AssertionError("write")),
        ):
            code, out, err = invoke("--all", "--check", "--format", "json")
        self.assertEqual((code, err), (0, ""))
        data = json.loads(out)
        self.assertEqual(data["format"], "jev-map-diff/1")
        self.assertEqual(data["counts"], {})
        self.assertTrue(data["valid"])
        self.assertEqual([m["area"] for m in data["maps"]], list(PRESET_BBOXES))

    def test_pack_fields_reorder_and_generated_timing(self):
        first, second = self.pack["buildings"][:2]
        self.pack["buildings"][:2] = [second, first]
        first["h"] += 1
        self.pack["stats"]["build_ms"] = 999999
        self.pack["label"] = None
        write_json(self.pack_file, self.pack)
        data = self.compare("--layer", "pack", "--check", expected=1)
        self.assertEqual(data["counts"], {"metadata": 1, "modified": 1, "reordered": 1})
        detail = data["maps"][0]["changes"]
        self.assertEqual(detail[0]["fields"], [{"path": "/label", "after": None}])
        self.assertEqual(detail[1]["fields"][0]["path"], "/h")
        self.assertEqual(detail[1]["fields"][0]["after"] - detail[1]["fields"][0]["before"], 1)
        self.assertEqual(detail[2]["before"][:2], [0, 1])
        self.assertEqual(detail[2]["after"][:2], [1, 0])
        data = self.compare("--collection", "pack.buildings", "--change", "modified", "--summary")
        self.assertEqual(data["counts"], {"modified": 1})
        self.assertNotIn("changes", data["maps"][0])

    def test_check_detects_boolean_to_number_edits_in_metadata_and_records(self):
        with tempfile.TemporaryDirectory() as directory:
            reference = Path(directory)
            self.pack["reviewed"] = False
            self.pack["buildings"][0]["review"] = [True]
            write_json(pack_path(reference, BBOX), self.pack)
            self.pack["reviewed"] = 0
            self.pack["buildings"][0]["review"] = [1]
            write_json(self.pack_file, self.pack)
            code, out, err = invoke(
                "--area",
                "kitsilano",
                "--layer",
                "pack",
                "--check",
                "--format",
                "json",
                current=self.current,
                reference=reference,
            )
        self.assertEqual((code, err), (1, ""))
        self.assertEqual(json.loads(out)["counts"], {"metadata": 1, "modified": 1})

    def test_reorder_pairs_reference_and_current_indices_after_an_insertion(self):
        old = [{"id": "a"}, {"id": "b"}]
        changes = list(collection_changes("pack", "nodes", ("id",), old, [{"id": "x"}, *reversed(old)], None))
        self.assertEqual(changes[-1], {"type": "reordered", "matched": 2, "before": [0, 1], "after": [2, 1]})

    def test_version_switch_and_edge_filter(self):
        base = MAPS_DIR / f"{KEY}.crossings.v1.json"
        shutil.copy(base, self.current / base.name)
        crossings = decode_json(base.read_bytes())
        crossing = crossings["crossings"][0]
        crossing["markings"] = "lines" if crossing["markings"] == "zebra" else "zebra"
        crossings["crossings_version"] = "2"
        newer = self.current / f"{KEY}.crossings.v2.json"
        write_json(newer, crossings)
        data = self.compare("--layer", "crossings")
        self.assertEqual(data["counts"], {"artifact": 1, "modified": 1})
        self.assertTrue(data["maps"][0]["changes"][0]["after"]["file"].endswith(".v2.json"))
        data = self.compare("--layer", "crossings", "--edge", crossing["edge"])
        self.assertEqual(data["counts"], {"modified": 1})
        data = self.compare("--layer", "crossings", "--edge", "absent")
        self.assertEqual(data["counts"], {})

        newer.write_text("{", encoding="utf-8")
        data = self.compare("--layer", "crossings", expected=1)
        self.assertFalse(data["valid"])
        self.assertEqual(data["counts"], {})
        self.assertTrue(
            any(item["file"] == newer.name and item["status"] == "invalid" for item in data["maps"][0]["current"])
        )

    def test_missing_required_layer_is_not_a_mass_removal(self):
        data = self.compare("--layer", "crossings", expected=1)
        self.assertFalse(data["valid"])
        change = data["maps"][0]["changes"][0]
        self.assertEqual(change["type"], "artifact")
        self.assertEqual(change["after"]["status"], "missing")
        self.assertEqual(data["counts"], {"artifact": 1})

    def test_optional_layer_omission_is_a_valid_state_change(self):
        data = self.compare("--layer", "rail")
        self.assertEqual(data["maps"][0]["changes"][0]["after"]["status"], "omitted")
        self.assertTrue(data["valid"])

    def test_geojson_contains_before_and_after_geometry_in_longitude_latitude_order(self):
        buildings = self.pack["buildings"]
        buildings[0]["h"] += 1
        write_json(self.pack_file, self.pack)
        data = self.compare("--collection", "pack.buildings", format="geojson")
        self.assertEqual(data["type"], "FeatureCollection")
        self.assertEqual([item["properties"]["side"] for item in data["features"]], ["before", "after"])
        geom = data["features"][0]["geometry"]
        self.assertEqual(geom["type"], "Polygon")
        ring = geom["coordinates"][0]
        self.assertEqual(ring[0], ring[-1])
        for lng, lat in ring:
            self.assertTrue(-124 < lng < -122 and 49 < lat < 50, (lng, lat))

    def test_geojson_exports_changed_park_areas_as_polygons_and_rivers_as_lines(self):
        parks = decode_json(parks_path(MAPS_DIR, BBOX).read_bytes())
        park = next(area for area in parks["areas"] if area["closed"] and len(area["rings"]) == 1)
        park["name"] += " updated"
        write_json(parks_path(self.current, BBOX), parks)
        data = self.compare("--collection", "parks.areas", format="geojson")
        self.assertEqual([item["geometry"]["type"] for item in data["features"]], ["Polygon", "Polygon"])
        line = [[0, 0], [1, 1]]
        river = {"kind": "river", "closed": False, "rings": [], "lines": [line]}
        self.assertEqual(mapped_geometry("parks", "areas", river, {}), ("MultiLineString", [line]))

    def test_geojson_exports_changed_zone_with_cropped_spans_on_both_sides(self):
        zones = decode_json(zones_path(MAPS_DIR, BBOX).read_bytes())
        zone = next(zone for zone in zones["zones"] if zone["spans"])
        span = zone["spans"][0]
        span["from"] = round((span["from"] + span["to"]) / 2, 1)
        write_json(zones_path(self.current, BBOX), zones)
        data = self.compare("--collection", "zones.zones", format="geojson")
        before, after = data["features"]
        self.assertEqual([before["properties"]["side"], after["properties"]["side"]], ["before", "after"])
        self.assertEqual([before["geometry"]["type"], after["geometry"]["type"]], ["MultiLineString"] * 2)
        old, new = [feature["geometry"]["coordinates"][0] for feature in (before, after)]
        self.assertNotEqual(old[0], new[0])
        self.assertEqual(old[-1], new[-1])

    def test_arg_errors_and_negative_bbox(self):
        raw = ",".join(map(str, BBOX))
        code, out, _ = invoke("--area", raw, "--area", "MOUNT-PLEASANT", "--layer", "pack", "--format", "json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["maps"][0]["bbox"], list(BBOX))
        self.assertEqual(json.loads(out)["maps"][1]["area"], "mount_pleasant")
        code, _, err = invoke("--area", "kitsilan")
        self.assertEqual(code, 2)
        self.assertIn("did you mean kitsilano", err)
        code, _, err = invoke("--area", "kitsilano", "--layer", "pack", "--collection", "rail.tracks")
        self.assertEqual(code, 2)
        self.assertIn("--collection must belong", err)

    def test_text_caps_individual_changes(self):
        for building in self.pack["buildings"][:2]:
            building["h"] += 1
        write_json(self.pack_file, self.pack)
        out = self.compare("--layer", "pack", "--max-details", "1", format="text")
        self.assertIn("pack.buildings: 2 modified", out)
        self.assertIn("1 more changes", out)


class RecordDiffTests(unittest.TestCase):
    def test_span_geometry_crops_both_ends_at_stations(self):
        points = [[0, 0], [2, 0], [2, 4]]
        kind, shape = mapped_geometry("bridges", "spans", {"edge": "e", "from": 1, "to": 4}, {"e": {"pts": points}})
        self.assertEqual(kind, "LineString")
        self.assertEqual([list(point) for point in shape], [[1, 0], [2, 0], [2, 2]])

    def test_span_alignment_preserves_exact_matches_on_the_same_edge(self):
        before = [{"edge": "e", "from": 0, "to": 2}, {"edge": "e", "from": 4, "to": 6}]
        after = [{"edge": "e", "from": 1, "to": 2}, before[1], {"edge": "e", "from": 8, "to": 9}]
        changes = list(collection_changes("parks", "spans", ("edge",), before, after, "e"))
        self.assertEqual([item["type"] for item in changes], ["modified", "added"])
        self.assertEqual(changes[0]["fields"], [{"path": "/from", "before": 0, "after": 1}])
        self.assertEqual(changes[1]["after"], after[2])

    def test_field_paths_escape_json_pointer_keys_and_keep_null(self):
        old = {"a/~b": {"x": None}, "route": [1, 2]}
        new = {"a/~b": {"y": None}, "route": [2, 1]}
        self.assertEqual(
            list(fields_between(old, new)),
            [
                {"path": "/a~1~0b/x", "before": None},
                {"path": "/a~1~0b/y", "after": None},
                {"path": "/route", "before": [1, 2], "after": [2, 1]},
            ],
        )


if __name__ == "__main__":
    unittest.main()
