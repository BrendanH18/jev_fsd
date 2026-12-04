"""Third-thousand batch (08, render): the render tools' helpers without a browser.

scripts/render_looks.py and scripts/render_profile.py import Playwright only when they shoot, so their
argument parsing, manifest, contact sheet, CSV, budgets and inspection lines are checked on plain data.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import sys
import unittest

import helpers  # noqa: F401

from scripts import render_looks as rl
from scripts import render_profile as rp


def profile_record(server, quality="high", weather="dry", draws=300, passes=None, **extra):
    passes = passes or {"main": {"draws": draws - 60}, "shadow": {"draws": 60}}
    out = {
        "server": server,
        "quality": quality,
        "weather": weather,
        "pose": "spawn",
        "profile": {"draw_calls": draws, "triangles": draws * 1000, "cpu_ms": {"p50": 12.5}},
        "breakdown": {"passes": passes, "top": [], "roots": []},
        "memory_estimate": {"total_bytes": 200 * 1024 * 1024},
        "gl_messages": [],
        "page_errors": [],
        "gl_error": 0,
    }
    out.update(extra)
    return out


def shot(time="noon", weather="dry", ok=True, **extra):
    out = {
        "path": f"looks/{time}-{weather}.png",
        "time": time,
        "weather": weather,
        "ok": ok,
        "ms": 41.6,
        "calls": 212.0,
    }
    out.update(extra)
    return out


def looks_args(*argv):
    """Parse render_looks.py's camera options from a command line."""
    parser = argparse.ArgumentParser()
    parser.add_argument("--orbit-view")
    parser.add_argument("--heading-up", action="store_true")
    parser.add_argument("--chase-distance", type=float)
    parser.add_argument("--detail-scale", type=float)
    parser.add_argument("--shots")
    return parser.parse_args(argv)


def run_main(module, *argv):
    out = io.StringIO()
    saved = sys.argv
    sys.argv = [module.__name__, *argv]
    code = 0
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            module.main()
    except SystemExit as stop:
        code = stop.code
    finally:
        sys.argv = saved
    return code, out.getvalue()


