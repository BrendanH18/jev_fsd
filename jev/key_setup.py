"""API keys in one place: the "API keys" tab of the Connect a model dialog.

Every hosted provider keeps one key in `.env` under its usual variable, whichever kind of model it
serves. OpenRouter's key (OPENROUTER_API_KEY) and SubQ's (SUBQ_API_KEY) serve both decision models and
LLMs, so a key saved once here, or from either tab of the dialog, works for both. Saving or removing a
key goes through the same safeguards as the model tabs (jev/llm_setup.py): `.env` must be gitignored
and untracked, the key is never sent back to the browser, and both registries reload afterwards.

Custom ("Other") endpoints keep their private per-endpoint keys; they are not listed here.
"""

from __future__ import annotations

from typing import Dict, List, Optional

from . import envfile
from .config import Settings
from .decision_setup import DECISION
from .llm_setup import LLM, SetupError, text, write_key

PILLARS = (("decision", DECISION), ("llm", LLM))


def _providers() -> Dict[str, dict]:
    """key_env -> {label, key_env, key_url, used_by}, in the order the dialog lists them."""
    out: Dict[str, dict] = {}
    for kind, pillar in PILLARS:
        for p in pillar.providers:
            key_env = p.get("key_env")
            if not key_env:
                continue
            entry = out.setdefault(
                key_env,
                {"id": p["id"], "label": p["label"], "key_env": key_env, "key_url": p.get("key_url"), "used_by": []},
            )
            entry["used_by"].append(kind)
    return out


def public(settings: Settings) -> List[dict]:
    """The /api/status `keys` block. Says whether each key is set and where from, never its value."""
    return [
        {
            **entry,
            "key_set": bool(settings.get(entry["key_env"])),
            "from_shell": bool(settings.environ.get(entry["key_env"])),
            "in_file": bool(settings.file_values.get(entry["key_env"])),
        }
        for entry in _providers().values()
    ]


def _provider(body: dict) -> dict:
    pid = body.get("provider")
    for entry in _providers().values():
        if entry["id"] == pid:
            return entry
    raise SetupError("Choose a provider: %s." % ", ".join(e["id"] for e in _providers().values()))


def save(settings: Settings, body: dict, jev_base_url: Optional[str] = None) -> dict:
    """Write one provider key to .env. The caller reloads both registries. `jev_base_url` is the
    built-in Jev driver's URL: the TypeSafe key is refused while TYPESAFE_BASE_URL points it elsewhere,
    as on the Decision models tab, so a key typed for TypeSafe never goes to another server."""
    entry = _provider(body)
    key = text(body, "api_key", 512)
    if not key:
        raise SetupError("Paste your %s API key." % entry["label"])
    typesafe = DECISION.by_id["typesafe"]
    if entry["key_env"] == typesafe["key_env"] and jev_base_url not in (None, typesafe["base_url"]):
        raise SetupError("TYPESAFE_BASE_URL overrides the built-in driver URL. Clear it before saving a TypeSafe key.")
    return {"saved": entry["id"], "notes": write_key(settings, entry["key_env"], key)}


def remove(settings: Settings, body: dict) -> dict:
    """Remove one provider key from .env. Models that use it stay saved and come back with a new key."""
    entry = _provider(body)
    problems = envfile.preflight(settings.env_file.parent, settings.env_file.name)
    if problems:
        raise SetupError("The key was not removed: %s" % " ".join(problems))
    try:
        removed = envfile.forget_key(settings.env_file.parent, settings.env_file.name, var=entry["key_env"])
    except envfile.EnvFileError as err:
        raise SetupError("The key was not removed: %s" % err)
    except (OSError, UnicodeError) as err:
        raise SetupError("The key file could not be read or written.") from err
    if not removed and not settings.environ.get(entry["key_env"]):
        raise SetupError("No %s key is saved in .env." % entry["label"])
    notes = []
    if settings.environ.get(entry["key_env"]):
        notes.append(
            "%s is also set in the shell that started the server, and that value stays in use until you "
            "unset it and restart." % entry["key_env"]
        )
    return {"removed": entry["id"], "notes": notes}
