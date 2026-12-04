"""Playwright checks for the leaderboard additions of the third-thousand batch (area 03) against a
running local app: ranks, the driver card, column hiding, row links, search marks, the breakdown and
head-to-head panels, your practice beside the models, Markdown and JSON exports, the replay list's
address and script, the source inventory with its data checks, the footer, print and a failed load.

uv run --locked --with playwright==1.65.2 python scripts/k3_leaderboard_demo_browser.py --url http://127.0.0.1:8322
scripts/test_500_lab_arena_browser.py runs these with its own.
"""

import argparse
import json
import re
import sys
import traceback
from urllib.parse import parse_qs

TIMEOUT_MS = 180_000


def query(page):
    return parse_qs(page.evaluate("location.search").lstrip("?"))


def ready(page):
    from playwright.sync_api import expect

    expect(page.locator("#results-status")).to_contain_text("committed runs,", timeout=TIMEOUT_MS)
    expect(page.locator("main")).to_have_attribute("aria-busy", "false")


def check_page_frame(page, url):
    from playwright.sync_api import expect

    page.goto(url + "/results")
    ready(page)
    status = page.locator("#results-status").inner_text()
    assert re.search(r"\d+ drivers? · newest run ", status), status
    # The suite picker counts each suite's runs, and the tab names the suite shown.
    options = page.locator("#results-version option").all_text_contents()
    assert len(options) > 1 and all(re.search(r"\(\d+ runs?\)$", label) for label in options), options
    title = page.title()
    assert title.endswith(" · Results · Jev Drive Lab") and title != "Results · Jev Drive Lab", title
    # The legend, the compact toggle (remembered) and the footer.
    legend = page.locator("#results-legend")
    assert legend.evaluate("node => node.tagName === 'DETAILS' && !node.open")
    legend.locator("summary").click()
    assert legend.evaluate("node => node.open")
    compact = page.get_by_role("checkbox", name="Compact rows")
    compact.check()
    assert page.evaluate("document.body.classList.contains('results-compact')")
    page.reload()
    ready(page)
    expect(page.get_by_role("checkbox", name="Compact rows")).to_be_checked()
    assert page.evaluate("document.body.classList.contains('results-compact')")
    page.get_by_role("checkbox", name="Compact rows").uncheck()
    assert not page.evaluate("document.body.classList.contains('results-compact')")
    footer = page.locator("#results-footer")
    expect(footer).to_contain_text("OpenStreetMap contributors")
    expect(footer).to_contain_text(re.compile(r"OpenStreetDrive \d"))
    # The jump link of the section in view is marked.
    page.locator("#city-heading").scroll_into_view_if_needed()
    page.evaluate("document.getElementById('city-heading').scrollIntoView({ block: 'start' })")
    page.wait_for_function(
        """() => { const marked = [...document.querySelectorAll('.results-jumps a[aria-current="true"]')];
          return marked.length === 1 && marked[0].getAttribute('href') === '#city-heading'; }"""
    )
    # Printing hides the controls and keeps the tables.
    page.emulate_media(media="print")
    expect(page.locator("#results-summary .results-toolbar")).to_be_hidden()
    expect(page.locator("#results-summary table")).to_be_visible()
    page.emulate_media(media="screen")
    print("✓ k3 results: status, suite counts, title, legend, compact rows, footer, jump mark, print", flush=True)


