# Inventory audit (working file, removed before the pull request)

Flagged entries that do not count, then bugs. "Double" means the entry is the same delivered thing as another.

## Group A
- 01: doubles 1, 8, 12, 13, 17, 18, 29, 33, 42, 68, 98; unreachable 67 (the caller passes `CHALLENGES`, which holds no compound drives, `ui/lab.js:1086`). Wording: 53 (city and province breakdowns never shown), 57 ("same city" cannot appear, `ui/lab.js:800` passes null).
- 02: doubles 28 (of 24), 29 (of 69), 31 (of 32).
- 03: doubles 4, 5, 29, 37, 76; unreachable 81 (`demoCacheState`), 83 (no caller passes a signal). Wording: 24 warns only on too many failures.
- Real changes already in the tree with no entry of their own, usable as replacements after checking each is new in this batch and tested: 01 (inside 75) undo after Reset progress, unreadable-storage notice, progress sync between tabs, the meter's spoken value; 01 explanation and link when a comparison is unavailable, "undated" history entries; 02 "Did not arrive within the N s limit" in the outcome cell; 03 Recording link in city cells, "No custom run has been published", Retry keeps keyboard focus after failing again.
  Reword the entry they were part of so nothing is counted twice.
- Bugs:
  - `scripts/arena_node.mjs:1114` with `--resume --check 1`, drives that failed before the checkpoint are ignored, so a run with failures can exit 0.
  - `scripts/driver_conformance.mjs:556` skips comment lines before the secret scan, so a key in a commented-out line is not reported.
  - `static/js/ui/published-replay.js:859` the paired speed difference always says km/h.
  - `static/js/demo/api.js:413` a results file that fails the page's stricter check stays cached, so Retry reuses it.
  - `static/js/demo/api.js:183` the 60 s limit covers the whole download, so a large pack on a slow connection fails; it should limit stalls instead.
  - `static/js/ui/drive-report.js:1180` after importing into an empty history, the filter and export toolbar is missing until History is reopened.

## Group B
- 07: 29 and 45 (regression checks only), 94 and 97 (unreachable), 100 (documents 1 to 92).
- 08: unreachable 20, 22, 28, 34, 35, 44, 45; doubles 5 (of 4), 15 (of 6), 26 (of 72), 51 (of 80), 65 (of 77), 70 (of 71), 83 (of 85), 84 (of 86), 99, 100; 66 (regression check only).
- 09: 86 is false as built: the clean streak is measured from when the Incidents tab notices the count. Fix it.
- 10: 85 (comments only), 88 (of 38 to 65), 91 (of 65), 96 (of 72 and 79), 100 (of 37 and 71).
- Bugs:
  - Documented console imports say `/static/js/...`, but the server serves `static/` at the root, so they 404: `docs/feature-interface.md:682`, the header comments of nine new `sim`, `brain` and `map` modules, and older text such as `docs/reference/sim-diagnostics.md:167`. Fix them all (the demo is served under `/OpenStreetDrive/`).
  - `ui/hud-extras.js` `renderPilot`: the incident rate after a trip Reset divides all incidents by the reset distance, and the clean streak vanishes until the new distance catches up.
  - `ui/hud-extras.js` `pagehide` listener writes the old odometer back after "Reset all settings" or an import.
  - `ui/prefs-backup.js:7` export and reset miss `jev-fsd-quality` (`main.js:152`).
  - `ui/loading.js:35` the offline hint is wrong for a local server.
  - `ui/hud-extras.js` changing units repeats the "Route set" announcement.
  - `render/camera-lens.js:43` the overhead view's 20 m near plane may clip towers above about 110 m; check the camera height against the tallest building and fix.
