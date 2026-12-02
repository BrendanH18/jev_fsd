# Verify a transferred demo package

Build the static demo and capture a detached file manifest next to the output directory.

```sh
uv run --locked python scripts/build_demo.py --output /tmp/jev-demo
python3 -S scripts/demo_manifest.py create /tmp/jev-demo > /tmp/jev-demo-manifest.json
```

The manifest lists every packaged file by relative path, byte count and SHA-256. Identical
package bytes produce the same manifest, regardless of file timestamps or download location.
Keep the manifest outside the package and obtain it through a trusted source when verifying a
download. The manifest itself has no signature.

```sh
python3 -S scripts/demo_manifest.py verify ./downloaded-demo ./jev-demo-manifest.json
```

The verifier is a standalone Python file. It scans the downloaded directory and reports added,
removed and changed files separately. It returns 1 on a difference and 2 on an unreadable or
invalid artifact. It reports changes even when the byte count is identical. Symbolic links,
non-regular files, case-conflicting asset names and file-directory path conflicts are invalid.

`create` and `verify` also read ZIP files without extracting them. When the ZIP wraps the entire
package in a directory, select that directory with `--archive-root`.

To compare two builds without keeping both directories, keep their manifests.

```sh
python3 -S scripts/demo_manifest.py compare before.json after.json --check
```

The comparison includes total bytes, per-file size changes and both digests for changed files.
`--check` makes a difference fail the command. Source-level demo validation still runs during
the build and is available through [the build tool](../../../scripts/build_demo.py) with `--check`.