def check_summary(page, url):
    from playwright.sync_api import expect

    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.goto(url + "/results")
    ready(page)
    summary = page.locator("#results-summary")
    # Ranks, dates with their age, and cost per pass where a suite has billed runs.
    rank = summary.locator(".results-rank").first
    expect(rank).to_be_visible()
    assert "Rank by pass rate" in rank.get_attribute("title")
    # (each weather's city cell says which weather it is)
    assert summary.locator('[role="group"][aria-label*=": "]').count() > 0
    assert summary.locator('.pass[title*="95% interval"], .fail[title*="95% interval"]').count() > 0
    date = summary.locator("time[datetime]").first
    assert re.fullmatch(r"\d{4}-\d\d-\d\d", date.get_attribute("datetime")) and date.get_attribute("title")
    priced = False
    for value in page.locator("#results-version option").evaluate_all("nodes => nodes.map((node) => node.value)"):
        page.locator("#results-version").select_option(value)
        if summary.locator(".cost-per-pass").count():
            priced = True
            expect(summary.locator(".cost-per-pass").first).to_contain_text("per pass")
            break
    assert priced, "no suite shows a cost per pass"
    # The driver card: opened from the table, named in the address, closed again.
    page.goto(url + "/results")
    ready(page)
    link = summary.locator(".driver-card-link").first
    name = link.inner_text()
    link.click()
    card = page.locator("dialog.driver-card")
    expect(card).to_be_visible()
    expect(card.locator("h2")).to_have_text(name)
    expect(card).to_contain_text("Published runs")
    expect(card.locator(".driver-card-runs caption")).to_have_text("Every published run")
    driver = query(page).get("driver")
    assert driver and len(driver) == 1, driver
    # The next driver's card opens in place, with the keyboard still on the button; its runs export as CSV.
    onward = card.get_by_role("button", name="Next driver →")
    onward.press("Enter")
    expect(card.locator("h2")).not_to_have_text(name)
    expect(onward).to_be_focused()
    assert query(page)["driver"] != driver
    with page.expect_download() as download:
        card.get_by_role("button", name="Export runs CSV").click()
    runs = download.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert runs[0].startswith("suite_version,suite,track,"), runs[0]
    assert len(runs) == 1 + card.locator(".driver-card-runs tbody tr, .driver-card-runs > tr").count(), len(runs)
    card.get_by_role("button", name="← Previous driver").click()
    expect(card.locator("h2")).to_have_text(name)
    card.get_by_role("button", name="Copy link to this card").click()
    expect(card.locator(".results-action-status")).not_to_have_text("")
    card.get_by_role("button", name="Close").click()
    expect(card).to_be_hidden()
    expect(page).not_to_have_url(re.compile(r"[?&]driver="))
    page.goto(f"{url}/results?driver={driver[0]}")
    ready(page)
    expect(page.locator("dialog.driver-card")).to_be_visible()
    expect(page.locator("dialog.driver-card h2")).to_have_text(name)
    page.keyboard.press("Escape")
    expect(page.locator("dialog.driver-card")).to_be_hidden()
    expect(page).not_to_have_url(re.compile(r"[?&]driver="))
    page.goto(url + "/results?driver=nobody-by-this-name")
    ready(page)
    expect(page.locator("dialog.driver-card")).to_be_hidden()
    # Markdown and the JSON file say what they are.
    summary.get_by_role("button", name="Copy as Markdown").click()
    expect(summary.locator(".results-action-status")).to_have_text(re.compile("Markdown copied|Copy the selected text"))
    copied = page.evaluate("navigator.clipboard.readText().catch(() => null)")
    text = copied or summary.locator(".results-copy-fallback").input_value()
    assert text.startswith("**") and "\n| ---" in text and "Source: http" in text, text[:300]
    with page.expect_download() as download:
        summary.get_by_role("button", name="Export JSON").click()
    exported = json.loads(download.value.path().read_text(encoding="utf-8"))
    assert exported["format"] == "jev-results-export/1" and exported["kind"] == "summary", list(exported)
    assert exported["source"] == "data/results.json" and exported["page"].startswith(url), exported["page"]
    assert exported["rows_shown"] == exported["rows_available"] > 0, list(exported)
    print("✓ k3 results: ranks, dates, cost per pass, driver card and its link, Markdown, export header", flush=True)


