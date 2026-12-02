#!/usr/bin/env python3
"""Inspect outcome measurements from four historical Arena publications offline."""

import argparse
import json
import sys
from pathlib import Path

if __package__:
    from . import build_results as results
    from .build_recorded_decisions import REPORTS
    from .run_insights import scores
else:
    import build_results as results
    from build_recorded_decisions import REPORTS
    from run_insights import scores

FORMAT = "jev-published-drive-outcomes/1"


def pace(report, drive):
    telemetry = drive.get("score_inputs") or {}
    seconds = report.get("time_s")
    distance = telemetry.get("distance_m")
    return {
        "arrived": report.get("arrived"),
        "time_s": seconds,
        "distance_m": distance,
        "route_progress": telemetry.get("progress"),
        "mean_speed_kmh": distance / seconds * 3.6 if seconds and distance is not None else None,
    }


def clearance(telemetry, field):
    if field not in telemetry:
        return {"status": "unpublished", "seconds": None}
    value = telemetry[field]
    return {"status": "no-sample" if value is None else "measured", "seconds": value}


def safety(report, drive):
    telemetry = drive.get("score_inputs") or {}
    return {
        "collisions": report.get("collisions"),
        "collisions_at_fault": report.get("at_fault"),
        "safety_brakes": report.get("safety_brakes"),
        "minimum_time_to_collision": clearance(telemetry, "min_ttc_s"),
        "minimum_headway": clearance(telemetry, "min_headway_s"),
    }


def comfort(report, drive):
    telemetry = drive.get("score_inputs") or {}
    distance = telemetry.get("distance_m")
    brakes = report.get("hard_brakes")
    return {
        "rms_jerk_mps3": telemetry.get("rms_jerk"),
        "peak_lateral_acceleration_mps2": telemetry.get("max_lat_accel"),
        "hard_brakes": brakes,
        "hard_brakes_per_km": brakes / distance * 1000 if distance and brakes is not None else None,
    }


def verdict(report, _drive):
    return {
        "pass": report["pass"],
        "audit_failures": report.get("failures"),
        "stopped": report.get("stopped"),
        "decisions": report.get("decisions"),
        "fallbacks": report.get("fallbacks"),
        "model_share": report.get("model_share"),
        "local_share": report.get("local_share"),
        "fallback_share": report.get("fallback_share"),
        "flagged_choices": report.get("flagged_choices"),
    }


def score(_report, drive):
    leaderboard = drive.get("score_inputs")
    corridor = drive.get("comparison_score_inputs")
    return {
        "formula_version": scores.SCORES_VERSION,
        "driven_corridor_method": corridor["method"] if corridor else None,
        "leaderboard": scores.drive_scores({**leaderboard, "time_s": drive["time_s"]}) if leaderboard else None,
        "driven_corridor": scores.drive_scores(corridor) if corridor else None,
    }


PROFILES = {
    "pace": ("Arrival, elapsed time, recorded route progress and distance", pace),
    "safety": ("Collisions, emergency interventions and measured following margins", safety),
    "comfort": ("Jerk, lateral acceleration and hard braking", comfort),
    "verdict": ("Audited verdict, execution and prediction flags", verdict),
    "score": ("Leaderboard and driven-corridor score components", score),
}


def validate_drive(report, drive):
    # The compact report and the leaderboard publish overlapping verdict and incident fields.
    common = results.published_drive(report)
    if any(drive.get(key) != value for key, value in common.items()):
        raise ValueError("report and leaderboard drive measurements disagree")
    leaderboard = drive.get("score_inputs")
    if leaderboard is not None:
        if not isinstance(leaderboard, dict) or not results.has_score_inputs(
            {**leaderboard, "time_s": drive["time_s"]}
        ):
            raise ValueError("invalid leaderboard score inputs")
        if "arrived" in report and leaderboard["arrived"] != report["arrived"]:
            raise ValueError("report and leaderboard score inputs disagree on arrival")
    corridor = drive.get("comparison_score_inputs")
    if corridor is not None:
        # The driven corridor changes progress and following samples, while basic motion
        # and incident telemetry stays tied to the original recording.
        results.published_drive({**(leaderboard or {}), **report, "comparison_score_inputs": corridor})


