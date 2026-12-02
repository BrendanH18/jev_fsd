"""The Connect a model dialog's server side (jev/llm_setup.py). Temporary files and a mock server only."""

import http.client
import json
import stat
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401  (puts the project root on sys.path)

import server
from jev import llm, llm_setup
from jev.client import SpendGuard
from jev.config import Settings
from test_llm import SLACK, MockLLM

KEY = "sk-or-test-SETUP-key-9876"


class SetupTestCase(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.root / ".gitignore").write_text(".env\n")
        self.settings = Settings(
            environ={"JEV_FSD_LLM_ENDPOINTS": str(self.root / "llm.json")}, env_file=self.root / ".env"
        )
        self.registry = llm.LlmRegistry(self.settings, SpendGuard(10.0, 100))

    def save(self, **body):
        return llm_setup.save(self.settings, self.registry, body)

    def file(self):
        return json.loads((self.root / "llm.json").read_text())

    def env(self):
        return (self.root / ".env").read_text()

    def mock(self, reply=None):
        m = MockLLM(reply)
        self.addCleanup(m.close)
        return m


class SaveTests(SetupTestCase):
    def test_a_provider_key_goes_to_env_and_never_into_the_file_or_the_reply(self):
        res = self.save(
            provider="openrouter",
            model="openai/gpt-6-luna",
            api_key=KEY,
            price_per_mtok_input=0.1,
            price_per_mtok_output=0.5,
        )
        self.assertEqual(res["id"], "llm:gpt-6-luna")
        self.assertIn("OPENROUTER_API_KEY=%s" % KEY, self.env())
        self.assertEqual(stat.S_IMODE((self.root / ".env").stat().st_mode), 0o600)
        entry = self.file()["endpoints"][0]
        self.assertEqual(entry["api_key_env"], "OPENROUTER_API_KEY")
        self.assertEqual(entry["base_url"], "https://openrouter.ai/api/v1")
        self.assertEqual(entry["response_format"], "json_object")
        self.assertNotIn(KEY, (self.root / "llm.json").read_text())
        self.assertNotIn(KEY, json.dumps(res))
        endpoint = self.registry.get("gpt-6-luna")
        self.assertEqual(endpoint.api_key, KEY)  # reloaded without a restart
        self.assertEqual((endpoint.config.price_in, endpoint.config.price_out), (0.1, 0.5))
        provider = next(p for p in res["llm"]["providers"] if p["id"] == "openrouter")
        self.assertTrue(provider["key_set"])
        self.assertNotIn(KEY, json.dumps(llm_setup.providers_public(self.settings)))

    def test_a_saved_provider_key_is_reused_and_a_missing_one_is_asked_for(self):
        with self.assertRaises(llm_setup.SetupError) as ctx:
            self.save(provider="openai", model="gpt-4o-mini")
        self.assertIn("Paste your OpenAI API key", str(ctx.exception))
        self.assertFalse((self.root / "llm.json").exists())
        self.save(provider="openai", model="gpt-4o-mini", api_key=KEY)
        self.save(provider="openai", model="gpt-4.1-mini")  # second model, same key
        self.assertEqual([e["name"] for e in self.file()["endpoints"]], ["gpt-4o-mini", "gpt-4-1-mini"])
        self.assertEqual(self.env().count("OPENAI_API_KEY="), 1)

    def test_nothing_is_written_when_env_could_be_committed(self):
        (self.root / ".gitignore").write_text("")
        with self.assertRaises(llm_setup.SetupError) as ctx:
            self.save(provider="openrouter", model="openai/gpt-6-luna", api_key=KEY)
        self.assertIn("not listed in .gitignore", str(ctx.exception))
        self.assertFalse((self.root / ".env").exists())
        self.assertFalse((self.root / "llm.json").exists())

    def test_saving_again_updates_in_place_and_keeps_other_entries_and_options(self):
        (self.root / "llm.json").write_text(
            json.dumps(
                {
                    "_comment": "mine",
                    "endpoints": [
                        {"name": "ollama", "base_url": "http://localhost:11434/v1", "model": "llama3.2"},
                        {
                            "name": "luna",
                            "base_url": "https://openrouter.ai/api/v1",
                            "model": "openai/gpt-6-luna",
                            "api_key_env": "OPENROUTER_API_KEY",
                            "extra_body": {"reasoning": {"effort": "low"}},
                            "price_per_mtok_input": 0.1,
                            "price_per_mtok_output": 0.5,
                        },
                    ],
                }
            )
        )
        self.save(provider="openrouter", name="luna", model="openai/gpt-6-luna-20260922", api_key=KEY)
        data = self.file()
        self.assertEqual(data["_comment"], "mine")
        self.assertEqual([e["name"] for e in data["endpoints"]], ["ollama", "luna"])
        luna = data["endpoints"][1]
        self.assertEqual(luna["model"], "openai/gpt-6-luna-20260922")
        self.assertEqual(luna["extra_body"], {"reasoning": {"effort": "low"}})  # hand-edited option kept
        self.assertNotIn("price_per_mtok_input", luna)  # prices belong to the old model unless sent again

    def test_the_claude_platform_preset_saves_an_anthropic_entry_and_keeps_later_edits(self):
        res = self.save(
            provider="anthropic",
            model="claude-haiku-5-5",
            api_key=KEY,
            price_per_mtok_input=0.1,
            price_per_mtok_output=0.5,
        )
        self.assertEqual(res["id"], "llm:claude-haiku-5-5")
        self.assertIn("ANTHROPIC_API_KEY=%s" % KEY, self.env())
        entry = self.file()["endpoints"][0]
        self.assertEqual(
            {k: entry[k] for k in ("api", "base_url", "api_key_env", "timeout_s", "max_tokens", "extra_body")},
            {
                "api": "anthropic",
                "base_url": "https://api.anthropic.com/v1",
                "api_key_env": "ANTHROPIC_API_KEY",
                "timeout_s": 20,
                "max_tokens": 2048,
                "extra_body": {"output_config": {"effort": "low"}},
            },
        )
        self.assertNotIn("temperature", entry)
        self.assertEqual(entry["label"], "claude-haiku-5-5 (Claude Platform)")
        self.assertEqual(self.registry.get("claude-haiku-5-5").config.call_path, "/messages")
        # A hand-edited effort and max_tokens survive saving the same model again.
        data = self.file()
        data["endpoints"][0].update(max_tokens=4096, extra_body={"output_config": {"effort": "medium"}})
        (self.root / "llm.json").write_text(json.dumps(data))
        self.save(provider="anthropic", model="claude-haiku-5-5")
        entry = self.file()["endpoints"][0]
        self.assertEqual((entry["max_tokens"], entry["extra_body"]["output_config"]["effort"]), (4096, "medium"))

    def test_the_claude_effort_default_goes_only_to_models_that_take_it(self):
        self.save(provider="anthropic", model="claude-haiku-4-5", api_key=KEY)  # rejects output_config.effort
        self.save(provider="anthropic", model="claude-opus-5-5")
        entries = {e["model"]: e for e in self.file()["endpoints"]}
        self.assertNotIn("extra_body", entries["claude-haiku-4-5"])
        self.assertEqual(entries["claude-opus-5-5"]["extra_body"], {"output_config": {"effort": "low"}})
        self.assertEqual(entries["claude-haiku-4-5"]["max_tokens"], 2048)  # other defaults still apply
        # A name moved to a model that rejects effort drops the preset's effort, but not a hand edit.
        self.save(provider="anthropic", name="main", model="claude-opus-5-5")
        self.save(provider="anthropic", name="main", model="claude-haiku-4-5")
        main = next(e for e in self.file()["endpoints"] if e["name"] == "main")
        self.assertNotIn("extra_body", main)
        data = self.file()
        next(e for e in data["endpoints"] if e["name"] == "main")["extra_body"] = {"metadata": {"user_id": "lab"}}
        (self.root / "llm.json").write_text(json.dumps(data))
        self.save(provider="anthropic", name="main", model="claude-haiku-4-5")
        main = next(e for e in self.file()["endpoints"] if e["name"] == "main")
        self.assertEqual(main["extra_body"], {"metadata": {"user_id": "lab"}})

    def test_the_labs_openai_compatible_presets_save_their_url_key_and_defaults(self):
        cases = [
            (
                "gemini",
                "gemini-3.8-flash",
                "https://generativelanguage.googleapis.com/v1beta/openai",
                "GEMINI_API_KEY",
                {"max_tokens": 2048, "extra_body": {"reasoning_effort": "low"}},
            ),
            ("xai", "grok-4.7", "https://api.x.ai/v1", "XAI_API_KEY", {"extra_body": {"reasoning_effort": "low"}}),
            ("mistral", "mistral-small-latest", "https://api.mistral.ai/v1", "MISTRAL_API_KEY", {}),
            (
                "subq",
                "subq-savant-1.4",
                "https://api.subq.ai/v1",
                "SUBQ_API_KEY",
                {"max_tokens": 16384, "temperature": None, "extra_body": {"reasoning_effort": "low"}},
            ),
        ]
        for provider, model, base_url, key_env, defaults in cases:
            with self.subTest(provider=provider):
                self.save(provider=provider, model=model, api_key=KEY)
                entry = next(e for e in self.file()["endpoints"] if e["model"] == model)
                self.assertEqual((entry["base_url"], entry["api_key_env"], entry["timeout_s"]), (base_url, key_env, 20))
                self.assertNotIn("api", entry)  # Chat Completions, as for OpenAI
                for field, value in defaults.items():
                    self.assertEqual(entry[field], value)
                self.assertIn("%s=%s" % (key_env, KEY), self.env())
                endpoint = self.registry.get(entry["name"])
                self.assertEqual(endpoint.config.call_path, "/chat/completions")
        self.assertNotIn(
            "extra_body", next(e for e in self.file()["endpoints"] if e["model"] == "mistral-small-latest")
        )

    def test_a_subq_request_keeps_to_subqs_documented_limits(self):
        # docs.subq.ai: temperature other than 1 is refused, send max_tokens (above 16,000: it counts the
        # reasoning), reasoning cannot be turned off, and structured output is json_schema with every
        # property required and no others allowed.
        saved = self.save(provider="subq", model="subq-savant-1.4", api_key=KEY)
        config = self.registry.get(saved["saved"]).config
        expect = {"motion": ["drive", "stop"], "candidate": ["keep", "slow"]}
        payload = llm.openai_payload(config, [{"role": "system", "content": "s"}], expect, config.response_format)
        self.assertNotIn("temperature", payload)
        self.assertNotIn("max_completion_tokens", payload)
        self.assertGreater(payload["max_tokens"], 16000)
        self.assertEqual(payload["reasoning_effort"], "low")
        self.assertEqual(payload["messages"][0]["role"], "system")
        self.assertEqual(payload["response_format"]["type"], "json_schema")
        schema = payload["response_format"]["json_schema"]["schema"]
        self.assertEqual(schema["type"], "object")
        self.assertEqual(sorted(schema["required"]), sorted(schema["properties"]))
        self.assertIs(schema["additionalProperties"], False)

    def test_moving_a_name_to_another_provider_drops_the_old_providers_settings(self):
        self.save(provider="ollama", name="main", model="llama3.2")
        self.save(provider="openrouter", name="main", model="openai/gpt-6-luna", api_key=KEY)
        entry = self.file()["endpoints"][0]
        self.assertNotIn("rpm", entry)  # Ollama's rpm 0 would have switched off the rate limit
        self.assertNotIn("timeout_s", entry)
        self.assertEqual(self.registry.get("main").config.rpm, None)

    def test_bad_input_is_refused_before_anything_is_written(self):
        cases = [
            ({"provider": "nope", "model": "x"}, "Choose a provider"),
            ({"provider": "openrouter", "model": "", "api_key": KEY}, "Choose a model"),
            ({"provider": "openrouter", "model": "x", "name": "Bad Name!", "api_key": KEY}, "name must be"),
            ({"provider": "custom", "model": "x", "base_url": "ftp://example.com"}, "http(s) URL"),
            ({"provider": "custom", "model": "x", "base_url": "http://example.com/v1", "api_key": KEY}, "https://"),
            ({"provider": "openrouter", "model": "x", "api_key": "has space"}, "does not look like an API key"),
            ({"provider": "openrouter", "model": "x", "api_key": KEY, "price_per_mtok_input": "cheap"}, "number"),
        ]
        for body, text in cases:
            with self.subTest(body=body):
                with self.assertRaises(llm_setup.SetupError) as ctx:
                    self.save(**body)
                self.assertIn(text, str(ctx.exception))
                self.assertFalse((self.root / "llm.json").exists())
                self.assertFalse((self.root / ".env").exists())

    def test_a_custom_key_is_private_to_its_endpoint_and_never_follows_a_new_url(self):
        self.save(provider="custom", name="lab", model="m", base_url="https://one.example.com/v1", api_key=KEY)
        var = llm_setup.custom_key_env("lab")
        self.assertRegex(var, r"^JEV_FSD_LLM_KEY_LAB_[0-9A-F]{8}$")
        self.assertIn("%s=%s" % (var, KEY), self.env())
        self.assertEqual(self.file()["endpoints"][0]["api_key_env"], var)
        self.save(provider="custom", name="lab", model="m2", base_url="https://one.example.com/v1")  # same URL keeps it
        self.assertEqual(self.registry.get("lab").api_key, KEY)
        with self.assertRaises(llm_setup.SetupError) as ctx:
            self.save(provider="custom", name="lab", model="m2", base_url="https://two.example.com/v1")
        self.assertIn("Paste the key again", str(ctx.exception))
        self.assertEqual(self.registry.get("lab").config.base_url, "https://one.example.com/v1")
        llm_setup.remove(self.settings, self.registry, {"name": "lab"})
        self.assertEqual(self.file()["endpoints"], [])
        self.assertFalse((self.root / ".env").exists())  # its only line was the private key
        self.assertNotIn("lab", self.registry.endpoints)

    def test_names_differing_only_in_dash_or_underscore_keep_separate_keys(self):
        self.save(
            provider="custom", name="lab-1", model="m", base_url="https://lab.example.com/v1", api_key="key-for-lab"
        )
        self.save(
            provider="custom", name="lab_1", model="m", base_url="https://other.example.com/v1", api_key="key-for-other"
        )
        self.assertEqual(self.registry.get("lab-1").api_key, "key-for-lab")
        self.assertEqual(self.registry.get("lab_1").api_key, "key-for-other")
        self.assertNotEqual(*(e["api_key_env"] for e in self.file()["endpoints"]))

    def test_a_derived_name_never_replaces_a_different_model(self):
        self.save(provider="openrouter", model="openai/gpt-4o-mini", api_key=KEY)
        self.save(provider="openrouter", model="community/gpt-4o.mini")  # slugs to the same name
        self.save(provider="ollama", model="gpt-4o-mini")  # same id, another server
        self.save(provider="openrouter", model="openai/gpt-4o-mini", price_per_mtok_input=1)  # same model: an update
        entries = self.file()["endpoints"]
        self.assertEqual(
            [(e["name"], e["model"]) for e in entries],
            [
                ("gpt-4o-mini", "openai/gpt-4o-mini"),
                ("gpt-4o-mini-2", "community/gpt-4o.mini"),
                ("gpt-4o-mini-3", "gpt-4o-mini"),
            ],
        )
        self.assertEqual(entries[0]["price_per_mtok_input"], 1)

    def test_removing_keeps_a_provider_key_and_refuses_unknown_names(self):
        self.save(provider="groq", model="llama-3.3-70b-versatile", api_key=KEY)
        res = llm_setup.remove(self.settings, self.registry, {"name": "llama-3-3-70b-versatile"})
        self.assertEqual(res["llm"]["endpoints"], [])
        self.assertIn("GROQ_API_KEY=", self.env())
        with self.assertRaises(llm_setup.SetupError):
            llm_setup.remove(self.settings, self.registry, {"name": "missing"})

    def test_local_servers_need_no_key_and_skip_the_rate_limit(self):
        self.save(provider="ollama", model="llama3.2")
        entry = self.file()["endpoints"][0]
        self.assertEqual((entry["base_url"], entry["rpm"], entry["timeout_s"]), ("http://localhost:11434/v1", 0, 20))
        self.assertNotIn("api_key_env", entry)
        self.assertFalse((self.root / ".env").exists())

    def test_a_shell_variable_that_overrides_env_is_reported(self):
        self.settings.environ["OPENROUTER_API_KEY"] = "sk-or-from-shell"
        res = self.save(provider="openrouter", model="openai/gpt-6-luna", api_key=KEY)
        self.assertIn("also set in the shell", res["notes"][0])
        self.assertNotIn(KEY, json.dumps(res))

    def test_the_env_endpoint_name_is_not_taken_over(self):
        self.settings.environ.update({"JEV_FSD_LLM_BASE_URL": "http://localhost:1234/v1", "JEV_FSD_LLM_MODEL": "m"})
        with self.assertRaises(llm_setup.SetupError) as ctx:
            self.save(provider="ollama", name="default", model="llama3.2")
        self.assertIn("JEV_FSD_LLM_*", str(ctx.exception))

    def test_an_unreadable_endpoints_file_is_not_overwritten(self):
        (self.root / "llm.json").write_text("{not json")
        with self.assertRaises(llm_setup.SetupError) as ctx:
            self.save(provider="ollama", model="llama3.2")
        self.assertIn("fix or delete it", str(ctx.exception))
        self.assertEqual((self.root / "llm.json").read_text(), "{not json")


