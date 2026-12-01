#!/usr/bin/env python3
"""Audit saved replay verdicts against the published results and their tape bytes."""

from __future__ import annotations

import argparse
import html
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

if __package__:
    from .report_replay_drift import OUTPUT, ROOT, RUNNERS, replay_matrix, tape_fingerprint
else:
    from report_replay_drift import OUTPUT, ROOT, RUNNERS, replay_matrix, tape_fingerprint

FORMAT = "jev-replay-evidence/1"
TARGETS = ("published", "main")
REPLAY_VERDICTS = ("exact", "drift", "error")
VERDICTS = (*REPLAY_VERDICTS, "missing", "stale")
COHORTS = (
    "driver",
    "driver_kind",
    "suite",
    "suite_version",
    "track",
    "map",
    "weather",
    "published_on",
    "node",
    "source_commit",
)
METRICS = (
    "tapes",
    "expected_drives",
    "recorded_passes",
    "recorded_failures",
    *(
        f"{target}_{measure}"
        for target in TARGETS
        for measure in (
            *(f"{status}_tapes" for status in VERDICTS),
            "matched_drives",
            "drifted_drives",
            "unverified_drives",
            "matched_failure_drives",
            "measured_seconds",
        )
    ),
    "exact_on_both_tapes",
)
REVISION = re.compile(r"[0-9a-f]{40}")
NODE_RELEASE = re.compile(r"v\d+\.\d+\.\d+")
V8_BUILD = re.compile(r"[a-zA-Z0-9.\-]+")
SHA256 = re.compile(r"[0-9a-f]{64}")
DRIFT_IDS = re.compile(r"[a-zA-Z0-9_.:-]+(?:, [a-zA-Z0-9_.:-]+)*")


def published_drive_ids(row: dict, count: int, tape: str) -> frozenset[str] | None:
    drives = row.get("drives")
    suite = (row.get("manifest") or {}).get("suite") or {}
    candidates = [suite.get("ids")]
    if isinstance(drives, list):
        candidates.append([drive.get("id") if isinstance(drive, dict) else None for drive in drives])
    if isinstance(suite.get("drives"), dict):
        candidates.append(list(suite["drives"]))
    complete = None
    for ids in candidates:
        if not isinstance(ids, list) or len(ids) != count:
            continue
        if any(not isinstance(item, str) or not item for item in ids) or len(set(ids)) != count:
            raise ValueError(f"{tape} has invalid published drive IDs")
        selected = frozenset(ids)
        if complete is not None and complete != selected:
            raise ValueError(f"{tape} has conflicting published drive IDs")
        complete = selected
    return complete


def read_publications(index: dict) -> dict:
    if not isinstance(index, dict) or index.get("format") != "jev-results/1":
        raise ValueError("expected a jev-results/1 publication index")
    rows = index.get("rows")
    jobs = replay_matrix(rows)["include"]
    drivers = index.get("drivers", {})
    if not isinstance(drivers, dict):
        raise ValueError("expected a publication driver catalog")

    publications = {}
    jobs = {job["tape"]: job for job in jobs}
    for row in rows:
        tape = row.get("recording")
        if tape is None:
            continue
        job = jobs[tape]
        driver = row.get("driver")
        if not isinstance(driver, str) or not driver:
            raise ValueError(f"{tape} needs a driver ID")
        profile = drivers.get(driver, {})
        if not isinstance(profile, dict):
            raise ValueError(f"{driver} needs a driver description")
        cohorts = {
            "driver": driver,
            "driver_kind": profile.get("kind") or "unknown",
            "suite": row.get("suite") or "unknown",
            "suite_version": row.get("suite_version", "legacy"),
            "track": row.get("track", "guarded"),
            "map": row.get("map") or "authored",
            "weather": row.get("weather") or "unknown",
            "published_on": row.get("date") or "unknown",
            "node": job["node"],
            "source_commit": job["tree"],
        }
        if any(not isinstance(value, str) for value in cohorts.values()):
            raise ValueError(f"{tape} has invalid publication metadata")
        passed = row.get("passed", 0)
        failures = row.get("failed", [])
        if not isinstance(failures, list) or any(
            not isinstance(failure, dict) or not isinstance(failure.get("id"), str) or not failure["id"]
            for failure in failures
        ):
            raise ValueError(f"{tape} has invalid failure details")
        failed_ids = frozenset(failure["id"] for failure in failures)
        if len(failures) != len(failed_ids) or len(failed_ids) != job["count"] - passed:
            raise ValueError(f"{tape} failure details disagree with its pass count")
        drive_ids = published_drive_ids(row, job["count"], tape)
        if drive_ids is not None and not failed_ids <= drive_ids:
            raise ValueError(f"{tape} lists a failure outside its published drives")
        entry = {
            "tape": tape,
            "cohorts": cohorts,
            "runner": job["runner"],
            "drives": job["count"],
            "passed": passed,
            "failed_ids": failed_ids,
            "drive_ids": drive_ids,
            "v8": (row.get("manifest") or {}).get("engine_version"),
        }
        if publications.setdefault(tape, entry) != entry:
            raise ValueError(f"{tape} has conflicting publication rows")
    return publications