def load_evidence():
    index = results.read_json(results.OUTPUT)
    if not isinstance(index, dict) or index.get("format") != results.FORMAT:
        raise ValueError("unsupported published results format")
    expected = results.full_set_ids()
    evidence = {}
    for publication, (driver, track, filename) in REPORTS.items():
        report_path = Path("data/results") / filename
        date = report_path.parent.name
        recording = Path("data/recordings") / f"{report_path.stem}-{date}.json.gz"
        revision = results.LEGACY_REPLAY_SOURCES[recording.name]
        rows = [row for row in index["rows"] if row.get("recording") == recording.as_posix()]
        if len(rows) != 1:
            raise ValueError(f"{publication}: expected one published result for {recording}")
        row = rows[0]
        summary, drives = results.check_arena_shape(results.read_json(results.ROOT / report_path))
        if not (
            {report_path.as_posix(), recording.as_posix()}.issubset(row["sources"])
            and row["replay_source_commit"] == revision
            and row["driver"] == summary["brain"] == driver
            and row["track"] == (summary.get("track") or "guarded") == track
            and row["suite_version"] == results.LEGACY_SUITE
            and row["date"] == date
            and row["engine"] == summary["engine"]
            and summary["set"] == "all"
        ):
            raise ValueError(f"{publication}: report and leaderboard provenance disagree")
        listed = {drive["id"]: drive for drive in row["drives"]}
        if not (
            len(listed) == len(row["drives"]) == row["total"] == len(expected)
            and listed.keys() == expected == {drive["challenge"] for drive in drives}
            and row["passed"] == summary["passed"]
        ):
            raise ValueError(f"{publication}: report and leaderboard rosters disagree")
        metadata = {
            "publication": publication,
            "driver": driver,
            "track": track,
            "model": row["model"],
            "date": date,
            "suite_version": row["suite_version"],
            "engine": row["engine"],
            "source_commit": revision,
            "report": report_path.as_posix(),
            "recording": recording.as_posix(),
            "results_index": results.rel(results.OUTPUT),
        }
        corridor_source = results.rel(results.COMPARISON_SCORES / f"{report_path.stem}-{date}.json")
        if corridor_source in row["sources"]:
            metadata["driven_corridor_source"] = corridor_source
        paired = {}
        for report in drives:
            drive_id = report["challenge"]
            drive = listed[drive_id]
            try:
                validate_drive(report, drive)
            except ValueError as error:
                raise ValueError(f"{publication}/{drive_id}: {error}") from error
            paired[drive_id] = (report, drive)
        evidence[publication] = (metadata, paired)
    return evidence


def catalog(evidence):
    views = [
        f"{publication}/{drive}/{profile}"
        for publication, (_, drives) in evidence.items()
        for drive in sorted(drives)
        for profile in PROFILES
    ]
    return {
        "format": FORMAT,
        "total": len(views),
        "profiles": {key: label for key, (label, _) in PROFILES.items()},
        "views": views,
    }


def view(evidence, view_id):
    try:
        publication, drive_id, profile = view_id.split("/")
        metadata, drives = evidence[publication]
        report, drive = drives[drive_id]
        label, measure = PROFILES[profile]
    except (ValueError, KeyError):
        raise ValueError(f"Unknown outcome view {view_id!r}. Use --list to find an ID.") from None
    return {
        "format": FORMAT,
        "id": view_id,
        "profile": profile,
        "label": label,
        "drive": drive_id,
        "map": drive["map"],
        "provenance": {
            **metadata,
            "authored_version": drive.get("version"),
            "map_pack": drive.get("pack"),
            "map_fingerprint": drive.get("map_sha"),
            "driven_corridor_source": metadata.get("driven_corridor_source")
            if drive.get("comparison_score_inputs")
            else None,
        },
        "measurements": measure(report, drive),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--list", action="store_true", help="list the available view IDs and profiles as JSON")
    mode.add_argument("--view", metavar="PUBLICATION/DRIVE/PROFILE", help="read one view as JSON")
    args = parser.parse_args(argv)
    try:
        evidence = load_evidence()
        payload = catalog(evidence) if args.list else view(evidence, args.view)
        print(json.dumps(payload, indent=2, allow_nan=False))
    except (OSError, KeyError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
