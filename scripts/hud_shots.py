"""Screenshots of the driving HUD at desktop, tablet and phone widths, downscaled for the docs.

Start the server first, then (in a Boat sandbox, never on the Pi or the Mac):

    uv run --with playwright python scripts/hud_shots.py --url http://127.0.0.1:8322 --out shots --prefix after

Each state opens a free drive (seed 1, Low graphics, so software WebGL stays quick), sets a destination
and lets the Rules autopilot drive a few seconds, then opens the part of the HUD it shows. The images are
downscaled in the page itself (no image library): at most 960 px wide, PNG when that stays under
250 KB, JPEG otherwise.
"""

import argparse
import base64
import pathlib
import sys

TIMEOUT_MS = 240_000
MAX_BYTES = 250_000

# (name, viewport, what to open). The actions only use controls every version of the HUD has, or
# guard the ones it may not have, so the same states run on a base commit.
STATES = [
    ("desktop", (1440, 900), ""),
    ("desktop-insights", (1440, 900), "insights"),
    ("desktop-map", (1440, 900), "map"),
    ("tablet-settings", (860, 900), "settings"),
    ("phone", (390, 844), ""),
    ("phone-insights", (390, 844), "insights"),
    ("desktop-light", (1440, 900), "light"),
]

# Software WebGL draws a frame in seconds, and each queued frame holds up the page, so the 3D view stops
# drawing as soon as the app is up (STILL) and draws exactly one frame before the screenshot (FRAME);
# the canvas keeps showing it.
STILL = """() => { const view = window.__jev.view; view.__render = view.__render || view.render; view.render = () => {}; }"""
FRAME = """() => {
  const app = window.__jev, view = app.view;
  // (manual frames can run ahead of the page's clock; the HUD's 10 Hz limit must not skip this one)
  if (app.hud) app.hud.lastUpdate = -Infinity;
  view.render = view.__render;
  app.advance(0.04, 25);
  view.render = () => {};
}"""

SETUP = """async () => {
  const app = window.__jev;
  if (app.lab?.dialog?.open) app.lab.dialog.close();
  const ego = app.world.ego, points = [...app.map.intersections.values()];
  // (a destination a few hundred metres away, so guidance shows a turn)
  points.sort((a, b) => Math.abs(Math.hypot(a.x - ego.x, a.y - ego.y) - 420) - Math.abs(Math.hypot(b.x - ego.x, b.y - ego.y) - 420));
  for (const p of points.slice(0, 6)) { await app.setDestination([p.x, p.y]); if (app.world.route) break; }
  if (app.world.route && !app.autopilot.enabled) document.querySelector('#autopilot').click();
  app.advance(4, 5);
  return !!app.world.route;
}"""

OPEN = {
    "insights": """() => { const app = window.__jev; app.insights.open(app.insights.tab); window.__jev.advance(0.2, 5); }""",
    "map": """() => { window.__jev.minimap.setExpanded(true); window.__jev.advance(0.2, 5); }""",
    # (the light HUD theme with the insights drawer open, where the page has the theme choice)
    "light": """() => {
      const app = window.__jev, theme = document.querySelector('#hud-theme');
      if (theme) { theme.value = 'light'; theme.dispatchEvent(new Event('change')); }
      app.insights.open(app.insights.tab);
      if (app.minimap) app.minimap.lastDrawAt = -Infinity;
      app.advance(0.2, 5);
    }""",
    "settings": """() => {
      document.querySelector('#settings-toggle').click();
      const tab = document.querySelector('[data-settings-tab="features"]');
      if (tab && !tab.hidden) tab.click();
      window.__jev.advance(0.2, 5);
    }""",
}

SHRINK = """async ([data, maxBytes]) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + data;
  await img.decode();
  const scale = Math.min(1, 960 / img.width), canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const c = canvas.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  let url = canvas.toDataURL('image/png');
  if (url.length * 0.75 > maxBytes) {
    for (const q of [0.86, 0.78, 0.7, 0.6]) {
      url = canvas.toDataURL('image/jpeg', q);
      if (url.length * 0.75 <= maxBytes) break;
    }
  }
  return url;
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--out", required=True)
    parser.add_argument("--prefix", default="after")
    parser.add_argument("--only", action="append", help="state names to take (default: all)")
    args = parser.parse_args()
    # (imported here so `--help` and the script checks work where Playwright is not installed)
    from playwright.sync_api import sync_playwright

    out = pathlib.Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    ok = True
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True, args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        )
        for name, (width, height), action in STATES:
            if args.only and name not in args.only:
                continue
            page = browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
            errors = []
            page.on("pageerror", lambda error, errors=errors: errors.append(str(error)))
            page.goto(f"{args.url.rstrip('/')}/?drive=manual&seed=1&quality=low", wait_until="domcontentloaded")
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            page.evaluate(STILL)
            routed = page.evaluate(SETUP)
            if action:
                page.evaluate(OPEN[action])
            page.evaluate(FRAME)
            shot = page.screenshot(timeout=TIMEOUT_MS)
            url = page.evaluate(SHRINK, [base64.b64encode(shot).decode(), MAX_BYTES])
            kind, data = url.split(",", 1)
            ext = "jpg" if "jpeg" in kind else "png"
            path = out / f"{args.prefix}-{name}.{ext}"
            path.write_bytes(base64.b64decode(data))
            print(f"{path} {path.stat().st_size} bytes, route {'set' if routed else 'missing'}", flush=True)
            if errors:
                ok = False
                print(f"  page errors: {errors}", flush=True)
            page.close()
        browser.close()
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