def check_tables(page, url):
    from playwright.sync_api import expect

    page.goto(url + "/results")
    page.evaluate(
        """async () => {
      const { challengeById } = await import('/js/lab/challenges.js');
      const version = challengeById('flagger').version || 1;
      localStorage.setItem('jev-fsd-practice-v1', JSON.stringify({
        flagger: { version, attempts: 1, completed: true, best_score: 80, last_at: new Date().toISOString() },
      }));
    }"""
    )
    page.reload()
    ready(page)
    challenges = page.locator("#results-challenges")
    more = page.locator("#results-challenges-more")
    search = challenges.get_by_role("searchbox")
    rows = challenges.locator("tbody tr")
    total = rows.count()
    assert total > 10, total
    # A search marks what it found, says what is filtering, takes exclusions and clears with Escape.
    search.fill("flagger")
    expect(challenges.locator("tbody mark").first).to_have_text(re.compile("flagger", re.I))
    expect(challenges).to_contain_text('1 filter on: Search "flagger"')
    found = rows.count()
    search.fill("-flagger")
    expect(rows).to_have_count(total - found)
    search.press("Escape")
    expect(search).to_have_value("")
    expect(rows).to_have_count(total)
    assert "filter on" not in challenges.inner_text()
    # The best score of a row and its quickest passing driver are marked.
    assert challenges.locator("tbody td.best-cell").count() > 0
    assert challenges.locator("tbody .fastest-mark").count() > 0
    # A row has an address; opening it marks the row.
    first = rows.first
    anchor = first.get_attribute("id")
    assert anchor.startswith("challenges-row-"), anchor
    first.locator(".row-permalink").click()
    page.wait_for_function("anchor => location.hash === '#' + anchor", arg=anchor)
    expect(first).to_have_class(re.compile("row-target"))
    page.goto(f"{url}/results#{anchor}")
    ready(page)
    expect(page.locator(f"#{anchor}")).to_have_class(re.compile("row-target"))
    # Driver columns hide, and the address keeps the choice.
    headers = challenges.locator("thead th")
    before = headers.count()
    columns = challenges.locator("details.results-columns")
    columns.locator("summary").click()
    boxes = columns.get_by_role("checkbox")
    drivers = boxes.count()
    assert drivers >= 2, drivers
    boxes.first.uncheck()
    expect(headers).to_have_count(before - 1)
    # (an export says which columns were hidden when it was made)
    with page.expect_download() as download:
        challenges.get_by_role("button", name="Export JSON").click()
    assert len(json.loads(download.value.path().read_text(encoding="utf-8"))["hidden_drivers"]) == 1
    expect(columns.locator("summary")).to_have_text(f"Columns ({drivers - 1} of {drivers})")
    hidden = query(page).get("challenges-hide")
    assert hidden and len(hidden) == 1, hidden
    page.reload()
    ready(page)
    expect(challenges.locator("thead th")).to_have_count(before - 1)
    columns = challenges.locator("details.results-columns")
    columns.locator("summary").click()
    columns.get_by_role("checkbox").first.check()
    expect(challenges.locator("thead th")).to_have_count(before)
    assert "challenges-hide" not in query(page)
    # The breakdowns of the rows shown, and their links into the filters.
    insights = more.locator("details.results-insights")
    insights.locator("summary").click()
    expect(insights.locator(".results-consensus")).to_contain_text("at least two drivers ran")
    expect(insights.locator("caption").filter(has_text="Simulated time")).to_have_count(1)
    insights.get_by_role("button", name=re.compile("^verdicts split on")).click()
    expect(challenges.get_by_role("combobox", name="Result outcome")).to_have_value("split")
    split = int(re.search(r"verdicts split on (\d+)", insights.inner_text())[1])
    challenges.get_by_role("button", name="Reset filters").click()
    expect(rows).to_have_count(total)
    assert 0 < split < total, split
    # Head to head, kept in the address.
    compare = more.locator(".results-compare")
    ids = (
        compare.get_by_role("combobox", name="First driver to compare")
        .locator("option")
        .evaluate_all("nodes => nodes.map((node) => node.value).filter(Boolean)")
    )
    compare.get_by_role("combobox", name="First driver to compare").select_option(ids[0])
    expect(compare.locator(".results-compare-result")).to_contain_text("Choose two drivers")
    compare.get_by_role("combobox", name="Second driver to compare").select_option(ids[0])
    expect(compare.locator(".results-compare-result")).to_have_text("Choose two different drivers.")
    compare.get_by_role("combobox", name="Second driver to compare").select_option(ids[1])
    expect(compare.locator(".results-compare-result")).to_contain_text(re.compile(r"shared drives? · both passed \d+"))
    assert query(page)["challenges-compare"] == [f"{ids[0]}~{ids[1]}"], query(page)
    page.reload()
    ready(page)
    expect(more.get_by_role("combobox", name="Second driver to compare")).to_have_value(ids[1])
    expect(more.locator(".results-compare-result")).to_contain_text("both passed")
    # Your practice beside the models.
    expect(more.locator(".results-you")).to_be_visible()
    expect(more.locator(".results-you")).to_contain_text("Try next:")
    assert more.locator(".results-you a").get_attribute("href").find("challenge=") > 0
    expect(page.locator("#results-summary tfoot")).to_contain_text("You")
    challenges.get_by_role("combobox", name=re.compile("practice", re.I)).select_option("beat")
    for index in range(rows.count()):
        cell = rows.nth(index).locator(".you-cell")
        if cell.count():
            expect(cell).to_contain_text("completed")
    challenges.get_by_role("button", name="Reset filters").click()
    # Markdown of the table shown, and the export header.
    challenges.get_by_role("button", name="Copy as Markdown").click()
    expect(challenges.locator(".results-action-status")).to_have_text(
        re.compile("Markdown copied|Copy the selected text")
    )
    with page.expect_download() as download:
        challenges.get_by_role("button", name="Export JSON").click()
    exported = json.loads(download.value.path().read_text(encoding="utf-8"))
    assert exported["format"] == "jev-results-export/1" and exported["rows_available"] == total, list(exported)
    assert exported["hidden_drivers"] == [] and exported["track"] == "guarded", list(exported)
    # The city grid: breakdowns, and a folded list wherever routes failed.
    city = page.locator("#results-city")
    page.locator("#results-city-more details.results-insights summary").click()
    expect(page.locator("#results-city-more caption").first).to_contain_text("Routes passed by")
    folded = 0
    for value in page.locator("#results-version option").evaluate_all("nodes => nodes.map((node) => node.value)"):
        page.locator("#results-version").select_option(value)
        folded = city.locator("details.city-failures").count()
        if folded:
            break
    assert folded, "no suite has a city cell with failed routes"
    # A city cell links the recording its run can be replayed from.
    recording = city.get_by_role("link", name="Recording").first
    assert "/data/recordings/" in recording.get_attribute("href")
    for index in range(folded):
        assert not city.locator("details.city-failures").nth(index).evaluate("node => node.open")
    assert city.locator("details.city-failures summary").first.inner_text().strip()
    with page.expect_download() as download:
        city.get_by_role("button", name="Export JSON").click()
    assert json.loads(download.value.path().read_text(encoding="utf-8"))["kind"] == "city"
    print(
        "✓ k3 results: search marks and syntax, row links, columns, breakdowns, head to head, you, exports", flush=True
    )


