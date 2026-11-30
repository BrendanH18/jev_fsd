"""Second-thousand batch (08, python): the route cache, search statistics, route costs, `explain`,
/api/snap, graph statistics and the empty-reply details. None of it may change a route."""

from __future__ import annotations

import json
import math
import unittest
from copy import deepcopy
from functools import lru_cache
from unittest.mock import Mock, patch

import helpers  # noqa: F401

import server
from jev import drives as drives_module
from jev import routing
from jev.config import PRESET_BBOXES
from jev.osm.stats import sample_trips
from jev.routing import Router
from test_500_python_server import line_pack

POSITION = {"x": 4.5, "y": 8.0, "heading": 0.2}


@lru_cache(maxsize=None)
def preset_pack(name):
    return server._build_map(PRESET_BBOXES[name])["pack"]


def fresh_router(name):
    return Router(deepcopy(preset_pack(name)))


class RouteCacheTests(unittest.TestCase):
    def test_a_repeated_request_is_answered_from_the_cache_with_an_equal_copy(self):
        router = Router(helpers.grid_pack())
        start, goal = dict(POSITION), {"x": 120.0, "y": 140.0}
        first = router.routes(start, goal, k=2)
        first[0]["polyline"].clear()  # (a caller's edits never reach the cache)
        again = router.routes(start, goal, k=2)
        self.assertEqual(again, Router(helpers.grid_pack()).routes(start, goal, k=2))
        self.assertEqual(router.cache_info(), {"hits": 1, "misses": 1, "size": 1, "max_size": 64})
        again[0]["edges"].append("x")
        self.assertNotIn("x", router.routes(start, goal, k=2)[0]["edges"])

    def test_every_argument_is_part_of_the_key(self):
        router = Router(line_pack([{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}]))
        start, goal = {"x": 10.0, "y": 0.0, "heading": 0.0}, {"x": 250.0, "y": 0.0}
        self.assertTrue(router.routes(start, goal))
        self.assertEqual(router.routes(start, goal, restrictions=True), [])
        self.assertEqual(router.routes(start, goal, avoid=["b"]), [])
        self.assertTrue(router.routes(start, goal, avoid=["c-other"]))
        self.assertEqual(router.cache_info()["size"], 4)

    def test_the_cache_is_bounded_and_forgets_the_oldest_search(self):
        router = Router(helpers.grid_pack())
        with patch.object(routing, "ROUTE_CACHE_SIZE", 2):
            for x in (10.0, 20.0, 30.0):
                router.routes({"x": x, "y": 8.0, "heading": 0.2}, {"x": 120.0, "y": 140.0})
            self.assertEqual(router.cache_info()["size"], 2)
            router.routes({"x": 10.0, "y": 8.0, "heading": 0.2}, {"x": 120.0, "y": 140.0})
        self.assertEqual(router.cache_info()["hits"], 0)

    def test_numbers_that_a_search_could_treat_differently_get_their_own_entries(self):
        key = routing._route_key
        base = key({"x": 1.0, "y": 0.0}, {"x": 2.0, "y": 0.0}, 1, False, 15.5, 0, None)
        self.assertNotEqual(base, key({"x": 1.0, "y": -0.0}, {"x": 2.0, "y": 0.0}, 1, False, 15.5, 0, None))
        self.assertNotEqual(base, key({"x": 1, "y": 0.0}, {"x": 2.0, "y": 0.0}, 1, False, 15.5, 0, None))
        self.assertIsNone(key({"x": [1], "y": 0.0}, {"x": 2.0, "y": 0.0}, 1, False, 15.5, 0, None))

    def test_a_replaced_restriction_layer_empties_the_cache(self):
        pack = line_pack([])
        router = Router(pack)
        start, goal = {"x": 10.0, "y": 0.0, "heading": 0.0}, {"x": 250.0, "y": 0.0}
        self.assertTrue(router.routes(start, goal, restrictions=True))
        pack["restrictions"] = {"restrictions": [{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}]}
        self.assertEqual(router.routes(start, goal, restrictions=True), [])

    def test_a_search_that_outlives_its_restriction_layer_is_not_cached(self):
        pack = line_pack([])
        router = Router(pack)
        start, goal = {"x": 10.0, "y": 0.0, "heading": 0.0}, {"x": 250.0, "y": 0.0}
        search = router._search_routes

        def replaced_midway(*args):
            found = search(*args)  # (found under the old, empty layer)
            pack["restrictions"] = {"restrictions": [{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}]}
            return found

        router._search_routes = replaced_midway
        self.assertTrue(router.routes(start, goal, restrictions=True))
        router._search_routes = search
        self.assertEqual(router.cache_info()["size"], 0, "the old layer's route is not cached")
        self.assertEqual(router.routes(start, goal, restrictions=True), [], "the new layer decides")

    def test_cached_and_fresh_routers_agree_on_sampled_trips_of_two_presets(self):
        for name in ("kitsilano", "toronto"):
            cached = fresh_router(name)
            trips = sample_trips(cached, 12)
            first = [cached.routes(s, g, k=2, restrictions=True) for s, g, _ in trips]
            second = [cached.routes(s, g, k=2, restrictions=True) for s, g, _ in trips]
            fresh = fresh_router(name)
            expected = [fresh.routes(s, g, k=2, restrictions=True) for s, g, _ in trips]
            with self.subTest(name=name):
                self.assertEqual(json.dumps(first), json.dumps(expected))
                self.assertEqual(json.dumps(second), json.dumps(expected))
                self.assertEqual(cached.cache_info()["hits"], len(trips))


