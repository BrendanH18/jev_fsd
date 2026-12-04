# Custom maps and configuration

Keep custom extracts neighbourhood-sized: roughly 1–2 km across and under 0.25 square degrees.
Use `?bbox=W,S,E,N`, a preset name, or a server default:

```sh
JEV_FSD_BBOX="-123.1120,49.2570,-123.0940,49.2680" uv run server.py
uv run scripts/fetch_map.py mount_pleasant
```

Custom maps download and cache under `data/maps/`. If fetching fails, the app displays a
synthetic practice grid and labels it. Refresh a bundled preset with
`uv run scripts/fetch_map.py victoria --force`; see [map documentation](../maps.md) for raw-cache handling.

| Environment setting | Default | Purpose |
|---|---|---|
| `TYPESAFE_API_KEY` | None | Enable Jev |
| `JEV_FSD_BUDGET_USD` | `1.00` | Cap live Jev, decision-model and LLM spend per server run; an endpoint without a price or reported cost counts as $0 |
| `JEV_FSD_RPM` | `240` | Cap live model calls per minute; an endpoint's own `rpm` replaces it (`0` = none) |
| `JEV_FSD_DECISION_ENDPOINTS` | `data/decision-endpoints.json` | Decision-model drivers ([agent guide](../agents.md#decision-models-jev-and-others)) |
| `JEV_FSD_LLM_ENDPOINTS` | `data/llm-endpoints.json` | LLM endpoint drivers ([agent guide](../agents.md#llm-endpoints-test-your-own-model)) |
| `JEV_FSD_LLM_BASE_URL`, `_MODEL`, `_API_KEY`, `_NAME` | None | One OpenAI-compatible endpoint without a config file (`llm:default`) |
| `JEV_FSD_LLM_PRICE_INPUT_PER_MTOK`, `_OUTPUT_PER_MTOK`, `_TIMEOUT_S` | None, None, `10` | Prices (USD per million tokens) and total per-decision deadline for that endpoint |
| `JEV_FSD_NPCS` | `40` | Set traffic-car count |
| `JEV_FSD_BBOX` | Kitsilano | Select a default area by bounding box or preset |
| `PORT` | `8322` | Set the server port (`--port` overrides it) |
| `JEV_FSD_QUIET` | off | Turn off the access log |
| `JEV_FSD_SLOW_MS` | `2000` | Log API requests that take at least this many milliseconds (`0` = off) |
| `JEV_FSD_LOG_FORMAT` | `text` | `json` writes each log line as a JSON object |
| `JEV_FSD_PRELOAD` | None | Maps to load in the background after startup, separated by semicolons |
| `TYPESAFE_DEFAULT_MODEL` | `jev-latest` | Set the model |
| `TYPESAFE_BASE_URL` | `https://api.typesafe.ai` | Set the API endpoint |

`uv run server.py --check` reports every settings problem and whether the startup map loads, then
exits; `--port`, `--map` and `--quiet` override `PORT`, `JEV_FSD_BBOX` and `JEV_FSD_QUIET` for one
run. The [server API](server-api.md) page lists what `/api/diagnostics` shows about them.

## Inspecting a prepared map

These read prepared files only: they never download or write.

```sh
uv run scripts/fetch_map.py --list [--json]           # presets, prepared packs (with sizes) and layers on disk
uv run scripts/fetch_map.py victoria --force --dry-run   # what a build would download and write
uv run scripts/fetch_map.py victoria --stats [--json] # street totals and each layer's record counts
uv run scripts/fetch_map.py --all --stats             # the same for every bundled preset
uv run scripts/fetch_map.py victoria --stats --maps-dir staging --against data/maps   # what a rebuild changes
uv run scripts/fetch_map.py toronto --route-check     # route 40 sample trips; exit 1 if any finds no route
uv run scripts/fetch_map.py --all --route-check --trips 100 --json
uv run scripts/fetch_map.py --audit --all             # check every file's shape and cross-references
```

`--stats` gives the area, nodes, edges and lanes; street, directed-edge and lane kilometres; the mean
speed limit weighted by length; the arterial and one-way shares; bike-route edges; signals, stops
(and all-way stops), yields and roundabouts; buildings and their footprint; kilometres by road class;
and the record counts of each layer. `--route-check` pairs lane midpoints across the map in a fixed
order, so a map always gets the same trips, and names the start and destination edges of any trip
that finds no route with the router's reason. `--stats --against DIR` lists each statistic that
differs between the two directories' copies of the map, such as a staged rebuild and the
committed one.

`uv run scripts/compare_maps.py --area victoria --maps-dir staging --against data/maps` shows the
individual records and fields that changed. The report can be limited to one layer, collection or
directed edge, and can export changed geometry for a GIS viewer. [Prepared map comparison examples](../validation/hundred-more/maps.md).

`--list` ends with any custom maps and the size of the saved OpenStreetMap downloads.

### Ask about a map

`scripts/inspect_map.py` answers one question about a prepared map. `--map` takes a preset or a box
(default: the server's map).

```sh
uv run scripts/inspect_map.py streets --map victoria                      # one report
uv run scripts/inspect_map.py uncontrolled --all                          # the same on every bundled map
uv run scripts/inspect_map.py corner "West Broadway" "Macdonald Street"   # where two streets meet
uv run scripts/inspect_map.py reach "West Broadway & Macdonald Street" --within 60
uv run scripts/inspect_map.py crosswalks --near e120 --radius 300         # nearest first
uv run scripts/inspect_map.py bends --geojson > bends.geojson             # for a map viewer
```

| Report | What it lists |
|---|---|
| `streets`, `blocks STREET`, `corner STREET STREET` | Every street; one street's edges and cross streets; where two streets meet |
| `limits`, `limit-changes`, `lane-drops` | Road at each speed limit; where the limit or the lane count changes along a street |
| `junctions`, `uncontrolled`, `roundabouts` | Each junction's streets and control; main-street junctions with none; each roundabout's entries and yield lines |
| `sharp-turns`, `bends`, `short-edges`, `dead-ends` | Turns over the router's limit; the tightest bends; edges under 10 m; streets with no way on |
| `banned-turns`, `skipped-restrictions` | Turns signs forbid, and when; turn restrictions the importer left out, and why |
| `crosswalks`, `transit` | Mid-block crosswalks; routes and their stops |
| `zones`, `bus-lanes`, `rail-crossings` | School and playground zones; bus lanes and their hours; level crossings, with their lights and gates |
| `coverage`, `sizes` | Mapped features per kilometre; the bytes each part of the map takes |
| `near POINT`, `reach POINT`, `drives POINT` | The lanes at a point; the streets within some seconds' drive; the drives the app suggests there |

A POINT is `X,Y` in map metres, `LON,LAT`, an edge ID, or two street names joined by `&`. Every row
has its longitude and latitude. `--json` prints every row and `--limit` sets how many the table shows.

`scripts/diagnose_route.py` takes an edge ID or a corner for `--from` and `--to`, prints the routes in
words with `--text`, and as lines for a map viewer with `--geojson`.

Besides each file's shape, `--audit` checks that the records the importer derives from one another
agree: an edge starts and ends at its nodes, repeats no point and has a speed limit from 0 to
36.2 m/s; each lane starts and ends at its offset from the edge; every node is on an edge; the two
directions of a two-way street share a name and class; each stop, yield and signal control on an
edge matches its stop, yield or signal record; a signal approach's stored heading is within one
degree of its edge's last segment and ends within 40 m of the signal's position; a stop sign
stands within 20 m of its stop line; a roundabout's edges stay between its island and outer kerb
(1 m either way); a crosswalk is drawn within 2 m of its station, a speed hump within 15 m of each of
its stations, and a driveway or transit stop within 30 m. Every bundled map passes. The text report shows at most 20 issues per
file (`--json` lists all of them, with a `summary` of maps, failures, files and issues) and ends
with a totals line when it covers more than one map.