def check_lists(page, url):
    from playwright.sync_api import expect

    page.goto(url + "/results")
    ready(page)
    port = page.evaluate("location.port")
    replays = page.locator("#results-replay")
    expect(replays.locator("pre").first).to_contain_text(f"--port {port} ")
    driver = replays.get_by_role("combobox", name="Terminal replay driver")
    ids = driver.locator("option").evaluate_all("nodes => nodes.map((node) => node.value).filter(Boolean)")
    driver.select_option(ids[0])
    replays.get_by_role("searchbox").fill("challenges")
    assert query(page)["replays-driver"] == [ids[0]], query(page)
    assert query(page)["replays-query"] == ["challenges"], query(page)
    page.reload()
    ready(page)
    replays = page.locator("#results-replay")
    expect(replays.get_by_role("combobox", name="Terminal replay driver")).to_have_value(ids[0])
    expect(replays.get_by_role("searchbox")).to_have_value("challenges")
    # (the list's search takes the tables' syntax: an exclusion shows the rest)
    with_word = replays.locator("pre").count()
    replays.get_by_role("searchbox").fill("")
    shown = replays.locator("pre").count()
    replays.get_by_role("searchbox").fill("-challenges")
    expect(replays.locator("pre")).to_have_count(shown - with_word)
    replays.get_by_role("searchbox").fill("")
    assert shown > 0
    with page.expect_download() as download:
        replays.get_by_role("button", name="Download as a script").click()
    assert download.value.suggested_filename == "jev-replays.sh"
    script = download.value.path().read_text(encoding="utf-8")
    assert script.startswith("#!/usr/bin/env bash\n") and "set -euo pipefail" in script, script[:200]
    assert script.count("--replay ") == shown and f'echo "Replayed {shown} recording' in script, script[-300:]
    replays.get_by_role("searchbox").fill("no recording is called this")
    expect(replays.get_by_role("button", name="Download as a script")).to_be_disabled()
    # The source inventory: totals, data checks, kinds and the paths shown.
    sources = page.locator("#results-sources")
    expect(sources.locator(".results-digest")).to_contain_text(re.compile(r"This file holds \d+ runs · \d+ drives"))
    expect(sources.locator(".results-data-checks")).to_contain_text("Data checks:")
    kind = sources.get_by_role("combobox", name="Source file type")
    all_files = sources.locator("li a").count()
    kind.select_option("recording")
    recordings = sources.locator("ul:not(.results-note) > li").count()
    assert 0 < recordings < all_files, (recordings, all_files)
    expect(sources).to_contain_text(re.compile(rf"Showing {recordings} of \d+ source files"))
    expect(sources.locator(".source-uses").first).to_contain_text(re.compile(r"\d+ runs?"))
    sources.get_by_role("button", name="Copy the paths shown").click()
    expect(sources.locator(".results-action-status")).to_have_text(re.compile("Paths copied|Copy the selected text"))
    # The whole results file downloads as the page read it.
    with page.expect_download() as download:
        sources.get_by_role("button", name="Download the results file").click()
    saved = json.loads(download.value.path().read_text(encoding="utf-8"))
    assert saved == page.evaluate("async () => (await fetch('/api/results')).json()")
    # Runs published since the last visit are named once.
    page.evaluate(
        """() => { const key = 'jev-results-seen-v1';
      localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).slice(1))); }"""
    )
    page.reload()
    ready(page)
    expect(page.locator(".results-new")).to_contain_text("new since your last visit:")
    page.reload()
    ready(page)
    expect(page.locator(".results-new")).to_have_count(0)
    print("✓ k3 results: replay port, filters in the address, replay script, source kinds and data checks", flush=True)


