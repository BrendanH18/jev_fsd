# Leaderboard and published replays

| No. | Improvement | Implementation |
| --- | --- | --- |
| 051 | Search ranked drivers by name, ID, or resolved or requested model name. | [Results UI](../../../static/js/ui/results.js) |
| 052 | Filter the ranked drivers to built-ins, models, or community submissions. | [Results UI](../../../static/js/ui/results.js) |
| 053 | Find ranked drivers measured on the guarded track, open track, or city suite. | [Results UI](../../../static/js/ui/results.js) |
| 054 | Sort ranked drivers by name, guarded pass rate, open pass rate, model decision share, or cost. | [Results UI](../../../static/js/ui/results.js) |
| 055 | Export the summary in its visible filter and sort order in CSV and JSON. | [Results UI](../../../static/js/ui/results.js) |
| 056 | Share the summary with its filters, sort order, and suite explicitly in the URL. | [Results UI](../../../static/js/ui/results.js) |
| 057 | Open the underlying challenge or open-track report directly from the summary. | [Results UI](../../../static/js/ui/results.js) |
| 058 | Jump from a failed drive in the summary to its corresponding filtered track table. | [Results UI](../../../static/js/ui/results.js) |
| 059 | Show an unavailable challenge cost when a driver has only city results. | [Results UI](../../../static/js/ui/results.js) |
| 060 | Filter guarded challenges and road tests by the local driver's practice progress. | [Results UI](../../../static/js/ui/results.js) |
| 061 | Filter open-track drives by browser replay availability, including for a selected driver. | [Results UI](../../../static/js/ui/results.js) |
| 062 | Match browser replay links to the published run's recording and suite so a newer run cannot inherit an older replay. | [Gallery](../../../static/js/ui/published-replay.js) |
| 063 | Navigate and scroll the summary table by keyboard with a named region and driver row headers. | [Results UI](../../../static/js/ui/results.js) |
| 064 | Select a shareable table URL in a read-only input when clipboard access fails. | [Results UI](../../../static/js/ui/results.js) |
| 065 | Identify the challenge or road test in the accessible names of its manual and Rules driving links. | [Results UI](../../../static/js/ui/results.js) |
| 066 | See a city run's recorded date alongside its failure details. | [Results UI](../../../static/js/ui/results.js) |
| 067 | Open a city run's report directly from its table cell. | [Results UI](../../../static/js/ui/results.js) |
| 068 | Use browser Back and Forward to return to previously selected result suites. | [Results UI](../../../static/js/ui/results.js) |
| 069 | Switch directly to another driver's gallery replay of the same challenge. | [Gallery](../../../static/js/ui/published-replay.js) |
| 070 | Open the source recording behind a gallery replay. | [Gallery](../../../static/js/ui/published-replay.js) |
| 071 | Download the gallery replay's logged decisions and flag reasons as CSV. | [Gallery](../../../static/js/ui/published-replay.js) |
| 072 | Navigate between gallery drives with Back and Forward, starting each new selection without inherited time, speed, or loop settings. History changes outside the gallery preserve its playhead. | [Gallery](../../../static/js/ui/published-replay.js) |
| 073 | Filter terminal replays by track. | [Results UI](../../../static/js/ui/results.js) |
| 074 | Filter terminal replays by the recorded JavaScript engine. | [Results UI](../../../static/js/ui/results.js) |
| 075 | Jump to the source catalog and search its file paths. | [Results page](../../../static/results.html), [results UI](../../../static/js/ui/results.js) |

## Verification

On Boat, Chromium ran the published replay slice of [the browser suite](../../../scripts/test_browser_pages.py)
against `/results`. All five replay assertions and the included discovery, filter, sharing, export, and
navigation checks passed with zero page errors. At 390 × 844 the summary table scrolled within its own
region without horizontally scrolling the page.

The [results page](../../../scripts/test_results_page.mjs), [summary and replay](../../../scripts/test_k2_lab-arena_results.mjs)
and [Drive Lab helpers](../../../scripts/test_500_lab-arena_helpers.mjs) checks passed on Node 22. Scoped
Biome and Ruff checks passed, and all 12 documentation-link tests passed. CI runs the full checks.
