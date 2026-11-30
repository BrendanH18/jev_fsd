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

--matrix adds every quality in every weather (Low, High and Ultra by dry, rain, fog and snow: the
twelve cases of the R1-R3 exit test), and --table writes the records as a Markdown table (draws by
pass, triangles, GPU memory from render/gpu-memory.js, WebGL errors). Each record also carries that
memory estimate, and the comparison prints each pass's change and the memory's.

The JSON lists one record per server and case. A server that logs a WebGL error or a page error
fails the run (exit 1), as does a case on the last server over --fail-above draw calls. Screenshots
are PNGs of the canvas at --shot-size, drawn after profiling (JPEGs with --shot-format jpeg).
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
  const memory_estimate = m.profileMemory ? await m.profileMemory(app) : null;
  const info = app.view.renderer.info;
  const gl = app.view.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return { where, profile, breakdown, census, memory_estimate, gpu, multi_draw: !!gl.getExtension('WEBGL_multi_draw'), memory: { ...info.memory, programs: info.programs?.length ?? null },
    gl_error: gl.getError() };
}"""


def parse_case(text):
    quality, _, weather = text.partition(":")
    if quality not in QUALITIES or weather not in WEATHERS:
        raise argparse.ArgumentTypeError(f"case {text!r}: use QUALITY:WEATHER, e.g. high:dry")
    return quality, weather


def matrix_cases():
    """Every quality in every weather: the R1-R3 exit test's twelve cases."""
    return [(quality, weather) for quality in QUALITIES for weather in WEATHERS]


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


def profile_case(browser, source, name, url, case, args, pose="spawn"):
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
    record = page.evaluate(RUN_PROFILE, [source, pose, args.frames, args.warmup])
    record.update(server=name, quality=quality, weather=weather, pose=pose)
    if args.shots:
        width, height = args.shot_size
        page.set_viewport_size({"width": width, "height": height})
        page.evaluate("() => { window.dispatchEvent(new Event('resize')); window.__jev.view.resize(); }")
        page.evaluate("() => window.__jev.view.render(0)")
        jpeg = args.shot_format == "jpeg"
        path = Path(args.shots) / f"{name}-{quality}-{weather}-{pose}.{'jpg' if jpeg else 'png'}"
        path.parent.mkdir(parents=True, exist_ok=True)
        try:
            # Software WebGL can take a while to draw a rainy frame at this size.
            extra = {"type": "jpeg", "quality": args.shot_quality} if jpeg else {}
            page.locator("#view").screenshot(path=str(path), timeout=TIMEOUT_MS, **extra)
            record["screenshot"] = str(path)
        except Exception as error:
            record["screenshot_error"] = str(error).splitlines()[0]
    record["gl_messages"] = gl_messages[:20]
    record["page_errors"] = page_errors[:20]
    page.close()
    return record


def megabytes(record):
    estimate = record.get("memory_estimate") or {}
    total = estimate.get("total_bytes")
    return None if total is None else total / (1024 * 1024)


def errors(record):
    return (
        record.get("gl_messages", [])
        + record.get("page_errors", [])
        + ([record["gl_error"]] if record.get("gl_error") else [])
    )


def summary(record):
    profile, breakdown = record["profile"], record["breakdown"]
    passes = ", ".join(f"{p} {v['draws']}" for p, v in sorted(breakdown["passes"].items()))
    mb = megabytes(record)
    low, high = profile.get("draw_calls_range") or (profile["draw_calls"], profile["draw_calls"])
    # (frames of one frozen pose differ when the far shadow cascades take turns refreshing)
    spread = f" ({low}-{high})" if low != high else ""
    return (
        f"{record['server']:>8} {record['quality']}:{record['weather']:<5} {profile['draw_calls']:>6} draws{spread} "
        f"{'multi-draw ' if record.get('multi_draw') else ''}"
        f"{profile['triangles']:>10,} triangles {profile['cpu_ms']['p50']:6.1f} ms"
        f"{f'  {mb:.0f} MB' if mb is not None else ''}  {passes}"
    )


