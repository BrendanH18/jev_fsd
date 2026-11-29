"""Matched render profiles against one or more running servers, with screenshots.

uv run --with playwright python scripts/render_profile.py \\
    --url base=http://127.0.0.1:8323 --url head=http://127.0.0.1:8322 \\
    --case high:dry --case high:rain --pose pedestrian --out profile.json --shots shots/

Each case opens a fresh page (Kitsilano unless the server says otherwise, drive seed 1, afternoon),
stops the page's own frame loop so the drive stays at simulation time zero, places the matched pose
(static/tests/render-profile.js: spawn, pedestrian or traffic), then records profileRendering
(draw calls and triangles over the full frame, including shadows, reflections and post-processing)
and profileDrawCalls (the same frame broken down by pass and scene object). The profiling module is
read from this checkout and loaded into every page, so an older tree is measured with the same code.

The JSON lists one record per server and case. A server that logs a WebGL error or a page error
fails the run (exit 1), as does a case on the last server over --fail-above draw calls. Screenshots
are PNGs of the canvas at --shot-size, drawn after profiling.
"""

import argparse
import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
PROFILE_JS = ROOT / "static" / "tests" / "render-profile.js"
TIMEOUT_MS = 300_000
QUALITIES = ("low", "high", "ultra")
WEATHERS = ("dry", "rain", "fog", "snow")

# Load the profiling module from a blob, so the page's own static/tests copy does not matter.
RUN_PROFILE = """async ([source, pose, frames, warmup]) => {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const m = await import(url);
  URL.revokeObjectURL(url);
  const app = window.__jev;
  const where = m.setProfilePose(app, pose);
  const profile = m.profileRendering(app, { frames, warmup });
  const breakdown = m.profileDrawCalls(app, { top: 60 });
  const census = m.profileScene ? m.profileScene(app) : null;
  const info = app.view.renderer.info;
  const gl = app.view.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return { where, profile, breakdown, census, gpu, multi_draw: !!gl.getExtension('WEBGL_multi_draw'), memory: { ...info.memory, programs: info.programs?.length ?? null },
    gl_error: gl.getError() };
}"""


def parse_case(text):
    quality, _, weather = text.partition(":")
    if quality not in QUALITIES or weather not in WEATHERS:
        raise argparse.ArgumentTypeError(f"case {text!r}: use QUALITY:WEATHER, e.g. high:dry")
    return quality, weather


def parse_url(text):
    name, sep, url = text.partition("=")
    if not sep or not name or not url.startswith("http"):
        raise argparse.ArgumentTypeError(f"url {text!r}: use NAME=http://host:port")
    return name, url.rstrip("/")


def parse_size(text):
    try:
        width, height = (int(part) for part in text.lower().split("x"))
    except ValueError:
        raise argparse.ArgumentTypeError(f"size {text!r}: use WIDTHxHEIGHT") from None
    if width < 64 or height < 64:
        raise argparse.ArgumentTypeError("screenshots must be at least 64x64")
    return width, height


