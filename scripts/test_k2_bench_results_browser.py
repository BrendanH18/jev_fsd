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
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

TIMEOUT_MS = 120_000
# Kitsilano, city, dry, seed 1, 12 routes, both on Node 22.23.4: Rules passed 12, the cautious agent 9.
SHOWN = "20261121-075157-cautious"
COMPARED = "20261121-075044-rules"
# The newest of several saved Edmonton runs of Rules under the same conditions.
REPEATED = "20261201-144911-rules"
OLD = "20261110-190259-rules"
PAID = "20261203-233248-jev"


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
    expect(page.locator("#bench-score-dist")).to_contain_text("weakest measures:")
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
    assert "comfort: jerk" in title and "\nlost " in title and "km/h while moving" in title, title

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


def check_bench_tools(page, url):
    """The panels around the route table and the buttons that take a run elsewhere."""
    root = Path(__file__).resolve().parents[1]
    # A link opens a run by name, even one too old for the list of the newest, and names the columns.
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={OLD}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {OLD}", timeout=TIMEOUT_MS)
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={SHOWN}&compare={COMPARED}&columns=safety")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {COMPARED}", timeout=TIMEOUT_MS)
    expect(page.locator('#results button[data-sort="score"]')).to_have_count(0)
    page.locator("#bench-columns").select_option("scores")
    expect(page.locator('#results button[data-sort="score"]')).to_be_visible()
    page.wait_for_function("location.hash.includes('columns=scores')")

    # One square per route; a failed one leads to its row, even when a filter hides it.
    expect(page.locator("#bench-strip button")).to_have_count(12)
    expect(page.locator("#bench-strip .failed")).to_have_count(3)
    page.locator("#bench-search").fill("nothing matches this")
    page.locator("#bench-strip .failed").first.click()
    expect(page.locator("#results tr:focus")).to_contain_text("s1-")
    expect(page.locator("#bench-search")).to_have_value("")
    page.locator("#bench-kinds summary").click()
    page.locator("#bench-kinds tbody button", has_text="no signals").click()
    expect(page.locator("#bench-search")).to_have_value("signals<1")
    page.locator("#bench-clear-filters").click()
    expect(page.locator("#bench-count")).to_have_text("Showing 12 of 12 routes")
    # n and p step through the failed routes, round the ends; a header says what its column measures.
    page.locator("#results thead").click(position={"x": 2, "y": 2})
    failed = page.locator("#results tr.fail")
    for key, index in (("n", 0), ("n", 1), ("p", 0), ("p", 2)):
        page.keyboard.press(key)
        expect(failed.nth(index)).to_be_focused()
    assert "pace" in page.locator('#results button[data-sort="score"]').get_attribute("title")
    # A paid driver's form says what the run would cost, from its newest saved run.
    page.evaluate("""() => {
      const brain = document.querySelector("#brain");
      brain.querySelector('option[value="jev"]').disabled = false;
      brain.value = "jev";
      brain.dispatchEvent(new Event("change"));
    }""")
    expect(page.locator("#bench-cost")).to_contain_text("for 12 routes")
    page.locator("#brain").select_option("rules")
    expect(page.locator("#bench-cost")).to_be_hidden()
    expect(page.locator("#bench-earlier")).to_be_hidden()
    page.locator("#saved-run").select_option(REPEATED)
    expect(page.locator("#bench-earlier")).to_contain_text(
        " saved runs of rules under these conditions", timeout=TIMEOUT_MS
    )
    page.locator("#saved-run").select_option(SHOWN)
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {SHOWN}", timeout=TIMEOUT_MS)

    # The table and the command go to the clipboard, and the form takes the run's settings.
    page.locator("#bench-copy-table").click()
    expect(page.locator("#status")).to_have_text("Copied 12 routes as a table.")
    table = page.evaluate("navigator.clipboard.readText()").splitlines()
    assert len(table) == 13 and table[0].startswith("route\tresult\tscore"), table[0]
    page.locator("#bench-copy-md").click()
    expect(page.locator("#status")).to_have_text("Copied the run's summary.")
    assert "Score spread:" in page.evaluate("navigator.clipboard.readText()")
    page.locator("#bench-command").click()
    expect(page.locator("#status")).to_contain_text("Copied: node")
    command = page.evaluate("navigator.clipboard.readText()")
    assert "bench_node.mjs" in command and "--features city" in command and "--only" not in command, command
    page.locator("#bench-settings").click()
    expect(page.locator("#features")).to_have_value("city")
    expect(page.locator("#brain")).to_have_value("cautious")

    page.locator("#bench-swap").click()
    expect(page.locator("#comparison-note")).to_contain_text(f"Compared with {SHOWN}", timeout=TIMEOUT_MS)
    expect(page.locator("#saved-run")).to_have_value(COMPARED)

    # A report from this device; one that is no report says so and leaves the run in place.
    page.locator("#bench-file").set_input_files(str(root / "data/runs" / f"{SHOWN}.json"))
    expect(page.locator("#status")).to_have_text(f"Viewing {SHOWN}.json")
    expect(page.locator("#bench-conditions")).to_contain_text("cautious")
    page.evaluate("""() => {
      const data = new DataTransfer();
      data.items.add(new File(['{"config": {}}'], "dropped.json"));
      document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    }""")
    expect(page.locator("#status")).to_contain_text("Could not open dropped.json")
    page.locator("#bench-file").set_input_files(str(root / "package.json"))
    expect(page.locator("#status")).to_contain_text("Could not open package.json")
    expect(page.locator("#bench-conditions")).to_contain_text("cautious")

    # A running benchmark shows its progress in the tab's title and asks before the tab closes.
    title = page.title()
    page.locator("#brain").select_option("rules")
    page.locator("#features").select_option("bare")
    page.locator("#count").fill("1")
    page.locator("#bench-save").uncheck()
    page.locator("#run").click()
    page.wait_for_function("document.title.startsWith('1/1 ')", timeout=TIMEOUT_MS)
    leaving = "!dispatchEvent(new Event('beforeunload', { cancelable: true }))"
    assert page.evaluate(leaving), "closing the tab during a run should ask first"
    page.wait_for_function("title => document.title === title", arg=title, timeout=TIMEOUT_MS)
    assert not page.evaluate(leaving), "closing the tab after a run should not ask"
    # One that ends in a background tab leaves its result in the title until the tab is looked at.
    page.evaluate("Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true })")
    page.locator("#run").click()
    page.wait_for_function("/^[01]\\/1 passed/.test(document.title)", timeout=TIMEOUT_MS)
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    assert page.title() == title, page.title()
    print("✓ bench: linked runs, strip, kinds, columns, copies, report files, cost, tab title")


