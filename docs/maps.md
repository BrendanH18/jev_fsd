# Canadian city maps

Use **Explore cities** in the simulator, then select a neighbourhood. Twelve maps across eleven
Canadian cities cover residential streets, downtown avenues, historic street grids, a harbour
front, a warehouse district, a prairie main street and river crossings. Each is
a neighbourhood-sized extract of real OpenStreetMap roads, lane tags, buildings and traffic controls. The processed
packs are bundled, so these choices work without a map download. The explorer looks for up to
three suggested drives from the car's position. If the current spot has too few reachable
destinations, try another street and reopen the explorer.

| URL parameter | Neighbourhood | Directed segments | Signals | Stops | Buildings |
|---|---|---:|---:|---:|---:|
| `?map=kitsilano` | Kitsilano, Vancouver | 626 | 24 | 181 | 2,062 |
| `?map=mount_pleasant` | Mount Pleasant, Vancouver | 745 | 23 | 171 | 1,427 |
| `?map=victoria` | Old Town, Victoria | 556 | 42 | 34 | 836 |
| `?map=toronto` | The Annex, Toronto | 418 | 19 | 118 | 1,892 |
| `?map=montreal` | Le Plateau, Montréal | 408 | 23 | 60 | 3,000 |
| `?map=calgary` | Beltline, Calgary | 553 | 40 | 56 | 1,183 |
| `?map=ottawa` | Centretown, Ottawa | 675 | 48 | 147 | 3,000 |
| `?map=quebec_city` | Saint-Roch, Québec City | 757 | 25 | 49 | 1,647 |
| `?map=halifax` | Downtown, Halifax | 581 | 25 | 31 | 1,020 |
| `?map=winnipeg` | Exchange District, Winnipeg | 598 | 17 | 5 | 783 |
| `?map=edmonton` | Old Strathcona, Edmonton | 404 | 11 | 4 | 1,614 |
| `?map=saskatoon` | Downtown & Nutana, Saskatoon | 639 | 27 | 9 | 1,552 |

A two-way road segment contributes two directed segments. Routes retain OSM street names,
one-way directions, lane tags and speed limits; missing lane and speed tags use road-class
defaults. Only the largest connected driving network is retained, so a suggested drive cannot
lead to an isolated street. Building counts are processed footprints, capped at 3,000 per pack.
Edmonton and Winnipeg have few mapped stop signs: many of their residential and warehouse
crossings are uncontrolled in OpenStreetMap, as they often are on the street.

Changing city starts a new world and keeps the selected weather, time and graphics setting.
An active drive with distance recorded is saved as **map changed**, without an arrival claim.
Routing, rerouting, status and map attribution use the selected city's bounding box.
**Benchmark this map** in the explorer opens the benchmark on that same map; saved runs and
3D replays preserve the bounding box. Signal-heavy downtowns can start scenarios on controlled
streets when the original uncontrolled-street sampling cannot fill a suite.
The map geometry has no elevation data; buildings use tagged heights or procedural estimates.
Vancouver's specific mountain backdrop and landmarks are shown only in Vancouver.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), made available
under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).
Victoria, Toronto and Montréal were downloaded on 2026-09-29 from the OpenStreetMap main API.
Mount Pleasant, Calgary and Québec City were downloaded on 2026-09-30 from the same API;
Ottawa was downloaded that day through the `overpass-api.de` fallback. Halifax, Winnipeg,
Edmonton and Saskatoon were downloaded on 2026-10-14 from the OpenStreetMap main API. These are actual OSM
extracts processed without changing the existing map-pack schema. Raw XML downloads are a
local cache; the processed packs are the redistributable database extracts included here.

