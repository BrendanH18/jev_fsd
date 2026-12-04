# The results leaderboard

The leaderboard (`/results` in the local app, `results.html` in the [browser demo](../browser-demo.md))
shows the committed results in `data/results.json`. This page lists what its address, search box and
exports accept. [How results are published](../agents.md#publish-a-verified-submission).

## Address parameters

Every view is in the address, so a copied link opens the same view.

| Parameter | Meaning |
|---|---|
| `suite` | The suite version shown (`v2`, `legacy`, `custom`). |
| `driver` | Opens that driver's card. An unknown id is ignored. |
| `<section>-…` | The filters and sort of the `summary`, `challenges`, `open` or `city` table. |
| `challenges-hide`, `open-hide` | Driver columns hidden in that table, as driver ids separated by commas. |
| `challenges-compare`, `open-compare` | The head-to-head pair, as `first~second`. |
| `replays-query`, `replays-driver`, `replays-suite`, `replays-track`, `replays-engine` | The terminal replay list's filters. |
| `#challenges-row-<id>`, `#open-row-<id>` | Scrolls to that drive's row and marks it. |

## Search

A table's search box takes words, quoted phrases and exclusions. Every word must match somewhere in
the row. `"right on red"` matches the phrase. `-snow` or `-"road test"` leaves out rows that match.
Accents and case are ignored. The matches are marked in the table, and the row count names the
filters in effect. Escape clears the search and keeps the other filters. `/` moves to the first
search box.

## What the tables add

- The summary ranks drivers by pass rate on the challenges, then on the open track; equal rates
  share a rank. A pass rate's title gives its 95% Wilson interval. The cost column adds the cost per
  passed drive. With saved practice, a "You" row counts your completed drives.
- A driver's name opens a card with every published run of that driver, totals, decision shares and
  each failed drive. The card steps to the previous and next driver and exports its runs as CSV.
- A line under the heading names the runs published since this browser last opened the page.
- **Columns** hides driver columns. Totals, breakdowns and exports follow the columns shown.
- Under the challenge and open-track tables: breakdowns of the rows shown (agreement between
  drivers, drives only one driver passed or failed, failure reasons, simulated time, passes by map
  and by drive type, incidents), a head-to-head comparison of two drivers, and your practice beside
  the models with a drive to try next.
- Under the city grid: routes passed by weather and by map. Failed routes are folded under each
  cell.
- **Compact rows** shows verdicts only and is remembered on the browser.

## Exports

**Export JSON** files start with `format: "jev-results-export/1"`, the table (`kind`), the suite
version, the time, the page address and how many rows were shown of how many. **Copy as Markdown**
copies the table shown as a Markdown table with its title and the page address. The terminal replay
list downloads its commands as a bash script (`jev-replays.sh`); on the local app the commands name
the port the page is served on.

## Sources and data checks

The source list labels each file as a run, a published result, a recording or a submission, counts
the runs that cite it, filters by type and copies the paths shown. **Download the results file** saves the whole file. Above it the page states what the
results file holds and runs consistency checks on it: unknown drivers or maps, pass and drive counts
that disagree with the drive list, failed drives that are missing, passed or unexplained, dates in
the future, decision shares that do not add up and recordings of an unexpected type. The checks
report; they never hide a row.

The pure logic is in `static/js/lab/results-stats.js`, `results-audit.js`, `results-text.js`,
`results-driver.js`, `results-you.js` and `results-filters.js`; the panels are in
`static/js/ui/results-widgets.js`.
