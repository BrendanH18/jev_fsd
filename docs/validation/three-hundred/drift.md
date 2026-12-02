# Recovering individual drives after replay drift

The [recovery report](../../../scripts/replay_recovery.py) identifies which published drive to revisit and which revision to use. It reads saved weekly verdicts, the published results index, and the compressed recordings in that publication checkout. It works offline. The [weekly workflow](../../../.github/workflows/replay-drift.yml) includes the Markdown summary and keeps `replay-recovery.json` beside `replay-evidence.json` in the 90-day `replay-evidence` artifact.

Unpack each `replay-verdict-*` artifact from one workflow attempt into its own subdirectory under `verdicts/`, keeping its artifact name. The reader searches those folders for `verdict-main.json` and `verdict-published.json`. Set `current_commit` to that workflow's full Git SHA. The default tape directory and index are the current checkout and its `data/results.json`. To read another publication checkout, pass its root to `--tape-root` and its index to `--results`. Use `--summary PATH` to save the Markdown report to a new file.

```sh
python3 scripts/replay_recovery.py verdicts --main-commit "$current_commit"
python3 scripts/replay_recovery.py verdicts --main-commit "$current_commit" \
  --action review-jev-refresh --json
python3 scripts/replay_recovery.py verdicts --main-commit "$current_commit" \
  --drive door-zone --recorded fail
python3 scripts/replay_recovery.py verdicts --main-commit "$current_commit" \
  --previous earlier-verdicts --previous-commit "$earlier_commit" --change new-drift
```

Each entry retains the original driving-test verdict and the fidelity observed on the declared source and the workflow's revision. A runner error leaves fidelity unmeasured. Once the roster and verdicts agree with the tape, an observed mismatch on its declared source takes priority. A drive that reproduces on the source and drifts on the workflow revision can use the archive. Roadmap 7.7 separately calls for considering those drives on the original 11 November Jev Arena tape for a future recording.

`--commands` prints a keyless replay for each selected follow-up group. Set `REPLAY_TAPE_ROOT` to the absolute path of the publication checkout containing the tape. In a clean checkout of the printed revision, start `PORT=8331 uv run --locked server.py`, then run the printed command from that same checkout with the specified Node release. The selection may contain a recorded driving-test failure. Read the runner's `replay:` line for fidelity. A weekly verdict for the full tape comes from the [weekly reporter](../../../scripts/report_replay_drift.py).

```sh
python3 scripts/replay_recovery.py verdicts --main-commit "$current_commit" \
  --tape data/recordings/deepseek-door-zone-2026-11-11.json.gz --commands
```

## Inventory

| Item | Implemented behavior |
| --- | --- |
| 275 | Resolve a weekly drift list to individual recorded drives and show the source and current fidelity for each one. |
| 276 | Recover legacy benchmark drive IDs from the recording and reconcile them with its saved scenarios when the index lacks a complete roster. |
| 277 | Set aside artifacts whose recorded drive IDs, decision tables or pass/fail outcomes disagree with the publication. |
| 278 | Identify a missing, unreadable or mismatched recording before assigning work to drives from it. |
| 279 | Route each drive that drifted on its declared source to investigation of that source. Unaffected peers on the same tape keep their own disposition. |
| 280 | Send a drive for source verification when its original fidelity is unknown, even if a current mismatch was reported. |
| 281 | Send a drive for current-tree verification when source fidelity is established and the current result is missing, stale or errored. |
| 282 | Carry the specific rejected provenance fields into the recovery ticket, including the tree, pinned runtime and hash of the stored tape bytes. |
| 283 | Identify the exact drives under consideration for roadmap 7.7 on the original Jev Arena publication. |
| 284 | Direct other current mismatches, including DeepSeek and outside submissions, to their verified archive checkout. |
| 285 | Distinguish recorded driving-test failures that reproduced on both revisions in the weekly summary. |
| 286 | Compare two named current-tree revisions using verdicts bound to the same publication and tape bytes. |
| 287 | List drives newly drifting since the chosen earlier batch. |
| 288 | List drives whose mismatch persists on both comparison revisions. |
| 289 | Identify drives whose recorded result reproduces again after an earlier mismatch. |
| 290 | Identify drives verified stable across both compared revisions. |
| 291 | Surface unmeasured transitions when a batch is missing or fails its provenance checks. |
| 292 | Exclude held-out benchmarks from per-drive recovery and replay commands, including legacy reserved seeds and route IDs. |
| 293 | Select a particular published artifact when the same drive appears in multiple tapes. |
| 294 | Select a published driver across their historical recordings, preserving each tape's track and revision. |
| 295 | Trace one authored drive across models, tracks and recording dates with an exact drive-ID selection. |
| 296 | Narrow the action list by the original pass/fail outcome, independently of replay fidelity. |
| 297 | Select drives by proposed recovery action for review or hand-off. |
| 298 | Print offline replay commands that group selected IDs by tape and required checkout, with the recorded Node release and a path to the original bytes. |
| 299 | Export the evidence and individual recovery decisions as versioned JSON alongside a compact Markdown summary. |
| 300 | Download the per-drive recovery ledger from the weekly evidence artifact after the original verdict files expire. |

The [focused tests](../../../tests/test_replay_recovery.py) exercise source drift, current drift, archived models, recorded failures, mismatched evidence, held-out exclusions, and all five comparison outcomes.

## Observed on 1 December 2026

Boat replayed the complete 11 November Jev Arena tape and the one-drive DeepSeek Door zone pilot on Node 22.23.4. Both reproduced every drive on clean `dcfc663`. On clean `b9e058e`, 52 of the 62 Jev drives reproduced, and the report selected the ten remaining drives for 7.7. The DeepSeek pilot drifted on both `b9e058e` and the earlier `64d9772`. The report classified that drive as persistent drift and selected the archive checkout. The verdicts capture keyless replays on those three revisions. The 24 November scheduled workflow predates saved verdict artifacts.

Run the comparison using the [two-tape batch](replay-verdicts/b9e058e/verdict-jev-main.json) and the [earlier pilot observation](replay-verdicts/64d9772/verdict-deepseek-main.json).

```sh
evidence_dir=docs/validation/three-hundred/replay-verdicts
python3 scripts/replay_recovery.py "$evidence_dir/b9e058e" \
  --main-commit b9e058e2942c2c24409057a4e4180c53e9ec4919 \
  --previous "$evidence_dir/64d9772" --previous-commit 64d97727a8c6ed9ca1c825577041a30f19f846e5 \
  --change persistent-drift
```
