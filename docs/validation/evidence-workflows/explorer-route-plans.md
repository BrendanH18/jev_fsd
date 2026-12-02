# Preview an Explorer route before driving

In free drive, open **Explore cities**, expand **Plan a route** for the current neighbourhood, and choose a destination intersection. Explorer pauses the simulation while you inspect the plans. Closing Explorer discards the preview and restores the previous pause state.

The workflow delivers five improvements.

1. **Find a destination by street name.** Search either cross street, or enter words from both. The list uses named streets that meet at a map node with at least three neighbouring nodes. Duplicate street combinations include their position relative to the map origin.
2. **Compare and drive a particular route.** The local app requests up to three plans from the car's current pose with the active routing options. Compare their distances, turn counts, signals and stop signs. **Drive this route** installs the chosen plan. The static demo displays the single plan its browser router returns.
3. **Inspect the route on a street map.** The north-up preview keeps the same scale across choices and marks departure and arrival. On an alternative, a dashed line shows Route 1. The text identifies the distance change, the streets between divergence and rejoining, and the rejoining street when available.
4. **Read the directions before departure.** The ordered sheet gives the starting street, the distance from departure at each turn, the arrival street and the distance between the route endpoint and the chosen intersection.
5. **Copy the selected directions.** The copy includes the neighbourhood, destination, route number, measurements and ordered directions. When clipboard access fails, Explorer selects the same text for manual copying.

## Chromium coverage

The focused check uses Bathurst Street and Harbord Street in Toronto. The local server returned three plans. Chromium selected Route 3, measured at 1,271 m with six turns, five signals and two stop signs. The installed edge sequence and endpoint matched the third API result. For the same destination, the built static demo returned one plan, measured at 1,658 m with seven turns, six signals and three stop signs.

The check exercises street filtering, preview without advancing the drive, route-map pixels, directions, clipboard success and fallback, and installation. The server case also checks a failed request, a retry and an unreachable destination. The regular browser pages job includes the server case. To exercise both in Boat, serve the app on loopback, build the demo with `uv run --locked python scripts/build_demo.py`, serve `.demo-site` on a second loopback port and run the focused check against both.

```sh
uv run --locked --with playwright==1.65.2 python scripts/browser_explorer_route_plans.py \
  --url http://127.0.0.1:8322 --demo-url http://127.0.0.1:8332
```

[Explorer route plan](../../../static/js/ui/explorer-route-plan.js) · [Chromium check](../../../scripts/browser_explorer_route_plans.py)