def check_bench_runs(page, url):
    """Runs the page reads from elsewhere: an old linked one, a paid one, one it saved and a held-out one."""
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={OLD}&compare={COMPARED}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {OLD}", timeout=TIMEOUT_MS)
    # Swapping also works with a run too old for the list of runs to compare with.
    page.locator("#bench-swap").click()
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {COMPARED}", timeout=TIMEOUT_MS)
    expect(page.locator("#compare")).to_have_value(OLD)
    expect(page.locator("#saved-run")).to_have_value(COMPARED)

    # A paid driver's run puts its cost beside the form it fills.
    page.goto("about:blank")
    page.goto(f"{url}/bench#run={PAID}")
    expect(page.locator("#status")).to_contain_text(f"Viewing saved run {PAID}", timeout=TIMEOUT_MS)
    expect(page.locator("#bench-cost")).to_be_hidden()
    page.evaluate("document.querySelector('#brain option[value=\"jev\"]').disabled = false")
    page.locator("#bench-settings").click()
    expect(page.locator("#brain")).to_have_value("jev")
    expect(page.locator("#bench-cost")).to_contain_text("for 12 routes")

    # A run the page saved names its map by the pack; the copied commands name one bench_node.mjs takes.
    root = Path(__file__).resolve().parents[1]
    report = json.loads((root / "data/runs" / f"{SHOWN}.json").read_text(encoding="utf-8"))

    def open_report(name, content):
        data = json.dumps(content).encode()
        page.locator("#bench-file").set_input_files({"name": name, "mimeType": "application/json", "buffer": data})
        expect(page.locator("#status")).to_have_text(f"Viewing {name}")

    open_report("page.json", {**report, "config": {**report["config"], "map": "623b012bc8b5"}})
    for button, only in (("#bench-command", False), ("#bench-only", True)):
        page.evaluate("navigator.clipboard.writeText('')")
        page.locator(button).click()
        page.wait_for_function("async () => (await navigator.clipboard.readText()) !== ''")
        command = page.evaluate("navigator.clipboard.readText()")
        assert "--map kitsilano " in command and ("--only s1-2,s1-8,s1-10" in command) == only, command

    # A run on the held-out seeds is read in aggregate, also when it was not asked for as held out.
    expect(page.locator("#bench-strip")).to_be_visible()
    open_report(
        "heldout.json",
        {
            **report,
            "config": {**report["config"], "seed": 101},
            "results": [{**r, "id": f"s{101 + i // 4}-{i % 4 + 1}"} for i, r in enumerate(report["results"])],
        },
    )
    expect(page.locator("#bench-heldout")).to_be_visible()
    for hidden in ("#bench-strip", "#bench-score-dist", "#bench-kinds"):
        expect(page.locator(hidden)).to_be_hidden()
    for disabled in ("#bench-settings", "#bench-command", "#bench-only"):
        expect(page.locator(disabled)).to_be_disabled()
    page.locator("#results thead").click(position={"x": 2, "y": 2})
    page.keyboard.press("n")
    expect(page.locator("#results tr:focus")).to_have_count(0)
    for title in page.locator("#results tbody td[title^='score ']").all():
        assert "\nlost " not in title.get_attribute("title"), title.get_attribute("title")
    print("✓ bench: swapped old run, cost with a run's settings, page-saved commands, held-out runs", flush=True)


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
        context.grant_permissions(["clipboard-read", "clipboard-write"])
        check_bench_tools(page, url)
        check_bench_runs(page, url)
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
