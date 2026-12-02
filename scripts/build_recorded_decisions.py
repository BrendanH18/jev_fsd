#!/usr/bin/env python3
"""Build the public decision summaries from the four published Arena recordings."""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

if __package__:
    from . import build_results as results
else:
    import build_results as results

FORMAT = "jev-recorded-decisions/1"
OUTPUT = results.ROOT / "static/data/recorded-decisions.json"
REPORTS = {
    "jev-guarded": ("jev", "guarded", "2026-11-11/jev-arena.json"),
    "jev-open": ("jev", "open", "2026-11-20/jev-open.json"),
    "haiku-guarded": ("llm:claude-haiku-5-5", "guarded", "2026-11-20/claude-haiku-arena.json"),
    "haiku-open": ("llm:claude-haiku-5-5", "open", "2026-11-20/claude-haiku-open.json"),
}

# Public IDs in these historical model interfaces. Only these structured choices may leave a tape.
# The response also contains raw model text, reasons, prompts and provider metadata.
CANDIDATES = set(
    """creep_to_look ease_off_for_tailgater ease_round_pothole ease_round_puddle follow_cyclist
    go_on_officer_wave hard_brake let_tailgater_pass park pass_cyclist pull_over slow_for_ball
    slow_for_ice stop_at_crosswalk stop_at_destination stop_at_line stop_before_tracks
    stop_for_crossing_guard stop_for_cyclist stop_for_flagger stop_for_oncoming stop_for_pedestrian
    stop_for_school_bus stop_for_streetcar wait_behind_van wait_for_geese wait_for_officer
    wait_for_oncoming_narrowing wait_for_parker wait_for_runner wait_short_of_junction
    wait_to_give_way wait_to_merge wait_to_park yield_to_bus yield_to_contraflow_cyclist yield_to_reversing""".split()
)
CANDIDATES.update(f"keep_lane_{speed}" for speed in ("limit", "cautious", "faster", "hold", "slow", "stop", "target"))
CANDIDATES.update(f"change_{side}_{speed}" for side in ("left", "right") for speed in ("faster", "hold"))
CANDIDATES.update(
    f"{side}_{offset}_{speed}" for side in ("left", "right") for offset in ("0.5", "1") for speed in ("target", "hold")
)
CHOICES = {
    "candidate": CANDIDATES,
    "motion": {"drive", "stop"},
    "headlights": {"high", "low"},
    "route": {"current", "alt_1", "alt_2"},
}
DISPOSITIONS = {"timeout": "timeouts", "cancelled": "cancelled", "error": "errors", "response": "responses"}


def recorded_answers(queues, driver):
    """Count occurrences within request queues. Their interleaving and local decisions aren't on tape."""
    choices = {field: Counter() for field in CHOICES}
    attempts = {"calls": 0, "responses": 0, "timeouts": 0, "cancelled": 0, "errors": 0}
    for queue in queues.values():
        if not isinstance(queue, list) or not queue:
            raise ValueError("expected a nonempty list of recorded outcomes")
        for outcome in queue:
            kinds = [kind for kind in DISPOSITIONS if kind in outcome]
            if len(kinds) != 1:
                raise ValueError("expected exactly one recorded outcome type")
            kind = kinds[0]
            attempts["calls"] += 1
            attempts[DISPOSITIONS[kind]] += 1
            if kind != "response":
                continue
            reply = outcome["response"]
            if not isinstance(reply, dict):
                continue
            fields = reply.get("answers" if driver == "jev" else "answer")
            if not isinstance(fields, dict):
                continue
            for field, allowed in CHOICES.items():
                value = fields.get("vector" if driver == "jev" and field == "candidate" else field)
                if driver == "jev":
                    value = (
                        value.get("choice")
                        if isinstance(value, dict) and value.get("type", "choice") == "choice"
                        else None
                    )
                if isinstance(value, str) and value in allowed:
                    choices[field][value] += 1
    return {**attempts, "choices": {field: dict(sorted(counts.items())) for field, counts in choices.items()}}


