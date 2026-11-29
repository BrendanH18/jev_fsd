"""Second-thousand batch (08, python): endpoint call statistics, the shared rate window and decision
request errors that name what is wrong."""

from __future__ import annotations

import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import helpers  # noqa: F401

from jev import decide, decision, endpoints, llm
from jev.client import SpendGuard
from test_5k_models_protocol import endpoint


def result(latency_ms=100.0, tokens=10):
    return SimpleNamespace(input_tokens=tokens, output_tokens=2, cost_usd=0.0, latency_ms=latency_ms)


def question(**fields):
    return {"type": "choice", "instructions": "Pick", "criteria": {"drive": None}, **fields}


class EndpointStatsTests(unittest.TestCase):
    def test_answered_calls_report_their_last_mean_and_slowest_latency(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        self.assertEqual(ep.stats()["latency_ms"], {"last": None, "mean": None, "max": None})
        for latency in (100.0, 300.0, 200.0):
            ep.record(result(latency))
        self.assertEqual(ep.stats()["latency_ms"], {"last": 200.0, "mean": 200.0, "max": 300.0})
        self.assertEqual(ep.stats()["calls"], 3)

    def test_a_result_without_a_usable_latency_is_counted_but_not_timed(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        for latency in (None, float("nan"), True, -5.0, 50.0):
            ep.record(result(latency))
        self.assertEqual(ep.stats()["calls"], 5)
        self.assertEqual(ep.stats()["latency_ms"], {"last": 50.0, "mean": 50.0, "max": 50.0})

    def test_errors_are_counted_by_status(self):
        ep = endpoint(decision.DecisionConfig, decision.DecisionEndpoint)
        for status in (429, 502, 429, 504):
            ep.fail("trouble", status)
        stats = ep.stats()
        self.assertEqual(stats["errors"], 4)
        self.assertEqual(stats["errors_by_status"], {"429": 2, "502": 1, "504": 1})

    def test_the_last_call_and_error_ages_are_reported(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        self.assertEqual((ep.stats()["last_call_s_ago"], ep.stats()["last_error_s_ago"]), (None, None))
        with patch.object(endpoints.time, "perf_counter", side_effect=[10.0, 12.0, 15.5]):
            ep.record(result())
            ep.fail("x", 502)
            stats = ep.stats()
        self.assertEqual((stats["last_call_s_ago"], stats["last_error_s_ago"]), (5.5, 3.5))

    def test_the_public_view_carries_the_new_statistics_without_the_key(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        ep.record(result(80.0))
        public = ep.public()
        self.assertEqual(public["latency_ms"]["last"], 80.0)
        self.assertEqual(public["errors_by_status"], {})
        json.dumps(public, allow_nan=False)


class EndpointLoadTests(unittest.TestCase):
    def test_requests_in_flight_and_a_cooldown_are_shown(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        ep.guard.rpm = 0
        self.assertEqual((ep.stats()["in_flight"], ep.stats()["cooldown_s"]), (0, 0.0))
        with ep.attempt():
            self.assertEqual(ep.stats()["in_flight"], 1)
        self.assertEqual(ep.stats()["in_flight"], 0)
        with patch.object(endpoints.time, "monotonic", return_value=100.0):
            ep._blocked_until = 112.25
            self.assertEqual(ep.stats()["cooldown_s"], 12.2)
            ep._blocked_until = 90.0
            self.assertEqual(ep.stats()["cooldown_s"], 0.0)


class RateWindowTests(unittest.TestCase):
    def test_the_snapshot_counts_calls_inside_the_last_minute(self):
        guard = SpendGuard(budget_usd=1.0, rpm=5)
        with patch("jev.client.time.monotonic", side_effect=[0.0, 20.0, 50.0, 70.0]):
            guard.check()
            guard.check()
            self.assertEqual(guard.snapshot()["calls_last_minute"], 2)
            self.assertEqual(guard.snapshot()["calls_last_minute"], 1)

    def test_a_full_window_says_when_the_next_call_may_start(self):
        guard = SpendGuard(budget_usd=1.0, rpm=2)
        with patch("jev.client.time.monotonic", side_effect=[0.0, 10.0, 25.0, 61.0]):
            guard.check()
            guard.check()
            self.assertEqual(guard.snapshot()["next_slot_s"], 35.0)
            self.assertEqual(guard.snapshot()["next_slot_s"], 0.0)  # (the first call has left the window)

    def test_no_cap_means_no_calls_are_counted(self):
        guard = SpendGuard(budget_usd=1.0, rpm=0)
        guard.check()
        self.assertEqual(guard.snapshot()["calls_last_minute"], 0)
        self.assertEqual(guard.snapshot()["next_slot_s"], 0.0)


class DecisionMessageTests(unittest.TestCase):
    def refused(self, body):
        with self.assertRaises(decide.InvalidRequest) as caught:
            decide.validate_request(body)
        return str(caught.exception)

    def test_a_bad_option_description_names_the_option(self):
        message = self.refused({"state": {}, "questions": {"motion": question(criteria={"drive": None, "stop": 4})}})
        self.assertEqual(message, "criteria for motion must be strings or null (option 'stop')")

    def test_an_overlong_description_names_the_option_and_its_length(self):
        long = "x" * (decide.MAX_CRITERION_CHARS + 1)
        message = self.refused({"state": {}, "questions": {"motion": question(criteria={"stop\n" + "y" * 50: long})}})
        self.assertIn("(option 'stop?" + "y" * 35 + "...' is 6001)", message)

    def test_an_unknown_question_lists_the_questions_there_are(self):
        message = self.refused({"state": {}, "questions": {"speed": question()}})
        self.assertEqual(message, "unknown question id 'speed'; questions are headlights, motion, route, vector")

    def test_a_wrong_number_of_options_says_how_many_were_given(self):
        self.assertIn("(0 given)", self.refused({"state": {}, "questions": {"motion": question(criteria={})}}))
        many = {"o%d" % i: None for i in range(33)}
        self.assertIn("(33 given)", self.refused({"state": {}, "questions": {"motion": question(criteria=many)}}))
        self.assertIn("(none given)", self.refused({"state": {}, "questions": {"motion": question(criteria=["a"])}}))

    def test_size_limits_say_how_large_the_request_was(self):
        message = self.refused({"state": {}, "questions": {"motion": question(instructions="z" * 6001)}})
        self.assertEqual(message, "question motion instructions are too long (6001 characters; Jev accepts 6000)")
        message = self.refused(
            {"state": {"blob": "q" * (decide.MAX_STATE_BYTES + 1)}, "questions": {"motion": question()}}
        )
        self.assertRegex(message, r"^state is larger than 24576 bytes \(\d+\)$")
        many = {
            qid: question(criteria={"o%d" % i: "w" * 1000 for i in range(9)})
            for qid in ("motion", "vector", "route", "headlights")
        }
        self.assertRegex(
            self.refused({"state": {}, "questions": many}), r"^questions are larger than 32768 bytes \(\d+\)$"
        )


class SnapshotNoteTests(unittest.TestCase):
    def test_notes_cover_expectations_that_cannot_fail_or_are_not_asked(self):
        questions = {"motion": question(), "vector": question(criteria={"a": None})}
        self.assertEqual(decide.snapshot_notes(questions, {}), [])
        self.assertEqual(
            decide.snapshot_notes(questions, {"motion": "reverse", "vector_not_in": ["b"]}),
            [
                "vector_not_in names no asked option, so it can never fail",
                "expected motion reverse is not an asked option",
            ],
        )
        self.assertEqual(decide.snapshot_notes(questions, {"vector_in": ["b"]}), [])  # (refused by verify_jev instead)


if __name__ == "__main__":
    unittest.main()