def check_replay(page, url):
    from playwright.sync_api import expect

    # Playback with Skip stops on passes over the time the car stands still.
    page.goto(url + "/results?replay=jev-flagger&at=0#replay-heading")
    skip = page.get_by_role("checkbox", name="Skip stops")
    expect(skip).to_be_visible(timeout=60_000)
    stop = page.evaluate(
        """async () => {
      const { stopIntervals } = await import('/js/ui/replay-tools.js');
      const replay = await (await fetch('/replays/jev-flagger.json')).json();
      return stopIntervals(replay.frames).sort((a, b) => b.seconds - a.seconds)[0];
    }"""
    )
    assert stop["seconds"] > 3, stop
    skip.check()
    page.goto(f"{url}/results?replay=jev-flagger&at={stop['from'] + 0.2:.2f}#replay-heading")
    skip = page.get_by_role("checkbox", name="Skip stops")
    expect(skip).to_be_visible(timeout=60_000)
    skip.check()
    page.get_by_role("button", name="Play replay").click()
    page.wait_for_function(
        "to => Number(document.querySelector('.published-replay-track input').value) >= to",
        arg=stop["to"],
        timeout=2000,
    )
    # A paired review gives the speed difference in the unit chosen.
    page.goto(url + "/results?replay=jev-flagger&at=8.7#replay-heading")
    page.get_by_role("link", name=re.compile("^Compare: Claude Haiku")).click()
    cursor = page.locator(".published-comparison-cursor")
    expect(cursor).to_contain_text("Claude Haiku is 5.4 km/h faster", timeout=60_000)
    page.get_by_role("combobox", name="Speed unit").select_option("mph")
    expect(cursor).to_contain_text("Claude Haiku is 3.4 mph faster")
    print("✓ k3 results: skipped stops and the paired speed difference in mph", flush=True)


