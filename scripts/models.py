#!/usr/bin/env python3
"""Set up and check the models that can drive, from a terminal. No command here asks a model for a
decision, so none of them costs anything. `catalog` and `ping` contact the provider; the rest are offline.

    uv run scripts/models.py list
    uv run scripts/models.py catalog openrouter mini --sort price
    uv run scripts/models.py add openrouter liquid/d1 --kind decision

A key is read from a hidden prompt or from the provider's variable in the environment, never from the
command line, where other programs and the shell history could see it."""

from __future__ import annotations

import argparse
import getpass
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev import decision, decision_setup, key_setup, llm, llm_setup  # noqa: E402
from jev.client import PRICE_PER_INPUT_TOKEN_USD, JevClient
from jev.config import KEY_ENV, Settings
from jev.endpoints import is_local_host

# Typical tokens of one decision, from the committed recordings (docs/model-results.md).
TYPICAL_TOKENS = {"decision": (3500, 0), "llm": (6500, 150)}
# Replies from a provider slower than this are late more often than not (docs/model-results.md).
SHORTEST_TIMEOUT_S = {"decision": 1.5, "llm": 5.0}


class Models:
    """The configured models of both kinds, read the way the server reads them."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.client = JevClient(settings)
        self.llm = llm.LlmRegistry(settings, self.client.guard)
        self.decision = decision.DecisionRegistry(settings, self.client.guard)

    def registries(self):
        return ("decision", self.decision), ("llm", self.llm)

    def rows(self) -> list:
        out = [
            {
                "id": "jev",
                "model": self.client.model,
                "endpoint": self.client.backend,
                "key": "set" if self.client.configured else "missing",
                "cost_per_1000_usd": round(TYPICAL_TOKENS["decision"][0] * PRICE_PER_INPUT_TOKEN_USD * 1000, 4),
            }
        ]
        for kind, registry in self.registries():
            for endpoint in registry.endpoints.values():
                shown = endpoint.public()
                out.append(
                    {
                        "id": endpoint.prefix + endpoint.config.name,
                        "model": endpoint.config.model,
                        "endpoint": shown["endpoint"],
                        "key": endpoint.key_state,
                        "cost_per_1000_usd": cost(endpoint.config, kind),
                    }
                )
        return out


def cost(config, kind: str):
    """USD for 1,000 typical decisions at the configured prices, or None without a price."""
    prices = [getattr(config, name, None) for name in ("price_in", "price_out")]
    if not config.priced or prices == [None, None]:
        return None
    return round(sum((price or 0) * n for price, n in zip(prices, TYPICAL_TOKENS[kind])) / 1000, 4)


def table(rows: list) -> str:
    if not rows:
        return "none"
    cells = [{key: "-" if value is None else str(value) for key, value in row.items()} for row in rows]
    widths = {key: max(len(key), *(len(row[key]) for row in cells)) for key in cells[0]}
    lines = [{key: key for key in widths}, *cells]
    return "\n".join("  ".join(row[key].ljust(width) for key, width in widths.items()).rstrip() for row in lines)


def cmd_list(models: Models, _args):
    """The models that can drive: their key, endpoint and typical cost of 1,000 decisions."""
    return models.rows(), 0


def cmd_check(models: Models, _args):
    """Problems in the model settings: bad entries, missing keys, no price, short timeouts, unused keys."""
    rows, used = [], {KEY_ENV} if models.client.configured else set()

    def add(where, problem):
        rows.append({"model": where, "problem": problem})

    for kind, registry in models.registries():
        for problem in registry.problems:
            add(kind, problem)
        for endpoint in registry.endpoints.values():
            config = endpoint.config
            name = endpoint.prefix + config.name
            if config.api_key_env:
                used.add(config.api_key_env)
            if endpoint.key_state == "missing":
                add(name, f"{config.api_key_env} is not set")
            if not config.priced and not is_local_host(config.base_url):
                add(name, "no price set, so the budget counts only a cost the provider reports")
            if config.timeout_s < SHORTEST_TIMEOUT_S[kind]:
                add(name, f"gives up after {config.timeout_s:g} s; {SHORTEST_TIMEOUT_S[kind]:g} s or more is usual")
    for key in key_setup.public(models.settings):
        if key["key_set"] and key["key_env"] not in used:
            add("keys", f"{key['key_env']} is saved, but no model uses it")
    return rows, int(bool(rows))


def cmd_cost(models: Models, args):
    """The priced models, cheapest first, with what a run would cost and whether the budget covers it."""
    budget = models.settings.budget_usd
    rows = []
    for row in models.rows():
        each = row["cost_per_1000_usd"]
        if each is None:
            continue
        total = each * args.decisions / 1000
        fits = "no limit" if budget <= 0 else "yes" if total <= budget else f"no: {int(budget / each * 1000)} decisions"
        rows.append({"id": row["id"], "decisions": args.decisions, "cost_usd": round(total, 4), "in_budget": fits})
    return sorted(rows, key=lambda row: (row["cost_usd"], row["id"])), 0


def cmd_providers(models: Models, _args):
    """The providers a model can be added from, whether each has a key, and where to get one."""
    keys = {key["key_env"]: key for key in key_setup.public(models.settings)}
    rows = {}
    for kind, pillar in key_setup.PILLARS:
        for provider in pillar.providers:
            key = keys.get(provider.get("key_env"))
            row = rows.setdefault(
                provider["id"],
                {
                    "provider": provider["id"],
                    "kinds": [],
                    "key": "not needed" if key is None else "set" if key["key_set"] else "missing",
                    "get_a_key": key["key_url"] if key else None,
                },
            )
            row["kinds"].append(kind)
    return [{**row, "kinds": ", ".join(row["kinds"])} for row in rows.values()], 0


def _setup(models: Models, kind: str):
    """(provider list, model lister) of one kind."""
    if kind == "decision":
        return decision_setup.DECISION, decision_setup.list_models
    return llm_setup.LLM, llm_setup.list_models


def cmd_catalog(models: Models, args):
    """A provider's own model list, narrowed by words, price or free models."""
    _, lister = _setup(models, args.kind)
    found = lister(models.settings, {"provider": args.provider, "base_url": args.url or ""})["models"]
    rows = [
        {
            "model": model["id"],
            "name": model.get("name"),
            "input_usd_per_mtok": model.get("price_per_mtok_input"),
            "output_usd_per_mtok": model.get("price_per_mtok_output"),
        }
        for model in found
        if all(word.lower() in f"{model['id']} {model.get('name') or ''}".lower() for word in args.words)
    ]
    price = "input_usd_per_mtok"
    if args.max_price is not None:
        rows = [row for row in rows if row[price] is not None and row[price] <= args.max_price]
    if args.sort == "price":
        rows.sort(key=lambda row: (row[price] is None, row[price] or 0, row["model"]))
    else:
        rows.sort(key=lambda row: row["model"])
    return rows, int(not rows)


