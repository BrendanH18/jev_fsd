"""Five-hundred batch (09, python): model endpoints, replies and setup, with every provider mocked."""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from test_5k_models_endpoints import http_error
from test_5k_models_protocol import KEY, LLM_REQUEST, endpoint
from test_decide import GOOD

from jev import client, decision, decision_setup, endpoints, llm, llm_setup
from jev.config import Settings


def registry_with(entries, registry_class=llm.LlmRegistry, variable="JEV_FSD_LLM_ENDPOINTS"):
    directory = tempfile.TemporaryDirectory()
    path = Path(directory.name) / "endpoints.json"
    path.write_text(entries if isinstance(entries, str) else json.dumps({"endpoints": entries}), encoding="utf-8")
    settings = Settings({variable: str(path)}, Path(directory.name) / ".env")
    registry = registry_class(settings, client.SpendGuard())
    directory.cleanup()
    return registry


class EndpointConfigNotes(unittest.TestCase):
    def test_repeated_field_in_an_endpoints_file_is_a_problem(self):
        text = '{"endpoints": [{"name": "a", "base_url": "http://localhost:1/v1", "model": "x", "model": "y"}]}'
        reg = registry_with(text)
        self.assertEqual(reg.endpoints, {})
        self.assertIn("field 'model' appears twice", reg.problems[0])

    def test_unknown_fields_are_reported_but_the_endpoint_still_loads(self):
        reg = registry_with(
            [
                {
                    "name": "typo",
                    "base_url": "http://localhost:1/v1",
                    "model": "x",
                    "max_token": 800,
                    "_note": "kept for people",
                }
            ]
        )
        self.assertEqual(list(reg.endpoints), ["typo"])
        self.assertEqual(reg.problems, ["endpoint 'typo': ignoring unknown field max_token"])
        reg = registry_with(
            [{"name": "d", "base_url": "http://localhost:1", "model": "x", "response_format": "none"}],
            decision.DecisionRegistry,
            "JEV_FSD_DECISION_ENDPOINTS",
        )
        self.assertEqual(reg.problems, ["endpoint 'd': ignoring unknown field response_format"])

    def test_clamped_timeouts_are_reported(self):
        reg = registry_with([{"name": "slow", "base_url": "http://localhost:1/v1", "model": "x", "timeout_s": 120}])
        self.assertEqual(reg.get("slow").config.timeout_s, 60.0)
        self.assertEqual(reg.problems, ["endpoint 'slow': timeout_s 120 is outside 1-60 s; using 60"])

    def test_committed_examples_and_setup_fields_raise_no_notes(self):
        root = Path(__file__).resolve().parent.parent / "data"
        for variable, registry_class, name in (
            ("JEV_FSD_LLM_ENDPOINTS", llm.LlmRegistry, "llm-endpoints.example.json"),
            ("JEV_FSD_DECISION_ENDPOINTS", decision.DecisionRegistry, "decision-endpoints.example.json"),
        ):
            settings = Settings({variable: str(root / name)}, root / "missing.env")
            self.assertEqual(registry_class(settings, client.SpendGuard()).problems, [])
        preset_fields = set(llm_setup.LLM.preset_fields) | set(llm_setup.LLM.default_fields)
        self.assertLessEqual(preset_fields, llm.LLM_FIELDS)
        self.assertLessEqual(set(decision_setup.DECISION.preset_fields), decision.DECISION_FIELDS)

    def test_local_hosts_include_localhost_names_and_mapped_addresses(self):
        for url in ("http://lab.localhost:8000/v1", "http://[::ffff:127.0.0.1]:1/v1", "http://[::ffff:10.0.0.4]/v1"):
            with self.subTest(url=url):
                self.assertTrue(endpoints.is_local_host(url))
        for url in ("http://localhost.example.com/v1", "http://[::ffff:8.8.8.8]/v1", "http://[::ffff:0.0.0.0]/v1"):
            with self.subTest(url=url):
                self.assertFalse(endpoints.is_local_host(url))

    def test_ready_probe_reports_its_round_trip(self):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint)
        with patch.object(endpoints._OPENER, "open", return_value=io.BytesIO(b"")):
            out = ep.check(force=True)
        self.assertEqual(out["status"], "ready")
        self.assertIsInstance(out["latency_ms"], float)
        self.assertGreaterEqual(out["latency_ms"], 0)
        with patch.object(endpoints._OPENER, "open", side_effect=http_error(403)):
            self.assertNotIn("latency_ms", ep.check(force=True))