def check_failed_load(page, url):
    from playwright.sync_api import expect

    page.route("**/api/results", lambda route: route.fulfill(status=503, body="busy"))
    page.goto(url + "/results")
    retry = page.get_by_role("button", name="Retry results")
    expect(retry).to_be_visible(timeout=TIMEOUT_MS)
    expect(page.locator(".results-load-advice")).not_to_have_text("")
    expect(page.locator("main")).to_have_attribute("aria-busy", "false")
    expect(retry).to_be_focused()
    # (a retry that fails as well leaves the keyboard on the new Retry button)
    with page.expect_response("**/api/results"):
        retry.press("Enter")
    expect(page.locator("main")).to_have_attribute("aria-busy", "false")
    expect(retry).to_be_focused()
    page.unroute("**/api/results")
    retry.click()
    ready(page)
    print("✓ k3 results: a failed load says what to do and retries", flush=True)


def check_commit_pin(page, url):
    """A page built from a commit links its source files at that commit and names it in the footer."""
    from playwright.sync_api import expect

    sha = "0123456789abcdef0123456789abcdef01234567"

    def with_commit(route):
        response = route.fetch()
        body = response.text().replace("<head>", f'<head><meta name="jev-commit" content="{sha}">', 1)
        route.fulfill(response=response, body=body)

    page.route(re.compile(r"/results(\?.*)?$"), with_commit)
    page.goto(url + "/results")
    ready(page)
    links = page.locator("#results-sources li a")
    assert links.count() > 0
    hrefs = links.evaluate_all("nodes => nodes.map((node) => node.href)")
    assert all(f"/blob/{sha}/" in href for href in hrefs), hrefs[:3]
    built = page.locator("#results-footer a").first
    expect(built).to_have_text(sha[:7])
    assert built.get_attribute("href").endswith(f"/commit/{sha}")
    page.unroute(re.compile(r"/results(\?.*)?$"))
    # Without a build commit the links name main and the footer names no commit.
    page.goto(url + "/results")
    ready(page)
    assert "/blob/main/" in page.locator("#results-sources li a").first.get_attribute("href")
    expect(page.locator("#results-footer")).not_to_contain_text("built from")
    print("✓ k3 results: source links and the footer follow the build commit", flush=True)


CHECKS = (
    check_commit_pin,
    check_page_frame,
    check_summary,
    check_tables,
    check_lists,
    check_replay,
    check_failed_load,
)


def check_k3_results(page, url):
    """Every check on one page, for a caller that supplies it."""
    for run in CHECKS:
        run(page, url)


def check(url, chromium=None):
    from playwright.sync_api import sync_playwright

    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        for run in CHECKS:
            context = browser.new_context(
                viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True
            )
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            # (each group is reported, so one failure does not hide the next)
            try:
                run(page, url)
            except Exception:
                errors.append(f"{run.__name__}:\n{traceback.format_exc(limit=-2)}")
            context.close()
        browser.close()
    for error in errors:
        print("failed:", error)
    return not errors


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    args = parser.parse_args()
    sys.exit(0 if check(args.url.rstrip("/"), args.chromium) else 1)
