import io
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import helpers  # noqa: F401

from jev.config import MAPS_DIR, PRESET_BBOXES
from jev.osm.fetch import cache_key
from jev.osm.pack import PACK_VERSION
from scripts import compare_maps, map_evolution


def command(*args):
    with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
        try:
            code = compare_maps.main(["--area", "toronto", "--format", "json", *args])
        except SystemExit as error:
            code = error.code
    return code, json.loads(output.getvalue()) if output.getvalue() else None, errors.getvalue()


def git(root, *args):
    return subprocess.check_output(["git", "-C", str(root), *args], text=True).strip()


class MapEvolutionTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.before = self.root / "before"
        self.after = self.root / "after"
        self.before.mkdir()
        self.after.mkdir()
        self.key = cache_key(PRESET_BBOXES["toronto"])
        self.pack = f"{self.key}.v{PACK_VERSION}.pack.json"
        self.crossings1 = f"{self.key}.crossings.v1.json"
        self.crossings2 = f"{self.key}.crossings.v2.json"
        for folder in (self.before, self.after):
            for file in (self.pack, self.crossings1):
                shutil.copyfile(MAPS_DIR / file, folder / file)

    def compare(self, *args):
        return command("--against", str(self.before), "--maps-dir", str(self.after), *args)

    def test_compares_focused_coverage_and_full_edge_snapshots_after_a_sidecar_upgrade(self):
        shutil.copyfile(MAPS_DIR / self.crossings2, self.after / self.crossings2)
        source = json.loads((self.after / self.crossings2).read_bytes())
        crossing = next(record for record in source["crossings"] if record.get("pxo"))
        code, report, errors = self.compare(
            "--edge", crossing["edge"], "--edge-detail", "--coverage", "--allow-missing-layers", "--summary"
        )
        self.assertEqual(code, 0, errors)
        item = report["maps"][0]
        self.assertNotIn("changes", item)
        pxo = item["coverage"]["pedestrian_crossover"]
        self.assertEqual(pxo["before"]["footprints"], 0)
        self.assertGreater(pxo["delta"]["footprints"], 0)
        self.assertIn(crossing["id"], {site["record"] for site in item["edge_detail"]["added_footprints"]})
        self.assertEqual(item["edge_detail"]["before"]["record"]["id"], crossing["edge"])
        self.assertTrue(item["edge_detail"]["before"]["lanes"])

    def test_marks_corrupt_preferred_layer_unknown_without_hiding_other_coverage(self):
        (self.after / self.crossings2).write_text("{}")
        code, report, errors = self.compare("--coverage", "--allow-missing-layers", "--summary")
        self.assertEqual(code, 1, errors)
        self.assertFalse(report["valid"])
        item = report["maps"][0]
        self.assertIsNone(item["coverage"]["crosswalk"]["after"])
        self.assertIsNone(item["coverage"]["crosswalk"]["delta"])
        self.assertGreater(item["coverage"]["signal"]["after"]["footprints"], 0)

    def test_missing_layers_keep_default_strictness_and_can_be_compared_as_omissions(self):
        (self.after / self.crossings1).unlink()
        code, report, errors = self.compare("--coverage", "--layer", "crossings")
        self.assertEqual(code, 1, errors)
        self.assertIsNone(report["maps"][0]["coverage"]["crosswalk"]["after"])
        self.assertNotIn("removed", report["counts"])

        code, report, errors = self.compare("--coverage", "--layer", "crossings", "--allow-missing-layers")
        self.assertEqual(code, 0, errors)
        self.assertGreater(report["counts"]["removed"], 0)
        self.assertEqual(report["maps"][0]["coverage"]["crosswalk"]["after"]["footprints"], 0)

    def test_resolves_both_git_sources_and_reads_v5_with_unrelated_checkout_environment(self):
        repo = self.root / "repo"
        repo.mkdir()
        git(repo, "init", "-q")
        data = repo / "data/maps"
        data.mkdir(parents=True)
        old_path = data / f"{self.key}.v5.pack.json"
        pack = json.loads((self.before / self.pack).read_bytes())
        pack["pack_version"] = "5"
        old_path.write_text(json.dumps(pack))
        git(repo, "add", "data")
        git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "baseline")
        revision = git(repo, "rev-parse", "HEAD")
        old_path.unlink()
        shutil.copyfile(self.before / self.pack, data / self.pack)
        git(repo, "add", "-A")
        git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "current")
        latest = git(repo, "rev-parse", "HEAD")
        (data / self.pack).write_text("local artifact differs from Git")
        unrelated = self.root / "unrelated"
        unrelated.mkdir()
        git(unrelated, "init", "-q")
        with (
            patch.object(map_evolution, "PROJECT_ROOT", repo),
            patch.dict(os.environ, {"GIT_DIR": str(unrelated / ".git"), "GIT_WORK_TREE": str(unrelated)}),
        ):
            code, report, errors = command("--against-ref", "HEAD^", "--maps-ref", "HEAD", "--layer", "pack")
        self.assertEqual(code, 0, errors)
        self.assertEqual(
            report["sources"],
            {"reference": {"kind": "git", "commit": revision}, "current": {"kind": "git", "commit": latest}},
        )
        self.assertEqual(report["counts"], {"artifact": 1})
        self.assertEqual(report["maps"][0]["reference"][0]["file"], old_path.name)
        self.assertEqual((data / self.pack).read_text(), "local artifact differs from Git")

    def test_can_pin_pack_in_mixed_saved_directory_and_reject_unknown_edge(self):
        pack = json.loads((self.before / self.pack).read_bytes())
        pack["pack_version"] = "5"
        name = f"{self.key}.v5.pack.json"
        (self.before / name).write_text(json.dumps(pack))
        code, report, errors = self.compare("--against-pack", "5", "--layer", "pack")
        self.assertEqual(code, 0, errors)
        self.assertEqual(report["maps"][0]["reference"][0]["file"], name)
        code, report, errors = self.compare("--edge-detail", "--edge", "not-a-road", "--allow-missing-layers")
        self.assertEqual(code, 1, errors)
        self.assertIn("unknown directed edge", report["maps"][0]["error"])

    def test_reports_newly_blocked_turns_at_same_clock_with_capped_examples(self):
        layer = f"{self.key}.restrictions.v1.json"
        shutil.copyfile(MAPS_DIR / layer, self.after / layer)
        code, report, errors = self.compare(
            "--layer", "pack", "--turns", "mon@15:30", "--allow-missing-layers", "--max-details", "1"
        )
        self.assertEqual(code, 0, errors)
        self.assertEqual(report["counts"], {})
        turns = report["maps"][0]["movement_changes"]
        self.assertEqual(turns["status"], "available")
        self.assertEqual(turns["clock"], "mon@15:30")
        self.assertGreater(turns["counts"]["blocked"], 1)
        example = turns["movements"][0]
        self.assertEqual(len(turns["movements"]), 1)
        self.assertFalse(example["after"]["allowed"])
        self.assertTrue(example["before"]["allowed"])
        self.assertTrue(example["after"]["restriction_ids"])

        (self.before / layer).write_text("broken")
        code, report, errors = self.compare("--layer", "pack", "--turns", "mon@15:30", "--allow-missing-layers")
        self.assertEqual(code, 1, errors)
        self.assertEqual(report["maps"][0]["movement_changes"], {"status": "unavailable", "clock": "mon@15:30"})