class SearchCostTests(unittest.TestCase):
    def test_search_statistics_count_settled_and_queued_edges_without_changing_the_answer(self):
        router = Router(helpers.grid_pack())
        snap = router.snap(POSITION["x"], POSITION["y"], POSITION["heading"])
        goal = router.snap_all(120.0, 140.0)[0]
        stats = {}
        found = router.astar(snap["edge"], snap["s"], goal["edge"], goal["s"], stats=stats)
        self.assertEqual(found, router.astar(snap["edge"], snap["s"], goal["edge"], goal["s"]))
        self.assertGreater(stats["expanded"], 1)
        self.assertGreaterEqual(stats["queued"], stats["expanded"] - 1)
        with self.assertRaises(ValueError):
            router.astar(snap["edge"], snap["s"], goal["edge"], goal["s"], stats=[])

    def test_route_cost_matches_the_search_cost_exactly(self):
        for name in ("kitsilano", "montreal"):
            router = fresh_router(name)
            for start, goal, _ in sample_trips(router, 10):
                snap = router.snap(start["x"], start["y"], start["heading"])
                target = min(
                    (c for c in router.snap_all(goal["x"], goal["y"])),
                    key=lambda c: (router.astar(snap["edge"], snap["s"], c["edge"], c["s"]) or ([], math.inf))[1],
                )
                found = router.astar(snap["edge"], snap["s"], target["edge"], target["s"])
                if found is None:
                    continue
                cost = router.route_cost(found[0], snap["s"], target["s"])
                with self.subTest(name=name, edges=len(found[0])):
                    self.assertEqual(cost["cost_s"], found[1])
                    self.assertAlmostEqual(cost["drive_s"] + cost["turn_penalty_s"], cost["cost_s"], places=9)
                    self.assertEqual([leg["edge"] for leg in cost["legs"]], found[0])
                    self.assertIsNone(cost["legs"][0]["turn"])

    def test_a_turn_sharper_than_the_limit_is_priced_and_marked_as_sharp(self):
        router = Router(helpers.grid_pack())
        penalty = routing.TURN_PENALTY_S["uturn"]
        with (
            patch.object(router, "turn", return_value="left"),
            patch.object(router, "turn_penalty", return_value=penalty),
        ):
            legs = router.route_cost(list(router.edges)[:2], 0.0, 1.0)["legs"]
        self.assertEqual((legs[1]["turn"], legs[1]["turn_penalty_s"]), ("sharp", 20.0))

    def test_route_cost_refuses_bad_paths(self):
        router = Router(line_pack())
        for path in ([], ["zz"], "ab"):
            with self.subTest(path=path), self.assertRaises(ValueError):
                router.route_cost(path, 0.0, 1.0)
        with self.assertRaises(ValueError):
            router.route_cost(["a"], float("nan"), 1.0)