class LlmReplies(unittest.TestCase):
    def decide(self, response, **fields):
        ep = endpoint(llm.EndpointConfig, llm.LlmEndpoint, **fields)
        ep._key = KEY
        with patch.object(llm, "post_json", return_value=(response, 3)):
            return ep, llm.llm_decide(Mock(get=Mock(return_value=ep)), LLM_REQUEST)

    def test_error_body_with_http_200_names_the_provider_error(self):
        response = {"error": {"code": 502, "message": "Upstream timed out for " + KEY}, "usage": {"prompt_tokens": 7}}
        ep, out = self.decide(response)
        self.assertIsNone(out["answer"])
        self.assertIn("the provider returned an error instead of a completion: Upstream timed out", out["invalid"])
        self.assertNotIn(KEY[:40], json.dumps(out))
        self.assertEqual((ep.stats()["calls"], ep.stats()["input_tokens"]), (1, 7))
        anthropic = {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}
        _, out = self.decide(anthropic, api="anthropic", max_tokens=400, temperature=None)
        self.assertIn("instead of a completion: Overloaded", out["invalid"])

    def test_a_completion_beside_an_error_field_is_still_read(self):
        response = {
            "choices": [{"message": {"content": '{"motion":"drive","candidate":"a"}'}}],
            "error": None,
        }
        _, out = self.decide(response)
        self.assertEqual(out["answer"], {"motion": "drive", "candidate": "a"})

    def test_context_window_stop_is_a_cut_off_answer(self):
        reply = {"stop_reason": "model_context_window_exceeded", "content": [{"type": "text", "text": "{"}]}
        with self.assertRaisesRegex(ValueError, "context window"):
            llm._anthropic_text(reply)

    def test_thinking_and_reasoning_blocks_are_stripped(self):
        for text in (
            '<thinking>the light is red</thinking>{"motion": "stop"}',
            '<REASONING>slow down</REASONING>\n{"motion": "stop"}',
            '<think>a</think> <thinking>b</thinking> {"motion": "stop"}',
        ):
            with self.subTest(text=text):
                self.assertEqual(llm.extract_json(text), {"motion": "stop"})
        self.assertIsNone(llm.extract_json('<thinking>never closed {"motion": "stop"}'))
        self.assertEqual(llm.extract_json('{"motion": "stop", "reason": "<thinking> is fine here"}')["motion"], "stop")

    def test_conversation_must_open_with_the_user(self):
        for messages in (
            [{"role": "assistant", "content": "Ready."}, {"role": "user", "content": "Pick."}],
            [
                {"role": "system", "content": "Rules"},
                {"role": "assistant", "content": "x"},
                {"role": "user", "content": "y"},
            ],
        ):
            with self.subTest(messages=messages), self.assertRaisesRegex(llm.InvalidLlmRequest, "start with a user"):
                llm.validate_request(dict(LLM_REQUEST, messages=messages))
        late_system = [
            {"role": "system", "content": "Rules"},
            {"role": "user", "content": "Pick."},
            {"role": "system", "content": "More rules"},
        ]
        self.assertEqual(len(llm.validate_request(dict(LLM_REQUEST, messages=late_system))["messages"]), 3)


