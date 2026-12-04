#!/usr/bin/env python3
"""Build a prepared street map and its layers from OpenStreetMap data."""

from __future__ import annotations

import argparse
import json
import sys
import time
from functools import cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jev.config import (  # noqa: E402
    MAPS_DIR,
    PRESET_BBOXES,
    Settings,
    bbox_problem,
    closest_preset,
    parse_bbox,
    preset_key,
)
from jev.osm import fetch  # noqa: E402
from jev.osm.cache import decode_json
from jev.osm.stats import pack_stats, render_changes, render_route_check, render_stats, route_check, stats_changes
from jev.osm.audit import audit_map, valid_bbox
from jev.osm.audit_report import render
from jev.osm.bridges import bridges_path, build_bridges
from jev.osm.bus_lanes import build_buslanes, buslanes_path
from jev.osm.calming import build_calming, calming_path
from jev.osm.contraflow import build_contraflow, contraflow_path
from jev.osm.crossings import build_crossings, crossings_path
from jev.osm.driveways import build_driveways, driveways_path
from jev.osm.pack import PACK_VERSION, build_pack, pack_path
from jev.osm.parks import build_parks, parks_path
from jev.osm.rail import build_rail, rail_path
from jev.osm.restrictions import build_restrictions, restrictions_path
from jev.osm.scrambles import build_scrambles, scrambles_path
from jev.osm.transit import build_transit, transit_path
from jev.osm.zones import build_zones, zones_path

LAYERS = {
    "buslanes": (build_buslanes, buslanes_path, (("lanes", "lanes"),)),
    "transit": (build_transit, transit_path, (("routes", "routes"), ("stops", "stops"))),
    "crossings": (build_crossings, crossings_path, (("crossings", "crosswalks"),)),
    "zones": (build_zones, zones_path, (("zones", "school and playground zones"),)),
    "rail": (build_rail, rail_path, (("tracks", "tracks"), ("crossings", "level crossings"))),
    "calming": (build_calming, calming_path, (("devices", "speed humps, tables, cushions and bumps"),)),
    "scrambles": (build_scrambles, scrambles_path, (("scrambles", "scramble crossings"),)),
    "restrictions": (
        build_restrictions,
        restrictions_path,
        (("restrictions", "restrictions"), ("red_turns", "red-turn bans")),
    ),
    "contraflow": (build_contraflow, contraflow_path, (("edges", "one-way edges cyclists may ride both ways"),)),
    "driveways": (build_driveways, driveways_path, (("driveways", "driveways"),)),
    "parks": (build_parks, parks_path, (("areas", "parks and waters"), ("spans", "street spans beside them"))),
    "bridges": (build_bridges, bridges_path, (("spans", "street spans on bridges"),)),
}
LAYER_OPTIONS = {
    "transit": (
        "bus routes, crosswalks, school and playground zones and level crossings",
        ("crossings", "zones", "rail"),
    ),
    "zones": ("school and playground zones", ()),
    "rail": ("level crossings", ()),
    "buslanes": ("bus-only lanes", ()),
    "restrictions": ("turn restrictions", ()),
    "contraflow": ("contraflow cycling", ()),
    "driveways": ("driveways", ()),
    "parks": ("parks and water", ()),
    "bridges": ("bridges", ()),
    "calming": ("traffic calming and scramble crossings", ("scrambles",)),
    "crossings": ("crosswalks", ()),
}


def _layers_on_disk(maps_dir: Path, bbox) -> list:
    layers = []
    for layer, (_, layer_path, _) in LAYERS.items():
        paths = [layer_path(maps_dir, bbox, version=v) for v in ("2", "1")] if layer == "crossings" else []
        if any(p.is_file() for p in paths or [layer_path(maps_dir, bbox)]):
            layers.append(layer)
    return layers


def list_presets_data(maps_dir: Path) -> list:
    """`--list --json`: each preset's box, prepared pack (with its size) and layers on disk."""
    out = []
    for name, bbox in PRESET_BBOXES.items():
        path = pack_path(maps_dir, bbox)
        out.append(
            {
                "preset": name,
                "bbox": list(bbox),
                "pack": path.name,
                "prepared": path.is_file(),
                "pack_bytes": path.stat().st_size if path.is_file() else None,
                "layers": _layers_on_disk(maps_dir, bbox),
            }
        )
    return out


