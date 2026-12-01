# Published replay evidence

The [weekly replay workflow](../../../.github/workflows/replay-drift.yml) saves the verdict for each
published tape on the publication revision and on the workflow's revision. Its `Replay evidence`
job shows both side by side and retains `replay-evidence.json` for 90 days. The per-job verdicts
stay available for 14 days. Both replay targets remain report-only in the scheduled workflow.

Download and unpack the `replay-verdict-*` artifacts to inspect the evidence offline.
Use the commit recorded in that workflow run for the current-revision target. The local checkout
must contain the published tape bytes referenced by the index.

```sh
replay_commit=$(git rev-parse HEAD)  # when HEAD is the workflow run's commit
python3 scripts/replay_evidence.py verdicts --main-commit "$replay_commit"
python3 scripts/replay_evidence.py verdicts --main-commit "$replay_commit" \
  --group-by driver --metric published_matched_failure_drives
python3 scripts/replay_evidence.py verdicts --main-commit "$replay_commit" \
  --filter track=open --group-by suite_version --json
python3 scripts/replay_evidence.py verdicts --main-commit "$replay_commit" \
  --filter driver=llm:granite --check published
```

The audit includes every tape in the published results index. Report rows without a tape do not
enter its totals. Use `--results` and `--tape-root` together to audit a different publication
tree. A directory argument looks for files named `verdict-*.json` recursively. Each tape and
target can have one verdict. Files from separate workflow attempts should be audited separately.

The replay workflow hashes a private copy of each tape and replays that same copy. An exact or
drift result requires matching tape bytes, runner, drive count, a clean checkout of
the expected full source commit and the pinned Node release. When the publication names a V8 build,
the verdict must also match it. A present verdict with different or incomplete provenance shows
as stale, as does drift attributed to a drive outside a complete published drive list. A runner
error can lack runtime information if setup failed. A job that produced no verdict shows as missing.
The combined report exposes counts and stale fields. Use the original job log for runner diagnostics.

The optional `--check published`, `--check main` and `--check both` gates return 1 when any
selected tape lacks exact evidence for the requested target or when the selection is empty.
Invalid inputs return 2. A recorded drive can fail its driving test and replay exactly.

## 250 cohort measurements

Each of the 25 measurements is available for all ten groupings in the
[evidence report](../../../scripts/replay_evidence.py). The groupings identify ten distinct reasons that
replay evidence may cover different parts of the publication.

| `--group-by` | Comparison |
| --- | --- |
| `driver` | Published drivers |
| `driver_kind` | Driver implementations recorded in the publication catalog |
| `suite` | Challenge panels, pilots and benchmark presets |
| `suite_version` | Frozen suite versions and historical publications |
| `track` | Open and guarded driving |
| `map` | Benchmark map or the authored Arena set |
| `weather` | Benchmark weather or authored Arena conditions |
| `published_on` | Recorded publication dates |
| `node` | Pinned Node releases |
| `source_commit` | Git revisions on which recordings were made |

| `--metric` | Measurement |
| --- | --- |
| `tapes` | Distinct published recordings |
| `expected_drives` | Drives covered by the published tapes |
| `recorded_passes` | Driving-test passes in those recordings |
| `recorded_failures` | Driving-test failures in those recordings |
| `published_exact_tapes` | Tapes reproduced completely on the named publication revision |
| `published_drift_tapes` | Tapes with a documented mismatch there |
| `published_error_tapes` | Tapes for which the replay runner reported an error there |
| `published_missing_tapes` | Tapes without a verdict for their publication revision |
| `published_stale_tapes` | Tapes with a verdict whose publication provenance needs correction |
| `published_matched_drives` | Recorded drives reproduced on their publication revision |
| `published_drifted_drives` | Recorded drives identified as drifting on their publication revision |
| `published_unverified_drives` | Drives for which publication-revision fidelity remains unknown |
| `published_matched_failure_drives` | Failed driving tests reproduced on their publication revision |
| `published_measured_seconds` | Total measured replay execution time for accepted publication-revision verdicts |
| `main_exact_tapes` | Tapes reproduced completely on the current revision |
| `main_drift_tapes` | Tapes with a documented mismatch there |
| `main_error_tapes` | Tapes for which the replay runner reported an error there |
| `main_missing_tapes` | Tapes without a verdict for the current revision |
| `main_stale_tapes` | Tapes with a verdict whose current-revision provenance needs correction |
| `main_matched_drives` | Recorded drives reproduced on the current revision |
| `main_drifted_drives` | Recorded drives identified as drifting on the current revision |
| `main_unverified_drives` | Drives for which current-revision fidelity remains unknown |
| `main_matched_failure_drives` | Failed driving tests reproduced on the current revision |
| `main_measured_seconds` | Total measured replay execution time for accepted current-revision verdicts |
| `exact_on_both_tapes` | Tapes reproduced completely on both revisions |

Each measured-time field is absent from the arithmetic when no recorded time was available.
The [focused check](../../../tests/test_replay_evidence.py) verifies all 250 measurements and their
rollups, validates the repository publication index, and exercises separate targets, provenance
changes, missing artifacts, malformed reports and optional gates.

On Boat, both drives from the published Granite tape replayed exactly on `dcfc663` under its
pinned Node 22.23.4 release. The audit accepted the reporter's verdict, counted both drives and
passed `--check published` for that driver.
