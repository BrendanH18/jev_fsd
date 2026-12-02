"""Exercise the practice goal editor in the running Drive Lab."""

import argparse
import json


def open_challenges(page):
    page.wait_for_function("!!window.__jev?.lab", timeout=180_000)
    page.evaluate("() => { window.__jev.view.render = () => {}; window.__jev.world.paused = true; }")
    more = page.locator("#trip-more-toggle")
    if more.get_attribute("aria-expanded") == "false":
        more.press("Enter")
    page.get_by_role("button", name="Challenges", exact=True).press("Enter")
    return page.get_by_role("region", name="Your practice goal")


def check_practice_goals(page, url):
    from playwright.sync_api import expect

    page.goto(url + "/?challenge=door-zone&drive=manual&quality=low", wait_until="domcontentloaded")
    region = open_challenges(page)
    summary = region.locator("summary")
    summary.focus()
    summary.press("Enter")
    summary.press("Tab")
    objective = region.get_by_role("combobox", name="Objective", exact=True)
    expect(objective).to_be_focused()
    scope = region.get_by_role("combobox", name="Drive scope")
    target = region.get_by_role("spinbutton", name="Target count")
    scope.select_option("door-zone")
    target.fill("2")
    region.get_by_role("button", name="Save goal").press("Enter")
    expect(region).to_contain_text("Manual attempts · The door zone · 0 of 2 · 2 remaining")
    link = region.get_by_role("link", name="Practise The door zone")
    assert "challenge=door-zone" in link.get_attribute("href") and "drive=manual" in link.get_attribute("href")
    # The simulator's real finish/report path writes the manual attempt and the dated Drive Report.
    page.get_by_role("button", name="Close drive lab").press("Enter")
    page.evaluate("window.__jev.finishDrive('finished')")
    page.evaluate("document.querySelectorAll('dialog[open]').forEach(d => d.close())")
    page.reload(wait_until="domcontentloaded")
    open_challenges(page)
    expect(region).to_contain_text("1 of 2 · 1 remaining")
    summary.press("Enter")
    expect(target).to_have_value("2")
    objective.select_option("days")
    expect(region).to_contain_text("distinct UTC start dates")
    target.fill("1")
    replace = region.get_by_role("button", name="Replace goal")
    replace.press("Enter")
    expect(region).to_contain_text("1 of 1 · Goal reached")
    objective.select_option("clean")
    expect(target).to_have_attribute("max", "1")
    replace.press("Enter")
    expect(region).to_contain_text("0 of 1 · 1 remaining")
    objective.select_option("passes")
    expect(scope).to_have_value("all")
    assert scope.locator("option").count() == 3
    scope.select_option("road-test-toronto")
    target.fill("3")
    replace.press("Enter")
    expect(region).to_contain_text("0 of 3 · 3 remaining")

    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        for element in (summary, scope, objective, target, replace, region.get_by_role("link")):
            box = element.bounding_box()
            assert box["x"] >= 0 and box["x"] + box["width"] <= 391, box
        expect(target).to_be_editable()
    finally:
        page.set_viewport_size(viewport)

    # A real same-origin tab writes evidence while the goal panel is open.
    peer = page.context.new_page()
    try:
        peer.goto(url + "/css/lab.css")
        peer.evaluate("""() => {
          const at = '2026-12-01T12:00:00Z', key = 'jev-fsd-road-tests-v1';
          const version = JSON.parse(localStorage.getItem('jev-fsd-practice-goal-v1')).version;
          localStorage.setItem(key, JSON.stringify({'road-test-toronto': {version, attempts: 4, passes: 3, last_at: at,
            best: {pass: true, fails: 0, demerits: 1, at}}}));
        }""")
        expect(region).to_contain_text("3 of 3 · Goal reached")
        records = peer.evaluate("JSON.parse(localStorage.getItem('jev-fsd-road-tests-v1'))")
        page.get_by_role("button", name="Reset progress").press("Enter")
        page.get_by_role("button", name="Confirm reset?").press("Enter")
        expect(region).to_contain_text("0 of 3 · 3 remaining")
        backup = {"format": "jev-practice-backup/1", "practice": {}, "road_tests": records}
        page.get_by_label("Import practice progress JSON").set_input_files(
            {"name": "progress.json", "mimeType": "application/json", "buffer": json.dumps(backup).encode()}
        )
        page.get_by_role("button", name="Restore this backup").press("Enter")
        expect(region).to_contain_text("3 of 3 · Goal reached")
        peer.evaluate("localStorage.setItem('jev-fsd-road-tests-v1', '{')")
        expect(region).to_contain_text("Progress unavailable")
        # Both tabs submit against the same stored goal while a third lock request blocks their writes.
        key = peer.evaluate("""async () => {
          const { GOAL_KEY, storeGoal } = await import('/js/lab/practice-goals.js');
          const raw = localStorage.getItem(GOAL_KEY);
          await new Promise(held => navigator.locks.request(GOAL_KEY, () => new Promise(release => {
            window.releaseGoalLock = release;
            held();
          })));
          window.peerSave = storeGoal({...JSON.parse(raw), target: 5}, raw);
          return GOAL_KEY;
        }""")
        target.fill("4")
        replace.press("Enter")
        peer.wait_for_function(
            "async key => (await navigator.locks.query()).pending.filter(lock => lock.name === key).length === 2",
            arg=key,
        )
        peer.evaluate("window.releaseGoalLock()")
        assert peer.evaluate("window.peerSave")
        expect(region).to_contain_text("Review it before saving again")
        expect(target).to_have_value("5")
        assert peer.evaluate("key => JSON.parse(localStorage.getItem(key)).target", key) == 5
    finally:
        peer.close()
    # Change the preference between display and submit. The pending edit must not replace it.
    page.evaluate("""() => { const key = 'jev-fsd-practice-goal-v1'; localStorage.setItem(key,
      JSON.stringify({objective: 'days', scope: 'all', target: 2, version: null})); }""")
    replace.press("Enter")
    expect(region).to_contain_text("Review it before saving again")
    expect(objective).to_have_value("days")
    expect(region).to_contain_text("1 of 2 · 1 remaining")
    page.evaluate("""() => { window.originalGoalSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'jev-fsd-practice-goal-v1') throw new DOMException('Full', 'QuotaExceededError');
        return window.originalGoalSet.call(this, key, value);
      }; }""")
    target.fill("3")
    replace.press("Enter")
    expect(region).to_contain_text("Could not save this goal")
    expect(region).to_contain_text("1 of 2 · 1 remaining")
    page.evaluate("() => { Storage.prototype.setItem = window.originalGoalSet; }")
    region.get_by_role("button", name="Remove goal").press("Enter")
    expect(objective).to_be_focused()
    expect(region.get_by_role("button", name="Save goal")).to_be_visible()
    assert page.evaluate("localStorage.getItem('jev-fsd-practice-goal-v1')") is None
    assert page.evaluate("JSON.parse(localStorage.getItem('jev-fsd-drives-v1')).length") == 1
    print(
        "✓ practice goals: real report, all objectives, reload, manual link, mobile, keyboard, stale and blocked writes"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    args = parser.parse_args()

    from playwright.sync_api import sync_playwright

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium, args=["--no-sandbox"])
        context = browser.new_context(viewport={"width": 1440, "height": 900}, bypass_csp=True)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        check_practice_goals(page, args.url)
        assert not errors, errors
        browser.close()
