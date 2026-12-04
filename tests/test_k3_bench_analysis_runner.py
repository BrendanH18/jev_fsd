"""bench_node.mjs's selection and stop options, driving one short route against a local server."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(shutil.which("node") or os.environ.get("JEV_REQUIRE_NODE"), "needs node")
class BenchRunnerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            cls.port = str(probe.getsockname()[1])
        env = {**os.environ, "PORT": cls.port}
        quiet = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
        cls.server = subprocess.Popen([sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env, **quiet)
        cls.addClassCleanup(cls.server.wait)
        cls.addClassCleanup(cls.server.terminate)
        deadline = time.monotonic() + 30
        while True:
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{cls.port}/", timeout=5).close()
                return
            except OSError:
                if time.monotonic() > deadline or cls.server.poll() is not None:
                    raise
                time.sleep(0.2)

    def bench(self, *args):
        command = ["node", "--experimental-default-type=module", "scripts/bench_node.mjs", "--port", self.port, *args]
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)

    def test_list_formats(self):
        listed = self.bench("--list", "--list-format", "csv", "--match", "s1-[1-4]", "--order", "longest")
        self.assertEqual(listed.returncode, 0, listed.stderr)
        header, *rows = listed.stdout.splitlines()
        self.assertEqual(header, "id,length_m,signals,stops,lefts,rights")
        lengths = [int(row.split(",")[1]) for row in rows]
        self.assertEqual(len(rows), 4)
        self.assertEqual(lengths, sorted(lengths, reverse=True))
        markdown = self.bench("--list", "--list-format", "markdown", "--limit", "3").stdout
        self.assertIn("3 routes ·", markdown)

    def test_time_limit_score_limit_and_score_breakdown(self):
        with tempfile.TemporaryDirectory() as directory:
            report = Path(directory) / "run.json"
            run = self.bench(
                *("--order", "shortest", "--limit", "3", "--npcs", "0", "--max-minutes", "0.01"),
                *("--min-score", "100", "--score-breakdown", "--json", str(report)),
            )
            self.assertTrue(report.exists(), run.stderr)
            saved = json.loads(report.read_text())
        # (the first route always runs; the second was not started, and the report says why)
        self.assertEqual(len(saved["results"]), 1, run.stderr)
        self.assertIn("--max-minutes", saved["stopped"])
        planned = self.bench("--list", "--list-format", "csv", "--order", "shortest", "--limit", "1").stdout
        self.assertEqual(saved["results"][0]["id"], planned.splitlines()[1].split(",")[0])
        self.assertEqual(run.returncode, 1)
        self.assertIn("is below --min-score 100", run.stderr)
        self.assertIn("times real time", run.stdout)
        self.assertIn("score distribution:", run.stdout)

    def test_held_out_routes_are_never_singled_out(self):
        """Nor diagnosed, whether the suite is held out by its option or by its seed."""
        refused = (
            ("--match", "s101-2"),
            ("--order", "longest"),
            ("--score-breakdown",),
            ("--max-failures", "1"),
            ("--max-minutes", "1"),
        )
        for suite in (("--heldout", "1"), ("--seed", "101")):
            for option in refused:
                with self.subTest(suite=suite, option=option):
                    run = self.bench(*suite, *option)
                    self.assertEqual(run.returncode, 1)
                    self.assertIn("held-out", run.stderr.lower())
                    self.assertNotIn("s101-", run.stdout + run.stderr)
        self.assertEqual(self.bench("--list", "--seed", "101", "--count", "2").returncode, 0)


if __name__ == "__main__":
    unittest.main()
