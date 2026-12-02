# Review a trip from saved route diagnostics

Save one diagnostic report per leg, in trip order. Use the same map and exact artifacts for
every leg. Set each next `--from` to the previous leg's requested `--to`. Supply `--geometry`
to retain the polyline for heading measurements and exact geometry comparison.
[Route diagnostics](route-diagnostics.md)

```sh
python3 scripts/diagnose_route.py --map toronto --from=-50,0,45 --to=180,130 --geometry > first.json
python3 scripts/diagnose_route.py --map toronto --from=180,130 --to=250,200 --geometry > second.json
python3 scripts/review_route_trip.py first.json second.json
python3 scripts/review_route_trip.py first.json second.json \
  --against first.json --against second.json --against-pick 1=alt_1
```

The report identifies each source by the SHA-256 digest of the saved file and requires its
map ID, bounds, pack fingerprint, and restrictions fingerprint to agree with the other
legs. The `current` route is selected by default. Use
`--pick LEG=ROUTE_ID` to choose an alternative on a numbered leg. The alternatives table
shows each saved route's length, estimated driving cost, and additional cost above the
quickest saved option for that leg. Trip totals add distance, drive time and turn penalties
and count the saved turn instructions by direction. The route cost estimates cover travel
on the saved route legs. Transfer delay and dwell time are outside those estimates.

The requested waypoint gap uses the original projected request coordinates and defaults to
a 0.01 m tolerance. Change it with `--waypoint-tolerance-m`. Each transfer also shows the
distance between the routed endpoints, the approach and departure directed lanes, and the
signed heading change derived from the retained polylines. Heading is `null` when either
polyline is missing or has no distinct samples. The transfer measures proximity and heading
at a stop between independently routed legs. To require a maximum routed gap, pass
`--max-transfer-m METRES`.

Supply one `--against` per comparison leg and use `--against-pick` to select its alternatives.
The comparison requires the same number of legs, identical map artifacts, and matching
requested endpoints within the waypoint tolerance. Headings, clocks, closure lists, and
turn restriction settings may differ and changes appear on each leg. Differences list shared
edge prefixes and suffixes, the ordered divergent edges, and changes in cost and distance.
The geometry comparison shows `null` for a leg when either route omitted its polyline.

The Toronto example joins two drives at `(180, 130)`. The selected alternatives total
1,157.0 m and 137.165 s in saved estimated cost. Replacing the first leg with `alt_1`
increases those totals to 1,181.3 m and 148.276 s. Both plans have a zero-metre routed
gap at the intermediate waypoint.

Exit status 1 marks an unavailable route, incompatible artifacts or trips, or a transfer
above a requested limit. These cases retain their evidence in the JSON report. Invalid
input files or unavailable selected route IDs report their file and error on standard
error. Argument and selection syntax errors exit with status 2.
[Trip review command](../../../scripts/review_route_trip.py) · [Trip review checks](../../../tests/test_review_route_trip.py)
