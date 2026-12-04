# Arena tools: command line, saved runs and the replay player

This page covers the arena additions of the third-thousand batch: the options of
`scripts/arena_node.mjs`, the tools over saved evaluations on the arena page, and the published
replay player. The drive lab itself is in [Drive Lab](../drive-lab.md), and the benchmark tools are in
[benchmarks](benchmarks.md).

## `arena_node.mjs`

Run it under Node 22 against a local server, as `--help` shows:

```sh
PORT=8331 uv run server.py
node --experimental-default-type=module scripts/arena_node.mjs --brain rules --set all --json out.json
```

### Without a server

| Option | What it prints |
|---|---|
| `--sets` | Each set with its number of drives, maps and parking drives, as JSON. |
| `--about` | The evaluation engine label, the label the arena page saves under, the active suite and the Node version. |
| `--explain <id>` | One drive's title, lesson, map, conditions, hazard and the options it turns on. |
| `--list --group-by <field>` | The selection counted by `map`, `region`, `weather`, `hazard` or `difficulty`. |
| `--list --list-format count` | The number of selected drives. |
| `--list --list-format csv` | The selection as CSV, with the columns of the JSON list. |

A mistyped drive ID in `--only`, `--skip`, `--start-at` or `--explain` is answered with the nearest
known IDs.

### Choosing and ordering drives

- `--shard 2/4` runs every fourth selected drive starting at the second. The shards of one
  selection are disjoint and cover it.
- `--order reverse` or `--order shuffle:SEED` changes the run order. The same seed gives the same
  order. Neither works with `--start-at` or `--checkpoint`, which go by the set's order.
- `--resume checkpoint.json` continues a run from the file `--checkpoint` wrote: the finished drives
  are kept in the report and the run starts at the drive the checkpoint names. The driver, set and
  track must match the checkpoint.
- `--dry-run` checks the selection, the driver, the maps and any recording, prints the plan as JSON
  and stops before driving.

A run with any of these is a partial selection, so its report is labelled `custom`.

### Stopping early

`--max-failures N`, `--wall-limit SECONDS` and `--max-cost USD` each stop the run before the next
drive. The report keeps the drives finished and says why it stopped, and the exit status is 1, as
for `--fail-fast` and `--reserve`. Ctrl-C stops the run and still writes every report: at once when
the driver is waiting on a model, otherwise before the next drive. A drive cut short is left out. A
second Ctrl-C quits at once.

### Checks

- `--min-pass N` exits with status 1 when fewer than N drives pass.
- `--repeat N` drives each drive N times and compares the results field for field. A drive that
  differs is listed as `unstable` in the summary and the exit status is 1. It does not combine with
  `--record`, `--replay` or `--reserve`.

### Reports

| Option | What it writes |
|---|---|
| `--csv <path>` | One row per drive: verdict, failures, time, decisions, hard brakes, collisions, cost and score. |
| `--junit <path>` | A JUnit XML report with one test case per drive. A failed or drifted drive is a failure, a stopped one is skipped. |
| `--evaluation <path[.gz]>` | An export the arena page imports, with decision traces. |
| `--trace-dir <dir>` | Each drive's full result, with its decision trace and events, as `<dir>/<id>.json`. |
| `--annotations` | GitHub Actions error lines for failed drives and warnings for drifted replays, on stdout. |
| `--breakdown` | What failed across the run, most frequent first, on stderr and in `--summary`. |
| `--slowest N` | The N drives that took the longest to compute, on stderr. |
| `--tape-info --tape-drives` | Each recorded drive's verdict and answer counts, without replaying. |

None of these changes a drive or its saved result.

## Saved evaluations on the arena page

The history panel of `/arena` can:

- name a saved run, and remove the name;
- delete every saved run after a second press;
- show how many runs and bytes are saved against the limits, and ask the browser to keep them;
- export one run compressed (`.json.gz`), every saved run in one bundle, or only the attempts the
  table shows;
- import several files at once, compressed files and bundles, skipping the runs of a bundle that are
  already saved and noting when a single file is a second copy;
- suggest the baseline that shares the most attempts with the run shown;
- merge the run shown with the baseline into one evaluation, when both used the same clock, track
  and suite;
- show each agent's passes across saved runs and the verdicts that changed between runs made under
  the same conditions.

A saved run is marked when its challenge set or simulation label is older than the current one.

The table has outcome chips, a drives-by-agents matrix view, a column chooser, a Markdown copy and
a totals row with flagged choices and the mean ranking score. The address keeps the saved run, the
open attempt and the matrix view, so a copied link reopens them. Copy setup link puts the agents,
clock, track and drives in a link that sets the evaluation up again.

Run details add how fast the attempt was computed, what its decisions chose most, who answered,
where it first chose differently from another agent on the same drive, the baseline attempt side by
side, a strip of events along the drive, and CSV downloads of decisions and events. **Set up this
attempt again** selects that agent and drive on the same clock and track.

Before a run, the page estimates the time from saved wall times and asks for a second press when
20 or more attempts would call a paid model. With **Notify me when an evaluation finishes in a
background tab** ticked, the browser shows a notification when a run ends while the tab is hidden.

## The replay player

The published replay player (`static/js/ui/published-replay.js`, readings in
`static/js/ui/replay-tools.js`) adds:

- a strip under the time slider coloured by the motion in force (drive, stop, reverse);
- the drive in numbers, with buttons to its top speed and hardest braking;
- what the flagged choices were flagged for, and a list of the stops;
- a line that follows the cursor: the next event and the vehicles within 30 m;
- how long each logged decision was held, and a search over the log;
- Go to time, which accepts `83.5`, `1:23` or `40%`;
- Skip stops, which passes over the time the car stands still (not in a paired review);
- Loop around here, which replays the six seconds around the cursor;
- Describe this moment, which puts the frame into words;
- Copy decision, Download path CSV and Download events CSV;
- a speed unit (km/h or mph) and a playback speed remembered in the browser;
- in a paired review, how much earlier one car reached the point the other is at.

Keys with the player focused: `e` and `f` go to the next event and flag (Shift for the previous),
`<` and `>` step one frame, `l` turns looping on or off, and `g` moves to the Go to time field.
