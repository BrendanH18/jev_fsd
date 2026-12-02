# 5,000 offline driving evidence views

Four offline tools make it possible to compare model decisions, inspect outcomes, look up practice
benchmarks, and see where the open-track filter flagged a chosen manoeuvre. Every view has a stable
ID. Run a tool with `--list` to discover its IDs or with `--view ID` to read one as JSON.

| Views | Tool | Roadmap |
| --- | --- | --- |
| 1,240 | [Compare recorded model answers](decision-comparisons.md) across drivers or tracks | 8.3 |
| 1,240 | [Inspect published drive outcomes](published-outcomes.md), including what each report measures | 7.2, 7.5, 9.1 |
| 1,240 | [Look up built-in practice baselines](practice-baselines.md) for Rules and Cautious | 8.1, 9.1 |
| 1,280 | [Inspect open-track flags](open-track-flags.md) by drive or publication | 9.1 |

The first three catalogs each have five profiles across 62 drives and four publications or
comparisons. The flag catalog covers 20 observed checks across 62 drives and two publication-wide
rollups. The focused checks resolve the catalog IDs against the committed evidence and verify
representative results and historical limitations.

Each view describes the historical run or runs identified in its output. The paid runs for the
repeat study, held-out comparison and replay refresh remain open in [Phase 7](../../../ROADMAP.md#phase-7-results-that-hold-up).
