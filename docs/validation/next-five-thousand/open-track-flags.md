# Open-track flag evidence

`scripts/open_track_flags.py` shows where each of the 20 prediction checks was flagged on the
published Jev and Claude Haiku open-track drives. Roadmap 9.1 keeps these flags separate from the
outcome score and audited failures. Each view includes the model, source revision, engine, report
and recording. The [exposure study](../open-track-flag-exposure-2026-11-21.md) describes how long
flagged choices stayed active and their clearance where measured.

```sh
python3 scripts/open_track_flags.py --list
python3 scripts/open_track_flags.py --view drive/flagger/runs_flagger_stop
python3 scripts/open_track_flags.py --view publication/haiku-open/runs_red
```

The first 1,240 views cover 62 drives and 20 checks. A drive view shows each driver's count for the
selected check, total flags, decision count, the selected check's rate per 1,000 decisions, and the
audit verdict. At the Ottawa flagger Claude Haiku accumulated eight `runs_flagger_stop` flags and
timed out. Jev passed with zero such flags. The timeout is the recorded failure reason.

The other 40 views cover both open-track publications and the same 20 checks. A publication view
shows counts and rates over all 62 drives, along with the drives the selected check flagged. The
denominator is the sum of decisions on all drives, including those with zero flags. For instance,
the Claude Haiku report counts 39 `runs_red` flags across its drives.

A zero count means the selected check was absent from the recorded flags on that drive or run. It
does not tell you whether the drive offered or encountered the situation. Rates with no decisions
are `null`. These are two historical runs, and their rates describe the decisions in those runs.
The [focused check](../../../tests/test_open_track_flags.py) resolves all 1,280 IDs and reconciles
the view counts with both publications.
