"""Third-thousand batch (06, python): the models command and the offline Jev snapshot reports."""

from __future__ import annotations

import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from jev.config import Settings
from scripts import models, verify_jev

KEY = "sk-or-very-secret-value"
ENDPOINTS = {
    "endpoints": [
        {
            "name": "cheap",
            "base_url": "https://api.example.com/v1",
            "model": "m-1",
            "api_key_env": "OPENROUTER_API_KEY",
            "price_per_mtok_input": 0.1,
            "price_per_mtok_output": 1,
        },
        {"name": "hosted", "base_url": "https://b.example.com/v1", "model": "m-2", "api_key_env": "B_KEY"},
        {"name": "local", "base_url": "http://localhost:11434/v1", "model": "m-3", "timeout_s": 2},
    ]
}


class ModelsCommandTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / ".gitignore").write_text(".env\n")
        self.env = root / ".env"
        self.env.write_text(f"OPENROUTER_API_KEY={KEY}\nGROQ_API_KEY=gsk_unused\n")
        self.env.chmod(0o600)
        self.file = root / "llm.json"
        self.file.write_text(json.dumps(ENDPOINTS))
        self.environ = {
            "JEV_FSD_LLM_ENDPOINTS": str(self.file),
            "JEV_FSD_DECISION_ENDPOINTS": str(root / "decision.json"),
            "JEV_FSD_BUDGET_USD": "2",
        }

    def run_main(self, *argv, as_json=True):
        out, err = io.StringIO(), io.StringIO()
        with (
            patch.object(models, "Settings", lambda: Settings(dict(self.environ), self.env)),
            contextlib.redirect_stdout(out),
            contextlib.redirect_stderr(err),
        ):
            code = models.main([*argv, *(["--json"] if as_json else [])])
        self.assertNotIn(KEY, out.getvalue() + err.getvalue())
        return code, json.loads(out.getvalue()) if as_json and out.getvalue() else out.getvalue(), err.getvalue()

    def test_list_and_cost(self):
        listed = {row["id"]: row for row in self.run_main("list")[1]}
        self.assertEqual([listed[i]["key"] for i in ("jev", "llm:cheap", "llm:hosted")], ["missing", "set", "missing"])
        self.assertEqual(listed["llm:cheap"]["cost_per_1000_usd"], 0.8)
        ranked = self.run_main("cost", "--decisions", "5000")[1]
        self.assertEqual([row["id"] for row in ranked], ["jev", "llm:cheap"])
        self.assertEqual([row["in_budget"] for row in ranked], ["yes", "no: 2500 decisions"])
        self.assertIn("llm:cheap", self.run_main("list", as_json=False)[1])

    def test_check_finds_what_would_stop_a_model_driving(self):
        code, found, _ = self.run_main("check")
        text = "\n".join(f"{row['model']}: {row['problem']}" for row in found)
        self.assertEqual(code, 1)
        for expected in ("llm:hosted: B_KEY is not set", "llm:hosted: no price set", "llm:local: gives up after 2 s"):
            self.assertIn(expected, text)
        self.assertIn("GROQ_API_KEY is saved, but no model uses it", text)
        self.assertNotIn("llm:cheap", text)

    def test_providers_say_where_to_get_a_key(self):
        found = {row["provider"]: row for row in self.run_main("providers")[1]}
        self.assertEqual((found["openrouter"]["key"], found["openrouter"]["kinds"]), ("set", "decision, llm"))
        self.assertEqual(found["anthropic"]["key"], "missing")
        self.assertTrue(found["anthropic"]["get_a_key"].startswith("https://"))

    def test_catalog_search_price_and_sort(self):
        offered = [
            {"id": "a/big", "name": "Big Mini", "price_per_mtok_input": 5},
            {"id": "b/mini", "price_per_mtok_input": 0.2},
            {"id": "c/mini"},
            {"id": "d/other", "price_per_mtok_input": 0},
        ]
        with patch.object(models.llm_setup, "list_models", return_value={"models": offered}):
            found = self.run_main("catalog", "openrouter", "MINI", "--sort", "price")[1]
            self.assertEqual([row["model"] for row in found], ["b/mini", "a/big", "c/mini"])
            free = self.run_main("catalog", "openrouter", "--max-price", "0")[1]
            self.assertEqual([row["model"] for row in free], ["d/other"])

    def test_ping_reports_each_server(self):
        replies = [{"name": n, "status": s} for n, s in (("cheap", "ready"), ("hosted", "no key"), ("local", "ready"))]
        with patch.object(models.llm.LlmRegistry, "check_all", return_value=replies):
            code, found, _ = self.run_main("ping")
        self.assertEqual((code, found[1]["id"], found[1]["status"]), (1, "llm:hosted", "no key"))
        with patch.object(
            models.llm.LlmRegistry, "check_all", return_value=[{**r, "status": "ready"} for r in replies]
        ):
            self.assertEqual(self.run_main("ping")[0], 0)

    def test_key_is_taken_only_from_the_prompt(self):
        with patch.object(models.sys, "stdin") as stdin, patch.object(models.getpass, "getpass") as prompt:
            stdin.isatty.return_value = False
            self.assertIn("hidden prompt", self.run_main("key", "groq")[2])
            stdin.isatty.return_value = True
            prompt.return_value = "gsk_prompted"
            self.assertEqual(self.run_main("key", "groq")[1][0]["saved"], "groq")
        self.assertIn("gsk_prompted", self.env.read_text())
        self.assertNotIn("gsk_unused", self.env.read_text())

    def test_price_changes_only_the_price(self):
        code, found, _ = self.run_main("price", "llm:cheap", "0.2")
        self.assertEqual((code, found[0]["cost_per_1000_usd"]), (0, 1.45))
        before, after = ENDPOINTS["endpoints"][0], json.loads(self.file.read_text())["endpoints"][0]
        self.assertEqual({**after, "label": None}, {**before, "price_per_mtok_input": 0.2, "label": None})
        self.assertIn("as `list` shows it", self.run_main("price", "llm:nothing", "1")[2])

    def test_saving_again_keeps_a_models_own_key_variable(self):
        registry = models.llm.LlmRegistry(Settings(dict(self.environ), self.env), models.JevClient(Settings({})).guard)
        body = {"provider": "custom", "name": "hosted", "model": "m-2", "base_url": "https://b.example.com/v1"}
        models.llm_setup.save(registry.settings, registry, body)
        self.assertEqual(json.loads(self.file.read_text())["endpoints"][1]["api_key_env"], "B_KEY")
        models.llm_setup.save(registry.settings, registry, {**body, "base_url": "https://c.example.com/v1"})
        self.assertNotIn("api_key_env", json.loads(self.file.read_text())["endpoints"][1])

    def test_add_and_remove(self):
        code, saved, _ = self.run_main("add", "openrouter", "x/new-model", "--price-in", "0.5")
        self.assertEqual((code, saved[0]["saved"]), (0, "llm:new-model"))
        self.assertIn("llm:new-model", [row["id"] for row in self.run_main("list")[1]])
        self.assertEqual(self.run_main("remove", "llm:new-model")[0], 0)
        self.assertNotIn("new-model", self.file.read_text())
        self.assertIn("as `list` shows it", self.run_main("remove", "new-model")[2])

    def test_add_takes_a_key_only_from_the_prompt(self):
        with patch.object(models.sys, "stdin") as stdin, patch.object(models.getpass, "getpass") as prompt:
            stdin.isatty.return_value = False
            self.assertIn("No key is saved", self.run_main("add", "anthropic", "claude-haiku-5-5")[2])
            prompt.assert_not_called()
            stdin.isatty.return_value = True
            prompt.return_value = "sk-ant-prompted"
            self.assertEqual(self.run_main("add", "anthropic", "claude-haiku-5-5")[0], 0)
        self.assertIn("ANTHROPIC_API_KEY=sk-ant-prompted", self.env.read_text().replace('"', ""))
        self.assertNotIn("sk-ant-prompted", self.file.read_text())


class SnapshotReportTests(unittest.TestCase):
    def test_budget_check_and_summary_cover_the_committed_fixtures(self):
        paths = sorted(verify_jev.FIXTURES_DIR.glob("*.json"))
        report = verify_jev.budget_report(paths)
        self.assertTrue(report["ok"], report)
        summary = verify_jev.corpus_summary(paths)
        self.assertEqual((summary["valid"], summary["invalid"]), (len(paths), 0))
        with patch.object(verify_jev, "TOKEN_BUDGET_CEILING", 10):
            self.assertEqual(verify_jev.budget_report(paths)["breaches"], len(paths))


if __name__ == "__main__":
    unittest.main()