class RenderLooks(unittest.TestCase):
    def test_the_rear_and_wheel_views_and_the_orbit_places_can_be_asked_for(self):
        self.assertIn("rear", rl.CAMERAS)
        self.assertIn("wheel", rl.CAMERAS)
        self.assertEqual(rl.CAMERAS[:6], ("chase", "hood", "top", "far", "orbit", "cinematic"))
        self.assertIn("front-quarter", rl.ORBIT_VIEWS)
        code, _ = run_main(rl, "--camera", "submarine", "--list")
        self.assertEqual(code, 2)

    def test_camera_options_reach_the_page_as_the_view_takes_them(self):
        options = rl.camera_options(
            looks_args("--orbit-view", "left", "--heading-up", "--chase-distance", "1.4", "--shots", "aerial, hero,")
        )
        self.assertEqual(
            options,
            {
                "orbitView": "left",
                "headingUp": True,
                "chaseDistance": 1.4,
                "detailScale": None,
                "shots": ["aerial", "hero"],
            },
        )
        plain = rl.camera_options(looks_args())
        self.assertEqual(plain["shots"], None)
        self.assertFalse(plain["headingUp"])
        with self.assertRaises(SystemExit) as stop:
            rl.camera_options(looks_args("--chase-distance", "5"))
        self.assertIn("0.6 to 1.8", str(stop.exception))
        with self.assertRaises(SystemExit) as stop:
            rl.camera_options(looks_args("--detail-scale", "0"))
        self.assertIn("0.25 to 4", str(stop.exception))

    def test_a_size_must_be_two_positive_whole_numbers(self):
        self.assertEqual(rl.parse_size("720x450"), (720, 450))
        self.assertEqual(rl.parse_size("390X844"), (390, 844))
        for bad in ("0x450", "720x-1", "720", "wide", "7x8x9"):
            with self.assertRaises(SystemExit, msg=bad):
                rl.parse_size(bad)
        with self.assertRaises(SystemExit) as stop:
            rl.parse_size("0x0")
        self.assertIn("at least 1", str(stop.exception))

    def test_a_look_named_twice_is_shot_once(self):
        self.assertEqual(
            rl.parse_looks("noon:dry, night:rain,noon:dry"),
            [("noon", "dry"), ("night", "rain")],
        )
        self.assertEqual(len(rl.parse_looks(rl.DEFAULT_LOOKS)), 8)

    def test_list_prints_the_looks_and_shoots_nothing(self):
        code, out = run_main(rl, "--list", "--looks", "dawn:fog,night:snow")
        self.assertIn(code, (0, None))
        self.assertEqual(out.split(), ["dawn:fog", "night:snow"])
        # bad arguments are still refused before the list
        code, _ = run_main(rl, "--list", "--size", "0x0")
        self.assertNotIn(code, (0, None))

    def test_the_manifest_records_each_shot_with_its_camera_and_preset(self):
        camera = {"mode": "far", "position": [1, 2, 17], "fov": 58}
        records = [
            shot(camera=camera, quality={"quality": "high"}, inspection={"errors": 0, "warnings": 2, "counts": {}}),
            shot("night", "rain", ok=False, error="timed out"),
        ]
        data = rl.manifest(records, {"quality": "high", "size": [720, 450]})
        self.assertEqual(data["settings"]["size"], [720, 450])
        first, second = data["shots"]
        self.assertEqual(first["file"], "noon-dry.png")
        self.assertEqual(first["camera"], camera)
        self.assertEqual(first["draw_calls"], 212.0)
        self.assertEqual(first["inspection"]["warnings"], 2)
        self.assertIsNone(first["error"])
        self.assertEqual((second["ok"], second["error"], second["camera"]), (False, "timed out", None))
        import json

        self.assertEqual(json.loads(json.dumps(data))["shots"][1]["weather"], "rain")

    def test_the_contact_sheet_shows_every_shot_and_names_the_failed_ones(self):
        page = rl.contact_sheet([shot(), shot("night", "rain", ok=False, error="<timed out>")], title="Looks <before>")
        self.assertTrue(page.startswith("<!doctype html>"))
        self.assertIn('<html lang="en">', page)
        self.assertIn("<title>Looks &lt;before&gt;</title>", page)
        self.assertIn('<img src="noon-dry.png" alt="noon dry" loading="lazy">', page)
        self.assertIn("42 ms, 212 draws", page)
        self.assertIn("&lt;timed out&gt;", page)
        self.assertNotIn('src="night-rain.png"', page)
        self.assertEqual(page.count("<figure>"), 2)

    def test_scene_inspection_errors_fail_a_look(self):
        self.assertEqual(rl.shot_status({"glError": False, "inspection": None}, []), (True, "ok"))
        self.assertEqual(
            rl.shot_status({"glError": False, "inspection": {"errors": 0, "warnings": 3, "counts": {}}}, []),
            (True, "ok"),
        )
        ok, status = rl.shot_status(
            {"glError": False, "inspection": {"errors": 2, "warnings": 0, "counts": {"nan_transform": 2}}},
            [],
        )
        self.assertFalse(ok)
        self.assertIn("scene inspection: 2 errors", status)
        self.assertEqual(rl.shot_status({"glError": True, "inspection": None}, []), (False, "WebGL error"))
        ok, status = rl.shot_status({"glError": False, "inspection": None}, ["THREE.WebGLProgram: failed"])
        self.assertFalse(ok)
        self.assertIn("page errors:", status)