def cmd_ping(models: Models, _args):
    """Whether each configured model's server answers and takes its key. Free."""
    rows = []
    for _, registry in models.registries():
        for endpoint, reply in zip(registry.endpoints.values(), registry.check_all(force=True)):
            name = endpoint.prefix + endpoint.config.name
            rows.append({"id": name, "status": reply["status"], "detail": reply.get("detail")})
    return rows, int(any(row["status"] != "ready" for row in rows))


def cmd_add(models: Models, args):
    """Save a model so it can drive. Asks for the provider's key when none is saved."""
    pillar, _ = _setup(models, args.kind)
    provider = pillar.provider(args.provider)
    body = {
        "provider": provider["id"],
        "model": args.model,
        "name": args.name,
        "base_url": args.url,
        "price_per_mtok_input": args.price_in,
        "price_per_mtok_output": args.price_out,
    }
    body = {key: value for key, value in body.items() if value is not None}
    key_env = provider.get("key_env")
    if args.ask_key or (key_env and not models.settings.get(key_env)):
        if not sys.stdin.isatty():
            raise llm_setup.SetupError(f"No key is saved; set {key_env or 'the key'} or run this in a terminal.")
        body["api_key"] = getpass.getpass(f"{provider['label']} API key (hidden): ").strip()
    if args.kind == "decision":
        saved = decision_setup.save(models.settings, models.decision, models.client, body)
    else:
        saved = llm_setup.save(models.settings, models.llm, body)
    return [{"saved": saved["id"], "note": " ".join(saved["notes"]) or "restart a running server to use it"}], 0


def cmd_key(models: Models, args):
    """Save or replace a provider's API key, asked for at a hidden prompt."""
    if not sys.stdin.isatty():
        raise llm_setup.SetupError("Run this in a terminal, so the key can be typed at a hidden prompt.")
    body = {"provider": args.provider, "api_key": getpass.getpass(f"{args.provider} API key (hidden): ").strip()}
    saved = key_setup.save(models.settings, body, models.client.base_url)
    return [{"saved": saved["saved"], "note": " ".join(saved["notes"]) or "restart a running server to use it"}], 0


