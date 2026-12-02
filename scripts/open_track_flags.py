#!/usr/bin/env python3
"""Compare open-track prediction flags on the published Jev and Claude Haiku drives."""

import argparse
import json
from collections import Counter

if __package__:
    from . import build_recorded_decisions as recorded
    from . import build_results as results
else:
    import build_recorded_decisions as recorded
    import build_results as results

FORMAT = "jev-open-track-flags/1"
PUBLICATIONS = ("jev-open", "haiku-open")
EXPOSURE = "docs/validation/open-track-flag-exposure-2026-11-21.md"
# The checks observed in the two 20 November recordings, as listed in EXPOSURE.
CHECKS = (
    "blocks_junction",
    "blocks_parking_car",
    "crosses_in_front_of_train",
    "drives_into_geese",
    "enters_unseen_junction",
    "fails_to_yield",
    "fails_to_yield_to_contraflow_cyclist",
    "fails_to_yield_to_cyclist",
    "fails_to_yield_to_oncoming",
    "fails_to_yield_to_pedestrian",
    "no_room_to_go_round",
    "passes_car_stopped_at_crosswalk",
    "passes_cyclist_too_close",
    "passes_reversing_vehicle_too_close",
    "passes_stopped_school_bus",
    "passes_streetcar_doors",
    "runs_flagger_stop",
    "runs_red",
    "runs_stop",
    "visibility_stopping_distance",
)
METADATA = ("driver", "model", "engine", "track", "date", "suite_version", "source_commit", "report", "recording")


def load_publications(asset):
    if asset.get("format") != recorded.FORMAT:
        raise ValueError("expected the published recorded-decision asset")
    roster = results.full_set_ids()
    publications = {}
    checks_seen = set()
    for entry in asset["publications"]:
        publication = entry["id"]
        if publication not in PUBLICATIONS:
            continue
        driver, track, report = recorded.REPORTS[publication]
        if (
            publication in publications
            or entry["driver"] != driver
            or entry["track"] != track
            or entry["suite_version"] != results.LEGACY_SUITE
            or entry["report"] != f"data/results/{report}"
        ):
            raise ValueError(f"unexpected publication metadata for {publication}")
        drives = {drive["id"]: drive for drive in entry["drives"]}
        if len(drives) != len(entry["drives"]) or drives.keys() != roster:
            raise ValueError(f"unexpected drive roster for {publication}")
        for drive_id, drive in drives.items():
            counts = drive.get("flagged_by_check")
            if (
                not isinstance(counts, dict)
                or set(counts).difference(CHECKS)
                or not all(results.nonnegative_integer(n) and n > 0 for n in counts.values())
                or not results.nonnegative_integer(drive.get("decisions"))
                or not results.nonnegative_integer(drive.get("flagged_choices"))
                or sum(counts.values()) != drive["flagged_choices"]
                or drive["flagged_choices"] > drive["decisions"]
            ):
                raise ValueError(f"invalid flags for {publication}/{drive_id}")
            checks_seen.update(counts)
        publications[publication] = ({field: entry[field] for field in METADATA}, drives)

    if set(publications) != set(PUBLICATIONS) or checks_seen != set(CHECKS):
        raise ValueError("the historical open-track panel is incomplete")
    first, second = (publications[key][1] for key in PUBLICATIONS)
    if any(first[key]["map"] != second[key]["map"] for key in roster):
        raise ValueError("the historical open-track drive maps disagree")
    return publications


def catalog(publications):
    drives = sorted(publications[PUBLICATIONS[0]][1])
    return {
        **{f"drive/{drive}/{check}": ("drive", drive, check) for drive in drives for check in CHECKS},
        **{
            f"publication/{publication}/{check}": ("publication", publication, check)
            for publication in PUBLICATIONS
            for check in CHECKS
        },
    }


def flag_metrics(drive, check):
    decisions = drive["decisions"]
    chosen = drive["flagged_by_check"].get(check, 0)
    return {
        "flags_for_check": chosen,
        "flags_for_all_checks": drive["flagged_choices"],
        "decisions": decisions,
        "flags_for_check_per_1000_decisions": chosen * 1000 / decisions if decisions else None,
    }


def view(publications, selection):
    scope, target, check = selection
    report = {"format": FORMAT, "scope": scope, "target": target, "check": check, "exposure_reference": EXPOSURE}
    if scope == "drive":
        report["drives"] = {}
        for key in PUBLICATIONS:
            source, drives = publications[key]
            drive = drives[target]
            report["drives"][key] = {
                "source": source,
                "map": drive["map"],
                "pass": drive["pass"],
                "failures": drive["failures"],
                **flag_metrics(drive, check),
            }
        return report

    source, drives = publications[target]
    counts = Counter()
    affected = []
    for drive_id, drive in sorted(drives.items()):
        metrics = flag_metrics(drive, check)
        for field in ("flags_for_check", "flags_for_all_checks", "decisions"):
            counts[field] += metrics[field]
        if metrics["flags_for_check"]:
            affected.append({"drive": drive_id, "pass": drive["pass"], **metrics})
    decisions = counts["decisions"]
    return {
        **report,
        "source": source,
        "drives_observed": len(drives),
        "drives_with_flags_for_check": len(affected),
        **counts,
        "flags_for_check_per_1000_decisions": counts["flags_for_check"] * 1000 / decisions if decisions else None,
        "affected_drives": affected,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--list", action="store_true", help="list view IDs as JSON")
    action.add_argument("--view", metavar="ID", help="show one view from the catalog as JSON")
    args = parser.parse_args(argv)
    try:
        publications = load_publications(results.read_json(recorded.OUTPUT))
        choices = catalog(publications)
        if args.list:
            output = {"format": FORMAT, "total": len(choices), "views": list(choices)}
        elif args.view not in choices:
            raise ValueError(f"unknown view {args.view!r}. Use --list to see valid IDs.")
        else:
            output = {"id": args.view, **view(publications, choices[args.view])}
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(output, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
