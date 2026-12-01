#!/usr/bin/env python3
"""Build an offline per-drive recovery plan from weekly replay verdicts and published tapes."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import shlex
from collections import Counter
from pathlib import Path
from zlib import error as GzipError

if __package__:
    from . import replay_evidence as evidence
    from .inspect_run import heldout
else:
    import replay_evidence as evidence
    from inspect_run import heldout

FORMAT = "jev-replay-recovery/1"
REFRESH_TAPE = "data/recordings/jev-arena-2026-11-11.json.gz"  # Roadmap 7.7
MEASURED = {"exact", "drift"}
ACTIONS = {
    "verify-source": "Collect valid evidence on the published revision",
    "source-drift": "Investigate the mismatch on the published revision",
    "verify-current": "Collect valid evidence on the current revision",
    "review-jev-refresh": "Review for the planned Jev recording",
    "use-archive": "Use the published revision for this drive",
    "verified": "Reproduced on both revisions",
}
CHANGES = ("new-drift", "persistent-drift", "recovered", "stable", "unmeasured")


def is_heldout(config: dict, ids) -> bool:
    # Some historical headers serialized numeric settings as strings.
    if not isinstance(config, dict):
        raise ValueError("invalid benchmark conditions")
    seeds = [config.get("seed")]
    if isinstance(config.get("seeds"), list):
        seeds.extend(config["seeds"])
    normalized = {**config, "seeds": [int(s) if isinstance(s, str) and s.isdecimal() else s for s in seeds]}
    return heldout(normalized, ({"id": drive} for drive in ids))


def tape_roster(entry: dict, root: Path) -> tuple[str | None, list[str], str | None]:
    """Bind the roster and digest to the same stored bytes, including legacy benchmark drive IDs."""
    path = (root / entry["tape"]).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return None, [], "tape-unavailable"
    raw = path.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
            recording = json.load(io.TextIOWrapper(stream, encoding="utf-8-sig"))
    except (EOFError, OSError, ValueError, GzipError):
        return digest, [], "unreadable-recording"
    if not isinstance(recording, dict) or recording.get("format") not in (
        "jev-model-recording/1",
        "jev-local-recording/1",
    ):
        return digest, [], "invalid-recording"
    header, results, queues = (recording.get(field) for field in ("header", "results", "drives"))
    if not all(isinstance(field, dict) for field in (header, results, queues)):
        return digest, [], "invalid-recording"
    bench = entry["runner"] == "bench_node.mjs"
    config = header.get("bench" if bench else "arena")
    if not isinstance(config, dict):
        return digest, [], "runner-mismatch"
    if bench and (is_heldout(config, results) or is_heldout(header, queues)):
        return digest, [], "held-out"
    driver = entry["cohorts"]["driver"]
    recorded_driver = driver.split(":", 2)[-1] if driver.startswith("submission:") else driver
    manifest = header.get("manifest", {})
    if (
        header.get("driver") != recorded_driver
        or header.get("engine") != f"node v{entry['cohorts']['node']}"
        or config.get("track", "guarded") != entry["cohorts"]["track"]
        or not isinstance(manifest, dict)
        or manifest.get("source_commit", entry["cohorts"]["source_commit"]) != entry["cohorts"]["source_commit"]
    ):
        return digest, [], "publication-mismatch"
    ids = set(results)
    if (
        len(ids) != entry["drives"]
        or queues.keys() != ids
        or not entry["failed_ids"].issubset(ids)
        or (entry["drive_ids"] is not None and entry["drive_ids"] != ids)
        or any(not evidence.DRIFT_IDS.fullmatch(drive) or ", " in drive for drive in ids)
    ):
        return digest, [], "roster-mismatch"
    if bench:
        scenarios = recording.get("scenarios")
        if (
            not isinstance(scenarios, dict)
            or scenarios.keys() != ids
            or any(not isinstance(scenario, dict) or scenario.get("id") != key for key, scenario in scenarios.items())
        ):
            return digest, [], "scenario-mismatch"
    else:
        planned = config.get("ids")
        if (
            not isinstance(planned, list)
            or not all(isinstance(drive, str) for drive in planned)
            or len(set(planned)) != len(planned)
            or not ids.issubset(planned)
        ):
            return digest, [], "roster-mismatch"
    for drive, row in results.items():
        if (
            not isinstance(row, dict)
            or row.get("id" if bench else "challenge") != drive
            or row.get("pass") is not (drive not in entry["failed_ids"])
        ):
            return digest, [], "verdict-mismatch"
    return digest, sorted(ids), None


def drive_status(assessment: dict, observation: dict | None, drive: str) -> str:
    status = assessment["status"]
    if status == "drift" and drive not in observation["drifted_ids"]:
        return "exact"
    return status


def recovery_action(tape: str, driver: str, source: str, current: str) -> str:
    if source not in MEASURED:
        return "verify-source"
    if source == "drift":
        return "source-drift"
    if current not in MEASURED:
        return "verify-current"
    if current == "exact":
        return "verified"
    return "review-jev-refresh" if tape == REFRESH_TAPE and driver == "jev" else "use-archive"


def change(previous: str, current: str) -> str:
    if current not in MEASURED or previous not in MEASURED:
        return "unmeasured"
    return {
        ("exact", "exact"): "stable",
        ("drift", "exact"): "recovered",
        ("exact", "drift"): "new-drift",
        ("drift", "drift"): "persistent-drift",
    }[previous, current]


def plan(index, root, observations, main_commit, *, previous=None, previous_commit=None, tape=None, driver=None):
    """Return independent source/main statuses for each authenticated drive. No runner is started."""
    publications = evidence.read_publications(index)
    if tape and tape not in publications:
        raise ValueError("the selected tape is absent from the publication index")
    if driver and driver not in {entry["cohorts"]["driver"] for entry in publications.values()}:
        raise ValueError("the selected driver has no published recording")
    root = root.resolve()
    held_out = {
        row["recording"]
        for row in index["rows"]
        if row.get("recording")
        and publications[row["recording"]]["runner"] == "bench_node.mjs"
        and (
            is_heldout(row, publications[row["recording"]]["drive_ids"] or ())
            or is_heldout(((row.get("manifest") or {}).get("suite") or {}).get("config") or {}, ())
        )
    }
    report = {
        "format": FORMAT,
        "main_commit": main_commit,
        "previous_commit": previous_commit,
        "excluded_heldout_tapes": 0,
        "unlisted_tapes": len({path for path, _ in observations} - publications.keys()),
        "tapes": [],
    }
    for path, entry in sorted(publications.items()):
        cohorts = entry["cohorts"]
        if (tape and path != tape) or (driver and cohorts["driver"] != driver):
            continue
        if path in held_out:
            report["excluded_heldout_tapes"] += 1
            continue
        digest, ids, issue = tape_roster(entry, root)
        if issue == "held-out":
            report["excluded_heldout_tapes"] += 1
            continue
        item = {
            "tape": path,
            "tape_sha256": digest,
            "driver": cohorts["driver"],
            "track": cohorts["track"],
            "published_on": cohorts["published_on"],
            "suite_version": cohorts["suite_version"],
            "source_commit": cohorts["source_commit"],
            "node": cohorts["node"],
            "runner": entry["runner"],
            "expected_drives": entry["drives"],
            "artifact_issue": issue,
            "drives": [],
        }
        report["tapes"].append(item)
        if issue:
            continue
        entry = {**entry, "drive_ids": frozenset(ids)}
        checks = [(target, observations.get((path, target)), main_commit) for target in evidence.TARGETS]
        if previous is not None:
            checks.append(("previous_main", previous.get((path, "main")), previous_commit))
        targets = {}
        for label, observed, commit in checks:
            target = "main" if label == "previous_main" else label
            assessed = evidence.assess(entry, target, observed, commit, digest)
            targets[label] = (assessed, observed)
        item["evidence"] = {
            label: {"status": assessed["status"], "issues": assessed["issues"]}
            for label, (assessed, _) in targets.items()
        }
        for drive in ids:
            statuses = {
                label: drive_status(assessed, observed, drive) for label, (assessed, observed) in targets.items()
            }
            row = {
                "id": drive,
                "recorded_pass": drive not in entry["failed_ids"],
                **statuses,
                "action": recovery_action(path, item["driver"], statuses["published"], statuses["main"]),
            }
            if previous is not None:
                row["change"] = change(statuses["previous_main"], statuses["main"])
            item["drives"].append(row)
    return report


def select(report, *, drive=None, action=None, transition=None, recorded=None):
    if drive and not any(row["id"] == drive for tape in report["tapes"] for row in tape["drives"]):
        raise ValueError("the selected drive has no verified roster entry in this scope")
    for tape in report["tapes"]:
        tape["drives"] = [
            row
            for row in tape["drives"]
            if (not drive or row["id"] == drive)
            and (not action or row["action"] == action)
            and (not transition or row.get("change") == transition)
            and (recorded is None or row["recorded_pass"] == (recorded == "pass"))
        ]
    report["actions"] = dict(Counter(row["action"] for tape in report["tapes"] for row in tape["drives"]))
    return report


def replay_commands(report):
    """Commands run at the indicated clean revision with its server and the published tape's absolute path."""
    lines = []
    for tape in report["tapes"]:
        groups = {}
        for row in tape["drives"]:
            if row["action"] == "verified":
                continue
            revision = (
                report["main_commit"]
                if row["action"] in {"verify-current", "review-jev-refresh"}
                else tape["source_commit"]
            )
            groups.setdefault(revision, []).append(row["id"])
        for revision, ids in groups.items():
            lines.append(f"# In checkout {revision}, with its loopback server and Node {tape['node']}.")
            relative_tape = shlex.quote(tape["tape"])
            selector = shlex.quote(",".join(ids))
            lines.append(
                f"node --experimental-default-type=module scripts/{tape['runner']} "
                f'--replay "${{REPLAY_TAPE_ROOT:?set to the publication checkout}}"/{relative_tape} --only {selector}'
            )
    return "\n".join(lines) + ("\n" if lines else "")


