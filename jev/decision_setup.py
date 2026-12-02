"""In-app setup for decision-model drivers: the Decision tab of the "Connect a model" dialog.

The same flow and the same safeguards as LLM setup (jev/llm_setup.py): pick a provider, paste a key,
choose a model, save. Presets fix the URL and the protocol path on the server:

  * TypeSafe: Jev direct. The key is saved as TYPESAFE_API_KEY, the variable the built-in Jev driver
    reads, so saving it is how Jev becomes available without a restart. Choosing the model the
    built-in driver already uses (TYPESAFE_DEFAULT_MODEL, default jev-latest) saves only the key;
    any other Jev version becomes its own driver, e.g. decision:jev-preview.
  * OpenRouter: every model OpenRouter lists with the "decisions" output modality, through its
    Decisions API. The key is OPENROUTER_API_KEY, the same one the LLM preset uses.
  * SubQ: Subquadratic's Snap models at /v1/systemone, which takes TypeSafe's request and answer
    format. The key is SUBQ_API_KEY, the same one SubQ's LLM preset uses. Its model list also holds
    SubQ's chat models, so only Snap is offered.
  * Liquid AI, Baseten, DeepInfra, Fireworks and Morph: decision models from each provider's own
    System One endpoint, each with its own key. Their lists are filtered to decision models and
    carry list prices where the provider does not; Fireworks has no usable list, so its model is
    offered as documented.
  * llama.cpp: a local server (0.6.0 or later) serving /v1/systemone. No key.
  * Other: any server that speaks System One at {base_url}/v1/systemone.

The built-in `jev` driver is never routed through OpenRouter, even when only an OpenRouter key is
saved: replays, fixtures and saved runs that say `jev` mean TypeSafe's API, its price and its latency.
OpenRouter's Jev is one click away as its own driver instead (decision:jev-latest, say).
"""

from __future__ import annotations

import re
from typing import List

from .client import PRICE_PER_INPUT_TOKEN_USD, JevClient
from .config import DEFAULT_BASE_URL, KEY_ENV, Settings
from .decision import DecisionConfig, DecisionRegistry
from .llm_setup import (
    MODELS_TIMEOUT_S,
    Pillar,
    SetupAuthError,
    SetupError,
    _lock,
    base_url_for,
    catalog_key,
    fetch_json,
    parse_models,
    probe_url,
    remove_endpoint,
    save_endpoint,
    text,
    write_key,
)
from .endpoints import public_url

OPENROUTER_CATALOG = "https://openrouter.ai/api/v1/models?output_modalities=decisions"
JEV_PRICE_PER_MTOK = round(PRICE_PER_INPUT_TOKEN_USD * 1_000_000, 6)
# From https://docs.typesafe.ai/models (2026-10-15). Shown when TypeSafe's own list cannot be loaded.
TYPESAFE_MODELS = (
    {"id": "jev-latest", "name": "Jev latest (stable alias)"},
    {"id": "jev-preview", "name": "Jev preview (preview alias)"},
    {"id": "jev-1.14.0", "name": "Jev 1.14"},
    {"id": "jev-1.13.0", "name": "Jev 1.13"},
)

