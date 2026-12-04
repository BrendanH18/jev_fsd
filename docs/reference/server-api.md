# Server API

`server.py` serves the app and a JSON API on localhost only. Every API path is listed below;
`GET /api` returns the same list with each endpoint's methods and a one-line description.
`tests/test_k2_python_docs.py` fails when a route in `server.ROUTES` is missing from this page.

## Command line

```sh
uv run server.py --open                # open the app in the default browser once it is running
uv run server.py --free-port           # take the next free port when the usual one is busy
uv run server.py --check               # report problems with the settings, .env and the startup map
uv run server.py --check --all-maps    # also audit every bundled map's files
uv run server.py --check --fix-env-perms   # also make .env readable by this account only
uv run server.py --config              # each setting, where it comes from, and what happens to each preload entry
uv run server.py --config --env        # the settings you changed as a .env file to share; keys are left out
uv run server.py --routes              # every endpoint and page, and which need the session token
```

`--check`, `--config` and `--routes` never listen on a port, and take `--json`. When the port is
busy, the message names the Jev FSD server already running there. The server logs when model calls
have spent half, 80% and all of `JEV_FSD_BUDGET_USD`.

## Requests and replies

- **Who may call.** Requests must be addressed to a loopback name on the server's port (the
  DNS-rebinding guard). Every API read is checked against Fetch Metadata and `Origin`. Every
  `POST` needs the session token in `X-Jev-Token` (the pages this server serves carry it) and a
  JSON body (`Content-Type: application/json`). See `jev/security.py` and
  [privacy and limitations](privacy-and-limitations.md).
- **Errors.** Every error is a JSON object with `error` (a sentence for a person). A malformed
  request is 400, and says which coordinate, which side of the box or which line of the JSON is at
  fault. A named run, recording or snapshot that does not exist, or a missing results
  file, is 404; a near miss on a run's name suggests the run. A mistyped API path is 404 with a `hint` naming the closest endpoint
  (`"Did you mean /api/route?"`). A refused request is 403 with a `reason` (`host`,
  `sec-fetch-site`, `origin`, `token`, `content-type`). Model calls pass through provider statuses
  401, 402, 403, 422, 429 and 504; anything else from a provider is 502.
- **Compression.** A JSON reply of 1 KiB or more is sent gzip-compressed to a browser (a request
  with `Sec-Fetch-Dest`) when `Accept-Encoding` allows gzip (`gzip;q=0` refuses it; a malformed
  header means no compression), with `Vary: Accept-Encoding, Sec-Fetch-Dest`. Scripts get plain
  JSON whatever they accept. Node's built-in `fetch` (undici), which the benchmark and arena
  runners use, asks for gzip and sends `Sec-Fetch-Mode` but no `Sec-Fetch-Dest`, and it fails an
  internal assertion (`assert(!this.paused)`) on a compressed map pack from a server that closes
  each connection after its reply, as this one does.
- **Caching.** API replies are `Cache-Control: no-store`, except `/api/map`, `/api/maps` and
  `/api/results`, which change only when their files do: they carry a strong `ETag` and
  `private, no-cache`, and `If-None-Match` with the current tag gets 304 with no body. The map pack
  is encoded once per loaded map and its bytes (and their gzip form) are reused.
- **Timing.** Every API reply has `Server-Timing: app;dur=<ms>`, the time the server spent on it,
  which the browser's network panel shows.
