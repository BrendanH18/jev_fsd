"""inspect_run.py --output, on committed runs."""

from __future__ import annotations

import gzip
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / "data/runs/20261203-233248-jev.json"


class InspectOutputTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.dir = Path(directory.name)

    def inspect(self, *args):
        command = [sys.executable, str(ROOT / "scripts/inspect_run.py"), *map(str, args)]
        return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)

    def test_writes_what_it_would_print(self):
        printed = self.inspect(RUN, "--summary").stdout
        for name, read in (
            ("out.json", Path.read_bytes),
            ("out.json.gz", lambda path: gzip.decompress(path.read_bytes())),
        ):
            target = self.dir / name
            for _ in range(2):  # (its own earlier output may be replaced)
                done = self.inspect(RUN, "--summary", "--output", target)
                self.assertEqual((done.returncode, done.stdout), (0, ""), done.stderr)
            self.assertEqual(read(target).decode(), printed)

    def test_never_replaces_a_saved_report(self):
        other = self.dir / "other.json"
        shutil.copy(ROOT / "data/runs/20261127-090850-rules.json", other)
        packed = self.dir / "packed.json.gz"
        packed.write_bytes(gzip.compress(other.read_bytes()))
        mine = self.dir / "mine.json"
        shutil.copy(RUN, mine)
        for target in (other, packed, mine):
            saved = target.read_bytes()
            done = self.inspect(mine, "--summary", "--output", target)
            self.assertIn("would overwrite a saved report", done.stderr)
            self.assertEqual(target.read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
