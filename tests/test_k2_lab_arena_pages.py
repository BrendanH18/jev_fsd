"""The arena and leaderboard pages and their scripts agree (second-thousand batch, lab-arena).

Every element id that static/js/lab/arena.js or static/js/ui/results.js looks up by a literal
selector exists in its page, and every form control in those pages has an accessible name: a
wrapping <label>, a <label for>, aria-label or aria-labelledby. Offline; reads files only.
"""

import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = {
    "static/arena.html": ["static/js/lab/arena.js"],
    "static/results.html": ["static/js/ui/results.js"],
}
# $("#id"), $('#id'), $(`#id`) and document.getElementById("id"), with a literal id.
LOOKUP = re.compile(r"""\$\(\s*["'`]#([A-Za-z][\w-]*)["'`]|getElementById\(\s*["'`]([A-Za-z][\w-]*)["'`]\s*\)""")


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.label_for = set()
        self.labels = 0
        self.controls = []  # (tag, attrs, inside a label)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.add(attrs["id"])
        if tag == "label":
            self.labels += 1
            if attrs.get("for"):
                self.label_for.add(attrs["for"])
        if tag in ("input", "select", "textarea") and attrs.get("type") != "hidden":
            self.controls.append((tag, attrs, self.labels > 0))

    def handle_endtag(self, tag):
        if tag == "label":
            self.labels -= 1


def parse(path):
    page = Page()
    page.feed((ROOT / path).read_text(encoding="utf-8"))
    return page


class LabArenaPages(unittest.TestCase):
    def test_scripts_look_up_only_ids_their_page_has(self):
        for html, scripts in PAGES.items():
            ids = parse(html).ids
            for script in scripts:
                source = (ROOT / script).read_text(encoding="utf-8")
                wanted = {a or b for a, b in LOOKUP.findall(source)}
                self.assertTrue(wanted, script)
                with self.subTest(page=html, script=script):
                    self.assertEqual(sorted(wanted - ids), [], f"{script} looks up ids missing from {html}")

    def test_every_form_control_has_an_accessible_name(self):
        for html in PAGES:
            page = parse(html)
            self.assertTrue(page.controls, html)
            for tag, attrs, labelled in page.controls:
                named = (
                    labelled
                    or attrs.get("id") in page.label_for
                    or attrs.get("aria-label")
                    or attrs.get("aria-labelledby")
                )
                with self.subTest(page=html, control=attrs.get("id") or tag):
                    self.assertTrue(named, f"{html}: <{tag} id={attrs.get('id')!r}> has no accessible name")

    def test_the_arena_page_has_the_batch_controls(self):
        ids = parse("static/arena.html").ids
        for wanted in (
            "arena-plan",
            "arena-repeat",
            "arena-rerun-failed",
            "arena-unfinished",
            "arena-run-description",
            "arena-summary-csv",
            "arena-filter-map",
            "arena-filter-failure",
            "arena-filter-split",
            "arena-filter-changed",
            "arena-copy-view",
            "arena-totals",
        ):
            self.assertIn(wanted, ids)

    def test_arena_and_results_styles_use_the_shared_colour_tokens(self):
        # (the tokens of static/css/app.css, which high-contrast mode lifts; the arena's background
        # gradient, the leaderboard's white and two translucent tints are the only literal colours)
        allowed = {"#193a34", "#fff", "rgba(131, 217, 196, 0.16)", "rgba(255, 119, 119, 0.18)"}
        tokens = set(re.findall(r"^\s*(--[\w-]+):", (ROOT / "static/css/app.css").read_text(encoding="utf-8"), re.M))
        for sheet in ("static/css/arena.css", "static/css/results.css"):
            css = (ROOT / sheet).read_text(encoding="utf-8")
            literals = set(re.findall(r"#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)", css))
            with self.subTest(sheet=sheet):
                self.assertEqual(sorted(literals - allowed), [], f"{sheet} has colour literals")
                used = set(re.findall(r"var\((--[\w-]+)\)", css))
                self.assertEqual(sorted(used - tokens), [], f"{sheet} uses undefined tokens")


if __name__ == "__main__":
    unittest.main()
