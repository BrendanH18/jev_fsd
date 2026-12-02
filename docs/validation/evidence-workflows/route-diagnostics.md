# Diagnose a route from two map points

The offline route report runs the same router used by `/api/route` against a prepared street pack
and its ordinary turn restrictions. It accepts points chosen for a manual trip. Use projected
metres from the map origin or pass `--space lonlat` for longitude and latitude. The optional start
heading is in degrees counter-clockwise from east. The report includes the projected API request,
artifact hashes and any validation errors. [Route diagnostics command](../../../scripts/diagnose_route.py)

```sh
python3 scripts/diagnose_route.py --map toronto --from=-50,0,45 --to=180,130
python3 scripts/diagnose_route.py --map toronto --from=-50,0,45 --to=180,130 \
  --avoid e293 --matrix --geometry
python3 scripts/diagnose_route.py --map toronto --from=-50,0,45 --to=180,130 \
  --clock mon@15:30 --against-clock sat@01:00
```

`start_snap` lists the heading-aware pick, the closest pick without a heading, and the closest
lane on each nearby directed edge. Each includes the lane station, snap distance and heading
difference when a start heading is supplied. Destination rows show the router's candidates, their
state, path costs and the search's expanded edge counts. Leaving a selected start edge marked for
closure can be valid because the vehicle is already on it. A destination edge marked for closure
is excluded from the search.

Each returned route lists the chosen edges and lanes, turn instructions and drive and turn costs.
The geometry section shows where the route actually begins and ends, the displacement from each
snap, the road-angle change and raw lane-end gap at each join, and the largest sample spacing and
heading change in the resulting polyline. The join gap is the distance between the stored lanes
before rounding or blending. `--geometry` includes the exact returned polyline. Up to three
routes are requested by default. The router can return fewer if it cannot find another sufficiently
distinct path.

`--matrix` runs the same request with neither policy, turn restrictions only, closures only and
both policies. It compares each primary plan with the geometry-only plan. The comparison lists
shared prefix and suffix lengths, ordered divergent edges, length change, and the closed edges or
turn rule IDs that make the reference route ineligible under that policy. The combined case also
compares with each of the two single-policy plans to expose interactions. `--against-clock`
compares the primary route at two local times with the same closures. It uses the selected route
at the first time as its reference. Both comparisons retain the router's failure reason if a
route is unavailable. `--clock` defaults to `mon@15:30`. Use `--ignore-restrictions` to inspect an
ordinary route with turn restrictions disabled.

The first Toronto example returns three plans. Its 939.8 m primary route includes `e293`.
Closing that edge alone leaves the 577.7 m geometry-only plan available. Closing it with turn
restrictions enabled changes the primary route to 964.1 m. For a staged pack, pass `--maps-dir DIR` and
compare artifact hashes before treating the output as evidence for a bundled pack. The command
exits with status 1 for an invalid artifact, unknown closure edge, or a selected request with no
route. The JSON report keeps the diagnostic details in those cases. For map-wide coverage and
potential scenario sites, use the map evidence report. [Prepared map evidence](map-audit.md)

The focused test compares the offline result to the router directly on the Toronto trip. It also
checks a synthetic timed restriction, a closed destination, failed snapping, coordinate
conversion, geometry, and the divergent route segment. [Route diagnostic checks](../../../tests/test_diagnose_route.py)
