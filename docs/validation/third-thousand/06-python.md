# Server, model setup and map tools (Python)

The server, the map importer and the model setup can be asked questions from a terminal, and their errors say what is wrong. The map tools answer questions about a prepared map without opening the app, `scripts/models.py` does the Connect a model dialog's work in a terminal, and refused requests name the part at fault. Map packs, layers, routes and the Jev wording are unchanged.

1. `uv run server.py --routes` lists every API endpoint and page, what it does and whether it needs the session token, without starting the server. Validated by: `tests/test_k3_python_server.py`.
2. `uv run server.py --config` prints every setting's effective value and whether it came from the shell, `.env` or the default. Validated by: `tests/test_k3_python_server.py`.
3. `--config` also says what happens to each map named in `JEV_FSD_PRELOAD`: loaded later, loaded already, named twice, over the limit, or not a map, with the closest preset. Validated by: `tests/test_k3_python_server.py`.
4. `--config` also reports whether `.env` is gitignored, tracked by git, a link, or readable by other accounts. Validated by: `tests/test_k3_python_server.py`.
5. `uv run server.py --config --env` prints the settings you changed as a `.env` file to share, with keys left out. Validated by: `tests/test_k3_python_server.py`.
6. `uv run server.py --check` now reports `.env` lines that are ignored because they are malformed or repeated, by line number and never by value. Validated by: `tests/test_k3_python_server.py`.
7. `uv run server.py --check --fix-env-perms` makes `.env` readable by this account only. Validated by: `tests/test_k3_python_server.py`.
8. `uv run server.py --check --all-maps` audits the files of every bundled map, not only the startup map's. Validated by: `tests/test_k3_python_server.py`.
9. `uv run server.py --open` opens the app in the default browser once the server is running. Validated by: `tests/test_k3_python_server.py`.
10. `uv run server.py --free-port` takes the next free port when the usual one is busy. Validated by: `tests/test_k3_python_server.py`.
11. When the port is busy, the message says if a Jev FSD server is already running there, with its version and address. Validated by: `tests/test_k3_python_server.py`.
12. The startup banner says the spend guard is off when `JEV_FSD_BUDGET_USD=0`; it used to read as a $0.00 budget. Validated by: `tests/test_k3_python_server.py`.
13. The server log says when model calls have spent half, 80% and all of the budget, so a run does not stop without warning. Validated by: `tests/test_k3_python_server.py`.
14. `GET /api/diagnostics` gives the median, 95th and 99th percentile time of recent requests. Validated by: `tests/test_k3_python_server.py`.
15. `GET /api/diagnostics` gives the share of requests answered with an error and the five slowest routes. Validated by: `tests/test_k3_python_server.py`.
16. `GET /api/diagnostics` gives each model endpoint a state (ready, no key, cooling down, busy or failing), with its error share and recent latency. Validated by: `tests/test_k3_python_server.py`.
17. A request body that is not JSON is refused with the line and column, the bad byte, or the rule it broke. Validated by: `tests/test_k3_python_server.py`.
18. A request body that is too large is refused with the size that endpoint accepts. Validated by: `tests/test_k3_python_server.py`.
19. An API request with a bad map box says what is wrong with it, such as west being east of east. Validated by: `tests/test_k3_python_server.py`.
20. `server.py --map` says what is wrong with a refused area, or the preset it most likely meant. Validated by: `tests/test_k3_python_server.py`.
21. `POST /api/route` and `POST /api/drives` name the coordinate that is missing or not a number. Validated by: `tests/test_k3_python_server.py`.
22. `GET /api/bench/runs?name=` suggests the saved run a mistyped name most likely meant. Validated by: `tests/test_k3_python_server.py`.
23. `POST /api/route` with `explain` lists the edges in `avoid` that the map does not have; they were silently ignored. Validated by: `tests/test_k3_python_server.py`.
24. `scripts/inspect_map.py streets` lists every street on a map with its length, speed limits, signals and stops. Validated by: `tests/test_k3_python_maps.py`.
25. `inspect_map.py blocks STREET` lists one street's edges with the cross street at each end. Validated by: `tests/test_k3_python_maps.py`.
26. `inspect_map.py corner STREET STREET` finds where two streets meet, with the control there and the edges that arrive. Validated by: `tests/test_k3_python_maps.py`.
27. `inspect_map.py limits` shows how much road has each speed limit. Validated by: `tests/test_k3_python_maps.py`.
28. `inspect_map.py limit-changes` lists the places where the limit changes while the street goes on, biggest change first. Validated by: `tests/test_k3_python_maps.py`.
29. `inspect_map.py lane-drops` lists the places where a street loses a lane. Validated by: `tests/test_k3_python_maps.py`.
30. `inspect_map.py junctions` lists each junction's streets and control. Validated by: `tests/test_k3_python_maps.py`.
31. `inspect_map.py uncontrolled` finds junctions of main streets with no signal, stop or yield, which are usually gaps in OpenStreetMap. Validated by: `tests/test_k3_python_maps.py`.
32. `inspect_map.py roundabouts` lists each roundabout's entries and names any entry without a yield line. Validated by: `tests/test_k3_python_maps.py`.
33. `inspect_map.py sharp-turns` lists the turns over the router's 130 degree limit, which explains detours at an odd corner. Validated by: `tests/test_k3_python_maps.py`.
34. `inspect_map.py bends` lists the tightest bends within a street, by radius. Validated by: `tests/test_k3_python_maps.py`.
35. `inspect_map.py short-edges` lists edges under 10 m, where a stop line or lane join has little room. Validated by: `tests/test_k3_python_maps.py`.
36. `inspect_map.py crosswalks` lists the marked mid-block crosswalks with their street, limit, markings and island. Validated by: `tests/test_k3_python_maps.py`.
37. `inspect_map.py transit` lists each bus and streetcar route's length on the map, stops and their spacing. Validated by: `tests/test_k3_python_maps.py`.
38. `inspect_map.py skipped-restrictions` lists the turn restrictions the importer left out, and why. Validated by: `tests/test_k3_python_maps.py`.
39. `inspect_map.py coverage` gives each mapped feature per kilometre of road, so a thinly mapped area shows. Validated by: `tests/test_k3_python_maps.py`.
40. `inspect_map.py sizes` gives the bytes each part of a map takes, largest first. Validated by: `tests/test_k3_python_maps.py`.
41. `inspect_map.py near POINT` lists the lanes at a point with their edge, station and heading. Validated by: `tests/test_k3_python_maps.py`.
42. `inspect_map.py reach POINT --within S` lists the streets a drive gets to within some seconds. Validated by: `tests/test_k3_python_maps.py`.
43. `inspect_map.py drives POINT` lists the drives the app would suggest from a point and how many destinations it tried. Validated by: `tests/test_k3_python_maps.py`.
44. Every `inspect_map.py` report about places takes `--near POINT --radius M` and lists them nearest first. Validated by: `tests/test_k3_python_maps.py`.
45. `inspect_map.py --geojson` writes a report's places for a map viewer. Validated by: `tests/test_k3_python_maps.py`.
46. `inspect_map.py REPORT --all` runs a report on every bundled map at once. Validated by: `tests/test_k3_python_maps.py`.
47. A point for `inspect_map.py` can be a corner such as "West Broadway & Macdonald Street", an edge ID, longitude and latitude, or map metres. Validated by: `tests/test_k3_python_maps.py`.
48. `scripts/fetch_map.py AREA --dry-run` says what a build would download and write, and exits 1 when `--offline` would make it fail. Validated by: `tests/test_k3_python_maps.py`.
49. `fetch_map.py --list` also shows custom maps and the size of the saved OpenStreetMap downloads. Validated by: `tests/test_k3_python_maps.py`.
50. `fetch_map.py` says what is wrong with a refused box. Validated by: `tests/test_k3_python_maps.py`.
51. `scripts/diagnose_route.py --text` prints the routes it found, or why there is none, in words. Validated by: `tests/test_k3_python_maps.py`.
52. `diagnose_route.py --geojson` writes the routes as lines for a map viewer. Validated by: `tests/test_k3_python_maps.py`.
53. `diagnose_route.py --from` and `--to` take an edge ID or a corner as well as coordinates. Validated by: `tests/test_k3_python_maps.py`.
54. `scripts/models.py list` lists the models that can drive, with their key, endpoint and the cost of 1,000 decisions. Validated by: `tests/test_k3_python_models.py`.
55. `models.py check` finds what would stop or surprise a model driver: a missing key or price, or a timeout too short to answer in. Validated by: `tests/test_k3_python_models.py`.
56. `models.py check` also names saved keys that no model uses. Validated by: `tests/test_k3_python_models.py`.
57. `models.py cost --decisions N` ranks the priced models by the cost of a run and says how far the budget would get. Validated by: `tests/test_k3_python_models.py`.
58. `models.py providers` lists the providers a model can come from, whether each has a key, and where to get one. Validated by: `tests/test_k3_python_models.py`.
59. `models.py catalog PROVIDER WORDS` searches a provider's own model list, with `--sort price` and `--max-price`. Validated by: `tests/test_k3_python_models.py`.
60. `models.py ping` checks that each configured model's server answers and takes its key, at no cost. Validated by: `tests/test_k3_python_models.py`.
61. `models.py add` saves a model from a terminal, asking for a missing key at a hidden prompt and never taking one from the command line. Validated by: `tests/test_k3_python_models.py`.
62. `models.py remove` removes a saved model from a terminal. Validated by: `tests/test_k3_python_models.py`.
63. `scripts/verify_jev.py --budget-check` finds saved Jev requests over the instruction, token or state limits, offline. Validated by: `tests/test_k3_python_models.py`.
64. `verify_jev.py --summary` gives the number, kinds and sizes of the saved Jev requests, and what a live check would cost. Validated by: `tests/test_k3_python_models.py`.

## Check times

None yet.

## Shared files touched

- `docs/reference/server-api.md`, `docs/reference/custom-maps.md`, `docs/reference/development.md`, `docs/agents.md`: document the new commands and errors.
- `scripts/diagnose_route.py`: text and GeoJSON output, and corners and edge IDs as endpoints.
