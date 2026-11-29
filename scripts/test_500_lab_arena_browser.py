"""Playwright checks for the drive lab, arena and leaderboard additions of the 500-improvement batch
(worker 06) against a running local app: the arena's address-bar filters, CSV columns, details
navigation and saved choices; the practice library, drive history and replay deck in the app; and the
leaderboard's gallery links and replay player.

uv run --locked --with playwright==1.65.2 python scripts/test_500_lab_arena_browser.py --url http://127.0.0.1:8322
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import argparse
import sys
from urllib.parse import parse_qs

from playwright.sync_api import expect, sync_playwright

TIMEOUT_MS = 180_000


def check_arena(page, url, errors):
    page.goto(url + "/arena")
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    # Map subsets are named for the place, not the map's file key.
    labels = page.locator("#arena-subset option").all_text_contents()
    assert any(label.startswith("Ottawa") and label.endswith("challenges") for label in labels), labels
    # The custom picker selects every drive or none, and counts them.
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom-all").click()
    total = page.locator("#arena-custom option").count()
    expect(page.locator("#arena-custom-count")).to_have_text(f"{total} of {total} drives selected")
    page.locator("#arena-custom-none").click()
    expect(page.locator("#arena-custom-count")).to_have_text(f"0 of {total} drives selected")
    page.locator("#arena-custom").select_option(["four-way-stop", "right-on-red"])
    expect(page.locator("#arena-custom-count")).to_have_text(f"2 of {total} drives selected")
    # Only Rules, in realtime, so the remembered choice differs from the defaults.
    page.locator('#agents input[value="cautious"]').uncheck()
    page.locator("#arena-mode").select_option("realtime")
    page.locator("#arena-run").click()
    # While it runs the tab title counts attempts and the progress bar shows.
    page.wait_for_function("document.title.includes('/2 · ')", timeout=TIMEOUT_MS)
    expect(page.locator("#arena-status")).to_contain_text("Complete", timeout=TIMEOUT_MS)
    # (the status says Complete before the run is saved; the title returns once it is)
    expect(page).to_have_title("Agent arena · Jev Drive Lab")
    expect(page.locator("#arena-progress")).to_be_hidden()
    expect(page.locator("#arena-results tr")).to_have_count(2)
    # Sorting and filtering write the page address; a reload restores them.
    page.locator('[data-arena-sort="0"]').click()
    page.locator('[data-arena-sort="0"]').click()
    page.locator("#arena-filter-agent").select_option("rules")
    page.locator("#arena-search").fill("right")
    # (the address changes in place; read it from the page rather than Playwright's navigation record)
    query = parse_qs(page.evaluate("location.search").lstrip("?"))
    assert query == {"q": ["right"], "agent": ["rules"], "sort": ["0"], "dir": ["desc"]}, query
    expect(page.locator("#arena-results tr")).to_have_count(1)
    # The CSV keeps the table's columns and adds the attempt's identifiers and conditions.
    with page.expect_download() as download:
        page.locator("#arena-csv").click()
    csv = download.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert csv[0].endswith("Cost,Agent ID,Challenge ID,Map,Seed,Weather,Time of day,Decision clock,Failures"), csv[0]
    assert len(csv) == 2 and ",rules,right-on-red,calgary," in csv[1] and ",realtime," in csv[1], csv
    page.locator("#arena-search").fill("")
    # Details step through the table, link to the drive and close with Escape.
    page.locator(".result-button").first.click()
    expect(page.locator(".details-position")).to_have_text("1 of 2 in the table")
    page.get_by_role("button", name="Next attempt →").click()
    expect(page.locator(".details-position")).to_have_text("2 of 2 in the table")
    drive = page.get_by_role("link", name="Drive it yourself")
    assert "drive=manual" in drive.get_attribute("href") and "challenge=" in drive.get_attribute("href")
    with page.expect_download() as attempt:
        page.get_by_role("button", name="Download this attempt").click()
    assert attempt.value.suggested_filename.startswith("jev-attempt-rules-"), attempt.value.suggested_filename
    page.keyboard.press("Escape")
    expect(page.locator("#arena-details")).to_be_hidden()
    expect(page.locator(".result-button").first).to_be_focused()
    # (a saved manual challenge drive, for the arena's list of your drives)
    page.evaluate(
        """() => localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([{
      model_version: 1, title: 'The door zone', map: 'Kitsilano', driver: 'manual', status: 'arrived', qualified: true,
      score: 91, grade: 'A', tips: [], incidents: [], elapsed_s: 74.25, started_at: '2026-11-26T09:12:00Z',
      categories: { safety: 90, legality: 85, comfort: 80, control: 88 }, config: { challenge: 'door-zone' } }]))"""
    )
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    expect(page.locator("#manual-attempts")).to_contain_text("74.3 s")
    expect(page.locator("#arena-filter-agent")).to_have_value("")  # no saved run is displayed yet
    assert page.locator('#agents input[value="rules"]').is_checked()
    assert not page.locator('#agents input[value="cautious"]').is_checked()
    expect(page.locator("#arena-mode")).to_have_value("realtime")
    page.locator("#arena-history").select_option("0")
    expect(page.locator("#arena-filter-agent")).to_have_value("rules")
    expect(page.locator('[data-arena-sort="0"]').locator("xpath=..")).to_have_attribute("aria-sort", "descending")
    expect(page.locator(".agent-summary")).to_contain_text("Median clean arrival")
    print("✓ arena: address filters, CSV identifiers, details navigation, saved choices", flush=True)


def check_app(page, url):
    page.goto(url + "/?challenge=flagger&drive=manual&quality=low", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; }")
    page.evaluate(
        """async () => {
      const { challengeById } = await import('/js/lab/challenges.js');
      const last_at = '2026-11-24T00:00:00Z', version = challengeById('flagger').version || 1;
      localStorage.setItem('jev-fsd-practice-v1', JSON.stringify({
        flagger: { version, attempts: 3, completed: false, best_score: null, last_at },
      }));
      window.__jev.lab.challenges();
    }"""
    )
    library = page.locator(".lab-dialog")
    # Badges come from the published model failures once the results arrive.
    expect(library.locator('[data-challenge="flagger"] .beat-ai-badge')).to_be_visible(timeout=30_000)
    assert "Claude Haiku 5.5" in library.locator('[data-challenge="flagger"] .beat-ai-badge').get_attribute("title")
    expect(library.locator('[data-challenge="door-zone"] .beat-ai-badge')).to_have_count(0)
    expect(library.locator('[data-challenge="flagger"]')).to_contain_text("3 attempts")
    expect(library.get_by_role("button", name="Surprise me")).to_be_enabled()
    library.get_by_role("combobox", name="Filter by weather").select_option("rain")
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # The replay deck: speeds, ends, the drive-time status and the incident ticks.
    page.evaluate("() => { window.__jev.world.paused = false; window.__jev.advance(8); }")
    state = page.evaluate(
        """() => {
      const app = window.__jev, lab = app.lab, frames = app.recorder.frames;
      app.recorder.markers.push({ t: frames.at(-1).t - 0.5, type: 'collision' });
      lab.update(app.recorder, performance.now());
      lab.openReplay();
      const speeds = [...lab.speedSelect.options].map((o) => o.value);
      const tick = lab.incidentTicks.querySelector('button.replay-tick');
      tick.click();
      const atTick = Number(lab.slider.value);
      const target = Math.max(frames[0].t, app.recorder.markers.at(-1).t - 3);
      const expected = frames.findLastIndex((f) => f.t <= target);
      lab.jump(0);
      const oldest = Number(lab.slider.value);
      lab.jump(Infinity);
      const latest = Number(lab.slider.value);
      const status = lab.replayStatus.textContent;
      const valuetext = lab.slider.getAttribute('aria-valuetext');
      const tryDisabled = lab.tryCandidate.disabled === !lab.branchCandidate.value;
      lab.live();
      return { speeds, atTick, expected, oldest, latest, last: frames.length - 1, status, valuetext, tryDisabled };
    }"""
    )
    assert state["speeds"] == ["0.25", "0.5", "1", "2", "4"], state
    assert state["atTick"] == state["expected"], state
    assert state["oldest"] == 0 and state["latest"] == state["last"], state
    assert "s into the drive · checkpoint" in state["status"], state
    assert state["valuetext"].endswith("seconds into the drive"), state
    assert state["tryDisabled"], state

    # The library keeps its filters through a reload in the same tab.
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
    # The reload brings rendering back: software WebGL on a CI runner can then starve the page of the
    # time a click needs, so draw nothing and hold the world still again, as at the start.
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
    page.evaluate("() => window.__jev.lab.challenges()")
    expect(page.get_by_role("combobox", name="Filter by weather")).to_have_value("rain")
    page.evaluate("() => window.__jev.lab.home()")
    # The footer counts the bundled maps from the catalog.
    expect(page.locator(".lab-footer span").first).to_contain_text("Canadian cities", timeout=30_000)
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # Drive history: sort, road-test filter, CSV export and the way back from a report.
    page.evaluate(
        """() => {
      const base = { model_version: 1, driver: 'manual', status: 'arrived', qualified: true, grade: 'B', tips: ['x'], incidents: [],
        categories: { safety: 90, legality: 85, comfort: 80, control: 88 }, max_kmh: 48 };
      localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([
        { ...base, title: 'Free drive', map: 'Kitsilano', score: 70, distance_m: 2400, elapsed_s: 311,
          started_at: '2026-11-27T18:05:00Z' },
        { ...base, title: 'Annex road test', map: 'Annex', score: 91, distance_m: 1800, elapsed_s: 274,
          started_at: '2026-11-26T09:12:00Z', config: { challenge: 'road-test-toronto' } },
      ]));
      window.__jev.driveReport.showHistory();
    }"""
    )
    dialog = page.get_by_role("dialog", name="Drive report")
    entries = dialog.locator(".history-entry")
    expect(entries).to_have_count(2)
    dialog.get_by_role("combobox", name="Sort drive history").select_option("score")
    expect(entries.first).to_contain_text("Annex road test")
    dialog.get_by_role("combobox", name="Filter by drive type").select_option("road-test")
    expect(entries).to_have_count(1)
    with page.expect_download() as history_csv:
        dialog.get_by_role("button", name="Export CSV").click()
    rows = history_csv.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert len(rows) == 2 and ",road-test,road-test-toronto," in rows[1], rows
    entries.first.click()
    dialog.get_by_role("button", name="← Your drives").click()
    expect(dialog.get_by_role("combobox", name="Filter by drive type")).to_have_value("road-test")
    expect(entries).to_have_count(1)
    print("✓ app: library badges and filters, replay deck, history sort, filter, CSV and back", flush=True)


def check_results(page, url):
    page.goto(url + "/results")
    expect(page.locator("#results-status")).to_contain_text("committed", timeout=TIMEOUT_MS)
    link = page.locator("#results-open").get_by_role("link", name="Watch the replay").first
    expect(link).to_be_visible()
    link.click()
    page.wait_for_function("new URL(location.href).searchParams.has('replay')")
    replay = parse_qs(page.evaluate("location.search").lstrip("?")).get("replay")
    assert replay in (["jev-flagger"], ["claude-haiku-flagger"], ["jev-right-on-red"], ["jev-unprotected-left"]), replay
    player = page.locator(".published-replay-player")
    expect(player).to_be_visible(timeout=60_000)
    expect(page.get_by_role("checkbox", name="Loop playback")).to_be_visible()
    expect(page.locator(".published-replay-keys")).to_contain_text("comma and full stop")
    page.goto(url + "/results?replay=jev-flagger&at=0&speed=0.5#replay-heading")
    expect(page.get_by_role("combobox", name="Playback speed")).to_have_value("0.5", timeout=60_000)
    player.focus()
    active = "() => Number(document.querySelector('.published-replay-log li.active')?.dataset.index ?? -1)"
    start = page.evaluate(active)
    page.keyboard.press(".")
    first = page.evaluate(active)
    page.keyboard.press(".")
    second = page.evaluate(active)
    page.keyboard.press(",")
    back = page.evaluate(active)
    assert first == start + 1 and second == first + 1 and back == first, (start, first, second, back)
    print("✓ results: gallery links from the open track, loop, keys and speed links", flush=True)


def check(url, chromium=None):
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        for name, run in (("arena", check_arena), ("app", check_app), ("results", check_results)):
            # (the app's content security policy forbids the eval Playwright's helpers use)
            context = browser.new_context(
                viewport={"width": 1440, "height": 900}, accept_downloads=True, bypass_csp=True
            )
            page = context.new_page()
            page.on("pageerror", lambda error: errors.append(str(error)))
            if name == "arena":
                run(page, url, errors)
            else:
                run(page, url)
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
