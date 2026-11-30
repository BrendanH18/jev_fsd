"""Screenshot the driving view at a set of times of day and weathers, for before-and-after looks.

uv run --with playwright python scripts/render_looks.py --url http://127.0.0.1:8322 --out looks/
uv run --with playwright python scripts/render_looks.py --looks night:rain,golden:dry --camera far

Each look opens the app with ?time=<preset or hour>&weather=<weather>&quality=<preset> and a manual
drive, hides the HUD, steps a few frames by hand (window.__jev.advance) and saves
<out>/<prefix><time>-<weather>.png (.jpg with --jpeg). --map picks the map and --at X,Y,HEADING puts
the car there (sim meters, heading in degrees counter-clockwise from east) and pauses the drive, so
a shot can frame a park, a bridge or a river:

uv run --with playwright python scripts/render_looks.py --map saskatoon --at=91,-201,126.6 --camera far \\
    --looks noon:dry --jpeg 82 --prefix river-

(write --at=X,Y,HEADING, with the equals sign, when X is negative). Point --url at two servers (say,
a base checkout and yours) with different --prefix values to compare the same looks. Uses software
WebGL (SwiftShader) like scripts/test_browser_pages.py, so it runs headless on a Linux sandbox.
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


def three_error(message, errors):
    """Keep a console error that Three logged, such as a shader that failed to compile."""
    if message.type == "error" and "THREE." in message.text:
        errors.append(message.text[:400])


def parse_at(text):
    """X,Y,HEADING (sim meters and degrees) or None."""
    if not text:
        return None
    try:
        x, y, heading = (float(v) for v in text.split(","))
    except ValueError:
        raise SystemExit(f"bad --at {text!r}: use X,Y,HEADING") from None
    return [x, y, heading]


def shoot(url, out, looks, size, quality, camera, prefix, settle, chromium=None, map_key=None, at=None, jpeg=None):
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
            # (a shader that fails to compile is only logged: count Three's errors as page errors too)
            page.on("console", lambda message, errors=errors: three_error(message, errors))
            path = out / f"{prefix}{time}-{weather}.{'jpg' if jpeg else 'png'}"
            try:
                query = f"?time={time}&weather={weather}&quality={quality}&drive=manual"
                if map_key:
                    query += f"&map={map_key}"
                page.goto(url.rstrip("/") + "/" + query, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
                page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
                page.add_style_tag(content=HIDE_HUD)
                # Settle, then time four more frames and count their draw calls (shadow passes included).
                cost = page.evaluate(
                    """([camera, settle, at]) => {
                      const app = window.__jev;
                      if (at) {
                        // stand the car at the requested spot and hold the drive there
                        const [x, y, deg] = at;
                        Object.assign(app.world.ego, { x, y, psi: (deg * Math.PI) / 180, v: 0, a: 0 });
                        app.world.paused = true;
                        app.view.snapCamera = true;
                      }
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
                    [camera, settle, at],
                )
                shot = {"type": "jpeg", "quality": jpeg} if jpeg else {}
                page.screenshot(path=str(path), timeout=TIMEOUT_MS, animations="allow", **shot)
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
    parser.add_argument("--map", help="map preset, such as saskatoon, as ?map= takes it")
    parser.add_argument("--at", help="put the car at X,Y,HEADING (sim meters, degrees from east) and pause")
    parser.add_argument("--jpeg", type=int, help="save JPEGs at this quality (1 to 100) instead of PNGs")
    args = parser.parse_args()
    if args.jpeg is not None and not 1 <= args.jpeg <= 100:
        raise SystemExit("--jpeg takes a quality from 1 to 100")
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
        args.map,
        parse_at(args.at),
        args.jpeg,
    )
    sys.exit(0 if all(ok for _, ok in saved) else 1)


if __name__ == "__main__":
    main()
