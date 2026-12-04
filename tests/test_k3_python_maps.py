"""Third-thousand batch (06, python): map topology, coverage, fingerprints, edge context, routing diagnostics and fetch_map CLI."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest

import helpers  # noqa: F401

from jev.config import DEFAULT_BBOX, MAPS_DIR
from jev.osm import inspect as osm_inspect
from jev.routing import Router
from scripts import fetch_map


def _run_fetch(*args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = fetch_map.main(["fetch_map.py", *args])
        except SystemExit as exc:
            code = exc.code
    return code, out.getvalue(), err.getvalue()


class MapInspectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pack, cls.layers = fetch_map.read_prepared(MAPS_DIR, DEFAULT_BBOX)

    def test_connectivity_and_layer_coverage_on_kitsilano(self):
        conn = osm_inspect.connectivity_report(self.pack)
        self.assertGreater(conn["nodes"], 100)
        self.assertGreater(conn["largest_scc_edge_share"], 0.8)
        self.assertGreaterEqual(conn["scc_count"], 1)

        cov = osm_inspect.layer_coverage_report(self.pack, self.layers)
        self.assertGreater(cov["directed_km"], 10.0)
        self.assertGreater(cov["crosswalks_per_km"], 0.0)
        self.assertGreaterEqual(cov["park_area_ha"], 0.0)

    def test_street_index_speed_limits_junctions_short_edges_and_sizes(self):
        streets = osm_inspect.street_index(self.pack)
        self.assertGreater(streets["named_streets"], 10)
        self.assertTrue(any("Broadway" in s["name"] or "4th" in s["name"] for s in streets["streets"]))

        limits = osm_inspect.speed_limit_distribution(self.pack)
        self.assertGreater(limits["weighted_mean_kmh"], 20.0)
        self.assertTrue(limits["buckets"])

        junctions = osm_inspect.junction_complexity_report(self.pack, top=5)
        self.assertEqual(len(junctions["busiest"]), 5)
        self.assertGreaterEqual(junctions["max_degree"], 4)

        short = osm_inspect.short_edge_report(self.pack, threshold_m=15.0)
        self.assertEqual(short["threshold_m"], 15.0)
        self.assertIsInstance(short["short_edge_count"], int)

        sizes = osm_inspect.pack_size_breakdown(self.pack, self.layers)
        self.assertGreater(sizes["pack_total_bytes"], 100_000)
        self.assertGreater(sizes["layers_total_bytes"], 10_000)
        self.assertIn("edges", sizes["sections"])

    def test_fingerprints_compare_and_all_presets_summary(self):
        fp = osm_inspect.verify_pack_determinism_hash(MAPS_DIR, DEFAULT_BBOX)
        self.assertGreaterEqual(fp["file_count"], 10)
        same = osm_inspect.compare_fingerprints(fp, fp)
        self.assertTrue(same["identical"])
        self.assertEqual(len(same["unchanged"]), fp["file_count"])

        mutated = json.loads(json.dumps(fp))
        first_name = next(iter(mutated["files"]))
        mutated["files"][first_name]["sha256"] = "0" * 64
        mutated["files"][first_name]["bytes"] += 12
        mutated["files"]["extra.json"] = {"kind": "extra", "bytes": 5, "sha256": "1" * 64}
        diff = osm_inspect.compare_fingerprints(fp, mutated)
        self.assertFalse(diff["identical"])
        self.assertEqual(diff["modified"][0]["delta_bytes"], 12)
        self.assertEqual(diff["added"][0]["file"], "extra.json")

        summary = osm_inspect.audit_all_presets_summary(MAPS_DIR)
        self.assertEqual(summary["total_presets"], 12)
        self.assertEqual(summary["prepared_presets"], 12)
        self.assertGreater(summary["total_disk_bytes"], 1_000_000)

    def test_edge_context_spans_restrictions_roundabouts_crosswalks_and_transit(self):
        first_edge = self.pack["edges"][0]["id"]
        ctx = osm_inspect.find_edge_context(self.pack, self.layers, first_edge)
        self.assertIsNotNone(ctx)
        self.assertEqual(ctx["edge"], first_edge)
        self.assertIsNone(osm_inspect.find_edge_context(self.pack, self.layers, "no-such-edge"))

        clean_spans = osm_inspect.detect_overlapping_spans(
            {
                "bridges": {
                    "spans": [{"edge": "e1", "from": 0.0, "to": 10.0}, {"edge": "e1", "from": 10.0, "to": 20.0}]
                },
                "parks": {"spans": []},
                "zones": {"zones": []},
            }
        )
        self.assertTrue(clean_spans["ok"])
        bad_spans = osm_inspect.detect_overlapping_spans(
            {
                "bridges": {
                    "spans": [{"edge": "e1", "from": 0.0, "to": 15.0}, {"edge": "e1", "from": 10.0, "to": 20.0}]
                },
                "parks": {"spans": [{"edge": "e2", "from": 8.0, "to": 5.0}]},
                "zones": {"zones": []},
            }
        )
        self.assertFalse(bad_spans["ok"])
        self.assertEqual({f["issue"] for f in bad_spans["findings"]}, {"overlap", "inverted"})

        restr = osm_inspect.restriction_reachability_audit(self.pack, self.layers.get("restrictions"))
        self.assertTrue(restr["ok"], restr)
        bad_restr = osm_inspect.restriction_reachability_audit(
            self.pack,
            {"restrictions": [{"id": "bad", "from": first_edge, "to": [first_edge, "missing-edge"]}]},
        )
        self.assertFalse(bad_restr["ok"])
        self.assertEqual({i["issue"] for i in bad_restr["issues"]}, {"self_loop", "unknown_to"})

        rbs = osm_inspect.roundabout_integrity_summary(self.pack)
        self.assertEqual(rbs["flagged"], 0)
        self.assertGreater(rbs["count"], 0)

        cw = osm_inspect.crosswalk_signal_alignment(self.pack, self.layers.get("crossings"))
        self.assertGreater(cw["total"], 0)
        self.assertTrue(cw["by_edge_control"])

        transit = osm_inspect.transit_network_summary(self.pack, self.layers.get("transit"))
        self.assertGreater(transit["routes"], 0)
        self.assertGreater(transit["stops"], 0)
        self.assertGreater(transit["run_km"], 0.0)


class RouterDiagnosticTests(unittest.TestCase):
    def setUp(self):
        self.pack = helpers.grid_pack()
        self.router = Router(self.pack)

    def test_reachable_edges_clear_cache_and_turn_angle_between(self):
        first = self.pack["edges"][0]
        reach_all = self.router.reachable_edges(first["id"])
        reach_short = self.router.reachable_edges(first["id"], max_cost_s=10.0)
        self.assertIn(first["id"], reach_short)
        self.assertGreaterEqual(len(reach_all), len(reach_short))

        succ = self.router.successors(first["id"])[0]
        turn = self.router.turn_angle_between(first["id"], succ)
        self.assertTrue(turn["connected"])
        self.assertIn(turn["kind"], ("straight", "left", "right", "uturn"))
        self.assertIsInstance(turn["sharp"], bool)

        p0 = first["pts"][0]
        p1 = self.pack["edges"][-1]["pts"][-1]
        self.router.routes({"x": p0[0], "y": p0[1]}, {"x": p1[0], "y": p1[1]})
        self.assertEqual(self.router.cache_info()["size"], 1)
        self.assertEqual(self.router.clear_cache(), 1)
        self.assertEqual(self.router.cache_info()["size"], 0)

    def test_restriction_report_and_diagnose_disconnected_pair(self):
        first = self.pack["edges"][0]["id"]
        succ = self.router.successors(first)[0]
        pack_with_r = dict(
            self.pack,
            restrictions={
                "restrictions": [
                    {"id": "r-always", "kind": "no_left_turn", "from": first, "to": [succ]},
                    {
                        "id": "r-am",
                        "kind": "no_right_turn",
                        "from": first,
                        "to": [succ],
                        "condition": {"days": [0, 1, 2, 3, 4], "start": 420, "end": 540},
                    },
                ]
            },
        )
        router = Router(pack_with_r)
        morning = router.restriction_report(hour=8.0, weekday=0)
        self.assertEqual((morning["total"], morning["time_windowed"], morning["active_count"]), (2, 1, 2))
        afternoon = router.restriction_report(hour=15.0, weekday=0)
        self.assertEqual((afternoon["active_count"], afternoon["inactive_count"]), (1, 1))

        p0 = self.pack["edges"][0]["pts"][0]
        off = router.diagnose_disconnected_pair({"x": 99999.0, "y": 99999.0}, {"x": p0[0], "y": p0[1]})
        self.assertEqual((off["routable"], off["cause"]), (False, "start_off_network"))

        p1 = self.pack["edges"][-1]["pts"][-1]
        ok = router.diagnose_disconnected_pair({"x": p0[0], "y": p0[1]}, {"x": p1[0], "y": p1[1]})
        self.assertEqual((ok["routable"], ok["cause"]), (True, "routable"))

        blocked = router.diagnose_disconnected_pair(
            {"x": p0[0], "y": p0[1]},
            {"x": p1[0], "y": p1[1]},
            avoid=[e["id"] for e in self.pack["edges"] if e["id"] != self.pack["edges"][0]["id"]],
        )
        self.assertEqual((blocked["routable"], blocked["cause"]), (False, "blocked_by_avoid"))


class FetchMapCliExtensionTests(unittest.TestCase):
    def test_dry_run_inspect_fingerprints_and_edge_cli_modes(self):
        code, out, _ = _run_fetch("kitsilano", "--dry-run", "--json")
        self.assertEqual(code, 0)
        plan = json.loads(out)
        self.assertTrue(plan["pack_exists"])
        self.assertTrue(plan["within_osm_limit"])
        self.assertFalse(plan["would_download_osm"])

        code, out, _ = _run_fetch("kitsilano", "--inspect", "--json")
        self.assertEqual(code, 0)
        insp = json.loads(out)["kitsilano"]
        self.assertIn("connectivity", insp)
        self.assertIn("coverage", insp)
        self.assertIn("sizes", insp)

        code, out, _ = _run_fetch("kitsilano", "--fingerprints", "--against", str(MAPS_DIR), "--json")
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(out)["kitsilano"]["identical"])

        pack, _ = fetch_map.read_prepared(MAPS_DIR, DEFAULT_BBOX)
        edge_id = pack["edges"][0]["id"]
        code, out, _ = _run_fetch("kitsilano", "--edge", edge_id, "--json")
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out)["edge"], edge_id)
        code, _, err = _run_fetch("kitsilano", "--edge", "does-not-exist")
        self.assertEqual(code, 1)
        self.assertIn("not found", err)

        with tempfile.TemporaryDirectory() as empty_dir:
            code, out, _ = _run_fetch("kitsilano", "--maps-dir", empty_dir, "--dry-run", "--json")
            self.assertEqual(code, 0)
            self.assertTrue(json.loads(out)["would_download_osm"])


if __name__ == "__main__":
    unittest.main()