class ExplainTests(unittest.TestCase):
    def setUp(self):
        self.router = Router(helpers.grid_pack())
        self.enterContext(patch.object(server, "_synthetic_router", return_value=self.router))
        self.body = {"from": POSITION, "to": {"x": 120.0, "y": 140.0}, "synthetic": True}

    def test_without_explain_a_found_route_reply_is_exactly_as_before(self):
        reply = server.api_route(dict(self.body), {})
        self.assertEqual(set(reply), {"routes", "compute_ms"})

    def test_explain_shows_the_start_the_destinations_tried_and_each_route_cost(self):
        plain = server.api_route(dict(self.body, k=2), {})["routes"]
        reply = server.api_route(dict(self.body, k=2, explain=True), {})
        self.assertEqual(reply["routes"], plain)
        explain = reply["explain"]
        self.assertEqual(explain["start"]["edge"], plain[0]["edges"][0])
        chosen = [d for d in explain["destinations"] if d["chosen"]]
        self.assertEqual([d["edge"] for d in chosen], [plain[0]["edges"][-1]])
        self.assertTrue(all(d["expanded"] >= 1 for d in explain["destinations"]))
        self.assertEqual([r["id"] for r in explain["routes"]], [r["id"] for r in plain])
        best = explain["routes"][0]
        self.assertEqual(best["cost_s"], min(d["cost_s"] for d in explain["destinations"] if d["cost_s"] is not None))
        self.assertEqual(len(best["legs"]), len(plain[0]["edges"]))
        json.dumps(reply, allow_nan=False)

    def test_explain_marks_closed_destinations_and_must_be_a_boolean(self):
        router = Router(line_pack())
        explain = router.explain({"x": 10.0, "y": 0.0, "heading": 0.0}, {"x": 150.0, "y": 0.0}, [], avoid=["b"])
        self.assertEqual([(d["edge"], d["closed"]) for d in explain["destinations"]], [("b", True)])
        with self.assertRaises(server.BadRequest):
            server.api_route(dict(self.body, explain="yes"), {})

    def test_explaining_never_changes_later_routes(self):
        before = self.router.routes(POSITION, self.body["to"], k=3)
        self.router.explain(POSITION, self.body["to"], before, restrictions=True)
        self.router.stats()
        self.router.endpoints_detail(POSITION, self.body["to"])
        self.assertEqual(Router(helpers.grid_pack()).routes(POSITION, self.body["to"], k=3), before)


class EmptyReplyTests(unittest.TestCase):
    def test_an_empty_route_reply_shows_where_both_ends_snapped(self):
        router = Router(line_pack())
        with patch.object(server, "_synthetic_router", return_value=router):
            reply = server.api_route(
                {"from": {"x": 250.0, "y": 0.0}, "to": {"x": 50.0, "y": 0.0}, "synthetic": True}, {}
            )
        self.assertEqual(reply["routes"], [])
        self.assertEqual((reply["start"]["edge"], reply["start"]["street"]), ("c", "Street c"))
        self.assertEqual([d["edge"] for d in reply["destinations"]], ["a"])
        far = server.api_route({"from": {"x": 1e6, "y": 1e6}, "to": {"x": 50.0, "y": 0.0}, "synthetic": True}, {})
        self.assertIsNone(far["start"])

    def test_an_out_of_range_route_count_is_clamped_and_noted(self):
        router = Mock(routes=Mock(return_value=[{"id": "current"}]))
        with patch.object(server, "load_map", return_value={"router": router}):
            self.assertTrue(
                server.api_route({"from": POSITION, "to": {"x": 1, "y": 2}, "k": 9}, {})["note"].startswith("k is 3")
            )
            self.assertNotIn("note", server.api_route({"from": POSITION, "to": {"x": 1, "y": 2}, "k": 2}, {}))
            self.assertIn("k is 1", server.api_route({"from": POSITION, "to": {"x": 1, "y": 2}, "k": 0}, {})["note"])

    def test_an_empty_drive_reply_shows_the_start_and_the_destinations_tried(self):
        router = Router(line_pack())
        scan = drives_module.destinations
        with (
            patch.object(server, "_routing_router", return_value=router),
            patch.object(drives_module, "destinations", wraps=scan) as scanned,
            patch.object(server, "destinations", side_effect=AssertionError("the lanes are scanned again")),
        ):
            reply = server.api_drives({"from": {"x": 10, "y": 0, "heading": 0}}, {})
        self.assertEqual(scanned.call_count, 1, "an empty reply scans the lanes once")
        self.assertEqual(reply["drives"], [])
        self.assertEqual(reply["start"]["edge"], "a")
        self.assertEqual(reply["destinations_tried"], 1)  # (edge c, whose 245 m route is too short)