PROVIDERS = (
    {
        "id": "typesafe",
        "label": "TypeSafe",
        "base_url": DEFAULT_BASE_URL,
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": KEY_ENV,
        "key_url": "https://console.typesafe.ai",
        "timeout_s": 3,
        "hint": "Jev, direct from TypeSafe. Saving the key turns on the built-in Jev driver; another Jev version becomes a driver of its own.",
    },
    {
        "id": "openrouter",
        "label": "OpenRouter",
        "base_url": "https://openrouter.ai",
        "path": "/api/alpha/decisions",
        "check_path": "/api/v1/key",
        "key_env": "OPENROUTER_API_KEY",
        "key_url": "https://openrouter.ai/keys",
        "timeout_s": 5,
        "hint": "Jev, Perplexity Decider, Liquid d1, Microsoft Decision 1 and other decision models with one key. Prices fill in automatically.",
    },
    {
        "id": "subq",
        "label": "SubQ",
        "base_url": "https://api.subq.ai",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "SUBQ_API_KEY",
        "key_url": "https://console.subq.ai/api-keys",
        "timeout_s": 5,
        # SubQ's list prices as of December 2026 (https://docs.subq.ai/using-the-api/models/): input
        # only, output is free. Use the dated id: SubQ's -latest alias shares a smaller rate-limit pool.
        "prices": {"subq-snap-1.2": (0.04, 0.0)},
        "hide_models": re.compile(r"^(?!subq-snap-)"),  # (the same list holds SubQ's chat models)
        "hint": "SubQ Snap from Subquadratic's own API, with the same key as SubQ's LLMs. Input is "
        "$0.04 per million tokens; output is free.",
    },
    # Liquid AI, Baseten, DeepInfra, Fireworks and Morph: list prices as of December 2026, USD per
    # million input tokens; output is free. Each provider's docs say its endpoint takes TypeSafe's
    # request and answer format with a Bearer key.
    {
        "id": "liquid",
        "label": "Liquid AI",
        "base_url": "https://api.liquid.ai/decisions",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "LIQUID_API_KEY",
        "key_url": "https://console.liquid.ai/dashboard/api-keys",
        "timeout_s": 5,
        "prices": {"d1.2": (0.02, 0.0), "d1.2-ultra": (0.042, 0.0)},  # https://docs.liquid.ai/lfm/models/d1
        "hide_models": re.compile(r"^(?:d1|d1\.1|d1-ultra)$"),  # (deprecated, and unpriced in Liquid's docs)
        "hint": "Liquid's d1 decision models from its own API. d1.2 is $0.02 and d1.2-ultra $0.042 per million "
        "input tokens; output is free.",
    },
    {
        "id": "baseten",
        "label": "Baseten",
        "base_url": "https://inference.baseten.co",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "BASETEN_API_KEY",
        "key_url": "https://app.baseten.co/settings/api_keys",
        "timeout_s": 5,
        "prices": {  # https://www.baseten.co/pricing
            "decision-models/baseten-joey-2b-latest": (0.01, 0.0),
            "decision-models/baseten-elephant-9b-latest": (0.035, 0.0),
            "decision-models/baseten-groundhog-latest": (0.035, 0.0),
            "decision-models/baseten-mammoth-27b-latest": (0.1, 0.0),
            "decision-models/baseten-bison-latest": (0.1, 0.0),
        },
        "hide_models": re.compile(r"^(?!decision-models/)"),  # (the list also holds Baseten's chat models)
        "hint": "Baseten's decision models, from $0.01 to $0.10 per million input tokens; output is free.",
    },
    {
        "id": "deepinfra",
        "label": "DeepInfra",
        "base_url": "https://api.deepinfra.com/typesafe",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "DEEPINFRA_API_KEY",
        "key_url": "https://deepinfra.com/dash/keys",
        "timeout_s": 5,
        "prices": {  # https://deepinfra.com/models
            "Cloudflare/clef": (0.24, 0.0),
            "Cloudflare/clef-flash": (0.038, 0.0),
            "nace-ai/drex-v1.5": (0.04, 0.0),
            "nace-ai/drex-v2.0": (0.06, 0.0),
            "nace-ai/drex-max": (0.12, 0.0),
            "nace-ai/drex-max-finance": (0.12, 0.0),
        },
        "hint": "Cloudflare's Clef and Nace's Drex decision models through DeepInfra, from $0.038 per million "
        "input tokens; output is free.",
    },
    {
        "id": "fireworks",
        "label": "Fireworks",
        "base_url": "https://api.fireworks.ai/inference",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "FIREWORKS_API_KEY",
        "key_url": "https://app.fireworks.ai/settings/users/api-keys",
        "timeout_s": 5,
        # Fireworks documents no model list at this base (its catalog lists hundreds of models
        # elsewhere), so the dialog offers the documented decision model.
        "models": ({"id": "accounts/fireworks/models/rune", "name": "Rune 26B-A4B", "prices": (0.042, 0.0)},),
        "hint": "Fireworks' Rune decision model at $0.042 per million input tokens; output is free.",
    },
    {
        "id": "morph",
        "label": "Morph",
        "base_url": "https://api.morphllm.com",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "key_env": "MORPH_API_KEY",
        "key_url": "https://www.morphllm.com/dashboard/api-keys",
        "timeout_s": 5,
        "prices": {"reflex": (0.042, 0.0)},  # https://docs.morphllm.com/models/reflex
        "hide_models": re.compile(r"^(?!reflex$)"),  # (the list also holds Morph's chat and apply models)
        "hint": "Morph's Reflex decision model at $0.042 per million input tokens; output is free.",
    },
    {
        "id": "llamacpp",
        "label": "llama.cpp",
        "base_url": "http://localhost:8080",
        "path": "/v1/systemone",
        "check_path": "/v1/models",
        "timeout_s": 20,
        "rpm": 0,
        "hint": "Free, on this computer: llama-server 0.6.0 or later with an open decision model such as Kev 4B (GGUF).",
    },
    {
        "id": "custom",
        "label": "Other",
        "base_url": None,
        "hint": "Any server that answers POST {URL}/v1/systemone with TypeSafe's request and answer format.",
    },
)

DECISION = Pillar(
    prefix="decision:",
    providers=PROVIDERS,
    path=lambda s: s.decision_endpoints_path,
    validate=DecisionConfig,
    key_prefix="JEV_FSD_DECISION_KEY_",
    preset_fields=("path", "check_path", "timeout_s", "rpm"),
)


def jev_public(client: JevClient) -> dict:
    """The built-in Jev driver as the setup dialog sees it. Never the key."""
    return {
        "id": "jev",
        "configured": client.configured,
        "key_source": client.key_source,
        "model": client.model,
        "endpoint": public_url(client.base_url),
        "price_per_mtok_input": JEV_PRICE_PER_MTOK,
    }