def list_presets(maps_dir: Path) -> str:
    """Each bundled preset with its box, whether its street pack is prepared, and its layers on disk."""
    lines = []
    for name, bbox in PRESET_BBOXES.items():
        prepared = pack_path(maps_dir, bbox).is_file()
        layers = _layers_on_disk(maps_dir, bbox)
        lines.append(
            "%-15s %s  %s  %s"
            % (
                name,
                ",".join("%.4f" % v for v in bbox),
                "pack" if prepared else "no pack",
                ", ".join(layers) if layers else "no layers",
            )
        )
    return "\n".join(lines)


def list_custom(maps_dir: Path) -> list:
    """Prepared maps of custom areas in `maps_dir`: each pack's box, size and layers on disk."""
    bundled = {pack_path(maps_dir, bbox) for bbox in PRESET_BBOXES.values()}
    out = []
    for path in sorted(maps_dir.glob(f"*.v{PACK_VERSION}.pack.json")):
        if path in bundled:
            continue
        try:
            bbox = [float(value) for value in decode_json(path.read_bytes())["bbox"]]
        except (OSError, KeyError, TypeError, ValueError):
            bbox = None
        layers = _layers_on_disk(maps_dir, bbox) if bbox else []
        out.append({"pack": path.name, "bbox": bbox, "pack_bytes": path.stat().st_size, "layers": layers})
    return out


def list_downloads(maps_dir: Path) -> dict:
    """The raw OpenStreetMap downloads kept in `maps_dir`, which a rebuild reads and nothing else needs."""
    files = sorted(maps_dir.glob("*.osm.xml"))
    return {"files": len(files), "bytes": sum(path.stat().st_size for path in files)}


def plan(maps_dir: Path, bbox, *, selected=(), replace=False, refresh=False, offline=False, osm_file=None) -> list:
    """What building a map would download and write, as lines, from the files on disk."""
    path, raw = pack_path(maps_dir, bbox), fetch.cache_path(maps_dir, bbox)
    missing = not path.is_file()
    pending = path.with_suffix(".layers-pending").is_file()
    new_pack = missing or pending or (replace and not selected)
    present = _layers_on_disk(maps_dir, bbox)
    layers = [
        layer
        for layer in LAYERS
        if pending or missing or replace and not selected or layer in selected or not selected and layer not in present
    ]
    # (a missing rail layer alone is left out: some maps have no railway, and it is no reason to download)
    if layers == ["rail"] and not selected and not raw.is_file() and not refresh and osm_file is None:
        layers = []
    lines = []
    if osm_file is not None:
        lines.append(f"read {osm_file.name}; no download")
    elif refresh or (new_pack or layers) and not raw.is_file():
        area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1])
        what = f"a new OpenStreetMap extract ({area:.5f} square degrees)"
        if offline:
            lines.append(f"FAIL: needs {what}, and --offline is set")
        elif area > fetch.MAX_AREA_DEG2:
            lines.append(f"FAIL: needs {what}; the most is {fetch.MAX_AREA_DEG2:g}")
        else:
            lines.append(f"download {what}")
    elif new_pack or layers:
        age = (time.time() - raw.stat().st_mtime) / 86400
        lines.append(f"read the saved download {raw.name} ({raw.stat().st_size / 1e6:.1f} MB, {age:.0f} days old)")
    if new_pack:
        lines.append(f"{'write' if missing else 'replace'} the street pack {path.name}")
    for layer in layers:
        lines.append(f"{'replace' if layer in present else 'write'} the {layer} layer")
    return lines or ["nothing to do: every file is prepared (--force rebuilds them)"]


def read_prepared(maps_dir: Path, bbox) -> tuple:
    """(pack, {layer: data or None}) from prepared files only; OSError or ValueError names the file."""
    path = pack_path(maps_dir, bbox)
    try:
        pack = decode_json(path.read_bytes())
    except FileNotFoundError:
        raise ValueError(f"no prepared pack {path.name} in {maps_dir}; build it first") from None
    except (OSError, ValueError) as err:
        raise ValueError(f"{path.name}: {err}") from None
    if not isinstance(pack, dict):
        raise ValueError(f"{path.name}: not a map pack (a JSON object)")
    layers = {}
    for layer, (_, layer_path, labels) in LAYERS.items():
        paths = [layer_path(maps_dir, bbox, version=v) for v in ("2", "1")] if layer == "crossings" else []
        found = next((p for p in paths or [layer_path(maps_dir, bbox)] if p.is_file()), None)
        if found is None:
            layers[layer] = None
            continue
        try:
            data = decode_json(found.read_bytes())
        except (OSError, ValueError) as err:
            raise ValueError(f"{found.name}: {err}") from None
        if not isinstance(data, dict) or any(not isinstance(data.get(key, []), list) for key, _ in labels):
            raise ValueError(f"{found.name}: not a {layer} layer (a JSON object of record lists)")
        layers[layer] = data
    return pack, layers


