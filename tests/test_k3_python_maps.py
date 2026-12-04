"""Third-thousand batch (06, python): the map inspection command, build plans and route diagnosis in words."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm import fetch, inspect
from jev.osm.pack import pack_path
from scripts import diagnose_route, fetch_map, inspect_map

BBOX = PRESET_BBOXES["kitsilano"]


def run(command, *argv):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = command.main(["fetch_map.py", *argv] if command is fetch_map else list(argv))
        except SystemExit as exc:
            code = exc.code
    return code, out.getvalue(), err.getvalue()


def report(name, *argv, area="kitsilano"):
    code, out, err = run(inspect_map, name, *argv, "--map", area, "--json")
    assert code == 0, err
    return json.loads(out)[area]


def rows(name, *argv, **options):
    return report(name, *argv, **options)["rows"]


class MapReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack, layers = fetch_map.read_prepared(MAPS_DIR, BBOX)
        cls.view = inspect.MapView(cls.pack, layers)
        cls.edges = cls.view.edges

    def test_streets_add_up_to_the_map(self):
        found = rows("streets")
        total = sum(e["length"] for e in self.edges.values() if e.get("name")) / 1000
        self.assertAlmostEqual(sum(row["directed_km"] for row in found), total, delta=0.02 * len(found))
        self.assertEqual(sum(row["edges"] for row in found), sum(bool(e.get("name")) for e in self.edges.values()))

    def test_limits_cover_every_edge(self):
        found = rows("limits")
        self.assertEqual(sum(row["edges"] for row in found), len(self.edges))
        self.assertAlmostEqual(sum(row["share"] for row in found), 1, delta=0.01)

    def test_limit_changes_and_lane_drops_are_between_joined_edges(self):
        changes, drops = rows("limit-changes"), rows("lane-drops")
        self.assertTrue(changes and drops)
        for row in changes + drops:
            self.assertEqual(self.edges[row["from_edge"]]["to"], self.edges[row["to_edge"]]["from"])
        self.assertTrue(all(row["from_kmh"] != row["to_kmh"] for row in changes))
        self.assertTrue(all(row["lanes_after"] < row["lanes_before"] for row in drops))

    def test_junctions_and_the_ones_without_a_control(self):
        found = {row["node"]: row for row in rows("junctions")}
        self.assertTrue(all(row["arms"] >= 3 for row in found.values()))
        for row in rows("uncontrolled"):
            self.assertEqual(found[row["node"]]["controls"], [])

    def test_sharp_turns_are_the_ones_over_the_routers_limit(self):
        found = rows("sharp-turns")
        self.assertTrue(found)
        for row in found:
            self.assertEqual(self.edges[row["from_edge"]]["to"], self.edges[row["to_edge"]]["from"])
            self.assertGreater(abs(row["angle_deg"]), 130)
            self.assertTrue(row["refused"])

    def test_short_edges_and_bends_are_sorted_worst_first(self):
        lengths = [row["length_m"] for row in rows("short-edges")]
        radii = [row["radius_m"] for row in rows("bends")]
        self.assertEqual((lengths, radii), (sorted(lengths), sorted(radii)))
        self.assertTrue(lengths and radii)

    def test_roundabouts_name_entries_without_a_yield_line(self):
        yields = {record["edge"] for record in self.pack["yields"]}
        found = rows("roundabouts")
        self.assertEqual(len(found), len(self.pack["roundabouts"]))
        for row in found:
            self.assertFalse(set(row["entries_without_yield"]) & yields)

    def test_layer_reports_list_every_record(self):
        self.assertEqual(len(rows("crosswalks")), len(self.view.layers["crossings"]["crossings"]))
        self.assertEqual(len(rows("transit")), len(self.view.layers["transit"]["routes"]))
        skipped = rows("skipped-restrictions")
        self.assertEqual(len(skipped), len(self.view.layers["restrictions"]["skipped"]))
        self.assertTrue(all(row["reason"] for row in skipped))

    def test_zones_bus_lanes_and_rail_crossings(self):
        for area, name, layer, key in (
            ("kitsilano", "zones", "zones", "zones"),
            ("mount_pleasant", "bus-lanes", "buslanes", "lanes"),
            ("edmonton", "rail-crossings", "rail", "crossings"),
        ):
            found = rows(name, area=area)
            _, layers = fetch_map.read_prepared(MAPS_DIR, PRESET_BBOXES[area])
            self.assertEqual(len(found), len(layers[layer][key]), name)
            self.assertTrue(found, name)
        self.assertIn("Mon, Tue", "".join(row["hours"] for row in rows("bus-lanes", area="mount_pleasant")))

    def test_banned_turns_and_dead_ends(self):
        banned = rows("banned-turns")
        self.assertEqual(len(banned), len(self.view.layers["restrictions"]["restrictions"]))
        self.assertTrue(all(row["rule"].startswith(("no ", "only ")) for row in banned))
        self.assertTrue(any(row["hours"] == "always" for row in banned))
        ends = {row["edge"] for row in rows("dead-ends")}
        for edge in self.edges.values():
            onward = [e for e in self.view.outgoing[edge["to"]] if e["to"] != edge["from"]]
            self.assertEqual(edge["id"] in ends, not onward)

    def test_coverage_and_sizes(self):
        stop_signs = next(row for row in rows("coverage") if row["feature"] == "stop_signs")
        self.assertEqual(stop_signs["count"], len(self.pack["stops"]))
        self.assertAlmostEqual(sum(row["share"] for row in rows("sizes")), 1, delta=0.02)

    def test_blocks_and_corner_find_a_street_by_part_of_its_name(self):
        self.assertTrue(all(row["street"] == "Macdonald Street" for row in rows("blocks", "macdonald")))
        found = rows("corner", "West Broadway", "Macdonald Street")
        self.assertEqual([row["controls"] for row in found], [["signal"]])
        code, _, err = run(inspect_map, "corner", "Foo", "Bar", "--map", "kitsilano")
        self.assertEqual(code, 1)
        self.assertIn("no street named 'Foo'", err)

    def test_near_takes_metres_degrees_an_edge_or_a_corner(self):
        place = rows("corner", "West Broadway", "Macdonald Street")[0]
        points = (f"{place['x']},{place['y']}", f"{place['lon']},{place['lat']}", "West Broadway & Macdonald Street")
        edges = [{row["edge"] for row in rows("near", point)} for point in points]
        self.assertTrue(edges[0])
        self.assertEqual(edges[0], edges[1])
        self.assertEqual(edges[0], edges[2])
        self.assertIn("e120", {row["edge"] for row in rows("near", "e120")})
        self.assertEqual(run(inspect_map, "near", "1,2,3,4", "--map", "kitsilano")[0], 1)

    def test_reach_grows_with_time_and_drives_are_reachable(self):
        near = {row["edge"] for row in rows("reach", "e120", "--within", "20")}
        far = {row["edge"] for row in rows("reach", "e120", "--within", "60")}
        self.assertLess(near, far)
        self.assertEqual(len(rows("drives", "e120")), 3)

    def test_filters_and_formats(self):
        found = report("junctions", "--near", "West Broadway & Macdonald Street", "--radius", "150")
        away = [row["away_m"] for row in found["rows"]]
        self.assertEqual(away, sorted(away))
        self.assertTrue(away and away[-1] <= 150)
        self.assertEqual(found["summary"]["within 150 m"], len(away))
        out = run(inspect_map, "crosswalks", "--map", "kitsilano", "--geojson")[1]
        west, south, east, north = BBOX
        for feature in json.loads(out)["features"]:
            lon, lat = feature["geometry"]["coordinates"]
            self.assertTrue(west - 0.01 < lon < east + 0.01 and south - 0.01 < lat < north + 0.01)
        everywhere = json.loads(run(inspect_map, "uncontrolled", "--all", "--json")[1])
        self.assertEqual(list(everywhere), list(PRESET_BBOXES))
        self.assertIn("more (--limit 0 shows every one)", run(inspect_map, "streets", "--limit", "2")[1])


class BuildPlanTests(unittest.TestCase):
    def test_a_prepared_map_has_nothing_to_do_until_forced(self):
        self.assertIn("nothing to do", run(fetch_map, "kitsilano", "--dry-run")[1])
        forced = run(fetch_map, "kitsilano", "--dry-run", "--force")[1]
        self.assertIn("replace the street pack", forced)

    def test_a_new_area_downloads_or_reads_the_saved_download(self):
        with tempfile.TemporaryDirectory() as root, patch.object(fetch, "fetch_osm_xml") as download:
            argv = ["--maps-dir", root, "kitsilano", "--dry-run"]
            self.assertIn("download a new OpenStreetMap extract", run(fetch_map, *argv)[1])
            self.assertEqual(run(fetch_map, *argv, "--offline")[0], 1)
            fetch.cache_path(Path(root), BBOX).write_text("<osm/>")
            self.assertIn("read the saved download", run(fetch_map, *argv)[1])
            self.assertEqual(len(list(Path(root).iterdir())), 1)
        download.assert_not_called()

    def test_list_shows_custom_maps_and_saved_downloads(self):
        with tempfile.TemporaryDirectory() as root:
            box = (-123.2, 49.2, -123.1, 49.3)
            pack_path(Path(root), box).write_text(json.dumps({"bbox": box}))
            fetch.cache_path(Path(root), box).write_text("<osm/>")
            _, out, notes = run(fetch_map, "--list", "--maps-dir", root)
        self.assertIn("custom          -123.2,49.2,-123.1,49.3", out)
        self.assertIn("raw downloads   1 files", notes)

    def test_a_refused_box_says_why(self):
        self.assertIn("west (-123.1) must be less than east (-123.2)", run(fetch_map, "-123.1,49.2,-123.2,49.3")[2])


class DiagnoseRouteTests(unittest.TestCase):
    ARGS = ("--map", "kitsilano", "--from", "e120", "--to", "West Broadway & Macdonald Street")

    def test_places_text_and_geojson(self):
        code, out, _ = run(diagnose_route, *self.ARGS, "--text")
        self.assertEqual(code, 0)
        self.assertRegex(out, r"route 1: [\d.]+ m, \d+ turns")
        lines = json.loads(run(diagnose_route, *self.ARGS, "--geojson")[1])["features"]
        self.assertGreater(len(lines[0]["geometry"]["coordinates"]), 2)

    def test_a_place_the_map_does_not_have(self):
        code, _, err = run(diagnose_route, "--map", "kitsilano", "--from", "Foo & Bar", "--to", "0,0")
        self.assertEqual(code, 2)
        self.assertIn("no street named 'Foo'", err)


if __name__ == "__main__":
    unittest.main()
