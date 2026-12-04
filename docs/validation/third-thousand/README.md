# Third-thousand-improvement batch

This batch adds 1000 improvements in 10 areas of 100 each. It follows the open ends of
[Phases 8 to 10](../../../ROADMAP.md#phase-8-you-against-the-models): what a person learns from a drive,
how far a result can be trusted and how an outside driver gets in. Each area file numbers its own entries
from 1 to 100, and the batch-wide number of an entry is its area's offset plus its number: entry 7 in the
outside-driver area is number 407. Every entry names the check that covers it.

| Numbers | Area | Inventory |
|---|---|---|
| 1–100 | Practice, debriefs, road-test review and your drive beside the models' | [01-you-vs-models.md](01-you-vs-models.md) |
| 101–200 | Arena, its command line, saved evaluations and the replay player | [02-arena-replay.md](02-arena-replay.md) |
| 201–300 | Leaderboard and the public demo | [03-leaderboard-demo.md](03-leaderboard-demo.md) |
| 301–400 | Benchmark analysis and the benchmark page | [04-bench-analysis.md](04-bench-analysis.md) |
| 401–500 | Outside drivers: kit, conformance, scaffold and submissions | [05-outside-drivers.md](05-outside-drivers.md) |
| 501–600 | Server, model setup and map tools | [06-python.md](06-python.md) |
| 601–700 | Simulation and driving brain: drive records and reviews, map and route reports | [07-sim-brain.md](07-sim-brain.md) |
| 701–800 | 3D scene: cameras, scenery, reports and render tools | [08-render.md](08-render.md) |
| 801–900 | Driving HUD, input, guidance and photo mode | [09-hud-input-a11y.md](09-hud-input-a11y.md) |
| 901–1000 | Developer tooling, CI and docs | [10-tooling-docs.md](10-tooling-docs.md) |

Each area was built in its own worktree by its own agent and checked on its own Boat sandbox. Several
agents stopped part-way at a usage limit, and another finished their work.

## Audit

All 1000 entries were then read against the code and the starting commit by agents that had not written
them. An entry did not count when the base already did it, when it repeated another entry, when nothing a
person can do reached it, or when the code did not do what it said. Entries that failed were reworded or
replaced with new work, code that nothing used was deleted, and the bugs the audit found were fixed.

## Integration

Merging the ten branches needed these changes on top:

- Areas 01 and 02 each had a `lab/history-tools.js`; area 02's is now `lab/arena-history-tools.js`.
- `static/tests/renderer-regressions.js` checks the distant camera with an ordinary car, because a longer
  vehicle is now seen from further back.
- The 45 new Node checks are in `scripts/ci_test_times.json`, from one Boat run of all of them, one at a time.
