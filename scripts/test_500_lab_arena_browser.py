"""Playwright checks for the drive lab, arena and leaderboard additions of the 500-improvement batch
(worker 06) against a running local app: the arena's address-bar filters, CSV columns, details
navigation and saved choices; the practice library, drive history and replay deck in the app; and the
leaderboard's gallery links and replay player.

uv run --locked --with playwright==1.65.2 python scripts/test_500_lab_arena_browser.py --url http://127.0.0.1:8322
Requires Playwright and its Chromium browser (or --chromium /path/to/chromium).
"""

import argparse
import json
import re
import sys
from urllib.parse import parse_qs

from playwright.sync_api import expect, sync_playwright
from k3_leaderboard_demo_browser import check_k3_results
from practice_goals_browser import check_practice_goals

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
    # (realtime waits out every simulated second: Rules drives these two in about 35 s, where Four-way
    # stop and Right on red took 150)
    page.locator("#arena-custom").select_option(["amber-clear", "bus-lanes"])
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
    page.locator("#arena-search").fill("bus")
    # (the address changes in place; read it from the page rather than Playwright's navigation record)
    query = parse_qs(page.evaluate("location.search").lstrip("?"))
    assert query == {"q": ["bus"], "agent": ["rules"], "sort": ["0"], "dir": ["desc"]}, query
    expect(page.locator("#arena-results tr")).to_have_count(1)
    # The CSV keeps the table's columns and adds the attempt's identifiers and conditions.
    with page.expect_download() as download:
        page.locator("#arena-csv").click()
    csv = download.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert csv[0].endswith("Cost,Agent ID,Challenge ID,Map,Seed,Weather,Time of day,Decision clock,Failures"), csv[0]
    assert len(csv) == 2 and ",rules,bus-lanes,mount_pleasant," in csv[1] and ",realtime," in csv[1], csv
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
    check_backup_preview(page)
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


def check_backup_preview(page):
    record = {"version": 1, "attempts": 2, "completed": True, "best_score": 92, "last_at": "2026-11-15T12:00:00Z"}
    road = {
        "version": 1,
        "attempts": 3,
        "passes": 1,
        "last_at": record["last_at"],
        "best": {"at": record["last_at"], "pass": True, "fails": 0, "demerits": 2},
    }
    saved = {"flagger": record, "pothole-season": record, "door-zone": record}
    backup = {
        "format": "jev-practice-backup/1",
        "practice": {
            "flagger": {**record, "attempts": 1, "note": "PRIVATE-NOTE"},
            "door-zone": record,
            "right-on-red": record,
        },
        "road_tests": {"road-test-toronto": {**road, "best": {**road["best"], "demerits": 1}}},
    }
    page.evaluate(
        """([saved, road]) => {
      localStorage.setItem("jev-fsd-practice-v1", JSON.stringify(saved));
      localStorage.setItem("jev-fsd-road-tests-v1", JSON.stringify({"road-test-toronto":road}));
      window.__jev.lab.challenges();
    }""",
        [saved, road],
    )
    input_file = page.get_by_label("Import practice progress JSON")
    panel = page.get_by_role("region", name="Preview progress restore")
    status = page.locator(".practice-backup-status")
    backup_file = {"name": "progress.json", "mimeType": "application/json", "buffer": json.dumps(backup).encode()}
    input_file.set_input_files(backup_file)
    expect(panel.get_by_role("heading", name="Preview progress restore")).to_be_focused()
    expect(panel).to_contain_text("1 to add · 1 to replace · 1 to remove · 1 unchanged")
    panel.get_by_text("Inspect changes to challenges").press("Enter")
    expect(panel.get_by_text("Attempts · 2 → 1")).to_be_visible()
    panel.get_by_text("Inspect changes to road tests").press("Enter")
    expect(panel.get_by_text("Best attempt demerits · 2 → 1")).to_be_visible()
    assert "PRIVATE-NOTE" not in panel.text_content()
    assert page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))") == saved
    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        for element in [
            panel,
            panel.get_by_role("button", name="Restore this backup"),
            panel.get_by_role("button", name="Cancel import"),
        ]:
            box = element.bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= 391
    finally:
        page.set_viewport_size(viewport)
    panel.get_by_role("button", name="Cancel import").press("Enter")
    expect(input_file).to_be_focused()
    expect(panel).to_be_hidden()
    input_file.set_input_files(backup_file)
    expect(panel).to_contain_text("1 to add · 1 to replace · 1 to remove · 1 unchanged")
    page.evaluate("""() => { const k = "jev-fsd-practice-v1"; const records = JSON.parse(localStorage.getItem(k));
      records["door-zone"].attempts = 4; localStorage.setItem(k, JSON.stringify(records)); }""")
    restore = panel.get_by_role("button", name="Restore this backup")
    restore.press("Enter")
    expect(status).to_contain_text("Review the updated preview")
    expect(panel).to_contain_text("1 to add · 2 to replace · 1 to remove · 0 unchanged")
    page.once("dialog", lambda dialog: dialog.dismiss())
    restore.press("Enter")
    expect(status).to_contain_text("Import cancelled")
    assert page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))['door-zone'].attempts") == 4
    input_file.set_input_files(backup_file)
    page.once("dialog", lambda dialog: dialog.accept())
    restore.press("Enter")
    expect(status).to_contain_text("Imported 3 challenges and 1 road test.")
    stored = page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-practice-v1'))")
    assert (
        set(stored) == set(backup["practice"])
        and stored["flagger"]["attempts"] == 1
        and "note" not in stored["flagger"]
    )
    expect(input_file).to_be_focused()
    print("✓ Drive Lab restore preview, record differences, cancel, changed storage and consent", flush=True)


