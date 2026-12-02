# Check prepared maps for scenario sites

The prepared-map evidence report finds places where mapped features share a directed street edge
and shows how the permitted turn network changes with the local clock. It reads bundled maps by
default and works with a prepared staging directory. The report includes the source artifact names,
selected versions, hashes and validation issues. [Map evidence command](../../../scripts/audit_map_evidence.py)

```sh
python3 scripts/audit_map_evidence.py --all --limit 0
python3 scripts/audit_map_evidence.py --area toronto --area ottawa \
  --near signal transit_stop --within 30 --limit 5
python3 scripts/audit_map_evidence.py --area ottawa \
  --clock mon@15:30 --against-clock sat@01:00
```

The bundled extracts have 15 matching approaches in Toronto and 30 in Ottawa within 30 metres
of a signal and a served transit stop on the same edge. Ottawa also has 12 movements with
different eligibility between the two clocks above.

Use `--edge EDGE_ID` with one `--area` for the complete evidence on a particular approach. The
report includes that edge's centreline, lane count, speed limit, control, feature stations and
outgoing turns. For each turn it gives the angle, geometry eligibility and the IDs of ordinary
turn restrictions that block it at the selected clock. `--near` returns at most one pair per
directed edge. It picks the smallest station gap, then the longest overlap when gaps tie.
`--within` sets the maximum metre gap and defaults to zero. Results are sorted by gap, overlap
and stable IDs. `--limit` caps map-wide detail lists and keeps their totals.

Each feature footprint is a station or span along the edge's centreline. Transit footprints are
stops served by at least one mapped run. Scrambles use the stop lines of their signal approaches.
Turn restrictions and red-turn bans use the approach's destination junction. The sidecar's
selected crossing version determines the reported ordinary crossings and pedestrian crossovers.
`calming` covers devices other than crossing tables, which have their own feature name. Park and
water footprints can share the same span. Directed span length counts overlapping intervals of
the same feature once per direction. Point features contribute zero metres of span length.
Station gap measures longitudinal separation only. A candidate site still needs an authored
scenario and a check of the source rule and actual geometry.
[Phase 6 admission rule](../../../ROADMAP.md#admission-rule-for-new-scenarios)

The report calculates the largest mutually reachable group of directed edges with geometry
constraints alone and with ordinary turn restrictions at the selected local time. It shows all
component sizes, missing entrances and exits, and whether each displayed edge outside the largest
group can reach that group or be reached from it. The default time is Monday at 15:30. An
`--against-clock` report lists movements whose eligibility changed, including their active rule
IDs before and after. The network summarizes local turns using the router's angle, dead-end and
ordinary turn restriction rules. Actual routes also depend on where the trip starts and ends.

Invalid prepared artifacts produce source diagnostics and exit status 1. Evidence is computed for
bundles that pass the existing schema and cross-reference audit. An omitted optional rail layer
is visible in `artifacts`. Use the prepared-map comparison tool for record-level edits between
two versions of a bundle. [Prepared map comparisons](../hundred-more/maps.md)

The focused test audits all 12 bundled maps, including 6,960 directed edges and 7,234 map-feature
footprints. It also checks overnight rule boundaries, one-way reachability and staged cross-layer
errors. [Map evidence checks](../../../tests/test_audit_map_evidence.py)
