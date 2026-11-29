"""Second-thousand batch (01, render pipeline): the render profiler's helpers without a browser.

scripts/render_profile.py imports Playwright only when it runs, so its case matrix, Markdown table and
before-and-after comparison are checked here on plain records.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import sys
import unittest

import helpers  # noqa: F401

from scripts import render_profile as rp


def record(server, quality="high", weather="dry", draws=300, passes=None, total_bytes=None, **extra):
    passes = passes or {"main": {"draws": draws - 60}, "shadow": {"draws": 60}}
    out = {
        "server": server,
        "quality": quality,
        "weather": weather,
        "profile": {"draw_calls": draws, "triangles": draws * 1000, "cpu_ms": {"p50": 12.5}},
        "breakdown": {"passes": passes, "top": [], "roots": []},
        "memory_estimate": None if total_bytes is None else {"total_bytes": total_bytes},
        "gl_messages": [],
        "page_errors": [],
        "gl_error": 0,
    }
    out.update(extra)
    return out


class ProfileHelpers(unittest.TestCase):
    def test_imports_without_playwright(self):
        self.assertNotIn("playwright.sync_api", sys.modules)
        self.assertTrue(callable(rp.main))

    def test_matrix_is_every_quality_in_every_weather(self):
        cases = rp.matrix_cases()
        self.assertEqual(len(cases), 12)
        self.assertEqual(len(set(cases)), 12)
        self.assertEqual({q for q, _ in cases}, {"low", "high", "ultra"})
        self.assertEqual({w for _, w in cases}, {"dry", "rain", "fog", "snow"})

    def test_parsers_reject_bad_input(self):
        self.assertEqual(rp.parse_case("ultra:fog"), ("ultra", "fog"))
        for bad in ("high", "medium:dry", "high:hail"):
            with self.assertRaises(argparse.ArgumentTypeError):
                rp.parse_case(bad)
        self.assertEqual(rp.parse_url("head=http://127.0.0.1:8322/"), ("head", "http://127.0.0.1:8322"))
        with self.assertRaises(argparse.ArgumentTypeError):
            rp.parse_url("http://127.0.0.1:8322")
        self.assertEqual(rp.parse_size("640x400"), (640, 400))
        with self.assertRaises(argparse.ArgumentTypeError):
            rp.parse_size("10x10")

    def test_errors_and_memory(self):
        clean = record("head", total_bytes=3 * 1024 * 1024)
        self.assertEqual(rp.errors(clean), [])
        self.assertEqual(rp.megabytes(clean), 3)
        self.assertIsNone(rp.megabytes(record("base")))
        dirty = record("head", gl_messages=["WebGL: INVALID_OPERATION"], gl_error=1282)
        self.assertEqual(rp.errors(dirty), ["WebGL: INVALID_OPERATION", 1282])
        self.assertIn("3 MB", rp.summary(clean))

    def test_markdown_table(self):
        rows = [
            record("base", draws=353, total_bytes=200 * 1024 * 1024),
            record(
                "head", draws=280, passes={"main": {"draws": 200}, "shadow": {"draws": 60}, "prepass": {"draws": 20}}
            ),
        ]
        table = rp.markdown_table(rows).splitlines()
        self.assertEqual(
            table[0], "| Server | Case | Draw calls | main | prepass | shadow | Triangles | GPU MB | WebGL errors |"
        )
        self.assertEqual(len(table), 4)
        self.assertEqual(table[2], "| base | High, dry | 353 | 293 | 0 | 60 | 353,000 | 200 | 0 |")
        self.assertEqual(table[3], "| head | High, dry | 280 (-73) | 200 | 20 | 60 | 280,000 | ? | 0 |")
        # Right-aligned numeric columns between the two text columns and the error count.
        self.assertTrue(table[1].startswith("|---|---|---:|"))

    def test_table_change_only_against_a_matching_base_case(self):
        rows = [record("base", draws=353), record("head", weather="rain", draws=311), record("head", draws=200)]
        table = rp.markdown_table(rows).splitlines()
        self.assertEqual(table[3].split(" | ")[2], "311", "no base case to compare with")
        self.assertEqual(table[4].split(" | ")[2], "200 (-153)")
        self.assertEqual(rp.markdown_table([]).count("\n"), 2, "just the head")

    def test_delta_lines(self):
        base = record("base", draws=353, total_bytes=100 * 1024 * 1024)
        head = record(
            "head",
            draws=280,
            passes={"main": {"draws": 220}, "shadow": {"draws": 60}},
            total_bytes=90 * 1024 * 1024,
        )
        lines = rp.delta_lines(base, head)
        self.assertEqual(lines[0], "high:dry draw calls base 353 -> head 280 (-20.7%)")
        self.assertTrue(lines[1].startswith("high:dry triangles base 353,000 -> head 280,000"))
        self.assertEqual(lines[2], "high:dry passes: main 293 -> 220")
        self.assertEqual(lines[3], "high:dry GPU memory 100.0 -> 90.0 MB (-10.0)")
        # Unchanged passes and missing memory print nothing extra.
        self.assertEqual(len(rp.delta_lines(base, record("head", draws=353))), 2)


class SeveralPoses(unittest.TestCase):
    def test_poses_pair_and_show_in_the_table(self):
        rows = [
            record("base", pose="spawn", draws=300),
            record("base", pose="pedestrian", draws=350),
            record("head", pose="spawn", draws=250),
            record("head", pose="pedestrian", draws=280),
        ]
        table = rp.markdown_table(rows).splitlines()
        self.assertIn("| base | High, dry, pedestrian | 350 |", table[3])
        self.assertIn("| head | High, dry, pedestrian | 280 (-70) |", table[5], "against the same pose")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            rp.print_deltas(rows)
        draws = [line for line in out.getvalue().splitlines() if "draw calls" in line]
        self.assertEqual(
            draws,
            ["high:dry draw calls base 300 -> head 250 (-16.7%)", "high:dry draw calls base 350 -> head 280 (-20.0%)"],
        )


class Printout(unittest.TestCase):
    def test_draw_range_only_when_frames_differ(self):
        steady = record("head", draws=250)
        steady["profile"]["draw_calls_range"] = [250, 250]
        self.assertIn(" 250 draws multi", rp.summary({**steady, "multi_draw": True}))
        varying = record("head", draws=250)
        varying["profile"]["draw_calls_range"] = [241, 250]
        self.assertIn("250 draws (241-250)", rp.summary(varying))
        self.assertIn("250 draws", rp.summary(record("base", draws=250)), "older records have no range")

    def test_largest_textures(self):
        rec = record("head", total_bytes=1)
        rec["memory_estimate"]["largest_textures"] = [
            {"name": "sign atlas", "width": 2048, "height": 256, "bytes": 2.5 * 1024 * 1024},
            {"name": "grass", "width": 512, "height": 512, "bytes": 1024 * 1024},
        ]
        self.assertEqual(rp.largest_textures(rec), ["sign atlas 2048x256 2.5 MB", "grass 512x512 1.0 MB"])
        self.assertEqual(rp.largest_textures(rec, 1), ["sign atlas 2048x256 2.5 MB"])
        self.assertEqual(rp.largest_textures(record("base")), [])


class MemoryBudget(unittest.TestCase):
    def test_only_the_last_server_counts(self):
        rows = [record("base", total_bytes=900 * 1024 * 1024), record("head", total_bytes=400 * 1024 * 1024)]
        self.assertTrue(rp.within_memory(rows, "head", 500))
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertFalse(rp.within_memory(rows, "head", 300))
        self.assertIn("head high:dry holds 400 MB, over the budget of 300 MB", out.getvalue())
        self.assertTrue(rp.within_memory([record("head")], "head", 1), "an unmeasured case passes")


if __name__ == "__main__":
    unittest.main()