def check_progress_locks(page, url):
    page.goto(url + "/?challenge=flagger&drive=manual&quality=low", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
    other = page.context.new_page()
    other.goto(url + "/favicon.svg")
    lock_name = page.evaluate("import('/js/lab/practice.js').then(m => m.PRACTICE_LOCK)")

    def hold():
        other.evaluate(
            """name => new Promise((entered, reject) => {
          navigator.locks.request(name, () => new Promise(release => { window.release = release; entered(); })).catch(reject);
        })""",
            lock_name,
        )

    def pending(count):
        page.wait_for_function(
            "async ([name, n]) => (await navigator.locks.query()).pending.filter(x => x.name === name).length === n",
            arg=[lock_name, count],
        )

    try:
        hold()
        assert page.evaluate("""() => {
          const app = window.__jev;
          app.world.paused = false;
          window.done = app.finishDrive('finished');
          return window.done === app.finishDrive('finished');
        }""")
        pending(1)
        assert page.evaluate("""() => {
          const app = window.__jev, t = app.world.t;
          app.advance(.25);
          return app.world.t === t && !app.driveReport.dialog.open &&
            !localStorage.getItem('jev-fsd-practice-v1') && !localStorage.getItem('jev-fsd-drives-v1');
        }""")
        other.evaluate("window.release()")
        page.evaluate("window.done")
        assert page.evaluate("""() => window.__jev.driveReport.dialog.open &&
          JSON.parse(localStorage.getItem('jev-fsd-drives-v1'))[0].practice.saved &&
          JSON.parse(localStorage.getItem('jev-fsd-practice-v1')).flagger.attempts === 1""")
        page.evaluate("""() => { window.__jev.driveReport.dialog.close(); window.__jev.lab.challenges(); }""")
        file = {"format": "jev-practice-backup/1", "practice": {}, "road_tests": {}}
        page.get_by_label("Import practice progress JSON").set_input_files(
            {"name": "empty.json", "mimeType": "application/json", "buffer": json.dumps(file).encode()}
        )
        preview = page.get_by_role("region", name="Preview progress restore")
        expect(preview).to_contain_text("1 to remove")
        hold()
        other.evaluate("""async () => {
          const { savePractice, saveRoadTest } = await import('/js/lab/practice.js');
          const { challengeById, challengeConfig } = await import('/js/lab/challenges.js');
          const report = JSON.parse(localStorage.getItem('jev-fsd-drives-v1'))[0];
          const next = { ...report, started_at: new Date(Date.parse(report.started_at) + 1000).toISOString() };
          const test = challengeById('road-test-toronto');
          window.saves = Promise.all([
            savePractice(challengeById('flagger'), next),
            saveRoadTest(test, { ...next, config: challengeConfig(test) }, { available: true, pass: true, demerits: 1, fails: [] }),
          ]);
        }""")
        pending(2)
        # The action obtained consent while the other tab still holds the lock.
        confirmations = []

        def accept(dialog):
            confirmations.append(dialog.message)
            dialog.accept()

        page.once("dialog", accept)
        preview.get_by_role("button", name="Restore this backup").press("Enter")
        assert len(confirmations) == 1 and "Replace all saved" in confirmations[0]
        pending(3)
        page.evaluate(
            "async () => { const m = await import('/js/lab/practice.js'); window.snapshot = m.exportPracticeBackup(); }"
        )
        pending(4)
        other.evaluate("window.release()")
        assert other.evaluate("window.saves.then(values => values.every(v => v.available))")
        snapshot = page.evaluate("window.snapshot")
        assert (
            snapshot["practice"]["flagger"]["attempts"] == 2
            and snapshot["road_tests"]["road-test-toronto"]["passes"] == 1
        )
        expect(page.locator(".practice-backup-status")).to_contain_text("Review the updated preview")
        assert preview.get_by_text("0 to add · 0 to replace · 1 to remove · 0 unchanged").count() == 2
        # Cancelling a restore already queued behind another tab invalidates that request.
        hold()
        page.once("dialog", accept)
        preview.get_by_role("button", name="Restore this backup").press("Enter")
        pending(1)
        preview.get_by_role("button", name="Cancel import").press("Enter")
        other.evaluate("window.release()")
        assert page.evaluate(
            """async name => {
          await navigator.locks.request(name, () => {});
          return JSON.parse(localStorage.getItem('jev-fsd-practice-v1')).flagger.attempts === 2;
        }""",
            lock_name,
        )
        hold()
        page.get_by_role("button", name="Reset progress").click()
        page.get_by_role("button", name="Confirm reset?").click()
        pending(1)
        assert other.evaluate("!!localStorage.getItem('jev-fsd-road-tests-v1')")
        other.evaluate("window.release()")
        expect(page.locator(".practice-backup-status")).to_contain_text("progress cleared")
        assert other.evaluate(
            "!localStorage.getItem('jev-fsd-practice-v1') && !localStorage.getItem('jev-fsd-road-tests-v1')"
        )
    finally:
        other.close()
    print("✓ two-tab progress lock, finish ordering, stale consent, cancelled restore, export and reset", flush=True)


def check_finish_before_navigation(page, url):
    other = page.context.new_page()
    other.goto(url + "/favicon.svg")
    try:
        for challenge, collection, target in (
            ("flagger", "jev-fsd-practice-v1", "map=kitsilano"),
            ("road-test-toronto", "jev-fsd-road-tests-v1", "challenge=door-zone"),
            ("door-zone", "jev-fsd-practice-v1", "challenge=flagger"),
        ):
            page.goto(url + f"/?challenge={challenge}&drive=manual&quality=low", wait_until="domcontentloaded")
            page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
            page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
            original = page.url
            lock = other.evaluate("import('/js/lab/practice.js').then(m => m.PRACTICE_LOCK)")
            other.evaluate(
                """name => new Promise((held, reject) => {
                  navigator.locks.request(name, () => new Promise(release => { window.release = release; held(); })).catch(reject);
                })""",
                lock,
            )
            page.evaluate("() => { window.__jev.finishDrive('finished'); }")
            other.wait_for_function(
                "async name => (await navigator.locks.query()).pending.some(x => x.name === name)", arg=lock
            )
            if challenge == "flagger":
                page.locator("#explore-world").click()
                page.locator('.city-card[data-map="kitsilano"]').click()
            elif challenge == "door-zone":
                page.evaluate("""async () => {
                  const { GOAL_KEY, storeGoal } = await import('/js/lab/practice-goals.js');
                  await storeGoal({objective: 'attempts', scope: 'flagger', target: 2, version: 1}, localStorage.getItem(GOAL_KEY));
                }""")
                more = page.locator("#trip-more-toggle")
                if more.get_attribute("aria-expanded") == "false":
                    more.click()
                page.get_by_role("button", name="Challenges", exact=True).click()
                goal_region = page.get_by_role("region", name="Your practice goal")
                goal_region.get_by_role("link", name="Practise", exact=False).press("Enter")
            else:
                more = page.locator("#trip-more-toggle")
                if more.get_attribute("aria-expanded") == "false":
                    more.click()
                page.get_by_role("button", name="Challenges", exact=True).click()
                link = page.locator('a[data-challenge="door-zone"]')
                page.evaluate(
                    """() => {
                      window.linkClicks = [];
                      window.addEventListener('click', e => {
                        if (e.target.closest('a[data-challenge="door-zone"]'))
                          window.linkClicks.push([e.ctrlKey, e.defaultPrevented]);
                      });
                    }"""
                )
                link.click(modifiers=["Control"])
                link.focus()
                link.press("Enter")
                assert page.evaluate("window.linkClicks") == [[True, False], [False, True]]
            assert page.url == original, (
                f"Navigation left the finished {challenge} while its save was queued: {page.url}"
            )
            if challenge == "flagger":
                expect(page.locator("#explorer-maps")).to_have_attribute("aria-busy", "true")
                expect(page.get_by_text("Opening Kitsilano…", exact=True)).to_be_visible()
            assert other.evaluate(
                "([key, id]) => !JSON.parse(localStorage.getItem(key))?.[id]", [collection, challenge]
            )
            assert other.evaluate(
                "id => !(JSON.parse(localStorage.getItem('jev-fsd-drives-v1')) || []).some(r => r.config.challenge === id)",
                challenge,
            )
            other.evaluate("window.release()")
            page.wait_for_url(re.compile(re.escape(target)), wait_until="commit", timeout=TIMEOUT_MS)
            assert page.evaluate(
                """([key, id]) => JSON.parse(localStorage.getItem(key))[id].attempts === 1 &&
                  JSON.parse(localStorage.getItem('jev-fsd-drives-v1')).filter(r => r.config.challenge === id && r.practice.saved).length === 1""",
                [collection, challenge],
            )
    finally:
        other.close()
    print("✓ city switch and Drive Lab links preserve a queued finish and native modified clicks", flush=True)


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


# ---- Second-thousand batch (lab-arena): the arena, library, history and leaderboard additions ----


def check_k2_arena(page, url, errors):
    page.goto(url + "/arena")
    # (a saved manual drive of a challenge the run below includes, for Your challenge drives)
    page.evaluate(
        """() => localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([{
      model_version: 1, title: 'Four-way stop', map: 'Toronto', driver: 'manual', status: 'arrived', qualified: true,
      score: 84, grade: 'B', tips: [], incidents: [], elapsed_s: 41, started_at: '2026-11-26T09:12:00Z',
      off_road_s: 0, collisions: 1, red_lights: 0, stop_signs: 0, failed_to_yield: 0, resets: 0,
      categories: { safety: 50, legality: 85, comfort: 80, control: 88 }, config: { challenge: 'four-way-stop' } }]))"""
    )
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    expect(page.locator("#manual-attempts")).to_contain_text("failed: collision")
    # The plan line counts drives × agents before anything runs.
    expect(page.locator("#arena-plan")).to_contain_text("× 2 agents")
    expect(page.locator("#arena-plan")).to_contain_text("no model calls")
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom").select_option(["four-way-stop", "right-on-red"])
    expect(page.locator("#arena-plan")).to_have_text("2 drives × 2 agents = 4 attempts · no model calls")
    page.locator("#arena-run").click()
    expect(page.locator("#arena-status")).to_contain_text("Complete", timeout=TIMEOUT_MS)
    expect(page).to_have_title("Agent arena · Jev Drive Lab")
    expect(page.locator("#arena-status")).to_contain_text("Rules ")
    expect(page.locator("#arena-run-description")).to_contain_text("2 agents (Rules")
    expect(page.locator("#arena-run-description")).to_contain_text("2 drives · lockstep clock · guarded track")
    expect(page.locator("#arena-results tr")).to_have_count(4)
    page.locator("#arena-search").fill("Beltline")
    expect(page.locator("#arena-match-count")).to_have_text("2 of 4 attempts")
    page.locator("#arena-search").clear()
    expect(page.locator("#arena-totals")).to_contain_text("4 attempts shown")
    expect(page.locator("#manual-attempts")).to_contain_text("In the evaluation shown: Rules ")
    page.get_by_role("button", name="Copy link to this view").click()
    expect(page.locator("#arena-copy-status")).not_to_have_text("")
    # The map facet lists the places in the run and is kept in the address.
    page.locator("#arena-filter-map").select_option("calgary")
    expect(page.locator("#arena-results tr")).to_have_count(2)
    assert parse_qs(page.evaluate("location.search").lstrip("?")).get("map") == ["calgary"]
    page.locator("#arena-filter-split").check()
    assert parse_qs(page.evaluate("location.search").lstrip("?")).get("split") == ["1"]
    page.get_by_role("button", name="Clear filters").click()
    expect(page.locator("#arena-results tr")).to_have_count(4)
    assert page.evaluate("location.search") == ""
    # A summary card narrows the table to its agent.
    page.locator(".agent-summary").first.get_by_role("button", name="Show only its attempts").click()
    expect(page.locator("#arena-filter-agent")).to_have_value("rules")
    expect(page.locator("#arena-results tr")).to_have_count(2)
    page.get_by_role("button", name="Clear filters").click()
    # / focuses the search from outside a field.
    page.locator("h1").click()
    page.keyboard.press("/")
    expect(page.locator("#arena-search")).to_be_focused()
    # The open attempt is marked in the table; ← and → step through it.
    page.locator(".result-button").first.click()
    expect(page.locator("#arena-results tr.current")).to_have_count(1)
    page.locator("#details-heading").focus()
    page.keyboard.press("ArrowRight")
    expect(page.locator(".details-position")).to_have_text("2 of 4 in the table")
    page.get_by_role("button", name="Copy summary").click()
    expect(page.locator(".details-copy-status")).not_to_have_text("")
    expect(page.locator("#details-content")).to_contain_text("The lesson:")
    # (the second attempt is the cautious starter's: its own agent can be watched too)
    expect(page.get_by_role("link", name="Watch Cautious starter drive it")).to_have_count(1)
    page.keyboard.press("Escape")
    expect(page.locator(".result-button").first).to_be_focused()
    expect(page.locator("#arena-results tr.current")).to_have_count(0)
    # The summary exports one row per agent.
    with page.expect_download() as summary:
        page.locator("#arena-summary-csv").click()
    lines = summary.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert lines[0].startswith("Agent,Agent ID,Attempts,Passes") and len(lines) == 3, lines
    # Export, then drop the file on the saved-evaluations panel to import it.
    with page.expect_download() as exported:
        page.locator("#arena-export").click()
    text = exported.value.path().read_text(encoding="utf-8")
    page.evaluate(
        """(text) => {
      const data = new DataTransfer();
      data.items.add(new File([text], 'evaluation.json', { type: 'application/json' }));
      const panel = document.querySelector('.arena-history');
      panel.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
      panel.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }""",
        text,
    )
    expect(page.locator("#arena-status")).to_contain_text("Imported 4 attempts", timeout=60_000)
    # Against the first run as the baseline nothing changed, and the CSV adds the baseline columns.
    baseline = page.locator("#arena-baseline")
    expect(baseline.locator("option").nth(2)).to_contain_text("2 shared drives")
    baseline.select_option("1")
    expect(page.locator("#comparison-status")).to_contain_text(
        re.compile(r"\d+ now pass(es)?, \d+ now fails?, \d+ unchanged\.")
    )
    # (Rules against its own identical run: no outcome changed)
    page.locator("#arena-filter-agent").select_option("rules")
    page.locator("#arena-filter-changed").check()
    expect(page.locator("#arena-results")).to_contain_text("No matching drives.")
    page.get_by_role("button", name="Clear filters").click()
    with page.expect_download() as table:
        page.locator("#arena-csv").click()
    header = table.value.path().read_text(encoding="utf-8-sig").splitlines()[0]
    assert header.endswith("Baseline outcome,Baseline time s,Time delta s,Incident delta"), header
    # Set up again selects the run's drives and agents.
    page.locator("#arena-repeat").click()
    expect(page.locator("#arena-custom-count")).to_contain_text("2 of ")
    expect(page.locator("#arena-plan")).to_have_text("4 selected attempts · no model calls")
    expect(page.locator("#arena-run")).to_be_focused()
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    # The subset and its drives are remembered.
    expect(page.locator("#arena-subset")).to_have_value("custom")
    expect(page.locator("#arena-custom-count")).to_contain_text("2 of ")
    # At phone width the controls stack and the page does not scroll sideways.
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth") <= 391
    page.set_viewport_size({"width": 1440, "height": 900})
    print("✓ k2 arena: plan, facets, totals, details, summary CSV, drop import, baseline, set up again", flush=True)


def check_arena_recovery(page, url, _errors):
    page.route("**/api/status", lambda route: route.abort())
    page.goto(url + "/arena")
    expect(page.locator("#arena-status")).to_contain_text("Ready · server status unavailable")
    subset = page.locator("#arena-subset")
    subset.select_option("compound")
    expect(page.locator("#arena-plan")).to_contain_text("1 drive × 2 agents = 2 attempts")
    expect(page.locator("#arena-road-tests")).to_be_disabled()
    subset.select_option("custom")
    catalog = page.locator("#arena-custom")
    assert catalog.locator("optgroup").evaluate_all("(groups) => groups.map(g => g.label)") == [
        "Challenges",
        "Road tests",
        "Compound drives",
    ]
    catalog.select_option(["door-zone", "four-way-stop"])
    page.locator('#agents input[value="rules"]').uncheck()
    page.locator('#agents input[value="cautious"]').uncheck()
    page.reload()
    expect(page.locator("#arena-plan")).to_have_text("Select at least one agent.")
    expect(page.locator("#arena-run")).to_be_disabled()
    assert set(catalog.evaluate("(el) => [...el.selectedOptions].map(o => o.value)")) == {"door-zone", "four-way-stop"}
    page.locator('#agents input[value="rules"]').check()
    page.route("**/api/map?*", lambda route: route.abort())
    page.locator("#arena-run").click()
    expect(page.locator("#arena-status")).to_contain_text("Evaluation failed")
    expect(page.locator("#arena-run-description")).to_contain_text("0/2 attempts finished")
    with page.expect_download() as exported:
        page.locator("#arena-export").click()
    saved = json.loads(exported.value.path().read_text(encoding="utf-8"))
    assert saved["results"] == []
    assert saved["plan"]["attempts"] == [["door-zone", "rules"], ["four-way-stop", "rules"]]
    page.reload()
    expect(page.locator("#arena-status")).to_contain_text("Ready")
    page.locator("#arena-history").select_option("0")
    page.locator("#arena-unfinished").click()
    expect(page.locator("#arena-plan")).to_have_text("2 selected attempts · no model calls")
    page.locator("#arena-targeted summary").click()
    expect(page.locator("#arena-targeted-list li")).to_have_count(2)
    expect(catalog).to_be_disabled()
    page.locator("#arena-clear-targeted").click()
    expect(catalog).to_be_enabled()

    page.unroute("**/api/map?*")
    held = []
    page.route("**/api/map?*", lambda route: held.append(route))
    with page.expect_request("**/api/map?*"):
        page.locator("#arena-run").click()
    page.get_by_role("button", name="Stop evaluation").click()
    expect(page.locator("#arena-run")).to_be_disabled()
    expect(page.locator("#arena-status")).to_contain_text("Stopping")
    held[0].fulfill(json={})
    expect(page.locator("#arena-status")).to_contain_text("Stopped")
    expect(page.locator("#arena-run")).to_be_enabled()
    subset.select_option("")
    page.locator('#agents input[value="cautious"]').check()
    page.locator("#arena-road-tests").check()
    page.get_by_text("Add a trusted local agent").click()

    def serve_agent(route):
        index = route.request.url.rsplit("-", 1)[-1].removesuffix(".js")
        route.fulfill(
            body=f'export default {{ id: "arena-test-{index}", label: "Arena test {index}", create() {{}} }};',
            content_type="text/javascript",
        )

    page.route("**/arena-test-agent-*.js", serve_agent)
    for i in range(3):
        field = page.locator("#agent-module")
        field.fill(f"/arena-test-agent-{i}.js")
        field.press("Enter")
        expect(page.locator(f'#agents input[value="arena-test-{i}"]')).to_be_checked()
    expect(page.locator("#arena-plan")).to_contain_text("Choose at most 300 attempts")
    expect(page.locator("#arena-run")).to_be_disabled()
    saved["plan"]["attempts"] = [["door-zone", "jev"]]
    page.locator("#arena-import").set_input_files(
        {"name": "jev-recovery.json", "mimeType": "application/json", "buffer": json.dumps(saved).encode()}
    )
    expect(page.locator("#arena-status")).to_contain_text("Imported 0 attempts")
    page.locator("#arena-unfinished").click()
    expect(page.locator("#arena-plan")).to_contain_text("1 call a model and use your API budget")
    expect(page.locator("#arena-run")).to_be_disabled()
    page.locator("#arena-history").select_option("0")
    expect(page.locator("#arena-targeted")).to_be_hidden()
    expect(page.locator('#agents input[value="jev"]')).not_to_be_checked()
    print(
        "✓ arena recovery: offline setup, compound selection, pre-run preferences and zero-result recovery", flush=True
    )


def check_k2_app(page, url):
    page.goto(url + "/?quality=low", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
    page.evaluate(
        """async () => {
      const { challengeById } = await import('/js/lab/challenges.js');
      const now = new Date().toISOString(), version = challengeById('flagger').version || 1;
      localStorage.setItem('jev-fsd-practice-v1', JSON.stringify({
        flagger: { version, attempts: 2, completed: true, best_score: 82, last_at: now },
      }));
      window.__jev.lab.challenges();
    }"""
    )
    library = page.locator(".lab-dialog")
    expect(library.locator(".library-progress-text")).to_contain_text("1 of 60 challenges completed cleanly")
    expect(library.locator(".library-progress-text")).to_contain_text("road tests passed")
    expect(library.locator('[data-challenge="flagger"] .challenge-last-tried')).to_have_text("Last tried today")
    city = library.get_by_role("combobox", name="Filter by city")
    assert any("(" in text for text in city.locator("option").all_text_contents())
    library.get_by_role("combobox", name="Sort challenges").select_option("recent")
    expect(library.locator(".challenge-grid [data-challenge]").first).to_have_attribute("data-challenge", "flagger")
    models = library.get_by_role("combobox", name="Filter by published model results")
    models.select_option("model-failed")
    expect(library.locator('[data-challenge="flagger"]')).to_be_visible(timeout=30_000)
    models.select_option("beaten")
    expect(library.locator(".challenge-grid [data-challenge]")).to_have_count(1, timeout=30_000)
    expect(library.locator(".library-progress-text")).to_contain_text("you beat a published model on 1 of")
    chip = library.locator(".challenge-chip")
    expect(chip).to_have_count(1)
    chip.click()
    expect(models).to_have_value("")
    expect(library.locator(".challenge-chip")).to_have_count(0)
    with page.expect_download() as progress:
        library.get_by_role("button", name="Export CSV").click()
    rows = progress.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert rows[0] == "Type,ID,Title,City,Status,Attempts,Passes,Best,Last tried", rows[0]
    assert len(rows) == 1 + 60 + 2 and any(",flagger," in row and ",completed," in row for row in rows), rows[:3]
    page.evaluate("() => window.__jev.lab.dialog.close()")

    # Drive history: verdicts, personal bests, day headings, trend, undo, filters and the report.
    page.evaluate(
        """() => {
      // (both drives fall between local midnight and now, so a run just after midnight still reads "Today")
      const now = Date.now(), span = Math.min(12 * 60_000, now - new Date().setHours(0, 0, 0, 0));
      const at = (f) => new Date(now - f * span).toISOString();
      const base = { model_version: 1, map: 'Toronto', driver: 'manual', status: 'arrived', qualified: true, grade: 'B',
        tips: ['x'], categories: { safety: 90, legality: 85, comfort: 80, control: 88 }, max_kmh: 40, distance_m: 400,
        off_road_s: 0, collisions: 0, red_lights: 0, stop_signs: 0, failed_to_yield: 0, resets: 0,
        title: 'Four-way stop', config: { challenge: 'four-way-stop' } };
      localStorage.setItem('jev-fsd-drives-v1', JSON.stringify([
        { ...base, score: 88, elapsed_s: 40, incidents: [], started_at: at(0.5) },
        { ...base, score: 61, elapsed_s: 44, collisions: 1, incidents: [{ at_s: 3, at_m: 20, message: 'Collision' }],
          started_at: at(1) },
      ]));
      window.__jev.driveReport.showHistory();
    }"""
    )
    dialog = page.get_by_role("dialog", name="Drive report")
    entries = dialog.locator(".history-entry")
    expect(entries).to_have_count(2)
    expect(dialog.locator(".history-day")).to_have_text(["Today"])
    expect(dialog.locator(".history-verdict")).to_have_text(["Passed", "Failed"])
    expect(dialog.locator(".history-best")).to_have_count(1)
    expect(dialog.locator(".history-sparkline polyline")).to_have_count(1)
    expect(dialog.locator(".history-trend")).to_contain_text("Event-free: 1")
    assert "drive=manual" in dialog.locator(".history-retry").first.get_attribute("href")
    dialog.get_by_role("combobox", name="Filter by challenge verdict").select_option("fail")
    expect(entries).to_have_count(1)
    dialog.get_by_role("combobox", name="Filter by challenge verdict").select_option("")
    dialog.locator(".history-delete").last.click()
    expect(entries).to_have_count(1)
    dialog.get_by_role("button", name="Undo").click()
    expect(entries).to_have_count(2)
    dialog.get_by_role("combobox", name="Filter by when the drive started").select_option("today")
    expect(entries).to_have_count(2)
    with page.expect_download() as history_json:
        dialog.get_by_role("button", name="Export JSON").click()
    saved = json.loads(history_json.value.path().read_text(encoding="utf-8"))
    assert [r["score"] for r in saved] == [88, 61], saved
    with page.expect_download() as history_csv:
        dialog.get_by_role("button", name="Export CSV").click()
    lines = history_csv.value.path().read_text(encoding="utf-8-sig").splitlines()
    assert lines[0].endswith(",Verdict") and lines[1].endswith(",pass") and "fail: collision" in lines[2], lines
    entries.first.click()
    expect(dialog.locator(".report-previous")).to_contain_text("Since your last try")
    expect(dialog.locator(".report-previous")).to_contain_text("27 points higher")
    expect(dialog.locator(".report-position")).to_have_text("1 of 2")
    dialog.get_by_role("button", name="Next drive in the list").click()
    expect(dialog.locator(".report-position")).to_have_text("2 of 2")
    print("✓ k2 app: library progress, filters, chips, CSV; history verdicts, bests, undo; report", flush=True)


def check_k2_results(page, url):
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
    expect(page.locator("#results-status")).to_contain_text("committed", timeout=TIMEOUT_MS)
    expect(page.locator("#results-summary")).to_contain_text("%")
    challenges = page.locator("#results-challenges")
    expect(challenges.get_by_role("columnheader", name="You")).to_have_count(1)
    expect(challenges.locator("tfoot")).to_contain_text("shown")
    assert challenges.locator("tbody th").first.get_attribute("title")
    assert challenges.locator(".row-agreement").count() > 0
    challenges.get_by_role("searchbox").fill("flagger")
    expect(challenges.locator("tbody tr").first.locator(".you-cell")).to_have_text("✓ completed")
    challenges.get_by_role("button", name="Reset filters").click()
    hardest = challenges.locator(".results-hardest-link").first
    expect(hardest).to_be_visible()
    name = hardest.inner_text()
    hardest.click()
    expect(challenges.locator("tbody tr").first.locator("th")).to_contain_text(name)
    challenges.get_by_role("button", name="Copy link to this view").click()
    expect(challenges.locator(".results-copy-status")).not_to_have_text("")
    challenges.get_by_role("button", name="Reset filters").click()
    expect(page.locator("#results-city tfoot")).to_contain_text("shown")
    page.locator("h1").click()
    page.keyboard.press("/")
    assert page.evaluate("document.activeElement?.type") == "search"
    # The player: speed keys, digit jumps, the distance readout, the flagged-only log and next drive.
    page.goto(url + "/results?replay=jev-flagger&at=0#replay-heading")
    player = page.locator(".published-replay-player")
    expect(player).to_be_visible(timeout=60_000)
    player.focus()
    page.keyboard.press("]")
    expect(page.get_by_role("combobox", name="Playback speed")).to_have_value("1.5")
    page.keyboard.press("[")
    page.keyboard.press("[")
    expect(page.get_by_role("combobox", name="Playback speed")).to_have_value("0.5")
    page.keyboard.press("5")
    half = page.evaluate(
        "() => { const s = document.querySelector('.published-replay-track input'); return Number(s.value) / Number(s.max); }"
    )
    assert abs(half - 0.5) < 1e-3, half
    expect(page.locator(".published-replay-readout")).to_contain_text("m driven")
    flagged = page.get_by_role("checkbox", name="Flagged decisions only")
    if flagged.is_enabled():
        flagged.check()
        hidden = page.evaluate(
            "() => [...document.querySelectorAll('.published-replay-log li')].every((li) => li.hidden !== li.classList.contains('flagged'))"
        )
        assert hidden, "the flagged-only log hides every unflagged decision and only those"
    expect(page.get_by_role("button", name="Save frame")).to_be_visible()
    # A moment copied with Loop on opens with it on.
    page.goto(url + "/results?replay=jev-flagger&at=2&loop=1#replay-heading")
    expect(page.get_by_role("checkbox", name="Loop playback")).to_be_checked(timeout=60_000)
    page.get_by_role("button", name="Next published drive").click()
    expect(page.get_by_role("combobox", name="Published drive")).to_have_value("jev-unprotected-left")
    print("✓ k2 results: percentages, You column, totals, hardest drives, copy link, player keys", flush=True)


def check_k3_arena(page, url, _errors):
    page.add_init_script(
        """window.notices = [];
      window.Notification = class { constructor(title, { body }) { window.notices.push([title, body]); }
        static permission = 'granted'; static requestPermission = async () => 'granted'; close() {} };"""
    )
    page.goto(url + "/arena")
    expect(page.locator("#arena-status")).to_contain_text("Ready", timeout=TIMEOUT_MS)
    page.locator('#agents input[value="cautious"]').uncheck()
    page.locator("#arena-subset").select_option("custom")
    page.locator("#arena-custom").select_option(["amber-clear"])
    page.get_by_role("checkbox", name="Notify me when an evaluation finishes").check()
    page.evaluate("Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })")
    page.locator("#arena-run").click()
    page.wait_for_function("window.notices.length > 0", timeout=TIMEOUT_MS)
    assert page.evaluate("window.notices") == [["Evaluation complete", "1/1 passes"]]
    page.evaluate("delete document.hidden")
    # Run details set the same attempt up again.
    page.locator(".result-button").first.click()
    page.get_by_role("button", name="Set up this attempt again").click()
    expect(page.locator("#arena-targeted-list li")).to_have_count(1)
    expect(page.locator("#arena-targeted-list li")).to_contain_text("Rules")
    expect(page.locator("#arena-run")).to_be_focused()
    # An attempt that ran out of time says so in its outcome cell.
    with page.expect_download() as download:
        page.locator("#arena-export").click()
    run = json.loads(download.value.path().read_text(encoding="utf-8"))
    with page.expect_download() as download:
        page.locator("#arena-export-shown").click()
    assert json.loads(download.value.path().read_text(encoding="utf-8"))["results"] == run["results"]
    result = run["results"][0]
    result.update(arrived=False, **{"pass": False}, failures=["timeout"])
    result["report"]["status"] = "timeout"
    page.locator("#arena-import").set_input_files(
        {"name": "late.json", "mimeType": "application/json", "buffer": json.dumps(run).encode()}
    )
    expect(page.locator("#arena-results tr").first).to_contain_text(
        f"Did not arrive within the {result['limit_s']} s limit"
    )
    print("✓ k3 arena: background notification, setting an attempt up again, time limit in the outcome", flush=True)


def check_k3_app(page, url):
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.goto(url + "/?quality=low", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.lab", timeout=TIMEOUT_MS)
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
    record = {"version": 1, "attempts": 2, "completed": True, "best_score": 82, "last_at": "2026-12-01T10:00:00Z"}
    key = "jev-fsd-practice-v1"
    page.evaluate(
        "([key, saved]) => { localStorage.setItem(key, JSON.stringify(saved)); window.__jev.lab.challenges(); }",
        [key, {"flagger": record}],
    )
    library = page.locator(".lab-dialog")
    meter = library.locator("[aria-valuetext]").first
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"1 of 60"))
    expect(library.locator(".practice-day a")).to_have_count(3)
    expect(library.locator('[data-challenge="flagger"] .challenge-to-beat')).to_contain_text(
        re.compile(r"Time to beat: [\d.]+ s \("), timeout=30_000
    )
    # The challenges shown copy as links.
    library.get_by_role("searchbox").first.fill("flagger")
    shown = library.locator(".challenge-grid [data-challenge]:visible").count()
    library.get_by_role("button", name="Copy links").click()
    expect(library.locator(".challenge-link-status")).to_contain_text("Copied")
    copied = page.evaluate("navigator.clipboard.readText()").splitlines()
    assert 0 < len(copied) <= shown and all("challenge=" in line for line in copied), copied
    library.get_by_role("searchbox").first.fill("")
    # Progress saved in another tab shows here.
    other = page.context.new_page()
    other.goto(url + "/arena")
    other.evaluate(
        "([key, saved]) => localStorage.setItem(key, JSON.stringify(saved))",
        [key, {"flagger": record, "door-zone": record}],
    )
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"2 of 60"))
    other.close()
    # Reset progress can be undone.
    library.get_by_role("button", name="Reset progress").click()
    library.locator("button.confirming").click()
    expect(library.locator(".practice-backup-status")).to_contain_text("progress cleared")
    expect(meter).to_have_attribute("aria-valuetext", re.compile(r"0 of 60"))
    library.locator(".practice-reset-undo").click()
    expect(library.locator(".practice-backup-status")).to_have_text("Reset undone. Your progress is back.")
    assert set(page.evaluate("key => JSON.parse(localStorage.getItem(key))", key)) == {"flagger", "door-zone"}
    # Undo never replaces progress recorded since the reset.
    library.get_by_role("button", name="Reset progress").click()
    library.locator("button.confirming").click()
    expect(library.locator(".practice-backup-status")).to_contain_text("progress cleared")
    page.evaluate("([key, saved]) => localStorage.setItem(key, JSON.stringify(saved))", [key, {"door-zone": record}])
    library.locator(".practice-reset-undo").click()
    expect(library.locator(".practice-backup-status")).to_contain_text("Progress changed since the reset.")
    assert set(page.evaluate("key => JSON.parse(localStorage.getItem(key))", key)) == {"door-zone"}
    # Saved progress that cannot be read is said to be.
    expect(library.locator(".practice-unreadable")).to_be_hidden()
    page.evaluate("key => { localStorage.setItem(key, '{broken'); window.__jev.lab.challenges(); }", key)
    expect(page.locator(".practice-unreadable")).to_be_visible()
    page.evaluate(
        """key => { localStorage.removeItem(key); localStorage.removeItem('jev-fsd-drives-v1');
      window.__jev.lab.dialog.close(); window.__jev.driveReport.showHistory(); }""",
        key,
    )

    # Importing into an empty history brings its filters and exports with it.
    dialog = page.get_by_role("dialog", name="Drive report")
    expect(dialog.locator(".history-filters")).to_be_hidden()
    base = {
        "model_version": 1,
        "title": "Four-way stop",
        "map": "Toronto",
        "driver": "manual",
        "status": "arrived",
        "qualified": True,
        "grade": "B",
        "tips": ["x"],
        "incidents": [],
        "categories": {"safety": 90, "legality": 85, "comfort": 80, "control": 88},
        "max_kmh": 40,
        "distance_m": 400,
        "off_road_s": 0,
        "collisions": 0,
        "red_lights": 0,
        "stop_signs": 0,
        "failed_to_yield": 0,
        "resets": 0,
        "config": {"challenge": "four-way-stop"},
    }
    drives = [
        {**base, "score": 88, "elapsed_s": 80, "started_at": "2026-12-02T10:00:00Z"},
        {**base, "score": 61, "elapsed_s": 100, "started_at": "2026-12-01T10:00:00Z", "driver": "rules"},
    ]
    dialog.locator(".history-import input").set_input_files(
        {"name": "drives.json", "mimeType": "application/json", "buffer": json.dumps(drives).encode()}
    )
    expect(dialog.locator(".history-entry")).to_have_count(2)
    expect(dialog.locator(".history-filters")).to_be_visible()
    expect(dialog.get_by_role("button", name="Export CSV")).to_be_enabled()
    expect(dialog.locator(".history-driven")).to_have_text("Driven: 0.8 km in 3 min")
    city = dialog.get_by_role("combobox", name="Filter by city")
    assert "Toronto" in city.locator("option").all_text_contents()
    # A report compares with any other saved drive of the same one, and keeps a note for its card.
    dialog.locator(".history-entry").first.click()
    picker = dialog.get_by_role("combobox", name="Saved drive to compare with")
    picker.select_option(index=1)
    table = dialog.locator(".attempt-compare-table")
    expect(table.locator("tr").filter(has_text="Score")).to_contain_text("+27")
    dialog.get_by_role("textbox", name="Your note").fill("Look left twice.")
    dialog.get_by_role("button", name="Save note").click()
    expect(dialog.locator(".drive-note-status")).to_contain_text("Note saved")
    expect(dialog.get_by_role("link", name=re.compile("^Practise next"))).to_have_attribute(
        "title", re.compile("^Suggested because")
    )
    # An AI's drive has no same-drive comparison: the report says why and links the published results.
    dialog.get_by_role("button", name="Next drive in the list").click()
    expect(dialog.locator(".comparison-unavailable")).to_contain_text("your own unchanged manual attempt")
    assert "/results" in dialog.locator(".comparison-unavailable a").get_attribute("href")
    page.evaluate(
        """() => { const key = 'jev-fsd-drives-v1', saved = JSON.parse(localStorage.getItem(key));
      delete saved[0].started_at; localStorage.setItem(key, JSON.stringify(saved));
      window.__jev.driveReport.showHistory(); }"""
    )
    expect(dialog.locator(".history-entry").filter(has_text="undated")).to_have_count(1)
    assert "Invalid Date" not in dialog.inner_text()
    page.evaluate("() => { window.__jev.driveReport.dialog.close(); window.__jev.lab.challenges(); }")
    expect(page.locator('[data-challenge="four-way-stop"] .challenge-note')).to_have_text("Your note: Look left twice.")
    print("✓ k3 app: progress sync, undo and notices, today's drives, links, history import, notes", flush=True)


def check(url, chromium=None):
    errors = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=chromium, args=["--no-sandbox"])
        for name, run in (
            ("arena", check_arena),
            ("app", check_app),
            ("app", check_progress_locks),
            ("app", check_finish_before_navigation),
            ("app", check_practice_goals),
            ("results", check_results),
            ("arena", check_k2_arena),
            ("arena", check_arena_recovery),
            ("app", check_k2_app),
            ("results", check_k2_results),
            ("results", check_k3_results),
            ("arena", check_k3_arena),
            ("app", check_k3_app),
        ):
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