class ReloadTests(SetupTestCase):
    def test_reload_keeps_the_stats_of_unchanged_endpoints(self):
        self.save(provider="ollama", model="llama3.2")
        before = self.registry.get("llama3-2")
        before.calls = 7
        self.save(provider="lmstudio", model="qwen2.5-7b-instruct")
        self.assertIs(self.registry.get("llama3-2"), before)
        self.assertEqual(self.registry.get("llama3-2").public()["calls"], 7)
        self.save(provider="ollama", name="llama3-2", model="llama3.3")
        self.assertIsNot(self.registry.get("llama3-2"), before)

    def test_a_request_in_flight_keeps_its_own_key_when_the_endpoint_moves(self):
        self.save(provider="custom", name="lab", model="m", base_url="https://one.example.com/v1", api_key="key-one")
        in_flight = self.registry.get("lab")  # e.g. waiting on a reply before its plain retry
        self.save(provider="custom", name="lab", model="m", base_url="https://two.example.com/v1", api_key="key-two")
        self.assertEqual(in_flight.api_key, "key-one")
        self.assertEqual(in_flight.config.base_url, "https://one.example.com/v1")
        self.assertEqual(self.registry.get("lab").api_key, "key-two")
        self.save(provider="custom", name="lab", model="m", base_url="https://two.example.com/v1", api_key="key-three")
        self.assertEqual(self.registry.get("lab").api_key, "key-three")  # a new key on the same URL is a new endpoint


