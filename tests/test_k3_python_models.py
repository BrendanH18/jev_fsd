"""Third-thousand batch (06, python): model backend diagnostics, cost/budget tooling, error classification and verify_jev."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import helpers  # noqa: F401

from jev import decision, decision_setup, endpoints, llm, llm_setup, model_diag
from jev.client import JevClient, SpendGuard
from jev.config import Settings
from scripts import verify_jev


def _result(latency_ms=120.0, input_tokens=2000, output_tokens=150, cost_usd=0.001):
    return SimpleNamespace(
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cost_usd=cost_usd,
        latency_ms=latency_ms,
    )


def _llm_endpoint(settings, guard, name="demo", **extra):
    problems = []
    cfg = llm.EndpointConfig(
        {
            "name": name,
            "base_url": "https://api.example.com/v1",
            "model": "test-model",
            "api_key_env": "TEST_API_KEY",
            "price_per_mtok_input": 0.5,
            "price_per_mtok_output": 2.0,
            **extra,
        },
        "test",
        problems,
    )
    assert cfg.ok and not problems, problems
    return llm.LlmEndpoint(cfg, settings, guard)


def _decision_endpoint(settings, guard, name="dec", **extra):
    problems = []
    cfg = decision.DecisionConfig(
        {
            "name": name,
            "base_url": "https://api.example.com",
            "model": "dec-1",
            "api_key_env": "DEC_API_KEY",
            "price_per_mtok_input": 0.04,
            **extra,
        },
        "test",
        problems,
    )
    assert cfg.ok and not problems, problems
    return decision.DecisionEndpoint(cfg, settings, guard)


class EndpointAndRegistryDiagTests(unittest.TestCase):
    def test_diagnose_endpoint_grades_no_key_cooldown_saturated_degraded_and_ready(self):
        guard = SpendGuard(budget_usd=5.0, rpm=0)
        no_key_ep = _llm_endpoint(Settings({}, Path("/nonexistent/.env")), guard)
        self.assertEqual(model_diag.diagnose_endpoint(no_key_ep)["grade"], "no_key")

        ep = _llm_endpoint(
            Settings({"TEST_API_KEY": "sk-test-123456"}, Path("/nonexistent/.env")), guard, max_parallel=1
        )
        self.assertEqual(model_diag.diagnose_endpoint(ep)["grade"], "ready")
        ep.record(_result(80.0))
        ep.fail("rate limited", 429)
        ep.fail("rate limited", 429)
        rep = model_diag.diagnose_endpoint(ep)
        self.assertEqual(rep["grade"], "degraded")
        self.assertEqual(rep["dominant_error_status"], "429")
        with patch.object(endpoints.time, "monotonic", return_value=50.0):
            ep._blocked_until = 80.0
            self.assertEqual(model_diag.diagnose_endpoint(ep)["grade"], "cooldown")
        self.assertEqual(ep.clear_cooldown(), 0.0)  # already past real monotonic or reset to 0
        with patch.object(endpoints.time, "monotonic", return_value=50.0):
            ep._blocked_until = 65.5
            self.assertEqual(ep.clear_cooldown(), 15.5)
            self.assertEqual(ep._blocked_until, 0.0)
        ep.reset_stats()
        self.assertEqual((ep.calls, ep.errors, ep.last_error), (0, 0, None))
        self.assertEqual(ep.latency_summary()["count"], 0)

    def test_endpoint_latency_summary_reports_percentiles(self):
        guard = SpendGuard(budget_usd=5.0, rpm=0)
        ep = _llm_endpoint(Settings({"TEST_API_KEY": "sk-test-123456"}, Path("/nonexistent/.env")), guard)
        for ms in (50.0, 100.0, 150.0, 200.0, 500.0):
            ep.record(_result(ms))
        lat = ep.latency_summary()
        self.assertEqual((lat["count"], lat["last"], lat["p50"], lat["max"]), (5, 500.0, 150.0, 500.0))
        self.assertGreaterEqual(lat["p95"], lat["p50"])

    def test_diagnose_registry_and_audit_endpoint_configs(self):
        with tempfile.TemporaryDirectory() as root:
            root_path = Path(root)
            llm_path = root_path / "llm.json"
            dec_path = root_path / "dec.json"
            llm_path.write_text(
                json.dumps(
                    {
                        "endpoints": [
                            {
                                "name": "shared",
                                "base_url": "https://api.example.com/v1",
                                "model": "m1",
                                "api_key_env": "MISSING_KEY",
                                "timeout_s": 2,
                            }
                        ]
                    }
                )
            )
            dec_path.write_text(
                json.dumps(
                    {
                        "endpoints": [
                            {
                                "name": "shared",
                                "base_url": "https://api.example.com",
                                "model": "d1",
                                "api_key_env": "DEC_KEY",
                                "price_per_mtok_input": 0.04,
                            }
                        ]
                    }
                )
            )
            settings = Settings(
                {
                    "JEV_FSD_LLM_ENDPOINTS": str(llm_path),
                    "JEV_FSD_DECISION_ENDPOINTS": str(dec_path),
                    "DEC_KEY": "sk-dec-123456",
                },
                root_path / ".env",
            )
            guard = SpendGuard()
            llm_reg = llm.LlmRegistry(settings, guard)
            dec_reg = decision.DecisionRegistry(settings, guard)
            reg_diag = model_diag.diagnose_registry(llm_reg)
            self.assertEqual((reg_diag["total"], reg_diag["usable"], reg_diag["unpriced"]), (1, 0, 1))
            audit = model_diag.audit_endpoint_configs(settings)
            self.assertTrue(audit["ok"])
            messages = [f["message"] for f in audit["findings"]]
            self.assertTrue(any("both LLM and decision" in m for m in messages))
            self.assertTrue(any("MISSING_KEY" in m for m in messages))
            self.assertTrue(any("no list price" in m for m in messages))
            self.assertTrue(any("timeout_s" in m for m in messages))
            coverage = model_diag.audit_key_coverage(settings, llm_reg, dec_reg)
            self.assertEqual(coverage["blocked_endpoints"], [{"id": "llm:shared", "key_env": "MISSING_KEY"}])
            self.assertEqual(coverage["keys_used"]["DEC_KEY"], ["decision:shared"])


class CostBudgetAndGuardTests(unittest.TestCase):
    def test_spend_guard_budget_status_can_afford_and_client_diagnostics(self):
        guard = SpendGuard(budget_usd=1.0, rpm=120)
        self.assertTrue(guard.can_afford(0.5))
        self.assertFalse(guard.can_afford(1.5))
        self.assertFalse(guard.can_afford(-0.1))
        self.assertFalse(guard.can_afford(float("nan")))
        guard.record(_result(input_tokens=1000, output_tokens=200, cost_usd=0.25))
        status = guard.budget_status()
        self.assertEqual((status["capped"], status["pct_used"], status["exhausted"]), (True, 25.0, False))
        self.assertEqual(status["calls_per_dollar"], 4.0)
        client = JevClient(
            Settings({"TYPESAFE_BASE_URL": "https://custom.typesafe.example"}, Path("/nonexistent/.env")), guard
        )
        diag = client.diagnostics()
        self.assertTrue(diag["custom_base_url"])
        self.assertEqual(diag["endpoint"], "https://custom.typesafe.example")
        self.assertEqual(diag["budget"]["pct_used"], 25.0)

    def test_estimate_compare_costs_and_simulate_spend_guard(self):
        settings = Settings({"TEST_API_KEY": "sk-1", "DEC_API_KEY": "sk-2"}, Path("/nonexistent/.env"))
        guard = SpendGuard(budget_usd=0.50, rpm=60)
        ep_llm = _llm_endpoint(settings, guard, name="priced-llm")
        ep_dec = _decision_endpoint(settings, guard, name="priced-dec")
        ep_free = _llm_endpoint(
            settings,
            guard,
            name="unpriced",
            price_per_mtok_input=None,
            price_per_mtok_output=None,
        )
        est = model_diag.estimate_drive_cost(
            ep_llm.config, 100, avg_input_tokens=2000, avg_output_tokens=200, budget_usd=0.50
        )
        self.assertTrue(est["priced"])
        self.assertTrue(est["fits_budget"])
        self.assertGreater(est["max_decisions_in_budget"], 100)
        unpriced = model_diag.estimate_drive_cost(ep_free.config, 100)
        self.assertFalse(unpriced["priced"])
        comp = model_diag.compare_model_costs([ep_llm, ep_dec, ep_free], decisions=120)
        self.assertEqual(comp["unpriced"], ["llm:unpriced"])
        self.assertEqual(comp["ranked"][0]["id"], "decision:priced-dec")

        sim_ok = model_diag.simulate_spend_guard(guard, calls_per_min=30, cost_per_call=0.001, duration_min=5)
        self.assertTrue(sim_ok["ok"])
        sim_rpm = model_diag.simulate_spend_guard(guard, calls_per_min=120, cost_per_call=0.001, duration_min=1)
        self.assertEqual(sim_rpm["first_limit"], "rpm")
        sim_budget = model_diag.simulate_spend_guard(guard, calls_per_min=10, cost_per_call=0.10, duration_min=10)
        self.assertEqual(sim_budget["first_limit"], "budget")
        self.assertEqual(sim_budget["budget_exhausted_at_call"], 6)


class ErrorRetryPayloadAndTraceTests(unittest.TestCase):
    def test_classify_provider_error_and_retry_schedule(self):
        self.assertEqual(model_diag.classify_provider_error(401, "bad key")["category"], "auth")
        self.assertFalse(model_diag.classify_provider_error(401, "bad key")["retryable"])
        self.assertEqual(model_diag.classify_provider_error(402, "no credits")["category"], "quota")
        self.assertEqual(model_diag.classify_provider_error(429, "slow down")["category"], "rate_limit")
        self.assertTrue(model_diag.classify_provider_error(429, "slow down")["retryable"])
        self.assertEqual(model_diag.classify_provider_error(529, "busy")["category"], "overloaded")
        self.assertEqual(model_diag.classify_provider_error(504, "timed out")["category"], "timeout")
        self.assertEqual(model_diag.classify_provider_error(422, "bad schema")["category"], "validation")
        self.assertEqual(model_diag.classify_provider_error(302, "redirect")["category"], "redirect")
        self.assertEqual(model_diag.classify_provider_error(502, "reply was not JSON")["category"], "malformed_reply")
        self.assertEqual(model_diag.classify_provider_error(None, "Could not reach")["category"], "network")

        plan = model_diag.retry_schedule(4, base_delay_s=0.5, max_delay_s=5.0, jitter_s=0.2, retry_after_s=2.0)
        self.assertEqual(plan["retries"], 3)
        self.assertEqual(plan["steps"][0], {"after_attempt": 1, "min_s": 2.0, "max_s": 2.0})
        self.assertGreater(plan["max_total_wait_s"], plan["min_total_wait_s"])

    def test_validate_llm_messages_budget_and_probe_decision_request(self):
        small = [{"role": "system", "content": "Be safe."}, {"role": "user", "content": "{}"}]
        ok = model_diag.validate_llm_messages_budget(small)
        self.assertTrue(ok["ok"])
        huge = [{"role": "system", "content": "x" * 26000}]
        over = model_diag.validate_llm_messages_budget(huge)
        self.assertFalse(over["ok"])
        self.assertTrue(any("ceiling" in w for w in over["warnings"]))

        req = {
            "state": {"car": {"speed": 8.0}},
            "questions": {
                "motion": {"type": "choice", "instructions": "Pick", "criteria": {"drive": None, "stop": None}}
            },
        }
        probe = model_diag.probe_decision_request(req)
        self.assertTrue(probe["valid"])
        self.assertGreater(probe["approx_input_tokens"], 0)
        self.assertFalse(model_diag.probe_decision_request({"state": {}, "questions": {}})["valid"])

    def test_redact_and_summarize_trace(self):
        trace = {
            "request": {
                "model": "jev-latest",
                "questions": {"motion": {"type": "choice", "criteria": {"drive": None, "stop": None}}},
                "headers": {"Authorization": "Bearer secret-token-999999", "note": "key sk-abc1234567890123"},
            },
            "response": {
                "answers": {
                    "motion": {"type": "choice", "choice": "stop", "probabilities": {"stop": 0.9, "drive": 0.1}}
                }
            },
            "meta": {
                "model": "jev-1.14.0",
                "backend": "typesafe-sdk",
                "latency_ms": 42.5,
                "input_tokens": 1200,
                "cost_usd": 0.00005,
            },
        }
        redacted = model_diag.redact_trace(trace, secrets=["custom-secret"])
        dumped = json.dumps(redacted)
        self.assertNotIn("secret-token-999999", dumped)
        self.assertNotIn("sk-abc1234567890123", dumped)
        summary = model_diag.summarize_trace(redacted)
        self.assertTrue(summary["valid"])
        self.assertEqual(summary["choices"]["motion"]["choice"], "stop")
        self.assertFalse(summary["has_error"])


class AnswerInspectionAndSetupDryRunTests(unittest.TestCase):
    def test_inspect_llm_answer_and_decision_answers(self):
        expect = {"motion": ["drive", "stop"], "candidate": ["keep", "brake"]}
        fenced = 'Sure:\n```json\n{"motion": "stop", "candidate": "brake", "extra_debug": 1}\n```'
        res = llm.inspect_llm_answer(fenced, expect)
        self.assertTrue(res["ok"])
        self.assertEqual(res["source"], "code_fence")
        self.assertEqual(res["extra_keys"], ["extra_debug"])
        bad = llm.inspect_llm_answer("not json", expect)
        self.assertFalse(bad["ok"])
        self.assertEqual(bad["source"], "none")

        questions = {
            "motion": {"type": "choice", "instructions": "Pick", "criteria": {"drive": None, "stop": None}},
            "route": {"type": "choice", "instructions": "Route", "criteria": {"r0": None, "r1": None}},
        }
        reply = {
            "answers": {
                "motion": {"type": "choice", "choice": "stop", "probabilities": {"stop": 0.85, "drive": 0.15}},
            }
        }
        insp = decision.inspect_decision_answers(reply, questions)
        self.assertTrue(insp["ok"])
        self.assertTrue(insp["questions"]["motion"]["prob_sum_ok"])
        self.assertEqual(insp["questions"]["motion"]["margin"], 0.7)
        self.assertEqual(insp["questions"]["route"]["status"], "missing")
        self.assertTrue(insp["questions"]["route"]["optional"])

    def test_validate_save_payload_and_provider_catalog_summary(self):
        with tempfile.TemporaryDirectory() as root:
            root_path = Path(root)
            s = Settings(
                {
                    "JEV_FSD_LLM_ENDPOINTS": str(root_path / "llm.json"),
                    "OPENROUTER_API_KEY": "sk-or-test-123",
                },
                root_path / ".env",
            )
            ok = llm_setup.validate_save_payload(
                llm_setup.LLM,
                s,
                {"provider": "openrouter", "model": "openai/gpt-6-luna", "price_per_mtok_input": 0.5},
            )
            self.assertTrue(ok["ok"], ok)
            self.assertEqual(ok["id"], "llm:gpt-6-luna")
            self.assertFalse(ok["updates_existing"])
            self.assertFalse((root_path / "llm.json").exists())

            missing_key = llm_setup.validate_save_payload(
                llm_setup.LLM, s, {"provider": "anthropic", "model": "claude-haiku-5-5"}
            )
            self.assertFalse(missing_key["ok"])
            self.assertIn("API key", missing_key["error"])

            summary = llm_setup.provider_catalog_summary(decision_setup.DECISION, s)
            self.assertGreater(summary["hosted"], 0)
            self.assertGreater(summary["local"], 0)
            self.assertEqual(summary["prefix"], "decision:")


class VerifyJevBudgetAndSummaryTests(unittest.TestCase):
    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with (
            patch.object(verify_jev, "JevClient", side_effect=AssertionError("no live client")),
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(err),
        ):
            try:
                code = verify_jev.main(["verify_jev.py", *args])
            except SystemExit as exc:
                code = exc.code
        return code, out.getvalue(), err.getvalue()

    def test_budget_check_and_summary_on_committed_fixtures_and_over_budget_case(self):
        code, out, _ = self.run_cli("--budget-check", "--json", str(verify_jev.FIXTURES_DIR))
        self.assertEqual(code, 0, out)
        report = json.loads(out)
        self.assertTrue(report["ok"])
        self.assertEqual(report["breaches"], 0)

        code, out, _ = self.run_cli("--summary", "--json", str(verify_jev.FIXTURES_DIR))
        self.assertEqual(code, 0, out)
        summary = json.loads(out)
        self.assertEqual(summary["invalid"], 0)
        self.assertGreater(summary["valid"], 0)
        self.assertGreater(summary["approx_total_input_tokens"], 0)

        with tempfile.TemporaryDirectory() as root:
            over = Path(root) / "over.json"
            over.write_text(
                json.dumps(
                    {
                        "name": "over",
                        "state": {},
                        "questions": {
                            "motion": {
                                "type": "choice",
                                "instructions": "x" * 4500,
                                "criteria": {"drive": None, "stop": None},
                            }
                        },
                    }
                )
            )
            code, out, _ = self.run_cli("--budget-check", "--json", str(over))
            self.assertEqual(code, 1)
            self.assertEqual(json.loads(out)["breaches"], 1)


if __name__ == "__main__":
    unittest.main()