def layer_counts(layers: dict) -> dict:
    counts = {}
    for layer, data in layers.items():
        labels = LAYERS[layer][2]
        counts[layer] = None if data is None else {label: len(data.get(key, [])) for key, label in labels}
    return counts


def map_stats(maps_dir: Path, bbox) -> dict:
    pack, layers = read_prepared(maps_dir, bbox)
    return pack_stats(pack, layer_counts(layers))


def map_route_check(maps_dir: Path, bbox, trips: int) -> dict:
    from jev.routing import Router

    pack, layers = read_prepared(maps_dir, bbox)
    if layers.get("restrictions") is not None:
        pack["restrictions"] = layers["restrictions"]
    return route_check(Router(pack), trips)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog="Presets: " + ", ".join(PRESET_BBOXES),
        allow_abbrev=False,
    )
    parser.add_argument("area", metavar="AREA", nargs="?", help="preset or W,S,E,N (default: configured area)")
    parser.add_argument("--maps-dir", type=Path, default=MAPS_DIR, help="directory for all map files and raw OSM cache")
    parser.add_argument(
        "--force",
        action="store_true",
        help=(
            "rebuild the requested files; with --bridges, --crossings, --contraflow, "
            "--driveways or --parks, also refresh raw OSM"
        ),
    )
    parser.add_argument("--refresh-osm", action="store_true", help="download fresh raw OSM before rebuilding")
    parser.add_argument("--offline", action="store_true", help="use only saved packs, layers and raw OSM")
    parser.add_argument("--dry-run", action="store_true", help="say what would be downloaded and written, then stop")
    parser.add_argument(
        "--list", action="store_true", help="list the presets, their boxes and which prepared files exist, then stop"
    )
    parser.add_argument(
        "--osm-file", type=Path, help="rebuild from local OSM XML or .osm.gz without updating the raw download cache"
    )
    parser.add_argument(
        "--stats", action="store_true", help="print a prepared map's street totals and layer counts, then stop"
    )
    parser.add_argument(
        "--route-check",
        action="store_true",
        help="route sample trips across a prepared map and report any that find no route, then stop",
    )
    parser.add_argument(
        "--trips", type=int, default=40, metavar="N", help="sample trips for --route-check (1 to 500, default 40)"
    )
    audit_options = parser.add_argument_group("read-only audit")
    audit_options.add_argument(
        "--audit", action="store_true", help="check prepared files without reading raw OSM or writing"
    )
    audit_options.add_argument("--all", action="store_true", help="audit every bundled preset")
    audit_options.add_argument(
        "--json", action="store_true", help="write the audit (or --list, --stats, --route-check) as JSON"
    )
    audit_options.add_argument("--require-rail", action="store_true", help="require a rail sidecar during audit")
    audit_options.add_argument(
        "--against",
        type=Path,
        help="also audit and compare bytes with this directory (with --stats: compare statistics)",
    )
    for option, (description, _) in LAYER_OPTIONS.items():
        help_text = "rebuild only " + description
        if option in ("transit", "restrictions"):
            help_text += " from a fresh download"
        parser.add_argument("--" + option, action="store_true", help=help_text)

    # Treat a west-negative comma-separated coordinate as a positional argument.
    args = parser.parse_args(
        [
            " " + token if token.startswith("-") and not token.startswith("--") and "," in token else token
            for token in argv[1:]
        ]
    )
    building = [args.force, args.refresh_osm, args.osm_file is not None]
    if args.dry_run and (args.list or args.audit or args.stats or args.route_check):
        parser.error("--dry-run describes a build; --list, --audit, --stats and --route-check never write")
    if args.list:
        others = [args.area is not None, args.audit, args.stats, args.route_check, *building]
        if any(others) or any(getattr(args, option) for option in LAYER_OPTIONS):
            parser.error("--list takes only --maps-dir and --json")
        if args.json:
            print(json.dumps(list_presets_data(args.maps_dir), indent=2))
        else:
            print(list_presets(args.maps_dir))
            for item in list_custom(args.maps_dir):
                box = ",".join(map(str, item["bbox"])) if item["bbox"] else "unreadable"
                print("%-15s %s  pack  %s" % ("custom", box, ", ".join(item["layers"]) or "no layers"))
            saved = list_downloads(args.maps_dir)
            if saved["files"]:
                print(
                    "raw downloads   %d files, %.1f MB, read by the next rebuild"
                    % (saved["files"], saved["bytes"] / 1e6),
                    file=sys.stderr,
                )
        return 0
    bbox = parse_bbox(args.area) if args.area is not None else None
    if not args.all and args.area is None:
        bbox = Settings().bbox
    if not args.all and (bbox is None or not valid_bbox(bbox)):
        close = closest_preset(args.area)
        why = bbox_problem(args.area) if args.area and "," in args.area else None
        parser.error(
            "AREA must be ordered W,S,E,N in degrees or a preset name (%s)%s"
            % (", ".join(PRESET_BBOXES), "; did you mean %s?" % close if close else "; %s" % why if why else "")
        )
    if args.trips != 40 and not args.route_check:
        parser.error("--trips needs --route-check")
    if args.stats or args.route_check:
        if args.stats and args.route_check:
            parser.error("choose one of --stats and --route-check")
        if args.audit or any(building) or any(getattr(args, option) for option in LAYER_OPTIONS):
            parser.error("--stats and --route-check read prepared files only; they take AREA, --all and --json")
        if args.all and args.area is not None:
            parser.error("--all cannot be combined with an explicit AREA")
        if not 1 <= args.trips <= 500:
            parser.error("--trips must be from 1 to 500")
        if args.against is not None and (args.route_check or not args.against.is_dir()):
            parser.error("--against with --stats must name an existing reference directory")
        areas = PRESET_BBOXES if args.all else {args.area or "configured": bbox}
        reports, ok = {}, True
        for name, bounds in areas.items():
            try:
                if args.stats and args.against is not None:
                    current, reference = map_stats(args.maps_dir, bounds), map_stats(args.against, bounds)
                    changes = stats_changes(current, reference)
                    reports[name] = [{"field": f, "reference": a, "current": b} for f, a, b in changes]
                    if not args.json:
                        print(render_changes(name, changes))
                    continue
                if args.stats:
                    reports[name] = map_stats(args.maps_dir, bounds)
                else:
                    reports[name] = map_route_check(args.maps_dir, bounds, args.trips)
                    ok = ok and reports[name]["ok"]
            except ValueError as err:
                print("%s: %s" % (name, err), file=sys.stderr)
                return 1
            except (AttributeError, KeyError, TypeError) as err:
                # (a pack that decodes but whose records are not the shape the pipeline writes)
                print("%s: malformed map data (%s: %s)" % (name, type(err).__name__, err), file=sys.stderr)
                return 1
        if args.json:
            print(json.dumps(reports, indent=2))
        elif args.against is None:
            for name, report in reports.items():
                print(render_stats(report) if args.stats else render_route_check(name, report))
        return 0 if ok else 1
    if args.osm_file is not None and not args.osm_file.is_file():
        parser.error("--osm-file must name an existing OSM XML or .osm.gz file")
    if args.audit and (args.force or args.refresh_osm or args.osm_file is not None):
        parser.error("--audit cannot be combined with --force, --refresh-osm or --osm-file")
    if not args.audit and (args.all or args.json or args.require_rail or args.against is not None):
        parser.error("--all, --json, --require-rail and --against require --audit (--all and --json also --stats)")
    if args.all and args.area is not None:
        parser.error("--all cannot be combined with an explicit AREA")
    if args.against is not None and not args.against.is_dir():
        parser.error("--against must name an existing reference directory")
    if args.refresh_osm and (args.offline or args.osm_file is not None):
        parser.error("--refresh-osm cannot be combined with --offline or --osm-file")

    selected = {
        layer
        for option, (_, companions) in LAYER_OPTIONS.items()
        if getattr(args, option)
        for layer in (option, *companions)
    }
    layer_only = bool(selected)
    maps_dir = args.maps_dir
    if args.audit:
        if not maps_dir.is_dir():
            parser.error("--maps-dir must name an existing directory for audit")
        label = "configured" if args.area is None else args.area.strip().lower()
        label = preset_key(label) if preset_key(label) in PRESET_BBOXES else label
        areas = PRESET_BBOXES if args.all else {label: bbox}
        if args.require_rail and selected and "rail" not in selected:
            parser.error("--require-rail needs rail in the selected layers")
        options = {"include_layers": selected or None, "require_rail": args.require_rail}
        audits = [audit_map(name, bounds, maps_dir, **options) for name, bounds in areas.items()]
        references = None
        if args.against is not None:
            references = {name: audit_map(name, bounds, args.against, **options) for name, bounds in areas.items()}
        output, ok = render(audits, references, machine=args.json)
        print(output)
        return 0 if ok else 1
    refresh = not (args.offline or args.osm_file is not None) and (
        args.refresh_osm
        or args.transit
        or args.restrictions
        or (
            args.force
            and any(getattr(args, name) for name in ("bridges", "crossings", "contraflow", "driveways", "parks"))
        )
    )

    if args.dry_run:
        forced = args.force or refresh or args.osm_file is not None
        options = {"offline": args.offline, "osm_file": args.osm_file}
        lines = plan(maps_dir, bbox, selected=selected, replace=forced, refresh=refresh, **options)
        print("\n".join(lines))
        return int(lines[0].startswith("FAIL"))

    @cache
    def source():
        if args.osm_file is not None:
            return fetch.read_xml(args.osm_file)
        path = fetch.fetch_osm_xml(bbox, maps_dir, force=refresh, offline=args.offline, log=print)
        return fetch.read_xml(path)

    print("bbox W,S,E,N = %s" % ",".join("%.5f" % v for v in bbox))
    try:
        if refresh:
            source()
        pending = pack_path(maps_dir, bbox).with_suffix(".layers-pending")
        # A failed import leaves this marker so a retry rebuilds the pack and all layers together.
        pack = build_pack(
            bbox,
            maps_dir,
            force=pending.is_file() or ((args.force or refresh or args.osm_file is not None) and not layer_only),
            log=print,
            before_publish=pending.touch,
            load_osm=source,
        )
        rebuilt = pending.is_file()
        if layer_only and rebuilt:
            print("map: rebuilding all layers for the replacement pack")
        deferred_rail = False

        def report(layer, data):
            layer_path, counts = LAYERS[layer][1:]
            path_args = {"version": data["crossings_version"]} if layer == "crossings" else {}
            path = layer_path(maps_dir, bbox, **path_args)
            summary = ", ".join("%d %s" % (len(data.get(key, [])), label) for key, label in counts)
            print("%s: %s (%s)" % (layer, path, summary))

        for layer, (builder, layer_path, counts) in LAYERS.items():
            if rebuilt or not layer_only or layer in selected:
                # Some bundled maps lack a rail layer. An omitted rail layer alone does
                # not warrant fetching raw OSM.
                optional_rail = (
                    layer == "rail"
                    and not (rebuilt or refresh or layer_only or args.osm_file is not None)
                    and not fetch.cache_path(maps_dir, bbox).is_file()
                )
                data = builder(
                    bbox,
                    maps_dir,
                    pack,
                    force=layer_only or rebuilt,
                    log=print,
                    load_osm=None if optional_rail else source,
                )
                if data is None:
                    deferred_rail = deferred_rail or optional_rail
                    continue
                report(layer, data)
        # A later layer may have loaded the raw source that the skipped rail layer needed.
        if deferred_rail and source.cache_info().currsize:
            data = LAYERS["rail"][0](bbox, maps_dir, pack, force=False, log=print, load_osm=source)
            if data is not None:
                report("rail", data)
        if rebuilt:
            pending.unlink()
    except (OSError, fetch.FetchError) as err:
        print("FAILED: %s" % err, file=sys.stderr)
        return 1
    if layer_only:
        return 0
    print("pack: %s" % pack_path(maps_dir, bbox))
    print(
        "edges %d, lanes %d, signalled intersections %d, stop signs %d, buildings %d"
        % tuple(len(pack[key]) for key in ("edges", "lanes", "intersections", "stops", "buildings"))
    )
    for key, value in sorted(pack["stats"].items()):
        print("  %-24s %s" % (key, value))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
