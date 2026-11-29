#!/usr/bin/env python3
"""Send saved decision snapshots to the live model and check expectations.

    uv run scripts/verify_jev.py                      # committed realism cases + saved snapshots
    uv run scripts/verify_jev.py --offline             # request/expectation validation, no model calls
    uv run scripts/verify_jev.py data/snapshots/red_light.json
    uv run scripts/verify_jev.py --offline data/snapshots/        # every snapshot in a directory
    uv run scripts/verify_jev.py --offline --json      # the offline report as JSON
    uv run scripts/verify_jev.py --list                # what each snapshot asks and expects (offline)
    uv run scripts/verify_jev.py --estimate            # about how many tokens and dollars a live run costs

Each snapshot is {name, state, questions, expect?}. `expect` may contain:
    {"motion": "stop", "motion_min_p": 0.7, "vector_in": ["keep_lane_hold", "keep_lane_limit"], "vector_not_in": [...]}
Needs TYPESAFE_API_KEY in .env or the environment. Prints choices, top probabilities, latency, tokens, cost.
Every snapshot is checked offline first; a live run makes no paid call while any of them is invalid.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.client import PRICE_PER_INPUT_TOKEN_USD, JevClient, JevError, ranked  # noqa: E402
from jev.config import SNAPSHOTS_DIR  # noqa: E402
from jev.decide import InvalidRequest, snapshot_notes, validate_expect, validate_request  # noqa: E402

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "static/tests/fixtures/jev"
# A rough rule for English and JSON text: about four characters per input token.
CHARS_PER_TOKEN = 4


def check(expect: dict, answers: dict) -> list:
    problems = []
    if "motion" in expect:
        a = answers.get("motion")
        if not a:
            problems.append("motion was not asked")
        else:
            p = (a.get("probabilities") or {}).get(expect["motion"], 0.0)
            numeric = isinstance(p, (int, float)) and not isinstance(p, bool)
            if a["choice"] != expect["motion"]:
                shown = "%.2f" % p if numeric else "missing"
                problems.append("motion=%s (wanted %s, p=%s)" % (a["choice"], expect["motion"], shown))
            elif not numeric:
                problems.append("motion probability missing (wanted at least %.2f)" % expect.get("motion_min_p", 0.0))
            elif p < expect.get("motion_min_p", 0.0):
                problems.append("motion p=%.2f below %.2f" % (p, expect["motion_min_p"]))
    if expect.get("motion_absent") and "motion" in answers:
        problems.append("motion was asked but should have been resolved locally")
    v = answers.get("vector")
    if "vector_in" in expect and (not v or v["choice"] not in expect["vector_in"]):
        problems.append("vector=%s not in %s" % (v and v["choice"], expect["vector_in"]))
    if "vector_not_in" in expect and v and v["choice"] in expect["vector_not_in"]:
        problems.append("vector=%s should not be in %s" % (v["choice"], expect["vector_not_in"]))
    return problems


def _unique_object(pairs):
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("duplicate field %r" % key[:40])
        obj[key] = value
    return obj


def load_snapshot(path: Path) -> dict:
    """A snapshot file as UTF-8 JSON without repeated fields: a repeated field would silently keep one copy."""
    snap = json.loads(path.read_bytes().decode("utf-8-sig"), object_pairs_hook=_unique_object)
    if not isinstance(snap, dict):
        raise ValueError("a snapshot must be a JSON object")
    return snap


def validate_snapshot(snap: dict) -> None:
    """The offline checks: a valid decision request whose expectations name options it asks."""
    validate_request(snap)
    expect, questions = validate_expect(snap.get("expect")), snap["questions"]
    if "motion" in expect and expect["motion"] not in questions.get("motion", {}).get("criteria", {}):
        raise ValueError("expected motion is not an asked option")
    if expect.get("motion_absent") and "motion" in questions:
        raise ValueError("motion should have been resolved locally")
    options = questions.get("vector", {}).get("criteria", {})
    if "vector_in" in expect and not set(expect["vector_in"]) & set(options):
        raise ValueError("no expected vector is an asked option")


def notes(snap: dict) -> list:
    """Things a valid snapshot gets wrong without failing (jev.decide.snapshot_notes)."""
    return snapshot_notes(snap["questions"], snap.get("expect") or {}, snap.get("state"))


def duplicate_names(snapshots: dict) -> dict:
    """{path: note} for snapshots that share a `name` with an earlier file (results are reported by file)."""
    seen, out = {}, {}
    for path, snap in snapshots.items():
        name = snap.get("name")
        if not isinstance(name, str):
            continue
        if name in seen:
            out[path] = "name %r is also used by %s" % (name[:40], seen[name].name)
        else:
            seen[name] = path
    return out


def estimate(snap: dict) -> int:
    """About how many input tokens a live call for this snapshot sends (state and questions as JSON)."""
    text = json.dumps({"state": snap["state"], "questions": snap["questions"]}, ensure_ascii=False)
    return -(-len(text) // CHARS_PER_TOKEN)


def describe(snap: dict) -> str:
    """One line on what a snapshot asks and what it expects."""
    asked = ", ".join("%s (%d options)" % (q, len(v["criteria"])) for q, v in snap["questions"].items())
    expect = snap.get("expect") or {}
    parts = []
    if "motion" in expect:
        parts.append(
            "motion %s%s" % (expect["motion"], " p>=%.2f" % expect["motion_min_p"] if "motion_min_p" in expect else "")
        )
    if expect.get("motion_absent"):
        parts.append("no motion question")
    if "vector_in" in expect:
        parts.append("vector in %s" % ", ".join(expect["vector_in"]))
    if "vector_not_in" in expect:
        parts.append("vector not in %s" % ", ".join(expect["vector_not_in"]))
    return "asks %s; expects %s" % (asked, "; ".join(parts) if parts else "nothing")


def snapshot_paths(arguments: list) -> list:
    """The named files, with a directory standing for the JSON files directly inside it."""
    if not arguments:
        return sorted(FIXTURES_DIR.glob("*.json")) + sorted(SNAPSHOTS_DIR.glob("*.json"))
    paths = []
    for argument in arguments:
        path = Path(argument)
        paths.extend(sorted(path.glob("*.json")) if path.is_dir() else [path])
    return paths


def preflight(paths: list) -> tuple:
    """({path: snapshot} for the valid ones, number invalid), printing a line for each invalid file."""
    valid, failures = {}, 0
    for path in paths:
        try:
            snap = load_snapshot(path)
            validate_snapshot(snap)
        except (InvalidRequest, ValueError, OSError, RecursionError) as err:
            print("%-28s INVALID %s" % (path.name, err))
            failures += 1
        else:
            valid[path] = snap
    return valid, failures


def report_json(paths: list) -> int:
    """`--offline --json`: one record per file, valid or not, with its notes, and the totals."""
    records, snapshots = [], {}
    for path in paths:
        try:
            snap = load_snapshot(path)
            validate_snapshot(snap)
        except (InvalidRequest, ValueError, OSError, RecursionError) as err:
            records.append({"file": path.name, "valid": False, "error": str(err), "notes": []})
            continue
        snapshots[path] = snap
        records.append({"file": path.name, "valid": True, "error": None, "notes": notes(snap)})
    duplicates = duplicate_names(snapshots)
    for record, path in zip(records, paths):
        if path in duplicates:
            record["notes"].append(duplicates[path])
    invalid = sum(not r["valid"] for r in records)
    print(json.dumps({"snapshots": records, "total": len(records), "invalid": invalid}, indent=2))
    return 1 if invalid else 0


def main(argv: list) -> int:
    parser = argparse.ArgumentParser(
        prog=Path(argv[0]).name if argv else "verify_jev.py",
        description="Send saved decision snapshots to the live model and check their expectations.",
        allow_abbrev=False,
    )
    parser.add_argument("--offline", action="store_true", help="validate requests and expectations, no model calls")
    parser.add_argument("--json", action="store_true", help="with --offline, print the report as JSON")
    parser.add_argument(
        "--list", action="store_true", help="print what each snapshot asks and expects (no model calls)"
    )
    parser.add_argument(
        "--estimate", action="store_true", help="estimate a live run's input tokens and cost (no model calls)"
    )
    parser.add_argument("snapshots", nargs="*", metavar="SNAPSHOT", help="snapshot files or directories")
    args = parser.parse_args(argv[1:])
    if args.json and not args.offline:
        parser.error("--json needs --offline")
    if sum((args.offline, args.list, args.estimate)) > 1:
        parser.error("choose one of --offline, --list and --estimate")
    offline = args.offline or args.list or args.estimate
    paths = snapshot_paths(args.snapshots)
    if not paths:
        print("No snapshots. Save some from the app's JSON panel first.")
        return 1
    if args.json:
        return report_json(paths)
    snapshots, invalid = preflight(paths)
    duplicates = duplicate_names(snapshots)
    if args.list:
        for path, snap in snapshots.items():
            print("%-28s %s" % (path.name, describe(snap)))
        return 1 if invalid else 0
    if args.estimate:
        total = 0
        for path, snap in snapshots.items():
            tokens = estimate(snap)
            total += tokens
            print("%-28s about %5d input tokens" % (path.name, tokens))
        print(
            "\n%d snapshot(s): about %d input tokens, about $%.5f at $%.3f per million input tokens; no model was called."
            % (len(snapshots), total, total * PRICE_PER_INPUT_TOKEN_USD, PRICE_PER_INPUT_TOKEN_USD * 1e6)
        )
        return 1 if invalid else 0
    if offline:
        for path, snap in snapshots.items():
            print("%-28s VALID (offline)" % path.name)
            for note in notes(snap) + ([duplicates[path]] if path in duplicates else []):
                print("    note: %s" % note)
        print("\n%d snapshot(s), %d invalid; live model behavior was not tested." % (len(paths), invalid))
        return 1 if invalid else 0
    if invalid:
        print(
            "\n%d of %d snapshot(s) are invalid; fix them before a live run. No model was called."
            % (invalid, len(paths))
        )
        return 1
    client = JevClient()
    if not client.configured:
        print("No TYPESAFE_API_KEY configured.")
        return 1
    failures = 0
    total_cost = 0.0
    model = "unknown"
    for path, snap in snapshots.items():
        try:
            result = client.system_one(snap["state"], snap["questions"])
        except JevError as err:
            print("%-28s ERROR %s" % (path.name, err))
            failures += 1
            continue
        meta = result.meta()
        model = result.model
        total_cost += meta["cost_usd"]
        parts = []
        for qid, a in result.answers.items():
            top = ", ".join("%s %.0f%%" % (r["value"], r["prob"] * 100) for r in ranked(a, 3))
            parts.append("%s: %s [%s]" % (qid, a.get("choice"), top))
        problems = check(snap.get("expect") or {}, result.answers)
        status = "PASS" if not problems else "FAIL"
        if problems:
            failures += 1
        print(
            "%-28s %s  %4.0f ms  %5d tok  $%.6f"
            % (path.name, status, meta["latency_ms"], meta["input_tokens"], meta["cost_usd"])
        )
        for p in parts:
            print("    " + p)
        for p in problems:
            print("    ! " + p)
    print("\n%d snapshot(s), %d failure(s), total cost $%.5f, model %s" % (len(paths), failures, total_cost, model))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
