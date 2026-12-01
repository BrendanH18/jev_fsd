"""The published replay evidence workflow, including the 250 cohort measurements."""

import hashlib
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

import helpers  # noqa: F401

from scripts import replay_evidence as evidence

PUBLISHED = "b" * 40
MAIN = "a" * 40
TAPE = "data/recordings/arena.json.gz"
BENCH = "data/recordings/bench.json.gz"
TAPE_BYTES = b"stored recording bytes"
DIGEST = hashlib.sha256(TAPE_BYTES).hexdigest()


def index():
    return {
        "format": "jev-results/1",
        "drivers": {"jev": {"kind": "jev"}},
        "rows": [
            {
                "driver": "jev",
                "recording": TAPE,
                "engine": "node v22.23.5",
                "total": 3,
                "passed": 1,
                "failed": [{"id": "a"}, {"id": "b"}],
                "drives": [{"id": "a"}, {"id": "b"}, {"id": "c"}],
                "suite": "open",
                "track": "open",
                "date": "2026-11-27",
                "weather": "authored per challenge",
                "replay_source_commit": PUBLISHED,
            },
            {
                "driver": "jev",
                "recording": BENCH,
                "manifest": {
                    "source_commit": PUBLISHED,
                    "engine": "node v22.23.5",
                    "engine_version": "12.4.254.21-node.34",
                    "suite_version": "v2",
                },
                "map": "kitsilano",
                "weather": "dry",
                "suite": "city",
                "suite_version": "v2",
                "total": 2,
                "passed": 2,
                "failed": [],
            },
            {"driver": "rules", "recording": None},
        ],
    }


def verdict(tape=TAPE, target="published", **values):
    return {
        "tape": tape,
        "target": target,
        "status": "Exact",
        "detail": "all drives matched",
        "runner": "arena_node.mjs" if tape == TAPE else "bench_node.mjs",
        "count": 3 if tape == TAPE else 2,
        "seconds": 2.5,
        "source_commit": PUBLISHED if target == "published" else MAIN,
        "source_dirty": False,
        "node": "v22.23.5",
        "v8": "12.4.254.21-node.34",
        "tape_sha256": DIGEST,
        **values,
    }


class ReplayEvidenceTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / TAPE).parent.mkdir(parents=True)
        for tape in (TAPE, BENCH):
            (self.root / tape).write_bytes(TAPE_BYTES)
        self.reports = self.root / "artifacts"
        self.reports.mkdir()
        self.index_path = self.root / "results.json"
        self.index_path.write_text(json.dumps(index()))

    def save(self, value, *, folder="attempt", name=None):
        directory = self.reports / folder
        directory.mkdir(exist_ok=True)
        path = directory / (name or f"verdict-{value['target']}.json")
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def audit(self, filters=None, main_commit=MAIN):
        return evidence.audit(
            index(), evidence.read_verdicts([self.reports]), self.root, main_commit, filters if filters else []
        )

    def run_cli(self, args):
        out = StringIO()
        with redirect_stdout(out):
            status = evidence.main(
                [str(self.reports), "--results", str(self.index_path), "--tape-root", str(self.root), *args]
            )
        return status, out.getvalue()

    def test_repository_index_and_no_evidence(self):
        result = evidence.audit(json.loads(evidence.OUTPUT.read_text()), {}, evidence.ROOT, None, [])
        self.assertGreater(len(result["tapes"]), 0)
        self.assertEqual(result["totals"]["published_missing_tapes"], len(result["tapes"]))
        self.assertEqual(result["totals"]["main_unverified_drives"], result["totals"]["expected_drives"])

    def test_independent_targets_and_failure_fidelity(self):
        self.save(verdict())
        self.save(verdict(target="main", status="Drift", detail="b", seconds=1))
        self.save(verdict(BENCH, status="Error", detail="private runner log", seconds=None), folder="second")
        self.save(verdict("forgotten.json.gz"), folder="old")
        result = self.audit()
        self.assertEqual(result["unplanned_tapes"], 1)
        self.assertEqual(result["totals"]["recorded_failures"], 2)
        self.assertEqual(result["totals"]["published_matched_drives"], 3)
        self.assertEqual(result["totals"]["published_matched_failure_drives"], 2)
        self.assertEqual(result["totals"]["main_matched_failure_drives"], 1)
        self.assertEqual(result["totals"]["published_measured_seconds"], 2.5)
        self.assertEqual(result["totals"]["main_matched_drives"], 2)
        self.assertEqual(result["totals"]["main_drifted_drives"], 1)
        self.assertEqual(result["totals"]["main_unverified_drives"], 2)
        self.assertEqual(result["totals"]["published_error_tapes"], 1)
        self.assertEqual(result["totals"]["main_missing_tapes"], 1)
        self.assertNotIn("private runner log", json.dumps(result))
        self.assertNotIn("drifted_ids", json.dumps(result))

    def test_clean_matching_provenance_and_tape_bytes_are_required(self):
        for changes, stale in (
            ({"source_commit": MAIN}, "source_commit"),
            ({"source_commit": None}, "source_commit"),
            ({"source_dirty": True}, "source_dirty"),
            ({"source_dirty": None}, "source_dirty"),
            ({"node": "v22.23.6"}, "node"),
            ({"v8": "12.4.1"}, "v8"),
            ({"tape_sha256": "c" * 64}, "tape_sha256"),
            ({"count": 1}, "count"),
            ({"runner": "arena_node.mjs"}, "runner"),
        ):
            with self.subTest(changes):
                self.save(verdict(BENCH, **changes))
                ben = self.audit([("map", "kitsilano")])["tapes"][0]
                self.assertEqual(ben["published"]["status"], "stale")
                self.assertEqual(ben["published"]["issues"], [stale])
                self.assertEqual(ben["published"]["unverified_drives"], 2)
        self.save(verdict(BENCH))
        (self.root / BENCH).unlink()
        self.assertEqual(self.audit([("map", "kitsilano")])["tapes"][0]["published"]["issues"], ["tape_sha256"])

    def test_partial_error_evidence_does_not_claim_fidelity(self):
        self.save(verdict(source_commit=None, source_dirty=None, node=None, v8=None, status="Error"))
        self.save(verdict(target="main"))
        summary = self.audit(main_commit=None)["totals"]
        self.assertEqual(summary["main_stale_tapes"], 1)
        self.assertEqual(summary["published_error_tapes"], 1)
        self.assertEqual(summary["published_matched_drives"], 0)

    def test_drift_ids_must_match_a_complete_published_drive_list(self):
        self.save(verdict(status="Drift", detail="unknown"))
        self.save(verdict(BENCH, status="Drift", detail="legacy"), folder="legacy")
        report = self.audit()
        arena, bench = report["tapes"]
        self.assertEqual(arena["published"]["issues"], ["drifted_ids"])
        self.assertEqual(arena["published"]["matched_drives"], 0)
        self.assertEqual(arena["published"]["unverified_drives"], 3)
        self.assertEqual(bench["published"]["status"], "drift")
        self.assertEqual(bench["published"]["matched_drives"], 1)
        self.save(verdict(), name="published.tmp").write_text("", encoding="utf-8")
        self.assertEqual(len(evidence.read_verdicts([self.reports])), 2)

    def test_legacy_drift_cannot_exceed_the_number_of_passing_drives(self):
        publication = index()
        del publication["rows"][0]["drives"]
        for detail, status, matched in [("x, y", "stale", 0), ("a, x", "drift", 1)]:
            with self.subTest(detail=detail):
                path = self.save(verdict(status="Drift", detail=detail))
                observations = evidence.read_verdicts([path])
                report = evidence.audit(publication, observations, self.root, MAIN, [])
                actual = report["tapes"][0]["published"]
                self.assertEqual(actual["status"], status)
                self.assertEqual(actual["matched_drives"], matched)
                self.assertEqual(actual["matched_failure_drives"], matched)

    def test_all_250_measurements_are_available_and_partition_counts(self):
        self.save(verdict())
        self.save(verdict(target="main"))
        self.save(verdict(BENCH, status="Drift", detail="drive-1", seconds=3), folder="benchmark")
        report = self.audit()
        self.assertEqual(report["totals"]["exact_on_both_tapes"], 1)
        names = set()
        for dimension in evidence.COHORTS:
            groups = evidence.by_cohort(report["tapes"], dimension)
            for metric in evidence.METRICS:
                names.add((dimension, metric))
                values = [totals[metric] for totals in groups.values() if totals[metric] is not None]
                self.assertEqual(round(sum(values), 1) if values else None, report["totals"][metric])
        self.assertEqual(len(names), 250)
        self.assertEqual(list(evidence.by_cohort(report["tapes"], "suite_version")), ["legacy", "v2"])
        self.assertEqual(list(evidence.by_cohort(report["tapes"], "map")), ["authored", "kitsilano"])

    def test_cli_groups_filters_and_checks(self):
        self.save(verdict())
        flags = ["--filter", "track=open", "--group-by", "driver", "--metric", "published_exact_tapes", "--check"]
        status, output = self.run_cli([*flags, "published", "--json"])
        self.assertEqual(status, 0)
        report = json.loads(output)
        self.assertEqual(report["format"], evidence.FORMAT)
        self.assertEqual(report["groups"], {"jev": {"published_exact_tapes": 1}})
        self.assertEqual(report["totals"], {"published_exact_tapes": 1})
        self.assertEqual(self.run_cli([*flags, "both"])[0], 1)
        self.assertEqual(self.run_cli(["--check", "published", "--filter", "track=unknown"])[0], 1)
        summary = self.root / "summary.md"
        status, markdown = self.run_cli(["--summary", str(summary)])
        self.assertEqual(status, 0)
        self.assertEqual(summary.read_text(), markdown)
        self.assertIn("2 published tapes, 5 recorded drives.", markdown)
        self.assertIn("1/3 passed | exact | missing", markdown)

    def test_invalid_input_and_ambiguous_verdicts(self):
        self.save(verdict(status="Drift", detail="x, x"))
        with self.assertRaisesRegex(ValueError, "invalid number of drifted drives"):
            self.audit()
        source = self.save(verdict())
        self.assertEqual(len(evidence.read_verdicts([self.reports, source])), 1)
        self.save(verdict(), folder="duplicate")
        with self.assertRaisesRegex(ValueError, "repeated verdict"):
            self.audit()
        with redirect_stderr(StringIO()) as error, self.assertRaises(SystemExit) as exit_status:
            self.run_cli([])
        self.assertEqual(exit_status.exception.code, 2)
        self.assertIn("repeated verdict", error.getvalue())

    def test_publication_rows_are_deduplicated_and_validated(self):
        publication = index()
        publication["rows"].append(publication["rows"][0].copy())
        self.assertEqual(len(evidence.read_publications(publication)), 2)
        publication["rows"][-1]["date"] = "2026-11-30"
        with self.assertRaisesRegex(ValueError, "conflicting publication rows"):
            evidence.read_publications(publication)
        publication["rows"][0]["failed"] = []
        with self.assertRaisesRegex(ValueError, "disagree with its pass count"):
            evidence.read_publications(publication)

    def test_benchmark_manifest_supplies_complete_drive_ids(self):
        publication = index()
        publication["rows"][1]["manifest"]["suite"] = {"kind": "bench", "ids": ["bench-1", "bench-2"]}
        self.assertEqual(evidence.read_publications(publication)[BENCH]["drive_ids"], {"bench-1", "bench-2"})
        publication["rows"][1]["drives"] = [{"id": "bench-1"}, {"id": "unrelated"}]
        with self.assertRaisesRegex(ValueError, "conflicting published drive IDs"):
            evidence.read_publications(publication)
