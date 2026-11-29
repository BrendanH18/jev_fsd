"""Every Python command-line tool in scripts/ answers --help with its usage and exit 0, without
Playwright installed and without a server, a network or an API key."""

import subprocess
import sys
import unittest

import helpers  # noqa: F401
from helpers import ROOT

SCRIPTS = ROOT / "scripts"


def python_clis():
    """The scripts/*.py files that run as commands (the browser checks need Playwright and a server)."""
    return sorted(
        path
        for path in SCRIPTS.glob("*.py")
        if not path.name.startswith("test_") and "__main__" in path.read_text(encoding="utf-8")
    )


class HelpTests(unittest.TestCase):
    def test_every_python_cli_prints_usage(self):
        clis = python_clis()
        names = [path.name for path in clis]
        for expected in ("build_demo.py", "build_results.py", "render_looks.py", "render_profile.py", "verify_jev.py"):
            self.assertIn(expected, names)
        for path in clis:
            with self.subTest(script=path.name):
                proc = subprocess.run(
                    [sys.executable, str(path), "--help"],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
                self.assertEqual(proc.returncode, 0, proc.stderr[-500:])
                self.assertIn("usage:", proc.stdout.lower())

    def test_every_python_cli_refuses_an_unknown_option(self):
        for path in python_clis():
            with self.subTest(script=path.name):
                proc = subprocess.run(
                    [sys.executable, str(path), "--no-such-option-k2"],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
                self.assertEqual(proc.returncode, 2, (proc.stdout + proc.stderr)[-500:])
                self.assertIn("usage:", proc.stderr.lower())

    def test_render_tools_load_playwright_only_when_they_shoot(self):
        for name in ("render_looks.py", "render_profile.py"):
            source = (SCRIPTS / name).read_text(encoding="utf-8")
            top = source.split("\ndef ", 1)[0]
            self.assertNotIn("playwright", top.replace("uv run --with playwright", ""), name)


if __name__ == "__main__":
    unittest.main()