| City | Bounding box W,S,E,N | Pack |
|---|---|---|
| Vancouver · Kitsilano | `-123.1700,49.2600,-123.1500,49.2700` | `data/maps/623b012bc8b5.v6.pack.json` |
| Vancouver · Mount Pleasant | `-123.1120,49.2570,-123.0940,49.2680` | `data/maps/7165f1c807a8.v6.pack.json` |
| Victoria | `-123.3740,48.4190,-123.3570,48.4320` | `data/maps/d7454a9751b7.v6.pack.json` |
| Toronto | `-79.4120,43.6600,-79.3940,43.6710` | `data/maps/4a96d42cb3f2.v6.pack.json` |
| Montréal | `-73.5900,45.5160,-73.5740,45.5280` | `data/maps/bb9df59633e0.v6.pack.json` |
| Calgary | `-114.0870,51.0340,-114.0630,51.0450` | `data/maps/a53c5bcf6438.v6.pack.json` |
| Ottawa | `-75.7080,45.4070,-75.6870,45.4210` | `data/maps/d25b07def0d2.v6.pack.json` |
| Québec City | `-71.2350,46.8050,-71.2180,46.8150` | `data/maps/8e99888cb743.v6.pack.json` |
| Halifax | `-63.5900,44.6400,-63.5700,44.6520` | `data/maps/49db0d437c8c.v6.pack.json` |
| Winnipeg | `-97.1500,49.8920,-97.1310,49.9030` | `data/maps/19bb885c9cae.v6.pack.json` |
| Edmonton | `-113.5120,53.5130,-113.4880,53.5230` | `data/maps/3e794edbefcb.v6.pack.json` |
| Saskatoon | `-106.6720,52.1170,-106.6500,52.1310` | `data/maps/ca5573a8d934.v6.pack.json` |

