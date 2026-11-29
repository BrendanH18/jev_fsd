"""Five-hundred batch (09, python): routing invariants on the bundled maps that had no direct check."""

from __future__ import annotations

import unittest

import helpers  # noqa: F401

from jev import geometry as g
from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.cache import decode_json
from jev.osm.pack import pack_path
from jev.osm.restrictions import load_restrictions
from jev.routing import Router


def sample_pairs(router, count=8):
    """Starts and goals spread over the map: the midpoints of every n-th lane, paired across the list."""
    lanes = sorted(router.lanes.values(), key=lambda lane: (lane["edge"], lane["idx"]))
    step = max(1, len(lanes) // (2 * count))
    points = []
    for lane in lanes[::step][: 2 * count]:
        x, y = g.point_at(lane["pts"], lane["length"] / 2, lane["cum"])
        heading = g.heading_at(lane["pts"], lane["length"] / 2)
        points.append({"x": x, "y": y, "heading": heading})
    half = len(points) // 2
    return [(points[i], {"x": points[i + half]["x"], "y": points[i + half]["y"]}) for i in range(half)]


def bundled(name):
    bbox = PRESET_BBOXES[name]
    pack = dict(decode_json(pack_path(MAPS_DIR, bbox).read_bytes()))
    layer = load_restrictions(bbox, MAPS_DIR)
    if layer:
        pack["restrictions"] = layer
    return pack


class RoutingInvariants(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.router = Router(bundled("kitsilano"))
        cls.pairs = sample_pairs(cls.router)

    def test_empty_avoid_leaves_every_route_unchanged(self):
        for start, goal in self.pairs:
            plain = self.router.routes(start, goal, k=3)
            for avoid in ([], (), set(), frozenset()):
                with self.subTest(start=start, avoid=avoid):
                    self.assertEqual(self.router.routes(start, goal, k=3, avoid=avoid), plain)

    def test_clock_only_matters_with_restrictions_on(self):
        for start, goal in self.pairs:
            plain = self.router.routes(start, goal)
            for hour, weekday in ((0.0, 6), (8.25, 0), (23.99, 3)):
                with self.subTest(start=start, hour=hour, weekday=weekday):
                    self.assertEqual(self.router.routes(start, goal, hour=hour, weekday=weekday), plain)

    def test_alternatives_never_change_the_best_route(self):
        found = 0
        for start, goal in self.pairs:
            best = self.router.routes(start, goal, k=1)
            several = self.router.routes(start, goal, k=3)
            with self.subTest(start=start):
                self.assertEqual(several[:1], best)
                self.assertEqual(
                    [r["id"] for r in several], ["current"] + ["alt_%d" % i for i in range(1, len(several))]
                )
            found += bool(best)
        self.assertGreaterEqual(found, len(self.pairs) // 2)


class EveryBundledMapRoutes(unittest.TestCase):
    def test_every_preset_routes_the_same_way_twice(self):
        for name in PRESET_BBOXES:
            with self.subTest(map=name):
                pack = bundled(name)
                first, second = Router(pack), Router(pack)
                routed = 0
                for start, goal in sample_pairs(first, 4):
                    for restrictions in (False, True):
                        routes = first.routes(start, goal, k=2, restrictions=restrictions)
                        self.assertEqual(second.routes(start, goal, k=2, restrictions=restrictions), routes)
                        for route in routes:
                            self.assertEqual(
                                route["edges"][0], first.snap(start["x"], start["y"], start["heading"])["edge"]
                            )
                            self.assertGreaterEqual(len(route["polyline"]), 2)
                        routed += bool(routes)
                self.assertGreater(routed, 0)


if __name__ == "__main__":
    unittest.main()
