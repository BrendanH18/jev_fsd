#!/usr/bin/env python3
"""Inventory, verify or compare a packaged demo without using the source checkout."""

import argparse
import hashlib
import json
import os
import re
import stat
import sys
from pathlib import Path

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
    return entries


def asset_evidence(path):
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            size += len(chunk)
            digest.update(chunk)
    return {"bytes": size, "sha256": digest.hexdigest()}


def inventory(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError(f"Expected a regular demo directory: {root}")

    def read_error(error):
        raise error

    files = []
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
            files.append({"path": path, **asset_evidence(file)})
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
    return {
        "format": "jev-demo-file-comparison/1",
        "match": not (added or removed or changed),
        "matching_files": matching,
        "before_bytes": sum(entry["bytes"] for entry in before.values()),
        "after_bytes": sum(entry["bytes"] for entry in after.values()),
        "added": added,
        "removed": removed,
        "changed": changed,
    }


def load(path):
    with path.open(encoding="utf-8") as file:
        return require_demo_assets(json.load(file))


def require_demo_assets(manifest):
    missing = sorted(ROOT_ASSETS - index(manifest).keys())
    if missing:
        raise ValueError(f"Demo manifest lacks {', '.join(missing)}.")
    return manifest


def create_manifest(directory):
    return require_demo_assets(inventory(directory))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="mode", required=True)
    create = commands.add_parser("create", help="print a deterministic file manifest")
    create.add_argument("directory", type=Path)
    verify = commands.add_parser("verify", help="verify a directory against a detached manifest")
    verify.add_argument("directory", type=Path)
    verify.add_argument("manifest", type=Path)
    diff = commands.add_parser("compare", help="compare two detached manifests")
    diff.add_argument("before", type=Path)
    diff.add_argument("after", type=Path)
    diff.add_argument("--check", action="store_true", help="exit 1 when the manifests differ")
    args = parser.parse_args(argv)
    code = 0
    try:
        if args.mode == "create":
            result = create_manifest(args.directory)
        elif args.mode == "verify":
            result = compare(load(args.manifest), inventory(args.directory))
            code = 0 if result["match"] else 1
        else:
            result = compare(load(args.before), load(args.after))
            code = 1 if args.check and not result["match"] else 0
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
