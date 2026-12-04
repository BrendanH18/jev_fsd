#!/usr/bin/env python3
"""Inventory, verify or compare a packaged demo without using the source checkout."""

import argparse
import hashlib
import json
import os
import re
import stat
import sys
import zlib
from pathlib import Path
from zipfile import BadZipFile, ZipFile

FORMAT = "jev-demo-files/1"
ROOT_ASSETS = {"index.html", "results.html", "demo-data/catalog.json"}
SHA256 = re.compile(r"[0-9a-f]{64}")


def asset_path(path):
    return (
        isinstance(path, str)
        and path.isprintable()
        and "\\" not in path
        and all(part not in ("", ".", "..") for part in path.split("/"))
    )


def index(manifest):
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise ValueError(f"Expected a {FORMAT} manifest.")
    if not isinstance(manifest.get("files"), list):
        raise ValueError("Expected a list of demo assets.")
    entries = {}
    names = set()
    for entry in manifest["files"]:
        if not isinstance(entry, dict):
            raise ValueError("Expected an asset with its path, byte count and SHA-256.")
        path, size, digest = entry.get("path"), entry.get("bytes"), entry.get("sha256")
        if (
            not asset_path(path)
            or type(size) is not int
            or size < 0
            or not isinstance(digest, str)
            or not SHA256.fullmatch(digest)
        ):
            raise ValueError(f"Invalid demo asset entry for {path!r}.")
        folded = path.casefold()
        if folded in names:
            raise ValueError(f"Repeated or case-conflicting demo asset {path!r}.")
        names.add(folded)
        entries[path] = {"bytes": size, "sha256": digest}
    for path in entries:
        parts = path.casefold().split("/")
        if any("/".join(parts[:depth]) in names for depth in range(1, len(parts))):
            raise ValueError(f"Conflicting file and directory paths at demo asset {path!r}.")
    return entries


def asset_evidence(stream):
    digest = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        size += len(chunk)
        digest.update(chunk)
    return {"bytes": size, "sha256": digest.hexdigest()}


def directory_assets(root):
    def read_error(error):
        raise error

    for directory, dirs, assets in os.walk(root, onerror=read_error):
        parent = Path(directory)
        for name in dirs:
            if (parent / name).is_symlink():
                raise ValueError(f"A demo directory is a symbolic link: {(parent / name).relative_to(root)}")
        for name in assets:
            file = parent / name
            path = file.relative_to(root).as_posix()
            if not stat.S_ISREG(file.lstat().st_mode):
                raise ValueError(f"A demo asset is not a regular file: {path}")
            with file.open("rb") as stream:
                yield {"path": path, **asset_evidence(stream)}


def zip_assets(source, archive_root):
    prefix = f"{archive_root}/" if archive_root else ""
    paths = set()
    files, directories = set(), set()
    with ZipFile(source) as archive:
        for entry in archive.infolist():
            name = entry.orig_filename
            path = name.removesuffix("/")
            mode = stat.S_IFMT(entry.external_attr >> 16) if entry.create_system == 3 else 0
            if not asset_path(path) or mode not in (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG):
                raise ValueError(f"Invalid or non-regular ZIP entry {name!r}.")
            folded = path.casefold()
            if folded in paths:
                raise ValueError(f"Repeated or case-conflicting ZIP entry {name!r}.")
            paths.add(folded)
            parts = folded.split("/")
            ancestors = {"/".join(parts[:index]) for index in range(1, len(parts))}
            if files & ancestors or (not entry.is_dir() and folded in directories):
                raise ValueError(f"Conflicting file and directory paths at ZIP entry {name!r}.")
            directories.update(ancestors)
            if entry.is_dir():
                directories.add(folded)
            else:
                files.add(folded)
            if entry.is_dir() and archive_root and (path == archive_root or archive_root.startswith(f"{path}/")):
                continue
            if not name.startswith(prefix):
                raise ValueError(f"ZIP entry {name!r} is outside the selected archive root.")
            if entry.is_dir():
                continue
            if entry.flag_bits & 1:
                raise ValueError(f"ZIP entry {name!r} is encrypted.")
            with archive.open(entry) as stream:
                yield {"path": name[len(prefix) :], **asset_evidence(stream)}


def inventory(source, archive_root=None):
    if source.is_symlink():
        raise ValueError(f"Expected a regular demo directory or ZIP: {source}")
    if archive_root is not None and not asset_path(archive_root):
        raise ValueError("--archive-root must name a relative directory inside the ZIP.")
    if source.is_dir() and archive_root is None:
        files = directory_assets(source)
    elif source.is_file():
        files = zip_assets(source, archive_root)
    else:
        raise ValueError(f"Expected a demo directory or ZIP: {source}")
    result = {"format": FORMAT, "files": sorted(files, key=lambda entry: entry["path"])}
    index(result)
    return result


