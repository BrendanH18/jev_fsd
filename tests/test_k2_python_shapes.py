"""Second-thousand batch (08, python): the routing replies have exactly the fields jev/shapes.py
names, so an accidental change to a route's shape (and so to seeded results) fails here."""

from __future__ import annotations

import json
import unittest
from unittest.mock import patch

import helpers  # noqa: F401

import server
from jev import shapes
from jev.config import PRESET_BBOXES
from jev.osm.stats import sample_trips
from jev.routing import Router


class ShapeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.router = Router(server._build_map(PRESET_BBOXES["kitsilano"])["pack"])
        cls.trips = sample_trips(cls.router, 12)

    def test_every_route_has_exactly_the_route_fields(self):
        seen_turns = set()
        for start, goal, _ in self.trips:
            for route in self.router.routes(start, goal, k=3, restrictions=True):
                self.assertEqual(set(route), shapes.ROUTE_KEYS)
                for turn in route["turns"]:
                    self.assertLessEqual(set(turn), shapes.TURN_KEYS)
                    self.assertEqual(set(turn) >= {"at_m", "dir", "street"}, True)
                    seen_turns.add(turn["dir"])
        self.assertTrue({"left", "right"} <= seen_turns)

    def test_snap_summaries_and_graph_statistics_have_their_fields(self):
        start, goal, _ = self.trips[0]
        detail = self.router.endpoints_detail(start, goal)
        self.assertEqual(set(detail["start"]), shapes.SNAP_KEYS)
        self.assertEqual(set(self.router.edge_summary(detail["start"]["edge"])), shapes.EDGE_KEYS)
        self.assertEqual(set(self.router.stats()), shapes.GRAPH_STATS_KEYS)

    def test_explain_and_empty_replies_use_only_the_reply_fields(self):
        start, goal, _ = self.trips[1]
        body = {"from": start, "to": goal, "explain": True, "k": 9}
        with patch.object(server, "load_map", return_value={"router": self.router}):
            reply = server.api_route(body, {})
            empty = server.api_route({"from": {"x": 1e6, "y": 1e6}, "to": goal}, {})
        self.assertLessEqual(set(reply), set(shapes.RouteReply.__annotations__))
        self.assertEqual(set(reply["explain"]), set(shapes.Explanation.__annotations__))
        self.assertEqual(set(reply["explain"]["routes"][0]), set(shapes.ExplainRoute.__annotations__))
        self.assertEqual(set(reply["explain"]["routes"][0]["legs"][0]), set(shapes.ExplainLeg.__annotations__))
        self.assertEqual(set(empty), {"routes", "compute_ms", "reason", "start", "destinations"})
        json.dumps(reply, allow_nan=False)


if __name__ == "__main__":
    unittest.main()