class RenderProfile(unittest.TestCase):
    def test_csv_has_a_row_a_case_and_a_column_a_pass(self):
        records = [
            profile_record("base"),
            profile_record(
                "head",
                weather="rain",
                draws=280,
                passes={"main": {"draws": 180}, "mirror": {"draws": 100}},
                inspection={"errors": 0, "warnings": 4, "notes": 1, "meshes": 9},
            ),
        ]
        lines = rp.csv_rows(records)
        header = lines[0].split(",")
        self.assertEqual(header[:5], ["server", "quality", "weather", "pose", "draw_calls"])
        self.assertEqual(header[-3:], ["main_draws", "mirror_draws", "shadow_draws"])
        base = dict(zip(header, lines[1].split(","), strict=True))
        head = dict(zip(header, lines[2].split(","), strict=True))
        self.assertEqual((base["draw_calls"], base["shadow_draws"], base["mirror_draws"]), ("300", "60", "0"))
        self.assertEqual((head["weather"], head["mirror_draws"], head["inspection_warnings"]), ("rain", "100", "4"))
        self.assertEqual(base["inspection_errors"], "")
        self.assertEqual(base["gpu_memory_mb"], "200.0")
        self.assertEqual(base["cpu_ms_p50"], "12.50")
        self.assertEqual(rp.csv_rows([])[0].split(",")[0], "server")

    def test_a_pass_can_be_given_its_own_draw_budget(self):
        self.assertEqual(rp.parse_pass_budget("shadow=90"), ("shadow", 90))
        for bad in ("shadow", "=90", "shadow=many", "shadow=-1"):
            with self.assertRaises(argparse.ArgumentTypeError, msg=bad):
                rp.parse_pass_budget(bad)
        records = [profile_record("base"), profile_record("head"), profile_record("head", weather="rain")]
        lines = rp.over_pass_budgets(records, "head", [("shadow", 50), ("main", 500), ("mirror", 0)])
        self.assertEqual(len(lines), 2, "both of head's cases, not base's")
        self.assertIn("head high:dry shadow pass submits 60 draw calls, over its budget of 50", lines[0])
        self.assertEqual(rp.over_pass_budgets(records, "head", [("shadow", 60)]), [])
        self.assertEqual(rp.over_pass_budgets(records, "head", []), [])

    def test_a_rise_in_draw_calls_over_the_allowance_is_a_regression(self):
        records = [
            profile_record("base", draws=200),
            profile_record("head", draws=209),
            profile_record("base", weather="rain", draws=300),
            profile_record("head", weather="rain", draws=330),
        ]
        lines = rp.regressions(records, 5)
        self.assertEqual(len(lines), 1)
        self.assertIn("high:rain draw calls rose 10.0% from base (300) to head (330), over the 5% allowed", lines[0])
        self.assertEqual(rp.regressions(records, 10), [], "exactly the allowance passes")
        self.assertEqual(len(rp.regressions(records, 4)), 2)
        self.assertEqual(rp.regressions([profile_record("only")], 0), [])
        self.assertEqual(rp.regressions(list(reversed(records)), 5), [], "a fall is no regression")

    def test_the_inspection_verdict_is_printed_with_its_first_issues(self):
        self.assertEqual(rp.inspection_lines(profile_record("head")), [])
        inspection = {
            "errors": 1,
            "warnings": 1,
            "notes": 1,
            "meshes": 1500,
            "issues": [
                {"level": "error", "code": "nan_transform", "object": "Roads / Sign", "detail": "world matrix"},
                {"level": "note", "code": "never_culled", "object": "Halo", "detail": "drawn in every pass"},
                {"level": "error", "code": "cascade_lights", "object": None, "detail": "4 lights"},
            ],
        }
        lines = rp.inspection_lines(profile_record("head", inspection=inspection))
        self.assertEqual(lines[0], "    inspection: 1 errors, 1 warnings, 1 notes in 1500 meshes")
        self.assertEqual(lines[1], "      error nan_transform Roads / Sign: world matrix")
        self.assertEqual(lines[2], "      error cascade_lights: 4 lights")
        self.assertEqual(len(lines), 3, "notes are counted, not listed")

    def test_each_camera_is_listed_with_its_cost_cheapest_first(self):
        self.assertEqual(rp.camera_lines(profile_record("head")), [])
        cameras = [
            {"mode": "chase", "draw_calls": 211, "triangles": 400000},
            {"mode": "top", "draw_calls": 95, "triangles": 1200000},
        ]
        lines = rp.camera_lines(profile_record("head", cameras=cameras))
        self.assertEqual(len(lines), 2)
        self.assertTrue(lines[0].startswith("    camera top"))
        self.assertIn("95 draws", lines[0])
        self.assertIn("1,200,000 triangles", lines[0])

    def test_the_new_options_are_in_the_help(self):
        code, out = run_main(rp, "--help")
        self.assertIn(code, (0, None))
        for option in ("--csv", "--inspect", "--cameras", "--fail-pass", "--fail-increase"):
            self.assertIn(option, out)
        code, out = run_main(rl, "--help")
        for option in ("--manifest", "--index", "--inspect", "--list", "--orbit-view", "--heading-up"):
            self.assertIn(option, out)


if __name__ == "__main__":
    unittest.main()
