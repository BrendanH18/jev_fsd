# Review saved scenario admission evidence

Use [admission evidence](../../../scripts/admission_evidence.mjs) to review the saved runtime
artifacts for the [Phase 6 checklist](../../../ROADMAP.md#admission-rule-for-new-scenarios).
Capture the [authored setup](scenario-readiness.md) on both revisions, including the full
before roster and the candidate in the after capture. Paths in the input plan resolve
relative to that plan.

```json
{
  "format": "jev-admission-evidence/1",
  "drive": "proposed-drive",
  "before_setup": "before-setup.json.gz",
  "after_setup": "after-setup.json.gz",
  "bare": [{"before": "before/bare.json", "after": "after/bare.json"}],
  "arena": [{"before": "before/arena.json", "after": "after/arena.json"}],
  "city": ["after/city.json"],
  "model": {"snapshot": "case.json", "live_log": "saved-live.log", "snapshot_sha256": "DIGEST"},
  "storage": "arena-history.json"
}
```

```sh
node --experimental-default-type=module scripts/admission_evidence.mjs --plan evidence.json --check
```

Add more pairs or city reports when the proposed change needs them. Supply complete,
matched Node benchmark and Arena reports from the documented
[challenge verification](../../adding-a-challenge.md#checks-to-run). The before and after
manifests should name the clean source commits in the corresponding captures. Bare
benchmarks must cover their generated routes and keep the same route fingerprint.
Arena comparisons check every standard challenge and road test in the before roster.
An added challenge may appear in the after report without contributing to the parity
comparison. The comparison applies the repository's existing timing and provenance
exclusions. Held-out benchmarks lie outside this workflow.

A city report identifies failed drives, whether it excluded a configured candidate
option, and how many rows saved that option's audit measurement when one exists.
The recorded city configuration and a saved audit value cover different evidence.
An option's appearance in a configuration does not show that a drive encountered it.

The saved model snapshot is validated by `verify_jev.py --offline`. Use a saved log
for that single case and the snapshot's SHA-256 captured with the run to associate the
observed verdict and input usage with the same file. The report distinguishes unavailable
token usage from a measured token count. No part of this command makes a model call.
If wording changed, also check the City question lengths and LLM system prompt budget
described in the [decision cost ceiling](../../model-results.md#what-a-decision-costs-roadmap-22).

For storage, give one or two complete Arena evaluation exports with passing attempts and
decision traces for both Rules and Cautious on the after roster for the candidate's kind. With one export the tool measures
space for two copies, as the capacity check does. It validates the saved attempts and checks
that the browser's localStorage fallback retains both serialized entries in memory.

Omitted sections stay missing. `--check` returns status 1 when supplied evidence differs
or required proof is missing or unconfirmed. A passing evidence review leaves lesson
novelty, the feature interface and core-file diff, provenance of the live evidence and
authorization to be reviewed separately.
