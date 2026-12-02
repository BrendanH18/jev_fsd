# Review numbered suite evolution

[Suite evolution](../../../scripts/suite_evolution.mjs) reads the frozen suite definitions, saved
manifest metadata, and Git history. It uses Node 22. Run the commands through
`scripts/boat-check.sh -- CMD` when working in an agent checkout. The review needs no server,
route generation, replay, or model calls.

## Compare frozen definitions

```sh
node --experimental-default-type=module scripts/suite_evolution.mjs history
```

Each transition lists changes to fingerprints for existing maps and both benchmark panels,
changes to the map, seed, or authored version of existing Arena drives, additions and removals
from the rosters, changes in tuned route order, and changes in benchmark configuration or
weather coverage. Held-out membership is shown as aggregate counts and a change indicator.

The transition from [v1](../../../data/suites/v1.json) to [v2](../../../data/suites/v2.json) is
source-only. Both definitions pin 62 Arena drives across 11 maps, 12 tuned routes, 12 held-out
routes, and four weathers. The
[lane join change](../lane-join-parity-2026-11-26.md) changed canonical results under those same
declared inputs, which required a new version. The fingerprint comparison measures the
declarations. Result comparisons still use one numbered version at a time.

## Check a saved report or tape against every version

```sh
node --experimental-default-type=module scripts/suite_evolution.mjs artifacts --check \
  data/runs/20261127-090850-rules.json \
  data/runs/20261121-075524-jev.json \
  data/recordings/20261121-075524-jev.json.gz
```

Each row retains the declared label, any tape target, and the artifact's source provenance.
Its matrix shows `matches`, `differs` with the relevant fields, or `unavailable` for each
numbered definition. It compares saved fingerprints, conditions, selected membership, and
finished membership where available. A partial selection can have a valid `custom` label
with no matching definition. An older artifact with no manifest has unavailable evidence.
A single artifact can match the inputs of several definitions and still keep its original
label.

`--check` exits 1 for an unreadable artifact, malformed suite metadata, conflicting labels,
or an unsubstantiated numbered label. Held-out rows use manifest-only checks of aggregate
membership, declared conditions, fingerprints, and envelope labels. That scope leaves
individual results and their labels unexamined. Input compatibility is distinct from
replay and publication verification, which also check execution and recording provenance.

## Preflight a successor

Choose a trusted Git reference that contains the latest published suite definitions from
before your change. Check the draft before putting it in the numbered directory. After
installing it and updating the Node registry and active suite, rerun against the same base.

```sh
node --experimental-default-type=module scripts/suite_evolution.mjs preflight --base PUBLISHED_REF --draft proposed-suite.json
node --experimental-default-type=module scripts/suite_evolution.mjs preflight --base PUBLISHED_REF
```

The preflight checks that published files are byte-for-byte intact and still registered, the
filenames and internal labels agree, the active Node definition is the newest one, and a
successor uses the next number. It checks the successor's field shapes, map references,
ordered tuned IDs, distinct weather list, and held-out plan. An existing Arena drive's
authored version must advance when its map ID or seed changes. The successor's
`defined_from` must name a Git commit descended from the previous source.

Preflight exits 1 when it reports issues and prints the transition when the definitions can be
compared. A successful preflight verifies the structure and lineage of the declaration.
Review the underlying result change and run the applicable checks from the
[suite versioning workflow](../../reference/benchmarks.md#suite-versions) before publishing.