- **Headers on every reply.** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`,
  `X-Frame-Options: DENY`, a `Content-Security-Policy`, and a `Permissions-Policy` that switches
  off the camera, microphone, geolocation, payment, USB and serial features no page uses.

## Status and diagnostics

| Endpoint | What it returns |
|---|---|
| `GET /api` | `{version, endpoints: [{path, methods, about}]}` |
| `GET /api/health` | `{ok, version}`; never loads a map |
| `GET /api/diagnostics` | Health and runtime state without loading a map or showing a secret (below) |
| `GET /api/status?bbox=` | Version, Jev, LLM and decision-model state, spend, traffic count and the loaded map (`name`, `synthetic`, `error`, `stats`, `layers`, `load_s`) |

`/api/diagnostics` holds:

- `uptime_s`, `runtime` (Python version and implementation, operating system and machine, process
  id, start time);
- `prepared_maps`: each bundled preset whose pack is on disk, with its layers, found from file names
  alone (nothing is read or loaded);
- `cached_maps`, `map_count` and `maps`: for each loaded map its label, edge count, layers, load
  time in seconds, seconds since it was last used, and its route cache (`hits`, `misses`, `size`);
- `map_fallbacks`: maps served by the synthetic grid, with the download error and the seconds until
  the next retry;
- `requests`: requests answered (`total`), counts by HTTP status, how many were slow, and for each
  route its count, errors, mean and slowest milliseconds (unknown API paths are grouped as
  `other api`, static files as `static`; no query or body is kept);
- `server_health`: the median, 95th and 99th percentile time of recent requests, the share answered
  with an error, the five slowest routes, and each model endpoint's `state` (`ready`, `no key`,
  `cooling down`, `busy` or `failing`) with its error share, commonest error status and recent latency;
- `settings`: each setting's effective value and its source (`env`, `file` or `default`); a key is
  only `set` or `unset`; `settings_problems`: settings that were ignored, with the value used;
- `env_file`: whether `.env` exists and is private to this account (`private: false` means other
  accounts on the machine can read the keys in it; `chmod 600 .env`);
- `endpoints`: Jev's state and each LLM and decision endpoint, with its calls, errors, errors by
  HTTP status, tokens, spend, last error, the latency of its answered calls (`last`, `mean`, `max`
  in milliseconds), how long ago it was last called and last failed, the requests it has in flight
  and the seconds left of a provider's `Retry-After` cooldown;
- `spend`: the shared budget, spend, live calls, tokens, the per-minute cap and the calls counted
  against it in the last minute (`calls_last_minute`), and what is left of the budget.

## Maps and routing

| Endpoint | Request | Reply |
|---|---|---|
| `GET /api/maps` | | `{maps, default}`: each bundled neighbourhood with its box, whether it is prepared, stats, extent, road preview, the layers on disk (`layers`), its pack size (`pack_bytes`) and its area (`area_km2`) |
| `GET /api/map?bbox=` | a preset, `W,S,E,N`, or nothing for the default | The pack with every layer and `routing_bbox` |
| `GET /api/routing/stats?bbox=` | as `/api/map` | The street graph's counts: edges, lanes, nodes, one-way and roundabout edges, dead ends, controlled edges by kind, road and lane kilometres, index cells, restricted movements |
| `POST /api/route` | `from {x, y, heading?}`, `to {x, y}`, `k` (1 to 3), `hour`, `weekday`, `restrictions`, `avoid`, `explain`, `bbox` or `synthetic` | `{routes, compute_ms}` (below) |
| `POST /api/snap` | `at {x, y, heading?}`, `max_m` (1 to 500, default 60), `bbox` or `synthetic` | `{snap, nearby}`: the nearest lane (edge, lane, station `s`, `distance_m`, heading, street, road class, lanes, one-way, limit, length, control, roundabout) and every lane within 2.5 m of the closest; `{snap: null, nearby: [], reason}` when none is in range |
| `POST /api/drives` | `from {x, y, heading}`, `bbox` or `synthetic` | Up to three suggested drives; an empty reply has a `reason`, and when the car is on a street, its `start` lane and `destinations_tried` |

A preset name is accepted however it is written (`Mount Pleasant`, `mount-pleasant`); a near miss
is refused with a suggestion (`bbox must be a map preset or W,S,E,N in degrees (did you mean
kitsilano?)`).

### Route replies

A found route's reply is exactly `{routes, compute_ms}`, whatever else the request asked; each
route has `edges`, `lanes`, `start_s`, `goal_s`, `polyline`, `length_m`, `turns`, `summary` and
`id` (`jev/shapes.py` names every field and `tests/test_k2_python_shapes.py` checks them). An empty
reply adds `reason` (the start or destination off the network, a destination only on closed
streets, closures or turn restrictions cutting it off, or no drivable path), `start` (where the
start snapped, or null) and `destinations` (each lane the destination could be on). A `k` outside
1 to 3 is clamped and the reply says so in `note`.

`explain: true` adds `explain`, computed after the search so it never changes a route:

- `start`: the start lane as `/api/snap` describes it;
- `destinations`: each lane the destination could be on, with the cost in seconds of the best path
  there (`null` when none, `closed: true` for a closed street), how many edges that search
  settled (`expanded`), and `chosen` for the one the routes end on;
- `routes`: for each route its `cost_s` (seconds at the speed limits plus turn penalties: 2 s a
  right, 4 s a left, 20 s a U-turn or a turn sharper than 130 degrees, marked `sharp`), `drive_s`,
  `turn_penalty_s` and `legs`, one per edge. Alternatives are costed without the detour surcharge
  that made the search find them;
- `avoid_unknown`: the edges in `avoid` that the map does not have, when there are any.

The router keeps its last 64 finished searches per map and answers a repeated request from them;
the cache's hits and misses are in `/api/diagnostics`. A cached answer is a copy of the same
result, so routes are identical either way.

## Decisions

| Endpoint | Purpose |
|---|---|
| `POST /api/decide` | Jev's answer to a decision request (`state`, `questions`, `tick`, `epoch`) |
| `POST /api/llm/decide` | An LLM endpoint's answer (`endpoint`, `messages`, `expect`) |
| `POST /api/decision/decide` | A configured decision model's answer |
| `POST /api/llm/check`, `POST /api/decision/check` | Probe every endpoint with one free `GET` (`force` skips the brief cache) |
| `POST /api/llm/models`, `POST /api/decision/models` | A provider's model list for the Connect a model dialog |
| `POST /api/llm/save`, `POST /api/decision/save` | Save a model: its key to `.env`, its endpoint to the endpoints file |
| `POST /api/llm/remove`, `POST /api/decision/remove` | Remove a saved model |
| `POST /api/keys/save`, `POST /api/keys/remove` | Save or remove one provider's API key in `.env`; it serves that provider's decision models and LLMs |

A refused decision request names what is wrong: an unknown question with the four there are, the
question and option id, how many options were given, and for a size limit the size that was sent
(`question motion instructions are too long (6012 characters; Jev accepts 6000)`).

## Saved artifacts

| Endpoint | Purpose |
|---|---|
| `POST /api/snapshot/save` | Save a decision snapshot under `data/snapshots/`; the reply's `notes` list expectations that can never fail, options it expects but does not ask, and instructions over the 4,000-character budget |
| `GET /api/snapshots` | Saved snapshots, newest first: `name`, `saved_at`, the questions asked and the expectations (`?name=` returns one in full, `?limit=` up to 100) |
| `POST /api/bench/save`, `GET /api/bench/runs` | Benchmark runs under `data/runs/` (`?name=`, `?limit=`, `?before=`, `?suite_version=`, `?driver=`); each listed run has its file size in `bytes` |
| `POST /api/recordings/save`, `GET /api/recordings` | Model recordings under `data/recordings/`, with the same filters and `bytes` (compressed for a `.json.gz`) |
| `GET /api/results` | The committed results (`data/results.json`) for the leaderboard |

## Logging and settings

The server logs to standard error: settings problems at startup, each map it loads (`map:
Kitsilano, Vancouver ready in 0.42 s (626 edges, 12 layers)`), each map it unloads when more than
24 are cached, and an access line per request (path and status only; `JEV_FSD_QUIET=1` turns
these off). A request slower than `JEV_FSD_SLOW_MS` (default 2000; 0 turns it off) is logged as
`slow: POST /api/route 200 took 2412 ms` even when the access log is off.
`JEV_FSD_LOG_FORMAT=json` writes each line as a JSON object with `time` and `message`.

`uv run server.py --port 9000 --map victoria --quiet` overrides `PORT`, `JEV_FSD_BBOX` and
`JEV_FSD_QUIET` for one run. `uv run server.py --check` loads the settings, both endpoint files
and the startup map, prints every problem (including a `.env` that other accounts can read and a
map that fell back to the synthetic grid, and any prepared file of the startup map that the
offline audit finds invalid) and exits 0 when there is none, without listening;
`--check --json` prints the same as one JSON object (`ok`, `version`, `map`, `problems`).
`JEV_FSD_PRELOAD="victoria; toronto"` loads those maps one after another in a background thread
once the server is listening, so switching to one is instant; a name that is not a preset or box
is reported and skipped, and at most 11 maps are preloaded. The
startup banner names the map, its load time and its layers; stopping the server with Ctrl-C prints
the requests it answered, its live calls and what they cost.
