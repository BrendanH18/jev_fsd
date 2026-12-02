# Share progress from exported practice drives

[Practice portfolio](../../../scripts/practice_portfolio.mjs) reads the **Export JSON** file from a
finished Drive Report or the current selection in Drive History. It works offline with Node 22.
The Markdown report opens with your goals and lists your eligible attempts in chronological order.

```sh
node --experimental-default-type=module scripts/practice_portfolio.mjs \
  --history jev-drive-history.json \
  --goal all:days:3,door-zone:clean:2,road-test-toronto:passed \
  --output practice.md
```

The portfolio includes the authored drive names, attempt outcomes and the order of the days you
practised. Its default **Practice day 1**, **Practice day 2** chronology contains no absolute
dates. Add `--months` to include calendar months and `--scores` to include qualified coaching
scores and examiner demerits. Exact timestamps, raw incident records, private titles, file paths
and recording identifiers are excluded from the portfolio in both Markdown and JSON.

Use `--drive` to select authored drives, and `--since` or `--until` to narrow the history by
inclusive UTC calendar days. Dates used to filter the history stay out of the portfolio.

## Goals

Give a drive ID or `all`, a goal measure and an optional target count separated by colons.
The default target is one. Each goal shows the observed and remaining counts and the attempt
number when you reached it.

| Measure | Evidence counted |
| --- | --- |
| `attempts` | Every eligible attempt, including one that ends before a clean completion |
| `days` | Distinct practice days, counting multiple attempts on a UTC day once |
| `clean` | Clean challenge or compound-drive completions from the benchmark audit |
| `passed` | Road tests that pass the examiner's sheet |

Only current, unchanged manual practice contributes. The same drive started at the same time
counts once. A native history export may contain only some of your previous attempts, especially
if it was filtered or a drive aged out of history. The portfolio reports the evidence in the
export you provide.

## Rebuild a private progress backup

Use `--format backup` to rebuild the browser's native practice progress from the selected
history. Save this as plain JSON for **Progress backup → Import JSON** in the library.

```sh
node --experimental-default-type=module scripts/practice_portfolio.mjs \
  --history jev-drive-history.json --format backup --output rebuilt-progress.json
```

The backup uses the app's attempt counts, best-score rules and road-test records, including exact
last-attempt and best-attempt timestamps. It carries the reports selected in this invocation.
The browser imports it as a replacement for that browser's complete practice and road-test
progress. Use the Markdown or JSON portfolio when sharing progress.

The [focused tests](../../../scripts/test_practice_portfolio.mjs) check native report snapshots,
the shared output, chronology, goals and round-trip import through the browser's backup validator.