def compare(expected, actual):
    before, after = index(expected), index(actual)
    added = [{"path": path, **after[path]} for path in sorted(after.keys() - before.keys())]
    removed = [{"path": path, **before[path]} for path in sorted(before.keys() - after.keys())]
    changed = [
        {
            "path": path,
            "before": before[path],
            "after": after[path],
            "bytes_delta": after[path]["bytes"] - before[path]["bytes"],
        }
        for path in sorted(before.keys() & after.keys())
        if before[path] != after[path]
    ]
    matching = len(before) - len(removed) - len(changed)
    before_bytes = sum(entry["bytes"] for entry in before.values())
    after_bytes = sum(entry["bytes"] for entry in after.values())
    # Where the size went: every added, removed or resized file by the bytes it moved, largest first.
    moved = (
        [{"path": entry["path"], "bytes_delta": entry["bytes"]} for entry in added]
        + [{"path": entry["path"], "bytes_delta": -entry["bytes"]} for entry in removed]
        + [{"path": entry["path"], "bytes_delta": entry["bytes_delta"]} for entry in changed if entry["bytes_delta"]]
    )
    return {
        "format": "jev-demo-file-comparison/1",
        "match": not (added or removed or changed),
        "matching_files": matching,
        "before_bytes": before_bytes,
        "after_bytes": after_bytes,
        "bytes_delta": after_bytes - before_bytes,
        "largest_changes": sorted(moved, key=lambda entry: (-abs(entry["bytes_delta"]), entry["path"]))[:10],
        "added": added,
        "removed": removed,
        "changed": changed,
    }


def signed(count):
    return f"+{count}" if count > 0 else str(count)


def comparison_text(result):
    """A comparison as lines a person reads in a terminal or a pull request."""
    if result["match"]:
        return f"The packages match: {result['matching_files']} files, {result['after_bytes']} bytes.\n"
    lines = [
        f"The packages differ: {len(result['added'])} added, {len(result['removed'])} removed, "
        f"{len(result['changed'])} changed, {result['matching_files']} unchanged.",
        f"Size: {result['before_bytes']} to {result['after_bytes']} bytes ({signed(result['bytes_delta'])}).",
    ]
    for title, key, describe in (
        ("Added", "added", lambda entry: f"{entry['path']} ({entry['bytes']} bytes)"),
        ("Removed", "removed", lambda entry: f"{entry['path']} ({entry['bytes']} bytes)"),
        ("Changed", "changed", lambda entry: f"{entry['path']} ({signed(entry['bytes_delta'])} bytes)"),
    ):
        if result[key]:
            lines.append(f"{title}:")
            lines.extend(f"  {describe(entry)}" for entry in result[key])
    return "\n".join(lines) + "\n"


def summarize(manifest):
    """Files and bytes of a manifest by top-level directory and by file type, largest first."""
    entries = index(manifest)

    def grouped(key):
        groups = {}
        for path, entry in entries.items():
            group = groups.setdefault(key(path), {"files": 0, "bytes": 0})
            group["files"] += 1
            group["bytes"] += entry["bytes"]
        return dict(sorted(groups.items(), key=lambda item: (-item[1]["bytes"], item[0])))

    def extension(path):
        name = path.rsplit("/", 1)[-1]
        return name.rsplit(".", 1)[-1].lower() if "." in name.lstrip(".") else "(none)"

    largest = sorted(entries.items(), key=lambda item: (-item[1]["bytes"], item[0]))[:10]
    return {
        "format": "jev-demo-file-summary/1",
        "files": len(entries),
        "bytes": sum(entry["bytes"] for entry in entries.values()),
        "by_directory": grouped(lambda path: path.split("/", 1)[0] if "/" in path else "(root)"),
        "by_type": grouped(extension),
        "largest_files": [{"path": path, "bytes": entry["bytes"]} for path, entry in largest],
    }


def load(path):
    with path.open(encoding="utf-8") as file:
        return require_demo_assets(json.load(file))


def require_demo_assets(manifest):
    missing = sorted(ROOT_ASSETS - index(manifest).keys())
    if missing:
        raise ValueError(f"Demo manifest lacks {', '.join(missing)}.")
    return manifest


def create_manifest(source, archive_root=None):
    return require_demo_assets(inventory(source, archive_root))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="mode", required=True)
    create = commands.add_parser("create", help="print a deterministic file manifest")
    create.add_argument("package", type=Path)
    create.add_argument("--archive-root", help="directory to treat as the package root in a ZIP")
    verify = commands.add_parser("verify", help="verify a directory or ZIP against a detached manifest")
    verify.add_argument("package", type=Path)
    verify.add_argument("manifest", type=Path)
    verify.add_argument("--archive-root", help="directory to treat as the package root in a ZIP")
    diff = commands.add_parser("compare", help="compare two detached manifests")
    diff.add_argument("before", type=Path)
    diff.add_argument("after", type=Path)
    diff.add_argument("--check", action="store_true", help="exit 1 when the manifests differ")
    for command in (verify, diff):
        command.add_argument(
            "--format", choices=("json", "text"), default="json", help="print the comparison as JSON or as plain lines"
        )
    summary = commands.add_parser("summary", help="print a manifest's size by directory and file type")
    summary.add_argument("manifest", type=Path)
    args = parser.parse_args(argv)
    code = 0
    try:
        if args.mode == "create":
            result = create_manifest(args.package, args.archive_root)
        elif args.mode == "verify":
            result = compare(load(args.manifest), inventory(args.package, args.archive_root))
            code = 0 if result["match"] else 1
        elif args.mode == "summary":
            result = summarize(load(args.manifest))
        else:
            result = compare(load(args.before), load(args.after))
            code = 1 if args.check and not result["match"] else 0
    except (BadZipFile, NotImplementedError, OSError, ValueError, zlib.error) as error:
        print(str(error), file=sys.stderr)
        return 2
    if getattr(args, "format", "json") == "text":
        sys.stdout.write(comparison_text(result))
    else:
        print(json.dumps(result, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
