# Prepared map comparisons

Use [compare_maps.py](../../../scripts/compare_maps.py) to review a staged rebuild against bundled artifacts. [The existing audit](../../reference/custom-maps.md) reports schema errors and byte changes. The comparison also shows which map records changed and where.

```sh
uv run --locked scripts/compare_maps.py --area toronto --against data/maps --maps-dir staged-maps
uv run --locked scripts/compare_maps.py --all --against data/maps --maps-dir staged-maps --format json --summary
uv run --locked scripts/compare_maps.py --area toronto --against data/maps --maps-dir staged-maps --layer crossings --format geojson > crossing-changes.geojson
```

The report counts changes from reference to current. On both sides, the tool always audits the pack and checks for an unfinished import. It audits all layer kinds by default. `--layer` and `--collection` limit the layer audit to the selected kinds.

A failed audit returns 1 even if `--change` or `--edge` filters out all record changes. Add `--check` to also require zero changes in the selected scope. Invalid and missing required artifacts stay in the audit output, and the tool skips their record comparison. GeoJSON has one feature for each available spatial version of an added, removed, or modified record. The report retains change counts for records without geometry.

1. Compare prepared artifacts directly between independent current and reference directories, so staged rebuilds can be reviewed without a Git checkout or raw OpenStreetMap input.
2. Pass repeatable `--area` arguments to review a chosen subset of presets in one invocation.
3. Use explicit west, south, east, north coordinates for an extract outside the bundled catalogue.
4. Use `--all` to compare every bundled Canadian map in catalogue order.
5. Scope the comparison to selected pack or layer kinds with repeatable `--layer`.
6. Scope it to individual collections such as `pack.lanes` or `transit.routes` with repeatable `--collection`.
7. Follow one directed edge across collections with `--edge`, including references inside signal approaches, rail crossings, transit runs, and zone spans.
8. Select one or more event types with `--change`, for example to review only removals.
9. Gate a staging or CI command on zero selected changes using `--check`.
10. Report audited artifact counts, hashes, paths, and structured diagnostics on both sides from the same reads used for the diff.
11. Flag missing required or unreadable artifacts without producing a false mass-removal event.
12. Track an optional rail layer that is added or omitted, including changes in the available records.
13. Detect changes to the selected crossing version, including a fallback from v2 to v1, while auditing shadowed files.
14. Match compound identities such as edge and lane index without confusing separate lanes on the same directed edge.
15. Match multiple records sharing an identity by cancelling identical records first, then aligning the rest by station and document order.
16. Match buildings by stored footprint so height changes have before and after values even without a building ID.
17. Show added and removed records with their full source values.
18. List the exact nested fields that changed using JSON Pointer paths and before and after values. Ordered arrays such as transit routes keep their sequence.
19. Preserve the difference between an absent field and an explicit null in structured output.
20. Detect reordering among retained records without counting ordinary index shifts from additions or removals.
21. Report top-level metadata changes, including projection and pack statistics, while ignoring rebuild timing.
22. Aggregate the selected changes by collection and type in text and structured reports.
23. Produce versioned JSON that preserves per-map results and totals. Use `--summary` for the same coverage and audit evidence without individual record payloads.
24. Export spatial edits as GeoJSON in longitude and latitude, with old and new geometries available as separate features. Layer spans follow the underlying road between their stored stations.
25. Bound the individual changes and diagnostics displayed in text using `--max-details`, with complete details available in JSON.

Matching uses the identifiers stored in the prepared files. A footprint geometry edit may appear as a building removal and addition because buildings have no stable identifier. Changes to nested geometry and route arrays report the entire array so the ordering survives.

In a reorder entry, corresponding positions in `before` and `after` give
the reference and current indices of the same record.