class ModelListTests(SetupTestCase):
    def test_models_are_listed_sorted_with_openrouter_prices_and_the_typed_key(self):
        listing = {
            "data": [
                {"id": "z/model", "name": "Zed"},
                {
                    "id": "openai/gpt-6-luna",
                    "name": "GPT-6 Luna",
                    "pricing": {"prompt": "0.0000001", "completion": "0.0000005"},
                },
                {"id": "free/model", "pricing": {"prompt": "0", "completion": "0"}},
                {"id": 7},
                "junk",
                {"id": "bad/pricing", "pricing": {"prompt": "x"}},
            ]
        }
        mock = self.mock(lambda h, body: (200, listing, {}))
        res = llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url})
        self.assertEqual(
            [m["id"] for m in res["models"]], ["bad/pricing", "free/model", "openai/gpt-6-luna", "z/model"]
        )
        luna = res["models"][2]
        self.assertAlmostEqual(luna["price_per_mtok_input"], 0.1)
        self.assertAlmostEqual(luna["price_per_mtok_output"], 0.5)
        self.assertEqual(res["models"][1]["price_per_mtok_input"], 0)
        self.assertNotIn("price_per_mtok_input", res["models"][0])
        self.assertEqual(mock.requests[0]["path"], "/v1/models")
        self.assertNotIn("Authorization", mock.requests[0]["headers"])
        llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url, "api_key": KEY})
        self.assertEqual(mock.requests[1]["headers"]["Authorization"], "Bearer " + KEY)

    def test_claude_models_are_listed_with_x_api_key_and_list_prices(self):
        listing = {
            "data": [
                {"id": "claude-opus-5-5", "display_name": "Claude Opus 5.5", "max_input_tokens": 1000000},
                {"id": "claude-haiku-5-5", "display_name": "Claude Haiku 5.5", "max_input_tokens": 1000000},
                {"id": "claude-next-9", "display_name": "Claude Next 9"},
            ],
            "has_more": False,
        }
        mock = self.mock(lambda h, body: (200, listing, {}))
        with patch.dict(llm_setup.LLM.by_id["anthropic"], {"base_url": mock.url}):
            with self.assertRaises(llm_setup.SetupError) as ctx:
                llm_setup.list_models(self.settings, {"provider": "anthropic"})
            self.assertIn("Paste your Claude Platform API key", str(ctx.exception))
            self.assertEqual(mock.requests, [])
            res = llm_setup.list_models(self.settings, {"provider": "anthropic", "api_key": KEY})
        self.assertEqual([m["id"] for m in res["models"]], ["claude-haiku-5-5", "claude-next-9", "claude-opus-5-5"])
        haiku, unknown, opus = res["models"]
        self.assertEqual((haiku["name"], haiku["context_length"]), ("Claude Haiku 5.5", 1000000))
        self.assertEqual((haiku["price_per_mtok_input"], haiku["price_per_mtok_output"]), (0.1, 0.5))
        self.assertEqual((opus["price_per_mtok_input"], opus["price_per_mtok_output"]), (4.0, 20.0))
        self.assertNotIn("price_per_mtok_input", unknown)  # left for the person to fill in
        sent = mock.requests[0]
        headers = {k.lower(): v for k, v in sent["headers"].items()}
        self.assertEqual(sent["path"], "/v1/models?limit=1000")
        self.assertEqual(headers["x-api-key"], KEY)
        self.assertIn("anthropic-version", headers)
        self.assertNotIn("authorization", headers)

    def test_a_400_for_a_wrong_key_quotes_the_providers_own_message(self):
        # (Google and xAI answer a wrong key with 400, not 401; these are their bodies, seen 18 November 2026)
        cases = [
            ({"error": {"code": 400, "message": "Please pass a valid API key"}}, "Please pass a valid API key"),
            (
                {"code": "invalid-argument", "error": "Incorrect API key provided: %s" % KEY},
                "Incorrect API key provided",
            ),
            ({"detail": "Invalid API Key"}, "Invalid API Key"),
            (b"not json", "Bad Request"),  # no message: the reason phrase, as before
            ({"error": "x" * 190 + " " + KEY}, "x" * 10),  # a key across the 200-character cut
        ]
        for body, text in cases:
            with self.subTest(text=text):
                mock = self.mock(lambda h, b, body=body: (400, body, {}))
                with self.assertRaises(llm_setup.SetupError) as ctx:
                    llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url, "api_key": KEY})
                self.assertIn("answered HTTP 400: " + text, str(ctx.exception))
                self.assertNotIn(KEY[:8], str(ctx.exception))  # not even the part before a cut

    def test_a_rejected_key_and_an_unreachable_server_explain_themselves_without_the_key(self):
        mock = self.mock(lambda h, body: (401, {"error": {"message": "bad key %s" % KEY}}, {}))
        with self.assertRaises(llm_setup.SetupError) as ctx:
            llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url, "api_key": KEY})
        self.assertIn("rejected the key", str(ctx.exception))
        self.assertNotIn(KEY, str(ctx.exception))
        closed = self.mock()
        url = closed.url
        closed.close()
        with self.assertRaises(llm_setup.SetupError) as ctx:
            llm_setup.list_models(self.settings, {"provider": "custom", "base_url": url})
        self.assertIn("Could not reach", str(ctx.exception))
        self.assertIn("Is it running?", str(ctx.exception))

    def test_a_trickled_model_list_cannot_outlast_the_deadline(self):
        def trickle(h, body):
            data = json.dumps({"data": [{"id": "m%d" % i} for i in range(200)]}).encode()
            try:
                h.send_response(200)
                h.send_header("Content-Length", str(len(data)))
                h.end_headers()
                for i in range(0, len(data), 16):  # each read arrives well inside the socket timeout
                    h.wfile.write(data[i : i + 16])
                    h.wfile.flush()
                    time.sleep(0.1)
            except OSError:
                pass  # the client gave up

        mock = self.mock(trickle)
        self.enterContext(patch.object(llm_setup, "MODELS_TIMEOUT_S", 1.0))
        started = time.monotonic()
        with self.assertRaises(llm_setup.SetupError) as ctx:
            llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url})
        self.assertLess(time.monotonic() - started, 1 + SLACK)  # without the watchdog: about 20 s
        self.assertIn("did not send its model list within 1 s", str(ctx.exception))

    def test_a_list_read_in_time_is_not_late_because_closing_was_slow(self):
        mock = self.mock(lambda h, body: (200, {"data": [{"id": "m"}]}, {}))
        self.enterContext(patch.object(llm_setup, "MODELS_TIMEOUT_S", 0.3))
        close = http.client.HTTPResponse.close

        def slow_close(resp):
            time.sleep(0.5)
            close(resp)

        self.enterContext(patch.object(http.client.HTTPResponse, "close", slow_close))
        res = llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url})
        self.assertEqual([m["id"] for m in res["models"]], ["m"])

    def test_a_redirect_is_not_followed(self):
        target = self.mock()
        mock = self.mock(lambda h, body: (302, b"", {"Location": target.url + "/models"}))
        with self.assertRaises(llm_setup.SetupError):
            llm_setup.list_models(self.settings, {"provider": "custom", "base_url": mock.url, "api_key": KEY})
        self.assertEqual(target.requests, [])


class ServerTests(unittest.TestCase):
    def test_setup_routes_are_post_only_so_they_need_the_session_token(self):
        for path in ("/api/llm/models", "/api/llm/save", "/api/llm/remove"):
            self.assertIn(("POST", path), server.ROUTES)
            self.assertNotIn(("GET", path), server.ROUTES)

    def test_status_lists_the_presets(self):
        providers = llm_setup.public(server.settings, server.llm_registry)["providers"]
        self.assertEqual(
            [p["id"] for p in providers],
            [
                "openrouter",
                "anthropic",
                "openai",
                "gemini",
                "xai",
                "mistral",
                "groq",
                "subq",
                "ollama",
                "lmstudio",
                "custom",
            ],
        )
        self.assertTrue(all(p["local"] for p in providers if p["id"] in ("ollama", "lmstudio")))


if __name__ == "__main__":
    unittest.main()
