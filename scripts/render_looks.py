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

--camera also takes the rear and wheel views. --orbit-view left, --heading-up, --chase-distance 1.4,
--detail-scale 2 and --shots aerial,hero set the camera options of render/scene.js for the shots.
--manifest writes <out>/<prefix>looks.json (each shot's file, cost, camera, preset and inspection),
--index writes <out>/<prefix>index.html, a contact sheet of the shots, --inspect fails a look whose
scene inspection reports an error, and --list prints the looks that would be shot and exits.
"""

import argparse
import html
import json
import pathlib
import sys

CAMERAS = ("chase", "hood", "top", "far", "orbit", "cinematic", "rear", "wheel")
ORBIT_VIEWS = ("rear", "front", "left", "right", "front-quarter", "rear-quarter", "above")


DEFAULT_LOOKS = "noon:dry,golden:dry,dusk:dry,night:dry,night:rain,dawn:fog,night:snow,afternoon:rain"
TIMEOUT_MS = 300_000
HIDE_HUD = "*:not(html):not(body):not(#view):not(:has(#view)) { visibility: hidden !important; }"


def parse_looks(text):
    looks = []
    for item in text.split(","):
        time, _, weather = item.strip().partition(":")
        if not time or weather not in ("dry", "rain", "fog", "snow"):
            raise SystemExit(f"bad look {item!r}: use time:weather with weather dry, rain, fog or snow")
        # (a look named twice would be shot twice into the same file)
        if (time, weather) not in looks:
            looks.append((time, weather))
    return looks


def parse_size(text):
    """WIDTHxHEIGHT as two positive whole numbers."""
    try:
        width, height = (int(v) for v in text.lower().split("x"))
    except ValueError:
        raise SystemExit(f"bad --size {text!r}: use WIDTHxHEIGHT") from None
    if width < 1 or height < 1:
        raise SystemExit(f"bad --size {text!r}: the width and height must be at least 1")
    return width, height


def camera_options(args):
    """The camera options to set on the view before a shot, as the page takes them (None: leave alone)."""
    shots = [name.strip() for name in (args.shots or "").split(",") if name.strip()]
    if args.chase_distance is not None and not 0.6 <= args.chase_distance <= 1.8:
        raise SystemExit("--chase-distance takes 0.6 to 1.8")
    if args.detail_scale is not None and not 0.25 <= args.detail_scale <= 4:
        raise SystemExit("--detail-scale takes 0.25 to 4")
    return {
        "orbitView": args.orbit_view,
        "headingUp": bool(args.heading_up),
        "chaseDistance": args.chase_distance,
        "detailScale": args.detail_scale,
        "shots": shots or None,
    }


def manifest(records, settings):
    """The shots as JSON-ready data: the settings they share, then one entry a shot."""
    return {
        "settings": settings,
        "shots": [
            {
                "file": pathlib.Path(record["path"]).name,
                "time": record["time"],
                "weather": record["weather"],
                "ok": record["ok"],
                "ms": record.get("ms"),
                "draw_calls": record.get("calls"),
                "camera": record.get("camera"),
                "quality": record.get("quality"),
                "inspection": record.get("inspection"),
                "error": record.get("error"),
            }
            for record in records
        ],
    }


def contact_sheet(records, title="Render looks"):
    """An HTML page showing every shot with its look and cost, for reading a set at a glance."""
    cells = []
    for record in records:
        name = html.escape(pathlib.Path(record["path"]).name)
        label = html.escape(f"{record['time']} {record['weather']}")
        if record["ok"]:
            cost = f"{record.get('ms', 0):.0f} ms, {record.get('calls', 0):.0f} draws"
            body = f'<img src="{name}" alt="{label}" loading="lazy">'
        else:
            cost = html.escape(str(record.get("error") or "failed"))
            body = '<p class="failed">no image</p>'
        cells.append(f"<figure>{body}<figcaption><strong>{label}</strong> {cost}</figcaption></figure>")
    return (
        "<!doctype html>\n"
        f'<html lang="en"><meta charset="utf-8"><title>{html.escape(title)}</title>\n'
        "<style>body{font:14px system-ui;margin:16px;background:#14181d;color:#e8edf2}"
        "main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px}"
        "figure{margin:0}img{width:100%;height:auto;display:block}.failed{padding:40px;text-align:center}"
        "</style>\n"
        f"<h1>{html.escape(title)}</h1>\n<main>\n" + "\n".join(cells) + "\n</main></html>\n"
    )


def shot_status(cost, errors):
    """Whether a shot passed and its one-line status text (WebGL, inspection and page errors)."""
    status = "WebGL error" if cost.get("glError") else "ok"
    faults = (cost.get("inspection") or {}).get("errors", 0)
    if faults:
        status = f"scene inspection: {faults} errors {cost['inspection']['counts']}"
    if errors:
        status = f"page errors: {errors}"
    return not errors and not cost.get("glError") and not faults, status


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


def shoot(
    url,
    out,
    looks,
    size,
    quality,
    camera,
    prefix,
    settle,
    chromium=None,
    map_key=None,
    at=None,
    jpeg=None,
    options=None,
    inspect=False,
):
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
                    """async ([camera, settle, at, options, inspect]) => {
                      const app = window.__jev;
                      const view = app.view;
                      // (each option is set only where this tree's view has it)
                      if (options?.orbitView && view.orbit?.lookFrom) view.orbit.lookFrom(options.orbitView);
                      if (options?.headingUp) view.topHeadingUp = true;
                      if (options?.chaseDistance) view.chaseDistance = options.chaseDistance;
                      if (options?.detailScale && view.setDetailScale) view.setDetailScale(options.detailScale);
                      if (options?.shots && view.cinematic?.setShots) view.cinematic.setShots(options.shots);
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
                      const report = inspect && view.inspect ? view.inspect() : null;
                      return {
                        ms,
                        calls,
                        glError: gl.getError() !== gl.NO_ERROR,
                        camera: view.cameraState ? view.cameraState() : { mode: view.mode },
                        quality: view.qualityReport ? view.qualityReport() : { quality: view.quality },
                        inspection: report && { errors: report.errors, warnings: report.warnings, counts: report.counts },
                      };
                    }""",
                    [camera, settle, at, options, inspect],
                )
                shot = {"type": "jpeg", "quality": jpeg} if jpeg else {}
                page.screenshot(path=str(path), timeout=TIMEOUT_MS, animations="allow", **shot)
                ok, status = shot_status(cost, errors)
                print(
                    f"{path} ({path.stat().st_size // 1024} KB): {status}; "
                    f"{cost['ms']:.0f} ms and {cost['calls']:.0f} draw calls a frame",
                    flush=True,
                )
                saved.append(
                    {
                        "path": str(path),
                        "time": time,
                        "weather": weather,
                        "ok": ok,
                        "ms": cost["ms"],
                        "calls": cost["calls"],
                        "camera": cost.get("camera"),
                        "quality": cost.get("quality"),
                        "inspection": cost.get("inspection"),
                    }
                )
            except Exception as error:  # report the look and go on to the next
                print(f"{path}: failed: {str(error).splitlines()[0]}", flush=True)
                saved.append(
                    {
                        "path": str(path),
                        "time": time,
                        "weather": weather,
                        "ok": False,
                        "error": str(error).splitlines()[0],
                    }
                )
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
    parser.add_argument("--camera", default="chase", choices=CAMERAS)
    parser.add_argument("--orbit-view", choices=ORBIT_VIEWS, help="where the orbit camera looks at the car from")
    parser.add_argument("--heading-up", action="store_true", help="turn the top view with the car, not north up")
    parser.add_argument("--chase-distance", type=float, help="the chase camera's distance, 0.6 to 1.8 (1 is usual)")
    parser.add_argument("--detail-scale", type=float, help="keep scenery detailed to this many times its distance")
    parser.add_argument("--shots", help="keep the cinematic view to these shots, such as aerial,hero")
    parser.add_argument("--manifest", action="store_true", help="write <out>/<prefix>looks.json about the shots")
    parser.add_argument("--index", action="store_true", help="write <out>/<prefix>index.html, a contact sheet")
    parser.add_argument("--inspect", action="store_true", help="fail a look whose scene inspection has an error")
    parser.add_argument("--list", action="store_true", help="print the looks that would be shot and exit")
    parser.add_argument("--prefix", default="", help="filename prefix, such as before- or after-")
    parser.add_argument("--settle", default=0.4, type=float, help="seconds of frames to step before the shot")
    parser.add_argument("--chromium", help="path to a Chromium binary instead of Playwright's")
    parser.add_argument("--map", help="map preset, such as saskatoon, as ?map= takes it")
    parser.add_argument("--at", help="put the car at X,Y,HEADING (sim meters, degrees from east) and pause")
    parser.add_argument("--jpeg", type=int, help="save JPEGs at this quality (1 to 100) instead of PNGs")
    args = parser.parse_args()
    if args.jpeg is not None and not 1 <= args.jpeg <= 100:
        raise SystemExit("--jpeg takes a quality from 1 to 100")
    width, height = parse_size(args.size)
    options = camera_options(args)
    looks = parse_looks(args.looks)
    if args.list:
        for time, weather in looks:
            print(f"{time}:{weather}")
        return
    saved = shoot(
        args.url,
        args.out,
        looks,
        (width, height),
        args.quality,
        args.camera,
        args.prefix,
        args.settle,
        args.chromium,
        args.map,
        parse_at(args.at),
        args.jpeg,
        options,
        args.inspect,
    )
    if args.manifest:
        settings = {
            "url": args.url,
            "size": [width, height],
            "quality": args.quality,
            "camera": args.camera,
            "map": args.map,
            "at": parse_at(args.at),
            "options": options,
        }
        path = args.out / f"{args.prefix}looks.json"
        path.write_text(json.dumps(manifest(saved, settings), indent=1) + "\n")
        print(path)
    if args.index:
        path = args.out / f"{args.prefix}index.html"
        path.write_text(contact_sheet(saved, f"Render looks: {args.quality}, {args.camera}"))
        print(path)
    sys.exit(0 if all(record["ok"] for record in saved) else 1)


if __name__ == "__main__":
    main()