def check_optional(value, pattern: re.Pattern) -> bool:
    return value is None or isinstance(value, str) and bool(pattern.fullmatch(value))


def read_verdict(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected a replay verdict object")
    tape = data.get("tape")
    target = data.get("target")
    status = data.get("status")
    count = data.get("count")
    seconds = data.get("seconds")
    if not isinstance(tape, str) or not tape or target not in TARGETS:
        raise ValueError(f"{path}: invalid tape or replay target")
    if not isinstance(status, str) or status.lower() not in REPLAY_VERDICTS or data.get("runner") not in RUNNERS:
        raise ValueError(f"{path}: invalid replay verdict or runner")
    if type(count) is not int or not 0 < count <= 2**53 - 1:
        raise ValueError(f"{path}: invalid drive count")
    for field, pattern in (
        ("source_commit", REVISION),
        ("node", NODE_RELEASE),
        ("tape_sha256", SHA256),
        ("v8", V8_BUILD),
    ):
        if not check_optional(data.get(field), pattern):
            raise ValueError(f"{path}: invalid {field}")
    if data.get("source_dirty") is not None and type(data["source_dirty"]) is not bool:
        raise ValueError(f"{path}: invalid source_dirty")
    if seconds is not None and (type(seconds) not in (int, float) or not 0 <= seconds <= 2**53 - 1):
        raise ValueError(f"{path}: invalid elapsed time")

    drifted = frozenset()
    if status.lower() == "drift":
        detail = data.get("detail")
        if not isinstance(detail, str) or not DRIFT_IDS.fullmatch(detail):
            raise ValueError(f"{path}: invalid drifted-drive list")
        ids = detail.split(", ")
        drifted = frozenset(ids)
        if len(ids) != len(drifted) or len(drifted) > count:
            raise ValueError(f"{path}: invalid number of drifted drives")
    return {**data, "status": status.lower(), "drifted_ids": drifted}


def read_verdicts(paths: list[Path]) -> dict:
    files = set()
    for path in paths:
        if path.is_dir():
            files.update(file.resolve() for file in path.rglob("verdict-*.json") if file.is_file())
        else:
            files.add(path.resolve())
    verdicts = {}
    for file in sorted(files):
        verdict = read_verdict(file)
        key = (verdict["tape"], verdict["target"])
        if key in verdicts:
            raise ValueError(f"{file}: repeated verdict for {key[0]} on {key[1]}")
        verdicts[key] = verdict
    return verdicts


def assess(entry: dict, target: str, observation: dict | None, main_commit: str | None, tape_hash: str | None) -> dict:
    result = {
        "status": "missing",
        "issues": [],
        "matched_drives": 0,
        "drifted_drives": 0,
        "unverified_drives": entry["drives"],
        "matched_failure_drives": 0,
        "measured_seconds": None,
    }
    if observation is None:
        return result
    status = observation["status"]
    expected = {
        "runner": entry["runner"],
        "count": entry["drives"],
        "source_commit": entry["cohorts"]["source_commit"] if target == "published" else main_commit,
        "source_dirty": False,
        "node": f"v{entry['cohorts']['node']}",
        "tape_sha256": tape_hash,
    }
    if entry["v8"]:
        expected["v8"] = entry["v8"]
    for field, required in expected.items():
        value = observation.get(field)
        if status == "error" and (value is None or required is None):
            continue
        if required is None or value != required:
            result["issues"].append(field)
    if status == "drift":
        drive_ids = entry["drive_ids"]
        drifted = observation["drifted_ids"]
        if (drive_ids is not None and not drifted <= drive_ids) or len(drifted - entry["failed_ids"]) > entry["passed"]:
            result["issues"].append("drifted_ids")
    if result["issues"]:
        result["status"] = "stale"
        return result

    result["status"] = status
    result["measured_seconds"] = observation.get("seconds")
    if status in ("exact", "drift"):
        drifted = observation["drifted_ids"]
        result["matched_drives"] = entry["drives"] - len(drifted)
        result["drifted_drives"] = len(drifted)
        result["unverified_drives"] = 0
        result["matched_failure_drives"] = len(entry["failed_ids"] - drifted)
    return result


def tape_hash_at(root: Path, tape: str) -> str | None:
    path = (root / tape).resolve()
    if not path.is_relative_to(root) or not path.is_file():
        return None
    return tape_fingerprint(path)


def rollup(entries: list[dict]) -> dict:
    total = {
        "tapes": len(entries),
        "expected_drives": sum(entry["drives"] for entry in entries),
        "recorded_passes": sum(entry["passed"] for entry in entries),
        "recorded_failures": sum(entry["drives"] - entry["passed"] for entry in entries),
    }
    for target in TARGETS:
        results = [entry[target] for entry in entries]
        counts = Counter(result["status"] for result in results)
        total.update({f"{target}_{status}_tapes": counts[status] for status in VERDICTS})
        for metric in ("matched_drives", "drifted_drives", "unverified_drives", "matched_failure_drives"):
            total[f"{target}_{metric}"] = sum(result[metric] for result in results)
        measured = [result["measured_seconds"] for result in results if result["measured_seconds"] is not None]
        total[f"{target}_measured_seconds"] = round(sum(measured), 1) if measured else None
    total["exact_on_both_tapes"] = sum(
        all(entry[target]["status"] == "exact" for target in TARGETS) for entry in entries
    )
    return total


def audit(index: dict, observations: dict, tape_root: Path, main_commit: str | None, filters: list[tuple]) -> dict:
    publications = read_publications(index)
    root = tape_root.resolve()
    entries = []
    for tape, entry in sorted(publications.items()):
        if any(entry["cohorts"][dimension] != group for dimension, group in filters):
            continue
        reports = [observations.get((tape, target)) for target in TARGETS]
        digest = tape_hash_at(root, tape) if any(reports) else None
        entries.append(
            {
                "tape": tape,
                "cohorts": entry["cohorts"],
                "runner": entry["runner"],
                "drives": entry["drives"],
                "passed": entry["passed"],
                **{
                    target: assess(entry, target, observation, main_commit, digest)
                    for target, observation in zip(TARGETS, reports, strict=True)
                },
            }
        )
    return {
        "format": FORMAT,
        "main_commit": main_commit,
        "filters": dict(filters),
        "totals": rollup(entries),
        "unplanned_tapes": len(set(tape for tape, _ in observations) - publications.keys()),
        "tapes": entries,
    }


def by_cohort(entries: list[dict], dimension: str) -> dict:
    groups = defaultdict(list)
    for entry in entries:
        groups[entry["cohorts"][dimension]].append(entry)
    return {group: rollup(values) for group, values in sorted(groups.items())}


def markdown_cell(value) -> str:
    if value is None:
        return "—"
    return html.escape(str(value)).replace("|", "&#124;").replace("\\", "&#92;").replace("\n", " ").replace("\r", " ")


def markdown(report: dict, dimension: str | None, metrics: list[str] | None) -> str:
    if dimension or metrics:
        columns = metrics or list(METRICS)
        groups = report["groups"] if dimension else {"All": report["totals"]}
        lines = [
            "| " + " | ".join([dimension or "Cohort", *columns]) + " |",
            "| " + " | ".join(["---", *(["---:"] * len(columns))]) + " |",
        ]
        lines.extend(
            "| " + " | ".join(markdown_cell(value) for value in [group, *(data[col] for col in columns)]) + " |"
            for group, data in groups.items()
        )
        return "\n".join(lines) + "\n"
    total = report["totals"]
    lines = [
        f"{total['tapes']} published tapes, {total['expected_drives']} recorded drives.",
        "",
        "| Tape | Recorded verdicts | Published revision | Current revision |",
        "| --- | ---: | --- | --- |",
    ]
    for entry in report["tapes"]:
        cells = []
        for target in TARGETS:
            evidence = entry[target]
            cell = evidence["status"]
            if evidence["issues"]:
                cell += f" ({', '.join(evidence['issues'])})"
            if evidence["drifted_drives"]:
                cell += f" ({evidence['drifted_drives']} drives)"
            cells.append(cell)
        tape = markdown_cell(entry["tape"])
        lines.append(f"| {tape} | {entry['passed']}/{entry['drives']} passed | {cells[0]} | {cells[1]} |")
    if report["unplanned_tapes"]:
        lines.extend(["", f"Evidence for {report['unplanned_tapes']} unlisted tapes was excluded."])
    return "\n".join(lines) + "\n"


def revision(value: str) -> str:
    if not REVISION.fullmatch(value):
        raise argparse.ArgumentTypeError("expected a full Git commit SHA")
    return value


def cohort_filter(value: str) -> tuple[str, str]:
    dimension, _, match = value.partition("=")
    if dimension not in COHORTS or not match:
        raise argparse.ArgumentTypeError("expected COHORT=VALUE using a supported --group-by cohort")
    return dimension, match


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", nargs="*", type=Path, help="verdict files or directories of verdict-*.json files")
    parser.add_argument("--results", type=Path, default=OUTPUT, help="read an alternate published results index")
    parser.add_argument("--tape-root", type=Path, default=ROOT, help="directory containing the published tape paths")
    parser.add_argument("--main-commit", type=revision, help="expected revision of the current-tree replay")
    parser.add_argument("--filter", action="append", default=[], type=cohort_filter, help="require COHORT=VALUE")
    parser.add_argument("--group-by", choices=COHORTS, help="show measurements for groups of published tapes")
    parser.add_argument("--metric", choices=METRICS, action="append", help="show this measurement (repeatable)")
    parser.add_argument("--json", action="store_true", help="print a structured report")
    parser.add_argument("--summary", type=Path, help="write the Markdown rendering to this path")
    parser.add_argument("--check", choices=(*TARGETS, "both"), help="require exact evidence for the selected targets")
    args = parser.parse_args(argv)
    metrics = list(dict.fromkeys(args.metric)) if args.metric else None
    if len(dict(args.filter)) != len(args.filter):
        parser.error("repeat --filter with different cohorts")
    try:
        index = json.loads(args.results.read_text(encoding="utf-8-sig"))
        report = audit(index, read_verdicts(args.evidence), args.tape_root, args.main_commit, args.filter)
        if args.group_by:
            report["group_by"] = args.group_by
            report["groups"] = by_cohort(report["tapes"], args.group_by)
        if metrics:
            report["totals"] = {metric: report["totals"][metric] for metric in metrics}
            if args.group_by:
                report["groups"] = {
                    group: {metric: totals[metric] for metric in metrics} for group, totals in report["groups"].items()
                }
        rendered = markdown(report, args.group_by, metrics)
        if args.summary:
            args.summary.write_text(rendered, encoding="utf-8")
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(json.dumps(report, ensure_ascii=False, indent=2) if args.json else rendered, end="\n" if args.json else "")
    if args.check:
        targets = TARGETS if args.check == "both" else (args.check,)
        return int(
            not report["tapes"]
            or any(entry[target]["status"] != "exact" for entry in report["tapes"] for target in targets)
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
