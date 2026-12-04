# Server, model setup and map tools (Python)

The server, the map importer and the model setup can be asked questions from a terminal, and their errors say what is wrong. The map tools answer questions about a prepared map without opening the app, `scripts/models.py` does the Connect a model dialog's work in a terminal, and refused requests name the part at fault. The dialog itself checks what is typed, searches model lists and looks after saved models. Map packs, layers, routes and the Jev wording are unchanged: the seeded Rules benchmark (Kitsilano, seed 1, dry, bare and city) is identical to the base on all 24 drives.

1. `uv run server.py --routes` lists every API endpoint and page, what it does and whether it needs the session token, without starting the server. Validated by: `tests/test_k3_python_server.py`.
2. `uv run server.py --config` prints the server settings' effective values and whether each came from the shell, `.env` or the default. Validated by: `tests/test_k3_python_server.py`.
3. `--config` also says what happens to each map named in `JEV_FSD_PRELOAD`: loaded later, loaded already, named twice, over the limit, or not a map, with the closest preset. Validated by: `tests/test_k3_python_server.py`.
4. `--config` also reports whether `.env` is gitignored, tracked by git, a link, or readable by other accounts. Validated by: `tests/test_k3_python_server.py`.
5. `uv run server.py --config --env` prints the server settings you changed as a `.env` file to share, without keys or paths outside the project. Validated by: `tests/test_k3_python_server.py`.
6. `uv run server.py --check` now reports `.env` lines that are ignored because they are malformed or repeated, by line number and never by value. Validated by: `tests/test_k3_python_server.py`.
7. `uv run server.py --check --fix-env-perms` makes `.env` readable by this account only. Validated by: `tests/test_k3_python_server.py`.
8. Saving a model again keeps the key variable written for it in the endpoints file; it was dropped or replaced by the provider's usual one. Validated by: `tests/test_k3_python_models.py`.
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
20. `scripts/models.py key PROVIDER` saves or replaces a provider's key, typed at a hidden prompt. Validated by: `tests/test_k3_python_models.py`.
21. `POST /api/route` and `POST /api/drives` name the coordinate that is missing or not a number. Validated by: `tests/test_k3_python_server.py`.
22. `GET /api/bench/runs?name=` suggests the saved run a mistyped name most likely meant. Validated by: `tests/test_k3_python_server.py`.
23. `POST /api/route` with `explain` lists the edges in `avoid` that the map does not have; they were silently ignored. Validated by: `tests/test_k3_python_server.py`.
24. `scripts/inspect_map.py streets` lists every street on a map with its length, speed limits, signals and stops. Validated by: `tests/test_k3_python_maps.py`.
25. `inspect_map.py blocks STREET` lists one street's edges with the cross street at each end. Validated by: `tests/test_k3_python_maps.py`.
26. `inspect_map.py corner STREET STREET` finds where two streets meet, with the control there and the edges that arrive. Validated by: `tests/test_k3_python_maps.py`.
27. `inspect_map.py zones` lists the school and playground zones with their streets and the length of road each covers. Validated by: `tests/test_k3_python_maps.py`.
28. `inspect_map.py limit-changes` lists the places where the limit changes while the street goes on, biggest change first. Validated by: `tests/test_k3_python_maps.py`.
29. `inspect_map.py lane-drops` lists the places where a street loses a lane. Validated by: `tests/test_k3_python_maps.py`.
30. `inspect_map.py junctions` lists each junction's streets and control. Validated by: `tests/test_k3_python_maps.py`.
31. `inspect_map.py uncontrolled` finds junctions of main streets with no signal, stop or yield, which are usually gaps in OpenStreetMap. Validated by: `tests/test_k3_python_maps.py`.
32. `inspect_map.py roundabouts` lists each roundabout's entries and names any entry without a yield line. Validated by: `tests/test_k3_python_maps.py`.
33. `inspect_map.py bus-lanes` lists the bus lanes with who may use them and the hours they hold. Validated by: `tests/test_k3_python_maps.py`.
34. `inspect_map.py bends` lists the tightest bends within a street, by radius. Validated by: `tests/test_k3_python_maps.py`.
35. `inspect_map.py rail-crossings` lists the level crossings with their streets, lights and gates, the unguarded ones first. Validated by: `tests/test_k3_python_maps.py`.
36. `inspect_map.py crosswalks` lists the marked mid-block crosswalks with their street, limit, markings and island. Validated by: `tests/test_k3_python_maps.py`.
37. `inspect_map.py transit` lists each bus and streetcar route's length on the map, stops and their spacing. Validated by: `tests/test_k3_python_maps.py`.
38. `inspect_map.py banned-turns` lists the turns signs forbid, with the streets and the hours each rule holds. Validated by: `tests/test_k3_python_maps.py`.
39. `inspect_map.py dead-ends` lists the streets a car can only leave by turning round. Validated by: `tests/test_k3_python_maps.py`.
40. `inspect_map.py skipped-restrictions` lists the turn restrictions the importer left out, and why. Validated by: `tests/test_k3_python_maps.py`.
41. `inspect_map.py coverage` gives each mapped feature per kilometre of road, so a thinly mapped area shows. Validated by: `tests/test_k3_python_maps.py`.
42. `inspect_map.py sizes` gives the bytes each part of a map takes, largest first. Validated by: `tests/test_k3_python_maps.py`.
43. `inspect_map.py near POINT` lists the lanes at a point with their edge, station and heading. Validated by: `tests/test_k3_python_maps.py`.
44. `inspect_map.py reach POINT --within S` lists the streets a drive gets to within some seconds. Validated by: `tests/test_k3_python_maps.py`.
45. `inspect_map.py drives POINT` lists the drives the app would suggest from a point and how many destinations it tried. Validated by: `tests/test_k3_python_maps.py`.
46. Every `inspect_map.py` report about places takes `--near POINT --radius M` and lists them nearest first. Validated by: `tests/test_k3_python_maps.py`.
47. `inspect_map.py --geojson` writes a report's places for a map viewer. Validated by: `tests/test_k3_python_maps.py`.
48. `inspect_map.py REPORT --all` runs a report on every bundled map at once. Validated by: `tests/test_k3_python_maps.py`.
49. A point for `inspect_map.py` can be a corner such as "West Broadway & Macdonald Street", an edge ID, longitude and latitude, or map metres. Validated by: `tests/test_k3_python_maps.py`.
50. `scripts/fetch_map.py AREA --dry-run` says what a build would download and write, and exits 1 when `--offline` would make it fail. Validated by: `tests/test_k3_python_maps.py`.
51. `fetch_map.py --list` also shows custom maps and the size of the saved OpenStreetMap downloads. Validated by: `tests/test_k3_python_maps.py`.
52. `scripts/models.py price ID USD` changes a saved model's price, which the budget counts with. Validated by: `tests/test_k3_python_models.py`.
53. `scripts/diagnose_route.py --text` prints the routes it found, or why there is none, in words. Validated by: `tests/test_k3_python_maps.py`.
54. `diagnose_route.py --geojson` writes the routes as lines for a map viewer. Validated by: `tests/test_k3_python_maps.py`.
55. `diagnose_route.py --from` and `--to` take an edge ID or a corner as well as coordinates. Validated by: `tests/test_k3_python_maps.py`.
56. `scripts/models.py list` lists the models that can drive, with their key, endpoint and the cost of 1,000 decisions. Validated by: `tests/test_k3_python_models.py`.
57. `models.py check` finds what would stop or surprise a model driver: a missing key or price, or a timeout too short to answer in. Validated by: `tests/test_k3_python_models.py`.
58. `models.py check` also names saved keys that no model uses. Validated by: `tests/test_k3_python_models.py`.
59. `models.py cost --decisions N` ranks the priced models by the cost of a run and says how far the budget would get. Validated by: `tests/test_k3_python_models.py`.
60. `models.py providers` lists the providers a model can come from, whether each has a key, and where to get one. Validated by: `tests/test_k3_python_models.py`.
61. `models.py catalog PROVIDER WORDS` searches a provider's own model list, with `--sort price` and `--max-price`. Validated by: `tests/test_k3_python_models.py`.
62. `models.py ping` checks that each configured model's server answers and takes its key, at no cost. Validated by: `tests/test_k3_python_models.py`.
63. `models.py add` saves a model from a terminal, asking for a missing key at a hidden prompt and never taking one from the command line. Validated by: `tests/test_k3_python_models.py`.
64. `models.py remove` removes a saved model from a terminal. Validated by: `tests/test_k3_python_models.py`.
65. `scripts/verify_jev.py --budget-check` fails when a saved Jev request is over the token ceiling as well as the instruction and state limits, offline. Validated by: `tests/test_k3_python_models.py`.
66. `verify_jev.py --summary` breaks the saved Jev requests down by question kind and size, with what a live check would cost. Validated by: `tests/test_k3_python_models.py`.
67. In Connect a model, a server URL that cannot work is refused with the reason before anything is sent: a password in it, a query, or a key that would go over http:// to another site. Validated by: `static/tests/ui-tests.js`.
68. A server URL pasted with the path of one request, such as `/chat/completions`, is shortened to the part the dialog needs. Validated by: `static/tests/ui-tests.js`.
69. A key pasted as a shell line, a `.env` line or an `Authorization` header is reduced to the key, on the model tabs and the API keys tab. Validated by: `static/tests/ui-tests.js`.
70. A key that looks like another provider's says so under the field. Validated by: `static/tests/ui-tests.js`.
71. A key with a space or another character keys never contain is refused before it is sent. Validated by: `scripts/test_k3_python_connect.mjs`.
72. The field that stops a save is outlined, focused and marked invalid for screen readers. Validated by: `static/tests/ui-tests.js`.
73. The price line gives the cost of 1,000 typical decisions at the prices in the form. Validated by: `static/tests/ui-tests.js`.
74. The price line says when a hosted model has no price, since only a cost the provider reports then counts toward the budget. Validated by: `static/tests/ui-tests.js`.
75. **Use the list price** undoes a price edited by hand. Validated by: `static/tests/ui-tests.js`.
76. **Test connection** says how long the provider took to answer. Validated by: `static/tests/ui-tests.js`.
77. **Browse models** lists the provider's models, and every word typed in its search box narrows the list. Validated by: `static/tests/ui-tests.js`.
78. The model list can be sorted cheapest first. Validated by: `static/tests/ui-tests.js`.
79. The model list can be limited to free models or to a highest input price. Validated by: `static/tests/ui-tests.js`.
80. The model list shows how much context each model takes, where the provider says. Validated by: `static/tests/ui-tests.js`.
81. The arrow keys move through the model list. Validated by: `static/tests/ui-tests.js`.
82. A model ID the provider does not list gets a button with the listed model it most likely meant. Validated by: `static/tests/ui-tests.js`.
83. The dialog says when a model is already saved, so saving it updates that driver. Validated by: `static/tests/ui-tests.js`.
84. **Edit** on a saved model puts it back in the form, to change its model, name or price under the same driver ID. Validated by: `static/tests/ui-tests.js`.
85. A model can be given its own name for the menus. Validated by: `static/tests/ui-tests.js`.
86. A model can be given its own driver ID, so the same model can be saved twice with different settings. Validated by: `static/tests/ui-tests.js`.
87. **Copy ID** copies a saved model's driver ID for the benchmark and arena commands. Validated by: `static/tests/ui-tests.js`.
88. **Check models** asks each saved model's server whether it answers, at no cost. Validated by: `static/tests/ui-tests.js`.
89. After **Check models**, each model shows its calls, errors, average time and spend since the server started. Validated by: `static/tests/ui-tests.js`.
90. After **Check models**, a model that failed shows its last error. Validated by: `static/tests/ui-tests.js`.
91. The heading over your models says how many are ready and how many need a key. Validated by: `static/tests/ui-tests.js`.
92. **Add key** on a model without one opens the API keys tab at the key it needs. Validated by: `static/tests/ui-tests.js`.
93. Each key on the API keys tab lists the models that use it. Validated by: `static/tests/ui-tests.js`.
94. Removing a saved model takes a second press. Validated by: `static/tests/ui-tests.js`.
95. Removing a key takes a second press and names the models that will stop working. Validated by: `static/tests/ui-tests.js`.
96. A key typed on the API keys tab can be shown before it is saved. Validated by: `static/tests/ui-tests.js`.
97. Enter saves the model from any field but the model ID, where it picks a suggestion. Validated by: `static/tests/ui-tests.js`.
98. The dialog reopens on the tab and provider used last; nothing typed as a key is remembered. Validated by: `static/tests/ui-tests.js`.
99. Providers with a saved key are marked, for sight and for screen readers. Validated by: `static/tests/ui-tests.js`.
100. The dialog's tabs count your models and saved keys. Validated by: `static/tests/ui-tests.js`.

## Check times

- `scripts/test_k3_python_connect.mjs`: 0.1 s

## Shared files touched

- `docs/reference/server-api.md`, `docs/reference/custom-maps.md`, `docs/reference/development.md`, `docs/agents.md`: document the new commands, errors and dialog controls.
- `scripts/diagnose_route.py`: text and GeoJSON output, and corners and edge IDs as endpoints.
- `scripts/verify_jev.py`: the offline `--budget-check` and `--summary` options.
- `static/css/app.css`: styles for the dialog's new controls, and its folded sections' headings no longer in capitals.
- `static/tests/ui-tests.js`: the dialog's browser checks.
