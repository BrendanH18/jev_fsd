# Prepared map pack evolution

Use the [prepared map comparison](../hundred-more/maps.md) to review changes between committed
or locally saved maps. The command reads prepared inputs without fetching OpenStreetMap or
rebuilding a pack.

```sh
# Compare the committed baseline with candidate files in data/maps.
uv run --locked scripts/compare_maps.py --area toronto --against-ref HEAD

# Review the saved v5 to v6 migration across the bundled presets.
uv run --locked scripts/compare_maps.py --all --against-ref '1a8d7b5e^' --maps-ref 1a8d7b5e \
  --allow-missing-layers --format json --summary

# Compare coverage and turn access across Ontario's crossover and turn-rule update.
uv run --locked scripts/compare_maps.py --area toronto --against-ref 'cce11718^' --maps-ref cce11718 \
  --allow-missing-layers --coverage --turns mon@15:30 --format json --summary

# Inspect unchanged and changed context on one directed edge in two saved directories.
uv run --locked scripts/compare_maps.py --area toronto --against baseline/maps --maps-dir candidate/maps \
  --edge EDGE_ID --edge-detail --coverage --format json
```

Each side can read a Git commit or a local directory. Git refs resolve to full commit IDs
before the tool reads their blobs. These IDs appear with the source data and the per-file
SHA-256 checksums. Use a full clone for historical objects. The most recent supported pack
version present in each commit is selected automatically. Directory comparisons default to
the current version. Use `--against-pack` or `--maps-pack` to pin v5 or v6 on either side.

Enable `--allow-missing-layers` when a saved bundle predates a sidecar or you intentionally
staged an omission. The report marks those layers omitted, so additions and removals can be
compared as saved evidence. Unreadable layers still fail validation. An unreadable or missing
street pack leaves no derived coverage or turn comparison for the area.

- `--coverage` compares footprint counts, affected directed edges and span distance in
  metres. Overlapping spans of a feature on the same edge count once. Coverage for a corrupt
  layer is unavailable. Unaffected features remain usable. Use `--edge` to scope the
  comparison to one directed edge.
- `--edge-detail` includes the full saved street record, lane lines and retained feature
  footprints for both snapshots. The report identifies footprint entries added or removed
  for features with known coverage on both sides. Use `--edge` and exactly one area.
- `--turns DAY@HH:MM` compares the allowed movements at one local clock. It counts new and
  removed connections and movements on retained connections that became permitted or blocked.
  JSON examples contain the geometry decision and blocking restriction IDs on each available
  side. `--max-details` caps the examples without changing the totals.

Coverage and edge detail audit every feature layer. Turn evidence also audits the
restrictions layer. Existing collection and change filters still apply to raw comparison
rows. Exit code 1 reports a failed audit or an unknown edge with `--edge-detail`.
`--check` also gates on changes in the selected raw comparison scope.
Bad arguments or unreadable Git sources exit 2.

The committed v5 to v6 migration retained all 6,960 directed edges across 12 maps. It
changed the asphalt bounds on 378 edges and control data on 204 edges, including 78 signal
records and two stop records. Saved lane lines stayed the same. The Ontario layer change
added one pedestrian crossover in Toronto and two in Ottawa, and added bus lane and turn
restriction layers across all 12 maps. Those rules blocked 240 previously allowed movements
at Monday 15:30 across the same presets.

Use the [prepared map audit](map-audit.md) to inspect conditions in one snapshot and the
[route diagnostics](route-diagnostics.md) to inspect route alternatives.
