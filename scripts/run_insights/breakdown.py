"""Where the display scores went: points lost by cause, weakest measures, and the pass rate's interval."""

from math import sqrt

from . import outcomes, scores

# The weights and ramps of comfortParts and marginParts in static/js/bench/scores.js.
COMFORT = (("jerk", 0.4), ("hard brakes", 0.3), ("lateral acceleration", 0.3))
MARGIN = (("time to collision", 0.4), ("headway", 0.3), ("safety brakes", 0.3))
CAUSES = ("progress", "pace", "comfort", "margin")


def measures(row):
    """The six measures behind comfort and margin, each from 0 to 1 (1 is best)."""
    km = max(0.1, (scores._num(row.get("distance_m")) or 0) / 1000)

    def read(field, absent):
        value = scores._num(row.get(field))
        return absent if value is None else value

    return {
        "jerk": scores.ramp(read("rms_jerk", 0), 1, 6),
        "hard brakes": scores.ramp(read("hard_brakes", 0) / km, 0, 10),
        "lateral acceleration": scores.ramp(read("max_lat_accel", 0), 2, 7),
        "time to collision": scores.ramp(read("min_ttc_s", 4), 4, 1),
        "headway": scores.ramp(read("min_headway_s", 2), 2, 0.5),
        "safety brakes": scores.ramp(read("safety_brakes", 0) / km, 0, 5),
    }


def score_loss(row):
    """The points a drive lost to each cause; together they make up 100 minus its score."""
    raw = scores.raw_scores(row)
    share = raw["progress"] / 3
    return {
        "progress": 100 * (1 - raw["progress"]),
        **{cause: (100 - raw[cause]) * share for cause in CAUSES[1:]},
    }


def _finished(rows):
    return [row for row in rows if row.get("stopped") is not True]


def report_score_loss(rows):
    out = []
    for row in _finished(rows):
        loss = score_loss(row)
        out.append(
            {
                "id": row.get("id"),
                "score": scores.drive_scores(row)["score"],
                "lost": scores._round(sum(loss.values())),
                **{f"{cause}_loss": scores._round(value) for cause, value in loss.items()},
            }
        )
    return {"rows": sorted(out, key=lambda item: (-item["lost"], str(item["id"])))}


def report_measure_means(rows):
    finished = _finished(rows)
    clear = [row for row in finished if not (scores._num(row.get("collisions")) or 0) > 0]
    out = []
    # (a collision already sets the whole margin score to 0, so its drive has no margin measures)
    for weights, drives in ((COMFORT, finished), (MARGIN, clear)):
        for name, _ in weights if drives else ():
            mean = sum(measures(row)[name] for row in drives) / len(drives)
            out.append({"measure": name, "drives": len(drives), "mean": scores._round(mean, 3)})
    return {"rows": sorted(out, key=lambda item: (item["mean"], item["measure"]))}


def report_pass_interval(rows, z=1.959964):
    """The pass rate of the selected drives with its Wilson 95% interval (bench/stats.js wilsonInterval)."""
    verdicts = [outcomes.verdict(row) for row in _finished(rows)]
    passed = verdicts.count("passed")
    total = passed + verdicts.count("failed")
    if not total:
        return {"rows": [{"passed": 0, "drives": 0, "rate": None, "low": None, "high": None}]}
    rate = passed / total
    scale = 1 + z * z / total
    centre = (rate + z * z / (2 * total)) / scale
    half = z * sqrt(rate * (1 - rate) / total + z * z / (4 * total * total)) / scale
    return {
        "rows": [
            {
                "passed": passed,
                "drives": total,
                "rate": scores._round(rate, 3),
                "low": scores._round(max(0, centre - half), 3),
                "high": scores._round(min(1, centre + half), 3),
            }
        ]
    }


def report_paired_loss(left, right):
    """What moved each matched drive's score, largest change first."""
    out = []
    for before, after in zip(left, right, strict=True):
        if before.get("stopped") is True or after.get("stopped") is True:
            continue
        was, now = score_loss(before), score_loss(after)
        gain = {cause: was[cause] - now[cause] for cause in CAUSES}
        out.append(
            {
                "id": before.get("id"),
                "before": scores.drive_scores(before)["score"],
                "after": scores.drive_scores(after)["score"],
                "change": scores._round(sum(gain.values())),
                **{cause: scores._round(value) for cause, value in gain.items()},
            }
        )
    return {"rows": sorted(out, key=lambda item: (-abs(item["change"]), str(item["id"])))}


REPORTS = {
    "breakdown-score-loss": ("Points each drive lost to progress, pace, comfort and margin.", report_score_loss),
    "breakdown-measure-means": ("The measures behind comfort and margin, weakest first.", report_measure_means),
    "breakdown-pass-interval": ("The selected drives' pass rate with its 95% interval.", report_pass_interval),
}
PAIRED_REPORTS = {
    "breakdown-paired-loss": ("What moved each matched drive's score, with --compare.", report_paired_loss),
}
