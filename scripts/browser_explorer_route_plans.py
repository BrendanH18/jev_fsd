"""Check a manually planned trip in Chromium against a running local app or built static demo."""

import argparse


def check_explorer_route_plans(page, url, demo=False):
    from playwright.sync_api import expect

    page.goto(url.rstrip("/") + "/?map=toronto&explore=1&drive=manual&quality=low", wait_until="domcontentloaded")
    page.wait_for_function("window.__jev?.explorer.dialog.open", timeout=120_000)
    page.evaluate("window.__jev.view.render = () => {}")
    before = page.evaluate("({ tick: __jev.world.tick, title: __jev.drive?.title, route: __jev.world.route?.id })")
    panel = page.locator(".explorer-route-plan")
    # Input may arrive before the browser delivers the details element's toggle event.
    assert panel.evaluate(
        """panel => {
          panel.querySelector('summary').click();
          const search = panel.querySelector('input');
          search.value = 'street-not-in-the-map';
          search.dispatchEvent(new Event('input', {bubbles: true}));
          return panel.querySelector('select').disabled;
        }"""
    )
    search = panel.get_by_label("Find a street")
    destination = panel.get_by_label("Destination intersection")
    search.fill("Bathurst")
    expect(destination).to_be_enabled()
    options = destination.locator('option:not([value=""])')
    names = options.all_text_contents()
    assert names and all("Bathurst" in name for name in names), names
    # Choose a real intersection through the UI. Compare the selected server geometry with the API answer.
    name = "Bathurst Street & Harbord Street"
    assert name in names, names
    if demo:
        destination.select_option(label=name)
        response = None
    else:
        page.route("**/api/route", lambda req: req.fulfill(status=503, json={"error": "Temporary failure"}), times=1)
        destination.select_option(label=name)
        expect(panel.get_by_text("Temporary failure", exact=False)).to_be_visible()
        page.route("**/api/route", lambda req: req.fulfill(json={"routes": [], "reason": "No connected lane"}), times=1)
        panel.get_by_role("button", name="Retry route").click()
        expect(panel.locator("p[role=status]")).to_contain_text("No connected lane")
        expect(panel.get_by_role("button", name="Drive this route")).to_have_count(0)
        destination.select_option("")
        with page.expect_response(lambda r: r.url.endswith("/api/route")) as route_request:
            destination.select_option(label=name)
        response = route_request.value
        assert response.request.post_data_json["k"] == 3
    heading = panel.get_by_role("heading", name="Route 1 directions")
    expect(heading).to_be_visible()
    choices = panel.get_by_role("radio")
    if demo:
        assert choices.count() == 0
        expect(panel.locator("p[role=status]")).to_have_text(f"1 route to {name}.")
        selected = 0
    else:
        routes = response.json()["routes"]
        assert len(routes) >= 2
        expect(choices).to_have_count(len(routes))
        selected = len(routes) - 1
        choices.nth(selected).check()
        expect(panel.locator(".plan-comparison")).to_contain_text("Compared with Route 1")
        expect(panel.locator(".plan-comparison")).to_contain_text("Different section")
    expect(panel.get_by_role("heading", name=f"Route {selected + 1} directions")).to_be_visible()
    assert (
        page.evaluate("({ tick: __jev.world.tick, title: __jev.drive?.title, route: __jev.world.route?.id })") == before
    )
    steps = panel.get_by_role("listitem").all_text_contents()
    expect(panel.locator("figure canvas")).to_be_visible()
    palette = panel.locator("figure canvas").evaluate("""c => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, counts = {};
      for (let i = 0; i < d.length; i += 4) {
        const rgb = [d[i], d[i + 1], d[i + 2]].join(',');
        counts[rgb] = (counts[rgb] || 0) + 1;
      }
      return counts;
    }""")
    assert palette.get("131,217,196", 0) > 10 and palette.get("255,202,128", 0) > 50
    if not demo:
        assert palette.get("222,222,233", 0) > 10
        expect(panel.locator("figcaption")).to_contain_text("Dashed line: Route 1")
    assert steps[0].startswith("Start on ") and "from the chosen intersection" in steps[-1]
    summary = panel.locator(".plan-results p").first.inner_text()
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    panel.get_by_role("button", name="Copy directions").click()
    expect(panel.get_by_text("Directions copied.")).to_be_visible()
    copied = page.evaluate("navigator.clipboard.readText()")
    assert name in copied and summary in copied and copied.endswith("\n".join(steps))
    page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: undefined })")
    panel.get_by_role("button", name="Copy directions").click()
    expect(panel.get_by_label("Directions to copy")).to_have_value(copied)
    panel.get_by_role("button", name="Drive this route").click()
    expect(page.locator(".explorer-dialog")).to_be_hidden()
    installed = page.evaluate("""() => {
      const {world, drive} = window.__jev, route = world.route;
      return { edges: route.edges, endpoint: route.endPoint(), destination: world.destination,
               signals: route.controls.filter(c => c.control.type === 'signal').length,
               stops: route.controls.filter(c => c.control.type === 'stop').length,
               metres: Math.round(route.length), turns: route.turns.length, title: drive.title };
    }""")
    assert installed["endpoint"] == installed["destination"] and installed["title"] == "Drive to " + name
    assert summary.startswith(f"{installed['metres']} m · ") and len(steps) == installed["turns"] + 2
    for key, noun in [("turns", "turn"), ("signals", "signal"), ("stops", "stop sign")]:
        n = installed[key]
        assert f"{n} {noun}{'' if n == 1 else 's'}" in summary
    if not demo:
        assert installed["edges"] == routes[selected]["edges"]
        assert installed["endpoint"] == routes[selected]["polyline"][-1]
    print(
        f"{'Static demo' if demo else 'Local app'}: {name}; route {selected + 1}; {summary}; both copy paths and drive verified."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--demo-url")
    args = parser.parse_args()

    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for url, demo in [(args.url, False), (args.demo_url, True)]:
            if url:
                page = browser.new_page(bypass_csp=True)
                check_explorer_route_plans(page, url, demo)
                page.close()
        browser.close()
