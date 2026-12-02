# Inspect an authored scenario before running it

[Scenario readiness](../../../scripts/scenario_readiness.mjs) builds each selected authored recipe
twice against the bundled maps. Run it with Node 22 and the project's Python 3 installation. The
report uses the same map catalog metadata as the server and packaged demo. It identifies which
inputs a proposed change affects and which numbered suites and past publications have matching
setup evidence. It starts no drive, server or model.

```sh
node --experimental-default-type=module scripts/scenario_readiness.mjs \
  --drive goose-crossing,road-test-toronto,rush-hour --check
```

Omit `--drive` to inspect the whole registry. Save a capture before editing the authored setup and
use the same selection when checking a change.

```sh
node --experimental-default-type=module scripts/scenario_readiness.mjs --output before.json.gz
node --experimental-default-type=module scripts/scenario_readiness.mjs \
  --against before.json.gz --check --output after.json
```

## Read the setup evidence

- The **recipe** records the start, finish, lanes, turns, length and geometry fingerprint, the
  authored placement fields, and the traffic seed. Static issues flag constructor failures,
  nondeterministic recipes, an invalid start, a short route or a goal too far from the route.
- **Layers read** shows which named map-layer properties the constructor actually accessed and
  the version loaded, when present. The list covers initial route and placement construction.
  Runtime feature accesses happen later, when the challenge is installed or driven.
- **Registered options** lists the authored feature options in use, including the hidden-hazard
  alias, and shows what the registry says about World or fleet state and the feature's audit
  metric or failure reason. **Module** points to the implementation and notes whether it has
  explicit install or step hooks and whether its file changed between captures.
- **Suites** compares drive ID, map, seed, authored version and bundled map fingerprint against
  each numbered definition. **Publications** reports those checks for archived guarded and open
  entries. It also compares the pack and any recorded weather or start-time fields. An incomplete
  archived row has unknown fields. A different setup has at least one known mismatch.
- **Related scenarios** shows other drives with the same hazard and flags exact lesson text
  reuse separately. Assess what the proposed drive teaches when reviewing its admission.

## Read the change report

The comparison distinguishes full-roster additions and removals from drives omitted from a
partial capture. It reports field differences in authored settings, teaching text, map identity,
registry options, the setup recipe and the module fingerprint. It flags an authored change or a
changed recipe on the same map identity that still carries the previous version. A map
fingerprint change calls for reviewing the map impact. A revised lesson by itself needs no
version change.

`--check` exits with status 1 for static setup issues, a missing active-suite drive in a full
capture, a reverted version or an authored change using the same version. The report still
includes the details. Review a module fingerprint change in the source since a comment or an
install change can both alter the fingerprint.

The admission fields point to the evidence still to collect. The
[scenario admission rule](../../../ROADMAP.md#admission-rule-for-new-scenarios) calls for lesson
and source review, matched saved bare and arena runs, a passing city run, a saved model case with
approved live evidence, and measured arena storage. See the
[challenge authoring guide](../../adding-a-challenge.md) for those commands.