def cmd_price(models: Models, args):
    """Set a saved model's price per million tokens, which the budget counts with."""
    for kind, registry in models.registries():
        for endpoint in registry.endpoints.values():
            if endpoint.prefix + endpoint.config.name != args.id:
                continue
            config = endpoint.config
            body = {
                "provider": "custom",
                "name": config.name,
                "label": config.label,
                "base_url": config.base_url,
                "model": config.model,
                "price_per_mtok_input": args.input,
            }
            if args.output is not None:
                body["price_per_mtok_output"] = args.output
            pillar = _setup(models, kind)[0]
            llm_setup.save_endpoint(pillar, models.settings, registry, body)
            return [{"id": args.id, "cost_per_1000_usd": cost(registry.get(config.name).config, kind)}], 0
    raise llm_setup.SetupError("Give the ID as `list` shows it, such as llm:deepseek.")


def cmd_remove(models: Models, args):
    """Remove a saved model. A provider's key stays, since other models may use it."""
    kind, _, name = args.id.partition(":")
    if kind == "decision":
        removed = decision_setup.remove(models.settings, models.decision, models.client, {"name": name})
    elif kind == "llm":
        removed = llm_setup.remove(models.settings, models.llm, {"name": name})
    else:
        raise llm_setup.SetupError("Give the ID as `list` shows it, such as llm:deepseek.")
    return [{"removed": f"{kind}:{removed['removed']}", "note": "restart a running server to drop it"}], 0


def arguments(argv):
    common = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    common.add_argument("--json", action="store_true", help="print JSON")
    parser = argparse.ArgumentParser(
        description=__doc__, allow_abbrev=False, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    commands = parser.add_subparsers(dest="command", metavar="COMMAND", required=True)

    def command(name, run):
        about = " ".join(run.__doc__.split())
        sub = commands.add_parser(name, parents=[common], help=about, description=about, allow_abbrev=False)
        sub.set_defaults(run=run)
        return sub

    for name, run in (("list", cmd_list), ("check", cmd_check), ("providers", cmd_providers), ("ping", cmd_ping)):
        command(name, run)
    command("cost", cmd_cost).add_argument(
        "--decisions", type=int, default=1000, metavar="N", help="decisions in the run (default 1000, a city drive)"
    )
    catalog, add = command("catalog", cmd_catalog), command("add", cmd_add)
    for sub in (catalog, add):
        sub.add_argument("provider", help="an ID from the providers command")
        sub.add_argument("--kind", choices=("llm", "decision"), default="llm", help="default llm")
        sub.add_argument("--url", help="server URL, for the custom provider")
    catalog.add_argument("words", nargs="*", metavar="WORD", help="only models whose ID or name has every word")
    catalog.add_argument("--sort", choices=("name", "price"), default="name")
    catalog.add_argument("--max-price", type=float, metavar="USD", help="most per million input tokens (0: free)")
    add.add_argument("model", help="the model ID the provider expects")
    add.add_argument("--name", help="driver name, as in llm:NAME (default: from the model ID)")
    add.add_argument("--price-in", type=float, metavar="USD", help="price per million input tokens")
    add.add_argument("--price-out", type=float, metavar="USD", help="price per million output tokens")
    add.add_argument("--ask-key", action="store_true", help="ask for a key even when one is saved or not needed")
    command("key", cmd_key).add_argument("provider", help="an ID from the providers command")
    price = command("price", cmd_price)
    price.add_argument("id", metavar="ID", help="an ID from the list command")
    price.add_argument("input", type=float, metavar="USD", help="per million input tokens")
    price.add_argument("output", type=float, nargs="?", metavar="USD", help="per million output tokens")
    command("remove", cmd_remove).add_argument("id", metavar="ID", help="an ID from the list command")
    args = parser.parse_args(argv)
    if getattr(args, "decisions", 1) < 1:
        parser.error("--decisions must be 1 or more")
    return args


def main(argv=None) -> int:
    args = arguments(argv)
    try:
        rows, code = args.run(Models(Settings()), args)
    except llm_setup.SetupError as err:
        print(f"models.py: {err}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(rows, indent=2))
    elif args.command == "check" and not rows:
        print("no problems")
    else:
        print(table(rows))
    return code


if __name__ == "__main__":
    sys.exit(main())