class SetupAndDecisions(unittest.TestCase):
    def test_dated_claude_snapshots_get_alias_prices(self):
        models = llm_setup.parse_models(
            {"data": [{"id": "claude-haiku-4-5-20251001"}, {"id": "claude-haiku-5-5"}, {"id": "gpt-x-20251001"}]},
            prices_by_id=True,
        )
        by_id = {m["id"]: m for m in models}
        self.assertEqual(by_id["claude-haiku-4-5-20251001"]["price_per_mtok_input"], 1.0)
        self.assertEqual(by_id["claude-haiku-5-5"]["price_per_mtok_output"], 0.5)
        self.assertNotIn("price_per_mtok_input", by_id["gpt-x-20251001"])
        self.assertEqual(llm_setup.claude_alias("claude-opus-5-5-20261101"), "claude-opus-5-5")
        self.assertEqual(llm_setup.claude_alias("claude-opus-5-5"), "claude-opus-5-5")

    def test_subq_catalog_prices_chat_models_and_hides_snap(self):
        rows = {"object": "list", "data": [{"id": "subq-savant-1.4"}, {"id": "subq-snap-1.2"}, {"id": "subq-next"}]}
        with patch.object(llm_setup, "fetch_json", return_value=rows) as fetch:
            out = llm_setup.list_models(
                Settings({"SUBQ_API_KEY": "fixture"}, Path(tempfile.gettempdir()) / "no-such-dir" / ".env"),
                {"provider": "subq"},
            )
        self.assertEqual(fetch.call_args[0][0], "https://api.subq.ai/v1/models")
        by_id = {m["id"]: m for m in out["models"]}
        self.assertEqual(sorted(by_id), ["subq-next", "subq-savant-1.4"])
        self.assertEqual(
            (by_id["subq-savant-1.4"]["price_per_mtok_input"], by_id["subq-savant-1.4"]["price_per_mtok_output"]),
            (0.1, 0.5),
        )
        self.assertNotIn("price_per_mtok_input", by_id["subq-next"])

    def test_dated_claude_snapshot_gets_the_effort_default(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            settings = Settings(
                {"JEV_FSD_LLM_ENDPOINTS": str(root / "llm.json"), "ANTHROPIC_API_KEY": "sk-test"}, root / ".env"
            )
            registry = llm.LlmRegistry(settings, client.SpendGuard())
            for model, expected in (("claude-opus-5-5-20261101", True), ("claude-haiku-4-5-20251001", False)):
                with self.subTest(model=model):
                    llm_setup.save(settings, registry, {"provider": "anthropic", "model": model})
                    saved = json.loads((root / "llm.json").read_text())["endpoints"]
                    entry = next(e for e in saved if e["model"] == model)
                    self.assertEqual("extra_body" in entry, expected)

    def test_model_listing_explains_provider_trouble(self):
        with patch.object(llm_setup._OPENER, "open", side_effect=http_error(503, {"error": "busy"})):
            with self.assertRaisesRegex(llm_setup.SetupError, "having trouble. Try again shortly"):
                llm_setup.fetch_json("https://api.example.com/v1/models", None, "Example", 2.0)

    def test_decision_error_body_with_http_200_is_reported(self):
        ep = endpoint(decision.DecisionConfig, decision.DecisionEndpoint)
        ep._key = KEY
        reply = {"error": {"code": 400, "message": "model is warming up " + KEY}, "usage": {"input_tokens": 9}}
        with patch.object(decision, "post_json", return_value=(reply, 3)):
            out = decision.decision_decide(Mock(get=Mock(return_value=ep)), GOOD)
        self.assertEqual(out["answers"], {})
        self.assertIn("the provider returned an error instead of answers: model is warming up", out["invalid"])
        self.assertNotIn(KEY[:40], json.dumps(out))
        answers, invalid = decision.check_answers({"answers": {"motion": {"choice": "x"}}, "error": "x"}, {})
        self.assertEqual((answers, invalid), ({}, None))

    def test_spend_snapshot_shows_what_is_left(self):
        guard = client.SpendGuard(budget_usd=1.0, rpm=0)
        guard.record(Mock(input_tokens=1, output_tokens=0, cost_usd=0.25))
        self.assertEqual(guard.snapshot()["remaining_usd"], 0.75)
        guard.record(Mock(input_tokens=1, output_tokens=0, cost_usd=1.0))
        self.assertEqual(guard.snapshot()["remaining_usd"], 0.0)
        self.assertIsNone(client.SpendGuard(budget_usd=0, rpm=0).snapshot()["remaining_usd"])


if __name__ == "__main__":
    unittest.main()