Processing skips streets roofed by a building (`covered=yes`, `tunnel=building_passage`, such
as Grafton Street through Halifax's Nova Centre) and footprints that start above street level
(`building:min_level` or `min_height` above zero: skywalks and pedways over roads). A roundabout
split across several OSM ways is joined into one ring with a fitted centre, and rings of 9 m
radius or more keep their single circulating lane on the mapped carriageway. The eight earlier
packs were not rebuilt; refreshing one may drop a raised footprint (Kitsilano: one).

Pack version 6 fixes two-way streets with more lanes one way than the other, such as Belleville
Street in Victoria (three lanes one way, one the other). Their lanes already sat on either side of
the mapped centreline, but the asphalt was centred on it, so the outer lane on the wider side ran
past the curb, and curbside lamp and sign posts stood in it. Now each side's asphalt ends beyond
its own lanes. The committed packs were upgraded in place by `scripts/migrate_packs.py`, without
new OSM data: it widened or narrowed the asphalt of 378 directed segments (all but Saskatoon have
some) and moved back the 202 signal and 2 stop lines set back from those streets' curbs. A fresh
build of Kitsilano from its cached OSM with the fixed code gives the same roads, lanes and controls
as its migrated pack, except for one stop line 1 cm away (packs store lengths to the centimetre).

### Inspect the catalog a visitor sees

Run `python3 scripts/build_demo.py --list-maps` to inspect the exact IDs the public demo accepts.
The catalog reports whether each current pack was read, its projected extent and prepared counts.
The counts measure graph edges and feature records. A row with `cached: false` cannot provide
a map in the static build. Use the pack filename above to inspect or restore it before rebuilding.

### Rebuild and verify maps offline

Use a separate `--maps-dir` when working on an extract. `AREA` is a preset name or the bounding
box in west, south, east, north order. Preset names ignore case, spaces and hyphens (`"Mount
Pleasant"`, `mount-pleasant`), as do `JEV_FSD_BBOX` and the app's `?bbox=`. A local extract uses
the supplied area's coordinate frame, so use its corresponding box. `--list` prints every preset
with its box, whether its pack is prepared and which layers are on disk, without building anything.

```sh
uv run scripts/fetch_map.py kitsilano --maps-dir /tmp/jev-maps --osm-file /path/to/kitsilano.osm
uv run scripts/fetch_map.py kitsilano --maps-dir /tmp/jev-maps --offline
uv run scripts/fetch_map.py kitsilano --maps-dir /tmp/jev-maps --crossings --osm-file /path/to/kitsilano.osm
```

`--osm-file` reads the XML in place and leaves the raw download cache alone; a path that is not a
file is refused before anything is built. A download that holds no streets at all is never cached:
the next source is tried at once, so a mirror's empty reply cannot become the box's raw cache. The first command builds
every layer against the new pack. The second command reports on the prepared files. Add `--force`
to rebuild from raw XML saved under its cache name in the maps directory. `--offline` also keeps
layer flags such as `--transit` and `--restrictions` from refreshing the source online. For an
offline repair of a damaged layer, supply the matching XML or restore the layer from a known-good copy.
The last command keeps the existing street pack and rebuilds crossings against it. A missing or
invalid pack is rebuilt together with all its layers. A failed import that leaves a
`.layers-pending` marker can be retried with the same area and source.

Use the migration preview to see which v5 sources would become v6. With `--output-dir`, the script
can stage migrated packs in a separate directory while preserving the source files. Use
`--keep-source` to preserve the v5 files when migrating beside them.

```sh
uv run scripts/migrate_packs.py --maps-dir /path/to/v5 --output-dir /tmp/v6 --check
uv run scripts/migrate_packs.py --maps-dir /path/to/v5 --output-dir /tmp/v6
```

The read-only audit (`uv run scripts/fetch_map.py --audit --all`) also checks that each edge's
stored length matches its points, that every edge lies in the one strongly connected street network
the importer keeps, that each signal approach ends at one of its signal's vertices and that each
roundabout's edges name it as their ring. Its text report opens each map with a
`PASS (N files, M issues)` or `FAIL` line.

The [bundled map checks](../tests/test_map_data_quality.py) validate coordinate frames, graph and
control references, and how committed layers attach to the packs. They read the prepared JSON
directly and never need the raw XML cache.

```sh
scripts/boat-check.sh -- uv run --locked python -m unittest discover -s tests -p test_map_data_quality.py
```

### Bus and streetcar routes

Each bundled map has its bus and trolleybus routes and their stops beside its pack, in
`data/maps/<key>.transit.v1.json` (`jev/osm/transit.py`). They were built on 2026-10-27 from
OpenStreetMap downloaded that day (the main API; Ottawa through the `overpass-api.de` fallback),
matched to the committed packs' streets by OSM node, so the packs themselves are unchanged. A
route's ways are joined end to end into runs along the pack's directed edges; its platform and
stop members on the right-hand side of a run become its stops there. The server and the browser
demo add the file to the map as `transit`. With buses running, the sim keeps a bus zone clear of
parking at each stop. To rebuild a map's routes from today's OSM without touching its pack, run
`uv run scripts/fetch_map.py <preset> --transit`. A custom area gets its routes from the same
download as its pack.

Streetcar routes are in the same file, with mode `tram`. Their ways are the tracks, not the streets
they are laid in, so they are matched to the streets by where they lie: every 2 m along the tracks,
the directed edge going the same way with a lane whose centre is within 1 m of them. A run is a chain
of those edges joined end to end, and says which lane the track is in (`lane`). Tracks in a right of
way of their own, such as the median of Spadina Avenue, lie in no lane and are left out. The Annex's
file was rebuilt on 2026-10-29 from that day's OSM, which gave its bus routes, crosswalks and zones
exactly as before and added the 511 Bathurst both ways along Bathurst Street. No other bundled map has
a streetcar route in a traffic lane.

### Crosswalks

Each bundled map also has its marked crosswalks between junctions beside its pack, in
`data/maps/<key>.crossings.v1.json` — or `data/maps/<key>.crossings.v2.json` where Ontario
pedestrian crossovers (PXOs) are mapped (`jev/osm/crossings.py`). The v1 layers were built on
2026-10-27 from the same OpenStreetMap downloads as the bus routes; Toronto (4 crossings, including
Harbord Street node 67344971) and Ottawa (17 crossings, including Somerset Street West node
5606060531 and Metcalfe Street node 2317854682) carry `crossings.v2.json` files adding `pxo` and
`beacons` flags while leaving the v6 street packs unchanged. The server, demo and Node loaders
prefer `v2` when present and fall back to `v1` elsewhere; see
[Ontario pedestrian crossovers](reference/pedestrian-crossovers.md).

A crossing node on a drivable street tagged as marked and
without a signal (`crossing=uncontrolled`, `marked` or `zebra`, or a `crossing:markings` value other
than `no`) is placed on the pack street whose centreline passes within 3 m of it, as a point along an
edge, with how it is painted (bars along the traffic for zebra and ladder markings, two lines across it
for lines, dots and dashes) and whether it has a refuge island. Ordinary mid-block crossings within
16 m of a junction are left out, since people already cross at every junction's corners, and so are
those within 12 m of a dead end or the edge of the map, unmarked ones (in BC a crosswalk away from a
junction exists only where it is marked), signalled ones, and a second one within 8 m of another on
the same street (explicitly tagged Ontario PXOs are retained even near junctions).
That leaves 102 ordinary crosswalks across the twelve maps (Mount Pleasant, Québec City and Edmonton
have none), plus the three mapped Ontario PXOs. The packs are unchanged; the server and the browser
demo add the file to the map as `crossings` (with PXOs split into `MapData.pxos`), and `--crossings`
or `--transit` rebuilds it.

### School and playground zones

Each bundled map also has its school and playground zones beside its pack, in
`data/maps/<key>.zones.v1.json` (`jev/osm/zones.py`), built on 2026-10-28 from OpenStreetMap
downloaded that day (the main API; Ottawa through the `overpass-api.de` fallback, whose query now
asks for schools and playgrounds too). A school is a way or multipolygon tagged `amenity=school`, or
a point tagged so that gives its `grades` or `isced:level` (points tagged as schools are as often
language, dance or driving schools), and not a post-secondary one; a playground is anything tagged
`leisure=playground`. A zone is every stretch of a pack street, each way the traffic goes, whose
centreline passes within 22 m of a school's outline, or 35 m of a playground's (one usually stands a
little way into its park), or inside it. Stretches on one street closer together than 12 m are one,
and those shorter than 15 m (a corner clipped) are left out. That gives 138 zones across the twelve
maps: 58 schools and 80 playgrounds. The packs are unchanged; the server and the browser demo add
the file to the map as `zones`, and the city's UTC offset as `utc_offset` (the sim needs it to know
when the sun is up). `--transit` rebuilds it with the bus routes; `uv run scripts/fetch_map.py
<preset> --zones` rebuilds only the zones, downloading the raw OSM if it is not cached.

