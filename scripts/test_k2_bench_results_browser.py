"""Playwright checks for the benchmark page additions of the second-thousand batch (area 09, bench and
results) against a running local app, using two committed runs so nothing is driven: the conditions
line, failure-reason buttons, comparison searches, the per-route comparison column and its filter, the
newest matching run, the view kept in the address, the "/" shortcut and the Markdown and CSV exports.

uv run --locked --with playwright==1.65.2 python scripts/test_k2_bench_results_browser.py --url http://127.0.0.1:8322
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import argparse
import json
import sys

from playwright.sync_api import expect, sync_playwright

TIMEOUT_MS = 120_000
# Kitsilano, city, dry, seed 1, 12 routes, both on Node 22.23.4: Rules passed 12, the cautious agent 9.
SHOWN = "20261121-075157-cautious"
COMPARED = "20261121-075044-rules"


def check_bench(page, url):
    page.goto(url + "/bench")
    expect(page.locator(f'#saved-run option[value="{SHOWN}"]')).to_be_attached(timeout=TIMEOUT_MS)
    page.locator("#saved-run").select_option(SHOWN)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-conditions")).to_contain_text("cautious · city · dry · seed 1 · 12 routes")
    expect(page.locator("#bench-heldout")).to_be_hidden()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    # Score distribution sparkbar, habits and Wilson confidence interval tooltip on the pass-rate card.
    expect(page.locator("#bench-score-dist")).to_be_visible()
    expect(page.locator("#bench-score-dist")).to_contain_text("Scores 0 to 100:")
    expect(page.locator("#bench-score-dist")).to_contain_text("habits:")
    pass_title = page.locator("#summary .card").first.get_attribute("title")
    assert "95% interval" in pass_title, pass_title
    expect(page.locator("#bench-copy-md")).to_be_enabled()
    expect(page.locator("#bench-clear-filters")).to_be_disabled()

    # Failure reasons are buttons that find their routes.
    reasons = page.locator("#bench-reasons button")
    expect(reasons.first).to_be_visible()
    label = reasons.first.text_content()
    reason, count = label.rsplit(" (", 1)
    reasons.first.click()
    expect(page.locator("#bench-search")).to_have_value(reason)
    expect(page.locator("#bench-count")).to_have_text(f"Showing {count.rstrip(')')} of 12 routes")
    # Comparisons and exclusions in the search.
    page.locator("#bench-search").fill("signals>=0")
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    page.locator("#bench-search").fill("score<0")
    expect(page.locator("#results tbody")).to_contain_text("No matching drives.")
    page.locator("#bench-search").fill("-verdict:pass")
    expect(page.locator("#bench-count")).to_have_text("Showing 3 of 12 routes")
    expect(page.locator("#bench-only")).to_be_enabled()
    # The view is kept in the address.
    page.wait_for_function("location.hash.includes('find=-verdict')")

    # The per-route comparison with the Rules run, and its filter.
    page.locator("#bench-search").fill("")
    expect(page.locator("#bench-changed")).to_be_disabled()
    page.locator("#compare").select_option(COMPARED)
    expect(page.locator('#results thead button[data-sort="compared"]')).to_be_visible(timeout=TIMEOUT_MS)
    expect(page.locator("#results tbody")).to_contain_text("was PASS")
    # The note counts the moved verdicts and summarizes mean score delta; a card's change shows the compared run's value on hover.
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {COMPARED}: 3 routes newly failing")
    expect(page.locator("#comparison-note")).to_contain_text("mean score")
    card_title = page.locator("#summary .delta").first.get_attribute("title")
    assert card_title.startswith("compared run: "), card_title
    compared_title = page.locator("#results tbody tr td span.delta").first.get_attribute("title")
    assert ":" in compared_title, compared_title
    expect(page.locator("#bench-changed")).to_be_enabled()
    page.locator("#bench-changed").check()
    expect(page.locator("#bench-clear-filters")).to_be_enabled()
    shown = page.locator("#results tbody tr").count()
    assert 3 <= shown <= 12, shown
    page.wait_for_function("location.hash.includes('changed=1')")
    # The score cell explains itself, including point losses and pace split.
    title = page.locator("#results tbody tr td[title^='score ']").first.get_attribute("title")
    assert "comfort: jerk" in title and "margin" in title and "lost " in title, title

    # Exports: the Markdown summary and the CSV with the comparison columns.
    with page.expect_download() as download:
        page.locator("#bench-markdown").click()
    text = open(download.value.path(), encoding="utf-8").read()
    assert text.startswith("## Benchmark: cautious\n"), text[:80]
    assert "9 of 12 routes passed" in text, text[:300]
    with page.expect_download() as download:
        page.locator("#bench-json").click()
    saved = json.loads(open(download.value.path(), encoding="utf-8").read())
    assert saved["name"] == SHOWN and saved["saved_at"], (saved.get("name"), saved.get("saved_at"))
    with page.expect_download() as download:
        page.locator("#bench-csv").click()
    csv = open(download.value.path(), encoding="utf-8-sig").read()
    header = csv.splitlines()[0].split(",")
    for column in ("length_m", "signals", "progress", "pace", "compared_verdict", "score_delta"):
        assert column in header, header

    # A reload keeps the view; "/" focuses the search; the newest matching run is one click away.
    page.reload()
    expect(page.locator("#bench-changed")).to_be_checked(timeout=TIMEOUT_MS)
    page.locator("#saved-run").select_option(SHOWN)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    page.locator("body").click(position={"x": 5, "y": 5})
    page.keyboard.press("/")
    expect(page.locator("#bench-search")).to_be_focused()
    page.keyboard.press("Escape")
    # Clear filters resets search and filter checkboxes in one click.
    page.locator("#bench-clear-filters").click()
    expect(page.locator("#bench-changed")).not_to_be_checked()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    expect(page.locator("#bench-clear-filters")).to_be_disabled()
    page.locator("#bench-match").click()
    page.wait_for_function(
        f"document.querySelector('#compare').value && document.querySelector('#compare').value !== '{SHOWN}'"
    )
    print("✓ bench: conditions, reasons, searches, comparison column and filter, exports, kept view", flush=True)


def check_decision_comparison(page, url):
    page.goto(url + "/results?suite=legacy&decisions=jev-open%2Fflagger#decisions-heading")
    reader = page.locator("#recorded-decisions")
    other = reader.get_by_role("combobox", name="Compare with")
    other.select_option("haiku-open")
    measure = reader.get_by_role("combobox", name="Measure")
    table = reader.get_by_role("region", name="Manoeuvre comparison").get_by_role("table")
    row = table.get_by_role("row", name="keep lane stop", exact=False)
    assert row.locator("td").all_text_contents() == ["73 (34.3%)", "656 (94.9%)", "+60.7"]
    assert "213 recognized answers" in reader.inner_text() and "691" in reader.inner_text()
    assert reader.get_by_role("link", name="Source recording").count() == 2
    assert "c18b8436019517f5" in reader.inner_text()
    reader.get_by_role("button", name="Reverse comparison").press("Enter")
    assert row.locator("td").all_text_contents() == ["656 (94.9%)", "73 (34.3%)", "-60.7"]
    share = reader.get_by_role("link", name="Link to this comparison").get_attribute("href")
    assert "suite=legacy" in share and "decision-with=jev-open" in share
    measure.select_option("route")
    expect(reader).to_contain_text("Neither recording has a recognized answer")
    page.go_back()
    expect(measure).to_have_value("candidate")
    other.select_option("haiku-guarded")
    expect(reader).to_contain_text("Flagged choices unavailable")
    measure.select_option("answer-coverage")
    coverage = reader.get_by_role("region", name="Questions answered comparison")
    assert coverage.get_by_role("row").count() == 5
    assert coverage.get_by_role("row", name="Route", exact=False).locator("td").all_text_contents() == [
        "0 (0.0%)",
        "0 (0.0%)",
        "0.0",
    ]
    page.reload()
    expect(other).to_have_value("haiku-guarded")
    expect(measure).to_have_value("answer-coverage")
    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        for element in [coverage, other, measure]:
            box = element.bounding_box()
            assert 0 <= box["x"] and box["x"] + box["width"] <= 391
    finally:
        page.set_viewport_size(viewport)
    page.goto(share)
    expect(other).to_have_value("jev-open")
    measure.select_option("requests")
    expect(reader.get_by_role("region", name="Call outcomes comparison")).to_contain_text("Timeouts")
    other.select_option("")
    expect(measure).to_be_hidden()
    assert "decision-with" not in page.url and "decision-measure" not in page.url
    other.select_option("jev-guarded")
    expect(reader).to_contain_text("differ in publication date and simulation revision")
    page.goto(url + "/results?decisions=jev-open%2Fflagger&decision-with=unknown")
    expect(reader.get_by_role("status")).to_contain_text("no matching published setup")
    other.select_option("haiku-open")
    expect(row).to_contain_text("+60.7")
    print("✓ published decision comparison, unavailable evidence, reversal, links and mobile layout", flush=True)


def check(url, chromium=None):
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        # (the app's content security policy forbids the eval Playwright's helpers use)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True)
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        check_bench(page, url)
        check_decision_comparison(page, url)
        context.close()
        browser.close()
    if errors:
        print("page errors:", errors)
    return not errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    args = parser.parse_args()
    sys.exit(0 if check(args.url.rstrip("/"), args.chromium) else 1)
