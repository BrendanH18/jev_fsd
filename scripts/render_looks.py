"""Screenshot the driving view at a set of times of day and weathers, for before-and-after looks.

uv run --with playwright python scripts/render_looks.py --url http://127.0.0.1:8322 --out looks/
uv run --with playwright python scripts/render_looks.py --looks night:rain,golden:dry --camera far

Each look opens the app with ?time=<preset or hour>&weather=<weather>&quality=<preset> and a manual
drive, hides the HUD, steps a few frames by hand (window.__jev.advance) and saves
<out>/<prefix><time>-<weather>.png. Point --url at two servers (say, a base checkout and yours) with
different --prefix values to compare the same looks. Uses software WebGL (SwiftShader) like
scripts/test_browser_pages.py, so it runs headless on a Linux sandbox.
"""

import argparse
import pathlib
import sys


DEFAULT_LOOKS = "noon:dry,golden:dry,dusk:dry,night:dry,night:rain,dawn:fog,night:snow,afternoon:rain"
TIMEOUT_MS = 300_000
HIDE_HUD = "*:not(html):not(body):not(#view):not(:has(#view)) { visibility: hidden !important; }"


def parse_looks(text):
    looks = []
    for item in text.split(","):
        time, _, weather = item.strip().partition(":")
        if not time or weather not in ("dry", "rain", "fog", "snow"):
            raise SystemExit(f"bad look {item!r}: use time:weather with weather dry, rain, fog or snow")
        looks.append((time, weather))
    return looks


def shoot(url, out, looks, size, quality, camera, prefix, settle, chromium=None):
    width, height = size
    out.mkdir(parents=True, exist_ok=True)
    saved = []
    # Imported here, so --help and argument errors work without Playwright installed.
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=chromium,
            args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        for time, weather in looks:
            page = browser.new_page(viewport={"width": width, "height": height}, bypass_csp=True)
            errors = []
            page.on("pageerror", lambda error, errors=errors: errors.append(str(error)))
            path = out / f"{prefix}{time}-{weather}.png"
            try:
                query = f"?time={time}&weather={weather}&quality={quality}&drive=manual"
                page.goto(url.rstrip("/") + "/" + query, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
                page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
                page.add_style_tag(content=HIDE_HUD)
                # Settle, then time four more frames and count their draw calls (shadow passes included).
                cost = page.evaluate(
                    """([camera, settle]) => {
                      const app = window.__jev;
                      app.view.setCamera(camera);
                      app.advance(settle, 10);
                      const info = app.view.renderer.info;
                      info.autoReset = false;
                      info.reset();
                      const start = performance.now();
                      app.advance(0.4, 10);
                      const ms = (performance.now() - start) / 4;
                      const calls = info.render.calls / 4;
                      info.autoReset = true;
                      const gl = app.view.renderer.getContext();
                      return { ms, calls, glError: gl.getError() !== gl.NO_ERROR };
                    }""",
                    [camera, settle],
                )
                page.screenshot(path=str(path), timeout=TIMEOUT_MS, animations="allow")
                status = "WebGL error" if cost["glError"] else "ok"
                if errors:
                    status = f"page errors: {errors}"
                print(
                    f"{path} ({path.stat().st_size // 1024} KB): {status}; "
                    f"{cost['ms']:.0f} ms and {cost['calls']:.0f} draw calls a frame",
                    flush=True,
                )
                saved.append((path, not errors and not cost["glError"]))
            except Exception as error:  # report the look and go on to the next
                print(f"{path}: failed: {str(error).splitlines()[0]}", flush=True)
                saved.append((path, False))
            finally:
                page.close()
        browser.close()
    return saved


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--out", default="looks", type=pathlib.Path)
    parser.add_argument("--looks", default=DEFAULT_LOOKS, help="comma-separated time:weather pairs")
    parser.add_argument("--size", default="720x450", help="viewport, WIDTHxHEIGHT")
    parser.add_argument("--quality", default="high", choices=("low", "high", "ultra"))
    parser.add_argument("--camera", default="chase", choices=("chase", "hood", "top", "far", "orbit", "cinematic"))
    parser.add_argument("--prefix", default="", help="filename prefix, such as before- or after-")
    parser.add_argument("--settle", default=0.4, type=float, help="seconds of frames to step before the shot")
    parser.add_argument("--chromium", help="path to a Chromium binary instead of Playwright's")
    args = parser.parse_args()
    try:
        width, height = (int(v) for v in args.size.lower().split("x"))
    except ValueError:
        raise SystemExit(f"bad --size {args.size!r}: use WIDTHxHEIGHT") from None
    saved = shoot(
        args.url,
        args.out,
        parse_looks(args.looks),
        (width, height),
        args.quality,
        args.camera,
        args.prefix,
        args.settle,
        args.chromium,
    )
    sys.exit(0 if all(ok for _, ok in saved) else 1)


if __name__ == "__main__":
    main()