def markdown(report):
    cell = evidence.markdown_cell
    lines = ["### Replay recovery", "", f"Current revision `{report['main_commit']}`."]
    if report["previous_commit"]:
        lines.append(f"Compared with `{report['previous_commit']}`.")
    lines.extend(["", "| Published tape | Follow-up | Recorded drives |", "| --- | --- | --- |"])
    for tape in report["tapes"]:
        label = cell(tape["tape"])
        if issue := tape["artifact_issue"]:
            lines.append(
                f"| {label} | Check the stored artifact ({cell(issue)}) | {tape['expected_drives']} unverified |"
            )
            continue
        for action, description in ACTIONS.items():
            rows = [row for row in tape["drives"] if row["action"] == action]
            if not rows:
                continue
            if action == "verified":
                detail = f"{len(rows)} reproduced, including {sum(not row['recorded_pass'] for row in rows)} recorded failures"
            else:
                detail = ", ".join(cell(row["id"]) for row in rows)
            if report["previous_commit"]:
                counts = Counter(row["change"] for row in rows)
                detail += " (" + ", ".join(f"{number} {kind}" for kind, number in sorted(counts.items())) + ")"
            if action.startswith("verify-"):
                target = "published" if action == "verify-source" else "main"
                status = tape["evidence"][target]
                description += (
                    f" ({status['status']}" + (f", {', '.join(status['issues'])}" if status["issues"] else "") + ")"
                )
            lines.append(f"| {label} | {description} | {detail} |")
    if not report["actions"]:
        lines.extend(["", "No drive rows matched."])
    if report["excluded_heldout_tapes"]:
        lines.extend(["", f"Held-out recordings excluded: {report['excluded_heldout_tapes']}."])
    if report["unlisted_tapes"]:
        lines.extend(["", f"Verdicts outside the published index: {report['unlisted_tapes']}."])
    return "\n".join(lines) + "\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path, nargs="*", help="weekly verdict files or unpacked artifact directories")
    parser.add_argument("--main-commit", required=True, type=evidence.revision, help="full commit of this replay batch")
    parser.add_argument("--previous", type=Path, help="earlier batch of verdict files to compare")
    parser.add_argument(
        "--previous-commit", type=evidence.revision, help="full current-tree commit of the earlier batch"
    )
    parser.add_argument("--results", type=Path, default=evidence.OUTPUT)
    parser.add_argument("--tape-root", type=Path, default=evidence.ROOT)
    parser.add_argument("--tape", help="one published repository-relative tape path")
    parser.add_argument("--driver", help="one published driver ID")
    parser.add_argument("--drive", help="one exact drive ID")
    parser.add_argument("--action", choices=ACTIONS)
    parser.add_argument("--change", choices=CHANGES, help="select a transition between two batches")
    parser.add_argument("--recorded", choices=("pass", "fail"), help="filter by the original driving-test outcome")
    output = parser.add_mutually_exclusive_group()
    output.add_argument("--json", action="store_true")
    output.add_argument("--commands", action="store_true", help="print offline replay commands for follow-up drives")
    parser.add_argument("--summary", type=Path, help="also write the Markdown report to a new file")
    args = parser.parse_args(argv)
    if bool(args.previous) != bool(args.previous_commit) or (args.change and not args.previous):
        parser.error("comparisons require both --previous and --previous-commit")
    try:
        report = plan(
            json.loads(args.results.read_text(encoding="utf-8-sig")),
            args.tape_root,
            evidence.read_verdicts(args.evidence),
            args.main_commit,
            previous=evidence.read_verdicts([args.previous]) if args.previous else None,
            previous_commit=args.previous_commit,
            tape=args.tape,
            driver=args.driver,
        )
        select(report, drive=args.drive, action=args.action, transition=args.change, recorded=args.recorded)
        rendered = markdown(report)
        if args.summary:
            with args.summary.open("x", encoding="utf-8") as summary:
                summary.write(rendered)
    except (ValueError, OSError) as error:
        parser.error(str(error))
    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print(replay_commands(report) if args.commands else rendered, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