def publication(key, index):
    driver, track, filename = REPORTS[key]
    report = Path("data/results") / filename
    date = report.parent.name
    recording = Path("data/recordings") / f"{report.stem}-{date}.json.gz"
    matches = [row for row in index["rows"] if row.get("recording") == recording.as_posix()]
    if len(matches) != 1:
        raise ValueError(f"{recording}: expected one published results row")
    row = matches[0]
    source = results.LEGACY_REPLAY_SOURCES[recording.name]
    tape = results.read_recording(results.ROOT / recording)
    summary, reported = results.check_arena_shape(results.read_json(results.ROOT / report))
    header = tape["header"]
    arena = header["arena"]
    if not (
        {report.as_posix(), recording.as_posix()}.issubset(row["sources"])
        and row["replay_source_commit"] == source
        and row["driver"] == header["driver"] == summary["brain"] == driver
        and row["track"] == arena.get("track", "guarded") == summary.get("track", "guarded") == track
        and row["date"] == date == header["recorded_at"][:10]
        and row["engine"] == header["engine"] == summary["engine"]
        and arena["set"] == summary["set"] == "all"
        and row["suite_version"] == header.get("suite_version", results.LEGACY_SUITE)
        and tape["format"] == "jev-model-recording/1"
    ):
        raise ValueError(f"{recording}: publication, report and recording provenance disagree")

    ids = arena["ids"]
    listed = {drive["id"]: drive for drive in row["drives"]}
    expected = results.full_set_ids(row["suite_version"])
    if not (
        len(listed) == len(row["drives"]) == row["total"] == len(ids) == len(expected)
        and set(listed) == set(ids) == tape["results"].keys() == tape["drives"].keys() == expected
        and {drive["challenge"] for drive in reported} == expected
        and row["passed"] == summary["passed"]
    ):
        raise ValueError(f"{recording}: publication, report and recording drive sets disagree")
    drives = []
    for audit in reported:
        drive_id = audit["challenge"]
        result = tape["results"][drive_id]
        published = listed[drive_id]
        fields = ("challenge", "map", "pass", "failures", "time_s", "decisions", "fallbacks")
        if track == "open":
            fields += ("flagged_choices", "flagged_by_check")
        if (
            any(result[field] != audit[field] for field in fields)
            or any(published[field] != audit[field] for field in ("map", "pass", "time_s"))
            or published["map_sha"] != header["maps"][audit["map"]]
            or published.get("flagged_choices") != audit.get("flagged_choices")
        ):
            raise ValueError(f"{recording}: publication, report and recording disagree for {drive_id}")
        drives.append(
            {
                "id": drive_id,
                "map": audit["map"],
                "pass": audit["pass"],
                "failures": audit["failures"],
                "decisions": audit["decisions"],
                "fallbacks": audit["fallbacks"],
                "flagged_choices": audit.get("flagged_choices"),
                "flagged_by_check": audit.get("flagged_by_check"),
                **recorded_answers(tape["drives"][drive_id], driver),
            }
        )
    return {
        "id": key,
        "driver": driver,
        "model": row["model"],
        "engine": row["engine"],
        "track": track,
        "date": date,
        "suite_version": row["suite_version"],
        "source_commit": source,
        "recording": recording.as_posix(),
        "report": report.as_posix(),
        "drives": drives,
    }


def render():
    index = results.read_json(results.OUTPUT)
    blocks = []
    # A line per drive keeps individual evidence changes readable in git diffs.
    for key in REPORTS:
        entry = publication(key, index)
        drives = entry.pop("drives")
        metadata = json.dumps(entry, ensure_ascii=False)
        lines = ",\n".join("    " + json.dumps(drive, separators=(",", ":"), ensure_ascii=False) for drive in drives)
        blocks.append(f'  {metadata[:-1]}, "drives": [\n{lines}\n  ]}}')
    return f'{{"format":"{FORMAT}", "publications":[\n' + ",\n".join(blocks) + "\n]}\n"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="verify the committed asset against the source recordings")
    args = parser.parse_args(argv)
    try:
        text = render()
        if args.check:
            if not OUTPUT.is_file() or OUTPUT.read_bytes() != text.encode("utf-8"):
                raise ValueError("Decision summaries are stale. Run scripts/build_recorded_decisions.py to regenerate.")
        else:
            OUTPUT.parent.mkdir(parents=True, exist_ok=True)
            OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    except (OSError, KeyError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    print(f"{'Verified' if args.check else 'Wrote'} {OUTPUT.relative_to(results.ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