class SnapTests(unittest.TestCase):
    def setUp(self):
        self.router = Router(line_pack())
        self.enterContext(patch.object(server, "_synthetic_router", return_value=self.router))

    def snap(self, **body):
        return server.api_snap({"synthetic": True, **body}, {})

    def test_snap_names_the_nearest_lane_and_its_street(self):
        reply = self.snap(at={"x": 150.0, "y": 3.0, "heading": 0.0})
        snap = reply["snap"]
        self.assertEqual((snap["edge"], snap["lane"], snap["street"], snap["oneway"]), ("b", 0, "Street b", False))
        self.assertEqual((snap["s"], snap["distance_m"], snap["limit_mps"]), (50.0, 3.0, 10.0))
        self.assertEqual([item["edge"] for item in reply["nearby"]], ["b"])

    def test_nothing_in_range_says_so_and_a_wider_radius_finds_it(self):
        far = {"x": 150.0, "y": 90.0}
        self.assertEqual(self.snap(at=far), {"snap": None, "nearby": [], "reason": "no drivable lane within 60 m"})
        self.assertEqual(self.snap(at=far, max_m=100)["snap"]["edge"], "b")

    def test_bad_points_and_radii_are_refused(self):
        for body in (
            {},
            {"at": [1, 2]},
            {"at": {"x": 1}},
            {"at": {"x": True, "y": 0}},
            {"at": {"x": 1, "y": float("inf")}},
            {"at": {"x": 1, "y": 0, "heading": "north"}},
            {"at": {"x": 1, "y": 0}, "max_m": 0},
            {"at": {"x": 1, "y": 0}, "max_m": 501},
            {"at": {"x": 1, "y": 0}, "max_m": True},
        ):
            with self.subTest(body=body), self.assertRaises(server.BadRequest):
                self.snap(**body)

    def test_snap_is_registered_for_post_only(self):
        self.assertIs(server.ROUTES[("POST", "/api/snap")], server.api_snap)
        self.assertNotIn(("GET", "/api/snap"), server.ROUTES)


class GraphStatsTests(unittest.TestCase):
    def test_graph_statistics_count_the_street_graph(self):
        stats = Router(line_pack([{"id": "r1", "from": "a", "to": ["b"], "kind": "no_straight_on"}])).stats()
        self.assertEqual((stats["edges"], stats["lanes"], stats["nodes"]), (3, 3, 4))
        self.assertEqual((stats["dead_ends"], stats["unreachable_nodes"]), (1, 1))
        self.assertEqual(stats["road_km"], 0.3)
        self.assertEqual(stats["restricted_movements"], 1)
        self.assertEqual(stats["controlled_edges"], {"signal": 0, "stop": 0, "yield": 0})

    def test_a_bundled_map_reports_its_controls_and_one_ways(self):
        stats = fresh_router("kitsilano").stats()
        self.assertGreater(stats["controlled_edges"]["signal"], 0)
        self.assertGreater(stats["controlled_edges"]["stop"], 0)
        self.assertGreater(stats["road_km"], 10)
        self.assertEqual(stats["dead_ends"], 0)  # (the importer keeps one strongly connected network)

    def test_the_stats_endpoint_names_the_map(self):
        entry = {"bbox": PRESET_BBOXES["victoria"], "router": Router(line_pack())}
        with patch.object(server, "load_map", return_value=entry):
            reply = server.api_routing_stats({}, {"map": ["victoria"]})
        self.assertEqual((reply["map"], reply["edges"]), ("victoria", 3))
        self.assertEqual(reply["bbox"], list(PRESET_BBOXES["victoria"]))


if __name__ == "__main__":
    unittest.main()
