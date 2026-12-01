"""Replay recovery uses the recorded driving verdict and two independently checked replay revisions."""

import gzip
import hashlib
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

import helpers  # noqa: F401

from scripts import replay_evidence as evidence
from scripts import replay_recovery as recovery

CURRENT, BEFORE, SOURCE = "a" * 40, "b" * 40, "c" * 40
TAPE = recovery.REFRESH_TAPE


class ReplayRecoveryTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.verdicts = self.root / "weekly"
        self.prior = self.root / "prior"
        self.verdicts.mkdir()
        self.prior.mkdir()
        self.row = {
            "driver": "jev",
            "recording": TAPE,
            "engine": "node v22.23.4",
            "replay_source_commit": SOURCE,
            "total": 3,
            "passed": 2,
            "failed": [{"id": "b"}],
            "drives": [{"id": drive} for drive in "abc"],
        }
        self.index = {"format": "jev-results/1", "rows": [self.row]}
        self.raw = {
            "format": "jev-model-recording/1",
            "header": {"driver": "jev", "engine": self.row["engine"], "arena": {"ids": list("abc")}},
            "results": {d: {"challenge": d, "pass": d != "b"} for d in "abc"},
            "drives": {d: {} for d in "abc"},
        }
        self.save_tape()

    def save_tape(self):
        path = self.root / self.row["recording"]
        path.parent.mkdir(parents=True, exist_ok=True)
        data = gzip.compress(json.dumps(self.raw).encode(), mtime=0)
        path.write_bytes(data)
        self.digest = hashlib.sha256(data).hexdigest()

    def record(self, target, status="Exact", detail="all 3 matched", *, earlier=False, **other):
        obs = {
            "tape": self.row["recording"],
            "target": target,
            "status": status,
            "detail": detail,
            "source_commit": SOURCE if target == "published" else BEFORE if earlier else CURRENT,
            "source_dirty": False,
            "node": "v22.23.4",
            "runner": "bench_node.mjs" if self.row.get("map") else "arena_node.mjs",
            "count": 3,
            "tape_sha256": self.digest,
            **other,
        }
        path = (self.prior if earlier else self.verdicts) / f"verdict-{target}.json"
        path.write_text(json.dumps(obs))
        return path

    def plan(self, paired=False, **select):
        report = recovery.plan(
            self.index,
            self.root,
            evidence.read_verdicts([self.verdicts]),
            CURRENT,
            previous=evidence.read_verdicts([self.prior]) if paired else None,
            previous_commit=BEFORE if paired else None,
        )
        return recovery.select(report, **select)

    def cli(self, *args):
        results = self.root / "results.json"
        results.write_text(json.dumps(self.index))
        stdout = StringIO()
        with redirect_stdout(stdout):
            result = recovery.main(
                [
                    str(self.verdicts),
                    "--main-commit",
                    CURRENT,
                    "--results",
                    str(results),
                    "--tape-root",
                    str(self.root),
                    *args,
                ]
            )
        self.assertEqual(result, 0)
        return stdout.getvalue()

    def test_tracks_each_drive_across_batches_and_preserves_its_original_verdict(self):
        self.record("published")
        self.record("main", "Drift", "a, c")
        self.record("main", "Drift", "b, c", earlier=True)
        report = self.plan(paired=True)
        self.assertEqual(report["actions"], {"verified": 1, "review-jev-refresh": 2})
        tape = report["tapes"][0]
        self.assertEqual(tape["tape_sha256"], self.digest)
        self.assertEqual(tape["source_commit"], SOURCE)
        self.assertEqual(tape["expected_drives"], 3)
        self.assertEqual(
            [(r["id"], r["recorded_pass"], r["change"]) for r in tape["drives"]],
            [("a", True, "new-drift"), ("b", False, "recovered"), ("c", True, "persistent-drift")],
        )
        self.assertIn("including 1 recorded failures", recovery.markdown(report))
        commands = recovery.replay_commands(report)
        self.assertIn(CURRENT, commands)
        self.assertIn("--only a,c", commands)
        self.assertNotIn("--record ", commands)
        self.assertEqual(self.plan(paired=True, transition="new-drift")["actions"], {"review-jev-refresh": 1})
        self.assertEqual(self.plan(paired=True, recorded="fail")["actions"], {"verified": 1})
        self.record("main", earlier=True)
        self.assertEqual(self.plan(paired=True, drive="b")["tapes"][0]["drives"][0]["change"], "stable")

    def test_archive_mismatch_or_uncertain_source_precedes_refresh(self):
        self.record("main", "Drift", "a, b")
        self.assertEqual(self.plan()["actions"], {"verify-source": 3})
        self.record("published", "Drift", "b")
        report = self.plan()
        self.assertEqual(report["actions"], {"review-jev-refresh": 1, "source-drift": 1, "verified": 1})
        archive_only = self.plan(action="source-drift")
        self.assertIn(SOURCE, recovery.replay_commands(archive_only))
        self.assertIn("--only b", recovery.replay_commands(archive_only))
        for fields, expected in (
            ({"source_commit": CURRENT}, "source_commit"),
            ({"source_dirty": True}, "source_dirty"),
            ({"tape_sha256": "e" * 64}, "tape_sha256"),
            ({"node": "v22.23.5"}, "node"),
            ({"count": 2}, "count"),
        ):
            with self.subTest(fields=fields):
                self.record("published", **fields)
                tape = self.plan()["tapes"][0]
                self.assertEqual(tape["evidence"]["published"], {"status": "stale", "issues": [expected]})
                self.assertTrue(all(r["action"] == "verify-source" for r in tape["drives"]))
        self.record("published", "Error", "private error text")
        report = self.plan()
        self.assertNotIn("private error text", json.dumps(report))
        self.assertEqual(report["tapes"][0]["drives"][0]["published"], "error")

    def test_roster_and_digest_are_checked_even_for_archived_partial_arena_publications(self):
        self.raw["header"]["arena"]["ids"].append("unfinished")
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], None)
        self.raw["header"]["arena"]["ids"].remove("b")
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "roster-mismatch")

    def test_unmeasured_main_or_comparison_never_creates_or_resolves_drift(self):
        self.record("published")
        self.record("main", "Drift", "a", earlier=True, source_commit=CURRENT)
        report = self.plan(paired=True)
        self.assertEqual(report["actions"], {"verify-current": 3})
        self.assertTrue(all(r["change"] == "unmeasured" for r in report["tapes"][0]["drives"]))
        self.record("main")
        self.assertEqual(self.plan(paired=True, transition="recovered")["actions"], {})
        self.assertEqual(self.plan(paired=True)["tapes"][0]["evidence"]["previous_main"]["issues"], ["source_commit"])

    def test_archived_provider_and_other_jev_publications_use_their_declared_revision(self):
        self.row["recording"] = "data/recordings/outside model's tape.json.gz"
        for driver in ("llm:deepseek", "jev", "submission:outside:llm:local-model"):
            with self.subTest(driver=driver):
                self.row["driver"] = driver
                self.raw["header"]["driver"] = driver.removeprefix("submission:outside:")
                self.save_tape()
                self.record("published")
                self.record("main", "Drift", "a, b")
                report = self.plan()
                self.assertEqual(report["actions"], {"use-archive": 2, "verified": 1})
                cmd = recovery.replay_commands(report)
                self.assertIn(SOURCE, cmd)
                self.assertNotIn(CURRENT, cmd)
                self.assertIn("--replay", cmd)
                self.assertIn("--only a,b", cmd)
                self.assertNotIn("--brain", cmd)

    def test_unavailable_changed_and_disagreeing_files_cannot_yield_actions(self):
        self.record("published")
        path = self.root / TAPE
        path.unlink()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "tape-unavailable")
        path.write_bytes(b"bad gzip")
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "unreadable-recording")
        self.raw["header"]["engine"] = "node v22.20.4"
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "publication-mismatch")
        self.raw["header"]["engine"] = self.row["engine"]
        self.raw["results"]["b"]["pass"] = True
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "verdict-mismatch")
        self.raw["results"]["b"]["pass"] = False
        self.raw["drives"]["a"] = {"other": []}
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["evidence"]["published"]["issues"], ["tape_sha256"])
        del self.raw["drives"]["a"]
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "roster-mismatch")
        self.assertEqual(self.plan()["actions"], {})

    def bench(self, ids):
        self.row.update(map="kitsilano", failed=[{"id": ids[1]}])
        del self.row["drives"]
        self.raw["header"].pop("arena")
        self.raw["header"]["bench"] = {"seed": 1}
        self.raw["drives"] = {drive: {} for drive in ids}
        self.raw["results"] = {drive: {"id": drive, "pass": i != 1} for i, drive in enumerate(ids)}
        self.raw["scenarios"] = {drive: {"id": drive} for drive in ids}
        self.save_tape()

    def test_legacy_benchmark_roster_is_bound_to_saved_scenarios_and_the_reported_drift(self):
        self.bench(["s1-1", "s1-2", "s1-3"])
        self.record("published")
        self.record("main", "Drift", "typo")
        report = self.plan()
        self.assertEqual(report["tapes"][0]["evidence"]["main"], {"status": "stale", "issues": ["drifted_ids"]})
        self.record("main", "Drift", "s1-2")
        self.assertEqual(self.plan(drive="s1-2")["tapes"][0]["drives"][0]["recorded_pass"], False)
        self.raw["scenarios"]["s1-3"]["id"] = "s1-9"
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "scenario-mismatch")
        del self.raw["scenarios"]["s1-3"]
        self.save_tape()
        self.assertEqual(self.plan()["tapes"][0]["artifact_issue"], "scenario-mismatch")

    def test_legacy_benchmark_cannot_replace_a_published_failure_with_a_passing_drive(self):
        self.bench(["s1-1", "s1-2", "s1-3"])
        for table in ("scenarios", "results", "drives"):
            self.raw[table]["s1-4"] = self.raw[table].pop("s1-2")
        self.raw["results"]["s1-4"] = {"id": "s1-4", "pass": True}
        self.raw["scenarios"]["s1-4"]["id"] = "s1-4"
        self.save_tape()
        self.record("published")
        self.record("main")
        report = self.plan()
        self.assertEqual(report["tapes"][0]["artifact_issue"], "roster-mismatch")
        self.assertEqual(report["actions"], {})

    def test_heldout_is_excluded_even_when_only_a_legacy_field_or_id_identifies_it(self):
        self.bench(["s1-1", "s1-2", "s1-3"])
        self.row["manifest"] = {"suite": {"kind": "bench", "config": {"heldout": True}}}
        self.assertEqual(self.plan()["tapes"], [])
        del self.row["manifest"]
        for section, field, value in [
            (self.row, "seed", "101"),
            (self.raw["header"]["bench"], "heldout", True),
            (self.raw["header"]["bench"], "seeds", ["102"]),
            (self.raw["header"], "seed", 103),
        ]:
            with self.subTest(field=field, value=value):
                old = section.get(field)
                section[field] = value
                self.save_tape()
                self.assertEqual(self.plan()["tapes"], [])
                self.assertEqual(self.plan()["excluded_heldout_tapes"], 1)
                if old is None:
                    del section[field]
                else:
                    section[field] = old
        self.raw["results"]["s101-1"] = self.raw["results"].pop("s1-1")
        self.save_tape()
        report = self.plan()
        self.assertNotIn("s101-1", json.dumps(report))
        self.assertEqual(recovery.replay_commands(report), "")

    def test_cli_summary_file_selection_and_comparison_pairing(self):
        verdict_file = self.record("published")
        self.record("main", "Drift", "b")
        summary = self.root / "summary.md"
        out = self.cli("--tape", TAPE, "--driver", "jev", "--drive", "b", "--json", "--summary", str(summary))
        self.assertEqual(json.loads(out)["actions"], {"review-jev-refresh": 1})
        self.assertIn("Review for the planned Jev recording", summary.read_text())
        self.assertIn("--only b", self.cli("--commands"))
        for existing in (verdict_file, self.root / TAPE, self.root / "results.json"):
            with self.subTest(existing=existing):
                original = existing.read_bytes()
                with self.assertRaises(SystemExit) as err, redirect_stderr(StringIO()):
                    self.cli("--summary", str(existing))
                self.assertEqual(err.exception.code, 2)
                self.assertEqual(existing.read_bytes(), original)
        for args in (
            ["--drive", "ghost"],
            ["--tape", "unknown.json.gz"],
            ["--driver", "typo"],
            ["--change", "new-drift"],
        ):
            with self.subTest(args=args), self.assertRaises(SystemExit) as err, redirect_stderr(StringIO()):
                self.cli(*args)
            self.assertEqual(err.exception.code, 2)