def profile_case(browser, source, name, url, case, args):
    quality, weather = case
    gl_messages, page_errors = [], []
    page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
    page.on("pageerror", lambda error: page_errors.append(str(error)))
    page.on(
        "console",
        lambda message: (
            gl_messages.append(message.text)
            if "WebGL" in message.text or "GL_" in message.text or "GL ERROR" in message.text
            else None
        ),
    )
    # No automatic frames: the drive stays at simulation time zero until the pose draws one. Waits
    # therefore poll on a timer (Playwright's default polling uses requestAnimationFrame).
    page.add_init_script("window.requestAnimationFrame = () => 0;")
    query = f"quality={quality}&weather={weather}&time={args.time}&drive=manual&seed={args.seed}"
    page.goto(f"{url}/?{query}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    try:
        page.wait_for_function("!!window.__jev?.advance", polling=250, timeout=TIMEOUT_MS)
    except Exception as error:
        raise RuntimeError(f"{name} {quality}:{weather} never loaded: {page_errors or gl_messages}") from error
    record = page.evaluate(RUN_PROFILE, [source, args.pose, args.frames, args.warmup])
    record.update(server=name, quality=quality, weather=weather, pose=args.pose)
    if args.shots:
        width, height = args.shot_size
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("() => { window.dispatchEvent(new Event('resize')); window.__jev.view.resize(); }")
        page.evaluate("() => window.__jev.view.render(0)")
        path = Path(args.shots) / f"{name}-{quality}-{weather}-{args.pose}.png"
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            # Software WebGL can take a while to draw a rainy frame at this size.
            page.locator("#view").screenshot(path=str(path), timeout=TIMEOUT_MS)
            record["screenshot"] = str(path)
        except Exception as error:
            record["screenshot_error"] = str(error).splitlines()[0]
    record["gl_messages"] = gl_messages[:20]
    record["page_errors"] = page_errors[:20]
    page.close()
    return record


def summary(record):
    profile, breakdown = record["profile"], record["breakdown"]
    passes = ", ".join(f"{p} {v['draws']}" for p, v in sorted(breakdown["passes"].items()))
    return (
        f"{record['server']:>8} {record['quality']}:{record['weather']:<5} {profile['draw_calls']:>6} draws "
        f"{'multi-draw ' if record.get('multi_draw') else ''}"
        f"{profile['triangles']:>10,} triangles {profile['cpu_ms']['p50']:6.1f} ms  {passes}"
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", action="append", type=parse_url, required=True, help="NAME=http://host:port")
    parser.add_argument("--case", action="append", type=parse_case, help="QUALITY:WEATHER (default high:dry)")
    parser.add_argument("--pose", choices=("spawn", "pedestrian", "traffic"), default="spawn")
    parser.add_argument("--time", default="afternoon")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--frames", type=int, default=2)
    parser.add_argument("--warmup", type=int, default=1)
    parser.add_argument("--out", help="write the records here as JSON")
    parser.add_argument("--shots", help="directory for PNG screenshots")
    parser.add_argument("--shot-size", type=parse_size, default=(640, 400))
    parser.add_argument("--show", type=int, default=12, help="print this many of the busiest draw labels per case")
    parser.add_argument(
        "--fail-above",
        type=int,
        metavar="DRAWS",
        help="fail when a case on the last --url server submits more draw calls than this",
    )
    parser.add_argument("--chromium")
    parser.add_argument(
        "--gpu", action="store_true", help="use the machine's GPU through ANGLE instead of software SwiftShader"
    )
    args = parser.parse_args()
    if args.frames < 1 or args.warmup < 0:
        parser.error("--frames must be positive and --warmup nonnegative")
    source = PROFILE_JS.read_text()
    records, ok = [], True
    # Imported here, so --help and argument errors work without Playwright installed.
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=args.chromium,
            args=["--no-sandbox", "--ignore-gpu-blocklist", "--enable-gpu"]
            if args.gpu
            else ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        for case in args.case or [("high", "dry")]:
            for name, url in args.url:
                try:
                    record = profile_case(browser, source, name, url, case, args)
                except Exception as error:
                    ok = False
                    print(f"{name} {case[0]}:{case[1]} failed: {str(error).splitlines()[0]}", flush=True)
                    continue
                records.append(record)
                print(summary(record), flush=True)
                for row in record["breakdown"]["top"][: args.show]:
                    print(f"    {row['draws']:>5}  {row['label']}  {row['passes']}", flush=True)
                roots = record["breakdown"]["roots"][:10]
                print("    roots: " + ", ".join(f"{r['root']} {r['draws']}" for r in roots), flush=True)
                if args.out:  # written after every case, so a later failure keeps what was measured
                    Path(args.out).write_text(json.dumps(records, indent=1) + "\n")
                if record["gl_messages"] or record["page_errors"] or record["gl_error"]:
                    ok = False
                    print(f"  errors: {record['gl_messages'] + record['page_errors']} gl {record['gl_error']}")
        browser.close()
    print_deltas(records)
    if args.fail_above is not None:
        last = args.url[-1][0]  # the budget applies to the last server: the "after" of a comparison
        for record in records:
            if record["server"] == last and record["profile"]["draw_calls"] > args.fail_above:
                ok = False
                print(
                    f"{record['server']} {record['quality']}:{record['weather']} submits "
                    f"{record['profile']['draw_calls']} draw calls, over the budget of {args.fail_above}"
                )
    return 0 if ok else 1


def print_deltas(records):
    """Each later server's draw calls and triangles against the first server's, case by case."""
    first = {}
    for record in records:
        case = (record["quality"], record["weather"])
        first.setdefault(case, record)
        base = first[case]
        if base is record:
            continue
        for key in ("draw_calls", "triangles"):
            before, after = base["profile"][key], record["profile"][key]
            change = (after - before) / before * 100 if before else 0.0
            print(
                f"{case[0]}:{case[1]} {key.replace('_', ' ')} {base['server']} {before:,} -> "
                f"{record['server']} {after:,} ({change:+.1f}%)"
            )


if __name__ == "__main__":
    sys.exit(main())