def public(settings: Settings, registry: DecisionRegistry, client: JevClient) -> dict:
    """The /api/status `decision` block: configured endpoints, problems, presets and the built-in Jev."""
    return {**registry.public(), "providers": DECISION.providers_public(settings), "jev": jev_public(client)}


def _typesafe_models(data, secret=None, **options) -> List[dict]:
    """TypeSafe lists {"models": [{"name", "description", "release_date"}]}: the name is the model id.
    Other lists ({"data": [{"id"}]}) pass through. `options` go to parse_models (price_list, hide)."""
    models = data.get("models") if isinstance(data, dict) else None
    if not isinstance(models, list):
        return parse_models(data, secret=secret, **options)
    return parse_models(
        [
            m if m.get("id") else {**m, "id": m.get("name"), "name": m.get("display_name") or m.get("description")}
            for m in models
            if isinstance(m, dict)
        ],
        secret=secret,
        **options,
    )


def list_models(settings: Settings, body: dict) -> dict:
    """The model picker's list. OpenRouter's decision catalog is public, so it is loaded without a key.
    TypeSafe's needs one; without it (or if it cannot be loaded) the documented Jev models are shown."""
    p = DECISION.provider(body.get("provider"))
    if p.get("models"):  # a provider without a usable list: its documented models, with no request or key
        models = [
            {"id": m["id"], "name": m["name"], "price_per_mtok_input": m["prices"][0], "price_per_mtok_output": 0}
            for m in p["models"]
        ]
        return {"provider": p["id"], "endpoint": public_url(p["base_url"]) + p["path"], "models": models}
    key = catalog_key(settings, p, body)
    if p["id"] == "openrouter":
        models = parse_models(fetch_json(OPENROUTER_CATALOG, None, p["label"], MODELS_TIMEOUT_S), modality="decisions")
        return {"provider": p["id"], "endpoint": public_url(p["base_url"]) + p["path"], "models": models}
    if p["id"] == "typesafe":
        documented = [
            dict(m, price_per_mtok_input=JEV_PRICE_PER_MTOK, price_per_mtok_output=0) for m in TYPESAFE_MODELS
        ]
        note = None
        if key:
            try:  # a wrong key is worth saying now; an unreachable list is not worth blocking on
                listed = _typesafe_models(
                    fetch_json(p["base_url"] + "/v1/models", key, p["label"], MODELS_TIMEOUT_S), secret=key
                )
            except SetupAuthError:
                raise
            except SetupError as err:
                listed, note = (
                    [],
                    "TypeSafe's model list could not be loaded (%s); showing the documented models." % err,
                )
            known = {m["id"] for m in documented}
            documented += [
                dict(m, price_per_mtok_input=JEV_PRICE_PER_MTOK, price_per_mtok_output=0)
                for m in listed
                if m["id"] not in known
            ]
            if not listed and note is None:
                note = "TypeSafe returned an empty model list; showing the documented models."
        return {
            "provider": p["id"],
            "endpoint": public_url(p["base_url"]) + p["path"],
            "models": documented,
            "note": note,
        }
    base_url = probe_url(base_url_for(p, body), keyed=bool(key))
    path = p.get("path", "/v1/systemone")
    # TypeSafe's list shape or OpenAI's: providers that copied System One answer with either.
    models = _typesafe_models(
        fetch_json(base_url + "/v1/models", key, p["label"], MODELS_TIMEOUT_S),
        secret=key,
        price_list=p.get("prices"),
        hide=p.get("hide_models"),
    )
    return {"provider": p["id"], "endpoint": public_url(base_url) + path, "models": models}


def save(settings: Settings, registry: DecisionRegistry, client: JevClient, body: dict) -> dict:
    """Save a decision model. TypeSafe with the built-in Jev's own model saves only the key."""
    p = DECISION.provider(body.get("provider"))
    if p["id"] == "typesafe" and client.base_url != p["base_url"] and text(body, "api_key", 512):
        raise SetupError("TYPESAFE_BASE_URL overrides the built-in driver URL. Clear it before saving a TypeSafe key.")
    if p["id"] == "typesafe" and text(body, "model", 200) == client.model and not text(body, "name", 40):
        key = text(body, "api_key", 512)
        if not key and not settings.get(KEY_ENV):
            raise SetupError("Paste your TypeSafe API key.")
        with _lock:
            notes: List[str] = write_key(settings, KEY_ENV, key) if key else []
            registry.reload()  # re-reads .env, which the built-in Jev driver shares
        result = {"saved": "jev", "id": "jev", "notes": notes}
    else:
        result = save_endpoint(DECISION, settings, registry, body)
    return {**result, "decision": public(settings, registry, client)}


def remove(settings: Settings, registry: DecisionRegistry, client: JevClient, body: dict) -> dict:
    return {**remove_endpoint(DECISION, settings, registry, body), "decision": public(settings, registry, client)}