### Railway level crossings

Maps with railway or streetcar tracks crossing their streets on the level have them beside their pack,
in `data/maps/<key>.rail.v1.json` (`jev/osm/rail.py`). A track is a chain of ways tagged `railway` rail,
light_rail, tram or narrow_gauge (not disused) joined end to end where exactly two meet, clipped to
the map's extent; its ends say whether it stops there (`terminus`) or runs on off the map (`edge`), and
its stops are the nodes tagged `railway` tram_stop, halt or station on it or within 12 m of it. A level
crossing is a node of a track tagged `railway=level_crossing` or `tram_level_crossing` that is also a
node of a drivable street, placed on each pack edge whose centreline passes within 3 m of it (both
ways of a two-way street), with the angle between the street and the track and what warns of a train
(OSM's `crossing:light`, `crossing:barrier` and `crossing:bell`). Only tracks with such a crossing are
kept. Edmonton's file was built on 2026-10-29 from that day's OSM: the High Level Bridge Streetcar's
heritage line through Old Strathcona, about 1.1 km from the map's edge to its Whyte Avenue terminus,
stopping at 107 Street, Old Strathcona and Whyte Avenue, and its eight crossings of 104, 105, 106,
106A and 107 Street, 83 Avenue and Gateway Boulevard, all marked by crossbucks alone. Its CPKC yard
tracks cross only service roads, which the pack leaves out. Kitsilano's file is empty; no other
bundled map has a level crossing on its streets (checked against Overpass that day). The packs are
unchanged; the server and the browser demo add the file to the map as `rail`, `--transit` rebuilds it
with the bus routes, and `uv run scripts/fetch_map.py <preset> --rail` rebuilds only it.

Use `uv run scripts/fetch_map.py <preset> --force` to rebuild the map and all layers from
cached OSM, including turn restrictions. Use `--refresh-osm` to download fresh raw OSM before
building. For compatibility, `--force` also refreshes raw OSM when combined with `--bridges`,
`--crossings`, `--contraflow`, `--driveways` or `--parks`. Layer flags can be combined.
For example, `--parks --bridges --refresh-osm` fetches
once and rebuilds those two layers against the existing map pack. If the pack is missing or
invalid, the command replaces it and rebuilds all layers against the replacement.
Retry the import if a layer write fails. The retry rebuilds the pack and all layers together.
Use `--maps-dir PATH` to keep
the pack, layers and raw cache in a separate directory while testing an import. The v5-to-v6
migration script accepts the same directory option, and `--check` previews the migration.
For a custom drive area, use `JEV_FSD_BBOX` or `?bbox=W,S,E,N`.

Bus-only lanes are a separate `<key>.buslanes.v1.json` layer, built with
`uv run scripts/fetch_map.py <preset> --buslanes`. Raw OSM is downloaded if absent;
only the layer is committed. Existing pack endpoints and centreline geometry map
way tags onto lanes, without rebuilding packs. All twelve presets have layers;
five contain mapped reserved lanes. Conditional schedules are retained, including
weekday and multiple time windows; unsupported schedules stay reserved. Busway
opposite lanes that have no corresponding directed pack edge cannot be added by
a layer. Map data © OpenStreetMap contributors.

One-way streets cyclists may ride both ways are a separate `<key>.contraflow.v1.json` layer
(`jev/osm/contraflow.py`), built with `uv run scripts/fetch_map.py <preset> --contraflow` from the
raw OSM download (fetched if absent; only the layer is committed). It maps `oneway:bicycle=no`,
`cycleway=opposite`/`opposite_lane`/`opposite_track`, `bicycle:backward=yes` and side lanes or tracks
running against the traffic (`cycleway:left=lane` with `cycleway:left:oneway=-1` or `no`, and so on)
onto the packs' one-way edges, by both endpoint node IDs or, failing that, by name and centreline.
Each record says whether there is a painted lane or track (`kind`) or just a shared street, and on
which side of the traffic it runs (`side`, almost always the driver's left). All twelve presets have
layers; nine have contraflow streets: Montréal 38 edges, Québec City 25, Ottawa 24, Edmonton 18, Mount
Pleasant 15, Winnipeg 10, Toronto 6, Victoria 5 and Halifax 4. Kitsilano, Calgary and Saskatoon have
none. Separately mapped cycle tracks (`highway=cycleway`) are not in the street packs and are not
added.

Driveways are a separate `<key>.driveways.v1.json` layer (`jev/osm/driveways.py`), built with
`uv run scripts/fetch_map.py <preset> --driveways` from the raw OSM download (fetched if absent; only
the layer is committed). It keeps each `highway=service` + `service=driveway` way whose end lies on a
pack street (on its centreline, or within 2 m outside its asphalt): the point where it meets the
street, the edge and its side of travel (on a two-way street, the edge whose right it is on), and
the driveway's heading. All twelve presets have layers: 554 driveways, most in Ottawa (135),
Calgary (128) and Winnipeg (73); Québec City has 2. The sim has cars back out of them
(sim/driveway-reversers.js).

Parks and water are a separate `<key>.parks.v1.json` layer (`jev/osm/parks.py`), built with
`uv run scripts/fetch_map.py <preset> --parks` from the raw OSM download (fetched if absent; only the
layer is committed). Its `areas` are the parks (`leisure=park`), gardens (`leisure=garden`),
recreation grounds (`leisure=recreation_ground`), lawns (`landuse=grass`) and water (`natural=water`,
`waterway=riverbank`; rivers and canals, `waterway=river|canal`, as lines) beside a pack street, as
ways or multipolygons (their outer ways joined; `closed` is false where the download cut one off),
projected to pack metres and simplified to 1 m, leaving out the small (a park under 800 m², a garden
under 1,500 m², a lawn under 2,500 m², water under 300 m²). Its `spans` are the stretches of pack
streets, each way the traffic goes, whose centreline passes within 25 m of one, or through one: the
`edge`, `from` and `to` along it, the area on each side (`left`, `right`, by the sim's right of
travel) and whether either is `water`. Stretches shorter than 20 m and roundabout rings are left out.
All twelve presets have layers: 149 areas and 889 spans, from 32 spans in Mount Pleasant to 155 in
Halifax; only Saskatoon's bbox has water beside a street (the South Saskatchewan River, 10 spans).
Ottawa's bbox has 18 areas and 75 spans but stops short of the Rideau Canal. Ottawa is too big for the
main API's 50,000-node limit, so its raw download comes from Overpass, whose query asks for parks and
water too. Geese cross the street there (sim/geese.js).

Bridges are a separate `<key>.bridges.v1.json` layer (`jev/osm/bridges.py`), built with
`uv run scripts/fetch_map.py <preset> --bridges` from the raw OSM download (fetched if absent; only
the layer is committed). Its `spans` are the stretches of pack streets, each way the traffic goes,
whose centreline runs within 4 m of a drivable way tagged `bridge=*` (not `no`: bridges, viaducts,
overpasses, movable bridges), going its way (within 25°, so a street passing under one is not on it)
and between its ends: the `edge`, `from` and `to` along it, the bridge's `name` (`bridge:name`, else
`name`) and `kind` (the `bridge` value). Stretches closer than 6 m are one; those under 8 m and
roundabout rings are left out. All twelve presets have layers, most of them empty: Saskatoon has the
Traffic Bridge, the Broadway Bridge and the Chief Mistawasis Bridge over the South Saskatchewan River (6 spans), Victoria the
Johnson Street Bridge and its approaches (10), Kitsilano a stretch of West Broadway mapped as a bridge (6).
The other bboxes have only footbridges, rail bridges or motorways that are not pack streets. Black ice
forms there first (sim/black-ice.js).

### Traffic calming, scramble crossings and turn restrictions

Three additional sidecar layers complete the twelve committed layers beside each street pack
(`transit`, `crossings`, `zones`, `rail`, `calming`, `scrambles`, `buslanes`, `restrictions`,
`contraflow`, `driveways`, `parks`, and `bridges`):

- **Traffic calming** (`<key>.calming.v1.json`, `jev/osm/calming.py`): built with
  `uv run scripts/fetch_map.py <preset> --calming` (which also rebuilds scrambles). Extracts nodes
  tagged `traffic_calming=hump|table|cushion|bump` within 4 m of a pack street centreline and maps
  them onto both directions of two-way streets. All twelve presets have layers; eight contain
  devices (169 in total: Ottawa 65, Kitsilano 30, Mount Pleasant 22, Montréal 21, Toronto 15,
  Victoria 8, Edmonton 5, Calgary 3). See [traffic calming](reference/traffic-calming.md).
- **Scramble crossings** (`<key>.scrambles.v1.json`, `jev/osm/scrambles.py`): rebuilt alongside
  `--calming`. Marks signalled intersections whose crossings or footways indicate an exclusive
  all-walk (Barnes dance) phase, or where a tagged crossing footway crosses diagonally. All twelve
  presets have layers; Victoria's Old Town currently has the one mapped site (Government, Wharf and
  Humboldt streets). See [scramble crossings](reference/scrambles.md).
- **Turn restrictions and red-turn signs** (`<key>.restrictions.v1.json`,
  `jev/osm/restrictions.py`): built with `uv run scripts/fetch_map.py <preset> --restrictions` from
  a fresh OSM download. Stores ordinary via-node `type=restriction` bans (`restrictions`, 500
  entries across all twelve presets, with conditional weekday/time schedules and `skipped` records
  for unsupported syntax) alongside a separate `red_turns` array for `no_right_turn_on_red` /
  `no_left_turn_on_red` and `type=restriction:on_red` relations (currently 7 mapped signs in
  Toronto's layer, kept out of ordinary routing so legal green-light turns remain routable). See
  [OpenStreetMap turn restrictions](reference/turn-restrictions.md) and
  [red-turn signs](reference/red-turn-signs.md).
