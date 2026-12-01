# Offline replay inspection

Run the [tape inspector](../../../scripts/inspect_tape.mjs) on a recorded drive or compare two tapes by request key. It reads the stored answers offline, including historical model recordings and local-driver recordings.

```sh
node --experimental-default-type=module scripts/inspect_tape.mjs --tape tape.json.gz
node --experimental-default-type=module scripts/inspect_tape.mjs --tape tape.json.gz --drive s1-1 --requests --limit 10
node --experimental-default-type=module scripts/inspect_tape.mjs --tape tape.json.gz --drive s1-1 --request 8a520479ab718a45
node --experimental-default-type=module scripts/inspect_tape.mjs --tape current.json.gz --against baseline.json.gz --requests --check same
```

A queue preserves the order of answers to one request key. A change in a request body normally changes its key and appears as a removed and an added queue. The comparison aligns occurrences within each key. It cannot infer the interleaving of different keys or whether the current simulation would make the same requests. Use the Arena or benchmark recording runner to prove playback fidelity.

`--check complete` examines the recorded drive plan, including recorded result, verdict and decision table for each drive. Seeded benchmark drives also require the saved scenario. A failed drive can have a complete recording. If a legacy benchmark supplies only its count, the completeness check needs the full tape. `--check same` also requires both complete scopes, matching conditions and matching stored outcomes. Exit codes are 0 for a report or a passing check, 1 for a failed check and 2 for an input or usage error.

| Item | Implemented behavior |
| --- | --- |
| 026 | Open plain and compressed benchmark recordings, including historical tapes without a manifest. |
| 027 | Show finished and pending Arena drives in their original plan order, with per-drive coverage. |
| 028 | Show the recorded question mode and timeout for local-driver Arena runs. |
| 029 | Accept JSON or gzip from stdin, detecting compression by its header. |
| 030 | Scope a report to exact drive IDs, including unfinished planned drives, with explicit errors for unknown IDs. |
| 031 | List request queues in stable key order with a count for each queue. |
| 032 | Drill into an exact request key and see the order and disposition of its stored answers. |
| 033 | Bound queue and occurrence output while reporting the suppressed count. |
| 034 | Report source commit, dirty flag, engine, version, track, driver and prompt fingerprint where recorded. |
| 035 | Show the map fingerprints attached to the recording. |
| 036 | Identify missing decisions, results or scenarios and drives outside the recorded plan. |
| 037 | Count passing, failing and unknown verdicts separately. |
| 038 | Limit held-out recordings, including legacy reserved seeds, to aggregate coverage. |
| 039 | Count responses, timeouts, cancellations, transport errors and recorded local-driver failures per drive. |
| 040 | Break transport errors down by HTTP status without exposing error messages. |
| 041 | Count raw responses and flag them on individual occurrences. |
| 042 | Distinguish repeated identical answers from request queues whose recorded answers varied. |
| 043 | Emit the report as JSON without including prompt text, response bodies or error messages. |
| 044 | Identify request keys and answer occurrences added to or removed from the baseline. |
| 045 | Identify the first changed occurrence of a shared request key and distinguish outcome changes from changes inside the same outcome type. |
| 046 | Compare stored drive results with the replay comparison rules, including Arena result fingerprints and verdict transitions. |
| 047 | Detect changed benchmark scenarios and recorded Arena drive definitions independently of answer changes. |
| 048 | Flag different recording conditions and changed local-driver behavior settings. |
| 049 | Gate on complete coverage, including a known verdict for every selected drive. |
| 050 | Gate on matching, complete recordings across the selected drive scope. |

The [focused CLI test](../../../scripts/test_inspect_tape.mjs) exercises synthetic benchmark, model Arena and local Arena artifacts, plus an existing published tape.