def largest_textures(record, n=3):
    """The case's biggest textures by estimated GPU memory, as `name WxH MB` strings."""
    textures = (record.get("memory_estimate") or {}).get("largest_textures") or []
    return [f"{t['name']} {t['width']}x{t['height']} {t['bytes'] / (1024 * 1024):.1f} MB" for t in textures[:n]]


def markdown_table(records):
    """One row per case and server: draw calls by pass, triangles, GPU memory and WebGL errors.

    With several servers, the draw calls of every server after the first also give the change from the
    first server's same case and pose ("200 (-153)").
    """
    passes = sorted({p for record in records for p in record["breakdown"]["passes"]})
    poses = len({record.get("pose") for record in records}) > 1  # (name the pose when there are several)
    head = ["Server", "Case", "Draw calls", *passes, "Triangles", "GPU MB", "WebGL errors"]
    rows = ["| " + " | ".join(head) + " |", "|" + "|".join(["---"] * 2 + ["---:"] * (len(head) - 3) + ["---"]) + "|"]
    first = records[0]["server"] if records else None
    base = {
        (r["quality"], r["weather"], r.get("pose")): r["profile"]["draw_calls"] for r in records if r["server"] == first
    }

    def draws(record):
        n = record["profile"]["draw_calls"]
        was = base.get((record["quality"], record["weather"], record.get("pose")))
        return f"{n:,}" if record["server"] == first or was is None else f"{n:,} ({n - was:+,})"

    for record in records:
        by_pass = record["breakdown"]["passes"]
        mb = megabytes(record)
        rows.append(
            "| "
            + " | ".join(
                [
                    record["server"],
                    f"{record['quality'].capitalize()}, {record['weather']}" + (f", {record['pose']}" if poses else ""),
                    draws(record),
                    *(f"{by_pass[p]['draws']:,}" if p in by_pass else "0" for p in passes),
                    f"{record['profile']['triangles']:,}",
                    "?" if mb is None else f"{mb:.0f}",
                    str(len(errors(record))),
                ]
            )
            + " |"
        )
    return "\n".join(rows) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", action="append", type=parse_url, required=True, help="NAME=http://host:port")
    parser.add_argument("--case", action="append", type=parse_case, help="QUALITY:WEATHER (default high:dry)")
    parser.add_argument(
        "--matrix",
        action="store_true",
        help="every quality in every weather (Low, High, Ultra by dry, rain, fog, snow)",
    )
    parser.add_argument("--table", help="also write the records as a Markdown table here")
    parser.add_argument(
        "--pose",
        action="append",
        choices=("spawn", "pedestrian", "traffic", "cyclist"),
        help="the matched pose (default spawn); repeat it to profile several poses in one run",
    )
    parser.add_argument("--time", default="afternoon")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--frames", type=int, default=2)
    parser.add_argument("--warmup", type=int, default=1)
    parser.add_argument("--out", help="write the records here as JSON")
    parser.add_argument("--shots", help="directory for PNG screenshots")
    parser.add_argument("--shot-size", type=parse_size, default=(640, 400))
    parser.add_argument(
        "--shot-format",
        choices=("png", "jpeg"),
        default="png",
        help="jpeg keeps screenshots small enough to commit (with --shot-quality, default 82)",
    )
    parser.add_argument("--shot-quality", type=int, default=82, choices=range(1, 101), metavar="1-100")
    parser.add_argument("--show", type=int, default=12, help="print this many of the busiest draw labels per case")
    parser.add_argument(
        "--fail-above",
        type=int,
        metavar="DRAWS",
        help="fail when a case on the last --url server submits more draw calls than this",
    )
    parser.add_argument(
        "--fail-memory-above",
        type=float,
        metavar="MB",
        help="fail when a case on the last --url server holds more estimated GPU memory than this",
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
    cases = (args.case or []) + (matrix_cases() if args.matrix else [])
    # Imported here, so --help, argument errors and the helpers above work without Playwright installed.
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=args.chromium,
            args=["--no-sandbox", "--ignore-gpu-blocklist", "--enable-gpu"]
            if args.gpu
            else ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        for case, pose in [(case, pose) for case in cases or [("high", "dry")] for pose in args.pose or ["spawn"]]:
            for name, url in args.url:
                try:
                    record = profile_case(browser, source, name, url, case, args, pose)
                except Exception as error:
                    ok = False
                    print(f"{name} {case[0]}:{case[1]} {pose} failed: {str(error).splitlines()[0]}", flush=True)
                    continue
                records.append(record)
                print(summary(record), flush=True)
                for row in record["breakdown"]["top"][: args.show]:
                    print(
                        f"    {row['draws']:>5} {row.get('triangles', 0):>10,}  {row['label']}  {row['passes']}",
                        flush=True,
                    )
                biggest = largest_textures(record)
                if biggest:
                    print("    largest textures: " + ", ".join(biggest), flush=True)
                roots = record["breakdown"]["roots"][:10]
                print("    roots: " + ", ".join(f"{r['root']} {r['draws']}" for r in roots), flush=True)
                if args.out:  # written after every case, so a later failure keeps what was measured
                    Path(args.out).write_text(json.dumps(records, indent=1) + "\n")
                if errors(record):
                    ok = False
                    print(f"  errors: {record['gl_messages'] + record['page_errors']} gl {record['gl_error']}")
        browser.close()
    print_deltas(records)
    if args.table:
        Path(args.table).write_text(markdown_table(records))
    if args.fail_above is not None:
        last = args.url[-1][0]  # the budget applies to the last server: the "after" of a comparison
        for record in records:
            if record["server"] == last and record["profile"]["draw_calls"] > args.fail_above:
                ok = False
                print(
                    f"{record['server']} {record['quality']}:{record['weather']} submits "
                    f"{record['profile']['draw_calls']} draw calls, over the budget of {args.fail_above}"
                )
    if args.fail_memory_above is not None:
        ok &= within_memory(records, args.url[-1][0], args.fail_memory_above)
    return 0 if ok else 1


def within_memory(records, server, budget_mb):
    """False (and says which) when a case on `server` holds more estimated GPU memory than the budget."""
    ok = True
    for record in records:
        mb = megabytes(record)
        if record["server"] == server and mb is not None and mb > budget_mb:
            ok = False
            print(
                f"{server} {record['quality']}:{record['weather']} holds {mb:.0f} MB, over the budget of {budget_mb:.0f} MB"
            )
    return ok


def print_deltas(records):
    """Each later server's draw calls and triangles against the first server's, case by case."""
    first = {}
    for record in records:
        case = (record["quality"], record["weather"], record.get("pose"))
        first.setdefault(case, record)
        base = first[case]
        if base is record:
            continue
        for line in delta_lines(base, record):
            print(line)


def delta_lines(base, record):
    """The change from `base` to `record` in draw calls, triangles, each pass's draws and GPU memory."""
    case = f"{record['quality']}:{record['weather']}"
    lines = []
    for key in ("draw_calls", "triangles"):
        before, after = base["profile"][key], record["profile"][key]
        change = (after - before) / before * 100 if before else 0.0
        lines.append(
            f"{case} {key.replace('_', ' ')} {base['server']} {before:,} -> {record['server']} {after:,} ({change:+.1f}%)"
        )
    before_passes, after_passes = base["breakdown"]["passes"], record["breakdown"]["passes"]
    moved = [
        f"{p} {before_passes.get(p, {}).get('draws', 0)} -> {after_passes.get(p, {}).get('draws', 0)}"
        for p in sorted(set(before_passes) | set(after_passes))
        if before_passes.get(p, {}).get("draws", 0) != after_passes.get(p, {}).get("draws", 0)
    ]
    if moved:
        lines.append(f"{case} passes: " + ", ".join(moved))
    before_mb, after_mb = megabytes(base), megabytes(record)
    if before_mb is not None and after_mb is not None:
        lines.append(f"{case} GPU memory {before_mb:.1f} -> {after_mb:.1f} MB ({after_mb - before_mb:+.1f})")
    return lines


if __name__ == "__main__":
    sys.exit(main())
