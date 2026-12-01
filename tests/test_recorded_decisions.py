"""Public decision summaries retain actual choices, drive verdicts and historical provenance."""

import json
import tempfile
import unittest
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from scripts import build_recorded_decisions as summaries


class RecordedDecisions(unittest.TestCase):
    def test_jev_counts_each_occurrence_including_repeated_identical_requests(self):
        answer = {
            "response": {
                "answers": {
                    "vector": {"type": "choice", "choice": "keep_lane_target"},
                    "headlights": {"choice": "low"},
                    "motion": {"choice": "drive", "probabilities": {"drive": 0.7, "stop": 0.3}},
                },
                "meta": {"reason": "private note"},
            }
        }
        tape = {
            "one": [answer, answer, {"timeout": True}],
            "two": [{"error": {"message": "private note"}}, {"cancelled": True}],
            "three": [{"response": {"answers": {"motion": {"choice": "stop"}, "vector": {"choice": "private"}}}}],
        }
        observed = summaries.recorded_answers(tape, "jev")
        self.assertEqual(observed["calls"], 6)
        self.assertEqual([observed[k] for k in ("responses", "timeouts", "errors", "cancelled")], [3, 1, 1, 1])
        self.assertEqual(
            observed["choices"],
            {
                "candidate": {"keep_lane_target": 2},
                "motion": {"drive": 2, "stop": 1},
                "headlights": {"low": 2},
                "route": {},
            },
        )
        self.assertNotIn("private", json.dumps(observed))

    def test_llm_uses_only_structured_answers_and_never_infers_an_execution(self):
        replies = [
            {"raw_response": True, "response": {"answer": {"candidate": "left_0.5_hold", "reason": "private"}}},
            {"response": {"answer": {"motion": "stop", "route": "alt_1"}, "content": '{"candidate":"hard_brake"}'}},
            {"response": {"invalid": "unreadable", "answer": None}},
            {"response": {"answers": {"vector": {"choice": "hard_brake"}}}},
        ]
        result = summaries.recorded_answers({"key": replies}, "llm:claude-haiku-5-5")
        self.assertEqual(result["responses"], 4)
        self.assertEqual(
            result["choices"],
            {
                "candidate": {"left_0.5_hold": 1},
                "motion": {"stop": 1},
                "headlights": {},
                "route": {"alt_1": 1},
            },
        )

    def test_ambiguous_outcomes_and_empty_queues_fail(self):
        for queue in ([], [{"timeout": True, "response": {}}], [{}]):
            with self.subTest(queue=queue), self.assertRaises(ValueError):
                summaries.recorded_answers({"key": queue}, "jev")

    def test_publication_requires_the_index_and_exact_replay_revision(self):
        with self.assertRaisesRegex(ValueError, "expected one published"):
            summaries.publication("jev-open", {"rows": []})
        index = summaries.results.read_json(summaries.results.OUTPUT)
        source = next(
            row for row in index["rows"] if row.get("recording") == "data/recordings/jev-open-2026-11-20.json.gz"
        )
        source["replay_source_commit"] = "f" * 40
        with self.assertRaisesRegex(ValueError, "provenance disagree"):
            summaries.publication("jev-open", index)

    def test_committed_summaries_match_all_248_drive_tapes(self):
        generated = summaries.render()
        self.assertEqual(generated.encode("utf-8"), summaries.OUTPUT.read_bytes())
        asset = json.loads(generated)
        self.assertEqual(asset["format"], summaries.FORMAT)
        expected = {
            # Published passes, transport outcomes, returned candidate answers, and open-track flags.
            "jev-guarded": (62, 12098, 12095, None),
            "jev-open": (62, 12205, 12201, 8),
            "haiku-guarded": (61, 11692, 11691, None),
            "haiku-open": (61, 12082, 12079, 216),
        }
        self.assertEqual({entry["id"] for entry in asset["publications"]}, set(expected))
        for publication in asset["publications"]:
            drives = publication["drives"]
            with self.subTest(publication=publication["id"]):
                self.assertEqual(len(drives), 62)
                self.assertEqual(len({drive["id"] for drive in drives}), 62)
                self.assertEqual(sum(drive["id"].startswith("road-test-") for drive in drives), 2)
                passes, calls, candidates, flags = expected[publication["id"]]
                self.assertEqual(sum(drive["pass"] for drive in drives), passes)
                self.assertEqual(sum(drive["calls"] for drive in drives), calls)
                self.assertEqual(sum(sum(drive["choices"]["candidate"].values()) for drive in drives), candidates)
                if flags is None:
                    self.assertTrue(
                        all(drive["flagged_choices"] is None and drive["flagged_by_check"] is None for drive in drives)
                    )
                else:
                    self.assertEqual(sum(drive["flagged_choices"] for drive in drives), flags)
                for drive in drives:
                    self.assertEqual(
                        drive["calls"], sum(drive[field] for field in ("responses", "timeouts", "cancelled", "errors"))
                    )
                    self.assertTrue(drive["choices"]["candidate"])
                    for field, choices in drive["choices"].items():
                        self.assertLessEqual(sum(choices.values()), drive["responses"])
                        self.assertLessEqual(set(choices), summaries.CHOICES[field])
        failed = {
            (entry["id"], d["id"]): d["failures"]
            for entry in asset["publications"]
            for d in entry["drives"]
            if not d["pass"]
        }
        self.assertEqual(
            failed,
            {
                ("haiku-open", "flagger"): ["timeout"],
                ("haiku-guarded", "on-your-bumper"): ["braked hard with a tailgater close behind"],
            },
        )

    def test_check_flags_stale_content_without_rewriting(self):
        with tempfile.TemporaryDirectory() as directory:
            stale = Path(directory, "stale.json")
            stale.write_text("{}")
            with (
                patch.object(summaries, "OUTPUT", stale),
                patch.object(summaries, "render", return_value="updated"),
                redirect_stderr(StringIO()),
            ):
                self.assertEqual(summaries.main(["--check"]), 1)
            self.assertEqual(stale.read_text(), "{}")
