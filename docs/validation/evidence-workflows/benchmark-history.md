# History of committed benchmark runs

Start by finding reports that share the same map data, route set and run conditions.

```sh
node --experimental-default-type=module scripts/bench_history.mjs --inventory
```

`cohorts` groups complete reports by their suite label, map and route fingerprints, drive IDs,
engine build, model, prompt and recorded settings. A cohort with two or more reports can show how
the same drives behaved across revisions. `excluded` names incomplete, unreadable and older
unfingerprinted reports. Held-out reports contribute only to the excluded count. The tool reads
report bytes from the named Git revision (`HEAD` by default), so local edits and untracked runs do
not enter the archive. Each archived report's `sha256` covers those committed bytes.

Compare a current report or inspect a committed report's history.

```sh
node --experimental-default-type=module scripts/bench_history.mjs \
  --reference data/runs/20261201-144911-rules.json --drive s1-2
```

The two Edmonton city reports in this example share the same conditions and fingerprints. Route
`s1-2` passed in both, taking 374.7 simulated seconds in the November report and 345.5 in December.
The history keeps the saved measurements per report in newest-first order and uses `null` for a
missing measurement. It counts passes, failures and recurring reasons per drive. Each sample's
`changed` field uses the [offline run comparison](../../reference/benchmarks.md#before-and-after-runs)
rules for differences. `verdict_change` describes the verdict only, against the newest matching
archive report. The inventory explains which conditions made another report ineligible and marks a
copy of the reference separately. When the map fingerprint changes on the same map, the inventory
identifies the pack components or layers whose fingerprints differ, if both reports recorded them.
The reference's `canonical_sha256` covers normalized JSON.

Use `--revision COMMIT` to pin the archive for a later rerun. `--check` exits 1 on a pass-to-fail
regression against the newest match and 2 when there is no usable match. The fingerprints come from
the saved manifests. Replaying an archived run on its recorded source revision is a separate
verification step.
