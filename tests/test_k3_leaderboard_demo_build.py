"""Third-thousand batch, leaderboard and demo: what the demo build adds to its pages, its checks and its report."""

import contextlib
import io
import json
import os
import shutil
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import urlopen
from pathlib import Path
from unittest.mock import patch

from scripts import build_demo

SHA = "0123456789abcdef0123456789abcdef01234567"


def run(argv, environment=None):
    """Run the command line; returns (exit code, stdout, stderr)."""
    out, err = io.StringIO(), io.StringIO()
    code = 0
    values = {key: value for key, value in os.environ.items() if key != "GITHUB_SHA"}
    values.update(environment or {})
    with patch.dict(os.environ, values, clear=True), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            build_demo.main(argv)
        except SystemExit as stop:
            code = stop.code or 0
    return code, out.getvalue(), err.getvalue()


class BuiltDemoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.directory.cleanup)
        cls.root = Path(cls.directory.name)
        cls.site = cls.root / "site"
        code, cls.message, err = run(["--output", str(cls.site), "--commit", SHA])
        assert code == 0, err

    def copy(self):
        target = Path(tempfile.mkdtemp(dir=self.root)) / "site"
        shutil.copytree(self.site, target)
        return target

    def broken(self, change, pattern):
        site = self.copy()
        change(site)
        with self.assertRaisesRegex(ValueError, pattern):
            build_demo.verify(site)

    def edit(self, page, old, new):
        def change(site):
            text = (site / page).read_text()
            self.assertIn(old, text)
            (site / page).write_text(text.replace(old, new))

        return change

    def test_the_build_says_how_large_the_site_is(self):
        count, size = build_demo.site_size(self.site)
        self.assertEqual(
            self.message.strip(),
            f"Built 12 bundled neighbourhoods in {self.site} ({count} files, {size / 1_000_000:.1f} MB)",
        )
        code, out, _ = run(["--output", str(self.site), "--check"])
        self.assertEqual((code, out.strip()), (0, f"Verified demo in {self.site} ({count} files, {size / 1e6:.1f} MB)"))

    def test_every_page_names_its_own_address_and_title(self):
        for page in build_demo.PAGES:
            doc = build_demo.DemoPage((self.site / page).read_text())
            url = build_demo.DEMO_URL if page == "index.html" else f"{build_demo.DEMO_URL}{page}"
            self.assertEqual(doc.canonicals, [url], page)
            self.assertEqual(doc.social_urls, [url], page)
            self.assertEqual(doc.social_titles, [build_demo.PAGE_TITLES[page]], page)
        self.assertEqual(len(set(build_demo.PAGE_TITLES.values())), len(build_demo.PAGES))
        self.assertEqual(set(build_demo.PAGE_TITLES), set(build_demo.PAGES))

    def test_pages_carry_the_commit_they_were_built_from(self):
        for page in build_demo.PAGES:
            self.assertIn(f'<meta name="jev-commit" content="{SHA}">', (self.site / page).read_text(), page)
        self.assertEqual(build_demo.report(self.site)["commit"], SHA)
        self.broken(self.edit("results.html", SHA, "f" * 40), "disagree about the commit")
        self.broken(
            lambda site: [self.edit(page, SHA, "main")(site) for page in build_demo.PAGES],
            "one full commit hash",
        )

    def test_a_build_without_a_commit_names_none(self):
        source = (build_demo.ROOT / "static/results.html").read_text()
        self.assertNotIn("jev-commit", build_demo.render_page(source, "results.html", 12))
        self.assertIn(f'content="{SHA}"', build_demo.render_page(source, "results.html", 12, SHA))
        self.assertIsNone(build_demo.build_commit(None))
        self.assertIsNone(build_demo.build_commit(""))
        self.assertEqual(build_demo.build_commit(SHA), SHA)
        for bad in ("main", SHA[:12], SHA.upper(), f"{SHA}0"):
            with self.assertRaises(ValueError):
                build_demo.build_commit(bad)

    def test_the_commit_comes_from_the_flag_or_the_ci_environment(self):
        calls = []
        with patch.object(build_demo, "build", lambda *args: calls.append(args)):
            run(["--output", "out"])
            run(["--output", "out"], {"GITHUB_SHA": SHA})
            run(["--output", "out"], {"GITHUB_SHA": "not-a-hash"})
            run(["--output", "out", "--commit", "a" * 40], {"GITHUB_SHA": SHA})
            run(["--output", "out", "--max-total-bytes", "5"])
        self.assertEqual(
            [(commit, limit) for _, commit, limit in calls],
            [(None, None), (SHA, None), (None, None), ("a" * 40, None), (None, 5)],
        )
        code, _, err = run(["--output", "out", "--commit", "main"])
        self.assertEqual(code, 2)
        self.assertIn("full 40-character commit hash", err)
        code, _, err = run(["--output", str(self.site), "--check", "--commit", SHA])
        self.assertEqual(code, 2)
        self.assertIn("--commit applies to a build only", err)

    def test_verify_checks_what_every_page_needs(self):
        self.broken(self.edit("bench.html", '<html lang="en"', "<html"), "must state its language")
        self.broken(self.edit("arena.html", "width=device-width", "width=980"), "viewport sized to the device")
        self.broken(self.edit("results.html", "<title>", "<title></title><title>"), "needs a title")
        self.broken(
            self.edit("results.html", 'rel="canonical" href="', 'rel="canonical" href="https://example.test/'),
            "published address",
        )
        self.broken(
            self.edit("bench.html", build_demo.PAGE_TITLES["bench.html"], "OpenStreetDrive"), "own title for sharing"
        )

    def test_site_files_for_crawlers_and_missing_pages(self):
        sitemap = (self.site / "sitemap.xml").read_text()
        for page in build_demo.PAGES:
            address = build_demo.DEMO_URL if page == "index.html" else f"{build_demo.DEMO_URL}{page}"
            self.assertIn(f"<loc>{address}</loc>", sitemap)
        self.assertEqual(sitemap.count("<url>"), len(build_demo.PAGES))
        self.assertEqual(
            (self.site / "robots.txt").read_text(),
            f"User-agent: *\nAllow: /\nSitemap: {build_demo.DEMO_URL}sitemap.xml\n",
        )
        missing = (self.site / "404.html").read_text()
        self.assertIn('<meta name="robots" content="noindex">', missing)
        self.assertIn('lang="en"', missing)
        self.assertIn(f'href="{build_demo.DEMO_URL}results.html"', missing)
        # (served from any depth, so nothing in it is a relative address)
        self.assertNotIn('href="./', missing)
        self.assertNotIn("src=", missing)
        self.broken(lambda site: (site / "robots.txt").unlink(), "Missing or changed generated file: robots.txt")
        self.broken(
            lambda site: (site / "404.html").write_text("<p>gone</p>"), "Missing or changed generated file: 404.html"
        )

    def test_the_preview_serves_the_site_at_its_project_path(self):
        server = build_demo.demo_server(self.site, 0)
        self.addCleanup(server.server_close)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        root = f"http://127.0.0.1:{server.server_port}"
        with urlopen(f"{root}/", timeout=10) as response:
            self.assertEqual(response.url, f"{root}/OpenStreetDrive/")
            self.assertEqual(response.read(), (self.site / "index.html").read_bytes())
        with urlopen(f"{root}/OpenStreetDrive/demo-data/results.json?x=1", timeout=10) as response:
            self.assertEqual(response.read(), (self.site / "demo-data/results.json").read_bytes())
        # (a missing file, a directory without a page, an address outside the project path and a way out of it)
        for path in ("OpenStreetDrive/nope", "OpenStreetDrive/js/", "results.html", "OpenStreetDrive/../../site"):
            with self.subTest(path=path), self.assertRaises(HTTPError) as refused:
                urlopen(f"{root}/{path}", timeout=10)
            self.assertEqual(refused.exception.code, 404)
            self.assertEqual(refused.exception.read(), (self.site / "404.html").read_bytes())
            refused.exception.close()
        code, _, err = run(["--serve", "--output", str(self.root / "nothing")])
        self.assertEqual(code, 1, err)

    def test_size_limits(self):
        with patch.object(build_demo, "MAX_FILE_BYTES", 1000):
            with self.assertRaisesRegex(ValueError, r"is \d+ bytes, over GitHub's 100 MB limit for one file"):
                build_demo.verify(self.site)
        with patch.object(build_demo, "MAX_SITE_BYTES", 1000):
            with self.assertRaisesRegex(ValueError, r"over the 1 GB a GitHub Pages site may hold"):
                build_demo.verify(self.site)
        _, size = build_demo.site_size(self.site)
        build_demo.check_budget(self.site, size)
        build_demo.check_budget(self.site, None)
        with self.assertRaisesRegex(ValueError, rf"The demo is {size} bytes, 1 over the budget of {size - 1}"):
            build_demo.check_budget(self.site, size - 1)

    def test_budget_on_the_command_line(self):
        _, size = build_demo.site_size(self.site)
        code, _, err = run(["--output", str(self.site), "--check", "--max-total-bytes", str(size - 1)])
        self.assertEqual(code, 1)
        self.assertIn("over the budget", err)
        code, _, _ = run(["--output", str(self.site), "--check", "--max-total-bytes", str(size)])
        self.assertEqual(code, 0)
        code, _, err = run(["--output", str(self.site), "--report", "--max-total-bytes", "10"])
        self.assertEqual(code, 1)
        code, _, err = run(["--output", str(self.site), "--check", "--max-total-bytes", "0"])
        self.assertEqual(code, 2)
        self.assertIn("positive number of bytes", err)
        # A build over its budget leaves no output behind.
        target = self.root / "over-budget"
        code, _, err = run(["--output", str(target), "--max-total-bytes", "10"])
        self.assertEqual(code, 1)
        self.assertIn("over the budget of 10", err)
        self.assertFalse(target.exists())

    def test_report_describes_the_leaderboard_and_the_weight(self):
        report = build_demo.report(self.site)
        results = json.loads((build_demo.ROOT / "data/results.json").read_text())
        board = report["leaderboard"]
        self.assertEqual(board["rows"], len(results["rows"]))
        self.assertEqual(board["drivers"], len(results["drivers"]))
        self.assertEqual(board["maps"], len(results["maps"]))
        self.assertEqual(board["newest_date"], max(row["date"] for row in results["rows"]))
        self.assertEqual(
            board["suite_versions"], sorted({row.get("suite_version") or "legacy" for row in results["rows"]})
        )
        self.assertEqual(
            board["recordings"], len({row["recording"] for row in results["rows"] if row.get("recording")})
        )

        folders = report["by_directory"]
        self.assertEqual(sum(entry["files"] for entry in folders.values()), report["files"])
        self.assertEqual(sum(entry["bytes"] for entry in folders.values()), report["total_bytes"])
        sizes = [entry["bytes"] for entry in folders.values()]
        self.assertEqual(sizes, sorted(sizes, reverse=True))
        self.assertIn("(root)", folders)
        self.assertIn("demo-data", folders)

        weights = {entry["page"]: entry for entry in report["page_weights"]}
        self.assertEqual(list(weights), list(build_demo.PAGES))
        for page, entry in weights.items():
            self.assertEqual(entry["html_bytes"], (self.site / page).stat().st_size)
            self.assertGreater(entry["modules"], 0)
            self.assertGreater(entry["module_bytes"], 0)
            self.assertGreater(entry["style_bytes"], 0)
            self.assertGreaterEqual(entry["lazy_modules"], 0)
        # The app page starts from a small entry and loads the simulation lazily.
        self.assertGreater(weights["index.html"]["lazy_modules"], weights["index.html"]["modules"])

        self.assertEqual(report["unreachable_modules"], sorted(report["unreachable_modules"]))
        self.assertTrue(all(name.startswith("js/") and name.endswith(".js") for name in report["unreachable_modules"]))
        self.assertNotIn("js/ui/results.js", report["unreachable_modules"])
        self.assertNotIn("js/lab/results-stats.js", report["unreachable_modules"])

    def test_an_unreached_module_is_reported(self):
        site = self.copy()
        (site / "js/lab/never-imported.js").write_text("export const unused = 1;\n")
        self.assertIn("js/lab/never-imported.js", build_demo.unreachable_modules(site))


if __name__ == "__main__":
    unittest.main()
